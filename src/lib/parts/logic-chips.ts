// Digital chips described as data and run by one engine element (engine/logicunit.ts): gates with 3 to 8 inputs, XNOR,
// Schmitt, open-collector and three-state ones, flip-flops, latches, counters, shift registers, decoders,
// multiplexers, adders and analog switches of the 74 series and CMOS 4000. The chips with a model of their own in the
// engine are in chips.ts. A new chip = one entry here (pins in package order, what it does), its family in
// families.ts and its texts in lang/.
import { registerDeviceModel } from 'brownout';
import { defineLogic, inputsOf, type LogicFn, type Lv } from '../engine/logicunit';
import { addLogicKind, chip, familyModels, gateChip, type Gates } from './logic';
import type { PartDef } from './types';

const LIST: PartDef[] = [];
/** Schematic: input pins (left) and output pins (right) of the box chips, by part type. */
export const BOXES: Record<string, { left: [id: string, name: string][]; right: [id: string, name: string][]; vcc: string; gnd: string; title: string }> = {};

/** Pin names as listed: "1Y 1A 1B …"; a repeated NC gets a number so every name is there once. */
function pinList(text: string) {
  let nc = 0;
  return text.trim().split(/\s+/).map((p) => (p === 'NC' && nc++ ? `NC${nc}` : p));
}
const supplyPins = (pins: string[]) => ({ vcc: pins.find((p) => p === 'VCC' || p === 'VDD')!, gnd: pins.find((p) => p === 'GND' || p === 'VSS')! });
const kindOf = (type: string) => `logic_${type}`;

function define(type: string, f: LogicFn) {
  registerDeviceModel(defineLogic(kindOf(type), f));
  const ins = new Set(inputsOf(f));
  addLogicKind(kindOf(type), type, f.pins.map((id) => ({ id, function: id === f.vcc ? 'vcc' : id === f.gnd ? 'gnd' : f.out.includes(id) ? 'output' : ins.has(id) ? (f.bus?.includes(id) ? 'tri_state' : 'input') : id.startsWith('NC') ? 'nc' : 'io' })), !!f.schmitt);
}

// ---- Gates ----
const all = (v: number[]) => +v.every(Boolean);
const any = (v: number[]) => +v.some(Boolean);
const odd = (v: number[]) => v.reduce((a, b) => a ^ b, 0);
const GATE: Record<Gates['kind'], (v: number[]) => number> = {
  and: all, nand: (v) => 1 - all(v), or: any, nor: (v) => 1 - any(v), xor: odd, xnor: (v) => 1 - odd(v), not: (v) => 1 - v[0], schmitt: (v) => 1 - v[0], buffer: (v) => v[0],
};
/** A gate chip: its gates as pin numbers "inputs>output", its number of pins and supply pins. */
function gates(type: string, what: string, kind: Gates['kind'], list: string, o: { n?: number; vcc?: string; gnd?: string; open?: boolean; schmitt?: boolean; hc?: string; only?: string[] } = {}) {
  const n = o.n ?? 14;
  const [vcc, gnd] = [o.vcc ?? String(n), o.gnd ?? String(n / 2)];
  const g = list.split(' ').map((t) => t.replace('>', ',').split(','));
  const pins = Array.from({ length: n }, (_, k) => String(k + 1));
  const used = new Set([vcc, gnd, ...g.flat()]);
  define(type, {
    pins, vcc, gnd, out: g.map((x) => x.at(-1)!), other: pins.filter((p) => !used.has(p)), schmitt: o.schmitt || kind === 'schmitt',
    y: (i) => Object.fromEntries(g.map((x) => {
      const v = GATE[kind](x.slice(0, -1).map((p) => i[p]));
      return [x.at(-1)!, o.open && v ? undefined : v];
    })),
  });
  const { supply, models } = familyModels(type, o);
  LIST.push(gateChip({
    type, name: `${type.toUpperCase()} ${what}`, print: type.toUpperCase(), supply, models, n,
    gates: { kind, gates: g, vcc, gnd, nc: pins.filter((p) => !used.has(p)), ...(o.open && { open: true }), ...(o.schmitt && { schmitt: true }) },
    sim: [{ kind: kindOf(type), pins, params: {} }],
  }));
}
const Q74 = '1,2>3 4,5>6 9,10>8 12,13>11';
const Q40 = '1,2>3 5,6>4 8,9>10 12,13>11';
const T74 = '1,2,13>12 3,4,5>6 9,10,11>8';
const T40 = '1,2,8>9 3,4,5>6 11,12,13>10';
const D74 = '1,2,4,5>6 9,10,12,13>8';
const D40 = '2,3,4,5>1 9,10,11,12>13';
const HEX = '1>2 3>4 5>6 9>8 11>10 13>12';
const HEX16 = { n: 16, vcc: '1', gnd: '8' };
const H4049 = '3>2 5>4 7>6 9>10 11>12 14>15';
gates('74hc02', 'quad NOR gate', 'nor', '2,3>1 5,6>4 8,9>10 11,12>13');
gates('74hc03', 'quad NAND gate, open drain', 'nand', Q74, { open: true });
gates('74ls05', 'hex inverter, open collector', 'not', HEX, { open: true, only: ['LS'] });
gates('74ls07', 'hex buffer, open collector', 'buffer', HEX, { open: true, only: ['LS'] });
gates('74hc10', 'triple 3-input NAND gate', 'nand', T74);
gates('74hc11', 'triple 3-input AND gate', 'and', T74);
gates('74hc20', 'dual 4-input NAND gate', 'nand', D74);
gates('74hc21', 'dual 4-input AND gate', 'and', D74);
gates('74hc27', 'triple 3-input NOR gate', 'nor', T74);
gates('74hc30', '8-input NAND gate', 'nand', '1,2,3,4,5,6,11,12>8');
gates('74hc132', 'quad Schmitt-trigger NAND gate', 'nand', Q74, { schmitt: true });
gates('74hc7266', 'quad XNOR gate', 'xnor', Q40, { only: ['HC'] });
gates('cd4002', 'dual 4-input NOR gate', 'nor', D40, { hc: '74HC4002' });
gates('cd4012', 'dual 4-input NAND gate', 'nand', D40);
gates('cd4023', 'triple 3-input NAND gate', 'nand', T40);
gates('cd4025', 'triple 3-input NOR gate', 'nor', T40);
gates('cd4049', 'hex inverting buffer', 'not', H4049, { ...HEX16, hc: '74HC4049' });
gates('cd4050', 'hex buffer', 'buffer', H4049, { ...HEX16, hc: '74HC4050' });
gates('cd4072', 'dual 4-input OR gate', 'or', D40);
gates('cd4073', 'triple 3-input AND gate', 'and', T40);
gates('cd4075', 'triple 3-input OR gate', 'or', T40, { hc: '74HC4075' });
gates('cd4077', 'quad XNOR gate', 'xnor', Q40);
gates('cd4082', 'dual 4-input AND gate', 'and', D40);
gates('cd4093', 'quad Schmitt-trigger NAND gate', 'nand', Q40, { schmitt: true });
gates('cd40106', 'hex Schmitt-trigger inverter', 'schmitt', HEX);

