// Debug information of a compiled sketch: reads the ELF file of avr-ld and the DWARF 2 tables that GCC put in it. Which
// line an address belongs to, the functions, where a variable lives at an address, and how to walk up the calls.

type Sec = { at: number; size: number };
type Attr = number | string | Uint8Array | undefined;
/** An entry of .debug_info. */
export type Die = { at: number; tag: number; attrs: Map<number, Attr>; kids: Die[] };
export type Row = { addr: number; line: number; stmt: boolean };
/** The CPU as far as a frame needs it: registers r0–r31, SP, and the data memory. */
export type Regs = { r: (number | undefined)[]; sp: number; pc: number };
export type Memory = (at: number, n: number) => Uint8Array;

const TAG = { array: 1, enum: 4, param: 5, block: 0x0b, member: 0x0d, pointer: 0x0f, reference: 0x10, unit: 0x11, structure: 0x13, typedef: 0x16, union: 0x17, subrange: 0x21, base: 0x24, const: 0x26, enumerator: 0x28, inlined: 0x1d, func: 0x2e, variable: 0x34, volatile: 0x35, class: 2, rvalue: 0x42 };
const AT = { location: 2, name: 3, size: 0x0b, low: 0x11, high: 0x12, constant: 0x1c, upper: 0x2f, origin: 0x31, count: 0x37, memberAt: 0x38, file: 0x3a, line: 0x3b, encoding: 0x3e, frame: 0x40, spec: 0x47, type: 0x49, entry: 0x52, ranges: 0x55, callFile: 0x58, callLine: 0x59, stmts: 0x10, artificial: 0x34, declaration: 0x3c };
/** Data addresses in the ELF file have this added. */
const DATA = 0x800000;
const SP = 32, RETURN = 36;

/** Reads numbers one after another. */
class Reader {
  constructor(private v: DataView, public at: number) {}
  u8() { return this.v.getUint8(this.at++); }
  i8() { return this.v.getInt8(this.at++); }
  u16() { return (this.at += 2, this.v.getUint16(this.at - 2, true)); }
  u32() { return (this.at += 4, this.v.getUint32(this.at - 4, true)); }
  uleb() {
    for (let out = 0, k = 1; ; k *= 128) {
      const b = this.u8();
      out += (b & 127) * k;
      if (b < 128) return out;
    }
  }
  sleb() {
    for (let out = 0, k = 1; ; k *= 128) {
      const b = this.u8();
      out += (b & 127) * k;
      if (b < 128) return b & 64 ? out - k * 128 : out;
    }
  }
  str() {
    let s = '';
    for (let c; (c = this.u8()); ) s += String.fromCharCode(c);
    return s;
  }
  bytes(n: number) { return (this.at += n, new Uint8Array(this.v.buffer, this.v.byteOffset + this.at - n, n)); }
}

export class DebugInfo {
  private v: DataView;
  private secs = new Map<string, Sec>();
  /** Lines of the sketch, by address. */
  rows: Row[] = [];
  /** Functions of the sketch. */
  funcs: { name: string; low: number; high: number; line: number; die: Die }[] = [];
  /** Global variables of the sketch. */
  globals: Die[] = [];
  private unit!: Die;
  private dies = new Map<number, Die>();
  private symbols: { at: number; size: number; name: string }[] = [];

