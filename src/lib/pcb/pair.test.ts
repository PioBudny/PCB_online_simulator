import { expect, test } from 'vitest';
import type { Circuit, PartInst } from '../circuit';
import { copperOf } from './copper';
import { drc } from './drc';
import { pairEnd, pairPlan, pairsOf, type PairState } from './pair';
import { apply } from './router';
import { emptyPcb, toMm } from './types';

const r = (id: string, x: number, y: number, rot: 0 | 1 | 2 | 3 = 0): PartInst => ({ id, type: 'resistor', x, y, rot, p: { resistance: 100 }, fp: '0603' });
/** Two header pins at each end. */
function board(ax: number, ay: number, bx: number, by: number, swap = false): Circuit {
  const h = (id: string, x: number, y: number): PartInst => ({ id, type: 'header2', x, y, rot: 0, p: {} });
  return {
    parts: [h('J1', ax, ay), h('J2', bx, by)], wires: [],
    pcb: { ...emptyPcb(32, 24), nets: [{ id: 'n1', name: 'D+', pins: ['J1.1', swap ? 'J2.2' : 'J2.1'] }, { id: 'n2', name: 'D-', pins: ['J1.2', swap ? 'J2.1' : 'J2.2'] }] },
  } as Circuit;
}
const start = (c: Circuit): PairState => {
  const cu = copperOf(c), pair = pairsOf(c.pcb!)[0], e = pairEnd(c, cu.items.find((x) => x.ref === 'J1.1')!, pair)!;
  return { pair, start: e, legs: [], layer: 'F' };
};
const goal = (c: Circuit, st: PairState) => pairEnd(c, copperOf(c).items.find((x) => x.ref === 'J2.1')!, st.pair)!;

test('pairs are known by their names', () => {
  const nets = ['D+', 'D-', 'TX_P', 'TX_N', 'USB_DP', 'USB_DM', 'CANH', 'CANL', 'CLK', 'P'].map((name, k) => ({ id: `n${k}`, name, pins: [] }));
  expect(pairsOf({ nets }).map((p) => [p.name, p.p.name, p.n.name])).toEqual([['D', 'D+', 'D-'], ['TX', 'TX_P', 'TX_N'], ['USB_D', 'USB_DP', 'USB_DM'], ['CAN', 'CANH', 'CANL']]);
});

test('a pair is laid from pads to pads at its distance, straight or swapped, without breaking a rule', () => {
  for (const c of [board(4, 4, 20, 14), board(4, 4, 24, 4, true), board(4, 12, 20, 6, true)]) {
    const st = start(c), plan = pairPlan(c, st, { x: 0, y: 0 }, goal(c, st), ['F', 'B'])!;
    expect(plan?.ok).toBe(true);
    apply(c.pcb!, plan);
    expect(drc(c).filter((v) => v.severity === 'error' || v.rule === 'missing')).toEqual([]);
    const cu = copperOf(c);
    expect(cu.node.get('J1.1')).not.toBe(cu.node.get('J1.2'));
  }
});

test('bends by hand, a change of the layer, and the end', () => {
  const c = board(4, 4, 24, 16), st = start(c);
  const a = pairPlan(c, st, { x: 12, y: 8 }, null, ['F'])!;
  expect(a.ok).toBe(true);
  const st2: PairState = { ...st, side: a.side, legs: [...a.legs, { layer: 'B', pts: [a.end] }], layer: 'B' };
  const p = pairPlan(c, st2, { x: 0, y: 0 }, goal(c, st2), ['B'])!;
  expect(p.hits.map((h) => [h.ref, h.c])).toEqual([]);
  expect(p.vias.length).toBe(2);
  apply(c.pcb!, p);
  expect(drc(c).filter((v) => v.severity === 'error' || v.rule === 'missing')).toEqual([]);
  expect(toMm(p.add[0].w)).toBeCloseTo(0.25, 2);
});

test('small pads and something in the way', () => {
  const c = board(4, 4, 22, 14);
  c.parts = [r('R1', 4, 4, 1), r('R2', 22, 14, 1), r('R3', 12, 9), r('R4', 13, 10)];
  c.pcb!.nets = [{ id: 'n1', name: 'A_P', pins: ['R1.a', 'R2.a'] }, { id: 'n2', name: 'A_N', pins: ['R1.b', 'R2.b'] }];
  const cu = copperOf(c), pair = pairsOf(c.pcb!)[0], e = (ref: string) => pairEnd(c, cu.items.find((x) => x.ref === ref)!, pair)!;
  const p = pairPlan(c, { pair, start: e('R1.a'), legs: [], layer: 'F' }, { x: 0, y: 0 }, e('R2.b'), ['F', 'B'])!;
  expect(p?.ok).toBe(true);
  apply(c.pcb!, p);
  expect(drc(c).filter((v) => v.severity === 'error' || v.rule === 'missing')).toEqual([]);
});
