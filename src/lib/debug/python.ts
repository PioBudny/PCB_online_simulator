// The debugger of the MicroPython boards. MicroPython has no debugger of its own, so the program debugs itself: before
// each of its lines it calls a small function that looks whether to stop there, and then hands out its variables. Calls
// are put into the same lines, so that line numbers in error messages stay right. What to stop at, and the variables,
// go through a piece of the board's memory that this page reads and writes between the steps of the simulation.
import type { Debugger, Go, Stop, Value } from './types';

type Board = { peek?(at: number, n: number): Uint8Array; poke?(at: number, bytes: number[]): void };

/** A statement with its continuation lines: where it starts and its code ends (without the comment). */
type Statement = { line: number; from: number; to: number; indent: number; text: string };

/** Splits a program into statements, minding strings, brackets and comments. */
export function statements(src: string): Statement[] {
  const out: Statement[] = [];
  let line = 1;
  for (let i = 0; i < src.length; ) {
    const start = i, at = line;
    while (src[i] === ' ' || src[i] === '\t') i++;
    const from = i;
    let depth = 0, to = i;
    while (i < src.length) {
      const c = src[i];
      if (c === '\n') {
        if (!depth) break;
        line++, i++;
      } else if (c === '\\' && src[i + 1] === '\n') line++, (i += 2);
      else if (c === '\\' && src.startsWith('\r\n', i + 1)) line++, (i += 3);
      else if (c === '#') while (i < src.length && src[i] !== '\n') i++;
      else if (c === '"' || c === "'") {
        const quote = src.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
        i += quote.length;
        while (i < src.length && !src.startsWith(quote, i) && (quote.length > 1 || src[i] !== '\n')) {
          if (src[i] === '\\') i++;
          if (src[i++] === '\n') line++;
        }
        to = i = Math.min(src.length, src[i] === '\n' && quote.length < 2 ? i : i + quote.length);
      } else {
        if ('([{'.includes(c)) depth++;
        else if (')]}'.includes(c)) depth = Math.max(0, depth - 1);
        i++;
        if (!/\s/.test(c)) to = i;
      }
    }
    if (to > from) out.push({ line: at, from, to, indent: from - start, text: src.slice(from, to) });
    i++, line++;
  }
  return out;
}

/** The text with what is in strings, brackets and comments blanked out, same length. */
function outside(text: string) {
  let depth = 0;
  return text.replace(/'''[\s\S]*?'''|"""[\s\S]*?"""|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|#[^\n]*|[\s\S]/g, (m) => {
    if (m.length > 1) return ' '.repeat(m.length);
    if ('([{'.includes(m)) return depth++ ? ' ' : m;
    if (')]}'.includes(m)) return --depth ? ' ' : m;
    return depth ? ' ' : m;
  });
}
/** Where the colon that ends a header (`if …:`) is. */
function colon(text: string) {
  const plain = outside(text);
  let lambdas = 0;
  for (const m of plain.matchAll(/\blambda\b|:/g)) {
    if (m[0] !== ':') lambdas++;
    else if (!lambdas--) return m.index;
  }
  return -1;
}
const names = (list: string) => list.match(/[A-Za-z_]\w*/g) ?? [];
const WORDS = new Set('and as if in is not or else for lambda None True False'.split(' '));
/** At most this many variables of a function are shown. */
const MAX_LOCALS = 16;

