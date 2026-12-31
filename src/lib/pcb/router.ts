// Drawing and moving tracks: what a click or a drag of the mouse would put on the board. Every function only plans (`Plan`:
// copper to add, copper to take away, what is in the way); `apply` puts a plan on the board.
//
// Three ways to deal with what is in the way, as in KiCad's router: "push" moves other tracks aside (they are taken up and
// laid again around the new one; pads and vias stay), "around" leads the new track around everything, "mark" draws
// straight through and shows what is wrong.
import type { Circuit, Pt } from '../circuit';
import { copperOf, type Copper, type Item } from './copper';
import { at, dist, dogleg, gap, same, straighten, toSeg, type Shape } from './geom';
import { airwires, anchor, family, foreign } from './ratsnest';
import { Space, search, stops, type ViaChoice } from './search';
import { BIT, LAYERS, classOf, layersOf, mm, nextId, snap, spanMask, type Layer, type Pcb, type Span, type Track } from './types';

export type Line = { layer: Layer; w: number; a: Pt; b: Pt };
export type Plan = {
  /** Nothing breaks a rule. */
  ok: boolean;
  add: Line[];
  vias: ({ x: number; y: number; d: number; h: number; net?: string } & Span)[];
  /** Other tracks laid anew to make room. */
  moved: Line[];
  /** Ids of tracks and vias that go. */
  remove: string[];
  /** What is in the way. */
  hits: Item[];
  /** Where the new track ends. */
  end: Pt;
};
export type Mode = 'push' | 'around' | 'mark';

const r4 = (p: Pt): Pt => ({ x: snap(p.x), y: snap(p.y) });
const lines = (layer: Layer, w: number, pts: Pt[]): Line[] => pts.slice(1).map((p, k) => ({ layer, w, a: r4(pts[k]), b: r4(p) })).filter((l) => dist(l.a, l.b) > 1e-4);
const none = (end: Pt): Plan => ({ ok: true, add: [], vias: [], moved: [], remove: [], hits: [], end });
const shape = (a: Pt, b: Pt, w: number): Shape => ({ pts: [a, b], r: w / 2 });

/** Puts a plan on the board; returns the ids of the new tracks and vias. */
export function apply(b: Pcb, p: Plan): string[] {
  const gone = new Set(p.remove), out: string[] = [];
  b.tracks = b.tracks.filter((t) => !gone.has(t.id));
  b.vias = b.vias.filter((v) => !gone.has(v.id));
  const add = (l: Line) => { const id = nextId(b.tracks, 't'); b.tracks.push({ id, layer: l.layer, w: l.w, a: { ...l.a }, b: { ...l.b } }); return id; };
  for (const l of p.moved) add(l);
  for (const l of p.add) out.push(add(l));
  for (const v of p.vias) { const id = nextId(b.vias, 'v'); b.vias.push({ id, ...v }); out.push(id); }
  return out;
}

// ---- what is under the mouse ----

/** The copper at a point on some layers: a pad before a via before a track, the nearest one. `reach`: how far off it may be. */
export function itemAt(cu: Copper, p: Pt, mask: number, reach = 0): Item | undefined {
  const rank = { pad: 0, via: 1, track: 2, text: 3 }, spot: Shape = { pts: [p], r: 0 };
  let best: { x: Item; k: number } | undefined;
  for (const x of cu.index.near({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }, reach)) {
    if (!(x.mask & mask) || x.kind === 'text') continue;
    const d = gap(spot, x);
    if (d > reach) continue;
    const k = rank[x.kind] * 100 + Math.max(0, d) * 10 + dist(p, x.c) * 0.01;
    if (!best || k < best.k) best = { x, k };
  }
  return best?.x;
}

/** Where a track snaps to at the mouse: the middle of a pad or via, the end or the line of a track, else the grid. */
export function snapAt(c: Circuit, p: Pt, mask: number, grid: number, reach = 0.15): { p: Pt; item?: Item } {
  const cu = copperOf(c), item = itemAt(cu, p, mask, reach), g = { x: snap(Math.round(p.x / grid) * grid), y: snap(Math.round(p.y / grid) * grid) };
  if (!item) return { p: g };
  if (item.kind !== 'track') return { p: { x: snap(item.c.x), y: snap(item.c.y) }, item };
  const [a, b] = item.pts;
  for (const e of [a, b]) if (dist(e, p) < Math.max(item.r, 0.2)) return { p: { ...e }, item };
  // The grid point's own place on the line, so that a track at 45° off it ends on the grid too.
  const on = at(a, b, toSeg(dist(g, anchor(item, g)) < grid ? g : p, a, b).t);
  return { p: { x: snap(on.x), y: snap(on.y) }, item };
}

