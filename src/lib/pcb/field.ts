// The field round the board, in a plane at some height over the side one looks at. Magnetic: what the currents in tracks and
// copper areas make (Biot–Savart). Electric: from the voltages of all copper, on a coarse grid of the board and the air round
// it. Both hold for slow changes (the board is far smaller than a wave): near fields to see and compare, not an EMC test.
// Coils, transformers and cables are not in it.
import type { Circuit, Pt } from '../circuit';
import type { Result } from '../simulate';
import { copperOf, covers, trackFlows, type Copper } from './copper';
import { currents, padFlows } from './drop';
import { at, dist, outline } from './geom';
import { depths, stackOf } from './stack';
import { cover, gridOf, ringsOf, type Grid } from './raster';
import { BIT, LAYERS, isInner, layersOf, mm, toMm, type Layer } from './types';

/** `x`, `y`: along the board (y down), `z`: out of its top; µT or V/m, for each cell of the grid. */
export type Field = { grid: Grid; x: Float32Array; y: Float32Array; z: Float32Array; max: number };
/** `height`: over the copper of the side looked at (mm); `below`: that is the bottom side. */
export type View = { height: number; below: boolean };
/** A straight piece of current (A) in the copper; `mirror`: depth of the copper area its return current flows in. */
export type Piece = { a: Pt; b: Pt; w: number; depth: number; i: number; mirror?: number };

const cells = (c: Circuit) => gridOf(c.pcb!, mm(0.4), 3200);
const longest = (x: Float32Array, y: Float32Array, z: Float32Array) => { let m = 0; for (let k = 0; k < x.length; k++) m = Math.max(m, Math.hypot(x[k], y[k], z[k])); return m; };

/** The magnetic field of pieces of current. */
export function magneticOf(grid: Grid, pieces: Piece[], z: number): Field {
  const n = grid.nx * grid.ny, X = new Float32Array(n), Y = new Float32Array(n), Z = new Float32Array(n), s = toMm(grid.s);
  const most = pieces.reduce((m, p) => Math.max(m, Math.abs(p.i)), 0), lines: number[][] = [];
  for (const p of pieces) {
    if (Math.abs(p.i) < most * 1e-3) continue;
    const [ax, ay, bx, by] = [toMm(p.a.x), -toMm(p.a.y), toMm(p.b.x), -toMm(p.b.y)], l = Math.hypot(bx - ax, by - ay), w = toMm(p.w);
    if (l < 1e-6) continue;
    const add = (depth: number, i: number) => {
      // A wide piece is several thin ones side by side: only near to it that makes a difference.
      const far = Math.abs(z + depth), m = Math.min(6, Math.max(1, Math.ceil(w / Math.max(far, 0.2))));
      for (let q = 0; q < m; q++) { const o = (w * ((q + 0.5) / m - 0.5)) / l, [ox, oy] = [-(by - ay) * o, (bx - ax) * o]; lines.push([ax + ox, ay + oy, bx + ox, by + oy, -depth, (100 * i) / m]); }
    };
    add(p.depth, p.i);
    if (p.mirror !== undefined) add(2 * p.mirror - p.depth, -p.i);
  }
  for (const [ax, ay, bx, by, d, i] of lines) {
    const h = z - d, dx = bx - ax, dy = by - ay;
    for (let j = 0, k = 0; j < grid.ny; j++) {
      const py = -(j + 0.5) * s, y1 = py - ay, y2 = py - by;
      for (let e = 0; e < grid.nx; e++, k++) {
        const px = (e + 0.5) * s, x1 = px - ax, x2 = px - bx, r1 = Math.sqrt(x1 * x1 + y1 * y1 + h * h), r2 = Math.sqrt(x2 * x2 + y2 * y2 + h * h);
        const g = (i * (r1 + r2)) / (r1 * r2 * (r1 * r2 + x1 * x2 + y1 * y2 + h * h));
        X[k] += g * dy * h;
        Y[k] += g * dx * h; // The board's y goes down: the sign turns.
        Z[k] += g * (dx * y1 - dy * x1);
      }
    }
  }
  return { grid, x: X, y: Y, z: Z, max: longest(X, Y, Z) };
}