// ---- The other chips ----
/** What a pin does, by its name; a chip's own entries come first. */
type Says = [RegExp, string][];
const SAYS: Says = [
  [/^(VCC|VDD)$/, 'to +'], [/^(GND|VSS)$/, 'to −'], [/^NC/, 'not connected inside'],
  [/^\/.*OE|^\/\dOE|^\/G$|^\/\dG$/, 'low turns the outputs on, high turns them off'],
  [/^\/(\d?CLR|MR)$/, 'low clears the outputs to 0 at once: tie to + when unused'],
  [/^(\d?CLR|MR|RESET|\dRESET|R\d)$/, 'high clears the outputs to 0 at once: tie to − when unused'],
  [/^\/(\d?PRE)$/, 'low sets the output high at once: tie to + when unused'],
  [/^S\d$/, 'high sets the output high at once: tie to − when unused'],
  [/^\d?CLK\d?$|^CP$/, 'clock: works on the rising edge'],
  [/^\/\d?(CLK|CP)\d?$/, 'clock: works on the falling edge'],
  [/^(ENP|ENT)$/, 'high lets it count: tie to +'],
  [/^\/(LOAD|PL)$/, 'low loads the parallel inputs'],
];
type Row = Omit<LogicFn, 'pins' | 'vcc' | 'gnd'> & { pins: string; says?: Says; hc?: string; only?: string[] };
function box(type: string, what: string, r: Row) {
  const pins = pinList(r.pins);
  const other = [...(r.other ?? []), ...pins.filter((p) => p.startsWith('NC'))];
  const f: LogicFn = { ...r, pins, ...supplyPins(pins), other };
  define(type, f);
  const { models } = familyModels(type, r);
  const says = [...(r.says ?? []), ...SAYS];
  const ids = pins.map((_, k) => String(k + 1));
  LIST.push(chip({
    type, name: `${type.toUpperCase()} ${what}`, print: type.toUpperCase(), models,
    names: pins.map((p) => p.replace(/^NC\d+$/, 'NC')),
    does: pins.map((p) => says.find(([re]) => re.test(p))?.[1] ?? (f.out.includes(p) ? 'output' : 'input')),
    sim: [{ kind: kindOf(type), pins: ids, params: {} }],
  }));
  const list = (ps: string[]) => ps.map((p): [string, string] => [ids[pins.indexOf(p)], p.replace(/^NC\d+$/, 'NC')]);
  const ins = inputsOf(f);
  const io = other.filter((p) => !p.startsWith('NC'));
  // Analog switches: the switched pins on the right, the controls on the left.
  BOXES[type] = { left: list([...ins, ...pins.filter((p) => p.startsWith('NC'))]), right: list([...f.out, ...io]), vcc: ids[pins.indexOf(f.vcc)], gnd: ids[pins.indexOf(f.gnd)], title: type.replace(/^cd|^74(hc|ls)/, '') };
}

/** A rising / falling edge on pin p. */
const up = (i: Lv, was: Lv, p: string) => !!i[p] && !was[p];
const down = (i: Lv, was: Lv, p: string) => !i[p] && !!was[p];
/** The number on pins (lowest bit first), and the bits of a number on them. */
const num = (i: Lv, pins: string[]) => pins.reduce((n, p, k) => n + (i[p] << k), 0);
const bits = (n: number, pins: string[]): Lv => Object.fromEntries(pins.map((p, k) => [p, (n >> k) & 1]));
const seq = (pre: string, a: number, b: number, post = '') => Array.from({ length: Math.abs(b - a) + 1 }, (_, k) => `${pre}${a + (b > a ? k : -k)}${post}`);

// Flip-flops and latches.
/** Two JK flip-flops on the falling (or rising) clock edge with their clear and preset. */
const jk = (pins: string, o: { rise?: boolean; k?: string; high?: boolean; pre?: boolean; clr?: boolean } = {}): Row => {
  const N = ['1', '2'];
  const nm = (n: string) => (o.high ? { q: `Q${n}`, qn: `/Q${n}`, j: `J${n}`, k: `K${n}`, clk: `CLK${n}`, clr: `R${n}`, pre: `S${n}` } : { q: `${n}Q`, qn: `/${n}Q`, j: `${n}J`, k: `${o.k ?? ''}${n}K`, clk: `${o.rise ? '' : '/'}${n}CLK`, clr: `/${n}CLR`, pre: `/${n}PRE` });
  const on = (i: Lv, p: string) => (o.high ? !!i[p] : !i[p]);
  const force = (i: Lv, n: string) => {
    const m = nm(n);
    return { clr: o.clr !== false && on(i, m.clr), pre: o.pre !== false && on(i, m.pre) };
  };
  return {
    pins, out: N.flatMap((n) => [nm(n).q, nm(n).qn]),
    says: [[/^J\d$|^\dJ$/, 'J: with K low, the clock sets Q high; with K high, it toggles'], [/^K\d$|^\dK$/, 'K: with J low, the clock clears Q to low; with J high, it toggles'], [/^\/\dK$/, '/K, active low: joined to J the flip-flop works as a D one'], [/^Q\d$|^\dQ$/, 'output'], [/^\/Q\d$|^\/\dQ$/, 'the opposite of Q'], [/^R\d$/, 'high clears Q to low: tie to − when unused']],
    y: (i, s) => Object.assign({}, ...N.map((n) => {
      const f = force(i, n);
      return { [nm(n).q]: f.pre ? 1 : f.clr ? 0 : (s[n] ?? 0), [nm(n).qn]: f.clr ? 1 : f.pre ? 0 : 1 - (s[n] ?? 0) };
    })),
    next: (s, i, was) => Object.fromEntries(N.map((n) => {
      const m = nm(n);
      const f = force(i, n);
      if (f.clr) return [n, 0];
      if (f.pre) return [n, 1];
      const q = s[n] ?? 0;
      if (!(o.rise || o.high ? up : down)(i, was, m.clk)) return [n, q];
      const k = o.k ? 1 - i[m.k] : i[m.k];
      return [n, i[m.j] ? (k ? 1 - q : 1) : k ? 0 : q];
    })),
  };
};
box('74hc73', 'dual JK flip-flop', jk('/1CLK /1CLR 1K VCC /2CLK /2CLR 2J /2Q 2Q 2K GND 1Q /1Q 1J', { pre: false }));
box('74ls76', 'dual JK flip-flop', { ...jk('/1CLK /1PRE /1CLR 1J VCC /2CLK /2PRE /2CLR 2J /2Q 2Q 2K GND /1Q 1Q 1K'), only: ['LS'] });
box('74hc107', 'dual JK flip-flop', jk('1J /1Q 1Q 1K 2Q /2Q GND 2J /2CLK /2CLR 2K /1CLK /1CLR VCC', { pre: false }));
box('74hc109', 'dual J-/K flip-flop', jk('/1CLR 1J /1K 1CLK /1PRE 1Q /1Q GND /2Q 2Q /2PRE 2CLK /2K 2J /2CLR VCC', { rise: true, k: '/' }));
box('74hc112', 'dual JK flip-flop', jk('/1CLK 1K 1J /1PRE 1Q /1Q /2Q GND 2Q /2PRE 2J 2K /2CLK /2CLR /1CLR VCC'));
box('cd4027', 'dual JK flip-flop', jk('Q2 /Q2 CLK2 R2 K2 J2 S2 VSS S1 J1 K1 R1 CLK1 /Q1 Q1 VDD', { high: true }));

