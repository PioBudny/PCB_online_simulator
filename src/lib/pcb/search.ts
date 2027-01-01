// Path finding for tracks: A* on a fine grid over the copper layers, then the path is pulled straight into 45° lines that
// are checked against the real shapes. Used by the drawing tool, by pushing tracks aside and by the autorouter.
import type { Circuit, Pt } from '../circuit';
import { copperOf, partsOn, type Copper, type Item } from './copper';
import { edgeOf, type Edge } from './edge';
import { Index, boxOf, dist, dogleg, gap, inside, midway, pathLength, straighten, toSeg, type Box, type Shape } from './geom';
import { holesMeet } from './stack';
import { ALL, BIT, mm, snap, type Layer, type Pcb, type Span } from './types';

/** What a track must keep away from: everything that is not of its own nodes. */
export class Space {
  index: Index<Item>;
  items: Item[];
  node: Map<string, string>;
  /** Copper added while planning (its `ref` starts with "+"), and what was taken away. */
  private gone = new Set<string>();
  readonly b: Pcb;
  /** Distance its own nodes keep; other copper may ask for more (`need`). */
  clear: number;
  readonly edge: number;
  readonly cu: Copper;
  readonly rim: Edge;
  constructor(c: Circuit, public own: ReadonlySet<string>) {
    const cu = copperOf(c);
    this.b = c.pcb!;
    this.items = [...cu.items];
    this.index = new Index(cu.items);
    this.node = new Map(cu.node);
    this.cu = cu;
    this.clear = this.keep(own);
    this.edge = mm(this.b.rules.edge);
    this.rim = edgeOf(this.b);
  }
  private keep(own: ReadonlySet<string>) {
    const l = [...own].map((n) => this.cu.clear.get(n) ?? this.cu.usual);
    return l.length ? Math.max(...l) : this.cu.usual;
  }
  /** Nodes whose classes say how far it keeps, where it is not its own ones (a pair: both nets). */
  kin?: readonly string[];
  /** What the other track of a pair being drawn keeps ("+other"). */
  mate?: number;
  /** The distance to keep from a piece of copper, on some layers, near a place. */
  need(x: Item, mask = x.mask, p?: Pt, own = this.own) {
    const node = this.node.get(x.ref) ?? '', cu = this.cu;
    if (this.mate !== undefined && node === '+other') return this.mate;
    let d: number;
    if (cu.local || this.kin) { d = 0; for (const n of this.kin ?? (own.size ? own : [''])) d = Math.max(d, cu.spacing(n, node, mask & x.mask, p)); }
    else {
      d = Math.max(own === this.own ? this.clear : this.keep(own), cu.clear.get(node) ?? cu.usual);
      if (this.b.between?.length) for (const n of own) d = Math.max(d, cu.between(n, node));
    }
    return d > cu.usual && x.kind === 'pad' && this.beside.has(x.ref.slice(0, x.ref.lastIndexOf('.'))) ? cu.usual : d;
  }
  /** Parts its own nodes have pads of: their other pads are as near as the part makes them. */
  private parts?: Set<string>;
  private get beside() { return (this.parts ??= partsOn(this.cu, this.own)); }
  /** The same copper seen from other nodes; what is added or taken away shows in both. */
  as(own: ReadonlySet<string>): Space {
    const s: Space = Object.create(this);
    s.own = own;
    s.clear = this.keep(own);
    s.parts = undefined;
    return s;
  }
  remove(refs: Iterable<string>) {
    for (const r of refs) this.gone.add(r);
  }
  add(x: Shape, mask: number, node: string, hole?: number) {
    const ref = `+${this.items.length}`;
    const it: Item = { ...x, ...boxOf(x), kind: hole ? 'via' : 'track', ref, mask, k: this.items.length, c: x.pts[0], hole };
    this.items.push(it);
    this.index.add(it);
    this.node.set(ref, node);
  }
  has(x: Item) { return !this.gone.has(x.ref); }
  mine(x: Item) { return this.own.has(this.node.get(x.ref) ?? ''); }
  /** Foreign copper nearer than the clearance to a shape. */
  hits(s: Shape, mask: number, own = this.own): Item[] {
    const out: Item[] = [], { cu } = this;
    for (const x of this.index.near(boxOf(s), cu.most)) {
      if (!(x.mask & mask) || !this.has(x) || own.has(this.node.get(x.ref) ?? '')) continue;
      const g = gap(s, x);
      if (g < cu.most - 1e-4 && g < this.need(x, mask, cu.local ? midway(s, x) : undefined, own) - 1e-4) out.push(x);
    }
    return out;
  }
  /** A shape keeps its distance from the board's edge. */
  onBoard(s: Shape) {
    return this.rim.room(s, this.edge + 1) >= this.edge - 1e-4;
  }
  free(a: Pt, b: Pt, w: number, bit: number) {
    const s = { pts: [a, b], r: w / 2 };
    return this.onBoard(s) && !this.hits(s, bit).length;
  }
  /** A via fits here: clear of foreign copper on the layers it joins, and its hole off every other hole. */
  viaHits(p: Pt, d: number, h: number, mask = ALL): Item[] | null {
    const s: Shape = { pts: [p], r: d / 2 };
    if (!this.onBoard(s)) return null;
    const out = this.hits(s, mask);
    for (const x of this.index.near(boxOf(s), mm(this.b.rules.holes))) if (x.hole && holesMeet(x.mask, mask) && this.has(x) && !out.includes(x) && dist(x.c, p) - x.hole / 2 - h / 2 < mm(this.b.rules.holes) - 1e-4) out.push(x);
    return out;
  }
}

