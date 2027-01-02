// Design rule check: what on the board a maker could not build, or would build wrong: copper of different nets too near or
// touching, tracks and rings too thin, holes too near each other, copper at the edge, missing connections, parts on top of
// each other, tracks that lead nowhere.
import type { Circuit, Pt } from '../circuit';
import { PART } from '../parts';
import { overlap, area } from '../place';
import type { PartInst } from '../circuit';
import { apart, copperOf, type Copper, type Item } from './copper';
import { edgeOf } from './edge';
import { offBoard } from './footprints';
import { at, boxOf, dist, gap, inside, midway, toSeg } from './geom';
import { airwires } from './ratsnest';
import { lengthsOf } from './length';
import { apartRun, pairDims, pairsOf } from './pair';
import { cutOf, impedance, type Cut } from './impedance';
import { textLines } from './strokes';
import { depthOf, holesMeet, kindOf, thickness } from './stack';
import { BIT, CHECKS, classOf, layersOf, mm, roomAt, toMm, type Layer, type Pcb, type Rule } from './types';

/** `refs`: the copper or parts it is about; `value`/`least`: measured and allowed (mm). */
export type Violation = { rule: Rule; severity: 'error' | 'warning'; at: Pt; refs: string[]; value?: number; least?: number };

const made = new WeakMap<Copper, { key: string; list: Violation[]; waived: Violation[] }>();
/** By what a finding is known again once it is accepted (`Pcb.waived`). */
export const nameOfFinding = (v: Violation) => `${v.rule}:${[...v.refs].sort().join()}`;
/** What breaks the rules. */
export const drc = (c: Circuit): Violation[] => findings(c).list;
/** What breaks the rules, and what does so but was accepted. */
export function findings(c: Circuit): { list: Violation[]; waived: Violation[] } {
  const cu = copperOf(c), key = JSON.stringify(c.parts.map((p) => [p.id, p.p])), old = made.get(cu);
  if (old?.key === key) return old;
  const b = c.pcb!, ok = new Set(b.waived), all = check(c, cu).flatMap((v) => { const w = b.checks?.[v.rule]; return w === 'off' ? [] : [w ? { ...v, severity: w } : v]; });
  const now = { key, list: all.filter((v) => !ok.has(nameOfFinding(v))), waived: all.filter((v) => ok.has(nameOfFinding(v))) };
  made.set(cu, now);
  return now;
}

/** Where declared nets are joined on one node: each time a pad of the one, a pad of the other, and the place their copper
 *  meets (of the ways between them, where a track is met farthest from its ends). */
function shortsOf(cu: Copper, node: string): { p: string; q: string; spot: Pt }[] {
  const list = cu.members.get(node)!, net = (x: Item) => (x.kind === 'pad' ? cu.want.get(x.ref) : undefined), out: { p: string; q: string; spot: Pt }[] = [];
  const pads = list.filter(net), known = new Set([net(pads[0])]);
  // From the pads of one net outwards; a net that is met goes on from its own pads.
  const from = new Map<Item, Item | null>(), queue: Item[] = [], start = (n: unknown) => { for (const x of pads) if (net(x) === n && !from.has(x)) from.set(x, null), queue.push(x); };
  start(net(pads[0]));
  for (let k = 0; k < queue.length; k++) {
    const x = queue[k];
    for (const y of cu.index.near(x)) {
      if (from.has(y) || !(x.mask & y.mask) || cu.node.get(y.ref) !== node || gap(x, y) >= 1e-3) continue;
      from.set(y, x);
      const n = net(y);
      if (!n || known.has(n)) { queue.push(y); continue; }
      let spot = y.c, best = 0.05, first = y;
      for (let a: Item = y, b = from.get(a); b; a = b, b = from.get(a)) {
        const p = midway(a, b), far = [a, b].map((t) => (t.kind === 'track' ? Math.min(...t.pts.map((e) => dist(e, p))) : 0)), inner = 10 * Math.min(...far) + Math.max(...far);
        if (inner > best) (best = inner), (spot = p);
        first = b;
      }
      known.add(n), from.set(y, null), queue.push(y), start(n);
      out.push({ p: first.ref, q: y.ref, spot });
    }
  }
  // Nets joined by a filled area or by the metal of a part.
  for (const x of pads) if (!known.has(net(x))) known.add(net(x)), out.push({ p: pads[0].ref, q: x.ref, spot: x.c });
  return out;
}

