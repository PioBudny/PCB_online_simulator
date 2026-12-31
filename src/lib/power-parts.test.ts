// Thyristors, triacs, sensors and other parts of parts/power.ts and parts/analog-more.ts: each does what its datasheet says.
import { describe, expect, it } from 'vitest';
import { run, trace } from './engine/netlist';
import { PART } from './parts';
import type { Params, SimElement } from './parts/types';

const put = (type: string, model: string | undefined, nodes: Record<string, string>, p: Params = {}): SimElement[] => {
  const def = PART[type];
  return def.sim({ ...def.defaults, ...p, ...(model && { model }) }).map((e) => ({ ...e, pins: e.pins.map((q) => q && (nodes[q] ?? `${type}.${q}`)) }));
};
const V = (a: string, voltage: number, b = '0'): SimElement => ({ kind: 'voltage_source', pins: [a, b], params: { voltage } });
const AC = (a: string, amplitude: number, b = '0'): SimElement => ({ kind: 'signal_gen', pins: [a, b], params: { waveform: 'sine', amplitude, offset: 0, frequency: 50 } });
/** High from t = 1 ms to 2 ms of every 100 ms. */
const pulse = (a: string, volts: number): SimElement => ({ kind: 'pulse_source', pins: [a, '0'], params: { v1: 0, v2: volts, td: 1e-3, tr: 1e-5, tf: 1e-5, pw: 1e-3, per: 0.1 } });
const R = (a: string, b: string, resistance: number): SimElement => ({ kind: 'resistor', pins: [a, b], params: { resistance } });
const all = (types: string[]) => types.flatMap((t) => PART[t].models!.map((m) => [t, m.id] as [string, string]));
const dc = (els: SimElement[], node: string) => run(els, 1e-3, 1e-5).v(node);

describe('parts that latch', () => {
  it.each(all(['scr', 'scr220']))('%s %s stays on after its gate pulse, and lets go of a reversed voltage', (t, m) => {
    const seen = trace([V('p', 12), R('p', 'a', 60), pulse('g0', 5), R('g0', 'g', 470), ...put(t, m, { a: 'a', g: 'g', k: '0' })], ['a'], 5e-3, 1e-5);
    const at = (ms: number) => seen.find((s) => s.t >= ms / 1000)!.v[0];
    expect(at(0.9)).toBeGreaterThan(11.9);
    expect(at(1.5)).toBeLessThan(1.5);
    expect(at(4)).toBeLessThan(1.5);
    expect(dc([V('p', -12), R('p', 'a', 60), V('g0', 5), R('g0', 'g', 470), ...put(t, m, { a: 'a', g: 'g', k: '0' })], 'a')).toBeLessThan(-11.9);
  });
  it.each(all(['triac', 'triac220']))('%s %s passes both halves of a sine with gate current, none without', (t, m) => {
    const load = (gate: number) => trace([AC('p', 20), R('p', 't2', 1000), V('g0', gate), R('g0', 'g', 150), ...put(t, m, { t2: 't2', t1: '0', g: 'g' })], ['p', 't2'], 0.02, 2e-5).map((s) => s.v[0] - s.v[1]);
    expect(Math.max(...load(5))).toBeGreaterThan(17.5);
    expect(Math.min(...load(5))).toBeLessThan(-17.5);
    expect(Math.max(...load(0).map(Math.abs))).toBeLessThan(0.1);
  });
  it('the DB3 breaks over near 32 V, both ways', () => {
    const at = (v: number) => dc([V('p', v), R('p', 'a', 1000), ...put('diac', 'DB3', { a: 'a', b: '0' })], 'a');
    expect(at(30)).toBeGreaterThan(29.9);
    expect(at(40)).toBeCloseTo(22, 0);
    expect(at(-40)).toBeCloseTo(-22, 0);
  });
  it.each(all(['optotriac']))('%s %s: its LED turns the triac on, across the gap', (t, m) => {
    const peak = (led: number) => Math.max(...trace([V('l', led), R('l', 'a', 200), AC('p', 20, 'n'), R('p', 'x', 1000), R('n', '0', 1e6), ...put(t, m, { 1: 'a', 2: '0', 6: 'x', 4: 'n' })], ['p', 'x'], 0.04, 2e-5).map((s) => s.v[0] - s.v[1]));
    expect(peak(5)).toBeGreaterThan(17);
    expect(peak(0)).toBeLessThan(0.1);
  });
});