  /** `file` is the sketch's name in its `#line` marks, `unit` the file that the compiler got. */
  constructor(private elf: Uint8Array, file = 'sketch.ino', unit = 'sketch.cpp') {
    this.v = new DataView(elf.buffer, elf.byteOffset, elf.byteLength);
    const r = new Reader(this.v, 32);
    const table = r.u32();
    r.at = 48;
    const [n, names] = [r.u16(), r.u16()];
    const head = (k: number) => Array.from({ length: 6 }, (_, j) => this.v.getUint32(table + 40 * k + 4 * j, true));
    const strings = head(names)[4];
    for (let k = 0; k < n; k++) {
      const [name, , , , at, size] = head(k);
      this.secs.set(new Reader(this.v, strings + name).str(), { at, size });
    }
    this.readSymbols();
    const sketch = this.findUnit(unit);
    if (!sketch) return;
    this.unit = sketch;
    const index = this.readLines(sketch.attrs.get(AT.stmts) as number, file);
    for (const d of sketch.kids) {
      const of = (a: number) => this.attr(d, a);
      if (d.tag === TAG.func && typeof d.attrs.get(AT.low) === 'number' && of(AT.file) === index && d.attrs.get(AT.high))
        this.funcs.push({ name: String(of(AT.name)), low: d.attrs.get(AT.low) as number, high: d.attrs.get(AT.high) as number, line: of(AT.line) as number, die: d });
      if (d.tag === TAG.variable && of(AT.file) === index && d.attrs.get(AT.location)) this.globals.push(d);
    }
    for (const f of this.funcs) this.addInlined(f.die, index);
    this.rows.sort((a, b) => a.addr - b.addr);
  }

  private reader(sec: string, at = 0) { return new Reader(this.v, (this.secs.get(sec)?.at ?? 0) + at); }

  private readSymbols() {
    const [tab, str] = [this.secs.get('.symtab'), this.secs.get('.strtab')];
    if (!tab || !str) return;
    for (let k = tab.at; k < tab.at + tab.size; k += 16) {
      const r = new Reader(this.v, k);
      const [name, at, size, info] = [r.u32(), r.u32(), r.u32(), r.u8()];
      if ((info & 15) === 2) this.symbols.push({ at, size, name: new Reader(this.v, str.at + name).str() });
    }
  }
  /** The function at an address, also one of the Arduino core, without its parameters. */
  nameAt(pc: number): string {
    const own = this.funcs.find((f) => pc >= f.low && pc < f.high);
    if (own) return own.name;
    const s = this.symbols.find((s) => pc >= s.at && pc < s.at + s.size)?.name ?? '';
    if (/^__vector_/.test(s)) return 'interrupt';
    if (!s.startsWith('_Z')) return s || '?';
    // Names of C++: each part after its length (_ZN5Print5printEPKc).
    const parts: string[] = [];
    for (let rest = s.replace(/^_ZN?K?/, ''), m; (m = /^(\d+)/.exec(rest)); ) {
      parts.push(rest.slice(m[1].length, m[1].length + +m[1]));
      rest = rest.slice(m[1].length + +m[1]);
      if (!s.startsWith('_ZN')) break;
    }
    return parts.join('::') || s;
  }

