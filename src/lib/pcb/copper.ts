// What the copper of a board joins. Nets are physical: pads, tracks, vias and filled areas that touch are one node of the
// circuit, whatever net their pads were meant for. Also the current in every piece of track: the resistances of a node's
// tracks and the currents into its pads give the share of each one.
import type { Circuit, PartInst, Pt } from '../circuit';
import { toBoard } from '../circuit';
import { footprintOf, offBoard, type Pad } from './footprints';
import { Index, at, boxOf, dist, gap, inside, midway, segSeg, toSeg, type Box, type Shape } from './geom';
import { edgeOf } from './edge';
import { textLines } from './strokes';
import { squares } from './stack';
import { dropsOf, type Drop } from './teardrop';
import { pairDims, pairsOf } from './pair';
import { ALL, BIT, classOf, clearOn, layersOf, maskOf, mm, roomAt, toMm, spanMask, type Layer, type Net, type Pcb } from './types';
import { fillZone, sizeOf, type Fill, type Foreign } from './zones';

export type Item = Shape & Box & {
  /** `text`: one stroke of a text written in copper. */
  kind: 'pad' | 'track' | 'via' | 'text';
  /** `part.pin` of a pad, the id of a track, via or text. */
  ref: string;
  /** Layers it has copper on (bits). */
  mask: number;
  /** Index in `items`. */
  k: number;
  /** Middle, and the hole through the board. */
  c: Pt; hole?: number;
  /** A long hole: the ends of its middle line. */
  slot?: [Pt, Pt];
  /** Pads: number in the footprint, and how areas meet it. */
  pad?: number; join?: 'solid' | 'none';
};
/** A filled area: its zone and layer (a bit), islands that reach something of their net, and the node each belongs to. */
export type Area = { id: string; fill: Fill; node: string; layer: number };
/** A piece of track between two joints. */
export type Piece = { track: string; w: number; mask: number; a: Pt; b: Pt; u: number; v: number; /** Ω of a square of this layer's copper */ sq: number };

export type Copper = {
  items: Item[];
  index: Index<Item>;
  /** Node of a pad (`part.pin`), track or via (id). */
  node: Map<string, string>;
  /** Everything of a node. */
  members: Map<string, Item[]>;
  areas: Area[];
  /** Teardrops where the board has them. */
  drops: Drop[];
  /** Declared nets of each node (more than one: they are shorted). */
  nets: Map<string, Set<string>>;
  /** The declared net of each pin. */
  want: Map<string, Net>;
  /** Distance (pitches) a node keeps from others by the classes of its nets, where it is not the board's usual one; the
   *  usual and the largest one. */
  clear: Map<string, number>; usual: number; most: number;
  /** What two nodes keep from each other because their classes say so (0: nothing). */
  between(a: string, b: string): number;
  /** The distance two nodes keep on some layers (bits) near a place: by their classes on those layers, or as the room there
   *  says. Two nets of a pair: the gap of the pair. */
  spacing(a: string, b: string, mask: number, p?: Pt): number;
  /** Whether that is not the same everywhere on the board. */
  local: boolean;
  /** Resistance of a square of copper on a layer (a bit), Ω. */
  square(mask: number): number;
  /** For the currents, worked out when first asked for. */
  meshes?: Mesh[];
};

/** Resistance of a track per length ÷ width, 35 µm copper (Ω). */
export const SQUARE = 1.72e-8 / 35e-6;
const TOUCH = 1e-5;

/** A pad's outline on the board. */
export function padShape(inst: PartInst, p: Pad): Shape {
  const a = ((p.turn ?? 0) * Math.PI) / 180, [c, s] = [Math.cos(a), Math.sin(a)];
  const q = (x: number, y: number) => (a ? toBoard(inst, p.x + x * c - y * s, p.y + x * s + y * c) : toBoard(inst, p.x + x, p.y + y));
  if (p.shape === 'rect') {
    // Slightly rounded corners.
    const r = Math.min(p.w, p.h) * 0.12, [w, h] = [p.w / 2 - r, p.h / 2 - r];
    return { pts: [q(-w, -h), q(w, -h), q(w, h), q(-w, h)], r };
  }
  const r = Math.min(p.w, p.h) / 2, [w, h] = [p.w / 2 - r, p.h / 2 - r];
  return { pts: w > 0 || h > 0 ? [q(-w, -h), q(w, h)] : [q(0, 0)], r };
}

