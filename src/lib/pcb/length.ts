// Lengths of nets, and tracks made longer by meanders until they are as long as another one, so that signals that belong
// together arrive together.
import type { Circuit, Pt } from '../circuit';
import { PART } from '../parts';
import { copperOf, wayBetween } from './copper';
import { dist } from './geom';
import { pairsOf } from './pair';
import type { Line, Plan } from './router';
import { Space } from './search';
import { depths } from './stack';
import { BIT, classOf, layersOf, mm, snap, toMm, type Match, type Net, type Pcb } from './types';

/** `run`: for a net of a pair, the way between the two pads the pair leads from and to, without the branches off it (to a
 *  resistor across the pair): the length that has to be the same in both. */
export type NetLength = { id: string; name: string; mm: number; vias: number; tracks: number; run?: { mm: number; from: string; to: string } };
/** The parts a pair leads between: those with a pin on both nets, a resistor or capacitor across the pair left out if two
 *  others are left. */
function endsOf(p: Net, n: Net, across: Set<string>): [p: string, n: string][] {
  const on = (net: Net) => new Map(net.pins.map((x) => [x.split('.')[0], x])), a = on(p), b = on(n);
  const both = [...a.keys()].filter((id) => b.has(id)), more = both.filter((id) => !across.has(id));
  return (more.length > 1 ? more : both).map((id) => [a.get(id)!, b.get(id)!]);
}
const kept = new WeakMap<Pcb, NetLength[]>();
/** The copper laid for each net (mm): its tracks, and its vias between the layers they join. */
export function lengthsOf(c: Circuit): NetLength[] {
  const b = c.pcb!, known = kept.get(b);
  if (known) return known;
  const cu = copperOf(c.pcb!.zones.length ? { ...c, pcb: { ...b, zones: [] } } : c), deep = depths(b), out = b.nets.map((n): NetLength => ({ id: n.id, name: n.name, mm: 0, vias: 0, tracks: 0 })), by = new Map(out.map((n) => [n.id, n]));
  const of = (ref: string) => { const net = [...(cu.nets.get(cu.node.get(ref)!) ?? [])][0]; return net ? by.get(net) : undefined; };
  for (const t of b.tracks) { const n = of(t.id); if (n) (n.mm += toMm(dist(t.a, t.b))), n.tracks++; }
  for (const v of b.vias) {
    const n = of(v.id);
    if (!n) continue;
    n.vias++;
    const met = b.tracks.filter((t) => [t.a, t.b].some((e) => dist(e, v) < v.d / 2)).map((t) => deep[t.layer]!);
    if (met.length) n.mm += Math.max(...met) - Math.min(...met);
  }
  const bit = new Map(layersOf(b).map((l) => [BIT[l], deep[l]!])), depth = (mask: number) => bit.get(mask) ?? 0, across = new Set(c.parts.filter((p) => PART[p.type]?.pins.map((q) => q.id).join() === 'a,b').map((p) => p.id));
  for (const { p, n } of pairsOf(b)) {
    const ends = endsOf(p, n, across);
    let far = 0;
    // The two of them that lie farthest apart.
    ends.forEach((x, i) => ends.slice(0, i).forEach((y) => {
      const [l, m] = [wayBetween(cu, y[0], x[0], depth), wayBetween(cu, y[1], x[1], depth)];
      if (l === undefined || m === undefined || l + m <= far) return;
      far = l + m;
      Object.assign(by.get(p.id)!, { run: { mm: l, from: y[0], to: x[0] } }), Object.assign(by.get(n.id)!, { run: { mm: m, from: y[1], to: x[1] } });
    }));
  }
  kept.set(b, out);
  return out;
}

/** The group of nets of equal length a net is in. */
export const groupOf = (b: Pcb, net: string): Match | undefined => b.match?.find((g) => g.nets.includes(net));
/** How long a net should be: `'auto'` as long as its pair's other net, or the longest of its group or class; a number: so many mm. */
export type Goal = 'auto' | number;
/** `now`: how long it is, measured as the goal is (a pair without its branches). */
export function goalOf(c: Circuit, net: string, goal: Goal): { mm: number; from: string; now?: number } | null {
  if (goal !== 'auto') return { mm: goal, from: '' };
  const b = c.pcb!, all = lengthsOf(c), of = (id: string) => all.find((n) => n.id === id), pair = pairsOf(b).find((q) => q.p.id === net || q.n.id === net);
  if (pair) { const mate = of(pair.p.id === net ? pair.n.id : pair.p.id)!, me = of(net); return me?.run && mate.run ? { mm: mate.run.mm, from: mate.name, now: me.run.mm } : { mm: mate.mm, from: mate.name }; }
  const group = groupOf(b, net), rest = group && all.filter((n) => n.id !== net && group.nets.includes(n.id) && n.tracks).sort((p, q) => q.mm - p.mm)[0];
  if (group?.goal !== undefined) return { mm: group.goal, from: group.name };
  if (group) return rest ? { mm: rest.mm, from: rest.name } : null;
  const cls = classOf(b, b.nets.find((n) => n.id === net)).id, best = all.filter((n) => n.id !== net && classOf(b, b.nets.find((q) => q.id === n.id)).id === cls).sort((p, q) => q.mm - p.mm)[0];
  return best ? { mm: best.mm, from: best.name } : null;
}