/** The track pieces cut where copper areas under them begin and end: where the return current of a fast signal flows, and
 *  whether an area lies between the piece and the one who looks. */
type Cut = { from: number; a: Pt; b: Pt; mirror?: number; hidden: boolean };
const cuts = new WeakMap<Copper, Map<boolean, Cut[]>>();
function returns(c: Circuit, cu: Copper, flows: { mask: number; a: Pt; b: Pt; track: string }[], below: boolean): Cut[] {
  const mine = cuts.get(cu) ?? cuts.set(cu, new Map()).get(cu)!, known = mine.get(below);
  if (known) return known;
  const b = c.pcb!, all = layersOf(b), deep = depths(b), out: Cut[] = [];
  flows.forEach((f, from) => {
    const l = all.findIndex((q) => BIT[q] === f.mask), own = cu.node.get(f.track), n = Math.max(1, Math.ceil(dist(f.a, f.b) / mm(0.8)));
    const has = (k: number, p: Pt) => cu.areas.some((a) => a.layer === BIT[all[k]] && a.node !== own && covers(a.fill, p));
    let last: Cut | undefined;
    for (let k = 0; k < n; k++) {
      const p = at(f.a, f.b, (k + 0.5) / n), [front, back] = below ? [1, -1] : [-1, 1], seen = (dir: number) => { for (let q = l + dir; q >= 0 && q < all.length; q += dir) if (has(q, p)) return q; return -1; };
      const hidden = seen(front) >= 0, q = seen(back), mirror = q >= 0 ? deep[all[q]] : undefined;
      if (last && last.hidden === hidden && last.mirror === mirror) last.b = at(f.a, f.b, (k + 1) / n);
      else out.push((last = { from, a: at(f.a, f.b, k / n), b: at(f.a, f.b, (k + 1) / n), mirror, hidden }));
    }
  });
  mine.set(below, out);
  return out;
}

/** What flows where. `fast`: as if every current changed fast: it returns in the copper area right under its track; else
 *  it spreads in the copper as a steady current does. */
export function piecesOf(c: Circuit, r: Result, o: { fast: boolean; below: boolean }): Piece[] {
  const cu = copperOf(c), into = padFlows(c, r), deep = depths(c.pcb!), flows = trackFlows(cu, into), depth = (mask: number) => deep[LAYERS.find((l) => BIT[l] === mask)!] ?? 0;
  if (o.fast) return returns(c, cu, flows, o.below).filter((k) => !k.hidden && flows[k.from].i).map((k) => ({ a: k.a, b: k.b, w: flows[k.from].w, depth: depth(flows[k.from].mask), i: flows[k.from].i, mirror: k.mirror }));
  const spread = new Set(cu.areas.map((a) => a.node)), out: Piece[] = flows.filter((f) => f.i && !spread.has(cu.node.get(f.track)!)).map((f) => ({ a: f.a, b: f.b, w: f.w, depth: depth(f.mask), i: f.i }));
  for (const node of spread) {
    const pad = cu.members.get(node)?.find((x) => x.kind === 'pad' && Math.abs(into[x.ref] ?? 0) > 1e-9);
    if (pad) for (const q of currents(c, pad.ref, into)) if (Math.abs(q.i) > 1e-9) out.push({ a: q.a, b: q.b, w: q.w, depth: deep[q.layer] ?? 0, i: q.i });
  }
  return out;
}
/** The height of the plane over the top copper (mm; negative: under the board). */
const level = (c: Circuit, v: View) => (v.below ? -(bottom(c) + v.height) : v.height);
const bottom = (c: Circuit) => depths(c.pcb!).B!;
/** The plane that is looked at: its cells and its height over the top copper (mm). */
export const planeOf = (c: Circuit, v: View) => ({ grid: cells(c), z: level(c, v) });

