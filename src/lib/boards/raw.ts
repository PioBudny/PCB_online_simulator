// A board read from another program's file, in the terms those files share (millimetres, y down, angles counterclockwise),
// and how it becomes a board here: the outline out of its lines, nets, parts (match.ts finds the ones the simulator knows),
// tracks, vias, areas and texts. What cannot be kept is told in `notes`.
import { rotate, type Circuit, type Doc, type PartInst, type Pt } from '../circuit';
import { emptySch } from '../circuit';
import { boughtAs } from '../bom';
import { tr } from '../i18n';
import { PART } from '../parts';
import { addParts, validatePart } from '../partfile';
import type { LandSpec, PartFile } from '../partfile/format';
import { drc } from '../pcb/drc';
import { inside } from '../pcb/geom';
import { cleanSpan } from '../pcb/stack';
import { emptyPcb, LAYERS, mm, RULES, snap, toMm, type BoardText, type Cut, type Layer, type NetClass, type PadEdit, type Pcb, type Rules, type Stack } from '../pcb/types';
import { match } from './match';

export type RawPad = { num: string; /** what its pin does ("K", "B"), when the file says */ role?: string; net: string; x: number; y: number; w: number; h: number; /** degrees, counterclockwise on the screen */ rot: number; shape: 'round' | 'rect' | 'oval'; drill?: number; /** which outside a pad without a hole is on */ back: boolean; join?: 'solid' };
export type RawPart = {
  ref: string; value: string; /** name of the footprint and other words about the part */ lib: string; x: number; y: number; rot: number; back: boolean; pads: RawPad[];
  /** Its body: middle on the board, size along the part's own directions; height. */
  /** Numbers to buy it by; not put on the board. */
  buy?: { mpn?: string; lcsc?: string }; out?: boolean;
  body?: { x: number; y: number; w: number; h: number }; tall?: number;
};
export type RawBoard = {
  /** Copper layers from the top, by the names the file gives them. */
  layers: string[];
  parts: RawPart[];
  tracks: { layer: string; w: number; a: Pt; b: Pt }[];
  vias: { x: number; y: number; d: number; h: number; net: string; /** the first and last layer of a blind or buried one */ span?: [string, string] }[];
  zones: { layer: string; pts: Pt[]; net: string; top: number }[];
  /** Lines of the board's edge (outline and openings), in any order. */
  edge: Pt[][];
  /** Holes and slots without copper. */
  holes: { pts: Pt[]; r: number }[];
  texts: { x: number; y: number; text: string; size: number; w: number; rot: number; layer: string; align?: 'l' | 'r' }[];
  classes: { name: string; track: number; clear: number; via: number; drill: number; nets: string[] }[];
  stack?: Stack;
  notes: string[];
};
export const emptyRaw = (): RawBoard => ({ layers: [], parts: [], tracks: [], vias: [], zones: [], edge: [], holes: [], texts: [], classes: [], notes: [] });

/** Points of an arc round `c` from angle `a` over `sweep` (degrees, clockwise on the screen), near enough for a board. */
export function arc(c: Pt, r: number, a: number, sweep: number): Pt[] {
  const step = r > 0.03 ? 2 * Math.acos(Math.max(0, 1 - 0.02 / r)) : 1, n = Math.min(90, Math.max(2, Math.ceil(Math.abs((sweep * Math.PI) / 180) / step)));
  return Array.from({ length: n + 1 }, (_, k) => { const t = ((a + (sweep * k) / n) * Math.PI) / 180; return { x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) }; });
}
/** The arc through three points. */
export function arc3(a: Pt, m: Pt, b: Pt): Pt[] {
  const d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y));
  if (Math.abs(d) < 1e-9) return [a, b];
  const q = (p: Pt) => p.x * p.x + p.y * p.y;
  const c = { x: (q(a) * (m.y - b.y) + q(m) * (b.y - a.y) + q(b) * (a.y - m.y)) / d, y: (q(a) * (b.x - m.x) + q(m) * (a.x - b.x) + q(b) * (m.x - a.x)) / d };
  const deg = (p: Pt) => (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI, turn = (x: number) => ((x % 360) + 360) % 360;
  const to = turn(deg(b) - deg(a)), by = turn(deg(m) - deg(a));
  return [a, ...arc(c, Math.hypot(a.x - c.x, a.y - c.y), deg(a), by <= to ? to : to - 360).slice(1, -1), b];
}

