import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import data from '../examples-data.json';
import { setBuy } from '../bom';
import { simulate } from '../simulate';
import { orderOf } from './order';
import { clean } from '../share';
import { crc32, zip } from '../zip';
import { copperOf } from './copper';
import { assemblyPdf } from './assembly';
import { fabFiles } from './fab';
import { ipc2581 } from './ipc2581';
import { ipc356 } from './ipc356';

const board = (name: string) => clean({ pcb: (data as unknown as { name: string; pcb: object }[]).find((e) => e.name.includes(name))!.pcb }).pcb;

test('production files: one Gerber per layer, every pad and hole in them', () => {
  const c = board('LED with resistor');
  c.pcb!.cuts = [{ id: 'c1', pts: [{ x: 1.6, y: 1.6 }], r: 0.63 }, { id: 'c2', pts: [{ x: 5, y: 1 }, { x: 6, y: 1 }], r: 0.2 }];
  c.pcb!.texts = [{ id: 's1', x: 5, y: 2, text: 'V1', size: 1.5, w: 0.2, rot: 0, layer: 'FS' }];
  c.pcb!.zones = [{ id: 'z1', layer: 'B', net: c.pcb!.nets[0].id, pts: [{ x: 0, y: 0 }, { x: c.pcb!.w, y: 0 }, { x: c.pcb!.w, y: c.pcb!.h }, { x: 0, y: c.pcb!.h }] }];
  const files = fabFiles(c, 'led'), of = (end: string) => files.find((f) => f.name.endsWith(end))!.data, cu = copperOf(c);
  expect(files.map((f) => f.name.slice(4))).toEqual(['F_Cu.gtl', 'B_Cu.gbl', 'F_Mask.gts', 'F_Paste.gtp', 'F_Silkscreen.gto', 'B_Mask.gbs', 'B_Paste.gbp', 'B_Silkscreen.gbo', 'Edge_Cuts.gm1', 'PTH.drl', 'NPTH.drl', 'pos.csv', 'bom.csv', 'netlist.ipc', 'ipc2581.xml', 'assembly.html', 'assembly.pdf']);
  if (process.env.FAB) { mkdirSync(process.env.FAB, { recursive: true }); for (const f of files) writeFileSync(`${process.env.FAB}/${f.name}`, f.data); writeFileSync(`${process.env.FAB}/all.zip`, zip(files)); }
  const flashes = (s: string) => s.split('\n').filter((l) => l.endsWith('D03*')).length, tops = cu.items.filter((x) => x.kind === 'pad' && x.mask & 1);
  expect(flashes(of('gtl'))).toBe(tops.length + c.pcb!.vias.length);
  expect(flashes(of('gts'))).toBe(tops.length);
  expect(flashes(of('gtp'))).toBe(tops.filter((x) => !x.hole).length);
  expect(of('gbl')).toContain('G36*');
  expect(of('gm1')).toContain('%TF.FileFunction,Profile,NP*%');
  expect(of('PTH.drl').split('\n').filter((l) => /^X/.test(l))).toHaveLength(cu.items.filter((x) => x.hole).length);
  // The screw hole: 1.6 pitches from the corner, 3.2 mm; y is counted from the bottom.
  expect(of('NPTH.drl')).toContain(`T1C3.200\n%\nG90\nG05\nT1\nX4.064Y${((c.pcb!.h - 1.6) * 2.54).toFixed(3)}`);
  const pos = of('pos.csv').trim().split('\r\n');
  expect(pos[0]).toBe('Designator,Val,Package,Mid X,Mid Y,Rotation,Layer');
  expect(pos.find((l) => l.startsWith('R1'))).toMatch(/^R1,.*,SMD 1206,\d+\.\d+,\d+\.\d+,(0|90|180|270),top$/);
});

test('zip: the checksum of the standard, all names inside', () => {
  expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  const z = zip([{ name: 'a.txt', data: 'abc' }, { name: 'b.txt', data: 'x' }]), v = new DataView(z.buffer);
  expect(v.getUint32(0, true)).toBe(0x04034b50);
  expect(v.getUint16(z.length - 12, true)).toBe(2);
});

const more = () => {
  const c = board('LED with resistor'), b = c.pcb!;
  b.cuts = [{ id: 'c1', pts: [{ x: 1, y: 1 }], r: 0.63 }];
  b.nets[0].name = 'A very long name of a net';
  b.zones = [{ id: 'z1', layer: 'B', net: b.nets[0].id, pts: [{ x: 0, y: 0 }, { x: b.w, y: 0 }, { x: b.w, y: b.h }, { x: 0, y: b.h }] }];
  return c;
};
test('netlist for the electrical test: a line of fixed columns for each pad and via', () => {
  const c = more(), cu = copperOf(c), lines = ipc356(c, 'led').split('\r\n'), rows = lines.filter((l) => /^3[0-9]7/.test(l));
  expect(rows).toHaveLength(cu.items.filter((x) => x.kind === 'pad' || x.kind === 'via').length + 1);
  // As KiCad writes them: net, part and pin, hole, side, place, size, turn, mask.
  for (const r of rows) expect(r).toMatch(/^3[0126][0-9]?7?.{14} {3}.{6}[- ].{4}[M ](D\d{4}[PU]| {6})A\d\dX[+-]\d{6}Y[+-]\d{6}X\d{4}Y\d{4}R\d{3}S[0-3]$/);
  expect(lines).toContain('P  NNAME1 Averylongnameofanet');
  expect(rows.some((r) => r.startsWith('317NNAME1 ') || r.startsWith('327NNAME1 '))).toBe(true);
  expect(rows.at(-1)).toMatch(/^367N\/C {14}H1 .*D1260UA00/);
  expect(lines.slice(-2)).toEqual(['999', '']);
});

