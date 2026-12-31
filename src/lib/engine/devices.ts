// Elements the Brownout engine does not have, added through its device registry: the controlled sources of SPICE
// (E, G, F, H), behavioural sources (B, and E/G/F/H written with VALUE=, TABLE or POLY) and switches controlled by a
// voltage (S) or a current (W), and one op-amp with its own values (opamp.ts). SPICE subcircuits of op-amps and regulators are built from these.
//
// Conventions, as in SPICE: a current source's current flows from its first pin through it to its second; a voltage
// source's branch current flows into its first pin. A current control `ctrl` names the engine element (a voltage
// source or another branch element) whose branch current is read.
import { registerDeviceModel, getDeviceModel, type DeviceModel, type DeviceComponent } from 'brownout';
import { compile, parse, emptyScope, type Compiled } from '../partfile/expr';
import { opampUnit, OPAMP_UNIT_PINS } from './opamp';
import { DRIVE_PINS, i2cModule, MODULE_PINS, moduleDrive, moduleOut, OUT_PINS } from './module';
import { thyristor, THYRISTOR_PINS } from './thyristor';
import { SWITCHERS, SWITCHER_PINS } from './switcher';

/** Pin names of each kind; behavioural sources have `p`, `n` and then one pin per node their formula reads. */
export const DEVICE_PINS: Record<string, string[]> = {
  vcvs: ['p', 'n', 'cp', 'cn'],
  vccs: ['p', 'n', 'cp', 'cn'],
  cccs: ['p', 'n'],
  ccvs: ['p', 'n'],
  vswitch: ['p', 'n', 'cp', 'cn'],
  cswitch: ['p', 'n'],
  bsource: ['p', 'n', ...Array.from({ length: 32 }, (_, k) => `x${k}`)],
  // One op-amp with its own values (engine/opamp.ts).
  opamp_unit: OPAMP_UNIT_PINS,
  // Supply and bus pins of an I²C module (engine/module.ts).
  i2c_module: MODULE_PINS,
  module_out: OUT_PINS,
  module_drive: DRIVE_PINS,
  // Thyristors, triacs and diacs (engine/thyristor.ts).
  thyristor: THYRISTOR_PINS,
  // Switching controllers, the CD4046, varactor and inrush limiter (engine/switcher.ts).
  ...SWITCHER_PINS,
};
/** Kinds whose element lists only the pins it uses (behavioural sources). */
export const VARIADIC = new Set(['bsource']);

type Ctx = { pinNode(id: string, pin: string): number; vsrcRow(key: string): number | undefined };
type Mna = { add(r: number, c: number, v: number): void };
const num = (c: DeviceComponent, k: string, d = 0) => {
  const v = Number(c.params[k] ?? d);
  return Number.isFinite(v) ? v : d;
};
const nodes = (ctx: Ctx, c: DeviceComponent) => c.pins.map((p) => ctx.pinNode(c.id, p.id));
/** Adds v at (r, c) unless either is ground (-1). */
const put = (m: Mna, r: number, c: number, v: number) => {
  if (r >= 0 && c >= 0 && v !== 0) m.add(r, c, v);
};
const rhs = (m: { addB(r: number, v: number): void }, r: number, v: number) => {
  if (r >= 0 && v !== 0) m.addB(r, v);
};
const at = (x: Float64Array, r: number | undefined) => (r === undefined || r < 0 ? 0 : x[r]);
/** Row of the branch current an element reads (F, H, W, I() in a formula). */
const ctrlRow = (ctx: Ctx, c: DeviceComponent, key = 'ctrl') => {
  const id = c.params[key];
  return typeof id === 'string' ? (ctx.vsrcRow(id) ?? -1) : -1;
};

/** A conductance `g` from (a, b) controlled by (c, d): the current g·(Vc − Vd) leaves a and enters b. */
function transconductance(m: Mna, a: number, b: number, c: number, d: number, g: number) {
  put(m, a, c, g);
  put(m, a, d, -g);
  put(m, b, c, -g);
  put(m, b, d, g);
}
/** The same for the AC system (real gain). */
type Ac = { addAc(r: number, c: number, re: number, im: number): void };
const acPut = (a: Ac, r: number, c: number, v: number) => {
  if (r >= 0 && c >= 0 && v !== 0) a.addAc(r, c, v, 0);
};
const asMna = (a: Ac): Mna => ({ add: (r, c, v) => acPut(a, r, c, v) });

