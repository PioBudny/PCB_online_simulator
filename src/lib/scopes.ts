// Scope panes at the bottom of the window (as in Falstad's CircuitJS): each pane plots voltages and currents of
// parts, wires and nets over simulated time. The panes are stored with the circuit (they name its parts and wires,
// so a shared link shows the same scopes); what they plot is recorded by `Recorder`s that the simulation feeds at
// every time step (see `Sim.recorders`), never through Svelte state.
import { tr } from './i18n';
import type { Circuit } from './circuit';
import { PART } from './parts';
import { nameOf, pinText } from './parts/names';
import { nodesOf } from './nodes';

/** What a trace follows:
 *  `p:<part>` voltage across a part (first pin to second) and current through it (its first element),
 *  `w:<wire>` voltage of a wire's net (at its first end) and current through it (first end to second),
 *  `n:<part.pin>` voltage of the net at a part's pin, `t:<track>` voltage of the net of a track or via. */
export type Target = string;

/** One pane: its traces, time span (s), shown quantities and a fixed vertical scale of each axis (absent: automatic).
 *  `logic`: the pane shows its traces as logic channels (each net's voltage read as 0, 1, undefined or Z). */
export type ScopePane = { traces: Target[]; span: number; v: boolean; i: boolean; scale?: { v?: Range; i?: Range }; logic?: boolean; /** measured values under the legend */ m?: boolean; /** the spectrum instead of the signal */ fft?: boolean };
export type Range = [number, number];

/** Time spans a pane can show (s). */
export const SPANS = [1e-3, 2e-3, 5e-3, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100];
export const MAX_PANES = 6;
export const MAX_TRACES = 6;
/** Columns of a recording: each holds the minimum, maximum and last value over span / BUCKETS of time. */
export const BUCKETS = 600;
/** The newest steps kept one by one, for measuring signals that are too fast for the columns. */
const RAW = 4096;

/** Simulation keys of a target (see `Sim.recorders`): voltage, then current if it has one. */
export function keysOf(t: Target): { v: string; i?: string } {
  const [kind, rest] = [t.slice(0, 1), t.slice(2)];
  if (kind === 'p') return { v: `vd:${rest}`, i: `i:${rest}#0` };
  if (kind === 'w') return { v: `vw:${rest}`, i: `i:w:${rest}` };
  if (kind === 'n') return { v: `vp:${rest}` };
  return { v: `vt:${rest}` };
}

/** The target still exists in the circuit (a removed part's traces come back with Undo). */
export function exists(c: Circuit, t: Target): boolean {
  const rest = t.slice(2);
  switch (t.slice(0, 2)) {
    case 'p:':
      return c.parts.some((p) => p.id === rest);
    case 'w:':
      return c.wires.some((w) => w.id === rest);
    case 'n:': {
      const [id, pin] = rest.split('.');
      const inst = c.parts.find((p) => p.id === id);
      return !!inst && PART[inst.type].pins.some((p) => p.id === pin);
    }
    case 't:':
      return !!c.pcb && [...c.pcb.tracks, ...c.pcb.vias].some((t) => t.id === rest);
  }
  return false;
}

/** Short name of a target for the pane's legend. */
export function labelOf(c: Circuit, t: Target): string {
  const rest = t.slice(2);
  if (t.startsWith('p:')) return rest;
  if (t.startsWith('w:')) {
    const w = c.wires.find((w) => w.id === rest);
    return w?.a.on ? tr`Cable ${w.a.on}` : tr`Cable ${rest}`;
  }
  if (t.startsWith('n:')) return tr`Net ${rest}`;
  return tr`Net ${(nodesOf(c).copper(rest) ?? rest).replace(/^n:/, '')}`;
}

