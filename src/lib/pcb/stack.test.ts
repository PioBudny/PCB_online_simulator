// The layer stack and vias that join only some layers: what they join, what they are in the way of, how they are routed,
// checked and written into files.
import { expect, test } from 'vitest';
import { empty, newPart, pinPositions, type Circuit } from '../circuit';
import { cleanPcb } from '../share';
import { routeAll } from './autoroute';
import { copperOf } from './copper';
import { drc } from './drc';
import { fabFiles } from './fab';
import { cutOf, impedance } from './impedance';
import { setLayers } from './layers';
import { lengthsOf } from './length';
import { viaPlan } from './router';
import { asStack, buildsOf, BUILDS, cleanSpan, depthOf, depths, kindOf, stackOf, thickness } from './stack';
import { ALL, BIT, emptyPcb, layersOf, mm, spanMask, type Pcb, type Via } from './types';
import { addVia, fitsBoard, readyVias } from './viatypes';

const bare = (layers: Pcb['layers'], more: Partial<Pcb> = {}): Circuit => ({ ...empty(), pcb: { ...emptyPcb(20, 16, layers), ...more } });
const via = (id: string, x: number, from?: Via['from'], to?: Via['to']): Via => ({ id, x, y: 5, d: mm(0.6), h: mm(0.3), ...(from && to && { from, to }) });
const t = (id: string, layer: Pcb['tracks'][0]['layer'], x0: number, x1: number, y = 5) => ({ id, layer, w: mm(0.3), a: { x: x0, y }, b: { x: x1, y } });

test('every usual build has a sheet between each two layers and its whole thickness', () => {
  for (const b of BUILDS) expect([b.stack.cu.length, b.stack.gaps.length]).toEqual([b.layers, Math.max(1, b.layers - 1)]);
  for (const n of [1, 2, 4, 6, 8] as const) {
    const b = emptyPcb(10, 10, n);
    expect(thickness(b)).toBeGreaterThan(1.5);
    expect(thickness(b)).toBeLessThan(1.65);
    expect(layersOf(b)).toHaveLength(n);
  }
});

test('the depth of the layers and the resistance of their copper come from the stack', () => {
  const b = emptyPcb(20, 16, 6), d = depths(b), g = stackOf(b).gaps;
  expect(d['2']).toBeCloseTo(g[0].h + g[1].h, 6);
  expect(d.B).toBeCloseTo(g.reduce((a, q) => a + q.h, 0), 6);
  const cu = copperOf({ ...empty(), pcb: b });
  expect(cu.square(BIT['1']) / cu.square(BIT.F)).toBeCloseTo(0.035 / 0.0175, 6);
});

test('impedance of an inner layer sees the insulation of both sides', () => {
  const b = emptyPcb(20, 16, 4);
  expect(cutOf(b, '1', { w: 0.2 })).toMatchObject({ below: 1.065, above: 0.2104, t: 0.0152, er: 4.4, over: 4.4 });
  const fast: Pcb = { ...b, stack: buildsOf(4)[2].stack };
  expect(impedance(cutOf(fast, 'F', { w: 0.5 })).eff).toBeLessThan(impedance(cutOf(b, 'F', { w: 0.5 })).eff);
});

test('kinds of vias: through, blind, buried, microvia', () => {
  const b = { layers: 6 };
  expect([kindOf(b, {}), kindOf(b, { from: 'F', to: '2' }), kindOf(b, { from: '1', to: '3' }), kindOf(b, { from: 'F', to: '1', hole: 0.1 }), kindOf(b, { from: '4', to: 'B', hole: 0.2 })]).toEqual(['through', 'blind', 'buried', 'micro', 'blind']);
  expect(cleanSpan(b, { from: 'B', to: 'F' })).toEqual({});
  expect(cleanSpan(b, { from: '3', to: '1' })).toEqual({ from: '1', to: '3' });
  expect(cleanSpan({ layers: 4 }, { from: 'F', to: '3' })).toEqual({});
  expect([spanMask({}), spanMask({ from: 'F', to: '2' })]).toEqual([ALL, 7]);
  expect(depthOf(emptyPcb(9, 9, 4), { from: 'F', to: '1' })).toBeCloseTo(0.2104 + 0.035 + 0.0152, 6);
});

