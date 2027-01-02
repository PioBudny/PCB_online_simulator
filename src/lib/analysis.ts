// Analyses of a circuit beside the running simulation (Analyses window): frequency response, signal over time or a settled
// value, once, for several values of a part, or with the values of the parts spread by their tolerances.
import type { Circuit } from './circuit';
import { measure } from './measure';
import { PART } from './parts';
import type { Param } from './parts/types';
import { Recorder, keysOf, type Target } from './scopes';
import { Sim } from './simulate';

/** A number of a part that can be swept. */
export type Knob = { part: string; key: string; label: string; unit: string; lo: number; hi: number };
export type Repeat =
  | { kind: 'once' }
  | { kind: 'sweep'; part: string; key: string; from: number; to: number; steps: number; log: boolean }
  /** Tolerances in percent of resistors, capacitors and coils. */
  | { kind: 'random'; runs: number; r: number; c: number; l: number };
export type Ask =
  | { show: 'ac'; source: string; target: Target; from: number; to: number; repeat: Repeat }
  | { show: 'time'; target: Target; current: boolean; span: number; repeat: Repeat }
  /** The settled value (mean of the last tenth of `span`) against the swept value. */
  | { show: 'level'; target: Target; current: boolean; span: number; repeat: Repeat };
/** One pass: what was set (`value`: the swept one), the curve and the numbers told about it. */
export type Run = { value?: number; x: number[]; y: number[]; phase?: number[]; facts: Record<string, number | undefined> };

const INPUTS = new Set(['voltage_source', 'battery_pack', 'bench_psu', 'clock_gen', 'signal_gen', 'current_source']);
/** Parts that can be the input of a frequency response: sources, the generators first. */
export function inputs(c: Circuit): string[] {
  const of = c.parts.filter((p) => PART[p.type].group === 'Sources' && elementOf(c, p.id) >= 0);
  return [...of.filter((p) => p.type === 'generator'), ...of.filter((p) => p.type !== 'generator')].map((p) => p.id);
}
/** Index of a source's element; a generator counts with its output off too. */
function elementOf(c: Circuit, id: string) {
  const p = c.parts.find((p) => p.id === id)!;
  return PART[p.type].sim({ ...p.p, output: 1, power: 1 }).findIndex((e) => INPUTS.has(e.kind));
}
const ranged = (d: Param): d is Extract<Param, { range: unknown }> => 'range' in d && !d.hidden;
export function knobs(c: Circuit): Knob[] {
  return c.parts.flatMap((p) => Object.entries(PART[p.type].params ?? {}).flatMap(([key, d]) =>
    ranged(d) && Number.isFinite(+p.p[key]) ? [{ part: p.id, key, label: d.label, unit: d.of ? '' : (d.unit ?? ''), lo: d.range[0], hi: d.range[1] }] : []));
}

