// Plane geometry for copper: every pad, track and via is a convex outline of 1 to 4 points grown by a radius (a via is a
// point, a track a line, an oval pad a short line, a rectangular pad 4 corners), so one distance serves them all.
import type { Pt } from '../circuit';

export type Shape = { pts: Pt[]; r: number };
export type Box = { x0: number; y0: number; x1: number; y1: number };

export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
export const same = (a: Pt, b: Pt, eps = 1e-3) => Math.abs(a.x - b.x) < eps && Math.abs(a.y - b.y) < eps;

/** Nearest point of a line a–b to `p`: how far, and where along it (0–1). */
export function toSeg(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return { d: Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y), t };
}
export const at = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** Nearest points of two lines: distance and the place along each (0–1). Crossing lines: 0. */
export function segSeg(a: Pt, b: Pt, c: Pt, d: Pt): { d: number; s: number; t: number } {
  const rx = b.x - a.x, ry = b.y - a.y, qx = d.x - c.x, qy = d.y - c.y;
  const k = rx * qy - ry * qx;
  if (Math.abs(k) > 1e-12) {
    const s = ((c.x - a.x) * qy - (c.y - a.y) * qx) / k, t = ((c.x - a.x) * ry - (c.y - a.y) * rx) / k;
    if (s >= 0 && s <= 1 && t >= 0 && t <= 1) return { d: 0, s, t };
  }
  const list = [
    (({ d, t }) => ({ d, s: 0, t }))(toSeg(a, c, d)), (({ d, t }) => ({ d, s: 1, t }))(toSeg(b, c, d)),
    (({ d, t }) => ({ d, s: t, t: 0 }))(toSeg(c, a, b)), (({ d, t }) => ({ d, s: t, t: 1 }))(toSeg(d, a, b)),
  ];
  return list.reduce((m, x) => (x.d < m.d - 1e-9 ? x : m));
}

/** Whether a point is inside a polygon (even–odd). */
export function inside(p: Pt, poly: readonly Pt[]) {
  let on = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [a, b] = [poly[i], poly[j]];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) on = !on;
  }
  return on;
}

const edges = (n: number) => (n === 1 ? 1 : n === 2 ? 1 : n);
/** Free space between two shapes (0 or less: they touch). */
export function gap(a: Shape, b: Shape): number {
  if ((a.pts.length > 2 && inside(b.pts[0], a.pts)) || (b.pts.length > 2 && inside(a.pts[0], b.pts))) return -a.r - b.r;
  let best = Infinity;
  for (let i = 0; i < edges(a.pts.length); i++)
    for (let j = 0; j < edges(b.pts.length); j++) {
      const s = segSeg(a.pts[i], a.pts[(i + 1) % a.pts.length], b.pts[j], b.pts[(j + 1) % b.pts.length]);
      if (s.d < best) best = s.d;
    }
  return best - a.r - b.r;
}

/** The middle of the shortest line between two shapes (between their middle lines). */
export function midway(a: Shape, b: Shape): Pt {
  let best = Infinity, mid = a.pts[0];
  for (let i = 0; i < edges(a.pts.length); i++) for (let j = 0; j < edges(b.pts.length); j++) {
    const [p, q, r, s] = [a.pts[i], a.pts[(i + 1) % a.pts.length], b.pts[j], b.pts[(j + 1) % b.pts.length]], g = segSeg(p, q, r, s);
    if (g.d < best) (best = g.d), (mid = at(at(p, q, g.s), at(r, s, g.t), 0.5));
  }
  return mid;
}

export function boxOf(s: Shape): Box {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of s.pts) (x0 = Math.min(x0, p.x)), (x1 = Math.max(x1, p.x)), (y0 = Math.min(y0, p.y)), (y1 = Math.max(y1, p.y));
  return { x0: x0 - s.r, y0: y0 - s.r, x1: x1 + s.r, y1: y1 + s.r };
}