/** Longer description (hover title). */
export function describe(c: Circuit, t: Target): string {
  const rest = t.slice(2);
  if (t.startsWith('p:')) {
    const inst = c.parts.find((p) => p.id === rest);
    const def = inst && PART[inst.type];
    if (!def) return rest;
    const pins = def.pins.length > 2 ? tr` (${pinText(def, def.pins[0].name)} to ${pinText(def, def.pins[1].name)})` : '';
    return tr`${nameOf(def)} ${rest}: voltage across it${pins} and current through it`;
  }
  if (t.startsWith('w:')) return tr`${labelOf(c, t)}: voltage of its net and current through it`;
  return tr`${labelOf(c, t)}: voltage of the net`;
}

/** The trace a part's window plots: the part, or for a part with one pin the net at that pin. */
export function partTarget(c: Circuit, id: string): Target {
  const inst = c.parts.find((p) => p.id === id);
  const pins = inst ? PART[inst.type].pins : [];
  return pins.length === 1 ? `n:${id}.${pins[0].id}` : `p:${id}`;
}

/** Recording of one quantity over the last `span` seconds of simulated time, in BUCKETS columns: each column keeps
 *  the minimum, maximum and last value of the steps that fell into it (fast signals show as a band). A step that
 *  jumps over columns fills them in a straight line. Time going back (simulation reset) starts it afresh. */
export class Recorder {
  readonly min: Float64Array;
  readonly max: Float64Array;
  readonly last: Float64Array;
  /** Number of the newest column (column k covers k·dt to (k+1)·dt); -1 while empty. */
  head = -1;
  /** Number of the oldest column recorded. */
  first = 0;
  readonly dt: number;
  /** The newest RAW steps (a ring: time, value) and how many there were since the start. */
  private rawT = new Float64Array(RAW);
  private rawX = new Float64Array(RAW);
  private steps = 0;
  constructor(public key: string, public span: number, public n = BUCKETS) {
    this.min = new Float64Array(n);
    this.max = new Float64Array(n);
    this.last = new Float64Array(n);
    this.dt = span / n;
  }
  clear() {
    this.head = -1;
    this.steps = 0;
  }
  /** The newest steps within the span, oldest first. */
  raw(): { t: number[]; x: number[] } {
    const t: number[] = [], x: number[] = [];
    for (let k = Math.max(0, this.steps - RAW); k < this.steps; k++)
      if (this.rawT[k % RAW] > this.end - this.span) t.push(this.rawT[k % RAW]), x.push(this.rawX[k % RAW]);
    return { t, x };
  }
  private put(k: number, x: number) {
    const j = ((k % this.n) + this.n) % this.n;
    this.min[j] = this.max[j] = this.last[j] = x;
  }
  sample(t: number, x: number) {
    const k = Math.floor(t / this.dt + 1e-9);
    const fresh = this.head < 0 || k < this.head || k - this.head > this.n;
    if (fresh) this.steps = 0;
    this.rawT[this.steps % RAW] = t;
    this.rawX[this.steps++ % RAW] = x;
    if (fresh) {
      this.head = this.first = k;
      return this.put(k, x);
    }
    const j = k % this.n;
    if (k === this.head) {
      if (x < this.min[j]) this.min[j] = x;
      if (x > this.max[j]) this.max[j] = x;
      this.last[j] = x;
      return;
    }
    const prev = this.last[this.head % this.n];
    for (let m = this.head + 1; m < k; m++) this.put(m, prev + ((x - prev) * (m - this.head)) / (k - this.head));
    this.put(k, x);
    this.head = k;
  }
  /** The latest value (NaN while empty). */
  get now() {
    return this.head < 0 ? NaN : this.last[this.head % this.n];
  }
  /** Time at the end of the newest column. */
  get end() {
    return this.head < 0 ? 0 : (this.head + 1) * this.dt;
  }
  /** Calls `f` for every recorded column from the oldest: time at its middle, minimum, maximum. */
  each(f: (t: number, min: number, max: number) => void) {
    if (this.head < 0) return;
    for (let k = Math.max(this.first, this.head - this.n + 1); k <= this.head; k++) {
      const j = k % this.n;
      f((k + 0.5) * this.dt, this.min[j], this.max[j]);
    }
  }
  /** Lowest and highest value of the column at time `t`, or null outside the recording. */
  at(t: number): Range | null {
    const k = Math.floor(t / this.dt + 1e-9);
    if (this.head < 0 || k > this.head || k < Math.max(this.first, this.head - this.n + 1)) return null;
    const j = k % this.n;
    return [this.min[j], this.max[j]];
  }
  /** Lowest and highest value recorded (NaN, NaN while empty). */
  range(): Range {
    let lo = Infinity;
    let hi = -Infinity;
    this.each((_, a, b) => {
      if (a < lo) lo = a;
      if (b > hi) hi = b;
    });
    return lo <= hi ? [lo, hi] : [NaN, NaN];
  }
}

