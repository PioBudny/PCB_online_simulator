import { expect, test } from 'vitest';
import data from '../examples-data.json';
import type { Circuit } from '../circuit';
import { clean } from '../share';
import { simulate } from '../simulate';
import { SQUARE } from './copper';
import { dropMap, padFlows } from './drop';
import { heatMap, sourcesOf } from './thermal';
import { emptyPcb, mm } from './types';

const h = (id: string, x: number, y: number) => ({ id, type: 'header2', x, y, rot: 0 as const, p: {} });
const bare = (more: object = {}): Circuit => ({ parts: [h('J1', 4, 10), h('J2', 24, 10)], wires: [], pcb: { ...emptyPcb(32, 20), nets: [{ id: 'n1', name: 'GND', pins: ['J1.1', 'J2.1'], cls: 'power' }], ...more } }) as Circuit;

test('a track loses R·I, two of them half as much', () => {
  const t = (id: string, y: number) => [{ id: `${id}a`, layer: 'F', w: mm(0.5), a: { x: 4, y: 10 }, b: { x: 4, y } }, { id, layer: 'F', w: mm(0.5), a: { x: 4, y }, b: { x: 24, y } }, { id: `${id}b`, layer: 'F', w: mm(0.5), a: { x: 24, y }, b: { x: 24, y: 10 } }];
  const one = dropMap(bare({ tracks: t('t1', 6) }), 'J1.1', { 'J1.1': 1, 'J2.1': -1 })!, R = (SQUARE * 28) / mm(0.5);
  expect(one.max / R).toBeCloseTo(1, 2);
  expect(one.pads[0].v).toBeCloseTo(one.max, 6);
  expect(dropMap(bare({ tracks: [...t('t1', 6), ...t('t2', 14)] }), 'J1.1', { 'J1.1': 1, 'J2.1': -1 })!.max / R).toBeCloseTo(0.5, 2);
});

test('a copper area loses far less than a track, and its spokes are not lost on the grid', () => {
  const zones = [{ id: 'z1', layer: 'B', net: 'n1', pts: [{ x: 0, y: 0 }, { x: 32, y: 0 }, { x: 32, y: 20 }, { x: 0, y: 20 }] }];
  const d = dropMap(bare({ zones }), 'J2.1', { 'J1.1': 1, 'J2.1': -1 })!;
  // Two pads on a sheet: a few squares, with the four spokes of each.
  expect(d.max / SQUARE).toBeGreaterThan(1);
  expect(d.max / SQUARE).toBeLessThan(4);
  expect(d.areas.has('B')).toBe(true);
});

test('heat: the board gives off what goes in, copper spreads it', () => {
  const c = bare();
  c.parts.push({ id: 'R1', type: 'resistor', x: 14, y: 6, rot: 0, p: { resistance: 10 }, fp: '1206' });
  const src = { parts: { R1: 0.5 }, tracks: {} }, m = heatMap(c, src);
  expect(m.parts[0].id).toBe('R1');
  expect(m.parts[0].t).toBeGreaterThan(60);
  expect(m.parts[0].t).toBeLessThan(160);
  expect(m.max).toBeLessThan(m.parts[0].t);
  // Heat that leaves the board and the part together is what R1 makes.
  const cell = (m.grid.s * 2.54e-3) ** 2, out = [...m.t].reduce((s, t) => s + (t - 25) * 20 * cell, 0);
  expect(out).toBeGreaterThan(0.4);
  expect(out).toBeLessThan(0.5);
  const zones = [{ id: 'z1', layer: 'F' as const, net: 'n1', pts: [{ x: 0, y: 0 }, { x: 32, y: 0 }, { x: 32, y: 20 }, { x: 0, y: 20 }] }];
  expect(heatMap({ ...c, pcb: { ...c.pcb!, zones } }, src).max).toBeLessThan(m.max);
});

test('ready boards have maps without strange numbers', () => {
  const list = data as unknown as { name: string; pcb: object; sch?: object }[];
  for (const name of ['7805 voltage regulator', 'Half-wave rectifier', 'Relay with a transistor']) {
    const e = list.find((x) => x.name.includes(name))!, c = clean({ pcb: e.pcb, sch: e.sch } as never).pcb, r = simulate(c, 0.05), m = heatMap(c, sourcesOf(c, r));
    expect(m.max).toBeGreaterThanOrEqual(25);
    expect(m.parts.every((p) => p.t >= 24.99 && p.t < 400), name).toBe(true);
    const gnd = c.pcb!.nets.find((n) => n.name === 'GND')!, d = dropMap(c, gnd.pins[0], padFlows(c, r));
    if (d) { expect(d.max).toBeLessThan(0.05); expect(Number.isFinite(d.max)).toBe(true); }
    console.log(name, m.max.toFixed(1), m.parts.slice(0, 3).map((p) => `${p.id} ${p.t.toFixed(0)}° ${p.w.toFixed(3)}W`).join(' '), d && [d.from, (d.max * 1000).toFixed(3), 'mV']);
  }
}, 30_000);