/** Registers of D flip-flops with one clock (edge) or latches open while LE is high, clear and output enable. */
const reg = (pins: string, n: number, o: { clk?: string; le?: string; clr?: string; oe?: string; inv?: boolean }): Row => {
  const N = seq('', 1, n);
  const d = (k: string) => `${k}D`;
  const q = (k: string) => `${k}Q`;
  return {
    pins, out: N.flatMap((k) => [q(k), ...(o.inv ? [`/${q(k)}`] : [])]),
    says: [[/^\dD$/, o.le ? 'data: passes to its output while LE is high' : 'data: stored at the next clock edge'], [/^\dQ$/, 'stored bit'], [/^\/\dQ$/, 'the opposite of Q'], [/^LE$/, 'high: the outputs follow the data; low: they hold it'], [/^\/OE$/, 'low turns the outputs on, high turns them off']],
    y: (i, s) => (o.oe && i[o.oe] ? {} : Object.assign({}, ...N.map((k) => {
      const v = o.le && i[o.le] ? i[d(k)] : o.clr && !i[o.clr] ? 0 : (s[k] ?? 0);
      return { [q(k)]: v, ...(o.inv && { [`/${q(k)}`]: 1 - v }) };
    }))),
    next: (s, i, was) => {
      if (o.clr && !i[o.clr]) return Object.fromEntries(N.map((k) => [k, 0]));
      const take = o.le ? i[o.le] : up(i, was, o.clk!);
      return take ? Object.fromEntries(N.map((k) => [k, i[d(k)]])) : o.le && was[o.le] ? Object.fromEntries(N.map((k) => [k, was[d(k)]])) : s;
    },
  };
};
box('74hc174', 'hex D flip-flop', reg('/CLR 1Q 1D 2D 2Q 3D 3Q GND CLK 4Q 4D 5Q 5D 6D 6Q VCC', 6, { clk: 'CLK', clr: '/CLR' }));
box('74hc175', 'quad D flip-flop', reg('/CLR 1Q /1Q 1D 2D /2Q 2Q GND CLK 3Q /3Q 3D 4D /4Q 4Q VCC', 4, { clk: 'CLK', clr: '/CLR', inv: true }));
box('74hc273', '8-bit register', reg('/CLR 1Q 1D 2D 2Q 3Q 3D 4D 4Q GND CLK 5Q 5D 6D 6Q 7Q 7D 8D 8Q VCC', 8, { clk: 'CLK', clr: '/CLR' }));
box('74hc373', '8-bit latch', reg('/OE 1Q 1D 2D 2Q 3Q 3D 4D 4Q GND LE 5Q 5D 6D 6Q 7Q 7D 8D 8Q VCC', 8, { le: 'LE', oe: '/OE' }));
box('74hc374', '8-bit register, three-state', reg('/OE 1Q 1D 2D 2Q 3Q 3D 4D 4Q GND CLK 5Q 5D 6D 6Q 7Q 7D 8D 8Q VCC', 8, { clk: 'CLK', oe: '/OE' }));
box('74hc573', '8-bit latch', reg('/OE 1D 2D 3D 4D 5D 6D 7D 8D GND LE 8Q 7Q 6Q 5Q 4Q 3Q 2Q 1Q VCC', 8, { le: 'LE', oe: '/OE' }));
box('74hc574', '8-bit register, three-state', reg('/OE 1D 2D 3D 4D 5D 6D 7D 8D GND CLK 8Q 7Q 6Q 5Q 4Q 3Q 2Q 1Q VCC', 8, { clk: 'CLK', oe: '/OE' }));
{
  const [D, Q] = [seq('', 1, 4, 'D'), seq('', 1, 4, 'Q')];
  box('74hc173', '4-bit register, three-state', {
    pins: 'M N 1Q 2Q 3Q 4Q CLK GND /G1 /G2 4D 3D 2D 1D CLR VCC', out: Q,
    says: [[/^[MN]$/, 'M and N both low turn the outputs on'], [/^\/G\d$/, '/G1 and /G2 both low let the clock store the data'], [/D$/, 'data: stored at the next clock edge'], [/Q$/, 'stored bit']],
    y: (i, s) => (i.M || i.N ? {} : bits(i.CLR ? 0 : (s.n ?? 0), Q)),
    next: (s, i, was) => (i.CLR ? { n: 0 } : up(i, was, 'CLK') && !i['/G1'] && !i['/G2'] ? { n: num(i, D) } : s),
  });
}

