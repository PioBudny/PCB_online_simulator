// What VHDL and SystemVerilog programs are turned into before they run: signals, expressions, statements and
// processes on plain bits (vhdl.ts and verilog.ts make them, codegen.ts turns them into JavaScript). A value of `w` bits
// is an unsigned number; the operations that treat it as signed say so. The makers below fold constants.

/** An error in the program, at a line of it. */
export class HdlError extends Error {
  constructor(message: string, public line = 0) { super(message); }
}

/** Something that holds a value: a signal, a variable, a memory (`n` words of `w` bits). `local`: a function's own. */
export type Sig = {
  id: number; name: string; w: number; n?: number; local?: boolean; line: number;
  /** Value at power-on (a memory: all its words side by side, word 0 lowest). */
  init: bigint;
  /** The value never changes: its reads are folded. */
  fixed?: boolean;
};

export type Fn = { id: number; name: string; w: number; args: Sig[]; locals: Sig[]; body: S[]; done: boolean };

export type Bin = 'and' | 'or' | 'xor' | 'add' | 'sub' | 'mul' | 'divu' | 'divs' | 'modu' | 'rems' | 'mods' | 'eq' | 'ne' | 'ltu' | 'lts' | 'leu' | 'les' | 'shl' | 'shr' | 'sra';
export type Un = 'not' | 'neg' | 'redand' | 'redor' | 'redxor';
export type E =
  /** `z`: bits that are high impedance ('Z'); `x`: bits that are don't care. */
  | { k: 'c'; w: number; v: bigint; z?: bigint; x?: bigint }
  | { k: 'ref'; w: number; s: Sig }
  | { k: 'elem'; w: number; s: Sig; i: E }
  | { k: 'slice'; w: number; a: E; at: E | number }
  | { k: 'cat'; w: number; p: E[] }
  | { k: 'un'; w: number; op: Un; a: E }
  | { k: 'bin'; w: number; op: Bin; a: E; b: E }
  | { k: 'mux'; w: number; c: E; a: E; b: E }
  | { k: 'ext'; w: number; a: E; signed: boolean }
  | { k: 'call'; w: number; f: Fn; args: E[] };

/** Where a value goes: `w` bits from bit `at` of a signal (of word `i` of a memory). */
export type Place = { s: Sig; i?: E; at: E | number; w: number };
export type S =
  | { k: 'set'; to: Place; e: E; later: boolean; line: number }
  | { k: 'fill'; s: Sig; v: bigint; later: boolean; line: number }
  | { k: 'if'; c: E; a: S[]; b: S[] }
  | { k: 'case'; e: E; arms: { on: bigint[]; do: S[] }[]; other: S[] }
  | { k: 'loop'; c: E; step: S[]; body: S[]; label: number }
  | { k: 'block'; body: S[]; label: number }
  | { k: 'leave'; label: number }
  | { k: 'again'; label: number }
  | { k: 'return'; e?: E };

export type Edge = { s: Sig; edge: 'pos' | 'neg' | 'any' };
/** `comb`: runs again whenever something it reads changes (`self`: also something it writes itself). `edge`: runs on its
 *  edges. `init`: once, at power-on. `after`: what it sets shows when it ends (VHDL), not at once. */
export type Proc = { kind: 'comb' | 'edge' | 'init'; on: Edge[]; body: S[]; self?: boolean; after?: boolean; name: string; line: number; own?: Sig[] };

export type Port = { name: string; dir: 'in' | 'out' | 'inout'; w: number; s: Sig; /** index of its leftmost and rightmost bit, none for a single wire */ range?: [number, number]; line: number };
export type Note = { kind: 'error' | 'warning'; line: number; text: string };
export type Netlist = { top: string; ports: Port[]; sigs: Sig[]; procs: Proc[]; notes: Note[] };

