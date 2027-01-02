import { expect, test } from 'vitest';
import type { Circuit } from '../circuit';
import { EXAMPLES, example } from '../examples';
import { part as at } from '../testboard';
import { kicadSheets } from '../boards/kicad-sch';
import { readSchematic } from '../boards/kicad-sch-in';
import { ercMessages, toggleNc } from './erc';
import { connect, syncSchematic } from './layout';
import type { Power } from './types';

const part = (id: string, type: string) => at(id, type, 0, 0);
const make = (parts: Circuit['parts'], wires: [string, string][], power: [string, Power['kind'], string][] = []): Circuit => {
  const c: Circuit = { parts, wires: [], sch: { at: {}, power: power.map(([id, kind, name], k) => ({ id, kind, name, x: 40 + 4 * k, y: 0, rot: 0 })), wires } };
  c.sch = syncSchematic(c);
  return c;
};
const said = (c: Circuit) => ercMessages(c).map((m) => m.text);

test('a forgotten pin is named, a mark keeps it quiet, and a wire takes the mark away', () => {
  const c = make([part('R1', 'resistor'), part('Q1', 'transistor')], [['R1.a', 'Q1.b'], ['R1.b', 'Q1.c']]), [m] = ercMessages(c);
  expect([m.part, m.mend]).toEqual(['Q1', { kind: 'nc', pins: ['Q1.e'] }]);
  toggleNc(c.sch!, ['Q1.e']);
  expect(said(c)).toEqual([]);
  connect(c.sch!, 'Q1.e', 'R1.a');
  expect(c.sch!.nc).toEqual([]);
});

test('joined supplies, outputs against each other and labels alone are found', () => {
  const r = [part('R1', 'resistor'), part('R2', 'resistor')];
  expect(said(make(r, [['R1.a', 'R2.a'], ['R1.b', 'R2.b'], ['$1.p', 'R1.a'], ['$2.p', 'R2.a']], [['$1', 'vcc', '+5V'], ['$2', 'gnd', 'GND']]))).toEqual([expect.stringContaining('+5V')]);
  expect(ercMessages(make(r, [['R1.a', 'R2.a'], ['R1.b', 'R2.b'], ['$1.p', 'R1.a'], ['$2.p', 'R2.a']], [['$1', 'vcc', '+5V'], ['$2', 'vcc', '3V3']]))[0].level).toBe('warn');
  expect(said(make(r, [['R1.a', 'R2.a'], ['$1.p', 'R1.b'], ['$2.p', 'R2.b']], [['$1', 'vcc', 'SDA'], ['$2', 'vcc', 'SDa']])).length).toBe(2);
  const gates = make([part('U1', '74hc00'), part('U2', '74hc00')], [['U1.3', 'U2.3']]);
  expect(said(gates).some((t) => t.includes('U1.3, U2.3'))).toBe(true);
});

test('the ready schematics have nothing forgotten', async () => {
  for (const e of EXAMPLES.filter((x) => x.sch)) expect([e.name, said(await example(e.name, 'sch'))]).toEqual([e.name, []]);
});

test('marks go to KiCad and back', async () => {
  const c = make([part('R1', 'resistor'), part('R2', 'resistor')], [['R1.a', 'R2.a']]);
  toggleNc(c.sch!, ['R2.b']);
  const { doc } = await readSchematic(kicadSheets(c, 'x').map((f) => ({ name: f.name, text: f.data })));
  expect(doc.sch.sch!.nc).toEqual(['R2.b']);
});
