import { expect, test } from 'vitest';
import { empty, newPart, pinPositions, type Circuit, type Pt } from '../circuit';
import { copperOf } from './copper';
import { drc } from './drc';
import { apply, dragTrack, dragVia, finish, follow, joins, loops, merge, relay, route, tiesOf, viaPlan, type From, type Mode } from './router';
import { airwires, declare } from './ratsnest';
import { emptyPcb, mm, type Layer } from './types';

const VIA = { d: mm(0.8), h: mm(0.4) }, W = mm(0.25);
/** `parts`: id → [type, x, y, rot, fp]. */
function board(parts: Record<string, [string, number, number, number?, string?]>, layers: 1 | 2 | 4 = 2): Circuit {
  const c = { ...empty(), pcb: emptyPcb(32, 24, layers) };
  for (const [id, [type, x, y, rot = 0, fp]] of Object.entries(parts)) c.parts.push({ ...newPart(c, type, x, y), id, rot, ...(fp && { fp }) });
  return c;
}
const pin = (c: Circuit, ref: string): Pt => { const p = pinPositions(c.parts.find((q) => q.id === ref.split('.')[0])!).find((q) => q.id === ref.split('.')[1])!; return { x: p.x, y: p.y }; };
const from = (c: Circuit, ref: string, layer: Layer = 'F', w = W): From => ({ p: pin(c, ref), layer, w, node: copperOf(c).node.get(ref) });
const draw = (c: Circuit, a: string, b: string, layer: Layer = 'F', mode: Mode = 'push') => {
  const item = copperOf(c).items.find((x) => x.ref === b);
  const p = route(c, from(c, a, layer), pin(c, b), item, { mode, diagonal: false, via: VIA });
  if (p.ok) apply(c.pcb!, p);
  return p;
};
const joined = (c: Circuit, a: string, b: string) => copperOf(c).node.get(a) === copperOf(c).node.get(b);
const errors = (c: Circuit) => drc(c).filter((v) => ['short', 'clearance', 'edge', 'holes', 'dangling'].includes(v.rule));

test('a free line has one 45° bend', () => {
  const c = board({ R1: ['resistor', 3, 3], R2: ['resistor', 12, 10] });
  const p = draw(c, 'R1.b', 'R2.a');
  expect(p.add).toHaveLength(2);
  expect(joined(c, 'R1.b', 'R2.a')).toBe(true);
  expect(errors(c)).toEqual([]);
});

test('walks around pads of other nets', () => {
  const c = board({ J1: ['header4', 10, 5], R1: ['resistor', 4, 5], R2: ['resistor', 18, 5] });
  const p = draw(c, 'R1.b', 'R2.a', 'F', 'around');
  expect(p.ok).toBe(true);
  expect(p.add.length).toBeGreaterThan(2);
  expect(errors(c)).toEqual([]);
  expect(joined(c, 'R1.b', 'R2.a')).toBe(true);
  expect(joined(c, 'R1.b', 'J1.1')).toBe(false);
  // Every piece runs at a multiple of 45°.
  for (const t of c.pcb!.tracks) { const [dx, dy] = [Math.abs(t.a.x - t.b.x), Math.abs(t.a.y - t.b.y)]; expect(dx < 1e-3 || dy < 1e-3 || Math.abs(dx - dy) < 2e-3).toBe(true); }
});

