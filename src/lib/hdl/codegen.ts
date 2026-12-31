// Turns the processes of a design (ir.ts) into JavaScript and runs them. Every signal of up to 32 bits is a place in a
// typed array, wider ones are BigInts, memories are arrays of either. A process runs when something it waits for
// changed; values set with `later` (Verilog's <=, a VHDL signal in a clocked process) show together, once nothing else
// is left to run at that moment. So the clock edge, gated clocks and asynchronous resets act as on the chip.
import { HdlError, bin, cat, ext, isC, lit, mask, mux, reads, slice, un, walk, type E, type Fn, type Netlist, type Place, type Proc, type S, type Sig } from './ir';

/** Runs that may follow one change before it counts as a loop without end. */
const ENDLESS = 20000;
const small = (w: number) => w <= 32;
const num = (v: bigint, w: number) => (small(w) ? String(v) : `${v}n`);

/** Writes expressions and statements; `id` tells where a signal is kept. */
class Writer {
  fns = new Map<Fn, string>();
  private tmp = 0;
  constructor(private redirect: Map<Sig, Sig> = new Map(), private tri: Map<Sig, Sig> = new Map()) {}

  at(s: Sig) { return s.local ? `v${s.id}` : small(s.w) ? `S[${s.id}]` : `B[${s.id}]`; }

  /** A bit position or count as a plain number (too large ones stay too large). */
  count(e: E): string { return small(e.w) ? this.e(e) : `Number(${this.e(e)})`; }
  signed(e: E): string {
    if (!small(e.w)) return `BigInt.asIntN(${e.w},${this.e(e)})`;
    if (isC(e)) return `(${BigInt.asIntN(e.w, e.v)})`;
    return e.w === 32 ? `(${this.e(e)}|0)` : `(${this.e(e)}<<${32 - e.w}>>${32 - e.w})`;
  }
  /** As a JavaScript condition. */
  cond(e: E): string {
    if (e.k === 'bin') {
      const [a, b] = [() => this.e(e.a), () => this.e(e.b)];
      const op = { eq: '===', ne: '!==', ltu: '<', leu: '<=', lts: '<', les: '<=' }[e.op as string];
      if (op) return e.op === 'lts' || e.op === 'les' ? `(${this.signed(e.a)}${op}${this.signed(e.b)})` : `(${a()}${op}${b()})`;
      if (e.w === 1 && e.op === 'and') return `(${this.cond(e.a)}&&${this.cond(e.b)})`;
      if (e.w === 1 && e.op === 'or') return `(${this.cond(e.a)}||${this.cond(e.b)})`;
    }
    if (e.k === 'un' && e.w === 1) {
      if (e.op === 'not') return `!${this.cond(e.a)}`;
      if (e.op === 'redor') return `(${this.e(e.a)}!==${num(0n, e.a.w)})`;
      if (e.op === 'redand') return `(${this.e(e.a)}===${num(mask(e.a.w), e.a.w)})`;
    }
    return `(${this.e(e)}!==${num(0n, e.w)})`;
  }

