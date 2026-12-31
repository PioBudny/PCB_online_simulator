// Switching regulators, charger, half-bridge drivers, PLL, transconductance amplifier and the new diodes, in circuits
// from their datasheets.
import { describe, expect, it } from 'vitest';
import { run, trace as traced } from './engine/netlist';
import { PART } from './parts';
import type { Params, SimElement } from './parts/types';

const put = (type: string, model: string, nodes: Record<string, string>, p: Params = {}): SimElement[] => {
  const def = PART[type];
  return def.sim({ ...def.defaults, ...p, model }).map((e) => ({ ...e, pins: e.pins.map((q) => q && (nodes[q] ?? `${type}.${q}`)) }));
};
/** Nodes of a DIP: pin 1 first; '' is left open. */
const legs = (...names: string[]) => Object.fromEntries(names.flatMap((n, k) => (n ? [[String(k + 1), n]] : [])));
const V = (a: string, volts: number, b = '0'): SimElement => ({ kind: 'voltage_source', pins: [a, b], params: { voltage: volts } });
const R = (a: string, b: string, resistance: number): SimElement => ({ kind: 'resistor', pins: [a, b], params: { resistance } });
const C = (a: string, b: string, capacitance: number): SimElement => ({ kind: 'capacitor', pins: [a, b], params: { capacitance } });
const L = (a: string, b: string, inductance: number): SimElement => ({ kind: 'inductor', pins: [a, b], params: { inductance } });
const D = (a: string, k: string): SimElement => ({ kind: 'diode', pins: [a, k], params: { vf: 0.35 } });
const trace = (...a: Parameters<typeof traced>) => traced(...a).map((s) => s.v);
const pulse = (a: string, volts: number, period: number): SimElement => ({ kind: 'pulse_source', pins: [a, '0'], params: { v1: 0, v2: volts, td: 0, tr: 1e-7, tf: 1e-7, pw: period / 2, per: period } });
/** Mean of a node over the last part of a run. */
const late = (els: SimElement[], node: string, end: number, step: number, from = 0.8) => {
  const xs = trace(els, [node], end, step).map((s) => s[0]);
  const tail = xs.slice(Math.floor(xs.length * from));
  return tail.reduce((a, b) => a + b, 0) / tail.length;
};
/** Frequency of a square wave, from its rising edges over `level`. */
const hz = (els: SimElement[], node: string, end: number, step: number, level: number) => {
  const xs = trace(els, [node], end, step).map((s) => s[0]);
  const at = xs.flatMap((x, k) => (k && k > xs.length / 4 && xs[k - 1] < level && x >= level ? [k] : []));
  return (at.length - 1) / ((at[at.length - 1] - at[0]) * step);
};