test('pushes a track aside', () => {
  // R1–R2 runs straight across; the new track needs that place.
  const c = board({ T1: ['testpoint', 4, 10], T2: ['testpoint', 20, 10], T3: ['testpoint', 8, 10.4], T4: ['testpoint', 16, 10.4] });
  c.parts[2].y = 10.5; c.parts[3].y = 10.5;
  c.parts[2].x = 9; c.parts[3].x = 15;
  c.parts[0].y = c.parts[1].y = 11.5;
  draw(c, 'T1.p', 'T2.p');
  expect(c.pcb!.tracks).toHaveLength(1);
  // T5–T6 lies on the way of T1–T2 between them.
  c.parts.push({ ...newPart(c, 'testpoint', 8, 13.5), id: 'T5' }, { ...newPart(c, 'testpoint', 16, 13.5), id: 'T6' });
  const mid = route(c, from(c, 'T5.p'), { x: 9.5, y: 11.6 }, undefined, { mode: 'push', diagonal: true, via: VIA });
  expect(mid.ok).toBe(true);
  expect(mid.moved.length).toBeGreaterThan(1);
  apply(c.pcb!, mid);
  expect(errors(c).filter((v) => v.rule !== 'dangling')).toEqual([]);
  expect(joined(c, 'T1.p', 'T2.p')).toBe(true);
});

test('finishes through the other layer when the way is closed', () => {
  const c = board({ T1: ['testpoint', 4, 10], T2: ['testpoint', 20, 10] });
  c.pcb!.tracks.push({ id: 't1', layer: 'F', w: W, a: { x: 12, y: 0.4 }, b: { x: 12, y: 23.6 } });
  declare(c, 'T1.p', 'T2.p');
  expect(airwires(c)).toHaveLength(1);
  const p = finish(c, from(c, 'T1.p'), undefined, { via: VIA })!;
  // Pads go through the board, so the back is free all the way or with vias.
  apply(c.pcb!, p);
  expect(joined(c, 'T1.p', 'T2.p')).toBe(true);
  expect(airwires(c)).toHaveLength(0);
  expect(errors(c).filter((v) => v.refs[0] !== 't1')).toEqual([]);
});

test('a surface-mount pad on the other side needs a via', () => {
  const c = board({ R1: ['resistor', 5, 5, 0, '0805'], R2: ['resistor', 15, 9, 0, '0805'] });
  c.parts[1].side = 'b';
  declare(c, 'R1.b', 'R2.b');
  const p = finish(c, from(c, 'R1.b'), undefined, { via: VIA })!;
  expect(p.vias).toHaveLength(1);
  apply(c.pcb!, p);
  expect(joined(c, 'R1.b', 'R2.b')).toBe(true);
  expect(errors(c)).toEqual([]);
});

test('a new way takes the place of the old one', () => {
  const c = board({ T1: ['testpoint', 4, 10], T2: ['testpoint', 20, 10] });
  draw(c, 'T1.p', 'T2.p');
  const one = route(c, from(c, 'T1.p'), { x: 12, y: 15 }, undefined, { mode: 'push', diagonal: true, via: VIA });
  const added = new Set(apply(c.pcb!, one));
  const two = route(c, { ...from(c, 'T1.p'), p: one.end }, pin(c, 'T2.p'), copperOf(c).items.find((x) => x.ref === 'T2.p'), { mode: 'push', diagonal: false, via: VIA });
  apply(c.pcb!, two).forEach((id) => added.add(id));
  const gone = loops(c, added);
  expect(gone).toEqual(['t1']);
  apply(c.pcb!, { ...two, add: [], moved: [], vias: [], remove: gone });
  expect(joined(c, 'T1.p', 'T2.p')).toBe(true);
  merge(c.pcb!);
  expect(errors(c)).toEqual([]);
});

