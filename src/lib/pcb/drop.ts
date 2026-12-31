// Voltage lost along the copper of one net (ground, a supply), and how closely the current flows in all copper: its tracks as wires, its copper areas as a grid of cells,
// joined at pads and vias; what flows into the copper at each pad comes from the simulation.
import type { Circuit, Pt } from '../circuit';
import type { Result } from '../simulate';
import { copperOf, covers, type Copper, type Item } from './copper';
import { at, dist, gap, outline, segSeg, toSeg } from './geom';
import { cover, gridOf, Network, ringsOf, type Grid } from './raster';
import { copperThick } from './stack';
import { BIT, layersOf, mm, toMm, type Layer } from './types';

/** What flows into the copper at each pad (A). */
export function padFlows(c: Circuit, r: Result): Record<string, number> {
  const into: Record<string, number> = {};
  for (const k in r.pinI) into[k] = -r.pinI[k];
  for (const w of c.wires) for (const [e, s] of [[w.a, -1], [w.b, 1]] as const) if (e.on) into[e.on] = (into[e.on] ?? 0) + s * (r.wireI[w.id] ?? 0);
  return into;
}

type Model = {
  grid: Grid; net: Network; last: Float64Array;
  pads: Map<string, number>; cells: { layer: Layer; k: number; n: number }[];
  bits: { layer: Layer; w: number; a: Pt; b: Pt; u: number; v: number }[];
};
export type DropMap = {
  /** The pad the voltages are measured from: where the most current enters or leaves. */
  from: string; grid: Grid;
  /** Volts lost to there: cells of the areas by layer (NaN: no copper), pieces of track, pads. */
  areas: Map<Layer, Float64Array>; tracks: { layer: Layer; w: number; a: Pt; b: Pt; u: number; v: number }[]; pads: { ref: string; v: number; i: number }[]; max: number;
};
const kept = new WeakMap<Copper, Map<string, Model>>();