export const mask = (w: number) => (1n << BigInt(w)) - 1n;
export const bitsFor = (n: number) => { let w = 1; while (2 ** w < n) w++; return w; };
export const toSigned = (v: bigint, w: number) => BigInt.asIntN(w, v);

export const lit = (v: bigint | number, w: number): E => ({ k: 'c', w, v: BigInt.asUintN(w, BigInt(v)) });
export const isC = (e: E): e is Extract<E, { k: 'c' }> => e.k === 'c';
const LIMIT = 1 << 24;

export function evalBin(op: Bin, a: bigint, b: bigint, w: number, wb = w): bigint {
  const [sa, sb] = [toSigned(a, w), toSigned(b, wb)];
  switch (op) {
    case 'and': return a & b;
    case 'or': return a | b;
    case 'xor': return a ^ b;
    case 'add': return a + b;
    case 'sub': return a - b;
    case 'mul': return a * b;
    case 'divu': return b ? a / b : 0n;
    case 'divs': return b ? sa / sb : 0n;
    case 'modu': return b ? a % b : 0n;
    case 'rems': return b ? sa % sb : 0n;
    case 'mods': return b ? ((sa % sb) + sb) % sb : 0n;
    case 'eq': return a === b ? 1n : 0n;
    case 'ne': return a !== b ? 1n : 0n;
    case 'ltu': return a < b ? 1n : 0n;
    case 'lts': return sa < sb ? 1n : 0n;
    case 'leu': return a <= b ? 1n : 0n;
    case 'les': return sa <= sb ? 1n : 0n;
    case 'shl': return b >= BigInt(w) ? 0n : a << b;
    case 'shr': return b >= BigInt(w) ? 0n : a >> b;
    case 'sra': return b >= BigInt(w) ? (sa < 0n ? -1n : 0n) : sa >> b;
  }
}
const COMPARE = new Set<Bin>(['eq', 'ne', 'ltu', 'lts', 'leu', 'les']);
export function bin(op: Bin, a: E, b: E): E {
  const w = COMPARE.has(op) ? 1 : a.w;
  if (isC(a) && isC(b)) return lit(evalBin(op, a.v, b.v, a.w, b.w), w);
  // A constant 0 or all ones decides some of them.
  if (op === 'and' || op === 'or') {
    const [c, o] = isC(a) ? [a, b] : [b, a];
    if (isC(c)) {
      const zero = c.v === 0n, ones = c.v === mask(w);
      if (op === 'and' ? zero : ones) return c;
      if (op === 'and' ? ones : zero) return o;
    }
  }
  if ((op === 'add' || op === 'sub' || op === 'shl' || op === 'shr') && isC(b) && b.v === 0n) return a;
  if (op === 'mul' && (isC(a) ? a.v === 1n : false)) return b;
  if (op === 'mul' && isC(b) && b.v === 1n) return a;
  return { k: 'bin', op, w, a, b };
}
export function un(op: Un, a: E): E {
  const w = op === 'not' || op === 'neg' ? a.w : 1;
  if (isC(a)) {
    let ones = 0;
    if (op === 'redxor') for (let v = a.v; v; v >>= 1n) ones ^= Number(v & 1n);
    return lit(op === 'not' ? ~a.v : op === 'neg' ? -a.v : op === 'redand' ? (a.v === mask(a.w) ? 1 : 0) : op === 'redor' ? (a.v ? 1 : 0) : ones, w);
  }
  if (a.w === 1 && op !== 'not' && op !== 'neg') return a;
  if (op === 'not' && a.k === 'un' && a.op === 'not') return a.a;
  return { k: 'un', op, w, a };
}
export function mux(c: E, a: E, b: E): E {
  if (isC(c)) return c.v ? a : b;
  return { k: 'mux', w: a.w, c, a, b };
}
export function ext(a: E, w: number, signed = false): E {
  if (a.w === w) return a;
  if (isC(a)) return { k: 'c', w, v: BigInt.asUintN(w, signed ? toSigned(a.v, a.w) : a.v), ...(a.z && { z: BigInt.asUintN(w, a.z) }), ...(a.x && { x: BigInt.asUintN(w, a.x) }) };
  // Lengthened and cut again: once is enough.
  if (a.k === 'ext' && w <= a.a.w) return ext(a.a, w);
  return { k: 'ext', w, a, signed };
}
export const truth = (a: E): E => (a.w === 1 ? a : un('redor', a));

