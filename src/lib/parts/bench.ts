
import { tr } from '../i18n';
import { METAL, type Solid, type Vec } from './types';

// Shared pieces of the bench instruments (power supply, signal generator, multimeter, oscilloscope). Each one is a
// case standing on the desk behind the board with its front panel toward the viewer. The panel is described once as
// a list of elements and drawn from it in 2D (seen from the front) and in 3D (on the front face of the case).
// Panel coordinates: x to the right, y up from the desk to −height (y = 0 is the desk); the front face is at local
// y = 0 in 3D, so a panel point (x, y) sits at (x, 0, DESK − y).

/** Where the instruments stand in 3D: on risers as high as the board's top (y = 0), so their jacks, cables and the
 *  board are at one level and nothing looks sunk behind the board. */
export const DESK = 0;
/** The desk itself, below the board (the board is 3.3 pitches, 8.5 mm, thick). */
export const FLOOR = -3.3;

/** A dark riser under an instrument (front `w` wide, `d` deep, its front edge at local y = −y0) from the desk up to
 *  DESK, a little inside the case. */
export const riser = (w: number, d: number, y0 = 0): Solid => ({ box: [w - 0.6, d - 0.6, DESK - FLOOR], at: [w / 2, -y0 - d / 2, (FLOOR + DESK) / 2], round: 0.2, color: '#3b4047' });
export type P = [number, number];
type Box = [number, number, number, number];
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const pt = ([x, y]: P) => `${r3(x)} ${r3(y)}`;
export const polyline = (ps: P[]) => ps.map(pt).join(' ');
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export type El =
  /** Flat area; `h` = how far it stands out of the face in 3D. */
  | { rect: Box; fill: string; r?: number; h?: number }
  | { text: string; at: P; size: number; fill: string; anchor?: 'start' | 'middle' | 'end'; mono?: boolean }
  /** Line (grid, trace), `w` wide; `glow` lights it in 3D. */
  | { line: P[]; stroke: string; w: number; glow?: boolean }
  | { knob: P; r: number; a?: number }
  /** Push button with a label; `lit` = its lamp is on (the fill glows). */
  | { key: Box; fill: string; label?: string; ink?: string; lit?: boolean }
  /** Input/output jack: BNC (metal bayonet) or banana socket with a colored collar. */
  | { jack: P; bnc?: boolean; color: string };

/** 3D position of a panel point, `out` in front of the face. */
export const face = ([x, y]: P, out = 0): Vec => [x, out, DESK - y];

/** Front view as SVG. */
export function panel2d(els: El[]): string {
  return els
    .map((e) => {
      if ('rect' in e) {
        const [x0, y0, x1, y1] = e.rect;
        return `<rect x="${r3(x0)}" y="${r3(y0)}" width="${r3(x1 - x0)}" height="${r3(y1 - y0)}" rx="${e.r ?? 0}" fill="${e.fill}"/>`;
      }
      if ('text' in e)
        return `<text x="${r3(e.at[0])}" y="${r3(e.at[1])}" font-size="${e.size}" fill="${e.fill}" text-anchor="${e.anchor ?? 'start'}" font-family="${e.mono ? 'ui-monospace, monospace' : 'sans-serif'}" font-weight="${e.mono ? 'bold' : 'normal'}">${esc(e.text)}</text>`;
      if ('line' in e)
        return `<polyline points="${polyline(e.line)}" stroke="${e.stroke}" stroke-width="${e.w}" fill="none" stroke-linejoin="round"/>`;
      if ('knob' in e) {
        const [x, y] = e.knob;
        const a = e.a ?? Math.PI / 2;
        return `<circle cx="${x}" cy="${y}" r="${r3(e.r * 1.15)}" fill="#111316"/><circle cx="${x}" cy="${y}" r="${e.r}" fill="#3a3e44"/>
          <circle cx="${x}" cy="${y}" r="${r3(e.r * 0.78)}" fill="#2a2d32"/>
          <line x1="${r3(x + 0.3 * e.r * Math.cos(a))}" y1="${r3(y - 0.3 * e.r * Math.sin(a))}" x2="${r3(x + 0.85 * e.r * Math.cos(a))}" y2="${r3(y - 0.85 * e.r * Math.sin(a))}" stroke="#e8e8e8" stroke-width="${r3(e.r * 0.12)}" stroke-linecap="round"/>`;
      }
      if ('key' in e) {
        const [x0, y0, x1, y1] = e.key;
        const size = r3(Math.min((y1 - y0) * 0.5, ((x1 - x0) / Math.max(1, e.label?.length ?? 1)) * 1.45));
        return `<rect x="${r3(x0)}" y="${r3(y0)}" width="${r3(x1 - x0)}" height="${r3(y1 - y0)}" rx="${r3((y1 - y0) * 0.18)}" fill="${e.fill}" stroke="#0008" stroke-width="0.03"/>${
          e.lit ? `<rect x="${r3(x0)}" y="${r3(y0)}" width="${r3(x1 - x0)}" height="${r3(y1 - y0)}" rx="${r3((y1 - y0) * 0.18)}" fill="none" stroke="#fff8" stroke-width="0.05"/>` : ''}${
          e.label ? `<text x="${r3((x0 + x1) / 2)}" y="${r3((y0 + y1) / 2 + size * 0.36)}" font-size="${size}" fill="${e.ink ?? '#e6e6e6'}" text-anchor="middle" font-family="sans-serif">${esc(e.label)}</text>` : ''}`;
      }
      const [x, y] = e.jack;
      return e.bnc
        ? `<circle cx="${x}" cy="${y}" r="0.5" fill="${e.color}"/><circle cx="${x}" cy="${y}" r="0.4" fill="#d5d8dc" stroke="#888" stroke-width="0.04"/>
          <circle cx="${x}" cy="${y}" r="0.22" fill="#2a2a2a"/><circle cx="${x}" cy="${y}" r="0.07" fill="#e0c060"/>`
        : `<circle cx="${x}" cy="${y}" r="0.42" fill="${e.color}" stroke="#0006" stroke-width="0.04"/><circle cx="${x}" cy="${y}" r="0.2" fill="#1a1a1a"/>
          <circle cx="${x}" cy="${y}" r="0.11" fill="${METAL}"/>`;
    })
    .join('');
}

