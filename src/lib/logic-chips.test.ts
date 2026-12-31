// The digital chips made of data (parts/logic-chips.ts): what each does, checked on its logic alone against numbers
// worked out here, and a few of them on a board through the engine. Gates are in digital.test.ts.
import { describe, expect, it } from 'vitest';
import { trace } from './engine/netlist';
import { LOGIC_FNS, inputsOf, type Lv } from './engine/logicunit';
import { PART } from './parts';
import { LOGIC_CHIPS } from './parts/logic-chips';
import { familyThresholds } from './levels';
import { symbolOf } from './schematic/symbols';

/** A chip on its own: `set` changes inputs (all start at `start`), `pulse` moves a pin away and back. */
function chip(type: string, start: Lv = {}) {
  const f = LOGIC_FNS[`logic_${type}`];
  let i: Lv = { ...Object.fromEntries(inputsOf(f).map((p) => [p, 0])), ...start };
  let s: Lv = { ...f.init };
  const set = (to: Lv) => {
    for (const p in to) if (!f.pins.includes(p)) throw new Error(`${type} has no pin ${p}`);
    const now = { ...i, ...to };
    if (f.next) s = f.next(s, now, i);
    i = now;
  };
  set({});
  const y = () => f.y(i, s);
  return { set, y, pulse: (p: string) => (set({ [p]: 1 - i[p] }), set({ [p]: 1 - i[p] })), num: (...pins: string[]) => pins.reduce((n, p, k) => n + (y()[p]! << k), 0), links: () => f.links!(i) };
}
const pins = (pre: string, a: number, b: number) => Array.from({ length: b - a + 1 }, (_, k) => `${pre}${a + k}`);
const put = (names: string[], n: number): Lv => Object.fromEntries(names.map((p, k) => [p, (n >> k) & 1]));
const Q = ['QA', 'QB', 'QC', 'QD'];
const count = (c: ReturnType<typeof chip>, clk: string, out: string[], n: number) => Array.from({ length: n }, () => (c.pulse(clk), c.num(...out)));
const from1 = (n: number, mod: number) => Array.from({ length: n }, (_, k) => (k + 1) % mod);