const at0 = (at: E | number): E | number => (typeof at !== 'number' && isC(at) ? (at.v > BigInt(LIMIT) ? LIMIT : Number(at.v)) : at);
export function slice(a: E, from: E | number, w: number): E {
  const at = at0(from);
  if (typeof at === 'number') {
    if (at === 0 && w === a.w) return a;
    const cut = (v: bigint) => BigInt.asUintN(w, v >> BigInt(at));
    if (isC(a)) return { k: 'c', w, v: cut(a.v), ...(a.z && cut(a.z) && { z: cut(a.z) }), ...(a.x && cut(a.x) && { x: cut(a.x) }) };
    if (a.k === 'slice' && typeof a.at === 'number' && at + w <= a.w) return slice(a.a, a.at + at, w);
    if (a.k === 'cat') {
      // Within one piece.
      let low = 0;
      for (let k = a.p.length - 1; k >= 0; low += a.p[k--].w) if (at >= low && at + w <= low + a.p[k].w) return slice(a.p[k], at - low, w);
    }
  }
  return { k: 'slice', w, a, at };
}
/** Pieces side by side, the highest first. */
export function cat(p: E[]): E {
  const all = p.flatMap((e) => (e.k === 'cat' ? e.p : [e])).filter((e) => e.w > 0);
  if (all.length === 1) return all[0];
  const w = all.reduce((n, e) => n + e.w, 0);
  if (all.every(isC)) {
    let [v, z, x] = [0n, 0n, 0n];
    for (const e of all as Extract<E, { k: 'c' }>[]) {
      const by = BigInt(e.w);
      [v, z, x] = [(v << by) | e.v, (z << by) | (e.z ?? 0n), (x << by) | (e.x ?? 0n)];
    }
    return { k: 'c', w, v, ...(z && { z }), ...(x && { x }) };
  }
  return { k: 'cat', w, p: all };
}

