import { expect, it } from 'vitest';
import { analyse, band, inputs, knobs, spreadOf, type Ask, type Run } from './analysis';
import { bench } from './testbench';
import type { Circuit } from './circuit';

const all = async (c: Circuit, ask: Ask) => {
  const out: Run[] = [];
  for await (const r of analyse(c, ask)) out.push(r);
  return out;
};
const rc = () => bench({ G1: ['generator', { amplitude: 1, offset: 0, frequency: 1000 }], R1: ['resistor', { resistance: 10000 }], C1: ['capacitor', { capacitance: 1e-8 }] }, ['G1.out R1.a', 'R1.b C1.a', 'C1.b G1.gnd']);
const ac = (repeat: Ask['repeat'], target = 'p:C1'): Ask => ({ show: 'ac', source: 'G1', target, from: 10, to: 1e6, repeat });

it('the response of an RC low-pass: 0 dB, −3 dB and −45° at 1/(2πRC), −20 dB a decade', async () => {
  expect(inputs(rc())).toEqual(['G1']);
  const [r] = await all(rc(), ac({ kind: 'once' }));
  expect(r.facts.peak).toBeCloseTo(0, 1);
  const f = 1 / (2 * Math.PI * 10050 * 1e-8);
  expect(r.facts.high! / f).toBeCloseTo(1, 2);
  expect(r.facts.low).toBeUndefined();
  const at = (x: number) => r.x.findIndex((v) => v >= x);
  expect(r.phase![at(f)]).toBeCloseTo(-45, -1);
  expect(Math.abs(r.y[at(1e6)] - r.y[at(1e5)] + 20)).toBeLessThan(1);
  const [high] = await all(rc(), ac({ kind: 'once' }, 'p:R1'));
  expect(high.facts.low! / f).toBeCloseTo(1, 1);
});

it('an op-amp amplifier keeps its gain up to GBW / gain, whatever the generator plays', async () => {
  const c = bench({ G1: ['generator', { waveform: 'square', amplitude: 1, offset: 1, output: 0 }], U1: ['lm358'], R1: ['resistor', { resistance: 1000 }], R2: ['resistor', { resistance: 9000 }], V1: ['psu', { voltage: 20 }] },
    ['G1.out U1.3', 'U1.2 R1.a', 'R1.b G1.gnd V1.neg U1.4', 'U1.2 R2.a', 'R2.b U1.1', 'V1.pos U1.8']);
  const [r] = await all(c, { ...ac({ kind: 'once' }), target: 'n:U1.1' } as Ask);
  expect(r.facts.peak).toBeCloseTo(20, 0);
  expect(r.facts.high).toBeGreaterThan(3e4);
  expect(r.facts.high).toBeLessThan(2e5);
});

it('a sweep moves the cut-off, tolerances spread it, and the circuit itself stays as it was', async () => {
  const c = rc(), was = JSON.stringify(c);
  expect(knobs(c).some((k) => k.part === 'R1' && k.key === 'resistance')).toBe(true);
  const swept = await all(c, ac({ kind: 'sweep', part: 'R1', key: 'resistance', from: 1000, to: 100000, steps: 3, log: true }));
  expect(swept.map((r) => r.value)).toEqual([1000, 10000, 100000]);
  expect(swept[0].facts.high! / swept[1].facts.high!).toBeCloseTo(9.57, 1); // (with the 50 Ω of the generator)
  const runs = await all(c, ac({ kind: 'random', runs: 40, r: 5, c: 10, l: 0 }));
  const s = spreadOf(runs, 'high')!;
  expect(s.lo / s.mean).toBeGreaterThan(0.84);
  expect(s.hi / s.mean).toBeLessThan(1.19);
  expect(s.dev / s.mean).toBeGreaterThan(0.03);
  expect(JSON.stringify(c)).toBe(was);
});

it('a signal over time and a settled value against the swept one', async () => {
  const c = bench({ V1: ['psu', { voltage: 10 }], R1: ['resistor', { resistance: 1000 }], R2: ['resistor', { resistance: 1000 }] }, ['V1.pos R1.a', 'R1.b R2.a', 'R2.b V1.neg']);
  const level = await all(c, { show: 'level', target: 'p:R2', current: false, span: 0.01, repeat: { kind: 'sweep', part: 'R2', key: 'resistance', from: 1000, to: 4000, steps: 2, log: false } });
  expect(level.map((r) => r.y[0])).toEqual([expect.closeTo(5, 2), expect.closeTo(8, 2)]);
  const [time] = await all(rc(), { show: 'time', target: 'p:C1', current: false, span: 0.005, repeat: { kind: 'once' } });
  expect(time.facts.f).toBeCloseTo(1000, -2);
});

it('finds no edge that is not in the range', () => {
  expect(band([1, 10, 100], [0, 0, 0])).toEqual({ peak: 0, low: undefined, high: undefined });
});
