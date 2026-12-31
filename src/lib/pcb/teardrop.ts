// Teardrops: copper that widens a track where it runs into a pad, a via or a wider track, so a drill a little off its place
// does not cut the track, and the corner is not weak. They are not kept in the file: they follow from the copper and the
// settings of the board (`Pcb.tear`), so they are right after every change. One that would come too close to other copper
// is made smaller, or left out.
import type { Pt } from '../circuit';
import { at, dist, gap, inside, outline, toSeg, type Index, type Shape } from './geom';
import type { Item } from './copper';
import { mm, type Tear } from './types';

export const TEAR: Tear = { pads: true, vias: true, joins: false, curved: true, length: 50, width: 90, long: 1, wide: 2 };
/** Its sizes as the window shows them: name, least and largest value, unit. */
export const TEAR_FIELDS: ['length' | 'width' | 'long' | 'wide', string, number, number, string][] = [
  ['length', 'Length, of the pad', 10, 200, '%'], ['long', 'at most', 0.1, 10, 'mm'], ['width', 'Width, of the pad', 30, 100, '%'], ['wide', 'at most', 0.2, 10, 'mm'],
];
/** Settings out of a file, made whole. */
export const asTear = (raw: Partial<Tear>): Tear => ({
  ...TEAR, ...Object.fromEntries((['pads', 'vias', 'joins', 'curved'] as const).map((k) => [k, raw[k] === undefined ? TEAR[k] : raw[k] === true])),
  ...Object.fromEntries(TEAR_FIELDS.map(([k, , lo, hi]) => [k, typeof raw[k] === 'number' && raw[k] >= lo && raw[k] <= hi ? raw[k] : TEAR[k]])),
});

export type Drop = { /** The track, and the pad, via or track it runs into. */ track: string; to: string; layer: number; /** Outline, and the convex one around it. */ pts: Pt[]; hull: Pt[]; k: number };

/** The convex outline around points. */
export function hullOf(pts: Pt[]): Pt[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y), turn = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (l: Pt[]) => { const h: Pt[] = []; for (const q of l) { while (h.length > 1 && turn(h[h.length - 2], h[h.length - 1], q) <= 1e-12) h.pop(); h.push(q); } return h.slice(0, -1); };
  return [...half(p), ...half(p.reverse())];
}

/** The part of a convex outline with `k`·p ≤ d. */
function clipped(pts: Pt[], k: Pt, d: number): Pt[] {
  const out: Pt[] = [], f = (p: Pt) => p.x * k.x + p.y * k.y - d;
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length], [a, b] = [f(p), f(q)];
    if (a <= 0) out.push(p);
    if (a < 0 !== b < 0 && a !== b) out.push(at(p, q, a / (a - b)));
  });
  return out;
}

const on = (p: Pt, s: Shape) => (s.pts.length > 2 && inside(p, s.pts)) || s.pts.some((a, i) => (i || s.pts.length !== 2) && toSeg(p, a, s.pts[(i + 1) % s.pts.length]).d <= s.r);