  private findUnit(name: string): Die | undefined {
    const info = this.secs.get('.debug_info');
    if (!info) return;
    for (let at = 0; at < info.size; ) {
      const r = this.reader('.debug_info', at);
      const length = r.u32(), version = r.u16(), abbrev = r.u32();
      r.u8();
      if (version > 4) return; // (not written by this compiler)
      const abbrevs = this.readAbbrevs(abbrev);
      const die = this.readDie(r, abbrevs, info.at, at)!;
      if (String(die.attrs.get(AT.name)).endsWith(name)) {
        for (let d; r.at < info.at + at + 4 + length && (d = this.readTree(r, abbrevs, info.at, at)); ) die.kids.push(d);
        return die;
      }
      at += 4 + length;
    }
  }
  private readAbbrevs(at: number) {
    const r = this.reader('.debug_abbrev', at);
    const out = new Map<number, { tag: number; kids: boolean; forms: [number, number][] }>();
    for (let code; (code = r.uleb()); ) {
      const a = { tag: r.uleb(), kids: !!r.u8(), forms: [] as [number, number][] };
      for (let n, f; ((n = r.uleb()), (f = r.uleb()), n || f); ) a.forms.push([n, f]);
      out.set(code, a);
    }
    return out;
  }
  private readDie(r: Reader, abbrevs: ReturnType<DebugInfo['readAbbrevs']>, base: number, unit: number): (Die & { open: boolean }) | undefined {
    const at = r.at - base, code = r.uleb();
    if (!code) return;
    const a = abbrevs.get(code)!;
    const die = { at, tag: a.tag, attrs: new Map<number, Attr>(), kids: [], open: a.kids };
    for (const [name, form] of a.forms) die.attrs.set(name, this.form(r, form, unit));
    this.dies.set(at, die);
    return die;
  }
  private readTree(r: Reader, abbrevs: ReturnType<DebugInfo['readAbbrevs']>, base: number, unit: number): Die | undefined {
    const die = this.readDie(r, abbrevs, base, unit);
    if (die?.open) for (let d; (d = this.readTree(r, abbrevs, base, unit)); ) die.kids.push(d);
    return die;
  }
  private form(r: Reader, form: number, unit: number): Attr {
    switch (form) {
      case 0x01: case 0x06: case 0x17: return r.u32();
      case 0x03: return r.bytes(r.u16());
      case 0x04: return r.bytes(r.u32());
      case 0x05: return r.u16();
      case 0x07: case 0x20: return r.bytes(8);
      case 0x08: return r.str();
      case 0x09: case 0x18: return r.bytes(r.uleb());
      case 0x0a: return r.bytes(r.u8());
      case 0x0b: case 0x0c: return r.u8();
      case 0x0d: return r.sleb();
      case 0x0e: return this.reader('.debug_str', r.u32()).str();
      case 0x0f: return r.uleb();
      case 0x10: return r.u32();
      case 0x11: return unit + r.u8();
      case 0x12: return unit + r.u16();
      case 0x13: return unit + r.u32();
      case 0x15: return unit + r.uleb();
      case 0x16: return this.form(r, r.uleb(), unit);
      case 0x19: return 1;
      default: throw new Error(`DWARF form ${form}`);
    }
  }
  /** An attribute of an entry, or of the declaration it completes. */
  private attr(d: Die, a: number): Attr {
    for (let x: Die | undefined = d, n = 0; x && n < 4; n++) {
      if (x.attrs.has(a)) return x.attrs.get(a);
      x = this.dies.get((x.attrs.get(AT.spec) ?? x.attrs.get(AT.origin)) as number);
    }
  }
  nameOf(d: Die) { return String(this.attr(d, AT.name) ?? ''); }

  /** The line table of a unit: fills `rows` with those of `file` and returns its number there. */
  private readLines(at: number, file: string): number {
    const r = this.reader('.debug_line', at);
    const end = r.u32() + r.at, version = r.u16(), program = r.u32() + r.at;
    const step = r.u8();
    if (version >= 4) r.u8();
    const isStmt = !!r.u8(), base = r.i8(), range = r.u8(), opcodes = r.u8();
    const args = Array.from({ length: opcodes - 1 }, () => r.u8());
    while (r.str());
    const files: string[] = [''];
    for (let name; (name = r.str()); r.uleb(), r.uleb(), r.uleb()) files.push(name);
    const wanted = files.findIndex((f) => f.endsWith(file));
    r.at = program;
    const found: Row[] = [];
    while (r.at < end) {
      let [addr, line, num, stmt, done] = [0, 1, 1, isStmt, false];
      const row = () => num === wanted && found.push({ addr, line, stmt });
      while (!done && r.at < end) {
        const op = r.u8();
        if (op >= opcodes) {
          addr += Math.floor((op - opcodes) / range) * step;
          line += base + ((op - opcodes) % range);
          row();
        } else if (op === 0) {
          const next = r.uleb() + r.at, sub = r.u8();
          if (sub === 1) done = true;
          else if (sub === 2) addr = r.u32();
          r.at = next;
        } else if (op === 1) row();
        else if (op === 2) addr += r.uleb() * step;
        else if (op === 3) line += r.sleb();
        else if (op === 4) num = r.uleb();
        else if (op === 6) stmt = !stmt;
        else if (op === 8) addr += Math.floor((255 - opcodes) / range) * step;
        else if (op === 9) addr += r.u16();
        else for (let k = 0; k < args[op - 1]; k++) r.uleb();
      }
    }
    // Of several lines at one address the last one is what runs there.
    this.rows = [...new Map(found.map((x) => [x.addr, x])).values()];
    return wanted;
  }
  /** A call of a function that the compiler put in place (Serial.begin) has only lines of that function in the table:
   *  it begins a line of the sketch too. */
  private addInlined(d: Die, file: number) {
    for (const k of d.kids) {
      if (k.tag === TAG.block) this.addInlined(k, file);
      if (k.tag !== TAG.inlined || k.attrs.get(AT.callFile) !== file) continue;
      const ranges = k.attrs.get(AT.ranges);
      const addr = k.attrs.get(AT.low) ?? k.attrs.get(AT.entry) ?? (typeof ranges === 'number' ? this.reader('.debug_ranges', ranges).u32() : undefined);
      if (typeof addr === 'number' && !this.rows.some((r) => r.addr === addr)) this.rows.push({ addr, line: k.attrs.get(AT.callLine) as number, stmt: true });
    }
  }
  /** The line of the sketch at an address, 0 outside of it. */
  lineAt(pc: number): number {
    if (!this.funcs.some((f) => pc >= f.low && pc < f.high)) return 0;
    let line = 0;
    for (const r of this.rows) if (r.addr <= pc) line = r.line;
      else break;
    return line;
  }

