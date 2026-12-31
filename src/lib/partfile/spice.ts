// SPICE models and subcircuits for imported parts: a `.model` card (D, NPN, PNP, NMOS, PMOS, NJF, PJF) or a
// `.subckt` is translated into Brownout engine elements wired between the part's pins and nodes inside the part.
// Only what the engine models is kept; everything else is reported in `notes` (ignored model parameters) or refused
// with a `SpiceError` (cards that would change what the circuit does).
//
// Cards inside a subcircuit: R, C, L, K (coupled inductors), V (DC, SIN, PULSE), I (DC), D, Q, M, J, X, the
// controlled sources E, G (voltage-controlled), F, H (current-controlled), each also as POLY(1), E and G also with
// VALUE={…} and TABLE, behavioural sources B (V={…} or I={…}), and switches S (voltage-controlled, .model SW) and
// W (current-controlled, .model CSW). The library may use `.param`, `.func`, expressions in braces, subcircuit
// parameters (`.subckt X a b params: k=1`, `X1 a b X k=2`) and `.include` / `.lib` of other files given with it.
//
// Parameter mapping (the same one Brownout's own SPICE reader uses, see node_modules/brownout/docs/spice-subset.md):
//   D        IS → Is, N → n; RS → a resistor in series; BV → a Zener (vz = BV, iz_knee = IBV, forward curve kept)
//   NPN/PNP  IS → Is, BF → betaF, BR → betaR, NF → nF, NR → nR, VAF → earlyVoltage; RB, RC, RE → series resistors
//   NMOS/PMOS VTO → vto (PMOS: its magnitude), KP·W/(2L) → k, LAMBDA → lambda; RD, RS → series resistors
//   NJF/PJF  VTO → vto, BETA·VTO² → idss, LAMBDA → lambda; RD, RS → series resistors
// Junction capacitances, transit times, temperature coefficients, noise and breakdown of transistors are not
// modelled by the engine and are ignored.
import type { SimElement } from '../parts/types';
import { spiceNumber } from './numbers';
import { ExprError, constant, emptyScope, fold, parse as parseExpr, print, type Node, type Scope } from './expr';

export class SpiceError extends Error {}
export { spiceNumber } from './numbers';

export type ModelType = 'd' | 'npn' | 'pnp' | 'nmos' | 'pmos' | 'njf' | 'pjf';
/** Switch models (S and W cards); they make no part on their own. */
type SwitchType = 'sw' | 'csw';
export type SpiceModel = {
  name: string; /** as written in the file */ shown: string; type: ModelType | SwitchType; params: Record<string, number>; line: number; text: string;
  /** Parameter values as written, for values that need a subcircuit's parameters (evaluated where it is used). */
  raw: Map<string, string>;
};
type Card = { line: number; tokens: string[]; text: string };
export type Subckt = { name: string; ports: string[]; /** default parameters, as written */ defaults: [string, string][]; cards: Card[]; line: number; text: string };
export type SpiceLib = {
  models: Map<string, SpiceModel>; subckts: Map<string, Subckt>; notes: string[];
  /** Global `.param` values and `.func` functions. */
  scope: Scope;
  /** The `.param` and `.func` cards outside subcircuits, as written (copied with each part made from the file). */
  header: string;
};

const MODEL_TYPES = new Set<string>(['d', 'npn', 'pnp', 'nmos', 'pmos', 'njf', 'pjf', 'sw', 'csw', 'vswitch', 'iswitch']);
/** The pins of each model type, in the order of the SPICE card's nodes. */
export const MODEL_PINS: Record<ModelType, string[]> = { d: ['a', 'k'], npn: ['c', 'b', 'e'], pnp: ['c', 'b', 'e'], nmos: ['d', 'g', 's'], pmos: ['d', 'g', 's'], njf: ['d', 'g', 's'], pjf: ['d', 'g', 's'] };
/** Model parameters that are translated (others are listed as ignored). */
const USED: Record<ModelType | SwitchType, string[]> = {
  d: ['is', 'n', 'rs', 'bv', 'ibv'],
  npn: ['is', 'bf', 'br', 'nf', 'nr', 'vaf', 'rb', 'rc', 're'],
  pnp: ['is', 'bf', 'br', 'nf', 'nr', 'vaf', 'rb', 'rc', 're'],
  nmos: ['vto', 'kp', 'lambda', 'level', 'rd', 'rs'],
  pmos: ['vto', 'kp', 'lambda', 'level', 'rd', 'rs'],
  njf: ['vto', 'beta', 'lambda', 'rd', 'rs'],
  pjf: ['vto', 'beta', 'lambda', 'rd', 'rs'],
  sw: ['vt', 'vh', 'ron', 'roff'],
  csw: ['it', 'ih', 'ron', 'roff'],
};
const VT = 0.025693; // thermal voltage at 25 °C, the engine's default temperature
/** Largest SPICE text read (characters), included files counted. */
export const MAX_SPICE = 2_000_000;
/** Most files deep that `.include` goes. */
const MAX_INCLUDE = 8;

const fail = (c: { line: number }, msg: string): never => {
  throw new SpiceError(`line ${c.line}: ${msg}`);
};

