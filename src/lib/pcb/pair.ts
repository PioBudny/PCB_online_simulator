// Differential pairs: two nets whose names differ only by their ending (D+ and D−, TX_P and TX_N, CANH and CANL), and their
// two tracks laid side by side at a fixed distance. The way is looked for as one wide track down the middle; the two tracks
// are drawn to its left and right, spread out to the pads at both ends and to a via each where the layer changes.
import type { Circuit, Pt } from '../circuit';
import { copperOf, type Copper, type Item } from './copper';
import { at, dist, same, straighten, toSeg } from './geom';
import { family } from './ratsnest';
import type { Line, Plan } from './router';
import { Space, search } from './search';
import { ALL, BIT, classOf, mm, snap, toMm, type Layer, type Net, type Pcb } from './types';

export type Pair = { p: Net; n: Net; name: string };
const ENDS = [['+', '-'], ['+', '−'], ['P', 'N'], ['P', 'M'], ['H', 'L']];
/** The pairs among the nets of a board. */
export function pairsOf(b: Pick<Pcb, 'nets'>): Pair[] {
  const by = new Map(b.nets.filter((n) => n.cls !== 'power').map((n) => [n.name.toUpperCase(), n])), out: Pair[] = [], used = new Set<string>();
  for (const [name, p] of by) for (const [x, y] of ENDS) {
    if (!name.endsWith(x) || used.has(name)) continue;
    const rest = name.slice(0, -1), n = by.get(rest + y);
    if (!rest || !n || used.has(rest + y)) continue;
    used.add(name), used.add(rest + y);
    out.push({ p, n, name: p.name.slice(0, -1).replace(/[_\-. ]$/, '') || p.name });
  }
  return out;
}
export const pairOf = (b: Pcb, net?: string) => (net ? pairsOf(b).find((q) => q.p.id === net || q.n.id === net) : undefined);
/** Width of the two tracks and the gap between them (mm). */
export const pairDims = (b: Pcb, pair?: Pair) => (pair && classOf(b, pair.p).pair) ?? b.pair ?? { w: classOf(b, pair?.p).track, gap: Math.max(classOf(b, pair?.p).clear, 0.2) };

/** Two pads (or vias) where a pair starts or ends: of the + net and of the − net; `size`: how far they reach. */
export type PairEnd = { p: Pt; n: Pt; mask: number; size: number; refs: string[] };
export type PairLeg = { layer: Layer; pts: Pt[] };
/** A pair being drawn. `side`: on which side of the way the + track is; not known before the first bend. */
export type PairState = { pair: Pair; start: PairEnd; legs: PairLeg[]; layer: Layer; side?: 1 | -1 };
export type PairPlan = Plan & { legs: PairLeg[]; side: 1 | -1; done: boolean };

/** The pad under the mouse and the nearest one of the other net. */
export function pairEnd(c: Circuit, item: Item | undefined, pair: Pair): PairEnd | null {
  if (!item || item.kind === 'track' || item.kind === 'text') return null;
  const cu = copperOf(c), net = (x: Item) => { const s = cu.nets.get(cu.node.get(x.ref)!); return s?.has(pair.p.id) ? 'p' : s?.has(pair.n.id) ? 'n' : undefined; };
  const mine = net(item);
  if (!mine) return null;
  let best: Item | undefined;
  for (const x of cu.items) if (x.kind === item.kind && x.mask & item.mask && net(x) && net(x) !== mine && (!best || dist(x.c, item.c) < dist(best.c, item.c))) best = x;
  if (!best) return null;
  const reach = (x: Item) => Math.max(...x.pts.map((q) => dist(q, x.c))) + x.r;
  const [p, n] = mine === 'p' ? [item, best] : [best, item];
  return { p: p.c, n: n.c, mask: p.mask & n.mask, size: Math.max(reach(p), reach(n)), refs: [p.ref, n.ref] };
}