  /** How the caller's registers are found from a function's at `pc`: undefined where there is no information. */
  unwind(regs: Regs, mem: Memory): Regs | undefined {
    const sec = this.secs.get('.debug_frame');
    if (!sec) return;
    for (let at = 0; at < sec.size; ) {
      const r = this.reader('.debug_frame', at);
      const length = r.u32(), end = r.at + length, cie = r.u32();
      at += 4 + length;
      if (cie === 0xffffffff) continue;
      const low = r.u32(), size = r.u32();
      if (regs.pc < low || regs.pc >= low + size) continue;
      const c = this.reader('.debug_frame', cie);
      const cieEnd = c.u32() + c.at;
      c.u32(), c.u8();
      const aug = c.str();
      if (aug) return;
      const code = c.uleb(), data = c.sleb();
      c.u8();
      const cfa = { reg: SP, off: 2 }, saved = new Map<number, number>();
      let pc = low, first = new Map<number, number>();
      const stack: [typeof cfa, Map<number, number>][] = [];
      const run = (r: Reader, end: number) => {
        while (r.at < end) {
          const op = r.u8(), low6 = op & 63;
          let move = 0;
          if (op >> 6 === 1) move = low6;
          else if (op >> 6 === 2) saved.set(low6, r.uleb() * data);
          else if (op >> 6 === 3) first.has(low6) ? saved.set(low6, first.get(low6)!) : saved.delete(low6);
          else if (op === 2) move = r.u8();
          else if (op === 3) move = r.u16();
          else if (op === 4) move = r.u32();
          else if (op === 0x0c) (cfa.reg = r.uleb()), (cfa.off = r.uleb());
          else if (op === 0x0d) cfa.reg = r.uleb();
          else if (op === 0x0e) cfa.off = r.uleb();
          else if (op === 5) saved.set(r.uleb(), r.uleb() * data);
          else if (op === 0x0a) stack.push([{ ...cfa }, new Map(saved)]);
          else if (op === 0x0b) {
            const [was, regs] = stack.pop()!;
            Object.assign(cfa, was);
            saved.clear();
            regs.forEach((v, k) => saved.set(k, v));
          } else if (op === 6 || op === 7 || op === 8) saved.delete(r.uleb());
          else if (op) return false;
          if (move && (pc += move * code) > regs.pc) return true;
        }
        return true;
      };
      if (!run(c, cieEnd)) return;
      first = new Map(saved);
      if (!run(r, end)) return;
      return up(regs, pair(regs, cfa.reg, cfa.off), saved, mem);
    }
  }

