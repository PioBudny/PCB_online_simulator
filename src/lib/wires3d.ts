// 3D wire routes: the path of every jumper wire and test lead, over the part bodies in its way and never through
// another wire. Each wire takes one clean shape from a small family (smooth by construction, never edited point by
// point); the wires are laid in one consistent order, each taking the lowest shape that touches nothing laid before.
import * as THREE from 'three';
import { terminal, type Circuit, type End, type Pt } from './circuit';
import type { Body } from './place';

/** Board point (x, y) at height h: three.js has y up. */
/** A wire end in an instrument's jack; the others go into the hole of a pad. */
const jack = (e: End) => !!e.on && !e.pad;
const V = (x: number, y: number, h: number) => new THREE.Vector3(x, h, y);
/** Two wires' axes keep at least this far apart: two insulation radii (0.18) and a little air. */
export const GAP = 0.44;
/** Where the insulation starts above a hole (below it: the bare tip down into the hole). */
const BASE = 0.35;
/** Part bodies off the board (instruments in front of it) are not in the way of wires. */
const BOARD_Y0 = -2;

/** The default top height of a wire `len` pitches long (a low arch). */
const ownHeight = (len: number) => 0.7 + len * 0.07;

/** A jumper wire's shape: straight up out of hole a, over the top at height `top`, straight down into hole b, all
 *  in the upright plane through its two holes, or (`lean`) that plane tilted aside so that the top moves `lean`
 *  pitches sideways (to the left of a→b when positive). Across it is a superellipse: `square` 2 is a round arch,
 *  higher values give the flat top and rounded corners of a jumper bent over a part. */
export class ArchCurve extends THREE.Curve<THREE.Vector3> {
  readonly len: number;
  private legs: number; // share of the curve parameter on each straight bit in the hole
  constructor(
    readonly a: Pt,
    readonly b: Pt,
    readonly top: number,
    readonly square = 2,
    readonly lean = 0,
  ) {
    super();
    this.arcLengthDivisions = 80;
    this.len = Math.hypot(b.x - a.x, b.y - a.y);
    this.legs = 0.55 / (0.55 * 2 + Math.max(this.len, 0.5) + 2 * (top - BASE));
  }
  getPoint(t: number, out = new THREE.Vector3()) {
    const { a, b, len, legs } = this;
    const [ux, uy] = len > 1e-9 ? [(b.x - a.x) / len, (b.y - a.y) / len] : [1, 0];
    // Along the wire (0..len) and up (above BASE), in its own plane.
    let along: number, up: number;
    if (t <= legs) [along, up] = [0, ((t - legs) / legs) * 0.55];
    else if (t >= 1 - legs) [along, up] = [len, ((1 - legs - t) / legs) * 0.55];
    else {
      const phi = ((t - legs) / (1 - 2 * legs)) * Math.PI;
      const [c, s] = [Math.cos(phi), Math.sin(phi)];
      // The superellipse by its angle: a parameter taken to the power 2/square instead would leap up at both ends
      // of a square shape, and the points sampled along the curve would leave out the foot of the wire.
      const r = (Math.abs(c) ** this.square + Math.abs(s) ** this.square) ** (-1 / this.square);
      along = (len / 2) * (1 - r * c);
      up = (this.top - BASE) * r * Math.abs(s);
    }
    // Tilted aside about the line between the holes: the higher a point, the farther.
    const rise = Math.max(0, up);
    const sin = this.lean && this.top > BASE ? Math.max(-0.85, Math.min(0.85, this.lean / (this.top - BASE))) : 0;
    const side = rise * sin;
    const h = BASE + Math.min(0, up) + rise * Math.sqrt(1 - sin * sin);
    return out.copy(V(a.x + ux * along - uy * side, a.y + uy * along + ux * side, h));
  }
}