// Counters.
const ABCD = ['A', 'B', 'C', 'D'];
const QABCD = ['QA', 'QB', 'QC', 'QD'];
const COUNT: Says = [[/^Q[A-D]$|^\dQ[A-D]$/, 'counter output: A is worth 1, B 2, C 4, D 8'], [/^[A-D]$/, 'loaded into the counter: A is worth 1, B 2, C 4, D 8']];
/** Synchronous counters 160 (decade, clears at once), 162, 163 (clear on the clock edge). */
const sync = (mod: number, atOnce: boolean): Row => ({
  pins: '/CLR CLK A B C D ENP GND /LOAD ENT QD QC QB QA RCO VCC', out: [...QABCD, 'RCO'],
  says: [...COUNT, [/^RCO$/, 'high at the last count: enables the next counter'], ...(atOnce ? [] : [[/^\/CLR$/, 'low clears the count at the next clock edge: tie to + when unused']] as Says)],
  y: (i, s) => ({ ...bits(s.n ?? 0, QABCD), RCO: +(s.n === mod - 1 && !!i.ENT) }),
  next: (s, i, was) => {
    const n = s.n ?? 0;
    if (atOnce && !i['/CLR']) return { n: 0 };
    if (!up(i, was, 'CLK')) return s;
    if (!i['/CLR']) return { n: 0 };
    if (!i['/LOAD']) return { n: num(i, ABCD) };
    return i.ENP && i.ENT ? { n: n >= mod - 1 && mod === 10 ? (n === 9 ? 0 : (n + 1) % 16) : (n + 1) % mod } : s;
  },
});
box('74hc160', 'decade counter', sync(10, true));
box('74hc162', 'decade counter, clear on the clock', { ...sync(10, false), only: ['HC', 'LS'] });
box('74hc163', '4-bit binary counter, clear on the clock', sync(16, false));
box('74hc191', '4-bit up/down counter', {
  pins: 'B QB QA /CTEN D/U QC QD GND D C /LOAD MAX/MIN /RCO CLK A VCC', out: [...QABCD, 'MAX/MIN', '/RCO'],
  says: [...COUNT, [/^\/CTEN$/, 'low lets it count'], [/^D\/U$/, 'low counts up, high counts down'], [/^MAX/, 'high at the last count (15 up, 0 down)'], [/^\/RCO$/, 'low while the clock is low at the last count: clock of the next counter']],
  y: (i, s) => {
    const last = (s.n ?? 0) === (i['D/U'] ? 0 : 15);
    return { ...bits(s.n ?? 0, QABCD), 'MAX/MIN': +last, '/RCO': +!(last && !i['/CTEN'] && !i.CLK) };
  },
  next: (s, i, was) => (!i['/LOAD'] ? { n: num(i, ABCD) } : up(i, was, 'CLK') && !i['/CTEN'] ? { n: ((s.n ?? 0) + (i['D/U'] ? 15 : 1)) % 16 } : s),
});
/** Up/down counters with two clocks: 192 (decade), 193 (binary). */
const updown = (mod: number): Row => ({
  pins: 'B QB QA DOWN UP QC QD GND D C /LOAD /CO /BO CLR A VCC', out: [...QABCD, '/CO', '/BO'],
  says: [...COUNT, [/^UP$/, 'a rising edge counts up (keep DOWN high)'], [/^DOWN$/, 'a rising edge counts down (keep UP high)'], [/^\/CO$/, 'carry: to UP of the next counter'], [/^\/BO$/, 'borrow: to DOWN of the next counter']],
  y: (i, s) => ({ ...bits(s.n ?? 0, QABCD), '/CO': +!((s.n ?? 0) === mod - 1 && !i.UP), '/BO': +!((s.n ?? 0) === 0 && !i.DOWN) }),
  next: (s, i, was) => {
    const n = s.n ?? 0;
    if (i.CLR) return { n: 0 };
    if (!i['/LOAD']) return { n: num(i, ABCD) };
    if (up(i, was, 'UP') && i.DOWN) return { n: (n + 1) % mod };
    if (up(i, was, 'DOWN') && i.UP) return { n: n ? n - 1 : mod - 1 };
    return s;
  },
});
box('74hc192', 'decade up/down counter', { ...updown(10), only: ['HC', 'LS'] });
box('74hc193', '4-bit up/down counter, two clocks', updown(16));
/** Ripple counters of the 7490 kind: a divide-by-2 stage (A) and a stage of `m` counts (B). */
const ripple = (pins: string, m: number, resets: string[], nines: string[] = []): Row => ({
  pins, out: QABCD,
  says: [...COUNT, [/^\/CKA$/, 'clock of QA, falling edge'], [/^\/CKB$/, 'clock of QB to QD, falling edge: join to QA'], [/^R0/, 'both R0 pins high clear the count to 0: tie to − when unused'], [/^R9/, 'both R9 pins high set the count to 9: tie to − when unused']],
  y: (_, s) => ({ QA: s.a ?? 0, ...bits(s.b ?? 0, ['QB', 'QC', 'QD']) }),
  next: (s, i, was) => {
    if (nines.length && nines.every((p) => i[p])) return { a: 1, b: 4 };
    if (resets.every((p) => i[p])) return { a: 0, b: 0 };
    return { a: down(i, was, '/CKA') ? 1 - (s.a ?? 0) : (s.a ?? 0), b: down(i, was, '/CKB') ? ((s.b ?? 0) + 1) % m : (s.b ?? 0) };
  },
});
box('74ls90', 'decade counter', { ...ripple('/CKB R0(1) R0(2) NC VCC R9(1) R9(2) QC QB GND QD QA NC /CKA', 5, ['R0(1)', 'R0(2)'], ['R9(1)', 'R9(2)']), only: ['LS'] });
box('74ls93', '4-bit binary counter', { ...ripple('/CKB R0(1) R0(2) NC VCC NC NC QC QB GND QD QA NC /CKA', 8, ['R0(1)', 'R0(2)']), only: ['LS'] });
box('74hc390', 'dual decade counter', {
  pins: '/1CKA 1CLR 1QA /1CKB 1QB 1QC 1QD GND 2QD 2QC 2QB /2CKB 2QA 2CLR /2CKA VCC', out: ['1', '2'].flatMap((n) => QABCD.map((q) => n + q)),
  says: [...COUNT, [/CKA$/, 'clock of QA, falling edge'], [/CKB$/, 'clock of QB to QD, falling edge: join to QA']],
  y: (_, s) => Object.assign({}, ...['1', '2'].map((n) => ({ [`${n}QA`]: s[`a${n}`] ?? 0, ...bits(s[`b${n}`] ?? 0, [`${n}QB`, `${n}QC`, `${n}QD`]) }))),
  next: (s, i, was) => Object.assign({}, ...['1', '2'].map((n) => {
    if (i[`${n}CLR`]) return { [`a${n}`]: 0, [`b${n}`]: 0 };
    const [a, b] = [s[`a${n}`] ?? 0, s[`b${n}`] ?? 0];
    return { [`a${n}`]: down(i, was, `/${n}CKA`) ? 1 - a : a, [`b${n}`]: down(i, was, `/${n}CKB`) ? (b + 1) % 5 : b };
  })),
});
box('74hc393', 'dual 4-bit binary counter', {
  pins: '/1CLK 1CLR 1QA 1QB 1QC 1QD GND 2QD 2QC 2QB 2QA 2CLR /2CLK VCC', out: ['1', '2'].flatMap((n) => QABCD.map((q) => n + q)), says: COUNT,
  y: (_, s) => Object.assign({}, ...['1', '2'].map((n) => bits(s[n] ?? 0, QABCD.map((q) => n + q)))),
  next: (s, i, was) => Object.fromEntries(['1', '2'].map((n) => [n, i[`${n}CLR`] ? 0 : down(i, was, `/${n}CLK`) ? ((s[n] ?? 0) + 1) % 16 : (s[n] ?? 0)])),
});
/** Long ripple counters: Qn is the clock divided by 2ⁿ. */
const long = (pins: string, stages: number): Row => {
  const out = pinList(pins).filter((p) => /^Q\d+$/.test(p));
  return {
    pins, out, says: [[/^Q\d+$/, 'counter output: Q1 divides the clock by 2, Q2 by 4, Q3 by 8 and so on']],
    y: (_, s) => Object.fromEntries(out.map((q) => [q, Math.floor((s.n ?? 0) / 2 ** (+q.slice(1) - 1)) % 2])),
    next: (s, i, was) => (i.RESET ? { n: 0 } : down(i, was, '/CLK') ? { n: ((s.n ?? 0) + 1) % 2 ** stages } : s),
  };
};
box('cd4020', '14-stage binary counter', { ...long('Q12 Q13 Q14 Q6 Q5 Q7 Q4 VSS Q1 /CLK RESET Q9 Q8 Q10 Q11 VDD', 14), hc: '74HC4020' });
box('cd4024', '7-stage binary counter', { ...long('/CLK RESET Q7 Q6 Q5 Q4 VSS NC Q3 NC Q2 Q1 NC VDD', 7), hc: '74HC4024' });
box('cd4040', '12-stage binary counter', { ...long('Q12 Q6 Q5 Q7 Q4 Q3 Q2 VSS Q1 /CLK RESET Q9 Q8 Q10 Q11 VDD', 12), hc: '74HC4040' });
box('cd4022', 'octal counter with 8 outputs', {
  pins: 'Q1 Q0 Q2 Q5 Q6 NC Q3 VSS NC Q7 Q4 CO INH CLK RESET VDD', out: [...seq('Q', 0, 7), 'CO'],
  says: [[/^Q\d$/, 'high while the count is the number of the output'], [/^CO$/, 'carry: high for the first half of the count'], [/^INH$/, 'high stops counting: tie to −']],
  y: (_, s) => ({ ...Object.fromEntries(seq('Q', 0, 7).map((q, k) => [q, +((s.n ?? 0) === k)])), CO: +((s.n ?? 0) < 4) }),
  next: (s, i, was) => (i.RESET ? { n: 0 } : i.CLK && !i.INH && !(was.CLK && !was.INH) ? { n: ((s.n ?? 0) + 1) % 8 } : s),
});
const P4 = seq('P', 1, 4);
const Q4 = seq('Q', 1, 4);
/** Up/down counters 4510 (decade), 4516 (binary). */
const updown45 = (mod: number): Row => ({
  pins: 'PE Q4 P4 P1 /CI Q1 /CO VSS RESET U/D Q2 P2 P3 Q3 CLK VDD', out: [...Q4, '/CO'],
  says: [[/^Q\d$/, 'counter output: Q1 is worth 1, Q2 2, Q3 4, Q4 8'], [/^P\d$/, 'loaded into the counter: P1 is worth 1, P2 2, P3 4, P4 8'], [/^PE$/, 'high loads P1 to P4 at once: tie to − when unused'], [/^\/CI$/, 'low lets it count'], [/^\/CO$/, 'low at the last count: to /CI of the next counter'], [/^U\/D$/, 'high counts up, low counts down']],
  y: (i, s) => ({ ...bits(s.n ?? 0, Q4), '/CO': +!(!i['/CI'] && (s.n ?? 0) === (i['U/D'] ? mod - 1 : 0)) }),
  next: (s, i, was) => {
    const n = s.n ?? 0;
    if (i.RESET) return { n: 0 };
    if (i.PE) return { n: num(i, P4) };
    return up(i, was, 'CLK') && !i['/CI'] ? { n: i['U/D'] ? (n + 1) % mod : n ? n - 1 : mod - 1 } : s;
  },
});
box('cd4510', 'decade up/down counter', updown45(10));
box('cd4516', '4-bit up/down counter', updown45(16));
/** Two counters in one chip: 4518 (decade), 4520 (binary). */
const twin = (mod: number): Row => ({
  pins: '1CLK 1EN 1Q1 1Q2 1Q3 1Q4 1RESET VSS 2CLK 2EN 2Q1 2Q2 2Q3 2Q4 2RESET VDD', out: ['1', '2'].flatMap((n) => Q4.map((q) => n + q)),
  says: [[/Q\d$/, 'counter output: Q1 is worth 1, Q2 2, Q3 4, Q4 8'], [/EN$/, 'high lets it count (or a clock of its own on the falling edge, with CLK low)'], [/RESET$/, 'high clears the outputs to 0 at once: tie to − when unused']],
  y: (_, s) => Object.assign({}, ...['1', '2'].map((n) => bits(s[n] ?? 0, Q4.map((q) => n + q)))),
  next: (s, i, was) => Object.fromEntries(['1', '2'].map((n) => {
    const v = s[n] ?? 0;
    const tick = (up(i, was, `${n}CLK`) && i[`${n}EN`]) || (down(i, was, `${n}EN`) && !i[`${n}CLK`]);
    return [n, i[`${n}RESET`] ? 0 : tick ? (v + 1) % mod : v];
  })),
});
box('cd4518', 'dual decade counter', twin(10));
box('cd4520', 'dual 4-bit binary counter', { ...twin(16), hc: '74HC4520' });