  e(e: E): string {
    const w = e.w, sm = small(w), m = num(mask(w), w);
    switch (e.k) {
      case 'c': return num(e.v, w);
      case 'ref': return this.at(this.redirect.get(e.s) ?? e.s);
      case 'elem': {
        const n = e.s.n!;
        if (isC(e.i)) return e.i.v < BigInt(n) ? `M${e.s.id}[${e.i.v}]` : num(0n, w);
        // An address past the end reads 0.
        return 2 ** e.i.w <= n ? `M${e.s.id}[${this.count(e.i)}]` : `(M${e.s.id}[${this.count(e.i)}]||${num(0n, w)})`;
      }
      case 'slice': {
        const a = this.e(e.a), A = e.a.w;
        if (typeof e.at === 'number') {
          if (e.at >= A) return num(0n, w);
          if (small(A)) return !sm ? `BigInt(${a}>>>${e.at})` : w + e.at >= A ? `(${a}>>>${e.at})` : e.at === 0 && w < 32 ? `(${a}&${m})` : `(${a}>>>${e.at}&${m})`;
          return sm ? `Number(BigInt.asUintN(${w},${a}>>${e.at}n))` : `BigInt.asUintN(${w},${a}>>${e.at}n)`;
        }
        const at = this.count(e.at);
        if (small(A)) return sm ? `sl(${a},${at},${num(mask(Math.min(w, 32)), 32)})` : `BigInt(sl(${a},${at},4294967295))`;
        return sm ? `Number(big(${a},${at},${w}))` : `big(${a},${at},${w})`;
      }
      case 'cat': {
        let low = w;
        const parts = e.p.map((p) => ((low -= p.w), { p, low })).filter(({ p }) => !(isC(p) && p.v === 0n));
        if (!parts.length) return num(0n, w);
        if (sm) return `((${parts.map(({ p, low }) => (low ? `${this.e(p)}<<${low}` : this.e(p))).join('|')})>>>0)`;
        return `(${parts.map(({ p, low }) => `(${small(p.w) ? `BigInt(${this.e(p)})` : this.e(p)}${low ? `<<${low}n` : ''})`).join('|')})`;
      }
      case 'un': {
        const a = e.a;
        switch (e.op) {
          case 'not': return !sm ? `(${this.e(a)}^${m})` : w === 32 ? `(~${this.e(a)}>>>0)` : `(${this.e(a)}^${m})`;
          case 'neg': return !sm ? `BigInt.asUintN(${w},-${this.e(a)})` : w === 32 ? `(-${this.e(a)}>>>0)` : `(-${this.e(a)}&${m})`;
          case 'redxor': return small(a.w) ? `par(${this.e(a)})` : `parb(${this.e(a)})`;
          default: return `(${this.cond(e)}?1:0)`;
        }
      }
      case 'bin': return this.bin(e);
      case 'mux': return `(${this.cond(e.c)}?${this.e(e.a)}:${this.e(e.b)})`;
      case 'ext': {
        const a = e.a, code = () => this.e(a);
        if (w < a.w) return small(a.w) ? `(${code()}&${m})` : sm ? `Number(BigInt.asUintN(${w},${code()}))` : `BigInt.asUintN(${w},${code()})`;
        if (!e.signed) return sm === small(a.w) ? code() : `BigInt(${code()})`;
        if (sm) return w === 32 ? `(${this.signed(a)}>>>0)` : `(${this.signed(a)}&${m})`;
        return `BigInt.asUintN(${w},${small(a.w) ? `BigInt(${this.signed(a)})` : this.signed(a)})`;
      }
      case 'call': {
        this.fn(e.f);
        return `f${e.f.id}(${e.args.map((a) => this.e(a)).join(',')})`;
      }
    }
  }
  private bin(e: E & { k: 'bin' }): string {
    const w = e.w, sm = small(e.a.w), m = num(mask(w), w);
    const a = () => this.e(e.a), b = () => this.e(e.b);
    // Results of 32-bit operations in JavaScript are signed: made unsigned again, or cut to the width.
    const cut = (s: string) => (!sm ? `BigInt.asUintN(${w},${s})` : w === 32 ? `(${s}>>>0)` : `((${s})&${m})`);
    switch (e.op) {
      case 'and': case 'or': case 'xor': {
        const op = { and: '&', or: '|', xor: '^' }[e.op];
        return sm && w === 32 ? `((${a()}${op}${b()})>>>0)` : `(${a()}${op}${b()})`;
      }
      case 'add': return cut(`${a()}+${b()}`);
      case 'sub': return cut(`${a()}-${b()}`);
      case 'mul': return sm ? cut(`Math.imul(${a()},${b()})`) : cut(`${a()}*${b()}`);
      case 'divu': return sm ? `div(${a()},${b()})` : `divb(${a()},${b()})`;
      case 'modu': return sm ? `mod(${a()},${b()})` : `modb(${a()},${b()})`;
      case 'divs': return cut(`${sm ? 'sdiv' : 'divb'}(${this.signed(e.a)},${this.signed(e.b)})`);
      case 'rems': return cut(`${sm ? 'srem' : 'modb'}(${this.signed(e.a)},${this.signed(e.b)})`);
      case 'mods': return cut(`${sm ? 'smod' : 'smodb'}(${this.signed(e.a)},${this.signed(e.b)})`);
      case 'shl': case 'shr': case 'sra': {
        const n = this.count(e.b);
        if (e.op === 'sra') return sm ? cut(`${this.signed(e.a)}>>Math.min(31,${n})`) : cut(`${this.signed(e.a)}>>BigInt(Math.min(${w},${n}))`);
        if (sm && isC(e.b)) return e.b.v >= BigInt(w) ? '0' : e.op === 'shl' ? cut(`${a()}<<${n}`) : `(${a()}>>>${n})`;
        if (sm) return e.op === 'shl' ? cut(`shl(${a()},${n})`) : `sl(${a()},${n},4294967295)`;
        return e.op === 'shl' ? `(${n}<${w}?${cut(`${a()}<<BigInt(${n})`)}:0n)` : `(${n}<${w}?${a()}>>BigInt(${n}):0n)`;
      }
      default: return `(${this.cond(e)}?1:0)`;
    }
  }

