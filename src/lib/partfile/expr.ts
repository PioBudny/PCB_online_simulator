// Expressions of SPICE libraries: `.param` values, `{…}` in cards, `.func` bodies and the formulas of behavioural
// sources (B cards, E/G with VALUE=). Parsed by hand into a tree, never with `eval`.
//
// Two ways to evaluate a tree:
//   - `constant(tree, scope)`: a number, with parameters and user functions from the scope (a `.param` value);
//   - `compile(tree, scope, vars)`: a function of the circuit's unknowns (node voltages V(a), V(a,b) and branch
//     currents I(vname)) that also gives its derivatives, for Newton's method in the engine (forward-mode automatic
//     differentiation). Corners (abs, min, max, limit) are rounded off over a few microvolts so Newton's method
//     does not jump back and forth across them.
import { spiceNumber } from './numbers';

export class ExprError extends Error {}

export type Node =
  | { k: 'num'; v: number }
  | { k: 'id'; name: string }
  | { k: 'call'; name: string; args: Node[] }
  /** V(a), V(a,b), I(vname): an unknown of the circuit. */
  | { k: 'probe'; what: 'v' | 'i'; nodes: string[] }
  | { k: 'un'; op: string; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'if'; c: Node; a: Node; b: Node };

/** A user function from `.func name(args) = body`. */
export type Func = { args: string[]; body: Node };
/** Parameters (numbers) and user functions known where an expression is evaluated. */
export type Scope = { params: Map<string, number>; funcs: Map<string, Func> };
export const emptyScope = (): Scope => ({ params: new Map(), funcs: new Map() });

type Tok = { t: 'num' | 'id' | 'op'; s: string };

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const num = /^(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?(?:meg|mil|[fpnumkgt])?[a-z]*/i.exec(src.slice(i));
    if (num) {
      out.push({ t: 'num', s: num[0] });
      i += num[0].length;
      continue;
    }
    const id = /^[a-z_$][\w$.#]*/i.exec(src.slice(i));
    if (id) {
      out.push({ t: 'id', s: id[0].toLowerCase() });
      i += id[0].length;
      continue;
    }
    const op = /^(\*\*|==|!=|<>|<=|>=|&&|\|\||[-+*/^()<>,?:!])/.exec(src.slice(i));
    if (!op) throw new ExprError(`unexpected "${c}" in the expression ${src}`);
    out.push({ t: 'op', s: op[0] === '<>' ? '!=' : op[0] });
    i += op[0].length;
  }
  return out;
}

/** Parses an expression (without its braces or quotes). */
export function parse(src: string): Node {
  const t = lex(src);
  let p = 0;
  const peek = () => t[p];
  const isOp = (s: string) => t[p]?.t === 'op' && t[p].s === s;
  const want = (s: string) => {
    if (!isOp(s)) throw new ExprError(`"${s}" expected in the expression ${src}`);
    p++;
  };
  const ternary = (): Node => {
    const c = or();
    if (!isOp('?')) return c;
    p++;
    const a = ternary();
    want(':');
    return { k: 'if', c, a, b: ternary() };
  };
  const left = (next: () => Node, ops: string[]) => (): Node => {
    let a = next();
    while (peek()?.t === 'op' && ops.includes(peek().s)) {
      const op = t[p++].s;
      a = { k: 'bin', op, a, b: next() };
    }
    return a;
  };
  const unary = (): Node => {
    if (isOp('-') || isOp('+') || isOp('!')) {
      const op = t[p++].s;
      return { k: 'un', op, a: unary() };
    }
    return power();
  };
  // Exponent binds tighter than unary minus on its left (-2^2 = -4) and is right-associative.
  const power = (): Node => {
    const a = atom();
    if (isOp('^') || isOp('**')) {
      p++;
      return { k: 'bin', op: '^', a, b: unary() };
    }
    return a;
  };
  const mul = left(unary, ['*', '/']);
  const add = left(mul, ['+', '-']);
  const cmp = left(add, ['<', '>', '<=', '>=', '==', '!=']);
  const and = left(cmp, ['&&']);
  const or = left(and, ['||']);
  function atom(): Node {
    const tok = t[p++];
    if (!tok) throw new ExprError(`the expression ${src} ends too early`);
    if (tok.t === 'num') {
      const v = spiceNumber(tok.s);
      if (v === null) throw new ExprError(`${tok.s} is not a number`);
      return { k: 'num', v };
    }
    if (tok.t === 'op' && tok.s === '(') {
      const e = ternary();
      want(')');
      return e;
    }
    if (tok.t !== 'id') throw new ExprError(`unexpected "${tok.s}" in the expression ${src}`);
    if (!isOp('(')) return { k: 'id', name: tok.s };
    p++;
    if ((tok.s === 'v' || tok.s === 'i') && peek()?.t !== 'op') {
      // V(node[, node]) and I(vsource): node names may look like numbers (V(3)) or contain dots and hashes.
      const nodes: string[] = [];
      while (!isOp(')')) {
        const n = t[p++];
        if (!n) throw new ExprError(`")" expected in the expression ${src}`);
        if (n.t === 'op' && n.s === ',') continue;
        if (n.t === 'op') throw new ExprError(`unexpected "${n.s}" in ${tok.s.toUpperCase()}(…)`);
        nodes.push(n.s.toLowerCase());
      }
      p++;
      if (!nodes.length || nodes.length > 2 || (tok.s === 'i' && nodes.length !== 1)) throw new ExprError(`${tok.s.toUpperCase()}(…) needs ${tok.s === 'i' ? 'one source' : 'one or two nodes'}`);
      return { k: 'probe', what: tok.s as 'v' | 'i', nodes };
    }
    const args: Node[] = [];
    if (!isOp(')')) {
      args.push(ternary());
      while (isOp(',')) (p++, args.push(ternary()));
    }
    want(')');
    return { k: 'call', name: tok.s, args };
  }
  const tree = ternary();
  if (p < t.length) throw new ExprError(`unexpected "${t[p].s}" in the expression ${src}`);
  return tree;
}

