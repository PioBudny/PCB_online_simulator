// Logic levels (logic overlay, logic analyzer): thresholds by family, floating nets, undefined voltages.
import { describe, expect, it } from 'vitest';
import { emptyResult } from './simulate';
import type { Circuit } from './circuit';
import { classify, defaultThresholds, familyThresholds, logicLevels, planLogic, targetNet } from './levels';
import { BEHIND, boardOf, joined, lead, nandLatch, part, simulate, wire } from './testboard';

describe('thresholds', () => {
  it('LS-TTL uses fixed 0.8 V / 2.0 V, whatever the supply', () => {
    expect(familyThresholds('LS-TTL', 5)).toMatchObject({ vil: 0.8, vih: 2 });
    expect(classify(0.5, familyThresholds('LS-TTL', 5))).toBe('L');
    expect(classify(2.4, familyThresholds('LS-TTL', 5))).toBe('H');
    expect(classify(1.4, familyThresholds('LS-TTL', 5))).toBe('X');
  });
  it('HC and CMOS 4000 use 30 % / 70 % of their supply', () => {
    const hc = familyThresholds('HC-CMOS', 5);
    expect(hc.vil).toBeCloseTo(1.5);
    expect(hc.vih).toBeCloseTo(3.5);
    expect(hc.family).toBe('74HC');
    const cmos = familyThresholds('CMOS-4000', 12);
    expect(cmos.vil).toBeCloseTo(3.6);
    expect(cmos.vih).toBeCloseTo(8.4);
    // 2.4 V is HIGH for TTL but undefined for a 5 V HC input, LOW for 12 V CMOS.
    expect(classify(2.4, hc)).toBe('X');
    expect(classify(2.4, cmos)).toBe('L');
    expect(classify(9, cmos)).toBe('H');
  });
  it('an unpowered chip reads everything as LOW', () => expect(classify(0, familyThresholds('HC-CMOS', 0))).toBe('L'));
  it('nets without a logic chip use the default: TTL or 30/70 % of the highest voltage', () => {
    expect(defaultThresholds('ttl', 9)).toMatchObject({ vil: 0.8, vih: 2 });
    expect(defaultThresholds('cmos', 10)).toMatchObject({ vil: 3, vih: 7 });
  });
});

describe('levels of a circuit', () => {
  it('NAND latch: Q follows SET and RESET; the CD4011 inputs use CMOS thresholds of 9 V', () => {
    const set = nandLatch(1, 0);
    const r = simulate(set, 0.02);
    const lv = logicLevels(planLogic(set), r, 'ttl');
    // Q (pin 3) is HIGH after SET, /Q (pin 4) LOW.
    expect(lv.level('u.3')).toBe('H');
    expect(lv.level('u.4')).toBe('L');
    expect(lv.of('u.1')!.th.family).toBe('CMOS 4000');
    expect(lv.of('u.1')!.th.vih).toBeCloseTo(0.7 * 9, 0);
    const reset = nandLatch(0, 1);
    const lv2 = logicLevels(planLogic(reset), simulate(reset, 0.02), 'ttl');
    expect(lv2.level('u.3')).toBe('L');
    expect(lv2.level('u.4')).toBe('H');
    // The supply rail is a used net: HIGH; the ground rail LOW.
    expect(lv2.level('bat.pos')).toBe('H');
    expect(lv2.level('bat.neg')).toBe('L');
  });

  it('NAND latch at power-on with no button pressed settles one way (it used to read 0 V everywhere)', () => {
    const c = nandLatch(0, 0);
    const r = simulate(c, 0.02);
    expect(r.pinV['bat.pos']).toBeCloseTo(9, 1); // the supply rail
    const lv = logicLevels(planLogic(c), r, 'ttl');
    expect([lv.level('u.3'), lv.level('u.4')].sort()).toEqual(['H', 'L']);
  });

  it('an input with only an open button on it floats (Z); pressing the button drives it', () => {
    // CD4011 with input 1 (pin 1) wired to a button whose other side goes to +; nothing else on pin 1.
    const make = (pressed: number): Circuit => {
      const c: Circuit = {
        parts: [part('bat', 'battery', -1, BEHIND), part('u', 'cd4011', 3, 10), part('b', 'button2', 12, 11, { pressed })],
        wires: [
          lead('bp', 'bat.pos', 1, 0, 'red'), lead('bn', 'bat.neg', 1, 1, 'black'), wire('rp', 29, 0, 29, 16), wire('rn', 28, 1, 28, 17),
          wire('vcc', 3, 3, 3, 0), wire('gnd', 9, 14, 9, 17),
          wire('in', 3, 13, 12, 13), wire('up', 14, 12, 14, 16),
        ],
      };
      return joined(c);
    };
    const open = make(0);
    const plan = planLogic(open);
    expect(logicLevels(plan, simulate(open, 0.01), 'ttl').level('u.1')).toBe('Z');
    // Pin 2 has nothing at all on it but the chip: floating too.
    expect(plan.floating.has(plan.nets.get('u.2')!)).toBe(true);
  });

  it('a net between the thresholds is undefined (X): a divider at half the supply on a 74HC input', () => {
    const c = joined({
      parts: [
        part('psu', 'psu', -12, BEHIND, { voltage: 5 }), part('u', '74hc00', 14, 10),
        part('r1', 'resistor', 2, 4, { resistance: 10000 }), part('r2', 'resistor', 6, 5, { resistance: 10000 }),
      ],
      wires: [
        lead('p1', 'psu.pos', 1, 0, 'red'), lead('p2', 'psu.neg', 1, 1, 'black'), wire('p3', 29, 0, 29, 16), wire('p4', 28, 1, 28, 17),
        wire('vcc', 14, 3, 14, 0), wire('gnd', 20, 14, 20, 17),
        wire('top', 2, 3, 2, 0), wire('bot', 10, 3, 10, 1), wire('in', 6, 6, 14, 13),
      ],
    });
    const plan = planLogic(c);
    const r = simulate(c, 0.01);
    const lv = logicLevels(plan, r, 'ttl');
    const at = lv.of('u.1')!;
    expect(at.v).toBeGreaterThan(1.6);
    expect(at.v).toBeLessThan(3.4);
    expect(at.th.family).toBe('74HC');
    expect(at.level).toBe('X');
  });

  it('nothing simulated: used nets read LOW with no voltage', () => {
    const c = nandLatch();
    expect(logicLevels(planLogic(c), emptyResult(), 'cmos').level('u.3')).toBe('L');
  });

  it('finds the net of analyzer targets', () => {
    const c = nandLatch();
    const plan = planLogic(c);
    expect(targetNet(plan, c, 'n:u.3')).toBe(plan.nets.get('u.3'));
    const w = c.wires.find((x) => x.a.on === 'u.3' || x.b.on === 'u.3')!;
    expect(targetNet(plan, c, `w:${w.id}`)).toBe(plan.nets.get(`w:${w.id}`));
    const board = boardOf('NAND latch with two buttons (CD4011)'), track = board.pcb!.tracks[0];
    expect(targetNet(planLogic(board), board, `t:${track.id}`)).toBeDefined();
  });
});