  fn(f: Fn) {
    if (this.fns.has(f)) return;
    this.fns.set(f, '');
    const own = f.locals.filter((s) => !f.args.includes(s));
    this.fns.set(f, `function f${f.id}(${f.args.map((a) => `v${a.id}`).join(',')}){${own.length ? `let ${own.map((s) => `v${s.id}=${num(s.init, s.w)}`).join(',')};` : ''}${this.list(f.body)}return ${num(0n, f.w)}}`);
  }

  /** High-impedance bits of a value (null: none). */
  z(e: E): E | null {
    const zero = (x: E) => lit(0, x.w);
    switch (e.k) {
      case 'c': return e.z ? lit(e.z, e.w) : null;
      case 'ref': { const s = !this.redirect.has(e.s) && this.tri.get(e.s); return s ? { k: 'ref', w: e.w, s } : null; }
      case 'slice': { const z = this.z(e.a); return z && slice(z, e.at, e.w); }
      case 'cat': { const z = e.p.map((p) => this.z(p)); return z.some((x) => x) ? cat(z.map((x, k) => x ?? zero(e.p[k]))) : null; }
      case 'mux': { const [a, b] = [this.z(e.a), this.z(e.b)]; return a || b ? mux(e.c, a ?? zero(e.a), b ?? zero(e.b)) : null; }
      case 'ext': { const z = this.z(e.a); return z && ext(z, e.w); }
      default: return null;
    }
  }

  list(l: S[]): string { return l.map((s) => this.s(s)).join(''); }
  private s(s: S): string {
    switch (s.k) {
      case 'set': {
        const zs = this.tri.get(s.to.s);
        const main = this.set(s.to, s.e, s.later);
        return zs ? main + this.set({ ...s.to, s: zs }, this.z(s.e) ?? lit(0, s.e.w), s.later) : main;
      }
      case 'fill': return `fill${s.later ? 'N' : ''}${s.s.id}(${s.v}n);`;
      case 'if': return `if${this.cond(s.c).replace(/^(?!\()(.*)$/s, '($1)')}{${this.list(s.a)}}${s.b.length ? `else{${this.list(s.b)}}` : ''}`;
      case 'case': return `switch(${this.e(s.e)}){${s.arms.map((a) => `${a.on.map((v) => `case ${num(v, s.e.w)}:`).join('')}{${this.list(a.do)}break}`).join('')}default:{${this.list(s.other)}}}`;
      case 'loop': {
        const g = `g${this.tmp++}`;
        return `{let ${g}=0;L${s.label}:for(;${this.cond(s.c)};){if(++${g}>1048576)endless();N${s.label}:{${this.list(s.body)}}${this.list(s.step)}}}`;
      }
      case 'block': return `L${s.label}:{${this.list(s.body)}}`;
      case 'leave': return `break L${s.label};`;
      case 'again': return `break N${s.label};`;
      case 'return': return s.e ? `return ${this.e(s.e)};` : 'return;';
    }
  }
  private set({ s, i, at, w }: Place, value: E, later: boolean): string {
    const W = s.w;
    if (s.n) {
      const word = i ? this.count(i) : '0';
      if (w > W) {
        // Several words at once.
        const t = `t${this.tmp++}`, n = w / W;
        return `{const ${t}=${this.e(value)},i=${word};${Array.from({ length: n }, (_, k) => {
          const v = small(W) ? (small(w) ? `${t}>>>${k * W}&${num(mask(W), W)}` : `Number(BigInt.asUintN(${W},${t}>>${k * W}n))`) : `BigInt.asUintN(${W},${t}>>${k * W}n)`;
          return `w${later ? 'N' : ''}${s.id}(i+${k},${num(mask(W), W)},${v});`;
        }).join('')}}`;
      }
      const f = `w${later ? 'N' : ''}${s.id}`;
      if (at === 0 && w === W) return `${f}(${word},${num(mask(W), W)},${this.e(value)});`;
      return `{const i=${word},a=${typeof at === 'number' ? at : this.count(at)};if(a<${W})${f}(i,${this.placed(W, w)});}`.replace('$v', () => this.e(value));
    }
    const to = s.local ? `v${s.id}` : `${small(W) ? (later ? 'N' : 'S') : later ? 'C' : 'B'}[${s.id}]`;
    if (at === 0 && w === W) return `${to}=${this.e(value)};`;
    if (typeof at === 'number') {
      if (at >= W) return '';
      const n = Math.min(w, W - at), m = mask(n) << BigInt(at), v = this.e(n < w ? slice(value, 0, n) : value);
      if (small(W)) return `${to}=(${to}&${num(mask(W) & ~m, 32)}|${v}${at ? `<<${at}` : ''})>>>0;`;
      return `${to}=${to}&${mask(W) & ~m}n|${small(n) ? `BigInt(${v})` : v}<<${at}n;`;
    }
    const t = `t${this.tmp++}`;
    return `{const a=${this.count(at)},${t}=${this.e(value)};if(a<${W}){${small(W)
      ? `const m=(${small(w) ? num(mask(w), 32) : '4294967295'}<<a&${num(mask(W), 32)})>>>0;${to}=(${to}&~m|${small(w) ? t : `Number(BigInt.asUintN(32,${t}))`}<<a&m)>>>0;`
      : `const m=${mask(w)}n<<BigInt(a)&${mask(W)}n;${to}=${to}&~m|${small(w) ? `BigInt(${t})` : t}<<BigInt(a)&m;`}}}`;
  }
  /** Mask and value of `w` bits moved to bit `a` of a word of `W`. */
  private placed(W: number, w: number) {
    return small(W) ? `(${num(mask(w), 32)}<<a&${num(mask(W), 32)})>>>0,($v<<a&${num(mask(W), 32)})>>>0` : `${mask(w)}n<<BigInt(a)&${mask(W)}n,${small(w) ? 'BigInt($v)' : '$v'}<<BigInt(a)&${mask(W)}n`;
  }
}

