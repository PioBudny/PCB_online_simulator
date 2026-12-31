import { describe, it, expect } from 'vitest';
import { Sim, simulate } from './simulate';
import { fixtures, part, wire, withBattery } from './examples';
import { symbolOf } from './schematic/symbols';
import { PART } from './parts';
import { pinPositions, type Circuit } from './circuit';
import { holeAt } from './board';

/** Times (s) at which a value crosses `level` upwards while the circuit runs for `time` seconds. */
function rising(c: Circuit, time: number, value: (r: ReturnType<Sim['read']>) => number, level: number, dt = 1e-3) {
  const sim = new Sim();
  sim.load(c);
  const out: number[] = [];
  let prev = 0;
  for (let t = 0; t < time; t += dt) {
    sim.advance(dt);
    const x = value(sim.read());
    if (prev < level && x >= level) out.push(sim.t);
    prev = x;
  }
  return out;
}

describe('integrated circuits', () => {
  it('DIP chips straddle the center channel: pins 1…n/2 in row f, the rest in row e, each in its own strip', () => {
    for (const type of ['ne555', 'opamp', 'lm358', 'lm311', 'cd4017']) {
      const pins = pinPositions(part('u', type, 10, 10));
      const n = pins.length;
      expect(pins.slice(0, n / 2).every((p) => p.y === 10)).toBe(true);
      expect(pins.slice(n / 2).every((p) => p.y === 7)).toBe(true);
      expect(pins[n - 1].x).toBe(10); // the last pin sits above pin 1
      expect(new Set(pins.map((p) => holeAt(p.x, p.y)!.strip)).size).toBe(n);
    }
  });

  it('every chip pin appears on its schematic symbol', () => {
    for (const type of ['ne555', 'opamp', 'lm358', 'lm311', 'cd4017', 'l7805'])
      expect(Object.keys(symbolOf(type).pins).sort()).toEqual(PART[type].pins.map((p) => p.id).sort());
  });

  it('NE555 astable blinks the LED at f ≈ 1.44 / ((R1 + 2·R2)·C)', () => {
    const on = rising(structuredClone(fixtures.blinker), 4, (r) => r.partI.d[0], 0.005);
    const period = (on.at(-1)! - on[1]) / (on.length - 2);
    expect(1 / period).toBeCloseTo(1.44 / ((1000 + 2 * 47000) * 1e-5), 0);
    expect(Math.abs(1 / period - 1.516) / 1.516).toBeLessThan(0.05);
  });

  it('the single op-amp amplifies the input by 1 + R2/R1', () => {
    const sim = new Sim();
    sim.load(structuredClone(fixtures.amplifier));
    sim.advance(0.005);
    const outs: number[] = [];
    for (let k = 0; k < 40; k++) {
      sim.advance(0.0005);
      const r = sim.read();
      expect(Math.abs(r.pinV['u.6'] - 5.7 * r.pinV['u.3'])).toBeLessThan(0.05);
      outs.push(r.pinV['u.6']);
    }
    expect(Math.max(...outs) - Math.min(...outs)).toBeCloseTo(2 * 0.2 * 5.7, 1);
  });

  /** Comparator: IN+ (column 16) from a 10k/10k divider (4.5 V), IN− (column 15) from the potentiometer's wiper;
   *  `vcc`: the column of the chip's + pin (top row). Output voltages with the wiper low and high. */
  const comparator = (type: string, vcc: number, out: string) => {
    const c = (position: number) => withBattery({
      parts: [
        part('u', type, 14, 10),
        part('ra', 'resistor', 12, 13, { resistance: 10000 }), part('rb', 'resistor', 16, 14, { resistance: 10000 }),
        part('pot', 'potentiometer', 21, 13, { rTotal: 10000, position }),
      ],
      wires: [
        wire('w1', vcc, 3, vcc, 0, 'red'), wire('w2', 17, 13, 17, 17, 'black'), wire('w3', 12, 12, 11, 16, 'red'),
        wire('w4', 20, 12, 20, 17, 'black'), wire('w5', 21, 14, 21, 17, 'black'), wire('w6', 23, 14, 23, 16, 'red'),
        wire('w7', 22, 12, 15, 12), wire('w8', 29, 0, 29, 16, 'red'), wire('w9', 28, 1, 28, 17, 'black'),
      ],
    });
    const lo = simulate(c(0.8));
    const hi = simulate(c(0.2));
    expect(lo.pinV['u.3']).toBeCloseTo(4.5, 1);
    expect(hi.pinV[`u.${out}`]).toBeGreaterThan(7);
    expect(lo.pinV[`u.${out}`]).toBeLessThan(0.1);
  };

  it('single op-amp as a comparator: the output (pin 6) goes high when IN+ is above IN−', () => comparator('opamp', 15, '6'));

  it('circuits with the retired dual LM358 still load and work (comparator, output A on pin 1)', () => comparator('lm358', 14, '1'));

  it('LM311 night light: the LED lights in the dark and goes out in bright light', () => {
    const at = (light: number) => {
      const c = structuredClone(fixtures.nightLight311);
      c.parts.find((p) => p.id === 'ldr')!.p.light = light;
      return simulate(c).partI.d[0];
    };
    expect(at(0.2)).toBeGreaterThan(0.01);
    expect(Math.abs(at(0.7))).toBeLessThan(1e-4);
  });

  it('7805 gives 5 V from 9 V', () => {
    const r = simulate(structuredClone(fixtures.regulator));
    expect(r.pinV['u.out'] - r.pinV['u.gnd']).toBeCloseTo(5, 2);
    expect(r.pinV['u.in'] - r.pinV['u.gnd']).toBeGreaterThan(8.5);
    expect(r.partI.d[0]).toBeGreaterThan(0.008);
  });

  it('CD4017 clocked by the 555 lights its outputs in turn', () => {
    // The blinker's 555 output (column 16, lower half) drives CLK of a 4017 on the right of the board.
    const c = structuredClone(fixtures.blinker);
    // Pins 1–8 (Q5 Q1 Q0 Q2 Q6 Q7 Q3 VSS) in row f, columns 22–29; pins 16–9 (VDD RST CLK INH CO Q9 Q4 Q8) above them.
    c.parts.push(part('k', 'cd4017', 22, 10));
    c.wires.push(
      wire('k1', 22, 3, 22, 0, 'red'), wire('k2', 29, 14, 29, 17, 'black'),
      wire('k3', 23, 3, 23, 1, 'black'), wire('k4', 25, 3, 25, 1, 'black'), wire('k5', 16, 14, 24, 3, 'orange'),
    );
    const seq: number[] = [];
    const sim = new Sim();
    sim.load(c);
    for (let t = 0; t < 4; t += 0.01) {
      sim.advance(0.01);
      const r = sim.read();
      const q = ['3', '2', '4', '7', '10', '1', '5', '6', '9', '11'].findIndex((p) => r.pinV[`k.${p}`] > 4.5);
      if (q !== seq.at(-1)) seq.push(q);
    }
    expect(seq.length).toBeGreaterThan(4);
    for (let i = 1; i < seq.length; i++) expect(seq[i]).toBe((seq[i - 1] + 1) % 10);
  });

  it('chip pins obey Kirchhoff: the currents into a chip add up to zero', () => {
    const r = simulate(structuredClone(fixtures.blinker), 0.05);
    const sum = PART.ne555.pins.reduce((s, p) => s + (r.pinI[`u.${p.id}`] ?? 0), 0);
    expect(Math.abs(sum)).toBeLessThan(1e-3);
    expect(r.pinI['u.3']).toBeLessThan(-0.005); // the output sources the LED current
  });
});