const away = (p: Pt, s: Shape) => {
  const q = s.pts;
  if (q.length === 1) return dist(p, q[0]) - s.r;
  if (q.length > 2 && inside(p, q)) return -1;
  let d = Infinity;
  for (let i = 0; i < (q.length === 2 ? 1 : q.length); i++) d = Math.min(d, toSeg(p, q[i], q[(i + 1) % q.length]).d);
  return d - s.r;
};

export type Stop = { p: Pt; mask: number };
export type Leg = { layer: Layer; pts: Pt[] };
/** A kind of via the search may use: its size, the layers it joins (also as bits) and what a change of the layer costs. */
export type ViaChoice = { d: number; h: number; cost: number; mask: number } & Span;
export type Found = { legs: Leg[]; vias: (Pt & { d: number; h: number } & Span)[]; end: Stop };
export type SearchOptions = {
  w: number;
  /** Layers it may use; more than one: with these vias. */
  layers: Layer[]; vias?: ViaChoice[];
  /** Copper that can be crossed at a price (tracks that would be pushed away or ripped up). */
  soft?: (x: Item) => number;
  /** Tracks run along x on odd layers and along y on even ones where that costs nothing much. */
  lanes?: boolean;
  /** Grid step and how far around the two ends to look. */
  step?: number; margin?: number;
};

const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]] as const;
const D2 = Math.SQRT2;

