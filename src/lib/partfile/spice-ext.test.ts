// The fuller SPICE reader (expressions, parameters, includes, controlled and behavioural sources, switches,
// coupled inductors) and the built-in macromodels, checked against ngspice.
//
// Reference values: ngspice 42, the same decks wrapped as `X0 0 TB` with `.op` (or `.tran … linearize` on a 10 ns /
// 1 µs grid), printed with `print`. The op-amp core is OPCORE from parts/models.ts.
import { describe, it, expect } from 'vitest';
import { constant, compile, parse, emptyScope, ExprError } from './expr';
import { parseSpice, translate, SpiceError } from './spice';
import { run, trace } from '../engine/netlist';
import { OPAMP_LIB, OPAMP_MODELS } from '../parts/models';
import type { SimElement } from '../parts/types';

const tb = (body: string, lib = '') => translate(`${lib}\n.subckt TB z\n${body}\n.ends`, ['0'], 'tb');

describe('expressions', () => {
  const v = (s: string, params: Record<string, number> = {}) => constant(parse(s), { params: new Map(Object.entries(params)), funcs: new Map() });
  it('precedence, powers, comparisons, the ternary operator and SPICE numbers', () => {
    expect(v('1+2*3')).toBe(7);
    expect(v('-2^2')).toBe(-4);
    expect(v('2**3**2')).toBe(512);
    expect(v('1k*2.2meg/1meg')).toBeCloseTo(2200);
    expect(v('a > 1 ? 10 : 20', { a: 2 })).toBe(10);
    expect(v('max(1, min(5, x))', { x: 7 })).toBe(5);
    expect(v('limit(7, 0, 5) + abs(-1) + sqrt(16)')).toBe(10);
    expect(v('table(1.5, 0, 0, 1, 10, 2, 20)')).toBe(15);
    expect(() => v('nope + 1')).toThrow(ExprError);
    expect(() => v('1 +')).toThrow(ExprError);
    expect(() => v('V(a)')).toThrow(/behavioural/);
  });
  it('derivatives by the unknowns (for Newton\'s method)', () => {
    const f = compile(parse('v(a)*v(a,b) + 3*i(vs) + exp(v(a))'), emptyScope());
    expect(f.probes.map((p) => `${p.what}(${p.nodes})`)).toEqual(['v(a)', 'v(a,b)', 'i(vs)']);
    const r = f.eval([2, 5, 1]);
    expect(r.v).toBeCloseTo(10 + 3 + Math.exp(2));
    expect([...r.d].map((x) => +x.toFixed(6))).toEqual([+(5 + Math.exp(2)).toFixed(6), 2, 3]);
  });
});

describe('SPICE preprocessor', () => {
  it('.param, .func, expressions in braces and subcircuit parameters', () => {
    const t = translate(
      `.param rbase=1k
.func double(x) {2*x}
.subckt DIV a b params: k=1
R1 a m {double(rbase)*k}
R2 m b {rbase}
.ends
.subckt TOP a b
X1 a b DIV k=3
X2 a b DIV params: k={rbase/500}
.ends`,
      ['p', 'n'],
      'top',
    );
    expect(t.elements.map((e) => e.params.resistance)).toEqual([6000, 1000, 4000, 1000]);
  });

  it('.include and .lib sections come from the other files given', () => {
    const files = new Map([
      ['models/diodes.lib', '.model DX D(IS=1n N=2)'],
      ['C:\\lib\\corners.lib', '.lib slow\n.model DY D(IS=1p)\n.endl\n.lib fast\n.model DY D(IS=1u)\n.endl'],
    ]);
    const lib = parseSpice('.include "diodes.lib"\n.lib corners.lib fast\n.subckt S a k\nD1 a k DX\nD2 a k DY\n.ends', files);
    expect(lib.models.get('dx')?.params).toMatchObject({ is: 1e-9, n: 2 });
    expect(lib.models.get('dy')?.params.is).toBe(1e-6);
    expect(() => parseSpice('.lib corners.lib typ', files)).toThrow(/no .lib section typ/);
    expect(() => parseSpice('.include other.lib')).toThrow(SpiceError);
  });

  it('node 0 inside a subcircuit is the part\'s ground pin when one is given', () => {
    const t = translate('.subckt S in out gnd\nR1 in out 1k\nR2 out 0 1k\n.ends', ['i', 'o', 'g'], undefined, {}, { ground: 'g' });
    expect(t.elements[1].pins).toEqual(['o', 'g']);
  });
});

describe('controlled sources, switches and coupled inductors against ngspice', () => {
  it('E, G, F, H, B, POLY(1), TABLE, I and S in one operating point', () => {
    const t = tb(
      `V1 a z 1
R1 a b {r0}
R2 b z 1k
E1 e z b z {gain}
Re e z 1k
G1 z g b z 1m
Rg g z 1k
Vs a s 0
Rs s z 500
F1 z f Vs 2
Rf f z 1k
H1 h z Vs 100
Rh h z 1k
B1 bb z V={sq(v(b,z))*10 + i(Vs)*100}
Rb bb z 1k
E2 p z POLY(1) b z 0.5 2 1
Rp p z 1k
G2 z t TABLE {v(b,z)} = (0,0) (1,1m)
Rt t z 1k
I1 z ii 1m
Ri ii z 2k
S1 sw z a z SMOD
Rsw a2 sw 1k
V2 a2 z 5
.model SMOD SW(VT=0.5 VH=0 RON=10 ROFF=1meg)`,
      '.param gain=2 r0={1k*gain}\n.func sq(x) {x*x}',
    );
    const r = run(t.elements, 1e-4, 1e-5);
    const ngspice = { b: 0.3333333, e: 0.6666667, g: 0.3333333, f: 4, h: 0.2, bb: 1.311111, p: 1.277778, t: 0.3333333, ii: 2, sw: 0.04950495 };
    for (const [node, v] of Object.entries(ngspice)) expect(r.v(`~${node}`), node).toBeCloseTo(v, 5);
  });

  it('a transformer (K) driven by a sine (SIN)', () => {
    const t = tb('V1 a z SIN(0 10 1k)\nR1 a p 10\nL1 p z 10m\nL2 s z 2.5m\nK1 L1 L2 0.99\nRL s z 100');
    expect(t.elements.some((e) => e.kind === 'coupled_inductor')).toBe(true);
    const out = trace(t.elements, ['~s'], 2e-3, 1e-6);
    const ngspice: [number, number][] = [[1.25e-3, 4.503426], [1.5e-3, -0.888057], [1.75e-3, -4.85274], [2e-3, 0.6143816]];
    for (const [time, v] of ngspice) expect(out[Math.round(time / 1e-6) - 1].v[0]).toBeCloseTo(v, 1);
  });
});

