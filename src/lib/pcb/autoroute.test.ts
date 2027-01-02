import { expect, test } from 'vitest';
import { empty, newPart, pinPositions, type Circuit } from '../circuit';
import { drc } from './drc';
import { layAgain, routeAll } from './autoroute';
import { emptyPcb } from './types';

/** Chips and resistors in a grid with nets between random pins (always the same ones). */
function jumble(chips: number, nets: number, layers: 1 | 2 | 4, seed = 1): Circuit {
  const c: Circuit = { ...empty(), pcb: emptyPcb(40, 30, layers) };
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < chips; k++) c.parts.push({ ...newPart(c, 'ne555', 4 + (k % 4) * 9, 7 + Math.floor(k / 4) * 9), id: `U${k + 1}` });
  const pins = c.parts.flatMap((p) => Array.from({ length: 8 }, (_, i) => `${p.id}.${i + 1}`)).sort(() => random() - 0.5);
  for (let n = 0; n < nets; n++) c.pcb!.nets.push({ id: `n${n + 1}`, name: `N${n + 1}`, pins: pins.splice(0, 3), ...(n === 0 && { cls: 'power' as const }) });
  return c;
}

test('routes everything on two layers without breaking a rule', () => {
  const c = jumble(8, 14, 2), r = routeAll(c);
  
  expect(r.left).toBe(0);
  const v = drc({ ...c, pcb: r.pcb }).filter((x) => x.rule !== 'overlap');
  expect(v).toEqual([]);
});

test('a dense board: what is laid keeps the rules', () => {
  const c = jumble(12, 28, 2, 7), r = routeAll(c);
  
  expect(r.left).toBeLessThan(3);
  expect(drc({ ...c, pcb: r.pcb }).filter((x) => !['overlap', 'missing'].includes(x.rule))).toEqual([]);
}, 60000);

test('one layer', () => {
  const c = jumble(4, 5, 1, 3), r = routeAll(c);
  expect(r.pcb.vias).toEqual([]);
  expect(r.pcb.tracks.every((t) => t.layer === 'B')).toBe(true);
  expect(drc({ ...c, pcb: r.pcb }).filter((x) => !['overlap', 'missing'].includes(x.rule))).toEqual([]);
});

test('a copper area takes over its net', () => {
  const c = jumble(6, 8, 2, 5);
  c.pcb!.zones = [{ id: 'z1', layer: 'B', net: 'n1', pts: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }] }];
  const r = routeAll(c);
  expect(r.left).toBe(0);
  expect(drc({ ...c, pcb: r.pcb }).filter((x) => x.rule !== 'overlap')).toEqual([]);
});

test('a track that breaks the rules is laid again', () => {
  const parts = ([['R1', 4, 8], ['R2', 24, 8], ['R3', 14, 8]] as const).map(([id, x, y]) => ({ ...newPart(empty(), 'resistor', x, y)!, id })), at = (id: string, pin: string) => { const q = pinPositions(parts.find((p) => p.id === id)!).find((p) => p.id === pin)!; return { x: q.x, y: q.y }; };
  const c: Circuit = { parts, wires: [], pcb: { ...emptyPcb(), nets: [{ id: 'n1', name: 'A', pins: ['R1.b', 'R2.a'] }, { id: 'n2', name: 'B', pins: ['R3.a'] }, { id: 'n3', name: 'C', pins: ['R3.b'] }] } };
  // Straight over the pads of R3.
  c.pcb!.tracks = [{ id: 't1', layer: 'F', w: 0.1, a: at('R1', 'b'), b: at('R2', 'a') }];
  const errors = (x: Circuit) => drc(x).filter((v) => v.severity === 'error' || v.rule === 'missing');
  expect(errors(c).length).toBeGreaterThan(0);
  const next = { ...c, pcb: layAgain(c, ['t1'])! };
  expect([errors(next), next.pcb.tracks.length > 1]).toEqual([[], true]);
  // Nothing to gain: the board stays.
  expect(layAgain(next, [next.pcb.tracks[0].id])).toBeNull();
});
