// Each ready-made circuit does what its name says. (No diagnostics for any example: messages.test.ts; no parts
// overlapping: place.test.ts; schematic round trip: schematic/schematic.test.ts.)
import { describe, expect, it } from 'vitest';
import { EXAMPLES, fixtures, starter } from './examples';
import { Sim, simulate, viewOf, type Result } from './simulate';
import { reading } from './parts/multimeter';
import type { Circuit } from './circuit';
import { holeAt, useBoards } from './board';
import { DIGITAL_EXAMPLES, counter161, counter4026, counter4060, nandLatch, toggle, xorCompare } from './examples-digital';

/** The circuit after `time` seconds of the time simulation. */
function run(c: Circuit, time: number): Result {
  const sim = new Sim();
  sim.load(c);
  sim.advance(time, 1e6);
  return sim.read();
}
const meter = (c: Circuit, r: Result, id: string) => {
  const inst = c.parts.find((p) => p.id === id)!;
  return reading(inst.p, viewOf(r, inst));
};
const finite = (d: number[]) => d.filter(Number.isFinite);

describe('ready-made circuits', () => {
  it('every example has a unique name and loads a fresh copy', () => {
    expect(new Set(EXAMPLES.map((e) => e.name)).size).toBe(EXAMPLES.length);
    for (const ex of EXAMPLES) expect(ex.circuit()).not.toBe(ex.circuit());
  });

  it('the parts and wires of every example have their own ids', () => {
    for (const ex of EXAMPLES) {
      const c = ex.circuit();
      for (const ids of [c.parts.map((p) => p.id), c.wires.map((w) => w.id)]) expect(ids.filter((id, k) => ids.indexOf(id) !== k), ex.name).toEqual([]);
    }
  });

  it('voltage divider: the multimeter reads 9 V × 4.7 / 14.7 ≈ 2.88 V', () => {
    const c = structuredClone(fixtures.divider);
    expect(meter(c, simulate(c), 'mv')).toBeCloseTo((9 * 4.7) / 14.7, 1);
  });

  it('push button with pull-down: the LED is off until the button is pressed', () => {
    const off = simulate(fixtures.pulldown(0));
    const on = simulate(fixtures.pulldown(1));
    expect([Math.abs(off.partI.d[0]) < 1e-6, off.pinV['q.g'] < 0.01, on.partI.d[0] > 0.015]).toEqual([true, true, true]);
  });

  it('night light: the LED is on in the dark and off in bright light', () => {
    const dark = simulate(fixtures.nightLight(0.2)).partI.d[0];
    const bright = simulate(fixtures.nightLight(0.8)).partI.d[0];
    expect([dark > 0.012, bright < 1e-5]).toEqual([true, true]);
  });

  it('RC high-pass: the output spikes up and down at the edges and settles near 0 V between them', () => {
    const r = run(structuredClone(fixtures.highpass), 0.1);
    const out = finite(r.traces.osc[1]);
    expect([Math.max(...out) > 3, Math.min(...out) < -3, out.filter((v) => Math.abs(v) < 0.5).length > out.length / 3]).toEqual([true, true, true]);
  });

  it('half-wave rectifier: ±5 V AC in, about 3 V DC out with a small ripple', () => {
    const r = run(structuredClone(fixtures.rectifier), 0.5);
    const [ac, dc] = r.traces.osc.map(finite);
    const ripple = Math.max(...dc) - Math.min(...dc);
    expect([Math.min(...ac) < -4.5, Math.min(...dc) > 2.5, ripple > 0.1 && ripple < 1]).toEqual([true, true, true]);
  });

  it('Zener regulator: 5.1 V across the load, with or without a heavier load', () => {
    const light = structuredClone(fixtures.zener(1000));
    const heavy = structuredClone(fixtures.zener(2200));
    const [a, b] = [meter(light, simulate(light), 'mv'), meter(heavy, simulate(heavy), 'mv')];
    expect([Math.abs(a - 5.1) < 0.15, Math.abs(b - a) < 0.1]).toEqual([true, true]);
  });

  it('PNP high-side switch: the LED lights with the switch to the left, not to the right', () => {
    const on = simulate(fixtures.pnpSwitch(0)).partI.d[0];
    const off = simulate(fixtures.pnpSwitch(1)).partI.d[0];
    expect([on > 0.012, Math.abs(off) < 1e-6]).toEqual([true, true]);
  });

  it('Darlington pair: a few microamps through 1 MΩ switch about 13 mA', () => {
    const r = simulate(structuredClone(fixtures.darlington));
    expect([r.partI.d[0] > 0.012, Math.abs(r.partI.rb[0]) < 1e-5]).toEqual([true, true]);
  });
});

// The ready-made circuits with logic chips do what their names say. (No diagnostics: messages.test.ts; no parts
// overlapping: place.test.ts; schematic round trip: schematic/schematic.test.ts.)

/** Samples `read` every `dt` seconds for `time` seconds. */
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
/** How many times a series turns on. */
const ons = (list: boolean[]) => list.filter((x, k) => x && !list[k - 1]).length;
/** Runs of equal values once each. */
const changes = <T>(list: T[]) => list.filter((x, k) => k === 0 || x !== list[k - 1]);
const lit = (r: Result, id: string) => (r.partI[id]?.[0] ?? 0) > 0.001;

/** The digit on a display from its segment currents (a–g), -1 for anything else (6 without its top bar and 9 without
 *  its bottom one, as the 74LS47 and CD4511 show them). */
const DIGITS = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'cdefg', 'abc', 'abcdefg', 'abcfg'];
const digit = (r: Result, id = 'disp') => DIGITS.indexOf('abcdefg'.split('').filter((_, k) => (r.partI[id]?.[k] ?? 0) > 0.001).join(''));

