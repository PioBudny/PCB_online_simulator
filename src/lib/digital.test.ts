// Logic chips (the Digital group): truth tables and counting, driven through a board fixture: a power supply in the
// rails, each input pin wired to + or −, the outputs read as pin voltages.
import { describe, expect, it } from 'vitest';
import { Sim, simulate, viewOf, type Result } from './simulate';
import { lead, part, wire } from './examples';
import { PART } from './parts';
import { GATES } from './parts/logic';
import { probeState } from './parts/misc';
import { pinPositions, syncEnds, type Circuit, type PartInst } from './circuit';
import { BEHIND } from './place';
import { symbolOf } from './schematic/symbols';

const RAIL_X = [1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23, 25, 26, 27, 28, 29];
/** The rail hole nearest to column x. */
const railX = (x: number) => RAIL_X.reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a));

/** A chip at column 10 (pin 1 in row f) on a board powered with `volts` from the bench supply; `levels` ties input
 *  pins (by id) to + (1) or − (0); VCC and GND pins are given as levels too. */
function bench(type: string, levels: Record<string, number>, volts = 5, more: PartInst[] = [], wires: Circuit['wires'] = []): Circuit {
  const u = part('u', type, 10, 10);
  const c: Circuit = {
    parts: [part('psu', 'psu', -12, BEHIND, { voltage: volts, iLimit: 1 }), u, ...more],
    wires: [
      lead('p1', 'psu.pos', 1, 0, 'red'), lead('p2', 'psu.neg', 1, 1, 'black'),
      wire('p3', 29, 0, 29, 16, 'red'), wire('p4', 28, 1, 28, 17, 'black'), ...wires,
    ],
  };
  const pos = Object.fromEntries(pinPositions(u).map((p) => [p.id, p]));
  for (const [id, level] of Object.entries(levels)) {
    const p = pos[id];
    const bottom = p.y === 10;
    c.wires.push(wire(`in${id}`, p.x, bottom ? 13 : 4, railX(p.x), bottom ? (level ? 16 : 17) : level ? 0 : 1));
  }
  syncEnds(c);
  return c;
}
const supply = (type: string) => {
  const pins = PART[type].pins;
  const find = (re: RegExp) => pins.find((p) => re.test(p.name))!.id;
  return { [find(/: (VCC|VDD)/)]: 1, [find(/: (GND|VSS)/)]: 0 };
};
const high = (r: Result, pin: string, volts = 5) => {
  const v = r.pinV[`u.${pin}`];
  if (v > 0.9 * volts) return 1;
  if (v < 0.1 * volts) return 0;
  return NaN;
};

const TRUTH: Record<string, (v: number[]) => number> = {
  nand: (v) => +v.includes(0), nor: (v) => +!v.includes(1), and: (v) => +!v.includes(0), or: (v) => +v.includes(1), xor: ([a, b]) => a ^ b, xnor: ([a, b]) => +(a === b),
  not: ([a]) => 1 - a, schmitt: ([a]) => 1 - a, buffer: ([a]) => a,
};

