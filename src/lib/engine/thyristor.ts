// Parts that latch: thyristors (SCR), triacs, diacs and the light-sensitive triac of an opto-triac, as one engine
// element (`thyristor`). It blocks until something fires it and then conducts until its current falls below the
// holding current.
//
// Pins: a, k (the switched path; MT2 and MT1 of a triac) and gp, gn: the two ends of a resistor `rg` in the gate's (or
// the LED's) path; the current through it is the trigger. Params (SI units): igt (trigger current), rg, ih (holding
// current), vt (voltage drop when on), ron (Ω), bidir (1: conducts both ways), vbo (fires by itself above this
// voltage; 0: never), vzc (fires only while the voltage across it is below this; 0: at any voltage).
//
// Whether it is on follows from the end of the last accepted step, so within a step Newton's method sees a smooth curve.
import type { DeviceModel, DeviceComponent } from 'brownout';

export const THYRISTOR_PINS = ['a', 'k', 'gp', 'gn'];
const num = (c: DeviceComponent, k: string, d = 0) => {
  const v = Number(c.params[k] ?? d);
  return Number.isFinite(v) ? v : d;
};
/** 1: conducts from a to k, −1: from k to a, 0: blocks. */
type State = { on: number };
const LEAK = 1e-8;
const SOFT = 0.03;
/** Current and slope at the voltage v. */
function curve(c: DeviceComponent, on: number, v: number) {
  if (!on) return { i: LEAK * v, g: LEAK };
  const ron = Math.max(num(c, 'ron', 0.05), 1e-3);
  const u = (v * on - num(c, 'vt', 1)) / SOFT;
  const soft = u > 30 ? u : Math.log1p(Math.exp(u));
  return { i: (on * soft * SOFT) / ron + LEAK * v, g: (u > 30 ? 1 : 1 / (1 + Math.exp(-u))) / ron + LEAK };
}

type Ctx = Parameters<NonNullable<DeviceModel['stamp']>>[0];
const stateOf = (ctx: { state: { icState: { get(id: string): unknown } } }, c: DeviceComponent) => (ctx.state.icState.get(c.id) as State | undefined)?.on ?? 0;
const across = (ctx: Ctx, c: DeviceComponent, x: Float64Array, p: string, n: string) => ctx.vAt(x, ctx.pinNode(c.id, p)) - ctx.vAt(x, ctx.pinNode(c.id, n));

export const thyristor: DeviceModel = {
  kinds: ['thyristor'],
  galvanicGroups: () => [['a', 'k'], ['gp', 'gn']],
  stamp(ctx, c, x) {
    const [a, k] = [ctx.pinNode(c.id, 'a'), ctx.pinNode(c.id, 'k')];
    const v = across(ctx, c, x, 'a', 'k');
    const { i, g } = curve(c, stateOf(ctx, c), v);
    if (a >= 0) ctx.mna.add(a, a, g), ctx.mna.addB(a, g * v - i);
    if (k >= 0) ctx.mna.add(k, k, g), ctx.mna.addB(k, i - g * v);
    if (a >= 0 && k >= 0) ctx.mna.add(a, k, -g), ctx.mna.add(k, a, -g);
  },
  commitState(ctx, c, x) {
    const v = across(ctx, c, x, 'a', 'k');
    let on = stateOf(ctx, c);
    if (on && curve(c, on, v).i * on < num(c, 'ih', 5e-3)) on = 0;
    if (!on && (v > 0 || num(c, 'bidir'))) {
      const size = Math.abs(v);
      const gate = across(ctx, c, x, 'gp', 'gn') / Math.max(num(c, 'rg', 1), 1e-6);
      const igt = num(c, 'igt');
      const fired = igt > 0 && (num(c, 'bidir') ? Math.abs(gate) : gate) >= igt && size > num(c, 'vt', 1) && !(num(c, 'vzc') && size > num(c, 'vzc'));
      if (fired || (num(c, 'vbo') > 0 && size >= num(c, 'vbo'))) on = Math.sign(v);
    }
    ctx.state.icState.set(c.id, { on } satisfies State);
  },
  updateCurrent(ctx, c, x) {
    ctx.setElementCurrent(c.id, curve(c, stateOf(ctx, c), across(ctx, c, x, 'a', 'k')).i);
  },
  acStamp(ctx, c, ac) {
    const [a, k] = [ctx.pinNode(c.id, 'a'), ctx.pinNode(c.id, 'k')];
    const v = (a < 0 ? 0 : ctx.opVoltage(a)) - (k < 0 ? 0 : ctx.opVoltage(k));
    const { g } = curve(c, stateOf(ctx, c), v);
    if (a >= 0) ac.addAc(a, a, g, 0);
    if (k >= 0) ac.addAc(k, k, g, 0);
    if (a >= 0 && k >= 0) ac.addAc(a, k, -g, 0), ac.addAc(k, a, -g, 0);
  },
};