/** The cheapest way from any of `from` to any of `to`, or null. */
export function search(space: Space, from: Stop[], to: Stop[], o: SearchOptions): Found | null {
  const s = o.step ?? 0.1, b = space.b, m = o.margin ?? 6;
  const all = [...from, ...to].map((q) => q.p);
  const i0 = Math.max(0, Math.floor((Math.min(...all.map((p) => p.x)) - m) / s)), i1 = Math.min(Math.ceil(b.w / s), Math.ceil((Math.max(...all.map((p) => p.x)) + m) / s));
  const j0 = Math.max(0, Math.floor((Math.min(...all.map((p) => p.y)) - m) / s)), j1 = Math.min(Math.ceil(b.h / s), Math.ceil((Math.max(...all.map((p) => p.y)) + m) / s));
  const nx = i1 - i0 + 1, ny = j1 - j0 + 1, n = nx * ny, L = o.layers.length;
  if (nx < 1 || ny < 1 || n * L > 6e6) return null;
  const at = (k: number): Pt => ({ x: ((k % nx) + i0) * s, y: (Math.floor(k / nx) + j0) * s });
  const cell = (p: Pt) => { const i = Math.round(p.x / s) - i0, j = Math.round(p.y / s) - j0; return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i; };

  // What is in the way of a track's middle, per layer, and of a via's.
  const hard = new Uint8Array(n * L), soft = o.soft ? new Float32Array(n * L) : null, kinds = L > 1 ? (o.vias ?? []).map((v) => ({ ...v, hard: new Uint8Array(n), soft: soft && new Float32Array(n) })) : [];
  const each = (x: Shape & Box, R: number, f: (k: number) => void) => {
    // A step past a round end comes a little nearer than its two ends are.
    const D = x.r + R, r = D > 0 ? Math.sqrt(D * D + (s * s) / 2) - x.r : R;
    const a0 = Math.max(0, Math.ceil((x.x0 - r) / s) - i0), a1 = Math.min(nx - 1, Math.floor((x.x1 + r) / s) - i0);
    const c0 = Math.max(0, Math.ceil((x.y0 - r) / s) - j0), c1 = Math.min(ny - 1, Math.floor((x.y1 + r) / s) - j0);
    for (let j = c0; j <= c1; j++) for (let i = a0; i <= a1; i++) { const k = j * nx + i; if (away({ x: (i + i0) * s, y: (j + j0) * s }, x) < r - 1e-6) f(k); }
  };
  const rooms = (b.rooms ?? []).filter((q) => q.clear !== undefined);
  /** The places too near a piece of copper for something `half` wide to each side; in a room as the room says. */
  const near = (x: Item, mask: number, half: number, f: (k: number) => void) => {
    const d = space.need(x, mask), on = rooms.filter((q) => !q.layer || mask & x.mask & BIT[q.layer]);
    if (!on.length) return each(x, d + half, f);
    each(x, Math.max(d, ...on.map((q) => mm(q.clear!))) + half, (k) => {
      const p = at(k), mid = midway({ pts: [p], r: 0 }, x), D = space.need(x, mask, mid) + half + x.r;
      if (away(p, x) < Math.sqrt(D * D + (s * s) / 2) - x.r - 1e-6) f(k);
    });
  };
  const far = Math.max(space.clear, space.cu.most) + Math.max(o.w, ...kinds.map((v) => v.d)) / 2;
  const box = { x0: i0 * s, y0: j0 * s, x1: i1 * s, y1: j1 * s };
  for (const x of space.index.near(box, far)) {
    if (!space.has(x)) continue;
    const mine = space.mine(x);
    for (const v of kinds) if (x.hole && holesMeet(x.mask, v.mask)) each({ ...x, pts: [x.c], r: x.hole / 2, x0: x.c.x - x.hole / 2, x1: x.c.x + x.hole / 2, y0: x.c.y - x.hole / 2, y1: x.c.y + x.hole / 2 }, mm(b.rules.holes) + v.h / 2, (k) => (v.hard[k] = 1));
    // No via in a pad of the own net: solder would run down its hole.
    if (mine && x.kind === 'pad') for (const v of kinds) if (x.mask & v.mask) each(x, v.d / 2, (k) => (v.hard[k] = 1));
    if (mine) continue;
    const price = soft && o.soft!(x);
    for (let l = 0; l < L; l++) if (x.mask & BIT[o.layers[l]]) near(x, BIT[o.layers[l]], o.w / 2, price ? (k) => (soft![l * n + k] += price) : (k) => (hard[l * n + k] = 1));
    for (const v of kinds) if (x.mask & v.mask) near(x, v.mask, v.d / 2, price ? (k) => (v.soft![k] += price * 2) : (k) => (v.hard[k] = 1));
  }
  const rim = (r: number, f: (k: number) => void) => {
    const e = space.edge + r - 1e-6;
    if (space.rim.plain) { for (let k = 0; k < n; k++) { const p = at(k); if (p.x < e || p.y < e || p.x > b.w - e || p.y > b.h - e) f(k); } return; }
    // Off the board, row by row: between which sides of the outline and the openings a place lies.
    for (let j = 0; j < ny; j++) {
      const y = (j + j0) * s + 1e-6, xs = space.rim.sides.filter(({ pts: [p, q] }) => p.y > y !== q.y > y).map(({ pts: [p, q] }) => p.x + ((q.x - p.x) * (y - p.y)) / (q.y - p.y)).sort((p, q) => p - q);
      for (let i = 0, c = 0; i < nx; i++) { const x = (i + i0) * s; while (c < xs.length && xs[c] < x) c++; if (!(c & 1)) f(j * nx + i); }
    }
    for (const x of space.rim.sides) each(x, e, f);
  };
  rim(o.w / 2, (k) => { for (let l = 0; l < L; l++) hard[l * n + k] = 1; });
  for (const v of kinds) rim(v.d / 2, (k) => (v.hard[k] = 1));

  const goal = new Map<number, Stop>();
  let g = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const t of to) {
    const k = cell(t.p);
    if (k < 0) continue;
    for (let l = 0; l < L; l++) if (t.mask & BIT[o.layers[l]]) { goal.set(l * n + k, t); hard[l * n + k] = 0; }
    const p = at(k);
    g = { x0: Math.min(g.x0, p.x), y0: Math.min(g.y0, p.y), x1: Math.max(g.x1, p.x), y1: Math.max(g.y1, p.y) };
  }
  if (!goal.size) return null;
  const h = (k: number) => {
    const p = at(k), dx = Math.max(0, g.x0 - p.x, p.x - g.x1), dy = Math.max(0, g.y0 - p.y, p.y - g.y1);
    return Math.max(dx, dy) + (D2 - 1) * Math.min(dx, dy);
  };

  const cost = new Float32Array(n * L).fill(Infinity), prev = new Int32Array(n * L).fill(-1), dir = new Int8Array(n * L).fill(-1), done = new Uint8Array(n * L);
  const heap = new Heap();
  const start = new Map<number, Stop>();
  for (const f of from) {
    const k = cell(f.p);
    if (k < 0) continue;
    for (let l = 0; l < L; l++) if (f.mask & BIT[o.layers[l]]) { cost[l * n + k] = 0; start.set(l * n + k, f); heap.push(h(k), l * n + k); }
  }
  let hit = -1;
  while (heap.size) {
    const u = heap.pop();
    if (done[u]) continue;
    done[u] = 1;
    if (goal.has(u)) { hit = u; break; }
    const l = Math.floor(u / n), k = u % n, i = k % nx, j = Math.floor(k / nx), d0 = dir[u];
    for (let d = 0; d < 8; d++) {
      let turn = 0;
      if (d0 >= 0) { const t = Math.abs(((d - d0 + 12) % 8) - 4); turn = [0, 0.2, 1.5, Infinity, Infinity][t]; if (turn === Infinity) continue; }
      const [dx, dy] = DIRS[d], x = i + dx, y = j + dy;
      if (x < 0 || y < 0 || x >= nx || y >= ny) continue;
      const q = y * nx + x, v = l * n + q;
      if (done[v] || hard[v]) continue;
      let step = dx && dy ? s * D2 : s;
      if (o.lanes && L > 1 && ((l & 1) ? dx && !dy : dy && !dx)) step *= 1.35;
      const nc = cost[u] + step + turn + (soft ? soft[v] * s : 0);
      if (nc < cost[v] - 1e-6) { cost[v] = nc; prev[v] = u; dir[v] = d; heap.push(nc + h(q), v); }
    }
    for (const via of kinds) if (!via.hard[k] && via.mask & BIT[o.layers[l]]) for (let z = 0; z < L; z++) {
      const v = z * n + k;
      if (z === l || done[v] || hard[v] || !(via.mask & BIT[o.layers[z]])) continue;
      const nc = cost[u] + via.cost + (via.soft ? via.soft[k] * s : 0);
      if (nc < cost[v] - 1e-6) { cost[v] = nc; prev[v] = u; dir[v] = -1; heap.push(nc + h(k), v); }
    }
  }
  if (hit < 0) return null;

  // Back along the path, one leg per layer.
  const end = goal.get(hit)!, legs: Leg[] = [], vias: Pt[] = [], by: (typeof kinds)[0][] = [];
  let u = hit, pts: Pt[] = [end.p, at(u % n)];
  for (; prev[u] >= 0; u = prev[u]) {
    const p = prev[u], [lu, lp] = [Math.floor(u / n), Math.floor(p / n)];
    if (lu !== lp) { 
      const k = u % n, fits = kinds.filter((v) => !v.hard[k] && v.mask & BIT[o.layers[lu]] && v.mask & BIT[o.layers[lp]]), worth = (v: (typeof kinds)[0]) => v.cost + (v.soft ? v.soft[k] * s : 0);
      by.push(fits.reduce((a, v) => (worth(v) < worth(a) ? v : a)));
      legs.push({ layer: o.layers[lu], pts });
      vias.push(at(k));
      pts = [at(k)];
    }
    else pts.push(at(p % n));
  }
  pts.push(start.get(u)!.p);
  legs.push({ layer: o.layers[Math.floor(u / n)], pts });
  legs.reverse();
  vias.reverse();
  by.reverse();
  legs.forEach((q) => q.pts.reverse());
  const raw = legs.map((q) => q.pts);
  const lay = (leg: Leg, pts: Pt[]) => {
    const bit = BIT[leg.layer];
    // A line in a priced area may stay there; elsewhere it must be clear.
    const ok = o.soft ? (a: Pt, c: Pt) => { const q = { pts: [a, c], r: o.w / 2 }; return space.onBoard(q) && space.hits(q, bit).every((x) => o.soft!(x)); } : (a: Pt, c: Pt) => space.free(a, c, o.w, bit);
    return { pts: pull(pts.map((p) => ({ x: snap(p.x), y: snap(p.y) })), ok), ok };
  };
  // A via found on the grid moves in line with the ends of its two tracks, which are often off the grid.
  vias.forEach((v, k) => {
    const [p, q] = [raw[k][0], raw[k + 1].at(-1)!], near = (a: number, l: number[]) => l.filter((x) => Math.abs(x - a) < s * 0.75 && Math.abs(x - a) > 1e-4);
    const xs = [v.x, ...near(v.x, [q.x, p.x])], ys = [v.y, ...near(v.y, [q.y, p.y])];
    let best = lay(legs[k], raw[k]).pts.length + lay(legs[k + 1], raw[k + 1]).pts.length;
    for (const x of xs) for (const y of ys) {
      const at = { x, y }, a = [...raw[k].slice(0, -1), at], b = [at, ...raw[k + 1].slice(1)];
      if ((x === v.x && y === v.y) || (!o.soft && space.viaHits(at, by[k].d, by[k].h, by[k].mask)?.length !== 0)) continue;
      const [m, n] = [lay(legs[k], a), lay(legs[k + 1], b)];
      if (m.pts.length + n.pts.length < best && [m, n].every((l) => l.pts.slice(1).every((e, i) => l.ok(l.pts[i], e)))) (best = m.pts.length + n.pts.length), (vias[k] = at), (raw[k] = a), (raw[k + 1] = b);
    }
  });
  legs.forEach((leg, k) => (leg.pts = lay(leg, raw[k]).pts));
  return { legs: legs.filter((q) => q.pts.length > 1), vias: vias.map((p, k) => ({ x: snap(p.x), y: snap(p.y), d: by[k].d, h: by[k].h, ...(by[k].from && by[k].to && { from: by[k].from, to: by[k].to }) })), end };
}

