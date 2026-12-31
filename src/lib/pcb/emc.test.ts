import { expect, test } from 'vitest';
import type { Circuit } from '../circuit';
import { copperOf } from './copper';
import { drc } from './drc';
import { emc, groundOf, guard, stitch } from './emc';
import { apply } from './router';
import { emptyPcb, mm } from './types';

const h = (id: string, x: number, y: number) => ({ id, type: 'header2', x, y, rot: 0 as const, p: {} });
const whole = [{ x: 0, y: 0 }, { x: 32, y: 0 }, { x: 32, y: 20 }, { x: 0, y: 20 }];
/** CLK straight across a board with ground on both sides. */
const board = (more: object = {}): Circuit => ({
  parts: [h('J1', 4, 10), h('J2', 26, 10)], wires: [],
  pcb: { ...emptyPcb(32, 20), nets: [{ id: 'n1', name: 'CLK', pins: ['J1.1', 'J2.1'] }, { id: 'n2', name: 'GND', pins: ['J1.2', 'J2.2'], cls: 'power' }],
    tracks: [{ id: 't1', layer: 'F', w: mm(0.25), a: { x: 4, y: 10 }, b: { x: 4, y: 7 } }, { id: 't2', layer: 'F', w: mm(0.25), a: { x: 4, y: 7 }, b: { x: 26, y: 7 } }, { id: 't3', layer: 'F', w: mm(0.25), a: { x: 26, y: 7 }, b: { x: 26, y: 10 } }],
    zones: [{ id: 'z1', layer: 'F', net: 'n2', pts: whole }, { id: 'z2', layer: 'B', net: 'n2', pts: whole }], ...more },
}) as Circuit;
const errors = (c: Circuit) => drc(c).filter((v) => v.rule !== 'missing');

test('rows of vias along the edge, over the board and along a track join the ground copper', () => {
  for (const [along, least] of [['edge', 30], ['board', 40], [{ track: 't2' }, 16]] as const) {
    const c = board(), p = stitch(c, groundOf(c.pcb!)!, { along, step: along === 'board' ? 7 : 5 });
    expect(p.vias.length, JSON.stringify(along)).toBeGreaterThanOrEqual(least);
    apply(c.pcb!, p);
    expect(errors(c)).toEqual([]);
    const cu = copperOf(c);
    expect(new Set(c.pcb!.vias.map((v) => cu.node.get(v.id))).size).toBe(1);
    expect(cu.node.get(c.pcb!.vias[0].id)).toBe(cu.node.get('J1.2'));
  }
});

test('no ground copper on two layers: no vias', () => {
  const c = board({ zones: [] });
  expect(stitch(c, groundOf(c.pcb!)!, { along: 'edge', step: 5 }).vias).toEqual([]);
});

test('guard tracks run beside a track, joined to ground, and keep the rules', () => {
  const c = board({ zones: [{ id: 'z2', layer: 'B', net: 'n2', pts: whole }] }), p = guard(c, 't2', groundOf(c.pcb!)!, 8);
  expect(p.add.length).toBeGreaterThan(1);
  expect(p.vias.length).toBeGreaterThan(8);
  apply(c.pcb!, p);
  expect(errors(c).filter((v) => v.severity === 'error')).toEqual([]);
  const cu = copperOf(c), gnd = cu.node.get('J1.2');
  for (const t of c.pcb!.tracks.slice(3)) expect(cu.node.get(t.id)).toBe(gnd);
});

test('findings: no ground at all, a slot under a track, a lonely change of the layer, a far capacitor', () => {
  expect(emc(board({ zones: [] })).map((f) => f.rule)).toEqual(['noground']);
  expect(emc(board())).toEqual([]);
  // A cut-out in the ground below.
  expect(emc(board({ zones: [{ id: 'z2', layer: 'B', net: 'n2', pts: [{ x: 0, y: 8 }, { x: 32, y: 8 }, { x: 32, y: 20 }, { x: 0, y: 20 }] }] }))[0]).toMatchObject({ rule: 'gap', net: 'CLK' });
  const c = board();
  c.pcb!.tracks = [{ id: 't1', layer: 'F', w: 0.1, a: { x: 4, y: 10 }, b: { x: 4, y: 4 } }, { id: 't2', layer: 'F', w: 0.1, a: { x: 4, y: 4 }, b: { x: 15, y: 4 } }, { id: 't3', layer: 'B', w: 0.1, a: { x: 15, y: 4 }, b: { x: 26, y: 4 } }, { id: 't4', layer: 'B', w: 0.1, a: { x: 26, y: 4 }, b: { x: 26, y: 10 } }];
  c.pcb!.vias = [{ id: 'v1', x: 15, y: 4, d: mm(0.8), h: mm(0.4) }];
  expect(emc(c)).toMatchObject([{ rule: 'return', refs: ['v1'] }]);
  c.pcb!.vias.push({ id: 'v2', x: 15, y: 5, d: mm(0.8), h: mm(0.4), net: 'n2' });
  expect(emc(c)).toEqual([]);
});