/** Functions that the written code uses. */
const HELP = `
const sl=(a,n,m)=>n<32?(a>>>n&m)>>>0:0,shl=(a,n)=>n<32?a<<n:0;
const big=(a,n,w)=>n<1e8?BigInt.asUintN(w,a>>BigInt(n)):0n;
const par=(a)=>{a^=a>>>16;a^=a>>>8;a^=a>>>4;return 0x6996>>>(a&15)&1},parb=(a)=>{let p=0;for(;a;a>>=32n)p^=Number(a&4294967295n);return par(p)};
const div=(a,b)=>b?a/b>>>0:0,mod=(a,b)=>b?a%b:0,divb=(a,b)=>b?a/b:0n,modb=(a,b)=>b?a%b:0n;
const sdiv=(a,b)=>b?a/b|0:0,srem=(a,b)=>b?a%b|0:0,smod=(a,b)=>b?(a%b+b)%b:0,smodb=(a,b)=>b?(a%b+b)%b:0n;
const endless=()=>{throw new Error('A loop in the program does not end.')};
`;

/** The value of a call whose arguments are all constants. */
export function fold(e: E): E {
  if (e.k !== 'call' || !e.f.done || !e.args.every(isC)) return e;
  let pure = true;
  reads(e, (s) => (pure &&= !!s.local || !!s.fixed));
  if (!pure) return e;
  const w = new Writer();
  const code = w.e(e);
  const mems = new Map<number, Sig>();
  reads(e, (s) => s.fixed && mems.set(s.id, s));
  const [S, B] = [{} as Record<number, number>, {} as Record<number, bigint>];
  for (const s of mems.values()) if (!s.n) small(s.w) ? (S[s.id] = Number(s.init)) : (B[s.id] = s.init);
  const list = [...mems.values()].filter((s) => s.n);
  const v = new Function('S', 'B', ...list.map((s) => `M${s.id}`), `'use strict';${HELP}${[...w.fns.values()].join('\n')}return ${code}`)(S, B, ...list.map(words)) as number | bigint;
  return lit(BigInt(v), e.w);
}
const words = (s: Sig): Uint32Array | bigint[] => {
  const out = Array.from({ length: s.n! }, () => 0n), hex = 4;
  // (Through text when large: cutting a long BigInt word by word takes long.)
  if (s.init && s.w % hex === 0 && s.n! > 64) {
    const text = s.init.toString(16).padStart((s.w * s.n!) / hex, '0'), d = s.w / hex;
    for (let k = 0; k < s.n!; k++) out[k] = BigInt('0x' + text.slice(text.length - (k + 1) * d, text.length - k * d));
  } else if (s.init) for (let k = 0; k < s.n!; k++) out[k] = BigInt.asUintN(s.w, s.init >> BigInt(k * s.w));
  return small(s.w) ? Uint32Array.from(out, Number) : out;
};

