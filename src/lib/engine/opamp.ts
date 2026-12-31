// One op-amp as an engine element (`opamp_unit`), for the op-amp models that are not the engine's own LM358:
// TL071/TL072, NE5534/NE5532. It works like the engine's `lm358` element, with the values given per model.
//
// Pins: inp (IN+), inn (IN−), vcc (V+), vee (V−), out. Params (SI units): aol (open-loop gain), gbw (Hz),
// sr (slew rate, V/s), rin (Ω between the inputs), rout (Ω), vhi / vlo (how close the output gets to V+ / V−),
// iq (supply current from V+ to V−), isrc / isnk (output current limits when sourcing / sinking).
//
// How a step is computed (as in the engine's op-amp, so Newton's method sees a linear element):
//   - the gain stage u follows A·(V+ − V−) through the dominant pole (backward Euler), from the value u had at the
//     end of the last accepted step;
//   - that target is kept within ±SR·h of the last value, then between V− + vlo and V+ − vhi;
//   - the output is u behind Rout, or a fixed current when the load wants more than isrc / isnk.
// The limits form an active set: the element is stamped without a limit first and the limit is switched on once
// Newton's solution reaches it; from then on the limited target is a constant (or a rail) for the rest of the step.
// The first solve of a fresh circuit (the engine's 1 ps operating point) has neither pole nor slew rate.
import type { DeviceModel, DeviceComponent } from 'brownout';

export const OPAMP_UNIT_PINS = ['inp', 'inn', 'vcc', 'vee', 'out'];

export type OpampParams = { aol: number; gbw: number; sr: number; rin: number; rout: number; vhi: number; vlo: number; iq: number; isrc: number; isnk: number };
/** Defaults: a typical general-purpose op-amp. */
export const OPAMP_DEFAULTS: OpampParams = { aol: 1e5, gbw: 1e6, sr: 0.5e6, rin: 1e6, rout: 50, vhi: 1.5, vlo: 1.5, iq: 1e-3, isrc: 0.025, isnk: 0.025 };

function paramsOf(c: DeviceComponent): OpampParams {
  const out = { ...OPAMP_DEFAULTS };
  for (const k of Object.keys(out) as (keyof OpampParams)[]) {
    const v = Number(c.params[k]);
    if (c.params[k] !== undefined && Number.isFinite(v) && v >= 0) out[k] = v;
  }
  out.aol = Math.max(1, out.aol);
  out.rout = Math.max(0.01, out.rout);
  return out;
}

/** Committed state: u (gain stage, V), j (output branch current, + into the output), lim (−1 sourcing limit,
 *  +1 sinking limit, 0 none), reg (1 at the V+ limit, 2 at the V− limit, 0 linear). */
type State = { u: number; j: number; lim: number; reg: number };

type Mna = { add(r: number, c: number, v: number): void; addB(r: number, v: number): void };
const put = (m: Mna, r: number, c: number, v: number) => {
  if (r >= 0 && c >= 0 && v !== 0) m.add(r, c, v);
};
const rhs = (m: Mna, r: number, v: number) => {
  if (r >= 0 && v !== 0) m.addB(r, v);
};

type Nodes = { inp: number; inn: number; vcc: number; vee: number; out: number };
const nodesOf = (ctx: { pinNode(id: string, pin: string): number }, c: DeviceComponent): Nodes => ({
  inp: ctx.pinNode(c.id, 'inp'),
  inn: ctx.pinNode(c.id, 'inn'),
  vcc: ctx.pinNode(c.id, 'vcc'),
  vee: ctx.pinNode(c.id, 'vee'),
  out: ctx.pinNode(c.id, 'out'),
});

/** The gain stage for one step: u = a·uPrev + b·vd (backward Euler of τ·du/dt = A·vd − u, τ = A / (2π·GBW)). */
export function poleCoefficients(p: OpampParams, h: number, dynamic: boolean) {
  if (!dynamic || p.gbw <= 0 || h <= 0) return { a: 0, b: p.aol };
  const r = (2 * Math.PI * p.gbw * h) / p.aol; // h / τ
  return { a: 1 / (1 + r), b: (p.aol * r) / (1 + r) };
}