function check(c: Circuit, cu: Copper): Violation[] {
  const b = c.pcb!, r = b.rules, out: Violation[] = [], eps = 1e-3, rim = edgeOf(b);
  // Two declared nets on one piece of copper: shown where a track of the one meets the other.
  for (const [node, nets] of cu.nets) {
    if (nets.size < 2) continue;
    for (const { p, q, spot } of shortsOf(cu, node)) out.push({ rule: 'short', severity: 'error', at: spot, refs: [p, q] });
  }
  const told = new Set<string>(), want = (rule: Rule) => (b.checks?.[rule] ?? CHECKS[rule][0]) !== 'off';
  const netsOf = (ref: string) => [...(cu.nets.get(cu.node.get(ref) ?? '') ?? [])].flatMap((id) => b.nets.filter((n) => n.id === id));
  // The thinnest track each class allows, by node.
  const thin = new Map<string, number>();
  if (b.classes?.some((k) => k.min)) for (const [node, ids] of cu.nets) for (const id of ids) thin.set(node, Math.max(thin.get(node) ?? 0, classOf(b, b.nets.find((n) => n.id === id)).min ?? 0));
  // Vias burnt by laser may be smaller than drilled ones: 0.1 mm with 0.075 mm of copper round them.
  const tiny = new Set(b.vias.filter((v) => kindOf(b, { ...v, hole: toMm(v.h) }) === 'micro').map((v) => v.id));
  const roomy = b.rooms?.some((q) => q.track !== undefined) ? { rooms: b.rooms.filter((q) => q.track !== undefined) } : null, layerOf = (bit: number): Layer => layersOf(b).find((l) => BIT[l] & bit)!;
  // Layers some nets have to stay off.
  if (b.classes?.some((k) => k.only)) for (const t of b.tracks) {
    const k = netsOf(t.id).map((n) => classOf(b, n)).find((q) => q.only && !q.only.includes(t.layer));
    if (k) out.push({ rule: 'layer', severity: 'error', at: at(t.a, t.b, 0.5), refs: [t.id, k.name] });
  }
  for (const x of cu.items) {
    // Too near: copper of different nodes on the same layer.
    for (const y of cu.index.near(x, cu.most)) {
      if (y.k >= x.k) continue;
      if (x.mask & y.mask && cu.node.get(x.ref) !== cu.node.get(y.ref) && !(x.kind === 'pad' && y.kind === 'pad' && x.ref.split('.')[0] === y.ref.split('.')[0])) {
        const g = toMm(gap(x, y)), least = toMm(apart(cu, x, y));
        // Strokes of a text: told about once.
        const key = x.kind === 'text' || y.kind === 'text' ? [x.ref, y.ref].sort().join() : '';
        if (g < least - eps && !(key && told.has(key))) told.add(key), out.push({ rule: 'clearance', severity: 'error', at: midway(x, y), refs: [x.ref, y.ref], value: Math.max(0, g), least });
      }
      if (x.hole && y.hole && (x.kind === 'via' || y.kind === 'via') && holesMeet(x.mask, y.mask)) {
        const g = toMm(dist(x.c, y.c) - x.hole / 2 - y.hole / 2);
        if (g < r.holes - eps) out.push({ rule: 'holes', severity: 'error', at: at(x.c, y.c, 0.5), refs: [x.ref, y.ref], value: Math.max(0, g), least: r.holes });
      }
    }
    const here = x.kind === 'track' && roomy ? roomAt(roomy, x.c, layerOf(x.mask))?.track : undefined, slim = here ?? Math.max(r.min, thin.get(cu.node.get(x.ref) ?? '') ?? 0);
    if (x.kind === 'track' && toMm(2 * x.r) < slim - eps) out.push({ rule: 'width', severity: 'error', at: x.c, refs: [x.ref], value: toMm(2 * x.r), least: slim });
    const least = tiny.has(x.ref) ? { hole: Math.min(r.hole, 0.1), ring: Math.min(r.ring, 0.075) } : r;
    if (x.hole && toMm(x.hole) < least.hole - eps) out.push({ rule: 'drill', severity: 'error', at: x.c, refs: [x.ref], value: toMm(x.hole), least: least.hole });
    if (x.kind === 'pad' && x.hole) {
      // From the middle of the hole to the pad's nearest side.
      const side = x.pts.length < 3 ? x.r : x.r + Math.min(...x.pts.map((p, k) => toSeg(x.c, p, x.pts[(k + 1) % x.pts.length]).d)), ring = toMm(side - x.hole / 2);
      if (ring < r.ring - eps) out.push({ rule: 'ring', severity: 'error', at: x.c, refs: [x.ref], value: Math.max(0, ring), least: r.ring });
    }
    if (x.kind === 'via' && toMm(x.r - x.hole! / 2) < least.ring - eps) out.push({ rule: 'ring', severity: 'error', at: x.c, refs: [x.ref], value: toMm(x.r - x.hole! / 2), least: least.ring });
    const room = toMm(rim.room(x, mm(r.edge) + 0.1));
    // Pins off the board are told about with their part.
    if (room < r.edge - eps && !(x.kind === 'pad' && room < 0) && !(x.kind === 'text' && told.has(x.ref))) told.add(x.ref), out.push({ rule: 'edge', severity: room < -eps ? 'error' : 'warning', at: x.kind === 'track' ? x.pts.reduce((m, p) => (rim.room({ pts: [p], r: 0 }) < rim.room({ pts: [m], r: 0 }) ? p : m)) : x.c, refs: [x.ref], value: Math.max(0, room), least: r.edge });
    if (x.kind === 'text' && 2 * x.r < mm(r.min) - 1e-4 && !told.has(`w${x.ref}`)) told.add(`w${x.ref}`), out.push({ rule: 'width', severity: 'error', at: x.c, refs: [x.ref], value: toMm(2 * x.r), least: r.min });
    // Tracks that end nowhere, vias that join nothing.
    if (x.kind === 'track') {
      for (const p of x.pts) {
        const on = [...cu.index.near({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }, 0.001)].some((y) => y !== x && y.mask & x.mask && (y.kind === 'track' ? toSeg(p, y.pts[0], y.pts[1]).d < y.r + 1e-3 : gap({ pts: [p], r: 0 }, y) < 1e-3));
        if (!on && !cu.areas.some((a) => a.node === cu.node.get(x.ref) && a.layer === x.mask)) out.push({ rule: 'dangling', severity: 'warning', at: p, refs: [x.ref] });
      }
    }
    if (x.kind === 'via' && layersOf(b).length > 1) {
      let mask = 0;
      for (const y of cu.index.near(x)) if (y !== x && gap(x, y) < 1e-3) mask |= y.mask;
      for (const a of cu.areas) if (a.node === cu.node.get(x.ref)) mask |= a.layer;
      const layers = layersOf(b).filter((l) => mask & BIT[l]).length;
      if (layers < 2) out.push({ rule: 'dangling', severity: 'warning', at: x.c, refs: [x.ref] });
    }
  }
  // A drill makes a hole about ten times as deep as it is wide, a laser one as deep as it is wide; so does the plating.
  if (want('deep')) for (const v of b.vias) {
    const hole = toMm(v.h), kind = kindOf(b, { ...v, hole }), micro = kind === 'micro', deep = (kind === 'through' ? thickness(b) : depthOf(b, v, micro)) / hole, most = micro ? 1 : 10;
    if (deep > most * 1.02) out.push({ rule: 'deep', severity: 'warning', at: v, refs: [v.id], value: deep, least: most });
  }
  for (const w of airwires(c)) out.push({ rule: 'missing', severity: 'warning', at: at(w.a, w.b, 0.5), refs: [w.net.id, w.from.slice(2), w.to.slice(2)] });
  // Parts: on top of each other, or with pins off the board.
  // (An askew part of an imported board has its pads askew and its drawing straight: its area says nothing.)
  // Print on pads: solder does not take there.
  if (want('silk')) for (const t of b.texts ?? []) if (t.layer === 'FS' || t.layer === 'BS') {
    const mask = t.layer === 'FS' ? BIT.F : BIT.B;
    let worst: { x: Item; g: number } | null = null;
    for (const l of textLines(t)) for (let k = 1; k < l.length; k++) {
      const s = { pts: [l[k - 1], l[k]], r: mm(t.w) / 2 };
      for (const x of cu.index.near(boxOf(s), mm(r.silk))) if (x.kind === 'pad' && x.mask & mask) { const g = toMm(gap(s, x)); if (g < Math.max(r.silk - eps, 1e-6) && !(worst && worst.g <= g)) worst = { x, g }; }
    }
    if (worst) out.push({ rule: 'silk', severity: 'warning', at: worst.x.c, refs: [t.id, worst.x.ref], value: Math.max(0, worst.g), least: r.silk });
  }
  // Two pieces of track that meet in less than a right angle.
  if (want('angle')) for (const x of cu.items) if (x.kind === 'track') for (const y of cu.index.near(x)) {
    if (y.kind !== 'track' || y.k >= x.k || y.mask !== x.mask) continue;
    for (const i of [0, 1]) for (const j of [0, 1]) {
      const [p, q] = [x.pts[i], y.pts[j]], [u, v] = [x.pts[1 - i], y.pts[1 - j]];
      if (dist(p, q) > 1e-3 || cu.items.some((o) => o.kind !== 'track' && o.mask & x.mask && gap({ pts: [p], r: 0 }, o) < 1e-3)) continue;
      const turn = (Math.acos(Math.max(-1, Math.min(1, ((u.x - p.x) * (v.x - q.x) + (u.y - p.y) * (v.y - q.y)) / (dist(p, u) * dist(q, v))))) * 180) / Math.PI;
      if (turn > 1 && turn < 89) out.push({ rule: 'angle', severity: 'warning', at: p, refs: [x.ref, y.ref], value: turn, least: 90 });
    }
  }
  // Holes and cut-outs beside the board: nothing is made there.
  if (want('outside')) for (const k of b.cuts ?? []) if (!k.pts.some((p) => inside(p, rim.ring))) out.push({ rule: 'outside', severity: 'error', at: k.pts[0], refs: [`c:${k.id}`] });
  // Limits of the classes: length of a net, its vias, how even a pair is.
  if (b.classes?.some((k) => k.most !== undefined || k.vias !== undefined || k.skew !== undefined)) {
    const long = new Map(lengthsOf(c).map((n) => [n.id, n])), spot = (id: string) => cu.items.find((x) => x.kind === 'track' && netsOf(x.ref).some((n) => n.id === id))?.c ?? { x: b.w / 2, y: b.h / 2 };
    for (const n of b.nets) {
      const k = classOf(b, n), l = long.get(n.id);
      if (!l) continue;
      if (k.most !== undefined && l.mm > k.most + eps) out.push({ rule: 'length', severity: 'error', at: spot(n.id), refs: [n.id], value: l.mm, least: k.most });
      if (k.vias !== undefined && l.vias > k.vias) out.push({ rule: 'vias', severity: 'warning', at: spot(n.id), refs: [n.id], value: l.vias, least: k.vias });
    }
    for (const { p, n } of pairsOf(b)) {
      const skew = classOf(b, p).skew, [l, m] = [long.get(p.id), long.get(n.id)];
      if (skew === undefined || !l?.mm || !m?.mm) continue;
      const [x, y] = l.run && m.run ? [l.run.mm, m.run.mm] : [l.mm, m.mm];
      if (Math.abs(x - y) > skew + eps) out.push({ rule: 'skew', severity: 'error', at: spot(x < y ? p.id : n.id), refs: [p.id, n.id], value: Math.abs(x - y), least: skew });
    }
  }
  // Groups of nets that arrive together.
  for (const g of b.match ?? []) {
    const all = lengthsOf(c).filter((n) => g.nets.includes(n.id) && n.tracks);
    if (!all.length || (g.goal === undefined && all.length < 2)) continue;
    const goal = g.goal ?? Math.max(...all.map((n) => n.mm));
    for (const n of all) if (n.mm < goal - g.tol - eps || n.mm > goal + g.tol + eps) out.push({ rule: 'match', severity: 'error', at: cu.items.find((x) => x.kind === 'track' && netsOf(x.ref).some((q) => q.id === n.id))?.c ?? { x: b.w / 2, y: b.h / 2 }, refs: [n.id, g.name], value: n.mm, least: goal });
  }
  if (b.classes?.some((k) => k.loose !== undefined)) for (const q of pairsOf(b)) {
    const most = classOf(b, q.p).loose, run = most === undefined ? null : apartRun(c, q);
    if (run && run.mm > most! + eps) out.push({ rule: 'loose', severity: 'warning', at: run.at, refs: [q.p.id, q.n.id], value: run.mm, least: most });
  }
  if (want('ohms') && layersOf(b).length > 1 && b.classes?.some((k) => k.ohms)) for (const o of offOhms(b, netsOf)) out.push(o);
  const askew = (p: PartInst) => Object.values(p.pads ?? {}).some((e) => (e.turn ?? 0) % 90);
  const own = c.parts.filter((p) => PART[p.type] && !offBoard(p.type)), areas = own.map(area);
  own.forEach((p, i) => {
    const pads = cu.items.filter((x) => x.kind === 'pad' && x.ref.startsWith(`${p.id}.`));
    if (pads.some((x) => rim.room(x, 0.01) < 0)) out.push({ rule: 'outside', severity: 'error', at: { x: p.x, y: p.y }, refs: [p.id] });
    for (let j = 0; j < i; j++) if (!askew(p) && !askew(own[j]) && (own[j].side ?? '') === (p.side ?? '') && overlap(areas[i], areas[j], r.parts ? -mm(r.parts) + 1e-4 : 0.05)) {
      const [m, n] = [areas[i], areas[j]], away = toMm(Math.max(0, Math.hypot(Math.max(0, m.x0 - n.x1, n.x0 - m.x1), Math.max(0, m.y0 - n.y1, n.y0 - m.y1))));
      if (r.parts && away >= r.parts - eps) continue;
      out.push({ rule: 'overlap', severity: 'warning', at: { x: (Math.max(m.x0, n.x0) + Math.min(m.x1, n.x1)) / 2, y: (Math.max(m.y0, n.y0) + Math.min(m.y1, n.y1)) / 2 }, refs: [own[j].id, p.id], ...(r.parts && { value: away, least: r.parts }) });
    }
  });
  return out;
}