const vcvs: DeviceModel = {
  kinds: ['vcvs'],
  branchRows: (c) => [c.id],
  stamp(ctx, c) {
    const [p, n, cp, cn] = nodes(ctx, c);
    const k = ctx.vsrcRow(c.id)!;
    const g = num(c, 'gain');
    vsrcRows(ctx.mna, p, n, k);
    put(ctx.mna, k, cp, -g);
    put(ctx.mna, k, cn, g);
  },
  updateCurrent(ctx, c, x) {
    ctx.setElementCurrent(c.id, at(x, ctx.vsrcRow(c.id)));
  },
  acStamp(ctx, c, ac) {
    const [p, n, cp, cn] = nodes(ctx, c);
    const k = ctx.vsrcRow(c.id)!;
    const g = num(c, 'gain');
    vsrcRows(asMna(ac), p, n, k);
    acPut(ac, k, cp, -g);
    acPut(ac, k, cn, g);
  },
};
/** The rows of a voltage source with branch k between p and n: its current enters p, and V(p) − V(n) = … */
function vsrcRows(m: Mna, p: number, n: number, k: number) {
  put(m, p, k, 1);
  put(m, n, k, -1);
  put(m, k, p, 1);
  put(m, k, n, -1);
}

const vccs: DeviceModel = {
  kinds: ['vccs'],
  galvanicGroups: () => [['p', 'n'], ['cp', 'cn']],
  stamp(ctx, c) {
    const [p, n, cp, cn] = nodes(ctx, c);
    transconductance(ctx.mna, p, n, cp, cn, num(c, 'gm'));
  },
  updateCurrent(ctx, c, x) {
    const [, , cp, cn] = nodes(ctx, c);
    ctx.setElementCurrent(c.id, num(c, 'gm') * (ctx.vAt(x, cp) - ctx.vAt(x, cn)));
  },
  acStamp(ctx, c, ac) {
    const [p, n, cp, cn] = nodes(ctx, c);
    transconductance(asMna(ac), p, n, cp, cn, num(c, 'gm'));
  },
};

const cccs: DeviceModel = {
  kinds: ['cccs'],
  stamp(ctx, c) {
    const [p, n] = nodes(ctx, c);
    const j = ctrlRow(ctx, c);
    put(ctx.mna, p, j, num(c, 'gain'));
    put(ctx.mna, n, j, -num(c, 'gain'));
  },
  updateCurrent(ctx, c, x) {
    ctx.setElementCurrent(c.id, num(c, 'gain') * at(x, ctrlRow(ctx, c)));
  },
  acStamp(ctx, c, ac) {
    const [p, n] = nodes(ctx, c);
    const j = ctrlRow(ctx, c);
    acPut(ac, p, j, num(c, 'gain'));
    acPut(ac, n, j, -num(c, 'gain'));
  },
};

const ccvs: DeviceModel = {
  kinds: ['ccvs'],
  branchRows: (c) => [c.id],
  stamp(ctx, c) {
    const [p, n] = nodes(ctx, c);
    const k = ctx.vsrcRow(c.id)!;
    vsrcRows(ctx.mna, p, n, k);
    put(ctx.mna, k, ctrlRow(ctx, c), -num(c, 'r'));
  },
  updateCurrent(ctx, c, x) {
    ctx.setElementCurrent(c.id, at(x, ctx.vsrcRow(c.id)));
  },
  acStamp(ctx, c, ac) {
    const [p, n] = nodes(ctx, c);
    const k = ctx.vsrcRow(c.id)!;
    vsrcRows(asMna(ac), p, n, k);
    acPut(ac, k, ctrlRow(ctx, c), -num(c, 'r'));
  },
};