/** The ends of the middle line of a pad's long hole, on the board. */
function slotOf(inst: PartInst, p: Pad): [Pt, Pt] {
  const a = ((p.turn ?? 0) * Math.PI) / 180 + (p.tall || p.h > p.w ? Math.PI / 2 : 0), x = (Math.cos(a) * p.slot!) / 2, y = (Math.sin(a) * p.slot!) / 2;
  return [toBoard(inst, p.x - x, p.y - y), toBoard(inst, p.x + x, p.y + y)];
}

class Union {
  up: number[];
  constructor(n: number) { this.up = Array.from({ length: n }, (_, i) => i); }
  find(a: number): number {
    while (this.up[a] !== a) a = this.up[a] = this.up[this.up[a]];
    return a;
  }
  join(a: number, b: number) {
    const [x, y] = [this.find(a), this.find(b)];
    if (x !== y) this.up[Math.max(x, y)] = Math.min(x, y);
  }
}

/** The copper shapes of a circuit's board. */
export function itemsOf(c: Circuit): Item[] {
  const b = c.pcb!, all = maskOf(b), out: Item[] = [];
  const add = (x: Shape & Pick<Item, 'kind' | 'ref' | 'mask' | 'c' | 'hole' | 'slot' | 'pad' | 'join'>) => out.push({ ...x, ...boxOf(x), k: out.length });
  for (const inst of c.parts) {
    if (offBoard(inst.type)) continue;
    // A surface-mount pad is on the part's side; on a one-sided board everything is at the bottom.
    const own = b.layers === 1 ? BIT.B : inst.side ? BIT.B : BIT.F;
    footprintOf(inst).pads.forEach((p, k) => add({ kind: 'pad', ref: `${inst.id}.${p.pin}`, mask: p.drill ? ALL : p.far && b.layers > 1 ? BIT.F + BIT.B - own : own, ...padShape(inst, p), c: toBoard(inst, p.x, p.y), hole: p.drill, ...(p.slot && p.drill && { slot: slotOf(inst, p) }), pad: k, join: p.join }));
  }
  for (const t of b.tracks) if (BIT[t.layer] & all) add({ kind: 'track', ref: t.id, mask: BIT[t.layer], pts: [t.a, t.b], r: t.w / 2, c: at(t.a, t.b, 0.5) });
  for (const v of b.vias) add({ kind: 'via', ref: v.id, mask: b.layers === 1 ? ALL : spanMask(v), pts: [{ x: v.x, y: v.y }], r: v.d / 2, c: { x: v.x, y: v.y }, hole: v.h });
  for (const t of b.texts ?? []) if (t.layer.length === 1 && BIT[t.layer as 'F'] & all) {
    for (const l of textLines(t)) for (let k = 1; k < l.length; k++) add({ kind: 'text', ref: t.id, mask: BIT[t.layer as 'F'], pts: [l[k - 1], l[k]], r: mm(t.w) / 2, c: at(l[k - 1], l[k], 0.5) });
  }
  return out;
}

const cache: { key: string; copper: Copper }[] = [];
/** The board of a circuit without what does not change the copper (settings of parts, cables). */
export const copperKey = (c: Circuit) => JSON.stringify([c.pcb, c.parts.map((p) => [p.id, p.type, p.x, p.y, p.rot, p.side, p.fp, p.pads])]);