/** Reported while a design is built: two processes set the same bits. */
function checkDrivers(net: Netlist, procs: Proc[]) {
  const by = new Map<Sig, { p: Proc; m: bigint; line: number }[]>();
  for (const p of procs) {
    if (p.kind === 'init') continue;
    const mine = new Map<Sig, { m: bigint; line: number }>();
    walk(p.body, { set: (s) => {
      const sig = s.k === 'fill' ? s.s : s.to.s;
      const full = mask(sig.n ? 1 : sig.w);
      const m = s.k === 'set' && !sig.n && typeof s.to.at === 'number' ? mask(s.to.w) << BigInt(s.to.at) : full;
      const old = mine.get(sig);
      mine.set(sig, { m: (old?.m ?? 0n) | m, line: old?.line ?? s.line });
    } });
    for (const [s, d] of mine) {
      const list = by.get(s) ?? [];
      by.set(s, list);
      const other = list.find((o) => o.m & d.m);
      if (other) throw new HdlError(`"${s.name}" is set in two places (also at line ${other.line}): only one process or assignment may drive a signal.`, d.line);
      list.push({ p, ...d });
    }
  }
}

/** A comb process that leaves a signal unset on some path makes a latch. */
function latches(p: Proc): Set<Sig> {
  const all = new Set<Sig>();
  walk(p.body, { set: (s) => { const t = s.k === 'fill' ? s.s : s.to.s; if (!t.local && !p.own?.includes(t)) all.add(t); } });
  const surely = (l: S[]): Set<Sig> => {
    const out = new Set<Sig>();
    for (const s of l) {
      // (A part counts as the whole: parts are often set one by one.)
      if (s.k === 'set') out.add(s.to.s);
      else if (s.k === 'fill') out.add(s.s);
      else if (s.k === 'block') surely(s.body).forEach((x) => out.add(x));
      else if (s.k === 'loop') surely(s.body).forEach((x) => out.add(x));
      else if (s.k === 'if') { const b = surely(s.b); surely(s.a).forEach((x) => b.has(x) && out.add(x)); }
      else if (s.k === 'case') {
        const arms = [...s.arms.map((a) => surely(a.do)), ...(new Set(s.arms.flatMap((a) => a.on)).size >= 2 ** s.e.w ? [] : [surely(s.other)])];
        arms[0]?.forEach((x) => arms.every((a) => a.has(x)) && out.add(x));
      }
    }
    return out;
  };
  surely(p.body).forEach((s) => all.delete(s));
  return all;
}

/** A design ready to run. Port bits are numbered from the port's lowest. */
export class Design {
  readonly ports: Netlist['ports'];
  private S: Uint32Array;
  private B: bigint[];
  private code: { settle(): void; run(half: number): number; change(id: number): void };
  private zOf = new Map<Sig, Sig>();
  private ext = new Map<Sig, Sig>();
  /** Half periods of the clock run so far, and what is called at each at which an output changed. */
  time = 0;
  onChange?: () => void;
  readonly latched: { name: string; line: number }[] = [];

