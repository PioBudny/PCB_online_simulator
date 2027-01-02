import { mkdirSync, writeFileSync } from 'fs';
import { expect, test } from 'vitest';
import { copperOf } from '../pcb/copper';
import { EXAMPLES, example } from '../examples';
import { boardOf, part } from '../testboard';
import { emptyPcb, mm, toMm, type Pcb } from '../pcb/types';
import type { Circuit } from '../circuit';
import { readBoard } from './index';
import { footprintOf } from '../pcb/footprints';
import { kicadFootprints, kicadPcb, kicadProject, kicadRules } from './kicad-out';
import { collapse, portsOf } from '../schematic/sheets';
import { kicadSch, kicadSheets, kicadSymbols, padNumbers } from './kicad-sch';
import { symbolOf } from '../schematic/symbols';
import { groups, schNets } from '../schematic/netlist';

/** Four layers with every kind of thing: parts on both sides and turned, blind and buried vias, a slot, a hole, a cut-out, texts, an area. */
const mixed = (): Circuit => ({
  parts: [part('R1', 'resistor', 5, 5, {}, 1), { ...part('R2', 'resistor', 12, 5, {}, 3), fp: '0805', side: 'b' }, { ...part('U1', 'ne555', 18, 9, {}, 0) }, { ...part('D1', 'led', 6, 12, {}, 2), fp: '0805' }], wires: [],
  pcb: {
    ...emptyPcb(28, 20, 4), round: 1, stack: undefined, tear: undefined,
    tracks: [{ id: 't1', layer: 'F', w: mm(0.3), a: { x: 2, y: 2 }, b: { x: 8, y: 2 } }, { id: 't2', layer: '1', w: mm(0.2), a: { x: 8, y: 2 }, b: { x: 10, y: 2 } }],
    vias: [{ id: 'v1', x: 8, y: 2, d: mm(0.5), h: mm(0.2), from: 'F', to: '1' }, { id: 'v2', x: 10, y: 2, d: mm(0.5), h: mm(0.2), from: '1', to: '2' }, { id: 'v3', x: 24, y: 3, d: mm(0.8), h: mm(0.4) }],
    zones: [{ id: 'z1', layer: 'B', net: 'n1', top: 2, pts: [{ x: 1, y: 14 }, { x: 27, y: 14 }, { x: 27, y: 19 }, { x: 1, y: 19 }] }],
    nets: [{ id: 'n1', name: 'GND "0"', pins: ['R1.a', 'U1.1'], cls: 'power' }, { id: 'n2', name: 'SIG', pins: ['R1.b', 'R2.a', 'D1.a'] }],
    cuts: [{ id: 'k1', pts: [{ x: 26, y: 2 }], r: mm(1.6) }, { id: 'k2', pts: [{ x: 20, y: 2 }, { x: 22, y: 3 }], r: mm(0.6) }, { id: 'k3', pts: [{ x: 10, y: 8 }, { x: 12, y: 8 }, { x: 12, y: 10 }], r: 0 }],
    texts: [{ id: 's1', x: 14, y: 17, text: 'Płytka "4"', size: 1.5, w: 0.2, rot: 90, layer: 'FS' }, { id: 's2', x: 14, y: 12, text: 'BACK', size: 1.5, w: 0.2, rot: 0, layer: 'BS' }],
  },
} as Circuit);
const bytes = (s: string) => new TextEncoder().encode(s);