const near = (a: Pt, b: Pt, d = 0.06) => Math.abs(a.x - b.x) < d && Math.abs(a.y - b.y) < d;
const areaOf = (p: Pt[]) => Math.abs(p.reduce((s, a, i) => s + a.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * a.y, 0) / 2);
/** Leaves out points that lie on the line between their neighbours, coarser until few enough are left. */
export function thin(ring: Pt[], most: number, by = 0.004): Pt[] {
  let out = ring.filter((p, k) => !near(p, ring[(k + 1) % ring.length], 1e-4));
  for (let d = by; ; d *= 2) {
    for (let on = true; on; ) {
      on = false;
      for (let k = out.length - 1; k >= 0 && out.length > 3; k--) {
        const a = out[(k + out.length - 1) % out.length], p = out[k], b = out[(k + 1) % out.length], l = Math.hypot(b.x - a.x, b.y - a.y);
        const off = l < 1e-9 ? Math.hypot(p.x - a.x, p.y - a.y) : Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / l;
        if (off < d) out.splice(k--, 1), (on = d > by);
      }
    }
    if (out.length <= most) return out;
    out = [...out];
  }
}

/** The closed rings the lines of an edge make, the largest first, and how many lines were left over. */
export function rings(lines: Pt[][]): { rings: Pt[][]; open: number } {
  const left = lines.filter((l) => l.length > 1).map((l) => [...l]), out: Pt[][] = [];
  let open = 0;
  while (left.length) {
    const run = left.shift()!;
    for (let found = true; found && !(run.length > 2 && near(run[0], run[run.length - 1])); ) {
      found = false;
      const end = run[run.length - 1];
      // The nearest end that meets this one.
      let best = -1, back = false, d = 0.1;
      left.forEach((l, k) => {
        for (const [p, b] of [[l[0], false], [l[l.length - 1], true]] as const) { const e = Math.hypot(p.x - end.x, p.y - end.y); if (e < d) (d = e), (best = k), (back = b); }
      });
      if (best >= 0) { const [l] = left.splice(best, 1); run.push(...(back ? l.reverse() : l).slice(1)); found = true; }
    }
    if (run.length > 3 && near(run[0], run[run.length - 1], 0.1)) out.push(run.slice(0, -1));
    else open++;
  }
  return { rings: out.filter((r) => areaOf(r) > 0.05).sort((a, b) => areaOf(b) - areaOf(a)), open };
}