function build(c: Circuit, cu: Copper, node: string): Model {
  const mine = kept.get(cu) ?? kept.set(cu, new Map()).get(cu)!, known = mine.get(node);
  if (known) return known;
  const list = cu.members.get(node) ?? [], fills = cu.areas.filter((a) => a.node === node), b = c.pcb!;
  const grid = gridOf(b, mm(0.25), 25000), { s, nx } = grid, up: number[] = [];
  const add = () => up.push(up.length) - 1, find = (x: number): number => { while (up[x] !== x) x = up[x] = up[up[x]]; return x; }, join = (p: number, q: number) => { up[find(p)] = find(q); };
  // Cells of the areas.
  const at2 = new Map<Layer, Int32Array>(), cells: Model['cells'] = [], links: [number, number, number][] = [];
  for (const l of layersOf(b)) {
    const f = fills.filter((a) => a.layer === BIT[l]);
    if (!f.length) continue;
    const m = new Int32Array(grid.nx * grid.ny).fill(-1), g = 1 / cu.square(BIT[l]);
    for (const a of f) cover(grid, ringsOf(a.fill), (k) => { if (m[k] < 0) cells.push({ layer: l, k, n: (m[k] = add()) }); });
    for (let k = 0; k < m.length; k++) if (m[k] >= 0) {
      if ((k + 1) % nx && m[k + 1] >= 0) links.push([m[k], m[k + 1], g]);
      if (k + nx < m.length && m[k + nx] >= 0) links.push([m[k], m[k + nx], g]);
    }
    at2.set(l, m);
  }
  const cellAt = (m: Int32Array, p: Pt) => { const i = Math.floor(p.x / s), j = Math.floor(p.y / s); return i < 0 || j < 0 || i >= nx || j >= grid.ny ? -1 : m[j * nx + i]; };
  // Pads and vias are one place through all layers; the pads of one pin too.
  const spots = list.filter((x) => x.kind === 'pad' || x.kind === 'via'), pads = new Map<string, number>(), spot = new Map<Item, number>();
  for (const x of spots) {
    const known = x.kind === 'pad' ? pads.get(x.ref) : undefined, n = known ?? add();
    spot.set(x, n);
    if (x.kind === 'pad') pads.set(x.ref, n);
    for (const [l, m] of at2) if (x.mask & BIT[l]) cover(grid, [outline(x, 0, 16)], (k) => m[k] >= 0 && join(m[k], n));
  }
  // Tracks: cut where other copper of the net touches them, and at every cell inside an area.
  const tracks = list.filter((x) => x.kind === 'track'), on = new Map<Item, { t: number; n: number }[]>(tracks.map((t) => [t, []]));
  const place = (t: Item, k: number) => {
    const l = on.get(t)!, len = dist(t.pts[0], t.pts[1]) || 1e-9, old = l.find((q) => Math.abs(q.t - k) * len < 2e-3);
    if (old) return old.n;
    const n = add();
    l.push({ t: k, n });
    return n;
  };
  for (const x of list) for (const y of cu.index.near(x)) {
    if (y.k >= x.k || !(y.mask & x.mask) || cu.node.get(y.ref) !== node || x.kind === 'text' || y.kind === 'text' || gap(x, y) >= 1e-4) continue;
    if (x.kind === 'track' && y.kind === 'track') { const q = segSeg(x.pts[0], x.pts[1], y.pts[0], y.pts[1]); join(place(x, q.s), place(y, q.t)); }
    else if (x.kind === 'track' || y.kind === 'track') { const [t, o] = x.kind === 'track' ? [x, y] : [y, x]; join(spot.get(o)!, place(t, toSeg(o.c, t.pts[0], t.pts[1]).t)); }
    else join(spot.get(x)!, spot.get(y)!);
  }
  const bits: Model['bits'] = [];
  for (const t of tracks) {
    const l = layersOf(b).find((q) => BIT[q] === t.mask)!, m = at2.get(l), len = dist(t.pts[0], t.pts[1]);
    for (const k of [0, 1]) place(t, k);
    if (m) for (let k = 0, n = Math.ceil(len / s); k <= n; k++) { const p = at(t.pts[0], t.pts[1], k / n), q = cellAt(m, p); if (q >= 0) join(place(t, k / n), q); }
    const line = on.get(t)!.sort((p, q) => p.t - q.t);
    for (let k = 1; k < line.length; k++) {
      const [p, q] = [at(t.pts[0], t.pts[1], line[k - 1].t), at(t.pts[0], t.pts[1], line[k].t)], d = dist(p, q);
      if (d < 1e-6) continue;
      links.push([line[k - 1].n, line[k].n, (2 * t.r) / (cu.square(t.mask) * d)]);
      bits.push({ layer: l, w: 2 * t.r, a: p, b: q, u: line[k - 1].n, v: line[k].n });
    }
  }
  // Thermal spokes thinner than the cells: a pad inside an area that no cell reaches gets its four spokes as wires.
  const parts = Array.from({ length: up.length }, (_, k) => k), root = (x: number): number => { while (parts[x] !== x) x = parts[x] = parts[parts[x]]; return x; };
  for (const [p, q] of links) parts[root(find(p))] = root(find(q));
  for (const x of spots) for (const [l, m] of at2) {
    if (!(x.mask & BIT[l])) continue;
    const spokes: [number, number][] = [];
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) for (let d = 0; d < x.r + 3; d += s / 2) {
      const p = { x: x.c.x + dx * d, y: x.c.y + dy * d }, q = cellAt(m, p);
      if (q < 0) continue;
      const n = spot.get(x)!, away = Math.max(s, gap({ pts: [p], r: 0 }, x));
      if (root(find(q)) !== root(find(n)) && fills.some((a) => a.layer === BIT[l] && covers(a.fill, p))) { links.push([n, q, mm(0.5) / (cu.square(BIT[l]) * away)]); spokes.push([n, q]); }
      break;
    }
    for (const [p, q] of spokes) parts[root(find(p))] = root(find(q));
  }
  // Joined places numbered 0…n−1.
  const num = new Map<number, number>(), id = (x: number) => { const r = find(x); return num.get(r) ?? num.set(r, num.size).get(r)!; };
  const done = { pads: new Map([...pads].map(([r, n]) => [r, id(n)])), cells: cells.map((q) => ({ ...q, n: id(q.n) })), bits: bits.map((q) => ({ ...q, u: id(q.u), v: id(q.v) })) };
  const wires = links.map(([p, q, g]) => [id(p), id(q), g] as const), net = new Network(num.size);
  for (const [p, q, g] of wires) net.join(p, q, g);
  const model = { grid, net, last: new Float64Array(num.size), ...done };
  mine.set(node, model);
  return model;
}

