// What a board is built of, from the top: copper layers and the insulation between them (thickness, material), the colour of
// its solder mask and the finish of its pads. Also the materials to choose from and usual builds.
// Materials: Rogers RO4000 and RT/duroid 5880 data sheets (design permittivity, 10 GHz), Isola 370HR and FR408HR (1–2 GHz);
// glass prepregs as in JLCPCB's table (7628: 4.4–4.6, 2116: 4.25, 3313: 4.05).
import { BIT, layersOf, spanMask, type Layer, type Pcb, type Sheet, type Stack, type Via } from './types';

/** `er`: permittivity, `df`: loss factor, `k`: heat conductivity along the board (W per m and K). */
export type Material = { id: string; name: string; er: number; df: number; k: number };
export const MATERIALS: Material[] = [
  { id: 'fr4', name: 'FR-4', er: 4.5, df: 0.02, k: 0.8 },
  { id: '7628', name: 'FR-4 prepreg 7628', er: 4.4, df: 0.02, k: 0.8 },
  { id: '2116', name: 'FR-4 prepreg 2116', er: 4.25, df: 0.02, k: 0.8 },
  { id: '3313', name: 'FR-4 prepreg 3313', er: 4.05, df: 0.02, k: 0.8 },
  { id: '370hr', name: 'Isola 370HR (high Tg)', er: 4.04, df: 0.021, k: 0.8 },
  { id: 'fr408hr', name: 'Isola FR408HR (fast signals)', er: 3.68, df: 0.0092, k: 0.4 },
  { id: 'ro4350b', name: 'Rogers RO4350B', er: 3.66, df: 0.0037, k: 0.69 },
  { id: 'ro4003c', name: 'Rogers RO4003C', er: 3.55, df: 0.0027, k: 0.71 },
  { id: '5880', name: 'Rogers RT/duroid 5880 (PTFE)', er: 2.2, df: 0.0009, k: 0.2 },
  { id: 'pi', name: 'Polyimide (flexible)', er: 3.4, df: 0.005, k: 0.2 },
  { id: 'alu', name: 'Aluminium base', er: 4.5, df: 0.02, k: 150 },
];
const OF = new Map(MATERIALS.map((m) => [m.id, m]));
export const materialOf = (g: Sheet) => OF.get(g.mat) ?? MATERIALS[0];

/** Copper to choose from (mm): half an ounce per square foot, one, two, three. */
export const COPPER = [0.0152, 0.0175, 0.035, 0.07, 0.105];
export const MASKS: Record<string, { name: string; color: string; over: string; pour: string; print: string }> = {
  green: { name: 'green', color: '#155a39', over: '#33a06a', pour: '#1d7347', print: '#e8eee9' },
  blue: { name: 'blue', color: '#173f7a', over: '#3f7fd0', pour: '#1f5299', print: '#eef1f6' },
  red: { name: 'red', color: '#7d1a1c', over: '#cf4a48', pour: '#992527', print: '#f6eeee' },
  black: { name: 'black', color: '#1b1d1f', over: '#4a4f54', pour: '#282b2e', print: '#eceff1' },
  white: { name: 'white', color: '#e4e6e3', over: '#bfc5c0', pour: '#d3d7d2', print: '#1b1d1f' },
  yellow: { name: 'yellow', color: '#b48b12', over: '#e0bd4d', pour: '#c69c1f', print: '#1f1c10' },
  purple: { name: 'purple', color: '#43215f', over: '#8156a8', pour: '#552e77', print: '#f1ecf5' },
};
export const FINISHES: Record<string, { name: string; color: string }> = {
  enig: { name: 'gold (ENIG)', color: '#d9b45c' }, hasl: { name: 'tin (HASL)', color: '#c3c8cb' }, osp: { name: 'bare copper (OSP)', color: '#c67f4a' },
};
export const maskOfStack = (b: Pcb) => MASKS[b.stack?.mask ?? 'green'] ?? MASKS.green;
export const finishOf = (b: Pcb) => FINISHES[b.stack?.finish ?? 'enig'] ?? FINISHES.enig;