const partOf = (ref: string) => ref.slice(0, ref.lastIndexOf('.'));
/** Parts that have a pad on one of the nodes. */
export const partsOn = (cu: Copper, nodes: Iterable<string>) => new Set([...nodes].flatMap((n) => cu.members.get(n) ?? []).flatMap((x) => (x.kind === 'pad' ? [partOf(x.ref)] : [])));
/** The distance two pieces of copper must keep (pitches): the larger one of their classes. Only the usual one to a pad of a
 *  part the other net is joined to as well: there the part itself sets how far apart its pads are. */
export function apart(cu: Copper, x: Item, y: Item) {
  const [a, b] = [cu.node.get(x.ref)!, cu.node.get(y.ref)!], d = cu.spacing(a, b, x.mask & y.mask, cu.local ? midway(x, y) : undefined);
  if (d <= cu.usual || (x.kind !== 'pad' && y.kind !== 'pad')) return d;
  const shares = (pad: Item, other: string) => pad.kind === 'pad' && cu.members.get(other)!.some((q) => q.kind === 'pad' && partOf(q.ref) === partOf(pad.ref));
  return shares(x, b) || shares(y, a) ? cu.usual : d;
}

/** What touches what on the circuit's board. The last few boards are kept. */
export function copperOf(c: Circuit): Copper {
  const key = copperKey(c), hit = cache.find((x) => x.key === key);
  if (hit) return hit.copper;
  const copper = connect(c);
  cache.unshift({ key, copper });
  cache.length = Math.min(cache.length, 6);
  return copper;
}