describe('op-amp macromodel against ngspice', () => {
  it('non-inverting amplifier, gain 11 (LM358-like core on 9 V)', () => {
    const t = tb('V1 vcc z 9\nVin inp z 0.3\nX1 inp inn vcc z out OPCORE aol=100k gbw=1meg vhi=1.5 vlo=0.005\nR1 out inn 10k\nR2 inn z 1k', OPAMP_LIB);
    const r = run(t.elements, 2e-3, 1e-6);
    expect(r.v('~out')).toBeCloseTo(3.30013, 4); // ngspice 3.300130
    expect(r.v('~inn')).toBeCloseTo(0.3000118, 6);
  });

  it('the LM358 output stops 1.5 V below the supply', () => {
    const t = tb('V1 vcc z 9\nVin inp z 1\nX1 inp inn vcc z out LM358\nR1 out inn 10k\nR2 inn z 1k', OPAMP_LIB);
    expect(run(t.elements, 5e-3, 1e-5).v('~out')).toBeCloseTo(7.459314, 4); // ngspice 7.459314 (7.5 V less the drop on ROUT)
  });

  it('a TL072-like follower answers a 5 V step within its 3 MHz bandwidth', () => {
    const t = tb('V1 vcc z 15\nVin inp z PULSE(4 9 10u 10n 10n 40u 100u)\nX1 inp out vcc z out OPCORE aol=200k gbw=3meg sr=1g vhi=1.5 vlo=1.5 iq=1.4m rin=1e12\nRL out z 10k', OPAMP_LIB);
    const out = trace(t.elements, ['~out'], 10.5e-6, 1e-8);
    const at = (time: number) => out[Math.round(time / 1e-8) - 1].v[0];
    // ngspice: 6.845 V at 10.05 µs, 8.159 at 10.1, 8.872 at 10.2, 8.997 at 10.4
    for (const [time, v] of [[10.05e-6, 6.845311], [10.1e-6, 8.158782], [10.2e-6, 8.871775], [10.4e-6, 8.997014]]) expect(Math.abs(at(time) - v), `${time}`).toBeLessThan(0.1);
  });

  // ngspice: the TL072 subcircuit as a follower on ±15 V with 10 kΩ, a 100 kHz square of ±5 V (10 ns edges).
  // Its output slews at 13 V/µs: −3.710 V at 0.1 µs, +0.171 at 0.4, 3.833 V at 5.1 µs, −4.817 at 5.8.
  const TL072_SLEW: [number, number][] = [[1e-7, -3.70981], [2e-7, -2.41625], [4e-7, 0.1708325], [6e-7, 2.757868], [8e-7, 4.846572], [5.1e-6, 3.832804], [5.2e-6, 2.539242], [5.4e-6, -0.0478449], [5.6e-6, -2.63488], [5.8e-6, -4.81669], [6e-6, -4.99572]];
  it('the TL072 slews at 13 V/µs: the op-amp element follows ngspice', () => {
    const els: SimElement[] = [
      { kind: 'voltage_source', pins: ['vcc', '0'], params: { voltage: 15 } },
      { kind: 'voltage_source', pins: ['0', 'vee'], params: { voltage: 15 } },
      { kind: 'pulse_source', pins: ['in', '0'], params: { v1: -5, v2: 5, td: 0, tr: 1e-8, tf: 1e-8, pw: 5e-6, per: 1e-5 } },
      { kind: 'opamp_unit', pins: ['in', 'out', 'vcc', 'vee', 'out'], params: { ...OPAMP_MODELS.TL072 } },
      { kind: 'resistor', pins: ['out', '0'], params: { resistance: 1e4 } },
    ];
    const out = trace(els, ['out'], 6e-6, 1e-8);
    for (const [time, v] of TL072_SLEW) expect(Math.abs(out[Math.round(time / 1e-8) - 1].v[0] - v), `${time}`).toBeLessThan(0.05);
  });
  it('the same subcircuit in the simulator slews alike (falling edge; it starts from 0 V, ngspice from −5 V)', () => {
    const t = tb('V1 vcc z 15\nV2 z vee 15\nVin in z PULSE(-5 5 0 10n 10n 5u 10u)\nX1 in out vcc vee out TL072\nRL out z 10k', OPAMP_LIB);
    const out = trace(t.elements, ['~out'], 6e-6, 1e-8);
    for (const [time, v] of TL072_SLEW.filter(([time]) => time > 5e-6)) expect(Math.abs(out[Math.round(time / 1e-8) - 1].v[0] - v), `${time}`).toBeLessThan(0.05);
  });
});
