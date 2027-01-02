import { expect, test } from 'vitest';
import { emptyDoc, type Circuit } from '../circuit';
import { decode, encode } from '../share';
import { copperOf } from './copper';
import { drc, findings, nameOfFinding } from './drc';
import { drcMessages, violationText } from './drc-text';
import { route } from './router';
import { emptyPcb, mm, RULES, type Pcb, type Rule } from './types';

const R = (id: string, x: number, y: number) => ({ id, type: 'resistor', x, y, rot: 0, p: { resistance: 100 } });
const board = (pcb: Partial<Pcb> = {}, parts = [R('R1', 4, 4), R('R2', 14, 4)]): Circuit => ({ parts, wires: [], pcb: { ...emptyPcb(24, 16), nets: [{ id: 'n1', name: 'SIG', pins: ['R1.b', 'R2.a'] }], ...pcb } });
const only = (c: Circuit, rule: Rule) => drc(c).filter((v) => v.rule === rule);
const pads = (c: Circuit) => Object.fromEntries(copperOf(c).items.filter((x) => x.kind === 'pad').map((x) => [x.ref, x.c]));
/** The two resistors joined by a track straight across. */
const joined = (pcb: Partial<Pcb> = {}, w = 0.25) => { const c = board(pcb), p = pads(c); c.pcb!.tracks = [{ id: 't1', layer: 'F', w: mm(w), a: p['R1.b'], b: p['R2.a'] }]; return c; };

test('holes smaller than the board allows, copper round the holes of pads', () => {
  const c = joined({ vias: [{ id: 'v1', x: 10, y: 10, d: mm(0.6), h: mm(0.15), net: 'n1' }] });
  expect(only(c, 'drill').map((v) => v.refs)).toEqual([['v1']]);
  const thin = board();
  thin.parts[0] = { ...thin.parts[0], pads: { 0: { w: mm(1), h: mm(1), drill: mm(0.9) } } };
  const [v] = only(thin, 'ring');
  expect(v.refs[0]).toMatch(/^R1\./);
  expect(v.value).toBeCloseTo(0.05, 2);
  expect(violationText(thin, v).text).toContain(v.refs[0]);
});

test('limits of a class: thinnest track, longest net, most vias, pairs of even length', () => {
  const cls = { id: 'k1', name: 'Fast', track: 0.3, clear: 0.2, via: 0.8, drill: 0.4 }, nets = [{ id: 'n1', name: 'SIG', pins: ['R1.b', 'R2.a'], cls: 'k1' }];
  const at = (more: object, w = 0.25) => joined({ nets, classes: [{ ...cls, ...more }] }, w);
  expect(drc(at({ min: 0.25, most: 30, vias: 0 }))).toEqual([]);
  expect(only(at({ min: 0.3 }), 'width')[0]).toMatchObject({ least: 0.3, refs: ['t1'] });
  const [long] = only(at({ most: 10 }), 'length');
  expect(long.value).toBeGreaterThan(10);
  expect(long.refs).toEqual(['n1']);
  const c = at({ vias: 0 }), t = c.pcb!.tracks[0];
  c.pcb!.vias = [{ id: 'v1', x: (t.a.x + t.b.x) / 2, y: t.a.y, d: mm(0.8), h: mm(0.4) }];
  expect(only(c, 'vias')[0]).toMatchObject({ value: 1, least: 0 });

  const parts = [R('R1', 4, 4), R('R2', 14, 4), R('R3', 4, 8), R('R4', 14, 8)], pair = board({ classes: [{ ...cls, skew: 0.5 }], nets: [{ id: 'a', name: 'D+', pins: ['R1.b', 'R2.a'], cls: 'k1' }, { id: 'b', name: 'D-', pins: ['R3.b', 'R4.a'], cls: 'k1' }] }, parts), p = pads(pair);
  const m = { x: (p['R3.b'].x + p['R4.a'].x) / 2, y: 11 };
  pair.pcb!.tracks = [{ id: 't1', layer: 'F', w: 0.1, a: p['R1.b'], b: p['R2.a'] }, { id: 't2', layer: 'F', w: 0.1, a: p['R3.b'], b: m }, { id: 't3', layer: 'F', w: 0.1, a: m, b: p['R4.a'] }];
  expect(only(pair, 'skew')[0]).toMatchObject({ least: 0.5, refs: ['a', 'b'] });
});

test('print on a pad and parts closer than allowed', () => {
  const c = joined(), p = pads(c)['R1.a'], text = { id: 's1', text: 'IIII', x: p.x, y: p.y, size: 2, w: 0.2, rot: 0, layer: 'FS' as const };
  c.pcb!.texts = [text];
  expect(only(c, 'silk')).toHaveLength(1);
  c.pcb!.texts = [{ ...text, y: 13 }];
  expect(only(copy(c), 'silk')).toEqual([]);
  const near = board({ nets: [] }, [R('R1', 4, 4), R('R2', 4, 5)]);
  expect(only(near, 'overlap')).toEqual([]);
  near.pcb!.rules = { ...RULES, parts: 2 };
  expect(only(copy(near), 'overlap')[0]).toMatchObject({ least: 2 });
});
const copy = (c: Circuit): Circuit => structuredClone(c);