/** Built-in constants. */
const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E, true: 1, false: 0, temp: 27, tnom: 27, boltz: 1.380649e-23, echarge: 1.602176634e-19, kelvin: -273.15 };
/** Built-in functions on plain numbers. */
const MATH: Record<string, (...x: number[]) => number> = {
  abs: Math.abs, sqrt: Math.sqrt, exp: Math.exp, ln: Math.log, log: Math.log, log10: Math.log10,
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, floor: Math.floor, ceil: Math.ceil, int: Math.trunc, nint: Math.round, round: Math.round,
  min: Math.min, max: Math.max, pow: (a, b) => a ** b, pwr: (a, b) => Math.sign(a) * Math.abs(a) ** b, pwrs: (a, b) => Math.sign(a) * Math.abs(a) ** b,
  sgn: Math.sign, sign: (a, b) => (b === undefined ? Math.sign(a) : Math.abs(a) * (b >= 0 ? 1 : -1)),
  u: (a) => (a > 0 ? 1 : 0), stp: (a) => (a > 0 ? 1 : 0), uramp: (a) => Math.max(a, 0),
  limit: (x, a, b) => Math.min(Math.max(x, Math.min(a, b)), Math.max(a, b)),
  if: (c, a, b) => (c ? a : b),
  table: (x, ...xy) => table(x, xy).v,
};

/** Piecewise-linear table y(x) through the points (x1, y1), (x2, y2)… (x rising), flat outside them; and its slope. */
function table(x: number, xy: number[]) {
  const n = Math.floor(xy.length / 2);
  if (!n) return { v: 0, s: 0 };
  if (x <= xy[0]) return { v: xy[1], s: 0 };
  for (let k = 1; k < n; k++)
    if (x <= xy[2 * k]) {
      const [x0, y0, x1, y1] = [xy[2 * k - 2], xy[2 * k - 1], xy[2 * k], xy[2 * k + 1]];
      const s = x1 > x0 ? (y1 - y0) / (x1 - x0) : 0;
      return { v: y0 + s * (x - x0), s };
    }
  return { v: xy[2 * n - 1], s: 0 };
}
const MAX_DEPTH = 64;