/** A round step near `x`: 1, 2 or 5 times a power of ten. */
export function niceStep(x: number): number {
  if (!(x > 0) || !Number.isFinite(x)) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  const m = x / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

/** Smallest range shown for a unit, so leakage and solver rounding do not fill a pane. */
const FLOOR: Record<string, number> = { V: 1e-3, A: 1e-6 };

/** Vertical scale for values between `lo` and `hi`: round limits and grid step, about five divisions. A value
 *  that holds still is shown against zero (a 5 V supply as a line high in a 0–5 V pane), a range smaller than the
 *  unit's floor is widened to it. */
export function autoScale(lo: number, hi: number, unit: 'V' | 'A'): { lo: number; hi: number; step: number } {
  const floor = FLOOR[unit];
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) [lo, hi] = [0, 0];
  // Nothing at all (a ground net, no current): a plain ±1 V or ±1 mA pane rather than magnified rounding noise.
  if (Math.max(Math.abs(lo), Math.abs(hi)) < floor) return { lo: -1000 * floor, hi: 1000 * floor, step: 500 * floor };
  if (hi - lo < 0.05 * Math.max(Math.abs(lo), Math.abs(hi))) [lo, hi] = [Math.min(lo, 0), Math.max(hi, 0)];
  if (hi - lo < floor) [lo, hi] = [(lo + hi) / 2 - floor / 2, (lo + hi) / 2 + floor / 2];
  const step = niceStep((hi - lo) / 5);
  // A value a hair beyond a grid line (solver rounding around 0 V) does not add a division.
  const a = Math.floor(lo / step + 0.02) * step;
  const b = Math.ceil(hi / step - 0.02) * step;
  return { lo: a, hi: b > a ? b : a + step, step };
}

/** Fixed scales offered in a pane's menu: the largest value shown, 1-2-5 steps from 1 mV to 100 V and 1 µA to 10 A. */
export const SCALES: Record<'V' | 'A', number[]> = { V: steps(1e-3, 100), A: steps(1e-6, 10) };
function steps(from: number, to: number) {
  const out: number[] = [];
  for (let d = from; d <= to * 1.001; d *= 10) for (const m of [1, 2, 5]) if (d * m <= to * 1.001) out.push(+(d * m).toPrecision(3));
  return out;
}
/** A fixed scale up to `max` for values between `lo` and `hi`: 0 … max, or −max … max when they go below zero. */
export const scaleUpTo = (max: number, lo: number): Range => [lo < -0.01 * max ? -max : 0, max];
/** The preset of SCALES a fixed range is (0 … max or ±max), if it is one. */
export function presetOf(r: Range | undefined, unit: 'V' | 'A'): number | undefined {
  if (!r) return undefined;
  const max = SCALES[unit].find((m) => Math.abs(r[1] - m) < m * 1e-6);
  return max !== undefined && (r[0] === 0 || Math.abs(r[0] + max) < max * 1e-6) ? max : undefined;
}

/** A fixed range turned into a scale with a round grid step. */
export function fixedScale([lo, hi]: Range) {
  return { lo, hi, step: niceStep((hi - lo) / 5) };
}

/** A starting time span for a new pane: four periods of a signal generator, else about 20 real seconds of the
 *  simulation at its speed (simulated seconds per real second). */
export function defaultSpan(c: Circuit, speed: number): number {
  const gen = c.parts.find((p) => p.type === 'generator');
  const want = gen && +gen.p.frequency > 0 ? 4 / +gen.p.frequency : 20 * speed;
  return SPANS.find((s) => s >= want * 0.99) ?? SPANS[SPANS.length - 1];
}