function connect(c: Circuit): Copper {
  const b: Pcb = c.pcb!, items = itemsOf(c), index = new Index(items);
  const u = new Union(items.length);
  const firstPad = new Map<string, number>();
  for (const x of items) {
    if (x.kind === 'pad' || x.kind === 'text') {
      // Several pads of one pin (a tab and its leg) are one piece of metal; a text counts as one, too.
      const f = firstPad.get(x.ref);
      if (f === undefined) firstPad.set(x.ref, x.k);
      else u.join(f, x.k);
    }
    for (const y of index.near(x)) if (y.k < x.k && y.mask & x.mask && u.find(x.k) !== u.find(y.k) && gap(x, y) < TOUCH) u.join(x.k, y.k);
  }
  const want = new Map<string, Net>();
  for (const n of b.nets) for (const p of n.pins) if (!want.has(p)) want.set(p, n);

  // Filled areas, the ones on top first. Each keeps clear of everything not joined to its net already.
  const alone = new Map(b.vias.flatMap((v) => (v.net && b.nets.some((n) => n.id === v.net) ? [[v.id, v.net] as const] : [])));
  const netOf = (x: Item) => (x.kind === 'pad' ? want.get(x.ref)?.id : x.kind === 'via' ? alone.get(x.ref) : undefined);
  const netsAt = () => {
    const m = new Map<number, Set<string>>();
    for (const x of items) {
      const n = netOf(x), r = u.find(x.k);
      if (n) (m.get(r) ?? m.set(r, new Set()).get(r)!).add(n);
    }
    return m;
  };
  const areas: { id: string; fill: Fill; root: number; layer: number; net: string }[] = [];
  const r = b.rules, usual = mm(r.clear), byId = new Map(b.nets.map((n) => { const k = classOf(b, n); return [n.id, mm(Math.max(...layersOf(b).map((l) => clearOn(k, l))))]; }));
  const keep = (ids?: Iterable<string>) => { const l = [...(ids ?? [])].map((id) => byId.get(id) ?? usual); return l.length ? Math.max(...l) : usual; };
  // On single layers, and in rooms.
  const classes = new Map(b.nets.map((n) => [n.id, classOf(b, n)])), plain = classOf(b), layered = [plain, ...classes.values()].some((k) => k.on && layersOf(b).some((l) => k.on![l]?.clear !== undefined));
  const keepOn = (ids: Iterable<string> | undefined, l: Layer) => { if (!layered) return keep(ids); const a = [...(ids ?? [])].map((id) => classes.get(id) ?? plain); return mm(Math.max(...(a.length ? a : [plain]).map((k) => clearOn(k, l)))); };
  const rooms = (b.rooms ?? []).filter((q) => q.clear !== undefined), far = betweenOf(b), farther = (p: Iterable<string>, q: Iterable<string>) => { let d = 0; if (far) for (const x of p) for (const y of q) d = Math.max(d, far(x, y)); return d; };
  let drops: Drop[] = [];
  if (b.tear) {
    const nets = netsAt(), of = (x: Item) => nets.get(u.find(x.k)) ?? [], hole = mm(0.2);
    drops = dropsOf(items, index, b.tear, (x, y) => u.find(x.k) === u.find(y.k), (x, y) => Math.max(keep(of(x)), keep(of(y)), farther(of(x), of(y)), y.hole ? hole : 0));
  }
  for (const z of [...b.zones].sort((p, q) => (q.top ?? 0) - (p.top ?? 0))) {
    const bit = BIT[z.layer];
    if (!(bit & maskOf(b)) || z.pts.length < 3) continue;
    const nets = netsAt(), foreign: Foreign[] = [], own: Shape[] = [];
    const parts = new Set(b.nets.find((n) => n.id === z.net)?.pins.map(partOf)), mine: Item[] = [];
    const own1 = z.join, here = rooms.filter((q) => !q.layer || q.layer === z.layer), zl = z.layer, floor = z.clear === undefined ? mm(0.2) : 0;
    const base = (ids?: Iterable<string>) => Math.max(z.clear === undefined ? keepOn([z.net], zl) : mm(z.clear), floor, keepOn(ids, zl), farther([z.net], ids ?? []));
    /** What is of another net, with its gap; in a room with the gap of the room. */
    const leave = (shape: Shape, gap: number, ids?: Iterable<string>) => {
      const in_ = here.filter((q) => { const [m, n] = [boxOf(shape), boxOf({ pts: q.pts, r: Math.max(gap, mm(q.clear!)) })]; return m.x1 > n.x0 && m.x0 < n.x1 && m.y1 > n.y0 && m.y0 < n.y1; });
      foreign.push({ shape, gap, ...(in_.length && { off: in_.map((q) => q.pts) }) });
      for (const q of in_) foreign.push({ shape, gap: Math.max(mm(q.clear!), farther([z.net], ids ?? [])), on: q.pts });
    };
    for (const x of items) {
      if (!(x.mask & bit)) continue;
      const ids = nets.get(u.find(x.k));
      if (ids?.has(z.net) && x.join !== 'none' && !(own1 === 'none' && x.kind === 'pad' && x.join !== 'solid')) {
        mine.push(x);
        if (x.kind === 'pad' && x.join !== 'solid' && own1 !== 'solid') own.push(x);
      } else leave(x, x.kind === 'pad' && parts.has(partOf(x.ref)) ? Math.max(Math.min(usual, z.clear === undefined ? usual : mm(z.clear)), floor) : base(ids), ids);
    }
    for (const d of drops) if (d.layer & bit && !nets.get(u.find(d.k))?.has(z.net)) leave({ pts: d.hull, r: 0 }, base(nets.get(u.find(d.k))), nets.get(u.find(d.k)));
    const before = areas.filter((a) => a.layer === bit && !(z.net && a.net === z.net)).map((a) => ({ fill: a.fill, gap: base([a.net]) }));
    const kin = areas.filter((a) => a.layer === bit && z.net && a.net === z.net && a.root >= 0);
    for (const fill of fillZone({ zone: z.pts, board: edgeOf(b), edge: mm(r.edge), foreign, own, before, thermal: mm(z.gap ?? 0.4), spoke: mm(Math.max(z.spoke ?? 0.5, r.min)), least: mm(Math.max(z.min ?? 0, r.min)) })) {
      if (typeof z.keep === 'number' && sizeOf(fill) < z.keep) continue;
      const on = (p: Pt) => inside(p, fill.outer) && !fill.holes.some((h) => inside(p, h));
      const touch = mine.filter((x) => (x.kind === 'track' ? Array.from({ length: Math.ceil(dist(x.pts[0], x.pts[1]) / 0.2) + 1 }, (_, i, ) => i * 0.2 / Math.max(0.2, dist(x.pts[0], x.pts[1]))).some((t) => on(at(x.pts[0], x.pts[1], Math.min(1, t)))) : on(x.c)));
      // Areas of one net may lie over each other: they are one piece then.
      const over = kin.filter((a) => overlap(a.fill, fill)), root = touch[0]?.k ?? over[0]?.root;
      if (root === undefined) { // an island that reaches nothing is left out, unless all are to stay
        if (z.keep === 'all') areas.push({ id: z.id, fill, root: -1, layer: bit, net: z.net });
        continue;
      }
      touch.forEach((x) => u.join(root, x.k));
      over.forEach((a) => u.join(root, a.root));
      areas.push({ id: z.id, fill, root, layer: bit, net: z.net });
    }
  }

  const names = new Map<number, string>(), node = new Map<string, string>(), members = new Map<string, Item[]>(), nets = new Map<string, Set<string>>();
  for (const x of items) {
    const root = u.find(x.k);
    let name = names.get(root);
    if (!name) names.set(root, (name = `n:${x.ref}`)), members.set(name, []);
    node.set(x.ref, name);
    members.get(name)!.push(x);
    const n = netOf(x);
    if (n) (nets.get(name) ?? nets.set(name, new Set()).get(name)!).add(n);
  }
  const clear = new Map([...nets].map(([name, ids]): [string, number] => [name, keep(ids)]).filter(([, d]) => Math.abs(d - usual) > 1e-6));
  const mates = new Map(pairsOf(b).flatMap((q) => { const gap = mm(pairDims(b, q).gap); return [[q.p.id, { to: q.n.id, gap }], [q.n.id, { to: q.p.id, gap }]] as const; }));
  const between = (p: string, q: string) => (far ? farther(nets.get(p) ?? [], nets.get(q) ?? []) : 0), local = layered || rooms.length > 0, all = layersOf(b);
  const spacing = (p: string, q: string, mask: number, at?: Pt) => {
    const [m, n] = [nets.get(p), nets.get(q)], more = between(p, q);
    let d = more;
    if (!local) d = Math.max(clear.get(p) ?? usual, clear.get(q) ?? usual, more);
    else for (const l of all) if (mask & BIT[l]) { const room = at && roomAt({ rooms }, at, l); d = Math.max(d, room ? mm(room.clear!) : Math.max(keepOn(m, l), keepOn(n, l))); }
    if (m && n) for (const x of m) { const k = mates.get(x); if (k && n.has(k.to)) return Math.min(d, k.gap); }
    return d;
  };
  const most = Math.max(usual, ...clear.values(), ...(b.between ?? []).map((k) => mm(k.clear)), ...rooms.map((q) => mm(q.clear!)), ...all.map((l) => mm(clearOn(plain, l))));
  // Islands that reach nothing are each a piece of copper of their own.
  const nodeOf = (root: number, k: number) => { if (root >= 0) return names.get(u.find(root))!; const name = `n:~${k}`; members.set(name, []); return name; };
  return { items, index, drops, node, clear, square: squares(b), usual, most, between, spacing, local, members, areas: areas.map((a, k) => ({ id: a.id, fill: a.fill, layer: a.layer, node: nodeOf(a.root, k) })), nets, want };
}