describe('counters', () => {
  it('synchronous: 74HC160 counts 0–9, 74HC163 0–15 and clears on the clock', () => {
    const run = { '/CLR': 1, '/LOAD': 1, ENP: 1, ENT: 1 };
    expect(count(chip('74hc160', run), 'CLK', Q, 12)).toEqual(from1(12, 10));
    const c = chip('74hc163', run);
    expect(count(c, 'CLK', Q, 18)).toEqual(from1(18, 16));
    c.set({ '/CLR': 0 });
    expect(c.num(...Q)).toBe(2);
    c.pulse('CLK');
    expect(c.num(...Q)).toBe(0);
    c.set({ '/CLR': 1, '/LOAD': 0, ...put(['A', 'B', 'C', 'D'], 15) });
    c.pulse('CLK');
    expect([c.num(...Q), c.y().RCO]).toEqual([15, 1]);
  });
  it('74HC162 counts 0–9 and clears on the clock', () => {
    const c = chip('74hc162', { '/CLR': 1, '/LOAD': 1, ENP: 1, ENT: 1 });
    expect(count(c, 'CLK', Q, 12)).toEqual(from1(12, 10));
    c.set({ '/CLR': 0 });
    expect(c.num(...Q)).toBe(2);
    c.pulse('CLK');
    expect(c.num(...Q)).toBe(0);
  });
  it('up and down: 74HC191, 74HC192, 74HC193, CD4510, CD4516', () => {
    const a = chip('74hc191', { '/LOAD': 1 });
    expect(count(a, 'CLK', Q, 3)).toEqual([1, 2, 3]);
    a.set({ 'D/U': 1 });
    expect(count(a, 'CLK', Q, 5)).toEqual([2, 1, 0, 15, 14]);
    for (const [type, top] of [['74hc192', 9], ['74hc193', 15]] as const) {
      const c = chip(type, { UP: 1, DOWN: 1, '/LOAD': 1 });
      expect(count(c, 'UP', Q, 2)).toEqual([1, 2]);
      expect(count(c, 'DOWN', Q, 3)).toEqual([1, 0, top]);
      c.set({ UP: 0 });
      expect(c.y()['/CO']).toBe(0);
    }
    for (const [type, mod] of [['cd4510', 10], ['cd4516', 16]] as const) {
      const c = chip(type, { 'U/D': 1 });
      expect(count(c, 'CLK', pins('Q', 1, 4), mod + 1)).toEqual(from1(mod + 1, mod));
      c.set({ 'U/D': 0 });
      expect(count(c, 'CLK', pins('Q', 1, 4), 2)).toEqual([0, mod - 1]);
    }
  });
  it('ripple: 7490 and 7493 with QA joined to CKB, 74HC390, 74HC393, CD4518, CD4520', () => {
    for (const [type, mod] of [['74ls90', 10], ['74ls93', 16]] as const) {
      const c = chip(type);
      const seen: number[] = [];
      for (let k = 0; k < 18; k++) c.pulse('/CKA'), c.set({ '/CKB': c.y().QA! }), seen.push(c.num(...Q));
      expect(seen).toEqual(from1(18, mod));
      c.set({ 'R0(1)': 1, 'R0(2)': 1 });
      expect(c.num(...Q)).toBe(0);
    }
    const nine = chip('74ls90', { 'R9(1)': 1, 'R9(2)': 1 });
    expect(nine.num(...Q)).toBe(9);
    const d = chip('74hc390');
    const seen: number[] = [];
    for (let k = 0; k < 12; k++) d.pulse('/2CKA'), d.set({ '/2CKB': d.y()['2QA']! }), seen.push(d.num(...Q.map((q) => `2${q}`)));
    expect(seen).toEqual(from1(12, 10));
    expect(count(chip('74hc393'), '/2CLK', Q.map((q) => `2${q}`), 17)).toEqual(from1(17, 16));
    expect(count(chip('cd4518', { '1EN': 1 }), '1CLK', pins('1Q', 1, 4), 11)).toEqual(from1(11, 10));
    expect(count(chip('cd4520', { '2EN': 1 }), '2CLK', pins('2Q', 1, 4), 17)).toEqual(from1(17, 16));
  });
  it('long ones divide the clock by 2ⁿ at Qn', () => {
    for (const [type, n] of [['cd4020', 14], ['cd4024', 7], ['cd4040', 12]] as const) {
      const c = chip(type);
      for (let k = 0; k < 2 ** (n - 1) - 1; k++) c.pulse('/CLK');
      expect(c.y()[`Q${n}`], type).toBe(0);
      c.pulse('/CLK');
      expect([c.y()[`Q${n}`], c.y().Q1], type).toEqual([1, 0]);
    }
  });
  it('CD4022 moves one high output along', () => {
    const c = chip('cd4022');
    for (let k = 1; k < 10; k++) c.pulse('CLK'), expect(c.num(...pins('Q', 0, 7))).toBe(1 << k % 8);
  });
});