// Shift registers.
const Q8 = seq('Q', 0, 7);
box('74hc164', 'shift register, serial in, parallel out', {
  pins: 'A B Q0 Q1 Q2 Q3 GND CLK /CLR Q4 Q5 Q6 Q7 VCC', out: Q8,
  says: [[/^[AB]$/, 'serial data: A and B both high shift in a 1 (join them)'], [/^Q\d$/, 'bit of the shift register, Q0 is the newest']],
  y: (_, s) => bits(s.n ?? 0, Q8),
  next: (s, i, was) => (!i['/CLR'] ? { n: 0 } : up(i, was, 'CLK') ? { n: (((s.n ?? 0) << 1) | (i.A & i.B)) & 255 } : s),
});
box('74hc165', 'shift register, parallel in, serial out', {
  pins: '/PL CLK D4 D5 D6 D7 /Q7 GND Q7 DS D0 D1 D2 D3 INH VCC', out: ['Q7', '/Q7'],
  says: [[/^D\d$/, 'loaded while /PL is low; D7 comes out first'], [/^DS$/, 'serial data in: from Q7 of the next chip'], [/^Q7$/, 'serial data out'], [/^\/Q7$/, 'the opposite of Q7'], [/^INH$/, 'high stops the clock: tie to −']],
  y: (_, s) => ({ Q7: ((s.n ?? 0) >> 7) & 1, '/Q7': 1 - (((s.n ?? 0) >> 7) & 1) }),
  next: (s, i, was) => (!i['/PL'] ? { n: num(i, seq('D', 0, 7)) } : (i.CLK || i.INH) && !(was.CLK || was.INH) ? { n: (((s.n ?? 0) << 1) | i.DS) & 255 } : s),
});
{
  const IO = seq('IO', 0, 7);
  box('74hc299', '8-bit shift register, both ways, three-state', {
    pins: 'S0 /OE1 /OE2 IO6 IO4 IO2 IO0 Q0 /CLR GND DSR CLK IO1 IO3 IO5 IO7 Q7 DSL S1 VCC', out: ['Q0', 'Q7'], bus: IO, only: ['HC', 'LS'],
    says: [[/^S[01]$/, 'mode S1 S0: 00 hold, 01 shift up (IO0 to IO7), 10 shift down, 11 load IO0 to IO7'], [/^\/OE/, 'both /OE pins low turn the outputs on'], [/^IO/, 'stored bit; an input while loading'], [/^Q0$/, 'always shows bit 0'], [/^Q7$/, 'always shows bit 7'], [/^DSR$/, 'serial data for shifting up (into bit 0)'], [/^DSL$/, 'serial data for shifting down (into bit 7)']],
    y: (i, s) => ({ ...(i['/OE1'] || i['/OE2'] || (i.S0 && i.S1) ? {} : bits(s.n ?? 0, IO)), Q0: (s.n ?? 0) & 1, Q7: ((s.n ?? 0) >> 7) & 1 }),
    next: (s, i, was) => {
      const n = s.n ?? 0;
      if (!i['/CLR']) return { n: 0 };
      if (!up(i, was, 'CLK')) return s;
      if (i.S0 && i.S1) return { n: num(i, IO) };
      return i.S0 ? { n: ((n << 1) | i.DSR) & 255 } : i.S1 ? { n: (n >> 1) | (i.DSL << 7) } : s;
    },
  });
}
box('74hc194', '4-bit shift register, both ways', {
  pins: '/CLR SR A B C D SL GND S0 S1 CLK QD QC QB QA VCC', out: QABCD,
  says: [[/^S[01]$/, 'mode S1 S0: 00 hold, 01 shift right (A to D), 10 shift left, 11 load A to D'], [/^SR$/, 'serial data for shifting right (into QA)'], [/^SL$/, 'serial data for shifting left (into QD)'], [/^Q[A-D]$/, 'stored bit'], [/^[A-D]$/, 'data: stored at the next clock edge']],
  y: (_, s) => bits(s.n ?? 0, QABCD),
  next: (s, i, was) => {
    const n = s.n ?? 0;
    if (!i['/CLR']) return { n: 0 };
    if (!up(i, was, 'CLK')) return s;
    if (i.S0 && i.S1) return { n: num(i, ABCD) };
    return i.S0 ? { n: ((n << 1) | i.SR) & 15 } : i.S1 ? { n: (n >> 1) | (i.SL << 3) } : s;
  },
});
box('cd4015', 'dual 4-bit shift register', {
  pins: 'CLKB Q4B Q3A Q2A Q1A RA DA VSS CLKA Q4A Q3B Q2B Q1B RB DB VDD', out: ['A', 'B'].flatMap((n) => Q4.map((q) => q + n)),
  says: [[/^D[AB]$/, 'serial data: stored in Q1 at the next clock edge'], [/^Q/, 'bit of the shift register, Q1 is the newest'], [/^CLK/, 'clock: works on the rising edge'], [/^R[AB]$/, 'high clears the outputs to 0 at once: tie to − when unused']],
  y: (_, s) => Object.assign({}, ...['A', 'B'].map((n) => bits(s[n] ?? 0, Q4.map((q) => q + n)))),
  next: (s, i, was) => Object.fromEntries(['A', 'B'].map((n) => [n, i[`R${n}`] ? 0 : up(i, was, `CLK${n}`) ? (((s[n] ?? 0) << 1) | i[`D${n}`]) & 15 : (s[n] ?? 0)])),
});
box('cd4021', 'shift register, parallel in, serial out', {
  pins: 'P8 Q6 Q8 P4 P3 P2 P1 VSS P/S CLK DS Q7 P5 P6 P7 VDD', out: ['Q6', 'Q7', 'Q8'],
  says: [[/^P\d$/, 'loaded while P/S is high; P8 comes out first'], [/^P\/S$/, 'high loads P1 to P8 at once, low shifts'], [/^DS$/, 'serial data in: from Q8 of the next chip'], [/^Q\d$/, 'serial data out']],
  y: (_, s) => bits((s.n ?? 0) >> 5, ['Q6', 'Q7', 'Q8']),
  next: (s, i, was) => (i['P/S'] ? { n: num(i, seq('P', 1, 8)) } : up(i, was, 'CLK') ? { n: (((s.n ?? 0) << 1) | i.DS) & 255 } : s),
});
box('cd4094', 'shift register with output latches', {
  pins: 'STR D CLK Q1 Q2 Q3 Q4 VSS QS /QS Q8 Q7 Q6 Q5 OE VDD', out: [...seq('Q', 1, 8), 'QS', '/QS'], hc: '74HC4094',
  says: [[/^STR$/, 'high copies the shift register to the outputs, low holds them'], [/^D$/, 'serial data in'], [/^OE$/, 'high turns the outputs on, low turns them off'], [/^Q\d$/, 'latched bit, Q1 is the newest'], [/^QS$/, 'serial data out: to D of the next chip'], [/^\/QS$/, 'serial data out, half a clock later']],
  y: (i, s) => ({ ...(i.OE ? bits(s.o ?? 0, seq('Q', 1, 8)) : {}), QS: ((s.n ?? 0) >> 7) & 1, '/QS': s.late ?? 0 }),
  next: (s, i, was) => {
    const n = up(i, was, 'CLK') ? (((s.n ?? 0) << 1) | i.D) & 255 : (s.n ?? 0);
    return { n, o: i.STR ? n : (s.o ?? 0), late: down(i, was, 'CLK') ? (n >> 7) & 1 : (s.late ?? 0) };
  },
});