test('sharp bends are looked for only when asked', () => {
  const c = joined(), t = c.pcb!.tracks[0], m = { x: 10, y: 9 };
  c.pcb!.tracks = [{ ...t, b: m }, { ...t, id: 't2', a: m, b: { x: 9.5, y: 4.5 } }];
  expect(only(c, 'angle')).toEqual([]);
  c.pcb!.checks = { angle: 'warning', dangling: 'off' };
  const now = copy(c);
  expect(only(now, 'angle')).toHaveLength(1);
  expect(only(now, 'dangling')).toEqual([]);
});

test('a finding can count for less, and be accepted', () => {
  const c = board(), [v] = drc(c);
  expect(v).toMatchObject({ rule: 'missing', severity: 'warning' });
  c.pcb!.checks = { missing: 'error' };
  expect(drc(copy(c))[0].severity).toBe('error');
  c.pcb!.waived = [nameOfFinding(v)];
  const f = findings(copy(c));
  expect(f.list).toEqual([]);
  expect(f.waived).toHaveLength(1);
  expect(drcMessages(copy(c))).toEqual([]);
});

test('two classes keep a distance of their own, and the router keeps it too', () => {
  const parts = [R('R1', 4, 4), R('R2', 14, 4), R('R3', 4, 7), R('R4', 14, 7)];
  const c = board({ nets: [{ id: 'n1', name: 'SIG', pins: ['R1.b', 'R2.a'] }, { id: 'n2', name: 'V', pins: ['R3.b', 'R4.a'], cls: 'power' }] }, parts), p = pads(c);
  c.pcb!.tracks = [{ id: 't1', layer: 'F', w: mm(0.25), a: p['R1.b'], b: p['R2.a'] }, { id: 't2', layer: 'F', w: mm(0.5), a: p['R3.b'], b: p['R4.a'] }];
  expect(only(c, 'clearance')).toEqual([]);
  c.pcb!.between = [{ a: '', b: 'power', clear: 8 }];
  const far = copy(c);
  expect(only(far, 'clearance').some((v) => Math.abs(v.least! - 8) < 1e-6)).toBe(true);
  // A track drawn past the other class stays away from it.
  c.pcb!.between = [{ a: '', b: 'power', clear: 3 }];
  c.pcb!.tracks = [c.pcb!.tracks[1]];
  const d = copy(c), end = { x: 10, y: 6 };
  const plan = route(d, { p: pads(d)['R1.b'], node: copperOf(d).node.get('R1.b'), layer: 'F', w: mm(0.25) }, end, undefined, { mode: 'mark', diagonal: true, via: { d: mm(0.8), h: mm(0.4) } });
  expect(plan.ok).toBe(false);
  expect(plan.hits.map((x) => x.ref)).toContain('t2');
  expect(route(copy({ ...d, pcb: { ...d.pcb!, between: undefined } }), { p: pads(d)['R1.b'], node: copperOf(d).node.get('R1.b'), layer: 'F', w: mm(0.25) }, end, undefined, { mode: 'mark', diagonal: true, via: { d: mm(0.8), h: mm(0.4) } }).ok).toBe(true);
});

test('all of it is kept in a link and in a file', () => {
  const c = joined({ classes: [{ id: 'k1', name: 'Fast', track: 0.3, clear: 0.2, via: 0.8, drill: 0.4, min: 0.2, most: 80, vias: 2, skew: 0.5 }], between: [{ a: 'k1', b: 'power', clear: 1 }], checks: { angle: 'warning' }, waived: ['missing:R1.b,R2.a'], rules: { ...RULES, edge: 0, parts: 0.5 } });
  expect(decode('#' + encode({ ...emptyDoc(), pcb: c })).pcb.pcb).toMatchObject({ classes: c.pcb!.classes, between: c.pcb!.between, checks: c.pcb!.checks, waived: c.pcb!.waived, rules: c.pcb!.rules });
  const bad = { ...c, pcb: { ...c.pcb!, between: [{ a: 'nope', b: '', clear: 1 }], checks: { nope: 'off', short: 'maybe' }, waived: ['<b>', 5] } } as unknown as Circuit;
  const back = decode('#' + encode({ ...emptyDoc(), pcb: bad })).pcb.pcb!;
  expect([back.between, back.checks, back.waived]).toEqual([undefined, undefined, undefined]);
});

test('copper over the edge of the board is an error, near it a warning', () => {
  const c = board();
  c.pcb!.tracks = [{ id: 't1', layer: 'F', w: 0.1, a: { x: 12, y: 8 }, b: { x: 30, y: 8 } }, { id: 't2', layer: 'F', w: 0.1, a: { x: 5, y: 0.1 }, b: { x: 9, y: 0.1 } }];
  expect(only(c, 'edge').map((v) => [v.refs[0], v.severity])).toEqual([['t1', 'error'], ['t2', 'warning']]);
});

test('a part named like a track does not hide that they are too near', () => {
  const near = (id: string) => { const c = board({}, [R(id, 4, 4)]), p = pads(c)[`${id}.a`]; c.pcb!.nets = []; c.pcb!.tracks = [{ id: 't1', layer: 'F', w: 0.1, a: { x: p.x - 1, y: p.y + 0.45 }, b: { x: p.x + 1, y: p.y + 0.45 } }]; return only(c, 'clearance').length + only(c, 'short').length; };
  expect(near('t1')).toBe(near('R1'));
});