  /** Where the pieces of a variable are, for the frame `regs` whose caller has the stack pointer `cfa`. */
  private bytesOf(d: Die, size: number, regs: Regs, cfa: number, mem: Memory, func?: Die): (number | undefined)[] | undefined {
    const c = d.attrs.get(AT.constant);
    if (typeof c === 'number') return Array.from({ length: size }, (_, k) => Math.floor(c / 256 ** k) & 255);
    if (c instanceof Uint8Array) return [...c];
    const expr = this.expression(this.attr(d, AT.location), regs.pc);
    return expr && this.evaluate(expr, size, regs, cfa, mem, func);
  }
  /** The expression that holds at `pc`: the attribute itself, or the entry of a location list. */
  private expression(loc: Attr, pc: number): Uint8Array | undefined {
    if (loc instanceof Uint8Array) return loc;
    if (typeof loc !== 'number') return;
    const r = this.reader('.debug_loc', loc);
    let base = this.unit.attrs.has(AT.ranges) ? 0 : ((this.unit.attrs.get(AT.low) as number) ?? 0);
    for (;;) {
      const [from, to] = [r.u32(), r.u32()];
      if (!from && !to) return;
      if (from === 0xffffffff) {
        base = to;
        continue;
      }
      const expr = r.bytes(r.u16());
      if (pc >= base + from && pc < base + to) return expr;
    }
  }
  private evaluate(expr: Uint8Array, size: number, regs: Regs, cfa: number, mem: Memory, func?: Die): (number | undefined)[] | undefined {
    const r = new Reader(new DataView(expr.buffer, expr.byteOffset, expr.byteLength), 0);
    const stack: number[] = [], out: (number | undefined)[] = [];
    let reg: number | undefined, value = false, pieces = false;
    const take = (n: number) => {
      if (reg !== undefined) for (let k = 0; k < n; k++) out.push(regs.r[reg + k]);
      else if (!stack.length) for (let k = 0; k < n; k++) out.push(undefined);
      else if (value) for (let k = 0, x = stack.pop()!; k < n; k++) out.push(Math.floor(x / 256 ** k) & 255);
      else out.push(...mem(stack.pop()!, n));
      [reg, value] = [undefined, false];
    };
    while (r.at < expr.length) {
      const op = r.u8();
      if (op === 0x03) {
        const a = r.u32();
        if (a < DATA) return; // in program memory, or left out of the program
        stack.push(a - DATA);
      } else if (op >= 0x30 && op < 0x50) stack.push(op - 0x30);
      else if (op >= 0x50 && op < 0x70) reg = op - 0x50;
      else if (op >= 0x70 && op < 0x90) stack.push(pair(regs, op - 0x70, r.sleb()));
      else if (op === 0x92) stack.push(pair(regs, r.uleb(), r.sleb()));
      else if (op === 0x91) {
        const at = func && this.expression(func.attrs.get(AT.frame), regs.pc);
        const base = at && new Reader(new DataView(at.buffer, at.byteOffset, at.byteLength), 0);
        if (!base) return;
        const how = base.u8();
        const from = how === 0x9c ? cfa : how === 0x92 ? pair(regs, base.uleb(), base.sleb()) : how >= 0x70 ? pair(regs, how - 0x70, base.sleb()) : pair(regs, how - 0x50, 0);
        stack.push(from + r.sleb());
      } else if (op === 0x9c) stack.push(cfa);
      else if (op === 0x93) (pieces = true), take(r.uleb());
      else if (op === 0x9f) value = true;
      else if (op === 0x23) stack.push(stack.pop()! + r.uleb());
      else if (op === 0x22) stack.push(stack.pop()! + stack.pop()!);
      else if (op === 0x08) stack.push(r.u8());
      else if (op === 0x09) stack.push(r.i8());
      else if (op === 0x0a) stack.push(r.u16());
      else if (op === 0x10) stack.push(r.uleb());
      else if (op === 0x11) stack.push(r.sleb());
      else return;
    }
    if (!pieces) take(size);
    return out.some(Number.isNaN) ? undefined : out;
  }