/** The voltages in a net's copper (V, against the pad `from`), or null when nothing flows in it. */
function solved(c: Circuit, ref: string, into: Record<string, number>) {
  const cu = copperOf(c), node = cu.node.get(ref);
  if (!node) return null;
  const m = build(c, cu, node), flow = new Float64Array(m.net.n);
  let from = '', most = 0;
  for (const [r, n] of m.pads) { const i = into[r] ?? 0; flow[n] += i; if (Math.abs(i) > most) (most = Math.abs(i)), (from = r); }
  if (!from || most < 1e-9) return null;
  // What leaves elsewhere (rounding) leaves at the pad the voltages are measured from, which is held.
  const zero = m.pads.get(from)!;
  m.net.leak.fill(0);
  m.net.leak[zero] = 1e3;
  flow[zero] -= flow.reduce((a, x) => a + x, 0);
  const x = m.net.solve(flow, m.last, 1e-7);
  return { m, from, v: (n: number) => x[n] - x[zero] };
}

/** The current that flows from place to place in a net's copper areas and tracks (A): what makes the magnetic field. */
export function currents(c: Circuit, ref: string, into: Record<string, number>): { layer: Layer; w: number; a: Pt; b: Pt; i: number }[] {
  const s = solved(c, ref, into);
  if (!s) return [];
  const { m, v } = s, cu = copperOf(c), { nx, ny, s: size } = m.grid, out = m.bits.map((q) => ({ layer: q.layer, w: q.w, a: q.a, b: q.b, i: ((v(q.u) - v(q.v)) * q.w) / (cu.square(BIT[q.layer]) * dist(q.a, q.b)) }));
  const by = new Map<Layer, Float64Array>();
  for (const q of m.cells) (by.get(q.layer) ?? by.set(q.layer, new Float64Array(nx * ny).fill(NaN)).get(q.layer)!)[q.k] = v(q.n);
  // The cells in blocks: the current of each as one piece across it.
  const f = Math.max(1, Math.round(mm(1.2) / size)), wide = f * size;
  for (const [layer, u] of by) for (let j0 = 0; j0 < ny; j0 += f) for (let i0 = 0; i0 < nx; i0 += f) {
    let [x, y] = [0, 0];
    for (let j = j0; j < Math.min(ny, j0 + f); j++) for (let i = i0; i < Math.min(nx, i0 + f); i++) {
      const k = j * nx + i;
      if (Number.isNaN(u[k])) continue;
      if (i + 1 < nx && !Number.isNaN(u[k + 1])) x += (u[k] - u[k + 1]) / cu.square(BIT[layer]);
      if (j + 1 < ny && !Number.isNaN(u[k + nx])) y += (u[k] - u[k + nx]) / cu.square(BIT[layer]);
    }
    // Current times way: as a piece of wire as long as the block.
    const l = Math.hypot(x, y);
    if (!l) continue;
    const p = { x: (i0 + f / 2) * size, y: (j0 + f / 2) * size }, dx = (x / l) * (wide / 2), dy = (y / l) * (wide / 2);
    out.push({ layer, w: wide, a: { x: p.x - dx, y: p.y - dy }, b: { x: p.x + dx, y: p.y + dy }, i: (l * size) / wide });
  }
  return out;
}

/** The voltage lost along a net's copper, or null when it has no copper that carries anything. `ref`: one of its pads. */
export function dropMap(c: Circuit, ref: string, into: Record<string, number>): DropMap | null {
  const s = solved(c, ref, into);
  if (!s) return null;
  const { m, from } = s, v = (n: number) => Math.abs(s.v(n));
  const areas = new Map<Layer, Float64Array>();
  let max = 0;
  for (const q of m.cells) { const a = areas.get(q.layer) ?? areas.set(q.layer, new Float64Array(m.grid.nx * m.grid.ny).fill(NaN)).get(q.layer)!; a[q.k] = v(q.n); max = Math.max(max, a[q.k]); }
  const tracks = m.bits.map((q) => ({ ...q, u: v(q.u), v: v(q.v) }));
  for (const t of tracks) max = Math.max(max, t.u, t.v);
  const pads = [...m.pads].map(([r, n]) => ({ ref: r, v: v(n), i: into[r] ?? 0 })).sort((p, q) => q.v - p.v);
  return { from, grid: m.grid, areas, tracks, pads, max };
}