/** A new pane with one trace. */
export const newPane = (t: Target, span: number): ScopePane => ({ traces: [t], span, v: true, i: !/^[nh]:/.test(t) });
/** A logic channel column: 1 (HIGH), 0 (LOW), 'X' (between the thresholds) or 'T' (went from one level to the other
 *  within the column: an edge, or a signal too fast for the time span). */
export type Bit = 0 | 1 | 'X' | 'T';
/** A stretch of one value of a channel, from `t0` to `t1` (s). 'Z': the net floats. */
export type BitRun = { t0: number; t1: number; bit: Bit | 'Z' };
/** One column's value from its lowest and highest voltage. */
export function bitOf(min: number, max: number, th: { vil: number; vih: number }): Bit | null {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  if (min >= th.vih) return 1;
  if (max <= th.vil) return 0;
  return min <= th.vil && max >= th.vih ? 'T' : 'X';
}
/** A channel's recording as runs of one value (a floating net is one 'Z' run over what was recorded). */
export function bitRuns(r: Recorder, th: { vil: number; vih: number }, floating = false): BitRun[] {
  const out: BitRun[] = [];
  const half = r.dt / 2;
  r.each((t, min, max) => {
    const bit = floating ? 'Z' : bitOf(min, max, th);
    if (bit === null) return;
    const last = out[out.length - 1];
    if (last && last.bit === bit && Math.abs(last.t1 - (t - half)) < r.dt * 1e-6) last.t1 = t + half;
    else out.push({ t0: t - half, t1: t + half, bit });
  });
  return out;
}
/** The value at time `t` (undefined outside the recording). */
export const bitAt = (runs: BitRun[], t: number) => runs.find((x) => t >= x.t0 && t < x.t1)?.bit;

const TARGET = /^(p:[\w-]{1,20}|w:[\w-]{1,20}|n:[\w-]{1,20}\.[\w-]{1,20}|t:[tv]\d{1,6})$/;
const range = (r: unknown): Range | null =>
  Array.isArray(r) && r.length === 2 && r.every((x) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 1e6) && r[0] < r[1] ? [r[0], r[1]] : null;

/** Panes from a link: known targets of this circuit, allowed spans, at most MAX_PANES of MAX_TRACES traces. */
export function cleanScopes(raw: unknown, c: Circuit): ScopePane[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const panes = raw.slice(0, MAX_PANES).flatMap((p): ScopePane[] => {
    if (!p || typeof p !== 'object') return [];
    const logic = p.logic === true;
    const traces = (Array.isArray(p.traces) ? p.traces : [])
      .filter((t: unknown): t is string => typeof t === 'string' && TARGET.test(t) && exists(c, t))
      .filter((t: string, k: number, all: string[]) => all.indexOf(t) === k)
      .slice(0, MAX_TRACES);
    if (!traces.length) return [];
    const span = SPANS.includes(p.span) ? p.span : 1;
    if (logic) return [{ traces, span, v: true, i: false, logic }];
    const pane: ScopePane = { traces, span, v: p.v !== false, i: p.i === true };
    if (!pane.v && !pane.i) pane.v = true;
    const v = range(p.scale?.v);
    const i = range(p.scale?.i);
    if (p.m === true) pane.m = true;
    if (p.fft === true) pane.fft = true;
    if (v || i) pane.scale = { ...(v && { v }), ...(i && { i }) };
    return [pane];
  });
  return panes.length ? panes : undefined;
}

const HEIGHT_KEY = 'pcb-scope-height';
/** Height of the scope dock (px), kept in the browser like the other view settings. */
export function loadDockHeight(): number {
  try {
    const h = Number(localStorage.getItem(HEIGHT_KEY));
    return h >= 80 && h <= 2000 ? h : 200;
  } catch {
    return 200;
  }
}
export function saveDockHeight(h: number) {
  try {
    localStorage.setItem(HEIGHT_KEY, String(Math.round(h)));
  } catch {}
}
