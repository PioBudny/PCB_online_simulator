// Editing helpers shared by the 2D and 3D boards.
import { tr } from './i18n';
import { terminal, type Circuit, type End, type PartInst } from './circuit';
import { PART } from './parts';
import { pinText } from './parts/names';
import { nameOf } from './parts/names';
import { si } from './parts/format';
import type { Result } from './simulate';
import type { Msg } from './messages';
import { WIRE_COLORS } from './share';

/** Adds a cable between two pins (pads or instrument terminals): in a terminal's own color, other colors otherwise. */
export function addWire(c: Circuit, a: End, b: End) {
  const own = [a, b].map((e) => e.on && terminal(c, e.on)?.color).find(Boolean);
  let i = 1;
  while (c.wires.some((w) => w.id === `w${i}`)) i++;
  const copy = (e: End): End => ({ x: e.x, y: e.y, on: e.on, ...(e.pad && { pad: true as const }) });
  c.wires.push({ id: `w${i}`, a: copy(a), b: copy(b), color: own || WIRE_COLORS[2 + (i % 4)] });
}

/** Same cable end. */
export const sameEnd = (a: End, b: End) => a.on === b.on;

/** Hover tip of an instrument terminal: its name and voltage. */
export function terminalTip(c: Circuit, r: Result, on: string) {
  const v = r.pinV[on], [id, pin] = on.split('.'), def = PART[c.parts.find((p) => p.id === id)?.type ?? ''], name = def?.pins.find((p) => p.id === pin)?.name;
  return `${name ? `${nameOf(def)}: ${pinText(def, name)}` : on}${v === undefined ? '' : ` · ${si(v, 'V')}`}`;
}

/** Mouse down on a part with a `press` behavior (push button held down). */
export function pressDown(inst: PartInst) {
  const press = PART[inst.type].press;
  if (press?.mode === 'hold') inst.p[press.param] = 1;
}

/** Whether holding a finger on the part may open its window: not on a push button, which is pressed for as long as
 *  the finger stays. */
export const holdable = (def: { press?: { mode: string } }) => def.press?.mode !== 'hold';

/** Mouse up or the part started moving. A toggle (slide switch) flips only on a click without moving. */
export function pressUp(inst: PartInst, moved: boolean, snapshot: () => void) {
  const press = PART[inst.type].press;
  if (press?.mode === 'hold') inst.p[press.param] = 0;
  if (press?.mode === 'toggle' && !moved) (snapshot(), (inst.p[press.param] = inst.p[press.param] ? 0 : 1));
}

/** Leakage and solver rounding below these levels read as zero: V, A. */
const FLOOR: Record<string, number> = { V: 1e-6, A: 1e-9 };
const shown = (v: number, unit: string) => si(Math.abs(v) < (FLOOR[unit] ?? 0) ? 0 : v, unit);

/** Changes smaller than this (and than 2 % of the value) count as noise: V, A. */
const NOISE: Record<string, number> = { V: 1e-3, A: 1e-6 };

/** A readout of `stats[key]` (see Result.stats) that does not flicker: the value `now` while it holds still,
 *  otherwise its average over the last statistics window, or for a wave around zero (alternating current) its
 *  peak, "±2.5 mA". A hole's voltage keeps its sign; currents and voltages across parts are magnitudes, like the
 *  `now` the callers pass. */
export function readout(r: Result, key: string, now: number, unit: 'V' | 'A'): string {
  const s = r.stats[key];
  const spread = s ? s.max - s.min : 0;
  if (!s || spread <= Math.max(NOISE[unit], 0.02 * Math.max(Math.abs(s.min), Math.abs(s.max)))) return shown(now, unit);
  if (s.min < 0 && s.max > 0 && Math.abs(s.avg) < 0.1 * spread) return `±${shown(Math.max(-s.min, s.max), unit)}`;
  return shown(key.startsWith('v:') ? s.avg : Math.abs(s.avg), unit);
}
/** A current for the Current values overlay that holds still while the circuit runs on AC: its size over the last
 *  statistics window (the average, or the peak when it swings both ways) and its direction (0 when it alternates). */
export function steadyCurrent(r: Result, key: string, now: number): { size: number; dir: -1 | 0 | 1; text: string } {
  const s = r.stats[key];
  const text = readout(r, key, Math.abs(now), 'A');
  const dir = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0) as -1 | 0 | 1;
  const spread = s ? s.max - s.min : 0;
  if (!s || spread <= Math.max(NOISE.A, 0.02 * Math.max(Math.abs(s.min), Math.abs(s.max)))) return { size: Math.abs(now), dir: dir(now), text };
  if (s.min < 0 && s.max > 0) return { size: Math.max(-s.min, s.max), dir: 0, text };
  return { size: Math.abs(s.avg), dir: dir(now), text };
}

/** Current through a part: of its sim element that carries the most (collector current of a transistor). */
export function partCurrent(r: Result, id: string) {
  const els = r.partI[id] ?? [];
  const big = (k: number) => Math.max(Math.abs(els[k]), Math.abs(r.stats[`i:${id}#${k}`]?.max ?? 0), Math.abs(r.stats[`i:${id}#${k}`]?.min ?? 0));
  const k = els.reduce((best, _, j) => (big(j) > big(best) ? j : best), 0);
  return els.length ? readout(r, `i:${id}#${k}`, Math.abs(els[k]), 'A') : si(0, 'A');
}

/** Hover tip of a part: its name and value (its diagnostics are listed below it). */
export function partTip(c: Circuit, id: string) {
  const inst = c.parts.find((p) => p.id === id);
  if (!inst) return '';
  const def = PART[inst.type];
  return [nameOf(def), tr(def.label(inst.p)), tr(def.detail?.(inst.p) ?? '')].filter(Boolean).join(' · ');
}