/** Other files given with a library, for `.include` and `.lib` (by file name, any case, without folders). */
export type Files = Map<string, string>;
const baseName = (s: string) => s.replace(/^["']|["']$/g, '').split(/[\\/]/).pop()!.toLowerCase();

/** Lines of a SPICE text with the files it includes put in their place. `section`: only that `.lib` section. */
function lines(text: string, files: Files, notes: string[], depth = 0, section?: string, size = { n: 0 }): { line: number; raw: string }[] {
  size.n += text.length;
  if (size.n > MAX_SPICE) throw new SpiceError('The SPICE text is too large.');
  const out: { line: number; raw: string }[] = [];
  /** Inside a `.lib name` … `.endl` block: its name, and whether it is the one wanted. */
  let block: { name: string; take: boolean } | null = null;
  let found = !section;
  text.split(/\r?\n/).forEach((raw, k) => {
    const t = raw.trim().split(/\s+/);
    const head = t[0]?.toLowerCase();
    const where = { line: k + 1 };
    if (head === '.endl') {
      block = null;
      return;
    }
    if (head === '.lib' && t.length === 2) {
      // A section of a model library: taken when it is the one wanted (`.lib file section`), skipped otherwise.
      block = { name: t[1].toLowerCase(), take: t[1].toLowerCase() === section };
      if (block.take) found = true;
      return;
    }
    if (section ? !(block as { take: boolean } | null)?.take : block) return;
    if (head === '.include' || head === '.inc' || (head === '.lib' && t.length >= 3)) {
      if (depth >= MAX_INCLUDE) fail(where, `${head} goes too deep (files including each other?)`);
      const name = baseName(t.slice(1, head === '.lib' ? -1 : undefined).join(' '));
      const other = [...files].find(([n]) => baseName(n) === name)?.[1];
      if (other === undefined) fail(where, `${head} ${name}: that file is not here. Import it together with this one (select both files).`);
      out.push(...lines(other!, files, notes, depth + 1, head === '.lib' ? t[t.length - 1].toLowerCase() : undefined, size).map((l) => ({ ...l, line: k + 1 })));
      return;
    }
    out.push({ line: k + 1, raw });
  });
  if (section && !found) throw new SpiceError(`There is no .lib section ${section} in the included file.`);
  return out;
}

/** Cards of a SPICE text: comments removed, continuation lines joined, split into tokens (lower case). */
function cards(text: string, files: Files, notes: string[]): Card[] {
  const out: Card[] = [];
  for (const { line: n, raw } of lines(text, files, notes)) {
    const line = raw.replace(/;.*$/, '').replace(/(^|\s)\$.*$/, '').trimEnd();
    if (!line.trim() || line.trimStart().startsWith('*')) continue;
    if (line.trimStart().startsWith('+') && out.length) {
      const last = out[out.length - 1];
      last.text += '\n' + raw;
      last.tokens.push(...tokens(line.trimStart().slice(1)));
      continue;
    }
    out.push({ line: n, tokens: tokens(line), text: raw });
  }
  return out;
}
/** Tokens of a card: `(`, `)` and `,` separate, `=` is a token of its own, `{…}` and `'…'` stay whole. */
function tokens(s: string) {
  const out: string[] = [];
  let cur = '';
  const push = () => (cur && out.push(cur), (cur = ''));
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '{' || ch === "'") {
      const close = ch === '{' ? '}' : "'";
      let depth = 0;
      let j = i;
      for (; j < s.length; j++) {
        if (s[j] === '{' && ch === '{') depth++;
        else if (s[j] === close && (ch !== '{' || --depth === 0) && j > i) break;
      }
      cur += '{' + s.slice(i + 1, j) + '}';
      i = j;
      continue;
    }
    if (/\s|[(),]/.test(ch)) push();
    else if (ch === '=') (push(), out.push('='));
    else cur += ch;
  }
  push();
  return out.map((x) => x.toLowerCase());
}

/** `key = value` pairs from position `from`; bare words are returned apart. */
function pairs(t: string[], from: number) {
  const kv = new Map<string, string>();
  const bare: string[] = [];
  for (let k = from; k < t.length; k++) {
    if (t[k + 1] === '=' && k + 2 < t.length) (kv.set(t[k], t[k + 2]), (k += 2));
    else if (t[k] !== '=') bare.push(t[k]);
  }
  return { kv, bare };
}

/** A number in a card: plain, an expression in braces, or the name of a parameter. Null if it is none of them. */
function value(t: string | undefined, scope: Scope, c: { line: number }): number | null {
  if (t === undefined) return null;
  if (t.startsWith('{')) {
    try {
      return constant(parseExpr(t.slice(1, -1)), scope);
    } catch (e) {
      if (e instanceof ExprError) fail(c, e.message);
      throw e;
    }
  }
  return spiceNumber(t) ?? scope.params.get(t) ?? null;
}