/** The distance the classes of two nets ask for between them (pitches). */
function betweenOf(b: Pcb) {
  if (!b.between?.length) return null;
  const cls = new Map(b.nets.map((n) => [n.id, n.cls ?? ''])), list = b.between;
  return (p: string, q: string) => {
    const [x, y] = [cls.get(p), cls.get(q)];
    return x === undefined || y === undefined || p === q ? 0 : mm(list.reduce((d, k) => ((k.a === x && k.b === y) || (k.a === y && k.b === x) ? Math.max(d, k.clear) : d), 0));
  };
}

/** Whether two islands lie over each other. */
function overlap(a: Fill, b: Fill) {
  const p = boxOf({ pts: a.outer, r: 0 }), q = boxOf({ pts: b.outer, r: 0 });
  if (p.x1 < q.x0 || q.x1 < p.x0 || p.y1 < q.y0 || q.y1 < p.y0) return false;
  return a.outer.some((v) => covers(b, v)) || b.outer.some((v) => covers(a, v));
}
/** Whether a copper area's island covers a point. */
export const covers = (f: Fill, p: Pt) => inside(p, f.outer) && !f.holes.some((h) => inside(p, h));

// ---- currents in the tracks ----

/** One node with tracks: its joints, the track pieces between them and the solved network. */
type Mesh = { pieces: Piece[]; n: number; pads: Map<string, number>; inv: Float64Array | null; m: number };
export type Flow = Piece & { i: number };