test('IPC-2581: every name that is pointed at is there, and every pad has its part', () => {
  const c = more(), x = ipc2581(c, 'led & co', new Date(0)), all = (re: RegExp) => [...x.matchAll(re)].map((m) => m[1]);
  const layers = all(/<Layer name="([^"]+)"/g), shapes = all(/<EntryStandard id="([^"]+)"/g), widths = all(/<EntryLineDesc id="([^"]+)"/g), packages = all(/<Package name="([^"]+)"/g);
  for (const l of all(/layer(?:OrGroup)?Ref="([^"]+)"/g)) expect(layers).toContain(l);
  for (const s of all(/<StandardPrimitiveRef id="([^"]+)"/g)) expect(shapes).toContain(s);
  for (const s of all(/<LineDescRef id="([^"]+)"/g)) expect(widths).toContain(s);
  for (const s of all(/packageRef="([^"]+)"/g)) expect(packages).toContain(s);
  expect(new Set(all(/<PinRef componentRef="([^"]+)"/g))).toEqual(new Set(all(/<Component refDes="([^"]+)"/g)));
  expect(x).toContain('<Step name="led &amp; co" type="BOARD">');
  // Every element that is opened is closed.
  const open: string[] = [];
  for (const [, end, name, , self] of x.matchAll(/<(\/?)([\w-]+)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>/g)) { if (end) expect(open.pop()).toBe(name); else if (!self) open.push(name); }
  expect(open).toEqual([]);
});

test('the assembly drawing is a sound PDF with a page for each side that has parts', () => {
  const c = more(), pages = (s: string) => s.match(/\/Type \/Page /g)!.length, one = assemblyPdf(c, 'led');
  expect(pages(one)).toBe(2);
  c.parts.find((p) => p.type === 'resistor')!.side = 'b';
  const two = assemblyPdf(c, 'Zażółć');
  expect(pages(two)).toBe(3);
  const at = +/startxref\n(\d+)/.exec(two)![1];
  expect(two.slice(at, at + 4)).toBe('xref');
  [...two.slice(at).matchAll(/^(\d{10}) 00000 n/gm)].forEach((m, k) => expect(two.slice(+m[1]).startsWith(`${k + 1} 0 obj`)).toBe(true));
});

test('numbers to buy by go to parts alike and into the parts list; a version of the board leaves parts out', () => {
  const c = board('LED with resistor'), r = c.parts.find((p) => p.type === 'resistor')!, led = c.parts.find((p) => p.type === 'led')!;
  c.parts.push({ ...structuredClone(r), id: 'R9', x: r.x + 30 });
  expect(setBuy(c, [r.id], { lcsc: 'C25804' })).toEqual([r.id, 'R9']);
  setBuy(c, [r.id], { mpn: 'MFR-25' });
  c.pcb!.variants = [{ id: 'e1', name: 'Without light' }], c.pcb!.variant = 'e1', led.out = ['e1'];
  const kept = clean({ pcb: c }).pcb;
  expect(kept.parts.find((p) => p.id === r.id)!.buy).toMatchObject({ lcsc: 'C25804', mpn: 'MFR-25' });
  expect(kept.pcb).toMatchObject({ variant: 'e1', variants: [{ id: 'e1', name: 'Without light' }] });
  const of = (end: string) => fabFiles(kept, 'x').find((f) => f.name.endsWith(end))!.data;
  expect(of('bom.csv').split('\r\n')[0]).toBe('Comment,Designator,Footprint,Quantity,LCSC Part #,Manufacturer Part Number');
  expect(of('bom.csv')).toMatch(/"?R1,R9"?.*,2,C25804,MFR-25/);
  expect(of('bom.csv')).not.toContain(led.id);
  expect(of('pos.csv')).not.toContain(`${led.id},`);
  expect(of('assembly.html')).toContain(`class="part none" data-line="" data-ref="${led.id}"`);
  expect(orderOf(kept)).toMatchObject({ layers: 2, tht: 1, smd: 2, bare: ['J1'], stale: [] });
  kept.parts.find((p) => p.id === 'R9')!.p.resistance = 47;
  expect(orderOf(kept).stale).toEqual(['R9']);
  // Nothing flows where the LED is left out; the first version still lights.
  const now = (v?: string) => { const d = structuredClone(kept); if (v === undefined) delete d.pcb!.variant; return Math.abs(simulate(d).partI[r.id]?.[0] ?? 0); };
  expect(now('e1')).toBeLessThan(1e-6);
  expect(now()).toBeGreaterThan(1e-3);
});