/** Height a wire from a to b must pass at so that it goes over the part bodies on the board in its way (0: none). */
export function clearance(a: Pt, b: Pt, boxes: Body[]) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  let h = 0;
  // Only the bodies near the wire can be in its way.
  boxes = boxes.filter((q) => q.z1 > 0 && q.y1 > BOARD_Y0 && Math.max(a.x, b.x) > q.x0 - 0.25 && Math.min(a.x, b.x) < q.x1 + 0.25 && Math.max(a.y, b.y) > q.y0 - 0.25 && Math.min(a.y, b.y) < q.y1 + 0.25);
  if (!boxes.length) return 0;
  // Points along the wire, not those right at its ends (where it goes down into the holes).
  for (let d = 0.5; d < len - 0.5; d += 0.1) {
    const [x, y] = [a.x + ((b.x - a.x) * d) / len, a.y + ((b.y - a.y) * d) / len];
    for (const q of boxes)
      if (x > q.x0 - 0.25 && x < q.x1 + 0.25 && y > q.y0 - 0.25 && y < q.y1 + 0.25) h = Math.max(h, q.z1 + 0.35);
  }
  return h;
}

/** Points along a test lead that starts or ends on an instrument terminal: the plug straight out of the jack, then
 *  one smooth arc to the point above its hole and straight down into it (instruments stand as high as the board, so
 *  the arc passes over the board's edge). Between two terminals the cable hangs from plug to plug in a light sag.
 *  Cables from different jacks keep apart a little (a lane picked by the jack's place). `clear` reaches higher
 *  above the hole; `lift` raises the middle of the arc and `shift` moves it aside (to pass over or by other wires). */
export function cableCurve(a: End, b: End, c: Circuit, clear = 0, lift = 0, shift = 0) {
  const [ta, tb] = [a, b].map((e) => (jack(e) ? terminal(c, e.on!) : undefined));
  const side = (e: End, t: ReturnType<typeof terminal>) => {
    if (!t) return { pts: [V(e.x, e.y, -0.2), V(e.x, e.y, BASE)], dir: new THREE.Vector3(0, 1, 0) };
    const [x, y, z] = t.at;
    if (t.up) return { pts: [V(x, y, z), V(x, y, z + 0.9), V(x, y, z + 1.6)], dir: new THREE.Vector3(0, 1, 0) };
    const out = (k: number, dz = 0) => V(x + t.out.x * k, y + t.out.y * k, z + dz);
    return { pts: [out(0), out(0.9), out(1.5, -0.08)], dir: V(t.out.x, t.out.y, -0.15).normalize() };
  };
  const [sa, sb] = [side(a, ta), side(b, tb)];
  const [p, q] = [sa.pts[sa.pts.length - 1], sb.pts[sb.pts.length - 1]];
  const span = p.distanceTo(q);
  const reach = Math.min(span * 0.42, 7);
  const c1 = p.clone().addScaledVector(sa.dir, ta ? reach : Math.min(reach, 3) + clear);
  const c2 = q.clone().addScaledVector(sb.dir, tb ? reach : Math.min(reach, 3) + clear);
  if (ta && tb) (c1.y -= Math.min(2, 0.2 + span * 0.1)), (c2.y -= Math.min(2, 0.2 + span * 0.1));
  const at = (ta ?? tb)!.at;
  const lane = ((((at[0] * 0.37 + at[1] * 0.11) % 1) + 1) % 1 - 0.5) * Math.min(1.2, span / 6);
  const across = new THREE.Vector3(q.z - p.z, 0, p.x - q.x).normalize();
  c1.addScaledVector(across, lane + shift).y += lift;
  c2.addScaledVector(across, lane + shift).y += lift;
  const path = new THREE.CurvePath<THREE.Vector3>();
  const lines = (pts: THREE.Vector3[]) => pts.slice(1).forEach((v, k) => path.add(new THREE.LineCurve3(pts[k], v)));
  lines(sa.pts);
  path.add(new THREE.CubicBezierCurve3(p, c1, c2, q));
  lines([...sb.pts].reverse());
  return path;
}

/** A wire's own path, with nothing else in the way but the parts (`clear`: the height to pass over them at). */
export const curveOf = (a: End, b: End, c: Circuit, clear = 0) =>
  jack(a) || jack(b) ? cableCurve(a, b, c, clear) : new ArchCurve(a, b, Math.max(ownHeight(Math.hypot(b.x - a.x, b.y - a.y)), clear));

