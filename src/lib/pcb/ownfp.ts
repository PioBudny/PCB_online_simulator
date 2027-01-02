// Footprints of the user: pads and a body drawn by hand (FootprintEditor.svelte) or fetched from a library, for any part whose
// pins they fit. They are kept in the browser and travel with the circuits that use them (`lib` of a saved file, beside part
// files). A part names its own by `fp`: `own-` and a code of what the footprint is.
import type { Box, PartDef, Solid } from '../parts/types';
import { MM } from './types';

export const FP_FORMAT = 'pcb-footprint';
/** A pad: sizes in mm from the middle of the footprint, y down, `turn` in degrees clockwise. Pads of one number are one pin. */
export type FpPad = { num: string; x: number; y: number; w: number; h: number; shape: 'round' | 'rect' | 'oval'; drill?: number; turn?: number; far?: true };
export type FpFile = {
  format: typeof FP_FORMAT; version: 1; name: string; pads: FpPad[];
  /** The body: [x0, y0, x1, y1] and its height in mm. */
  body: Box; height: number; color?: string;
  /** Which pin of the part each number is, where the usual numbers do not say. */
  pins?: Record<string, string>;
  /** Where it is from. */
  source?: string;
};

export class FootprintError extends Error {}
const text = (s: unknown, max: number) => String(s ?? '').replace(/[^\p{L}\p{N}_+\-./ (),~#:×]/gu, '').trim().slice(0, max);
const NUM = /^[A-Za-z0-9_+-]{1,16}$/;
/** Checks a footprint from outside; keeps only what is known. */
export function validateFootprint(data: unknown): FpFile {
  const d = data as Partial<FpFile>;
  if (!d || typeof d !== 'object' || d.format !== FP_FORMAT) throw new FootprintError('not a footprint');
  const within = (v: unknown, lo: number, hi: number) => { if (typeof v !== 'number' || !(v >= lo && v <= hi)) throw new FootprintError(`a number from ${lo} to ${hi} was expected`); return +v.toFixed(4); };
  if (!Array.isArray(d.pads) || !d.pads.length || d.pads.length > 1500) throw new FootprintError('1 to 1500 pads');
  const pads = d.pads.map((p): FpPad => {
    const w = within(p?.w, 0.05, 80), h = within(p?.h, 0.05, 80), drill = p.drill ? within(p.drill, 0.05, 20) : 0, turn = p.turn ? within(p.turn, -360, 360) : 0;
    return { num: NUM.test(String(p.num)) ? String(p.num) : '', x: within(p.x, -200, 200), y: within(p.y, -200, 200), w, h, shape: p.shape === 'round' || p.shape === 'oval' ? p.shape : 'rect', ...(drill && { drill: Math.min(drill, +(Math.max(w, h) * 0.95).toFixed(4)) }), ...(turn && { turn }), ...(p.far === true && { far: true as const }) };
  });
  const b = Array.isArray(d.body) && d.body.length === 4 ? d.body.map((v) => within(v, -200, 200)) : [-1, -1, 1, 1];
  if (b[2] - b[0] < 0.1) (b[0] -= 0.05), (b[2] += 0.05);
  if (b[3] - b[1] < 0.1) (b[1] -= 0.05), (b[3] += 0.05);
  const pins = d.pins && typeof d.pins === 'object' ? Object.fromEntries(Object.entries(d.pins).filter(([k, v]) => NUM.test(k) && typeof v === 'string' && NUM.test(v)).slice(0, 1500)) : {};
  return {
    format: FP_FORMAT, version: 1, name: text(d.name, 80) || 'Footprint', pads, body: b as unknown as Box, height: d.height === undefined ? 1 : within(d.height, 0.05, 60),
    ...(typeof d.color === 'string' && /^#[0-9a-f]{6}$/i.test(d.color) && { color: d.color.toLowerCase() }), ...(Object.keys(pins).length && { pins }), ...(d.source && { source: text(d.source, 80) }),
  };
}

export const hash = (s: string) => { let [a, b] = [0x811c9dc5, 0x1b873593]; for (let k = 0; k < s.length; k++) { const c = s.charCodeAt(k); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995); } return ((a >>> 0).toString(36) + (b >>> 0).toString(36)).slice(0, 12); };
export const idOf = (f: FpFile) => `own-${hash(JSON.stringify(f))}`;

const known = new Map<string, FpFile>(), listeners = new Set<() => void>();
export const footprintFile = (id: string | undefined) => (id ? known.get(id) : undefined);
export const onFootprintsChange = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));

