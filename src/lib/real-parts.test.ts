// Real diodes, transistors, op-amps, regulators and other analog parts: each model does what its datasheet values say.
import { describe, expect, it } from 'vitest';
import { run, trace } from './engine/netlist';
import { PART, PARTS, VARIANTS } from './parts';
import type { Params, SimElement } from './parts/types';

/** The elements of a part with its pins on the given nodes (its inner nodes and free pins get names of their own). */
const put = (type: string, model: string | undefined, nodes: Record<string, string>, p: Params = {}): SimElement[] => {
  const def = PART[type];
  return def.sim({ ...def.defaults, ...p, ...(model && { model }) }).map((e) => ({ ...e, pins: e.pins.map((q) => q && (nodes[q] ?? `${type}.${q}`)) }));
};
const V = (a: string, volts: number, b = '0'): SimElement => ({ kind: 'voltage_source', pins: [a, b], params: { voltage: volts } });
const R = (a: string, b: string, resistance: number): SimElement => ({ kind: 'resistor', pins: [a, b], params: { resistance } });
const models = (type: string) => PART[type].models!.map((m) => m.id);
const all = (types: string[]) => types.flatMap((t) => models(t).map((m) => [t, m] as [string, string]));

describe('catalog', () => {
  it('no model number is in two part types, and every real part says what it takes', () => {
    const ids = [...PARTS, ...VARIANTS].flatMap((d) => (d.models ?? []).filter((m) => m.id !== 'generic').map((m) => m.id));
    // These four are sold bare and on a small board, which are two part types.
    expect(ids.filter((id, k) => ids.indexOf(id) !== k)).toEqual(['LCD1602', 'LCD2004', 'DHT11', 'DHT22']);
    expect(ids.length).toBeGreaterThan(350);
  });
});

describe('transistors', () => {
  it.each(all(['transistor', 'npn_ebc', 'npn_ecb', 'npn_126', 'npn_220']))('%s %s: no base current, no collector current; with one it saturates', (t, m) => {
    const at = (vb: number) => run([V('p', 5), V('in', vb), R('p', 'c', 100), R('in', 'b', 470), ...put(t, m, { c: 'c', b: 'b', e: '0' })], 1e-4).v('c');
    expect(at(0)).toBeGreaterThan(4.9);
    expect(at(5)).toBeLessThan(1.1);
  });
  it.each(all(['pnp', 'pnp_ebc', 'pnp_ecb', 'pnp_126', 'pnp_220']))('%s %s: conducts when its base is pulled below the emitter', (t, m) => {
    const at = (vb: number) => run([V('p', 5), V('in', vb), R('c', '0', 100), R('in', 'b', 470), ...put(t, m, { c: 'c', b: 'b', e: 'p' })], 1e-4).v('c');
    expect(at(5)).toBeLessThan(0.1);
    expect(at(0)).toBeGreaterThan(3.9);
  });
  it('the gain of a Darlington is the product of its two transistors', () => {
    const r = run([V('p', 10), R('p', 'c', 100), { kind: 'current_source', pins: ['b', '0'], params: { current: 1e-6 } }, ...put('transistor', 'BC517', { c: 'c', b: 'b', e: '0' })], 1e-4);
    expect((10 - r.v('c')) / 100).toBeGreaterThan(0.02);
    expect((10 - r.v('c')) / 100).toBeLessThan(0.06);
  });
  it.each(all(['mosfet', 'mosfet_sgd', 'mosfet220']).filter(([, m]) => m !== 'generic'))('%s %s: on-resistance as given', (t, m) => {
    const rds = /about ([\d.]+) (m?)Ω/.exec(PART[t].models!.find((x) => x.id === m)!.values!);
    const at = (vg: number) => { const r = run([V('p', 5), V('g', vg), R('p', 'd', 100), ...put(t, m, { d: 'd', g: 'g', s: '0' })], 1e-4).v('d'); return (r * 100) / (5 - r); };
    expect(at(0)).toBeGreaterThan(1e6);
    if (rds) expect(at(m === 'BS107' || m.startsWith('IRL') && m !== 'IRLB8721' ? 5 : 10)).toBeLessThan((+rds[1] / (rds[2] ? 1000 : 1)) * 1.4);
    else expect(at(10)).toBeLessThan(5);
  });
  it.each(all(['pmos', 'pmos_sgd', 'pmos220']))('%s %s: on with the gate at −, off with it at +', (t, m) => {
    const at = (vg: number) => run([V('p', 10), V('g', vg), R('d', '0', 1000), ...put(t, m, { d: 'd', g: 'g', s: 'p' })], 1e-4).v('d');
    expect(at(10)).toBeLessThan(0.1);
    expect(at(0)).toBeGreaterThan(9.5);
  });
  it.each(all(['jfet', 'jfet_dgs', 'jfet_gsd', 'pjfet']))('%s %s: IDSS with the gate at the source, nothing beyond pinch-off', (t, m) => {
    const s = t === 'pjfet' ? -1 : 1;
    const idss = +/IDSS = ([\d.]+)/.exec(PART[t].models!.find((x) => x.id === m)!.values!)![1];
    const at = (vg: number) => (Math.abs(run([V('p', 15 * s), V('g', vg), R('p', 'd', 1), ...put(t, m, { d: 'd', g: 'g', s: '0' })], 1e-4).v('d') - 15 * s)) * 1000;
    expect(at(0)).toBeGreaterThan(idss * 0.95);
    expect(at(0)).toBeLessThan(idss * 1.15);
    expect(at(-8 * s)).toBeLessThan(0.01);
  });
});

