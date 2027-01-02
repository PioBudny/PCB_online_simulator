import { readFileSync } from 'fs';
import { expect, test } from 'vitest';
import { newPart, type Circuit } from '../circuit';
import { copperOf } from '../pcb/copper';
import { drc } from '../pcb/drc';
import { toMm } from '../pcb/types';
import { clean, packed } from '../share';
import { simulate } from '../simulate';
import { CompoundFile } from './cfb';
import { readAltiumLib } from './altium-lib';
import { kindOf } from '../library-models';
import { libraryPart } from '../library-part';
import { readBoard } from './index';
import { partNumber, valueOf } from './match';

const sample = () => new Uint8Array(readFileSync('samples/boards/night-light.kicad_pcb'));
const bytes = (s: string) => new TextEncoder().encode(s);

test('values as they are written on parts', () => {
  expect(['4k7', '4.7 kΩ', '0R22', '150R', '10', '2M2'].map((v) => valueOf(v, 'R'))).toEqual([4700, 4700, 0.22, 150, 10, 2.2e6]);
  expect(valueOf('100nF/50V', 'C')).toBeCloseTo(1e-7, 12);
  expect(valueOf('4u7', 'C')).toBeCloseTo(4.7e-6, 12);
  expect(valueOf('DNP', 'R')).toBe(null);
  expect(partNumber('SN74HC595DR')[0]).toMatchObject({ model: expect.any(String) });
  expect(partNumber('XYZ')).toEqual([]);
});

test('a KiCad board: its parts, copper, outline and texts, and it works', () => {
  const { doc, report } = readBoard('night-light.kicad_pcb', sample()), c = doc.pcb, b = c.pcb!;
  expect(report).toMatchObject({ parts: 6, known: 5, own: ['U1'] });
  expect([toMm(b.w), toMm(b.h)].map((x) => +x.toFixed(2))).toEqual([30, 18]);
  expect(b.layers).toBe(2);
  expect(b.shape!.length).toBeGreaterThan(5);
  expect(b.cuts).toHaveLength(1);
  expect(toMm(b.cuts![0].r)).toBeCloseTo(1.6, 2);
  expect(b.texts).toMatchObject([{ text: 'Night "light"', layer: 'FS' }]);
  expect([b.tracks.length, b.vias.length, b.zones.length]).toEqual([16, 3, 1]);
  expect(b.nets.map((n) => n.name).sort()).toEqual(['BASE', 'GND', 'LED_A', 'LED_K', 'VCC']);
  const part = (id: string) => c.parts.find((p) => p.id === id)!;
  expect(part('R2').p.resistance).toBe(4700);
  expect(part('Q1').side).toBe('b');
  expect(part('U1').type).toMatch(/^imp-/);
  // Pads of the parts lie on the tracks that lead to them, and nothing else touches.
  expect(drc(c).filter((v) => ['short', 'clearance', 'missing', 'outside', 'dangling'].includes(v.rule))).toEqual([]);
  const { node } = copperOf(c);
  expect(node.get('Q1.b')).toBe(node.get('R2.b'));
  expect(node.get('Q1.e')).toBe(node.get('J1.2'));
  // Saved and opened again it is the same.
  expect(clean(JSON.parse(JSON.stringify(packed(doc)))).pcb).toEqual(c);
  // With 5 V on the header the transistor on the back lights the LED.
  const live: Circuit = { ...c, parts: [...c.parts, { ...newPart(c, 'battery', 0, -8, { voltage: 5 }), id: 'BT1' }] };
  live.wires = [['pos', '1'], ['neg', '2']].map(([a, z], k) => ({ id: `w${k}`, a: { x: 0, y: 0, on: `BT1.${a}` }, b: { x: 0, y: 0, on: `J1.${z}`, pad: true as const }, color: '#d33' }));
  const r = simulate(live, 0.01);
  expect(Math.abs(r.pinI['D1.a'])).toBeGreaterThan(0.005);
});