/* Places. A memory's word `i`; `within`: a part of a place. */
const plus = (a: E | number, b: E | number): E | number => {
  if (typeof a === 'number' && typeof b === 'number') return a + b;
  if (a === 0) return b;
  if (b === 0) return a;
  const wide = (x: E | number) => (typeof x === 'number' ? lit(x, 32) : ext(x, 32));
  return at0(bin('add', wide(a), wide(b)));
};
export const times = (a: E | number, n: number): E | number => (typeof a === 'number' ? a * n : n === 1 ? a : at0(bin('mul', ext(a, 32), lit(n, 32))));
export const whole = (s: Sig): Place => ({ s, at: 0, w: s.w * (s.n ?? 1) });
/** `w` bits from bit `at` of a place. Of a memory: a word, or a part of one, when `w` is at most a word. */
export function within(p: Place, at: E | number, w: number): Place {
  return { ...p, at: plus(p.at, at0(at)), w };
}
/** Element `i` of a place that is `n` elements of `w` bits. */
export function item(p: Place, i: E | number, w: number): Place {
  if (p.s.n && !p.i && w === p.s.w) return { s: p.s, i: typeof i === 'number' ? lit(i, 32) : i, at: 0, w };
  return within(p, times(at0(i), w), w);
}
export function read(p: Place): E {
  const s = p.s;
  if (s.fixed && (!p.i || isC(p.i)) && typeof p.at === 'number' && (!s.n || p.i || p.w <= 4096))
    return slice(lit(s.init, s.w * (s.n ?? 1)), p.at + (p.i ? Number((p.i as { v: bigint }).v) * s.w : 0), p.w);
  if (s.n && !p.i) {
    // Several words of a memory side by side.
    if (typeof p.at !== 'number') throw new HdlError(`This use of the array "${s.name}" is not supported.`, s.line);
    const words: E[] = [];
    for (let k = Math.floor(p.at / s.w); k * s.w < p.at + p.w; k++) words.unshift({ k: 'elem', w: s.w, s, i: lit(k, 32) });
    if (words.length > 4096) throw new HdlError(`The array "${s.name}" is too large to be used as one value.`, s.line);
    return slice(cat(words), p.at % s.w, p.w);
  }
  const all: E = p.i ? { k: 'elem', w: s.w, s, i: p.i } : { k: 'ref', w: s.w, s };
  return slice(all, p.at, p.w);
}
/** Statements that put `e` in a place. */
export function put(p: Place, e: E, later: boolean, line: number): S[] {
  const s = p.s;
  if (!s.n || p.i) return [{ k: 'set', to: p, e, later, line }];
  if (typeof p.at !== 'number' || p.at % s.w || p.w % s.w) throw new HdlError(`This assignment to the array "${s.name}" is not supported.`, line);
  if (isC(e) && p.at === 0 && p.w === s.w * s.n) return [{ k: 'fill', s, v: e.v, later, line }];
  const [first, n] = [p.at / s.w, p.w / s.w];
  if (n > 1024) throw new HdlError(`The array "${s.name}" is too large to be copied in one step.`, line);
  const order = Array.from({ length: n }, (_, k) => k);
  // Copied at once from itself (a shift register), the words move in the order that reads each before it changes.
  if (!later && n > 1) return [{ k: 'set', to: { s, at: 0, w: p.w, i: lit(first, 32) }, e, later, line }];
  return order.map((k) => ({ k: 'set', to: { s, i: lit(first + k, 32), at: 0, w: s.w }, e: slice(e, k * s.w, s.w), later, line }));
}

/** Calls `f` on every signal an expression reads (through the functions it calls too). */
export function reads(e: E, f: (s: Sig) => void, seen = new Set<Fn>()): void {
  switch (e.k) {
    case 'c': return;
    case 'ref': return f(e.s);
    case 'elem': f(e.s); return reads(e.i, f, seen);
    case 'slice': if (typeof e.at !== 'number') reads(e.at, f, seen); return reads(e.a, f, seen);
    case 'cat': return e.p.forEach((x) => reads(x, f, seen));
    case 'un': case 'ext': return reads(e.a, f, seen);
    case 'bin': reads(e.a, f, seen); return reads(e.b, f, seen);
    case 'mux': reads(e.c, f, seen); reads(e.a, f, seen); return reads(e.b, f, seen);
    case 'call':
      e.args.forEach((x) => reads(x, f, seen));
      if (!seen.has(e.f)) (seen.add(e.f), walk(e.f.body, { expr: (x) => reads(x, f, seen) }));
  }
}
/** Visits every expression and every place written in a list of statements. */
export function walk(list: S[], on: { expr?: (e: E) => void; set?: (s: S & { k: 'set' | 'fill' }) => void }) {
  for (const s of list) {
    switch (s.k) {
      case 'set':
        on.expr?.(s.e);
        if (s.to.i) on.expr?.(s.to.i);
        if (typeof s.to.at !== 'number') on.expr?.(s.to.at);
        on.set?.(s);
        break;
      case 'fill': on.set?.(s); break;
      case 'if': on.expr?.(s.c); walk(s.a, on); walk(s.b, on); break;
      case 'case': on.expr?.(s.e); s.arms.forEach((a) => walk(a.do, on)); walk(s.other, on); break;
      case 'loop': on.expr?.(s.c); walk(s.body, on); walk(s.step, on); break;
      case 'block': walk(s.body, on); break;
      case 'return': if (s.e) on.expr?.(s.e);
    }
  }
}
