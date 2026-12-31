// Teardrops: their shape, where they are put, and that they keep off other copper.
import { expect, test } from 'vitest';
import type { Circuit } from '../circuit';
import { copperOf } from './copper';
import { fabFiles } from './fab';
import { gap, inside } from './geom';
import { asTear, dropAt, TEAR } from './teardrop';
import { cleanPcb } from '../share';
import { emptyPcb, mm, type Pcb } from './types';

const area = (p: { x: number; y: number }[]) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;
const bare = (o: Partial<Pcb>): Circuit => ({ parts: [], wires: [], pcb: { ...emptyPcb(20, 20), tear: { ...TEAR }, ...o } });
const via = (id: string, x: number, y = 5) => ({ id, x, y, d: mm(1.6), h: mm(0.8) });

test('a teardrop runs from the sides of a round pad to the sides of the track, straight or bent', () => {
  const pad = { pts: [{ x: 0, y: 0 }], r: 1 }, o = { x: 0, y: 0 }, end = { x: 5, y: 0 };
  const plain = dropAt(pad, o, end, 0.2, { ...TEAR, curved: false, width: 100, length: 50, long: 10, wide: 10 })!;
  expect(Math.max(...plain.pts.map((p) => p.x))).toBeCloseTo(2, 3); // half the pad past its edge
  expect(plain.pts.filter((p) => p.x > 1.99).map((p) => Math.abs(p.y))).toEqual([expect.closeTo(0.1, 6), expect.closeTo(0.1, 6)]);
  expect(Math.max(...plain.pts.map((p) => p.y))).toBeCloseTo(1, 2);
  expect(Math.min(...plain.pts.map((p) => p.x))).toBeGreaterThan(-0.01);
  const bent = dropAt(pad, o, end, 0.2, { ...TEAR, curved: true, width: 100, length: 50, long: 10, wide: 10 })!;
  expect(area(bent.pts)).toBeLessThan(area(plain.pts));
  expect(bent.pts.every((p) => inside({ x: p.x * 0.999 + 0.0005, y: p.y * 0.99 }, plain.hull))).toBe(true);
  // A track as wide as the pad, or one that ends in it, needs none; a short piece gets a short one.
  expect(dropAt(pad, o, end, 1.9, TEAR)).toBe(null);
  expect(dropAt(pad, o, { x: 0.8, y: 0 }, 0.2, TEAR)).toBe(null);
  expect(Math.max(...dropAt(pad, o, { x: 1.1, y: 0 }, 0.2, TEAR)!.pts.map((p) => p.x))).toBeCloseTo(1.1, 6);
});

test('one at each end of a track between two vias, on both sides of a via in the middle of one', () => {
  const t = { id: 't1', layer: 'F' as const, w: mm(0.25), a: { x: 3, y: 5 }, b: { x: 9, y: 5 } };
  expect(copperOf(bare({ tracks: [t], vias: [via('v1', 3), via('v2', 9)] })).drops.map((d) => d.to)).toEqual(['v1', 'v2']);
  expect(copperOf(bare({ tracks: [t], vias: [via('v1', 6)] })).drops).toHaveLength(2);
  expect(copperOf(bare({ tracks: [t], vias: [via('v1', 3)], tear: { ...TEAR, vias: false } })).drops).toEqual([]);
  expect(copperOf(bare({ tracks: [t], vias: [via('v1', 3)], tear: undefined })).drops).toEqual([]);
  const wide = { ...t, id: 't2', w: mm(1), a: { x: 9, y: 5 }, b: { x: 9, y: 9 } };
  expect(copperOf(bare({ tracks: [t, wide] })).drops).toEqual([]);
  expect(copperOf(bare({ tracks: [t, wide], tear: { ...TEAR, joins: true } })).drops.map((d) => [d.track, d.to])).toEqual([['t1', 't2']]);
});

test('it gets smaller or is left out beside other copper, and a foreign area keeps off it', () => {
  const t = { id: 't1', layer: 'F' as const, w: mm(0.25), a: { x: 3, y: 5 }, b: { x: 9, y: 5 } };
  const with_ = (y: number) => copperOf(bare({ tracks: [t, { id: 't2', layer: 'F', w: mm(0.25), a: { x: 3.4, y: 5 + y }, b: { x: 9, y: 5 + y } }], vias: [via('v1', 3)] }));
  const size = (y: number) => { const cu = with_(y), d = cu.drops.find((q) => q.track === 't1'); if (!d) return 0; expect(gap({ pts: d.hull, r: 0 }, cu.items.find((x) => x.ref === 't2')!)).toBeGreaterThanOrEqual(mm(0.2) - 1e-6); return area(d.pts); };
  const [free, close, tight] = [size(2), size(0.28), size(0.2)];
  expect(close).toBeLessThan(free);
  expect(tight).toBeLessThanOrEqual(close);
  const cu = copperOf(bare({ tracks: [t], vias: [via('v1', 3)], nets: [{ id: 'n1', name: 'GND', pins: [] }], zones: [{ id: 'z1', layer: 'F', pts: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }], net: 'n1' }] } as Partial<Pcb>));
  for (const a of cu.areas) for (const q of cu.drops[0].hull) expect(inside(q, a.fill.outer) && !a.fill.holes.some((h) => inside(q, h))).toBe(false);
});

test('they are in the copper files, and their settings survive a link', () => {
  const c = bare({ tracks: [{ id: 't1', layer: 'F', w: mm(0.25), a: { x: 3, y: 5 }, b: { x: 9, y: 5 } }], vias: [via('v1', 3)] });
  const top = (x: Circuit) => fabFiles(x, 'x').find((f) => f.name === 'x-F_Cu.gtl')!.data;
  expect(top(c)).toContain('G36*');
  expect(top({ ...c, pcb: { ...c.pcb!, tear: undefined } })).not.toContain('G36*');
  expect(cleanPcb(JSON.parse(JSON.stringify(c.pcb)), []).tear).toEqual(TEAR);
  expect(asTear({ length: 900, width: 80, joins: true })).toEqual({ ...TEAR, width: 80, joins: true });
});
