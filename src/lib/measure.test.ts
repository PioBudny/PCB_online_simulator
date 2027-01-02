import { expect, it } from 'vitest';
import { measure, phase, scopeCsv, spanFor, spectrum } from './measure';
import { Recorder } from './scopes';

const record = (span: number, h: number, f: (t: number) => number) => {
  const r = new Recorder('x', span);
  for (let t = h; t < span * 1.5; t += h) r.sample(t, f(t));
  return r;
};
const sine = (f: number, amp: number, dc = 0, ph = 0) => (t: number) => dc + amp * Math.sin(2 * Math.PI * f * t + ph);

it('measures a sine over whole periods: mean, RMS, frequency, phase', () => {
  const a = measure(record(0.01, 1e-5, sine(430, 2, 1)))!, b = measure(record(0.01, 1e-5, sine(430, 1, 0, -Math.PI / 4)))!;
  expect(a.f).toBeCloseTo(430, 0);
  expect(a.mean).toBeCloseTo(1, 2);
  expect(a.rms).toBeCloseTo(Math.sqrt(1 + 2), 2);
  expect(a.thd).toBeLessThan(0.01);
  expect(phase(b, a)).toBeCloseTo(-45, 0);
});

it('measures a signal far too fast for the columns on the newest steps, and a square wave’s duty and distortion', () => {
  const fast = measure(record(1, 1e-5, sine(2000, 3)))!;
  expect(fast.f).toBeCloseTo(2000, -1);
  expect(fast.rms).toBeCloseTo(3 / Math.SQRT2, 1);
  expect(spanFor(2000)).toBe(0.002);
  const sq = measure(record(0.01, 2e-6, (t) => ((t * 500) % 1 < 0.5 ? 5 : 0)))!;
  expect(sq.duty).toBeCloseTo(0.5, 1);
  expect(sq.thd).toBeGreaterThan(0.35); // 1/3, 1/5, 1/7, 1/9 of the basic wave
  expect(sq.thd).toBeLessThan(0.45);
  const still = measure(record(1, 1e-3, () => 5))!;
  expect([still.mean, still.rms]).toEqual([expect.closeTo(5), expect.closeTo(5)]);
  expect(still.f).toBeUndefined();
  expect(measure(new Recorder('x', 1))).toBeNull();
});

it('the spectrum has each wave at its frequency and amplitude', () => {
  const s = spectrum(record(0.1, 5e-5, (t) => sine(100, 2, 1)(t) + sine(730, 0.5)(t)))!;
  const near = (f: number) => Math.max(...[-1, 0, 1].map((d) => s.amp[Math.round(f / s.df) + d]));
  expect(near(100)).toBeCloseTo(2, 1);
  expect(near(730)).toBeCloseTo(0.5, 1);
  expect(near(400)).toBeLessThan(0.01);
});

it('the table has a row per column', () => {
  const r = new Recorder('x', 1, 10);
  r.sample(0.05, 1), r.sample(0.06, 3), r.sample(0.15, 2);
  expect(scopeCsv([{ name: 'R1 "V"', r }])).toBe('"t [s]","R1 ""V"" min","R1 ""V"" max"\n0.05,1,3\n0.15,2,2\n');
});
