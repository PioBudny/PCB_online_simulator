// The edge of the board: its outline (a rectangle, or any corners, rounded or not), its cut-outs, slots and holes, and how far
// copper is from all of them.
import type { Pt } from '../circuit';
import { Index, boxOf, inside, outline, segSeg, type Box, type Shape } from './geom';
import { snap, type Cut, type Pcb } from './types';

/** A polygon with its corners rounded by `r` (less where a side is too short), curves as short straight pieces. */
export function rounded(pts: readonly Pt[], r: number): Pt[] {
  const n = pts.length;
  if (r < 1e-3 || n < 3) return [...pts];
  const len = (k: number) => Math.hypot(pts[(k + 1) % n].x - pts[k].x, pts[(k + 1) % n].y - pts[k].y) || 1e-9;
  return pts.flatMap((p, k) => {
    const q = pts[(k + n - 1) % n], o = pts[(k + 1) % n], la = len((k + n - 1) % n), lb = len(k);
    const [ax, ay, bx, by] = [(q.x - p.x) / la, (q.y - p.y) / la, (o.x - p.x) / lb, (o.y - p.y) / lb];
    const angle = Math.acos(Math.max(-1, Math.min(1, ax * bx + ay * by))), t = Math.tan(angle / 2);
    if (angle > Math.PI - 0.01 || t < 1e-3) return [p];
    const cut = Math.min(r / t, la / 2, lb / 2), R = cut * t;
    // Middle of the arc: on the line that halves the corner.
    const mx = ax + bx, my = ay + by, m = Math.hypot(mx, my) || 1, d = Math.hypot(cut, R);
    const c = { x: p.x + (mx / m) * d, y: p.y + (my / m) * d };
    const from = Math.atan2(p.y + ay * cut - c.y, p.x + ax * cut - c.x);
    let turn = Math.atan2(p.y + by * cut - c.y, p.x + bx * cut - c.x) - from;
    if (turn > Math.PI) turn -= 2 * Math.PI;
    if (turn < -Math.PI) turn += 2 * Math.PI;
    const steps = Math.max(2, Math.ceil(Math.abs(turn) / (Math.PI / 24)));
    return Array.from({ length: steps + 1 }, (_, i) => ({ x: snap(c.x + R * Math.cos(from + (turn * i) / steps)), y: snap(c.y + R * Math.sin(from + (turn * i) / steps)) }));
  });
}

const rect = (b: { w: number; h: number }): Pt[] => [{ x: 0, y: 0 }, { x: b.w, y: 0 }, { x: b.w, y: b.h }, { x: 0, y: b.h }];
/** The corners of the board, before rounding. */
export const cornersOf = (b: Pick<Pcb, 'w' | 'h' | 'shape'>) => b.shape ?? rect(b);
/** The board's outline. */
export const ringOf = (b: Pick<Pcb, 'w' | 'h' | 'shape' | 'round'>): Pt[] => rounded(cornersOf(b), b.round ?? 0);
/** The outline of an opening. */
export const cutRing = (c: Cut): Pt[] => (c.pts.length > 2 ? rounded(c.pts, c.r) : outline({ pts: c.pts, r: c.r }, 0, 48));

export type Side = Box & { pts: [Pt, Pt]; r: 0 };
export class Edge {
  /** A plain rectangle without openings: distances are simple then. */
  readonly plain: boolean;
  readonly ring: Pt[];
  readonly cuts: Pt[][];
  readonly sides: Side[] = [];
  private index: Index<Side>;
  private open: Box[];
  constructor(readonly b: Pick<Pcb, 'w' | 'h' | 'shape' | 'round' | 'cuts'>) {
    this.plain = !b.shape && !b.round && !b.cuts?.length;
    this.ring = ringOf(b);
    this.cuts = (b.cuts ?? []).map(cutRing);
    this.open = this.cuts.map((c) => boxOf({ pts: c, r: 0 }));
    for (const l of [this.ring, ...this.cuts]) l.forEach((p, k) => {
      const q = l[(k + 1) % l.length];
      this.sides.push({ pts: [p, q], r: 0, x0: Math.min(p.x, q.x), y0: Math.min(p.y, q.y), x1: Math.max(p.x, q.x), y1: Math.max(p.y, q.y) });
    });
    this.index = new Index(this.sides, 2);
  }
  /** Whether a point is on the board. */
  has(p: Pt) {
    return this.plain ? p.x >= 0 && p.y >= 0 && p.x <= this.b.w && p.y <= this.b.h : inside(p, this.ring) && !this.cuts.some((c, k) => { const o = this.open[k]; return p.x >= o.x0 && p.x <= o.x1 && p.y >= o.y0 && p.y <= o.y1 && inside(p, c); });
  }
  /** How far a shape is from the nearest edge, looked for up to `reach` away; less than 0: it reaches over it. */
  room(s: Shape, reach = Infinity): number {
    if (this.plain) return Math.min(...s.pts.map((p) => Math.min(p.x, p.y, this.b.w - p.x, this.b.h - p.y))) - s.r;
    if (!s.pts.every((p) => this.has(p))) return -Math.max(s.r, 1e-3);
    let best = Infinity;
    // Most copper is near some edge: the sides around it are enough then.
    if (reach === Infinity && this.sides.length > 60) for (const r of [1, 5]) { const d = this.room(s, r); if (d <= r) return d; }
    const xs = s.pts.map((p) => p.x), ys = s.pts.map((p) => p.y), box = { x0: Math.min(...xs) - s.r, x1: Math.max(...xs) + s.r, y0: Math.min(...ys) - s.r, y1: Math.max(...ys) + s.r };
    for (const e of reach === Infinity ? this.sides : this.index.near(box, reach)) {
      const n = s.pts.length < 3 ? 1 : s.pts.length;
      for (let i = 0; i < n; i++) best = Math.min(best, segSeg(s.pts[i], s.pts[(i + 1) % s.pts.length], ...e.pts).d);
    }
    return best - s.r;
  }
}
const kept: { key: string; edge: Edge }[] = [];
/** The edge of a board (the last few are kept). */
export function edgeOf(b: Pick<Pcb, 'w' | 'h' | 'shape' | 'round' | 'cuts'>): Edge {
  const key = JSON.stringify([b.w, b.h, b.shape, b.round, b.cuts]);
  let hit = kept.find((x) => x.key === key);
  if (!hit) kept.unshift((hit = { key, edge: new Edge(b) })), (kept.length = Math.min(kept.length, 8));
  return hit.edge;
}
/** SVG path of the board with its openings. */
export const boardPath = (e: Edge) => [e.ring, ...e.cuts].map((l) => `M${l.map((p) => `${p.x} ${p.y}`).join('L')}Z`).join('');
