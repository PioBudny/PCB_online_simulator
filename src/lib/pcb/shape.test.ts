// The board's own shape, openings, texts, changed pads and net classes: in the copper, the rules, the router and files.
import { expect, test } from 'vitest';
import type { Circuit, PartInst } from '../circuit';
import { clean } from '../share';
import { routeAll } from './autoroute';
import { copperOf, covers } from './copper';
import { drc } from './drc';
import { Edge, edgeOf, rounded } from './edge';
import { padShape } from './copper';
import { footprintOf } from './footprints';
import { gap } from './geom';
import { setLayers } from './layers';
import { strokesOf, textLines } from './strokes';
import { classOf, emptyPcb, mm, toMm, type Pcb } from './types';

const r = (id: string, x: number, y: number, more: Partial<PartInst> = {}): PartInst => ({ id, type: 'resistor', x, y, rot: 0, p: { resistance: 1000 }, fp: '0805', ...more });
const board = (parts: PartInst[], pcb: Partial<Pcb>): Circuit => ({ parts, wires: [], pcb: { ...emptyPcb(20, 12), ...pcb } });
const two = [r('R1', 3, 6), r('R2', 17, 6)], net = [{ id: 'n1', name: 'A', pins: ['R1.b', 'R2.a'] }];

test('corners are rounded, and copper is measured to the real edge', () => {
  const square = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }], round = rounded(square, 2);
  for (const p of round) expect(Math.hypot(p.x - 2, p.y - 2)).toBeCloseTo(2, 2); // a square rounded all the way is a circle
  const e = new Edge({ w: 10, h: 10, round: 3, cuts: [{ id: 'c1', pts: [{ x: 5, y: 5 }], r: 1 }] });
  expect(e.has({ x: 0.2, y: 0.2 })).toBe(false);
  expect(e.has({ x: 5, y: 5.5 })).toBe(false);
  expect(e.room({ pts: [{ x: 5, y: 7 }], r: 0.25 })).toBeCloseTo(0.75, 2);
  expect(e.room({ pts: [{ x: 5, y: 8.5 }], r: 0.25 })).toBeCloseTo(1.25, 2);
  expect(e.room({ pts: [{ x: 3, y: 5 }, { x: 7, y: 5 }], r: 0.1 })).toBeLessThan(0); // across the hole
});

test('the autorouter goes round a slot, areas stay off its rim', () => {
  const cuts = [{ id: 'c1', pts: [{ x: 10, y: -1 }, { x: 10, y: 9 }], r: 0.5 }];
  const c = board(two, { cuts, nets: structuredClone(net) }), done = routeAll(c);
  expect(done.left).toBe(0);
  const now = { ...c, pcb: done.pcb };
  expect(drc(now)).toEqual([]);
  expect(Math.max(...done.pcb.tracks.flatMap((t) => [t.a.y, t.b.y]))).toBeGreaterThan(9.5);
  const z = board(two, { cuts, nets: structuredClone(net), zones: [{ id: 'z1', layer: 'F', net: 'n1', pts: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }] }] });
  const areas = copperOf(z).areas;
  expect(areas.some((a) => covers(a.fill, { x: 10, y: 5 }))).toBe(false);
  for (const a of areas) for (const p of a.fill.outer) expect(edgeOf(z.pcb!).room({ pts: [p], r: 0 })).toBeGreaterThan(mm(0.5) - 2e-3);
});

test('a net of a high voltage class keeps its larger distance from everything', () => {
  const nets = [{ id: 'n1', name: 'A', pins: ['R1.b', 'R2.a'], cls: 'hv' }, { id: 'n2', name: 'B', pins: ['R3.a'] }];
  const c = board([...two, r('R3', 10, 6.4)], { nets });
  expect(classOf(c.pcb!, nets[0]).clear).toBe(2.5);
  const done = routeAll(c), now = { ...c, pcb: done.pcb }, cu = copperOf(now);
  expect(done.left).toBe(0);
  for (const x of cu.items.filter((q) => q.kind === 'track')) for (const y of cu.items.filter((q) => q.ref.startsWith('R3'))) expect(toMm(gap(x, y))).toBeGreaterThan(2.499);
  expect(done.pcb.tracks.some((t) => Math.abs(toMm(t.w) - 0.5) < 1e-3)).toBe(true);
  // The same tracks 1 mm from another net break the rule only in this class.
  const near = board([...two, r('R3', 10, 5)], { nets, tracks: [{ id: 't1', layer: 'F', w: 0.2, a: { x: 5, y: 6 }, b: { x: 15, y: 6 } }, { id: 't2', layer: 'F', w: 0.2, a: { x: 3.36, y: 6 }, b: { x: 5, y: 6 } }] });
  expect(drc(near).some((v) => v.rule === 'clearance' && v.least === 2.5)).toBe(true);
  expect(drc({ ...near, pcb: { ...near.pcb!, nets: nets.map(({ cls, ...n }) => n) } }).some((v) => v.rule === 'clearance')).toBe(false);
});