describe('flip-flops, latches and registers', () => {
  it('JK flip-flops hold, set, clear and toggle on their clock edge', () => {
    for (const [type, j, k, clk, q, rest] of [
      ['74hc73', '1J', '1K', '/1CLK', '1Q', { '/1CLR': 1, '/2CLR': 1 }], ['74hc107', '2J', '2K', '/2CLK', '2Q', { '/1CLR': 1, '/2CLR': 1 }],
      ['74hc112', '1J', '1K', '/1CLK', '1Q', { '/1CLR': 1, '/1PRE': 1 }], ['cd4027', 'J2', 'K2', 'CLK2', 'Q2', {}],
      ['74ls76', '2J', '2K', '/2CLK', '2Q', { '/1CLR': 1, '/1PRE': 1, '/2CLR': 1, '/2PRE': 1 }],
    ] as const) {
      const c = chip(type, { ...rest });
      const step = (a: number, b: number) => (c.set({ [j]: a, [k]: b }), c.pulse(clk), c.y()[q]);
      expect([step(1, 0), step(0, 0), step(0, 1), step(1, 1), step(1, 1)], type).toEqual([1, 1, 0, 1, 0]);
    }
    const c = chip('74hc109', { '/1CLR': 1, '/1PRE': 1 });
    const step = (d: number) => (c.set({ '1J': d, '/1K': d }), c.pulse('1CLK'), c.y()['1Q']);
    expect([step(1), step(0), step(1)]).toEqual([1, 0, 1]); // J and /K joined: a D flip-flop
    c.set({ '/1CLR': 0 });
    expect([c.y()['1Q'], c.y()['/1Q']]).toEqual([0, 1]);
  });
  it('registers store on the clock edge, latches follow while LE is high, /OE turns the outputs off', () => {
    const d = (n: number) => Array.from({ length: n }, (_, k) => `${k + 1}D`);
    const q = (n: number) => Array.from({ length: n }, (_, k) => `${k + 1}Q`);
    for (const [type, n, value] of [['74hc174', 6, 41], ['74hc175', 4, 9], ['74hc273', 8, 165], ['74hc374', 8, 165], ['74hc574', 8, 90]] as const) {
      const c = chip(type, type < '74hc3' ? { '/CLR': 1 } : {});
      c.set(put(d(n), value));
      expect(c.num(...q(n)), type).toBe(0);
      c.pulse('CLK');
      c.set(put(d(n), 0));
      expect(c.num(...q(n)), type).toBe(value);
      if (type >= '74hc3') c.set({ '/OE': 1 }), expect(c.y(), type).toEqual({});
      else c.set({ '/CLR': 0 }), expect(c.num(...q(n)), type).toBe(0);
    }
    for (const type of ['74hc373', '74hc573']) {
      const c = chip(type, { LE: 1 });
      c.set(put(d(8), 60));
      expect(c.num(...q(8))).toBe(60);
      c.set({ LE: 0 });
      c.set(put(d(8), 3));
      expect(c.num(...q(8))).toBe(60);
    }
    const c = chip('74hc173', put(['1D', '2D', '3D', '4D'], 11));
    c.pulse('CLK');
    expect(c.num('1Q', '2Q', '3Q', '4Q')).toBe(11);
    c.set({ M: 1 });
    expect(c.y()).toEqual({});
  });
  it('74LS189 reads back (inverted) what was written at each address', () => {
    const c = chip('74ls189', { '/WE': 1 });
    for (let a = 0; a < 16; a++) c.set({ ...put(pins('A', 0, 3), a), ...put(pins('D', 1, 4), (a * 7) % 16) }), c.pulse('/WE');
    for (let a = 0; a < 16; a++) c.set(put(pins('A', 0, 3), a)), expect(c.num(...pins('/O', 1, 4))).toBe(15 - ((a * 7) % 16));
  });
});

describe('shift registers', () => {
  const bitsIn = [1, 0, 1, 1, 0, 0, 1, 0]; // 0xB2, first bit first
  it('serial in, parallel out: 74HC164, CD4015, CD4094', () => {
    const a = chip('74hc164', { '/CLR': 1, B: 1 });
    for (const b of bitsIn) a.set({ A: b }), a.pulse('CLK');
    expect(a.num(...pins('Q', 0, 7))).toBe(0xb2);
    const b4 = chip('cd4015');
    for (const b of bitsIn.slice(0, 4)) b4.set({ DB: b }), b4.pulse('CLKB');
    expect(b4.num('Q1B', 'Q2B', 'Q3B', 'Q4B')).toBe(0xb);
    const c = chip('cd4094', { OE: 1 });
    for (const b of bitsIn) c.set({ D: b }), c.pulse('CLK');
    expect(c.num(...pins('Q', 1, 8))).toBe(0);
    c.set({ STR: 1 });
    expect([c.num(...pins('Q', 1, 8)), c.y().QS]).toEqual([0xb2, 1]);
  });
  it('parallel in, serial out: 74HC165, CD4021 (the highest bit first)', () => {
    const a = chip('74hc165', put(pins('D', 0, 7), 0xb2));
    a.set({ '/PL': 1 });
    expect(bitsIn.map(() => { const q = a.y().Q7; a.pulse('CLK'); return q; })).toEqual(bitsIn);
    const c = chip('cd4021', { 'P/S': 1, ...put(pins('P', 1, 8), 0xb2) });
    c.set({ 'P/S': 0 });
    expect(bitsIn.map(() => { const q = c.y().Q8; c.pulse('CLK'); return q; })).toEqual(bitsIn);
  });
  it('74HC299 loads, shifts up and down, and lets go of its bus', () => {
    const IO = pins('IO', 0, 7);
    const c = chip('74hc299', { '/CLR': 1, S0: 1, S1: 1, ...put(IO, 0b10010110) });
    expect(c.y().IO0).toBeUndefined();
    c.pulse('CLK');
    c.set({ S1: 0, DSR: 1 });
    expect(c.num(...IO)).toBe(0b10010110);
    c.pulse('CLK');
    expect([c.num(...IO), c.y().Q0, c.y().Q7]).toEqual([0b00101101, 1, 0]);
    c.set({ S0: 0, S1: 1, DSL: 1 });
    c.pulse('CLK');
    expect(c.num(...IO)).toBe(0b10010110);
    c.set({ '/OE1': 1 });
    expect(c.y()).toEqual({ Q0: 0, Q7: 1 });
  });
  it('74HC194 loads, shifts right and left', () => {
    const c = chip('74hc194', { '/CLR': 1, S0: 1, S1: 1, ...put(['A', 'B', 'C', 'D'], 2) });
    c.pulse('CLK');
    c.set({ S1: 0 });
    c.pulse('CLK');
    expect(c.num(...Q)).toBe(4);
    c.set({ S0: 0, S1: 1 });
    c.pulse('CLK');
    c.pulse('CLK');
    expect(c.num(...Q)).toBe(1);
  });
});