/** The values of a sweep. */
export function valuesOf(r: Extract<Repeat, { kind: 'sweep' }>): number[] {
  const n = Math.max(2, Math.min(200, Math.round(r.steps))), log = r.log && r.from > 0 && r.to > 0;
  return Array.from({ length: n }, (_, k) => {
    const q = k / (n - 1);
    return +(log ? r.from * (r.to / r.from) ** q : r.from + (r.to - r.from) * q).toPrecision(9);
  });
}
/** Random numbers that come out the same each time (0 – 1). */
function dice(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const SPREAD: Record<string, 'r' | 'c' | 'l'> = { resistance: 'r', rTotal: 'r', capacitance: 'c', inductance: 'l' };
/** The circuits to work out, each a copy. The first of the random ones has the values as they are written. */
function* versions(c: Circuit, r: Repeat): Generator<{ c: Circuit; value?: number }> {
  const copy = () => ({ ...c, parts: c.parts.map((p) => ({ ...p, p: { ...p.p } })) });
  if (r.kind === 'once') return yield { c: copy() };
  if (r.kind === 'sweep') {
    for (const value of valuesOf(r)) {
      const next = copy(), part = next.parts.find((p) => p.id === r.part);
      if (!part) return;
      part.p[r.key] = value;
      yield { c: next, value };
    }
    return;
  }
  const roll = dice(1);
  for (let k = 0; k < Math.min(1000, r.runs); k++) {
    const next = copy();
    if (k) for (const p of next.parts) for (const [key, kind] of Object.entries(SPREAD)) if (key in p.p && +p.p[key] > 0) p.p[key] = +p.p[key] * (1 + ((2 * roll() - 1) * r[kind]) / 100);
    yield { c: next };
  }
}

/** Frequencies with 40 a decade. */
export function frequencies(from: number, to: number): number[] {
  const n = Math.max(2, Math.min(600, Math.ceil(Math.log10(to / from) * 40) + 1));
  return Array.from({ length: n }, (_, k) => from * (to / from) ** (k / (n - 1)));
}
/** Peak of a response and where it has fallen by 3 dB below and above it (undefined: not in the range). */
export function band(f: number[], db: number[]) {
  const peak = Math.max(...db), at = db.findIndex((v) => v >= peak - 0.01), edge = (from: number, step: 1 | -1) => {
    for (let k = from; db[k + step] !== undefined; k += step)
      if (db[k + step] < peak - 3.0103) return f[k] * (f[k + step] / f[k]) ** ((db[k] - peak + 3.0103) / (db[k] - db[k + step]));
  };
  const last = db.length - 1 - [...db].reverse().findIndex((v) => v >= peak - 0.01);
  return { peak, low: edge(at, -1), high: edge(last, 1) };
}

const rest = () => new Promise((r) => setTimeout(r));
/** Works an analysis out, pass by pass; the page stays usable in between. Stop it by not asking for more. */
export async function* analyse(c: Circuit, ask: Ask): AsyncGenerator<Run> {
  const key = keysOf(ask.target)[ask.show !== 'ac' && ask.current ? 'i' : 'v'];
  if (!key) throw new Error('nothing to measure');
  let shown = performance.now();
  const breathe = async () => { if (performance.now() - shown > 30) await rest(), (shown = performance.now()); };
  for (const { c: now, value } of versions(c, ask.repeat)) {
    await breathe();
    const sim = new Sim();
    if (ask.show === 'ac') {
      // Generators rest at their offset: the answer is that of a small signal round it.
      for (const p of now.parts) if (p.type === 'generator') Object.assign(p.p, { waveform: 'sine', phase: 0, ...(p.id === ask.source && { output: 1, power: 1 }) });
      const k = elementOf(now, ask.source), x = frequencies(ask.from, ask.to);
      sim.load(now);
      const { db, phase } = sim.response(`${ask.source}#${k}`, keysOf(ask.target).v, x), b = band(x, db);
      yield { value, x, y: db, phase, facts: { peak: b.peak, low: b.low, high: b.high } };
      continue;
    }
    sim.load(now);
    await rest(); // the emulators of the boards answer
    const rec = new Recorder(key, ask.span);
    sim.recorders = [rec];
    for (let k = 0; k < 100; k++) {
      sim.advance(ask.span / 100, 1e6);
      await breathe();
    }
    const x: number[] = [], y: number[] = [];
    rec.each((t, a, b) => {
      x.push(t), y.push(a);
      if (b !== a) x.push(t), y.push(b);
    });
    if (ask.show === 'time') {
      const m = measure(rec);
      yield { value, x, y, facts: { mean: m?.mean, rms: m?.rms, lo: m?.lo, hi: m?.hi, f: m?.f } };
    } else {
      const tail = y.slice(-Math.max(1, Math.round(y.length / 10))), mean = tail.reduce((a, b) => a + b, 0) / tail.length;
      yield { value, x: [value ?? 0], y: [mean], facts: { mean } };
    }
  }
}
/** Lowest, mean and highest of a fact over the passes, and its standard deviation. */
export function spreadOf(runs: Run[], fact: string) {
  const v = runs.map((r) => r.facts[fact]).filter((x): x is number => x !== undefined && Number.isFinite(x));
  if (!v.length) return null;
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  return { lo: Math.min(...v), mean, hi: Math.max(...v), dev: Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length) };
}