/** The shapes a wire may take, the plainest first: its own arch, higher ones, then flatter (a jumper bent over a
 *  part), then tilted aside (past the upright leg of a wire along the same row); a test lead lifted step by step. */
function* shapes(a: End, b: End, c: Circuit, clear: number, aside = false): Generator<THREE.Curve<THREE.Vector3>> {
  if (jack(a) || jack(b)) {
    for (let k = 0; k <= 8; k++) for (const shift of [0, 0.6, -0.6, 1.2, -1.2]) yield cableCurve(a, b, c, clear, k * 0.4, shift);
    return;
  }
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const h0 = Math.max(ownHeight(len), clear);
  const tilted = function* () {
    for (const off of [0.5, 0.75, 1])
      for (let k = 0; k <= 8; k++)
        for (const s of [1, -1]) {
          const h = h0 + k * 0.2;
          yield new ArchCurve(a, b, h + Math.max(0, off - (h - BASE)), 2, s * off);
        }
  };
  // (A wire that must lean aside, its plainest shapes are tilted ones.)
  if (aside) yield* tilted();
  // Higher, and from a little higher on squarer too (so that it stays high over the whole part, not only its middle).
  for (let k = 0; k <= 16; k++) {
    const h = h0 + k * 0.15;
    yield new ArchCurve(a, b, h);
    if (len > 1.5) for (const sq of [3, 4.5, 7]) yield new ArchCurve(a, b, h, sq);
  }
  // Aside: the smallest tilt first, to one side and to the other; never more than about one pitch at the top.
  if (len > 1 && !aside) yield* tilted();
}

/** Wires along the same line (a row or a column of the board) that overlap in part, each with one end within the
 *  other's span: neither can arch over the other, as its end goes down through the other's arch. The shorter of
 *  each such pair leans aside (`true`). */
function asides(ws: Circuit['wires']) {
  const line = ws.map((w) => {
    const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
    return { len, ux: (w.b.x - w.a.x) / (len || 1), uy: (w.b.y - w.a.y) / (len || 1), plain: !jack(w.a) && !jack(w.b) && len >= 1 };
  });
  const out = ws.map(() => false);
  ws.forEach((w, i) =>
    ws.forEach((o, j) => {
      const [p, q] = [line[i], line[j]];
      if (j === i || !p.plain || !q.plain || Math.abs(p.ux * q.uy - p.uy * q.ux) > 0.15) return;
      // The other's ends along this wire's line, and how far off it.
      const at = (e: Pt) => [(e.x - w.a.x) * p.ux + (e.y - w.a.y) * p.uy, Math.abs((e.x - w.a.x) * p.uy - (e.y - w.a.y) * p.ux)];
      const [[s0, d0], [s1, d1]] = [at(o.a), at(o.b)];
      if (d0 > 0.3 || d1 > 0.3) return;
      const inside = (s: number) => s > 0.3 && s < p.len - 0.3;
      const outside = (s: number) => s < -0.3 || s > p.len + 0.3;
      const partial = (inside(s0) && outside(s1)) || (inside(s1) && outside(s0));
      if (partial && (p.len < q.len || (p.len === q.len && i < j))) out[i] = true;
    }),
  );
  return out;
}

type Sampled = { curve: THREE.Curve<THREE.Vector3>; pts: THREE.Vector3[]; skip: boolean[]; leg: boolean[] };

/** Points of a shape about every quarter pitch; `skip`: those right at its ends (down into a hole, or out of a
 *  jack), which cannot move and so do not count as touching; `leg`: those straight above a hole (they may stand
 *  right beside a part body, as a real wire going down next to a chip). */