const STORE = 'pcb-footprints', MOST = 300;
let library: string[] = [];
const store = () => { try { localStorage.setItem(STORE, JSON.stringify(library.map((id) => known.get(id)))); } catch {} };
/** Makes a (checked) footprint known; `keep`: also in the user's library in this browser. Returns its id. */
export function addFootprint(f: FpFile, keep = true): string {
  const id = idOf(f);
  known.set(id, f);
  if (keep && !library.includes(id)) (library = [...library, id].slice(-MOST)), store();
  listeners.forEach((g) => g());
  return id;
}
/** Takes a footprint out of the library; parts that have it keep it. */
export function dropFootprint(id: string) { library = library.filter((x) => x !== id); store(); listeners.forEach((g) => g()); }
export const libraryFootprints = () => library.map((id) => ({ id, file: known.get(id)! }));
function load() {
  try { for (const x of JSON.parse(localStorage.getItem(STORE) ?? '[]')) try { const f = validateFootprint(x), id = idOf(f); known.set(id, f); library.push(id); } catch {} } catch {}
}
if (typeof localStorage !== 'undefined') load();
/** Footprints that came with a circuit. */
export function useFootprints(lib: unknown) {
  if (Array.isArray(lib)) for (const x of lib.slice(0, 400)) if ((x as FpFile)?.format === FP_FORMAT) try { addFootprint(validateFootprint(x), false); } catch {}
}
/** The footprints a circuit's parts have. */
export const footprintsIn = (parts: { fp?: string }[]) => [...new Set(parts.map((p) => p.fp))].flatMap((id) => footprintFile(id) ?? []);

/** A plain body with its legs, a mark at the first pad and a text on top (pitches). */
export function plainBody(pads: { pin: string; x: number; y: number; w: number; h: number }[], [x0, y0, x1, y1]: Box, h: number, name: string, color = '#1d1e21', ink = '#d5d5d5', marked = pads[0]): Solid[] {
  const [w, d] = [x1 - x0, y1 - y0], [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2], tall = d > w * 1.4, size = Math.min((tall ? d : w) * 0.85 / Math.max(3, name.length * 0.6), (tall ? w : d) * 0.5, 0.8);
  const dot = Math.min(0.12, w * 0.08, d * 0.08), into = (v: number, a: number, b: number) => Math.min(Math.max(v, a + dot * 2), b - dot * 2);
  return [
    ...(pads.length > 300 ? [] : pads.filter((p) => p.x - p.w / 2 < x0 || p.x + p.w / 2 > x1 || p.y - p.h / 2 < y0 || p.y + p.h / 2 > y1).map((p): Solid => {
      // The part of a leg that shows: from the pad's middle to the body.
      const u = Math.min(Math.max(p.x, x0), x1), v = Math.min(Math.max(p.y, y0), y1), a = Math.min(p.w, p.h) * 0.6;
      return { box: [Math.abs(u - p.x) + a, Math.abs(v - p.y) + a, 0.06], at: [(u + p.x) / 2, (v + p.y) / 2, 0.03], color: '#c9ccd1' };
    })),
    { box: [w, d, h], at: [cx, cy, h / 2 + 0.02], color, round: Math.min(0.05, h / 4, w / 6, d / 6) },
    ...(pads.length > 2 && dot > 0.02 ? [{ cyl: [dot, 0.02], at: [into(marked.x, x0, x1), into(marked.y, y0, y1), h + 0.03], color: '#c9c9c9' } as Solid] : []),
    ...(name && size > 0.12 ? [{ decal: name, size: tall ? [size * 1.2, d * 0.85] : [w * 0.85, size * 1.2], at: [cx, cy, h + 0.04], color: ink, ...(tall && { turn: 90 }) } as Solid] : []),
  ];
}

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
/** The pads of a footprint on the pins of a part; a pad whose number is none of the pins gets a pin of its own, `~` and the number. */
export function padsFor(f: FpFile, def: Pick<PartDef, 'pins'>, numbers: Map<string, string>) {
  let spare = 0;
  return f.pads.map((p) => {
    const pin = f.pins?.[p.num] ?? numbers.get(p.num) ?? def.pins.find((q) => q.id === p.num || q.id.toLowerCase() === p.num.toLowerCase())?.id;
    return { pin: def.pins.some((q) => q.id === pin) ? pin! : `~${p.num || `nc${++spare}`}`, x: r4(p.x * MM), y: r4(p.y * MM), w: r4(p.w * MM), h: r4(p.h * MM), shape: p.shape, ...(p.drill && { drill: r4(p.drill * MM) }), ...(p.turn && { turn: p.turn }), ...(p.far && { far: true as const }) };
  });
}