function meshesOf(cu: Copper): Mesh[] {
  const out: Mesh[] = [];
  for (const [name, list] of cu.members) {
    const tracks = list.filter((x) => x.kind === 'track');
    if (!tracks.length) continue;
    const spots = list.filter((x) => x.kind !== 'track');
    const fills = cu.areas.filter((a) => a.node === name);
    // Joints: every pad and via, every area, and places along the tracks (joined where copper meets).
    const joints: { track?: Item; t: number }[] = [...spots, ...fills].map(() => ({ t: 0 }));
    const joins: [number, number][] = [];
    const onTrack = new Map<Item, number[]>(tracks.map((t) => [t, []]));
    const place = (t: Item, s: number) => {
      const l = onTrack.get(t)!, len = dist(t.pts[0], t.pts[1]) || 1e-9;
      const old = l.find((j) => Math.abs(joints[j].t - s) * len < 2e-3);
      if (old !== undefined) return old;
      l.push(joints.length);
      joints.push({ track: t, t: s });
      return joints.length - 1;
    };
    const idx = new Map(spots.map((x, k) => [x, k]));
    const firstPad = new Map<string, number>();
    spots.forEach((x, k) => {
      if (x.kind !== 'pad') return;
      const f = firstPad.get(x.ref);
      if (f === undefined) firstPad.set(x.ref, k);
      else joins.push([f, k]);
    });
    for (const x of list)
      for (const y of cu.index.near(x)) {
        if (y.k >= x.k || !(y.mask & x.mask) || cu.node.get(y.ref) !== name || gap(x, y) >= TOUCH) continue;
        if (x.kind === 'track' && y.kind === 'track') {
          const { s, t } = segSeg(x.pts[0], x.pts[1], y.pts[0], y.pts[1]);
          joins.push([place(x, s), place(y, t)]);
        } else if (x.kind === 'track' || y.kind === 'track') {
          const [t, s] = x.kind === 'track' ? [x, y] : [y, x];
          joins.push([idx.get(s)!, place(t, toSeg(s.c, t.pts[0], t.pts[1]).t)]);
        } else joins.push([idx.get(x)!, idx.get(y)!]);
      }
    fills.forEach((a, k) => {
      const j = spots.length + k, z = a.fill;
      for (const x of list) {
        if (x.kind !== 'track') covers(z, x.c) && joins.push([j, idx.get(x)!]);
        else for (const s of [0, 0.25, 0.5, 0.75, 1]) if (covers(z, at(x.pts[0], x.pts[1], s))) joins.push([j, place(x, s)]);
      }
    });
    const u = new Union(joints.length);
    for (const [a, b] of joins) u.join(a, b);
    // Joined places numbered 0…n−1.
    const num = new Map<number, number>();
    const id = (j: number) => { const r = u.find(j); return num.get(r) ?? num.set(r, num.size).get(r)!; };
    const pieces: Piece[] = [];
    for (const [t, l] of onTrack) {
      for (const s of [0, 1]) place(t, s);
      l.sort((a, b) => joints[a].t - joints[b].t);
      for (let k = 1; k < l.length; k++) {
        const [p, q] = [l[k - 1], l[k]];
        const [a, b] = [at(t.pts[0], t.pts[1], joints[p].t), at(t.pts[0], t.pts[1], joints[q].t)];
        if (dist(a, b) > 1e-6) pieces.push({ track: t.ref, w: 2 * t.r, mask: t.mask, a, b, u: -1, v: -1, sq: cu.square(t.mask), ...{ p, q } } as Piece & { p: number; q: number });
      }
    }
    for (let j = u.up.length; j < joints.length; j++) u.up.push(j);
    for (const x of pieces as (Piece & { p: number; q: number })[]) (x.u = id(x.p)), (x.v = id(x.q));
    const pads = new Map([...firstPad].map(([ref, k]) => [ref, id(k)]));
    const live = pieces.filter((x) => x.u !== x.v);
    out.push({ pieces: live, n: num.size, m: num.size - 1, pads, inv: solve(num.size, live) });
  }
  return out;
}