/** Evaluates `.param` assignments into `scope` in order (later ones may use earlier ones). */
function assign(scope: Scope, list: [string, string][], c: { line: number }, from: Scope = scope) {
  for (const [k, v] of list) {
    const x = value(v, from === scope ? scope : { params: new Map([...from.params]), funcs: from.funcs }, c);
    if (x === null) fail(c, `the parameter ${k} = ${v} is not a number or an expression of known parameters`);
    scope.params.set(k, x!);
  }
}
/** `.func name(a, b) = {body}` (or `.func name(a, b) {body}`) into `scope`. */
function defineFunc(scope: Scope, c: Card) {
  const m = /^\s*\.func\s+([a-z_]\w*)\s*\(([^)]*)\)\s*=?\s*(.+)$/is.exec(c.text.replace(/\n\s*\+/g, ' '));
  if (!m) return fail(c, '.func is .func name(args) = {expression}');
  try {
    scope.funcs.set(m[1].toLowerCase(), { args: m[2].split(',').map((a) => a.trim().toLowerCase()).filter(Boolean), body: parseExpr(m[3].trim().replace(/^[{']|[}']$/g, '')) });
  } catch (e) {
    if (e instanceof ExprError) fail(c, e.message);
    throw e;
  }
}
/** The `name = value` pairs of a `.param` card. */
const paramPairs = (c: Card) => [...pairs(c.tokens, 1).kv];

/** Reads the models and subcircuits of a SPICE library (.lib, .mod, .cir), with `.include`d files from `files`.
 *  Other cards are listed in `notes`. */
export function parseSpice(text: string, files: Files = new Map()): SpiceLib {
  if (text.length > MAX_SPICE) throw new SpiceError('The SPICE text is too large.');
  const lib: SpiceLib = { models: new Map(), subckts: new Map(), notes: [], scope: emptyScope(), header: '' };
  const list = cards(text, files, lib.notes);
  let open: Subckt | null = null;
  let skipped = 0;
  const header: string[] = [];
  // Global parameters and functions first: models and subcircuits anywhere in the file may use them.
  for (const c of list) {
    if (c.tokens[0] === '.subckt') open = {} as Subckt;
    else if (c.tokens[0] === '.ends') open = null;
    else if (!open && c.tokens[0] === '.func') (defineFunc(lib.scope, c), header.push(c.text));
  }
  open = null;
  for (const c of list) {
    if (c.tokens[0] === '.subckt') open = {} as Subckt;
    else if (c.tokens[0] === '.ends') open = null;
    else if (!open && c.tokens[0] === '.param') (assign(lib.scope, paramPairs(c), c), header.push(c.text));
  }
  open = null;
  lib.header = header.join('\n');
  for (const c of list) {
    const [head] = c.tokens;
    if (head === '.model') {
      const [, name] = c.tokens;
      let type = c.tokens[2];
      if (!name || !type) fail(c, '.model needs a name and a type');
      if (!MODEL_TYPES.has(type)) {
        lib.notes.push(`line ${c.line}: .model ${name} of type ${type.toUpperCase()} is not supported (only D, NPN, PNP, NMOS, PMOS, NJF, PJF, SW, CSW)`);
        continue;
      }
      const { kv } = pairs(c.tokens, 3);
      // LTspice switch models: VSWITCH(Von, Voff) and ISWITCH(Ion, Ioff) as SW and CSW.
      if (type === 'vswitch' || type === 'iswitch') {
        const [on, off] = type === 'vswitch' ? ['von', 'voff'] : ['ion', 'ioff'];
        const a = value(kv.get(on), lib.scope, c) ?? 1;
        const b = value(kv.get(off), lib.scope, c) ?? 0;
        kv.delete(on), kv.delete(off);
        kv.set(type === 'vswitch' ? 'vt' : 'it', String((a + b) / 2)).set(type === 'vswitch' ? 'vh' : 'ih', String(Math.abs(a - b) / 2));
        type = type === 'vswitch' ? 'sw' : 'csw';
      }
      const params: Record<string, number> = {};
      for (const [key, v] of kv) {
        let x: number | null = null;
        try {
          x = value(v, lib.scope, c);
        } catch {} // needs a subcircuit's parameters: evaluated where the model is used
        if (x !== null) params[key] = x;
      }
      const shown = /\.model\s+(\S+)/i.exec(c.text)?.[1] ?? name;
      lib.models.set(name, { name, shown, type: type as SpiceModel['type'], params, raw: kv, line: c.line, text: c.text });
      if (open) open.text += '\n' + c.text;
    } else if (head === '.subckt') {
      if (open) fail(c, 'a .subckt inside another .subckt is not supported');
      const [, name, ...rest] = c.tokens;
      if (!name) fail(c, '.subckt needs a name');
      // Ports up to the first parameter (`params:` or `key=value`).
      const ports: string[] = [];
      for (let k = 0; k < rest.length && rest[k] !== 'params:' && rest[k + 1] !== '='; k++) ports.push(rest[k]);
      const defaults = [...pairs(rest, ports.length).kv];
      open = { name, ports, defaults, cards: [], line: c.line, text: c.text };
    } else if (head === '.ends') {
      if (!open) fail(c, '.ends without .subckt');
      open!.text += '\n' + c.text;
      lib.subckts.set(open!.name, open!);
      open = null;
    } else if (open) {
      open.cards.push(c);
      open.text += '\n' + c.text;
    } else if (head !== '.param' && head !== '.func' && head !== '.end') skipped++;
  }
  if (open) throw new SpiceError(`line ${open.line}: .subckt ${open.name} has no .ends`);
  if (skipped) lib.notes.push(`${skipped} card${skipped > 1 ? 's' : ''} outside .model and .subckt ignored (a part is made only from models and subcircuits)`);
  return lib;
}