describe('switching regulators', () => {
  const lm = (model: string, how: string, load: number, fb = 'out') => [
    V('in', 24), ...put('lm2596', model, { vin: 'in', out: 'sw', gnd: '0', fb, off: '0' }, { how }), D('0', 'sw'), L('sw', 'out', 33e-6), C('out', '0', 100e-6), R('out', '0', load),
  ];
  it.each([['3.3', 3.3], ['5.0', 5], ['12', 12]])('LM2596-%s holds its voltage at 1 A, with and without its cycles', (m, v) => {
    expect(Math.abs(run(lm(`LM2596T-${m}`, 'average', v), 0.02, 2e-5).v('out') / v - 1)).toBeLessThan(0.03);
    expect(Math.abs(late(lm(`LM2596T-${m}`, 'switching', v), 'out', 2e-3, 2e-7) / v - 1)).toBeLessThan(0.05);
  });
  it('LM2596-ADJ follows its divider, and stops at 4.5 A', () => {
    const div = [R('out', 'fb', 3000), R('fb', '0', 1000)];
    expect(run([...lm('LM2596T-ADJ', 'average', 10, 'fb'), ...div], 0.02, 2e-5).v('out')).toBeCloseTo(1.23 * 4, 0);
    expect(run([...lm('LM2596T-ADJ', 'average', 0.5, 'fb'), ...div], 0.02, 2e-5).v('out')).toBeLessThan(2.4);
  });
  it('MC34063 steps 5 V up to 12 V', () => {
    const els = [V('in', 5), R('in', 'ipk', 0.22), L('ipk', 'sw', 170e-6), ...put('mc34063', 'MC34063A', legs('sw', '0', 'ct', '0', 'fb', 'in', 'ipk', 'drc')), R('drc', 'ipk', 180), C('ct', '0', 1e-9),
      D('sw', 'out'), C('out', '0', 47e-6), R('out', '0', 240), R('out', 'fb', 8600), R('fb', '0', 1000)];
    expect(late(els, 'out', 2e-3, 5e-7)).toBeCloseTo(12, 0);
  });
  it('TL494 steps 12 V down to 5 V', () => {
    const els = [V('in', 12), ...put('tl494', 'TL494', legs('out', 'half', 'fb', '0', 'ct', 'rt', '0', 'g', '0', '0', 'g', 'in', '0', 'ref', 'ref', '0')), R('ref', 'half', 10), C('ct', '0', 1e-9), R('rt', '0', 22000), R('fb', 'half', 1e5),
      R('in', 'g', 470), { kind: 'pmos', pins: ['sw', 'g', 'in'], params: { vto: 3, k: 5, lambda: 0.01 } }, D('0', 'sw'), L('sw', 'out', 100e-6), C('out', '0', 47e-6), R('out', '0', 10)] as SimElement[];
    expect(late(els, 'out', 2e-3, 5e-7)).toBeCloseTo(5, 0);
  });
  it.each([['UC3843', 1, 12], ['UC3845', 0.5, 12]])('%s: frequency 1.72 / (RT · CT) times %s, output up to its supply', (m, k, vcc) => {
    const els = [V('v', vcc), ...put('uc3843', m, legs('comp', '0', '0', 'rc', '0', 'out', 'v', 'ref')), R('ref', 'rc', 10000), C('rc', '0', 3.3e-9), R('out', '0', 1e4)];
    expect(hz(els, 'out', 6e-4, 2.5e-7, 6) / (1.72 / 3.3e-5 * k)).toBeCloseTo(1, 0.8);
  });
  it('UC3843 as a step-up converter: 12 V to 24 V', () => {
    const els = [V('in', 12), ...put('uc3843', 'UC3843', legs('comp', 'fb', 'cs', 'rc', '0', 'out', 'in', 'ref')), R('ref', 'rc', 10000), C('rc', '0', 1.8e-9), R('comp', 'z', 10000), C('z', 'fb', 47e-9),
      R('out', 'g', 10), { kind: 'nmos', pins: ['sw', 'g', 's'], params: { vto: 3, k: 5, lambda: 0.01 } }, R('s', '0', 0.1), R('s', 'cs', 1000), C('cs', '0', 220e-12),
      L('in', 'sw', 100e-6), D('sw', 'vo'), C('vo', '0', 47e-6), R('vo', '0', 48), R('vo', 'fb', 8600), R('fb', '0', 1000)] as SimElement[];
    expect(late(els, 'vo', 3e-3, 2.5e-7) / 24).toBeCloseTo(1, 1);
  });
  it('UC3842 waits for 16 V, UC3843 for 8.4 V', () => {
    const ref = (m: string, v: number) => run([V('v', v), ...put('uc3843', m, legs('c', '0', '0', '0', '0', 'o', 'v', 'ref'))], 1e-4, 1e-6).v('ref');
    expect(ref('UC3842', 12)).toBeLessThan(0.1);
    expect(ref('UC3843', 12)).toBeGreaterThan(4.9);
  });
});