const plain = (s: string, max: number) => s.replace(/[^\p{L}\p{N}_+\-./ ()~#]/gu, '').slice(0, max);
const angle = (x: number) => ((x % 180) + 180) % 180;

/** A place on the board as the part sees it (the other way of `toBoard`). */
function toPart(at: Pick<PartInst, 'x' | 'y' | 'rot' | 'side'>, p: Pt): Pt {
  const r = rotate(p.x - at.x, p.y - at.y, (4 - at.rot) & 3);
  return { x: at.side ? -r.x : r.x, y: r.y };
}
/** A pad of the file in the part's own directions (pitches). `at`: where the part lies, on the board's coordinates. */
export function padIn(at: Pick<PartInst, 'x' | 'y' | 'rot' | 'side'>, p: RawPad, o: Pt): Required<Omit<PadEdit, 'join'>> {
  const q = toPart(at, { x: mm(p.x - o.x), y: mm(p.y - o.y) });
  let turn = -p.rot - at.rot * 90, [w, h] = [mm(p.w), mm(p.h)];
  turn = angle(at.side ? -turn : turn);
  if (turn > 179.9) turn = 0;
  if (Math.abs(turn - 90) < 0.1) [w, h, turn] = [h, w, 0];
  else if (turn < 0.1 || p.shape === 'round') turn = 0;
  return { x: snap(q.x), y: snap(q.y), w: snap(w), h: snap(h), shape: p.shape, drill: p.drill ? snap(mm(p.drill)) : 0, turn: +turn.toFixed(2) };
}

/** A part the simulator does not know: a part of its own, with the file's pads and a plain body. */
function ownPart(p: RawPart, o: Pt): PartInst {
  const quarter = Math.round(p.rot / 90), at = { x: snap(mm(p.x - o.x)), y: snap(mm(p.y - o.y)), rot: (p.back ? 2 - quarter : 4 - quarter) & 3, ...(p.back && { side: 'b' as const }) };
  // Pads of one number are one pin, unless the file has them on different nets.
  const pins = new Map<string, { id: string; name: string; x: number; y: number }>(), taken = new Set<string>(), land: LandSpec[] = [];
  let spare = 0;
  for (const q of p.pads) {
    const num = q.num.replace(/[^A-Za-z0-9_+-]/g, '').slice(0, 12), key = num ? `${num}|${q.net}` : `|${spare++}`, e = padIn(at, q, o);
    let pin = pins.get(key);
    if (!pin) {
      let id = num || `nc${spare}`;
      for (let n = 2; taken.has(id); n++) id = `${num || 'nc'}_${n}`;
      taken.add(id);
      pins.set(key, (pin = { id, name: num ? `Pin ${q.num.slice(0, 20)}` : 'Not numbered', x: e.x, y: e.y }));
    }
    land.push({ pin: pin.id, x: e.x, y: e.y, w: e.w, h: e.h, shape: e.shape, ...(e.drill && { drill: e.drill }), ...(e.turn && { turn: e.turn }), ...(!q.drill && q.back !== p.back && { far: true as const }), ...(q.join && { join: q.join }) });
  }
  // Two pins in one place are told apart by a hair (a pin is found by its place).
  const spots = new Set<string>();
  for (const q of pins.values()) { while (spots.has(`${q.x},${q.y}`)) q.x = snap(q.x + 0.001); spots.add(`${q.x},${q.y}`); }
  let box: [number, number, number, number];
  if (p.body && p.body.w > 0.2 && p.body.h > 0.2) {
    const c = toPart(at, { x: mm(p.body.x - o.x), y: mm(p.body.y - o.y) }), [w, h] = [mm(p.body.w) / 2, mm(p.body.h) / 2];
    box = [c.x - w, c.y - h, c.x + w, c.y + h];
  } else {
    const reach = (f: (q: LandSpec) => number, k: 1 | -1) => Math.max(...land.map((q) => k * f(q) + (q.turn ? Math.max(q.w, q.h) / 2.8 : 0)));
    box = [-reach((q) => q.x - (q.turn ? 0 : q.w / 4), -1), -reach((q) => q.y - (q.turn ? 0 : q.h / 4), -1), reach((q) => q.x + (q.turn ? 0 : q.w / 4), 1), reach((q) => q.y + (q.turn ? 0 : q.h / 4), 1)];
  }
  box = box.map((v) => +Math.min(39, Math.max(-39, v)).toFixed(3)) as typeof box;
  for (const k of [0, 1] as const) if (box[k + 2] - box[k] < 0.1) (box[k] -= 0.1), (box[k + 2] += 0.1);
  const plug = /^(J|P|CN|X|CON|H|JP|K|T)\d/i.test(p.ref), label = plain(p.value, 24) || plain(p.ref, 24) || 'Part', kind = plain(p.lib.split(/[:\s]/).filter(Boolean).slice(0, 2).pop() ?? '', 34);
  const file: PartFile = validatePart({
    name: kind && kind !== label ? `${label} (${kind})`.slice(0, 60) : label, label, group: 'Imported',
    pins: [...pins.values()], pads: land,
    body: { preset: 'box', box, height: +Math.min(8, Math.max(0.2, mm(p.tall && p.tall > 0.2 ? Math.min(p.tall, 12) : plug ? (land.some((q) => q.drill) ? 8.5 : 3) : 1.2))).toFixed(3), ...(plug && { color: '#2b2e35' }) },
  });
  const [def] = addParts([file], false);
  return { id: p.ref, type: def.type, ...at, p: { ...def.defaults } };
}

/** Loosens the rules to what the board has: it was made to rules of its own, which the file does not always say. */
function relax(c: Circuit, notes: string[]) {
  const r = c.pcb!.rules, found: [keyof Rules, string, string][] = [['clear', 'clearance', tr('clearance')], ['edge', 'edge', tr('copper to edge')], ['holes', 'holes', tr('hole to hole')]], said: string[] = [];
  const list = drc(c);
  for (const [key, rule, name] of found) {
    const least = Math.min(...list.filter((v) => v.rule === rule && v.value !== undefined && v.value >= 0.05).map((v) => v.value!));
    if (least < r[key]) said.push(`${name} ${(r[key] = Math.floor(least * 100 + 1e-6) / 100)} mm`);
  }
  // Classes that say nothing about it follow the rules, the others what their nets have.
  for (const k of c.pcb!.classes ?? []) {
    if (!k.clear) k.clear = r.clear;
    else k.clear = Math.min(k.clear, ...list.filter((v) => v.rule === 'clearance' && Math.abs(v.least! - k.clear) < 1e-6 && v.value! >= 0.05).map((v) => Math.floor(v.value! * 100 + 1e-6) / 100));
  }
  if (said.length) notes.push(tr`The design rules were loosened to what this board has: ${said.join(', ')}.`);
}

/** The most tracks, vias and areas taken from a file. */
const MOST = { tracks: 20000, vias: 5000, zones: 200, parts: 2000, texts: 500, cuts: 300, corners: 400 };

export type Made = { doc: Doc; notes: string[]; known: number; parts: number };
export function build(raw: RawBoard): Made {
  const notes = [...raw.notes];
  // The outline: the largest ring; rings inside it are openings.
  const found = rings(raw.edge), everything = [...raw.parts.flatMap((p) => p.pads), ...raw.vias, ...raw.tracks.flatMap((t) => [t.a, t.b])];
  let ring = found.rings[0];
  const opens = found.rings.slice(1).filter((r) => r.some((p) => inside(p, ring)));
  if (!ring) {
    if (!everything.length) throw new Error(tr('This file has no board in it.'));
    const xs = everything.map((p) => p.x), ys = everything.map((p) => p.y), m = 2, lo = (l: number[]) => l.reduce((a, b) => Math.min(a, b), Infinity) - m, hi = (l: number[]) => l.reduce((a, b) => Math.max(a, b), -Infinity) + m;
    ring = [{ x: lo(xs), y: lo(ys) }, { x: hi(xs), y: lo(ys) }, { x: hi(xs), y: hi(ys) }, { x: lo(xs), y: hi(ys) }];
    notes.push(tr('The board has no closed outline: a rectangle round everything on it was drawn.'));
  }
  const xs = ring.map((p) => p.x), ys = ring.map((p) => p.y), o = { x: Math.min(...xs), y: Math.min(...ys) }, size = { w: Math.max(...xs) - o.x, h: Math.max(...ys) - o.y };
  if (toMm(200) < Math.max(size.w, size.h)) throw new Error(tr('The board is larger than 508 mm: the simulator takes no boards of that size.'));
  const at = (p: Pt): Pt => ({ x: snap(mm(p.x - o.x)), y: snap(mm(p.y - o.y)) });

  // Copper layers: up to eight. Of more inner ones, the six with the most copper.
  const count = (l: string) => raw.tracks.filter((t) => t.layer === l).length + raw.zones.filter((z) => z.layer === l).length * 50;
  const names = raw.layers.length ? raw.layers : ['F', 'B'], inner = names.slice(1, -1), keep = inner.length > 6 ? [...inner].sort((a, b) => count(b) - count(a)).slice(0, 6) : inner;
  const kept = inner.filter((l) => keep.includes(l)), layerOf = new Map<string, Layer>([[names[0], 'F'], [names[names.length - 1], 'B']]);
  kept.forEach((l, k) => layerOf.set(l, LAYERS[k + 1]));
  if (inner.length > 6) notes.push(tr`The board has ${names.length} copper layers, the simulator up to 8: ${inner.filter((l) => !keep.includes(l)).join(', ')} left out, so some connections are missing.`);
  const b: Pcb = { ...emptyPcb(Math.max(2, snap(mm(size.w))), Math.max(2, snap(mm(size.h))), inner.length > 4 ? 8 : inner.length > 2 ? 6 : inner.length ? 4 : 2) };

  // A plain rectangle needs no corners of its own.
  const slim = thin(ring, MOST.corners);
  if (!(slim.length === 4 && slim.every((p) => (Math.abs(p.x - o.x) < 0.01 || Math.abs(p.x - o.x - size.w) < 0.01) && (Math.abs(p.y - o.y) < 0.01 || Math.abs(p.y - o.y - size.h) < 0.01)))) b.shape = slim.map(at);
  const cuts: Cut[] = [], cut = (pts: Pt[], r: number) => { if (cuts.length < MOST.cuts) cuts.push({ id: `c${cuts.length + 1}`, pts, r }); };
  for (const h of raw.holes) if (h.r > 0.03) cut(h.pts.map(at), snap(mm(h.r)));
  for (const r of opens) {
    const cx = r.reduce((s, p) => s + p.x, 0) / r.length, cy = r.reduce((s, p) => s + p.y, 0) / r.length, far = r.map((p) => Math.hypot(p.x - cx, p.y - cy)), lo = Math.min(...far), hi = Math.max(...far);
    if (r.length > 7 && hi - lo < 0.03) cut([at({ x: cx, y: cy })], snap(mm((lo + hi) / 2)));
    else cut(thin(r, 200).map(at), 0);
  }
  if (cuts.length) b.cuts = cuts;

  // Nets by their names.
  const nets = new Map<string, Pcb['nets'][0]>(), short = new Set<string>();
  const net = (name: string) => {
    if (!name) return undefined;
    let n = nets.get(name);
    if (!n) {
      const base = plain(name.replace(/^\/(?=[^/]+$)/, ''), 24) || 'Net';
      let word = base;
      for (let k = 2; short.has(word); k++) word = `${base.slice(0, 24 - `~${k}`.length)}~${k}`;
      short.add(word);
      nets.set(name, (n = { id: `n${nets.size + 1}`, name: word, pins: [] }));
    }
    return n;
  };

  // Parts: those the simulator knows, else ones of their own.
  const parts: PartInst[] = [], ids = new Set<string>();
  let known = 0;
  const strange: string[] = [];
  for (const p of raw.parts.filter((q) => q.pads.length).slice(0, MOST.parts)) {
    const base = p.ref.replace(/[^\w-]/g, '').slice(0, 16) || 'X';
    let id = /\d/.test(base) || !ids.has(base) ? base : `${base}1`;
    for (let n = 2; ids.has(id); n++) id = `${base}_${n}`;
    ids.add(id);
    const q = { ...p, ref: id }, m = match(q, o);
    let inst: PartInst;
    try {
      inst = m ?? ownPart(q, o);
    } catch {
      strange.push(id);
      continue;
    }
    if (m) known++;
    if (p.buy) inst.buy = { ...p.buy, of: boughtAs(inst) };
    if (p.out) inst.out = [''];
    parts.push(inst);
    // Pins of the nets, in the order of the pads of the part here.
    const pads = m ? m.order : (PART[inst.type].imported!.file as PartFile).pads!.map((l, k) => ({ pin: l.pin, pad: p.pads[k] }));
    const seen = new Set<string>();
    for (const { pin, pad } of pads) {
      if (seen.has(pin)) continue;
      seen.add(pin);
      net(pad.net)?.pins.push(`${id}.${pin}`);
    }
    if (m) delete (inst as Partial<typeof m>).order;
  }
  if (strange.length) notes.push(tr`Parts that could not be read: ${strange.join(', ')}`);

  // Copper.
  const list = raw.tracks.filter((t) => layerOf.has(t.layer) && (t.a.x !== t.b.x || t.a.y !== t.b.y));
  b.tracks = list.slice(0, MOST.tracks).map((t, k) => ({ id: `t${k + 1}`, layer: layerOf.get(t.layer)!, w: snap(mm(Math.max(0.03, Math.min(20, t.w)))), a: at(t.a), b: at(t.b) }));
  // A blind via that ends on a layer left out ends on the next one inside its span.
  const spanOf = (v: RawBoard['vias'][0]) => {
    const l = v.span && names.slice(names.indexOf(v.span[0]), names.indexOf(v.span[1]) + 1).filter((x) => layerOf.has(x));
    return l && l.length > 1 ? cleanSpan(b, { from: layerOf.get(l[0]), to: layerOf.get(l[l.length - 1]) }) : {};
  };
  b.vias = raw.vias.slice(0, MOST.vias).map((v, k) => ({ id: `v${k + 1}`, ...at(v), ...spanOf(v), d: snap(mm(v.d)), h: snap(mm(Math.min(v.h, v.d * 0.9))), ...(net(v.net) && { net: net(v.net)!.id }) }));
  const areas = raw.zones.filter((z) => layerOf.has(z.layer) && z.pts.length > 2 && areaOf(z.pts) > 0.01);
  const tops = [...new Set(areas.map((z) => z.top))].sort((p, q) => p - q);
  b.zones = areas.slice(0, MOST.zones).map((z, k) => ({ id: `z${k + 1}`, layer: layerOf.get(z.layer)!, pts: thin(z.pts, 400).map(at), net: net(z.net)?.id ?? '', ...(tops.length > 1 && tops.indexOf(z.top) && { top: tops.indexOf(z.top) }) }));
  for (const [what, all, most] of [[tr('tracks'), list.length, MOST.tracks], [tr('vias'), raw.vias.length, MOST.vias], [tr('copper areas'), areas.length, MOST.zones]] as const) if (all > most) notes.push(tr`Only the first ${most} of ${all} ${what} were taken.`);

  // Texts stand by their middle here.
  const texts: BoardText[] = [];
  for (const t of raw.texts.slice(0, MOST.texts)) {
    const layer = t.layer === 'FS' || t.layer === 'BS' ? t.layer : layerOf.get(t.layer), text = t.text.replace(/[^\P{C}\n]/gu, '').slice(0, 200);
    if (!layer || !text.trim()) continue;
    const wide = Math.max(...text.split('\n').map((l) => l.length)) * t.size * 0.86, a = (t.rot * Math.PI) / 180, k = (t.align === 'l' ? 0.5 : t.align === 'r' ? -0.5 : 0) * wide * (layer === 'BS' || layer === 'B' ? -1 : 1);
    texts.push({ id: `s${texts.length + 1}`, ...at({ x: t.x + k * Math.cos(a), y: t.y - k * Math.sin(a) }), text, size: Math.min(50, Math.max(0.3, +t.size.toFixed(3))), w: Math.min(t.size / 3, Math.max(0.05, +t.w.toFixed(3))), rot: Math.round((((-t.rot * (layer === 'BS' || layer === 'B' ? -1 : 1)) % 360) + 360) % 360), layer });
  }
  if (texts.length) b.texts = texts;

  // Rules: as the file has them, and never stricter than what is drawn.
  const widths = raw.tracks.map((t) => t.w).filter((w) => w > 0.02), often = new Map<number, number>();
  for (const w of widths) { const k = +w.toFixed(3); often.set(k, (often.get(k) ?? 0) + 1); }
  const usual = [...often].sort((p, q) => q[1] - p[1])[0]?.[0], first = raw.classes.find((c) => /^default$/i.test(c.name)) ?? raw.classes[0], down = (x: number) => Math.floor(x * 1000 + 1e-6) / 1000;
  const vias = raw.vias.filter((v) => v.d > 0.1), ring0 = Math.min(...vias.map((v) => (v.d - v.h) / 2), ...raw.parts.flatMap((p) => p.pads.filter((q) => q.drill).map((q) => (Math.min(q.w, q.h) - q.drill!) / 2)).filter((x) => x > 0.02));
  b.rules = {
    ...RULES, track: first?.track || usual || RULES.track, power: Math.max(first?.track ?? 0, RULES.power), clear: first?.clear || RULES.clear,
    min: down(widths.reduce((m, w) => Math.min(m, w), RULES.min)), via: first?.via || vias[0]?.d || RULES.via, drill: first?.drill || vias[0]?.h || RULES.drill, ring: down(Math.max(0, Math.min(RULES.ring, ring0))),
    hole: down([...vias.map((v) => v.h), ...raw.parts.flatMap((p) => p.pads.flatMap((q) => q.drill ?? []))].filter((x) => x > 0.04).reduce((m, x) => Math.min(m, x), RULES.hole)),
  };
  const own: NetClass[] = raw.classes.filter((c) => c !== first).slice(0, 20).map((c, k) => ({ id: `k${k + 1}`, name: plain(c.name, 24) || `Class ${k + 1}`, track: c.track || b.rules.track, clear: c.clear, via: c.via || b.rules.via, drill: c.drill || b.rules.drill }));
  if (own.length) {
    b.classes = own;
    raw.classes.filter((c) => c !== first).slice(0, 20).forEach((c, k) => c.nets.forEach((n) => { const q = nets.get(n); if (q) q.cls = `k${k + 1}`; }));
  }
  if (raw.stack && raw.stack.cu.length === b.layers) b.stack = raw.stack;
  // A net of one pad joins nothing.
  const used = new Set([...b.zones.map((z) => z.net), ...b.vias.map((v) => v.net)]);
  b.nets = [...nets.values()].filter((n) => n.pins.length > 1 || used.has(n.id)).slice(0, 2000);
  const pcb: Circuit = { parts, wires: [], pcb: b };
  relax(pcb, notes);
  return { doc: { pcb, sch: emptySch() }, notes, known, parts: parts.length };
}