// ---- chains of tracks ----

/** A run of tracks of one layer and width with nothing joined to it in between: from one joint to the next. */
export type Chain = { ids: string[]; pts: Pt[]; layer: Layer; w: number; node: string };

/** What meets at the end of a track: other tracks that end there, and whether something fixed is there (a pad, a via, the
 *  middle of another track). */
function joint(cu: Copper, p: Pt, x: Item) {
  const ends: Item[] = [];
  let fixed = false;
  for (const y of cu.index.near({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }, 0.01)) {
    if (y === x || !(y.mask & x.mask) || cu.node.get(y.ref) !== cu.node.get(x.ref)) continue;
    if (y.kind !== 'track') fixed ||= gap({ pts: [p], r: 0 }, y) < 1e-3;
    else if (y.pts.some((e) => same(e, p))) ends.push(y);
    else fixed ||= toSeg(p, y.pts[0], y.pts[1]).d < 1e-3;
  }
  return { ends, fixed };
}

const byId = (cu: Copper, id: string) => cu.items.find((x) => x.kind !== 'pad' && x.ref === id);
const layerOf = (mask: number): Layer => LAYERS.find((l) => BIT[l] === mask) ?? 'B';

/** The chain a track belongs to, or null when something is joined to the middle of one of its tracks. */
export function chainOf(cu: Copper, id: string): Chain | null {
  const x = byId(cu, id);
  if (!x || x.kind !== 'track') return null;
  const ids = [x.ref], node = cu.node.get(x.ref)!;
  const walk = (from: Item, p: Pt): Pt[] => {
    const out = [p];
    let cur = from;
    for (;;) {
      const j = joint(cu, out.at(-1)!, cur);
      if (j.fixed || j.ends.length !== 1 || ids.includes(j.ends[0].ref) || Math.abs(j.ends[0].r - x.r) > 1e-6) return out;
      cur = j.ends[0];
      ids.push(cur.ref);
      out.push(same(cur.pts[0], out.at(-1)!) ? cur.pts[1] : cur.pts[0]);
    }
  };
  const back = walk(x, x.pts[0]), on = walk(x, x.pts[1]);
  const pts = [...back.reverse(), ...on];
  // Something of the same node that ends on the middle of the chain holds it in place.
  for (const y of cu.members.get(node)!) {
    if (ids.includes(y.ref) || !(y.mask & x.mask)) continue;
    for (const p of y.kind === 'track' ? y.pts : [y.c]) for (let k = 1; k < pts.length; k++) {
      const s = toSeg(p, pts[k - 1], pts[k]);
      if (s.d < 1e-3 && !same(p, pts[0]) && !same(p, pts.at(-1)!)) return null;
    }
  }
  return { ids, pts, layer: layerOf(x.mask), w: 2 * x.r, node };
}

// ---- making room ----

/** Takes up the tracks in the way of `path` and lays them again around it. Null when there is no room. */
function shove(c: Circuit, cu: Copper, space: Space, path: Line[], node: string, first: Item[]): Pick<Plan, 'moved' | 'remove'> | null {
  const world = space.as(new Set());
  for (const l of path) world.add(shape(l.a, l.b, l.w), BIT[l.layer], node);
  const queue: Chain[] = [], remove = new Set<string>(), laid: Line[] = [];
  const take = (hits: Item[]) => {
    for (const x of hits) {
      if (x.kind !== 'track' || x.ref.startsWith('+')) return false;
      if (remove.has(x.ref)) continue;
      const ch = chainOf(cu, x.ref);
      if (!ch) return false;
      ch.ids.forEach((id) => remove.add(id));
      queue.push(ch);
    }
    world.remove(remove);
    return true;
  };
  if (!take(first)) return null;
  for (let n = 0; queue.length; n++) {
    if (n > 14) return null;
    const ch = queue.shift()!, bit = BIT[ch.layer], own = world.as(family(cu, ch.node));
    const a = ch.pts[0], b = ch.pts.at(-1)!;
    // Only bent where it has to: what is left of the old way stays.
    const old = ch.pts.slice(1).every((p, k) => own.free(ch.pts[k], p, ch.w, bit));
    let way: Pt[] | undefined = old ? ch.pts : undefined;
    if (!way) {
      const o = { w: ch.w, layers: [ch.layer], margin: 5 };
      const f = search(own, [{ p: a, mask: bit }], [{ p: b, mask: bit }], o) ??
        search(own, [{ p: a, mask: bit }], [{ p: b, mask: bit }], { ...o, soft: (x) => (x.kind === 'track' && !x.ref.startsWith('+') && chainOf(cu, x.ref) ? 25 : 0) });
      way = f?.legs[0]?.pts;
      if (!way) return null;
      const hits = way.slice(1).flatMap((p, k) => own.hits(shape(way![k], p, ch.w), bit));
      if (hits.length && !take(hits)) return null;
    }
    for (const l of lines(ch.layer, ch.w, way)) {
      laid.push(l);
      world.add(shape(l.a, l.b, l.w), bit, ch.node);
    }
  }
  return { moved: laid, remove: [...remove] };
}