describe('power parts', () => {
  it('a varistor and a TVS diode clamp a spike', () => {
    const at = (v: number) => dc([V('p', v), R('p', 'a', 100), ...put('varistor', undefined, { a: 'a', b: '0' }, { clamp: 27 })], 'a');
    expect(at(20)).toBeGreaterThan(19.9);
    expect(at(50)).toBeCloseTo(27, 0);
    expect(at(-50)).toBeCloseTo(-27, 0);
    expect(dc([V('p', 30), R('p', 'k', 100), ...put('tvs', 'P6KE15A', { a: '0', k: 'k' })], 'k')).toBeCloseTo(15, 0);
  });
  it('the bridge gives the same polarity both ways', () => {
    for (const v of [12, -12]) expect(dc([V('a', v), R('p', '0x', 1000), R('0x', 'n', 1), R('b', '0', 0.01), ...put('bridge', 'DB107', { 1: 'a', 2: 'b', 3: 'n', 4: 'p' })], 'p') - dc([V('a', v), R('p', '0x', 1000), R('0x', 'n', 1), R('b', '0', 0.01), ...put('bridge', 'DB107', { 1: 'a', 2: 'b', 3: 'n', 4: 'p' })], 'n')).toBeCloseTo(10.8, 0);
  });
  it.each(all(['igbt']))('%s %s switches with its gate and has a diode the other way', (t, m) => {
    const at = (vg: number, vp = 24) => dc([V('p', vp), R('p', 'c', 24), V('g', vg), ...put(t, m, { g: 'g', c: 'c', e: '0' })], 'c');
    expect(at(0)).toBeGreaterThan(23.9);
    expect(at(15)).toBeLessThan(2.5);
    expect(at(15)).toBeGreaterThan(0.6);
    expect(at(0, -24)).toBeGreaterThan(-1.5);
  });
  it('a 2 : 1 transformer halves the voltage and keeps the circuits apart', () => {
    const v = trace([AC('p', 10), ...put('transformer', undefined, { p1: 'p', p2: '0', s1: 's', s2: 'n' }, { ratio: 2 }), R('s', 'n', 1000), R('n', '0', 1e6)], ['s', 'n'], 0.06, 2e-5).slice(-1000).map((s) => s.v[0] - s.v[1]);
    expect((Math.max(...v) - Math.min(...v)) / 2).toBeCloseTo(5, 0);
  });
});

describe('analog chips', () => {
  it('each transistor of the CA3046 amplifies', () => {
    for (const [c, b, e] of [['1', '2', '3'], ['5', '4', '3'], ['8', '6', '7'], ['11', '9', '10'], ['14', '12', '13']]) {
      const at = (v: number) => dc([V('p', 5), R('p', 'c', 1000), V('i', v), R('i', 'b', 1e4), ...put('ca3046', undefined, { [c]: 'c', [b]: 'b', [e]: '0' })], 'c');
      expect(at(0)).toBeGreaterThan(4.9);
      expect(at(5)).toBeLessThan(0.3);
    }
  });
  it('AD620 and INA126: the gain set by RG, the common voltage left out', () => {
    const at = (m: string, rg: number, a: number, b: number) => dc([V('p', 12), V('n', -12), V('a', a), V('b', b), R('g', 'h', rg), R('o', '0', 1e4), ...put('ad620', m, { 1: 'g', 8: 'h', 2: 'b', 3: 'a', 4: 'n', 5: '0', 6: 'o', 7: 'p' })], 'o');
    expect(at('AD620', 1e9, 2, 1)).toBeCloseTo(1, 1);
    expect(at('AD620', 499, 3.01, 3)).toBeCloseTo(1, 1);
    expect(at('INA126', 1e9, 1, 1.2)).toBeCloseTo(-1, 1);
    expect(at('INA126', 1e9, 5, 0)).toBeCloseTo(11.2, 0);
  });
  it('AD633 multiplies', () => {
    const at = (x: number, y: number) => dc([V('p', 15), V('n', -15), V('x', x), V('y', y), R('w', '0', 1e4), ...put('ad633', undefined, { 1: 'x', 2: '0', 3: 'y', 4: '0', 5: 'n', 6: '0', 7: 'w', 8: 'p' })], 'w');
    expect(at(5, 4)).toBeCloseTo(2, 1);
    expect(at(-5, 8)).toBeCloseTo(-4, 1);
  });
  it('TC4420 follows a 3.3 V signal with its whole supply, TC4429 inverts it', () => {
    const at = (m: string, v: number) => dc([V('p', 12), V('i', v), R('o', '0', 1e3), ...put('tc4420', m, { 1: 'p', 8: 'p', 2: 'i', 4: '0', 5: '0', 6: 'o' })], 'o');
    expect([at('TC4420', 0) < 0.1, at('TC4420', 3.3) > 11.9, at('TC4429', 0) > 11.9, at('TC4429', 3.3) < 0.1]).toEqual([true, true, true, true]);
  });
  it('REF01 and REF02 give 10 V and 5 V', () => {
    for (const [m, v] of [['REF01', 10], ['REF02', 5]] as const) expect(dc([V('p', 15), R('o', '0', 1e4), ...put('ref02', m, { 2: 'p', 4: '0', 6: 'o' })], 'o')).toBeCloseTo(v, 2);
  });
  it('Hall sensors: the switch pulls low near a magnet, the linear one follows the field', () => {
    const sw = (magnet: number) => dc([V('p', 5), R('p', 'o', 1e4), ...put('hall', undefined, { vcc: 'p', gnd: '0', out: 'o' }, { magnet })], 'o');
    expect(sw(0)).toBeGreaterThan(4.9);
    expect(sw(1)).toBeLessThan(0.1);
    const lin = (field: number) => dc([V('p', 5), R('o', '0', 1e5), ...put('hall_lin', undefined, { vcc: 'p', gnd: '0', out: 'o' }, { field })], 'o');
    expect(lin(0)).toBeCloseTo(2.5, 2);
    expect(lin(50)).toBeCloseTo(3.2, 2);
    expect(lin(-100)).toBeCloseTo(1.1, 2);
  });
  it.each(all(['acs712']))('%s %s turns a current into a voltage', (t, m) => {
    const k = +/, (\d+) mV/.exec(PART[t].models!.find((x) => x.id === m)!.about)![1] / 1000;
    const at = (amps: number) => dc([V('v', 5), { kind: 'current_source', pins: ['a', '0'], params: { current: amps } }, R('b', '0', 1), R('o', '0', 1e5), ...put(t, m, { 1: 'a', 2: 'a', 3: 'b', 4: 'b', 5: '0', 7: 'o', 8: 'v' })], 'o');
    expect(at(0)).toBeCloseTo(2.5, 2);
    expect(at(2)).toBeCloseTo(2.5 + 2 * k, 2);
    expect(at(-2)).toBeCloseTo(2.5 - 2 * k, 2);
  });
});

