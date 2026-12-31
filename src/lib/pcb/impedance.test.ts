import { expect, test } from 'vitest';
import { cutOf, impedance, widthFor } from './impedance';
import { emptyPcb } from './types';

/** Hammerstad and Jensen (1980), a thin track over a plane: within 0.2 % of the exact value. */
function hj(u: number, er: number) {
  const a = 1 + Math.log((u ** 4 + (u / 52) ** 2) / (u ** 4 + 0.432)) / 49 + Math.log(1 + (u / 18.1) ** 3) / 18.7, b = 0.564 * ((er - 0.9) / (er + 3)) ** 0.053;
  const eff = (er + 1) / 2 + ((er - 1) / 2) * (1 + 10 / u) ** (-a * b), f = 6 + (2 * Math.PI - 6) * Math.exp(-((30.666 / u) ** 0.7528));
  return { z: (376.73 / (2 * Math.PI) / Math.sqrt(eff)) * Math.log(f / u + Math.sqrt(1 + (2 / u) ** 2)), eff };
}

test('a thin track over a plane, as Hammerstad and Jensen have it', () => {
  for (const [u, er] of [[0.5, 4.5], [1, 4.5], [2, 4.5], [5, 3], [1.9, 9.8]]) {
    const q = impedance({ w: u, t: 0.002, below: 1, er }), h = hj(u, er);
    expect(Math.abs(q.z / h.z - 1), `w/h ${u}`).toBeLessThan(0.015);
    expect(Math.abs(q.eff / h.eff - 1), `w/h ${u}`).toBeLessThan(0.015);
  }
});

test('a thin track between two planes has the exact value of the formula with elliptic integrals', () => {
  // Z = 30π/√er · K(k')/K(k), k = tanh(πw/2b)
  const K = (k: number) => { let a = 1, b = Math.sqrt(1 - k * k); for (let i = 0; i < 20; i++) [a, b] = [(a + b) / 2, Math.sqrt(a * b)]; return Math.PI / 2 / a; };
  const k = 1 / Math.cosh((Math.PI * 0.5) / 2), z = ((30 * Math.PI) / 2) * (K(k) / K(Math.sqrt(1 - k * k)));
  const q = impedance({ w: 0.5, t: 0.002, below: 0.5, above: 0.5, er: 4 });
  expect(Math.abs(q.z / z - 1)).toBeLessThan(0.015);
  expect(q.eff).toBeCloseTo(4, 3);
});

test('usual boards: 50 Ω and 100 Ω', () => {
  const four = emptyPcb(20, 20, 4), w = widthFor(cutOf(four, 'F', { w: 1 }), 50)!;
  expect(w).toBeGreaterThan(0.32);
  expect(w).toBeLessThan(0.42);
  expect(impedance(cutOf(four, 'F', { w })).z).toBeCloseTo(50, 0);
  const pair = cutOf(four, 'F', { w: 0.2, gap: 0.2 }), d = widthFor(pair, 100)!;
  expect(impedance({ ...pair, w: d }).diff).toBeCloseTo(100, 0);
  // Far apart the two are single tracks; ground beside a track lowers its impedance.
  expect(impedance({ ...pair, w: 0.35, gap: 5 }).diff! / 2).toBeCloseTo(impedance(cutOf(four, 'F', { w: 0.35 })).z, 0);
  const two = emptyPcb(20, 20, 2);
  expect(impedance(cutOf(two, 'F', { w: 1, side: 0.2 })).z).toBeLessThan(impedance(cutOf(two, 'F', { w: 1 })).z - 5);
});