test('every ready board written for KiCad and read again has the same pads, nets, tracks and shape', () => {
  for (const e of [...EXAMPLES.map((x) => ({ name: x.name, circuit: () => boardOf(x.name) })), { name: 'four layers', circuit: mixed }]) {
    const c = e.circuit(), text = kicadPcb(c, e.name), at = `${e.name}:`;
    // KICAD_OUT=<folder> keeps the files, to open them in KiCad.
    if (process.env.KICAD_OUT) mkdirSync(process.env.KICAD_OUT, { recursive: true }), writeFileSync(`${process.env.KICAD_OUT}/${e.name.replace(/\W+/g, '_')}.kicad_pcb`, text), writeFileSync(`${process.env.KICAD_OUT}/${e.name.replace(/\W+/g, '_')}.kicad_pro`, kicadProject(c, e.name));
    const back = readBoard('x.kicad_pcb', bytes(text)).doc.pcb, b = c.pcb!, q = back.pcb!;
    const size = (x: Pcb) => [toMm(x.w).toFixed(1), toMm(x.h).toFixed(1), x.layers === 1 ? 2 : x.layers];
    expect([at, size(q)]).toEqual([at, size(b)]);
    const places = (x: typeof c) => copperOf(x).items.filter((i) => i.kind === 'pad').map((i) => `${toMm(i.c.x).toFixed(2)},${toMm(i.c.y).toFixed(2)},${i.hole ? toMm(i.hole).toFixed(2) : i.mask}`).sort();
    expect([at, places(back)]).toEqual([at, places(c)]);
    expect([at, q.vias.length, q.zones.length, q.texts?.length ?? 0]).toEqual([at, b.vias.length, b.zones.length, b.texts?.length ?? 0]);
    // Pins that belong together there belong together here, by place.
    const groups = (x: typeof c) => { const cu = copperOf(x); return x.pcb!.nets.map((n) => n.pins.map((p) => cu.items.find((i) => i.kind === 'pad' && i.ref === p)).filter((i) => i).map((i) => `${toMm(i!.c.x).toFixed(1)},${toMm(i!.c.y).toFixed(1)}`).sort().join(' ')).filter((g) => g.includes(' ')).sort(); };
    for (const g of groups(c)) expect([at, groups(back).some((h) => g.split(' ').every((p) => h.includes(p)))]).toEqual([at, true]);
  }
});

test('the project file has the rules and the classes', () => {
  const c = mixed(), p = JSON.parse(kicadProject(c, 'x'));
  expect(p.board.design_settings.rules.min_track_width).toBe(c.pcb!.rules.min);
  expect(p.net_settings.classes[0].name).toBe('Default');
  expect(p.net_settings.classes.length).toBeGreaterThan(1);
});

/** What KiCad should find: pads together, by designator and number. */
const wanted = (c: Circuit) => groups(schNets(c, c.sch!)).map((g) => [...new Set(g.flatMap((r) => { const [id, pin] = r.split('.'), p = c.parts.find((q) => q.id === id)!; return [pin, ...(symbolOf(p.type).merge?.find((m) => m[0] === pin)?.slice(1) ?? [])].flatMap((q) => padNumbers(p).get(q) ?? []).map((n) => `${id}-${n}`); }))].sort()).filter((g) => g.length > 1);

