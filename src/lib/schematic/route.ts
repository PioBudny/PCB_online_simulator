// Draws schematic wires: every group of pins joined by wires becomes a tree of horizontal and vertical lines on the
// grid. Each pin in turn is connected to the nearest point of its tree by a shortest path (Dijkstra) that avoids
// symbol bodies, other pins and other nets' lines (it may cross them at a right angle, never run along them or end
// on them) and pays for every bend, so the lines stay straight and tidy.
import { tr } from '../i18n';
import { nameOf } from '../parts/names';
import type { Circuit } from '../circuit';
import { PART } from '../parts';
import { Joint } from './netlist';
import { powerSym, dirWorld, extent, symbolOf, toWorld, boxWorld, type Box, type Sym } from './symbols';
import type { Place, Schematic } from './types';

export type Pt = { x: number; y: number };
/** One drawn branch: the path from `pin` to the tree (corner points), `air` if no path was found (straight line). */
export type Branch = { pin: string; pts: Pt[]; air?: boolean };
export type Group = { pins: string[]; branches: Branch[]; dots: Pt[] };

type SymAt = { ref: string; sym: Sym; at: Place };

/** Every symbol on the schematic with its place: parts (by id) and power symbols ($id). */
export function symbols(c: Circuit, s: Schematic): SymAt[] {
  const out: SymAt[] = [];
  for (const inst of c.parts) if (s.at[inst.id]) out.push({ ref: inst.id, sym: symbolOf(inst.type), at: s.at[inst.id] });
  for (const p of s.power) out.push({ ref: p.id, sym: powerSym(p), at: p });
  return out;
}

/** World position and outward direction of every pin ("part.pin" / "$id.p"). */
export function pinMap(list: SymAt[]) {
  const m = new Map<string, { p: Pt; d: Pt }>();
  for (const { ref, sym, at } of list)
    for (const [pin, [x, y, dx, dy]] of Object.entries(sym.pins)) m.set(`${ref}.${pin}`, { p: toWorld(at, x, y), d: dirWorld(at, dx, dy) });
  return m;
}

/** Groups of pins joined by wires (each with at least two pins). */
export function wireGroups(s: Schematic): string[][] {
  const j = new Joint();
  for (const [a, b] of s.wires) j.join(a, b);
  const by = new Map<string, Set<string>>();
  for (const w of s.wires) for (const r of w) by.set(j.find(r), (by.get(j.find(r)) ?? new Set()).add(r));
  return [...by.values()].map((g) => [...g].sort());
}

/** Text beside a symbol: the part's designator and value (or its name), on a side without pins. `box` is the space it takes. */
export type Caption = { ref: string; text: string; x: number; y: number; anchor: 'start' | 'middle' | 'end'; box: Box };
const CHAR = 0.4;
export function captions(c: Circuit, list: SymAt[]): Caption[] {
  const out: Caption[] = [];
  for (const { ref, sym, at } of list) {
    const inst = c.parts.find((p) => p.id === ref);
    if (!inst || sym.center || !PART[inst.type]) continue;
    const def = PART[inst.type];
    const text = `${ref} ${tr(def.label(inst.p)) || nameOf(def)}`;
    const [x0, y0, x1, y1] = extent(sym, at);
    const dirs = Object.values(sym.pins).map(([, , dx, dy]) => dirWorld(at, dx, dy));
    const w = text.length * CHAR;
    if (x1 - x0 >= y1 - y0) {
      const up = !dirs.some((d) => d.y < 0);
      const y = up ? y0 - 0.45 : y1 + 0.95;
      out.push({ ref, text, x: (x0 + x1) / 2, y, anchor: 'middle', box: [(x0 + x1) / 2 - w / 2, y - 0.6, (x0 + x1) / 2 + w / 2, y + 0.1] });
    } else {
      const right = !dirs.some((d) => d.x > 0);
      if (!right && dirs.some((d) => d.x < 0)) {
        // Pins on both sides (a chip): under the body, right of the pins at the bottom (its ground).
        const body = boxWorld(at, sym.body), low = Object.values(sym.pins).filter(([, , dx, dy]) => dirWorld(at, dx, dy).y > 0).map(([px, py]) => toWorld(at, px, py).x);
        const x = low.length ? Math.max(...low) + 0.6 : body[0], y = body[3] + 0.7;
        out.push({ ref, text, x, y, anchor: 'start', box: [x, y - 0.6, x + w, y + 0.1] });
        continue;
      }
      const x = right ? x1 + 0.45 : x0 - 0.45;
      const y = (y0 + y1) / 2 + 0.25;
      out.push({ ref, text, x, y, anchor: right ? 'start' : 'end', box: [right ? x : x - w, y - 0.6, right ? x + w : x, y + 0.1] });
    }
  }
  return out;
}