describe('diodes', () => {
  it.each(all(['diode', 'diode3a']))('%s %s conducts one way', (t, m) => {
    const at = (v: number) => run([V('p', v), R('p', 'a', 1000), ...put(t, m, { a: 'a', k: '0' })], 1e-4).v('a');
    expect(at(5)).toBeGreaterThan(0.1);
    expect(at(5)).toBeLessThan(0.8);
    expect(at(-5)).toBeLessThan(-4.8);
  });
  it.each(all(['zener', 'zener1w']).filter(([, m]) => m !== 'generic'))('%s %s holds its voltage', (t, m) => {
    const vz = +/([\d.]+) V/.exec(PART[t].models!.find((x) => x.id === m)!.about)![1];
    const v = run([V('p', vz + 5), R('p', 'k', 1000), ...put(t, m, { a: '0', k: 'k' })], 1e-4).v('k');
    expect(Math.abs(v - vz)).toBeLessThan(0.15 + vz * 0.02);
  });
});

const UNITS: Record<string, [inp: string, inn: string, out: string][]> = {
  opamp: [['3', '2', '6']], lm358: [['3', '2', '1'], ['5', '6', '7']], opamp4: [['3', '2', '1'], ['5', '6', '7'], ['10', '9', '8'], ['12', '13', '14']],
};
const RAILS: Record<string, [string, string]> = { opamp: ['7', '4'], lm358: ['8', '4'], opamp4: ['4', '11'], lm393: ['8', '4'], lm339: ['3', '12'] };
describe('op-amps and comparators', () => {
  it.each(all(['opamp', 'lm358', 'opamp4']))('%s %s: every amplifier amplifies three times', (t, m) => {
    const v = m.startsWith('MCP') ? 2.5 : 9;
    const [plus, minus] = RAILS[t];
    UNITS[t].forEach(([inp, inn, out]) => {
      const nodes = { [plus]: 'vp', [minus]: 'vn', [inp]: 'in', [inn]: 'fb', [out]: 'out' };
      const r = run([V('vp', v), V('vn', -v), V('in', 0.5), R('out', 'fb', 20e3), R('fb', '0', 10e3), ...put(t, m, nodes)], 2e-3, 2e-6);
      expect(r.v('out')).toBeCloseTo(1.5, 1);
    });
  });
  it.each([...all(['lm393']), ...all(['lm339'])])('%s %s: every output pulls low when IN− is higher', (t, m) => {
    const [plus, minus] = RAILS[t];
    const units = t === 'lm393' ? [['3', '2', '1'], ['5', '6', '7']] : [['5', '4', '2'], ['7', '6', '1'], ['9', '8', '14'], ['11', '10', '13']];
    for (const [inp, inn, out] of units)
      for (const high of [true, false]) {
        const r = run([V('vp', 5), V('a', high ? 2 : 1), V('b', 1.5), R('vp', 'out', 10e3), ...put(t, m, { [plus]: 'vp', [minus]: '0', [inp]: 'a', [inn]: 'b', [out]: 'out' })], 1e-3, 1e-5);
        if (high) expect(r.v('out')).toBeGreaterThan(4.5);
        else expect(r.v('out')).toBeLessThan(0.5);
      }
  });
});