const N = (d: Pt): Pt => ({ x: -d.y, y: d.x });
const plus = (p: Pt, d: Pt, k: number): Pt => ({ x: p.x + d.x * k, y: p.y + d.y * k });
const unit = (a: Pt, b: Pt): Pt => { const l = dist(a, b) || 1; return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }; };
const mid = (e: PairEnd): Pt => ({ x: (e.p.x + e.n.x) / 2, y: (e.p.y + e.n.y) / 2 });
/** The direction across the two pads for which the + pad is on side `s` of someone going that way. */
const across = (e: PairEnd, s: number): Pt => { const u = unit(e.n, e.p); return { x: u.y * s, y: -u.x * s }; };

/** A line beside another one, `o` to its side; null where it would turn back on itself. */
export function beside(pts: Pt[], o: number): Pt[] | null {
  const out: Pt[] = [], dirs = pts.slice(1).map((p, k) => unit(pts[k], p));
  for (let i = 0; i < pts.length; i++) {
    const a = dirs[Math.max(0, i - 1)], b = dirs[Math.min(dirs.length - 1, i)], k = 1 + a.x * b.x + a.y * b.y;
    if (k < 0.2) return null;
    const [m, n] = [N(a), N(b)];
    out.push({ x: pts[i].x + (o * (m.x + n.x)) / k, y: pts[i].y + (o * (m.y + n.y)) / k });
  }
  for (let i = 1; i < out.length; i++) { const d = dirs[i - 1]; if ((out[i].x - out[i - 1].x) * d.x + (out[i].y - out[i - 1].y) * d.y < -1e-6) return null; }
  return out;
}

type Size = { w: number; o: number; via: { d: number; h: number }; vo: number; clear: number };
function sizes(b: Pcb, pair: Pair): Size {
  const { w, gap } = pairDims(b, pair), k = classOf(b, pair.p), via = { d: snap(mm(k.via)), h: snap(mm(k.drill)) }, clear = mm(Math.max(k.clear, b.rules.clear));
  return { w: snap(mm(w)), o: mm(w + gap) / 2, via, vo: Math.max(mm(w + gap) / 2, (via.d + clear + 2e-3) / 2, (via.h + mm(b.rules.holes) + 2e-3) / 2), clear };
}
/** How far from two pads the pair runs at its own distance: clear of the pads. */
const leadOf = (e: PairEnd, z: Size) => Math.max(e.size + z.clear + z.o + z.w / 2 + 0.02, Math.abs(dist(e.p, e.n) / 2 - z.o));