describe('decoders, multiplexers, arithmetic', () => {
  it('decoders pick one output', () => {
    for (let n = 0; n < 16; n++) {
      const abcd = put(['A', 'B', 'C', 'D'], n);
      const low = (type: string, start: Lv, out: string[]) => out.filter((p) => chip(type, start).y()[p] === 0);
      expect(low('74hc138', { ...put(['A', 'B', 'C'], n), G1: 1 }, pins('/Y', 0, 7))).toEqual([`/Y${n % 8}`]);
      expect(low('74hc139', { ...put(['2A', '2B'], n), '/1G': 1 }, [...pins('/1Y', 0, 3), ...pins('/2Y', 0, 3)])).toEqual([`/2Y${n % 4}`]);
      expect(low('74hc154', abcd, pins('/Y', 0, 15))).toEqual([`/Y${n}`]);
      expect(low('74hc42', abcd, pins('/Y', 0, 9))).toEqual(n < 10 ? [`/Y${n}`] : []);
      expect(pins('Q', 0, 9).filter((p) => chip('cd4028', abcd).y()[p])).toEqual(n < 10 ? [`Q${n}`] : []);
    }
    expect(Object.values(chip('74hc138', {}).y())).not.toContain(0);
  });
  it('priority encoders give the highest input, inverted', () => {
    const nine = Object.fromEntries(pins('/I', 1, 9).map((p) => [p, 1]));
    expect(chip('74hc147', nine).num('/A', '/B', '/C', '/D')).toBe(15);
    expect(chip('74hc147', { ...nine, '/I3': 0, '/I7': 0 }).num('/A', '/B', '/C', '/D')).toBe(15 - 7);
    const eight = Object.fromEntries(pins('/I', 0, 7).map((p) => [p, 1]));
    const c = chip('74hc148', { ...eight, '/I2': 0, '/I5': 0 });
    expect([c.num('/A0', '/A1', '/A2'), c.y()['/GS'], c.y()['/EO']]).toEqual([2, 0, 1]);
    expect(chip('74hc148', eight).y()['/EO']).toBe(0);
  });
  it('multiplexers pass the selected input', () => {
    for (let n = 0; n < 8; n++) {
      const c = chip('74hc151', { ...put(['A', 'B', 'C'], n), [`D${n}`]: 1 });
      expect([c.y().Y, c.y()['/Y']]).toEqual([1, 0]);
      expect(chip('74hc153', { ...put(['A', 'B'], n), [`2C${n % 4}`]: 1 }).y()).toEqual({ '1Y': 0, '2Y': 1 });
    }
    for (const type of ['74hc157', '74hc257']) {
      expect(chip(type, { '1A': 1, '2B': 1 }).y()).toEqual({ '1Y': 1, '2Y': 0, '3Y': 0, '4Y': 0 });
      expect(chip(type, { '1A': 1, '2B': 1, 'A/B': 1 }).y()).toEqual({ '1Y': 0, '2Y': 1, '3Y': 0, '4Y': 0 });
    }
  });
  it('adders add and the comparator compares, for every pair of numbers', () => {
    for (let a = 0; a < 16; a++)
      for (let b = 0; b < 16; b++) {
        const ab = { ...put(pins('A', 1, 4), a), ...put(pins('B', 1, 4), b), C0: a & 1 };
        for (const type of ['74hc283', 'cd4008']) expect(chip(type, ab).num('S1', 'S2', 'S3', 'S4', 'C4')).toBe(a + b + (a & 1));
        const c = chip('74hc85', { ...put(pins('A', 0, 3), a), ...put(pins('B', 0, 3), b), 'IA=B': 1 }).y();
        expect([c['OA<B'], c['OA=B'], c['OA>B']]).toEqual([+(a < b), +(a === b), +(a > b)]);
      }
  });
  it('74LS181 adds, subtracts and does logic, 74HC688 finds equal bytes', () => {
    const F = pins('F', 0, 3);
    for (let a = 0; a < 16; a++)
      for (let b = 0; b < 16; b++) {
        const run = (s: number, m: number, cin: number) => { const c = chip('74ls181', { ...put(pins('A', 0, 3), a), ...put(pins('B', 0, 3), b), ...put(pins('S', 0, 3), s), M: m, '/CN': 1 - cin }); return { f: c.num(...F), carry: 1 - c.y()['/CN4']!, eq: c.y()['A=B'] }; };
        for (const cin of [0, 1]) expect(run(0b1001, 0, cin)).toMatchObject({ f: (a + b + cin) & 15, carry: +(a + b + cin > 15) });
        expect(run(0b0110, 0, 1)).toMatchObject({ f: (a - b) & 15, carry: +(a >= b) });
        expect(run(0b0110, 0, 0).eq).toBe(a === b ? undefined : 0);
        expect([run(0b1011, 1, 0).f, run(0b1110, 1, 0).f, run(0b0110, 1, 0).f, run(0, 1, 0).f]).toEqual([a & b, a | b, a ^ b, 15 - a]);
      }
    const c = chip('74hc688', { ...put(pins('P', 0, 7), 0xa5), ...put(pins('Q', 0, 7), 0xa5) });
    expect(c.y()['/P=Q']).toBe(0);
    c.set({ Q3: 1 });
    expect(c.y()['/P=Q']).toBe(1);
  });
  it('three-state buffers and the 74HC245 let go of their outputs', () => {
    expect(chip('74hc125', { '1A': 1, '/2OE': 1 }).y()).toMatchObject({ '1Y': 1, '2Y': undefined });
    expect(chip('74hc126', { '1A': 1, '1OE': 1 }).y()).toMatchObject({ '1Y': 1, '2Y': undefined });
    expect(chip('74hc240', { '1A2': 1, '/2OE': 1 }).y()).toMatchObject({ '1Y1': 1, '1Y2': 0, '2Y1': undefined });
    expect(chip('74hc244', { '1A2': 1, '/2OE': 1 }).y()).toMatchObject({ '1Y1': 0, '1Y2': 1, '2Y1': undefined });
    expect(chip('74hc541', { A3: 1 }).y()).toMatchObject({ Y3: 1, Y4: 0 });
    expect(chip('74hc540', { A3: 1 }).y()).toMatchObject({ Y3: 0, Y4: 1 });
    expect(chip('74hc541', { A3: 1, '/OE2': 1 }).y()).toEqual({});
    expect(chip('74hc245', { DIR: 1, A2: 1 }).y()).toMatchObject({ B1: 0, B2: 1 });
    expect(chip('74hc245', { B5: 1 }).y()).toMatchObject({ A5: 1, A6: 0 });
    expect(chip('74hc245', { '/OE': 1 }).y()).toEqual({});
  });
  it('analog switches join the selected pins', () => {
    expect(chip('cd4066', { '2C': 1 }).links()).toEqual([['2A', '2B']]);
    expect(chip('cd4051', { A: 1, C: 1 }).links()).toEqual([['X', 'X5']]);
    expect(chip('cd4051', { INH: 1 }).links()).toEqual([]);
    expect(chip('cd4052', { B: 1 }).links()).toEqual([['X', 'X2'], ['Y', 'Y2']]);
    expect(chip('cd4053', { B: 1 }).links()).toEqual([['X', 'X0'], ['Y', 'Y1'], ['Z', 'Z0']]);
  });
});