// ---- the drawing tool ----

/** Size of a via (pitches) and what it joins. */
export type ViaSize = { d: number; h: number } & Span;
export type From = { p: Pt; layer: Layer; w: number; node?: string };
export type RouteOptions = { mode: Mode; diagonal: boolean; via: ViaSize; join?: boolean };

/** Nodes a track from `node` to a place may touch: its own, those of its net, and what it ends on. */
function ownOf(cu: Copper, node: string | undefined, target?: string, join = false) {
  const own = node ? family(cu, node) : new Set<string>();
  if (target && (join || !node || !foreign(cu, node, target))) for (const n of family(cu, target)) own.add(n);
  return own;
}

/** A line on one layer from where the track is to the mouse. */
export function route(c: Circuit, from: From, to: Pt, target: Item | undefined, o: RouteOptions): Plan {
  if (same(from.p, to)) return none(to);
  const cu = copperOf(c), bit = BIT[from.layer], space = new Space(c, ownOf(cu, from.node, target && cu.node.get(target.ref), o.join));
  const ways = [dogleg(from.p, to, o.diagonal), dogleg(from.p, to, !o.diagonal)];
  return settle(c, cu, space, from.layer, from.w, ways, o.mode, from.node ?? '+', bit);
}

/** The best of some ways between the same two places, by the router mode. */
function settle(c: Circuit, cu: Copper, space: Space, layer: Layer, w: number, ways: Pt[][], mode: Mode, node: string, bit: number): Plan {
  const end = ways[0].at(-1)!, start = ways[0][0];
  const seen = ways.map((pts) => {
    const hits = new Set<Item>();
    let on = true;
    for (let k = 1; k < pts.length; k++) {
      const s = shape(pts[k - 1], pts[k], w);
      on &&= space.onBoard(s);
      space.hits(s, bit).forEach((x) => hits.add(x));
    }
    return { pts, hits: [...hits], on };
  });
  const plan = (pts: Pt[], more: Partial<Plan> = {}): Plan => ({ ...none(end), add: lines(layer, w, pts), ...more });
  const clean = seen.find((s) => s.on && !s.hits.length);
  if (mode === 'mark') return plan(seen[0].pts, { ok: seen[0].on && !seen[0].hits.length, hits: seen[0].hits });
  if (clean) return plan(clean.pts);
  const movable = (x: Item) => x.kind === 'track' && !!chainOf(cu, x.ref);
  if (mode === 'push') {
    const tries = seen.filter((s) => s.on && s.hits.every(movable)).map((s) => s.pts);
    if (!tries.length) {
      const f = search(space, [{ p: start, mask: bit }], [{ p: end, mask: bit }], { w, layers: [layer], soft: (x) => (movable(x) ? 12 : 0) });
      if (f?.legs[0]) tries.push(f.legs[0].pts);
    }
    for (const pts of tries) {
      const path = lines(layer, w, pts), hits = [...new Set(path.flatMap((l) => space.hits(shape(l.a, l.b, w), bit)))];
      if (!hits.length) return plan(pts);
      const s = shove(c, cu, space, path, node, hits);
      if (s) return plan(pts, s);
    }
  }
  const f = search(space, [{ p: start, mask: bit }], [{ p: end, mask: bit }], { w, layers: [layer] });
  if (f?.legs[0]) return plan(f.legs[0].pts);
  return plan(seen[0].pts, { ok: false, hits: seen[0].hits });
}