test('a dragged track keeps its neighbours at 45° and what it joins', () => {
  const c = board({ T1: ['testpoint', 4, 10], T2: ['testpoint', 20, 10] });
  c.pcb!.tracks.push({ id: 't1', layer: 'F', w: W, a: { x: 4, y: 10 }, b: { x: 6, y: 12 } }, { id: 't2', layer: 'F', w: W, a: { x: 6, y: 12 }, b: { x: 18, y: 12 } }, { id: 't3', layer: 'F', w: W, a: { x: 18, y: 12 }, b: { x: 20, y: 10 } });
  const p = dragTrack(c, 't2', { x: 11, y: 14 }, 'push')!;
  expect(p.ok).toBe(true);
  apply(c.pcb!, p);
  expect(c.pcb!.tracks).toHaveLength(3);
  expect(c.pcb!.tracks.some((t) => t.a.y === 14 && t.b.y === 14)).toBe(true);
  expect(joined(c, 'T1.p', 'T2.p')).toBe(true);
  // A single track between two pads: bends appear at both ends.
  const d = board({ T1: ['testpoint', 4, 10], T2: ['testpoint', 20, 10] });
  draw(d, 'T1.p', 'T2.p');
  apply(d.pcb!, dragTrack(d, 't1', { x: 11, y: 14 }, 'push')!);
  expect(d.pcb!.tracks).toHaveLength(3);
  expect(joined(d, 'T1.p', 'T2.p')).toBe(true);
  expect(errors(d)).toEqual([]);
});

test('a dragged via and a dragged part take their tracks along', () => {
  const c = board({ R1: ['resistor', 5, 5, 0, '0805'], R2: ['resistor', 15, 9, 0, '0805'] });
  c.parts[1].side = 'b';
  declare(c, 'R1.b', 'R2.b');
  apply(c.pcb!, finish(c, from(c, 'R1.b'), undefined, { via: VIA })!);
  const p = dragVia(c, 'v1', { x: 12, y: 14 })!;
  expect(p.ok).toBe(true);
  apply(c.pcb!, p);
  expect(joined(c, 'R1.b', 'R2.b')).toBe(true);
  const before = structuredClone(c), ties = tiesOf(c, new Set(['R1']));
  expect(ties).toHaveLength(1);
  c.parts[0].x = 8; c.parts[0].y = 12; c.parts[0].rot = 1;
  const f = follow(before, c, ties, true);
  expect(f.lost).toBe(0);
  c.pcb!.tracks = f.tracks; c.pcb!.vias = f.vias;
  expect(joined(c, 'R1.b', 'R2.b')).toBe(true);
  expect(errors(c)).toEqual([]);
});

test('a via needs room on every layer', () => {
  const c = board({ R1: ['resistor', 5, 5, 0, '0805'] });
  c.pcb!.tracks.push({ id: 't1', layer: 'B', w: W, a: { x: 1, y: 10 }, b: { x: 20, y: 10 } });
  expect(viaPlan(c, { x: 8, y: 10 }, copperOf(c).node.get('R1.a'), VIA).ok).toBe(false);
  expect(viaPlan(c, { x: 8, y: 12 }, copperOf(c).node.get('R1.a'), VIA).ok).toBe(true);
});

test('a part turned all the way round keeps its legs apart', () => {
  for (const type of ['led', 'resistor']) {
    const c = board({ T1: ['testpoint', 4, 10], D1: [type, 11, 10, 0, '1206'], T2: ['testpoint', 18, 10] }), [a, b] = c.parts[1].type === 'led' ? ['a', 'k'] : ['a', 'b'];
    draw(c, 'T1.p', `D1.${a}`), draw(c, `D1.${b}`, 'T2.p');
    let now = c;
    for (let k = 0; k < 8; k++) {
      const next = { ...now, parts: now.parts.map((p) => (p.id === 'D1' ? { ...p, rot: (p.rot + 1) % 4 } : p)) }, ties = tiesOf(now, new Set(['D1']));
      let f = follow(now, next, ties, true), then: Circuit = { ...next, pcb: { ...now.pcb!, tracks: f.tracks, vias: f.vias } };
      if (joins(now, then)) (f = relay(now, next, ties)), (then = { ...next, pcb: { ...now.pcb!, tracks: f.tracks, vias: f.vias } });
      expect([type, k, f.lost, joins(now, then)]).toEqual([type, k, 0, false]);
      expect([type, k, joined(then, 'T1.p', `D1.${a}`), joined(then, 'T2.p', `D1.${b}`), joined(then, 'T1.p', 'T2.p')]).toEqual([type, k, true, true, false]);
      now = then;
    }
  }
});
