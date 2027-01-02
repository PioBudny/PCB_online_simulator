// What a board maker's order page asks about a board, and what to look at before ordering it with parts.
import { boughtAs } from '../bom';
import { fitted, type Circuit } from '../circuit';
import { PART } from '../parts';
import { edgeOf } from './edge';
import { footprintOf, offBoard } from './footprints';
import { MASKS, finishOf, stackOf, thickness } from './stack';
import { toMm } from './types';

export function orderOf(c: Circuit) {
  const b = c.pcb!, ring = edgeOf(b).ring, size = (k: 'x' | 'y') => +toMm(Math.max(...ring.map((p) => p[k])) - Math.min(...ring.map((p) => p[k]))).toFixed(2);
  const parts = c.parts.filter((p) => PART[p.type] && !offBoard(p.type) && p.type !== 'hole' && fitted(c, p)), smd = (id: (typeof parts)[0]) => footprintOf(id).pads.every((q) => !q.drill);
  const least = (l: number[]) => (l.length ? +toMm(Math.min(...l)).toFixed(3) : undefined), cu = stackOf(b).cu;
  return {
    w: size('x'), h: size('y'), layers: b.layers, thick: +thickness(b).toFixed(2), /** µm */ copper: Math.round(cu[0] * 1000), inner: cu.length > 2 ? Math.round(cu[1] * 1000) : undefined,
    mask: MASKS[b.stack?.mask ?? 'green']?.name ?? 'green', finish: finishOf(b).name,
    track: least(b.tracks.map((t) => t.w)), hole: least([...b.vias.map((v) => v.h), ...c.parts.filter((p) => PART[p.type] && !offBoard(p.type)).flatMap((p) => footprintOf(p).pads.flatMap((q) => (q.drill ? [q.drill] : [])))]),
    smd: parts.filter(smd).length, tht: parts.filter((p) => !smd(p)).length, kinds: new Set(parts.map(boughtAs)).size, sides: new Set(parts.map((p) => p.side ?? 'f')).size,
    /** Parts with no LCSC number, and those whose number was written for another value or case. */
    bare: parts.filter((p) => !p.buy?.lcsc).map((p) => p.id), stale: parts.filter((p) => p.buy?.of && p.buy.of !== boughtAs(p)).map((p) => p.id),
  };
}