/** The step's target and which limit holds it. */
type Drive = { free: number; bounded: number; rail: 0 | 1 | 2; limited: boolean };
function drive(p: OpampParams, uPrev: number, vd: number, h: number, dynamic: boolean, vLow: number, vHigh: number): Drive {
  const { a, b } = poleCoefficients(p, h, dynamic);
  const free = a * uPrev + b * vd;
  let bounded = free;
  if (dynamic && p.sr > 0) bounded = Math.max(uPrev - p.sr * h, Math.min(uPrev + p.sr * h, bounded));
  let rail: 0 | 1 | 2 = 0;
  if (bounded >= vHigh) (bounded = vHigh), (rail = 1);
  else if (bounded <= vLow) (bounded = vLow), (rail = 2);
  const scale = Math.max(1, Math.abs(free), Math.abs(bounded));
  return { free, bounded, rail, limited: Math.abs(bounded - free) > 1e-12 * scale };
}

/** Output swing: V− + vlo … V+ − vhi; with too little supply both ends meet in the middle. */
function window(p: OpampParams, vcc: number, vee: number) {
  let lo = vee + p.vlo;
  let hi = vcc - p.vhi;
  if (hi < lo) lo = hi = (vcc + vee) / 2;
  return { lo, hi };
}

export const opampUnit: DeviceModel = {
  kinds: ['opamp_unit'],
  branchRows: (c) => [c.id],
  stamp(ctx, c, x, h) {
    const p = paramsOf(c);
    const n = nodesOf(ctx, c);
    const k = ctx.vsrcRow(c.id)!;
    const st = ctx.state.icState.get(c.id) as State | undefined;
    const m = ctx.mna as unknown as Mna;
    const vcc = ctx.vAt(x, n.vcc);
    const vee = ctx.vAt(x, n.vee);
    const { lo, hi } = window(p, vcc, vee);
    // A fresh element's first (operating-point) solve settles at once: no pole, no slew rate.
    const dynamic = !(st === undefined && h <= 1e-12);
    const uPrev = st?.u ?? (vcc + vee) / 2;
    const vd = ctx.vAt(x, n.inp) - ctx.vAt(x, n.inn);
    const d = drive(p, uPrev, vd, h, dynamic, lo, hi);

    // Inputs: Rin between them. Supply: Iq from V+ to V−.
    const gin = 1 / Math.max(1, p.rin);
    put(m, n.inp, n.inp, gin), put(m, n.inp, n.inn, -gin), put(m, n.inn, n.inp, -gin), put(m, n.inn, n.inn, gin);
    rhs(m, n.vcc, -p.iq);
    rhs(m, n.vee, p.iq);

    // Output branch: its current j enters the output stage and leaves through a rail (V− when sinking, V+ when
    // sourcing, by the last accepted step's sign).
    put(m, n.out, k, 1);
    put(m, (st?.j ?? 0) > 0 ? n.vee : n.vcc, k, -1);

    // Limits switch on once Newton has reached the free solution (or is already on the limited one).
    const vOut = ctx.vAt(x, n.out);
    const j = x[k] ?? 0;
    const internal = vOut - p.rout * j;
    const tol = 1e-8 * Math.max(1, Math.abs(d.free), Math.abs(d.bounded), Math.abs(internal));
    const fixed = d.limited && (Math.abs(internal - d.free) <= tol || Math.abs(internal - d.bounded) <= tol);
    const target = fixed ? d.bounded : d.free;

    // Current limit: holds while the output is past the point where the voltage drive would give the limit.
    const tolV = 1e-8 * Math.max(1, Math.abs(vOut), Math.abs(target));
    if (vOut <= target - p.rout * p.isrc + tolV && (j <= -p.isrc * (1 - 1e-9) || st?.lim === -1)) {
      put(m, k, k, 1);
      rhs(m, k, -p.isrc);
      return;
    }
    if (vOut >= target + p.rout * p.isnk - tolV && (j >= p.isnk * (1 - 1e-9) || st?.lim === 1)) {
      put(m, k, k, 1);
      rhs(m, k, p.isnk);
      return;
    }
    // Voltage drive: Vout − Rout·j = target.
    put(m, k, n.out, 1);
    put(m, k, k, -p.rout);
    if (!fixed) {
      const { a, b } = poleCoefficients(p, h, dynamic);
      put(m, k, n.inp, -b);
      put(m, k, n.inn, b);
      rhs(m, k, a * uPrev);
    } else if (d.rail === 1 && hi > lo) {
      // At a supply limit the output follows that rail.
      put(m, k, n.vcc, -1);
      rhs(m, k, -p.vhi);
    } else if (d.rail === 2 && hi > lo) {
      put(m, k, n.vee, -1);
      rhs(m, k, p.vlo);
    } else rhs(m, k, d.bounded);
  },
  commitState(ctx, c, x, h) {
    const p = paramsOf(c);
    const n = nodesOf(ctx, c);
    const k = ctx.vsrcRow(c.id)!;
    const st = ctx.state.icState.get(c.id) as State | undefined;
    const vcc = ctx.vAt(x, n.vcc);
    const vee = ctx.vAt(x, n.vee);
    const { lo, hi } = window(p, vcc, vee);
    const dynamic = !(st === undefined && h <= 1e-12);
    const uPrev = st?.u ?? (vcc + vee) / 2;
    const d = drive(p, uPrev, ctx.vAt(x, n.inp) - ctx.vAt(x, n.inn), h, dynamic, lo, hi);
    const j = x[k] ?? 0;
    const lim = Math.abs(j + p.isrc) <= 1e-9 * (1 + p.isrc) ? -1 : Math.abs(j - p.isnk) <= 1e-9 * (1 + p.isnk) ? 1 : 0;
    // On a current limit the stage sits at its target; otherwise it is what drives the output.
    const u = lim !== 0 ? d.bounded : ctx.vAt(x, n.out) - p.rout * j;
    const reg = u >= hi - 1e-9 ? 1 : u <= lo + 1e-9 ? 2 : 0;
    ctx.state.icState.set(c.id, { u, j, lim, reg } satisfies State);
  },
  updateCurrent(ctx, c, x) {
    const k = ctx.vsrcRow(c.id);
    ctx.setElementCurrent(c.id, k === undefined ? 0 : (x[k] ?? 0));
  },
  acStamp(ctx, c, ac, omega) {
    // Linearized at the accepted operating point: the pole in the linear region, the rail when at a limit, a fixed
    // current on the current limit. The slew rate is a large-signal limit and has no small-signal part.
    const p = paramsOf(c);
    const n = nodesOf(ctx, c);
    const k = ctx.vsrcRow(c.id)!;
    const st = (ctx.state.icState.get(c.id) as State | undefined) ?? { u: 0, j: 0, lim: 0, reg: 0 };
    const add = (r: number, col: number, re: number, im = 0) => r >= 0 && col >= 0 && (re !== 0 || im !== 0) && ac.addAc(r, col, re, im);
    const gin = 1 / Math.max(1, p.rin);
    add(n.inp, n.inp, gin), add(n.inp, n.inn, -gin), add(n.inn, n.inp, -gin), add(n.inn, n.inn, gin);
    add(n.out, k, 1);
    add(st.j > 0 ? n.vee : n.vcc, k, -1);
    if (st.lim !== 0) return void add(k, k, 1);
    add(k, n.out, 1);
    add(k, k, -p.rout);
    if (st.reg === 1) return void add(k, n.vcc, -1);
    if (st.reg === 2) return void add(k, n.vee, -1);
    // A(jω) = A0 / (1 + jω/ωp), ωp = 2π·GBW / A0.
    const w = p.gbw > 0 ? (omega * p.aol) / (2 * Math.PI * p.gbw) : 0;
    const den = 1 + w * w;
    const [re, im] = [p.aol / den, (-p.aol * w) / den];
    add(k, n.inp, -re, -im);
    add(k, n.inn, re, im);
  },
};
