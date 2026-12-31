// SystemVerilog (and Verilog) for the FPGA boards: reads the program and builds the design of its top module (ir.ts).
// Covered is what synthesis tools accept: modules with parameters, always_ff / always_comb / always, assign, functions
// and tasks, generate, packed and unpacked arrays, enum, struct, packages. Anything else is an error that says so.
import { fold } from './codegen';
import { HdlError, bin, cat, ext, isC, item, lit, mask, mux, put, read, reads, slice, toSigned, truth, un, whole, within, type E, type Edge, type Fn, type Netlist, type Note, type Place, type Port, type Proc, type S, type Sig } from './ir';

/* ---------------------------------------------------------------- words */
type Tok = { t: 'id' | 'num' | 'str' | 'sys' | 'op' | 'end'; s: string; line: number; n?: Num };
type Num = { v: bigint; x: bigint; z: bigint; w: number; signed: boolean; sized: boolean; fill?: boolean };

const OPS = ['<<<=', '>>>=', '===', '!==', '==?', '!=?', '<<<', '>>>', '<<=', '>>=', '&&&', '->>', '<->', '::', '++', '--', '+:', '-:', '**', '<=', '>=', '==', '!=', '&&', '||', '<<', '>>', '~&', '~|', '~^', '^~', '->', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', "'{", '.*', '@*'];
const DIGITS: Record<string, [number, RegExp]> = { b: [1, /[01]/], o: [3, /[0-7]/], h: [4, /[0-9a-f]/] };

function number(size: string, base: string, digits: string, line: number): Num {
  const signed = /s/i.test(base), b = base.slice(-1).toLowerCase(), text = digits.replace(/_/g, '').toLowerCase();
  let [v, x, z, n] = [0n, 0n, 0n, 0];
  if (b === 'd') {
    if (/^[xz?]$/.test(text)) [x, z, n] = text === 'x' ? [~0n, 0n, 0] : [0n, ~0n, 0];
    else if (/^\d+$/.test(text)) v = BigInt(text);
    else throw new HdlError(`"${digits}" is not a decimal number.`, line);
  } else {
    const [bits, ok] = DIGITS[b];
    for (const c of text) {
      const all = mask(bits), by = BigInt(bits);
      if (!/[xz?]/.test(c) && !ok.test(c)) throw new HdlError(`The digit "${c}" does not fit a number with base '${b}.`, line);
      v = (v << by) | (/[xz?]/.test(c) ? 0n : BigInt(parseInt(c, 16)));
      x = (x << by) | (c === 'x' ? all : 0n);
      z = (z << by) | (c === 'z' || c === '?' ? all : 0n);
      n += bits;
    }
    // An x or z in front goes on to the left.
    if (/^x/.test(text)) x |= ~0n << BigInt(n);
    if (/^[z?]/.test(text)) z |= ~0n << BigInt(n);
  }
  const w = size ? +size.replace(/_/g, '') : 32;
  if (!w || w > 65536) throw new HdlError(`A number cannot have ${size} bits.`, line);
  const cut = (k: bigint) => BigInt.asUintN(w, k);
  return { v: cut(v), x: cut(x), z: cut(z), w, signed, sized: !!size };
}

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  const defs = new Map<string, string>([['SYNTHESIS', '']]);
  const skip: boolean[] = [];
  let line = 1;
  const run = (text: string, depth: number) => {
    if (depth > 20) throw new HdlError('A `define uses itself.', line);
    let at = 0;
    const push = (t: Tok['t'], s: string, n?: Num) => skip.includes(true) || out.push({ t, s, line, ...(n && { n }) });
    const lines = (s: string) => { if (!depth) for (const c of s) if (c === '\n') line++; };
    while (at < text.length) {
      const rest = text.slice(at, at + 4096);
      let m: RegExpExecArray | null;
      const take = () => { lines(m![0]); at += m![0].length; };
      if ((m = /^\s+/.exec(rest)) || (m = /^\/\/[^\n]*/.exec(rest))) { take(); continue; }
      if (rest.startsWith('/*')) {
        const end = text.indexOf('*/', at + 2);
        if (end < 0) throw new HdlError('This comment has no end (*/).', line);
        lines(text.slice(at, end)); at = end + 2; continue;
      }
      if (rest.startsWith('(*') && !/^\(\*\s*\)/.test(rest)) {
        const end = text.indexOf('*)', at + 2);
        if (end < 0) throw new HdlError('This attribute has no end: *) is missing.', line);
        lines(text.slice(at, end)); at = end + 2; continue;
      }
      if ((m = /^`(\w+)/.exec(rest))) {
        const word = m[1];
        const eol = () => { let e = at; for (;;) { e = text.indexOf('\n', e); if (e < 0) return text.length; if (text[e - 1] !== '\\') return e; e++; } };
        if (word === 'define') {
          const e = eol(), body = /^`define\s+(\w+)(\()?([\s\S]*)$/.exec(text.slice(at, e));
          if (!body) throw new HdlError('`define needs a name.', line);
          if (body[2]) throw new HdlError('A `define with arguments is not supported: use a function or a parameter.', line);
          if (!skip.includes(true)) defs.set(body[1], body[3].replace(/\/\/.*$/gm, '').replace(/\\\n/g, ' ').trim());
          lines(text.slice(at, e)); at = e;
        } else if (word === 'ifdef' || word === 'ifndef' || word === 'elsif') {
          m = /^`\w+\s+(\w+)/.exec(rest);
          if (!m) throw new HdlError(`\`${word} needs a name.`, line);
          const on = defs.has(m[1]) === (word !== 'ifndef');
          if (word === 'elsif') { const was = skip.pop(); skip.push(was === true ? !on : true); if (was === false) done.add(skip.length); if (done.has(skip.length)) skip[skip.length - 1] = true; }
          else { skip.push(!on); done.delete(skip.length); }
          take();
        } else if (word === 'else') { const was = skip.pop(); skip.push(done.has(skip.length + 1) || !was); at += 5; }
        else if (word === 'endif') { done.delete(skip.length); skip.pop(); at += 6; }
        else if (word === 'undef') { defs.delete(/^`undef\s+(\w+)/.exec(rest)?.[1] ?? ''); at = eol(); }
        else if (word === 'include') { if (!skip.includes(true)) throw new HdlError('`include is not supported: put all modules in this program.', line); at = eol(); }
        else if (['timescale', 'default_nettype', 'resetall', 'celldefine', 'endcelldefine', 'pragma', 'line'].includes(word)) at = eol();
        else {
          if (!skip.includes(true)) {
            if (!defs.has(word)) throw new HdlError(`\`${word} is not defined.`, line);
            run(defs.get(word)!, depth + 1);
          }
          at += m![0].length;
        }
        continue;
      }
      if ((m = /^(\d[\d_]*)?\s*'(s?[bodh])\s*([0-9a-fxz?_]+)/i.exec(rest))) { push('num', m[0], number(m[1] ?? '', m[2], m[3], line)); take(); continue; }
      if ((m = /^'([01xz])(?!\w)/i.exec(rest))) {
        const c = m[1].toLowerCase();
        push('num', m[0], { v: c === '1' ? 1n : 0n, x: c === 'x' ? 1n : 0n, z: c === 'z' ? 1n : 0n, w: 1, signed: false, sized: false, fill: true }); take(); continue;
      }
      if ((m = /^\d[\d_]*(\.\d+)?(e[+-]?\d+)?\s*(fs|ps|ns|us|ms|s\b)?/i.exec(rest))) {
        if (m[1] || m[2] || m[3]) { if (!skip.includes(true)) throw new HdlError(`"${m[0].trim()}": times and numbers with a fraction do not exist on the chip. Count clock cycles instead.`, line); take(); continue; }
        const v = BigInt(m[0].replace(/_/g, '').trim());
        push('num', m[0], { v: BigInt.asUintN(Math.max(32, v.toString(2).length + 1), v), x: 0n, z: 0n, w: Math.max(32, v.toString(2).length + 1), signed: true, sized: false }); take(); continue;
      }
      if ((m = /^[A-Za-z_][\w$]*/.exec(rest))) { push('id', m[0]); take(); continue; }
      if ((m = /^\\(\S+)/.exec(rest))) { push('id', m[1]); take(); continue; }
      if ((m = /^\$[\w$]+/.exec(rest))) { push('sys', m[0]); take(); continue; }
      if ((m = /^"((?:[^"\\\n]|\\.)*)"/.exec(rest))) { push('str', m[1].replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t', r: '\r' })[c as 'n'] ?? c)); take(); continue; }
      const op = OPS.find((o) => rest.startsWith(o)) ?? rest[0];
      if (!/^[-+*/%&|^~!<>=?:;,.()[\]{}#@'$]/.test(op)) throw new HdlError(`The character "${op}" does not belong here.`, line);
      push('op', op); at += op.length;
    }
  };
  const done = new Set<number>();
  run(src, 0);
  if (skip.length) throw new HdlError('An `ifdef has no `endif.', line);
  out.push({ t: 'end', s: 'the end of the program', line });
  return out;
}

/* ---------------------------------------------------------------- parser */
type X =
  | { k: 'num'; n: Num; line: number }
  | { k: 'str'; s: string; line: number }
  | { k: 'id'; name: string; pkg?: string; line: number }
  | { k: 'index'; a: X; i: X; line: number }
  | { k: 'part'; a: X; l: X; r: X; mode: ':' | '+:' | '-:'; line: number }
  | { k: 'field'; a: X; name: string; line: number }
  | { k: 'un'; op: string; a: X; line: number }
  | { k: 'bin'; op: string; a: X; b: X; line: number }
  | { k: 'cond'; c: X; a: X; b: X; line: number }
  | { k: 'cat'; p: X[]; line: number }
  | { k: 'rep'; n: X; p: X; line: number }
  | { k: 'call'; name: string; pkg?: string; args: X[]; line: number }
  | { k: 'cast'; to: X | TypeX; a: X; line: number }
  | { k: 'pattern'; items: { key?: X | 'default'; v: X }[]; rep?: X; line: number }
  | { k: 'inside'; a: X; set: (X | [X, X])[]; line: number }
  | { k: 'type'; t: TypeX; line: number };
type Dim = [X, X | null];
type TypeX = { k: 'type'; base: string; pkg?: string; signed?: boolean; dims: Dim[]; line: number; enums?: { name: string; v?: X; line: number }[]; of?: TypeX; fields?: { t: TypeX; name: string; dims: Dim[] }[] };
type Decl = { k: 'var'; t: TypeX; name: string; dims: Dim[]; init?: X; net: boolean; line: number };
type St =
  | { k: 'block'; decls: Item[]; body: St[]; name?: string; line: number }
  | { k: 'if'; c: X; a: St; b?: St; line: number }
  | { k: 'case'; mode: 'case' | 'casez' | 'casex' | 'inside'; e: X; items: { on: (X | [X, X])[] | null; do: St }[]; line: number }
  | { k: 'for'; init: (Decl | St)[]; c: X; step: St[]; body: St; line: number }
  | { k: 'while'; c: X; body: St; first?: boolean; line: number }
  | { k: 'repeat'; n: X; body: St; line: number }
  | { k: 'set'; to: X; op: string; e: X; line: number }
  | { k: 'call'; e: X; line: number }
  | { k: 'break' | 'continue' | 'null'; line: number }
  | { k: 'return'; e?: X; line: number };
type PortX = { name: string; dir: string; t: TypeX; dims: Dim[]; line: number };
type FnX = { k: 'fn'; name: string; ret: TypeX | null; args: PortX[]; decls: Item[]; body: St[]; line: number };
type Item =
  | Decl | FnX
  | { k: 'param'; t: TypeX | null; name: string; dims: Dim[]; e?: X; local: boolean; line: number }
  | { k: 'typedef'; name: string; t: TypeX; dims: Dim[]; line: number }
  | { k: 'port'; p: PortX; line: number }
  | { k: 'assign'; to: X; e: X; line: number }
  | { k: 'always'; mode: string; on: { edge: string; e: X }[] | null; body: St; line: number }
  | { k: 'initial'; body: St; line: number }
  | { k: 'inst'; of: string; name: string; params: Conn[]; ports: Conn[]; line: number }
  | { k: 'genfor'; v: string; init: X; c: X; step: St; body: Item[]; name?: string; line: number }
  | { k: 'genif'; c: X; a: Item[]; b: Item[]; line: number }
  | { k: 'gencase'; e: X; items: { on: X[] | null; do: Item[] }[]; line: number }
  | { k: 'genblock'; body: Item[]; name?: string; line: number }
  | { k: 'genvar'; names: string[]; line: number }
  | { k: 'import'; pkg: string; name: string; line: number };
type Conn = { name?: string; e?: X; all?: boolean; line: number };
type Mod = { name: string; items: Item[]; line: number; pkg: boolean; ports: string[] };

const TYPE_WORDS = new Set(['logic', 'reg', 'wire', 'bit', 'tri', 'wand', 'wor', 'uwire', 'supply0', 'supply1', 'integer', 'int', 'byte', 'shortint', 'longint', 'signed', 'unsigned', 'enum', 'struct', 'union', 'var', 'genvar', 'real', 'time', 'realtime', 'string', 'shortreal']);
const NOT_ON_CHIP = new Set(['real', 'time', 'realtime', 'string', 'shortreal']);
const NETS = new Set(['wire', 'tri', 'wand', 'wor', 'uwire', 'supply0', 'supply1']);
const KEYWORDS = new Set([...TYPE_WORDS, 'module', 'endmodule', 'input', 'output', 'inout', 'assign', 'always', 'always_ff', 'always_comb', 'always_latch', 'initial', 'begin', 'end', 'if', 'else', 'case', 'casez', 'casex', 'endcase', 'for', 'while', 'repeat', 'function', 'endfunction', 'task', 'endtask', 'generate', 'endgenerate', 'parameter', 'localparam', 'posedge', 'negedge', 'or', 'typedef', 'package', 'endpackage', 'import', 'return', 'break', 'continue', 'default', 'automatic', 'static', 'const', 'unique', 'unique0', 'priority', 'inside', 'do', 'forever', 'wait', 'interface', 'modport', 'program', 'class', 'packed', 'void']);
/** Binding power of the two-operand operators. */
const POWER: Record<string, number> = { '->': 1, '<->': 1, '||': 3, '&&': 4, '|': 5, '^': 6, '~^': 6, '^~': 6, '&': 7, '==': 8, '!=': 8, '===': 8, '!==': 8, '==?': 8, '!=?': 8, '<': 9, '<=': 9, '>': 9, '>=': 9, inside: 9, '<<': 10, '>>': 10, '<<<': 10, '>>>': 10, '+': 11, '-': 11, '*': 12, '/': 12, '%': 12, '**': 13 };

class Parser {
  private at = 0;
  /** Names of types declared so far, to tell `state_t x;` from an instance. */
  private types = new Set<string>();
  constructor(private toks: Tok[]) {}
  private get tok() { return this.toks[this.at]; }
  private peek(n = 1) { return this.toks[Math.min(this.at + n, this.toks.length - 1)]; }
  private is(s: string) { const t = this.tok; return (t.t === 'op' || t.t === 'id') && t.s === s; }
  private eat(s: string) { if (!this.is(s)) return false; this.at++; return true; }
  private fail(what: string): never { throw new HdlError(`${what} expected, but found ${this.tok.t === 'end' ? this.tok.s : `"${this.tok.s}"`}.`, this.tok.t === 'end' || !this.at ? this.tok.line : this.what()); }
  /** A missing ; or ) is at the end of the word before. */
  private what() { return this.toks[this.at - 1].line; }
  private need(s: string) { if (!this.eat(s)) this.fail(`"${s}"`); }
  private name(what = 'A name') {
    const t = this.tok;
    if (t.t !== 'id' || KEYWORDS.has(t.s)) return this.fail(what);
    this.at++;
    return t.s;
  }
  private label() { return this.eat(':') ? this.name() : undefined; }

  file(): Mod[] {
    const mods: Mod[] = [], shared: Item[] = [];
    while (this.tok.t !== 'end') {
      const line = this.tok.line;
      if (this.eat('module') || this.eat('macromodule')) mods.push(this.module(line));
      else if (this.eat('package')) {
        const name = this.name(); this.need(';');
        const items: Item[] = [];
        while (!this.eat('endpackage')) items.push(...this.item());
        this.label();
        mods.push({ name, items, line, pkg: true, ports: [] });
      } else if (this.is('interface') || this.is('class') || this.is('program')) throw new HdlError(`"${this.tok.s}" is not supported: use modules.`, line);
      else if (this.eat(';')) continue;
      else if (['typedef', 'function', 'parameter', 'localparam', 'import'].some((k) => this.is(k))) shared.push(...this.item());
      else this.fail('"module"');
    }
    if (shared.length) mods.push({ name: '$unit', items: shared, line: 1, pkg: true, ports: [] });
    return mods;
  }

  private module(line: number): Mod {
    this.eat('automatic');
    const name = this.name('The name of the module');
    const items: Item[] = [], ports: string[] = [];
    while (this.is('import')) items.push(...this.item());
    if (this.eat('#')) {
      this.need('(');
      let t: TypeX | null = null, local = false;
      while (!this.is(')')) {
        const ln = this.tok.line;
        if (this.eat('parameter')) (t = null), (local = false);
        else if (this.eat('localparam')) (t = null), (local = true);
        if (this.isType()) t = this.type();
        const n = this.name(), dims = this.dims();
        items.push({ k: 'param', t, name: n, dims, e: this.eat('=') ? this.expr() : undefined, local, line: ln });
        if (!this.eat(',')) break;
      }
      this.need(')');
    }
    if (this.eat('(')) {
      let dir = '', t: TypeX | null = null;
      while (!this.is(')')) {
        const ln = this.tok.line;
        const d = ['input', 'output', 'inout', 'ref'].find((k) => this.eat(k));
        if (d) { dir = d; t = this.isType() || this.is('[') ? this.type() : { k: 'type', base: 'logic', dims: [], line: ln }; }
        else if (this.isType() && dir) t = this.type();
        const n = this.name('The name of a port');
        ports.push(n);
        const dims = this.dims();
        if (dir) items.push({ k: 'port', p: { name: n, dir, t: t!, dims, line: ln }, line: ln });
        if (this.eat('=')) this.expr();
        if (!this.eat(',')) break;
      }
      this.need(')');
    }
    this.need(';');
    while (!this.eat('endmodule')) {
      if (this.tok.t === 'end') throw new HdlError(`The module "${name}" has no "endmodule".`, line);
      items.push(...this.item());
    }
    this.label();
    return { name, items, line, pkg: false, ports };
  }

  /** A type starts here. */
  private isType() {
    const t = this.tok;
    if (t.t !== 'id') return false;
    if (TYPE_WORDS.has(t.s)) return true;
    if (this.peek().s === '::') return this.peek(3).t === 'id' || this.peek(3).s === '[' ;
    return this.types.has(t.s) && this.peek().s !== '::' && (this.peek().t === 'id' || this.peek().s === '[');
  }
  private dims(): Dim[] {
    const out: Dim[] = [];
    while (this.eat('[')) {
      if (this.is(']')) throw new HdlError('Arrays without a fixed size do not exist on the chip.', this.tok.line);
      const l = this.expr();
      out.push([l, this.eat(':') ? this.expr() : null]);
      this.need(']');
    }
    return out;
  }
  private type(): TypeX {
    const line = this.tok.line;
    this.eat('var');
    let base = 'logic', signed: boolean | undefined, pkg: string | undefined;
    if (NETS.has(this.tok.s)) this.at++;
    if (this.eat('enum')) {
      const of = this.is('{') ? undefined : this.type();
      this.need('{');
      const enums: { name: string; v?: X; line: number }[] = [];
      do { const ln = this.tok.line; enums.push({ name: this.name(), v: this.eat('=') ? this.expr() : undefined, line: ln }); } while (this.eat(','));
      this.need('}');
      return { k: 'type', base: 'enum', enums, of, dims: this.dims(), line };
    }
    if (this.is('struct') || this.is('union')) {
      if (this.is('union')) throw new HdlError('"union" is not supported.', line);
      this.at++;
      this.eat('packed');
      signed = this.eat('signed') || undefined; this.eat('unsigned');
      this.need('{');
      const fields: { t: TypeX; name: string; dims: Dim[] }[] = [];
      while (!this.eat('}')) {
        const t = this.type();
        do { const name = this.name(); fields.push({ t, name, dims: this.dims() }); } while (this.eat(','));
        this.need(';');
      }
      return { k: 'type', base: 'struct', fields, signed, dims: this.dims(), line };
    }
    const t = this.tok;
    if (t.t === 'id' && NOT_ON_CHIP.has(t.s)) throw new HdlError(`The type "${t.s}" does not exist on the chip.`, line);
    if (t.t === 'id' && ['logic', 'reg', 'bit', 'integer', 'int', 'byte', 'shortint', 'longint'].includes(t.s)) (base = t.s), this.at++;
    else if (t.t === 'id' && !KEYWORDS.has(t.s) && (this.types.has(t.s) || this.peek().s === '::') && (this.peek().s === '::' || this.peek().t === 'id' || this.peek().s === '[')) {
      base = this.name();
      if (this.eat('::')) (pkg = base), (base = this.name());
    }
    if (this.eat('signed')) signed = true;
    else if (this.eat('unsigned')) signed = false;
    return { k: 'type', base, pkg, signed, dims: this.dims(), line };
  }

  private items(): { body: Item[]; name?: string } {
    if (!this.eat('begin')) return { body: this.item() };
    const name = this.label(), body: Item[] = [];
    while (!this.eat('end')) { if (this.tok.t === 'end') this.fail('"end"'); body.push(...this.item()); }
    const after = this.label();
    return { body, name: name ?? after };
  }

  item(): Item[] {
    const line = this.tok.line, t = this.tok;
    if (this.eat(';')) return [];
    if (this.eat('generate')) { const out: Item[] = []; while (!this.eat('endgenerate')) { if (this.tok.t === 'end') this.fail('"endgenerate"'); out.push(...this.item()); } return out; }
    if (this.eat('genvar')) { const names = [this.name()]; while (this.eat(',')) names.push(this.name()); this.need(';'); return [{ k: 'genvar', names, line }]; }
    if (this.eat('import')) {
      const out: Item[] = [];
      do { const pkg = this.name(); this.need('::'); out.push({ k: 'import', pkg, name: this.eat('*') ? '*' : this.name(), line }); } while (this.eat(','));
      this.need(';');
      return out;
    }
    if (this.is('parameter') || this.is('localparam')) {
      const local = this.is('localparam');
      this.at++;
      const type = this.isType() || this.is('[') ? this.type() : null, out: Item[] = [];
      do { const ln = this.tok.line, name = this.name(), dims = this.dims(); this.need('='); out.push({ k: 'param', t: type, name, dims, e: this.expr(), local, line: ln }); } while (this.eat(','));
      this.need(';');
      return out;
    }
    if (this.eat('typedef')) {
      const type = this.type(), name = this.name(), dims = this.dims();
      this.types.add(name);
      this.need(';');
      return [{ k: 'typedef', name, t: type, dims, line }];
    }
    if (['input', 'output', 'inout'].includes(t.s) && t.t === 'id') {
      this.at++;
      const type = this.type(), out: Item[] = [];
      do { const name = this.name(); out.push({ k: 'port', p: { name, dir: t.s, t: type, dims: this.dims(), line }, line }); } while (this.eat(','));
      this.need(';');
      return out;
    }
    if (this.eat('assign')) {
      if (this.is('#')) throw new HdlError('Delays (#) do not exist on the chip: count clock cycles instead.', line);
      const out: Item[] = [];
      do { const ln = this.tok.line, to = this.lvalue(); this.need('='); out.push({ k: 'assign', to, e: this.expr(), line: ln }); } while (this.eat(','));
      this.need(';');
      return out;
    }
    if (t.t === 'id' && /^always(_ff|_comb|_latch)?$/.test(t.s)) {
      this.at++;
      let on: { edge: string; e: X }[] | null = null;
      if (this.eat('@*')) on = null;
      else if (this.eat('@')) {
        this.need('(');
        if (!this.eat('*')) {
          on = [];
          do { const edge = this.eat('posedge') ? 'pos' : this.eat('negedge') ? 'neg' : 'any'; on.push({ edge, e: this.expr() }); } while (this.eat(',') || this.eat('or'));
        }
        this.need(')');
      } else if (t.s === 'always') throw new HdlError('"always" needs a clock edge or @(*) after it. A clock made with delays does not exist on the chip: use the board\'s clock.', line);
      else if (t.s === 'always_ff') this.fail('"@(posedge …)"');
      return [{ k: 'always', mode: t.s, on, body: this.stmt(), line }];
    }
    if (this.eat('initial')) return [{ k: 'initial', body: this.stmt(), line }];
    if (this.eat('final')) { this.stmt(); return []; }
    if (this.is('function') || this.is('task')) return [this.fn()];
    if (this.eat('for')) {
      this.need('(');
      this.eat('genvar');
      const v = this.name(); this.need('=');
      const init = this.expr(); this.need(';');
      const c = this.expr(); this.need(';');
      const step = this.simple(); this.need(')');
      const { body, name } = this.items();
      return [{ k: 'genfor', v, init, c, step, body, name, line }];
    }
    if (this.eat('if')) {
      this.need('('); const c = this.expr(); this.need(')');
      const a = this.items(), b = this.eat('else') ? this.items() : { body: [] as Item[] };
      const wrap = (x: { body: Item[]; name?: string }): Item[] => (x.name ? [{ k: 'genblock', ...x, line }] : x.body);
      return [{ k: 'genif', c, a: wrap(a), b: wrap(b), line }];
    }
    if (this.eat('case')) {
      this.need('('); const e = this.expr(); this.need(')');
      const items: { on: X[] | null; do: Item[] }[] = [];
      while (!this.eat('endcase')) {
        let on: X[] | null = null;
        if (this.eat('default')) this.eat(':');
        else { on = [this.expr()]; while (this.eat(',')) on.push(this.expr()); this.need(':'); }
        items.push({ on, do: this.items().body });
      }
      return [{ k: 'gencase', e, items, line }];
    }
    if (this.is('begin')) { const { body, name } = this.items(); return [{ k: 'genblock', body, name, line }]; }
    if (['assert', 'assume', 'cover', 'specify', 'defparam', 'interface', 'modport', 'clocking', 'property', 'sequence'].includes(t.s) && t.t === 'id') throw new HdlError(`"${t.s}" is not supported.`, line);
    if (this.isType()) return this.decl();
    if (t.t === 'id' && !KEYWORDS.has(t.s)) {
      if (this.peek().s === '=' || this.peek().s === '<=') throw new HdlError(`"${t.s}" can only be set in an "assign" or in an "always" block.`, line);
      const of = this.name();
      const params = this.eat('#') ? this.conns() : [];
      const out: Item[] = [];
      do {
        const ln = this.tok.line, name = this.name(`The name of the "${of}" instance`);
        if (this.is('[')) throw new HdlError('Arrays of instances are not supported: use a generate loop.', ln);
        if (!this.is('(')) throw new HdlError(`"${of}" is neither a type nor a module here.`, ln);
        out.push({ k: 'inst', of, name, params, ports: this.conns(), line: ln });
      } while (this.eat(','));
      this.need(';');
      return out;
    }
    if (t.t === 'sys') { this.stmt(); return []; }
    return this.fail('A declaration, "assign", "always" or an instance');
  }
  private conns(): Conn[] {
    const out: Conn[] = [];
    this.need('(');
    while (!this.is(')')) {
      const line = this.tok.line;
      if (this.eat('.*')) out.push({ all: true, line });
      else if (this.eat('.')) {
        const name = this.name();
        if (this.eat('(')) { out.push({ name, e: this.is(')') ? undefined : this.expr(), line }); this.need(')'); }
        else out.push({ name, e: { k: 'id', name, line }, line });
      } else out.push({ e: this.is(',') ? undefined : this.expr(), line });
      if (!this.eat(',')) break;
    }
    this.need(')');
    return out;
  }
  private decl(): Decl[] {
    const net = NETS.has(this.tok.s), t = this.type(), out: Decl[] = [];
    do {
      const line = this.tok.line, name = this.name(), dims = this.dims();
      out.push({ k: 'var', t, name, dims, init: this.eat('=') ? this.expr() : undefined, net, line });
    } while (this.eat(','));
    this.need(';');
    return out;
  }
  private fn(): FnX {
    const line = this.tok.line, task = this.tok.s === 'task';
    this.at++;
    if (!this.eat('automatic')) this.eat('static');
    let ret: TypeX | null = null;
    if (!task && !this.eat('void')) ret = this.isType() || this.is('[') ? this.type() : { k: 'type', base: 'logic', dims: [], line };
    const name = this.name(), args: PortX[] = [], decls: Item[] = [], body: St[] = [];
    const port = (dir: string, t: TypeX) => { const ln = this.tok.line, n = this.name(); args.push({ name: n, dir, t, dims: this.dims(), line: ln }); };
    if (this.eat('(')) {
      let dir = 'input', t: TypeX = { k: 'type', base: 'logic', dims: [], line };
      while (!this.is(')')) {
        const d = ['input', 'output', 'inout', 'ref'].find((k) => this.eat(k));
        if (d) (dir = d), (t = { k: 'type', base: 'logic', dims: [], line });
        if (this.isType() || this.is('[')) t = this.type();
        port(dir, t);
        if (this.eat('=')) this.expr();
        if (!this.eat(',')) break;
      }
      this.need(')');
    }
    this.need(';');
    const end = task ? 'endtask' : 'endfunction';
    while (!this.eat(end)) {
      if (this.tok.t === 'end') throw new HdlError(`"${name}" has no "${end}".`, line);
      const d = ['input', 'output', 'inout'].find((k) => this.is(k));
      if (d) { this.at++; const t = this.type(); do port(d, t); while (this.eat(',')); this.need(';'); }
      else if (this.isType() || this.is('localparam') || this.is('automatic') || this.is('static')) { if (!this.eat('automatic')) this.eat('static'); decls.push(...this.item()); }
      else body.push(this.stmt());
    }
    this.label();
    return { k: 'fn', name, ret, args, decls, body, line };
  }

  /* statements */
  private stmt(): St {
    const line = this.tok.line, t = this.tok;
    if (this.eat(';')) return { k: 'null', line };
    if (this.is('#')) throw new HdlError('Delays (#) do not exist on the chip: count clock cycles instead.', line);
    if (this.is('@') || this.is('wait') || this.is('forever') || this.is('fork')) throw new HdlError(`"${t.s}" inside a block cannot be built from gates and flip-flops.`, line);
    if (this.is('unique') || this.is('unique0') || this.is('priority')) this.at++;
    if (t.t === 'id' && this.peek().s === ':' && !KEYWORDS.has(t.s)) this.at += 2;
    if (this.eat('begin')) {
      const name = this.label(), decls: Item[] = [], body: St[] = [];
      while (!this.eat('end')) {
        if (this.tok.t === 'end' || ['endmodule', 'endcase', 'endfunction', 'endtask'].includes(this.tok.s)) throw new HdlError('This "begin" has no "end".', line);
        if (this.is('automatic') || this.is('static')) this.at++;
        if (this.isType() || this.is('localparam')) decls.push(...this.item().map((d) => (d.k === 'var' && d.init ? (body.push({ k: 'set', to: { k: 'id', name: d.name, line: d.line }, op: '=', e: d.init, line: d.line }), { ...d, init: undefined }) : d)));
        else body.push(this.stmt());
      }
      this.label();
      return { k: 'block', decls, body, name, line };
    }
    if (this.eat('if')) {
      this.need('('); const c = this.expr(); this.need(')');
      const a = this.stmt();
      return { k: 'if', c, a, b: this.eat('else') ? this.stmt() : undefined, line };
    }
    if (this.is('case') || this.is('casez') || this.is('casex')) {
      let mode = this.tok.s as 'case' | 'inside';
      this.at++;
      this.need('('); const e = this.expr(); this.need(')');
      if (this.eat('inside')) mode = 'inside';
      const items: { on: (X | [X, X])[] | null; do: St }[] = [];
      while (!this.eat('endcase')) {
        if (this.tok.t === 'end' || this.is('endmodule')) throw new HdlError('This "case" has no "endcase".', line);
        let on: (X | [X, X])[] | null = null;
        if (this.eat('default')) this.eat(':');
        else { on = this.ranges(':'); this.need(':'); }
        items.push({ on, do: this.stmt() });
      }
      return { k: 'case', mode, e, items, line };
    }
    if (this.eat('for')) {
      this.need('(');
      const init: (Decl | St)[] = [];
      if (this.isType()) {
        const type = this.type();
        do { const name = this.name(); this.need('='); init.push({ k: 'var', t: type, name, dims: [], init: this.expr(), net: false, line }); } while (this.eat(','));
      } else if (!this.is(';')) do init.push(this.simple()); while (this.eat(','));
      this.need(';'); const c = this.expr(); this.need(';');
      const step: St[] = [];
      if (!this.is(')')) do step.push(this.simple()); while (this.eat(','));
      this.need(')');
      return { k: 'for', init, c, step, body: this.stmt(), line };
    }
    if (this.eat('while')) { this.need('('); const c = this.expr(); this.need(')'); return { k: 'while', c, body: this.stmt(), line }; }
    if (this.eat('do')) { const body = this.stmt(); this.need('while'); this.need('('); const c = this.expr(); this.need(')'); this.need(';'); return { k: 'while', c, body, first: true, line }; }
    if (this.eat('repeat')) { this.need('('); const n = this.expr(); this.need(')'); return { k: 'repeat', n, body: this.stmt(), line }; }
    if (this.is('break') || this.is('continue')) { this.at++; this.need(';'); return { k: t.s as 'break', line }; }
    if (this.eat('return')) { const e = this.is(';') ? undefined : this.expr(); this.need(';'); return { k: 'return', e, line }; }
    if (this.is('assign')) throw new HdlError('"assign" does not go inside a block: leave the word out.', line);
    if (this.is('assert') || this.is('assume')) { this.at++; if (this.eat('(')) { this.expr(); this.need(')'); } if (this.eat('else')) this.stmt(); else this.eat(';'); return { k: 'null', line }; }
    if (t.t === 'id' && (TYPE_WORDS.has(t.s))) throw new HdlError('Declarations go at the start of a begin … end block or outside of the "always".', line);
    const s = this.simple();
    this.need(';');
    return s;
  }
  private ranges(end: string): (X | [X, X])[] {
    const out: (X | [X, X])[] = [];
    do {
      if (this.is('[')) { this.at++; const l = this.expr(); this.need(':'); out.push([l, this.expr()]); this.need(']'); }
      else out.push(this.expr());
    } while (this.eat(',') && !this.is(end));
    return out;
  }
  /** An assignment, i++ or a call, without the ; */
  private simple(): St {
    const line = this.tok.line;
    if (this.tok.t === 'sys') {
      const name = this.tok.s;
      this.at++;
      const args: X[] = [];
      if (this.eat('(')) { while (!this.is(')')) { if (!this.is(',')) args.push(this.expr()); if (!this.eat(',')) break; } this.need(')'); }
      return { k: 'call', e: { k: 'call', name, args, line }, line };
    }
    for (const op of ['++', '--']) if (this.eat(op)) return { k: 'set', to: this.lvalue(), op: op === '++' ? '+' : '-', e: { k: 'num', n: number('', 'd', '1', line), line }, line };
    const to = this.lvalue();
    if (to.k === 'call') return { k: 'call', e: to, line };
    for (const op of ['++', '--']) if (this.eat(op)) return { k: 'set', to, op: op === '++' ? '+' : '-', e: { k: 'num', n: number('', 'd', '1', line), line }, line };
    const op = this.tok.s;
    if (this.tok.t === 'op' && (op === '=' || op === '<=' || /^(<<<|>>>|<<|>>|[-+*/%&|^])=$/.test(op))) {
      this.at++;
      if (this.is('#')) throw new HdlError('Delays (#) do not exist on the chip: count clock cycles instead.', line);
      return { k: 'set', to, op: op === '=' || op === '<=' ? op : op.slice(0, -1), e: this.expr(), line };
    }
    if (to.k === 'id') return { k: 'call', e: { k: 'call', name: to.name, pkg: to.pkg, args: [], line }, line };
    return this.fail('"=" or "<="');
  }
  private lvalue(): X {
    const line = this.tok.line;
    if (this.eat('{')) { const p = [this.lvalue()]; while (this.eat(',')) p.push(this.lvalue()); this.need('}'); return { k: 'cat', p, line }; }
    if (this.tok.t !== 'id' || KEYWORDS.has(this.tok.s)) return this.fail('A signal');
    return this.primary();
  }

  /* expressions */
  expr(min = 0): X {
    let a = this.unary();
    for (;;) {
      const t = this.tok, line = t.line, p = t.t === 'op' || t.s === 'inside' ? POWER[t.s] : undefined;
      if (t.t === 'op' && t.s === '?' && min <= 2) {
        this.at++;
        const x = this.expr(2);
        this.need(':');
        a = { k: 'cond', c: a, a: x, b: this.expr(2), line };
        continue;
      }
      if (p === undefined || p < min || p === 0) return a;
      this.at++;
      if (t.s === 'inside') { this.need('{'); a = { k: 'inside', a, set: this.ranges('}'), line }; this.need('}'); continue; }
      a = { k: 'bin', op: t.s, a, b: this.expr(p + 1), line };
    }
  }
  private unary(): X {
    const t = this.tok;
    if (t.t === 'op' && ['+', '-', '!', '~', '&', '|', '^', '~&', '~|', '~^', '^~'].includes(t.s)) { this.at++; return { k: 'un', op: t.s, a: this.unary(), line: t.line }; }
    return this.primary();
  }
  private primary(): X {
    const t = this.tok, line = t.line;
    let a: X;
    if (t.t === 'num') { this.at++; a = { k: 'num', n: t.n!, line }; if (this.is("'")) return this.cast(a); return a; }
    if (t.t === 'str') { this.at++; return { k: 'str', s: t.s, line }; }
    if (t.t === 'sys') {
      this.at++;
      const args: X[] = [];
      if (this.eat('(')) {
        while (!this.is(')')) { args.push(this.isType() ? { k: 'type', t: this.type(), line } : this.expr()); if (!this.eat(',')) break; }
        this.need(')');
      }
      return { k: 'call', name: t.s, args, line };
    }
    if (this.eat('(')) { a = this.expr(); this.need(')'); if (this.is("'")) return this.cast(a); }
    else if (this.eat('{')) {
      if (this.is('<<') || this.is('>>')) throw new HdlError('Streaming ({<<{…}}) is not supported: turn the bits round in a loop.', line);
      const first = this.expr();
      if (this.is('{')) { this.at++; const p = [this.expr()]; while (this.eat(',')) p.push(this.expr()); this.need('}'); this.need('}'); a = { k: 'rep', n: first, p: { k: 'cat', p, line }, line }; }
      else { const p = [first]; while (this.eat(',')) p.push(this.expr()); this.need('}'); a = { k: 'cat', p, line }; }
    } else if (this.eat("'{")) return this.pattern(line);
    else if (t.t === 'id' && ['int', 'integer', 'byte', 'shortint', 'longint', 'logic', 'bit', 'reg', 'signed', 'unsigned'].includes(t.s)) {
      this.at++;
      if (!this.is("'")) this.fail(`"'"`);
      return this.cast({ k: 'type', base: t.s === 'signed' || t.s === 'unsigned' ? '$' + t.s : t.s, dims: [], line });
    } else {
      let name = this.name('A value'), pkg: string | undefined;
      if (this.eat('::')) (pkg = name), (name = this.name());
      if (this.is("'{")) { this.at++; const p = this.pattern(line); return { k: 'cast', to: { k: 'type', base: name, pkg, dims: [], line }, a: p, line }; }
      if (this.is("'")) return this.cast(this.types.has(name) || pkg ? { k: 'type', base: name, pkg, dims: [], line } : { k: 'id', name, line });
      if (this.eat('(')) {
        const args: X[] = [];
        while (!this.is(')')) { if (this.is('.')) throw new HdlError('Give the arguments in order, without names.', line); args.push(this.expr()); if (!this.eat(',')) break; }
        this.need(')');
        a = { k: 'call', name, pkg, args, line };
      } else a = { k: 'id', name, pkg, line };
    }
    for (;;) {
      if (this.is('[')) {
        this.at++;
        const i = this.expr();
        const mode = [':', '+:', '-:'].find((m) => this.eat(m)) as ':' | undefined;
        a = mode ? { k: 'part', a, l: i, r: this.expr(), mode, line } : { k: 'index', a, i, line };
        this.need(']');
      } else if (this.is('.') && this.peek().t === 'id') { this.at++; a = { k: 'field', a, name: this.name(), line }; }
      else return a;
    }
  }
  private cast(to: X | TypeX): X {
    const line = this.tok.line;
    this.need("'");
    this.need('(');
    const a = this.expr();
    this.need(')');
    return { k: 'cast', to, a, line };
  }
  private pattern(line: number): X {
    const items: { key?: X | 'default'; v: X }[] = [];
    while (!this.is('}')) {
      if (this.eat('default')) { this.need(':'); items.push({ key: 'default', v: this.expr() }); }
      else {
        const e = this.expr();
        if (this.eat('{')) { const v = [this.expr()]; while (this.eat(',')) v.push(this.expr()); this.need('}'); this.need('}'); return { k: 'pattern', items: v.map((x) => ({ v: x })), rep: e, line }; }
        items.push(this.eat(':') ? { key: e, v: this.expr() } : { v: e });
      }
      if (!this.eat(',')) break;
    }
    this.need('}');
    return { k: 'pattern', items, line };
  }
}

/* ---------------------------------------------------------------- building the design */
type T =
  | { k: 'bits'; w: number; signed: boolean; range?: [number, number]; name?: string }
  | { k: 'arr'; el: T; range: [number, number]; packed: boolean; signed: boolean }
  | { k: 'struct'; fields: { name: string; t: T; at: number }[]; w: number; signed: boolean };
const count = (r: [number, number]) => Math.abs(r[0] - r[1]) + 1;
const widthOf = (t: T): number => (t.k === 'arr' ? count(t.range) * widthOf(t.el) : t.w);
const INT: T = { k: 'bits', w: 32, signed: true, range: [31, 0] };
const bitsT = (w: number, signed = false): T => ({ k: 'bits', w, signed, range: [w - 1, 0] });

type Entry =
  | { k: 'sig'; p: Place; t: T; net?: boolean; port?: string }
  | { k: 'const'; e: E; t: T }
  | { k: 'type'; t: T; members?: [string, E][] }
  | { k: 'fn'; f: FnX; scope: Scope }
  | { k: 'scope'; s: Scope };
class Scope {
  names = new Map<string, Entry>();
  fns = new Map<FnX, Fn>();
  constructor(public parent: Scope | null, public path: string) {}
  find(name: string): Entry | undefined { return this.names.get(name) ?? this.parent?.find(name); }
}
/** What a list of statements is inside of. */
type Ctx = { sc: Scope; kind: 'ff' | 'comb' | 'init' | 'fn'; fn?: Fn; ret?: { label: number; place?: Place; t?: T }; loops: number[]; local: boolean };

class Builder {
  net: Netlist = { top: '', ports: [], sigs: [], procs: [], notes: [] };
  private id = 1;
  private depth = 0;
  private mods: Map<string, Mod>;
  private pkgs = new Map<string, Scope>();
  private busy = new Set<string>();
  constructor(mods: Mod[]) { this.mods = new Map(mods.map((m) => [m.name, m])); }

  private note(kind: Note['kind'], line: number, text: string) { if (!this.net.notes.some((n) => n.line === line && n.text === text)) this.net.notes.push({ kind, line, text }); }
  private sig(name: string, t: T, line: number, local = false): Place {
    const w = widthOf(t);
    if (w > 1 << 22) throw new HdlError(`"${name}" is too large (${w} bits).`, line);
    // An unpacked array is a memory: words side by side, one can be read or set at a time.
    const mem = !local && t.k === 'arr' && !t.packed && w > 64 && count(t.range) > 1;
    const s: Sig = { id: this.id++, name, w: mem ? widthOf(t.el) : w, ...(mem && { n: count(t.range) }), init: 0n, line, ...(local && { local }) };
    this.net.sigs.push(s);
    return whole(s);
  }

  /* types */
  private type(x: TypeX, sc: Scope, dims: Dim[] = []): T {
    let t: T;
    if (x.enums) {
      const base = x.of ? this.type(x.of, sc) : INT;
      const w = widthOf(base);
      t = { k: 'bits', w, signed: base.signed, range: [w - 1, 0], name: 'enum' };
      let next = 0n;
      for (const m of x.enums) {
        if (m.v) next = this.constant(m.v, sc);
        if (next > mask(w)) throw new HdlError(`The value of "${m.name}" does not fit ${w} bits.`, m.line);
        sc.names.set(m.name, { k: 'const', e: lit(next, w), t });
        next++;
      }
    } else if (x.fields) {
      const fields: { name: string; t: T; at: number }[] = [];
      let at = 0;
      for (const f of [...x.fields].reverse()) { const ft = this.type(f.t, sc, f.dims); fields.unshift({ name: f.name, t: ft, at }); at += widthOf(ft); }
      t = { k: 'struct', fields, w: at, signed: !!x.signed };
    } else {
      const sizes: Record<string, number> = { int: 32, integer: 32, byte: 8, shortint: 16, longint: 64 };
      if (x.base in sizes) t = bitsT(sizes[x.base], x.signed ?? true);
      else if (['logic', 'reg', 'bit'].includes(x.base)) {
        const d = x.dims, last = d[d.length - 1];
        t = last ? { ...bitsT(1, !!x.signed), ...this.span(last, sc, x.line) } : { k: 'bits', w: 1, signed: !!x.signed };
        for (const one of d.slice(0, -1).reverse()) t = { k: 'arr', el: t, range: this.span(one, sc, x.line).range, packed: true, signed: !!x.signed };
        return this.unpacked(t, dims, sc, x.line);
      } else {
        const e = x.pkg ? this.pkg(x.pkg, x.line).names.get(x.base) : sc.find(x.base);
        if (e?.k !== 'type') throw new HdlError(`There is no type "${x.base}".`, x.line);
        t = e.t;
      }
    }
    for (const one of [...x.dims].reverse()) t = { k: 'arr', el: t, range: this.span(one, sc, x.line).range, packed: true, signed: false };
    return this.unpacked(t, dims, sc, x.line);
  }
  private span([l, r]: Dim, sc: Scope, line: number): { range: [number, number]; w: number } {
    const a = Number(this.constant(l, sc));
    const range: [number, number] = r ? [a, Number(this.constant(r, sc))] : [0, a - 1];
    if (!r && a < 1) throw new HdlError(`An array cannot have ${a} elements.`, line);
    if (count(range) > 1 << 22) throw new HdlError(`The range [${range.join(':')}] is too large.`, line);
    return { range, w: count(range) };
  }
  private unpacked(t: T, dims: Dim[], sc: Scope, line: number): T {
    for (const one of [...dims].reverse()) t = { k: 'arr', el: t, range: this.span(one, sc, line).range, packed: false, signed: false };
    return t;
  }
  /** The value of a constant expression. */
  constant(x: X, sc: Scope): bigint {
    const { w, s } = this.info(x, sc);
    const e = this.ev(x, sc, w, s);
    if (!isC(e)) throw new HdlError('A constant is needed here (numbers and parameters only).', x.line);
    return s ? toSigned(e.v, w) : e.v;
  }
  private pkg(name: string, line: number): Scope {
    let sc = this.pkgs.get(name);
    if (!sc) {
      const m = this.mods.get(name);
      if (!m?.pkg) throw new HdlError(`There is no package "${name}".`, line);
      sc = new Scope(name === '$unit' || !this.mods.has('$unit') ? null : this.pkg('$unit', 1), name + '.');
      this.pkgs.set(name, sc);
      this.items(m.items, sc, new Map());
    }
    return sc;
  }

  /* expressions: their own width and sign, then their value at the width that is needed */
  private lookup(x: X & { k: 'id' }, sc: Scope): Entry {
    const e = x.pkg ? this.pkg(x.pkg, x.line).names.get(x.name) : sc.find(x.name);
    if (!e) throw new HdlError(`"${x.name}" is not declared.`, x.line);
    return e;
  }
  /** A part of a signal (or of a constant) that has a type of its own. */
  private ref(x: X, sc: Scope): { p?: Place; e?: E; t: T; net?: boolean; port?: string } | null {
    switch (x.k) {
      case 'id': {
        const e = this.lookup(x, sc);
        if (e.k === 'sig') return { p: e.p, t: e.t, net: e.net, port: e.port };
        if (e.k === 'const') return { e: e.e, t: e.t };
        throw new HdlError(`"${x.name}" is not a value.`, x.line);
      }
      case 'field': {
        // A block's name, then something in it.
        if (x.a.k === 'id') { const e = sc.find(x.a.name); if (e?.k === 'scope') return this.ref({ k: 'id', name: x.name, line: x.line }, e.s); }
        const a = this.ref(x.a, sc);
        if (!a) return null;
        const f = a.t.k === 'struct' && a.t.fields.find((g) => g.name === x.name);
        if (!f) throw new HdlError(`There is no field "${x.name}" here.`, x.line);
        const w = widthOf(f.t);
        return { ...a, t: f.t, ...(a.p ? { p: within(a.p, f.at, w) } : { e: slice(a.e!, f.at, w) }) };
      }
      case 'index': {
        if (x.a.k === 'id') { const e = sc.find(`${x.a.name}[${this.quiet(x.i, sc)}]`); if (e?.k === 'scope') throw new HdlError(`"${x.a.name}" is a generate block.`, x.line); }
        const a = this.ref(x.a, sc);
        if (!a) return null;
        const [range, el] = this.elems(a.t, x);
        const i = this.position(x.i, sc, range, x.line, a.p?.s.name);
        const w = widthOf(el);
        return { ...a, t: el, ...(a.p ? { p: item(a.p, i, w) } : { e: slice(a.e!, typeof i === 'number' ? i * w : bin('mul', i, lit(w, 32)), w) }) };
      }
      case 'part': {
        const a = this.ref(x.a, sc);
        if (!a) return null;
        const [range, el] = this.elems(a.t, x), w = widthOf(el), down = range[0] >= range[1];
        let from: E | number, n: number;
        if (x.mode === ':') {
          const [l, r] = [Number(this.constant(x.l, sc)), Number(this.constant(x.r, sc))];
          if (l !== r && l > r !== down) throw new HdlError(`The range [${l}:${r}] runs the other way than the declaration [${range.join(':')}].`, x.line);
          n = Math.abs(l - r) + 1;
          from = down ? r - range[1] : range[1] - r;
          if (Math.max(l, r) > Math.max(...range) || Math.min(l, r) < Math.min(...range)) throw new HdlError(`[${l}:${r}] is outside of the declared range [${range.join(':')}].`, x.line);
        } else {
          n = Number(this.constant(x.r, sc));
          if (n < 1) throw new HdlError('The width of a part must be at least 1.', x.line);
          // The end of the part that is nearest to bit 0.
          const step = (x.mode === '+:') === down ? 0 : n - 1;
          const i = this.position(x.l, sc, range, 0);
          from = typeof i === 'number' ? i - step : step ? bin('sub', i, lit(step, 32)) : i;
        }
        const at = typeof from === 'number' ? from * w : bin('mul', from, lit(w, 32));
        const t: T = a.t.k === 'arr' ? { ...a.t, range: down ? [n - 1, 0] : [0, n - 1] } : bitsT(n);
        return { ...a, t, ...(a.p ? { p: within(a.p, at, n * w) } : { e: slice(a.e!, at, n * w) }) };
      }
      case 'call': case 'cast': case 'cat': return null;
      default: return null;
    }
  }
  private quiet(x: X, sc: Scope) { try { return this.constant(x, sc); } catch { return '?'; } }
  private elems(t: T, x: X): [[number, number], T] {
    if (t.k === 'arr') return [t.range, t.el];
    if (t.k === 'bits' && t.range) return [t.range, { k: 'bits', w: 1, signed: false }];
    if (t.k === 'struct') return [[t.w - 1, 0], { k: 'bits', w: 1, signed: false }];
    throw new HdlError('This is a single bit: it has no [ ].', x.line);
  }
  /** Where the element with an index is, counted from the lowest. */
  private position(x: X, sc: Scope, range: [number, number], line: number, name = ''): E | number {
    const { w, s } = this.info(x, sc), W = Math.max(w, 32);
    const i = this.ev(x, sc, W, s), down = range[0] >= range[1];
    if (isC(i)) {
      const n = Number(s ? toSigned(i.v, W) : i.v);
      if (line && (n > Math.max(...range) || n < Math.min(...range))) throw new HdlError(`Index ${n} is outside of the declared range [${range.join(':')}]${name ? ` of "${name}"` : ''}.`, line);
      return down ? n - range[1] : range[1] - n;
    }
    // (An index of few bits stays that narrow: no check for the end is needed then.)
    if (down && range[1] === 0) return w < 32 && !s ? this.ev(x, sc, w, s) : ext(i, 32);
    return down ? bin('sub', ext(i, 32), lit(range[1], 32)) : bin('sub', lit(range[1], 32), ext(i, 32));
  }

  private info(x: X, sc: Scope): { w: number; s: boolean } {
    switch (x.k) {
      case 'num': return { w: x.n.w, s: x.n.signed };
      case 'str': return { w: Math.max(8, x.s.length * 8), s: false };
      case 'id': case 'index': case 'part': case 'field': {
        const r = this.ref(x, sc);
        if (!r) { if (x.k === 'part') return { w: x.mode === ':' ? Number(this.constant(x.l, sc) - this.constant(x.r, sc)) + 1 : Number(this.constant(x.r, sc)), s: false }; if (x.k === 'index') return { w: 1, s: false }; throw new HdlError('This value has no fields.', x.line); }
        return { w: widthOf(r.t), s: r.t.signed };
      }
      case 'un': return ['+', '-', '~'].includes(x.op) ? this.info(x.a, sc) : { w: 1, s: false };
      case 'bin': {
        if (/^([=!]=|[<>]$|[<>]=|&&|\|\||->|<->)/.test(x.op)) return { w: 1, s: false };
        const a = this.info(x.a, sc);
        if (/^(<<|>>|\*\*)/.test(x.op)) return a;
        const b = this.info(x.b, sc);
        return { w: Math.max(a.w, b.w), s: a.s && b.s };
      }
      case 'cond': { const [a, b] = [this.info(x.a, sc), this.info(x.b, sc)]; return { w: Math.max(a.w, b.w), s: a.s && b.s }; }
      case 'cat': return { w: x.p.reduce((n, p) => n + this.info(p, sc).w, 0), s: false };
      case 'rep': return { w: Number(this.constant(x.n, sc)) * this.info(x.p, sc).w, s: false };
      case 'inside': return { w: 1, s: false };
      case 'call': {
        if (x.name === '$signed' || x.name === '$unsigned') return { w: this.info(this.arg(x), sc).w, s: x.name === '$signed' };
        if (x.name[0] === '$') return x.name === '$onehot' || x.name === '$onehot0' ? { w: 1, s: false } : { w: 32, s: true };
        const f = this.func(x, sc);
        if (!f.f.ret) throw new HdlError(`"${x.name}" gives no value.`, x.line);
        const t = this.type(f.f.ret, f.scope);
        return { w: widthOf(t), s: t.signed };
      }
      case 'cast': {
        if (x.to.k === 'type' && 'base' in x.to) {
          if (x.to.base === '$signed' || x.to.base === '$unsigned') return { w: this.info(x.a, sc).w, s: x.to.base === '$signed' };
          const t = this.type(x.to, sc);
          return { w: widthOf(t), s: t.signed };
        }
        const w = this.castWidth(x.to as X, sc);
        return typeof w === 'number' ? { w, s: this.info(x.a, sc).s } : { w: widthOf(w), s: w.signed };
      }
      case 'pattern': throw new HdlError("An '{…} needs a type: assign it to a signal, or write its type in front.", x.line);
      case 'type': throw new HdlError('A value is needed here, not a type.', x.line);
    }
  }
  private castWidth(x: X, sc: Scope): number | T {
    if (x.k === 'id') { const e = this.lookup(x, sc); if (e.k === 'type') return e.t; }
    const w = Number(this.constant(x, sc));
    if (w < 1 || w > 65536) throw new HdlError(`A value cannot have ${w} bits.`, x.line);
    return w;
  }
  private arg(x: X & { k: 'call' }): X { if (x.args.length !== 1) throw new HdlError(`${x.name} takes one argument.`, x.line); return x.args[0]; }
  private self(x: X, sc: Scope): E { const { w, s } = this.info(x, sc); return this.ev(x, sc, w, s); }
  private bool(x: X, sc: Scope): E { return truth(this.self(x, sc)); }

  /** The value of `x` in `w` bits; `s`: the whole expression it is in is signed. */
  private ev(x: X, sc: Scope, w: number, s: boolean): E {
    switch (x.k) {
      case 'num': {
        const n = x.n;
        if (n.fill) return { k: 'c', w, v: n.v ? mask(w) : 0n, ...(n.z && { z: mask(w) }), ...(n.x && { x: mask(w) }) };
        // An x or z at the front of a number without a size goes on.
        const more = !n.sized && w > n.w, top = 1n << BigInt(n.w - 1), high = mask(w) ^ mask(n.w);
        const e = ext({ k: 'c', w: n.w, v: n.v, ...(n.z && { z: n.z }), ...(n.x && { x: n.x }) }, w, s && n.signed) as E & { k: 'c' };
        return more && ((n.z | n.x) & top) ? { ...e, ...(n.z & top ? { z: n.z | high } : { x: n.x | high }) } : e;
      }
      case 'str': { let v = 0n; for (const c of x.s) v = (v << 8n) | BigInt(c.charCodeAt(0) & 255); return lit(v, w); }
      case 'id': case 'index': case 'part': case 'field': {
        const r = this.ref(x, sc);
        if (r) return ext(r.p ? read(r.p) : r.e!, w, s && r.t.signed);
        // A part of a call's or a concatenation's value.
        if (x.k === 'field' || x.k === 'id') throw new HdlError('This value has no fields.', x.line);
        const a = this.self(x.a, sc);
        if (x.k === 'index') return ext(slice(a, this.ev(x.i, sc, 32, false), 1), w);
        const n = this.info(x, sc).w;
        return ext(slice(a, x.mode === ':' ? Number(this.constant(x.r, sc)) : x.mode === '+:' ? this.ev(x.l, sc, 32, false) : bin('sub', this.ev(x.l, sc, 32, false), lit(n - 1, 32)), n), w);
      }
      case 'un': {
        switch (x.op) {
          case '+': return this.ev(x.a, sc, w, s);
          case '-': return un('neg', this.ev(x.a, sc, w, s));
          case '~': return un('not', this.ev(x.a, sc, w, s));
          case '!': return ext(un('not', this.bool(x.a, sc)), w);
        }
        const a = this.self(x.a, sc), op = x.op.replace('~', '').replace('^', 'x');
        const r = un(op === '&' ? 'redand' : op === '|' ? 'redor' : 'redxor', a);
        return ext(x.op.includes('~') ? un('not', r) : r, w);
      }
      case 'bin': return this.binary(x, sc, w, s);
      case 'cond': return mux(this.bool(x.c, sc), this.ev(x.a, sc, w, s), this.ev(x.b, sc, w, s));
      case 'cat': return ext(cat(x.p.map((p) => { if (p.k === 'num' && !p.n.sized) throw new HdlError(`Numbers inside { } need a width, for example ${p.n.fill ? "1'b" + p.n.v : `8'd${p.n.v}`}.`, p.line); return this.self(p, sc); })), w);
      case 'rep': {
        const n = Number(this.constant(x.n, sc));
        if (n < 0 || n > 65536) throw new HdlError(`A value cannot be repeated ${n} times.`, x.line);
        const p = this.ev(x.p, sc, this.info(x.p, sc).w, false);
        return ext(cat([lit(0, 0), ...Array.from({ length: n }, () => p)]), w);
      }
      case 'inside': return ext(this.among(x.a, x.set, sc, true), w);
      case 'call': return ext(this.call(x, sc), w, s && this.info(x, sc).s);
      case 'cast': {
        const me = this.info(x, sc);
        if (x.a.k === 'pattern') { const t = x.to.k === 'type' && 'base' in x.to ? this.type(x.to, sc) : this.castWidth(x.to as X, sc); if (typeof t !== 'number') return ext(this.typed(x.a, t, sc), w); }
        const a = this.info(x.a, sc), wide = Math.max(a.w, me.w);
        return ext(ext(this.ev(x.a, sc, wide, a.s), me.w), w, s && me.s);
      }
      default: return (this.info(x, sc), lit(0, w));
    }
  }
  private binary(x: X & { k: 'bin' }, sc: Scope, w: number, s: boolean): E {
    const op = x.op;
    if (op === '&&' || op === '||') return ext(bin(op === '&&' ? 'and' : 'or', this.bool(x.a, sc), this.bool(x.b, sc)), w);
    if (op === '->') return ext(bin('or', un('not', this.bool(x.a, sc)), this.bool(x.b, sc)), w);
    if (op === '<->') return ext(bin('eq', this.bool(x.a, sc), this.bool(x.b, sc)), w);
    if (/^([=!]=|[<>]$|[<>]=)/.test(op)) {
      const [a, b] = [this.info(x.a, sc), this.info(x.b, sc)], W = Math.max(a.w, b.w), sg = a.s && b.s;
      const [p, q] = [this.ev(x.a, sc, W, sg), this.ev(x.b, sc, W, sg)];
      if (op === '==?' || op === '!=?') { const m = this.match(p, q, true); return ext(op === '==?' ? m : un('not', m), w); }
      const lt = sg ? 'lts' : 'ltu', le = sg ? 'les' : 'leu';
      return ext(op === '==' || op === '===' ? bin('eq', p, q) : op[0] === '!' ? bin('ne', p, q) : op === '<' ? bin(lt, p, q) : op === '<=' ? bin(le, p, q) : op === '>' ? bin(lt, q, p) : bin(le, q, p), w);
    }
    const a = this.ev(x.a, sc, w, s);
    if (op === '**') {
      const n = this.self(x.b, sc);
      if (isC(n) && isC(a)) return lit(a.v ** n.v, w);
      if (isC(a) && a.v === 2n) return bin('shl', lit(1, w), n);
      if (isC(n) && n.v <= 64n) { let r = lit(1, w); for (let k = 0n; k < n.v; k++) r = bin('mul', r, a); return r; }
      throw new HdlError('"**" needs a constant exponent.', x.line);
    }
    if (/^(<<|>>)/.test(op)) {
      const n = this.self(x.b, sc);
      return bin(op[0] === '<' ? 'shl' : op === '>>>' && s ? 'sra' : 'shr', a, n);
    }
    const b = this.ev(x.b, sc, w, s);
    switch (op) {
      case '+': return bin('add', a, b);
      case '-': return bin('sub', a, b);
      case '*': return bin('mul', a, b);
      case '/': case '%':
        if (isC(b) && b.v === 0n) throw new HdlError('Division by zero.', x.line);
        return bin(op === '/' ? (s ? 'divs' : 'divu') : s ? 'rems' : 'modu', a, b);
      case '&': return bin('and', a, b);
      case '|': return bin('or', a, b);
      case '^': return bin('xor', a, b);
      case '~^': case '^~': return un('not', bin('xor', a, b));
    }
    throw new HdlError(`The operator "${op}" is not supported.`, x.line);
  }
  /** `a` equals `b` where `b` is not z (`x`: nor x). */
  private match(a: E, b: E, x: boolean): E {
    if (!isC(b)) return bin('eq', a, b);
    const free = (b.z ?? 0n) | (x ? b.x ?? 0n : 0n);
    if (!free) return bin('eq', a, b);
    const care = mask(a.w) & ~free;
    return bin('eq', bin('and', a, lit(care, a.w)), lit(b.v & care, a.w));
  }
  private among(ax: X, set: (X | [X, X])[], sc: Scope, x: boolean, wild = true): E {
    let r: E = lit(0, 1);
    for (const o of set) {
      const all = Array.isArray(o) ? o : [o];
      const infos = [ax, ...all].map((e) => this.info(e, sc)), W = Math.max(...infos.map((i) => i.w)), sg = infos.every((i) => i.s);
      const a = this.ev(ax, sc, W, sg), v = all.map((e) => this.ev(e, sc, W, sg));
      r = bin('or', r, Array.isArray(o) ? bin('and', bin(sg ? 'les' : 'leu', v[0], a), bin(sg ? 'les' : 'leu', a, v[1])) : wild ? this.match(a, v[0], x) : bin('eq', a, v[0]));
    }
    return r;
  }
  /** The value of `x` for something of type `t` ('{…} patterns, enums, plain values). */
  private typed(x: X, t: T, sc: Scope): E {
    const w = widthOf(t);
    if (x.k === 'cast' && x.a.k === 'pattern') return ext(this.self(x, sc), w);
    if (x.k !== 'pattern') {
      const { w: own, s } = this.info(x, sc), W = Math.max(w, own);
      return ext(this.ev(x, sc, W, s), w);
    }
    const parts = t.k === 'struct' ? t.fields.map((f) => ({ key: f.name, t: f.t })) : t.k === 'arr' ? Array.from({ length: count(t.range) }, (_, k) => ({ key: String(t.range[0] < t.range[1] ? t.range[0] + k : t.range[0] - k), t: t.el })) : null;
    if (!parts) throw new HdlError("'{…} is for arrays and structs: use { } for bits.", x.line);
    const list = x.rep ? Array.from({ length: Number(this.constant(x.rep, sc)) }, () => x.items).flat() : x.items;
    const other = list.find((i) => i.key === 'default');
    const named = list.some((i) => i.key && i.key !== 'default');
    if (!other && list.length !== parts.length) throw new HdlError(`This '{…} has ${list.length} values, ${parts.length} are needed.`, x.line);
    const same = other && list.length === 1 ? parts.map((p, k) => (k && t.k === 'arr' ? null : this.typed(other.v, p.t, sc))) : null;
    if (same) return cat(same.map((e) => e ?? same[0]!));
    return cat(parts.map((p, k) => {
      const at = named ? list.find((i) => i.key && i.key !== 'default' && (t.k === 'struct' ? i.key.k === 'id' && i.key.name === p.key : String(this.constant(i.key, sc)) === p.key)) : list[k]?.key ? undefined : list[k];
      const v = at ?? other;
      if (!v) throw new HdlError(`This '{…} has no value for "${p.key}".`, x.line);
      return this.typed(v.v, p.t, sc);
    }));
  }

  /* functions */
  private func(x: X & { k: 'call' }, sc: Scope): Entry & { k: 'fn' } {
    const e = x.pkg ? this.pkg(x.pkg, x.line).names.get(x.name) : sc.find(x.name);
    if (e?.k !== 'fn') throw new HdlError(e ? `"${x.name}" is not a function.` : `There is no function "${x.name}".`, x.line);
    return e;
  }
  private call(x: X & { k: 'call' }, sc: Scope): E {
    if (x.name[0] === '$') {
      const type = (a: X): T => (a.k === 'type' ? this.type(a.t, sc) : a.k === 'id' && this.lookup(a, sc).k === 'type' ? (this.lookup(a, sc) as { t: T }).t : this.ref(a, sc)?.t ?? bitsT(this.info(a, sc).w));
      switch (x.name) {
        case '$signed': case '$unsigned': return this.self(this.arg(x), sc);
        case '$clog2': {
          const n = this.constant(this.arg(x), sc);
          return lit(n <= 1n ? 0 : (n - 1n).toString(2).length, 32);
        }
        case '$bits': return lit(widthOf(type(this.arg(x))), 32);
        case '$size': case '$high': case '$low': case '$left': case '$right': {
          const t = type(x.args[0]), r = t.k === 'arr' ? t.range : ([widthOf(t) - 1, 0] as [number, number]);
          return lit({ $size: count(r), $high: Math.max(...r), $low: Math.min(...r), $left: r[0], $right: r[1] }[x.name]!, 32);
        }
        case '$countones': case '$onehot': case '$onehot0': {
          const a = this.self(this.arg(x), sc);
          let n: E = lit(0, 32);
          for (let k = 0; k < a.w; k++) n = bin('add', n, ext(slice(a, k, 1), 32));
          return x.name === '$countones' ? n : bin(x.name === '$onehot' ? 'eq' : 'leu', n, lit(1, 32));
        }
        case '$random': case '$urandom': case '$urandom_range': case '$time': case '$realtime': case '$stime':
          throw new HdlError(`${x.name} exists only in simulators, not on the chip.`, x.line);
      }
      throw new HdlError(`${x.name} is not supported.`, x.line);
    }
    const { f, scope } = this.func(x, sc);
    if (f.args.some((a) => a.dir !== 'input')) throw new HdlError(`The function "${x.name}" has outputs: such functions are not supported in expressions.`, x.line);
    if (x.args.length !== f.args.length) throw new HdlError(`"${x.name}" takes ${f.args.length} arguments, not ${x.args.length}.`, x.line);
    let fn = scope.fns.get(f);
    if (!fn) {
      const ret = this.type(f.ret!, scope);
      const inner = new Scope(scope, f.name + '.');
      const from = this.net.sigs.length;
      const args = f.args.map((a) => { const t = this.type(a.t, scope, a.dims), p = this.sig(a.name, t, a.line, true); inner.names.set(a.name, { k: 'sig', p, t }); return p.s; });
      fn = { id: this.id++, name: f.name, w: widthOf(ret), args, locals: [], body: [], done: false };
      scope.fns.set(f, fn);
      const out = this.sig(f.name, ret, f.line, true);
      inner.names.set(f.name, { k: 'sig', p: out, t: ret });
      const c: Ctx = { sc: inner, kind: 'fn', fn, ret: { label: 0, place: out, t: ret }, loops: [], local: true };
      const start = this.locals(f.decls, c);
      fn.body = [...start, ...f.body.flatMap((s) => this.stmt(s, c)), { k: 'return', e: read(out) }];
      fn.locals = this.net.sigs.slice(from).filter((s) => s.local);
      fn.done = true;
    }
    const e: E = { k: 'call', w: fn.w, f: fn, args: f.args.map((a, k) => this.typed(x.args[k], this.type(a.t, scope, a.dims), sc)) };
    return fold(e);
  }
  /** Declarations inside a block; returns the statements that start them. */
  private locals(items: Item[], c: Ctx): S[] {
    const out: S[] = [];
    for (const d of items) {
      if (d.k === 'var') {
        const t = this.type(d.t, c.sc, d.dims), p = this.sig(c.sc.path + d.name, t, d.line, c.local);
        c.sc.names.set(d.name, { k: 'sig', p, t });
        if (d.init) out.push(...put(p, this.typed(d.init, t, c.sc), false, d.line));
      } else this.items([d], c.sc, new Map());
    }
    return out;
  }

  /* statements */
  private targets(x: X, sc: Scope, c: Ctx | null): { p: Place; t: T }[] {
    if (x.k === 'cat') return x.p.flatMap((p) => this.targets(p, sc, c));
    const r = this.ref(x, sc);
    if (!r?.p) throw new HdlError(x.k === 'id' && r ? `"${x.name}" is a constant.` : 'This cannot be assigned to.', x.line);
    const name = r.p.s.name;
    if (r.port === 'input') throw new HdlError(`"${name}" is an input: the module cannot set it.`, x.line);
    if (c && r.net && c.kind !== 'init') throw new HdlError(`"${name}" is a wire, so only "assign" can set it. Declare it as "logic" to set it in an "always" block.`, x.line);
    return [{ p: r.p, t: r.t }];
  }
  private assign(to: X, e: (t: T | null, w: number) => E, later: boolean, sc: Scope, c: Ctx | null, line: number): S[] {
    const list = this.targets(to, sc, c);
    if (list.length === 1) return put(list[0].p, e(list[0].t, list[0].p.w), later, line);
    const w = list.reduce((n, l) => n + l.p.w, 0);
    let v = e(null, w), low = w;
    const out: S[] = [];
    // The right side is worked out before the first part changes.
    let used = false;
    reads(v, (s) => (used ||= list.some((l) => l.p.s === s)));
    if (!later && used) { const t = this.sig('$t', bitsT(w), line, c?.local); out.push(...put(t, v, false, line)); v = read(t); }
    for (const l of list) { low -= l.p.w; out.push(...put(l.p, slice(v, low, l.p.w), later, line)); }
    return out;
  }
  private value(x: X, t: T | null, w: number, sc: Scope): E {
    if (t) return this.typed(x, t, sc);
    const { w: own, s } = this.info(x, sc);
    return ext(this.ev(x, sc, Math.max(w, own), s), w);
  }

  private stmt(x: St, c: Ctx): S[] {
    const sc = c.sc;
    switch (x.k) {
      case 'null': return [];
      case 'block': {
        if (!x.decls.length) return x.body.flatMap((s) => this.stmt(s, c));
        const inner: Ctx = { ...c, sc: new Scope(sc, sc.path + (x.name ? x.name + '.' : '')) };
        return [...this.locals(x.decls, inner), ...x.body.flatMap((s) => this.stmt(s, inner))];
      }
      case 'if': {
        const e = this.bool(x.c, sc);
        if (isC(e)) return e.v ? this.stmt(x.a, c) : x.b ? this.stmt(x.b, c) : [];
        return [{ k: 'if', c: e, a: this.stmt(x.a, c), b: x.b ? this.stmt(x.b, c) : [] }];
      }
      case 'case': return this.cases(x, c);
      case 'for': {
        const inner: Ctx = { ...c, sc: new Scope(sc, sc.path) };
        const out = x.init.flatMap((d) => (d.k === 'var' ? this.locals([d], inner) : this.stmt(d as St, inner)));
        const label = this.id++;
        inner.loops = [...c.loops, label];
        out.push({ k: 'loop', c: this.bool(x.c, inner.sc), step: x.step.flatMap((s) => this.stmt(s, inner)), body: this.stmt(x.body, inner), label });
        return out;
      }
      case 'while': {
        const label = this.id++, inner = { ...c, loops: [...c.loops, label] };
        const body = this.stmt(x.body, inner), e = this.bool(x.c, sc);
        if (!x.first) return [{ k: 'loop', c: e, step: [], body, label }];
        return [{ k: 'loop', c: lit(1, 1), step: [{ k: 'if', c: e, a: [], b: [{ k: 'leave', label }] }], body, label }];
      }
      case 'repeat': {
        const label = this.id++, n = this.sig('$n', INT, x.line, c.local);
        return [...put(n, ext(this.self(x.n, sc), 32), false, x.line), { k: 'loop', c: bin('ne', read(n), lit(0, 32)), step: put(n, bin('sub', read(n), lit(1, 32)), false, x.line), body: this.stmt(x.body, { ...c, loops: [...c.loops, label] }), label }];
      }
      case 'break': case 'continue': {
        const label = c.loops[c.loops.length - 1];
        if (!label) throw new HdlError(`"${x.k}" is only for loops.`, x.line);
        return [{ k: x.k === 'break' ? 'leave' : 'again', label }];
      }
      case 'return': {
        if (!c.ret) throw new HdlError('"return" is only for functions and tasks.', x.line);
        if (c.ret.label) return [{ k: 'leave', label: c.ret.label }];
        return [{ k: 'return', e: x.e ? this.typed(x.e, c.ret.t!, sc) : read(c.ret.place!) }];
      }
      case 'set': {
        const later = x.op === '<=' && c.kind !== 'init';
        if (x.op === '<=' && c.kind === 'fn') throw new HdlError('Use "=" in a function, not "<=".', x.line);
        if (x.op === '<=' && c.kind === 'comb') this.note('warning', x.line, 'In combinational logic use "=" instead of "<=".');
        const e: X = x.op === '=' || x.op === '<=' ? x.e : { k: 'bin', op: x.op, a: x.to, b: x.e, line: x.line };
        return this.assign(x.to, (t, w) => this.value(e, t, w, sc), later, sc, c, x.line);
      }
      case 'call': {
        const e = x.e as X & { k: 'call' };
        if (e.name[0] === '$') {
          if (/^\$(display|write|monitor|strobe|error|warning|info|fatal|finish|stop|dumpfile|dumpvars|timeformat|display[bh])$/.test(e.name)) return this.note('warning', x.line, `${e.name} does nothing on the chip.`), [];
          throw new HdlError(e.name.startsWith('$readmem') ? `${e.name} is not supported: there are no files here. Give the memory its values in an "initial" block or a function.` : `${e.name} is not supported.`, x.line);
        }
        return this.task(e, c);
      }
    }
  }
  /** A task (or a function called for its effect): its statements in place, on copies of its arguments. */
  private task(x: X & { k: 'call' }, c: Ctx): S[] {
    const { f, scope } = this.func(x, c.sc);
    if (x.args.length !== f.args.length) throw new HdlError(`"${x.name}" takes ${f.args.length} arguments, not ${x.args.length}.`, x.line);
    if (++this.depth > 50) throw new HdlError(`"${x.name}" calls itself.`, x.line);
    const inner = new Scope(scope, f.name + '.'), label = this.id++, before: S[] = [], after: S[] = [];
    f.args.forEach((a, k) => {
      const t = this.type(a.t, scope, a.dims), p = this.sig(`${f.name}.${a.name}`, t, a.line, c.local);
      inner.names.set(a.name, { k: 'sig', p, t });
      if (a.dir !== 'output') before.push(...put(p, this.typed(x.args[k], t, c.sc), false, x.line));
      if (a.dir !== 'input') after.push(...this.assign(x.args[k], (_, w) => ext(read(p), w, t.signed), false, c.sc, c, x.line));
    });
    const ctx: Ctx = { ...c, sc: inner, ret: { label }, loops: [] };
    if (f.ret) { const t = this.type(f.ret, scope); inner.names.set(f.name, { k: 'sig', p: this.sig(f.name, t, f.line, c.local), t }); }
    const body = [...this.locals(f.decls, ctx), ...f.body.flatMap((s) => this.stmt(s, ctx))];
    this.depth--;
    return [...before, { k: 'block', body, label }, ...after];
  }
  private cases(x: St & { k: 'case' }, c: Ctx): S[] {
    const sc = c.sc, wild = x.mode !== 'case';
    const all = [x.e, ...x.items.flatMap((i) => i.on ?? []).flat()] as X[];
    const infos = all.map((e) => this.info(e, sc)), W = Math.max(...infos.map((i) => i.w)), s = infos.every((i) => i.s);
    const e = this.ev(x.e, sc, W, s);
    const other = x.items.find((i) => !i.on);
    if (x.items.filter((i) => !i.on).length > 1) throw new HdlError('This "case" has more than one "default".', x.line);
    const rest = other ? this.stmt(other.do, c) : [];
    // All plain constants: a table. Otherwise one test after another.
    const arms = x.items.filter((i) => i.on).map((i) => ({ i, on: i.on!.map((o) => (Array.isArray(o) ? null : this.ev(o, sc, W, s))) }));
    if (arms.every((a) => a.on.every((o) => o && isC(o) && !(wild && (o.z || o.x))))) {
      const seen = new Set<bigint>();
      const list = arms.map((a) => ({ on: (a.on as (E & { k: 'c' })[]).map((o) => o.v).filter((v) => !seen.has(v) && seen.add(v)), do: this.stmt(a.i.do, c) })).filter((a) => a.on.length);
      if (isC(e)) return list.find((a) => a.on.includes(e.v))?.do ?? rest;
      return [{ k: 'case', e, arms: list, other: rest }];
    }
    return arms.reduceRight<S[]>((r, a) => [{ k: 'if', c: this.among(x.e, a.i.on!, sc, x.mode !== 'casez', wild), a: this.stmt(a.i.do, c), b: r }], rest);
  }

  /* modules */
  private proc(p: Omit<Proc, 'name'>, name: string) { this.net.procs.push({ ...p, name }); }
  private comb(body: S[], line: number, name: string, self = true) { this.proc({ kind: 'comb', on: [], body, self, line }, name); }

  /** Builds the items of a module, package or generate block in a scope. `given`: parameters set from outside. */
  items(items: Item[], sc: Scope, given: Map<string, X | { e: E; t: { w: number; s: boolean } }>, ports?: Map<string, PortX>) {
    const later: (() => void)[] = [];
    // Functions can be used before they are written.
    for (const i of items) if (i.k === 'fn') sc.names.set(i.name, { k: 'fn', f: i, scope: sc });
    const declare = (name: string, e: Entry, line: number) => {
      const old = sc.names.get(name);
      if (old) throw new HdlError(`"${name}" is declared twice.`, line);
      sc.names.set(name, e);
    };
    for (const i of items) {
      switch (i.k) {
        case 'import': {
          const from = this.pkg(i.pkg, i.line);
          if (i.name === '*') from.names.forEach((e, n) => sc.names.has(n) || sc.names.set(n, e));
          else { const e = from.names.get(i.name); if (!e) throw new HdlError(`The package "${i.pkg}" has no "${i.name}".`, i.line); sc.names.set(i.name, e); }
          break;
        }
        case 'param': {
          const set = i.local ? undefined : given.get(i.name);
          if (!set && !i.e) throw new HdlError(`The parameter "${i.name}" has no value.`, i.line);
          let t: T, e: E;
          if (i.t && (i.t.dims.length || i.t.base !== 'logic' || i.dims.length || i.t.signed !== undefined)) {
            t = this.type(i.t, sc, i.dims);
            e = set && 'e' in set && 't' in set && 'w' in (set.t as object) ? ext(set.e as E, widthOf(t), (set as { t: { s: boolean } }).t.s) : this.typed(i.e!, t, sc);
          } else {
            const src = set as { e: E; t: { w: number; s: boolean } } | undefined;
            const n = src ? src.t : this.info(i.e!, sc);
            t = bitsT(n.w, n.s);
            e = src ? src.e : this.ev(i.e!, sc, n.w, n.s);
          }
          if (!isC(e)) throw new HdlError(`The value of the parameter "${i.name}" is not a constant.`, i.line);
          if (widthOf(t) > 64 && t.k === 'arr' && !t.packed) {
            // A table: kept as a memory that never changes.
            const p = this.sig(sc.path + i.name, t, i.line);
            Object.assign(p.s, { init: e.v, fixed: true });
            declare(i.name, { k: 'sig', p, t, port: 'input' }, i.line);
          } else declare(i.name, { k: 'const', e, t }, i.line);
          break;
        }
        case 'typedef': declare(i.name, { k: 'type', t: this.type(i.t, sc, i.dims) }, i.line); break;
        case 'port': {
          if (!ports) break;
          ports.set(i.p.name, i.p);
          const t = this.type(i.p.t, sc, i.p.dims);
          const old = sc.names.get(i.p.name);
          if (old?.k === 'sig') { old.port = i.p.dir; break; }
          sc.names.set(i.p.name, { k: 'sig', p: this.sig(sc.path + i.p.name, t, i.p.line), t, port: i.p.dir });
          break;
        }
        case 'var': {
          const old = sc.names.get(i.name);
          const t = this.type(i.t, sc, i.dims);
          // `output reg q` written apart: `output q; reg q;`
          if (old?.k === 'sig' && old.port && ports?.has(i.name)) { if (widthOf(old.t) !== widthOf(t)) throw new HdlError(`"${i.name}" is declared twice, with different widths.`, i.line); break; }
          const p = this.sig(sc.path + i.name, t, i.line);
          declare(i.name, { k: 'sig', p, t, net: i.net }, i.line);
          if (i.init) {
            const init = i.init;
            if (i.net) later.push(() => this.comb(put(p, this.typed(init, t, sc), false, i.line), i.line, i.name));
            else {
              const e = this.typed(init, t, sc);
              if (isC(e)) p.s.init = e.v;
              else later.push(() => this.proc({ kind: 'init', on: [], body: put(p, e, false, i.line), line: i.line }, i.name));
            }
          }
          break;
        }
        case 'fn': case 'genvar': break;
        case 'assign': later.push(() => {
          const to = this.targets(i.to, sc, null);
          this.comb(this.assign(i.to, (t, w) => this.value(i.e, t, w, sc), false, sc, null, i.line), i.line, to.map((x) => x.p.s.name).join(', '));
        }); break;
        case 'always': later.push(() => this.always(i, sc)); break;
        case 'initial': later.push(() => {
          const from = this.net.sigs.length;
          this.proc({ kind: 'init', on: [], body: this.stmt(i.body, { sc, kind: 'init', loops: [], local: false }), line: i.line, own: this.net.sigs.slice(from) }, 'initial');
        }); break;
        case 'inst': later.push(() => this.instance(i, sc)); break;
        case 'genfor': {
          const loop = new Scope(sc, sc.path);
          const v = lit(this.constant(i.init, sc), 32);
          const run = () => {
            let now: E = v;
            for (let n = 0; ; n++) {
              if (n > 4096) throw new HdlError('This generate loop does not end.', i.line);
              loop.names.set(i.v, { k: 'const', e: now, t: INT });
              if (!this.constant(i.c, loop)) break;
              const at = toSigned((now as { v: bigint }).v, 32);
              const one = new Scope(sc, `${sc.path}${i.name ?? 'genblk'}[${at}].`);
              one.names.set(i.v, { k: 'const', e: now, t: INT });
              this.items(i.body, one, new Map());
              const st = i.step as St & { k: 'set' };
              if (st.k !== 'set') throw new HdlError('The step of this generate loop is not clear.', i.line);
              now = lit(this.constant(st.op === '=' ? st.e : { k: 'bin', op: st.op, a: st.to, b: st.e, line: i.line }, loop), 32);
            }
          };
          later.push(run);
          break;
        }
        case 'genif': { const body = this.constant(i.c, sc) ? i.a : i.b; if (body.length) this.part(body, sc, later, ports); break; }
        case 'gencase': {
          const v = this.constant(i.e, sc);
          const hit = i.items.find((o) => o.on?.some((e) => this.constant(e, sc) === v)) ?? i.items.find((o) => !o.on);
          if (hit) this.part(hit.do, sc, later, ports);
          break;
        }
        case 'genblock': {
          const inner = new Scope(sc, `${sc.path}${i.name ? i.name + '.' : ''}`);
          if (i.name) sc.names.set(i.name, { k: 'scope', s: inner });
          later.push(() => this.items(i.body, inner, new Map()));
        }
      }
    }
    later.forEach((f) => f());
  }
  /** The chosen branch of a generate `if`: a scope of its own. */
  private part(body: Item[], sc: Scope, later: (() => void)[], _ports?: unknown) { later.push(() => this.items(body, new Scope(sc, sc.path), new Map())); }

  private always(i: Item & { k: 'always' }, sc: Scope) {
    const edges = i.on?.filter((o) => o.edge !== 'any') ?? [];
    if (edges.length && edges.length !== i.on!.length) throw new HdlError('Clock edges and plain signals cannot be mixed in one @( … ).', i.line);
    if (i.mode === 'always_ff' && !edges.length) throw new HdlError('"always_ff" needs a clock edge: @(posedge clk).', i.line);
    const from = this.net.sigs.length;
    const body = this.stmt(i.body, { sc, kind: edges.length ? 'ff' : 'comb', loops: [], local: false });
    const own = this.net.sigs.slice(from);
    if (!edges.length) return this.proc({ kind: 'comb', on: [], body, line: i.line, own }, i.mode);
    const on = edges.map(({ e, edge }): Edge => {
      const v = this.bool(e, sc);
      if (v.k === 'ref') return { s: v.s, edge: edge as 'pos' };
      // A clock that is part of a bus or an expression gets a wire of its own.
      const p = this.sig('$clk', bitsT(1), i.line);
      this.comb(put(p, v, false, i.line), i.line, '$clk');
      return { s: p.s, edge: edge as 'pos' };
    });
    this.proc({ kind: 'edge', on, body, line: i.line, own }, i.mode);
  }

  private instance(i: Item & { k: 'inst' }, sc: Scope) {
    const m = this.mods.get(i.of);
    if (!m || m.pkg) throw new HdlError(`There is no module "${i.of}" in this program.`, i.line);
    if (this.busy.has(i.of) && ++this.depth > 200) throw new HdlError(`The module "${i.of}" contains itself without end.`, i.line);
    const names = m.items.filter((x) => x.k === 'param' && !x.local).map((x) => (x as { name: string }).name);
    const given = new Map<string, { e: E; t: { w: number; s: boolean } }>();
    i.params.forEach((p, k) => {
      const name = p.name ?? names[k];
      if (!name || !names.includes(name)) throw new HdlError(`The module "${i.of}" has no parameter ${p.name ? `"${p.name}"` : `number ${k + 1}`}.`, p.line);
      if (p.e) { const t = this.info(p.e, sc); given.set(name, { e: this.ev(p.e, sc, t.w, t.s), t }); }
    });
    const { ports, scope } = this.module(m, given, `${sc.path}${i.name}.`, (name, dir) => {
      // A two-way port is the same wire as the one outside.
      if (dir !== 'inout') return null;
      const at = i.ports.findIndex((p) => p.name === name), c = at >= 0 ? i.ports[at] : i.ports.some((p) => p.name || p.all) ? (i.ports.some((p) => p.all) ? ({ e: { k: 'id', name, line: i.line } } as Conn) : undefined) : i.ports[m.ports.indexOf(name)];
      if (!c?.e) return null;
      const r = this.ref(c.e, sc);
      if (!r?.p) throw new HdlError(`The two-way port "${name}" needs a signal.`, i.line);
      return r.p;
    });
    const order = m.ports.length ? m.ports : [...ports.keys()];
    const conns = new Map<string, Conn>();
    const seenAll = i.ports.some((p) => p.all);
    i.ports.forEach((p, k) => {
      if (p.all) return;
      const name = p.name ?? order[k];
      if (!name || !ports.has(name)) throw new HdlError(`The module "${i.of}" has no port ${p.name ? `"${p.name}"` : `number ${k + 1}`}.`, p.line);
      if (conns.has(name)) throw new HdlError(`The port "${name}" is connected twice.`, p.line);
      conns.set(name, p);
    });
    for (const [name, p] of ports) {
      const inner = scope.names.get(name) as Entry & { k: 'sig' };
      const c = conns.get(name) ?? (seenAll && sc.find(name) ? { e: { k: 'id', name, line: i.line } as X, line: i.line } : undefined);
      if (!c?.e) { if (p.dir === 'input') this.note('warning', i.line, `The input "${name}" of "${i.name}" is not connected: it reads 0.`); continue; }
      const wIn = widthOf(inner.t);
      const w = c.e.k === 'num' && !c.e.n.sized ? wIn : this.info(c.e, sc).w;
      if (w !== wIn && c.e.k !== 'num') this.note('warning', c.line, `The port "${name}" of "${i.name}" has ${wIn} bits, what is connected to it has ${w}.`);
      if (p.dir === 'input') this.comb(put(inner.p, this.typed(c.e, inner.t, sc), false, c.line), c.line, `${i.name}.${name}`);
      else if (p.dir === 'output') this.comb(this.assign(c.e, (_, n) => ext(read(inner.p), n, inner.t.signed), false, sc, null, c.line), c.line, `${i.name}.${name}`);
    }
  }
  module(m: Mod, given: Map<string, { e: E; t: { w: number; s: boolean } }>, path: string, alias?: (name: string, dir: string) => Place | null) {
    const scope = new Scope(this.mods.has('$unit') ? this.pkg('$unit', 1) : null, path);
    const ports = new Map<string, PortX>();
    // Two-way ports are declared first, on the outer wire.
    for (const i of m.items) if (i.k === 'port' && i.p.dir === 'inout' && alias) {
      const p = alias(i.p.name, 'inout');
      if (p) scope.names.set(i.p.name, { k: 'sig', p, t: bitsT(p.w), port: 'inout' });
    }
    const outer = this.busy.has(m.name);
    this.busy.add(m.name);
    this.items(m.items, scope, given, ports);
    if (!outer) this.busy.delete(m.name);
    for (const n of m.ports) if (!ports.has(n)) throw new HdlError(`The port "${n}" has no direction: write input or output.`, m.line);
    return { ports, scope };
  }
  top(m: Mod) {
    this.net.top = m.name;
    const { ports, scope } = this.module(m, new Map(), '');
    for (const [name, p] of ports) {
      const e = scope.names.get(name) as Entry & { k: 'sig' };
      if (e.p.s.n) throw new HdlError(`The port "${name}" of the top module cannot be an array of words.`, p.line);
      const w = widthOf(e.t);
      this.net.ports.push({ name, dir: p.dir === 'input' ? 'in' : p.dir === 'output' ? 'out' : 'inout', w, s: e.p.s, line: p.line, ...((e.t.k !== 'bits' || e.t.range) && { range: e.t.k === 'bits' ? e.t.range : [w - 1, 0] }) } as Port);
    }
    return this.net;
  }
}

/** Builds the design of a SystemVerilog program: the module that no other one uses is its top. */
export function readVerilog(src: string): Netlist {
  const mods = new Parser(lex(src)).file();
  const real = mods.filter((m) => !m.pkg);
  if (!real.length) throw new HdlError('There is no module in this program.', 1);
  const seen = new Set<string>();
  for (const m of mods) { if (seen.has(m.name)) throw new HdlError(`The module "${m.name}" is there twice.`, m.line); seen.add(m.name); }
  const used = new Set<string>();
  const look = (items: Item[]) => items.forEach((i) => {
    if (i.k === 'inst') used.add(i.of);
    else if (i.k === 'genfor' || i.k === 'genblock') look(i.body);
    else if (i.k === 'genif') (look(i.a), look(i.b));
    else if (i.k === 'gencase') i.items.forEach((o) => look(o.do));
  });
  real.forEach((m) => look(m.items));
  const tops = real.filter((m) => !used.has(m.name));
  if (!tops.length) throw new HdlError('Every module is used by another one: there is no top module.', 1);
  // Of several, one called "top", else the last (the others are left over).
  const top = tops.find((m) => /^top/i.test(m.name)) ?? tops[tops.length - 1];
  const b = new Builder(mods);
  const net = b.top(top);
  if (tops.length > 1) net.notes.push({ kind: 'warning', line: top.line, text: `Several modules are not used by another one; "${top.name}" is taken as the top.` });
  return net;
}