const s = (h: number, mat: string, kind: Sheet['kind'] = 'core'): Sheet => ({ h, er: OF.get(mat)!.er, mat, kind });
const p = (h: number, mat: string) => s(h, mat, 'prepreg');
export type Build = { id: string; name: string; layers: Pcb['layers']; stack: Stack };
/** Usual builds; the first one of each number of layers is what a new board has. The 4-layer ones are those of JLCPCB. */
export const BUILDS: Build[] = [
  { id: '1', name: '1.6 mm FR-4', layers: 1, stack: { cu: [0.035], gaps: [s(1.53, 'fr4')] } },
  { id: '1a', name: '1.6 mm aluminium, for power LEDs', layers: 1, stack: { cu: [0.035], gaps: [s(1.5, 'alu')], mask: 'white' } },
  { id: '2', name: '1.6 mm FR-4', layers: 2, stack: { cu: [0.035, 0.035], gaps: [s(1.53, 'fr4')] } },
  { id: '2b', name: '1.0 mm FR-4', layers: 2, stack: { cu: [0.035, 0.035], gaps: [s(0.93, 'fr4')] } },
  { id: '2c', name: '0.8 mm FR-4', layers: 2, stack: { cu: [0.035, 0.035], gaps: [s(0.73, 'fr4')] } },
  { id: '2p', name: '1.6 mm FR-4, copper 70 µm', layers: 2, stack: { cu: [0.07, 0.07], gaps: [s(1.46, 'fr4')] } },
  { id: '2r', name: '0.5 mm Rogers RO4350B', layers: 2, stack: { cu: [0.035, 0.035], gaps: [s(0.508, 'ro4350b')] } },
  { id: '2f', name: '0.1 mm polyimide, flexible', layers: 2, stack: { cu: [0.0175, 0.0175], gaps: [s(0.05, 'pi')], mask: 'yellow' } },
  { id: '4', name: '1.6 mm, prepreg 7628', layers: 4, stack: { cu: [0.035, 0.0152, 0.0152, 0.035], gaps: [p(0.2104, '7628'), { ...s(1.065, 'fr4'), er: 4.4 }, p(0.2104, '7628')] } },
  { id: '4b', name: '1.6 mm, prepreg 3313 (thin)', layers: 4, stack: { cu: [0.035, 0.0152, 0.0152, 0.035], gaps: [p(0.1, '3313'), s(1.265, 'fr4'), p(0.1, '3313')] } },
  { id: '4r', name: '1.6 mm, Rogers RO4350B outside', layers: 4, stack: { cu: [0.035, 0.0152, 0.0152, 0.035], gaps: [s(0.254, 'ro4350b'), p(0.95, 'fr4'), s(0.254, 'ro4350b')] } },
  { id: '6', name: '1.6 mm, prepreg 3313', layers: 6, stack: { cu: [0.035, 0.0175, 0.0175, 0.0175, 0.0175, 0.035], gaps: [p(0.1, '3313'), s(0.565, 'fr4'), p(0.127, '2116'), s(0.565, 'fr4'), p(0.1, '3313')] } },
  { id: '8', name: '1.6 mm, prepreg 3313', layers: 8, stack: { cu: [0.035, 0.0175, 0.0175, 0.0175, 0.0175, 0.0175, 0.0175, 0.035], gaps: [p(0.1, '3313'), s(0.3, 'fr4'), p(0.127, '2116'), s(0.3, 'fr4'), p(0.127, '2116'), s(0.3, 'fr4'), p(0.1, '3313')] } },
];
export const buildsOf = (layers: number) => BUILDS.filter((x) => x.layers === layers);
/** The build of a board: its own, or the usual one. */
export const stackOf = (b: Pcb): Stack => (b.stack && b.stack.cu.length === b.layers ? b.stack : buildsOf(b.layers)[0].stack);

/** Copper thickness of a layer (mm). */
export const copperThick = (b: Pcb, l: Layer) => stackOf(b).cu[layersOf(b).indexOf(l)] ?? 0.035;
const RHO = 1.72e-8;
/** Resistance of a track per length ÷ width on a layer given as a bit (Ω). */
export function squares(b: Pcb): (mask: number) => number {
  const by = new Map(layersOf(b).map((l) => [BIT[l], RHO / (copperThick(b, l) * 1e-3)]));
  return (mask) => by.get(mask) ?? RHO / 35e-6;
}
/** Depth of each copper layer from the top one (mm), over the insulation alone. */
export function depths(b: Pcb): Partial<Record<Layer, number>> {
  const { gaps } = stackOf(b), l = layersOf(b), out: Partial<Record<Layer, number>> = {};
  if (l.length === 1) return { F: 0, B: gaps[0].h };
  let z = 0;
  l.forEach((x, k) => { out[x] = z; z += gaps[k]?.h ?? 0; });
  return out;
}
/** The whole thickness: insulation and copper (mm). */
export const thickness = (b: Pcb) => { const { cu, gaps } = stackOf(b); return [...cu, ...gaps.map((g) => g.h)].reduce((a, x) => a + x, 0); };

/** What kind of via it is: through the whole board, from an outside to an inner layer, or between inner layers; `micro`: a
 *  tiny one burnt by laser to the next layer. */
