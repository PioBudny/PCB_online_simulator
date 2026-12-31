// Grids of vias: over a rectangle, inside a copper area, or in a pad (under a chip that gets warm). They join the copper of
// one net on all layers. A grid laid again in the same place takes the place of the old one.
import type { Circuit, Pt } from '../circuit';
import { tr } from '../i18n';
import { copperOf, covers, padShape, type Copper } from './copper';
import { groundOf, nodesOf } from './emc';
import { footprintOf } from './footprints';
import { gap, outline, toSeg } from './geom';
import type { Plan } from './router';
import { Space } from './search';
import { classOf, layersOf, mm, snap, spanMask, type Net, type Span, type Via } from './types';

/** Distances between the vias, their diameter and hole (mm); `stagger`: every other row is moved by half a step. */
export type GridOptions = { x: number; y: number; d: number; h: number; stagger: boolean } & Span;
export type GridPlace = { box: [Pt, Pt]; net?: string } | { zone: string } | { part: string; pad: number };
export type ViaGrid = { plan: Plan; net?: Net; why?: string };
/** A board may not hold more of them (see share.ts), and nobody wants to wait for more. */
export const MOST_VIAS = 2000;

const inside = (ring: readonly Pt[], p: Pt) => { let on = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [a, b] = [ring[i], ring[j]]; if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) on = !on; } return on; };
const within = (ring: readonly Pt[], p: Pt, r: number) => inside(ring, p) && ring.every((q, k) => toSeg(p, q, ring[(k + 1) % ring.length]).d > r - 1e-4);

/** Where the grid goes: its outline, and its net's id or the pad it is in. */
function region(c: Circuit, at: GridPlace): { ring: Pt[]; net?: string; ref?: string } | null {
  if ('box' in at) {
    const [a, b] = at.box, [x0, x1, y0, y1] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];
    return { ring: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], net: at.net };
  }
  if ('zone' in at) { const z = c.pcb!.zones.find((q) => q.id === at.zone); return z ? { ring: z.pts, net: z.net } : null; }
  const part = c.parts.find((p) => p.id === at.part), pad = part && footprintOf(part).pads[at.pad];
  return part && pad ? { ring: outline(padShape(part, pad)), ref: `${part.id}.${pad.pin}` } : null;
}
/** The net with the most copper areas over a place: that of the vias when none was chosen. */
function netAt(c: Circuit, cu: Copper, ring: Pt[]): string | undefined {
  const [a, , b] = ring, by = new Map<string, number>();
  for (let i = 0.5; i < 8; i++) for (let j = 0.5; j < 8; j++) for (const f of cu.areas) {
    if (!covers(f.fill, { x: a.x + ((b.x - a.x) * i) / 8, y: a.y + ((b.y - a.y) * j) / 8 })) continue;
    for (const n of cu.nets.get(f.node) ?? []) by.set(n, (by.get(n) ?? 0) + 1);
  }
  return [...by].sort((p, q) => q[1] - p[1])[0]?.[0] ?? groundOf(c.pcb!)?.id;
}

/** The vias a net's grid or stitching has inside an outline: those that were put for the net, with no track on them. */
export function viasIn(c: Circuit, ring: Pt[], net?: string): Via[] {
  const b = c.pcb!;
  return b.vias.filter((v) => v.net && (!net || v.net === net) && within(ring, v, v.d / 2) && !b.tracks.some((t) => gap({ pts: [t.a, t.b], r: t.w / 2 }, { pts: [v], r: v.d / 2 }) < 1e-4));
}
export const zoneVias = (c: Circuit, zone: string) => { const z = c.pcb!.zones.find((q) => q.id === zone); return z ? viasIn(c, z.pts, z.net) : []; };

