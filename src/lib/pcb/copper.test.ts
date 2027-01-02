import { expect, test } from 'vitest';
import { empty, newPart, type Circuit } from '../circuit';
import { Sim } from '../simulate';
import { copperOf, padShape, trackFlows } from './copper';
import { footprintOf, footprintsOf } from './footprints';
import { gap } from './geom';
import { mm, type Layer, type Pcb } from './types';
import { PART } from '../parts';
import { offBoard } from './footprints';

let n = 0;
const track = (b: Pcb, layer: Layer, x0: number, y0: number, x1: number, y1: number, w = 0.1) => b.tracks.push({ id: `t${++n}`, layer, w, a: { x: x0, y: y0 }, b: { x: x1, y: y1 } });
function board(): Circuit {
  const c = empty();
  c.parts.push({ ...newPart(c, 'resistor', 5, 5, { resistance: 100 }), id: 'R1' });
  c.parts.push({ ...newPart(c, 'resistor', 5, 10, { resistance: 100 }), id: 'R2' });
  return c;
}
const at = (c: Circuit, ref: string) => {
  const inst = c.parts.find((p) => p.id === ref.split('.')[0])!;
  const p = footprintOf(inst).pads.find((q) => q.pin === ref.split('.')[1])!;
  return { x: inst.x + p.x, y: inst.y + p.y };
};

test('tracks join pads they touch, a via joins layers', () => {
  const c = board(), [a, b] = [at(c, 'R1.a'), at(c, 'R2.a')];
  const same = () => copperOf(c).node.get('R1.a') === copperOf(c).node.get('R2.a');
  expect(same()).toBe(false);
  track(c.pcb!, 'F', a.x, a.y, a.x - 2, a.y);
  track(c.pcb!, 'B', a.x - 2, a.y, a.x - 2, b.y);
  track(c.pcb!, 'B', a.x - 2, b.y, b.x, b.y);
  expect(same()).toBe(false);
  c.pcb!.vias.push({ id: 'v1', x: a.x - 2, y: a.y, d: mm(0.8), h: mm(0.4) });
  expect(same()).toBe(true);
});

test('crossing tracks are one node on the same layer only', () => {
  const c = board();
  track(c.pcb!, 'F', 1, 1, 3, 3);
  track(c.pcb!, 'B', 1, 3, 3, 1);
  const [a, b] = c.pcb!.tracks.map((t) => t.id);
  expect(copperOf(c).node.get(a)).not.toBe(copperOf(c).node.get(b));
  c.pcb!.tracks[1].layer = 'F';
  expect(copperOf(c).node.get(a)).toBe(copperOf(c).node.get(b));
});

test('current splits between parallel tracks by their resistance', () => {
  const c = board(), [a, b] = [at(c, 'R1.a'), at(c, 'R2.a')];
  track(c.pcb!, 'F', a.x, a.y, b.x, b.y, 0.1); // 5 long
  track(c.pcb!, 'B', a.x, a.y, a.x - 2.5, a.y, 0.1); // 10 long in all
  track(c.pcb!, 'B', a.x - 2.5, a.y, a.x - 2.5, b.y, 0.1);
  track(c.pcb!, 'B', a.x - 2.5, b.y, b.x, b.y, 0.1);
  const f = trackFlows(copperOf(c), { 'R1.a': 0.3, 'R2.a': -0.3 });
  const i = (id: string) => Math.abs(f.find((p) => p.track === id)!.i);
  const ids = c.pcb!.tracks.map((t) => t.id);
  expect(i(ids[0])).toBeCloseTo(0.2, 4);
  expect(i(ids[2])).toBeCloseTo(0.1, 4);
});