/** A via where the track is now. */
export function viaPlan(c: Circuit, p: Pt, node: string | undefined, via: ViaSize): Plan {
  const cu = copperOf(c), space = new Space(c, ownOf(cu, node)), hits = space.viaHits(p, via.d, via.h, spanMask(via));
  return { ...none(p), ok: hits !== null && !hits.length, hits: hits ?? [], vias: [{ x: p.x, y: p.y, ...via }] };
}

/** Vias for a search: a change of the layer costs about as much as a detour of 7 pitches, one more for a dearer via that does
 *  not go through. */
export const kindsOf = (l: ViaSize[], cost = 7): ViaChoice[] => l.map((v) => ({ ...v, mask: spanMask(v), cost: v.from && v.to ? cost + 1 : cost }));
/** The rest of a connection, through as many layers as it takes: to `target`, or to the nearest pin still missing. */
export function finish(c: Circuit, from: From, target: Item | undefined, o: { via: ViaSize; vias?: ViaSize[]; join?: boolean }): Plan | null {
  const cu = copperOf(c);
  let goal: Item[] = [];
  if (target) goal = target.kind === 'track' ? [target] : [target];
  else if (from.node) {
    const mine = from.node, wires = airwires(c).filter((a) => a.from === mine || a.to === mine);
    if (!wires.length) return null;
    const others = new Set(wires.map((a) => (a.from === mine ? a.to : a.from)));
    goal = [...others].flatMap((n) => cu.members.get(n)!);
  }
  if (!goal.length) return null;
  const space = new Space(c, ownOf(cu, from.node, target && cu.node.get(target.ref), o.join));
  const layers = layersOf(c.pcb!), start = [{ p: from.p, mask: BIT[from.layer] }], to = stops(goal);
  for (const margin of [6, 1000]) {
    const f = search(space, start, to, { w: from.w, layers, vias: kindsOf(o.vias ?? [o.via]), margin });
    if (f) return { ...none(f.end.p), add: f.legs.flatMap((l) => lines(l.layer, from.w, l.pts)), vias: f.vias };
  }
  return null;
}

// ---- moving what is there ----

const cross = (a: Pt, b: Pt) => a.x * b.y - a.y * b.x;
const minus = (a: Pt, b: Pt) => ({ x: a.x - b.x, y: a.y - b.y });
/** Where the line through p along u meets the line through q along v. */
function meet(p: Pt, u: Pt, q: Pt, v: Pt): Pt | null {
  const k = cross(u, v);
  if (Math.abs(k) < 1e-9) return null;
  const t = cross(minus(q, p), v) / k;
  return { x: p.x + u.x * t, y: p.y + u.y * t };
}