describe('light and heat', () => {
  it('a photodiode and a phototransistor conduct more in light', () => {
    const pd = (light: number) => 5 - dc([V('p', 5), R('p', 'k', 1e4), ...put('photodiode', undefined, { a: '0', k: 'k' }, { light })], 'k');
    expect(pd(0)).toBeLessThan(0.01);
    expect(pd(1)).toBeCloseTo(1, 1);
    const pt = (light: number) => dc([V('p', 5), R('p', 'c', 1e4), ...put('phototransistor', undefined, { c: 'c', e: '0' }, { light })], 'c');
    expect(pt(0)).toBeGreaterThan(4.9);
    expect(pt(1)).toBeLessThan(0.5);
  });
  it('a solar panel: its open voltage and its short-circuit current, less in the shade', () => {
    const at = (load: number, light: number) => dc([R('p', '0', load), ...put('solar', undefined, { pos: 'p', neg: '0' }, { panel: '5 V 0.1 A', light })], 'p');
    expect(at(1e6, 1)).toBeGreaterThan(5.7);
    expect(at(1e6, 1)).toBeLessThan(6.1);
    expect(at(1, 1)).toBeCloseTo(0.1, 2);
    expect(at(1, 0.3)).toBeCloseTo(0.03, 2);
    expect(at(1e4, 0)).toBeCloseTo(0, 3);
  });
  it('a filament takes its rated current when hot and far more than its share when cold', () => {
    const amps = (v: number) => dc([V('p', v), R('p', 'a', 0.1), ...put('lamp', undefined, { a: 'a', b: '0' }, { bulb: '6 V 100 mA' })], 'a');
    expect((6 - amps(6)) / 0.1).toBeCloseTo(0.1, 2);
    expect((0.05 - amps(0.05)) / 0.1).toBeGreaterThan(0.005);
    expect(dc([V('p', 6), R('p', 'a', 1), ...put('lamp', undefined, { a: '0', b: 'a' })], 'a')).toBeGreaterThan(5.8);
  });
  it('a supercapacitor charges slowly', () => {
    const v = run([V('p', 5), R('p', 'c', 50), ...put('supercap', undefined, { pos: 'c', neg: '0' }, { capacitance: 0.047 })], 4.7, 0.01).v('c');
    expect(v).toBeGreaterThan(3);
    expect(v).toBeLessThan(4.6);
  });
});