const known = new Map<string, number>();
/** Impedance of a cut, kept: it takes a few milliseconds. */
function ohmsOf(cut: Cut): number {
  const key = JSON.stringify(cut);
  let z = known.get(key);
  if (z === undefined) { const q = impedance(cut); known.set(key, (z = q.diff ?? q.z)); if (known.size > 300) known.delete(known.keys().next().value!); }
  return z;
}
/** Tracks whose width gives another impedance than their class asks for (more than a tenth off): once for each net, layer and
 *  width. Short pieces that lead to a pad do not count. */
function offOhms(b: Pcb, netsOf: (ref: string) => Pcb['nets']): Violation[] {
  const sums = new Map<string, { net: Pcb['nets'][0]; layer: Layer; w: number; long: number; best: Pcb['tracks'][0] }>(), pairs = new Map(pairsOf(b).flatMap((q) => [[q.p.id, q], [q.n.id, q]] as const)), out: Violation[] = [];
  for (const t of b.tracks) {
    const net = netsOf(t.id)[0];
    if (!net || !classOf(b, net).ohms) continue;
    const key = `${net.id}|${t.layer}|${t.w}`, long = toMm(dist(t.a, t.b)), s = sums.get(key);
    if (!s) sums.set(key, { net, layer: t.layer, w: t.w, long, best: t });
    else { s.long += long; if (long > toMm(dist(s.best.a, s.best.b))) s.best = t; }
  }
  for (const s of sums.values()) {
    if (s.long < 3) continue;
    const want = classOf(b, s.net).ohms!, pair = pairs.get(s.net.id), z = ohmsOf(cutOf(b, s.layer, { w: toMm(s.w), ...(pair && { gap: pairDims(b, pair).gap }) }));
    if (Math.abs(z - want) > want * 0.1) out.push({ rule: 'ohms', severity: 'warning', at: at(s.best.a, s.best.b, 0.5), refs: [s.best.id, s.net.id], value: z, least: want });
  }
  return out;
}
