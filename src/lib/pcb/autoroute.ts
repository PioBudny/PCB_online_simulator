// The autorouter: lays the missing connections one after another, the short ones first. A net that finds no way takes up the
// tracks in its way (only those laid in this run) and their nets get another turn, at a rising price, so that two nets do
// not go on throwing each other out. At the end every net is laid once more, now that the others are there, if that is shorter.
import type { Circuit } from '../circuit';
import { copperOf, type Item } from './copper';
import { drc } from './drc';
import { apply, chainOf, kindsOf, merge, type Line, type Plan, type ViaSize } from './router';
import { airwires, family } from './ratsnest';
import { dist } from './geom';
import { Space, search, stops, type Found } from './search';
import { BIT, classOf, layersOf, mm, snap, spanMask, trackOn, type Net, type Pcb } from './types';

export type Progress = { done: number; total: number; left: number };
export type Routed = { pcb: Pcb; laid: number; left: number };
const VIA_COST = 7;

const lengthOf = (b: Pcb, ids: ReadonlySet<string>) => b.tracks.reduce((n, t) => (ids.has(t.id) ? n + dist(t.a, t.b) : n), 0) + b.vias.reduce((n, v) => (ids.has(v.id) ? n + VIA_COST : n), 0);

/** Runs in steps (each `yield` is a place to draw the page or stop); returns the routed board. */
export function* autoroute(c: Circuit, o: { nets?: ReadonlySet<string>; polish?: boolean } = {}): Generator<Progress, Routed> {
  const zones = c.pcb!.zones, work: Circuit = { parts: c.parts, wires: [], pcb: structuredClone(c.pcb!) };
  work.pcb!.zones = [];
  const b = work.pcb!, r = b.rules, layers = layersOf(b);
  // The via of the net's class, and the board's own kinds that the autorouter may use.
  const own: ViaSize[] = (b.viaTypes ?? []).filter((t) => t.auto).map((t) => ({ d: snap(mm(t.d)), h: snap(mm(t.h)), ...(t.from && t.to && { from: t.from, to: t.to }) }));
  const viasOf = (n: Net) => { const k = classOf(b, n); return kindsOf([{ d: snap(mm(k.via)), h: snap(mm(k.drill)) }, ...own], VIA_COST); };
  /** Tracks and vias laid here, by net. */
  const laid = new Map<string, Set<string>>(), owner = new Map<string, string>(), rips = new Map<string, number>();
  const wanted = (n: Net) => !o.nets || o.nets.has(n.id);
  const rip = (net: string) => {
    const ids = laid.get(net) ?? new Set();
    b.tracks = b.tracks.filter((t) => !ids.has(t.id));
    b.vias = b.vias.filter((v) => !ids.has(v.id));
    for (const id of ids) owner.delete(id);
    laid.set(net, new Set());
  };
  // Ids stay different while tracks come and go.
  let serial = 0;
  const lay = (net: string, f: Found, most: number) => {
    const cls = classOf(b, byId.get(net)), widthOn = (l: Line['layer']) => Math.min(most, snap(mm(trackOn(cls, l))));
    const add: Line[] = f.legs.flatMap((l) => l.pts.slice(1).map((p, k) => ({ layer: l.layer, w: widthOn(l.layer), a: l.pts[k], b: p })));
    const plan: Plan = { ok: true, add, vias: f.vias, moved: [], remove: [], hits: [], end: f.end.p };
    const ids = new Set(apply(b, plan)), mine = laid.get(net) ?? laid.set(net, new Set()).get(net)!;
    for (const x of [...b.tracks, ...b.vias]) if (ids.has(x.id)) { x.id = `${x.id[0]}${100000 + serial++}`; mine.add(x.id); owner.set(x.id, net); }
  };
  /** The width of its class; a wide one may get as narrow as a signal where there is no room. */
  const layersFor = (n: Net) => { const k = classOf(b, n).only, l = k ? layers.filter((q) => k.includes(q)) : layers; return l.length ? l : layers; };
  const widths = (n: Net) => { const w = Math.max(...layersFor(n).map((l) => trackOn(classOf(b, n), l))); return w > r.track ? [snap(mm(w)), snap(mm(r.track))] : [snap(mm(w))]; };
  /** Lays one missing connection of a net; false when there is no way. `hard`: without taking up other nets. */
  const connect = (net: Net, hard: boolean): boolean => {
    const cu = copperOf(work), wire = airwires(work).filter((a) => a.net === net || a.net.id === net.id).sort((p, q) => dist(p.a, p.b) - dist(q.a, q.b))[0];
    if (!wire) return true;
    const items = (n: string) => stops(cu.members.get(n)!), from = items(wire.from), to = items(wire.to), space = new Space(work, family(cu, wire.from));
    const opts = { layers: layersFor(net), vias: viasOf(net), lanes: true };
    for (const w of widths(net)) for (const margin of [4, 1000]) {
      const f = search(space, from, to, { ...opts, w, margin });
      if (f) return lay(net.id, f, w), true;
    }
    if (hard) return false;
    const w = widths(net).at(-1)!, price = (x: Item) => (owner.has(x.ref) ? 12 + 20 * (rips.get(owner.get(x.ref)!) ?? 0) : 0);
    const f = search(space, from, to, { ...opts, w, margin: 1000, soft: price });
    if (!f) return false;
    const hit = new Set<string>();
    for (const l of f.legs) for (let k = 1; k < l.pts.length; k++) for (const x of space.hits({ pts: [l.pts[k - 1], l.pts[k]], r: w / 2 }, BIT[l.layer])) hit.add(owner.get(x.ref) ?? '');
    for (const v of f.vias) for (const x of space.viaHits(v, v.d, v.h, spanMask(v)) ?? []) hit.add(owner.get(x.ref) ?? '');
    if (hit.has('')) return false;
    for (const n of hit) { rip(n); rips.set(n, (rips.get(n) ?? 0) + 1); queue.push(n); }
    lay(net.id, f, w);
    return true;
  };

  // Nets that a copper area joins come last: the area does most of the work.
  const poured = new Set(zones.map((z) => z.net)), byId = new Map(b.nets.map((n) => [n.id, n]));
  const start = airwires(work).filter((a) => wanted(a.net)), total = start.length;
  const near = new Map<string, number>();
  for (const a of start) near.set(a.net.id, Math.min(near.get(a.net.id) ?? Infinity, dist(a.a, a.b)));
  const order = [...near].sort((p, q) => p[1] - q[1]).map(([id]) => id);
  let queue = order.filter((id) => !poured.has(id));
  const missing = () => airwires(work).filter((a) => wanted(a.net) && !poured.has(a.net.id)).length;
  let best = { left: missing(), pcb: structuredClone(b) }, tries = 0;
  const failed = new Map<string, number>(), most = 40 + queue.length * 8;
  while (queue.length && tries < most) {
    const id = queue.shift()!, net = byId.get(id)!;
    for (let ok = true; ok && airwires(work).some((a) => a.net.id === id); ) {
      ok = connect(net, false);
      tries++;
      if (!ok) { const n = (failed.get(id) ?? 0) + 1; failed.set(id, n); if (n < 3 && queue.length) queue.push(id); }
      const left = missing();
      if (left < best.left) best = { left, pcb: structuredClone(b) };
      yield { done: Math.max(0, total - left), total, left };
    }
    queue = [...new Set(queue)];
  }
  if (missing() > best.left) Object.assign(b, structuredClone(best.pcb));

  // The copper areas are filled now; what they do not reach gets tracks.
  b.zones = zones;
  if (zones.length) for (const id of order.filter((n) => poured.has(n))) {
    for (let ok = true, n = 0; ok && n < 60 && airwires(work).some((a) => a.net.id === id); n++) {
      ok = connect(byId.get(id)!, true);
      yield { done: total, total, left: airwires(work).filter((a) => wanted(a.net)).length };
    }
  }
  if (o.polish !== false) for (const id of order) {
    const ids = laid.get(id);
    if (!ids?.size) continue;
    const before = structuredClone({ tracks: b.tracks, vias: b.vias }), was = lengthOf(b, ids), left = airwires(work).length, mine = new Set(ids);
    rip(id);
    for (let ok = true, n = 0; ok && n < 60 && airwires(work).some((a) => a.net.id === id); n++) ok = connect(byId.get(id)!, true);
    if (airwires(work).length > left || lengthOf(b, laid.get(id)!) > was - 0.05) {
      for (const x of laid.get(id)!) owner.delete(x);
      Object.assign(b, before);
      laid.set(id, mine);
      for (const x of mine) owner.set(x, id);
    }
    yield { done: total, total, left };
  }
  merge(b);
  // Plain numbers again.
  const used = new Set([...c.pcb!.tracks, ...c.pcb!.vias].map((x) => x.id));
  for (const [list, p] of [[b.tracks, 't'], [b.vias, 'v']] as const) { let n = 1; for (const x of list) if (x.id.length > 6) { while (used.has(`${p}${n}`)) n++; used.add((x.id = `${p}${n}`)); } }
  const left = airwires(work).filter((a) => wanted(a.net)).length;
  return { pcb: b, laid: total - left, left };
}

