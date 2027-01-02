import { expect, test } from 'vitest';
import data from '../examples-data.json';
import type { Circuit } from '../circuit';
import { emptyDoc } from '../circuit';
import { clean } from '../share';
import { carryBack, compare, keyOf, remarks, transfer } from './sync';
import { routeAll } from './autoroute';
import { drc } from './drc';

type Ex = { name: string; pcb: object; sch?: object };
const list = data as unknown as Ex[];
const doc = (e: Ex) => clean({ pcb: e.pcb, sch: e.sch });
const of = (name: string) => doc(list.find((e) => e.name.includes(name))!);

test('a ready circuit is the same on its schematic and its board', () => {
  const bad = list.filter((e) => e.sch).map((e) => { const d = doc(e); return [e.name, compare(d.sch, d.pcb)] as const; }).filter(([, l]) => l.length);
  expect(bad.map(([n, l]) => `${n}: ${JSON.stringify(l.slice(0, 3))}`)).toEqual([]);
}, 60_000);

test('differences are found and gone after the transfer', () => {
  const { sch, pcb } = of('LED with resistor');
  const r = pcb.parts.find((p) => p.type === 'resistor')!;
  r.p.resistance = 47;
  const led = pcb.parts.findIndex((p) => p.type === 'led'), id = pcb.parts[led].id;
  pcb.parts.splice(led, 1);
  for (const n of pcb.pcb!.nets) n.pins = n.pins.filter((p) => !p.startsWith(`${id}.`));
  pcb.parts.push({ ...r, id: 'R9', x: r.x + 20 });
  const found = compare(sch, pcb);
  expect(found).toContainEqual({ kind: 'missing', part: id });
  expect(found).toContainEqual({ kind: 'extra', part: 'R9' });
  expect(found.find((d) => d.kind === 'value')).toMatchObject({ part: r.id, sch: '330 Ω', pcb: '47 Ω' });
  const t = transfer(sch, pcb, { remove: true });
  expect(t).toMatchObject({ added: [id], gone: ['R9'], changed: [r.id] });
  expect(t.circuit.parts.find((p) => p.id === r.id)).toMatchObject({ x: r.x, y: r.y, fp: r.fp });
  expect(compare(sch, t.circuit)).toEqual([]);
});

test('joined and open nets are told apart', () => {
  const { sch, pcb } = of('LED with resistor');
  const [a, b] = pcb.pcb!.nets;
  b.pins.push(...a.pins);
  pcb.pcb!.nets = pcb.pcb!.nets.filter((n) => n !== a);
  expect(compare(sch, pcb).map((d) => d.kind)).toContain('joined');
  const other = of('LED with resistor');
  other.pcb.pcb!.nets = [];
  other.pcb.pcb!.tracks = [];
  expect(compare(other.sch, other.pcb).filter((d) => d.kind === 'open').length).toBeGreaterThan(1);
});

test('schematics become boards that can be laid', () => {
  for (const name of ['LED with resistor', 'NE555', 'full-wave', 'Astable']) {
    const e = list.find((x) => x.name.toLowerCase().includes(name.toLowerCase()) && x.sch);
    if (!e) continue;
    const t = transfer(doc(e).sch, emptyDoc().pcb), c: Circuit = t.circuit;
    expect(compare(doc(e).sch, c), e.name).toEqual([]);
    const done = routeAll(c);
    expect(done.left, e.name).toBe(0);
    expect(drc({ ...c, pcb: done.pcb }).filter((v) => v.severity === 'error'), e.name).toEqual([]);
    expect(compare(doc(e).sch, { ...c, pcb: done.pcb }), e.name).toEqual([]);
    // Once more changes nothing.
    const again = transfer(doc(e).sch, { ...c, pcb: done.pcb });
    expect([again.added, again.gone, again.changed]).toEqual([[], [], []]);
    expect(again.circuit.pcb!.nets.map((n) => n.id).sort()).toEqual(c.pcb!.nets.map((n) => n.id).sort());
  }
}, 60_000);

test('a connector only on the board and another case are remarks, not differences', () => {
  const { sch, pcb } = of('LED with resistor');
  pcb.parts.push({ id: 'J9', type: 'header2', x: 5, y: 5, rot: 0, p: {} });
  expect(compare(sch, pcb).filter((d) => 'part' in d && d.part === 'J9')).toEqual([]);
  expect(remarks(sch, pcb).own).toContain('J9');
});

test('changes made on the board are carried back to every ready schematic', () => {
  for (const e of list.filter((x) => x.sch)) {
    const d = doc(e), c = d.pcb, b = c.pcb!, r = c.parts.find((p) => p.type === 'resistor'), n = b.nets.find((q) => q.pins.length > 2 && q.pins.every((p) => d.sch.parts.some((s) => s.id === p.split('.')[0])));
    if (!r || !n) continue;
    // Another value, a new part on two nets, and a pin that leaves its net (copper and cables do not matter here).
    r.p = { ...r.p, resistance: 12345 };
    c.parts.push({ id: 'R99', type: 'resistor', x: 500, y: 500, rot: 0, p: { resistance: 220 } });
    b.tracks = [], b.vias = [], b.zones = [], c.wires = c.wires.filter(() => false);
    const off = n.pins.pop()!;
    n.pins.push('R99.a'), b.nets.push({ id: 'n998', name: 'NEW', pins: ['R99.b', off] });
    const before = compare(d.sch, c).map((x) => x.kind), t = carryBack(d.sch, c, new Set(compare(d.sch, c).filter((x) => x.kind === 'missing').map(keyOf)));
    expect([e.name, before.includes('value'), before.includes('extra'), before.includes('open')]).toEqual([e.name, true, true, true]);
    expect([e.name, compare(t.circuit, c).filter((x) => x.kind !== 'missing')]).toEqual([e.name, []]);
    expect(t.circuit.sch!.at.R99).toBeDefined();
    // Symbols that were there keep their places.
    for (const p of d.sch.parts) expect([e.name, t.circuit.sch!.at[p.id]]).toEqual([e.name, d.sch.sch!.at[p.id]]);
  }
});

test('an empty schematic is drawn from the board', () => {
  for (const e of list.filter((x) => x.sch)) {
    const d = doc(e), t = carryBack(emptyDoc().sch, d.pcb);
    expect([e.name, compare(t.circuit, d.pcb)]).toEqual([e.name, []]);
    expect(Object.keys(t.circuit.sch!.at).length).toBeGreaterThanOrEqual(t.circuit.parts.length);
  }
});