test('a blind via joins only its layers and leaves the others free', () => {
  const c = bare(4, { tracks: [t('t1', 'F', 2, 6), t('t2', '1', 6, 10), t('t3', 'B', 3, 9)], vias: [via('v1', 6, 'F', '1')] }), cu = copperOf(c);
  expect(cu.node.get('t1')).toBe(cu.node.get('t2'));
  expect(cu.node.get('t3')).not.toBe(cu.node.get('t1'));
  expect(drc(c).filter((v) => ['clearance', 'short', 'holes'].includes(v.rule))).toEqual([]);
  // The same via through the whole board cuts into the track at the bottom.
  const through = copperOf(bare(4, { ...c.pcb!, vias: [via('v1', 6)] }));
  expect(through.node.get('t3')).toBe(through.node.get('t1'));
});

test('room for a via is looked for on its layers only, holes that pass each other included', () => {
  const c = bare(4, { tracks: [t('t3', 'B', 3, 9)], vias: [via('v1', 4, '1', '2')] }), size = { d: mm(0.6), h: mm(0.3) };
  expect(viaPlan(c, { x: 6, y: 5 }, undefined, size).ok).toBe(false);
  expect(viaPlan(c, { x: 6, y: 5 }, undefined, { ...size, from: 'F', to: '1' }).ok).toBe(true);
  // On top of a buried via: a blind one ends where the buried one begins, but they touch on layer 1.
  expect(viaPlan(c, { x: 4, y: 5 }, copperOf(c).node.get('v1'), { ...size, from: 'F', to: '1' }).ok).toBe(true);
  expect(viaPlan(c, { x: 4, y: 5 }, copperOf(c).node.get('v1'), { ...size, from: 'F', to: '2' }).ok).toBe(false);
});

test('the autorouter takes a blind via where one through the board has no room', () => {
  const c = bare(4, { viaTypes: [{ id: 'y1', name: 'Blind', d: 0.5, h: 0.2, from: 'F', to: '1', auto: true }] });
  for (const [id, x] of [['R1', 4], ['R2', 14]] as const) c.parts.push({ ...newPart(c, 'resistor', x, 8), id, fp: '0805' });
  // Copper of others: a wall across the top, the whole bottom and layer 2.
  c.pcb!.tracks = [{ id: 't1', layer: 'F', w: mm(0.5), a: { x: 9, y: 0.4 }, b: { x: 9, y: 15.6 } }, ...(['2', 'B'] as const).flatMap((l, i) => Array.from({ length: 29 }, (_, k) => ({ id: `t${10 + 40 * i + k}`, layer: l, w: mm(0.8), a: { x: 0.5, y: 0.6 + k * 0.54 }, b: { x: 19.5, y: 0.6 + k * 0.54 } })))];
  c.pcb!.nets = [{ id: 'n1', name: 'A', pins: ['R1.b', 'R2.a'] }];
  expect(pinPositions(c.parts[0])).toHaveLength(2);
  const r = routeAll(c);
  expect(r.left).toBe(0);
  expect(r.pcb.vias.length).toBeGreaterThan(1);
  expect(new Set(r.pcb.vias.map((v) => `${v.from}${v.to}`))).toEqual(new Set(['F1']));
  expect(drc({ ...c, pcb: r.pcb }).filter((v) => v.severity === 'error')).toEqual([]);
  expect(routeAll({ ...c, pcb: { ...c.pcb!, viaTypes: [] } }).left).toBe(1);
});

test('a hole too deep for its width is told about', () => {
  const deep = (v: Via, n: Pcb['layers'] = 4) => drc(bare(n, { vias: [v] })).filter((x) => x.rule === 'deep').length;
  expect(deep({ ...via('v1', 5), h: mm(0.12) })).toBe(1);
  expect(deep(via('v1', 5))).toBe(0);
  expect(deep({ ...via('v1', 5, 'F', '1'), h: mm(0.1) })).toBe(1); // 0.21 mm of insulation, burnt by laser
  expect(deep({ ...via('v1', 5, 'F', '1'), h: mm(0.1) }, 8)).toBe(0); // 0.1 mm
});