// Switches: the conductance moves smoothly (in log scale) from 1/ROFF to 1/RON around the threshold VT, over the
// hysteresis width VH (at least 10 mV, or 10 µA for W), so Newton's method sees a slope instead of a jump.
// Hysteresis itself (the switch keeping its state between VT − VH and VT + VH) is not modelled.
function switchG(c: DeviceComponent, ctl: number, unit: number) {
  const ron = Math.max(num(c, 'ron', 1), 1e-6);
  const roff = Math.max(num(c, 'roff', 1e12), ron * 1.0001);
  const w = Math.max(Math.abs(num(c, 'vh')), unit);
  const s = 0.5 * (1 + Math.tanh((ctl - num(c, 'vt')) / w));
  const ds = (0.5 * (1 - Math.tanh((ctl - num(c, 'vt')) / w) ** 2)) / w;
  const lo = Math.log(1 / roff);
  const span = Math.log(1 / ron) - lo;
  const g = Math.exp(lo + span * s);
  return { g, dg: g * span * ds };
}
function switchStamp(m: Mna & { addB(r: number, v: number): void }, p: number, n: number, ctlRows: [number, number], ctl: number, vd: number, g: number, dg: number) {
  // i = g(ctl)·vd, linearized: i ≈ g·vd + dg·vd·(ctl − ctl0).
  put(m, p, p, g);
  put(m, p, n, -g);
  put(m, n, p, -g);
  put(m, n, n, g);
  const [a, b] = ctlRows;
  put(m, p, a, dg * vd);
  put(m, n, a, -dg * vd);
  put(m, p, b, -dg * vd);
  put(m, n, b, dg * vd);
  rhs(m, p, dg * vd * ctl);
  rhs(m, n, -dg * vd * ctl);
}
const vswitch: DeviceModel = {
  kinds: ['vswitch'],
  galvanicGroups: () => [['p', 'n'], ['cp', 'cn']],
  stamp(ctx, c, x) {
    const [p, n, cp, cn] = nodes(ctx, c);
    const ctl = ctx.vAt(x, cp) - ctx.vAt(x, cn);
    const { g, dg } = switchG(c, ctl, 0.01);
    switchStamp(ctx.mna, p, n, [cp, cn], ctl, ctx.vAt(x, p) - ctx.vAt(x, n), g, dg);
  },
  updateCurrent(ctx, c, x) {
    const [p, n, cp, cn] = nodes(ctx, c);
    ctx.setElementCurrent(c.id, switchG(c, ctx.vAt(x, cp) - ctx.vAt(x, cn), 0.01).g * (ctx.vAt(x, p) - ctx.vAt(x, n)));
  },
  acStamp(ctx, c, ac) {
    const [p, n, cp, cn] = nodes(ctx, c);
    const v = (r: number) => (r < 0 ? 0 : ctx.opVoltage(r));
    const { g, dg } = switchG(c, v(cp) - v(cn), 0.01);
    const m = asMna(ac);
    transconductance(m, p, n, p, n, g);
    transconductance(m, p, n, cp, cn, dg * (v(p) - v(n)));
  },
};
const cswitch: DeviceModel = {
  kinds: ['cswitch'],
  stamp(ctx, c, x) {
    const [p, n] = nodes(ctx, c);
    const j = ctrlRow(ctx, c);
    const ctl = at(x, j);
    const { g, dg } = switchG(c, ctl, 1e-5);
    switchStamp(ctx.mna, p, n, [j, -1], ctl, ctx.vAt(x, p) - ctx.vAt(x, n), g, dg);
  },
  updateCurrent(ctx, c, x) {
    const [p, n] = nodes(ctx, c);
    ctx.setElementCurrent(c.id, switchG(c, at(x, ctrlRow(ctx, c)), 1e-5).g * (ctx.vAt(x, p) - ctx.vAt(x, n)));
  },
  acStamp(ctx, c, ac) {
    const [p, n] = nodes(ctx, c);
    const j = ctrlRow(ctx, c);
    const v = (r: number) => (r < 0 ? 0 : ctx.opVoltage(r));
    const { g, dg } = switchG(c, v(j), 1e-5);
    const m = asMna(ac);
    transconductance(m, p, n, p, n, g);
    put(m, p, j, dg * (v(p) - v(n)));
    put(m, n, j, -dg * (v(p) - v(n)));
  },
};

// Behavioural sources. The formula (`expr`, with parameters already replaced by numbers) reads V(xk) or V(xk,xj)
// of the element's own pins x0, x1… and I(ck), the branch current of the element named in param `ck`.
// `mode`: 'v' (a voltage source, with its own branch current) or 'i' (a current source).
const compiled = new Map<string, Compiled>();
function formula(c: DeviceComponent) {
  const src = String(c.params.expr ?? '0');
  let f = compiled.get(src);
  if (!f) {
    f = compile(parse(src), emptyScope());
    if (compiled.size > 500) compiled.clear();
    compiled.set(src, f);
  }
  return f;
}
/** The matrix rows of the unknowns a formula reads: [plus, minus] for each (minus -1 for a node voltage). */
function probeRows(ctx: Ctx, c: DeviceComponent, f: Compiled): [number, number][] {
  return f.probes.map((p) => {
    if (p.what === 'i') return [ctrlRow(ctx, c, p.nodes[0]), -1];
    return [ctx.pinNode(c.id, p.nodes[0]), p.nodes[1] ? ctx.pinNode(c.id, p.nodes[1]) : -1];
  });
}
function evalAt(f: Compiled, rows: [number, number][], v: (r: number) => number) {
  const xs = rows.map(([a, b]) => v(a) - v(b));
  const r = f.eval(xs);
  const ok = Number.isFinite(r.v);
  return { xs, v: ok ? r.v : 0, d: ok ? r.d.map((d) => (Number.isFinite(d) ? d : 0)) : r.d.map(() => 0) };
}
/** Newton damping for formulas with corners (min, max, limit) and steep curves: the last point each source was
 *  linearized at. When the formula at the new guess is far from what the tangent at the last point predicted, the
 *  source is evaluated halfway between them instead (and the engine told the iteration was limited, so it does not
 *  stop there). A high-gain loop through a limiter (an op-amp's slew rate) then settles instead of jumping from one
 *  limit to the other at every iteration. */
