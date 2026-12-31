// VHDL for the FPGA boards: reads the program and builds the design of its top entity (ir.ts). Covered is what synthesis
// tools accept: entities with generics, processes, concurrent assignments, components, generate, functions and
// procedures, packages, records, arrays, enumerations, ieee.numeric_std (and std_logic_unsigned and its relatives).
import { fold } from './codegen';
import { HdlError, bin, bitsFor, cat, ext, isC, item, lit, mask, mux, put, read, reads, slice, toSigned, un, walk, whole, within, type E, type Edge, type Fn, type Netlist, type Note, type Place, type S, type Sig } from './ir';

/* ---------------------------------------------------------------- words */
type Tok = { t: 'id' | 'int' | 'char' | 'str' | 'bits' | 'op' | 'end'; s: string; raw: string; line: number };
const OPS = ['=>', '**', ':=', '/=', '>=', '<=', '<>', '??', '?=', '?/='];

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let at = 0, line = 1;
  const push = (t: Tok['t'], s: string, raw = s) => out.push({ t, s, raw, line });
  while (at < src.length) {
    const rest = src.slice(at, at + 4096);
    let m: RegExpExecArray | null;
    const take = () => { for (const c of m![0]) if (c === '\n') line++; at += m![0].length; };
    if ((m = /^\s+/.exec(rest)) || (m = /^--[^\n]*/.exec(rest))) { take(); continue; }
    if (rest.startsWith('/*')) { const e = src.indexOf('*/', at); if (e < 0) throw new HdlError('This comment has no end (*/).', line); m = [src.slice(at, e + 2)] as unknown as RegExpExecArray; take(); continue; }
    if ((m = /^(\d*)([sux]*)?([box]|d)"([0-9a-fA-FxXzZuUwWlLhH_-]*)"/i.exec(rest)) && (m[3] || m[2])) {
      const base = m[3].toLowerCase(), text = m[4].replace(/_/g, '');
      const signed = /s/i.test(m[2] ?? '');
      let bits = '';
      if (base === 'd') bits = BigInt(text || 0).toString(2);
      else for (const c of text) bits += /[0-9a-f]/i.test(c) ? parseInt(c, 16).toString(2).padStart(base === 'x' ? 4 : base === 'o' ? 3 : 1, '0') : c.toUpperCase().repeat(base === 'x' ? 4 : base === 'o' ? 3 : 1);
      if (m[1]) bits = bits.length > +m[1] ? bits.slice(-m[1]) : bits.padStart(+m[1], signed ? bits[0] ?? '0' : '0');
      push('bits', bits); take(); continue;
    }
    if ((m = /^\d[\d_]*#[0-9a-fA-F_]+#/.exec(rest))) {
      const [b, d] = m[0].split('#');
      let v = 0n;
      for (const c of d.replace(/_/g, '')) v = v * BigInt(b) + BigInt(parseInt(c, 16));
      push('int', String(v)); take(); continue;
    }
    if ((m = /^\d[\d_]*(\.\d[\d_]*)?(e\+?\d+)?/i.exec(rest))) {
      if (m[1]) throw new HdlError(`"${m[0]}": numbers with a fraction do not exist on the chip.`, line);
      const [n, e] = m[0].toLowerCase().replace(/[_+]/g, '').split('e');
      push('int', String(BigInt(n) * 10n ** BigInt(e ?? 0))); take(); continue;
    }
    if ((m = /^[a-z]\w*/i.exec(rest))) { push('id', m[0].toLowerCase(), m[0]); take(); continue; }
    if ((m = /^\\([^\\]+)\\/.exec(rest))) { push('id', m[1], m[1]); take(); continue; }
    // A ' after a name or a ) is an attribute, otherwise it starts a character.
    const last = out[out.length - 1];
    if ((m = /^'(.)'/.exec(rest)) && !(last && ((last.t === 'id' && !RESERVED.has(last.s)) || last.s === ')'))) { push('char', m[1]); take(); continue; }
    if ((m = /^"((?:[^"\n]|"")*)"/.exec(rest))) { push('str', m[1].replace(/""/g, '"')); take(); continue; }
    const op = OPS.find((o) => rest.startsWith(o)) ?? rest[0];
    if (!/^[-+*/&=<>:;,.()|'?[\]]/.test(op)) throw new HdlError(op === '"' ? 'This text has no closing ".' : `The character "${op}" does not belong here.`, line);
    push('op', op); at += op.length;
  }
  push('end', 'the end of the program');
  return out;
}

/* ---------------------------------------------------------------- parser */
type RangeX = { k: 'range'; l: X; r: X; down: boolean; line: number };
type X =
  | { k: 'name'; id: string; line: number }
  | { k: 'int'; v: bigint; line: number }
  | { k: 'char'; c: string; line: number }
  | { k: 'str'; s: string; bits: boolean; line: number }
  | { k: 'apply'; f: X; args: Arg[]; line: number }
  | { k: 'sel'; a: X; id: string; line: number }
  | { k: 'attr'; a: X; id: string; arg?: X; line: number }
  | { k: 'un'; op: string; a: X; line: number }
  | { k: 'bin'; op: string; a: X; b: X; line: number }
  | { k: 'agg'; items: { on: (X | 'others')[] | null; v: X }[]; line: number }
  | { k: 'qual'; t: X; a: X; line: number }
  | { k: 'when'; v: X; c: X; other?: X; line: number }
  | { k: 'open'; line: number }
  | RangeX;
type Arg = { name?: X; v: X };
/** A type as written: its name, with a constraint. */
type TypeX = { id: string; limits: X[]; range?: X; line: number };
type Decl =
  | { k: 'obj'; cls: 'signal' | 'variable' | 'constant'; names: Tok[]; t: TypeX; init?: X; line: number }
  | { k: 'type'; id: string; def: TypeDef; line: number }
  | { k: 'subtype'; id: string; t: TypeX; line: number }
  | { k: 'fn'; f: FnX; line: number }
  | { k: 'comp'; id: string; line: number }
  | { k: 'alias'; id: string; t?: TypeX; e: X; line: number };
type TypeDef = { k: 'enum'; lits: string[] } | { k: 'int'; range: X } | { k: 'array'; dims: (X | null)[]; el: TypeX } | { k: 'record'; fields: { id: string; t: TypeX }[] };
type Param = { id: string; raw: string; cls: string; dir: string; t: TypeX; init?: X; line: number };
type FnX = { id: string; args: Param[]; ret?: TypeX; decls: Decl[]; body?: St[]; line: number };
type St =
  | { k: 'sig' | 'var'; to: X; e: X; line: number }
  | { k: 'if'; arms: { c: X; do: St[] }[]; other: St[]; line: number }
  | { k: 'case'; e: X; arms: { on: (X | 'others')[]; do: St[] }[]; wild: boolean; line: number }
  | { k: 'for'; v: string; range: X; body: St[]; label?: string; line: number }
  | { k: 'while'; c?: X; body: St[]; label?: string; line: number }
  | { k: 'exit' | 'next'; label?: string; c?: X; line: number }
  | { k: 'return'; e?: X; line: number }
  | { k: 'call'; f: X; line: number }
  | { k: 'wait'; c?: X; line: number }
  | { k: 'null'; line: number };
type Conc =
  | { k: 'process'; on: X[] | 'all' | null; decls: Decl[]; body: St[]; label?: string; line: number }
  | { k: 'set'; to: X; e: X; line: number }
  | { k: 'select'; e: X; to: X; arms: { on: (X | 'others')[]; v: X }[]; line: number }
  | { k: 'inst'; of: string; generics: Arg[]; ports: Arg[]; label: string; line: number }
  | { k: 'gen'; v: string; range: X; decls: Decl[]; body: Conc[]; label: string; line: number }
  | { k: 'genif'; arms: { c: X | null; decls: Decl[]; body: Conc[] }[]; label: string; line: number }
  | { k: 'gencase'; e: X; arms: { on: (X | 'others')[]; decls: Decl[]; body: Conc[] }[]; label: string; line: number }
  | { k: 'block'; decls: Decl[]; body: Conc[]; label: string; line: number }
  | { k: 'call'; f: X; line: number };
type Unit =
  | { k: 'entity'; id: string; raw: string; generics: Param[]; ports: Param[]; uses: string[]; line: number }
  | { k: 'arch'; id: string; of: string; decls: Decl[]; body: Conc[]; uses: string[]; line: number }
  | { k: 'package' | 'body'; id: string; decls: Decl[]; uses: string[]; line: number };

const LOGICAL = new Set(['and', 'or', 'xor', 'nand', 'nor', 'xnor']);
const RELATION = new Set(['=', '/=', '<', '<=', '>', '>=', '?=', '?/=']);
const SHIFTS = new Set(['sll', 'srl', 'sla', 'sra', 'rol', 'ror']);
const RESERVED = new Set(['entity', 'architecture', 'is', 'of', 'begin', 'end', 'port', 'generic', 'map', 'signal', 'variable', 'constant', 'process', 'if', 'then', 'else', 'elsif', 'case', 'when', 'others', 'for', 'loop', 'while', 'generate', 'in', 'out', 'inout', 'to', 'downto', 'type', 'subtype', 'function', 'procedure', 'return', 'component', 'package', 'body', 'library', 'use', 'and', 'or', 'not', 'xor', 'nand', 'nor', 'xnor', 'null', 'wait', 'until', 'select', 'with', 'array', 'record', 'exit', 'next', 'range', 'all', 'open', 'attribute', 'alias', 'assert', 'report', 'severity', 'block', 'after', 'mod', 'rem', 'abs']);

class Parser {
  private at = 0;
  constructor(private toks: Tok[]) {}
  private get tok() { return this.toks[this.at]; }
  private peek(n = 1) { return this.toks[Math.min(this.at + n, this.toks.length - 1)]; }
  private is(s: string) { const t = this.tok; return (t.t === 'op' || t.t === 'id') && t.s === s; }
  private eat(s: string) { if (!this.is(s)) return false; this.at++; return true; }
  private fail(what: string): never {
    const t = this.tok, same = !this.at || (t.t !== 'end' && this.toks[this.at - 1].line === t.line);
    throw new HdlError(`${what} expected, but found ${t.t === 'end' ? t.s : `"${t.raw}"`}.`, same ? t.line : this.toks[this.at - 1].line);
  }
  private need(s: string) { if (!this.eat(s)) this.fail(`"${s}"`); }
  private name(what = 'A name') { const t = this.tok; if (t.t !== 'id' || RESERVED.has(t.s)) return this.fail(what); this.at++; return t.s; }
  /** `end [kind] [name] ;` */
  private end(...kinds: string[]) { this.need('end'); kinds.forEach((k) => this.eat(k)); if (this.tok.t === 'id' && !this.is(';')) this.at++; this.need(';'); }
  private skip() { while (!this.is(';')) { if (this.tok.t === 'end') this.fail('";"'); this.at++; } this.at++; }

  file(): Unit[] {
    const out: Unit[] = [];
    let uses: string[] = [];
    while (this.tok.t !== 'end') {
      const line = this.tok.line;
      if (this.eat('library')) { this.skip(); continue; }
      if (this.eat('use')) { do { let s = this.tok.s; this.at++; while (this.eat('.')) { s += '.' + this.tok.s; this.at++; } uses.push(s); } while (this.eat(',')); this.need(';'); continue; }
      if (this.eat('entity')) {
        const raw = this.tok.raw, id = this.name(); this.need('is');
        const generics = this.eat('generic') ? this.params('constant') : [];
        const ports = this.eat('port') ? this.params('signal') : [];
        this.decls();
        if (this.eat('begin')) while (!this.is('end')) this.skip();
        this.end('entity');
        out.push({ k: 'entity', id, raw, generics, ports, uses, line });
      } else if (this.eat('architecture')) {
        const id = this.name(); this.need('of'); const of = this.name(); this.need('is');
        const decls = this.decls(); this.need('begin');
        const body = this.concs(line, 'architecture');
        this.end('architecture');
        out.push({ k: 'arch', id, of, decls, body, uses, line });
      } else if (this.eat('package')) {
        const body = this.eat('body'), id = this.name(); this.need('is');
        const decls = this.decls();
        this.need('end'); this.eat('package'); this.eat('body'); if (this.tok.t === 'id') this.at++; this.need(';');
        out.push({ k: body ? 'body' : 'package', id, decls, uses, line });
      } else if (this.eat('configuration')) { while (!(this.is('end') && this.peek().s !== 'for')) this.at++; this.skip(); }
      else this.fail('"entity" or "architecture"');
      // (An architecture sees what its entity uses anyway.)
      uses = [];
    }
    return out;
  }
  private params(cls: string): Param[] {
    const out: Param[] = [];
    this.need('(');
    for (;;) {
      const line = this.tok.line;
      const c = ['signal', 'variable', 'constant'].find((k) => this.eat(k)) ?? '';
      const names = [this.tok]; this.name('The name of a port');
      while (this.eat(',')) { names.push(this.tok); this.name(); }
      this.need(':');
      const dir = ['in', 'out', 'inout', 'buffer', 'linkage'].find((k) => this.eat(k)) ?? 'in';
      const t = this.type(), init = this.eat(':=') ? this.expr() : undefined;
      for (const n of names) out.push({ id: n.s, raw: n.raw, cls: c || cls, dir: dir === 'buffer' ? 'out' : dir, t, init, line });
      if (!this.eat(';')) break;
      if (this.is(')')) throw new HdlError('The last port has no ";" after it.', this.toks[this.at - 1].line);
    }
    this.need(')');
    if (cls) this.need(';');
    return out;
  }
  private type(): TypeX {
    const line = this.tok.line;
    let id = this.name('A type');
    while (this.eat('.')) id = this.name();
    if (['time', 'real', 'delay_length'].includes(id)) throw new HdlError(`The type "${id}" does not exist on the chip.`, line);
    // (A resolution function's name in front of the type.)
    if (this.tok.t === 'id' && !RESERVED.has(this.tok.s)) id = this.name();
    const limits: X[] = [];
    let range: X | undefined;
    if (this.eat('(')) { do limits.push(this.discrete()); while (this.eat(',')); this.need(')'); if (this.is('(')) { this.at++; limits.push(this.discrete()); this.need(')'); } }
    else if (this.eat('range')) range = this.discrete();
    return { id, limits, range, line };
  }
  /** A range: `7 downto 0`, `x'range`, `integer range 0 to 3` or a type. */
  private discrete(): X {
    const line = this.tok.line, l = this.expr();
    if (this.eat('range')) return this.discrete();
    const down = this.is('downto');
    if (down || this.is('to')) { this.at++; return { k: 'range', l, r: this.expr(), down, line }; }
    return l;
  }
  private decls(): Decl[] {
    const out: Decl[] = [];
    for (;;) {
      const line = this.tok.line;
      if (this.eat(';')) continue;
      this.eat('shared');
      const cls = ['signal', 'variable', 'constant'].find((k) => this.eat(k)) as 'signal' | undefined;
      if (cls) {
        const names = [this.tok]; this.name();
        while (this.eat(',')) { names.push(this.tok); this.name(); }
        this.need(':');
        const t = this.type();
        out.push({ k: 'obj', cls, names, t, init: this.eat(':=') ? this.expr() : undefined, line });
        this.need(';');
      } else if (this.eat('type')) {
        const id = this.name();
        if (this.eat(';')) continue;
        this.need('is');
        let def: TypeDef;
        if (this.eat('(')) {
          const lits: string[] = [];
          do { lits.push(this.tok.t === 'char' ? `'${this.tok.s}'` : this.tok.s); if (this.tok.t === 'char') this.at++; else this.name(); } while (this.eat(','));
          this.need(')');
          def = { k: 'enum', lits };
        } else if (this.eat('range')) def = { k: 'int', range: this.discrete() };
        else if (this.eat('array')) {
          this.need('(');
          const dims: (X | null)[] = [];
          do {
            // `natural range <>`: a size left open.
            const from = this.at;
            if (this.tok.t === 'id' && this.peek().s === 'range' && this.peek(2).s === '<>') { this.at += 3; dims.push(null); }
            else { this.at = from; dims.push(this.discrete()); }
          } while (this.eat(','));
          this.need(')'); this.need('of');
          def = { k: 'array', dims, el: this.type() };
        } else if (this.eat('record')) {
          const fields: { id: string; t: TypeX }[] = [];
          while (!this.is('end')) { const names = [this.name()]; while (this.eat(',')) names.push(this.name()); this.need(':'); const t = this.type(); names.forEach((n) => fields.push({ id: n, t })); this.need(';'); }
          this.need('end'); this.eat('record'); if (this.tok.t === 'id') this.at++;
          def = { k: 'record', fields };
        } else return this.fail('"(", "array", "record" or "range"');
        this.need(';');
        out.push({ k: 'type', id, def, line });
      } else if (this.eat('subtype')) { const id = this.name(); this.need('is'); out.push({ k: 'subtype', id, t: this.type(), line }); this.need(';'); }
      else if (this.is('function') || this.is('procedure') || this.is('pure') || this.is('impure')) out.push({ k: 'fn', f: this.fn(), line });
      else if (this.eat('component')) {
        const id = this.name(); this.eat('is');
        if (this.eat('generic')) this.params('constant');
        if (this.eat('port')) this.params('signal');
        this.end('component');
        out.push({ k: 'comp', id, line });
      } else if (this.eat('alias')) {
        const id = this.name(), t = this.eat(':') ? this.type() : undefined;
        this.need('is');
        out.push({ k: 'alias', id, t, e: this.expr(), line });
        this.need(';');
      } else if (this.is('attribute') || this.is('use') || this.is('disconnect') || (this.is('for') && this.peek(2).s === ':')) this.skip();
      else return out;
    }
  }
  private fn(): FnX {
    const line = this.tok.line;
    this.eat('pure'); this.eat('impure');
    const proc = this.is('procedure');
    this.at++;
    let id = this.tok.s;
    if (this.tok.t === 'str') throw new HdlError('Operators of your own (function "+") are not supported: give the function a name.', line);
    id = this.name();
    const args = this.is('(') ? this.params('') : [];
    let ret: TypeX | undefined;
    if (!proc) { this.need('return'); ret = this.type(); }
    if (this.eat(';')) return { id, args, ret, decls: [], line };
    this.need('is');
    const decls = this.decls(); this.need('begin');
    const body = this.stmts();
    this.end(proc ? 'procedure' : 'function');
    return { id, args, ret, decls, body, line };
  }

  /* concurrent statements */
  private concs(line: number, what: string): Conc[] {
    const out: Conc[] = [];
    while (!this.is('end') && !this.is('elsif') && !this.is('else') && !this.is('when')) {
      if (this.tok.t === 'end') throw new HdlError(`This ${what} has no "end".`, line);
      const c = this.conc();
      if (c) out.push(c);
    }
    return out;
  }
  private genBody(line: number): { decls: Decl[]; body: Conc[] } {
    const from = this.at;
    let decls = this.decls();
    if (!this.eat('begin')) { this.at = from; decls = []; }
    const body = this.concs(line, 'generate');
    if (this.is('end') && this.peek().s === ';') this.at += 2;
    return { decls, body };
  }
  private conc(): Conc | null {
    const line = this.tok.line;
    let label = '';
    if (this.tok.t === 'id' && this.peek().s === ':' ) { label = this.name(); this.at++; }
    this.eat('postponed');
    if (this.eat('process')) {
      let on: X[] | 'all' | null = null;
      if (this.eat('(')) { if (this.eat('all')) on = 'all'; else { on = [this.expr()]; while (this.eat(',')) on.push(this.expr()); } this.need(')'); }
      this.eat('is');
      const decls = this.decls(); this.need('begin');
      const body = this.stmts();
      this.need('end'); this.eat('postponed'); this.need('process'); if (this.tok.t === 'id') this.at++; this.need(';');
      return { k: 'process', on, decls, body, label, line };
    }
    if (this.eat('block')) {
      this.eat('is');
      const decls = this.decls(); this.need('begin');
      const body = this.concs(line, 'block');
      this.end('block');
      return { k: 'block', decls, body, label, line };
    }
    if (this.is('for')) {
      this.at++;
      const v = this.name(); this.need('in');
      const range = this.discrete(); this.need('generate');
      const g = this.genBody(line);
      this.end('generate');
      return { k: 'gen', v, range, ...g, label, line };
    }
    if (this.eat('if')) {
      const arms: { c: X | null; decls: Decl[]; body: Conc[] }[] = [];
      let c: X | null = this.expr();
      this.need('generate');
      for (;;) {
        arms.push({ c, ...this.genBody(line) });
        if (this.eat('elsif')) { c = this.expr(); this.need('generate'); }
        else if (this.eat('else')) { c = null; this.need('generate'); }
        else break;
      }
      this.end('generate');
      return { k: 'genif', arms, label, line };
    }
    if (this.eat('case')) {
      const e = this.expr(); this.need('generate');
      const arms: { on: (X | 'others')[]; decls: Decl[]; body: Conc[] }[] = [];
      while (this.eat('when')) { const on = this.choices(); this.need('=>'); arms.push({ on, ...this.genBody(line) }); }
      this.end('generate');
      return { k: 'gencase', e, arms, label, line };
    }
    if (this.eat('with')) {
      const e = this.expr(); this.need('select'); this.eat('?');
      const to = this.target(); this.need('<=');
      const arms: { on: (X | 'others')[]; v: X }[] = [];
      do { const v = this.expr(); this.need('when'); arms.push({ on: this.choices(), v }); } while (this.eat(','));
      this.need(';');
      return { k: 'select', e, to, arms, line };
    }
    if (this.is('assert')) { this.skip(); return null; }
    if (label && (this.is('entity') || this.is('component') || this.is('configuration') || (this.tok.t === 'id' && (['port', 'generic', ';'].includes(this.peek().s) || (this.peek().s === '.' && ['port', 'generic'].includes(this.peek(3).s)))))) {
      if (this.is('configuration')) throw new HdlError('"configuration" is not supported: use "entity work.name".', line);
      if (this.is('entity') || this.is('component')) this.at++;
      let of = this.name();
      while (this.eat('.')) of = this.name();
      if (this.eat('(')) { this.name(); this.need(')'); }
      let generics: Arg[] = [], ports: Arg[] = [];
      if (this.eat('generic')) { this.need('map'); this.need('('); generics = this.args(); }
      if (this.eat('port')) { this.need('map'); this.need('('); ports = this.args(); }
      this.need(';');
      return { k: 'inst', of, generics, ports, label, line };
    }
    const to = this.target();
    if (this.eat('<=')) { const e = this.wave(); this.need(';'); return { k: 'set', to, e, line }; }
    if (this.is(':=')) throw new HdlError('":=" is for variables inside a process: a signal is set with "<=".', line);
    if (to.k === 'apply' || to.k === 'name') { this.need(';'); return { k: 'call', f: to, line }; }
    return this.fail('"<="');
  }
  private target(): X { return this.is('(') ? this.primary() : this.names(); }
  /** What is assigned: a value, or `a when c else b`. */
  private wave(): X {
    const line = this.tok.line;
    if (this.is('guarded') || this.is('transport') || this.is('inertial')) this.at++;
    const v = this.expr();
    if (this.is('after')) throw new HdlError('"after" does not exist on the chip: count clock cycles instead.', this.tok.line);
    if (this.is(',')) throw new HdlError('Only one value can be assigned here.', this.tok.line);
    if (!this.eat('when')) return v;
    const c = this.expr();
    return { k: 'when', v, c, other: this.eat('else') ? this.wave() : undefined, line };
  }
  private choices(): (X | 'others')[] {
    const out: (X | 'others')[] = [];
    do out.push(this.eat('others') ? 'others' : this.discrete()); while (this.eat('|'));
    return out;
  }

  /* sequential statements */
  private stmts(): St[] {
    const out: St[] = [];
    while (!['end', 'elsif', 'else', 'when'].some((k) => this.is(k))) {
      if (this.tok.t === 'end') this.fail('"end"');
      out.push(this.stmt());
    }
    return out;
  }
  private stmt(): St {
    const line = this.tok.line;
    let label: string | undefined;
    if (this.tok.t === 'id' && this.peek().s === ':') { label = this.name(); this.at++; }
    if (this.eat('null')) { this.need(';'); return { k: 'null', line }; }
    if (this.eat('if')) {
      const arms: { c: X; do: St[] }[] = [];
      do { const c = this.expr(); this.need('then'); arms.push({ c, do: this.stmts() }); } while (this.eat('elsif'));
      const other = this.eat('else') ? this.stmts() : [];
      if (this.is('else') && this.peek().s === 'if') this.fail('"end if" (or "elsif", in one word)');
      this.need('end'); this.need('if'); if (this.tok.t === 'id') this.at++; this.need(';');
      return { k: 'if', arms, other, line };
    }
    if (this.eat('case')) {
      const wild = this.eat('?'), e = this.expr(); this.need('is');
      const arms: { on: (X | 'others')[]; do: St[] }[] = [];
      while (this.eat('when')) { const on = this.choices(); this.need('=>'); arms.push({ on, do: this.stmts() }); }
      this.need('end'); this.need('case'); this.eat('?'); if (this.tok.t === 'id') this.at++; this.need(';');
      return { k: 'case', e, arms, wild, line };
    }
    const loop = () => { this.need('loop'); const body = this.stmts(); this.need('end'); this.need('loop'); if (this.tok.t === 'id') this.at++; this.need(';'); return body; };
    if (this.eat('for')) { const v = this.name(); this.need('in'); const range = this.discrete(); return { k: 'for', v, range, body: loop(), label, line }; }
    if (this.eat('while')) { const c = this.expr(); return { k: 'while', c, body: loop(), label, line }; }
    if (this.is('loop')) return { k: 'while', body: loop(), label, line };
    if (this.is('exit') || this.is('next')) {
      const k = this.tok.s as 'exit';
      this.at++;
      const to = this.tok.t === 'id' && !this.is('when') ? this.name() : undefined;
      const c = this.eat('when') ? this.expr() : undefined;
      this.need(';');
      return { k, label: to, c, line };
    }
    if (this.eat('return')) { const e = this.is(';') ? undefined : this.expr(); this.need(';'); return { k: 'return', e, line }; }
    if (this.is('assert') || this.is('report')) { this.skip(); return { k: 'null', line }; }
    if (this.eat('wait')) {
      const c = this.eat('until') ? this.expr() : undefined;
      if (!this.is(';')) throw new HdlError('"wait for" and "wait on" cannot be built from gates and flip-flops: count clock cycles instead.', line);
      this.at++;
      return { k: 'wait', c, line };
    }
    const to = this.target();
    if (this.is('<=') || this.is(':=')) {
      const k = this.tok.s === '<=' ? 'sig' : 'var';
      this.at++;
      const e = this.wave();
      this.need(';');
      return { k, to, e, line };
    }
    if (this.is('=')) throw new HdlError('An assignment is written "<=" (signals) or ":=" (variables), not "=".', line);
    this.need(';');
    return { k: 'call', f: to, line };
  }

  /* expressions */
  expr(): X {
    let a = this.relation();
    let first = '';
    while (this.tok.t === 'id' && LOGICAL.has(this.tok.s)) {
      const op = this.tok.s, line = this.tok.line;
      if (first && (first !== op || op === 'nand' || op === 'nor')) throw new HdlError(`"${first}" and "${op}" in one expression need parentheses.`, line);
      first = op;
      this.at++;
      a = { k: 'bin', op, a, b: this.relation(), line };
    }
    return a;
  }
  private relation(): X { const a = this.shift(); const t = this.tok; if (t.t === 'op' && RELATION.has(t.s)) { this.at++; return { k: 'bin', op: t.s, a, b: this.shift(), line: t.line }; } return a; }
  private shift(): X { const a = this.sum(); const t = this.tok; if (t.t === 'id' && SHIFTS.has(t.s)) { this.at++; return { k: 'bin', op: t.s, a, b: this.sum(), line: t.line }; } return a; }
  private sum(): X {
    const t = this.tok;
    let a: X;
    if (this.is('-') || this.is('+')) { this.at++; a = { k: 'un', op: t.s, a: this.product(), line: t.line }; } else a = this.product();
    while (this.tok.t === 'op' && ['+', '-', '&'].includes(this.tok.s)) { const { s, line } = this.tok; this.at++; a = { k: 'bin', op: s, a, b: this.product(), line }; }
    return a;
  }
  private product(): X {
    let a = this.factor();
    while (['*', '/', 'mod', 'rem'].some((k) => this.is(k))) { const { s, line } = this.tok; this.at++; a = { k: 'bin', op: s, a, b: this.factor(), line }; }
    return a;
  }
  private factor(): X {
    const t = this.tok;
    if (t.t === 'id' && (t.s === 'not' || t.s === 'abs' || LOGICAL.has(t.s))) { this.at++; return { k: 'un', op: t.s, a: this.primary(), line: t.line }; }
    if (this.eat('??')) return this.primary();
    const a = this.primary();
    if (this.is('**')) { this.at++; return { k: 'bin', op: '**', a, b: this.primary(), line: t.line }; }
    return a;
  }
  private args(): Arg[] {
    const out: Arg[] = [];
    do {
      const v = this.is('open') ? this.open() : this.discrete();
      if (this.eat('=>')) out.push({ name: v, v: this.is('open') ? this.open() : this.discrete() });
      else out.push({ v });
    } while (this.eat(','));
    this.need(')');
    return out;
  }
  private open(): X { const line = this.tok.line; this.at++; return { k: 'open', line }; }
  private primary(): X {
    const t = this.tok, line = t.line;
    if (t.t === 'int') {
      this.at++;
      if (this.tok.t === 'id' && ['fs', 'ps', 'ns', 'us', 'ms', 'sec', 'hz', 'khz', 'mhz'].includes(this.tok.s)) throw new HdlError(`"${t.raw} ${this.tok.raw}": times do not exist on the chip. Count clock cycles instead.`, line);
      return { k: 'int', v: BigInt(t.s), line };
    }
    if (t.t === 'char') { this.at++; return { k: 'char', c: t.s, line }; }
    if (t.t === 'str' || t.t === 'bits') { this.at++; return { k: 'str', s: t.s, bits: t.t === 'bits', line }; }
    if (this.eat('(')) {
      const items: { on: (X | 'others')[] | null; v: X }[] = [];
      do {
        const on = this.choices();
        if (this.eat('=>')) items.push({ on, v: this.expr() });
        else if (on.length === 1 && on[0] !== 'others') items.push({ on: null, v: on[0] });
        else this.fail('"=>"');
      } while (this.eat(','));
      this.need(')');
      // One value in parentheses is just that value.
      if (items.length === 1 && !items[0].on) return items[0].v;
      return { k: 'agg', items, line };
    }
    return this.names();
  }
  private names(): X {
    const line = this.tok.line;
    let a: X = { k: 'name', id: this.name('A value'), line };
    for (;;) {
      if (this.eat('(')) a = { k: 'apply', f: a, args: this.args(), line };
      else if (this.eat('.')) { if (this.eat('all')) continue; a = { k: 'sel', a, id: this.tok.t === 'char' ? this.tok.s : this.name(), line }; }
      else if (this.is("'")) {
        this.at++;
        if (this.is('(')) { a = { k: 'qual', t: a, a: this.primary(), line }; continue; }
        const id = this.tok.s;
        this.at++;
        a = { k: 'attr', a, id, line };
        if (['pos', 'val', 'succ', 'pred', 'image', 'leftof', 'rightof'].includes(id)) { this.need('('); a.arg = this.expr(); this.need(')'); }
      } else return a;
    }
  }
}

/* ---------------------------------------------------------------- types */
type R = { l: number; r: number; down: boolean };
type T =
  | { k: 'logic' } | { k: 'bool' } | { k: 'char' }
  | { k: 'int'; lo: number; hi: number; name: string }
  | { k: 'enum'; name: string; lits: string[] }
  | { k: 'arr'; name: string; el: T; r?: R }
  | { k: 'rec'; name: string; fields: { id: string; t: T; at: number }[]; w: number };
type V = { e: E; t: T };
const LOGIC: T = { k: 'logic' }, BOOL: T = { k: 'bool' }, CHAR: T = { k: 'char' };
const INT: T = { k: 'int', lo: -(2 ** 31), hi: 2 ** 31 - 1, name: 'integer' };
const size = (r: R) => Math.max(0, r.down ? r.l - r.r + 1 : r.r - r.l + 1);
const vec = (name: string, w: number): T => ({ k: 'arr', name, el: LOGIC, r: { l: w - 1, r: 0, down: true } });
/** Bits a value of a type takes in a signal (a number: only as many as its range needs). */
function bitsOf(t: T): number {
  switch (t.k) {
    case 'logic': case 'bool': return 1;
    case 'char': return 8;
    case 'int': return t.lo >= 0 ? bitsFor(t.hi + 1) : Math.max(bitsFor(Math.max(t.hi + 1, 1)), bitsFor(Math.max(-t.lo, 1))) + 1;
    case 'enum': return bitsFor(t.lits.length);
    case 'arr': if (!t.r) throw new HdlError(`The size of this ${t.name} is not known here.`); return size(t.r) * bitsOf(t.el);
    case 'rec': return t.w;
  }
}
/** From the bits in a signal to a value, and back: numbers are worked with in 32 bits. */
const load = (e: E, t: T): E => (t.k === 'int' ? ext(e, 32, t.lo < 0) : e);
const store = (e: E, t: T): E => (t.k === 'int' ? ext(e, bitsOf(t)) : e);
const typeName = (t: T): string => (t.k === 'logic' ? 'std_logic' : t.k === 'bool' ? 'boolean' : t.k === 'char' ? 'character' : t.k === 'int' ? 'integer' : t.name);
const same = (a: T, b: T): boolean => a.k === b.k && (a.k === 'enum' || a.k === 'rec' || a.k === 'arr' ? a.name === (b as { name: string }).name : true);

type Entry =
  | { k: 'obj'; p: Place; t: T; cls: string; dir?: string; name: string }
  | { k: 'val'; e: E; t: T }
  | { k: 'type'; t: T }
  | { k: 'lits'; list: { t: T; v: number }[] }
  | { k: 'fns'; list: { f: FnX; sc: Scope }[] };
class Scope {
  names = new Map<string, Entry>();
  /** Arithmetic on std_logic_vector (std_logic_unsigned, std_logic_signed). */
  arith?: 'unsigned' | 'signed';
  constructor(public parent: Scope | null, public path: string) { this.arith = parent?.arith; }
  find(n: string): Entry | undefined { return this.names.get(n) ?? this.parent?.find(n); }
}
type Ctx = {
  sc: Scope; kind: 'process' | 'fn'; local: boolean;
  /** The only thing the process waits for: this edge, so asking for it is true. */
  clean?: Edge;
  /** Level that each clock had when the process ran last. */
  prev: Map<Sig, Sig>;
  loops: { name?: string; out: number; next: number }[];
  ret?: { t?: T; label?: number };
  copies: number;
};

class Builder {
  net: Netlist = { top: '', ports: [], sigs: [], procs: [], notes: [] };
  private id = 1;
  private depth = 0;
  private std = new Scope(null, '');
  private pkgs = new Map<string, Scope>();
  private made = new Map<FnX, Map<string, { fn: Fn; ret: T }>>();
  constructor(private units: Unit[]) {
    const types: [string, T][] = [
      ['std_logic', LOGIC], ['std_ulogic', LOGIC], ['bit', LOGIC], ['boolean', BOOL], ['character', CHAR], ['integer', INT],
      ['natural', { ...INT, lo: 0 } as T], ['positive', { ...INT, lo: 1 } as T],
      ...['std_logic_vector', 'unsigned', 'signed'].map((n): [string, T] => [n, { k: 'arr', name: n, el: LOGIC }]),
      ['std_ulogic_vector', { k: 'arr', name: 'std_logic_vector', el: LOGIC }], ['bit_vector', { k: 'arr', name: 'std_logic_vector', el: LOGIC }],
      ['string', { k: 'arr', name: 'string', el: CHAR }],
    ];
    for (const [n, t] of types) this.std.names.set(n, { k: 'type', t });
    this.std.names.set('true', { k: 'val', e: lit(1, 1), t: BOOL });
    this.std.names.set('false', { k: 'val', e: lit(0, 1), t: BOOL });
  }
  private note(kind: Note['kind'], line: number, text: string) { if (!this.net.notes.some((n) => n.line === line && n.text === text)) this.net.notes.push({ kind, line, text }); }

  private sig(name: string, t: T, line: number, local = false): Place {
    const w = bitsOf(t);
    if (w > 1 << 22) throw new HdlError(`"${name}" is too large (${w} bits).`, line);
    const mem = !local && t.k === 'arr' && t.el.k !== 'logic' && w > 64 && size(t.r!) > 1;
    const s: Sig = { id: this.id++, name, w: mem ? bitsOf(t.el) : w, ...(mem && { n: size(t.r!) }), init: 0n, line, ...(local && { local }) };
    this.net.sigs.push(s);
    return whole(s);
  }

  /* types */
  private type(x: TypeX, sc: Scope): T {
    const e = sc.find(x.id);
    if (e?.k !== 'type') {
      const lib = { unsigned: 1, signed: 1 }[x.id] ? ' (is "use ieee.numeric_std.all;" there?)' : '';
      throw new HdlError(`There is no type "${x.id}"${lib}.`, x.line);
    }
    let t = e.t;
    if (x.limits.length) {
      if (t.k !== 'arr') throw new HdlError(`"${x.id}" takes no range in ( ).`, x.line);
      if (t.r) throw new HdlError(`"${x.id}" has a size already.`, x.line);
      const r = this.range(x.limits[0], sc);
      if (size(r) < 1) throw new HdlError(`The range ${r.l} ${r.down ? 'downto' : 'to'} ${r.r} is empty.`, x.line);
      t = { ...t, r };
      if (x.limits[1] && t.k === 'arr' && t.el.k === 'arr') t = { ...t, el: { ...t.el, r: this.range(x.limits[1], sc) } };
    } else if (x.range) {
      const r = this.range(x.range, sc);
      if (t.k === 'int') t = { ...t, lo: Math.min(r.l, r.r), hi: Math.max(r.l, r.r) };
    }
    return t;
  }
  /** A type for an object, whose size must be known. */
  private sized(x: TypeX, sc: Scope): T {
    const t = this.type(x, sc);
    if (t.k === 'arr' && !t.r) throw new HdlError(`"${x.id}" needs a size here, for example ${x.id}(7 downto 0).`, x.line);
    return t;
  }
  private range(x: X, sc: Scope): R {
    if (x.k === 'range') return { l: this.int(x.l, sc), r: this.int(x.r, sc), down: x.down };
    if (x.k === 'attr' && (x.id === 'range' || x.id === 'reverse_range')) {
      const t = this.typeOf(x.a, sc);
      if (t.k !== 'arr' || !t.r) throw new HdlError(`'${x.id} needs an array.`, x.line);
      return x.id === 'range' ? t.r : { l: t.r.r, r: t.r.l, down: !t.r.down };
    }
    if (x.k === 'name') {
      const e = sc.find(x.id);
      if (e?.k === 'type' && e.t.k === 'int') return { l: e.t.lo, r: e.t.hi, down: false };
      if (e?.k === 'type' && e.t.k === 'enum') return { l: 0, r: e.t.lits.length - 1, down: false };
    }
    throw new HdlError('A range is needed here, for example 7 downto 0.', x.line);
  }
  /** The type of a type's name or of a value. */
  private typeOf(x: X, sc: Scope): T {
    if (x.k === 'name') { const e = sc.find(x.id); if (e?.k === 'type' || e?.k === 'obj' || e?.k === 'val') return e.t; }
    return this.ref(x, sc, null)?.t ?? this.ex(x, sc, null).t;
  }
  int(x: X, sc: Scope): number {
    const v = this.ex(x, sc, null, INT);
    if (v.t.k === 'enum' && isC(v.e)) return Number(v.e.v);
    if (v.t.k !== 'int') throw new HdlError(`A whole number is needed here, not ${typeName(v.t)}.`, x.line);
    if (!isC(v.e)) throw new HdlError('A constant is needed here (numbers, constants and generics only).', x.line);
    return Number(toSigned(v.e.v, 32));
  }

  /* names that are signals, variables or parts of them */
  private ref(x: X, sc: Scope, c: Ctx | null): { p?: Place; e?: E; t: T; cls: string; dir?: string } | null {
    switch (x.k) {
      case 'name': {
        const e = sc.find(x.id);
        if (e?.k === 'obj') return { p: e.p, t: e.t, cls: e.cls, dir: e.dir };
        if (e?.k === 'val' && (e.t.k === 'arr' || e.t.k === 'rec')) return { e: e.e, t: e.t, cls: 'constant' };
        return null;
      }
      case 'sel': {
        const a = this.ref(x.a, sc, c);
        if (!a) return null;
        if (a.t.k !== 'rec') throw new HdlError(`This has no field "${x.id}".`, x.line);
        const f = a.t.fields.find((g) => g.id === x.id);
        if (!f) throw new HdlError(`The record "${a.t.name}" has no field "${x.id}".`, x.line);
        const w = bitsOf(f.t);
        return { ...a, t: f.t, ...(a.p ? { p: within(a.p, f.at, w) } : { e: slice(a.e!, f.at, w) }) };
      }
      case 'apply': {
        let a = this.ref(x.f, sc, c);
        if (!a) return null;
        for (const arg of x.args) a = this.pick(a, arg.v, x.args.length, sc, c, x.line);
        return a;
      }
      default: return null;
    }
  }
  private pick(a: { p?: Place; e?: E; t: T; cls: string }, x: X, _n: number, sc: Scope, c: Ctx | null, line: number) {
    if (a.t.k !== 'arr') throw new HdlError(`This is a ${typeName(a.t)}: it has no elements to pick with ( ).`, line);
    const { el, r } = a.t, w = bitsOf(el);
    if (!r) throw new HdlError('The size of this array is not known here.', line);
    const what = a.p ? ` of "${a.p.s.name}"` : '';
    const text = `${r.l} ${r.down ? 'downto' : 'to'} ${r.r}`;
    const isRange = x.k === 'range' || (x.k === 'attr' && /range$/.test(x.id));
    if (isRange) {
      let n: number, from: E | number;
      const parts = x.k === 'range' ? x : null;
      const fixed = !parts || [parts.l, parts.r].every((q) => isC(this.ex(q, sc, c, INT).e));
      if (fixed) {
        const q = this.range(x, sc);
        n = size(q);
        if (n < 1) { if (parts) throw new HdlError(`The range ${q.l} ${q.down ? 'downto' : 'to'} ${q.r} is empty.`, line); }
        if (n > 1 && q.down !== r.down) throw new HdlError(`This range runs the other way than the declaration (${text})${what}.`, line);
        for (const i of [q.l, q.r]) this.inside(i, r, what, text, line);
        from = r.down ? q.r - r.r : r.r - q.r;
        const e = { ...a.t, r: q };
        return { ...a, t: e as T, ...(a.p ? { p: within(a.p, (from as number) * w, n * w) } : { e: slice(a.e!, (from as number) * w, n * w) }) };
      }
      // Both ends move together: their distance is what must be constant.
      const d = this.distance(parts!.l, parts!.r, sc, c);
      if (d === null) throw new HdlError('The width of this part is not a constant.', line);
      n = Math.abs(d) + 1;
      const i = this.position(parts!.r, r, sc, c);
      const at = typeof i === 'number' ? i * w : bin('mul', i, lit(w, 32));
      const t: T = { ...a.t, r: { l: parts!.down ? n - 1 : 0, r: parts!.down ? 0 : n - 1, down: parts!.down } };
      return { ...a, t, ...(a.p ? { p: within(a.p, at, n * w) } : { e: slice(a.e!, at, n * w) }) };
    }
    const i = this.position(x, r, sc, c, (n) => this.inside(n, r, what, text, line));
    return { ...a, t: el, ...(a.p ? { p: item(a.p, i, w) } : { e: slice(a.e!, typeof i === 'number' ? i * w : bin('mul', i, lit(w, 32)), w) }) };
  }
  private inside(i: number, r: R, what: string, text: string, line: number) {
    if (i < Math.min(r.l, r.r) || i > Math.max(r.l, r.r)) throw new HdlError(`Index ${i} is outside of the range ${text}${what}.`, line);
  }
  /** Where the element with an index is, counted from the lowest (rightmost). */
  private position(x: X, r: R, sc: Scope, c: Ctx | null, check?: (n: number) => void): E | number {
    const v = this.ex(x, sc, c, INT);
    if (v.t.k !== 'int' && v.t.k !== 'enum') throw new HdlError(`An index is a whole number, not ${typeName(v.t)}: use to_integer(unsigned(…)).`, x.line);
    const e = v.t.k === 'enum' ? ext(v.e, 32) : v.e;
    if (isC(e)) { const n = Number(toSigned(e.v, 32)); check?.(n); return r.down ? n - r.r : r.r - n; }
    // A number made from few bits is used as those bits.
    const plain = r.down && r.r === 0 && e.k === 'ext' && !e.signed && e.a.w < 32 ? e.a : e;
    return r.down ? (r.r ? bin('sub', e, lit(r.r, 32)) : plain) : bin('sub', lit(r.r, 32), e);
  }
  /** l − r when it does not depend on signals (i*8+7 and i*8: 7), else null. */
  private distance(l: X, r: X, sc: Scope, c: Ctx | null): number | null {
    const linear = (x: X): Map<string, number> | null => {
      const v = this.ex(x, sc, c, INT).e;
      if (isC(v)) return new Map([['', Number(toSigned(v.v, 32))]]);
      if (x.k === 'bin' && (x.op === '+' || x.op === '-')) {
        const [a, b] = [linear(x.a), linear(x.b)];
        if (!a || !b) return null;
        const out = new Map(a);
        b.forEach((n, k) => out.set(k, (out.get(k) ?? 0) + (x.op === '+' ? n : -n)));
        return out;
      }
      if (x.k === 'bin' && x.op === '*') {
        const [a, b] = [linear(x.a), linear(x.b)];
        const [k, m] = a?.size === 1 && a.has('') ? [a.get('')!, b] : b?.size === 1 && b.has('') ? [b.get('')!, a] : [0, null];
        return m && new Map([...m].map(([t, n]) => [t, n * k]));
      }
      return new Map([[JSON.stringify(x, (key, val) => (key === 'line' ? undefined : typeof val === 'bigint' ? String(val) : val)), 1]]);
    };
    const [a, b] = [linear(l), linear(r)];
    if (!a || !b) return null;
    b.forEach((n, k) => a.set(k, (a.get(k) ?? 0) - n));
    return [...a].every(([k, n]) => k === '' || n === 0) ? a.get('') ?? 0 : null;
  }

  /* values */
  /** Something whose type comes only from where it is used. */
  private open(x: X, sc: Scope): boolean {
    if (x.k === 'str' || x.k === 'char' || x.k === 'agg') return true;
    if (x.k === 'name') { const e = sc.find(x.id); return e?.k === 'lits' && e.list.length > 1; }
    if (x.k === 'bin' && x.op === '&') return this.open(x.a, sc) && this.open(x.b, sc);
    if (x.k === 'un') return this.open(x.a, sc);
    return false;
  }
  /** A value of the type `t` (its size may be left open), or an error that says what does not fit. */
  to(x: X, t: T, sc: Scope, c: Ctx | null, name = ''): V {
    if (x.k === 'when') {
      const other = x.other;
      if (!other) throw new HdlError('This "when" needs an "else".', x.line);
      const k = this.cond(x.c, sc, c), a = this.to(x.v, t, sc, c, name), b = this.to(other, t, sc, c, name);
      return { e: mux(k, a.e, b.e), t: a.t };
    }
    const v = this.ex(x, sc, c, t);
    this.fits(v.t, t, x.line, name);
    return v;
  }
  private fits(v: T, t: T, line: number, name: string) {
    const what = name ? `"${name}" is` : 'here is needed';
    if (!same(v, t)) {
      let hint = '';
      const [a, b] = [typeName(v), typeName(t)];
      if (v.k === 'arr' && t.k === 'arr' && v.el.k === 'logic' && t.el.k === 'logic') hint = `: write ${b}(…)`;
      else if (v.k === 'int' && t.k === 'arr') hint = b === 'std_logic_vector' ? ': write std_logic_vector(to_unsigned(…, width))' : `: write to_${b}(…, width)`;
      else if (v.k === 'arr' && t.k === 'int') hint = a === 'std_logic_vector' ? ': write to_integer(unsigned(…))' : ': write to_integer(…)';
      else if (v.k === 'bool' && t.k === 'logic') hint = ": write '1' when … else '0'";
      throw new HdlError(`Types do not match: ${what} ${b}, the value is ${a}${hint}.`, line);
    }
    if (v.k === 'arr' && t.k === 'arr' && t.r && v.r && size(v.r) !== size(t.r)) throw new HdlError(`Sizes do not match: ${what} ${size(t.r)} ${t.el.k === 'logic' ? 'bits' : 'elements'}, the value has ${size(v.r)}.`, line);
  }
  /** A condition: a boolean, or a std_logic ('1' is true). */
  private cond(x: X, sc: Scope, c: Ctx | null): E {
    const v = this.ex(x, sc, c, BOOL);
    if (v.t.k !== 'bool' && v.t.k !== 'logic') throw new HdlError(`A condition is needed here, not ${typeName(v.t)}${v.t.k === 'arr' ? ' (compare it with something)' : ''}.`, x.line);
    return v.e;
  }

  ex(x: X, sc: Scope, c: Ctx | null, want?: T): V {
    switch (x.k) {
      case 'int':
        if (x.v > 0x7fffffffn) throw new HdlError(`${x.v} is too large for an integer (2147483647 at most): use a constant like x"FFFF_FFFF".`, x.line);
        return { e: lit(x.v, 32), t: INT };
      case 'char': {
        if (want?.k === 'char') return { e: lit(x.c.charCodeAt(0) & 255, 8), t: CHAR };
        if (want?.k === 'enum') { const k = want.lits.indexOf(`'${x.c}'`); if (k >= 0) return { e: lit(k, bitsOf(want)), t: want }; }
        const b = this.logic(x.c);
        if (!b) { if (!want) return { e: lit(x.c.charCodeAt(0) & 255, 8), t: CHAR }; throw new HdlError(`'${x.c}' is not a std_logic value.`, x.line); }
        return { e: b, t: LOGIC };
      }
      case 'str': {
        if (want?.k === 'arr' && want.el.k === 'char' && !x.bits) return { e: cat([lit(0, 0), ...[...x.s].map((ch) => lit(ch.charCodeAt(0) & 255, 8))]), t: { ...want, r: want.r && size(want.r) === x.s.length ? want.r : { l: 1, r: x.s.length, down: false } } };
        const bits = [...x.s.replace(/_/g, '')].map((ch) => this.logic(ch));
        if (bits.some((b) => !b)) throw new HdlError(`"${x.s}" is not made of the bits 0 and 1.`, x.line);
        if (!bits.length) throw new HdlError('This value has no bits.', x.line);
        const t: T = want?.k === 'arr' && want.el.k === 'logic' ? want : vec('std_logic_vector', bits.length);
        return { e: cat(bits as E[]), t: { ...t, r: t.k === 'arr' && t.r && size(t.r) === bits.length ? t.r : { l: bits.length - 1, r: 0, down: true } } as T };
      }
      case 'agg': return this.aggregate(x, sc, c, want);
      case 'qual': { const t = this.typeOf(x.t, sc); return this.to(x.a, t, sc, c); }
      case 'when': if (want) return this.to(x, want, sc, c); break;
      case 'name': {
        const e = sc.find(x.id);
        if (e?.k === 'val') return { e: e.e, t: e.t };
        if (e?.k === 'lits') {
          const hit = want && e.list.find((l) => same(l.t, want));
          const l = hit ?? e.list[0];
          return { e: lit(l.v, bitsOf(l.t)), t: l.t };
        }
        if (e?.k === 'fns') return this.call(x.id, [], sc, c, x.line, want);
        if (!e) {
          if (x.id === 'now') throw new HdlError('"now" exists only in simulators.', x.line);
          throw new HdlError(`"${x.id}" is not declared.`, x.line);
        }
        if (e.k === 'type') throw new HdlError(`"${x.id}" is a type, not a value.`, x.line);
        return { e: load(read(e.p), e.t), t: e.t };
      }
      case 'sel': case 'apply': {
        // library.package.name
        if (x.k === 'sel') { const p = this.selected(x); if (p) return this.ex({ k: 'name', id: x.id, line: x.line }, p, c, want); }
        const r = this.ref(x, sc, c);
        if (r) return { e: load(r.p ? read(r.p) : r.e!, r.t), t: r.t };
        if (x.k === 'apply') {
          let from = sc, f = x.f;
          if (f.k === 'sel') { const p = this.selected(f); if (p) (from = p), (f = { k: 'name', id: f.id, line: f.line }); }
          if (f.k === 'name') return this.call(f.id, x.args, sc, c, x.line, want, from);
          const v = this.ex(f, sc, c);
          const a = x.args.reduce((q, arg) => this.pick(q, arg.v, x.args.length, sc, c, x.line), { e: v.e, t: v.t, cls: '' } as { p?: Place; e?: E; t: T; cls: string });
          return { e: load(a.e!, a.t), t: a.t };
        }
        const v = this.ex(x.a, sc, c), f = v.t.k === 'rec' && v.t.fields.find((g) => g.id === x.id);
        if (!f) throw new HdlError(`This has no field "${x.id}".`, x.line);
        return { e: load(slice(v.e, f.at, bitsOf(f.t)), f.t), t: f.t };
      }
      case 'attr': return this.attribute(x, sc, c);
      case 'un': return this.unary(x, sc, c, want);
      case 'bin': return this.binary(x, sc, c, want);
      case 'range': throw new HdlError('A value is needed here, not a range.', x.line);
      case 'open': throw new HdlError('"open" is only for the ports of a component.', x.line);
    }
    throw new HdlError('This expression is not supported.', x.line);
  }
  private selected(x: X & { k: 'sel' }): Scope | null {
    const p = x.a.k === 'sel' && x.a.a.k === 'name' && x.a.a.id === 'work' ? x.a.id : x.a.k === 'name' ? x.a.id : '';
    return p && this.units.some((u) => u.k === 'package' && u.id === p) ? this.pkg(p, x.line) : null;
  }
  private logic(ch: string): E | null {
    switch (ch.toUpperCase()) {
      case '0': case 'L': return lit(0, 1);
      case '1': case 'H': return lit(1, 1);
      case 'Z': return { k: 'c', w: 1, v: 0n, z: 1n };
      case 'X': case 'U': case 'W': case '-': return { k: 'c', w: 1, v: 0n, x: 1n };
    }
    return null;
  }
  private aggregate(x: X & { k: 'agg' }, sc: Scope, c: Ctx | null, want?: T): V {
    if (!want || (want.k !== 'arr' && want.k !== 'rec')) throw new HdlError('It is not clear what type this ( … ) is: name it, for example unsigned\'(…).', x.line);
    const other = x.items.find((i) => i.on?.includes('others'));
    if (want.k === 'rec') {
      return { t: want, e: cat(want.fields.map((f, k) => {
        const named = x.items.find((i) => i.on?.some((o) => o !== 'others' && o.k === 'name' && o.id === f.id));
        const v = named ?? (x.items[k] && !x.items[k].on ? x.items[k] : other);
        if (!v) throw new HdlError(`The field "${f.id}" has no value here.`, x.line);
        return store(this.to(v.v, f.t, sc, c, f.id).e, f.t);
      })) };
    }
    const el = want.el;
    const value = (v: X) => store(this.to(v, el, sc, c).e, el);
    let r = want.r;
    const plain = x.items.filter((i) => !i.on);
    if (!r) {
      if (other) throw new HdlError('"others" needs a known size here.', x.line);
      if (plain.length) r = { l: 0, r: plain.length - 1, down: false };
      else {
        const all = x.items.flatMap((i) => i.on!.map((o) => (this.isRange(o as X, sc) ? this.range(o as X, sc) : { l: this.int(o as X, sc), r: this.int(o as X, sc), down: false })));
        r = { l: Math.min(...all.flatMap((q) => [q.l, q.r])), r: Math.max(...all.flatMap((q) => [q.l, q.r])), down: false };
      }
    }
    const n = size(r), parts: (E | undefined)[] = Array(n).fill(undefined);
    if (plain.length > n || (plain.length < n && plain.length === x.items.length)) throw new HdlError(`This ( … ) has ${plain.length} values, ${n} are needed.`, x.line);
    plain.forEach((i, k) => (parts[k] = value(i.v)));
    for (const i of x.items) if (i.on) for (const o of i.on) {
      if (o === 'others') continue;
      const many = this.isRange(o, sc), q = many ? this.range(o, sc) : { l: this.int(o, sc), r: this.int(o, sc), down: false };
      const v = value(i.v);
      for (let k = Math.min(q.l, q.r); k <= Math.max(q.l, q.r); k++) { this.inside(k, r, '', `${r.l} ${r.down ? 'downto' : 'to'} ${r.r}`, x.line); parts[Math.abs(k - r.l)] = v; }
    }
    if (parts.includes(undefined)) {
      if (!other) throw new HdlError('Some elements have no value here: add others => ….', x.line);
      const v = value(other.v);
      for (let k = 0; k < n; k++) parts[k] ??= v;
    }
    return { e: cat(parts as E[]), t: { ...want, r } };
  }
  private isRange(x: X, sc: Scope) { return x.k === 'range' || (x.k === 'attr' && /range$/.test(x.id)) || (x.k === 'name' && sc.find(x.id)?.k === 'type'); }

  private attribute(x: X & { k: 'attr' }, sc: Scope, c: Ctx | null): V {
    const num = (n: number): V => ({ e: lit(n, 32), t: INT });
    if (x.id === 'event' || x.id === 'stable') {
      const e = this.edge(x.a, sc, c, 'any', x.line);
      return { e: x.id === 'event' ? e : un('not', e), t: BOOL };
    }
    const t = this.typeOf(x.a, sc);
    const at = t.k === 'arr' ? t.r : t.k === 'int' ? { l: t.lo, r: t.hi, down: false } : t.k === 'enum' ? { l: 0, r: t.lits.length - 1, down: false } : undefined;
    const as = (n: number): V => (t.k === 'enum' ? { e: lit(n, bitsOf(t)), t } : num(n));
    if (['length', 'left', 'right', 'high', 'low', 'ascending'].includes(x.id)) {
      if (!at) throw new HdlError(`'${x.id} needs a size that is known here.`, x.line);
      switch (x.id) {
        case 'length': return num(size(at));
        case 'left': return as(at.l);
        case 'right': return as(at.r);
        case 'high': return as(Math.max(at.l, at.r));
        case 'low': return as(Math.min(at.l, at.r));
        default: return { e: lit(at.down ? 0 : 1, 1), t: BOOL };
      }
    }
    if (x.arg && x.id !== 'image') {
      const v = this.ex(x.arg, sc, c, x.id === 'val' ? INT : t);
      const wide = ext(v.e, 32), w = bitsOf(t);
      const back = (e: E): V => ({ e: t.k === 'int' ? e : ext(e, w), t });
      switch (x.id) {
        case 'pos': return { e: wide, t: INT };
        case 'val': return back(wide);
        case 'succ': case 'rightof': return back(bin('add', wide, lit(1, 32)));
        case 'pred': case 'leftof': return back(bin('sub', wide, lit(1, 32)));
      }
    }
    throw new HdlError(`The attribute '${x.id} is not supported.`, x.line);
  }
  /** 1 while the process runs because of an edge of a signal. */
  private edge(x: X, sc: Scope, c: Ctx | null, edge: Edge['edge'], line: number): E {
    const r = this.ref(x, sc, c);
    if (!r?.p || r.p.s.n || r.cls !== 'signal' || typeof r.p.at !== 'number' || r.p.w !== 1) throw new HdlError('A clock edge needs a single-bit signal.', line);
    if (c?.kind !== 'process') throw new HdlError('A clock edge can only be asked for in a process.', line);
    let s = r.p.s;
    if (s.w !== 1) {
      // One bit of a vector: a wire of its own.
      const key = `${s.id}.${r.p.at}`;
      s = this.wires.get(key) ?? this.sig('$clk', LOGIC, line).s;
      if (!this.wires.has(key)) { this.wires.set(key, s); this.net.procs.push({ kind: 'comb', on: [], body: put(whole(s), read(r.p), false, line), self: true, name: '$clk', line }); }
    }
    if (c.clean) { if (c.clean.s === s && (edge === 'any' || c.clean.edge === edge)) return lit(1, 1); throw new HdlError('One process can only wait for one clock edge.', line); }
    let p = c.prev.get(s);
    if (!p) { p = this.sig(`${s.name}'last`, LOGIC, line).s; p.init = s.init; c.prev.set(s, p); }
    const [now, was] = [read(whole(s)), read(whole(p))];
    return edge === 'any' ? bin('xor', now, was) : edge === 'pos' ? bin('and', now, un('not', was)) : bin('and', un('not', now), was);
  }
  private wires = new Map<string, Sig>();

  /** How a vector counts in arithmetic: signed, unsigned, or not at all. */
  private sign(t: T, sc: Scope): boolean | null {
    if (t.k !== 'arr') return null;
    if (t.name === 'unsigned') return false;
    if (t.name === 'signed') return true;
    return t.name === 'std_logic_vector' && sc.arith ? sc.arith === 'signed' : null;
  }
  private unary(x: X & { k: 'un' }, sc: Scope, c: Ctx | null, want?: T): V {
    const v = this.ex(x.a, sc, c, LOGICAL.has(x.op) ? undefined : want);
    if (x.op === 'not') { if (v.t.k !== 'logic' && v.t.k !== 'bool' && !(v.t.k === 'arr' && v.t.el.k === 'logic')) throw new HdlError(`"not" does not work on ${typeName(v.t)}.`, x.line); return { e: un('not', v.e), t: v.t }; }
    if (LOGICAL.has(x.op)) {
      if (v.t.k !== 'arr') throw new HdlError(`"${x.op}" in front of a value needs a vector.`, x.line);
      const r = un(/and/.test(x.op) ? 'redand' : /xn?or/.test(x.op) ? 'redxor' : 'redor', v.e);
      return { e: x.op[0] === 'n' || x.op === 'xnor' ? un('not', r) : r, t: LOGIC };
    }
    if (v.t.k !== 'int' && this.sign(v.t, sc) === null) throw this.noMath(x.op, v.t, x.line);
    if (x.op === '+') return v;
    if (x.op === 'abs') return { e: mux(slice(v.e, v.e.w - 1, 1), un('neg', v.e), v.e), t: v.t };
    return { e: un('neg', v.e), t: v.t };
  }
  private noMath(op: string, t: T, line: number) {
    return new HdlError(t.k === 'arr' && t.name === 'std_logic_vector' ? `"${op}" does not work on std_logic_vector: use unsigned or signed signals, or write unsigned(…).` : `"${op}" does not work on ${typeName(t)}.`, line);
  }
  private pair(x: X & { k: 'bin' }, sc: Scope, c: Ctx | null, want?: T): [V, V] {
    // The side that has a type of its own tells the other one's.
    const free = (t: T): T => (t.k === 'arr' ? { ...t, r: undefined } : t);
    const [oa, ob] = [this.open(x.a, sc), this.open(x.b, sc)];
    if (oa && !ob) { const b = this.ex(x.b, sc, c); return [this.ex(x.a, sc, c, x.a.k === 'agg' ? b.t : free(b.t)), b]; }
    const a = this.ex(x.a, sc, c, want);
    return [a, this.ex(x.b, sc, c, x.b.k === 'agg' ? a.t : free(a.t))];
  }
  private binary(x: X & { k: 'bin' }, sc: Scope, c: Ctx | null, want?: T): V {
    const op = x.op, line = x.line;
    if (op === '&') {
      const w = want?.k === 'arr' ? { ...want, r: undefined } : undefined;
      const side = (q: X) => this.ex(q, sc, c, q.k === 'char' ? w?.el : q.k === 'agg' ? undefined : w);
      const [a, b] = [side(x.a), side(x.b)];
      const arr = [a.t, b.t].find((t) => t.k === 'arr' && !(w && w.el.k === 'arr' && same(t, w.el))) ?? w ?? (a.t.k === 'logic' ? vec('std_logic_vector', 1) : null);
      if (arr?.k !== 'arr') throw new HdlError(`"&" joins vectors, not ${typeName(a.t)}.`, line);
      const n = (v: V) => { if (v.t.k === 'arr' && same(v.t, arr)) return size(v.t.r!); if (!same(v.t, arr.el)) throw new HdlError(`"&" cannot join ${typeName(a.t)} and ${typeName(b.t)}.`, line); return 1; };
      const total = n(a) + n(b);
      return { e: cat([store(a.e, a.t), store(b.e, b.t)]), t: { ...arr, r: { l: total - 1, r: 0, down: true } } };
    }
    if (LOGICAL.has(op)) {
      const [a, b] = this.pair(x, sc, c, want);
      if (!same(a.t, b.t)) {
        const [v, o] = a.t.k === 'arr' ? [a, b] : [b, a];
        // One bit with every bit of a vector (VHDL-2008).
        if (v.t.k === 'arr' && v.t.el.k === 'logic' && o.t.k === 'logic') { const all = cat(Array.from({ length: v.e.w }, () => o.e)); return { e: this.gate(op, v.e, all), t: v.t }; }
        throw new HdlError(`"${op}" needs two values of one type, not ${typeName(a.t)} and ${typeName(b.t)}.`, line);
      }
      if (a.t.k === 'int' || a.t.k === 'enum' || a.t.k === 'rec') throw new HdlError(`"${op}" does not work on ${typeName(a.t)}.`, line);
      if (a.e.w !== b.e.w) throw new HdlError(`"${op}" needs two values of the same size, not ${a.e.w} and ${b.e.w} bits.`, line);
      return { e: this.gate(op, a.e, b.e), t: a.t };
    }
    if (RELATION.has(op)) return this.compare(x, sc, c);
    if (SHIFTS.has(op)) {
      const a = this.ex(x.a, sc, c, want), n = this.ex(x.b, sc, c, INT);
      return this.shift({ sll: 'l', srl: 'r', sla: 'l', sra: 'a', rol: 'rl', ror: 'rr' }[op]!, a, n, line);
    }
    // + - * / mod rem **
    const [a, b] = this.pair(x, sc, c, want);
    if (a.t.k === 'int' && b.t.k === 'int') {
      if ((op === '/' || op === 'mod' || op === 'rem') && isC(b.e) && !b.e.v) throw new HdlError('Division by zero.', line);
      if (op === '**') {
        if (isC(a.e) && isC(b.e)) { const v = toSigned(a.e.v, 32) ** b.e.v; if (v > 0x7fffffffn) throw new HdlError(`This power is too large for an integer (2147483647 at most).`, line); return { e: lit(v, 32), t: INT }; }
        if (isC(a.e) && a.e.v === 2n) return { e: bin('shl', lit(1, 32), b.e), t: INT };
        throw new HdlError('"**" needs constants, or 2 ** n.', line);
      }
      return { e: bin(({ '+': 'add', '-': 'sub', '*': 'mul', '/': 'divs', mod: 'mods', rem: 'rems' } as const)[op as '+'], a.e, b.e), t: INT };
    }
    const vecT = a.t.k === 'arr' ? a.t : b.t, sg = this.sign(vecT, sc);
    if (sg === null || vecT.k !== 'arr' || op === '**') throw this.noMath(op, vecT.k === 'arr' ? vecT : a.t.k === 'int' ? b.t : a.t, line);
    for (const v of [a, b]) if (!(v.t.k === 'int' || v.t.k === 'logic' || same(v.t, vecT))) throw new HdlError(`"${op}" cannot take ${typeName(a.t)} and ${typeName(b.t)}: convert one of them.`, line);
    const len = (v: V) => (v.t.k === 'arr' ? v.e.w : 0), [la, lb] = [len(a) || len(b), len(b) || len(a)];
    const W = Math.max(la, lb);
    const wide = (v: V, w: number) => ext(v.e, w, v.t.k === 'int' || (sg && v.t.k === 'arr'));
    let e: E, w: number;
    if (op === '+' || op === '-') (w = W), (e = bin(op === '+' ? 'add' : 'sub', wide(a, W), wide(b, W)));
    else if (op === '*') (w = la + lb), (e = bin('mul', ext(wide(a, la), w, sg), ext(wide(b, lb), w, sg)));
    else {
      w = op === '/' ? la : lb;
      e = ext(bin(op === '/' ? (sg ? 'divs' : 'divu') : !sg ? 'modu' : op === 'mod' ? 'mods' : 'rems', wide(a, W), wide(b, W)), w);
    }
    return { e, t: { ...vecT, r: { l: w - 1, r: 0, down: true } } };
  }
  private gate(op: string, a: E, b: E): E {
    const r = bin(/x/.test(op) ? 'xor' : /and/.test(op) ? 'and' : 'or', a, b);
    return op[0] === 'n' || op === 'xnor' ? un('not', r) : r;
  }
  private compare(x: X & { k: 'bin' }, sc: Scope, c: Ctx | null): V {
    const [a, b] = this.pair(x, sc, c), line = x.line;
    const op = x.op.replace('?', ''), result = (e: E): V => ({ e, t: x.op[0] === '?' ? LOGIC : BOOL });
    const make = (p: E, q: E, sg: boolean): V => {
      const [lt, le] = sg ? (['lts', 'les'] as const) : (['ltu', 'leu'] as const);
      return result(op === '=' ? bin('eq', p, q) : op === '/=' ? bin('ne', p, q) : op === '<' ? bin(lt, p, q) : op === '<=' ? bin(le, p, q) : op === '>' ? bin(lt, q, p) : bin(le, q, p));
    };
    if (x.op[0] === '?' && isC(b.e) && b.e.x) { const care = mask(b.e.w) & ~b.e.x; return make(bin('and', a.e, lit(care, a.e.w)), lit(b.e.v & care, b.e.w), false); }
    const [sa, sb] = [this.sign(a.t, sc), this.sign(b.t, sc)];
    if ((a.t.k === 'int' && sb !== null) || (b.t.k === 'int' && sa !== null)) {
      const [v, n, sg] = a.t.k === 'int' ? [b, a, sb!] : [a, b, sa!];
      const w = v.e.w;
      let W = Math.max(w, 32) + 1;
      // A constant that fits the vector is compared in the vector's own size.
      if (isC(n.e)) { const k = toSigned(n.e.v, 32), top = 1n << BigInt(sg ? w - 1 : w); if (k < top && k >= (sg ? -top : 0n)) W = w; }
      const [p, q] = [ext(v.e, W, sg), ext(n.e, W, true)];
      return a.t.k === 'int' ? make(q, p, W !== w || sg) : make(p, q, W !== w || sg);
    }
    if (!same(a.t, b.t)) throw new HdlError(`"${x.op}" cannot compare ${typeName(a.t)} with ${typeName(b.t)}.`, line);
    if (a.t.k === 'int') return make(a.e, b.e, true);
    if (a.t.k === 'arr' && a.e.w !== b.e.w) {
      if (sa === null || (a.t.name === 'std_logic_vector')) throw new HdlError(`"${x.op}" compares ${a.e.w} bits with ${b.e.w} bits: they are never equal.`, line);
      const W = Math.max(a.e.w, b.e.w);
      return make(ext(a.e, W, sa), ext(b.e, W, sa), sa);
    }
    if (a.t.k === 'rec' && op !== '=' && op !== '/=') throw new HdlError(`"${x.op}" does not work on records.`, line);
    return make(a.e, b.e, sa === true);
  }
  private shift(kind: string, a: V, n: V, line: number): V {
    if (a.t.k !== 'arr' || a.t.el.k !== 'logic') throw new HdlError(`Only vectors can be shifted, not ${typeName(a.t)}.`, line);
    if (n.t.k !== 'int' && n.t.k !== 'arr') throw new HdlError('The distance of a shift is a whole number.', line);
    const w = a.e.w, by = n.e;
    if (kind === 'rl' || kind === 'rr') {
      const m = bin('modu', ext(by, 32), lit(w, 32)), back = bin('sub', lit(w, 32), m);
      return { e: bin('or', bin(kind === 'rl' ? 'shl' : 'shr', a.e, m), bin(kind === 'rl' ? 'shr' : 'shl', a.e, back)), t: a.t };
    }
    return { e: bin(kind === 'l' ? 'shl' : kind === 'a' ? 'sra' : 'shr', a.e, by), t: a.t };
  }

  /* functions */
  private call(id: string, args: Arg[], sc: Scope, c: Ctx | null, line: number, want?: T, from = sc): V {
    const e = from.find(id);
    if (e?.k === 'fns') return this.own(e.list, id, args, sc, c, line, want);
    if (e?.k === 'type') {
      // A conversion: unsigned(x), std_logic_vector(x), integer(x).
      const a = args[0].v, v = this.ex(a, sc, c, this.open(a, sc) ? e.t : undefined);
      if (e.t.k === 'arr' && v.t.k === 'arr' && bitsOf(e.t.el) === bitsOf(v.t.el)) return { e: v.e, t: { ...e.t, r: e.t.r ?? v.t.r } };
      if (e.t.k === 'int' && v.t.k === 'int') return { e: v.e, t: e.t };
      if (e.t.k === 'arr' && v.t.k === 'int') throw new HdlError(`A number becomes ${id} with to_${id === 'signed' ? 'signed' : 'unsigned'}(number, width)${id === 'std_logic_vector' ? ' inside std_logic_vector(…)' : ''}.`, line);
      if (e.t.k === 'int' && v.t.k === 'arr') throw new HdlError('A vector becomes a number with to_integer(unsigned(…)).', line);
      if (same(e.t, v.t)) return v;
      throw new HdlError(`${typeName(v.t)} cannot be converted to ${id}.`, line);
    }
    if (e) throw new HdlError(`"${id}" is not a function or an array.`, line);
    const val = (k: number, t?: T): V => { if (!args[k]) throw new HdlError(`"${id}" needs ${k + 1} arguments.`, line); return this.ex(args[k].v, sc, c, t); };
    const width = (k: number) => { const a = args[k].v; const n = a.k === 'attr' || a.k !== 'name' || sc.find(a.id)?.k !== 'obj' ? this.int(a, sc) : bitsOf(this.typeOf(a, sc)); if (n < 1) throw new HdlError(`A vector cannot have ${n} bits.`, line); return n; };
    const vector = (k = 0) => { const v = val(k); if (v.t.k !== 'arr' || v.t.el.k !== 'logic') throw new HdlError(`"${id}" needs a vector, not ${typeName(v.t)}.`, line); return v as { e: E; t: T & { k: 'arr' } }; };
    const signOf = (v: V) => { const s = this.sign(v.t, sc); if (s === null) throw new HdlError(`"${id}" needs unsigned or signed, not ${typeName(v.t)}: write ${id}(unsigned(…)${id === 'to_integer' ? '' : ', …'}).`, line); return s; };
    switch (id) {
      case 'rising_edge': case 'falling_edge': return { e: this.edge(args[0]?.v, sc, c, id[0] === 'r' ? 'pos' : 'neg', line), t: BOOL };
      case 'to_unsigned': case 'to_signed': case 'conv_unsigned': case 'conv_signed': case 'conv_std_logic_vector': case 'to_stdlogicvector': case 'to_std_logic_vector': case 'to_slv': {
        if (args.length === 1) { const v = vector(); return { e: v.e, t: { ...v.t, name: 'std_logic_vector' } }; }
        const v = val(0, INT), w = width(1), name = /unsigned/.test(id) ? 'unsigned' : /signed/.test(id) ? 'signed' : 'std_logic_vector';
        if (v.t.k !== 'int' && !/^conv/.test(id)) throw new HdlError(`"${id}" needs a whole number, not ${typeName(v.t)}.`, line);
        if (isC(v.e) && v.t.k === 'int') { const n = toSigned(v.e.v, 32), top = 1n << BigInt(name === 'signed' ? w - 1 : w); if (n >= top || n < (name === 'signed' ? -top : 0n)) this.note('warning', line, `${n} does not fit ${w} bits.`); }
        return { e: ext(v.e, w, v.t.k === 'int' || this.sign(v.t, sc) === true), t: vec(name, w) };
      }
      case 'to_integer': case 'conv_integer': { const v = vector(), s = id === 'conv_integer' ? this.sign(v.t, sc) ?? false : signOf(v); return { e: ext(v.e, 32, s), t: s ? INT : ({ ...INT, lo: 0 } as T) }; }
      case 'resize': case 'ext': case 'sxt': {
        const v = vector(), w = width(1), s = id === 'resize' ? signOf(v) : id === 'sxt';
        // (Made shorter, a signed number keeps its sign bit.)
        const e = s && w < v.e.w && id === 'resize' ? cat([slice(v.e, v.e.w - 1, 1), ...(w > 1 ? [slice(v.e, 0, w - 1)] : [])]) : ext(v.e, w, s);
        return { e, t: { ...v.t, r: { l: w - 1, r: 0, down: true } } };
      }
      case 'shift_left': case 'shift_right': case 'rotate_left': case 'rotate_right': case 'shl': case 'shr': {
        const v = vector(), s = signOf(v), n = val(1, INT);
        return this.shift(id === 'shift_left' || id === 'shl' ? 'l' : id === 'rotate_left' ? 'rl' : id === 'rotate_right' ? 'rr' : s ? 'a' : 'r', v, n, line);
      }
      case 'std_match': { const v = val(0), o = val(1, { ...v.t, r: undefined } as T); const free = isC(o.e) ? o.e.x ?? 0n : 0n, care = mask(v.e.w) & ~free; return { e: bin('eq', bin('and', v.e, lit(care, v.e.w)), isC(o.e) ? lit(o.e.v & care, v.e.w) : o.e), t: BOOL }; }
      case 'and_reduce': case 'or_reduce': case 'xor_reduce': case 'nand_reduce': case 'nor_reduce': case 'xnor_reduce': return this.unary({ k: 'un', op: id.split('_')[0], a: args[0].v, line }, sc, c);
      case 'maximum': case 'minimum': case 'max': case 'min': {
        const [a, b] = [val(0), val(1)], s = a.t.k === 'int' || this.sign(a.t, sc) === true;
        const less = bin(s ? 'lts' : 'ltu', a.e, b.e);
        return id.startsWith('max') ? { e: mux(less, b.e, a.e), t: a.t } : { e: mux(less, a.e, b.e), t: a.t };
      }
      case 'to_x01': case 'to_01': case 'to_x01z': case 'to_bit': case 'to_stdulogic': case 'to_bitvector': case 'to_stdlogic': return val(0);
      case 'is_x': return { e: lit(0, 1), t: BOOL };
    }
    throw new HdlError(`"${id}" is not declared.`, line);
  }
  private choose(list: { f: FnX; sc: Scope }[], id: string, args: Arg[], sc: Scope, c: Ctx | null, line: number, fnOnly: boolean) {
    const all = list.filter((o) => !!o.f.ret === fnOnly && args.length <= o.f.args.length && o.f.args.slice(args.length).every((a) => a.init || args.some((g) => g.name)));
    const full = new Map<string, { f: FnX; sc: Scope }>();
    // (The declaration in a package and its body in the package body: the one with the body.)
    for (const o of all) { const key = o.f.args.map((a) => a.t.id).join() + o.f.ret?.id; if (!full.get(key)?.f.body) full.set(key, o); }
    const fit = [...full.values()].filter((o) => full.size === 1 || o.f.args.every((a, k) => { const g = args.find((q) => q.name?.k === 'name' && q.name.id === a.id) ?? args[k]; if (!g || this.open(g.v, sc)) return true; try { return same(this.ex(g.v, sc, c).t, this.type(a.t, o.sc)); } catch { return false; } }));
    if (!fit.length) throw new HdlError(`No "${id}" takes these arguments.`, line);
    if (!fit[0].f.body) throw new HdlError(`"${id}" has no body.`, line);
    return fit[0];
  }
  private actual(f: FnX, args: Arg[], k: number, line: number): X {
    const a = args.find((g) => g.name?.k === 'name' && g.name.id === f.args[k].id) ?? (args[k]?.name ? undefined : args[k]);
    const v = a?.v ?? f.args[k].init;
    if (!v) throw new HdlError(`"${f.id}" gets no value for "${f.args[k].id}".`, line);
    return v;
  }
  private own(list: { f: FnX; sc: Scope }[], id: string, args: Arg[], sc: Scope, c: Ctx | null, line: number, _want?: T): V {
    // f(x)(3): a function without arguments, then an element of its value.
    if (args.length && list.every((o) => !o.f.args.length)) { const v = this.own(list, id, [], sc, c, line); const a = args.reduce((q, g) => this.pick(q, g.v, args.length, sc, c, line), { e: v.e, t: v.t, cls: '' } as { p?: Place; e?: E; t: T; cls: string }); return { e: load(a.e!, a.t), t: a.t }; }
    const { f, sc: home } = this.choose(list, id, args, sc, c, line, true);
    const vals = f.args.map((a, k) => this.to(this.actual(f, args, k, line), this.type(a.t, home), sc, c, a.id));
    const types = f.args.map((a, k) => { const t = this.type(a.t, home); return t.k === 'arr' && !t.r ? vals[k].t : t; });
    const key = JSON.stringify(types), kept = this.made.get(f) ?? new Map();
    this.made.set(f, kept);
    let m = kept.get(key);
    if (!m) {
      if (++this.depth > 200) throw new HdlError(`"${id}" calls itself without end.`, line);
      const inner = new Scope(home, id + '.'), from = this.net.sigs.length;
      const params = f.args.map((a, k) => { const p = this.sig(a.id, types[k], a.line, true); inner.names.set(a.id, { k: 'obj', p, t: types[k], cls: 'constant', name: a.id }); return p.s; });
      let ret = this.type(f.ret!, home);
      const known = !(ret.k === 'arr' && !ret.r);
      const fn: Fn = { id: this.id++, name: id, w: known ? bitsOf(ret) : 0, args: params, locals: [], body: [], done: false };
      m = { fn, ret };
      if (known) kept.set(key, m);
      const ctx: Ctx = { sc: inner, kind: 'fn', local: true, prev: new Map(), loops: [], ret: { t: ret }, copies: 1 };
      const start = this.declare(f.decls, inner, ctx);
      fn.body = [...start, ...this.stmts(f.body!, ctx)];
      ret = ctx.ret!.t!;
      m.ret = ret;
      if (ret.k === 'arr' && !ret.r) throw new HdlError(`The function "${id}" returns nothing.`, f.line);
      fn.w = bitsOf(ret);
      fn.locals = this.net.sigs.slice(from).filter((s) => s.local);
      fn.done = true;
      kept.set(key, m);
      this.depth--;
    }
    const e = fold({ k: 'call', w: m.fn.w, f: m.fn, args: vals.map((v, k) => store(v.e, types[k])) });
    return { e: load(e, m.ret), t: m.ret };
  }
  private procedure(x: X, c: Ctx, line: number): S[] {
    const [name, args] = x.k === 'apply' ? [x.f, x.args] : [x, []];
    const id = name.k === 'name' || name.k === 'sel' ? name.id : '';
    const e = name.k === 'sel' ? this.selected(name)?.find(id) : c.sc.find(id);
    if (e?.k !== 'fns') { if (['write', 'writeline', 'finish', 'stop'].includes(id)) return []; throw new HdlError(`There is no procedure "${id}".`, line); }
    const { f, sc: home } = this.choose(e.list, id, args, c.sc, c, line, false);
    if (++this.depth > 50) throw new HdlError(`"${id}" calls itself.`, line);
    const inner = new Scope(home, id + '.'), label = this.id++, out: S[] = [];
    f.args.forEach((a, k) => {
      const x = this.actual(f, args, k, line), t = this.type(a.t, home);
      if (a.dir !== 'in' || a.cls === 'signal') {
        const r = this.ref(x, c.sc, c);
        if (!r?.p) throw new HdlError(`"${a.id}" of "${id}" needs a signal or a variable.`, line);
        this.fits(r.t, t, line, a.id);
        inner.names.set(a.id, { k: 'obj', p: r.p, t: r.t, cls: r.cls, dir: a.dir === 'in' ? 'in' : r.dir, name: a.id });
      } else {
        const v = this.to(x, t, c.sc, c, a.id), vt = t.k === 'arr' && !t.r ? v.t : t;
        if (isC(v.e)) inner.names.set(a.id, { k: 'val', e: v.e, t: vt });
        else { const p = this.sig(`${id}.${a.id}`, vt, line, c.local); out.push(...put(p, store(v.e, vt), false, line)); inner.names.set(a.id, { k: 'obj', p, t: vt, cls: 'constant', name: a.id }); }
      }
    });
    const ctx: Ctx = { ...c, sc: inner, loops: [], ret: { label } };
    const body = [...this.declare(f.decls, inner, ctx), ...this.stmts(f.body!, ctx)];
    this.depth--;
    return [...out, { k: 'block', body, label }];
  }

  /* declarations: returns what sets the variables of a function or procedure at its start */
  declare(decls: Decl[], sc: Scope, c: Ctx | null): S[] {
    const out: S[] = [];
    const add = (id: string, e: Entry, line: number) => { if (sc.names.has(id)) throw new HdlError(`"${id}" is declared twice.`, line); sc.names.set(id, e); };
    for (const d of decls) {
      switch (d.k) {
        case 'obj': {
          if (d.cls === 'signal' && c) throw new HdlError('Signals are declared in the architecture, before "begin", not in a process.', d.line);
          if (d.cls === 'constant' && !d.init) break;
          let t = d.cls === 'constant' ? this.type(d.t, sc) : this.sized(d.t, sc);
          for (const n of d.names) {
            const v = d.init && this.to(d.init, t, sc, c, n.raw);
            if (t.k === 'arr' && !t.r) t = v!.t;
            if (v && t.k === 'int' && isC(v.e)) { const k = Number(toSigned(v.e.v, 32)); if (k < t.lo || k > t.hi) throw new HdlError(`${k} is outside of the range of "${n.raw}" (${t.lo} to ${t.hi}).`, d.line); }
            if (d.cls === 'constant') {
              if (!isC(v!.e)) {
                if (!c) throw new HdlError(`The value of the constant "${n.raw}" is not a constant.`, d.line);
                const p = this.sig(sc.path + n.raw, t, d.line, c.local);
                add(n.s, { k: 'obj', p, t, cls: 'constant', name: n.raw }, d.line);
                out.push(...put(p, store(v!.e, t), false, d.line));
              } else if (t.k === 'arr' && bitsOf(t) > 64) {
                // A table: read one element at a time.
                const p = this.sig(sc.path + n.raw, t, d.line);
                Object.assign(p.s, { init: v!.e.v, fixed: true });
                add(n.s, { k: 'obj', p, t, cls: 'constant', name: n.raw }, d.line);
              } else add(n.s, { k: 'val', e: v!.e, t }, d.line);
              continue;
            }
            const p = this.sig(sc.path + n.raw, t, d.line, c?.local);
            add(n.s, { k: 'obj', p, t, cls: d.cls, name: n.raw }, d.line);
            // Without a value a number starts at the lowest of its range, the rest at 0.
            const start = v ? store(v.e, t) : store(lit(t.k === 'int' && Math.abs(t.lo) < 2 ** 31 ? t.lo : 0, bitsOf(t) < 32 && t.k !== 'int' ? bitsOf(t) : 32), t);
            const init = v || t.k === 'int' ? start : lit(0, bitsOf(t));
            if (c && (c.local || c.ret)) out.push(...put(p, init, false, d.line));
            else if (isC(init)) p.s.init = init.v;
            else throw new HdlError(`The first value of "${n.raw}" is not a constant.`, d.line);
          }
          break;
        }
        case 'type': {
          const def = d.def;
          let t: T;
          if (def.k === 'enum') {
            t = { k: 'enum', name: d.id, lits: def.lits };
            def.lits.forEach((l, v) => { if (l[0] === "'") return; const old = sc.names.get(l); if (old && old.k !== 'lits') throw new HdlError(`"${l}" is declared twice.`, d.line); const up = old?.k === 'lits' ? old.list : (() => { const e = sc.find(l); return e?.k === 'lits' ? e.list : []; })(); sc.names.set(l, { k: 'lits', list: [{ t, v }, ...up] }); });
          } else if (def.k === 'int') { const r = this.range(def.range, sc); t = { k: 'int', lo: Math.min(r.l, r.r), hi: Math.max(r.l, r.r), name: d.id }; }
          else if (def.k === 'array') {
            t = this.sized(def.el, sc);
            // Several dimensions: an array of arrays.
            for (let k = def.dims.length - 1; k >= 0; k--) { const r = def.dims[k]; t = { k: 'arr', name: k ? `${d.id}(${k})` : d.id, el: t, ...(r && { r: this.range(r, sc) }) }; }
          } else {
            let at = 0;
            const fields: { id: string; t: T; at: number }[] = [];
            for (const f of [...def.fields].reverse()) { const ft = this.sized(f.t, sc); fields.unshift({ id: f.id, t: ft, at }); at += bitsOf(ft); }
            t = { k: 'rec', name: d.id, fields, w: at };
          }
          add(d.id, { k: 'type', t }, d.line);
          break;
        }
        case 'subtype': add(d.id, { k: 'type', t: this.type(d.t, sc) }, d.line); break;
        case 'fn': {
          const old = sc.names.get(d.f.id), up = sc.find(d.f.id);
          const list = old?.k === 'fns' ? old.list : up?.k === 'fns' ? up.list : [];
          sc.names.set(d.f.id, { k: 'fns', list: [{ f: d.f, sc }, ...list] });
          break;
        }
        case 'alias': {
          const r = this.ref(d.e, sc, c);
          if (!r?.p) throw new HdlError('An alias needs a signal or a variable.', d.line);
          let t = r.t;
          if (d.t) { const n = this.type(d.t, sc); if (n.k === 'arr' && !n.r) t = { ...n, r: (r.t as { r?: R }).r }; else t = n; if (bitsOf(t) !== bitsOf(r.t)) throw new HdlError(`The alias "${d.id}" has another size than what it stands for.`, d.line); }
          add(d.id, { k: 'obj', p: r.p, t, cls: r.cls, dir: r.dir, name: d.id }, d.line);
        }
      }
    }
    return out;
  }

  /* sequential statements */
  private stmts(list: St[], c: Ctx): S[] { return list.flatMap((s) => this.stmt(s, c)); }
  private assign(to: X, e: X, kind: 'sig' | 'var' | 'conc', sc: Scope, c: Ctx | null, line: number): S[] {
    if (to.k === 'agg') {
      // (carry, sum) <= …
      const parts = to.items.map((i) => { if (i.on) throw new HdlError('Only plain names go on the left side.', line); return this.target(i.v, kind, sc, c, line); });
      const w = parts.reduce((n, p) => n + p.p.w, 0);
      const v = this.to(e, vec(parts.find((p) => p.t.k === 'arr')?.t.k === 'arr' ? (parts.find((p) => p.t.k === 'arr')!.t as { name: string }).name : 'std_logic_vector', w), sc, c);
      const out: S[] = [];
      let from = v.e, low = w;
      if (kind === 'var') { const t = this.sig('$t', vec('std_logic_vector', w), line, c?.local); out.push(...put(t, v.e, false, line)); from = read(t); }
      for (const p of parts) { low -= p.p.w; out.push(...put(p.p, slice(from, low, p.p.w), kind !== 'var', line)); }
      return out;
    }
    const r = this.target(to, kind, sc, c, line);
    // "x <= a when c;" without an else keeps x.
    if (e.k === 'when') {
      const tail = (x: X): boolean => x.k === 'when' && (!x.other || tail(x.other));
      if (tail(e)) {
        const chain = (x: X): S[] => (x.k === 'when' ? [{ k: 'if', c: this.cond(x.c, sc, c), a: put(r.p, store(this.to(x.v, r.t, sc, c, r.p.s.name).e, r.t), kind !== 'var', line), b: x.other ? chain(x.other) : [] }] : put(r.p, store(this.to(x, r.t, sc, c, r.p.s.name).e, r.t), kind !== 'var', line));
        return chain(e);
      }
    }
    return put(r.p, store(this.to(e, r.t, sc, c, r.p.s.name).e, r.t), kind !== 'var', line);
  }
  private target(x: X, kind: 'sig' | 'var' | 'conc', sc: Scope, c: Ctx | null, line: number) {
    const r = this.ref(x, sc, c);
    if (!r?.p) {
      if (x.k === 'name' && !sc.find(x.id)) throw new HdlError(`"${x.id}" is not declared.`, line);
      throw new HdlError('This cannot be assigned to.', line);
    }
    const name = r.p.s.name;
    if (r.cls === 'constant') throw new HdlError(`"${name}" is a constant.`, line);
    if (r.dir === 'in') throw new HdlError(`"${name}" is an input: it cannot be set here.`, line);
    if (kind === 'var' && r.cls === 'signal') throw new HdlError(`"${name}" is a signal: set it with "<=".`, line);
    if (kind !== 'var' && r.cls !== 'signal') throw new HdlError(`"${name}" is a variable: set it with ":=".`, line);
    if (c?.kind === 'fn' && r.cls === 'signal') throw new HdlError('A function cannot set a signal.', line);
    return { p: r.p, t: r.t };
  }
  private stmt(x: St, c: Ctx): S[] {
    const sc = c.sc;
    switch (x.k) {
      case 'null': return [];
      case 'sig': case 'var': return this.assign(x.to, x.e, x.k, sc, c, x.line);
      case 'if': {
        const from = (k: number): S[] => {
          if (k >= x.arms.length) return this.stmts(x.other, c);
          const e = this.cond(x.arms[k].c, sc, c);
          if (isC(e)) return e.v ? this.stmts(x.arms[k].do, c) : from(k + 1);
          return [{ k: 'if', c: e, a: this.stmts(x.arms[k].do, c), b: from(k + 1) }];
        };
        return from(0);
      }
      case 'case': return this.cases(x.e, x.arms.map((a) => ({ on: a.on, do: () => this.stmts(a.do, c) })), x.wild, sc, c, x.line);
      case 'for': {
        const r = this.loopRange(x.range, sc), n = size(r), out = this.id++;
        if (!n) return [];
        const en = this.enumOf(x.range, sc);
        // Short loops are written out, so that every index is a constant, as in synthesis.
        if (n <= 64 && n * c.copies <= 1024) {
          const body = Array.from({ length: n }, (_, k): S => {
            const v = r.down ? r.l - k : r.l + k, next = this.id++, inner = new Scope(sc, sc.path);
            inner.names.set(x.v, { k: 'val', e: lit(v, en ? bitsOf(en) : 32), t: en ?? INT });
            return { k: 'block', label: next, body: this.stmts(x.body, { ...c, sc: inner, copies: c.copies * n, loops: [...c.loops, { name: x.label, out, next }] }) };
          });
          return [{ k: 'block', label: out, body }];
        }
        const p = this.sig(sc.path + x.v, INT, x.line, c.local), label = this.id++, inner = new Scope(sc, sc.path);
        inner.names.set(x.v, { k: 'obj', p, t: INT, cls: 'constant', name: x.v });
        const next = this.id++;
        const body: S[] = [{ k: 'block', label: next, body: this.stmts(x.body, { ...c, sc: inner, loops: [...c.loops, { name: x.label, out: label, next }] }) }];
        return [...put(p, lit(r.l, 32), false, x.line), { k: 'loop', label, c: bin(r.down ? 'les' : 'les', r.down ? lit(r.r, 32) : read(p), r.down ? read(p) : lit(r.r, 32)), step: put(p, bin(r.down ? 'sub' : 'add', read(p), lit(1, 32)), false, x.line), body }];
      }
      case 'while': {
        const label = this.id++, next = this.id++;
        return [{ k: 'loop', label, c: x.c ? this.cond(x.c, sc, c) : lit(1, 1), step: [], body: [{ k: 'block', label: next, body: this.stmts(x.body, { ...c, loops: [...c.loops, { name: x.label, out: label, next }] }) }] }];
      }
      case 'exit': case 'next': {
        const l = x.label ? c.loops.find((o) => o.name === x.label) : c.loops[c.loops.length - 1];
        if (!l) throw new HdlError(`"${x.k}" is only for loops.`, x.line);
        const s: S = { k: 'leave', label: x.k === 'exit' ? l.out : l.next };
        return x.c ? [{ k: 'if', c: this.cond(x.c, sc, c), a: [s], b: [] }] : [s];
      }
      case 'return': {
        if (!c.ret) throw new HdlError('"return" is only for functions and procedures.', x.line);
        if (c.ret.label !== undefined) return [{ k: 'leave', label: c.ret.label }];
        if (!x.e) throw new HdlError('This function must return a value.', x.line);
        const v = this.to(x.e, c.ret.t!, sc, c);
        if (c.ret.t!.k === 'arr' && !c.ret.t!.r) c.ret.t = v.t;
        return [{ k: 'return', e: store(v.e, c.ret.t!) }];
      }
      case 'call': return this.procedure(x.f, c, x.line);
      case 'wait': throw new HdlError(x.c ? '"wait until" is only supported as the first statement of a process.' : '"wait" without an end belongs to a test bench: it cannot be built.', x.line);
    }
  }
  private loopRange(x: X, sc: Scope): R { return this.range(x, sc); }
  private enumOf(x: X, sc: Scope): T | null { const t = x.k === 'name' ? sc.find(x.id) : undefined; return t?.k === 'type' && t.t.k === 'enum' ? t.t : null; }
  private cases(ex: X, arms: { on: (X | 'others')[]; do: () => S[] }[], wild: boolean, sc: Scope, c: Ctx | null, line: number): S[] {
    const v = this.ex(ex, sc, c), t = v.t;
    const seen = new Set<bigint>(), list: { on: bigint[]; do: S[] }[] = [], tests: { c: E; do: S[] }[] = [];
    let other: S[] | null = null;
    for (const a of arms) {
      if (a.on.includes('others')) { other = a.do(); continue; }
      const on: bigint[] = [];
      let test: E = lit(0, 1);
      for (const o of a.on as X[]) {
        if (this.isRange(o, sc)) {
          const r = this.range(o, sc), [lo, hi] = [Math.min(r.l, r.r), Math.max(r.l, r.r)];
          if (hi - lo > 65536) throw new HdlError('This range is too large for a "when".', line);
          for (let k = lo; k <= hi; k++) on.push(BigInt.asUintN(v.e.w, BigInt(k)));
          continue;
        }
        const k = this.to(o, t.k === 'arr' ? { ...t, r: undefined } : t, sc, c);
        if (!isC(k.e)) throw new HdlError('What comes after "when" must be a constant.', o.line);
        if (k.e.w !== v.e.w) throw new HdlError(`This "when" has ${k.e.w} bits, the "case" has ${v.e.w}.`, o.line);
        if (wild && k.e.x) { const care = mask(v.e.w) & ~k.e.x; test = bin('or', test, bin('eq', bin('and', v.e, lit(care, v.e.w)), lit(k.e.v & care, v.e.w))); continue; }
        on.push(k.e.v);
      }
      for (const k of on) { if (seen.has(k)) throw new HdlError('The same choice is there twice in this "case".', (a.on[0] as X).line); seen.add(k); }
      const body = a.do();
      if (on.length) list.push({ on, do: body });
      if (!isC(test)) tests.push({ c: test, do: body });
    }
    const need = t.k === 'enum' ? t.lits.length : t.k === 'bool' ? 2 : t.k === 'int' ? t.hi - t.lo + 1 : Infinity;
    if (!other && !tests.length && seen.size < need) {
      const missing = t.k === 'enum' ? t.lits.filter((_, k) => !seen.has(BigInt(k))) : [];
      throw new HdlError(`This "case" does not cover every value${missing.length ? ` (missing: ${missing.join(', ')})` : ''}: add "when others => …".`, line);
    }
    // Enumerations covered in full: the values left over do what the last one does.
    const rest = tests.reduceRight<S[]>((r, k) => [{ k: 'if', c: k.c, a: k.do, b: r }], other ?? (list.length ? list[list.length - 1].do : []));
    if (isC(v.e)) { const hit = v.e.v; return list.find((a) => a.on.includes(hit))?.do ?? rest; }
    return [{ k: 'case', e: v.e, arms: list, other: rest }];
  }

  /* concurrent statements */
  private concs(list: Conc[], sc: Scope) { for (const x of list) this.conc(x, sc); }
  private comb(body: S[], name: string, line: number) { this.net.procs.push({ kind: 'comb', on: [], body, self: true, after: true, name, line }); }
  private conc(x: Conc, sc: Scope) {
    switch (x.k) {
      case 'set': return this.comb(this.assign(x.to, x.e, 'conc', sc, null, x.line), 'assignment', x.line);
      case 'select': return this.comb(this.cases(x.e, x.arms.map((a) => ({ on: a.on, do: () => this.assign(x.to, a.v, 'conc', sc, null, x.line) })), false, sc, null, x.line), 'select', x.line);
      case 'process': return this.process(x, sc);
      case 'call': return this.process({ k: 'process', on: 'all', decls: [], body: [{ k: 'call', f: x.f, line: x.line }], line: x.line }, sc);
      case 'block': { const inner = new Scope(sc, `${sc.path}${x.label}.`); this.declare(x.decls, inner, null); return this.concs(x.body, inner); }
      case 'gen': {
        const r = this.range(x.range, sc);
        if (size(r) > 4096) throw new HdlError('This generate loop is too long.', x.line);
        for (let k = 0; k < size(r); k++) {
          const v = r.down ? r.l - k : r.l + k, inner = new Scope(sc, `${sc.path}${x.label}(${v}).`);
          inner.names.set(x.v, { k: 'val', e: lit(v, 32), t: INT });
          this.declare(x.decls, inner, null);
          this.concs(x.body, inner);
        }
        return;
      }
      case 'genif': {
        for (const a of x.arms) {
          const k = a.c ? this.cond(a.c, sc, null) : lit(1, 1);
          if (!isC(k)) throw new HdlError('The condition of a "generate" must be a constant.', x.line);
          if (!k.v) continue;
          const inner = new Scope(sc, sc.path);
          this.declare(a.decls, inner, null);
          return this.concs(a.body, inner);
        }
        return;
      }
      case 'gencase': {
        const v = this.ex(x.e, sc, null);
        const hit = x.arms.find((a) => a.on.some((o) => o === 'others' || (isC(v.e) && (this.ex(o, sc, null, v.t).e as { v?: bigint }).v === v.e.v)));
        if (hit) { const inner = new Scope(sc, sc.path); this.declare(hit.decls, inner, null); this.concs(hit.body, inner); }
        return;
      }
      case 'inst': return this.instance(x, sc);
    }
  }

  private process(x: Conc & { k: 'process' }, sc: Scope) {
    const from = this.net.sigs.length, inner = new Scope(sc, sc.path);
    const c: Ctx = { sc: inner, kind: 'process', local: false, prev: new Map(), loops: [], copies: 1 };
    this.declare(x.decls, inner, c);
    let body = x.body;
    // "if rising_edge(clk) then … end if;" and nothing else, or "wait until rising_edge(clk);" first: waits for that edge alone.
    const asks = (e: X): Edge | null => {
      const probe: Ctx = { ...c, prev: new Map() };
      let signal: X | null = null, edge: Edge['edge'] = 'pos';
      if (e.k === 'apply' && e.f.k === 'name' && /^(rising|falling)_edge$/.test(e.f.id) && !inner.find(e.f.id)) (signal = e.args[0].v), (edge = e.f.id[0] === 'r' ? 'pos' : 'neg');
      else if (e.k === 'bin' && e.op === 'and') {
        const [ev, level] = e.a.k === 'attr' && e.a.id === 'event' ? [e.a, e.b] : e.b.k === 'attr' && e.b.id === 'event' ? [e.b, e.a] : [null, null];
        if (ev && level?.k === 'bin' && level.op === '=' && level.b.k === 'char') (signal = ev.a), (edge = level.b.c === '1' ? 'pos' : 'neg');
      }
      if (!signal) return null;
      const from = this.net.sigs.length;
      this.edge(signal, inner, probe, 'any', e.line);
      const s = [...probe.prev.keys()][0];
      // (The probe's own signal is not needed.)
      this.net.sigs = this.net.sigs.filter((q, k) => k < from || q !== probe.prev.get(s));
      return { s, edge };
    };
    if (body[0]?.k === 'wait' && !x.on) {
      const e = body[0].c && asks(body[0].c);
      if (!e) throw new HdlError('A process without a list of signals must start with "wait until rising_edge(clk);".', x.line);
      c.clean = e;
      body = body.slice(1);
    } else if (!x.on) throw new HdlError('This process has no list of signals after it, for example process(clk). Without one it belongs to a test bench.', x.line);
    else if (body.length === 1 && body[0].k === 'if' && body[0].arms.length === 1 && !body[0].other.length) c.clean = asks(body[0].arms[0].c) ?? undefined;
    const code = this.stmts(body, c), own = () => this.net.sigs.slice(from);
    const name = x.label ?? 'process';
    if (c.clean) return void this.net.procs.push({ kind: 'edge', on: [c.clean], body: code, name, line: x.line, own: own() });
    const listed = x.on === 'all' || !x.on ? null : x.on.map((s) => { const r = this.ref(s, inner, c); if (!r?.p || r.cls !== 'signal') throw new HdlError('Only signals go into the list of a process.', s.line); return r.p.s; });
    if (!c.prev.size) {
      if (listed) {
        const mine = new Set(own()), missing = new Set<string>();
        const set = new Set<Sig>();
        walk(code, { set: (s) => set.add(s.k === 'fill' ? s.s : s.to.s) });
        walk(code, { expr: (e) => reads(e, (s) => { if (!s.local && !s.fixed && !mine.has(s) && !listed.includes(s) && !set.has(s)) missing.add(s.name); }) });
        if (missing.size) this.note('warning', x.line, `The process reads ${[...missing].map((n) => `"${n}"`).join(', ')}, which its list does not name. The chip reacts to it all the same.`);
      }
      return void this.net.procs.push({ kind: 'comb', on: [], body: code, self: true, after: true, name, line: x.line, own: own() });
    }
    // A clock and something else (an asynchronous reset): runs on any change and looks for the edge itself.
    const on = new Set<Sig>([...c.prev.keys(), ...(listed ?? [])]);
    if (!listed) { const mine = new Set(own()); walk(code, { expr: (e) => reads(e, (s) => { if (!s.local && !s.fixed && !mine.has(s)) on.add(s); }) }); }
    for (const s of c.prev.keys()) if (listed && !listed.includes(s) && !s.name.startsWith('$')) throw new HdlError(`The clock "${s.name}" is not in the list of the process.`, x.line);
    const keep = [...c.prev].flatMap(([s, p]) => put(whole(p), read(whole(s)), false, x.line));
    this.net.procs.push({ kind: 'edge', on: [...on].map((s) => ({ s, edge: 'any' })), body: [...code, ...keep], name, line: x.line, own: own() });
  }

  private instance(x: Conc & { k: 'inst' }, sc: Scope) {
    const ent = this.units.find((u) => u.k === 'entity' && u.id === x.of) as (Unit & { k: 'entity' }) | undefined;
    if (!ent) throw new HdlError(`There is no entity "${x.of}" in this program.`, x.line);
    if (++this.depth > 100) throw new HdlError(`The entity "${x.of}" contains itself without end.`, x.line);
    const home = this.context(ent.uses), path = `${sc.path}${x.label}.`;
    const inner = new Scope(home, path);
    const byName = (list: Arg[], params: Param[], what: string) => {
      const out = new Map<string, { formal?: X; v: X }[]>();
      list.forEach((a, k) => {
        let f = a.name;
        while (f && f.k === 'apply') f = f.f;
        const id = f ? (f.k === 'name' ? f.id : '') : params[k]?.id;
        if (!id || !params.some((p) => p.id === id)) throw new HdlError(`The entity "${x.of}" has no ${what} ${id ? `"${id}"` : `number ${k + 1}`}.`, a.v.line);
        out.set(id, [...(out.get(id) ?? []), { formal: a.name?.k === 'apply' ? a.name : undefined, v: a.v }]);
      });
      return out;
    };
    this.generics(ent, inner, byName(x.generics, ent.generics, 'generic'), sc, x.line);
    const map = byName(x.ports, ent.ports, 'port');
    for (const p of ent.ports) {
      const a = map.get(p.id), only = a?.length === 1 && !a[0].formal ? a[0].v : undefined;
      let t = this.type(p.t, inner);
      if (t.k === 'arr' && !t.r) { if (!only) throw new HdlError(`The size of the port "${p.raw}" is not known.`, x.line); t = { ...t, r: (this.typeOf(only, sc) as { r?: R }).r }; }
      if (p.dir === 'inout' && only && only.k !== 'open') {
        const r = this.ref(only, sc, null);
        if (!r?.p) throw new HdlError(`The two-way port "${p.raw}" needs a signal.`, x.line);
        this.fits(r.t, t, x.line, p.raw);
        inner.names.set(p.id, { k: 'obj', p: r.p, t, cls: 'signal', dir: 'inout', name: p.raw });
        continue;
      }
      const place = this.sig(path + p.raw, t, p.line);
      inner.names.set(p.id, { k: 'obj', p: place, t, cls: 'signal', dir: p.dir, name: p.raw });
      if (p.init) { const v = this.to(p.init, t, inner, null, p.raw); if (isC(v.e)) place.s.init = (store(v.e, t) as { v: bigint }).v; }
      if (!a) { if (p.dir === 'in' && !p.init) this.note('warning', x.line, `The input "${p.raw}" of "${x.label}" is not connected: it reads 0.`); continue; }
      for (const { formal, v } of a) {
        if (v.k === 'open') continue;
        const f = formal ? this.ref(formal, inner, null) : { p: place, t };
        if (!f?.p) throw new HdlError(`"${p.raw}" is not used the right way here.`, x.line);
        if (p.dir === 'in') this.comb(put(f.p, store(this.to(v, f.t, sc, null, p.raw).e, f.t), false, v.line), `${x.label}.${p.raw}`, v.line);
        else {
          const r = this.target(v, 'conc', sc, null, v.line);
          this.fits(f.t, r.t, v.line, r.p.s.name);
          this.comb(put(r.p, store(load(read(f.p), f.t), r.t), false, v.line), `${x.label}.${p.raw}`, v.line);
        }
      }
    }
    this.architecture(ent, inner);
    this.depth--;
  }
  private generics(ent: Unit & { k: 'entity' }, inner: Scope, given: Map<string, { v: X }[]>, sc: Scope, line: number) {
    for (const g of ent.generics) {
      const t = this.type(g.t, inner), a = given.get(g.id)?.[0];
      if (!a && !g.init) throw new HdlError(`The generic "${g.raw}" has no value.`, line);
      const v = a ? this.to(a.v, t, sc, null, g.raw) : this.to(g.init!, t, inner, null, g.raw);
      if (!isC(v.e)) throw new HdlError(`The value of the generic "${g.raw}" is not a constant.`, line);
      inner.names.set(g.id, { k: 'val', e: v.e, t: t.k === 'arr' && !t.r ? v.t : t });
    }
  }
  private architecture(ent: Unit & { k: 'entity' }, inner: Scope) {
    const all = this.units.filter((u) => u.k === 'arch' && u.of === ent.id) as (Unit & { k: 'arch' })[];
    const a = all[all.length - 1];
    if (!a) throw new HdlError(`The entity "${ent.raw}" has no architecture.`, ent.line);
    const own = this.context([...ent.uses, ...a.uses]);
    // The architecture sees its own packages behind the entity's names.
    const mid = new Scope(own, inner.path);
    inner.names.forEach((e, n) => mid.names.set(n, e));
    const sc = new Scope(mid, inner.path);
    this.declare(a.decls, sc, null);
    this.concs(a.body, sc);
  }
  /** What the `use` clauses bring in. */
  private context(uses: string[]): Scope {
    const sc = new Scope(this.std, '');
    for (const u of uses) {
      const [, name, what] = u.split('.').length > 2 ? u.split('.') : ['work', ...u.split('.')];
      if (/^(std_logic_unsigned|numeric_std_unsigned)$/.test(name)) sc.arith = 'unsigned';
      else if (name === 'std_logic_signed') sc.arith = 'signed';
      if (u.startsWith('ieee.') || u.startsWith('std.')) {
        if (['math_real', 'math_complex', 'fixed_pkg', 'float_pkg'].includes(name)) throw new HdlError(`The package ${u.split('.').slice(0, 2).join('.')} is not supported.`, 1);
        continue;
      }
      if (!u.startsWith('work.')) continue;
      const p = this.pkg(name, 1);
      p.names.forEach((e, n) => { if (!what || what === 'all' || what === n) { const old = sc.names.get(n); sc.names.set(n, old?.k === 'fns' && e.k === 'fns' ? { k: 'fns', list: [...e.list, ...old.list] } : e); } });
    }
    return sc;
  }
  private pkg(name: string, line: number): Scope {
    let sc = this.pkgs.get(name);
    if (!sc) {
      const p = this.units.find((u) => u.k === 'package' && u.id === name) as (Unit & { k: 'package' }) | undefined;
      if (!p) throw new HdlError(`There is no package "${name}" in this program.`, line);
      const body = this.units.find((u) => u.k === 'body' && u.id === name) as (Unit & { k: 'body' }) | undefined;
      sc = new Scope(this.context([...p.uses, ...(body?.uses ?? [])]), name + '.');
      this.pkgs.set(name, sc);
      // Functions of the body first, for constants of the package that use them.
      const fns = body?.decls.filter((d) => d.k === 'fn') ?? [], names = new Set(p.decls.flatMap((d) => (d.k === 'obj' && d.init ? d.names.map((n) => n.s) : [])));
      this.declare([...p.decls.filter((d) => d.k !== 'obj'), ...fns, ...p.decls.filter((d) => d.k === 'obj'), ...(body?.decls.filter((d) => d.k !== 'fn' && !(d.k === 'obj' && d.names.some((n) => names.has(n.s)))) ?? [])], sc, null);
    }
    return sc;
  }

  top(ent: Unit & { k: 'entity' }): Netlist {
    this.net.top = ent.raw;
    const inner = new Scope(this.context(ent.uses), '');
    this.generics(ent, inner, new Map(), inner, ent.line);
    for (const p of ent.ports) {
      const t = this.sized(p.t, inner), place = this.sig(p.raw, t, p.line);
      if (place.s.n) throw new HdlError(`The port "${p.raw}" of the top entity cannot be an array of words.`, p.line);
      if (p.init) { const v = this.to(p.init, t, inner, null, p.raw); if (isC(v.e)) place.s.init = (store(v.e, t) as { v: bigint }).v; }
      inner.names.set(p.id, { k: 'obj', p: place, t, cls: 'signal', dir: p.dir, name: p.raw });
      const w = bitsOf(t), r = t.k === 'arr' && t.el.k === 'logic' ? t.r! : null;
      this.net.ports.push({ name: p.raw, dir: p.dir as 'in', w, s: place.s, line: p.line, ...(t.k !== 'logic' && t.k !== 'bool' && { range: r ? [r.l, r.r] : [w - 1, 0] }) });
    }
    this.architecture(ent, inner);
    return this.net;
  }
}

/** Builds the design of a VHDL program: the entity that no other one uses is its top. */
export function readVhdl(src: string): Netlist {
  const units = new Parser(lex(src)).file();
  const ents = units.filter((u) => u.k === 'entity') as (Unit & { k: 'entity' })[];
  if (!ents.length) throw new HdlError('There is no entity in this program.', 1);
  for (const e of ents) if (ents.find((o) => o.id === e.id) !== e) throw new HdlError(`The entity "${e.raw}" is there twice.`, e.line);
  const used = new Set<string>();
  const look = (list: Conc[]) => list.forEach((x) => {
    if (x.k === 'inst') used.add(x.of);
    else if (x.k === 'gen' || x.k === 'block') look(x.body);
    else if (x.k === 'genif' || x.k === 'gencase') x.arms.forEach((a) => look(a.body));
  });
  units.forEach((u) => u.k === 'arch' && look(u.body));
  const tops = ents.filter((e) => !used.has(e.id));
  if (!tops.length) throw new HdlError('Every entity is used by another one: there is no top entity.', 1);
  const top = tops.find((e) => /^top/.test(e.id)) ?? tops[tops.length - 1];
  const net = new Builder(units).top(top);
  if (tops.length > 1) net.notes.push({ kind: 'warning', line: top.line, text: `Several entities are not used by another one; "${top.raw}" is taken as the top.` });
  return net;
}
