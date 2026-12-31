// The files for production read back: they must show the same copper as the board, and files of other programs must open.
import { expect, test } from 'vitest';
import { READY } from '../testboard';
import { unzip, zip } from '../zip';
import { copperOf } from './copper';
import { fabFiles } from './fab';
import { inside } from './geom';
import { inOrder, readDrill, readFab, readGerber, type Sheet } from './gerber';
import { toMm } from './types';

/** Whether there is copper at a place, by the marks in their order. */
const covers = (s: Sheet, x: number, y: number) => {
  let on = false;
  for (const m of s.marks) {
    const p = { x, y };
    if (m.fill ? m.fill.reduce((n, r) => n !== inside(p, r), false) : m.line!.some((a, i) => { const b = m.line![Math.min(i + 1, m.line!.length - 1)], l = (b.x - a.x) ** 2 + (b.y - a.y) ** 2, t = l ? Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / l)) : 0; return Math.hypot(a.x + t * (b.x - a.x) - x, a.y + t * (b.y - a.y) - y) <= m.w! / 2; })) on = m.dark;
  }
  return on;
};

test('our own files read back: layers, pads where they are on the board, holes', () => {
  const c = READY.find((e) => e.name.includes('555') && e.circuit().pcb)!.circuit(), cu = copperOf(c), h = c.pcb!.h;
  const all = fabFiles(c, 'x').flatMap((f) => readFab(f.name, f.data) ?? []);
  expect(all.map((s) => s.kind).sort()).toEqual(['copper', 'copper', 'drill', 'drill', 'mask', 'mask', 'outline', 'paste', 'paste', 'print', 'print'].sort());
  expect(all.flatMap((s) => s.notes)).toEqual([]);
  const top = all.find((s) => s.kind === 'copper' && s.side === 'top')!, holes = all.find((s) => s.plated)!;
  for (const x of cu.items.filter((q) => q.kind !== 'text' && q.mask & 1)) expect(covers(top, toMm(x.c.x), toMm(h - x.c.y)), x.ref).toBe(true);
  expect(holes.tools.reduce((n, t) => n + t.n, 0)).toBe(cu.items.filter((x) => x.hole).length);
  const edge = all.find((s) => s.kind === 'outline')!.box!;
  expect([edge.x1 - edge.x0, edge.y1 - edge.y0]).toEqual([expect.closeTo(toMm(c.pcb!.w), 2), expect.closeTo(toMm(h), 2)]);
  expect(inOrder(all)[0]).toMatchObject({ kind: 'print', side: 'top' });
});

test('Gerber: inches, arcs, polarity, macros, step and repeat, single quadrant', () => {
  const g = (body: string, head = '%FSLAX24Y24*%%MOIN*%') => readGerber(`${head}${body}M02*`, 'x.gtl');
  const inch = g('%ADD10C,0.01*%D10*X10000Y0D02*X20000Y0D01*');
  expect(inch.marks[0].line).toEqual([{ x: expect.closeTo(25.4, 6), y: 0 }, { x: expect.closeTo(50.8, 6), y: 0 }]);
  expect(inch.widths).toEqual([0.254]);
  const mm = '%FSLAX33Y33*%%MOMM*%';
  // A quarter circle round the origin, as a region with a hole cut in it.
  const pie = g('G75*G36*X0Y0D02*G01*X2000Y0D01*G03*X0Y2000I-2000J0D01*G01*X0Y0D01*G37*%LPC*%%ADD11C,0.4*%D11*X800Y800D03*', mm);
  expect([covers(pie, 1.3, 1.3), covers(pie, 1.5, 1.5), covers(pie, 0.8, 0.8), covers(pie, 0.3, 0.3)]).toEqual([true, false, false, true]);
  const old = g('%ADD10C,0.1*%D10*G74*X2000Y0D02*G03*X0Y2000I2000J0D01*', mm);
  expect(covers(old, Math.SQRT2, Math.SQRT2)).toBe(true);
  // A ring of a macro: outside 2, inside from an expression.
  const m = g('%AMRING*0 A ring*$3=$1/2*1,1,$1,0,0*1,0,$3,0,0*%%ADD12RING,2*%D12*X5000Y5000D03*', mm);
  expect([covers(m, 5.75, 5), covers(m, 5, 5), covers(m, 6.1, 5)]).toEqual([true, false, false]);
  const many = g('%ADD10R,1X1*%%SRX3Y2I5J4*%D10*X0Y0D03*%SR*%', mm);
  expect(many.marks).toHaveLength(6);
  expect(covers(many, 10, 4)).toBe(true);
});

test('drill files: numbers with and without a point, inches, slots', () => {
  expect(readDrill('M48\nMETRIC,TZ\nT1C0.800\n%\nT1\nX1.5Y2.5\nX3.0Y2.5\nT0\nM30\n', 'a.drl').marks.map((m) => m.line![0])).toEqual([{ x: 1.5, y: 2.5 }, { x: 3, y: 2.5 }]);
  const i = readDrill('M48\nINCH,LZ,00.0000\nT01C0.0400\n%\nT01\nX01Y0005\nM30\n', 'a.txt');
  expect(i.marks[0].line![0]).toEqual({ x: expect.closeTo(25.4, 6), y: expect.closeTo(1.27, 6) });
  expect(i.tools).toEqual([{ d: expect.closeTo(1.016, 6), n: 1 }]);
  const s = readDrill('M48\nMETRIC\nT1C1.0\n%\nT1\nX1.0Y1.0G85X4.0Y1.0\nG00X5.0Y5.0\nM15\nG01X7.0Y5.0\nM16\nM30\n', 'a.drl');
  expect(s.marks.map((m) => m.line)).toEqual([[{ x: 1, y: 1 }, { x: 4, y: 1 }], [{ x: 5, y: 5 }, { x: 7, y: 5 }]]);
});

test('files of other programs are known by their names; a ZIP is opened', async () => {
  const g = '%FSLAX33Y33*%%MOMM*%M02*';
  expect(['a-In1_Cu.g2', 'a.GTS', 'a.gko', 'a.GBL', 'a.gto', 'a.G1'].map((n) => { const s = readFab(n, g)!; return [s.kind, s.side]; })).toEqual([['copper', 'inner'], ['mask', 'top'], ['outline', undefined], ['copper', 'bottom'], ['print', 'top'], ['copper', 'inner']]);
  expect(readFab('readme.txt', 'Hello')).toBe(null);
  const back = await unzip(zip([{ name: 'a.gtl', data: g }, { name: 'ą.txt', data: 'x' }]));
  expect(back.map((f) => [f.name, new TextDecoder().decode(f.data)])).toEqual([['a.gtl', g], ['ą.txt', 'x']]);
});