/** Inverse of the conductance matrix with the last joint as reference (null when there is nothing to solve). */
function solve(n: number, pieces: Piece[]): Float64Array | null {
  const m = n - 1;
  if (m < 1 || m > 900) return null;
  const a = new Float64Array(m * m), inv = new Float64Array(m * m);
  for (let i = 0; i < m; i++) inv[i * m + i] = 1;
  for (const p of pieces) {
    const g = p.w / (p.sq * dist(p.a, p.b));
    for (const [x, y] of [[p.u, p.v], [p.v, p.u]]) if (x < m) { a[x * m + x] += g; if (y < m) a[x * m + y] -= g; }
  }
  // Gauss–Jordan; a joint nothing leads to (all its pieces short-circuited) gets a small leak instead of a zero pivot.
  for (let k = 0; k < m; k++) {
    if (a[k * m + k] < 1e-9) a[k * m + k] += 1;
    const d = 1 / a[k * m + k];
    for (let j = 0; j < m; j++) (a[k * m + j] *= d), (inv[k * m + j] *= d);
    for (let i = 0; i < m; i++) {
      const f = a[i * m + k];
      if (i === k || !f) continue;
      for (let j = k; j < m; j++) a[i * m + j] -= f * a[k * m + j];
      for (let j = 0; j < m; j++) if (inv[k * m + j]) inv[i * m + j] -= f * inv[k * m + j];
    }
  }
  return inv;
}

/** The shortest way along the middle of the tracks of a node from one pad to another (mm), its changes of layer counted with
 *  `deep`, the depth of a layer by its bit; branches off it do not count. Undefined: no tracks lead there. */