  /** `clock`: the input port that the board's clock drives. */
  constructor(net: Netlist, clock?: string) {
    this.ports = net.ports;
    let next = net.sigs.reduce((n, s) => Math.max(n, s.id), 0) + 1;
    const sigs = [...net.sigs];
    const extra = (name: string, w: number, init: bigint, n?: number): Sig => { const s: Sig = { id: next++, name, w, init, line: 0, ...(n && { n }) }; sigs.push(s); return s; };
    const procs = net.procs.map((p) => ({ ...p }));
    checkDrivers(net, procs);
    for (const p of procs) if (p.kind === 'comb') latches(p).forEach((s) => this.latched.push({ name: s.name, line: p.line }));

    // Signals that carry 'Z' get a second one that says which bits do; a two-way port also one with the level outside
    // and one with the level its pin has, which is what the design reads.
    const inouts = net.ports.filter((p) => p.dir === 'inout');
    const redirect = new Map<Sig, Sig>();
    const written = new Set<Sig>();
    for (const p of procs) walk(p.body, { set: (s) => written.add(s.k === 'fill' ? s.s : s.to.s) });
    for (const { s } of inouts) {
      this.zOf.set(s, extra(`${s.name}'z`, s.w, written.has(s) ? 0n : mask(s.w)));
      this.ext.set(s, extra(`${s.name}'in`, s.w, 0n));
      redirect.set(s, extra(`${s.name}'pin`, s.w, 0n));
    }
    const probe = new Writer(redirect, this.zOf);
    for (let more = true; more; ) {
      more = false;
      for (const p of procs) walk(p.body, { set: (s) => {
        if (s.k !== 'set' || this.zOf.has(s.to.s) || s.to.s.local || !probe.z(s.e)) return;
        this.zOf.set(s.to.s, extra(`${s.to.s.name}'z`, s.to.s.w, 0n, s.to.s.n));
        more = true;
      } });
    }
    const w = new Writer(redirect, this.zOf);
    const ref = (s: Sig): E => ({ k: 'ref', w: s.w, s });
    const raw = new Map<Proc, string>();
    for (const { s } of inouts) {
      const [z, pin] = [this.zOf.get(s)!, redirect.get(s)!];
      const e = bin('or', bin('and', ref(this.ext.get(s)!), ref(z)), bin('and', ref(s), un('not', ref(z))));
      const p: Proc = { kind: 'comb', on: [{ s, edge: 'any' }, { s: z, edge: 'any' }, { s: this.ext.get(s)!, edge: 'any' }], body: [{ k: 'set', to: { s: pin, at: 0, w: s.w }, e, later: false, line: 0 }], name: '', line: 0 };
      raw.set(p, `${w.at(pin)}=${new Writer().e(e)};`);
      procs.push(p);
    }

    // What each process waits for and sets.
    const info = procs.filter((p) => p.kind !== 'init').map((p) => {
      const sets = new Set<Sig>(), later = new Set<Sig>(), uses = new Set<Sig>();
      walk(p.body, {
        set: (s) => { const t = s.k === 'fill' ? s.s : s.to.s; if (t.local) return; const to = s.later ? later : sets; to.add(t); const z = this.zOf.get(t); if (z) to.add(z); },
        expr: (e) => { reads(e, (s) => { if (s.local || s.fixed) return; const r = redirect.get(s) ?? s; uses.add(r); const z = r === s && this.zOf.get(s); if (z) uses.add(z); }); },
      });
      const on = p.on.map((x) => (redirect.has(x.s) ? { ...x, s: redirect.get(x.s)! } : x));
      if (p.kind === 'comb' && !raw.has(p)) {
        on.length = 0;
        const own = new Set(p.own);
        for (const s of uses) if (!own.has(s)) if (p.self || !(sets.has(s) || later.has(s))) on.push({ s, edge: 'any' });
      }
      return { p, on, sets, later, uses };
    });
    // Order: clocked ones first, then each after what it reads, so most run once per change.
    const comb = info.filter((x) => x.p.kind === 'comb'), from = new Map<Sig, typeof info>();
    for (const x of comb) for (const s of [...x.sets, ...x.later]) from.set(s, [...(from.get(s) ?? []), x]);
    const order = info.filter((x) => x.p.kind === 'edge'), seen = new Set<unknown>();
    const visit = (first: (typeof info)[number]) => {
      const stack = [{ x: first, todo: [...first.on] }];
      seen.add(first);
      while (stack.length) {
        const top = stack[stack.length - 1], s = top.todo.pop()?.s;
        if (!s) { order.push(top.x); stack.pop(); continue; }
        for (const y of from.get(s) ?? []) if (!seen.has(y)) (seen.add(y), stack.push({ x: y, todo: [...y.on] }));
      }
    };
    comb.forEach((x) => seen.has(x) || visit(x));

    const wakes = new Map<Sig, { any: Map<number, number>; pos: Map<number, number>; neg: Map<number, number> }>();
    const outs = new Set(net.ports.filter((p) => p.dir !== 'in').flatMap((p) => [p.s, this.zOf.get(p.s)!].filter(Boolean)));
    order.forEach((x, k) => {
      for (const { s, edge } of x.on) {
        const at = wakes.get(s) ?? { any: new Map(), pos: new Map(), neg: new Map() };
        wakes.set(s, at);
        at[edge].set(k >> 5, (at[edge].get(k >> 5) ?? 0) | (1 << (k & 31)));
      }
    });
    const flags = (m: Map<number, number>, when = '') => [...m].map(([d, bits]) => `D${d}|=${when ? `${when}?${bits}:0` : bits};`).join('');
    /** What to do when a signal changed. */
    const woken = (s: Sig) => {
      const at = wakes.get(s);
      const v = small(s.w) ? `S[${s.id}]&1` : `B[${s.id}]&1n`;
      return `${outs.has(s) ? 'O=1;' : ''}${at ? flags(at.any) + flags(at.pos, v) + flags(at.neg, `!(${v})`) : ''}`;
    };
    const mems = sigs.filter((s) => s.n && !s.local);
    const memCode = mems.map((s) => {
      const id = s.id, sm = small(s.w), wake = woken(s);
      return `const Q${id}=[];function w${id}(i,m,v){if(i<${s.n}){const o=M${id}[i],n=${sm ? '(o&~m|v)>>>0' : 'o&~m|v'};if(n!==o){M${id}[i]=n;${wake}}}}
function wN${id}(i,m,v){Q${id}.push(i,m,v)}function q${id}(){for(let k=0;k<Q${id}.length;k+=3)w${id}(Q${id}[k],Q${id}[k+1],Q${id}[k+2]);Q${id}.length=0}
function fill${id}(v){for(let i=0;i<${s.n};i++){w${id}(i,${num(mask(s.w), s.w)},${sm ? `Number(BigInt.asUintN(${s.w},v))` : `BigInt.asUintN(${s.w},v)`});v>>=${s.w}n}}function fillN${id}(v){if(!v)Q${id}.length=0;for(let i=0;i<${s.n};i++){Q${id}.push(i,${num(mask(s.w), s.w)},${sm ? `Number(BigInt.asUintN(${s.w},v))` : `BigInt.asUintN(${s.w},v)`});v>>=${s.w}n}}`;
    }).join('\n');

    const show = (s: Sig) => (s.n ? `q${s.id}();` : small(s.w) ? `if(S[${s.id}]!==N[${s.id}]){S[${s.id}]=N[${s.id}];${woken(s)}}` : `if(B[${s.id}]!==C[${s.id}]){B[${s.id}]=C[${s.id}];${woken(s)}}`);
    const bodies = order.map((x, k) => {
      const body = raw.get(x.p) ?? w.list(x.p.body);
      // Changes of what it sets at once are noticed when it is done, so a default value set first wakes nobody.
      const plain = [...x.sets].filter((s) => !s.n && (wakes.has(s) || outs.has(s) || x.later.has(s)));
      const before = plain.map((s) => `const o${s.id}=${w.at(s)};`).join('');
      const after = plain.map((s) => `if(${w.at(s)}!==o${s.id}){${small(s.w) ? 'N' : 'C'}[${s.id}]=${w.at(s)};${woken(s)}}`).join('');
      const commit = x.later.size ? `function c${k}(){${[...x.later].map(show).join('')}}` : '';
      const then = x.later.size ? (x.p.after && x.p.kind === 'comb' ? `c${k}();` : `K${k >> 5}|=${1 << (k & 31)};`) : '';
      return `function p${k}(){${before}P:{${body.replace(/\breturn;/g, 'break P;')}}${after}${then}}${commit}`;
    });
    const groups = Math.max(1, Math.ceil(order.length / 32));
    const G = Array.from({ length: groups }, (_, d) => d);
    const inGroup = (d: number) => order.map((x, k) => ({ x, k })).filter(({ k }) => k >> 5 === d);
    const settle = `function settle(){let g=0;for(;;){
while(${G.map((d) => `D${d}`).join('|')}){${G.map((d) => `if(D${d}){${inGroup(d).map(({ k }) => `if(D${d}&${1 << (k & 31)}){D${d}&=${~(1 << (k & 31))};p${k}()}`).join('')}}`).join('\n')}
if(++g>${ENDLESS})unsettled()}
if(!(${G.map((d) => `K${d}`).join('|')}))return;
${G.map((d) => `if(K${d}){const c=K${d};K${d}=0;${inGroup(d).filter(({ x }) => x.later.size).map(({ k }) => `if(c&${1 << (k & 31)})c${k}();`).join('')}}`).join('\n')}
if(++g>${ENDLESS})unsettled()}}`;
    const init = net.procs.filter((p) => p.kind === 'init').map((p, k) => `function i${k}(){P:{${w.list(p.body).replace(/\breturn;/g, 'break P;')}}}i${k}();`).join('');
    const clk = clock ? net.ports.find((p) => p.name === clock)?.s : undefined;
    const tick = clk ? `function run(n){let t=0;while(t<n){t++;S[${clk.id}]^=1;${woken(clk)}settle();if(O){O=0;hook(t)}}return t}` : 'function run(n){return n}';
    const change = `function change(id){switch(id){${net.ports.filter((p) => p.dir !== 'out').map((p) => { const s = this.ext.get(p.s) ?? p.s; return `case ${s.id}:${woken(s)}break;`; }).join('')}}settle();if(O){O=0;hook(0)}}`;
    const count = sigs.length ? next : 1;
    this.S = new Uint32Array(count);
    this.B = Array.from({ length: count }, () => 0n);
    for (const s of sigs) if (!s.n && !s.local) small(s.w) ? (this.S[s.id] = Number(s.init)) : (this.B[s.id] = s.init);
    const src = `'use strict';${HELP}let O=0,${G.map((d) => `D${d}=0,K${d}=0`).join(',')};
const unsettled=()=>{throw new Error('The design does not settle: a signal depends on itself without a flip-flop in between (a combinational loop).')};
${memCode}\n${bodies.join('\n')}\n${settle}\n${tick}\n${change}\n${[...w.fns.values()].join('\n')}
${init}
for(let k=0;k<S.length;k++)N[k]=S[k];for(let k=0;k<B.length;k++)C[k]=B[k];
${inGroupAll(order)}settle();O=0;return{settle,run,change}`;
    let t0 = 0;
    const hook = (t: number) => { const was = this.time; this.time = t0 + t; this.onChange?.(); this.time = was; };
    try {
      this.code = new Function('S', 'N', 'B', 'C', ...mems.map((s) => `M${s.id}`), 'hook', src)(this.S, new Uint32Array(count), this.B, [...this.B], ...mems.map(words), hook);
    } catch (e) {
      if (e instanceof SyntaxError) throw new HdlError(`The program could not be turned into a simulation (${e.message}).`);
      throw new HdlError((e as Error).message);
    }
    const run = this.code.run;
    this.code.run = (n) => { t0 = this.time; const r = run(n); this.time = t0 += r; return r; };
  }