describe('logic gates: every gate of every chip follows its truth table', () => {
  for (const [type, g] of Object.entries(GATES)) {
    const cmos = type.startsWith('cd');
    it(`${PART[type].name}${cmos ? ' at 9 V' : ' at 5 V'}`, () => {
      const volts = cmos ? 9 : 5;
      const n = g.gates[0].length - 1;
      // All low, all high, and each input alone low or high; gate k gets them turned by k, so a swapped pin shows up.
      const cases = n === 1 ? [[0], [1]] : [Array(n).fill(0), Array(n).fill(1), ...Array.from({ length: n }, (_, j) => Array.from({ length: n }, (_, k) => +(k === j))), ...Array.from({ length: n }, (_, j) => Array.from({ length: n }, (_, k) => +(k !== j)))];
      for (const ins of cases) {
        const levels: Record<string, number> = supply(type);
        g.gates.forEach((pins, k) => pins.slice(0, -1).forEach((p, j) => (levels[p] = ins[(j + k) % n])));
        const r = simulate(bench(type, levels, volts));
        g.gates.forEach((pins, k) => {
          const y = pins.at(-1)!;
          const want = TRUTH[g.kind](ins);
          // An open-collector output lets go instead of going high.
          if (g.open && want) expect(r.pinI[`u.${y}`] ?? 0, `${type} gate ${k + 1} off`).toBeCloseTo(0, 6);
          else expect(high(r, y, volts), `${type} ${ins.join('')} → pin ${y}`).toBe(want);
        });
      }
    });
  }

  it('74HC chips do not work at 9 V (above their 6 V rating), CMOS 4000 ones do at 3 V and 15 V', () => {
    const lv = { ...supply('74hc00'), 1: 0, 2: 0 };
    expect(high(simulate(bench('74hc00', lv, 9)), '3', 9)).not.toBe(1);
    for (const v of [3, 15]) expect(high(simulate(bench('cd4011', { ...supply('cd4011'), 1: 0, 2: 1 }, v)), '3', v)).toBe(1);
  });

  it('a gate output carries the load current; its inputs carry none', () => {
    // CD4069 inverter 1: input (pin 1) low, output (pin 2) high into an LED with 1 kΩ to −.
    const c = bench('cd4069', { ...supply('cd4069'), 1: 0 }, 9, [part('r', 'resistor', 20, 12, { resistance: 1000 }), part('d', 'led', 24, 12)], [
      wire('wo', 11, 14, 20, 14, 'orange'), wire('wl', 25, 13, 25, 17, 'black'),
    ]);
    const r = simulate(c);
    expect(r.partI.d[0]).toBeGreaterThan(0.003);
    expect(r.pinI['u.2']).toBeCloseTo(-r.partI.d[0], 4);
    expect(r.pinI['u.1']).toBe(0);
  });
});

/** Runs a circuit and returns a value read every `dt` seconds. */
function track<T>(c: Circuit, time: number, dt: number, read: (r: Result) => T): T[] {
  const sim = new Sim();
  sim.load(c);
  const out: T[] = [];
  for (let t = 0; t < time - 1e-9; t += dt) {
    sim.advance(dt, 10_000);
    out.push(read(sim.read()));
  }
  return out;
}
/** The values in turn, each run of equal values once. */
const changes = <T>(list: T[]) => list.filter((x, k) => k === 0 || x !== list[k - 1]);

/** A clock module on the lower half at column 24 (OUT), its − at 25 wired to the − rail; `to` is the hole its output
 *  is wired to. */
const clocked = (hz: number, volts: number, to: [number, number]) => ({
  parts: [part('clk', 'clock', 24, 14, { frequency: hz, level: volts })],
  wires: [wire('ck1', 25, 13, 25, 17, 'black'), wire('ck2', 24, 12, ...to, 'orange')],
});