/** Diagnostics shown in a hover tip: a part's own, or those of a track. */
export const notesFor = (msgs: Msg[], part?: string, track?: string) => msgs.filter((m) => (part ? m.part === part : !!track && m.track === track));

/** Speed of the current dots in pitches per second: log scale from 10 µA to 1 A. */
export const dotSpeed = (i: number, factor: number) => (0.6 + Math.log10(Math.abs(i) / 1e-5) * 0.8) * factor;
/** Spacing of the current dots along wires, tracks and legs (pitches). */
export const DOT_GAP = 1.2;
/** Currents below this get no dots. */
export const MIN_FLOW = 1e-5;
/** At most about this many dots are shown at once: a big circuit gets wider spacing everywhere. */
export const MAX_FLOW_DOTS = 260;
/** Dot spacing for a path: close to `base` and a whole number of times into its length, so dots run on evenly
 *  from one path into the next. */
export const dotGap = (length: number, base = DOT_GAP) => length / Math.max(1, Math.round(length / base));
/** Dot spacing of each path: DOT_GAP, all spread out alike when the paths would hold more than `max` dots together. */
export function dotGaps(paths: { length: number }[], max = MAX_FLOW_DOTS) {
  const total = paths.reduce((n, p) => n + p.length / DOT_GAP, 0);
  const k = Math.max(1, total / max);
  return paths.map((p) => dotGap(p.length, DOT_GAP * k));
}

/** Moving current dots. Each path (by key) keeps its own phase and a smoothed speed, so the dots never jump or
 *  restart when the simulation updates or the current changes a little. Positive current moves from the start of
 *  the path to its end (conventional direction, + to −). */
export class Flow {
  private state = new Map<string, { phase: number; v: number }>();
  /** Moves all paths on by `dt` seconds and returns their phases (distance of the first dot from the start). */
  step(paths: { key: string; i: number; gap: number }[], dt: number, factor: number) {
    const next = new Map<string, { phase: number; v: number }>();
    for (const p of paths) {
      const s = this.state.get(p.key) ?? { phase: 0, v: Math.sign(p.i) * dotSpeed(p.i, factor) };
      s.v += (Math.sign(p.i) * dotSpeed(p.i, factor) - s.v) * Math.min(1, dt * 4);
      s.phase = (((s.phase + s.v * dt) % p.gap) + p.gap) % p.gap;
      next.set(p.key, s);
    }
    this.state = next;
    return new Map([...next].map(([k, s]) => [k, s.phase]));
  }
}

/** A stable name for each current path (several paths of one part element are told apart by their order). */
export function flowKeys(segs: { d: string; wire?: string; part?: string; el?: number; track?: string }[]) {
  const seen = new Map<string, number>();
  return segs.map((s) => {
    const k = s.wire ? `w:${s.wire}` : s.track ? `t:${s.track}` : s.part ? `p:${s.part}#${s.el ?? ''}` : `s:${s.d}`;
    const n = seen.get(k) ?? 0;
    seen.set(k, n + 1);
    return `${k}/${n}`;
  });
}


// Sounds of the parts: the buzzer's tone while any buzzer sounds, and the click of a relay that switches over.
let ctx: AudioContext | undefined;
let tone: OscillatorNode | undefined;

const audio = () => (ctx ??= new AudioContext());

/** Turns the buzzer tone (about 2.3 kHz, quiet square wave) on or off. */
export function buzz(on: boolean) {
  if (on === !!tone) return;
  if (!on) return void (tone!.stop(), (tone = undefined));
  const a = audio();
  void a.resume();
  const gain = new GainNode(a, { gain: 0.04 });
  tone = new OscillatorNode(a, { type: 'square', frequency: 2300 });
  tone.connect(gain).connect(a.destination);
  tone.start();
}

/** A short click: a burst of noise that dies away in a few milliseconds. */
export function click() {
  const a = audio();
  void a.resume();
  const n = Math.round(a.sampleRate * 0.015);
  const buf = new AudioBuffer({ length: n, sampleRate: a.sampleRate });
  const d = buf.getChannelData(0);
  for (let k = 0; k < n; k++) d[k] = (Math.random() * 2 - 1) * Math.exp(-k / (n / 6)) * 0.5;
  const src = new AudioBufferSourceNode(a, { buffer: buf });
  src.connect(a.destination);
  src.start();
}

/** Undo and redo of circuit edits: snapshots of the whole circuit (as JSON). `push` records the state before an
 *  edit and clears what could be redone; `undo` and `redo` take the current state and return the one to restore. */
export class History {
  private past: string[] = [];
  private future: string[] = [];
  /** `size`: characters kept in all (a board at the limits of the import takes about 3 million). */
  constructor(private limit = 50, private size = 50_000_000) {}

  /** Records the state before an edit. A new edit after an undo drops the undone edits. */
  push(state: string) {
    this.past.push(state);
    let all = this.past.reduce((n, s) => n + s.length, 0);
    while (this.past.length > this.limit || (all > this.size && this.past.length > 1)) all -= this.past.shift()!.length;
    this.future.length = 0;
  }

  /** The state before the last edit, or undefined; `current` can then be redone. */
  undo(current: string) {
    const s = this.past.pop();
    if (s !== undefined) this.future.push(current);
    return s;
  }

  /** The state of the last undone edit, or undefined; `current` can then be undone again. */
  redo(current: string) {
    const s = this.future.pop();
    if (s !== undefined) this.past.push(current);
    return s;
  }

  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
}

/** Hover tip of a wire: its current. */
export const wireTip = (r: Result, id: string) => tr`Wire · ${readout(r, `i:w:${id}`, Math.abs(r.wireI[id] ?? 0), 'A')}`;