describe('half-bridge drivers and the charger', () => {
  const bridge = (drv: SimElement[]) => [V('vcc', 12), V('hv', 24), ...drv, D('vcc', 'vb'), C('vb', 'vs', 1e-6), { kind: 'nmos', pins: ['hv', 'ho', 'vs'], params: { vto: 3, k: 5, lambda: 0.01 } }, { kind: 'nmos', pins: ['vs', 'lo', '0'], params: { vto: 3, k: 5, lambda: 0.01 } }, R('vs', '0', 1000)] as SimElement[];
  it.each([['ir2104', 'IR2104', legs('vcc', 'in', 'vcc', '0', 'lo', 'vs', 'ho', 'vb')], ['ir2110', 'IR2110', legs('lo', '0', 'vcc', '', 'vs', 'vb', 'ho', '', 'five', 'in', '0', 'nin', '0', '')]] as [string, string, Record<string, string>][])('%s lifts the upper gate above the supply', (t, m, nodes) => {
    const els = [...bridge(put(t, m, nodes)), pulse('in', 5, 1e-4), V('five', 5), { kind: 'bsource', pins: ['nin', '0', 'in', '0'], params: { mode: 'v', expr: '5-v(x0,x1)' } } as SimElement];
    const xs = trace(els, ['vs', 'ho'], 1e-3, 1e-6).slice(500);
    expect(Math.max(...xs.map((x) => x[0]))).toBeGreaterThan(22);
    expect(Math.min(...xs.map((x) => x[0]))).toBeLessThan(0.5);
    expect(Math.max(...xs.map((x) => x[1]))).toBeGreaterThan(32);
    expect(xs.filter((x) => x[0] > 12).length / xs.length).toBeCloseTo(0.5, 1);
  });
  it('TP4056 charges with a constant current, then holds 4.2 V; an empty cell gets a tenth', () => {
    const cell = (v: number, current = 1000) => { const r = run([V('in', 5), ...put('tp4056', 'TP4056', { 'in+': 'in', 'in-': '0', 'b+': 'b', 'b-': 'n', 'out+': 'o', 'out-': 'on' }, { current }), V('c', v, 'n'), R('b', 'c', 0.05)], 1e-3); return (r.v('b') - r.v('c')) / 0.05; };
    expect(cell(3.7)).toBeCloseTo(1, 1);
    expect(cell(3.7, 500)).toBeCloseTo(0.5, 1);
    expect(cell(2.5)).toBeCloseTo(0.1, 1);
    expect(cell(4.2)).toBeLessThan(0.02);
  });
  it('FS8205A: both ways only when both gates are on', () => {
    const at = (g1: number, g2: number) => run([V('p', 3.7), R('p', 's2', 10), ...put('fs8205', 'FS8205A', legs('d', '0', '0', 'g1', 'g2', 's2', 's2', 'd')), V('g1', g1), V('g2', g2)], 1e-3).v('s2');
    expect(at(4, 4)).toBeLessThan(0.05);
    expect(at(0, 4)).toBeGreaterThan(3);
  });
});

