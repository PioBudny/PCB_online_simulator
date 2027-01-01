// Copies of parts on the schematic and on the board, parts named anew, corners of wires given by hand.
import { expect, test } from 'vitest';
import { emptyDoc, newPart, type Circuit, type Doc } from './circuit';
import { putPcb, putSch, takePcb, takeSch } from './clipboard';
import { numbered, renameBoth, renamed } from './rename';
import { classOf, mm } from './pcb/types';
import { pinMap, route, symbols } from './schematic/route';
import { syncSchematic } from './schematic/layout';
import { compare, keyOf, transfer } from './pcb/sync';
import { decode, encode } from './share';

/** A divider: battery, two resistors, ground. */
function divider(): Circuit {
  const c = emptyDoc().sch;
  const add = (type: string, x: number, y: number, p = {}) => { const q = newPart(c, type, 0, 0, p); c.parts.push(q); c.sch!.at[q.id] = { x, y, rot: 0 }; return q.id; };
  add('battery', 0, 0), add('resistor', 10, 0, { resistance: 1000 }), add('resistor', 10, 8, { resistance: 2200 });
  c.sch!.power.push({ id: '$1', kind: 'gnd', name: 'GND', x: 20, y: 12, rot: 0 });
  c.sch!.wires.push(['BT1.pos', 'R1.a'], ['R1.b', 'R2.a'], ['R2.b', 'BT1.neg'], ['BT1.neg', '$1.p']);
  return c;
}
const pinsOf = (c: Circuit) => c.parts.map((p) => p.id);

test('symbols copied on the schematic get free names and keep their wires', () => {
  const c = divider(), pins = Object.keys(pinMap(symbols(c, c.sch!)));
  void pins;
  c.sch!.bends = [{ wire: ['R1.b', 'R2.a'], pts: [{ x: 15, y: 4 }] }];
  const clip = takeSch(c, ['R1', 'R2', '$1'])!, ids = putSch(c, clip, { x: 40, y: 20 });
  expect(ids).toEqual(['R3', 'R4', '$2']);
  expect(c.parts.find((p) => p.id === 'R4')!.p.resistance).toBe(2200);
  expect(c.sch!.wires.slice(4)).toContainEqual(['R3.b', 'R4.a']);
  // R2 and the ground were joined through the battery, which was not copied.
  expect(c.sch!.wires.slice(4).some((w) => w.includes('$2.p') && w.some((r) => r === 'R4.b'))).toBe(true);
  expect(c.sch!.bends).toHaveLength(2);
  expect(c.sch!.at.R4.y - c.sch!.at.R3.y).toBe(8);
});

test('a piece of a board copied: tracks along, supplies shared, signals apart', () => {
  const c = emptyDoc().pcb, r = (x: number) => { const p = { ...newPart(c, 'resistor', x, 5), fp: '0805' }; c.parts.push(p); return p.id; };
  r(4), r(10);
  c.pcb!.nets = [{ id: 'n1', name: 'SIG', pins: ['R1.b', 'R2.a'] }, { id: 'n2', name: 'GND', pins: ['R1.a', 'R2.b'], cls: 'power' }];
  c.pcb!.tracks = [{ id: 't1', layer: 'F', w: mm(0.25), a: { x: 4, y: 5 }, b: { x: 10, y: 5 } }];
  const ids = putPcb(c, takePcb(c, ['R1', 'R2', 't:t1'])!, { x: 7, y: 12 });
  expect(ids).toEqual(['R3', 'R4', 't:t2']);
  expect(c.pcb!.nets.find((n) => n.name === 'GND')!.pins).toEqual(['R1.a', 'R2.b', 'R3.a', 'R4.b']);
  expect(c.pcb!.nets.find((n) => n.name === 'SIG_2')!.pins).toEqual(['R3.b', 'R4.a']);
  expect(c.parts[2]).toMatchObject({ fp: '0805', x: 4, y: 12 });
});

test('renaming changes wires, nets and scopes, and the other circuit gives way', () => {
  const d: Doc = { pcb: emptyDoc().pcb, sch: divider() };
  for (const id of ['R1', 'R9']) d.pcb.parts.push({ ...newPart(d.pcb, 'resistor', 3, 3), id });
  d.pcb.pcb!.nets = [{ id: 'n1', name: 'A', pins: ['R1.a', 'R9.a'] }];
  d.sch.scopes = [{ traces: ['p:R1', 'n:R1.b'], span: 1, v: true, i: true }];
  const next = renameBoth(d, 'sch', new Map([['R1', 'R9']]));
  expect(pinsOf(next.sch)).toEqual(['BT1', 'R9', 'R2']);
  expect(next.sch.sch!.wires[1]).toEqual(['R9.b', 'R2.a']);
  expect(next.sch.scopes![0].traces).toEqual(['p:R9', 'n:R9.b']);
  expect(next.pcb.parts.map((p) => p.id)).toEqual(['R9', 'R3']);
  expect(next.pcb.pcb!.nets[0].pins).toEqual(['R9.a', 'R3.a']);
  // Two change places at once.
  expect(pinsOf(renamed(d.sch, new Map([['R1', 'R2'], ['R2', 'R1']])))).toEqual(['BT1', 'R2', 'R1']);
});