/** All of it at once (examples, tests). */
export function routeAll(c: Circuit, o?: Parameters<typeof autoroute>[1]): Routed {
  const g = autoroute(c, o);
  for (;;) { const s = g.next(); if (s.done) return s.value; }
}

/** The board with one of these tracks or vias laid anew, so that it breaks fewer rules; null: no such way is found. The
 *  whole run between two pads or vias goes, and only the connections that are missing then are laid. */
export function layAgain(c: Circuit, ids: string[]): Pcb | null {
  const cu = copperOf(c), bad = (x: Circuit) => drc(x).filter((v) => v.severity === 'error').length, was = bad(c), open = airwires(c);
  let best: Pcb | null = null, least = was;
  for (const id of ids) {
    const v = c.pcb!.vias.find((x) => x.id === id), gone = new Set(v ? [id] : []);
    const run = (t: string) => { for (const q of chainOf(cu, t)?.ids ?? [t]) gone.add(q); };
    if (v) { for (const t of c.pcb!.tracks) if ([t.a, t.b].some((p) => dist(p, v) < 1e-3) && cu.node.get(t.id) === cu.node.get(id)) run(t.id); } else run(id);
    const b = structuredClone(c.pcb!);
    b.tracks = b.tracks.filter((t) => !gone.has(t.id)), b.vias = b.vias.filter((x) => !gone.has(x.id));
    const now = { ...c, pcb: b }, missing = airwires(now), count = (l: typeof open, n: string) => l.filter((a) => a.net.id === n).length, nets = new Set(missing.map((a) => a.net.id).filter((n) => count(missing, n) > count(open, n)));
    const done = nets.size ? routeAll(now, { nets }).pcb : b, next = { ...c, pcb: done }, errors = bad(next);
    if (airwires(next).length <= open.length && errors < least) best = done, least = errors;
  }
  return best;
}