const K = 2 - Math.SQRT2;
/** Corners cut at 45°, and what a bump of a height adds to a track (pitches). */
const corner = (h: number, s: number) => Math.min(s / 4, h / 2);
const gain = (h: number, s: number) => 2 * h - 4 * corner(h, s) * K;

/** Meanders in a straight piece of track near `p` that add `extra` (pitches), `amp` high at most and `step` from line to
 *  line. `got`: what they add. Null: no room for any. */
export function tune(c: Circuit, id: string, p: Pt, extra: number, o: { amp: number; step?: number }): (Plan & { got: number }) | null {
  const b = c.pcb!, t = b.tracks.find((x) => x.id === id);
  if (!t || extra <= 1e-3) return null;
  const L = dist(t.a, t.b), u = { x: (t.b.x - t.a.x) / L, y: (t.b.y - t.a.y) / L }, cu = copperOf(c);
  const s = Math.max(o.step ?? 0, t.w + mm(Math.max(b.rules.clear, classOf(b, b.nets.find((n) => cu.nets.get(cu.node.get(id)!)?.has(n.id))).clear)) + 2e-3, 2 * t.w);
  const space = new Space(c, new Set());
  space.kin = [cu.node.get(id)!];
  space.remove([id]);
  const at = (k: number, h: number): Pt => ({ x: snap(t.a.x + u.x * k - u.y * h), y: snap(t.a.y + u.y * k + u.x * h) });
  /** The corners of a bump that starts at `k` and goes `h` to the side. */
  const bump = (k: number, h: number): Pt[] => {
    const q = corner(Math.abs(h), s), d = Math.sign(h) * q, e = k + s;
    return [at(k - q, 0), at(k, d), at(k, h - d), at(k + q, h), at(e - q, h), at(e, h - d), at(e, d), at(e + q, 0)];
  };
  const free = (k: number, h: number) => { const l = bump(k, h); return l.slice(1).every((q, i) => space.free(l[i], q, t.w, BIT[t.layer])); };
  const room = (k: number): number => {
    let best = 0;
    for (const side of [1, -1]) {
      if (free(k, side * o.amp)) return side * o.amp;
      let lo = 0, hi = o.amp;
      for (let i = 0; i < 6; i++) { const m = (lo + hi) / 2; if (free(k, side * m)) lo = m; else hi = m; }
      if (lo > Math.abs(best) + 1e-3) best = side * lo;
    }
    return Math.abs(best) > s / 4 ? best : 0;
  };
  // Places for bumps, the nearest to the mouse first; as many as it takes, side by side.
  const n = Math.floor((L - s) / (2 * s)), from = (L - (2 * n - 1) * s) / 2, mid = (p.x - t.a.x) * u.x + (p.y - t.a.y) * u.y;
  if (n < 1) return null;
  const places = Array.from({ length: n }, (_, i) => ({ k: from + 2 * s * i, h: 0 })).sort((a, q) => Math.abs(a.k + s / 2 - mid) - Math.abs(q.k + s / 2 - mid));
  const used: typeof places = [];
  let most = 0;
  for (const q of places) {
    q.h = room(q.k);
    if (!q.h) continue;
    used.push(q);
    most += gain(Math.abs(q.h), s);
    if (most >= extra) break;
  }
  if (!used.length) return null;
  if (most > extra) {
    let lo = 0, hi = o.amp;
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (used.reduce((x, q) => x + gain(Math.min(Math.abs(q.h), m), s), 0) < extra) lo = m; else hi = m; }
    for (const q of used) q.h = Math.sign(q.h) * Math.min(Math.abs(q.h), hi);
  }
  const pts = [t.a, ...used.sort((a, q) => a.k - q.k).flatMap((q) => bump(q.k, q.h)), t.b], add: Line[] = [];
  for (let i = 1; i < pts.length; i++) if (dist(pts[i - 1], pts[i]) > 2e-4) add.push({ layer: t.layer, w: t.w, a: { ...pts[i - 1] }, b: { ...pts[i] } });
  // Pieces dropped for being too short leave no gap.
  for (let i = 1; i < add.length; i++) add[i].a = { ...add[i - 1].b };
  return { ok: true, add, vias: [], moved: [], remove: [id], hits: [], end: t.b, got: add.reduce((x, l) => x + dist(l.a, l.b), 0) - L };
}
