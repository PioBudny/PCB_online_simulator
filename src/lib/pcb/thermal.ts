// How warm the board gets: the heat of the parts and of the tracks spreads through the board and its copper and goes off
// into still air from both sides. Steady state, worked out on a grid; an estimate, as the cases and the air are simplified.
import type { Circuit } from '../circuit';
import { partPower } from '../overlays';
import { area } from '../place';
import type { Result } from '../simulate';
import { copperOf, padShape } from './copper';
import { edgeOf } from './edge';
import { footprintOf, offBoard } from './footprints';
import { outline } from './geom';
import { cover, gridOf, Network, ringsOf, type Grid } from './raster';
import { copperThick, materialOf, stackOf } from './stack';
import { BIT, layersOf, toMm } from './types';

/** Heat conductivity of copper (W per m and K; that of the insulation is in stack.ts); still air with radiation takes this much
 *  from each m² of surface and K. */
const COPPER = 390, AIR = 10;
/** From a part into the board: through a soldered mm² of a pad, through a wire leg in its hole (W/K). */
const PAD = 0.015, LEG = 0.012;

export type HeatMap = { grid: Grid; /** °C of each cell, NaN beside the board. */ t: Float64Array; parts: { id: string; t: number; w: number }[]; max: number; at: { x: number; y: number } };

/** What gives off heat (W): parts by their ids, tracks by theirs. */
export type Sources = { parts: Record<string, number>; tracks: Record<string, number> };
export function sourcesOf(c: Circuit, r: Result): Sources {
  const out: Sources = { parts: {}, tracks: {} };
  for (const p of c.parts) if (!offBoard(p.type)) { const w = partPower(r, p); if (w > 1e-6) out.parts[p.id] = w; }
  for (const id in r.trackI) { const w = Math.abs(r.trackI[id] * (r.trackV[id] ?? 0)); if (w > 1e-6) out.tracks[id] = w; }
  return out;
}
/** Sources that follow the circuit slowly, as heat does: a blinking light warms by its mean power. */
export function smooth(old: Sources | null, now: Sources, k: number): Sources {
  if (!old) return now;
  const mix = (a: Record<string, number>, b: Record<string, number>) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((id) => [id, (a[id] ?? 0) * (1 - k) + (b[id] ?? 0) * k]).filter(([, w]) => (w as number) > 1e-6));
  return { parts: mix(old.parts, now.parts), tracks: mix(old.tracks, now.tracks) };
}

type Model = { grid: Grid; net: Network; cells: Int32Array; parts: Map<string, number>; tracks: Map<string, number[]>; last: Float64Array };
const models = new WeakMap<object, Model>();