/** The same panel on the front face (y = 0) of a case in 3D. */
export function panel3d(els: El[]): Solid[] {
  // Like the SVG, later elements lie on top: each flat area stands a little further out than the ones before it.
  let top = 0;
  return els.flatMap((e): Solid[] => {
    if ('rect' in e) {
      const [x0, y0, x1, y1] = e.rect;
      const h = (top += e.h ?? 0.012);
      return [{ box: [x1 - x0, h, y1 - y0], at: face([(x0 + x1) / 2, (y0 + y1) / 2], h / 2), color: e.fill, ...(e.r && { round: Math.min(e.r, h / 2) }) }];
    }
    if ('text' in e) {
      const w = e.text.length * e.size * 0.62 + e.size * 0.2;
      const dx = e.anchor === 'middle' ? 0 : e.anchor === 'end' ? -w / 2 : w / 2;
      const at = face([e.at[0] + dx, e.at[1] - e.size * 0.36], top + 0.03);
      // Fixed-width text is what a display shows: it is seen in the dark too.
      return [{ decal: e.text, size: [w, e.size * 1.25], at, facing: 'front', color: e.fill, ...(e.mono && { lit: true }) }];
    }
    if ('line' in e)
      return e.line.length < 2 ? [] : [{ lead: e.line.map((p) => face(p, top + e.w / 2 + 0.005)), r: e.w / 2, color: e.stroke, glow: e.glow ? 1 : 0.4 }];
    if ('knob' in e) {
      const a = e.a ?? Math.PI / 2;
      const [x, y] = e.knob;
      const r = e.r;
      return [
        { cyl: [r * 1.15, 0.12], at: face(e.knob, 0.06), axis: 'y', color: '#111316' },
        { lathe: [[r, 0], [r, r * 0.6], [r * 0.85, r * 0.75], [0, r * 0.75]], at: face(e.knob, 0.1), axis: 'y', color: '#3a3e44' },
        { lead: [face([x + 0.3 * r * Math.cos(a), y - 0.3 * r * Math.sin(a)], 0.1 + r * 0.77), face([x + 0.85 * r * Math.cos(a), y - 0.85 * r * Math.sin(a)], 0.1 + r * 0.77)], r: r * 0.06, color: '#e8e8e8' },
      ];
    }
    if ('key' in e) {
      const [x0, y0, x1, y1] = e.key;
      const out: Solid[] = [{ box: [x1 - x0, 0.22, y1 - y0], at: face([(x0 + x1) / 2, (y0 + y1) / 2], 0.11), round: 0.06, color: e.fill, glow: e.lit ? 0.6 : 0 }];
      if (e.label) {
        const size = Math.min((y1 - y0) * 0.5, ((x1 - x0) / Math.max(1, e.label.length)) * 1.45);
        out.push({ decal: e.label, size: [x1 - x0 - 0.06, size * 1.25], at: face([(x0 + x1) / 2, (y0 + y1) / 2], 0.235), facing: 'front', color: e.ink ?? '#e6e6e6' });
      }
      return out;
    }
    const [x, y] = e.jack;
    return e.bnc
      ? [
          { cyl: [0.5, 0.06], at: face(e.jack, 0.03), axis: 'y', color: e.color },
          { cyl: [0.36, 0.55], at: face(e.jack, 0.3), axis: 'y', color: METAL },
          { cyl: [0.06, 0.3], at: face([x - 0.36, y], 0.4), axis: 'x', color: METAL },
          { cyl: [0.06, 0.3], at: face([x + 0.36, y], 0.4), axis: 'x', color: METAL },
          { cyl: [0.24, 0.05], at: face(e.jack, 0.56), axis: 'y', color: '#2a2a2a' },
          { cyl: [0.06, 0.1], at: face(e.jack, 0.6), axis: 'y', color: '#e0c060' },
        ]
      : [
          { lathe: [[0.42, 0], [0.42, 0.35], [0.3, 0.5], [0.2, 0.5]], at: face(e.jack, 0), axis: 'y', color: e.color },
          { cyl: [0.12, 0.3], at: face(e.jack, 0.4), axis: 'y', color: METAL },
        ];
  });
}