test('nets numbered as up to KiCad 9 and named as from KiCad 10 read the same', () => {
  const text = new TextDecoder().decode(sample()), names = ['', 'GND', 'VCC', 'LED_A', 'LED_K', 'BASE'];
  const named = text.replace(/^ {2}\(net 0 "".*$/m, '').replace(/\(net (\d) "\w+"\)/g, (_, k) => `(net "${names[k]}")`).replace(/\(net (\d)\)/g, (_, k) => `(net "${names[k]}")`).replace(/ \(net_name "GND"\)/, '');
  expect(named).not.toMatch(/\(net \d/);
  expect(readBoard('a.kicad_pcb', bytes(named)).doc.pcb).toEqual(readBoard('a.kicad_pcb', sample()).doc.pcb);
});

test('files that are no boards say so', () => {
  expect(() => readBoard('a.kicad_pcb', bytes('hello'))).toThrow();
  expect(() => readBoard('a.kicad_pcb', bytes('(kicad_pcb (version 20240108))'))).toThrow('no board');
  expect(() => readBoard('a.PcbDoc', bytes('|RECORD=Board|FILENAME=x'))).toThrow('PCB Binary Files');
  expect(() => readBoard('a.PcbDoc', cfb({ 'FileHeader/Data': bytes('x') }))).toThrow('no board');
  // Cut short anywhere, a file is read or refused, never hangs.
  const whole = cfb(altium());
  for (const part of [0.2, 0.5, 0.8]) try { readBoard('a.PcbDoc', whole.slice(0, whole.length * part)); } catch (e) { expect(e).toBeInstanceOf(Error); }
});

/** A compound file with these streams, short ones in the stream of small pieces, as Windows writes it. */
function cfb(files: Record<string, Uint8Array>): Uint8Array {
  const END = 0xfffffffe, FREE = 0xffffffff, body: Uint8Array[] = [], fat: number[] = [], mini: number[] = [], small: number[] = [];
  const put = (b: Uint8Array) => {
    const n = Math.ceil(b.length / 512), first = fat.length;
    for (let k = 0; k < n; k++) { const s = new Uint8Array(512); s.set(b.subarray(k * 512, k * 512 + 512)); body.push(s); fat.push(k === n - 1 ? END : fat.length + 1); }
    return n ? first : END;
  };
  type Entry = { name: string; type: number; right: number; child: number; start: number; size: number };
  const dir: Entry[] = [{ name: 'Root Entry', type: 5, right: FREE, child: 1, start: 0, size: 0 }];
  const list = Object.entries(files);
  list.forEach(([path, b], k) => {
    const [folder, name] = path.split('/');
    let start: number;
    if (b.length >= 4096) start = put(b);
    else {
      start = mini.length;
      const n = Math.ceil(b.length / 64);
      for (let j = 0; j < n; j++) { mini.push(j === n - 1 ? END : mini.length + 1); for (let i = 0; i < 64; i++) small.push(b[j * 64 + i] ?? 0); }
    }
    if (name === undefined) { dir.push({ name: folder, type: 2, right: k === list.length - 1 ? FREE : dir.length + 1, child: FREE, start, size: b.length }); return; } // beside the folders
    dir.push({ name: folder, type: 1, right: k === list.length - 1 ? FREE : dir.length + 2, child: dir.length + 1, start: 0, size: 0 }, { name, type: 2, right: FREE, child: FREE, start, size: b.length });
  });
  dir[0].size = small.length;
  dir[0].start = put(Uint8Array.from(small));
  const words = (l: number[]) => new Uint8Array(Uint32Array.from([...l, ...Array((128 - (l.length % 128)) % 128).fill(FREE)]).buffer);
  const miniAt = put(words(mini)), d = new Uint8Array(Math.ceil(dir.length / 4) * 512), v = new DataView(d.buffer);
  dir.forEach((e, k) => {
    const o = k * 128;
    [...e.name].forEach((ch, j) => v.setUint16(o + j * 2, ch.charCodeAt(0), true));
    v.setUint16(o + 64, e.name.length * 2 + 2, true), v.setUint8(o + 66, e.type);
    [FREE, e.right, e.child].forEach((x, j) => v.setUint32(o + 68 + j * 4, x, true));
    v.setUint32(o + 116, e.start, true), v.setUint32(o + 120, e.size, true);
  });
  const dirAt = put(d), heads: number[] = [];
  while (heads.length * 128 < fat.length) { heads.push(fat.length); fat.push(0xfffffffd); }
  body.push(words(fat));
  const head = new Uint8Array(512).fill(0xff), h = new DataView(head.buffer);
  head.fill(0, 0, 76), head.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  h.setUint16(26, 3, true), h.setUint16(28, 0xfffe, true), h.setUint16(30, 9, true), h.setUint16(32, 6, true);
  h.setUint32(44, heads.length, true), h.setUint32(48, dirAt, true), h.setUint32(56, 4096, true), h.setUint32(60, miniAt, true), h.setUint32(68, END, true);
  heads.forEach((s, k) => h.setUint32(76 + k * 4, s, true));
  const out = [head, ...body], all = new Uint8Array(out.reduce((s, b) => s + b.length, 0));
  let o = 0;
  for (const b of out) all.set(b, o), (o += b.length);
  return all;
}
/** Streams of a small Altium board: 20 × 10 mm, a resistor on top, a transistor below, a header, tracks, a via and an area. */
function altium(): Record<string, Uint8Array> {
  const join = (l: Uint8Array[]) => Uint8Array.from(l.flatMap((b) => [...b]));
  const nums = (...l: [('u8' | 'u16' | 'u32' | 'len' | 'f64'), number][]) => join(l.map(([t, x]) => {
    const b = new Uint8Array({ u8: 1, u16: 2, u32: 4, len: 4, f64: 8 }[t]), v = new DataView(b.buffer);
    if (t === 'u8') b[0] = x; else if (t === 'u16') v.setUint16(0, x, true); else if (t === 'u32') v.setUint32(0, x, true); else if (t === 'len') v.setInt32(0, Math.round(x / 2.54e-6), true); else v.setFloat64(0, x, true);
    return b;
  }));
  const piece = (b: Uint8Array) => join([nums(['u32', b.length]), b]), text = (s: string) => piece(join([nums(['u8', s.length]), bytes(s)]));
  const list = (o: Record<string, string | number>) => piece(bytes(`${Object.entries(o).map(([k, x]) => `|${k}=${x}`).join('')}\0`)), mil = (x: number) => `${x / 0.0254}mil`;
  const NO = 0xffff;
  const pad = (num: string, net: number, part: number, x: number, y: number, w: number, h: number, layer: number, hole = 0) => join([nums(['u8', 2]), text(num), piece(bytes('\0')), piece(bytes('\0')), piece(bytes('\0')),
    piece(nums(['u8', layer], ['u16', 0], ['u16', net], ['u16', NO], ['u16', part], ['u32', 0], ['len', x], ['len', y], ['len', w], ['len', h], ['len', w], ['len', h], ['len', w], ['len', h], ['len', hole], ['u8', hole ? 1 : 2], ['u8', 1], ['u8', hole ? 1 : 2], ['f64', 0], ['u8', 1])), piece(new Uint8Array())]);
  const line = (net: number, layer: number, x: number, y: number, x1: number, y1: number, poured = NO) => join([nums(['u8', 4]), piece(nums(['u8', layer], ['u16', 0], ['u16', net], ['u16', poured], ['u16', NO], ['u32', 0], ['len', x], ['len', y], ['len', x1], ['len', y1], ['len', 0.3]))]);
  const box = (x0: number, y0: number, x1: number, y1: number) => Object.fromEntries([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].flatMap(([x, y], k) => [[`KIND${k}`, 0], [`VX${k}`, mil(x)], [`VY${k}`, mil(y)]]));
  const comp = (ref: string, pattern: string, value: string, layer: string, x: number, y: number) => list({ SOURCEDESIGNATOR: ref, PATTERN: pattern, SOURCELIBREFERENCE: value, LAYER: layer, X: mil(x), Y: mil(y), ROTATION: 0 });
  return {
    'Board6/Data': join([list({ ...box(0, 0, 20, 10), LAYER1NAME: 'Top Layer', LAYER1NEXT: 32, LAYER32NAME: 'Bottom Layer', LAYER32NEXT: 0 }), list({ FILLER: 'x'.repeat(5000) })]),
    'Nets6/Data': join(['A', 'B', 'GND'].map((NAME) => list({ NAME }))),
    'Components6/Data': join([comp('R7', 'RESC2012X50N', '2k2', 'TOP', 5, 5), comp('Q2', 'SOT23EBC', 'MMBT3904', 'BOTTOM', 14, 5), comp('P1', 'HDR1X2', 'Header 2', 'TOP', 9, 2)]),
    'Pads6/Data': join([pad('1', 0, 0, 4, 5, 1, 1.4, 1), pad('2', 1, 0, 6, 5, 1, 1.4, 1),
      pad('1', 2, 1, 15, 5.95, 1.4, 0.6, 32), pad('2', 1, 1, 15, 4.05, 1.4, 0.6, 32), pad('3', NO, 1, 13, 5, 1.4, 0.6, 32),
      pad('1', 0, 2, 9, 2, 1.7, 1.7, 74, 1), pad('2', 2, 2, 11.54, 2, 1.7, 1.7, 74, 1)]),
    // The last one is part of a poured area, not a track.
    'Tracks6/Data': join([line(1, 1, 6, 5, 9, 5), line(1, 32, 9, 5, 15, 4.05), line(0, 1, 4, 5, 4, 2), line(0, 1, 4, 2, 9, 2), line(2, 32, 1, 1, 19, 1, 0)]),
    'Vias6/Data': join([nums(['u8', 3]), piece(nums(['u8', 74], ['u16', 0], ['u16', 1], ['u32', 0], ['u32', 0], ['len', 9], ['len', 5], ['len', 0.8], ['len', 0.4]))]),
    'Polygons6/Data': list({ LAYER: 'BOTTOM', NET: 2, POLYGONTYPE: 'Polygon', POURINDEX: 0, ...box(0.5, 0.5, 19.5, 9.5) }),
  };
}

test('an Altium board out of a compound file', () => {
  const file = cfb(altium()), f = new CompoundFile(file);
  expect(f.get('Board6/Data').length).toBeGreaterThan(4096);
  expect(f.names()).toContain('vias6/data');
  const { doc, report } = readBoard('small.PcbDoc', file), c = doc.pcb, b = c.pcb!;
  expect(report).toMatchObject({ parts: 3, known: 3, own: [] });
  expect([toMm(b.w), toMm(b.h)].map((x) => +x.toFixed(2))).toEqual([20, 10]);
  expect([b.tracks.length, b.vias.length, b.zones.length]).toEqual([4, 1, 1]);
  expect(c.parts.map((p) => [p.id, p.type, p.side ?? 'f'])).toEqual([['R7', 'resistor', 'f'], ['Q2', 'npn_ebc', 'b'], ['P1', 'header2', 'f']]);
  expect(c.parts[0].p.resistance).toBe(2200);
  // y is up in the file: the header, 2 mm above the lower edge there, is near the lower edge here.
  expect(toMm(c.parts[2].y)).toBeCloseTo(8, 1);
  expect(drc(c).filter((v) => ['short', 'clearance', 'missing', 'outside'].includes(v.rule))).toEqual([]);
  const { node } = copperOf(c);
  // "EBC" in the name of the case: pad 1 is the emitter.
  expect(node.get('Q2.e')).toBe(node.get('P1.2'));
  expect(node.get('Q2.b')).toBe(node.get('R7.b'));
});

test('an Altium schematic library is read, also from inside an integrated one', async () => {
  const join = (...l: Uint8Array[]) => Uint8Array.from(l.flatMap((b) => [...b])), u = (n: number, size: number) => Uint8Array.from({ length: size }, (_, k) => (n >> (8 * k)) & 255), text = (s: string) => join(u(s.length, 1), bytes(s));
  const record = (s: string) => { const b = bytes(`${s}\0`); return join(u(b.length, 4), b); };
  const pin = (num: string, name: string, x: number, look: number) => { const b = join(u(2, 4), u(0, 1), u(1, 2), u(0, 1), u(0, 4), text(''), u(0, 1), u(4, 1), u(look, 1), u(20, 2), u(x, 2), u(0, 2), u(0, 4), text(name), text(num)); return join(u(b.length | (1 << 24), 4), b); };
  const sch = cfb({ FileHeader: record('|HEADER=Protel for Windows - Schematic Library Editor Binary File Version 5.0'), 'BC1/Data': join(record('|RECORD=1|LIBREFERENCE=RES 4k7|COMPONENTDESCRIPTION=Resistor'), pin('1', 'A', -10, 2), pin('2', 'B', 10, 0), record('|RECORD=14|OWNERPARTID=1|LOCATION.X=-10|LOCATION.Y=-5|CORNER.X=10|CORNER.Y=5'), record('|RECORD=34|TEXT=R?'), record('|RECORD=41|NAME=Comment|TEXT=4k7')) });
  const packed = join(u(2, 1), new Uint8Array(await new Response(new Blob([sch as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()));
  for (const file of [sch, cfb({ 'SchLib/0.schlib': packed })]) {
    const { symbols: [s], feet } = await readAltiumLib(file, 'mine.SchLib');
    expect(feet).toEqual([]);
    expect([s.name, s.ref, s.value, s.pins.map((p) => [p.num, p.name])]).toEqual(['RES 4k7', 'R', '4k7', [['1', 'A'], ['2', 'B']]]);
    expect(libraryPart(s, kindOf(s)).part).toMatchObject({ type: 'resistor', params: { resistance: 4700 } });
  }
});