describe('flip-flops and counters', () => {
  it('74HC74: D joined to /Q makes Q toggle on every clock edge (half the clock frequency)', () => {
    // Flip-flop 1: /CLR (1) and /PRE (4) to +, D (2) to /Q (6), CLK (3) from the clock.
    const k = clocked(10, 5, [12, 11]);
    const c = bench('74hc74', { ...supply('74hc74'), 1: 1, 4: 1 }, 5, k.parts, [...k.wires, wire('fb', 11, 12, 15, 12, 'blue')]);
    const q = changes(track(c, 1, 0.01, (r) => high(r, '5')));
    expect(q.filter((x) => x === 1).length).toBeGreaterThanOrEqual(4); // 10 Hz clock: Q 5 Hz, about 5 highs in 1 s
    expect(q.filter((x) => x === 1).length).toBeLessThanOrEqual(6);
  });

  it('CD4013: the same toggle at 9 V; SET and RESET are active high', () => {
    // Flip-flop 1: R1 (4), S1 (6) to −, D1 (5) to /Q1 (2), CLK1 (3) from the clock.
    const k = clocked(10, 9, [12, 11]);
    const c = bench('cd4013', { ...supply('cd4013'), 4: 0, 6: 0 }, 9, k.parts, [...k.wires, wire('fb', 11, 12, 14, 12, 'blue')]);
    const q = changes(track(c, 1, 0.01, (r) => high(r, '1', 9)));
    expect(q.filter((x) => x === 1).length).toBeGreaterThanOrEqual(4);
    expect(q.filter((x) => x === 1).length).toBeLessThanOrEqual(6);
    // S1 high: Q1 high whatever the clock does; R1 high: Q1 low.
    expect(high(simulate(bench('cd4013', { ...supply('cd4013'), 4: 0, 6: 1, 3: 0, 5: 0 }, 9)), '1', 9)).toBe(1);
    expect(high(simulate(bench('cd4013', { ...supply('cd4013'), 4: 1, 6: 0, 3: 0, 5: 1 }, 9)), '1', 9)).toBe(0);
  });

  it('74LS161 counts 0, 1, 2, … on the clock and wraps after 15', () => {
    // /CLR (1), ENP (7), /LOAD (9), ENT (10) to +; A–D to −; CLK (2) from the clock.
    const k = clocked(20, 5, [11, 12]);
    const c = bench('74ls161', { ...supply('74ls161'), 1: 1, 7: 1, 9: 1, 10: 1, 3: 0, 4: 0, 5: 0, 6: 0 }, 5, k.parts, k.wires);
    const n = changes(track(c, 1, 0.005, (r) => ['14', '13', '12', '11'].reduce((s, p, b) => s + (high(r, p) << b), 0)));
    expect(n.length).toBeGreaterThan(16);
    for (let i = 1; i < n.length; i++) expect(n[i]).toBe((n[i - 1] + 1) % 16);
  });

  it('CD4060 with a clock on CLK: Q4 runs at 1/16 of the clock', () => {
    // RESET (12) to −, CLK (11) from a 320 Hz clock: Q4 (pin 7) 20 Hz.
    const k = clocked(320, 9, [15, 4]);
    const c = bench('cd4060', { ...supply('cd4060'), 12: 0 }, 9, k.parts, k.wires);
    const q4 = changes(track(c, 0.5, 0.001, (r) => high(r, '7', 9)));
    expect(q4.filter((x) => x === 1).length).toBeGreaterThanOrEqual(9);
    expect(q4.filter((x) => x === 1).length).toBeLessThanOrEqual(11);
  });

  it('74HC595: eight clocks of SER = 1 fill the outputs; RCLK copies them', () => {
    // /SRCLR (10) and SER (14) to +, /OE (13) to −; SRCLK (11) and RCLK (12) both from the clock (RCLK copies the
    // register one clock behind).
    const k = clocked(50, 5, [15, 4]);
    const c = bench('74hc595', { ...supply('74hc595'), 10: 1, 14: 1, 13: 0 }, 5, k.parts, [...k.wires, wire('rc', 15, 3, 14, 3, 'orange')]);
    const outs = ['15', '1', '2', '3', '4', '5', '6', '7'];
    const filled = track(c, 0.3, 0.005, (r) => outs.filter((p) => high(r, p) === 1).length);
    expect(filled[0]).toBeLessThan(2);
    expect(filled.at(-1)).toBe(8);
    expect(changes(filled).length).toBeGreaterThanOrEqual(8); // one more bit each clock
  });

  it('CD4026 counts 0 … 9 and shows each digit on its segment outputs; CO falls at 5 and rises at 0', () => {
    // INH (2) and RESET (15) to −, DEI (3) to +, CLK (1) from the clock.
    const k = clocked(20, 9, [10, 12]);
    const c = bench('cd4026', { ...supply('cd4026'), 2: 0, 15: 0, 3: 1 }, 9, k.parts, k.wires);
    // Segment pins a b c d e f g.
    const seg = ['10', '12', '13', '9', '11', '6', '7'];
    const DIGITS = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'cdefg', 'abc', 'abcdefg', 'abcfg'];
    const shown = track(c, 1.2, 0.005, (r) => {
      const lit = seg.map((p, k) => (high(r, p, 9) ? 'abcdefg'[k] : '')).join('');
      return [DIGITS.indexOf(lit), high(r, '5', 9)];
    });
    const digits = changes(shown.map(([d]) => d));
    expect(digits.length).toBeGreaterThan(12);
    for (let i = 1; i < digits.length; i++) expect(digits[i]).toBe((digits[i - 1] + 1) % 10);
    // CO once the digit has settled (a sample after the one where it changed).
    for (let i = 1; i < shown.length; i++) if (shown[i][0] === shown[i - 1][0]) expect(shown[i][1]).toBe(shown[i][0] < 5 ? 1 : 0);
  });

  it('CD4026: RESET high holds 0, DEI low blanks the display but not the ungated c', () => {
    const r = simulate(bench('cd4026', { ...supply('cd4026'), 1: 0, 2: 0, 15: 1, 3: 0 }, 9));
    expect(['10', '12', '13', '9', '11', '6', '7'].map((p) => high(r, p, 9))).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(high(r, '14', 9)).toBe(1); // count 0: c lit
    expect(high(r, '4', 9)).toBe(0); // DEO follows DEI
  });

  it('decoders: 74LS47 pulls the segments of 5 low, CD4511 drives them high', () => {
    // BCD 5 = A (7) and C (2) high.
    const ls47 = simulate(bench('74ls47', { ...supply('74ls47'), 7: 1, 1: 0, 2: 1, 6: 0, 3: 1, 5: 1 }));
    // a b c d e f g = pins 13 12 11 10 9 15 14; open-collector outputs: an unlit one floats (no pull-up here).
    expect(['13', '11', '10', '15', '14'].map((p) => high(ls47, p))).toEqual([0, 0, 0, 0, 0]);
    const cd = simulate(bench('cd4511', { ...supply('cd4511'), 7: 1, 1: 0, 2: 1, 6: 0, 3: 1, 4: 1, 5: 0 }, 9));
    expect(['13', '12', '11', '10', '9', '15', '14'].map((p) => high(cd, p, 9))).toEqual([1, 0, 1, 1, 0, 1, 1]);
  });
});

