// Logic chips as data: one engine element that runs any digital chip described by its pins and a few lines of
// logic (parts/logic-chips.ts has the chips). The engine's own models cover only about twenty chips.
//
// A chip reads its inputs with the thresholds of its logic family (the catalog entry named by the element's `uid`),
// and drives each output to its supply rail through the family's output resistance, a propagation delay later. An
// output its logic leaves out is off (high impedance). Analog switches (CD4066, CD4051) join two pins instead.
//
// What a chip does in a time step follows from the inputs at the end of the last accepted step, so Newton's method
// sees a linear element. Pulses a microcontroller made inside one step are replayed one by one (shiftOut()).
//
// State (in the engine's icState, so it is saved and carried over with everything else): `s:<name>` the chip's own,
// `p:<pin>` the inputs as last read, plus the engine's own keys for delays and Schmitt inputs.
import type { DeviceModel, DeviceComponent, DeviceContext } from 'brownout';

/** Levels (1 or 0) by pin name. */
export type Lv = Record<string, number>;
export type LogicFn = {
  /** Pin names in package order, pin 1 first; every name once (several NC pins: NC, NC2…). */
  pins: string[];
  /** Outputs, the supply pins, and pins that are neither inputs nor outputs (analog switch channels, NC). */
  out: string[];
  vcc: string;
  gnd: string;
  other?: string[];
  /** Inputs the chip can also drive (a bus transceiver). */
  bus?: string[];
  /** Inputs with hysteresis. */
  schmitt?: boolean;
  /** The outputs for these inputs and this state; an output left out (or undefined) is off. */
  y(i: Lv, s: Lv): Record<string, number | undefined>;
  /** The state after the inputs changed from `was` to `i`. */
  next?(s: Lv, i: Lv, was: Lv): Lv;
  /** State at power-on. */
  init?: Lv;
  /** Pins joined by closed analog switches, and the resistance of one (Ω). */
  links?(i: Lv): [string, string][];
  ron?: number;
};

/** Chips by element kind. Filled by `defineLogic`. */
export const LOGIC_FNS: Record<string, LogicFn> = {};
const inputs = new Map<string, string[]>();
/** The pins of a chip that read a level. */
export const inputsOf = (f: LogicFn) => f.pins.filter((p) => !f.out.includes(p) && p !== f.vcc && p !== f.gnd && !f.other?.includes(p));

type Ctx = DeviceContext;
type Power = ReturnType<Ctx['icPowerInfo']>;
type St = Record<string, number>;
const own = (st: St | undefined, prefix: string): Lv => {
  const out: Lv = {};
  for (const k in st) if (k.startsWith(prefix)) out[k.slice(prefix.length)] = st[k];
  return out;
};
function read(ctx: Ctx, c: DeviceComponent, f: LogicFn, x: Float64Array, power: Power, commit: boolean): Lv {
  const i: Lv = {};
  for (const p of inputs.get(c.kind)!) i[p] = +(f.schmitt ? ctx.schmittLogicHigh(c, p, x, power, commit) : ctx.logicHigh(c, p, x, power));
  return i;
}
/** What the chip shows its pins now: inputs as last read (before the first step: at the solver's guess), state. */
function now(ctx: Ctx, c: DeviceComponent, f: LogicFn, x: Float64Array, power: Power) {
  const st = ctx.state.icState.get(c.id) as St | undefined;
  const known = st && `p:${inputs.get(c.kind)![0]}` in st;
  const i = known ? own(st, 'p:') : read(ctx, c, f, x, power, false);
  const s = known ? own(st, 's:') : { ...f.init };
  return { i, s };
}
const levels = (y: Record<string, number | undefined>) => {
  const out: Record<string, boolean> = {};
  for (const p in y) if (y[p] !== undefined) out[p] = !!y[p];
  return out;
};

const model: Omit<DeviceModel, 'kinds'> = {
  mcuReplay: (c) => ({ inputs: inputs.get(c.kind)!, outputs: LOGIC_FNS[c.kind].out }),
  stamp(ctx, c, x) {
    const f = LOGIC_FNS[c.kind];
    const power = ctx.icPowerInfo(c, x);
    if (!power.powered) return;
    ctx.stampFloatingDigitalInputs(c, x, power);
    const { i, s } = now(ctx, c, f, x, power);
    const y = levels(f.y(i, s));
    for (const p in y) ctx.stampDigitalOutput(c, p, ctx.delayedOutputLevel(c, p, y[p]), power);
    if (!f.links) return;
    const g = 1 / (f.ron ?? 100);
    for (const [a, b] of f.links(i)) {
      const [m, n] = [ctx.pinNode(c.id, a), ctx.pinNode(c.id, b)];
      if (m === n) continue;
      if (m >= 0) ctx.mna.add(m, m, g);
      if (n >= 0) ctx.mna.add(n, n, g);
      if (m >= 0 && n >= 0) ctx.mna.add(m, n, -g), ctx.mna.add(n, m, -g);
    }
  },
  updateDigital(ctx, c, x, h) {
    const f = LOGIC_FNS[c.kind];
    const power = ctx.icPowerInfo(c, x);
    // Without power the chip forgets what it stored.
    if (!power.powered) return void ctx.state.icState.delete(c.id);
    const names = inputs.get(c.kind)!;
    const before = ctx.state.icState.get(c.id) as St | undefined;
    const known = before && `p:${names[0]}` in before;
    const end = read(ctx, c, f, x, power, true);
    let was = known ? own(before, 'p:') : end;
    let s = known ? own(before, 's:') : { ...f.init };
    const move = (to: Lv) => {
      if (f.next) s = f.next(s, to, was);
      was = to;
    };
    const edges = ctx.mcuInputEdges?.(c, names);
    if (edges) {
      const sink = ctx.mcuReplaySink?.(c);
      const report = (key: Parameters<NonNullable<typeof sink>['record']>[0]) => {
        const y = f.y(was, s);
        sink?.record(key, Object.fromEntries(Object.entries(y).filter(([, v]) => v !== undefined).map(([p, v]) => [p, v ? 1 : 0])));
      };
      report(null);
      edges.groups.forEach((group, k) => {
        const to = { ...was };
        for (const { pin, level } of group) if (level !== null) to[pin] = level;
        move(to);
        report(edges.keys?.[k] ?? null);
      });
    }
    move(end);
    const st = (ctx.state.icState.get(c.id) as St | undefined) ?? {};
    for (const p of names) st[`p:${p}`] = end[p];
    for (const k in s) st[`s:${k}`] = s[k];
    ctx.state.icState.set(c.id, st);
    const visible = ctx.updateDelayedOutputs(c, levels(f.y(end, s)), h, power);
    for (const p in visible) ctx.setDigitalState(`${c.id}/${p}`, visible[p] ? 1 : 0);
  },
  updateCurrent(ctx, c) {
    ctx.setElementCurrent(c.id, 0); // the current into each pin follows from the other parts (simulate.ts)
  },
};

/** The element for one chip's logic. */
export function defineLogic(kind: string, f: LogicFn): DeviceModel {
  LOGIC_FNS[kind] = f;
  inputs.set(kind, inputsOf(f));
  return { ...model, kinds: [kind] };
}