/** A track moved sideways to the mouse, its neighbours keep their directions. */
export function dragTrack(c: Circuit, id: string, mouse: Pt, mode: Mode): Plan | null {
  const cu = copperOf(c), x = byId(cu, id);
  if (!x || x.kind !== 'track') return null;
  const [a, b] = x.pts, len = dist(a, b), u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len }, side = cross(u, minus(mouse, a));
  const layer = layerOf(x.mask), w = 2 * x.r;
  if (Math.abs(side) < 1e-3) return { ...none(mouse), add: lines(layer, w, [a, b]), remove: [id] };
  const on = { x: a.x - u.y * side, y: a.y + u.x * side };
  const remove = [id];
  // One end: what leads to it, and where it meets the moved line. `out` points away from the track.
  const end = (p: Pt, out: Pt): Pt[] => {
    const j = joint(cu, p, x);
    if (!j.fixed && j.ends.length === 1) {
      const n = j.ends[0], far = same(n.pts[0], p) ? n.pts[1] : n.pts[0], d = minus(p, far);
      const q = Math.abs(n.r - x.r) < 1e-6 ? meet(far, d, on, u) : null;
      if (q) {
        const k = (q.x - far.x) * d.x + (q.y - far.y) * d.y;
        if (k > 1e-6) return remove.push(n.ref), [far, q];
        // Past the neighbour's other end: on from there at 45°, unless something is joined there.
        if (!joint(cu, far, n).fixed) { remove.push(n.ref); return [far, fan(far, out)]; }
      }
    }
    return [p, fan(p, out)];
  };
  /** From a place that stays, at 45° inwards to the moved line. */
  const fan = (p: Pt, out: Pt): Pt => {
    const s = cross(u, minus(on, p)), up = { x: -u.y * Math.sign(s), y: u.x * Math.sign(s) }, k = Math.abs(s);
    const room = len / 2 > k ? k : 0;
    return { x: p.x + up.x * k - out.x * room, y: p.y + up.y * k - out.y * room };
  };
  const head = end(a, { x: -u.x, y: -u.y }), tail = end(b, u);
  const [p, q] = [head[1], tail[1]];
  if ((q.x - p.x) * u.x + (q.y - p.y) * u.y < -1e-6) return null;
  const pts = straighten([head[0], p, q, tail[0]].map((e) => ({ x: snap(e.x), y: snap(e.y) })));
  const gone = { ...c, pcb: { ...c.pcb!, tracks: c.pcb!.tracks.filter((t) => !remove.includes(t.id)) } };
  const cu2 = copperOf(gone), node = cu.node.get(id)!, space = new Space(gone, ownAfter(cu, cu2, node));
  const out = settle2(gone, cu2, space, layer, w, pts, mode, node);
  return { ...out, remove: [...remove, ...out.remove] };
}
/** Nodes of what was one node before some of its tracks were taken away. */
function ownAfter(cu: Copper, now: Copper, node: string) {
  const own = new Set<string>();
  for (const n of family(cu, node)) for (const x of cu.members.get(n) ?? []) { const m = now.node.get(x.ref); if (m) own.add(m); }
  return own;
}
/** Like `settle` for one given path (moved by hand, so it is not led another way). */
function settle2(c: Circuit, cu: Copper, space: Space, layer: Layer, w: number, pts: Pt[], mode: Mode, node: string): Plan {
  const path = lines(layer, w, pts), hits = [...new Set(path.flatMap((l) => space.hits(shape(l.a, l.b, w), BIT[layer])))];
  const on = path.every((l) => space.onBoard(shape(l.a, l.b, w)));
  const plan = { ...none(pts.at(-1)!), add: path, ok: on && !hits.length, hits };
  if (mode === 'push' && on && hits.length) {
    const s = shove(c, cu, space, path, node, hits);
    if (s) return { ...plan, ...s, ok: true, hits: [] };
  }
  return plan;
}

/** A via moved to the mouse; the tracks that end in it follow with one bend. */
export function dragVia(c: Circuit, id: string, to: Pt): Plan | null {
  const v = c.pcb!.vias.find((x) => x.id === id);
  if (!v) return null;
  const cu = copperOf(c), node = cu.node.get(id)!;
  const tied = c.pcb!.tracks.filter((t) => [t.a, t.b].some((e) => dist(e, v) < v.d / 2 - 1e-3));
  const remove = [id, ...tied.map((t) => t.id)];
  const gone = { ...c, pcb: { ...c.pcb!, tracks: c.pcb!.tracks.filter((t) => !remove.includes(t.id)), vias: c.pcb!.vias.filter((x) => x.id !== id) } };
  const cu2 = copperOf(gone), space = new Space(gone, ownAfter(cu, cu2, node));
  const span = spanMask(v), hits = new Set(space.viaHits(to, v.d, v.h, span) ?? []), add: Line[] = [];
  let ok = space.viaHits(to, v.d, v.h, span) !== null;
  for (const t of tied) {
    if ([t.a, t.b].every((e) => dist(e, v) < v.d / 2 - 1e-3)) continue; // all of it is under the via
    const far = dist(t.a, v) < v.d / 2 - 1e-3 ? t.b : t.a, bit = BIT[t.layer];
    const bad = (pts: Pt[]) => lines(t.layer, t.w, pts).flatMap((l) => space.hits(shape(l.a, l.b, t.w), bit));
    const [p, q] = [dogleg(far, to, true), dogleg(far, to, false)], way = bad(p).length && !bad(q).length ? q : p;
    bad(way).forEach((x) => hits.add(x));
    add.push(...lines(t.layer, t.w, way));
    ok &&= lines(t.layer, t.w, way).every((l) => space.onBoard(shape(l.a, l.b, t.w)));
  }
  return { ...none(to), ok: ok && !hits.size, hits: [...hits], add, vias: [{ x: snap(to.x), y: snap(to.y), d: v.d, h: v.h, ...(v.net && { net: v.net }), ...(v.from && v.to && { from: v.from, to: v.to }) }], remove };
}

