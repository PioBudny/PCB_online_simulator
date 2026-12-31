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
import { at, dist, gap, segSeg, toSeg } from './geom';
import { airwires } from './ratsnest';
import { BIT, layersOf, mm, toMm } from './types';

export type Rule = 'short' | 'clearance' | 'width' | 'ring' | 'holes' | 'edge' | 'missing' | 'overlap' | 'outside' | 'dangling';
/** `refs`: the copper or parts it is about; `value`/`least`: measured and allowed (mm). */
export type Violation = { rule: Rule; severity: 'error' | 'warning'; at: Pt; refs: string[]; value?: number; least?: number };

/** Where two shapes are nearest. */
function between(a: Item, b: Item): Pt {
  let best = { d: Infinity, p: a.c };
  const n = (x: Item) => (x.pts.length < 3 ? 1 : x.pts.length);
  for (let i = 0; i < n(a); i++) for (let j = 0; j < n(b); j++) {
    const [p, q] = [a.pts[i], a.pts[(i + 1) % a.pts.length]], [r, s] = [b.pts[j], b.pts[(j + 1) % b.pts.length]], g = segSeg(p, q, r, s);
    if (g.d < best.d) best = { d: g.d, p: at(at(p, q, g.s), at(r, s, g.t), 0.5) };
  }
  return best.p;
}

const made = new WeakMap<Copper, { key: string; list: Violation[] }>();
export function drc(c: Circuit): Violation[] {
  const cu = copperOf(c), key = JSON.stringify(c.parts.map((p) => [p.id, p.p])), old = made.get(cu);
  if (old?.key === key) return old.list;
  const list = check(c, cu);
  made.set(cu, { key, list });
  return list;
}

function check(c: Circuit, cu: Copper): Violation[] {
  const b = c.pcb!, r = b.rules, out: Violation[] = [], eps = 1e-3, rim = edgeOf(b);
  // Two declared nets on one piece of copper: shown where a track of the one meets the other.
  for (const [node, nets] of cu.nets) {
    if (nets.size < 2) continue;
    const pads = cu.members.get(node)!.filter((x) => x.kind === 'pad' && cu.want.has(x.ref)), first = cu.want.get(pads[0].ref)!;
    const other = pads.find((x) => cu.want.get(x.ref) !== first)!;
    out.push({ rule: 'short', severity: 'error', at: other.c, refs: [pads[0].ref, other.ref] });
  }
  const told = new Set<string>();
  for (const x of cu.items) {
    // Too near: copper of different nodes on the same layer.
    for (const y of cu.index.near(x, cu.most)) {
      if (y.k >= x.k) continue;
      if (x.mask & y.mask && cu.node.get(x.ref) !== cu.node.get(y.ref) && x.ref.split('.')[0] !== y.ref.split('.')[0]) {
        const g = toMm(gap(x, y)), least = toMm(apart(cu, x, y));
        // Strokes of a text: told about once.
        const key = x.kind === 'text' || y.kind === 'text' ? [x.ref, y.ref].sort().join() : '';
        if (g < least - eps && !(key && told.has(key))) told.add(key), out.push({ rule: 'clearance', severity: 'error', at: between(x, y), refs: [x.ref, y.ref], value: Math.max(0, g), least });
      }
      if (x.hole && y.hole && (x.kind === 'via' || y.kind === 'via')) {
        const g = toMm(dist(x.c, y.c) - x.hole / 2 - y.hole / 2);
        if (g < r.holes - eps) out.push({ rule: 'holes', severity: 'error', at: at(x.c, y.c, 0.5), refs: [x.ref, y.ref], value: Math.max(0, g), least: r.holes });
      }
    }
    if (x.kind === 'track' && toMm(2 * x.r) < r.min - eps) out.push({ rule: 'width', severity: 'error', at: x.c, refs: [x.ref], value: toMm(2 * x.r), least: r.min });
    if (x.kind === 'via' && toMm(x.r - x.hole! / 2) < r.ring - eps) out.push({ rule: 'ring', severity: 'error', at: x.c, refs: [x.ref], value: toMm(x.r - x.hole! / 2), least: r.ring });
    const room = toMm(rim.room(x, mm(r.edge) + 0.1));
    // Pins off the board are told about with their part.
    if (room < r.edge - eps && !(x.kind === 'pad' && room < 0) && !(x.kind === 'text' && told.has(x.ref))) told.add(x.ref), out.push({ rule: 'edge', severity: 'warning', at: x.kind === 'track' ? x.pts.reduce((m, p) => (rim.room({ pts: [p], r: 0 }) < rim.room({ pts: [m], r: 0 }) ? p : m)) : x.c, refs: [x.ref], value: Math.max(0, room), least: r.edge });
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
  for (const w of airwires(c)) out.push({ rule: 'missing', severity: 'warning', at: at(w.a, w.b, 0.5), refs: [w.net.id, w.from.slice(2), w.to.slice(2)] });
  // Parts: on top of each other, or with pins off the board.
  // (An askew part of an imported board has its pads askew and its drawing straight: its area says nothing.)
  const askew = (p: PartInst) => Object.values(p.pads ?? {}).some((e) => (e.turn ?? 0) % 90);
  const own = c.parts.filter((p) => PART[p.type] && !offBoard(p.type)), areas = own.map(area);
  own.forEach((p, i) => {
    const pads = cu.items.filter((x) => x.kind === 'pad' && x.ref.startsWith(`${p.id}.`));
    if (pads.some((x) => rim.room(x, 0.01) < 0)) out.push({ rule: 'outside', severity: 'error', at: { x: p.x, y: p.y }, refs: [p.id] });
    for (let j = 0; j < i; j++) if (!askew(p) && !askew(own[j]) && (own[j].side ?? '') === (p.side ?? '') && overlap(areas[i], areas[j], 0.05)) {
      const [m, n] = [areas[i], areas[j]];
      out.push({ rule: 'overlap', severity: 'warning', at: { x: (Math.max(m.x0, n.x0) + Math.min(m.x1, n.x1)) / 2, y: (Math.max(m.y0, n.y0) + Math.min(m.y1, n.y1)) / 2 }, refs: [own[j].id, p.id] });
    }
  });
  return out;
}
