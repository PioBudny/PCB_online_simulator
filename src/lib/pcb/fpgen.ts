// Footprints made from a few numbers (the generator in FootprintEditor.svelte): pins in one row, in two rows, on four sides or in
// a grid, with a thermal pad in the middle when wanted. Sizes in mm, the middle at 0, 0; numbers as chips have them.
import { FP_FORMAT, type FpFile, type FpPad } from './ownfp';

export type Layout = 'row' | 'dual' | 'quad' | 'grid';
export type GenSpec = {
  layout: Layout; pins: number; /** between neighbours */ pitch: number;
  /** Between the middles of the two rows (for `quad` both ways). */
  span: number;
  /** A pad: across the row and along its pitch. */
  long: number; wide: number;
  /** Hole of a through-hole pad, 0: surface mount. */
  drill: number;
  /** Side of the thermal pad, 0: none. */
  heat: number; height: number;
};
/** Good first values of the usual cases. */
export const GEN_PRESETS: { name: string; spec: GenSpec }[] = [
  { name: 'SOIC-8', spec: { layout: 'dual', pins: 8, pitch: 1.27, span: 4.95, long: 1.95, wide: 0.6, drill: 0, heat: 0, height: 1.5 } },
  { name: 'TSSOP-16', spec: { layout: 'dual', pins: 16, pitch: 0.65, span: 5.725, long: 1.475, wide: 0.4, drill: 0, heat: 0, height: 1 } },
  { name: 'SOT-23-6', spec: { layout: 'dual', pins: 6, pitch: 0.95, span: 2.275, long: 1.325, wide: 0.6, drill: 0, heat: 0, height: 1.1 } },
  { name: 'QFN-32', spec: { layout: 'quad', pins: 32, pitch: 0.5, span: 4.9, long: 0.85, wide: 0.28, drill: 0, heat: 3.45, height: 0.9 } },
  { name: 'LQFP-48', spec: { layout: 'quad', pins: 48, pitch: 0.5, span: 8.35, long: 1.5, wide: 0.3, drill: 0, heat: 0, height: 1.4 } },
  { name: 'DIP-16', spec: { layout: 'dual', pins: 16, pitch: 2.54, span: 7.62, long: 1.6, wide: 1.6, drill: 0.8, heat: 0, height: 3.6 } },
  { name: 'Pin header 1×6', spec: { layout: 'row', pins: 6, pitch: 2.54, span: 0, long: 1.7, wide: 1.7, drill: 1, heat: 0, height: 8.5 } },
  { name: 'BGA-64', spec: { layout: 'grid', pins: 64, pitch: 0.8, span: 0, long: 0.4, wide: 0.4, drill: 0, heat: 0, height: 1.2 } },
  { name: '0805', spec: { layout: 'dual', pins: 2, pitch: 1, span: 1.825, long: 1.025, wide: 1.4, drill: 0, heat: 0, height: 0.6 } },
];
const LETTERS = 'ABCDEFGHJKLMNPRTUVWY';
const r = (x: number) => +x.toFixed(4) || 0;

export function generate(g: GenSpec): FpPad[] {
  const n = Math.max(1, Math.min(1000, Math.round(g.pins))), pads: FpPad[] = [];
  const put = (num: string, x: number, y: number, w: number, h: number) => pads.push({ num, x: r(x), y: r(y), w: r(w), h: r(h), shape: g.drill ? (num === '1' ? 'rect' : w === h ? 'round' : 'oval') : g.layout === 'grid' ? 'round' : 'rect', ...(g.drill && { drill: g.drill }) });
  const spot = (k: number, of: number) => (k - (of - 1) / 2) * g.pitch;
  if (g.layout === 'row') for (let k = 0; k < n; k++) put(`${k + 1}`, spot(k, n), 0, g.wide, g.long);
  else if (g.layout === 'dual') {
    const half = Math.ceil(n / 2);
    for (let k = 0; k < half; k++) put(`${k + 1}`, -g.span / 2, spot(k, half), g.long, g.wide);
    for (let k = 0; k < n - half; k++) put(`${half + k + 1}`, g.span / 2, -spot(k, n - half), g.long, g.wide);
  } else if (g.layout === 'quad') {
    const side = Math.ceil(n / 4), s = g.span / 2;
    for (let k = 0; k < n; k++) {
      const at = spot(k % side, side), on = Math.floor(k / side);
      if (on === 0) put(`${k + 1}`, -s, at, g.long, g.wide);
      else if (on === 1) put(`${k + 1}`, at, s, g.wide, g.long);
      else if (on === 2) put(`${k + 1}`, s, -at, g.long, g.wide);
      else put(`${k + 1}`, -at, -s, g.wide, g.long);
    }
  } else {
    const across = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / across), row = (k: number): string => (k < LETTERS.length ? LETTERS[k] : row(Math.floor(k / LETTERS.length) - 1) + LETTERS[k % LETTERS.length]);
    for (let k = 0; k < n; k++) put(`${row(Math.floor(k / across))}${(k % across) + 1}`, spot(k % across, across), spot(Math.floor(k / across), rows), g.wide, g.long);
  }
  if (g.heat > 0 && g.layout !== 'grid') pads.push({ num: `${n + 1}`, x: 0, y: 0, w: g.heat, h: g.heat, shape: 'rect' });
  return pads;
}

/** The body that fits between or over the pads. */
export function bodyFor(g: GenSpec): FpFile['body'] {
  const n = Math.max(1, Math.round(g.pins)), long = (k: number) => ((k - 1) * g.pitch + Math.max(g.wide, g.pitch * 0.9)) / 2;
  if (g.layout === 'row') return [-long(n), -Math.max(1.25, g.long / 2), long(n), Math.max(1.25, g.long / 2)].map(r) as FpFile['body'];
  if (g.layout === 'grid') { const a = Math.ceil(Math.sqrt(n)), b = Math.ceil(n / a); return [-long(a) - g.pitch * 0.3, -long(b) - g.pitch * 0.3, long(a) + g.pitch * 0.3, long(b) + g.pitch * 0.3].map(r) as FpFile['body']; }
  const inside = Math.max(0.4, g.span / 2 - (g.drill ? g.long * 0.6 : g.long * (g.pins > 2 ? 0.35 : -0.1)));
  if (g.layout === 'dual') return [-inside, -long(Math.ceil(n / 2)) - (n > 2 ? g.pitch * 0.2 : -g.wide * 0.05), inside, long(Math.ceil(n / 2)) + (n > 2 ? g.pitch * 0.2 : -g.wide * 0.05)].map(r) as FpFile['body'];
  return [-inside, -inside, inside, inside].map(r) as FpFile['body'];
}

export const footprintFrom = (g: GenSpec, name: string): FpFile => ({ format: FP_FORMAT, version: 1, name, pads: generate(g), body: bodyFor(g), height: g.height });