// Decoders and encoders.
/** Active-low decoder outputs: output `on` low, the others high (none: all high). */
const oneLow = (out: string[], on: number) => Object.fromEntries(out.map((p, k) => [p, +(k !== on)]));
const Y8 = seq('/Y', 0, 7);
box('74hc138', '3-to-8 decoder', {
  pins: 'A B C /G2A /G2B G1 /Y7 GND /Y6 /Y5 /Y4 /Y3 /Y2 /Y1 /Y0 VCC', out: Y8,
  says: [[/^[ABC]$/, 'number of the output: A is worth 1, B 2, C 4'], [/^\/G2/, 'low enables the decoder'], [/^G1$/, 'high enables the decoder'], [/^\/Y/, 'low while its number is on the inputs']],
  y: (i) => oneLow(Y8, i.G1 && !i['/G2A'] && !i['/G2B'] ? num(i, ['A', 'B', 'C']) : -1),
});
box('74hc139', 'dual 2-to-4 decoder', {
  pins: '/1G 1A 1B /1Y0 /1Y1 /1Y2 /1Y3 GND /2Y3 /2Y2 /2Y1 /2Y0 2B 2A /2G VCC', out: ['1', '2'].flatMap((n) => seq(`/${n}Y`, 0, 3)),
  says: [[/^\d[AB]$/, 'number of the output: A is worth 1, B 2'], [/G$/, 'low enables the decoder'], [/Y/, 'low while its number is on the inputs']],
  y: (i) => Object.assign({}, ...['1', '2'].map((n) => oneLow(seq(`/${n}Y`, 0, 3), i[`/${n}G`] ? -1 : num(i, [`${n}A`, `${n}B`])))),
});
box('74hc154', '4-to-16 decoder', {
  pins: '/Y0 /Y1 /Y2 /Y3 /Y4 /Y5 /Y6 /Y7 /Y8 /Y9 /Y10 GND /Y11 /Y12 /Y13 /Y14 /Y15 /G1 /G2 D C B A VCC', out: seq('/Y', 0, 15),
  says: [[/^[A-D]$/, 'number of the output: A is worth 1, B 2, C 4, D 8'], [/^\/G/, 'low enables the decoder'], [/^\/Y/, 'low while its number is on the inputs']],
  y: (i) => oneLow(seq('/Y', 0, 15), i['/G1'] || i['/G2'] ? -1 : num(i, ABCD)),
});
box('74hc42', 'BCD to decimal decoder', {
  pins: '/Y0 /Y1 /Y2 /Y3 /Y4 /Y5 /Y6 GND /Y7 /Y8 /Y9 D C B A VCC', out: seq('/Y', 0, 9),
  says: [[/^[A-D]$/, 'number of the output: A is worth 1, B 2, C 4, D 8'], [/^\/Y/, 'low while its number is on the inputs']],
  y: (i) => oneLow(seq('/Y', 0, 9), num(i, ABCD)),
});
box('cd4028', 'BCD to decimal decoder', {
  pins: 'Q4 Q2 Q0 Q7 Q9 Q5 Q6 VSS Q8 A D C B Q1 Q3 VDD', out: seq('Q', 0, 9),
  says: [[/^[A-D]$/, 'number of the output: A is worth 1, B 2, C 4, D 8'], [/^Q/, 'high while its number is on the inputs']],
  y: (i) => Object.fromEntries(seq('Q', 0, 9).map((q, k) => [q, +(num(i, ABCD) === k)])),
});
box('74hc147', '10-to-4 priority encoder', {
  pins: '/I4 /I5 /I6 /I7 /I8 /C /B GND /A /I9 /I1 /I2 /I3 /D NC VCC', out: ['/A', '/B', '/C', '/D'],
  says: [[/^\/I/, 'low selects this number; the highest one wins'], [/^\/[A-D]$/, 'the number, inverted: /A is worth 1, /B 2, /C 4, /D 8']],
  y: (i) => bits(15 - [9, 8, 7, 6, 5, 4, 3, 2, 1, 0].find((k) => k === 0 || !i[`/I${k}`])!, ['/A', '/B', '/C', '/D']),
});
box('74hc148', '8-to-3 priority encoder', {
  only: ['HC', 'LS'],
  pins: '/I4 /I5 /I6 /I7 /EI /A2 /A1 GND /A0 /I0 /I1 /I2 /I3 /GS /EO VCC', out: ['/A0', '/A1', '/A2', '/GS', '/EO'],
  says: [[/^\/I/, 'low selects this number; the highest one wins'], [/^\/A/, 'the number, inverted: /A0 is worth 1, /A1 2, /A2 4'], [/^\/EI$/, 'low enables the encoder'], [/^\/GS$/, 'low when any input is low'], [/^\/EO$/, 'low when no input is low: enables the next encoder']],
  y: (i) => {
    const k = i['/EI'] ? -1 : [7, 6, 5, 4, 3, 2, 1, 0].findIndex((n) => !i[`/I${n}`]);
    return { ...bits(k < 0 ? 7 : k, ['/A0', '/A1', '/A2']), '/GS': +(k < 0), '/EO': +!(k < 0 && !i['/EI']) };
  },
});

