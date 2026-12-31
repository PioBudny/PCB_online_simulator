import { describe, it, expect } from 'vitest';
import { run } from './netlist';
import type { SimElement } from '../parts/types';
import './devices';

const V = (p: string, n: string, voltage: number) => ({ kind: 'voltage_source', pins: [p, n], params: { voltage } });
const R = (a: string, b: string, resistance: number) => ({ kind: 'resistor', pins: [a, b], params: { resistance } });

describe('controlled sources', () => {
  it('E: output = gain × input', () => {
    const r = run([V('in', '0', 0.5), R('in', '0', 1e3), { kind: 'vcvs', pins: ['out', '0', 'in', '0'], params: { gain: 10 } }, R('out', '0', 1e3)]);
    expect(r.v('out')).toBeCloseTo(5, 6);
  });
  it('G: current gm × input into a resistor', () => {
    const r = run([V('in', '0', 1), { kind: 'vccs', pins: ['0', 'out', 'in', '0'], params: { gm: 1e-3 } }, R('out', '0', 2e3)]);
    expect(r.v('out')).toBeCloseTo(2, 6);
  });
  it('F and H read the current of a voltage source', () => {
    const els: SimElement[] = [V('a', '0', 1), V('a', 'b', 0), R('b', '0', 1e3), { kind: 'cccs', pins: ['0', 'f', ], params: { gain: 2, ctrl: 1 } }, R('f', '0', 1e3), { kind: 'ccvs', pins: ['h', '0'], params: { r: 500, ctrl: 1 } }, R('h', '0', 1e3)];
    const r = run(els);
    expect(r.v('f')).toBeCloseTo(2, 5);
    expect(r.v('h')).toBeCloseTo(0.5, 5);
  });
  it('B: a voltage from a formula of node voltages', () => {
    const r = run([V('a', '0', 2), V('b', '0', 3), { kind: 'bsource', pins: ['o', '0', 'a', 'b'], params: { mode: 'v', expr: 'v(x0)*v(x1)+1' } }, R('o', '0', 1e3)]);
    expect(r.v('o')).toBeCloseTo(7, 5);
  });
  it('B: a nonlinear current (Newton converges)', () => {
    const r = run([V('a', '0', 5), R('a', 'o', 1e3), { kind: 'bsource', pins: ['o', '0', 'o'], params: { mode: 'i', expr: '1e-3*v(x0)^2' } }]);
    // (5 − v)/1k = 1e-3 v² → v² + v − 5 = 0
    expect(r.v('o')).toBeCloseTo((-1 + Math.sqrt(21)) / 2, 4);
  });
  it('S: a voltage-controlled switch', () => {
    const sw = (c: number) => run([V('a', '0', 5), R('a', 'o', 1e3), V('c', '0', c), { kind: 'vswitch', pins: ['o', '0', 'c', '0'], params: { ron: 1, roff: 1e9, vt: 2.5, vh: 0 } }]).v('o');
    expect(sw(5)).toBeLessThan(0.01);
    expect(sw(0)).toBeGreaterThan(4.99);
  });
});