/** The names that a function gives a value: its parameters and what its own statements assign. */
function localsOf(def: string, body: Statement[]): string[] {
  const open = def.indexOf('('), plain = outside(def);
  const params = def.slice(open + 1, plain.indexOf(')', open));
  const inner = outside(params);
  const found: string[] = [];
  let at = 0;
  for (const p of inner.split(',')) {
    found.push(...names(params.slice(at, at + p.length)).slice(0, 1));
    at += p.length + 1;
  }
  const other = new Set<string>();
  let skip = Infinity;
  for (const s of body) {
    if (s.indent > skip) continue;
    skip = Infinity;
    if (/^(async\s+)?def\b|^class\b/.test(s.text)) {
      skip = s.indent;
      continue;
    }
    const t = outside(s.text), m = /^(?:async\s+)?for\s+(.+?)\s+in\b/.exec(s.text);
    if (/^(global|nonlocal)\b/.test(t)) names(t).slice(1).forEach((n) => other.add(n));
    if (m) found.push(...names(m[1]));
    for (const x of s.text.matchAll(/^(?:with|except|async\s+with)\b.*\bas\s+([A-Za-z_]\w*)\s*:/g)) found.push(x[1]);
    for (const part of t.split(';')) {
      const sides = part.replace(/^.*:(?!=)\s*(?=[A-Za-z_(])/, (h) => (/^\s*(if|while|for|else|try|with|elif|except|finally)\b/.test(h) ? '' : h)).split(/(?:[-+*/%&|^@]|\/\/|\*\*|<<|>>)?=(?!=)/);
      if (sides.length > 1 && !/[<>!]$/.test(sides[0])) for (const side of sides.slice(0, -1)) if (/^[\s\w,*]+(:[^=]*)?$/.test(side)) found.push(...names(side.replace(/:.*/, '')));
    }
  }
  return [...new Set(found)].filter((n) => !other.has(n) && !WORDS.has(n)).slice(0, MAX_LOCALS);
}

const quoted = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
/** Memory shared with the page: 0 stop where at most so many functions run, 1 it has stopped, 2 address and 6 length of
 *  the variables as text, 16 + n: stop at line n. Before the page has found it, it holds a pattern. */
const HEAD = 16;
export const PATTERN = Array.from({ length: HEAD }, (_, i) => (i * 37 + 11) & 255);
const START = '\x01DBG', END = '\x02';
/** Separators in the text: of frames, and of a frame's fields. */
const [FRAME, FIELD] = ['\x1e', '\x1f'];
const helper = (lines: number) => `import micropython,uctypes
_dbgm=bytearray(${HEAD + lines + 1})
_dbgs=[]
_dbg0=dict(globals())
def _dbgv(n,v,o):
 t=type(v).__name__
 if t in('module','function','closure','type','bound_method','generator'):return
 try:
  if t in('list','tuple','str','bytes','bytearray')and len(v)>40:r=repr(v[:40])+' …'
  elif t not in('dict','set')and hasattr(v,'__dict__'):r=repr(v.__dict__)
  else:r=repr(v)
 except Exception as e:r='?'
 o.append(n);o.append(t);o.append(r[:200])
def _dbgh():
 f=[]
 try:
  for u,n,L in reversed(_dbgs):
   o=[str(n)]
   if L:
    for k,x in enumerate(L(-1).split()):
     try:_dbgv(x,L(k),o)
     except NameError:pass
   f.append('\\x1f'.join(o))
  o=['0']
  for k,v in globals().items():
   if k[:4]!='_dbg'and k[:2]!='__'and _dbg0.get(k,_dbg)is not v:_dbgv(k,v,o)
  f.append('\\x1f'.join(o))
 except MemoryError:f=f or[str(_dbgs[-1][1])]
 b='\\x1e'.join(f).encode();a=uctypes.addressof(b);m=_dbgm
 for i in range(4):m[2+i]=a>>8*i&255
 m[6]=len(b)&255;m[7]=len(b)>>8&255;m[1]=1
 while m[1]:pass
def _dbg(n,L=None):
 u=micropython.stack_use();s=_dbgs
 while s and s[-1][0]>u:s.pop()
 if s and s[-1][0]==u:s[-1][1]=n;s[-1][2]=L
 else:s.append([u,n,L])
 if _dbgm[n+${HEAD}]or len(s)<=_dbgm[0]:_dbgh()
for _dbgi in range(${HEAD}):_dbgm[_dbgi]=_dbgi*37+11&255
print('\\x01DBG%d\\x02'%uctypes.addressof(_dbgm),end='')
while _dbgm[${HEAD - 1}]:pass
`;

/** The program with the calls in it, the lines that have one with the function each is in, and how many lines were put
 *  before it (0, except when it begins with a definition). */
export function instrument(src: string): { script: string; lines: Map<number, string>; shift: number } {
  const all = statements(src);
  const lines = new Map<number, string>();
  const edits: { at: number; text: string }[] = [];
  const setup = `exec(${quoted(helper(src.split('\n').length))})`;
  let ready = false, shift = 0;
  /** Where the helper can still go, before the first line that needs it. */
  let gap: { at: number; text: string } | undefined;
  type Scope = { indent: number; name: string; locals: string[]; kept: boolean; skip: boolean };
  const scopes: Scope[] = [{ indent: -1, name: '<module>', locals: [], kept: false, skip: false }];
  let native = false;
  all.forEach((s, k) => {
    while (s.indent <= scopes[scopes.length - 1].indent) scopes.pop();
    const scope = scopes[scopes.length - 1];
    const word = /^(?:async\s+)?([a-z]*)/.exec(s.text)![1];
    /** The helper before this statement, which cannot hold a call itself. */
    const setupBefore = () => {
      if (ready) return;
      if (gap) edits.push(gap);
      else shift = 1;
      ready = true;
    };
    const needSetup = () => {
      if (ready) return '';
      ready = true;
      return setup;
    };
    if (s.text[0] === '@') {
      native ||= /^@(micropython\.(native|viper|asm)|native\b|viper\b|(rp2\.)?asm_pio)/.test(s.text);
      setupBefore();
      return;
    }
    if (word === 'def' || word === 'class') {
      setupBefore();
      const end = colon(s.text);
      if (!outside(s.text).slice(end + 1).trim()) {
        const rest = all.slice(k + 1), stop = rest.findIndex((r) => r.indent <= s.indent);
        const body = rest.slice(0, stop < 0 ? undefined : stop);
        const isDef = word === 'def';
        scopes.push({ indent: s.indent, name: isDef ? /def\s+(\w+)/.exec(s.text)![1] : scope.name, locals: isDef && !native ? localsOf(s.text, body) : [], kept: false, skip: scope.skip || native });
      }
      native = false;
      return;
    }
    if (word === 'from' || word === 'import') {
      gap = { at: s.to, text: `;${setup}` };
      return;
    }
    if (scope.skip) return;
    const call = () => {
      lines.set(s.line, scope.name);
      if (!scope.locals.length) return `_dbg(${s.line})`;
      if (scope.kept) return `_dbg(${s.line},_dbgL)`;
      scope.kept = true;
      const values = scope.locals.slice(0, -1).map((n, j) => `${n} if _dbgk<${j + 1} else `).join('') + scope.locals[scope.locals.length - 1];
      return `_dbg(${s.line},_dbgL:=lambda _dbgk:'${scope.locals.join(' ')}'if _dbgk<0 else ${values})`;
    };
    /** Wraps an expression: the call comes first, its value is the expression's. */
    const wrap = (from: number, to: number) => {
      const first = needSetup();
      edits.push({ at: s.from + from, text: ` (${first && first + ','}${call()},(` }, { at: s.from + to, text: '))[-1]' });
    };
    if (/^(if|elif|while)$/.test(word)) {
      const end = colon(s.text), from = word.length + /^\s*/.exec(s.text.slice(word.length))![0].length;
      if (end > 0) wrap(from, end);
    } else if (word === 'for') {
      const end = colon(s.text), at = /\sin\b\s*/.exec(outside(s.text));
      if (end > 0 && at) wrap(at.index + at[0].length, end);
    } else if (/^(try|else|finally|except|with)$/.test(word) || /^async\b/.test(s.text)) {
      setupBefore();
    } else {
      const first = needSetup();
      edits.push({ at: s.from, text: `${first && first + ';'}${call()};` });
    }
  });
  let script = '', from = 0;
  for (const e of edits.sort((a, b) => a.at - b.at)) (script += src.slice(from, e.at) + e.text), (from = e.at);
  script += src.slice(from);
  if (shift) script = setup + '\n' + script;
  return { script, lines, shift };
}

export class PythonDebugger implements Debugger {
  readonly params: { script: string };
  readonly shift: number;
  stop?: Stop;
  private lines: Map<number, string>;
  private breakpoints: number[] = [];
  private board?: Board;
  /** Where the shared memory is, once the program has said so. */
  private at = 0;
  private rest = '';

  /** `entry`: stop at the first line. */
  constructor(src: string, private entry: boolean) {
    const made = instrument(src.replace(/\r\n/g, '\n'));
    this.params = { script: made.script };
    this.lines = made.lines;
    this.shift = made.shift;
  }

  attach(board: object | undefined) {
    // (The engine may keep its board and give it a new program: a new start shows in what it prints.)
    if (board !== this.board) (this.at = 0), (this.stop = undefined);
    this.board = board as Board | undefined;
  }
  heard(text: string): string {
    text = this.rest + text;
    this.rest = '';
    const from = text.indexOf(START[0]);
    if (from < 0) return text;
    const to = text.indexOf(END, from);
    if (to < 0) {
      this.rest = text.slice(from);
      return text.slice(0, from);
    }
    this.at = +text.slice(from + START.length, to);
    this.stop = undefined;
    this.peek(this.at, HEAD); // (Here the Pico 2 finds the pattern.)
    for (const l of this.breakpoints) this.poke(HEAD + l, [1]);
    // The program waits for the last byte of the pattern to go.
    this.poke(0, [this.entry ? 255 : 0, ...new Array(HEAD - 1).fill(0)]);
    return text.slice(0, from) + text.slice(to + 1);
  }
  private poke(at: number, bytes: number[]) { if (this.at) this.board?.poke?.(this.at + at, bytes); }
  private peek(at: number, n: number) { return this.board?.peek?.(at, n) ?? new Uint8Array(n); }

  placed(line: number) {
    return [...this.lines.keys()].reduce<number | undefined>((best, l) => (l >= line && (best === undefined || l < best) ? l : best), undefined);
  }
  setBreakpoints(lines: number[]) {
    for (const l of this.breakpoints) this.poke(HEAD + l, [0]);
    this.breakpoints = lines.flatMap((l) => this.placed(l) ?? []);
    for (const l of this.breakpoints) this.poke(HEAD + l, [1]);
  }

  poll() {
    if (this.stop || !this.at) return;
    const head = this.peek(this.at, HEAD);
    if (head[1] !== 1) return;
    const from = head[2] + head[3] * 2 ** 8 + head[4] * 2 ** 16 + head[5] * 2 ** 24;
    const text = new TextDecoder().decode(this.peek(from, head[6] + head[7] * 256));
    const values = (f: string[]) => Array.from({ length: Math.floor((f.length - 1) / 3) }, (_, k): Value => ({ name: f[3 * k + 1], type: f[3 * k + 2], value: f[3 * k + 3] }));
    const frames = text.split(FRAME).map((f) => f.split(FIELD));
    const globals = frames.length > 1 && frames[frames.length - 1][0] === '0' ? values(frames.pop()!) : [];
    this.stop = { stack: frames.map((f) => ({ line: +f[0], name: this.lines.get(+f[0]) ?? '', locals: values(f) })), globals };
  }
  go(how: Go) {
    if (!this.stop) return;
    const depth = this.stop.stack.length;
    this.stop = undefined;
    this.poke(0, [how === 'run' ? 0 : how === 'into' ? 255 : how === 'over' ? depth : depth - 1, 0]);
  }
  pause() { this.poke(0, [255]); }
}
