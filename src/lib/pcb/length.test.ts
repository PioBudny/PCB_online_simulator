import { expect, test } from 'vitest';
import type { Circuit } from '../circuit';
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
