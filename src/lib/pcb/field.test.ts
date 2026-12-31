import { expect, test } from 'vitest';
import type { Circuit } from '../circuit';
import { emptyResult } from '../simulate';
import { copperOf } from './copper';
import { electric, fieldLines, magneticOf, type Field, type Piece } from './field';
import { stackOf } from './stack';
import { emptyPcb, mm, type Pcb } from './types';

const grid = { s: mm(1), nx: 41, ny: 31 }, mid = 15 * 41 + 20, at = { x: mm(20.5), y: mm(15.5) };
const size = (f: Field, k: number) => Math.hypot(f.x[k], f.y[k], f.z[k]);
/** A wire from left to right through the middle. */
const wire = (more: Partial<Piece> = {}, long = 5000): Piece => ({ a: { x: mm(-long), y: at.y }, b: { x: mm(long), y: at.y }, w: mm(0.2), depth: 0, i: 1, ...more });

test('over a long wire the field is µ0·I/(2π·r), across the wire', () => {
  const f = magneticOf(grid, [wire()], 2);
  expect(size(f, mid)).toBeCloseTo(100, 1); // 1 A, 2 mm: 100 µT
  // Current to the right seen from above: over it the field points down the board (right hand).
  expect(f.y[mid]).toBeCloseTo(100, 1);
  expect(Math.abs(f.x[mid])).toBeLessThan(0.01);
  // Beside it: out of the board above the wire, into it below.
  const [up, down] = [f.z[mid - 41 * 5], f.z[mid + 41 * 5]];
  expect(up).toBeCloseTo((200 * 5) / 29, 1);
  expect(down).toBeCloseTo(-up, 3);
});

test('under the board the field points the other way', () => {
  const f = magneticOf(grid, [wire()], -2);
  expect(f.y[mid]).toBeCloseTo(-100, 1);
});

test('a return current in the copper right under the track leaves little of the field', () => {
  const alone = magneticOf(grid, [wire()], 3), held = magneticOf(grid, [wire({ mirror: 0.2 })], 3);
  expect(size(held, mid)).toBeLessThan(size(alone, mid) * 0.13);
  // Far away it falls faster still.
  const k = mid - 41 * 12;
  expect(size(held, k) / size(alone, k)).toBeLessThan(size(held, mid) / size(alone, mid) / 2);
});

test('lines run the way of the field, apart from each other, and none where there is no field', () => {
  const f = magneticOf(grid, [wire()], 2), lines = fieldLines(f, mm(3));
  expect(lines.length).toBeGreaterThan(8);
  for (const l of lines) { expect(Math.abs(l[0].x - l.at(-1)!.x)).toBeLessThan(mm(0.2)); expect(l.at(-1)!.y).toBeGreaterThan(l[0].y); }
  const xs = lines.filter((l) => l.length > 40).map((l) => l[0].x).sort((a, b) => a - b);
  xs.slice(1).forEach((x, k) => expect(x - xs[k]).toBeGreaterThan(mm(1.4)));
  expect(fieldLines(magneticOf(grid, [], 2), mm(3))).toEqual([]);
});

const area = (id: string, layer: 'F' | 'B', net: string, x0: number, x1: number) => ({ id, layer, net, pts: [{ x: x0, y: 0 }, { x: x1, y: 0 }, { x: x1, y: 16 }, { x: x0, y: 16 }] });
const head = (id: string, x: number) => ({ id, type: 'header2', x, y: 8, rot: 0, p: {} });
const plates = (zones: Pcb['zones']): Circuit => ({ parts: [head('J1', 4), head('J2', 20)], wires: [], pcb: { ...emptyPcb(24, 16), nets: [{ id: 'n1', name: 'GND', pins: ['J1.1', 'J2.1'] }, { id: 'n2', name: 'V', pins: ['J1.2', 'J2.2'] }], zones } });

test('between two halves of the board the electric field runs from plus to minus', () => {
  const c = plates([area('z1', 'F', 'n1', 0, 11.9), area('z2', 'F', 'n2', 12.1, 24)]), cu = copperOf(c), r = emptyResult();
  const volts = (left: number, right: number) => { for (const x of cu.items) if (x.kind === 'pad') r.v[cu.node.get(x.ref)!] = x.c.x < 12 ? left : right; };
  volts(0, 10);
  const f = electric(c, r, { height: 1, below: false }), { nx, ny, s } = f.grid, k = Math.floor(3 / s) * nx + Math.floor(12 / s);
  expect(ny * s).toBeGreaterThan(15.9);
  // From the plus half (right) to the left; over the gap of two half planes E = U/(π·h).
  expect(f.x[k]).toBeLessThan(0);
  expect(size(f, k)).toBeGreaterThan(10 / Math.PI / 1e-3 / 1.7);
  expect(size(f, k)).toBeLessThan((10 / Math.PI / 1e-3) * 1.4);
  expect(size(f, Math.floor(3 / s) * nx + Math.floor(20 / s))).toBeLessThan(size(f, k) / 5);
  // Twice the voltage, twice the field; one voltage everywhere: none.
  volts(0, 20);
  expect(size(electric(c, r, { height: 1, below: false }), k) / size(f, k)).toBeCloseTo(2, 1);
  volts(20, 20);
  expect(electric(c, r, { height: 1, below: false }).max).toBeLessThan(1);
});

test('copper at 0 V on the near side keeps the field of the far side away', () => {
  const c = plates([area('z1', 'F', 'n1', 0, 24), area('z2', 'B', 'n2', 0, 24)]), cu = copperOf(c), r = emptyResult();
  r.v[cu.node.get('J2.2')!] = 10;
  const top = electric(c, r, { height: 1, below: false }), k = Math.floor(2 / top.grid.s) * top.grid.nx + Math.floor(14 / top.grid.s);
  // Between the areas it would be 10 V over the thickness of the board.
  expect(size(top, k)).toBeLessThan((10 / stackOf(c.pcb!).gaps[0].h / 1e-3) * 0.08);
});
