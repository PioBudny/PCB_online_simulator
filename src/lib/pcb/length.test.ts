import { expect, test } from 'vitest';
import type { Circuit } from '../circuit';
import { copperOf } from './copper';
import { drc } from './drc';
import { goalOf, lengthsOf, tune } from './length';
import { apply } from './router';
import { emptyPcb, mm, toMm } from './types';

const h = (id: string, x: number, y: number) => ({ id, type: 'header2', x, y, rot: 0 as const, p: {} });
const board = (): Circuit => ({
  parts: [h('J1', 4, 4), h('J2', 4, 14)], wires: [],
  pcb: { ...emptyPcb(), nets: [{ id: 'n1', name: 'D+', pins: ['J1.1', 'J2.1'] }, { id: 'n2', name: 'D-', pins: ['J1.2', 'J2.2'] }],
    tracks: [{ id: 't1', layer: 'F', w: mm(0.25), a: { x: 4, y: 4 }, b: { x: 4, y: 14 } }, { id: 't2', layer: 'F', w: mm(0.25), a: { x: 5, y: 4 }, b: { x: 5, y: 14 } }] },
}) as Circuit;

test('lengths of nets, and the goal of a pair', () => {
  const c = board();
  expect(lengthsOf(c).map((n) => +n.mm.toFixed(2))).toEqual([25.4, 25.4]);
  expect(goalOf(c, 'n1', 'auto')).toMatchObject({ from: 'D-' });
  expect(goalOf(c, 'n1', 40)).toEqual({ mm: 40, from: '' });
});

test('meanders make a track as long as wanted and keep the rules, also on the crowded side', () => {
  for (const extra of [0.3, 2, 9.7, 20]) {
    const c = board(), p = tune(c, 't1', { x: 4, y: 9 }, mm(extra), { amp: mm(3) })!;
    expect(toMm(p.got)).toBeCloseTo(extra, 1);
    apply(c.pcb!, p);
    expect(lengthsOf(c)[0].mm).toBeCloseTo(25.4 + extra, 1);
    expect(drc(c).filter((v) => v.severity === 'error' || v.rule === 'missing')).toEqual([]);
  }
});

test('no more than there is room for', () => {
  const c = board();
  const p = tune(c, 't1', { x: 4, y: 9 }, mm(500), { amp: mm(1) })!;
  expect(toMm(p.got)).toBeGreaterThan(20);
  expect(toMm(p.got)).toBeLessThan(500);
});

test('the lengths of a pair leave out the branch to a resistor across it', () => {
  const c = board();
  c.parts.push({ id: 'R1', type: 'resistor', x: 8, y: 7, rot: 1, p: { resistance: 120 } });
  c.pcb!.nets[0].pins.push('R1.a'), c.pcb!.nets[1].pins.push('R1.b');
  c.pcb!.classes = [{ id: '', name: 'signal', track: 0.25, clear: 0.2, via: 0.6, drill: 0.3, skew: 0.1 }];
  const at = Object.fromEntries(copperOf(c).items.filter((x) => x.ref.startsWith('R1.')).map((x) => [x.ref, x.c]));
  c.pcb!.tracks.push({ id: 't3', layer: 'F', w: mm(0.25), a: { x: 5, y: 9 }, b: { x: 6.5, y: 9 } }, { id: 't4', layer: 'F', w: mm(0.25), a: { x: 6.5, y: 9 }, b: at['R1.b'] }, { id: 't5', layer: 'B', w: mm(0.25), a: { x: 4, y: 4 }, b: at['R1.a'] });
  const [p, n] = lengthsOf(c);
  expect(Math.abs(p.mm - n.mm)).toBeGreaterThan(1);
  expect([p.run?.mm, n.run?.mm].map((v) => +v!.toFixed(2))).toEqual([25.4, 25.4]);
  expect(drc(c).filter((v) => v.rule === 'skew')).toEqual([]);
  expect(goalOf(c, 'n1', 'auto')).toMatchObject({ from: 'D-', now: p.run!.mm });
});

test('a meander counts along the middle of its track, its lines may be close to each other', () => {
  const c = board(), p = tune(c, 't1', { x: 4, y: 9 }, mm(4), { amp: mm(1.5) })!, was = lengthsOf(c)[0].run!.mm;
  const d = { ...c, pcb: { ...c.pcb! } } as Circuit;
  apply(d.pcb!, p);
  expect(lengthsOf(d)[0].run!.mm - was).toBeCloseTo(toMm(p.got), 2);
});

test('a track across two others: both shorts, each where the copper crosses', () => {
  const c = board();
  c.parts.push(h('J3', 12, 9) as never), c.pcb!.nets.push({ id: 'g', name: 'GND', pins: ['J3.1'] });
  c.pcb!.tracks.push({ id: 't9', layer: 'F', w: mm(0.25), a: { x: 2, y: 9 }, b: { x: 12, y: 9 } });
  const l = drc(c).filter((v) => v.rule === 'short');
  expect(l.length).toBe(2);
  expect(new Set(l.flatMap((v) => v.refs.map((r) => c.pcb!.nets.find((x) => x.pins.includes(r))!.id)))).toEqual(new Set(['n1', 'n2', 'g']));
  for (const v of l) expect(v.at.y).toBeCloseTo(9, 1), expect(v.at.x).toBeLessThan(5.2);
});