function build(c: Circuit): Model {
  const b = c.pcb!, cu = copperOf(c), known = models.get(cu);
  if (known) return known;
  const grid = gridOf(b, 0.2, 12000), { s, nx, ny } = grid, N = nx * ny, stack = stackOf(b), edge = edgeOf(b), m = toMm(s) / 1000;
  // The cells of the board, and how much copper each one has (the sum of its layers, in metres of thickness).
  const on = new Uint8Array(N), cut = edge.cuts, metal = new Float64Array(N);
  if (edge.plain) on.fill(1);
  else { cover(grid, [edge.ring], (k) => (on[k] = 1)); for (const r of cut) cover(grid, [r], (k) => (on[k] = 0)); }
  for (const l of layersOf(b)) {
    const thick = copperThick(b, l) / 1000;
    // Finer than the cells: a cell half covered conducts half.
    const f: Grid = { s: s / 3, nx: nx * 3, ny: ny * 3 }, fine = new Uint8Array(f.nx * f.ny);
    for (const x of cu.items) if (x.mask & BIT[l]) cover(f, [outline(x, 0, 12)], (k) => (fine[k] = 1));
    for (const a of cu.areas) if (a.layer === BIT[l]) cover(f, ringsOf(a.fill), (k) => (fine[k] = 1));
    for (let j = 0; j < f.ny; j++) for (let i = 0; i < f.nx; i++) if (fine[j * f.nx + i]) metal[Math.floor(j / 3) * nx + Math.floor(i / 3)] += thick / 9;
  }
  const cells = new Int32Array(N).fill(-1);
  let n = 0;
  for (let k = 0; k < N; k++) if (on[k]) cells[k] = n++;
  const board = c.parts.filter((p) => !offBoard(p.type)), parts = new Map(board.map((p, k) => [p.id, n + k]));
  const net = new Network(n + board.length), along = stack.gaps.reduce((a, q) => a + (materialOf(q).k * q.h) / 1000, 0);
  const g = (k: number) => along + COPPER * metal[k];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    if (cells[k] < 0) continue;
    if (i + 1 < nx && cells[k + 1] >= 0) net.join(cells[k], cells[k + 1], 2 / (1 / g(k) + 1 / g(k + 1)));
    if (j + 1 < ny && cells[k + nx] >= 0) net.join(cells[k], cells[k + nx], 2 / (1 / g(k) + 1 / g(k + nx)));
    net.leak[cells[k]] = 2 * AIR * m * m;
  }
  for (const p of board) {
    const id = parts.get(p.id)!, box = area(p), [w, h] = [toMm(box.x1 - box.x0) / 1000, toMm(box.y1 - box.y0) / 1000];
    // The air takes heat from its top and sides.
    net.leak[id] = AIR * (w * h + 2 * (w + h) * Math.min(0.012, Math.min(w, h) * 0.5));
    const pads = footprintOf(p).pads;
    for (const pad of pads) {
      const shape = padShape(p, pad), under: number[] = [];
      cover(grid, [outline(shape, 0, 12)], (k) => cells[k] >= 0 && under.push(cells[k]));
      const mid = shape.pts.reduce((a, q) => ({ x: a.x + q.x / shape.pts.length, y: a.y + q.y / shape.pts.length }), { x: 0, y: 0 });
      if (!under.length) { const k = Math.floor(mid.y / s) * nx + Math.floor(mid.x / s); if (cells[k] >= 0) under.push(cells[k]); }
      const G = pad.drill ? LEG : PAD * toMm(pad.w) * toMm(pad.h);
      for (const k of under) net.join(id, k, G / under.length);
    }
  }
  const tracks = new Map<string, number[]>();
  for (const t of b.tracks) {
    const steps = Math.max(1, Math.ceil(Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y) / s)), l: number[] = [];
    for (let k = 0; k < steps; k++) {
      const f = (k + 0.5) / steps, q = Math.floor((t.a.y + (t.b.y - t.a.y) * f) / s) * nx + Math.floor((t.a.x + (t.b.x - t.a.x) * f) / s);
      if (cells[q] >= 0) l.push(cells[q]);
    }
    tracks.set(t.id, l);
  }
  const model = { grid, net, cells, parts, tracks, last: new Float64Array(n + board.length) };
  models.set(cu, model);
  return model;
}

/** The temperatures for what gives off heat, in air of `ambient` °C. */
export function heatMap(c: Circuit, src: Sources, ambient = 25): HeatMap {
  const m = build(c), into = new Float64Array(m.net.n);
  for (const [id, w] of Object.entries(src.parts)) if (m.parts.has(id)) into[m.parts.get(id)!] += w;
  for (const [id, w] of Object.entries(src.tracks)) { const l = m.tracks.get(id); if (l?.length) for (const k of l) into[k] += w / l.length; }
  const x = m.net.solve(into, m.last, 1e-5), t = new Float64Array(m.cells.length);
  let max = ambient, at = { x: 0, y: 0 };
  for (let k = 0; k < t.length; k++) {
    t[k] = m.cells[k] < 0 ? NaN : ambient + x[m.cells[k]];
    if (t[k] > max) (max = t[k]), (at = { x: ((k % m.grid.nx) + 0.5) * m.grid.s, y: (Math.floor(k / m.grid.nx) + 0.5) * m.grid.s });
  }
  const parts = [...m.parts].map(([id, k]) => ({ id, t: ambient + x[k], w: src.parts[id] ?? 0 })).sort((p, q) => q.t - p.t);
  return { grid: m.grid, t, parts, max, at };
}