test('a pad changed by hand changes the copper, and full copper joins it to an area without spokes', () => {
  const plain = r('R1', 5, 6), big = { ...plain, pads: { 0: { w: 1.2, h: 1.2, shape: 'round' as const, drill: 0.4 } } };
  expect(footprintOf(big).pads[0]).toMatchObject({ w: 1.2, drill: 0.4, shape: 'round' });
  expect(footprintOf(big).pads[1]).toEqual(footprintOf(plain).pads[1]);
  expect(padShape(big, footprintOf(big).pads[0]).r).toBeCloseTo(0.6);
  expect(copperOf(board([big], {})).items.filter((x) => x.hole)).toHaveLength(1);
  const zones = [{ id: 'z1', layer: 'F' as const, net: 'n1', pts: [{ x: 1, y: 1 }, { x: 9, y: 1 }, { x: 9, y: 11 }, { x: 1, y: 11 }] }], nets = [{ id: 'n1', name: 'A', pins: ['R1.a'] }];
  const edgeCovered = (pads?: PartInst['pads']) => { const c = board([{ ...plain, pads }], { zones, nets }), p = copperOf(c).items[0]; return copperOf(c).areas.some((a) => covers(a.fill, { x: p.x0 - 0.05, y: p.y0 - 0.05 })); };
  expect(edgeCovered()).toBe(false);
  expect(edgeCovered({ 0: { join: 'solid' } })).toBe(true);
  expect(copperOf(board([{ ...plain, pads: { 0: { join: 'none' } } }], { zones, nets })).areas).toHaveLength(0);
});

test('texts are strokes; in copper they join what they touch', () => {
  expect(strokesOf('Hg', 1)).toHaveLength(5);
  expect(strokesOf('ż', 1).length).toBe(strokesOf('z', 1).length + 1);
  const xs = strokesOf('Test', 2).flat().map((p) => p.y);
  expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(2, 1);
  const t = { x: 5, y: 5, text: 'L', size: 5, rot: 0, layer: 'F' as const };
  expect(textLines({ ...t, layer: 'B' })[0][0].x - 5).toBeCloseTo(5 - textLines(t)[0][0].x);
  const c = board([], { texts: [{ ...t, id: 's1', text: '-', w: 0.3, size: 5 }], tracks: [{ id: 't1', layer: 'F', w: 0.1, a: { x: 5, y: 2 }, b: { x: 5, y: 8 } }] }), cu = copperOf(c);
  expect(cu.node.get('s1')).toBe(cu.node.get('t1'));
  expect(setLayers({ ...c.pcb!, texts: [{ ...c.pcb!.texts![0], layer: '1' }] }, 2).texts![0].layer).toBe('FS');
});

test('files: everything comes back, and nonsense is left out', () => {
  const pcb: Partial<Pcb> = {
    shape: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 10, y: 12 }], round: 0.5, cuts: [{ id: 'c1', pts: [{ x: 10, y: 5 }], r: 0.6 }], nets: [{ ...net[0], cls: 'k1' }],
    texts: [{ id: 's1', x: 5, y: 5, text: 'Wersja 1\n„ż”', size: 1.5, w: 0.2, rot: 90, layer: 'FS' }], classes: [{ id: 'k1', name: 'Zegar', track: 0.3, clear: 0.3, via: 0.6, drill: 0.3 }],
  };
  const c = board([{ ...two[0], pads: { 1: { w: 0.8 } } }, two[1]], pcb), back = clean({ pcb: JSON.parse(JSON.stringify(c)) }).pcb;
  expect(back.pcb).toEqual(c.pcb);
  expect(back.parts[0].pads).toEqual({ 1: { w: 0.8 } });
  const bad = clean({ pcb: { ...c, parts: [{ ...two[0], pads: { 1: { w: 'x' }, 9: { w: 1 } } }], pcb: { ...c.pcb, shape: [{ x: 'a' }], cuts: [{ pts: [] }], texts: [{ x: 1, y: 1, text: '  ' }], classes: [{ id: '' }], stack: 7 } } }).pcb;
  for (const k of ['shape', 'cuts', 'texts', 'classes', 'stack'] as const) expect(bad.pcb![k]).toBeUndefined();
  expect(bad.pcb!.nets[0].cls).toBeUndefined();
  expect(bad.parts[0].pads).toBeUndefined();
});

test('a hole beside the board is an error, one that crosses its edge is a notch', () => {
  const found = (x: number) => drc(board([], { cuts: [{ id: 'c1', pts: [{ x, y: 6 }], r: 1 }] })).filter((v) => v.rule === 'outside');
  expect(found(30)).toMatchObject([{ severity: 'error', refs: ['c:c1'] }]);
  expect(found(10)).toEqual([]);
});
