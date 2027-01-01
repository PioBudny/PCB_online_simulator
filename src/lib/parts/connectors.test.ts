import { expect, test } from 'vitest';
import type { Circuit, PartInst } from '../circuit';
import { newPart } from '../circuit';
import { footprintOf, footprintsOf } from '../pcb/footprints';
import { copperOf } from '../pcb/copper';
import { libraryName } from '../boards/kicad-out';
import { fabFiles } from '../pcb/fab';
import { emptyPcb } from '../pcb/types';
import { PART } from '.';
import { simulate } from '../testboard';

const on = (type: string, more: Partial<PartInst> = {}): Circuit => ({ parts: [{ id: 'J1', type, x: 8, y: 8, rot: 0, p: PART[type].defaults, ...more }], wires: [], pcb: emptyPcb(24, 24) });

test('connectors are named J and come in the cases they are sold in', () => {
  expect(newPart({ parts: [], wires: [] }, 'bnc', 0, 0).id).toBe('J1');
  expect(footprintsOf('sma').map((f) => f.id)).toEqual(['', 'side', 'edge']);
  expect(footprintsOf('header5').map((f) => f.id)).toEqual(['', 'angle', 'socket', 'smd']);
  expect(libraryName({ id: 'J1', type: 'header5', x: 0, y: 0, rot: 0, p: {}, fp: 'socket' })).toBe('Connector_PinSocket_2.54mm:PinSocket_1x05_P2.54mm_Vertical');
  for (const t of Object.keys(PART).filter((q) => PART[q].feet)) for (const f of footprintsOf(t)) if (f.numbers) expect(f.numbers.length, t).toBe(f.pads.length);
});

test('an SMA connector at the edge of the board has ground pads on both sides', () => {
  const pads = copperOf(on('sma', { fp: 'edge' })).items.filter((x) => x.ref === 'J1.s');
  expect(new Set(pads.map((x) => x.mask)).size).toBe(2);
});

test('the long holes of a supply jack are milled as slots, turned with the part', () => {
  const file = fabFiles(on('dcjack', { rot: 1 }), 'x').find((f) => f.name.endsWith('PTH.drl') && !f.name.includes('NPTH'))!.data;
  expect(file.match(/G85/g)).toHaveLength(3);
  const [, x0, y0, x1, y1] = /X([-\d.]+)Y([-\d.]+)G85X([-\d.]+)Y([-\d.]+)/.exec(file)!.map(Number);
  expect(Math.hypot(x1 - x0, y1 - y0)).toBeCloseTo(2, 2);
  expect(footprintOf({ type: 'dcjack' }).pads[0].slot).toBeGreaterThan(0);
});

test('a charger plugged into USB-C feeds the board', () => {
  const c = on('usbc', { p: { plugged: 5 } });
  c.parts.push({ id: 'R1', type: 'resistor', x: 16, y: 16, rot: 0, p: { resistance: 100 } });
  c.wires.push({ id: 'w1', a: { x: 0, y: 0, on: 'J1.vbus' }, b: { x: 0, y: 0, on: 'R1.a' }, color: 'red' } as never, { id: 'w2', a: { x: 0, y: 0, on: 'J1.gnd' }, b: { x: 0, y: 0, on: 'R1.b' }, color: 'black' } as never);
  expect(Math.abs(simulate(c).partI.R1[0])).toBeCloseTo(0.05, 3);
});