// Multiplexers, buffers, arithmetic, memory.
box('74hc151', '8-input multiplexer', {
  pins: 'D3 D2 D1 D0 Y /Y /G GND C B A D7 D6 D5 D4 VCC', out: ['Y', '/Y'],
  says: [[/^D\d$/, 'input passed on while its number is on the select pins'], [/^[ABC]$/, 'number of the input: A is worth 1, B 2, C 4'], [/^\/G$/, 'low enables the chip'], [/^Y$/, 'the selected input'], [/^\/Y$/, 'the opposite of Y']],
  y: (i) => {
    const v = i['/G'] ? 0 : i[`D${num(i, ['A', 'B', 'C'])}`];
    return { Y: v, '/Y': 1 - v };
  },
});
box('74hc153', 'dual 4-input multiplexer', {
  pins: '/1G B 1C3 1C2 1C1 1C0 1Y GND 2Y 2C0 2C1 2C2 2C3 A /2G VCC', out: ['1Y', '2Y'],
  says: [[/^\dC\d$/, 'input passed on while its number is on the select pins'], [/^[AB]$/, 'number of the input: A is worth 1, B 2'], [/G$/, 'low enables the chip'], [/Y$/, 'the selected input']],
  y: (i) => Object.fromEntries(['1', '2'].map((n) => [`${n}Y`, i[`/${n}G`] ? 0 : i[`${n}C${num(i, ['A', 'B'])}`]])),
});
/** Four 2-input multiplexers: 157 (low when off), 257 (three-state). */
const mux2 = (off: 0 | undefined, en: string): Row => ({
  pins: `A/B 1A 1B 1Y 2A 2B 2Y GND 3Y 3B 3A 4Y 4B 4A ${en} VCC`, out: seq('', 1, 4, 'Y'),
  says: [[/^A\/B$/, 'low selects the A inputs, high the B inputs'], [/^\d[AB]$/, 'input passed on while selected'], [/^\/G$/, 'low enables the chip'], [/^\/OE$/, 'low turns the outputs on, high turns them off'], [/Y$/, 'the selected input']],
  y: (i) => Object.fromEntries(seq('', 1, 4).map((n) => [`${n}Y`, i[en] ? off : i[`${n}${i['A/B'] ? 'B' : 'A'}`]])),
});
box('74hc157', 'quad 2-input multiplexer', mux2(0, '/G'));
box('74hc257', 'quad 2-input multiplexer, three-state', mux2(undefined, '/OE'));
/** Four three-state buffers, each with its own enable: 125 (active low), 126 (active high). */
const buf4 = (low: boolean): Row => {
  const en = (n: string) => (low ? `/${n}OE` : `${n}OE`);
  return {
    pins: `${en('1')} 1A 1Y ${en('2')} 2A 2Y GND 3Y 3A ${en('3')} 4Y 4A ${en('4')} VCC`, out: seq('', 1, 4, 'Y'),
    says: [[/^\dOE$/, 'high turns the output on, low turns it off'], [/^\/\dOE$/, 'low turns the output on, high turns it off'], [/A$/, 'passed on to its output'], [/Y$/, 'follows its input']],
    y: (i) => Object.fromEntries(seq('', 1, 4).map((n) => [`${n}Y`, !!i[en(n)] !== low ? i[`${n}A`] : undefined])),
  };
};
box('74hc125', 'quad buffer, three-state', buf4(true));
box('74hc126', 'quad buffer, three-state, enable high', buf4(false));
/** Eight buffers in two groups of four: 240 (inverting), 244. */
const buf8 = (inv: boolean): Row => ({
  pins: '/1OE 1A1 2Y4 1A2 2Y3 1A3 2Y2 1A4 2Y1 GND 2A1 1Y4 2A2 1Y3 2A3 1Y2 2A4 1Y1 /2OE VCC', out: ['1', '2'].flatMap((n) => seq(`${n}Y`, 1, 4)),
  says: [[/^\dA\d$/, 'passed on to its output'], [/^\dY\d$/, inv ? 'the opposite of its input' : 'follows its input']],
  y: (i) => Object.fromEntries(['1', '2'].flatMap((n) => seq('', 1, 4).map((k) => [`${n}Y${k}`, i[`/${n}OE`] ? undefined : inv ? 1 - i[`${n}A${k}`] : i[`${n}A${k}`]]))),
});
box('74hc240', '8 inverting buffers, three-state', buf8(true));
box('74hc244', '8 buffers, three-state', buf8(false));
const row8 = (inv: boolean): Row => ({
  pins: '/OE1 A1 A2 A3 A4 A5 A6 A7 A8 GND Y8 Y7 Y6 Y5 Y4 Y3 Y2 Y1 /OE2 VCC', out: seq('Y', 1, 8),
  says: [[/^\/OE/, 'both /OE pins low turn the outputs on'], [/^A/, 'passed on to its output'], [/^Y/, inv ? 'the opposite of its input' : 'follows its input']],
  y: (i) => (i['/OE1'] || i['/OE2'] ? {} : Object.fromEntries(seq('', 1, 8).map((k) => [`Y${k}`, inv ? 1 - i[`A${k}`] : i[`A${k}`]]))),
});
box('74hc540', '8 inverting buffers, three-state, pins in rows', row8(true));
box('74hc541', '8 buffers, three-state, pins in rows', row8(false));
{
  const [A, B, S] = [seq('A', 1, 4), seq('B', 1, 4), seq('S', 1, 4)];
  const ADD: Says = [[/^[AB]\d$/, 'number to add: 1 is worth 1, 2 2, 3 4, 4 8'], [/^S\d$/, 'sum: S1 is worth 1, S2 2, S3 4, S4 8'], [/^C0$/, 'carry in: tie to − when unused'], [/^C4$/, 'carry out: worth 16']];
  const y = (i: Lv) => bits(num(i, A) + num(i, B) + i.C0, [...S, 'C4']);
  box('74hc283', '4-bit adder', { pins: 'S2 B2 A2 S1 A1 B1 C0 GND C4 S4 B4 A4 S3 A3 B3 VCC', out: [...S, 'C4'], says: ADD, y });
  box('cd4008', '4-bit adder', { pins: 'A4 B3 A3 B2 A2 B1 A1 VSS C0 S1 S2 S3 S4 C4 B4 VDD', out: [...S, 'C4'], says: ADD, y });
}
box('74hc85', '4-bit comparator', {
  pins: 'B3 IA<B IA=B IA>B OA>B OA=B OA<B GND B0 A0 B1 A1 A2 B2 A3 VCC', out: ['OA>B', 'OA=B', 'OA<B'],
  says: [[/^[AB]\d$/, 'number to compare: 0 is worth 1, 1 2, 2 4, 3 8'], [/^IA=B$/, 'from the lower digits\' comparator: tie to + when unused'], [/^IA/, 'from the lower digits\' comparator: tie to − when unused'], [/^O/, 'high when the comparison is true']],
  y: (i) => {
    const [a, b] = [num(i, seq('A', 0, 3)), num(i, seq('B', 0, 3))];
    if (a !== b) return { 'OA>B': +(a > b), 'OA=B': 0, 'OA<B': +(a < b) };
    if (i['IA=B']) return { 'OA>B': 0, 'OA=B': 1, 'OA<B': 0 };
    return { 'OA>B': 1 - i['IA<B'], 'OA=B': 0, 'OA<B': 1 - i['IA>B'] };
  },
});
{
  const [P, Q] = [seq('P', 0, 7), seq('Q', 0, 7)];
  box('74hc688', '8-bit comparator', {
    pins: '/G P0 Q0 P1 Q1 P2 Q2 P3 Q3 GND P4 Q4 P5 Q5 P6 Q6 P7 Q7 /P=Q VCC', out: ['/P=Q'],
    says: [[/^\/G$/, 'low enables the chip'], [/^P\d$/, 'compared with the Q input of the same number'], [/^Q\d$/, 'compared with the P input of the same number'], [/^\/P=Q$/, 'low when all eight pairs are the same']],
    y: (i) => ({ '/P=Q': +!(!i['/G'] && num(i, P) === num(i, Q)) }),
  });
}
{
  // The gate equations of the 74181: each bit forms e = A + (B or /B, by S0 S1) and d = A · (B or /B, by S3 S2);
  // their XOR is the logic function, and the carry (when M is low) turns it into arithmetic.
  const [A, B, F] = [seq('A', 0, 3), seq('B', 0, 3), seq('F', 0, 3)];
  box('74ls181', '4-bit arithmetic and logic unit', {
    pins: 'B0 A0 S3 S2 S1 S0 /CN M F0 F1 F2 GND F3 A=B /P /CN4 /G B3 A3 B2 A2 B1 A1 VCC', out: [...F, 'A=B', '/P', '/CN4', '/G'], only: ['LS'],
    says: [[/^[AB]\d$/, 'number to work on: 0 is worth 1, 1 2, 2 4, 3 8'], [/^S\d$/, 'chooses the function: S3 S2 S1 S0 = 1001 adds A and B, 0110 (with /CN low) subtracts'], [/^M$/, 'low: arithmetic; high: logic, bit by bit'], [/^\/CN$/, 'carry in, active low'], [/^\/CN4$/, 'carry out, active low'], [/^F\d$/, 'result: F0 is worth 1, F1 2, F2 4, F3 8'], [/^A=B$/, 'open collector: lets go when all F are high (A equals B after subtracting)'], [/^\/[PG]$/, 'for a fast carry chip']],
    y: (i) => {
      const or = A.map((a, k) => i[a] | (i[B[k]] & i.S0) | ((1 - i[B[k]]) & i.S1));
      const and = A.map((a, k) => (i[a] & (1 - i[B[k]]) & i.S2) | (i[a] & i[B[k]] & i.S3));
      const carry = (first: number) => or.reduce((c, o, k) => [...c, and[k] | (o & c[k])], [first]);
      const c = carry(1 - i['/CN']);
      const f = or.map((o, k) => (1 - o) ^ (1 - and[k]) ^ (i.M ? 1 : c[k]));
      return { ...Object.fromEntries(F.map((q, k) => [q, f[k]])), 'A=B': f.every(Boolean) ? undefined : 0, '/P': 1 - +or.every(Boolean), '/CN4': 1 - c[4], '/G': 1 - carry(0)[4] };
    },
  });
}
{
  const [A, B] = [seq('A', 1, 8), seq('B', 1, 8)];
  box('74hc245', '8-bit bus transceiver', {
    pins: 'DIR A1 A2 A3 A4 A5 A6 A7 A8 GND B8 B7 B6 B5 B4 B3 B2 B1 /OE VCC', out: [], bus: [...A, ...B],
    says: [[/^DIR$/, 'high passes A to B, low passes B to A'], [/^[AB]\d$/, 'input or output, by DIR']],
    y: (i) => (i['/OE'] ? {} : Object.fromEntries(A.map((a, k) => (i.DIR ? [B[k], i[a]] : [a, i[B[k]]])))),
  });
}
{
  const [A, D, O] = [seq('A', 0, 3), seq('D', 1, 4), seq('/O', 1, 4)];
  box('74ls189', 'RAM 16 × 4 bits', {
    pins: 'A0 /CS /WE D1 /O1 D2 /O2 GND /O3 D3 /O4 D4 A3 A2 A1 VCC', out: O, only: ['LS'],
    says: [[/^A\d$/, 'address: A0 is worth 1, A1 2, A2 4, A3 8'], [/^D\d$/, 'data written while /CS and /WE are low'], [/^\/O/, 'data read, inverted'], [/^\/CS$/, 'low enables the chip'], [/^\/WE$/, 'low writes, high reads']],
    y: (i, s) => (i['/CS'] || !i['/WE'] ? {} : bits(15 - (s[`m${num(i, A)}`] ?? 0), O)),
    next: (s, i) => (!i['/CS'] && !i['/WE'] ? { ...s, [`m${num(i, A)}`]: num(i, D) } : s),
  });
}