/** The value of an expression with only parameters in it. */
export function constant(n: Node, scope: Scope, depth = 0): number {
  if (depth > MAX_DEPTH) throw new ExprError('functions call each other too deep');
  const r = (x: Node) => constant(x, scope, depth + 1);
  switch (n.k) {
    case 'num':
      return n.v;
    case 'id': {
      const v = scope.params.get(n.name) ?? CONSTANTS[n.name];
      if (v === undefined) throw new ExprError(`unknown parameter ${n.name}`);
      return v;
    }
    case 'probe':
      throw new ExprError(`${n.what.toUpperCase()}(${n.nodes.join(',')}) is only allowed in a behavioural source`);
    case 'un':
      return n.op === '-' ? -r(n.a) : n.op === '!' ? +!r(n.a) : r(n.a);
    case 'bin':
      return binop(n.op, r(n.a), r(n.b));
    case 'if':
      return r(n.c) ? r(n.a) : r(n.b);
    case 'call': {
      const user = scope.funcs.get(n.name);
      if (user) {
        if (user.args.length !== n.args.length) throw new ExprError(`${n.name}() takes ${user.args.length} arguments`);
        const params = new Map(scope.params);
        user.args.forEach((a, k) => params.set(a, r(n.args[k])));
        return constant(user.body, { params, funcs: scope.funcs }, depth + 1);
      }
      const f = MATH[n.name];
      if (!f) throw new ExprError(`unknown function ${n.name}()`);
      return f(...n.args.map(r));
    }
  }
}

function binop(op: string, a: number, b: number) {
  switch (op) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '/': return a / b;
    case '^': return a ** b;
    case '<': return +(a < b);
    case '>': return +(a > b);
    case '<=': return +(a <= b);
    case '>=': return +(a >= b);
    case '==': return +(a === b);
    case '!=': return +(a !== b);
    case '&&': return +(!!a && !!b);
    case '||': return +(!!a || !!b);
  }
  throw new ExprError(`unknown operator ${op}`);
}

/** Every V(…) and I(…) an expression reads, after user functions are expanded. */
export function probes(n: Node, scope: Scope, out: { what: 'v' | 'i'; nodes: string[] }[] = [], depth = 0) {
  if (depth > MAX_DEPTH) throw new ExprError('functions call each other too deep');
  if (n.k === 'probe') {
    if (!out.some((p) => p.what === n.what && p.nodes.join() === n.nodes.join())) out.push({ what: n.what, nodes: n.nodes });
  } else if (n.k === 'un') probes(n.a, scope, out, depth + 1);
  else if (n.k === 'bin') (probes(n.a, scope, out, depth + 1), probes(n.b, scope, out, depth + 1));
  else if (n.k === 'if') [n.c, n.a, n.b].forEach((x) => probes(x, scope, out, depth + 1));
  else if (n.k === 'call') {
    n.args.forEach((x) => probes(x, scope, out, depth + 1));
    const user = scope.funcs.get(n.name);
    if (user) probes(user.body, scope, out, depth + 1);
  }
  return out;
}

/** A value and its derivatives by each unknown (null: a constant). */
type Dual = { v: number; d: Float64Array | null };
/** The unknowns a compiled expression reads, in the order of its derivative array: [V(a) or V(a,b) or I(src)]. */
export type Compiled = { probes: { what: 'v' | 'i'; nodes: string[] }[]; eval(x: number[]): { v: number; d: Float64Array } };

/** Width over which corners are rounded off (V or A). */
const SMOOTH = 1e-6;