/** Smallest first. */
class Heap {
  private key: number[] = [];
  private val: number[] = [];
  get size() { return this.key.length; }
  push(k: number, v: number) {
    const { key, val } = this;
    let i = key.length;
    key.push(k), val.push(v);
    while (i) {
      const p = (i - 1) >> 1;
      if (key[p] <= k) break;
      (key[i] = key[p]), (val[i] = val[p]), (i = p);
    }
    (key[i] = k), (val[i] = v);
  }
  pop() {
    const { key, val } = this, out = val[0], k = key.pop()!, v = val.pop()!, n = key.length;
    if (!n) return out;
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= n) break;
      if (c + 1 < n && key[c + 1] < key[c]) c++;
      if (key[c] >= k) break;
      (key[i] = key[c]), (val[i] = val[c]), (i = c);
    }
    (key[i] = k), (val[i] = v);
    return out;
  }
}

/** Turning by more than 90° between two lines. */
const sharp = (a: Pt, b: Pt, c: Pt) => (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) < -1e-6;

/** Pulls a path straight: stretches of it are replaced by one 45° bend where that is not longer and stays free. */
export function pull(path: Pt[], ok: (a: Pt, b: Pt) => boolean): Pt[] {
  let pts = straighten(path);
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (let span = pts.length - 1; span >= 2; span--)
      for (let i = 0; i + span < pts.length; i++) {
        const j = i + span, now = pts.slice(i, j + 1), len = pathLength(now);
        for (const diagonal of [true, false]) {
          const way = dogleg(pts[i], pts[j], diagonal), l = pathLength(way);
          if (l > len + 1e-6 || (l > len - 1e-6 && way.length >= now.length)) continue;
          if (i && sharp(pts[i - 1], way[0], way[1])) continue;
          if (j + 1 < pts.length && sharp(way.at(-2)!, way.at(-1)!, pts[j + 1])) continue;
          if (!way.slice(1).every((p, k) => ok(way[k], p))) continue;
          pts = straighten([...pts.slice(0, i), ...way, ...pts.slice(j + 1)]);
          changed = true;
          break;
        }
        if (changed) break;
      }
    if (!changed) break;
  }
  return pts.map((p) => ({ x: snap(p.x), y: snap(p.y) }));
}

/** Every place where a line can end on a piece of copper. */
export function stops(items: Iterable<Item>, step = 0.1): Stop[] {
  const out: Stop[] = [];
  for (const x of items) {
    if (x.kind !== 'track') { out.push({ p: x.c, mask: x.mask }); continue; }
    const [a, b] = x.pts, n = Math.max(1, Math.round(dist(a, b) / (step * 2)));
    for (let k = 0; k <= n; k++) out.push({ p: { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n }, mask: x.mask });
  }
  return out;
}