test('numbered again from the top left', () => {
  const c = divider();
  c.sch!.at.R2 = { x: 2, y: -12, rot: 0 };
  expect([...numbered(c)]).toEqual([['R2', 'R1'], ['R1', 'R2']]);
});

test('a wire goes through the corners it was given, and keeps them in a link', () => {
  const c = divider(), s = c.sch!;
  const line = () => route(c, s).find((g) => g.pins.includes('R1.b'))!.branches.flatMap((b) => b.pts);
  s.bends = [{ wire: ['R1.b', 'R2.a'], pts: [{ x: 18, y: 4 }, { x: 18, y: 6 }] }];
  expect(line().some((p) => p.x === 18)).toBe(true);
  expect(route(c, s).every((g) => g.branches.every((b) => !b.air))).toBe(true);
  expect(decode(`#${encode({ pcb: emptyDoc().pcb, sch: c }).replace(/^#/, '')}`).sch.sch!.bends).toEqual(s.bends);
  // A wire that is gone takes its corners along.
  s.wires = s.wires.filter((w) => !w.includes('R1.b'));
  expect(syncSchematic(c).bends).toBeUndefined();
});

test('only the ticked differences are carried over', () => {
  const sch = divider(), pcb = transfer(sch, emptyDoc().pcb).circuit;
  sch.parts.find((p) => p.id === 'R1')!.p.resistance = 4700;
  sch.parts.find((p) => p.id === 'R2')!.fp = '1206';
  sch.parts.push({ ...newPart(sch, 'led', 0, 0) });
  sch.sch!.at.D1 = { x: 30, y: 0, rot: 0 };
  const list = compare(sch, pcb);
  expect(list.map(keyOf).sort()).toEqual(['missing:D1', 'value:R1:resistance', 'value:R2:fp']);
  const some = transfer(sch, pcb, { skip: new Set(['missing:D1', 'value:R1:resistance']) });
  expect(compare(sch, some.circuit).map(keyOf).sort()).toEqual(['missing:D1', 'value:R1:resistance']);
  expect(some.circuit.parts.find((p) => p.id === 'R2')!.fp).toBe('1206');
  // A connection that is left as it is.
  sch.sch!.wires = sch.sch!.wires.filter((w) => w[0] !== 'R1.b');
  const joined = compare(sch, some.circuit).find((d) => d.kind === 'joined')!;
  const kept = transfer(sch, some.circuit, { skip: new Set([keyOf(joined)]) }).circuit;
  expect(compare(sch, kept).map((d) => d.kind)).toEqual(['joined']);
});

test('a copy keeps the rules of its class on a board where the same id is another class', () => {
  const board = (name: string, clear: number) => {
    const c = emptyDoc().pcb;
    for (const x of [4, 10]) c.parts.push({ ...newPart(c, 'resistor', x, 5), fp: '0805' });
    c.pcb!.nets = [{ id: 'n1', name: '230V', pins: ['R1.b', 'R2.a'], cls: 'k1' }, { id: 'n2', name: 'L', pins: ['R1.a', 'R2.b'], cls: 'k1' }];
    c.pcb!.classes = [{ id: 'k1', name, track: 2, clear, via: 0.8, drill: 0.4 }];
    return c;
  };
  const from = board('Mains', 6), to = board('Thin', 0.15), clear = (name: string) => classOf(to.pcb!, to.pcb!.nets.find((n) => n.name === name)).clear;
  putPcb(to, takePcb(from, ['R1', 'R2'])!, { x: 7, y: 12 });
  expect([clear('L'), clear('L_2'), clear('230V')]).toEqual([0.15, 6, 6]);
  // Once more, and on its own board: no more classes.
  putPcb(to, takePcb(from, ['R1', 'R2'])!, { x: 7, y: 18 }), putPcb(from, takePcb(from, ['R1', 'R2'])!, { x: 7, y: 12 });
  expect([to.pcb!.classes!.length, from.pcb!.classes!.length]).toEqual([2, 1]);
});