  private typeOf(d: Die) { return this.dies.get(this.attr(d, AT.type) as number); }
  /** A type without its other names. */
  private bare(t: Die | undefined): Die | undefined {
    while (t && [TAG.typedef, TAG.const, TAG.volatile].includes(t.tag)) t = this.typeOf(t);
    return t;
  }
  private sizeOf(t: Die | undefined): number {
    const b = this.bare(t);
    if (!b) return 0;
    if (b.tag === TAG.array) return this.lengthOf(b) * this.sizeOf(this.typeOf(b));
    return (b.attrs.get(AT.size) as number) ?? (b.tag === TAG.pointer || b.tag === TAG.reference ? 2 : 0);
  }
  private lengthOf(t: Die) {
    return t.kids.filter((k) => k.tag === TAG.subrange).reduce((n, k) => n * (typeof k.attrs.get(AT.upper) === 'number' ? (k.attrs.get(AT.upper) as number) + 1 : 0), 1);
  }
  typeName(t: Die | undefined): string {
    if (!t) return 'void';
    const of = () => this.typeName(this.typeOf(t));
    if (t.tag === TAG.pointer) return of() + '*';
    if (t.tag === TAG.reference || t.tag === TAG.rvalue) return of() + '&';
    if (t.tag === TAG.const) return 'const ' + of();
    if (t.tag === TAG.volatile) return 'volatile ' + of();
    if (t.tag === TAG.array) return `${of()}[${this.lengthOf(t) || ''}]`;
    return this.nameOf(t) || 'struct';
  }

  /** A value as text. */
  private show(t: Die | undefined, bytes: (number | undefined)[], mem: Memory, depth = 0): string | null {
    const b = this.bare(t), size = this.sizeOf(b);
    if (!b || bytes.length < size || bytes.slice(0, size).includes(undefined)) return null;
    const raw = Uint8Array.from(bytes.slice(0, size) as number[]);
    const num = (signed: boolean) => {
      let x = 0;
      for (let k = size - 1; k >= 0; k--) x = x * 256 + raw[k];
      return signed && size && raw[size - 1] & 128 ? x - 256 ** size : x;
    };
    const isChar = (x: Die | undefined) => { const c = this.bare(x); return c?.tag === TAG.base && this.nameOf(c) === 'char'; };
    const text = (data: ArrayLike<number>) => {
      const end = Array.from(data).indexOf(0);
      return JSON.stringify(String.fromCharCode(...Array.from(data).slice(0, end < 0 ? undefined : end)));
    };
    switch (b.tag) {
      case TAG.base: {
        const enc = b.attrs.get(AT.encoding);
        if (enc === 2) return num(false) ? 'true' : 'false';
        if (enc === 4) return String(+new DataView(raw.buffer).getFloat32(0, true).toPrecision(7));
        const n = num(enc === 5 || enc === 6);
        return this.nameOf(b) === 'char' && n >= 32 && n < 127 ? `${n} '${String.fromCharCode(n)}'` : String(n);
      }
      case TAG.enum: return b.kids.map((k) => [k.attrs.get(AT.constant), this.nameOf(k)]).find(([v]) => v === num(false))?.[1] as string ?? String(num(false));
      case TAG.pointer: {
        const at = num(false), to = this.typeOf(b);
        return `0x${at.toString(16).padStart(4, '0')}${isChar(to) && at >= 0x100 ? ' ' + text(mem(at, 48)) : ''}`;
      }
      case TAG.reference: return this.show(this.typeOf(b), [...mem(num(false), this.sizeOf(this.typeOf(b)))], mem, depth);
      case TAG.array: {
        const el = this.typeOf(b), one = this.sizeOf(el);
        if (isChar(el)) return text(raw);
        const shown = Math.min(this.lengthOf(b), depth ? 8 : 32);
        const all = Array.from({ length: shown }, (_, k) => this.show(el, [...raw.slice(k * one, (k + 1) * one)], mem, depth + 1));
        return `[${all.join(', ')}${shown < this.lengthOf(b) ? ', …' : ''}]`;
      }
      case TAG.structure: case TAG.class: case TAG.union: {
        const members = b.kids.filter((k) => k.tag === TAG.member && !k.attrs.has(AT.declaration) && this.attr(k, AT.name));
        const at = (m: Die) => { const x = m.attrs.get(AT.memberAt); return x instanceof Uint8Array ? new Reader(new DataView(x.buffer, x.byteOffset, x.byteLength), 1).uleb() : ((x as number) ?? 0); };
        const of = (m: Die) => this.show(this.typeOf(m), [...raw.slice(at(m))], mem, depth + 1);
        if (this.nameOf(b) === 'String' && members[0]) {
          const from = raw[at(members[0])] | (raw[at(members[0]) + 1] << 8);
          return from ? text(mem(from, 64)) : '""';
        }
        return depth > 1 ? '{…}' : `{${members.slice(0, 12).map((m) => `${this.nameOf(m)}: ${of(m)}`).join(', ')}}`;
      }
    }
    return null;
  }