export function wayBetween(cu: Copper, from: string, to: string, deep: (mask: number) => number): number | undefined {
  const name = cu.node.get(from);
  if (!name || cu.node.get(to) !== name) return undefined;
  const list = cu.members.get(name) ?? [];
  // Tracks meet where their middle lines do. Copper that only touches (the lines of a tight meander) is a way as well for the
  // current, but not one that a signal's length is measured on: it is used only if nothing else leads there.
  return walk(cu, list, from, to, deep, 1e-3) ?? walk(cu, list, from, to, deep, Infinity);
}
function walk(cu: Copper, list: Item[], from: string, to: string, deep: (mask: number) => number, off: number): number | undefined {
  type Step = { to: string; mm: number; mask: number };
  const ways = new Map<string, Step[]>(), put = (a: string, b: string, mm: number, mask = 0) => { for (const [u, v] of [[a, b], [b, a]]) (ways.get(u) ?? ways.set(u, []).get(u)!).push({ to: v, mm, mask }); };
  const places = new Map<Item, Map<string, number>>();
  const place = (t: Item, s: number) => { const key = `${t.ref}@${s.toFixed(5)}`; (places.get(t) ?? places.set(t, new Map()).get(t)!).set(key, s); return key; };
  for (const x of list) {
    const near = [...cu.index.near(x)].filter((y) => y !== x && y.kind === 'track' && y.mask & x.mask && cu.node.get(y.ref) === cu.node.get(x.ref) && gap(x, y) < TOUCH);
    if (x.kind === 'track') {
      for (const y of near) {
        if (y.k >= x.k) continue;
        const { s, t } = segSeg(x.pts[0], x.pts[1], y.pts[0], y.pts[1]), d = dist(at(x.pts[0], x.pts[1], s), at(y.pts[0], y.pts[1], t));
        if (d <= off) put(place(x, s), place(y, t), toMm(d));
      }
    } else {
      const ends = near.map((y) => { const t = toSeg(x.c, y.pts[0], y.pts[1]).t; return { y, t, d: dist(x.c, at(y.pts[0], y.pts[1], t)) }; }), mid = ends.filter((e) => e.d <= 1e-3);
      for (const e of mid.length ? mid : ends) put(`=${x.ref}`, place(e.y, e.t), toMm(e.d));
    }
  }
  for (const [t, l] of places) {
    const row = [...l].sort((a, b) => a[1] - b[1]), len = toMm(dist(t.pts[0], t.pts[1]));
    for (let i = 1; i < row.length; i++) put(row[i - 1][0], row[i][0], (row[i][1] - row[i - 1][1]) * len, t.mask);
  }
  const best = new Map<string, number>(), open: { at: string; mask: number; mm: number }[] = [{ at: `=${from}`, mask: 0, mm: 0 }];
  while (open.length) {
    let k = 0;
    for (let i = 1; i < open.length; i++) if (open[i].mm < open[k].mm) k = i;
    const [now] = open.splice(k, 1), key = `${now.at}|${now.mask}`;
    if (now.at === `=${to}`) return now.mm;
    if ((best.get(key) ?? Infinity) <= now.mm) continue;
    best.set(key, now.mm);
    for (const w of ways.get(now.at) ?? []) open.push({ at: w.to, mask: w.mask || now.mask, mm: now.mm + w.mm + (w.mask && now.mask && now.mask !== w.mask ? Math.abs(deep(now.mask) - deep(w.mask)) : 0) });
  }
  return undefined;
}

/** The current in every piece of track; `into`: what flows into the copper at each pad (A), by `part.pin`. */
export function trackFlows(cu: Copper, into: Record<string, number>): Flow[] {
  cu.meshes ??= meshesOf(cu);
  const out: Flow[] = [];
  for (const { pieces, n, m, pads, inv } of cu.meshes) {
    const src = new Float64Array(n);
    let most = 0;
    for (const [ref, j] of pads) { src[j] += into[ref] ?? 0; most = Math.max(most, Math.abs(into[ref] ?? 0)); }
    if (!inv || most < 1e-9) { for (const p of pieces) out.push({ ...p, i: 0 }); continue; }
    const v = new Float64Array(n);
    for (let j = 0; j < m; j++) if (src[j]) for (let i = 0; i < m; i++) v[i] += inv[i * m + j] * src[j];
    // What is left of the solver's rounding is no current.
    const tiny = Math.max(1e-7, most * 1e-4);
    for (const p of pieces) {
      const i = ((v[p.u] - v[p.v]) * p.w) / (p.sq * dist(p.a, p.b));
      out.push({ ...p, i: Math.abs(i) > tiny ? i : 0 });
    }
  }
  return out;
}

/** Human name of a pin or a declared net on it. */
export function nodeName(c: Circuit, cu: Copper, node: string) {
  const id = [...(cu.nets.get(node) ?? [])][0];
  return (id && c.pcb!.nets.find((n) => n.id === id)?.name) || node.replace(/^n:/, '');
}
