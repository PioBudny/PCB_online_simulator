import { expect, test } from 'vitest';
import type { Circuit } from '../circuit';
import { copperOf, padShape } from './copper';
import { drc } from './drc';
import { footprintOf } from './footprints';
import { dist, gap } from './geom';
import { apply } from './router';
import { BIT, emptyPcb, mm, toMm, type Pcb } from './types';
import { gridOptions, MOST_VIAS, viaGrid, viasIn } from './viagrid';

const whole = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 16 }, { x: 0, y: 16 }];
const board = (pcb: Partial<Pcb> = {}): Circuit => ({
  parts: [], wires: [],
  pcb: {
    ...emptyPcb(20, 16),
    nets: [{ id: 'n1', name: 'GND', pins: [] }, { id: 'n2', name: 'SIG', pins: [] }],
    zones: [{ id: 'z1', layer: 'F', net: 'n1', pts: whole }, { id: 'z2', layer: 'B', net: 'n1', pts: whole }], ...pcb,
  },
});
const grid = { x: 2.54, y: 2.54, d: 0.6, h: 0.3, stagger: false }, box: [{ x: number; y: number }, { x: number; y: number }] = [{ x: 4, y: 4 }, { x: 10, y: 8 }];
const with_ = (c: Circuit, p: Parameters<typeof apply>[1]): Circuit => { const pcb = structuredClone(c.pcb!); apply(pcb, p); return { ...c, pcb }; };

test('a grid over a rectangle: in its middle, in equal steps, of the net of the copper there, without errors', () => {
  const c = board(), { plan, net } = viaGrid(c, { box }, grid);
  expect(net?.name).toBe('GND');
  expect(plan.vias).toHaveLength(6 * 4);
  const xs = [...new Set(plan.vias.map((v) => v.x))].sort((a, b) => a - b);
  expect(xs[0] - 4).toBeCloseTo(10 - xs.at(-1)!);
  xs.slice(1).forEach((x, k) => expect(x - xs[k]).toBeCloseTo(1));
  expect(plan.vias.every((v) => v.net === 'n1' && toMm(v.d) > 0.59 && toMm(v.h) < 0.31)).toBe(true);
  const after = with_(c, plan);
  expect(drc(after)).toEqual([]);
  expect(viasIn(after, whole, 'n1')).toHaveLength(24);
});

test('staggered rows stand half a step aside and stay inside', () => {
  const { plan } = viaGrid(board(), { box }, { ...grid, stagger: true }), rows = new Map<number, number[]>();
  for (const v of plan.vias) rows.set(v.y, [...(rows.get(v.y) ?? []), v.x]);
  const [a, b] = [...rows.values()];
  expect((((b[0] - a[0]) % 1) + 1) % 1).toBeCloseTo(0.5);
  for (const v of plan.vias) { expect(v.x - v.d / 2).toBeGreaterThanOrEqual(4 - 1e-3); expect(v.x + v.d / 2).toBeLessThanOrEqual(10 + 1e-3); }
});

test('the grid goes round tracks of other nets', () => {
  const c = board({ tracks: [{ id: 't1', layer: 'F', w: mm(0.25), a: { x: 2, y: 6 }, b: { x: 12, y: 6 } }] }), { plan } = viaGrid(c, { box }, { ...grid, x: 1, y: 1 });
  expect(plan.vias.length).toBeGreaterThan(50);
  for (const v of plan.vias) expect(gap({ pts: [v], r: v.d / 2 }, { pts: [{ x: 2, y: 6 }, { x: 12, y: 6 }], r: mm(0.125) })).toBeGreaterThan(mm(0.2) - 1e-3);
  expect(drc(with_(c, plan)).filter((v) => v.rule === 'short' || v.rule === 'clearance')).toEqual([]);
});

test('laid again in the same place it takes the place of the old one; vias of tracks stay', () => {
  const c = with_(board(), viaGrid(board(), { zone: 'z1' }, { ...grid, x: 5, y: 5 }).plan), old = c.pcb!.vias.length;
  expect(old).toBeGreaterThan(50);
  const held = c.pcb!.vias[0];
  c.pcb!.tracks.push({ id: 't1', layer: 'F', w: mm(0.25), a: { x: held.x, y: held.y }, b: { x: held.x + 1, y: held.y } });
  const { plan } = viaGrid({ ...c, pcb: { ...c.pcb! } }, { zone: 'z1' }, { ...grid, x: 10, y: 10 }), after = with_(c, plan);
  expect(plan.remove).toHaveLength(old - 1);
  expect(after.pcb!.vias.length).toBeLessThan(old / 2);
  expect(after.pcb!.vias.some((v) => v.id === held.id)).toBe(true);
});

test('in the heat pad of a chip: small vias that stay inside it and join the copper below', () => {
  const c: Circuit = { ...board(), parts: [{ id: 'Q1', type: 'npn_220', x: 10, y: 8, rot: 0, p: {}, fp: 'DPAK' }] };
  const pads = footprintOf(c.parts[0]).pads, k = pads.reduce((m, p, i) => (p.w * p.h > pads[m].w * pads[m].h ? i : m), 0), at = { part: 'Q1', pad: k };
  c.pcb!.nets[0].pins.push(`Q1.${pads[k].pin}`);
  const o = gridOptions(c, at, grid), { plan } = viaGrid(c, at, o), shape = padShape(c.parts[0], pads[k]);
  expect(plan.vias.length).toBeGreaterThan(6);
  for (const v of plan.vias) expect(gap({ pts: [v], r: v.d / 2 }, shape)).toBeLessThan(0);
  for (const v of plan.vias) for (const w of plan.vias) if (v !== w) expect(dist(v, w)).toBeGreaterThan(v.d);
  const after = with_(c, plan), cu = copperOf(after);
  expect(cu.areas.some((a) => a.layer === BIT.B && a.node === cu.node.get(`Q1.${pads[k].pin}`))).toBe(true);
  expect(drc(after).filter((v) => v.severity === 'error')).toEqual([]);
});

test('says why there is none', () => {
  expect(viaGrid({ ...board(), pcb: { ...board().pcb!, layers: 1 } }, { box }, grid).why).toMatch(/one side/);
  expect(viaGrid(board(), { box: [{ x: 1, y: 1 }, { x: 1.1, y: 5 }] }, grid).why).toMatch(/smaller/);
  expect(viaGrid(board({ nets: [], zones: [] }), { box }, grid).why).toMatch(/No net/);
  expect(viaGrid({ ...board(), pcb: { ...emptyPcb(200, 200), nets: board().pcb!.nets } }, { box: [{ x: 0, y: 0 }, { x: 200, y: 200 }] }, { ...grid, x: 1, y: 1 }).why).toContain(String(MOST_VIAS));
});