describe('digital examples', () => {
  it('NAND latch: SET turns the LED on and it stays on; RESET turns it off and it stays off', () => {
    const sim = new Sim();
    const step = (set: number, reset: number) => {
      sim.load(nandLatch(set, reset));
      sim.advance(0.05, 1000);
      return lit(sim.read(), 'd');
    };
    expect([step(1, 0), step(0, 0), step(0, 1), step(0, 0), step(1, 0), step(0, 0)]).toEqual([true, true, false, false, true, true]);
  });

  it('74HC74 toggle: the LED blinks at half the clock rate (2 Hz clock, 1 Hz LED)', () => {
    const s = track(toggle(), 4, 0.02, (r) => [lit(r, 'd'), (r.pinV['clk.out'] ?? 0) > 2.5] as const);
    const led = ons(s.map(([d]) => d));
    const clock = ons(s.map(([, c]) => c));
    expect(clock).toBe(8);
    expect(led).toBe(4);
  });

  it('CD4060: the oscillator runs and each LED blinks at half the rate of the one before', () => {
    const s = track(counter4060(), 6, 0.01, (r) => ['d0', 'd1', 'd2'].map((d) => lit(r, d)));
    const [q4, q5, q6] = [0, 1, 2].map((k) => ons(s.map((x) => x[k])));
    // About 42 Hz / 16 ≈ 2.6 Hz on Q4.
    expect(q4).toBeGreaterThan(10);
    expect(q4).toBeLessThan(22);
    expect(Math.abs(q5 - q4 / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(q6 - q4 / 4)).toBeLessThanOrEqual(1.5);
  });

  it('74LS161 + 74LS47: the display counts 1, 2, … 9, then the 74LS47\'s symbols for 10–15 (the clock starts high: the first count comes at once)', () => {
    const seen = changes(track(counter161(), 8.2, 0.02, (r) => digit(r)));
    expect(seen.slice(0, 10)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, -1]);
    expect(seen.slice(-3)).toEqual([-1, 0, 1]); // after 15 (blank) back to 0
  });

  it('CD4026: the display counts 0 … 9 and starts again', () => {
    const seen = changes(track(counter4026(), 11.5, 0.05, (r) => digit(r)));
    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 2]);
  });

  it('XOR comparator: the LED lights only when the two switches differ', () => {
    const on = (a: number, b: number) => lit(simulate(xorCompare(a, b)), 'd');
    expect([on(0, 0), on(1, 0), on(0, 1), on(1, 1)]).toEqual([false, true, true, false]);
  });

  it('no part is marked burnt while they run (a CD4026 output pulled down by its segment is not broken)', () => {
    for (const ex of DIGITAL_EXAMPLES) expect([...track(ex.circuit(), 3, 0.1, (r) => [...r.failed]).flat()], ex.name).toEqual([]);
  });
});

describe('circuits on more breadboards', () => {
  it('5 V regulator board: the three LEDs on the second board get (5 V − 2 V) / 330 Ω', () => {
    const r = simulate(fixtures.twoBoardsPower);
    for (const d of ['d0', 'd1', 'd2']) expect(r.partI[d][0], d).toBeGreaterThan(0.006), expect(r.partI[d][0], d).toBeLessThan(0.012);
  });

  it('NE555 with a speed knob (the first visit): turning the potentiometer changes how fast the LED blinks', () => {
    const blinks = (position: number) => {
      const c = starter();
      c.parts.find((p) => p.id === 'pot')!.p.position = position;
      return ons(track(c, 0.3, 0.002, (r) => r.partI.d[0] > 0.005));
    };
    const [a, half, b] = [blinks(0), blinks(0.5), blinks(1)];
    expect([half >= 3 && half <= 5, Math.max(a, b) > 20, Math.min(a, b) >= 1 && Math.min(a, b) <= 3], `${a} ${half} ${b}`).toEqual([true, true, true]);
  });

  it('NE555 on two boards: the LED of the transistor stage blinks with the LED of the 555', () => {
    const lit = track(fixtures.twoBoardsBlinker(), 3, 0.05, (r) => [r.partI.d[0] > 0.005, r.partI.d2[0] > 0.005]);
    expect(ons(lit.map((x) => x[1]))).toBeGreaterThanOrEqual(2);
    expect(lit.filter((x) => x[0] === x[1]).length).toBeGreaterThan(lit.length * 0.9);
  });

  it('RC filter on two boards: the oscilloscope shows the same output as on one board', () => {
    const one = finite(run(structuredClone(fixtures.filter), 0.05).traces.osc[1]);
    const two = finite(run(fixtures.twoBoardsFilter(), 0.05).traces.osc[1]);
    expect(Math.max(...two)).toBeCloseTo(Math.max(...one), 1);
    expect(Math.min(...two)).toBeCloseTo(Math.min(...one), 1);
  });
});

describe('ten boards (heavy example)', () => {
  it('every part sits in holes, every wire end is in a hole, and all ten blinkers get the supply', () => {
    const c = fixtures.tenBoards();
    expect(c.boards).toHaveLength(10);
    expect(c.parts.length).toBeGreaterThan(100);
    const r = simulate(c);
    useBoards(c.boards);
    for (const w of c.wires) for (const e of [w.a, w.b]) if (!e.on) expect(holeAt(e.x, e.y), `${w.id} ${e.x},${e.y}`).toBeTruthy();
    // The always-on LEDs of every board are lit: the supply reached each one.
    for (let k = 1; k <= 10; k++) for (const d of ['da', 'db']) expect(r.partI[`${d}_${k}`][0], `${d}_${k}`).toBeGreaterThan(0.004);
  });
});