/** The tracks and vias of a pair whose way is known; null when it cannot be drawn. */
function draw(st: PairState, legs: PairLeg[], side: 1 | -1, end: PairEnd | null, z: Size): { p: Line[]; n: Line[]; vias: [Pt, Pt][] } | null {
  const vias: [Pt, Pt][] = [], dir = (l: PairLeg, last: boolean): Pt | null => (l.pts.length < 2 ? null : last ? unit(l.pts.at(-2)!, l.pts.at(-1)!) : unit(l.pts[0], l.pts[1]));
  for (let i = 0; i + 1 < legs.length; i++) {
    const a = dir(legs[i], true) ?? { x: 1, y: 0 }, b = dir(legs[i + 1], false) ?? a, m = { x: a.x + b.x, y: a.y + b.y }, l = Math.hypot(m.x, m.y);
    if (l < 1) return null;
    const n = N({ x: m.x / l, y: m.y / l }), P = legs[i].pts.at(-1)!, v = l > 1.99 ? z.vo : z.vo * 1.2;
    vias.push([plus(P, n, side * v), plus(P, n, -side * v)]);
  }
  const out: { p: Line[]; n: Line[] } = { p: [], n: [] };
  for (const [name, s, k] of [['p', side, 0], ['n', -side, 1]] as const) for (let i = 0; i < legs.length; i++) {
    const c = straighten(legs[i].pts.filter((p, j, l) => !j || !same(p, l[j - 1]))), first = !i, last = i === legs.length - 1;
    const poly = [...c], pad = { start: null as Pt | null, end: null as Pt | null };
    if (first) { const d = across(st.start, side); poly.unshift(plus(c[0], d, -1)); }
    if (last && end) poly.push(plus(c.at(-1)!, across(end, side), 1));
    if (poly.length < 2) continue;
    let q = beside(poly, s * z.o);
    if (!q) return null;
    if (first) {
      const d = across(st.start, side), at = k ? st.start.n : st.start.p, lead = dist(mid(st.start), c[0]), f = Math.min(Math.abs(dist(st.start.p, st.start.n) / 2 - z.o), lead);
      q = [at, plus(at, d, lead - f), ...q.slice(1)];
    } else pad.start = vias[i - 1][k];
    if (last && end) {
      const d = across(end, side), at = k ? end.n : end.p, lead = dist(mid(end), c.at(-1)!), f = Math.min(Math.abs(dist(end.p, end.n) / 2 - z.o), lead);
      q = [...q.slice(0, -1), plus(at, d, f - lead), at];
    } else if (!last) pad.end = vias[i][k];
    // Spread out to the vias at 45°.
    const f = z.vo - z.o;
    if (pad.start) q = [pad.start, ...(q.length > 1 && dist(q[0], q[1]) > f ? [plus(q[0], unit(q[0], q[1]), f)] : []), ...q.slice(1)];
    if (pad.end) q = [...q.slice(0, -1), ...(q.length > 1 && dist(q.at(-1)!, q.at(-2)!) > f ? [plus(q.at(-1)!, unit(q.at(-1)!, q.at(-2)!), f)] : []), pad.end];
    q = straighten(q.map((e) => ({ x: snap(e.x), y: snap(e.y) })));
    for (let j = 1; j < q.length; j++) if (dist(q[j - 1], q[j]) > 1e-4) out[name].push({ layer: legs[i].layer, w: z.w, a: q[j - 1], b: q[j] });
  }
  return { ...out, vias };
}

/** What the drawn pair is too near to. */
function check(c: Circuit, cu: Copper, st: PairState, d: { p: Line[]; n: Line[]; vias: [Pt, Pt][] }, end: PairEnd | null, z: Size) {
  const hits = new Set<Item>();
  let on = true;
  const refs = [st.start.refs, end?.refs ?? []];
  for (const k of [0, 1] as const) {
    const own = new Set(refs.flatMap((r) => (r[k] && cu.node.get(r[k]) ? [...family(cu, cu.node.get(r[k])!)] : []))), s = new Space(c, own), [mine, other] = k ? [d.n, d.p] : [d.p, d.n];
    for (const l of other) s.add({ pts: [l.a, l.b], r: l.w / 2 }, BIT[l.layer], '+other');
    for (const v of d.vias) s.add({ pts: [v[1 - k]], r: z.via.d / 2 }, ALL, '+other', z.via.h);
    s.mate = 2 * z.o - z.w - 1e-4;
    for (const l of mine) { const x = { pts: [l.a, l.b], r: l.w / 2 }; on &&= s.onBoard(x); s.hits(x, BIT[l.layer]).forEach((h) => hits.add(h)); }
    for (const v of d.vias) { const h = s.viaHits(v[k], z.via.d, z.via.h); if (!h) on = false; else h.forEach((x) => hits.add(x)); }
  }
  return { on, hits: [...hits] };
}

const joined = (legs: PairLeg[], more: PairLeg[]): PairLeg[] => {
  const out = legs.map((l) => ({ ...l, pts: [...l.pts] }));
  for (const l of more) { const last = out.at(-1); if (last && last.layer === l.layer) last.pts.push(...l.pts); else out.push({ ...l, pts: [...l.pts] }); }
  for (const l of out) l.pts = l.pts.filter((p, k) => !k || !same(p, l.pts[k - 1]));
  return out;
};