/** The outline of a shape grown by `by`, as a polygon (round ends from short straight pieces). */
export function outline(s: Shape, by = 0, steps = 24): Pt[] {
  const r = s.r + by, n = s.pts.length;
  if (r <= 0) return s.pts;
  // Every corner contributes the directions between the normals of its two edges.
  const cw = n > 2 && s.pts.reduce((sum, p, i) => sum + (s.pts[(i + 1) % n].x - p.x) * (s.pts[(i + 1) % n].y + p.y), 0) > 0;
  const pts = cw ? [...s.pts].reverse() : s.pts;
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    let from = 0, turn = 2 * Math.PI;
    if (n > 1) {
      const [q, o] = [pts[(i + n - 1) % n], pts[(i + 1) % n]];
      from = Math.atan2(p.y - q.y, p.x - q.x) - Math.PI / 2;
      turn = (Math.atan2(o.y - p.y, o.x - p.x) - Math.PI / 2 - from + 4 * Math.PI) % (2 * Math.PI);
    }
    const k = Math.max(1, Math.ceil((turn / (2 * Math.PI)) * steps));
    for (let j = 0; j <= (n > 1 ? k : k - 1); j++) out.push({ x: p.x + r * Math.cos(from + (turn * j) / k), y: p.y + r * Math.sin(from + (turn * j) / k) });
  }
  return out;
}

/** Shapes by the squares of a coarse grid they cover: finds what is near without looking at everything. */
export class Index<T extends Box> {
  private cells = new Map<number, T[]>();
  constructor(items: Iterable<T> = [], private size = 1) {
    for (const x of items) this.add(x);
  }
  private *keys(b: Box) {
    const s = this.size;
    for (let i = Math.floor(b.x0 / s); i <= Math.floor(b.x1 / s); i++) for (let j = Math.floor(b.y0 / s); j <= Math.floor(b.y1 / s); j++) yield (i + 2048) * 65536 + j + 2048;
  }
  add(x: T) {
    for (const k of this.keys(x)) {
      const l = this.cells.get(k);
      if (l) l.push(x);
      else this.cells.set(k, [x]);
    }
  }
  remove(x: T) {
    for (const k of this.keys(x)) {
      const l = this.cells.get(k), i = l?.indexOf(x) ?? -1;
      if (i >= 0) l!.splice(i, 1);
    }
  }
  /** Items whose box is within `m` of box `b` (each once). */
  near(b: Box, m = 0): Set<T> {
    const w = { x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m }, out = new Set<T>();
    for (const k of this.keys(w)) for (const x of this.cells.get(k) ?? []) if (x.x0 <= w.x1 && x.x1 >= w.x0 && x.y0 <= w.y1 && x.y1 >= w.y0) out.add(x);
    return out;
  }
}

/** The two ways to go from a to b with one 45° bend: diagonal first or straight first. */
export function dogleg(a: Pt, b: Pt, diagonalFirst: boolean): Pt[] {
  const dx = b.x - a.x, dy = b.y - a.y, k = Math.min(Math.abs(dx), Math.abs(dy));
  if (k < 1e-6 || Math.abs(Math.abs(dx) - Math.abs(dy)) < 1e-6) return [a, b];
  const [ux, uy] = [Math.sign(dx) * k, Math.sign(dy) * k];
  return [a, diagonalFirst ? { x: a.x + ux, y: a.y + uy } : { x: b.x - ux, y: b.y - uy }, b];
}
/** Drops points in the middle of straight stretches and repeated ones. */
export function straighten(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    if (out.length && same(out.at(-1)!, p, 1e-4)) continue;
    while (out.length > 1) {
      const [a, b] = [out.at(-2)!, out.at(-1)!];
      if (Math.abs((b.x - a.x) * (p.y - b.y) - (b.y - a.y) * (p.x - b.x)) > 1e-5 || (b.x - a.x) * (p.x - b.x) + (b.y - a.y) * (p.y - b.y) < 0) break;
      out.pop();
    }
    out.push(p);
  }
  return out;
}
export const pathLength = (pts: Pt[]) => pts.slice(1).reduce((n, p, i) => n + dist(p, pts[i]), 0);