/** Elements made so far (null: taken out, such as the second inductor of a coupled pair). */
type Out = { elements: (SimElement | null)[]; notes: string[] };

const add = (o: Out, kind: string, pins: string[], params: Record<string, number | string>) => o.elements.push({ kind, pins, params }) - 1;

/** A series resistance `r` (if any) between `outer` and a new inner node; returns the node the device connects to. */
function series(o: Out, r: number | undefined, outer: string, inner: string) {
  if (!r || r <= 0) return outer;
  add(o, 'resistor', [outer, inner], { resistance: r });
  return inner;
}

/** The ignored parameters of a model, once per model. */
function ignored(o: Out, m: SpiceModel) {
  const rest = Object.keys(m.params).filter((k) => !USED[m.type].includes(k));
  if (m.type === 'nmos' || m.type === 'pmos') if (m.params.level !== undefined && m.params.level !== 1) o.notes.push(`.model ${m.shown}: LEVEL=${m.params.level} is run as level 1 (Shichman-Hodges)`);
  if (rest.length) {
    const note = `.model ${m.shown}: ${rest.map((k) => k.toUpperCase()).join(', ')} ignored (not modelled by the engine)`;
    if (!o.notes.includes(note)) o.notes.push(note);
  }
}

/** Elements of one device of model `m` between `nodes` (in SPICE order); `inner` prefixes its own inner nodes. */
export function device(o: Out, m: SpiceModel, nodes: string[], inner: string, size: { w?: number; l?: number } = {}) {
  const p = m.params;
  ignored(o, m);
  switch (m.type) {
    case 'd': {
      const [a, k] = nodes;
      const is = p.is ?? 1e-14;
      const n = p.n ?? 1;
      const kk = series(o, p.rs, k, `${inner}k`);
      if (p.bv !== undefined && p.bv > 0) {
        // The engine's Zener takes its forward curve as vf at iRated: the same curve as IS and N give.
        const iRated = 0.1;
        const vf = n * VT * Math.log(iRated / is + 1);
        add(o, 'zener_diode', [a, kk], { vz: p.bv, vf: +vf.toPrecision(6), n, iRated, iz_knee: p.ibv ?? 1e-3 });
      } else add(o, 'diode', [a, kk], { Is: is, n });
      return;
    }
    case 'npn':
    case 'pnp': {
      const [c, b, e] = nodes;
      add(o, m.type === 'npn' ? 'bjt_npn' : 'bjt_pnp', [series(o, p.rc, c, `${inner}c`), series(o, p.rb, b, `${inner}b`), series(o, p.re, e, `${inner}e`)], {
        Is: p.is ?? 1e-16, betaF: p.bf ?? 100, betaR: p.br ?? 1, nF: p.nf ?? 1, nR: p.nr ?? 1, earlyVoltage: p.vaf ?? 0,
      });
      return;
    }
    case 'nmos':
    case 'pmos': {
      const [d, g, s] = nodes;
      const vto = p.vto ?? 0;
      const k = ((p.kp ?? 2e-5) / 2) * ((size.w ?? 100e-6) / (size.l ?? 100e-6));
      add(o, m.type, [series(o, p.rd, d, `${inner}d`), g, series(o, p.rs, s, `${inner}s`)], { vto: m.type === 'pmos' ? -vto : vto, k, lambda: p.lambda ?? 0 });
      return;
    }
    case 'njf':
    case 'pjf': {
      const [d, g, s] = nodes;
      const vto = p.vto ?? -2;
      add(o, m.type === 'njf' ? 'njfet' : 'pjfet', [series(o, p.rd, d, `${inner}d`), g, series(o, p.rs, s, `${inner}s`)], { vto, idss: (p.beta ?? 1e-4) * vto * vto, lambda: p.lambda ?? 0 });
      return;
    }
  }
}

/** A model with the parameters that need this subcircuit's parameters evaluated. */
function modelIn(m: SpiceModel, scope: Scope, c: Card): SpiceModel {
  if (m.raw.size === Object.keys(m.params).length) return m;
  const params: Record<string, number> = {};
  for (const [k, v] of m.raw) {
    const x = value(v, scope, c);
    if (x === null) fail(c, `model ${m.name}: ${k} = ${v} is not a number`);
    params[k] = x!;
  }
  return { ...m, params };
}

/** Options of a translation: the part's pin that SPICE node 0 (ground) inside a subcircuit is, if any. */
export type TranslateOptions = { ground?: string };

/** Elements of subcircuit `sub` with its ports on `nodes`; `inner` prefixes the nodes inside it; `args` are the
 *  parameters the X card gives. */
