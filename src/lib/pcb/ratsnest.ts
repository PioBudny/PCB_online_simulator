// Missing connections: for every declared net the shortest lines between its pieces of copper that are still apart, and
// which copper may be joined to which.
import type { Circuit, Pt } from '../circuit';
import { copperOf, type Copper, type Item } from './copper';
import { dist, toSeg } from './geom';
import type { Net } from './types';

export type Airwire = { net: Net; a: Pt; b: Pt; from: string; to: string };

/** Where a line can meet a piece of copper: the middle of a pad or via, the nearest point of a track. */
export function anchor(x: Item, p: Pt): Pt {
  if (x.kind !== 'track') return x.c;
  const { t } = toSeg(p, x.pts[0], x.pts[1]);
  return { x: x.pts[0].x + (x.pts[1].x - x.pts[0].x) * t, y: x.pts[0].y + (x.pts[1].y - x.pts[0].y) * t };
}

/** The two nearest places of two pieces of copper. */
function nearest(p: Item[], q: Item[]) {
  let best = { d: Infinity, a: p[0].c, b: q[0].c };
  // Ends of tracks and the middles of pads are enough here.
  const ends = (l: Item[]) => l.flatMap((x) => (x.kind === 'track' ? x.pts : [x.c]));
  const [a, b] = [ends(p), ends(q)];
  for (const s of a) for (const t of b) { const d = dist(s, t); if (d < best.d) best = { d, a: s, b: t }; }
  return best;
}

const made = new WeakMap<Copper, Airwire[]>();
export function airwires(c: Circuit): Airwire[] {
  const cu = copperOf(c), old = made.get(cu);
  if (old) return old;
  const out: Airwire[] = [];
  for (const net of c.pcb!.nets) {
    const nodes = [...new Set(net.pins.flatMap((p) => cu.node.get(p) ?? []))];
    if (nodes.length < 2) continue;
    // Prim's algorithm on the pieces.
    const items = nodes.map((n) => cu.members.get(n)!);
    const near = nodes.map((_, k) => (k ? { ...nearest(items[0], items[k]), from: 0 } : undefined));
    const left = new Set(nodes.keys());
    left.delete(0);
    while (left.size) {
      let k = -1;
      for (const j of left) if (k < 0 || near[j]!.d < near[k]!.d) k = j;
      const e = near[k]!;
      out.push({ net, a: e.a, b: e.b, from: nodes[e.from], to: nodes[k] });
      left.delete(k);
      for (const j of left) { const n = nearest(items[k], items[j]); if (n.d < near[j]!.d) near[j] = { ...n, from: k }; }
    }
  }
  made.set(cu, out);
  return out;
}

/** The nodes that belong with `node`: itself and those that hold pins of the same declared net. */
export function family(cu: Copper, node: string): Set<string> {
  const mine = cu.nets.get(node), out = new Set([node]);
  if (mine) for (const [n, nets] of cu.nets) if ([...nets].some((x) => mine.has(x))) out.add(n);
  return out;
}
/** Joining the two would short two declared nets. */
export function foreign(cu: Copper, a: string, b: string) {
  const [p, q] = [cu.nets.get(a), cu.nets.get(b)];
  return !!p?.size && !!q?.size && ![...q].every((n) => p.has(n));
}

/** Declares that two pins belong together: joins their nets, or makes one. */
export function declare(c: Circuit, a: string, b: string) {
  const b0 = c.pcb!, find = (ref: string) => b0.nets.find((n) => n.pins.includes(ref));
  const [p, q] = [find(a), find(b)];
  if (a === b || (p && p === q)) return false;
  if (p && q) {
    p.pins.push(...q.pins);
    if (q.cls) p.cls = q.cls;
    if (/^Net/.test(p.name) && !/^Net/.test(q.name)) p.name = q.name;
    for (const z of [...b0.zones, ...b0.vias]) if (z.net === q.id) z.net = p.id;
    b0.nets = b0.nets.filter((n) => n !== q);
  } else if (p || q) (p ?? q)!.pins.push(p ? b : a);
  else newNet(c, [a, b]);
  return true;
}
export function newNet(c: Circuit, pins: string[], name?: string): Net {
  const b = c.pcb!;
  let n = 1;
  while (b.nets.some((x) => x.id === `n${n}`)) n++;
  let k = 1;
  while (b.nets.some((x) => x.name === `Net ${k}`)) k++;
  const net: Net = { id: `n${n}`, name: name ?? `Net ${k}`, pins };
  b.nets.push(net);
  return net;
}
/** Takes pins that are gone out of the declared nets, and nets that are left with none. */
export function syncNets(c: Circuit, live: (ref: string) => boolean) {
  const b = c.pcb!;
  if (b.nets.every((n) => n.pins.length && n.pins.every(live))) return;
  for (const n of b.nets) n.pins = n.pins.filter(live);
  b.nets = b.nets.filter((n) => n.pins.length || b.zones.some((z) => z.net === n.id));
}