/** Tracks that end on the pads of parts, by which end: what follows when the parts are moved. */
export type Tie = { id: string; a?: string; b?: string };
export function tiesOf(c: Circuit, parts: ReadonlySet<string>): Tie[] {
  const cu = copperOf(c), out: Tie[] = [];
  const pad = (t: Track, p: Pt) => {
    for (const x of cu.index.near({ x0: p.x, y0: p.y, x1: p.x, y1: p.y })) if (x.kind === 'pad' && x.mask & BIT[t.layer] && parts.has(x.ref.split('.')[0]) && gap({ pts: [p], r: 0 }, x) < 1e-4) return x.ref;
  };
  for (const t of c.pcb!.tracks) {
    const [a, b] = [pad(t, t.a), pad(t, t.b)];
    if (a || b) out.push({ id: t.id, ...(a && { a }), ...(b && { b }) });
  }
  return out;
}

/** Pads joined by copper now that were apart before. */
export function joins(before: Circuit, now: Circuit): boolean {
  const [old, cu] = [copperOf(before), copperOf(now)], was = new Map<string, string>();
  return cu.items.some((x) => {
    if (x.kind !== 'pad') return false;
    const n = cu.node.get(x.ref)!, o = old.node.get(x.ref);
    if (o === undefined) return false;
    if (was.has(n) && was.get(n) !== o) return true;
    was.set(n, o);
    return false;
  });
}
/** Like `follow`, but the whole way of each track to its next joint is taken up and laid anew: for a part whose pads now lie
 *  on tracks that belong to others of its pads. */
export function relay(before: Circuit, now: Circuit, ties: Tie[]): { tracks: Track[]; vias: Pcb['vias']; lost: number } {
  const old = copperOf(before), mine = new Map(ties.map((t) => [t.id, t])), seen = new Set<string>(), jobs: { t: Track; ends: { ref?: string; p: Pt }[] }[] = [];
  for (const tie of ties) {
    if (seen.has(tie.id)) continue;
    const t = before.pcb!.tracks.find((x) => x.id === tie.id)!, way = chainOf(old, tie.id) ?? { ids: [tie.id], pts: [t.a, t.b] };
    way.ids.forEach((id) => seen.add(id));
    // An end is on a pad of the moved parts when the track there is tied to it.
    const end = (p: Pt) => { for (const id of way.ids) { const q = mine.get(id), u = q && before.pcb!.tracks.find((x) => x.id === id)!; if (q?.a && same(u!.a, p)) return { ref: q.a, p }; if (q?.b && same(u!.b, p)) return { ref: q.b, p }; } return { p }; };
    jobs.push({ t, ends: [end(way.pts[0]), end(way.pts.at(-1)!)] });
  }
  const rest: Circuit = { ...now, pcb: { ...now.pcb!, tracks: now.pcb!.tracks.filter((t) => !seen.has(t.id)), vias: [...now.pcb!.vias] } }, bare = copperOf(rest);
  let lost = 0;
  for (const { t, ends } of jobs) {
    const cu = copperOf(rest), node = old.node.get(t.id)!, own = new Set<string>(), bit = BIT[t.layer];
    for (const n of family(old, node)) for (const x of old.members.get(n) ?? []) { const m = cu.node.get(x.ref); if (m) own.add(m); }
    const stops = ends.map((e) => { const pad = e.ref ? bare.items.find((x) => x.kind === 'pad' && x.ref === e.ref) : undefined; return pad ? { p: { ...pad.c }, mask: pad.mask } : { p: e.p, mask: bit }; });
    if (same(stops[0].p, stops[1].p)) continue;
    const cls = classOf(rest.pcb!, rest.pcb!.nets.find((n) => old.nets.get(node)?.has(n.id))), via = { d: snap(mm(cls.via)), h: snap(mm(cls.drill)) };
    const f = search(new Space(rest, own), [stops[0]], [stops[1]], { w: t.w, layers: layersOf(rest.pcb!), vias: kindsOf([via]), margin: 12 });
    if (!f) { lost++; continue; }
    for (const l of f.legs) for (const s of lines(l.layer ?? t.layer, t.w, l.pts)) rest.pcb!.tracks.push({ id: nextId([...rest.pcb!.tracks, ...before.pcb!.tracks], 't'), ...s });
    for (const v of f.vias) rest.pcb!.vias.push({ id: nextId([...rest.pcb!.vias, ...before.pcb!.vias], 'v'), ...v });
  }
  return { tracks: rest.pcb!.tracks, vias: rest.pcb!.vias, lost };
}