describe('through the engine', () => {
  const dc = (node: string, voltage: number) => ({ kind: 'voltage_source', pins: [node, '0'], params: { voltage } });
  const R = (a: string, b: string, resistance: number) => ({ kind: 'resistor', pins: [a, b], params: { resistance } });
  /** The part's element with its pins on nodes named after them. */
  const el = (type: string, nodes: Record<string, string>, model?: string) =>
    PART[type].sim({ ...PART[type].defaults, ...(model && { model }) }).map((e) => ({ ...e, pins: LOGIC_FNS[e.kind].pins.map((p) => nodes[p] ?? '') }));
  const last = <T>(l: T[]) => l[l.length - 1];

  it('a counter chain: 74HC393 clocked at 1 kHz halves the frequency at every output', () => {
    const clock = { kind: 'clock_gen', pins: ['clk', '0'], params: { frequency: 1000, vHigh: 5, vLow: 0 } };
    const seen = trace([dc('v', 5), clock, ...el('74hc393', { VCC: 'v', GND: '0', '/1CLK': 'clk', '1CLR': '0', '1QA': 'a', '1QB': 'b' }), R('a', '0', 1e4), R('b', '0', 1e4)], ['a', 'b'], 0.02, 2e-5);
    const edges = (k: number) => seen.filter((s, j) => j && s.v[k] > 2.5 && seen[j - 1].v[k] <= 2.5).length;
    expect(edges(0)).toBe(10);
    expect(edges(1)).toBe(5);
    expect(seen.every((s) => s.ok)).toBe(true);
  });
  it('the logic family sets the thresholds: 2.5 V on an input is read differently', () => {
    const y = (model: string, v: number) => last(trace([dc('v', 5), dc('a', v), ...el('74hc541', { VCC: 'v', GND: '0', '/OE1': '0', '/OE2': '0', A1: 'a', Y1: 'y' }, model), R('y', '0', 1e4)], ['y'], 1e-3, 1e-5)).v[0];
    expect(y('74LS541', 2.5)).toBeGreaterThan(4);
    expect(y('74HCT541', 2.5)).toBeGreaterThan(4);
    expect(y('74HC541', 4)).toBeGreaterThan(4);
    expect(y('74HC541', 1)).toBeLessThan(0.5);
    expect(y('74ACT541', 2.5)).toBeGreaterThan(4);
    expect(y('74AC541', 1)).toBeLessThan(0.5);
    expect(familyThresholds('ACT (TTL levels)', 5)).toMatchObject({ vih: 2, family: '74ACT' });
    expect(familyThresholds('AC (HC-CMOS)', 5)).toMatchObject({ vih: 3.5, family: '74AC' });
    expect(familyThresholds('HCT (TTL levels)', 5)).toMatchObject({ vih: 2, family: '74HCT' });
  });
  it('an open-collector output needs its pull-up; an analog switch passes a voltage between the rails', () => {
    const oc = (a: number) => last(trace([dc('v', 5), dc('a', a), R('v', 'y', 1e4), ...PART['74ls07'].sim({ model: '74LS07' }).map((e) => ({ ...e, pins: e.pins.map((p) => ({ 14: 'v', 7: '0', 1: 'a', 2: 'y' })[p] ?? '') }))], ['y'], 1e-3, 1e-5)).v[0];
    expect(oc(5)).toBeGreaterThan(4.9);
    expect(oc(0)).toBeLessThan(0.3);
    const sw = (c: number) => last(trace([dc('v', 9), dc('c', c), dc('in', 3), R('out', '0', 1e4), ...el('cd4066', { VDD: 'v', VSS: '0', '1C': 'c', '1A': 'in', '1B': 'out' })], ['out'], 1e-3, 1e-5)).v[0];
    expect(sw(9)).toBeCloseTo((3 * 1e4) / 10125, 2);
    expect(sw(0)).toBeCloseTo(0, 3);
  });
});

it('every chip has a symbol with all its pins, on different points, and text for each pin', () => {
  for (const d of LOGIC_CHIPS) {
    const at = Object.entries(symbolOf(d.type)!.pins);
    expect(at.map(([id]) => id).sort(), d.type).toEqual(d.pins.map((p) => p.id).sort());
    expect(new Set(at.map(([, [x, y]]) => `${x},${y}`)).size, d.type).toBe(at.length);
    for (const p of d.pins) expect(p.does, `${d.type} ${p.name}`).toBeTruthy();
    expect(d.models!.length).toBeGreaterThan(0);
  }
});