  private variable(d: Die, regs: Regs, cfa: number, mem: Memory, func?: Die) {
    const t = this.typeOf(d), bytes = this.bytesOf(d, this.sizeOf(t), regs, cfa, mem, func);
    return { name: this.nameOf(d), type: this.typeName(t), value: bytes ? this.show(t, bytes, mem) : null };
  }
  /** The variables and parameters of the function at the frame's address, innermost blocks first. */
  locals(regs: Regs, cfa: number, mem: Memory) {
    const func = this.funcs.find((f) => regs.pc >= f.low && regs.pc < f.high)?.die;
    if (!func) return [];
    const out: { name: string; type: string; value: string | null }[] = [];
    const walk = (d: Die) => {
      for (const k of d.kids) {
        if (k.tag === TAG.block && this.covers(k, regs.pc)) walk(k);
      }
      for (const k of d.kids)
        if ((k.tag === TAG.variable || k.tag === TAG.param) && !this.attr(k, AT.artificial) && !out.some((o) => o.name === this.nameOf(k))) out.push(this.variable(k, regs, cfa, mem, func));
    };
    walk(func);
    return out;
  }
  /** Without the constants that exist only inside the instructions. */
  globalValues(regs: Regs, mem: Memory) { return this.globals.map((d) => this.variable(d, regs, 0, mem)).filter((v) => v.value !== null); }
  private covers(d: Die, pc: number): boolean {
    const [low, high, ranges] = [d.attrs.get(AT.low), d.attrs.get(AT.high), d.attrs.get(AT.ranges)];
    if (typeof low === 'number' && typeof high === 'number') return pc >= low && pc < high;
    if (typeof ranges !== 'number') return false;
    for (const r = this.reader('.debug_ranges', ranges); ; ) {
      const [from, to] = [r.u32(), r.u32()];
      if (!from && !to) return false;
      if (pc >= from && pc < to) return true;
    }
  }
}

/** The address in a register pair (or the stack pointer) plus an offset; NaN when it is not known. */
const pair = (regs: Regs, reg: number, off: number) => (reg === SP ? regs.sp : (regs.r[reg] ?? NaN) + (regs.r[reg + 1] ?? NaN) * 256) + off;

/** The caller's registers: its stack pointer, the return address and the registers that the function saved. */
function up(regs: Regs, cfa: number, saved: Map<number, number>, mem: Memory): Regs | undefined {
  if (!(cfa > regs.sp && cfa < 0x900)) return;
  const r = regs.r.slice();
  // (Registers that a function may use without saving them are not known in its caller.)
  for (const k of [0, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 30, 31]) r[k] = undefined;
  for (const [k, off] of saved) if (k < 32) r[k] = mem(cfa + off, 1)[0];
  const [hi, lo] = mem(cfa + (saved.get(RETURN) ?? -1), 2);
  return { r, sp: cfa, pc: ((hi << 8) | lo) * 2 };
}
/** The caller of a piece of assembly without information, which has nothing of its own on the stack. */
export const leaf = (regs: Regs, mem: Memory) => up(regs, regs.sp + 2, new Map(), mem);