function sample(curve: THREE.Curve<THREE.Vector3>, a: End, b: End): Sampled {
  const n = Math.max(12, Math.round(curve.getLength() * 4));
  const pts = curve.getSpacedPoints(n);
  const above = (v: THREE.Vector3, e: End) => !jack(e) && Math.hypot(v.x - e.x, v.z - e.y) < 0.3;
  const near = (v: THREE.Vector3, e: End) => above(v, e) && v.y < 1.0;
  const plug = (k: number) => (jack(a) && k <= 6) || (jack(b) && k >= n - 6);
  const skip = pts.map((v, k) => v.y < 0.3 || near(v, a) || near(v, b) || plug(k));
  return { curve, pts, skip, leg: pts.map((v) => above(v, a) || above(v, b)) };
}

/** The points of a wire's insulation: its curve without the bare tips down in the holes (`n`: pieces of the whole).
 *  At a hole end it starts exactly at BASE, not at whichever sampled point comes next. */
export function insulation(curve: THREE.Curve<THREE.Vector3>, a: End, b: End, n: number) {
  const trim = (pts: THREE.Vector3[]) => {
    const k = pts.findIndex((p) => p.y > BASE);
    const foot = pts[k - 1].clone().lerp(pts[k], (BASE - pts[k - 1].y) / (pts[k].y - pts[k - 1].y));
    // (A point right next to the foot would only kink the tube.)
    return [foot, ...pts.slice(foot.distanceTo(pts[k]) < 0.05 ? k + 1 : k)];
  };
  let pts = curve.getSpacedPoints(n);
  if (!jack(a)) pts = trim(pts);
  if (!jack(b)) pts = trim(pts.reverse()).reverse();
  return pts;
}

/** The path of every wire of the circuit (`clears`: the height each must pass over parts at, see `clearance`;
 *  `boxes`: the part bodies, each shape is checked against). `raw`: its own path; `curves`: the one it takes. */