function expand(o: Out, lib: SpiceLib, sub: Subckt, nodes: string[], inner: string, depth: number, args: [string, string][], caller: Scope, opts: TranslateOptions) {
  if (depth > 8) throw new SpiceError(`.subckt ${sub.name}: subcircuits nested too deep`);
  const map = new Map(sub.ports.map((p, k) => [p, nodes[k]]));
  // Parameters: the global ones, the subcircuit's defaults, then the values the X card gives (in the caller's scope).
  const scope: Scope = { params: new Map(lib.scope.params), funcs: new Map(lib.scope.funcs) };
  const at = { line: sub.line };
  assign(scope, sub.defaults, at);
  assign(scope, args, at, caller);
  for (const c of sub.cards) {
    if (c.tokens[0] === '.param') assign(scope, paramPairs(c), c);
    if (c.tokens[0] === '.func') defineFunc(scope, c);
  }
  const node = (c: Card, name: string) => {
    if (map.has(name)) return map.get(name)!;
    if (name === '0' || name === 'gnd') {
      if (opts.ground) return opts.ground;
      fail(c, `node ${name} (ground) inside the subcircuit: make ground one of its pins, or say which pin is ground ("ground" in the part file's model)`);
    }
    return `${inner}${name}`;
  };
  const model = (c: Card, name: string, types: SpiceModel['type'][]) => {
    const m = lib.models.get(name);
    if (!m) fail(c, `model ${name} is not in the file`);
    if (!types.includes(m!.type)) fail(c, `model ${name} is a ${m!.type.toUpperCase()}, this card needs ${types.join('/').toUpperCase()}`);
    return modelIn(m!, scope, c);
  };
  const positive = (c: Card, t: string | undefined, what: string) => {
    const x = value(t, scope, c);
    if (x === null || !(x > 0)) fail(c, `${what} must be a positive number`);
    return x!;
  };
  const number = (c: Card, t: string | undefined, what: string) => {
    const x = value(t, scope, c);
    if (x === null) fail(c, `${what} must be a number`);
    return x!;
  };
  /** Elements by card name in this subcircuit, and references to them resolved at the end (F, H, W, I(), K). */
  const named = new Map<string, number>();
  const refs: { el: number; key: string; name: string; c: Card }[] = [];
  const couplings: { l1: string; l2: string; k: number; c: Card }[] = [];
  /** A behavioural source: the formula with its nodes as pins x0, x1… and its currents as c0, c1… */
  const behavioural = (c: Card, p: string, n: string, mode: 'v' | 'i', tree: Node) => {
    const pins: string[] = [];
    const currents: string[] = [];
    let expr: string;
    try {
      expr = print(fold(tree, scope, (pr) => {
        if (pr.what === 'i') {
          if (!currents.includes(pr.nodes[0])) currents.push(pr.nodes[0]);
          return { ...pr, nodes: [`c${currents.indexOf(pr.nodes[0])}`] };
        }
        return { ...pr, nodes: pr.nodes.map((x) => {
          const at = node(c, x);
          if (!pins.includes(at)) pins.push(at);
          return `x${pins.indexOf(at)}`;
        }) };
      }));
    } catch (e) {
      if (e instanceof ExprError) fail(c, e.message);
      throw e;
    }
    if (pins.length > 32) fail(c, 'the formula reads more than 32 nodes');
    const el = add(o, 'bsource', [p, n, ...pins], { mode, expr: expr! });
    currents.forEach((name, k) => refs.push({ el, key: `c${k}`, name, c }));
    return el;
  };
  /** The formula of E/G/F/H VALUE=, TABLE and POLY(1) forms, or null for the plain linear form. */
  const formulaOf = (c: Card, kind: string): Node | null => {
    const t = c.tokens;
    const rest = t.slice(3);
    const text = c.text.replace(/\n\s*\+/g, ' ').replace(/;.*$/, '');
    try {
      if (rest[0] === 'value' || (rest[0] === '=' && kind !== 'f' && kind !== 'h')) {
        const m = /\bvalue\s*=?\s*(.*)$/is.exec(text) ?? /=\s*(.*)$/s.exec(text);
        return parseExpr(m![1].trim().replace(/^[{']|[}']$/g, ''));
      }
      if (rest[0] === 'table') {
        // TABLE {expr} = (x1, y1) (x2, y2) …
        const m = /\btable\s*(\{[^}]*\}|\S+)\s*=?\s*(.*)$/is.exec(text);
        if (!m) fail(c, 'TABLE is TABLE {expression} = (x1, y1) (x2, y2) …');
        const nums = m![2].replace(/[(),=]/g, ' ').trim().split(/\s+/).filter(Boolean).map((x) => number(c, x, 'a TABLE point'));
        if (nums.length < 4 || nums.length % 2) fail(c, 'TABLE needs at least two (x, y) points');
        const x = parseExpr(m![1].replace(/^[{']|[}']$/g, ''));
        return { k: 'call', name: 'table', args: [x, ...nums.map((v): Node => ({ k: 'num', v }))] };
      }
      if (rest[0] === 'poly') {
        if (rest[1] !== '1') fail(c, `POLY(${rest[1]}) is not supported: only POLY(1), a polynomial of one control`);
        const current = kind === 'f' || kind === 'h';
        const ctl: Node = current ? { k: 'probe', what: 'i', nodes: [rest[2]] } : { k: 'probe', what: 'v', nodes: [rest[2], rest[3]] };
        const coeffs = rest.slice(current ? 3 : 4).map((x) => number(c, x, 'a POLY coefficient'));
        if (!coeffs.length) fail(c, 'POLY(1) needs its coefficients');
        return coeffs.reduce<Node>((sum, a, k) => ({ k: 'bin', op: '+', a: sum, b: { k: 'bin', op: '*', a: { k: 'num', v: a }, b: k ? { k: 'bin', op: '^', a: ctl, b: { k: 'num', v: k } } : { k: 'num', v: 1 } } }), { k: 'num', v: 0 });
      }
      if (rest.includes('laplace') || rest.includes('freq')) fail(c, 'LAPLACE and FREQ sources are not supported');
    } catch (e) {
      if (e instanceof ExprError) fail(c, e.message);
      throw e;
    }
    return null;
  };
  for (const c of sub.cards) {
    const t = c.tokens;
    const name = t[0];
    const own = `${inner}${name}.`;
    if (name.startsWith('.')) {
      if (name === '.ends' || name === '.end' || name === '.param' || name === '.func') continue;
      fail(c, `${name} inside a subcircuit is not supported`);
    }
    switch (name[0]) {
      case 'r':
        if (t.length < 4) fail(c, 'R card is R<name> n1 n2 value');
        add(o, 'resistor', [node(c, t[1]), node(c, t[2])], { resistance: positive(c, t[3] === 'r' && t[4] === '=' ? t[5] : t[3], 'resistance') });
        break;
      case 'c':
        if (t.length < 4) fail(c, 'C card is C<name> n1 n2 value');
        add(o, 'capacitor', [node(c, t[1]), node(c, t[2])], { capacitance: positive(c, t[3] === 'c' && t[4] === '=' ? t[5] : t[3], 'capacitance') });
        break;
      case 'l':
        if (t.length < 4) fail(c, 'L card is L<name> n1 n2 value');
        named.set(name, add(o, 'inductor', [node(c, t[1]), node(c, t[2])], { inductance: positive(c, t[3] === 'l' && t[4] === '=' ? t[5] : t[3], 'inductance') }));
        break;
      case 'k': {
        if (t.length < 4) fail(c, 'K card is K<name> L1 L2 coefficient');
        const k = number(c, t[3], 'the coupling');
        if (!(k > 0 && k <= 1)) fail(c, 'the coupling must be above 0 and at most 1');
        couplings.push({ l1: t[1], l2: t[2], k, c });
        break;
      }
      case 'v': {
        if (t.length < 4) fail(c, 'V card is V<name> n+ n- [DC] value');
        const [p, n] = [node(c, t[1]), node(c, t[2])];
        const rest = t.slice(3).filter((x, k, all) => !(x === 'ac' || all[k - 1] === 'ac' || (all[k - 2] === 'ac' && spiceNumber(x) !== null)));
        if (t.includes('ac')) o.notes.push(`line ${c.line}: AC value of ${name.toUpperCase()} ignored`);
        const kind = rest.find((x) => ['sin', 'pulse', 'pwl', 'exp', 'sffm'].includes(x));
        if (kind === 'sin') {
          const a = rest.slice(rest.indexOf('sin') + 1).map((x) => number(c, x, 'a SIN value'));
          if (a.length < 3 || !(a[2] > 0)) fail(c, 'SIN needs (offset amplitude frequency [delay]) with a positive frequency');
          named.set(name, add(o, 'signal_gen', [p, n], { waveform: 'sine', offset: a[0], amplitude: Math.abs(a[1]), frequency: a[2], delay: a[3] ?? 0, ...(a[1] < 0 ? { phaseDeg: 180 } : {}), enabled: 1, rSource: 0 }));
        } else if (kind === 'pulse') {
          const a = rest.slice(rest.indexOf('pulse') + 1).map((x) => number(c, x, 'a PULSE value'));
          if (a.length < 7) fail(c, 'PULSE needs all seven values (v1 v2 delay rise fall width period)');
          const [v1, v2, td, tr, tf, pw, per] = a;
          named.set(name, add(o, 'pulse_source', [p, n], { v1, v2, td, tr, tf, pw, per }));
        } else if (kind) fail(c, `${kind.toUpperCase()} sources are not supported (DC, SIN and PULSE are)`);
        else {
          const v = number(c, rest[0] === 'dc' ? rest[1] : rest[0] ?? '0', 'the voltage');
          named.set(name, add(o, 'voltage_source', [p, n], { voltage: v }));
        }
        break;
      }
      case 'i': {
        if (t.length < 4) fail(c, 'I card is I<name> n+ n- [DC] value');
        const rest = t.slice(3).filter((x, k, all) => !(x === 'ac' || all[k - 1] === 'ac'));
        if (rest.some((x) => ['sin', 'pulse', 'pwl', 'exp', 'sffm'].includes(x))) fail(c, 'only DC current sources are supported');
        const i = number(c, rest[0] === 'dc' ? rest[1] : rest[0], 'the current');
        // SPICE: the current flows from n+ through the source to n-; the engine's source drives it out of `pos`.
        add(o, 'current_source', [node(c, t[2]), node(c, t[1])], { current: i });
        break;
      }
      case 'e':
      case 'g': {
        if (t.length < 4) fail(c, `${name[0].toUpperCase()} card is ${name[0].toUpperCase()}<name> n+ n- nc+ nc- gain`);
        const [p, n] = [node(c, t[1]), node(c, t[2])];
        const f = formulaOf(c, name[0]);
        if (f) named.set(name, behavioural(c, p, n, name[0] === 'e' ? 'v' : 'i', f));
        else {
          if (t.length < 6) fail(c, `${name[0].toUpperCase()} card is ${name[0].toUpperCase()}<name> n+ n- nc+ nc- gain`);
          const g = number(c, t[5], 'the gain');
          named.set(name, add(o, name[0] === 'e' ? 'vcvs' : 'vccs', [p, n, node(c, t[3]), node(c, t[4])], name[0] === 'e' ? { gain: g } : { gm: g }));
        }
        break;
      }
      case 'f':
      case 'h': {
        if (t.length < 5) fail(c, `${name[0].toUpperCase()} card is ${name[0].toUpperCase()}<name> n+ n- vsource gain`);
        const [p, n] = [node(c, t[1]), node(c, t[2])];
        const f = formulaOf(c, name[0]);
        if (f) named.set(name, behavioural(c, p, n, name[0] === 'h' ? 'v' : 'i', f));
        else {
          const g = number(c, t[4], 'the gain');
          const el = add(o, name[0] === 'f' ? 'cccs' : 'ccvs', [p, n], name[0] === 'f' ? { gain: g } : { r: g });
          refs.push({ el, key: 'ctrl', name: t[3], c });
          named.set(name, el);
        }
        break;
      }
      case 'b': {
        if (t.length < 4) fail(c, 'B card is B<name> n+ n- V={expression} or I={expression}');
        const text = c.text.replace(/\n\s*\+/g, ' ').replace(/;.*$/, '');
        const m = /^\s*\S+\s+\S+\s+\S+\s+([vi])\s*=\s*(.+)$/is.exec(text);
        if (!m) fail(c, 'B card is B<name> n+ n- V={expression} or I={expression}');
        let tree: Node;
        try {
          tree = parseExpr(m![2].trim().replace(/^[{']|[}']$/g, ''));
        } catch (e) {
          if (e instanceof ExprError) fail(c, e.message);
          throw e;
        }
        named.set(name, behavioural(c, node(c, t[1]), node(c, t[2]), m![1].toLowerCase() as 'v' | 'i', tree!));
        break;
      }
      case 's': {
        if (t.length < 6) fail(c, 'S card is S<name> n+ n- nc+ nc- model');
        const m = model(c, t[5], ['sw']);
        if (m.params.vh && m.params.vh > 0) o.notes.push(`.model ${m.shown}: hysteresis VH is run as a smooth change over VH (the switch does not stay in its state)`);
        add(o, 'vswitch', [node(c, t[1]), node(c, t[2]), node(c, t[3]), node(c, t[4])], { vt: m.params.vt ?? 0, vh: m.params.vh ?? 0, ron: m.params.ron ?? 1, roff: m.params.roff ?? 1e12 });
        break;
      }
      case 'w': {
        if (t.length < 5) fail(c, 'W card is W<name> n+ n- vsource model');
        const m = model(c, t[4], ['csw']);
        const el = add(o, 'cswitch', [node(c, t[1]), node(c, t[2])], { vt: m.params.it ?? 0, vh: m.params.ih ?? 0, ron: m.params.ron ?? 1, roff: m.params.roff ?? 1e12 });
        refs.push({ el, key: 'ctrl', name: t[3], c });
        break;
      }
      case 'd':
        if (t.length < 4) fail(c, 'D card is D<name> n+ n- model');
        device(o, model(c, t[3], ['d']), [node(c, t[1]), node(c, t[2])], own);
        break;
      case 'q': {
        // An optional substrate node before the model is ignored.
        const end = t.findIndex((x, k) => k > 3 && lib.models.has(x));
        if (end !== 4 && end !== 5) fail(c, 'Q card is Q<name> nc nb ne [ns] model');
        if (end === 5) o.notes.push(`line ${c.line}: substrate node of ${name.toUpperCase()} ignored`);
        device(o, model(c, t[end], ['npn', 'pnp']), [node(c, t[1]), node(c, t[2]), node(c, t[3])], own);
        break;
      }
      case 'm': {
        if (t.length < 6) fail(c, 'M card is M<name> nd ng ns nb model [W=w] [L=l]');
        const { kv } = pairs(t, 6);
        const size = { w: kv.has('w') ? (value(kv.get('w'), scope, c) ?? undefined) : undefined, l: kv.has('l') ? (value(kv.get('l'), scope, c) ?? undefined) : undefined };
        if (t[4] !== t[3]) o.notes.push(`line ${c.line}: bulk of ${name.toUpperCase()} is tied to its source (the engine has no bulk pin)`);
        device(o, model(c, t[5], ['nmos', 'pmos']), [node(c, t[1]), node(c, t[2]), node(c, t[3])], own, size);
        break;
      }
      case 'j':
        if (t.length < 5) fail(c, 'J card is J<name> nd ng ns model');
        device(o, model(c, t[4], ['njf', 'pjf']), [node(c, t[1]), node(c, t[2]), node(c, t[3])], own);
        break;
      case 'x': {
        // X<name> nodes… subckt [params:] [k=v …]
        let end = t.indexOf('params:');
        if (end < 0) end = t.findIndex((_, k) => k > 1 && t[k + 1] === '=');
        if (end < 0) end = t.length;
        const target = lib.subckts.get(t[end - 1]);
        if (!target) fail(c, `subcircuit ${t[end - 1]} is not in the file`);
        const nodesHere = t.slice(1, end - 1);
        if (nodesHere.length !== target!.ports.length) fail(c, `subcircuit ${target!.name} has ${target!.ports.length} pins, the X card gives ${nodesHere.length}`);
        expand(o, lib, target!, nodesHere.map((a) => node(c, a)), own, depth + 1, [...pairs(t, end).kv], scope, opts);
        break;
      }
      default:
        fail(c, `${name[0].toUpperCase()} cards are not supported (supported: R, C, L, K, V, I, D, Q, M, J, X, E, F, G, H, B, S, W)`);
    }
  }
  for (const r of refs) {
    const k = named.get(r.name);
    if (k === undefined) fail(r.c, `${r.name.toUpperCase()} is not a source in this subcircuit (the current it reads must be a V source or E, H, B source)`);
    const el = o.elements[k!]!;
    if (!['voltage_source', 'signal_gen', 'pulse_source', 'vcvs', 'ccvs'].includes(el.kind) && !(el.kind === 'bsource' && el.params.mode === 'v'))
      fail(r.c, `${r.name.toUpperCase()} has no current of its own to read: use a 0 V source in series`);
    o.elements[r.el]!.params[r.key] = k!;
  }
  for (const k of couplings) {
    const [a, b] = [named.get(k.l1), named.get(k.l2)];
    if (a === undefined || b === undefined || o.elements[a]?.kind !== 'inductor' || o.elements[b]?.kind !== 'inductor')
      fail(k.c, `${k.l1.toUpperCase()} and ${k.l2.toUpperCase()} must be two inductors of this subcircuit (each coupled once)`);
    const [l1, l2] = [o.elements[a!]!, o.elements[b!]!];
    o.elements[a!] = { kind: 'coupled_inductor', pins: [...l1.pins, ...l2.pins], params: { l1: l1.params.inductance, l2: l2.params.inductance, k: k.k } };
    o.elements[b!] = null;
  }
}

/** The elements without the ones taken out, with references between them (`ctrl`, `c0`…) renumbered. */
function compact(list: (SimElement | null)[]): SimElement[] {
  const at: number[] = [];
  let n = 0;
  list.forEach((e, k) => (at[k] = e ? n++ : -1));
  return list.filter((e): e is SimElement => !!e).map((e) => {
    for (const key of Object.keys(e.params)) if (/^(ctrl|c\d+)$/.test(key) && typeof e.params[key] === 'number') e.params[key] = at[e.params[key] as number];
    return e;
  });
}

/** What a SPICE model or subcircuit is made of on the part's pins. `use`: the model or subcircuit (default: the
 *  only subcircuit, else the first model); `pins`: the part's pins in the order of the SPICE nodes. Nodes inside the
 *  part are named `~…`. */
export function translate(text: string, pins: string[], use?: string, size: { w?: number; l?: number } = {}, opts: TranslateOptions & { files?: Files } = {}): { elements: SimElement[]; notes: string[] } & { type: ModelType | 'subckt'; name: string } {
  const lib = parseSpice(text, opts.files);
  const o: Out = { elements: [], notes: [...lib.notes] };
  const key = use?.toLowerCase();
  const sub = key ? lib.subckts.get(key) : lib.subckts.size === 1 ? [...lib.subckts.values()][0] : undefined;
  const model = !sub ? (key ? lib.models.get(key) : [...lib.models.values()].find((m) => m.type in MODEL_PINS)) : undefined;
  if (sub) {
    if (pins.length !== sub.ports.length) throw new SpiceError(`.subckt ${sub.name} has ${sub.ports.length} pins, the part has ${pins.length}`);
    expand(o, lib, sub, pins, '~', 0, [], lib.scope, opts);
    return { elements: compact(o.elements), notes: o.notes, type: 'subckt', name: sub.name };
  }
  if (!model) throw new SpiceError(use ? `There is no model or subcircuit named ${use} in the SPICE text.` : 'The SPICE text has no .model or .subckt in it.');
  if (!(model.type in MODEL_PINS)) throw new SpiceError(`.model ${model.name} is a switch model: it is used by S or W cards inside a subcircuit`);
  const need = MODEL_PINS[model.type as ModelType].length;
  if (pins.length !== need) throw new SpiceError(`.model ${model.name} (${model.type.toUpperCase()}) needs ${need} pins, the part has ${pins.length}`);
  device(o, model, pins, '~', size);
  return { elements: compact(o.elements), notes: o.notes, type: model.type as ModelType, name: model.name };
}