export function viaGrid(c: Circuit, at: GridPlace, o: GridOptions): ViaGrid {
  const b = c.pcb!, end = { x: 0, y: 0 }, plan: Plan = { ok: false, add: [], vias: [], moved: [], remove: [], hits: [], end };
  if (layersOf(b).length < 2) return { plan, why: tr('This board has copper on one side only.') };
  const place = region(c, at);
  if (!place) return { plan };
  const { ring, ref } = place, was = copperOf(c), id = place.net ?? (ref ? [...(was.nets.get(was.node.get(ref) ?? '') ?? [])][0] : netAt(c, was, ring)), net = b.nets.find((n) => n.id === id);
  if (!net && !ref) return { plan, why: tr('No net for the vias: fill a copper area first, or choose the net.') };
  // The old grid in the same place goes.
  const old = viasIn(c, ring, net?.id), gone = new Set(old), rest: Circuit = old.length ? { ...c, pcb: { ...b, vias: b.vias.filter((v) => !gone.has(v)) } } : c;
  const cu = copperOf(rest), own = net ? nodesOf(cu, net.id) : new Set<string>();
  if (ref) own.add(cu.node.get(ref) ?? '');
  const space = new Space(rest, own), [d, h, sx, sy] = [snap(mm(o.d)), snap(mm(o.h)), mm(o.x), mm(o.y)], r = d / 2, span = spanMask(o), fills = cu.areas.filter((a) => own.has(a.node) && a.layer & span);
  const [xs, ys] = [ring.map((p) => p.x), ring.map((p) => p.y)], [x0, x1, y0, y1] = [Math.min(...xs) + r, Math.max(...xs) - r, Math.min(...ys) + r, Math.max(...ys) - r];
  if (x1 < x0 - 1e-6 || y1 < y0 - 1e-6) return { plan, net, why: tr('The place is smaller than one via.') };
  const nx = Math.floor((x1 - x0) / sx + 1e-6) + 1, ny = Math.floor((y1 - y0) / sy + 1e-6) + 1;
  if (nx * ny > 4 * MOST_VIAS) return { plan, net, why: tr`That would be more than ${MOST_VIAS} vias: choose a larger distance.` };
  // The grid stands in the middle of its place. Copper on two layers is wanted, on one is enough when there is no other.
  const spots: { p: Pt; on: number }[] = [], pads = cu.items.filter((x) => x.kind === 'pad' && x.ref !== ref);
  for (let j = 0; j < ny; j++) {
    // A row moved by half a step holds as many vias when there is room, else one less.
    const width = (nx - 1) * sx, odd = o.stagger && j % 2 === 1, more = odd && x1 - x0 - width >= sx / 2 - 1e-6, n = odd && !more ? nx - 1 : nx;
    const from = (x0 + x1) / 2 - (width + (o.stagger && x1 - x0 - width >= sx / 2 - 1e-6 ? sx / 2 : 0)) / 2 + (odd ? sx / 2 : 0);
    for (let i = 0; i < n; i++) {
      const p = { x: snap(from + i * sx), y: snap((y0 + y1) / 2 - ((ny - 1) * sy) / 2 + j * sy) };
      if (!within(ring, p, r) || pads.some((x) => gap({ pts: [p], r }, x) < mm(0.1)) || space.viaHits(p, d, h, span)?.length !== 0) continue;
      spots.push({ p, on: new Set(fills.filter((a) => covers(a.fill, p)).map((a) => a.layer)).size + (ref ? 1 : 0) });
    }
  }
  const two = spots.filter((s) => s.on > 1), vias = (two.length && !ref ? two : spots).map(({ p }) => ({ ...p, d, h, ...(net && { net: net.id }), ...(o.from && o.to && { from: o.from, to: o.to }) }));
  if (vias.length > MOST_VIAS) return { plan, net, why: tr`That would be more than ${MOST_VIAS} vias: choose a larger distance.` };
  if (!vias.length) return { plan, net, why: tr('No room for vias here.') };
  return { plan: { ...plan, ok: true, vias, remove: old.map((v) => v.id) }, net };
}
/** What a grid starts from: vias of the net's class, in a pad small ones. */
export function gridOptions(c: Circuit, at: GridPlace, now: Pick<GridOptions, 'x' | 'y' | 'stagger'>): GridOptions {
  const b = c.pcb!, z = 'zone' in at ? b.zones.find((q) => q.id === at.zone)?.net : 'box' in at ? at.net ?? netAt(c, copperOf(c), region(c, at)!.ring) : undefined, k = classOf(b, b.nets.find((n) => n.id === z));
  if (!('part' in at)) return { ...now, d: k.via, h: k.drill };
  const h = Math.max(b.rules.hole, Math.min(k.drill, 0.3)), d = +Math.min(k.via, Math.max(h + 2 * b.rules.ring, 0.5)).toFixed(3), step = Math.max(d + 0.3, h + b.rules.holes, 1);
  return { x: step, y: step, d, h, stagger: false };
}