/** One teardrop: the track from its place `from` (inside the pad) to `to`; null when there is nothing to widen. */
export function dropAt(shape: Shape, from: Pt, to: Pt, w: number, t: Tear, by = 1): { pts: Pt[]; hull: Pt[] } | null {
  const l = dist(from, to);
  if (l < 1e-6 || on(to, shape)) return null;
  const d = { x: (to.x - from.x) / l, y: (to.y - from.y) / l }, n = { x: -d.y, y: d.x }, rim = outline(shape);
  // How wide the pad is across the track, and where the track leaves it.
  const across = rim.map((p) => p.x * n.x + p.y * n.y), along = rim.map((p) => p.x * d.x + p.y * d.y), size = Math.min(Math.max(...across) - Math.min(...across), Math.max(...along) - Math.min(...along));
  let [a, b] = [0, l];
  for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (on(at(from, to, m / l), shape)) a = m; else b = m; }
  const wide = Math.min((size * t.width) / 100, mm(t.wide)) * by, long = Math.min((size * t.length) / 100, mm(t.long)) * by, end = Math.min(l, b + long);
  if (wide < w * 1.1 || end - b < w * 0.05) return null;
  const mid = from.x * n.x + from.y * n.y;
  let base = clipped(clipped(rim, n, mid + wide / 2), { x: -n.x, y: -n.y }, wide / 2 - mid);
  // Only the side the track leaves from.
  const start = from.x * d.x + from.y * d.y, middle = (Math.max(...along) + Math.min(...along)) / 2;
  base = clipped(base, { x: -d.x, y: -d.y }, -Math.max(Math.min(start, middle), start + b - size));
  if (base.length < 2) return null;
  const tip = at(from, to, end / l), side = (k: number): Pt => ({ x: tip.x + (n.x * k * w) / 2, y: tip.y + (n.y * k * w) / 2 }), [p, q] = [side(1), side(-1)];
  const hull = hullOf([...base, p, q]);
  if (!t.curved) return { hull, pts: hull };
  // Bent sides: from the pad's side in a bow that ends along the track.
  const has = (x: Pt, y: Pt) => Math.abs(x.x - y.x) < 1e-9 && Math.abs(x.y - y.y) < 1e-9, pts: Pt[] = [];
  hull.forEach((x, i) => {
    const y = hull[(i + 1) % hull.length], tipOf = [p, q].find((z) => has(z, x) !== has(z, y));
    pts.push(x);
    if (!tipOf || (has(x, p) && has(y, q)) || (has(x, q) && has(y, p))) return;
    const other = has(tipOf, x) ? y : x, run = (tip.x - other.x) * d.x + (tip.y - other.y) * d.y, c = { x: tipOf.x - d.x * run * 0.6, y: tipOf.y - d.y * run * 0.6 };
    for (let j = 1; j < 8; j++) { const s = j / 8; pts.push(at(at(x, c, s), at(c, y, s), s)); }
  });
  return { hull, pts };
}

/** The teardrops of a board. `same`: whether two items are one net already; `apart`: the distance two items keep (pitches). */
export function dropsOf(items: readonly Item[], index: Index<Item>, t: Tear, same: (a: Item, b: Item) => boolean, apart: (a: Item, b: Item) => number): Drop[] {
  const out: Drop[] = [];
  for (const x of items) {
    if (x.kind !== 'track') continue;
    const [a, b] = x.pts, w = 2 * x.r;
    for (const y of index.near(x)) {
      if (y === x || !(y.mask & x.mask) || !same(x, y)) continue;
      let shape: Shape = y;
      if (y.kind === 'pad' ? !t.pads : y.kind === 'via' ? !t.vias : y.kind !== 'track' || !t.joins || y.r <= x.r * 1.1) continue;
      if (y.kind === 'track') {
        const e = y.pts.find((p) => dist(p, a) < 1e-3 || dist(p, b) < 1e-3);
        if (!e) continue;
        shape = { pts: [e], r: y.r };
      }
      const mid = y.kind === 'track' ? shape.pts[0] : y.c, from = at(a, b, toSeg(mid, a, b).t);
      if (!on(from, shape)) continue;
      for (const to of [a, b]) for (const by of [1, 0.75, 0.5]) {
        const d = dropAt(shape, from, to, w, t, by);
        if (!d) break;
        const s = { pts: d.hull, r: 0 }, xs = d.hull.map((p) => p.x), ys = d.hull.map((p) => p.y), box = { x0: Math.min(...xs) - 1, x1: Math.max(...xs) + 1, y0: Math.min(...ys) - 1, y1: Math.max(...ys) + 1 };
        if ([...index.near(box)].some((z) => z.mask & x.mask && !same(z, x) && gap(z, s) < apart(x, z) - 1e-6)) continue;
        out.push({ track: x.ref, to: y.ref, layer: x.mask, k: x.k, ...d });
        break;
      }
    }
  }
  return out;
}