// Analog switches: the switched pins are joined through the on-resistance, whichever way the signal goes. The
// negative supply VEE of the 4051–4053 is a pin only; signals must stay between VSS and VDD.
const SWITCHED = 'switched pin: signal in or out, between the supplies';
const VEE: Says = [[/^VEE$/, 'negative supply of the switches: tie to − (not simulated)'], [/^INH$/, 'high opens all switches: tie to −']];
box('cd4066', 'quad analog switch', {
  pins: '1A 1B 2B 2A 2C 3C VSS 3A 3B 4B 4A 4C 1C VDD', out: [], other: seq('', 1, 4).flatMap((n) => [`${n}A`, `${n}B`]), hc: '74HC4066', ron: 125,
  says: [[/^\dC$/, 'high joins A and B of its switch'], [/^\d[AB]$/, SWITCHED]],
  y: () => ({}), links: (i) => seq('', 1, 4).filter((n) => i[`${n}C`]).map((n) => [`${n}A`, `${n}B`]),
});
box('cd4016', 'quad analog switch', {
  pins: '1A 1B 2B 2A 2C 3C VSS 3A 3B 4B 4A 4C 1C VDD', out: [], other: seq('', 1, 4).flatMap((n) => [`${n}A`, `${n}B`]), ron: 300,
  says: [[/^\dC$/, 'high joins A and B of its switch'], [/^\d[AB]$/, SWITCHED]],
  y: () => ({}), links: (i) => seq('', 1, 4).filter((n) => i[`${n}C`]).map((n) => [`${n}A`, `${n}B`]),
});
box('cd4051', '8-channel analog multiplexer', {
  pins: 'X4 X6 X X7 X5 INH VEE VSS C B A X3 X0 X1 X2 VDD', out: [], other: ['X', ...seq('X', 0, 7), 'VEE'], hc: '74HC4051', ron: 125,
  says: [[/^X$/, 'common pin: joined to the selected channel'], [/^X\d$/, SWITCHED], [/^[ABC]$/, 'number of the channel: A is worth 1, B 2, C 4'], ...VEE],
  y: () => ({}), links: (i) => (i.INH ? [] : [['X', `X${num(i, ['A', 'B', 'C'])}`]]),
});
box('cd4052', 'dual 4-channel analog multiplexer', {
  pins: 'Y0 Y2 Y Y3 Y1 INH VEE VSS B A X3 X0 X X1 X2 VDD', out: [], other: ['X', 'Y', ...seq('X', 0, 3), ...seq('Y', 0, 3), 'VEE'], hc: '74HC4052', ron: 125,
  says: [[/^[XY]$/, 'common pin: joined to the selected channel'], [/^[XY]\d$/, SWITCHED], [/^[AB]$/, 'number of the channel: A is worth 1, B 2'], ...VEE],
  y: () => ({}), links: (i) => (i.INH ? [] : ['X', 'Y'].map((c) => [c, `${c}${num(i, ['A', 'B'])}`])),
});
box('cd4053', 'triple 2-channel analog multiplexer', {
  pins: 'Y1 Y0 Z1 Z Z0 INH VEE VSS C B A X0 X1 X Y VDD', out: [], other: [...['X', 'Y', 'Z'].flatMap((c) => [c, `${c}0`, `${c}1`]), 'VEE'], hc: '74HC4053', ron: 125,
  says: [[/^[XYZ]$/, 'common pin: joined to the selected channel'], [/^[XYZ]\d$/, SWITCHED], [/^[ABC]$/, 'selects channel 0 (low) or 1 (high): A for X, B for Y, C for Z'], ...VEE],
  y: () => ({}), links: (i) => (i.INH ? [] : (['X', 'Y', 'Z'] as const).map((c, k) => [c, `${c}${i['ABC'[k]]}`])),
});

/** All of them, in the order above. */
export const LOGIC_CHIPS: PartDef[] = LIST;