/** Compiles an expression of the circuit's unknowns; `x[k]` is the value of `probes[k]` when evaluated. */
export function compile(tree: Node, scope: Scope): Compiled {
  const list = probes(tree, scope);
  const n = list.length;
  const key = (p: { what: string; nodes: string[] }) => `${p.what}:${p.nodes.join(',')}`;
  const index = new Map(list.map((p, k) => [key(p), k]));
  const c = (v: number): Dual => ({ v, d: null });
  const lin = (a: Dual, ka: number, b: Dual | null, kb: number, v: number): Dual => {
    if (!a.d && !b?.d) return c(v);
    const d = new Float64Array(n);
    if (a.d) for (let k = 0; k < n; k++) d[k] += ka * a.d[k];
    if (b?.d) for (let k = 0; k < n; k++) d[k] += kb * b.d[k];
    return { v, d };
  };
  /** f(a) with f'(a) = slope. */
  const chain = (a: Dual, v: number, slope: number) => lin(a, slope, null, 0, v);
  const sabs = (a: Dual) => {
    const r = Math.hypot(a.v, SMOOTH);
    return chain(a, r - SMOOTH, a.v / r);
  };
  const smin = (a: Dual, b: Dual) => {
    const diff = lin(a, 1, b, -1, a.v - b.v);
    const s = sabs(diff);
    return lin(lin(a, 1, b, 1, a.v + b.v), 0.5, s, -0.5, (a.v + b.v - s.v) / 2);
  };
  const smax = (a: Dual, b: Dual) => {
    const diff = lin(a, 1, b, -1, a.v - b.v);
    const s = sabs(diff);
    return lin(lin(a, 1, b, 1, a.v + b.v), 0.5, s, 0.5, (a.v + b.v + s.v) / 2);
  };
  const mul = (a: Dual, b: Dual) => lin(a, b.v, b, a.v, a.v * b.v);
  const div = (a: Dual, b: Dual) => lin(a, 1 / b.v, b, -a.v / (b.v * b.v), a.v / b.v);
  const pow = (a: Dual, b: Dual) => {
    const v = a.v ** b.v;
    const da = b.v * a.v ** (b.v - 1);
    const db = a.v > 0 ? v * Math.log(a.v) : 0;
    return lin(a, Number.isFinite(da) ? da : 0, b, db, v);
  };
  const fns: Record<string, (args: Dual[]) => Dual> = {
    abs: ([a]) => sabs(a),
    sqrt: ([a]) => chain(a, Math.sqrt(a.v), a.v > 0 ? 0.5 / Math.sqrt(a.v) : 0),
    exp: ([a]) => {
      // Like SPICE, exp() grows linearly past e^80 so one wild Newton step cannot overflow.
      if (a.v > 80) return chain(a, Math.exp(80) * (1 + a.v - 80), Math.exp(80));
      const e = Math.exp(a.v);
      return chain(a, e, e);
    },
    ln: ([a]) => chain(a, Math.log(a.v), 1 / a.v),
    log: ([a]) => chain(a, Math.log(a.v), 1 / a.v),
    log10: ([a]) => chain(a, Math.log10(a.v), 1 / (a.v * Math.LN10)),
    sin: ([a]) => chain(a, Math.sin(a.v), Math.cos(a.v)),
    cos: ([a]) => chain(a, Math.cos(a.v), -Math.sin(a.v)),
    tan: ([a]) => chain(a, Math.tan(a.v), 1 / Math.cos(a.v) ** 2),
    atan: ([a]) => chain(a, Math.atan(a.v), 1 / (1 + a.v * a.v)),
    sinh: ([a]) => chain(a, Math.sinh(a.v), Math.cosh(a.v)),
    cosh: ([a]) => chain(a, Math.cosh(a.v), Math.sinh(a.v)),
    tanh: ([a]) => chain(a, Math.tanh(a.v), 1 - Math.tanh(a.v) ** 2),
    min: (args) => args.reduce(smin),
    max: (args) => args.reduce(smax),
    limit: ([x, a, b]) => smin(smax(x, a.v < b.v ? a : b), a.v < b.v ? b : a),
    pow: ([a, b]) => pow(a, b),
    pwr: ([a, b]) => {
      const p = pow(sabs(a), b);
      return lin(p, Math.sign(a.v) || 1, null, 0, (Math.sign(a.v) || 1) * p.v);
    },
    uramp: ([a]) => smax(a, c(0)),
    u: ([a]) => c(a.v > 0 ? 1 : 0),
    stp: ([a]) => c(a.v > 0 ? 1 : 0),
    sgn: ([a]) => c(Math.sign(a.v)),
    if: ([cond, a, b]) => (cond.v ? a : b),
    table: ([x, ...xy]) => {
      const t = table(x.v, xy.map((a) => a.v));
      return chain(x, t.v, t.s);
    },
  };
  fns.pwrs = fns.pwr;
  const ev = (t: Node, sc: Scope, x: number[], local: Map<string, Dual> | null, depth: number): Dual => {
    if (depth > MAX_DEPTH) throw new ExprError('functions call each other too deep');
    const r = (y: Node) => ev(y, sc, x, local, depth + 1);
    switch (t.k) {
      case 'num':
        return c(t.v);
      case 'id': {
        const l = local?.get(t.name);
        if (l) return l;
        const v = sc.params.get(t.name) ?? CONSTANTS[t.name];
        if (v === undefined) throw new ExprError(`unknown parameter ${t.name}`);
        return c(v);
      }
      case 'probe': {
        const k = index.get(key(t))!;
        const d = new Float64Array(n);
        d[k] = 1;
        return { v: x[k], d };
      }
      case 'un': {
        const a = r(t.a);
        return t.op === '-' ? lin(a, -1, null, 0, -a.v) : t.op === '!' ? c(+!a.v) : a;
      }
      case 'if':
        return r(t.c).v ? r(t.a) : r(t.b);
      case 'bin': {
        const a = r(t.a);
        const b = r(t.b);
        switch (t.op) {
          case '+': return lin(a, 1, b, 1, a.v + b.v);
          case '-': return lin(a, 1, b, -1, a.v - b.v);
          case '*': return mul(a, b);
          case '/': return div(a, b);
          case '^': return pow(a, b);
          default: return c(binop(t.op, a.v, b.v));
        }
      }
      case 'call': {
        const user = sc.funcs.get(t.name);
        if (user) {
          if (user.args.length !== t.args.length) throw new ExprError(`${t.name}() takes ${user.args.length} arguments`);
          const inner = new Map(user.args.map((a, k) => [a, r(t.args[k])]));
          return ev(user.body, sc, x, inner, depth + 1);
        }
        const f = fns[t.name];
        if (f) return f(t.args.map(r));
        const m = MATH[t.name];
        if (!m) throw new ExprError(`unknown function ${t.name}()`);
        // Any other function of plain numbers: its derivative by a small central difference.
        const args = t.args.map(r);
        const v = m(...args.map((a) => a.v));
        let out: Dual = c(v);
        args.forEach((a, k) => {
          if (!a.d) return;
          const hh = 1e-6 * Math.max(1, Math.abs(a.v));
          const up = args.map((b, j) => (j === k ? b.v + hh : b.v));
          const dn = args.map((b, j) => (j === k ? b.v - hh : b.v));
          out = lin(out, 1, a, (m(...up) - m(...dn)) / (2 * hh), v);
        });
        return out;
      }
    }
  };
  // Check now that every name is known (an unknown parameter is an error when the file is read, not mid-run).
  ev(tree, scope, new Array(n).fill(0), null, 0);
  return {
    probes: list,
    eval(x) {
      const r = ev(tree, scope, x, null, 0);
      return { v: r.v, d: r.d ?? new Float64Array(n) };
    },
  };
}