const lastPoint = new Map<string, { xs: number[]; v: number; d: Float64Array }>();
function damped(ctx: { markJunctionLimitedThisIteration(): void }, c: DeviceComponent, f: Compiled, rows: [number, number][], x: Float64Array) {
  let at = evalAt(f, rows, (r) => (r < 0 ? 0 : x[r]));
  const old = lastPoint.get(c.id);
  if (old && old.xs.length === at.xs.length) {
    let predicted = old.v;
    at.xs.forEach((xk, k) => (predicted += old.d[k] * (xk - old.xs[k])));
    const miss = Math.abs(at.v - predicted);
    const moved = Math.abs(at.v - old.v) + Math.abs(predicted - old.v);
    if (miss > 0.25 * moved + 1e-9 * (1 + Math.abs(at.v))) {
      const mid = at.xs.map((xk, k) => old.xs[k] + 0.5 * (xk - old.xs[k]));
      const r = f.eval(mid);
      if (Number.isFinite(r.v)) {
        at = { xs: mid, v: r.v, d: r.d.map((dd) => (Number.isFinite(dd) ? dd : 0)) };
        ctx.markJunctionLimitedThisIteration();
      }
    }
  }
  lastPoint.set(c.id, { xs: at.xs, v: at.v, d: at.d });
  if (lastPoint.size > 5000) lastPoint.clear();
  return at;
}

const bsource: DeviceModel = {
  kinds: ['bsource'],
  branchRows: (c) => (c.params.mode === 'v' ? [c.id] : []),
  stamp(ctx, c, x) {
    const [p, n] = nodes(ctx, c);
    const f = formula(c);
    const rows = probeRows(ctx, c, f);
    const { xs, v, d } = damped(ctx, c, f, rows, x);
    // f(x) ≈ f0 + Σ dk·(xk − xk0) = Σ dk·xk + (f0 − Σ dk·xk0)
    let c0 = v;
    xs.forEach((xk, k) => (c0 -= d[k] * xk));
    const m = ctx.mna;
    if (c.params.mode === 'v') {
      const k = ctx.vsrcRow(c.id)!;
      vsrcRows(m, p, n, k);
      rows.forEach(([a, b], j) => (put(m, k, a, -d[j]), put(m, k, b, d[j])));
      rhs(m, k, c0);
    } else {
      rows.forEach(([a, b], j) => {
        put(m, p, a, d[j]);
        put(m, p, b, -d[j]);
        put(m, n, a, -d[j]);
        put(m, n, b, d[j]);
      });
      rhs(m, p, -c0);
      rhs(m, n, c0);
    }
  },
  updateCurrent(ctx, c, x) {
    if (c.params.mode === 'v') return ctx.setElementCurrent(c.id, at(x, ctx.vsrcRow(c.id)));
    const f = formula(c);
    ctx.setElementCurrent(c.id, evalAt(f, probeRows(ctx, c, f), (r) => (r < 0 ? 0 : x[r])).v);
  },
  acStamp(ctx, c, ac) {
    const [p, n] = nodes(ctx, c);
    const f = formula(c);
    const rows = probeRows(ctx, c, f);
    const { d } = evalAt(f, rows, (r) => (r < 0 ? 0 : ctx.opVoltage(r)));
    const m = asMna(ac);
    if (c.params.mode === 'v') {
      const k = ctx.vsrcRow(c.id)!;
      vsrcRows(m, p, n, k);
      rows.forEach(([a, b], j) => (put(m, k, a, -d[j]), put(m, k, b, d[j])));
    } else
      rows.forEach(([a, b], j) => {
        put(m, p, a, d[j]);
        put(m, p, b, -d[j]);
        put(m, n, a, -d[j]);
        put(m, n, b, d[j]);
      });
  },
};

let done = false;
/** Registers the elements with the engine (once; the registry refuses a kind twice). */
export function registerDevices() {
  if (done) return;
  done = true;
  for (const m of [vcvs, vccs, cccs, ccvs, vswitch, cswitch, bsource, opampUnit, i2cModule, moduleOut, moduleDrive, thyristor, ...SWITCHERS]) if (!getDeviceModel(m.kinds[0])) registerDeviceModel(m);
}
registerDevices();
