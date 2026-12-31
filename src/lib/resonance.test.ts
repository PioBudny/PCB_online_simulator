// Sines through coils and capacitors against the formulas (the steps must not damp them).
import { describe, expect, it } from 'vitest';
import { Sim, part } from './testboard';
import type { Circuit } from './circuit';

/** Peak voltage on the capacitor of a series circuit with a generator (1 V, 50 Ω). */
function peak(f: number, middle: 'inductor' | 'resistor', p: Record<string, number>): number {
  const c = { parts: [part('g', 'generator', 0, -20, { waveform: 'sine', frequency: f, amplitude: 1, offset: 0 }), part('m', middle, 3, 5, p), part('c', 'capacitor', 12, 5, { capacitance: 1e-7 })], wires: [] } as unknown as Circuit;
  const last = (id: string) => (id === 'm' ? 'm.b' : 'c.b');
  c.wires = [['g.out', 'm.a'], [last('m'), 'c.a'], [last('c'), 'g.gnd']].map(([a, b], k) => ({ id: `w${k}`, a: { x: 0, y: 0, on: a, pad: true }, b: { x: 0, y: 0, on: b, pad: true }, color: 'red' }));
  const sim = new Sim();
  sim.statWindow = 5 / f;
  sim.load(c);
  for (let k = 0; k < 60; k++) sim.advance(1 / f, 1000);
  const s = sim.read().stats['d:c'];
  return (s.max - s.min) / 2;
}
const theory = (f: number, R: number, L: number, C = 1e-7) => { const w = 2 * Math.PI * f, x = 1 / (w * C); return x / Math.hypot(R, w * L - x); };

describe('sines', () => {
  it('a series LC at and round its resonance', () => {
    for (const f of [500, 4500, 5033, 5200]) { const want = theory(f, 52.05, 0.01); expect(Math.abs(peak(f, 'inductor', { inductance: 0.01, dcr: 2 }) / want - 1)).toBeLessThan(0.03); }
  });
  it('an RC low-pass at its cut-off', () => {
    expect(Math.abs(peak(1591.5, 'resistor', { resistance: 1000 }) / theory(1591.5, 1050, 0) - 1)).toBeLessThan(0.005);
  });
});