// ---- electric ----

const AIR = [0.3, 1, 2.5, 6, 14, 30], RIM = 5;
type Space3 = {
  /** Cells of the board with a rim of air; the levels, from the highest down (mm over the top copper). */
  grid: Grid; nx: number; ny: number; z: number[];
  /** What each cell is held at: 1 + the number of its copper, 0 where there is none. */
  held: Int16Array; nodes: string[];
  /** Conductances to the next cell to the right, down the board and one level down; one over their sum round a cell. */
  gx: Float32Array; gy: Float32Array; gz: Float32Array; inv: Float32Array;
  /** The voltages of the last result. */
  u: Float32Array;
};
const spaces = new WeakMap<Copper, Space3>();
function space(c: Circuit, cu: Copper): Space3 {
  const known = spaces.get(cu);
  if (known) return known;
  const b = c.pcb!, grid = cells(c), s = toMm(grid.s), nx = grid.nx + 2 * RIM, ny = grid.ny + 2 * RIM, deep = depths(b), T = bottom(c), copper = layersOf(b);
  const at0: [number, Layer | null][] = [...AIR].reverse().map((z): [number, null] => [z, null]);
  const inside: [number, Layer | null][] = [[0, copper.includes('F') ? 'F' : null], ...copper.filter(isInner).map((l): [number, Layer] => [-(deep[l] ?? T / 2), l]), [-T, 'B']];
  for (const [k, l] of inside.entries()) {
    // The middle of the board between two layers far apart.
    if (k && inside[k - 1][0] - l[0] > 0.8) at0.push([(inside[k - 1][0] + l[0]) / 2, null]);
    at0.push(l);
  }
  for (const h of AIR) at0.push([-T - h, null]);
  const z = at0.map(([h]) => h), size = nx * ny, held = new Int16Array(size * z.length), nodes: string[] = [], number = new Map<string, number>();
  at0.forEach(([, layer], k) => {
    if (!layer) return;
    const hold = (cell: number, node: string) => { const n = number.get(node) ?? (nodes.push(node), number.set(node, nodes.length - 1), nodes.length - 1); held[k * size + (Math.floor(cell / grid.nx) + RIM) * nx + (cell % grid.nx) + RIM] = 1 + n; };
    for (const a of cu.areas) if (a.layer === BIT[layer]) cover(grid, ringsOf(a.fill), (q) => hold(q, a.node));
    // Tracks and pads are thinner than a cell: they hold every cell they touch the middle of.
    const cell = (p: Pt) => { const i = Math.floor(p.x / grid.s), j = Math.floor(p.y / grid.s); return i < 0 || j < 0 || i >= grid.nx || j >= grid.ny ? -1 : j * grid.nx + i; };
    for (const x of cu.items) {
      if (!(x.mask & BIT[layer]) || x.kind === 'text') continue;
      const node = cu.node.get(x.ref)!, put = (p: Pt) => { const q = cell(p); if (q >= 0) hold(q, node); };
      if (x.kind === 'track') for (let q = 0, n = Math.ceil((2 * dist(x.pts[0], x.pts[1])) / grid.s); q <= n; q++) put(at(x.pts[0], x.pts[1], q / Math.max(1, n)));
      put(x.c);
      cover(grid, [outline(x, 0, 12)], (q) => hold(q, node));
    }
  });
  const all = held.length, gx = new Float32Array(all), gy = new Float32Array(all), gz = new Float32Array(all), inv = new Float32Array(all);
  // The permittivity at a height: that of the insulation there, 1 in the air.
  const { gaps } = stackOf(b), er = (h: number) => { let top = 0; for (const g of gaps) { if (h < top && h > top - g.h) return g.er; top -= g.h; } return 1; };
  for (let k = 0; k < z.length; k++) {
    // Along a level: half of what lies over it and half of what lies under.
    const up = k ? z[k - 1] - z[k] : 0, down = k + 1 < z.length ? z[k] - z[k + 1] : 0, over = er(z[k] + up / 2), under = er(z[k] - down / 2);
    const onBoard = (i: number, j: number) => i >= RIM && j >= RIM && i < nx - RIM && j < ny - RIM;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const p = k * size + j * nx + i, d = onBoard(i, j), g = (up * (d ? over : 1) + down * (d ? under : 1)) / 2;
      if (i + 1 < nx) gx[p] = g;
      if (j + 1 < ny) gy[p] = g;
      if (down) gz[p] = ((d ? under : 1) * s * s) / down;
    }
  }
  for (let p = 0; p < all; p++) inv[p] = 1 / (gx[p] + gy[p] + gz[p] + (p % nx ? gx[p - 1] : 0) + (p % size >= nx ? gy[p - nx] : 0) + (p >= size ? gz[p - size] : 0));
  const made = { grid, nx, ny, z, held, nodes, gx, gy, gz, inv, u: new Float32Array(all) };
  spaces.set(cu, made);
  return made;
}