describe('timers', () => {
  const swings = (els: SimElement[]) => { const v = trace(els, ['out'], 0.03, 2e-5).map((x) => x.v[0]); return v.filter((x, k) => k && x > 1.5 && v[k - 1] <= 1.5).length; };
  const rc = (vcc: number) => [V('vcc', vcc), R('vcc', 'dis', 10e3), R('dis', 'thr', 68e3), { kind: 'capacitor', pins: ['thr', '0'], params: { capacitance: 1e-8 } }];
  it('both halves of the NE556 oscillate at 1.44 / ((R1 + 2 R2) C)', () => {
    for (const n of [{ 1: 'dis', 2: 'thr', 6: 'thr', 4: 'vcc', 5: 'out' }, { 13: 'dis', 12: 'thr', 8: 'thr', 10: 'vcc', 9: 'out' }] as Record<string, string>[]) {
      const f = swings([...rc(5), ...put('ne556', undefined, { ...n, 7: '0', 14: 'vcc' })]) / 0.03;
      expect(f).toBeGreaterThan(850);
      expect(f).toBeLessThan(1100);
    }
  });
  it('the CMOS 555 runs from 3 V', () => {
    const n = { 1: '0', 2: 'thr', 3: 'out', 4: 'vcc', 6: 'thr', 7: 'dis', 8: 'vcc' };
    expect(swings([...rc(3), ...put('ne555', 'TLC555', n)])).toBeGreaterThan(20);
  });
});

describe('regulators and references', () => {
  it.each(all(['l7805', 'reg78l', 'reg1117', 'regldo']))('%s %s gives its voltage', (t, m) => {
    const v = +/([\d.]+) V/.exec(PART[t].models!.find((x) => x.id === m)!.about)![1];
    expect(run([V('in', v + 3), R('out', '0', 1000), ...put(t, m, { in: 'in', gnd: '0', out: 'out' })], 1e-3, 1e-5).v('out')).toBeCloseTo(v, 1);
  });
  it.each(all(['reg79', 'reg79l']))('%s %s gives its negative voltage, and less when the input is too close', (t, m) => {
    const v = +/−([\d.]+) V/.exec(PART[t].models!.find((x) => x.id === m)!.about)![1];
    const at = (vin: number) => run([V('in', vin), R('out', '0', 100), ...put(t, m, { in: 'in', gnd: '0', out: 'out' })], 1e-3, 1e-5).v('out');
    expect(at(-v - 4)).toBeCloseTo(-v, 2);
    expect(at(-v)).toBeCloseTo(-v + (t === 'reg79' ? 1.5 : 1.7), 1);
    expect(at(0)).toBeCloseTo(0, 3);
  });
  it('LM317 family and LM337: 1.25 V · (1 + R2/R1)', () => {
    for (const [t, m, s] of [['lm317', 'LM317', 1], ['lm317', 'LM350', 1], ['lm317', 'LM338', 1], ['lm317l', 'LM317L', 1], ['lm337', 'LM337', -1]] as const)
      expect(run([V('in', 12 * s), R('out', 'adj', 240), R('adj', '0', 720), ...put(t, m, { in: 'in', adj: 'adj', out: 'out' })], 1e-3, 1e-5).v('out')).toBeCloseTo(5 * s, 1);
  });
  it('TL431 and LM385 hold their reference voltage', () => {
    expect(run([V('p', 9), R('p', 'k', 1000), ...put('tl431', undefined, { ref: 'k', anode: '0', cathode: 'k' })], 1e-3, 1e-5).v('k')).toBeCloseTo(2.5, 1);
    for (const [m, v] of [['LM385Z-2.5', 2.5], ['LM385Z-1.2', 1.235], ['LM4040AIZ-2.5', 2.5], ['LM4040AIZ-4.1', 4.096], ['LM4040AIZ-5.0', 5]] as const)
      expect(run([V('p', 9), R('p', 'k', 10e3), ...put('lm385', m, { a: '0', k: 'k' })], 1e-3, 1e-5).v('k')).toBeCloseTo(v, 1);
  });
});

