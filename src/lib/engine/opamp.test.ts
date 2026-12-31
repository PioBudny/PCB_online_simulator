// The op-amp element (engine/opamp.ts): slew rate, gain and bandwidth, output swing, current limit, and steps of
// every size the app uses.
import { describe, it, expect } from 'vitest';
import { run, trace } from './netlist';
import { OPAMP_MODELS } from '../parts/models';
import type { SimElement } from '../parts/types';
import './devices';

const V = (p: string, n: string, voltage: number): SimElement => ({ kind: 'voltage_source', pins: [p, n], params: { voltage } });
const R = (a: string, b: string, resistance: number): SimElement => ({ kind: 'resistor', pins: [a, b], params: { resistance } });
const supplies = (v = 15) => [V('vcc', '0', v), V('0', 'vee', v)];
const amp = (inp: string, inn: string, out: string, model = 'TL072'): SimElement => ({ kind: 'opamp_unit', pins: [inp, inn, 'vcc', 'vee', out], params: { ...OPAMP_MODELS[model] } });
const sine = (f: number, amplitude: number): SimElement => ({ kind: 'signal_gen', pins: ['in', '0'], params: { waveform: 'sine', amplitude, offset: 0, frequency: f, phaseDeg: 0, duty: 0.5, rSource: 0 } });
const square = (lo: number, hi: number, period: number): SimElement => ({ kind: 'pulse_source', pins: ['in', '0'], params: { v1: lo, v2: hi, td: 0, tr: 1e-9, tf: 1e-9, pw: period / 2, per: period } });

/** Slope (V/s) of the rising edge between 20 % and 80 % of the swing. */
function slope(out: { t: number; v: number[] }[], lo: number, hi: number) {
  const a = lo + 0.2 * (hi - lo);
  const b = lo + 0.8 * (hi - lo);
  const ta = out.find((s) => s.v[0] >= a)!.t;
  const tb = out.find((s) => s.v[0] >= b)!.t;
  return (b - a) / (tb - ta);
}

describe('op-amp element', () => {
  it('a TL072 follower slews at 13 V/µs; an NE5532 at 9 V/µs', () => {
    for (const [model, sr] of [['TL072', 13e6], ['NE5534', 9e6]] as const) {
      const out = trace([...supplies(), square(-5, 5, 10e-6), amp('in', 'out', 'out', model), R('out', '0', 10e3)], ['out'], 13e-6, 1e-9);
      const rising = out.filter((s) => s.t > 9.9e-6);
      expect(slope(rising, -5, 5) / sr, model).toBeGreaterThan(0.98);
      expect(slope(rising, -5, 5) / sr, model).toBeLessThan(1.02);
    }
  });

  it('gain 10: DC gain, and −3 dB at a tenth of the gain-bandwidth', () => {
    const net = (f: number, a: number) => [...supplies(), sine(f, a), amp('in', 'inn', 'out'), R('out', 'inn', 9e3), R('inn', '0', 1e3), R('out', '0', 10e3)];
    // DC: 10 / (1 + 10 / Aol).
    expect(run([...supplies(), V('in', '0', 0.5), amp('in', 'inn', 'out'), R('out', 'inn', 9e3), R('inn', '0', 1e3)], 1e-4, 1e-6).v('out')).toBeCloseTo(5 / (1 + 10 / 2e5), 4);
    // 300 kHz (3 MHz / 10), 50 mV: about 0.707 × 10 (small signal, well under the slew rate).
    const f = 3e5;
    const h = 1 / f / 400;
    const out = trace(net(f, 0.05), ['out'], 12 / f, h).filter((s) => s.t > 8 / f);
    const peak = Math.max(...out.map((s) => Math.abs(s.v[0])));
    expect(peak / 0.05).toBeGreaterThan(10 * 0.68);
    expect(peak / 0.05).toBeLessThan(10 * 0.74);
  });

  it('a TL072 on ±15 V swings to ±13.5 V', () => {
    const at = (vin: number) => run([...supplies(), V('in', '0', vin), amp('in', 'inn', 'out'), R('out', 'inn', 9e3), R('inn', '0', 1e3), R('out', '0', 10e3)], 1e-3, 1e-6).v('out');
    // 13.5 V behind Rout into 10 kΩ ‖ 10 kΩ.
    expect(at(2)).toBeCloseTo((13.5 * 5e3) / (5e3 + 50), 3);
    expect(at(-2)).toBeCloseTo((-13.5 * 5e3) / (5e3 + 50), 3);
    // An NE5532 to about ±13 V.
    expect(run([...supplies(), V('in', '0', 5), amp('in', 'out', 'out', 'NE5534')], 1e-3, 1e-6).v('out')).toBeCloseTo(5, 3);
    expect(run([...supplies(), V('in', '0', 14.5), amp('in', 'out', 'out', 'NE5534')], 1e-3, 1e-6).v('out')).toBeCloseTo(13, 1);
  });

  it('limits the output current into 100 Ω and lets go when the load is light again', () => {
    const r = run([...supplies(), V('in', '0', 10), amp('in', 'out', 'out'), R('out', '0', 100)], 1e-3, 1e-6);
    expect(r.v('out')).toBeCloseTo(100 * OPAMP_MODELS.TL072.isrc, 2);
    const s = run([...supplies(), V('in', '0', -10), amp('in', 'out', 'out'), R('out', '0', 100)], 1e-3, 1e-6);
    expect(s.v('out')).toBeCloseTo(-100 * OPAMP_MODELS.TL072.isnk, 2);
    expect(run([...supplies(), V('in', '0', 10), amp('in', 'out', 'out'), R('out', '0', 1e3)], 1e-3, 1e-6).v('out')).toBeCloseTo(10, 2);
  });

  it('converges at steps of 1 ms, 0.1 ms and 2 µs, also when overdriven', () => {
    for (const h of [1e-3, 1e-4, 2e-6])
      for (const a of [0.5, 3]) {
        const f = 1 / (Math.max(h, 2e-6) * 50);
        const out = trace([...supplies(), sine(f, a), amp('in', 'inn', 'out'), R('out', 'inn', 9e3), R('inn', '0', 1e3), R('out', '0', 10e3)], ['out', 'in'], 3 / f, h);
        expect(out.every((s) => s.ok), `h=${h} a=${a}`).toBe(true);
        for (const s of out.slice(-50)) {
          const ideal = Math.max(-13.37, Math.min(13.37, 10 * s.v[1]));
          // At 10 kHz (2 µs steps) the output lags by the closed-loop bandwidth (300 kHz): up to about 1 V.
          expect(Math.abs(s.v[0] - ideal), `h=${h} a=${a} t=${s.t}`).toBeLessThan(h < 1e-5 ? 1.2 : 0.05 + 0.01 * Math.abs(ideal));
        }
      }
  });
});