test('the current is known on a net with very many joints, and quickly', () => {
  const c = board(), [a, b] = [at(c, 'R1.a'), at(c, 'R2.a')], n = 800;
  for (const { y } of [a, b]) for (let k = 0; k < n; k++) track(c.pcb!, 'F', a.x - k / 2, y, a.x - (k + 1) / 2, y);
  track(c.pcb!, 'F', a.x - n / 2, a.y, a.x - n / 2, b.y);
  const cu = copperOf(c), into = (i: number) => ({ 'R1.a': i, 'R2.a': -i });
  trackFlows(cu, into(0));
  const t = performance.now(), f = trackFlows(cu, into(2)).filter((p) => Math.hypot(p.a.x - p.b.x, p.a.y - p.b.y) > 0.4);
  const ms = performance.now() - t;
  expect(ms).toBeLessThan(200);
  expect(f.length).toBeGreaterThan(1500);
  for (const p of f) expect(Math.abs(p.i)).toBeCloseTo(2, 3);
  const g = trackFlows(cu, into(0.5));
  expect(Math.abs(g[700].i)).toBeCloseTo(0.5, 3);
});

test('a copper area joins the pads of its net and keeps clear of the others', () => {
  const c = board();
  c.pcb!.nets = [{ id: 'n1', name: 'GND', pins: ['R1.a', 'R2.b'] }];
  c.pcb!.zones = [{ id: 'z1', layer: 'B', net: 'n1', pts: [{ x: 1, y: 1 }, { x: 20, y: 1 }, { x: 20, y: 20 }, { x: 1, y: 20 }] }];
  const cu = copperOf(c);
  expect(cu.node.get('R1.a')).toBe(cu.node.get('R2.b'));
  expect(cu.node.get('R1.b')).not.toBe(cu.node.get('R1.a'));
  expect(cu.areas).toHaveLength(1);
  // The free space round a pad of another net is at least the clearance.
  const pad = cu.items.find((x) => x.ref === 'R1.b')!;
  const holes = [...cu.areas[0].fill.holes, cu.areas[0].fill.outer];
  const least = Math.min(...holes.flatMap((h) => h.map((p, i) => gap(pad, { pts: [p, h[(i + 1) % h.length]], r: 0 }))));
  expect(least).toBeGreaterThan(mm(0.2) - 1e-3);
});

test('a circuit on tracks runs, and its tracks carry the current', () => {
  const c = empty();
  c.parts.push({ ...newPart(c, 'battery', 0, -8), id: 'BT1' }, { ...newPart(c, 'resistor', 5, 5, { resistance: 90 }), id: 'R1' }, { ...newPart(c, 'header2', 2, 12), id: 'J1' });
  const [a, b, j1, j2] = ['R1.a', 'R1.b', 'J1.1', 'J1.2'].map((r) => at(c, r));
  track(c.pcb!, 'F', j1.x, j1.y, a.x, a.y);
  track(c.pcb!, 'F', j2.x, j2.y, b.x, b.y);
  const end = (on: string, pad?: true) => ({ x: 0, y: 0, on, ...(pad && { pad }) });
  c.wires.push({ id: 'w1', a: end('BT1.pos'), b: end('J1.1', true), color: 'red' }, { id: 'w2', a: end('BT1.neg'), b: end('J1.2', true), color: 'black' });
  const sim = new Sim();
  sim.load(c);
  sim.advance(0.01);
  const r = sim.read();
  expect(Object.values(r.trackI).map(Math.abs).every((i) => i > 0.08 && i < 0.11)).toBe(true);
});

test('pads of one part never touch, in every footprint', () => {
  for (const type of Object.keys(PART)) {
    if (offBoard(type)) continue;
    for (const f of footprintsOf(type)) {
      const inst = { id: 'X1', type, x: 0, y: 0, rot: 0, p: PART[type].defaults, fp: f.id };
      const s = f.pads.map((p) => ({ pin: p.pin, ...padShape(inst, p) }));
      for (const [i, a] of s.entries()) for (const b of s.slice(0, i)) if (a.pin !== b.pin && gap(a, b) < mm(0.15)) throw new Error(`${type} ${f.id}: ${a.pin}–${b.pin} ${(gap(a, b) * 2.54).toFixed(2)} mm`);
      expect(new Set(f.pads.map((p) => p.pin)).size, `${type} ${f.id}`).toBe(PART[type].pins.length);
    }
  }
});