const K = (x: number, y: number) => `${x},${y}`;
const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const BEND = 2;
const CROSS = 3;
/** How many times the wires are drawn again when a net finds no way. */
const TRIES = 12;

/** Binary heap of [cost, state]. */
class Heap {
  a: [number, number][] = [];
  push(x: [number, number]) {
    const a = this.a;
    a.push(x);
    for (let i = a.length - 1; i > 0; ) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

/** The wires of the schematic. Nets are drawn one after another, so one that comes late can find its pin closed in by
 *  the others: then all is drawn again with that net first, and the drawing with the fewest nets left over is kept. */
export function route(c: Circuit, s: Schematic): Group[] {
  let first: number[] = [];
  const seen = new Set<string>(['']);
  let best: Group[] = [];
  let left = Infinity;
  for (let k = 0; k < TRIES; k++) {
    const out = attempt(c, s, first);
    const failed = out.flatMap((g, i) => (g.branches.some((b) => b.air) ? [i] : []));
    if (failed.length < left) (best = out), (left = failed.length);
    if (!failed.length) break;
    // An order that was tried already: the other way round.
    first = [...failed, ...first.filter((i) => !failed.includes(i))];
    if (seen.has(`${first}`)) first.reverse();
    if (seen.has(`${first}`)) break;
    seen.add(`${first}`);
  }
  return best;
}

/** Draws the nets, those in `first` before the others, short ones before long ones. */
function attempt(c: Circuit, s: Schematic, first: number[]): Group[] {
  const list = symbols(c, s);
  const pins = pinMap(list);
  // Bodies and leads are off limits to every wire; pins to every other group.
  const blocked = new Set<string>();
  const pinAt = new Map<string, string>();
  let bounds: Box = [0, 0, 0, 0];
  for (const { ref, sym, at } of list) {
    const b = boxWorld(at, sym.body);
    for (let x = Math.ceil(b[0] - 0.25); x <= b[2] + 0.25; x++)
      for (let y = Math.ceil(b[1] - 0.25); y <= b[3] + 0.25; y++)
        if (x > b[0] - 0.25 && x < b[2] + 0.25 && y > b[1] - 0.25 && y < b[3] + 0.25) blocked.add(K(x, y));
    if (sym.edges) for (const x of [Math.floor(b[0]), Math.ceil(b[2])]) for (let y = Math.ceil(b[1]); y <= b[3]; y++) if (!Object.values(sym.pins).some(([px, py]) => at.x + px === x && at.y + py === y)) blocked.add(K(x, y));
    for (const pin of Object.keys(sym.pins)) {
      const { p, d } = pins.get(`${ref}.${pin}`)!;
      pinAt.set(K(p.x, p.y), `${ref}.${pin}`);
      for (let k = 1; k < 5; k++) {
        const q = K(p.x - d.x * k, p.y - d.y * k);
        if (blocked.has(q)) break;
        blocked.add(q);
      }
    }
    const e = extent(sym, at);
    bounds = [Math.min(bounds[0], e[0]), Math.min(bounds[1], e[1]), Math.max(bounds[2], e[2]), Math.max(bounds[3], e[3])];
  }
  for (const b of s.bends ?? []) for (const p of b.pts) bounds = [Math.min(bounds[0], p.x), Math.min(bounds[1], p.y), Math.max(bounds[2], p.x), Math.max(bounds[3], p.y)];
  // Captions: wires may pass, but pay for it.
  const soft = new Set<string>();
  for (const { box: b } of captions(c, list))
    for (let x = Math.ceil(b[0] - 0.3); x <= b[2] + 0.3; x++) for (let y = Math.ceil(b[1] - 0.3); y <= b[3] + 0.3; y++) soft.add(K(x, y));
  const [X0, Y0] = [Math.floor(bounds[0]) - 6, Math.floor(bounds[1]) - 6];
  const W = Math.ceil(bounds[2]) + 6 - X0 + 1;
  const H = Math.ceil(bounds[3]) + 6 - Y0 + 1;

  // Lines already drawn: unit edges and the points where a group turns, ends or meets a pin (nodes), and points it
  // passes straight through (horizontally or vertically).
  const edge = new Map<string, number>();
  const node = new Map<string, number>();
  const through = new Map<string, { h?: number; v?: number }>();

  const groups = wireGroups(s)
    .map((g) => g.filter((r) => pins.has(r)))
    .filter((g) => g.length > 1);
  // The place in front of a pin with a wire: other wires may take it, but pay, so that they do not close the pin in.
  const front = new Map<string, number>();
  groups.forEach((g, i) => { for (const r of g) { const { p, d } = pins.get(r)!; front.set(K(p.x + d.x, p.y + d.y), i); } });
  const span = (g: string[]) => {
    const ps = g.map((r) => pins.get(r)!.p);
    return Math.max(...ps.map((p) => p.x)) - Math.min(...ps.map((p) => p.x)) + Math.max(...ps.map((p) => p.y)) - Math.min(...ps.map((p) => p.y));
  };
  const turn = (i: number) => (first.includes(i) ? first.indexOf(i) : first.length);
  const order = groups.map((g, i) => ({ g, i, n: span(g) })).sort((a, b) => turn(a.i) - turn(b.i) || a.n - b.n || a.i - b.i);
  const out: Group[] = groups.map((g) => ({ pins: g, branches: [], dots: [] }));

  for (const { g, i: gi } of order) {
    const mine = new Set(g);
    // Corners given by hand: those wires go first, each from what is drawn already.
    const bent = (s.bends ?? []).filter((b) => b.pts.length && mine.has(b.wire[0]) && mine.has(b.wire[1]));
    const start = bent[0]?.wire[0] ?? [...g].sort((a, b) => pins.get(a)!.p.x - pins.get(b)!.p.x || pins.get(a)!.p.y - pins.get(b)!.p.y)[0];
    const tree = new Set([K(pins.get(start)!.p.x, pins.get(start)!.p.y)]);
    const treePts: Pt[] = [pins.get(start)!.p];
    const left = g.filter((r) => r !== start);
    const edgesOf: string[] = [];
    const grow = (pin: string, path: Pt[]) => {
      out[gi].branches.push({ pin, pts: corners(path) });
      for (let k = 0; k + 1 < path.length; k++) edgesOf.push(ek(path[k], path[k + 1]));
      for (const q of path) if (!tree.has(K(q.x, q.y))) (tree.add(K(q.x, q.y)), treePts.push(q));
    };
    /** Lines of the bent wire that is being drawn: it does not go back along itself. */
    const worn = new Set<string>();
    /** Draws the bent wires that start at a pin that is joined already. */
    const bend = () => {
      for (;;) {
        const k = bent.findIndex((b) => left.includes(b.wire[0]) !== left.includes(b.wire[1]));
        if (k < 0) return;
        const [b] = bent.splice(k, 1), turned = left.includes(b.wire[0]), pin = b.wire[turned ? 0 : 1], { p, d } = pins.get(pin)!;
        let whole: Pt[] = [], goal: Set<string> | undefined;
        worn.clear();
        // From the last point that can be reached back to the tree, then the pin to it.
        for (const q of turned ? [...b.pts].reverse() : b.pts) {
          const leg = tree.has(K(q.x, q.y)) && !goal ? [q] : blocked.has(K(q.x, q.y)) || pinAt.has(K(q.x, q.y)) ? null : search(q, { x: 0, y: 0 }, goal);
          if (!leg) continue;
          for (let k = 0; k + 1 < leg.length; k++) worn.add(ek(leg[k], leg[k + 1]));
          (whole = [...leg, ...whole.slice(1)]), (goal = new Set([K(q.x, q.y)]));
        }
        const end = search(p, d, goal);
        worn.clear();
        if (!end) continue;
        left.splice(left.indexOf(pin), 1);
        grow(pin, [...end, ...whole.slice(1)]);
      }
    };
    for (bend(); left.length; bend()) {
      // The pin nearest to the tree goes next.
      let bi = 0;
      let bd = Infinity;
      left.forEach((r, i) => {
        const p = pins.get(r)!.p;
        for (const q of treePts) {
          const d = Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
          if (d < bd) (bd = d), (bi = i);
        }
      });
      const [ref] = left.splice(bi, 1);
      const { p, d } = pins.get(ref)!;
      if (tree.has(K(p.x, p.y))) continue;
      const path = search(p, d);
      if (path) {
        grow(ref, path);
      } else {
        const q = treePts.reduce((a, b) => (Math.hypot(b.x - p.x, b.y - p.y) < Math.hypot(a.x - p.x, a.y - p.y) ? b : a));
        out[gi].branches.push({ pin: ref, pts: [p, q], air: true });
        tree.add(K(p.x, p.y));
        treePts.push(p);
      }
    }
    // Record the group's lines for the groups that come after it, and its junction dots.
    const deg = new Map<string, number>();
    const bump = (k: string) => deg.set(k, (deg.get(k) ?? 0) + 1);
    for (const e of new Set(edgesOf)) {
      edge.set(e, gi);
      const [a, b] = e.split('|');
      bump(a);
      bump(b);
    }
    for (const r of g) bump(K(pins.get(r)!.p.x, pins.get(r)!.p.y));
    for (const [k, n] of deg) {
      const [x, y] = k.split(',').map(Number);
      const h = edge.get(ek({ x: x - 1, y }, { x, y })) === gi && edge.get(ek({ x, y }, { x: x + 1, y })) === gi;
      const v = edge.get(ek({ x, y: y - 1 }, { x, y })) === gi && edge.get(ek({ x, y }, { x, y: y + 1 })) === gi;
      if (n === 2 && (h || v) && !pinAt.has(k)) through.set(k, { ...through.get(k), [h ? 'h' : 'v']: gi });
      else node.set(k, gi);
      if (n >= 3) out[gi].dots.push({ x, y });
    }

    /** The way from a point to what is drawn of the net, or to `goal`. */
    function search(from: Pt, out: Pt, goal?: ReadonlySet<string>): Pt[] | null {
      const N = W * H * 5;
      const dist = new Float64Array(N).fill(Infinity);
      const prev = new Int32Array(N).fill(-1);
      const idx = (x: number, y: number, dir: number) => ((y - Y0) * W + (x - X0)) * 5 + dir;
      const heap = new Heap();
      const s0 = idx(from.x, from.y, 4);
      dist[s0] = 0;
      heap.push([0, s0]);
      while (heap.a.length) {
        const [cost, st] = heap.pop();
        if (cost > dist[st]) continue;
        const dir = st % 5;
        const cell = (st - dir) / 5;
        const x = (cell % W) + X0;
        const y = Math.floor(cell / W) + Y0;
        const k = K(x, y);
        if (st !== s0 && (goal ?? tree).has(k) && !through.has(k)) {
          const path: Pt[] = [];
          for (let t = st; t >= 0; t = prev[t]) {
            const c5 = (t - (t % 5)) / 5;
            path.push({ x: (c5 % W) + X0, y: Math.floor(c5 / W) + Y0 });
          }
          return path.reverse();
        }
        const cross = through.get(k);
        for (let nd = 0; nd < 4; nd++) {
          if (dir !== 4 && (nd + 2) % 4 === dir) continue;
          if (cross && st !== s0 && nd !== dir) continue; // straight on through a crossing
          const [dx, dy] = DIRS[nd];
          if (st === s0 && dx === -out.x && dy === -out.y) continue; // not back into the symbol
          const nx = x + dx;
          const ny = y + dy;
          if (nx < X0 || ny < Y0 || nx >= X0 + W || ny >= Y0 + H) continue;
          const nk = K(nx, ny);
          if (blocked.has(nk)) continue;
          const owner = pinAt.get(nk);
          if (owner && !mine.has(owner)) continue;
          const n = node.get(nk);
          if (n !== undefined && n !== gi) continue;
          const e = edge.get(ek({ x, y }, { x: nx, y: ny }));
          if (e !== undefined && e !== gi) continue;
          const t = through.get(nk);
          const perpendicular = t && (nd % 2 === 0 ? t.v !== undefined && t.v !== gi : t.h !== undefined && t.h !== gi);
          const along = t && (nd % 2 === 0 ? t.h !== undefined && t.h !== gi : t.v !== undefined && t.v !== gi);
          if (along) continue;
          let c2 = cost + 1 + (dir !== 4 && dir !== nd ? BEND : 0) + (perpendicular ? CROSS : 0) + (soft.has(nk) ? 2 : 0) + ((front.get(nk) ?? gi) !== gi ? 20 : 0) + (worn.size && worn.has(ek({ x, y }, { x: nx, y: ny })) ? 5 : 0);
          if (st === s0 && (dx !== out.x || dy !== out.y)) c2 += 0.5;
          const ns = idx(nx, ny, nd);
          if (c2 < dist[ns]) {
            dist[ns] = c2;
            prev[ns] = st;
            heap.push([c2, ns]);
          }
        }
      }
      return null;
    }
  }
  return out;
}

function ek(a: Pt, b: Pt) {
  return a.x < b.x || a.y < b.y ? `${K(a.x, a.y)}|${K(b.x, b.y)}` : `${K(b.x, b.y)}|${K(a.x, a.y)}`;
}

/** A path reduced to its end points and corners. */
function corners(path: Pt[]): Pt[] {
  return path.filter((p, i) => {
    if (i === 0 || i === path.length - 1) return true;
    const a = path[i - 1];
    const b = path[i + 1];
    return !((a.x === p.x && p.x === b.x && (p.y - a.y) * (b.y - p.y) > 0) || (a.y === p.y && p.y === b.y && (p.x - a.x) * (b.x - p.x) > 0));
  });
}

// Current along the schematic's wires, for the current overlays there (moving dots, values). Each net is drawn as a
// tree of branches (route.ts), so the current of every stretch of wire follows from the currents of the pins: what
// flows into the net at the pins beyond a stretch flows through it. Power symbols ('$…' pins: ground, supply labels)
// join nets that are drawn apart, so a net's leftover current leaves (or comes in) at its power symbol.

/** A stretch of wire with one current: the points in the direction of positive current `i` (amperes). */
export type WireFlow = { key: string; pts: Pt[]; i: number };

const FK = (p: Pt) => `${Math.round(p.x * 1000) / 1000},${Math.round(p.y * 1000) / 1000}`;
const on = (p: Pt, a: Pt, b: Pt) => {
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  const dot = (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y);
  const len = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  return Math.abs(cross) < 1e-6 && dot > 1e-6 && dot < len - 1e-6;
};

/** The current of each stretch of a drawn net. `pinAt`: where a pin is; `into`: the current that flows from the net
 *  into the part at a pin (A); power symbols take what is left. */
export function netFlows(g: Group, pinAt: (ref: string) => Pt | undefined, into: (ref: string) => number, tag = ''): WireFlow[] {
  // The segments of all branches, split where another branch ends on them (a junction).
  const segs: [Pt, Pt][] = g.branches.flatMap((b) => b.pts.slice(1).map((p, k) => [b.pts[k], p] as [Pt, Pt]));
  const points = new Map<string, Pt>();
  for (const [a, b] of segs) points.set(FK(a), a), points.set(FK(b), b);
  const adj = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (a === b) return;
    for (const [x, y] of [[a, b], [b, a]]) (adj.get(x) ?? adj.set(x, new Set()).get(x)!).add(y);
  };
  for (const [a, b] of segs) {
    const inside = [...points.values()].filter((p) => on(p, a, b));
    inside.sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y));
    const chain = [a, ...inside, b];
    for (let k = 1; k < chain.length; k++) link(FK(chain[k - 1]), FK(chain[k]));
  }
  // What flows into the wires at each point: minus what the parts take there.
  const inj = new Map<string, number>();
  let root: string | undefined;
  for (const ref of g.pins) {
    const p = pinAt(ref);
    if (!p || !adj.has(FK(p))) continue;
    if (ref.startsWith('$') && !ref.startsWith('$S')) root ??= FK(p);
    else inj.set(FK(p), (inj.get(FK(p)) ?? 0) - into(ref));
  }
  root ??= [...adj.keys()].find((k) => inj.has(k)) ?? adj.keys().next().value;
  if (!root) return [];
  // A tree from the root (extra loops, if any, carry nothing).
  const parent = new Map<string, string>();
  const order: string[] = [root];
  const seen = new Set([root]);
  for (let k = 0; k < order.length; k++)
    for (const m of adj.get(order[k]) ?? []) if (!seen.has(m)) (seen.add(m), parent.set(m, order[k]), order.push(m));
  const sub = new Map<string, number>();
  const kids = new Map<string, number>();
  for (const n of order.slice().reverse()) {
    const s = (inj.get(n) ?? 0) + (sub.get(n) ?? 0);
    sub.set(n, s);
    const p = parent.get(n);
    if (p) (sub.set(p, (sub.get(p) ?? 0) + s), kids.set(p, (kids.get(p) ?? 0) + 1));
  }
  // Each stretch from a point up to the next point where branches meet or a pin is: one current.
  const through = (n: string) => n !== root && kids.get(n) === 1 && !inj.has(n);
  const out: WireFlow[] = [];
  for (const n of order) {
    if (n === root || through(n)) continue;
    const pts = [points.get(n)!];
    let cur = n;
    do {
      cur = parent.get(cur)!;
      pts.push(points.get(cur)!);
    } while (through(cur));
    // What comes into the wires beyond the stretch flows through it, toward the root.
    out.push({ key: `${tag}${FK(pts[0])}>${FK(pts[pts.length - 1])}`, pts, i: sub.get(n)! });
  }
  return out;
}

/** SVG path of a stretch. */
export const flowPath = (f: { pts: Pt[] }) => 'M' + f.pts.map((p) => `${p.x} ${p.y}`).join(' L');