/** Voltages everywhere, from those of the copper: successive over-relaxation, on from the last result. */
function solve({ nx, ny, held, gx, gy, gz, inv, u }: Space3, volts: number[]) {
  const all = u.length, size = nx * ny, lo = Math.min(...volts), hi = Math.max(...volts), over = 1.75;
  if (!volts.length || hi - lo < 1e-9) return void u.fill(volts.length ? lo : 0);
  // The first time: from the middle voltage.
  if (u.every((x) => !x)) u.fill((lo + hi) / 2);
  for (let p = 0; p < all; p++) if (held[p]) u[p] = volts[held[p] - 1];
  for (let n = 0; n < 150; n++) {
    let most = 0;
    for (let p = 0; p < all; p++) {
      if (held[p]) continue;
      // Conductances out of the grid are 0.
      let q = gx[p] * u[p + 1 < all ? p + 1 : p] + gy[p] * u[p + nx < all ? p + nx : p] + gz[p] * u[p + size < all ? p + size : p];
      if (p > 0) q += gx[p - 1] * u[p - 1];
      if (p >= nx) q += gy[p - nx] * u[p - nx];
      if (p >= size) q += gz[p - size] * u[p - size];
      const d = q * inv[p] - u[p];
      u[p] += over * d;
      if (d > most) most = d; else if (-d > most) most = -d;
    }
    // What still changes then is far out in the air.
    if (most < (hi - lo) * 5e-4) break;
  }
}

/** The electric field between copper of different voltages. */
export function electric(c: Circuit, r: Result, v: View): Field {
  const m = space(c, copperOf(c)), { grid, nx, z, u } = m, volts = m.nodes.map((n) => r.v[n] ?? 0), n = grid.nx * grid.ny, size = nx * m.ny;
  solve(m, volts);
  const h = level(c, v), X = new Float32Array(n), Y = new Float32Array(n), Z = new Float32Array(n), s = toMm(grid.s);
  let k = 0;
  while (k + 2 < z.length && z[k + 1] > h) k++;
  const f = (z[k] - h) / (z[k] - z[k + 1]), mid = (q: number) => u[k * size + q] * (1 - f) + u[(k + 1) * size + q] * f;
  for (let j = 0, q = 0; j < grid.ny; j++) for (let i = 0; i < grid.nx; i++, q++) {
    const p = (j + RIM) * nx + i + RIM;
    X[q] = ((mid(p - 1) - mid(p + 1)) / (2 * s)) * 1e3;
    Y[q] = ((mid(p - nx) - mid(p + nx)) / (2 * s)) * 1e3;
    Z[q] = ((u[(k + 1) * size + p] - u[k * size + p]) / (z[k] - z[k + 1])) * 1e3;
  }
  return { grid, x: X, y: Y, z: Z, max: longest(X, Y, Z) };
}

// ---- lines ----

/** How far apart lines are drawn on a board (pitches). */
export const spacing = (g: Grid) => Math.max(mm(1.2), Math.sqrt(g.nx * g.ny) * g.s / 28);
/** Field lines along the plane, about evenly spaced (`apart`, pitches), each the way the field points; the strong places
 *  first. Where there is next to no field there are none. */