/** The pair led on to a place, or to the pads under the mouse. `layers`: those it may use to get to pads. */
export function pairPlan(c: Circuit, st: PairState, to: Pt, target: PairEnd | null, layers: Layer[]): PairPlan | null {
  const b = c.pcb!, z = sizes(b, st.pair), cu = copperOf(c), W = 2 * z.o + z.w;
  const space = new Space(c, new Set()), nodes = st.start.refs.flatMap((r) => (cu.node.has(r) ? [cu.node.get(r)!] : []));
  space.kin = nodes;
  const last = st.legs.at(-1), tries: PairPlan[] = [];
  let worst: PairPlan | null = null;
  for (const side of st.side ? [st.side] : ([1, -1] as const)) {
    // Pads just over the clearance from each other leave a pair less room at its ends than in the middle.
    for (const more of target || !last ? [0, 0.4] : [0]) {
      const from = last ? last.pts.at(-1)! : plus(mid(st.start), across(st.start, side), leadOf(st.start, z) + more);
      const goal = target ? plus(mid(target), across(target, side), -leadOf(target, z) - more) : to;
      const f = search(space, [{ p: from, mask: BIT[st.layer] }], [{ p: goal, mask: target ? target.mask : BIT[st.layer] }], {
        w: W, layers: target ? layers : [st.layer], margin: target ? 12 : 6, ...(target && layers.length > 1 && { vias: [{ d: 2 * z.vo + z.via.d, h: z.via.h, cost: 14, mask: ALL }] }),
      });
      if (!f) continue;
      const legs = joined(st.legs, f.legs.map((l, k) => ({ layer: l.layer, pts: [...(k ? [] : [from]), ...l.pts, ...(k === f.legs.length - 1 ? [goal] : [])] })));
      const d = draw(st, legs, side, target, z);
      if (!d) continue;
      const v = check(c, cu, st, d, target, z), ok = v.on && !v.hits.length;
      const plan: PairPlan = { ok, add: [...d.p, ...d.n], vias: d.vias.flat().map((p) => ({ x: snap(p.x), y: snap(p.y), ...z.via })), moved: [], remove: [], hits: v.hits, end: goal, legs, side, done: !!target };
      if (ok) { tries.push(plan); break; }
      worst ??= plan;
    }
  }
  const long = (p: PairPlan) => p.add.reduce((n, l) => n + dist(l.a, l.b), 0) + p.vias.length * 5;
  return tries.sort((p, q) => long(p) - long(q))[0] ?? worst;
}

/** How long the two tracks of a pair run apart from each other (mm, the longer of the two), and where that begins. */
export function apartRun(c: Circuit, q: Pair): { mm: number; at: Pt } | null {
  const b = c.pcb!, cu = copperOf(c), of = (id: string) => b.tracks.filter((t) => cu.nets.get(cu.node.get(t.id) ?? '')?.has(id)), two = [of(q.p.id), of(q.n.id)], { gap } = pairDims(b, q);
  if (!two[0].length || !two[1].length) return null;
  let worst: { mm: number; at: Pt } | null = null;
  for (const k of [0, 1]) {
    let sum = 0, first: Pt | undefined;
    for (const t of two[k]) {
      const L = dist(t.a, t.b), n = Math.max(1, Math.ceil(L / 0.05)), mates = two[1 - k].filter((o) => o.layer === t.layer);
      for (let i = 0; i < n; i++) {
        const p = at(t.a, t.b, (i + 0.5) / n);
        if (mates.some((o) => toMm(toSeg(p, o.a, o.b).d - (o.w + t.w) / 2) < gap * 1.5 + 0.05)) continue;
        sum += L / n;
        first ??= p;
      }
    }
    if (first && toMm(sum) > (worst?.mm ?? 0)) worst = { mm: toMm(sum), at: first };
  }
  return worst;
}