  /** Runs `half` half periods of the clock. */
  run(half: number) { this.code.run(half); }
  /** Puts a level on a bit of an input or two-way port. */
  input(s: Sig, bit: number, level: 0 | 1) {
    const to = this.ext.get(s) ?? s;
    if (small(to.w)) {
      const v = ((this.S[to.id] & ~(1 << bit)) | (level << bit)) >>> 0;
      if (v === this.S[to.id]) return;
      this.S[to.id] = v;
    } else {
      const v = (this.B[to.id] & ~(1n << BigInt(bit))) | (BigInt(level) << BigInt(bit));
      if (v === this.B[to.id]) return;
      this.B[to.id] = v;
    }
    this.code.change(to.id);
  }
  /** What the design drives a bit with (null: high impedance). */
  output(s: Sig, bit: number): 0 | 1 | null {
    const z = this.zOf.get(s);
    if (z && this.bit(z, bit)) return null;
    return this.bit(s, bit);
  }
  private bit(s: Sig, bit: number): 0 | 1 {
    return (small(s.w) ? (this.S[s.id] >>> bit) & 1 : Number((this.B[s.id] >> BigInt(bit)) & 1n)) as 0 | 1;
  }
  /** The whole value of a signal (tests). */
  value(s: Sig): bigint { return small(s.w) ? BigInt(this.S[s.id]) : this.B[s.id]; }
}
/** At power-on every process without a clock runs once. */
function inGroupAll(order: { p: Proc }[]) {
  const m = new Map<number, number>();
  order.forEach((x, k) => x.p.kind === 'comb' && m.set(k >> 5, (m.get(k >> 5) ?? 0) | (1 << (k & 31))));
  return [...m].map(([d, b]) => `D${d}|=${b};`).join('');
}