describe('drivers, optocouplers, sensors', () => {
  it('ULN2003 and ULN2803: each input pulls its own output low', () => {
    for (const [t, n, gnd] of [['uln2003', 7, '8'], ['uln2803', 8, '9']] as const)
      for (let k = 1; k <= n; k++) {
        const pins = { [k]: 'in', [2 * n + 3 - k]: 'out', [gnd]: '0' };
        const at = (v: number) => run([V('p', 12), V('in', v), R('p', 'out', 1000), ...put(t, undefined, pins)], 1e-3, 1e-5).v('out');
        expect(at(5)).toBeLessThan(1);
        expect(at(0)).toBeGreaterThan(11.5);
      }
  });
  it('L293D turns a motor both ways', () => {
    const at = (a: number, b: number) => { const r = run([V('l', 5), V('m', 9), V('a', a), V('b', b), R('x', 'y', 50), ...put('l293d', undefined, { 1: 'l', 2: 'a', 3: 'x', 4: '0', 6: 'y', 7: 'b', 8: 'm', 16: 'l' })], 1e-3, 1e-5); return r.v('x') - r.v('y'); };
    expect(at(5, 0)).toBeGreaterThan(7);
    expect(at(0, 5)).toBeLessThan(-7);
    expect(at(0, 0)).toBeCloseTo(0, 1);
  });
  it('LM386 amplifies 20 or 200 times around half the supply', () => {
    for (const gain of [20, 200]) {
      const at = (v: number) => run([V('p', 9), V('in', v), R('out', '0', 1e4), ...put('lm386', undefined, { 2: '0', 3: 'in', 4: '0', 5: 'out', 6: 'p' }, { gain })], 5e-3, 1e-5).v('out');
      expect(at(0)).toBeCloseTo(4.5, 1);
      expect((at(0.01) - at(0)) / 0.01).toBeGreaterThan(gain * 0.9);
      expect((at(0.01) - at(0)) / 0.01).toBeLessThan(gain * 1.1);
    }
  });
  it.each(all(['pc817', 'opto6']))('%s %s: the collector current is the given share of the LED current', (t, m) => {
    const ctr = +/ratio (\d+)/.exec(PART[t].models!.find((x) => x.id === m)!.about)![1] / 100;
    const [e, c] = t === 'pc817' ? ['3', '4'] : ['4', '5'];
    const r = run([V('p', 5), R('p', 'a', 1000), V('q', 12), R('q', 'c', 100), ...put(t, m, { 1: 'a', 2: '0', [c]: 'c', [e]: '0' })], 1e-3, 1e-5);
    const share = (12 - r.v('c')) / 100 / ((5 - r.v('a')) / 1000);
    expect(share).toBeGreaterThan(ctr * 0.9);
    expect(share).toBeLessThan(ctr * 1.2);
  });
  it('LM35 and TMP36 give 10 mV per °C, and nothing without a supply', () => {
    const at = (m: string, temp: number, v = 5) => run([V('p', v), R('out', '0', 1e6), ...put('lm35', m, { vs: 'p', out: 'out', gnd: '0' }, { temp })], 1e-3, 1e-5).v('out');
    expect(at('LM35', 40)).toBeCloseTo(0.4, 3);
    expect(at('TMP36', 40)).toBeCloseTo(0.9, 3);
    expect(at('LM35', 40, 0)).toBeCloseTo(0, 3);
  });
});