describe('helpers', () => {
  it('logic probe: H on +, L on −, Z on an open input', () => {
    const at = (to?: number) => {
      const c = bench('cd4069', supply('cd4069'), 9, [part('lp', 'logicprobe', 20, 12)], [
        wire('l1', 20, 11, 20, 16, 'red'), wire('l2', 22, 11, 22, 17, 'black'),
        ...(to === undefined ? [] : [wire('l3', 21, 11, 21, to, 'orange')]),
      ]);
      const r = simulate(c);
      return probeState(viewOf(r, c.parts.find((p) => p.id === 'lp')!));
    };
    expect([at(16), at(17), at()]).toEqual(['H', 'L', 'Z']);
  });

  it('DIP switch: switch k joins pin k to the pin across the channel only when on', () => {
    const r = (sw2: number) => {
      const x = bench('dipswitch', { a2: 1 }, 5, [part('r', 'resistor', 11, 5, { resistance: 1000 })], [wire('wr', 15, 5, 15, 1, 'black')]);
      x.parts.find((p) => p.id === 'u')!.p.sw2 = sw2;
      return simulate(x).pinV['u.b2'];
    };
    expect(r(1)).toBeGreaterThan(4.9);
    expect(r(0)).toBeLessThan(0.1);
    // A click on lever 2 (2D view) flips it.
    const p = { ...PART.dipswitch.defaults };
    const lever = PART.dipswitch.controls!.list(p).find((c) => c.box && c.box[0] < 1 && c.box[2] > 1)!;
    expect(PART.dipswitch.controls!.act(p, lever.id, 0, viewOf(simulate({ parts: [], wires: [] }), { id: 'x', type: 'dipswitch', x: 0, y: 0, rot: 0, p }))).toEqual({ sw2: 1 });
  });

  it('every logic chip pin appears on its schematic symbol', () => {
    for (const p of Object.values(PART).filter((p) => p.group === 'Digital'))
      expect(Object.keys(symbolOf(p.type).pins).sort(), p.type).toEqual(p.pins.map((q) => q.id).sort());
  });
});