/** The tracks of moved parts, led to where their pads are now. `before`: the circuit as it was, `now`: with the parts moved
 *  (its tracks still the old ones). `careful`: where that breaks a rule, a new way is looked for (when the part is dropped).
 *  Returns the board's tracks and vias. */
export function follow(before: Circuit, now: Circuit, ties: Tie[], careful: boolean): { tracks: Track[]; vias: Pcb['vias']; lost: number } {
  const old = copperOf(before), tied = new Set(ties.map((t) => t.id));
  const rest: Circuit = { ...now, pcb: { ...now.pcb!, tracks: now.pcb!.tracks.filter((t) => !tied.has(t.id)), vias: [...now.pcb!.vias] } };
  const padAt = (cu: Copper, ref: string) => cu.items.find((x) => x.kind === 'pad' && x.ref === ref);
  const bare = copperOf(rest);
  let lost = 0;
  for (const tie of ties) {
    const t = before.pcb!.tracks.find((x) => x.id === tie.id)!;
    const go = (end: 'a' | 'b') => {
      const ref = tie[end];
      if (!ref) return t[end];
      const [p, q] = [padAt(old, ref), padAt(bare, ref)];
      if (!p || !q) return t[end];
      // Straight to the pad's middle; a track that met it elsewhere keeps its place while the pad is only moved.
      return dist(p.c, t[end]) < 1e-3 ? { ...q.c } : { x: snap(t[end].x + q.c.x - p.c.x), y: snap(t[end].y + q.c.y - p.c.y) };
    };
    const [a, b] = [go('a'), go('b')];
    if (same(a, b)) continue;
    const put = (pts: Pt[], layer = t.layer) => { for (const l of lines(layer, t.w, pts)) rest.pcb!.tracks.push({ id: nextId([...rest.pcb!.tracks, ...before.pcb!.tracks], 't'), ...l }); };
    const both = tie.a && tie.b, straight = both ? [[a, b]] : [dogleg(b, a, false), dogleg(b, a, true)];
    if (!careful) { put(straight[0]); continue; }
    const cu = copperOf(rest), node = old.node.get(t.id)!, own = new Set<string>();
    for (const n of family(old, node)) for (const x of old.members.get(n) ?? []) { const m = cu.node.get(x.ref); if (m) own.add(m); }
    const space = new Space(rest, own), bit = BIT[t.layer];
    const good = straight.find((pts) => lines(t.layer, t.w, pts).every((l) => space.free(l.a, l.b, t.w, bit)));
    if (good) { put(good); continue; }
    const cls = classOf(rest.pcb!, rest.pcb!.nets.find((n) => old.nets.get(node)?.has(n.id))), via = { d: snap(mm(cls.via)), h: snap(mm(cls.drill)) };
    const mask = (ref?: string) => (ref ? (padAt(bare, ref)?.mask ?? bit) : bit);
    const f = search(space, [{ p: a, mask: mask(tie.a) }], [{ p: b, mask: mask(tie.b) }], { w: t.w, layers: layersOf(rest.pcb!), vias: kindsOf([via]), margin: 12 });
    if (!f) { lost++; continue; }
    for (const l of f.legs) put(l.pts, l.layer);
    for (const v of f.vias) rest.pcb!.vias.push({ id: nextId([...rest.pcb!.vias, ...before.pcb!.vias], 'v'), ...v });
  }
  return { tracks: rest.pcb!.tracks, vias: rest.pcb!.vias, lost };
}

// ---- keeping the board tidy ----

/** Cuts tracks in two where another one ends on their middle, so that every joint is at the ends of tracks. */
export function splitAt(b: Pcb, p: Pt, mask: number) {
  for (const t of [...b.tracks]) {
    if (!(BIT[t.layer] & mask) || same(t.a, p) || same(t.b, p) || toSeg(p, t.a, t.b).d > 1e-3) continue;
    const end = t.b;
    t.b = { ...p };
    b.tracks.push({ ...t, id: nextId(b.tracks, 't'), a: { ...p }, b: end });
  }
}

