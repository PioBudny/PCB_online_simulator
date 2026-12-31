import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import data from '../examples-data.json';
import { clean } from '../share';
import { crc32, zip } from '../zip';
import { copperOf } from './copper';
import { fabFiles } from './fab';

const board = (name: string) => clean({ pcb: (data as unknown as { name: string; pcb: object }[]).find((e) => e.name.includes(name))!.pcb }).pcb;

test('production files: one Gerber per layer, every pad and hole in them', () => {
  const c = board('LED with resistor');
  c.pcb!.cuts = [{ id: 'c1', pts: [{ x: 1.6, y: 1.6 }], r: 0.63 }, { id: 'c2', pts: [{ x: 5, y: 1 }, { x: 6, y: 1 }], r: 0.2 }];
  c.pcb!.texts = [{ id: 's1', x: 5, y: 2, text: 'V1', size: 1.5, w: 0.2, rot: 0, layer: 'FS' }];
  c.pcb!.zones = [{ id: 'z1', layer: 'B', net: c.pcb!.nets[0].id, pts: [{ x: 0, y: 0 }, { x: c.pcb!.w, y: 0 }, { x: c.pcb!.w, y: c.pcb!.h }, { x: 0, y: c.pcb!.h }] }];
  const files = fabFiles(c, 'led'), of = (end: string) => files.find((f) => f.name.endsWith(end))!.data, cu = copperOf(c);
  expect(files.map((f) => f.name.slice(4))).toEqual(['F_Cu.gtl', 'B_Cu.gbl', 'F_Mask.gts', 'F_Paste.gtp', 'F_Silkscreen.gto', 'B_Mask.gbs', 'B_Paste.gbp', 'B_Silkscreen.gbo', 'Edge_Cuts.gm1', 'PTH.drl', 'NPTH.drl', 'pos.csv', 'bom.csv']);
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