export function fieldLines(f: Field, apart: number): Pt[][] {
  const { nx, ny, s } = f.grid, W = nx * s, H = ny * s, size = (k: number) => Math.hypot(f.x[k], f.y[k]);
  let top = 0;
  for (let k = 0; k < f.x.length; k++) top = Math.max(top, size(k));
  if (!(top > 0)) return [];
  const least = top * 0.004, step = Math.min(apart, s) * 0.5, out: Pt[][] = [];
  /** The field's direction at a point, or null where it is too weak. */
  const way = (p: Pt): Pt | null => {
    const u = Math.min(nx - 1.001, Math.max(0, p.x / s - 0.5)), v = Math.min(ny - 1.001, Math.max(0, p.y / s - 0.5)), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * nx + i, i1 = nx > 1 ? 1 : 0, j1 = ny > 1 ? nx : 0;
    const mix = (g: Float32Array) => (g[k] * (1 - a) + g[k + i1] * a) * (1 - b) + (g[k + j1] * (1 - a) + g[k + j1 + i1] * a) * b, x = mix(f.x), y = mix(f.y), l = Math.hypot(x, y);
    return l > least ? { x: x / l, y: y / l } : null;
  };
  // The points of the lines drawn so far, by squares as wide as the distance.
  const gx = Math.ceil(W / apart) + 1, near = new Map<number, Pt[]>(), key = (p: Pt) => Math.floor(p.y / apart) * gx + Math.floor(p.x / apart);
  const free = (p: Pt, d: number) => { const k = key(p); for (const o of [-gx - 1, -gx, -gx + 1, -1, 0, 1, gx - 1, gx, gx + 1]) for (const q of near.get(k + o) ?? []) if (dist(p, q) < d) return false; return true; };
  const run = (from: Pt, dir: number, start: Pt[]): { pts: Pt[]; closed: boolean } => {
    const pts: Pt[] = [], mine = new Map<number, { q: Pt; n: number }[]>(), note = (q: Pt, n: number) => { const k = key(q); (mine.get(k) ?? mine.set(k, []).get(k)!).push({ q, n }); };
    for (const q of start) note(q, -99);
    let p = from;
    for (let n = 0; n < 1500; n++) {
      const a = way(p);
      if (!a) break;
      const m = way({ x: p.x + (dir * a.x * step) / 2, y: p.y + (dir * a.y * step) / 2 });
      if (!m) break;
      p = { x: p.x + dir * m.x * step, y: p.y + dir * m.y * step };
      if (p.x < 0 || p.y < 0 || p.x > W || p.y > H || !free(p, apart * 0.5)) break;
      pts.push(p);
      if (n > 8 && dist(p, from) < step) return { pts, closed: true };
      // Round and round towards a point: enough.
      if (mine.get(key(p))?.some((o) => n - o.n > 12 && dist(p, o.q) < step * 0.8)) break;
      note(p, n);
    }
    return { pts, closed: false };
  };
  const seeds: { p: Pt; v: number }[] = [];
  for (let y = apart / 2; y < H; y += apart / 2) for (let x = apart / 2; x < W; x += apart / 2) seeds.push({ p: { x, y }, v: size(Math.min(ny - 1, Math.floor(y / s)) * nx + Math.min(nx - 1, Math.floor(x / s))) });
  for (const { p } of seeds.sort((a, b) => b.v - a.v)) {
    if (!way(p) || !free(p, apart * 0.95)) continue;
    const on = run(p, 1, []), back = on.closed ? { pts: [] } : run(p, -1, on.pts), line = [...back.pts.reverse(), p, ...on.pts];
    if (line.length * step < apart * 0.8) continue;
    for (const q of line) { const k = key(q); (near.get(k) ?? near.set(k, []).get(k)!).push(q); }
    out.push(line);
  }
  return out;
}