export type DensityMap = {
  grid: Grid;
  /** A/mm² of the copper's cross-section: cells of the areas by layer (NaN: no copper), pieces of track with their current (A). */
  areas: Map<Layer, Float64Array>; tracks: { layer: Layer; w: number; a: Pt; b: Pt; i: number; j: number }[];
  /** Which way it flows through the areas, one place for each block of cells. */
  ways: { layer: Layer; x: number; y: number; dx: number; dy: number; j: number }[];
  /** The top of the scale: a few cells at the edge of a pad may be above it. */
  max: number;
};
/** How closely the current flows in all copper of the board (A/mm²). */
export function densityMap(c: Circuit, into: Record<string, number>): DensityMap | null {
  const cu = copperOf(c), nodes = new Map<string, string>(), out: DensityMap = { grid: gridOf(c.pcb!, mm(0.25), 25000), areas: new Map(), tracks: [], ways: [], max: 0 };
  for (const ref in into) { const n = cu.node.get(ref); if (n && Math.abs(into[ref]) > 1e-6 && !nodes.has(n)) nodes.set(n, ref); }
  const layers = layersOf(c.pcb!), thick = new Map(layers.map((l) => [l, copperThick(c.pcb!, l)])), cells: number[] = [];
  for (const ref of nodes.values()) {
    const s = solved(c, ref, into);
    if (!s) continue;
    const { m, v } = s, { nx, ny, s: size } = m.grid;
    for (const q of m.bits) {
      const i = ((v(q.u) - v(q.v)) * q.w) / (cu.square(BIT[q.layer]) * dist(q.a, q.b));
      out.tracks.push({ layer: q.layer, w: q.w, a: i < 0 ? q.b : q.a, b: i < 0 ? q.a : q.b, i: Math.abs(i), j: Math.abs(i) / (toMm(q.w) * thick.get(q.layer)!) });
    }
    const by = new Map<Layer, Float64Array>();
    for (const q of m.cells) (by.get(q.layer) ?? by.set(q.layer, new Float64Array(nx * ny).fill(NaN)).get(q.layer)!)[q.k] = v(q.n);
    for (const [layer, u] of by) {
      const j = out.areas.get(layer) ?? out.areas.set(layer, new Float64Array(nx * ny).fill(NaN)).get(layer)!, per = 1 / (cu.square(BIT[layer]) * toMm(size) * thick.get(layer)!), f = Math.max(2, Math.round(mm(2) / size));
      const slope = (k: number, d: number, less: boolean, more: boolean) => { const a = less ? u[k - d] - u[k] : NaN, b = more ? u[k] - u[k + d] : NaN; return Number.isNaN(a) ? (Number.isNaN(b) ? 0 : b) : Number.isNaN(b) ? a : (a + b) / 2; };
      const block = new Map<number, [number, number, number]>();
      for (let k = 0; k < u.length; k++) if (!Number.isNaN(u[k])) {
        const i = k % nx, r = (k - i) / nx, x = slope(k, 1, i > 0, i + 1 < nx) * per, y = slope(k, nx, r > 0, r + 1 < ny) * per, d = Math.hypot(x, y);
        j[k] = Number.isNaN(j[k]) ? d : Math.max(j[k], d);
        cells.push(d);
        const b = Math.floor(r / f) * nx + Math.floor(i / f), sum = block.get(b) ?? block.set(b, [0, 0, 0]).get(b)!;
        (sum[0] += x), (sum[1] += y), sum[2]++;
      }
      for (const [b, [x, y, n]] of block) if (n > (f * f) / 2) { const d = Math.hypot(x, y); if (d) out.ways.push({ layer, x: ((b % nx) + 0.5) * f * size, y: (Math.floor(b / nx) + 0.5) * f * size, dx: x / d, dy: y / d, j: d / n }); }
    }
  }
  if (!out.tracks.length && !cells.length) return null;
  cells.sort((a, b) => a - b);
  out.max = Math.max(cells[Math.floor(cells.length * 0.998)] ?? 0, ...out.tracks.map((t) => t.j));
  out.tracks.sort((a, b) => b.j - a.j);
  return out.max > 0 ? out : null;
}