test('drill files: one for each pair of layers', () => {
  const c = bare(6, { vias: [via('v1', 3), via('v2', 6, 'F', '1'), via('v3', 9, '1', '4')] }), files = fabFiles(c, 'x'), of = (n: string) => files.find((f) => f.name === `x-${n}`)!.data;
  expect(of('PTH.drl').match(/^X/gm)).toHaveLength(1);
  expect(of('PTH-L1-L2.drl')).toContain('TF.FileFunction,Plated,1,2,Blind');
  expect(of('PTH-L2-L5.drl')).toContain('TF.FileFunction,Plated,2,5,Buried');
  expect(files.filter((f) => /_Cu\./.test(f.name)).map((f) => f.name)).toEqual(['x-F_Cu.gtl', 'x-In1_Cu.g2', 'x-In2_Cu.g3', 'x-In3_Cu.g4', 'x-In4_Cu.g5', 'x-B_Cu.gbl']);
  // The blind via is flashed on two copper layers only.
  expect(['F_Cu.gtl', 'In1_Cu.g2', 'In2_Cu.g3', 'B_Cu.gbl'].map((f) => of(f).match(/D03\*/g)?.length ?? 0)).toEqual([2, 3, 2, 1]);
});

test('fewer layers: a via that ended on one that goes, goes through', () => {
  const b = setLayers({ ...emptyPcb(20, 16, 6), names: { '1': 'GND', '4': 'VCC' }, stack: { ...stackOf(emptyPcb(9, 9, 6)), mask: 'blue' }, vias: [via('v1', 3, 'F', '1'), via('v2', 6, '1', '4')], viaTypes: [{ id: 'y1', name: 'x', d: 0.5, h: 0.2, from: '3', to: '4' }] }, 4);
  expect(b.vias.map((v) => [v.from, v.to])).toEqual([['F', '1'], [undefined, undefined]]);
  expect(b.names).toEqual({ '1': 'GND' });
  expect([b.stack!.mask, b.stack!.cu.length]).toEqual(['blue', 4]);
  expect(b.viaTypes![0].from).toBeUndefined();
});

test('files: the build of older versions is read, nonsense is left out', () => {
  expect(asStack({ cu: 0.07, inner: 0.035, pre: 0.1, core: 1.2, er: 4 }, 4)).toMatchObject({ cu: [0.07, 0.035, 0.035, 0.07], gaps: [{ h: 0.1, er: 4 }, { h: 1.2, er: 4 }, { h: 0.1, er: 4 }] });
  const b = cleanPcb({ ...emptyPcb(20, 16, 4), stack: { cu: [9, 0.07], gaps: [{ h: -1, mat: 'x' }], mask: 'pink' }, viaTypes: [{ id: 'y1', name: 'A<b>', d: 0.5, h: 0.9, from: '1', to: '5' }], vias: [{ ...via('v1', 3), from: 'F', to: '1' }, { ...via('v2', 5), from: 'F', to: '6' }], names: { F: 'Signals', '9': 'x' } }, []);
  expect(b.stack!.cu).toEqual([0.035, 0.07, 0.0152, 0.035]);
  expect(b.stack!.mask).toBeUndefined();
  expect(b.viaTypes).toEqual([{ id: 'y1', name: 'Ab', d: 0.5, h: 0.45 }]);
  expect(b.vias.map((v) => v.to)).toEqual(['1', undefined]);
  expect(b.names).toEqual({ F: 'Signals' });
});

test('lengths count the depth of a blind via', () => {
  const c = bare(4, { tracks: [t('t1', 'F', 2, 6), t('t2', '1', 6, 10)], vias: [via('v1', 6, 'F', '1')] });
  c.parts.push({ ...newPart(c, 'resistor', 2, 5), id: 'R1', fp: '0805' });
  const pad = copperOf(c).items.find((x) => x.kind === 'pad' && copperOf(c).node.get(x.ref) === copperOf(c).node.get('t1'));
  if (!pad) return;
  c.pcb!.nets = [{ id: 'n1', name: 'A', pins: [pad.ref] }];
  expect(lengthsOf(c)[0].mm).toBeCloseTo(8 * 2.54 + 0.2104, 3);
});

test('kinds of vias are added once and offered only where they can be made', () => {
  const b = emptyPcb(20, 16, 4), buried = readyVias(4).at(-1)!;
  expect(addVia(b, buried)).toBe(addVia(b, buried));
  expect(b.viaTypes).toHaveLength(1);
  expect([fitsBoard(b, { ...buried, layers: 4 }), fitsBoard(b, { ...buried, layers: 6 }), fitsBoard(emptyPcb(), buried), fitsBoard(emptyPcb(), { name: 'x', d: 1, h: 0.5 })]).toEqual([true, false, false, true]);
});