describe('CD4046 and LM13700', () => {
  const pll = (x: Record<number, string>, els: SimElement[]) => [V('v', 10), ...put('cd4046', 'CD4046B', legs(...Array.from({ length: 16 }, (_, k) => x[k + 1] ?? ({ 5: '0', 6: 'ca', 7: 'cb', 8: '0', 16: 'v', 11: 'r1', 4: 'vco' } as Record<number, string>)[k + 1] ?? ''))), C('ca', 'cb', 10e-9), R('r1', '0', 100e3), ...els];
  it('its oscillator goes from 0 to 1 / (R1 · C1) with the voltage at VCO IN', () => {
    const f = (vin: number) => hz(pll({ 9: 'in' }, [V('in', vin)]), 'vco', 0.02, 2e-6, 5);
    expect(f(10) / 2000).toBeCloseTo(1, 1);
    expect(f(5) / 1000).toBeCloseTo(1, 1);
  });
  it('locks to a signal within its range', () => {
    const els = pll({ 3: 'vco', 13: 'pc2', 9: 'in', 14: 'sig' }, [pulse('sig', 10, 1 / 1300), R('pc2', 'in', 100e3), R('in', 'z', 10e3), C('z', '0', 100e-9)]);
    expect(hz(els, 'vco', 0.05, 5e-6, 5) / 1300).toBeCloseTo(1, 1);
  });
  it('LM13700: gain follows the bias current', () => {
    const out = (bias: number) => run([V('p', 12), V('m', -12), ...put('lm13700', 'LM13700', legs('b', '', 'in', '0', 'o', 'm', 'o', 'buf', '', '', 'p')), { kind: 'current_source', pins: ['m', 'b'], params: { current: -bias } }, V('in', 0.01), R('o', '0', 10000), R('buf', 'm', 10000)], 1e-3).v('o');
    const [a, b] = [Math.abs(out(0.5e-3)), Math.abs(out(1e-3))];
    expect(a).toBeCloseTo(0.5e-3 * Math.tanh(0.01 / 0.052) * 1e4, 0);
    expect(b / a).toBeCloseTo(2, 0);
  });
});

describe('transformers', () => {
  it.each([['230 V / 12 V 6 VA', 50, 17], ['EE16 flyback 10:1', 1e5, 10], ['Pulse 1:1 1 mH', 1e5, 1]])('%s', (m, f, ratio) => {
    const els = [{ kind: 'signal_gen', pins: ['p', '0'], params: { waveform: 'sine', amplitude: 100, offset: 0, frequency: f } } as SimElement, ...put('transformer', m, { p1: 'p', p2: '0', s1: 's', s2: '0' }), R('s', '0', 1e5)];
    expect(Math.max(...trace(els, ['s'], 5 / f, 1 / f / 400).slice(1000).map((x) => x[0])) * ratio / 100).toBeCloseTo(1, 1);
  });
});

describe('diodes and the inrush limiter', () => {
  it.each(PART.zener5w.models!.map((m) => [m.id, +/([\d.]+) V/.exec(m.about ?? m.name ?? '')![1]]))('%s holds %s V', (m, v) => {
    expect(Math.abs(run([V('p', v + 5), R('p', 'k', 100), ...put('zener5w', m, { a: '0', k: 'k' })], 1e-3).v('k') - v)).toBeLessThan(0.3);
  });
  it('MV2109: 33 pF at 4 V, less at a higher voltage', () => {
    // Time to charge through 1 MΩ: the current of a slow ramp is C · dV/dt.
    const pf = (bias: number) => {
      const slope = 1000, els = [{ kind: 'pulse_source', pins: ['r', '0'], params: { v1: bias - 0.1, v2: bias + 0.1, td: 0, tr: 2e-4, tf: 1e-6, pw: 1, per: 2 } } as SimElement, R('r', 'k', 1e4), ...put('varactor', 'MV2109', { a: '0', k: 'k' })];
      const x = trace(els, ['r', 'k'], 2e-4, 1e-6).at(-100)!;
      return ((x[0] - x[1]) / 1e4 / slope) * 1e12;
    };
    expect(pf(4) / 33).toBeCloseTo(1, 1);
    expect(pf(20)).toBeLessThan(pf(4) * 0.6);
  });
  it('NTC 5D-9 is 5 Ω cold and well below 1 Ω at 2 A when warm', () => {
    const els = [V('p', 12), ...put('inrush', 'NTC 5D-9', { a: 'p', b: 'o' }), { kind: 'bsource', pins: ['o', '0', 'o', '0'], params: { mode: 'i', expr: 'v(x0,x1)/6' } } as SimElement];
    const xs = trace(els, ['o'], 200, 0.1).map((x) => x[0]);
    // (A resistor of 6 Ω would burn at this power.)
    expect(xs[0]).toBeCloseTo((12 * 6) / 11, 0);
    expect(((12 - xs.at(-1)!) / xs.at(-1)!) * 6).toBeLessThan(1);
  });
});