export function wirePaths(c: Circuit, clears: number[], boxes: Body[] = []) {
  const ws = c.wires;
  const raw = ws.map((w, i) => curveOf(w.a, w.b, c, clears[i]));
  const plan = raw.map((cv, i) => sample(cv, ws[i].a, ws[i].b));
  const len = ws.map((w) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) + (jack(w.a) || jack(w.b) ? 100 : 0));
  const key = ws.map((w) => [w.a.x, w.a.y, w.b.x, w.b.y].map((v) => v.toFixed(2)).join(',') + (w.a.on ?? '') + (w.b.on ?? ''));
  const less = (i: number, j: number) => len[i] - len[j] || (key[i] < key[j] ? -1 : key[i] > key[j] ? 1 : i - j);

  // Points of the wires' own paths in cells of the board plan.
  const CELL = 0.5;
  const cellOf = (v: THREE.Vector3) => `${Math.floor(v.x / CELL)},${Math.floor(v.z / CELL)}`;
  const flat = new Map<string, [number, number][]>();
  plan.forEach((s, i) => s.pts.forEach((v, k) => v.y > 0.3 && (flat.get(cellOf(v)) ?? flat.set(cellOf(v), []).get(cellOf(v))!).push([i, k])));
  // Which of two wires that meet in plan goes under: the one that meets the other nearer its own hole (it is on its
  // way down there and cannot rise), else the one that comes lower where they meet, else the shorter (long wires
  // arch over short ones).
  const toHole = (i: number, v: THREE.Vector3) => {
    const { a, b } = ws[i];
    return Math.min(jack(a) ? Infinity : Math.hypot(v.x - a.x, v.z - a.y), jack(b) ? Infinity : Math.hypot(v.x - b.x, v.z - b.y));
  };
  const meet = new Map<string, number[]>(); // pair → for each: the nearest it comes to its hole, its lowest point
  for (const [cell, list] of flat) {
    const [cx, cz] = cell.split(',').map(Number);
    for (const [i, k] of list)
      for (let dx = -1; dx <= 1; dx++)
        for (let dz = -1; dz <= 1; dz++)
          for (const [j, m] of flat.get(`${cx + dx},${cz + dz}`) ?? []) {
            if (j <= i) continue;
            const [p, q] = [plan[i].pts[k], plan[j].pts[m]];
            if (Math.hypot(p.x - q.x, p.z - q.z) >= GAP) continue;
            const o = meet.get(`${i},${j}`) ?? [Infinity, Infinity, Infinity, Infinity];
            meet.set(`${i},${j}`, [Math.min(o[0], toHole(i, p)), Math.min(o[1], p.y), Math.min(o[2], toHole(j, q)), Math.min(o[3], q.y)]);
          }
  }
  const under = ws.map(() => new Set<number>()); // wire → the wires that go under it
  for (const [pair, [ei, hi, ej, hj]] of meet) {
    const [i, j] = pair.split(',').map(Number);
    const lo = Math.min(ei, ej) < 2 && Math.abs(ei - ej) > 0.3 ? (ei < ej ? i : j) : Math.abs(hi - hj) > 0.1 ? (hi < hj ? i : j) : less(i, j) < 0 ? i : j;
    under[lo === i ? j : i].add(lo);
  }
  // Laid in that order (a circle of wires each over the next is broken at the shortest).
  const order: number[] = [];
  const placed = new Set<number>();
  const left = ws.map((_, i) => i).sort(less);
  while (left.length) {
    const r = left.findIndex((i) => [...under[i]].every((j) => placed.has(j)));
    const [next] = left.splice(r < 0 ? 0 : r, 1);
    order.push(next);
    placed.add(next);
  }

  // Points of the wires laid so far, in cells, to find the close ones fast.
  const grid = new Map<string, [number, THREE.Vector3][]>();
  const lay = (i: number, s: Sampled) => s.pts.forEach((v) => v.y > 0.3 && (grid.get(cellOf(v)) ?? grid.set(cellOf(v), []).get(cellOf(v))!).push([i, v]));
  const onBoard = boxes.filter((q) => q.z1 > 0 && q.y1 > BOARD_Y0);
  // How many points of a shape touch a wire laid before or a part body (stops counting past `most`).
  const near = ws.map((w) => {
    if (jack(w.a) || jack(w.b)) return onBoard;
    const [x0, x1, y0, y1] = [Math.min(w.a.x, w.b.x) - 1.5, Math.max(w.a.x, w.b.x) + 1.5, Math.min(w.a.y, w.b.y) - 1.5, Math.max(w.a.y, w.b.y) + 1.5];
    return onBoard.filter((q) => q.x1 > x0 && q.x0 < x1 && q.y1 > y0 && q.y0 < y1);
  });
  const touches = (i: number, s: Sampled, most: number) => {
    let n = 0;
    for (let k = 0; k < s.pts.length && n <= most; k++) {
      if (s.skip[k]) continue;
      const v = s.pts[k];
      let hit = false;
      if (!s.leg[k])
        for (const q of near[i])
        if (v.x > q.x0 - 0.25 && v.x < q.x1 + 0.25 && v.z > q.y0 - 0.25 && v.z < q.y1 + 0.25 && v.y < q.z1 + 0.35 && v.y > q.z0 - 0.3) hit = true;
      const [cx, cz] = [Math.floor(v.x / CELL), Math.floor(v.z / CELL)];
      for (let dx = -1; dx <= 1 && !hit; dx++)
        for (let dz = -1; dz <= 1 && !hit; dz++)
          for (const [j, q] of grid.get(`${cx + dx},${cz + dz}`) ?? []) if (j !== i && v.distanceTo(q) < GAP - 0.02) hit = true;
      if (hit) n++;
    }
    return n;
  };
  const curves: THREE.Curve<THREE.Vector3>[] = raw.slice();
  const aside = asides(ws);
  for (const i of order) {
    const { a, b } = ws[i];
    let best: Sampled = plan[i];
    let fewest = aside[i] ? Infinity : touches(i, best, Infinity);
    if (fewest > 0)
      for (const cv of shapes(a, b, c, clears[i], aside[i])) {
        const s = sample(cv, a, b);
        const n = touches(i, s, fewest - 1);
        if (n < fewest) [best, fewest] = [s, n];
        if (!n) break;
      }
    curves[i] = best.curve;
    lay(i, best);
  }
  return { raw, curves };
}