/** The expression with parameters replaced by their values and user functions written out, so it can be evaluated
 *  without the scope; `probe` renames the unknowns (a node voltage's nodes, a current's source). */
export function fold(n: Node, scope: Scope, probe: (p: Extract<Node, { k: 'probe' }>) => Node = (p) => p, local?: Map<string, Node>, depth = 0): Node {
  if (depth > MAX_DEPTH) throw new ExprError('functions call each other too deep');
  const r = (x: Node) => fold(x, scope, probe, local, depth + 1);
  switch (n.k) {
    case 'num':
      return n;
    case 'id': {
      const l = local?.get(n.name);
      if (l) return l;
      const v = scope.params.get(n.name) ?? CONSTANTS[n.name];
      if (v === undefined) throw new ExprError(`unknown parameter ${n.name}`);
      return { k: 'num', v };
    }
    case 'probe':
      return probe(n);
    case 'un':
      return { ...n, a: r(n.a) };
    case 'bin':
      return { ...n, a: r(n.a), b: r(n.b) };
    case 'if':
      return { k: 'if', c: r(n.c), a: r(n.a), b: r(n.b) };
    case 'call': {
      const user = scope.funcs.get(n.name);
      const args = n.args.map(r);
      if (!user) {
        if (!MATH[n.name] && n.name !== 'table') throw new ExprError(`unknown function ${n.name}()`);
        return { k: 'call', name: n.name, args };
      }
      if (user.args.length !== args.length) throw new ExprError(`${n.name}() takes ${user.args.length} arguments`);
      return fold(user.body, scope, (p) => p, new Map(user.args.map((a, k) => [a, args[k]])), depth + 1);
    }
  }
}

/** Expression text that `parse` reads back to the same tree. */
export function print(n: Node): string {
  switch (n.k) {
    case 'num':
      return n.v < 0 || Object.is(n.v, -0) ? `(${n.v})` : Number.isFinite(n.v) ? String(n.v) : '(1e308*1e308)';
    case 'id':
      return n.name;
    case 'probe':
      return `${n.what}(${n.nodes.join(',')})`;
    case 'un':
      return `(${n.op}${print(n.a)})`;
    case 'bin':
      return `(${print(n.a)}${n.op}${print(n.b)})`;
    case 'if':
      return `(${print(n.c)}?${print(n.a)}:${print(n.b)})`;
    case 'call':
      return `${n.name}(${n.args.map(print).join(',')})`;
  }
}