export type ViaKind = 'through' | 'blind' | 'buried' | 'micro';
export function kindOf(b: { layers: number }, v: Pick<Via, 'from' | 'to'> & { hole?: number }): ViaKind {
  const l = layersOf(b), i = v.from ? l.indexOf(v.from) : 0, j = v.to ? l.indexOf(v.to) : l.length - 1;
  if (i <= 0 && (j < 0 || j >= l.length - 1)) return 'through';
  if (Math.abs(j - i) === 1 && v.hole !== undefined && v.hole <= 0.15 + 1e-6) return 'micro';
  return i <= 0 || j >= l.length - 1 ? 'blind' : 'buried';
}
export const KIND_NAMES: Record<ViaKind, string> = { through: 'through', blind: 'blind', buried: 'buried', micro: 'microvia' };
/** How deep a via's hole is (mm); a laser stops at the copper it reaches, so of a microvia only the insulation counts. */
export function depthOf(b: Pcb, v: Pick<Via, 'from' | 'to'>, micro = false) {
  const { cu, gaps } = stackOf(b), l = layersOf(b), m = spanMask(v);
  let d = 0;
  l.forEach((x, k) => { if (m & BIT[x] && !micro) d += cu[k]; if (k + 1 < l.length && m & BIT[x] && m & BIT[l[k + 1]]) d += gaps[k].h; });
  return l.length === 1 ? cu[0] + gaps[0].h : d;
}
/** Two holes are in each other's way when they go through the same insulation. */
export const holesMeet = (m1: number, m2: number) => { const m = m1 & m2; return (m & (m - 1)) !== 0; };

/** A build out of a file, made whole: a number for every layer, everything in range. The boards of older versions had one
 *  number for the outer copper, the inner copper, the insulation under the outer layers and the middle. */
export function asStack(raw: unknown, layers: number): Stack | undefined {
  if (!raw || typeof raw !== 'object') return;
  const r = raw as Partial<Stack> & { cu?: unknown; inner?: number; pre?: number; core?: number; er?: number }, usual = buildsOf(layers)[0].stack;
  const num = (v: unknown, lo: number, hi: number, or: number) => (typeof v === 'number' && v >= lo && v <= hi ? +v.toFixed(4) : or);
  if (typeof r.cu === 'number') {
    const last = usual.cu.length - 1, er = num(r.er, 1, 15, 4.5);
    return { cu: usual.cu.map((c, k) => num(k && k < last ? r.inner : r.cu, 0.005, 0.4, c)), gaps: usual.gaps.map((g, k) => ({ ...g, er, h: num(k && k < usual.gaps.length - 1 ? r.core : layers > 2 ? r.pre : r.core, 0.01, 6, g.h) })) };
  }
  if (!Array.isArray(r.cu) || !Array.isArray(r.gaps)) return;
  const [cu, gaps] = [r.cu as unknown[], r.gaps as Partial<Sheet>[]];
  return {
    cu: usual.cu.map((c, k) => num(cu[k], 0.005, 0.4, c)),
    gaps: usual.gaps.map((g, k) => { const q = gaps[k] ?? g; return { h: num(q.h, 0.01, 6, g.h), er: num(q.er, 1, 15, g.er), mat: OF.has(q.mat!) ? q.mat! : 'fr4', kind: q.kind === 'prepreg' ? 'prepreg' : 'core' }; }),
    ...(r.mask && MASKS[r.mask] && r.mask !== 'green' && { mask: r.mask }), ...(r.finish && FINISHES[r.finish] && r.finish !== 'enig' && { finish: r.finish }),
  };
}
/** The material a name in another program's file means. */
export function materialNamed(name: string, er: number): string {
  const n = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return (/4350/.test(n) ? 'ro4350b' : /4003/.test(n) ? 'ro4003c' : /5880|ptfe|teflon/.test(n) ? '5880' : /408hr/.test(n) ? 'fr408hr' : /370hr/.test(n) ? '370hr' : /polyimide|kapton/.test(n) ? 'pi' : /^al/.test(n) ? 'alu' : /7628/.test(n) ? '7628' : /2116/.test(n) ? '2116' : /[23]313/.test(n) ? '3313' : er > 1 && er < 2.6 ? '5880' : 'fr4');
}
/** A span kept only when it joins two layers the board has; a whole one means a through via. */
export function cleanSpan(b: { layers: number }, v: { from?: unknown; to?: unknown }): { from?: Layer; to?: Layer } {
  const l = layersOf(b), i = l.indexOf(v.from as Layer), j = l.indexOf(v.to as Layer);
  if (i < 0 || j < 0 || i === j) return {};
  const [p, q] = [Math.min(i, j), Math.max(i, j)];
  return p === 0 && q === l.length - 1 ? {} : { from: l[p], to: l[q] };
}