test('a schematic of three sheets is written as three files that belong together', async () => {
  for (const e of EXAMPLES.filter((x) => x.sch)) {
    const c = await example(e.name, 'sch'), ids = c.parts.map((p) => p.id);
    if (ids.length < 4) continue;
    const a = collapse(c, '', ids.slice(ids.length >> 1), 'Second half'), b = collapse({ ...c, sch: a.sch }, a.id, ids.slice(-1), 'Deep'), whole = { ...c, sch: b.sch }, name = `S_${e.name.replace(/\W+/g, '_')}`, files = kicadSheets(whole, name);
    expect(files.map((f) => f.name)).toEqual([`${name}.kicad_sch`, 'Second half.kicad_sch', 'Deep.kicad_sch']);
    expect(files.map((f) => f.data.match(/\n\t\(sheet\n/g)?.length ?? 0)).toEqual([1, 1, 0]);
    expect(files.flatMap((f) => f.data.match(/\n\t\(symbol\n/g) ?? []).length).toBe(ids.length + b.sch.power.filter((p) => p.kind !== 'port').length);
    const labels = (t: string) => new Set([...t.matchAll(/\(hierarchical_label "([^"]+)"/g)].map((m) => m[1])).size;
    expect(labels(files[1].data)).toBe(portsOf(b.sch, a.id).l.length + portsOf(b.sch, a.id).r.length);
    if (process.env.KICAD_OUT) { const d = `${process.env.KICAD_OUT}/sheets/${name}`; mkdirSync(d, { recursive: true }); for (const f of files) writeFileSync(`${d}/${f.name}`, f.data); writeFileSync(`${process.env.KICAD_OUT}/sheets/${name}.nets.json`, JSON.stringify(wanted(c))); }
  }
});

test('every ready schematic written for KiCad has its symbols, wires and labels', async () => {
  for (const e of EXAMPLES.filter((x) => x.sch)) {
    const c = await example(e.name, 'sch'), text = kicadSch(c, e.name, boardOf(e.name)), at = `${e.name}:`;
    if (process.env.KICAD_OUT) {
      writeFileSync(`${process.env.KICAD_OUT}/${e.name.replace(/\W+/g, '_')}.kicad_sch`, text);
      const nets = wanted(c);
      writeFileSync(`${process.env.KICAD_OUT}/${e.name.replace(/\W+/g, '_')}.nets.json`, JSON.stringify(nets));
    }
    expect([at, text.match(/\n\t\(symbol\n?/g)?.length]).toEqual([at, c.parts.length + c.sch!.power.length]);
    expect([at, /NaN|undefined|Infinity/.test(text)]).toEqual([at, false]);
    for (const p of c.parts) expect([at, text.includes(`"Reference" "${p.id}"`)]).toEqual([at, true]);
  }
});

test('numbers to buy by and parts that are not fitted are kept in the board file', () => {
  const c = mixed();
  c.parts[0].buy = { mpn: 'RC0805-4K7', lcsc: 'C25803', of: '' };
  c.parts[1].out = [''];
  const back = readBoard('x.kicad_pcb', bytes(kicadPcb(c, 'x'))).doc.pcb.parts, of = (id: string) => back.find((p) => p.id === id)!;
  expect([of('R1').buy?.mpn, of('R1').buy?.lcsc, of('R1').out, of('R2').out, of('R2').buy]).toEqual(['RC0805-4K7', 'C25803', undefined, [''], undefined]);
});

test('rules of layers, rooms, pairs and lengths go to KiCad as its own rules, parts as libraries', () => {
  const c = mixed(), b = c.pcb!;
  b.classes = [{ id: 'k1', name: "fast 'n'", track: 0.2, clear: 0.3, via: 0.6, drill: 0.3, on: { '1': { track: 0.12, clear: 0.5 } }, only: ['F', '1'], most: 60, vias: 2, skew: 0.5, loose: 5, pair: { w: 0.15, gap: 0.12 } }];
  b.nets[1].cls = 'k1', b.nets.push({ id: 'n3', name: 'SIG2', pins: ['D1.k'], cls: 'k1' });
  b.between = [{ a: 'k1', b: 'power', clear: 0.4 }], b.match = [{ id: 'm1', name: 'data', nets: ['n2', 'n3'], tol: 1 }];
  b.rooms = [{ id: 'r1', name: 'Under U1', layer: 'F', clear: 0.1, track: 0.1, pts: [{ x: 16, y: 7 }, { x: 24, y: 7 }, { x: 24, y: 12 }, { x: 16, y: 12 }] }];
  c.parts[0].pads = footprintOf(c.parts[0]).pads;
  const text = kicadRules(c), names = [...text.matchAll(/^\(rule "([^"]+)"/gm)].map((m) => m[1]);
  // The larger clearance stands later, rooms last: KiCad takes the last rule that fits.
  expect(names.filter((n) => /clearance|power$/.test(n))).toEqual(["fast 'n' to power", "fast 'n', In1.Cu: clearance", 'Under U1 (1): clearance']);
  expect(text).toContain("A.NetClass == 'fast ?n?' && B.NetClass == 'power'");
  expect(text).toContain("A.intersectsArea('Under U1 (1)')");
  expect(names).toContain("fast 'n': not on B.Cu");
  const p = JSON.parse(kicadProject(c, 'x'));
  expect([p.board.design_settings.rules.min_clearance, p.net_settings.classes.find((k: { name: string }) => k.name === "fast 'n'").diff_pair_gap]).toEqual([0.1, 0.12]);
  const feet = kicadFootprints(c), board = kicadPcb(c, 'x');
  expect(feet.length).toBeGreaterThan(0);
  for (const f of feet) expect(board).toContain(`"PCB_simulator:${f.name.replace('.kicad_mod', '')}"`);
  if (process.env.KICAD_OUT) {
    const d = `${process.env.KICAD_OUT}/rules`;
    mkdirSync(`${d}/PCB_simulator.pretty`, { recursive: true });
    writeFileSync(`${d}/rules.kicad_pcb`, board), writeFileSync(`${d}/rules.kicad_pro`, kicadProject(c, 'rules')), writeFileSync(`${d}/rules.kicad_dru`, text);
    for (const f of feet) writeFileSync(`${d}/PCB_simulator.pretty/${f.name}`, f.data);
  }
  expect(kicadRules({ ...c, pcb: emptyPcb() })).toBe('');
  // KiCad reads `hide` only after the offset; the other way round it does not open the file.
  const book = { lib: new Map(), known: new Map() };
  expect(kicadSheets({ ...c, pcb: undefined, sch: { at: { R1: { x: 2, y: 2, rot: 0 } }, wires: [], power: [] } }, 'x', undefined, book)[0].data).toMatch(/\(pin_names \(offset 0\) hide\)/);
  expect(kicadSymbols(book)).toContain('(symbol "resistor_0"');
});