/** Instrument case: front panel `w` × `h` (panel units: x 0…w, y −h…0) and `d` deep, standing on the desk. */
export const case3d = (w: number, h: number, d: number, color: string): Solid[] => [
  { box: [w, d, h], at: [w / 2, -d / 2, DESK + h / 2], round: 0.4, color },
  riser(w, d),
];

/** A terminal pin's 3D position: in front of the jack at panel point (x, y). */
export const jackAt = ([x, y]: P, bnc = false): Vec => face([x, y], bnc ? 0.6 : 0.5);

/** A part pin that is a jack on the panel at `p`; `color` = the wire color it suggests. */
export const terminalPin = (id: string, p: P, name: string, color: string, bnc = false) =>
  ({ id, x: p[0], y: p[1], name, terminal: { at: jackAt(p, bnc), color } });

/** One and a half periods of a waveform in a w × h box with its left middle at (x, y): polyline points. */
export function wave(kind: string, x: number, y: number, w: number, h: number): P[] {
  const f = (t: number) => {
    const s = t % 1;
    if (kind === 'square') return s < 0.5 ? 1 : -1;
    if (kind === 'triangle') return s < 0.5 ? -1 + 4 * s : 3 - 4 * s;
    if (kind === 'ramp') return -1 + 2 * s;
    return Math.sin(2 * Math.PI * t);
  };
  const n = 60;
  const out: P[] = [];
  for (let k = 0; k <= n; k++) {
    const t = (k / n) * 1.5;
    // Vertical edges of square and ramp waves: add the point before the jump.
    if (k && (kind === 'square' || kind === 'ramp') && Math.abs(f(t) - f(t - 1.5 / n)) > 1.2) out.push([r3(x + (k / n) * w), r3(y - (h / 2) * f(t - 1.5 / n))]);
    out.push([r3(x + (k / n) * w), r3(y - (h / 2) * f(t))]);
  }
  return out;
}

/** Flow paths for current dots between two terminals (2D panel points, 3D jack positions). */
export const flows = (a: P, b: P, a3: Vec, b3: Vec) => ({ flow: { 0: `M${pt(a)} L${pt(b)}` }, flow3d: { 0: [a3, b3] } });

// Value steps of the knobs on instrument front panels (see controls.ts).
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number, step: number) => Math.round(v / step) * step;
/** `steps` steps of `step` from v, kept in [lo, hi] (and free of rounding noise). */
export const stepLinear = (v: number, steps: number, step: number, lo: number, hi: number) =>
  +clamp(round(v, step) + steps * step, lo, hi).toFixed(6);
/** The value `steps` places further in an ascending list (from the nearest one to v), kept in the list. */
export function stepList(list: number[], v: number, steps: number) {
  const near = list.reduce((best, x, k) => (Math.abs(Math.log(x / v)) < Math.abs(Math.log(list[best] / v)) ? k : best), 0);
  return list[clamp(near + steps, 0, list.length - 1)];
}
/** Round values for a log knob (frequency): 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8 in every decade. */
const NICE = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8];
/** `steps` round values up (or down) from v, kept in [lo, hi]. A value between two round ones goes to the next
 *  one in the direction of the turn. */
export function stepNice(v: number, steps: number, lo: number, hi: number) {
  const all: number[] = [];
  for (let e = Math.floor(Math.log10(lo)) - 1; e <= Math.ceil(Math.log10(hi)); e++) for (const n of NICE) all.push(+(n * 10 ** e).toPrecision(3));
  const list = all.filter((x) => x >= lo * 0.9999 && x <= hi * 1.0001);
  let k = steps > 0 ? list.findIndex((x) => x > v * 1.0001) - 1 : list.findIndex((x) => x >= v * 0.9999);
  if (steps > 0 && k < -1) k = list.length - 1; // above the list: stays at the top
  if (steps < 0 && k < 0) k = list.length;
  return list[clamp(k + steps, 0, list.length - 1)];
}



/** Keypad of an instrument: the text typed so far after key `k` (a digit, '.', '±' or '⌫'). */
export function typeKey(entry: string, k: string) {
  if (k === '⌫') return entry.slice(0, -1);
  if (k === '±') return entry.startsWith('-') ? entry.slice(1) : `-${entry}`;
  if ((k === '.' && entry.includes('.')) || entry.replace(/^-/, '').length >= 7) return entry;
  return entry + k;
}
/** The number typed on a keypad, if it is one. */
export const typedValue = (entry: string) => (/\d/.test(entry) && Number.isFinite(+entry) ? +entry : null);
/** Tip of a keypad key. */
export const keyTip = (k: string, then: string) =>
  k === '⌫' ? tr('Keypad: delete the last digit') : tr`Keypad: type a value, then ${then}`;