/** Joins tracks that go on in a straight line, and drops ones that lie twice in the same place. */
export function merge(b: Pcb) {
  const key = (t: Track, p: Pt) => `${t.layer}|${p.x.toFixed(3)}|${p.y.toFixed(3)}`;
  const vias = new Set(b.vias.map((v) => `${v.x.toFixed(3)}|${v.y.toFixed(3)}`));
  for (let again = true; again; ) {
    again = false;
    const by = new Map<string, Track[]>(), pair = new Set<string>(), twice = new Set<Track>();
    for (const t of b.tracks) {
      const [p, q] = [key(t, t.a), key(t, t.b)].sort();
      if (p === q || pair.has(`${p}/${q}`)) { twice.add(t); continue; }
      pair.add(`${p}/${q}`);
      for (const e of [t.a, t.b]) by.set(key(t, e), [...(by.get(key(t, e)) ?? []), t]);
    }
    if (twice.size) (b.tracks = b.tracks.filter((t) => !twice.has(t))), (again = true);
    for (const [k, l] of by) {
      if (l.length !== 2 || Math.abs(l[0].w - l[1].w) > 1e-6 || vias.has(k.split('|').slice(1).join('|')) || twice.has(l[0]) || twice.has(l[1])) continue;
      const [t, o] = l, joint = key(t, t.a) === k ? t.a : t.b, p = key(t, t.a) === k ? t.b : t.a, q = key(o, o.a) === k ? o.b : o.a;
      if (straighten([p, joint, q]).length > 2 || dist(p, q) < dist(p, joint)) continue;
      (t.a = p), (t.b = q);
      b.tracks = b.tracks.filter((x) => x !== o);
      again = true;
      break;
    }
  }
}

/** After a new way was drawn between two joints: the older one between them, if nothing else hangs on it. `added`: the new
 *  tracks and vias. Returns the ids to take away. */
export function loops(c: Circuit, added: ReadonlySet<string>): string[] {
  const cu = copperOf(c), b = c.pcb!;
  const spot = (t: Track, p: Pt) => {
    for (const x of cu.index.near({ x0: p.x, y0: p.y, x1: p.x, y1: p.y })) if (x.kind !== 'track' && x.mask & BIT[t.layer] && gap({ pts: [p], r: 0 }, x) < 1e-4) return `${x.kind}:${x.ref}`;
    return `${t.layer}|${p.x.toFixed(3)}|${p.y.toFixed(3)}`;
  };
  type Edge = { id: string; a: string; b: string };
  const edges = b.tracks.map((t): Edge => ({ id: t.id, a: spot(t, t.a), b: spot(t, t.b) }));
  const at = new Map<string, Edge[]>();
  for (const e of edges) for (const p of [e.a, e.b]) at.set(p, [...(at.get(p) ?? []), e]);
  // The two ends of the new way: joints where it meets older copper.
  const fresh = edges.filter((e) => added.has(e.id)), ends = new Set<string>();
  const newVia = (p: string) => p.startsWith('via:') && added.has(p.slice(4));
  for (const e of fresh) for (const p of [e.a, e.b]) if (!newVia(p) && (at.get(p)!.some((o) => !added.has(o.id)) || p.startsWith('pad:') || p.startsWith('via:'))) ends.add(p);
  if (ends.size !== 2) return [];
  const [from, to] = [...ends], prev = new Map<string, Edge | null>([[from, null]]);
  const queue = [from];
  while (queue.length && !prev.has(to)) {
    const p = queue.shift()!;
    if (p !== from && p.startsWith('pad:')) continue; // a pin on the way keeps both sides
    for (const e of at.get(p) ?? []) {
      const q = e.a === p ? e.b : e.a;
      if (added.has(e.id) || prev.has(q)) continue;
      prev.set(q, e);
      queue.push(q);
    }
  }
  if (!prev.has(to)) return [];
  const out: string[] = [];
  for (let p = to; p !== from; ) {
    const e = prev.get(p)!;
    out.push(e.id);
    p = e.a === p ? e.b : e.a;
    if (p === from) break;
    if (at.get(p)!.length !== 2) return [];
    if (p.startsWith('via:')) out.push(p.slice(4));
  }
  return out;
}

