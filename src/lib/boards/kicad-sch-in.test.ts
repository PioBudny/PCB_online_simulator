import { expect, test } from 'vitest';
import { EXAMPLES, example } from '../examples';
import { PART } from '../parts';
import { groups, schNets } from '../schematic/netlist';
import { collapse } from '../schematic/sheets';
import { symbolOf } from '../schematic/symbols';
import type { Circuit } from '../circuit';
import { busNets, readSchematic } from './kicad-sch-in';
import { kicadSheets, padNumbers } from './kicad-sch';

/** Pads joined in a circuit, by designator and number. */
const wanted = (c: Circuit) => groups(schNets(c, c.sch!)).map((g) => [...new Set(g.flatMap((r) => { const [id, pin] = r.split('.'), p = c.parts.find((q) => q.id === id)!; return [pin, ...(symbolOf(p.type).merge ?? []).filter((m) => m[0] === pin).flat()].flatMap((q) => (padNumbers(p).get(q) ?? []).map((n) => `${id}.${n}`)); }))].sort()).filter((g) => g.length > 1);

test('every ready schematic written for KiCad as three sheets and read again joins the same pads', async () => {
  for (const e of EXAMPLES.filter((x) => x.sch)) {
    const c = await example(e.name, 'sch'), ids = c.parts.map((p) => p.id);
    if (ids.length < 4) continue;
    const a = collapse(c, '', ids.slice(ids.length >> 1), 'Second half'), b = collapse({ ...c, sch: a.sch }, a.id, ids.slice(-1), 'Deep'), whole = { ...c, sch: b.sch };
    const { doc, legs, report } = await readSchematic(kicadSheets(whole, 'Top').map((f) => ({ name: f.name, text: f.data }))), nets = schNets(doc.sch, doc.sch.sch!);
    expect([e.name, report.parts, report.notes, doc.sch.sch!.sheets?.length]).toEqual([e.name, ids.length, [], 2]);
    expect([e.name, doc.sch.parts.map((p) => `${p.id} ${p.type}`).sort()]).toEqual([e.name, c.parts.map((p) => `${p.id} ${p.type}`).sort()]);
    const joined = wanted(whole), of = (p: string) => nets.get(legs.get(p) ?? '') ?? p, seen = new Set<string>();
    for (const g of joined) { const l = new Set(g.map(of)); expect([e.name, g, l.size]).toEqual([e.name, g, 1]); const [n] = l; expect([e.name, g, seen.has(n)]).toEqual([e.name, g, false]); seen.add(n); }
  }
});

test('a schematic with buses, units and sources: values, models and what the labels join', async () => {
  const lib = (name: string, ref: string, units: [string, number, number, string, string][][]) => `(symbol "${name}" (property "Reference" "${ref}") (property "Value" "${name.replace(/.*:/, '')}") ${units.map((u, k) => `(symbol "${name.replace(/.*:/, '')}_${k + 1}_1" ${u.map(([n, x, y, type, as]) => `(pin ${type} line (at ${x} ${y} 0) (length 0) (name "${as}") (number "${n}"))`).join('')})`).join('')})`;
  const two = lib('Device:R', 'R', [[['1', 0, 3.81, 'passive', '~'], ['2', 0, -3.81, 'passive', '~']]]), put = (id: string, ref: string, value: string, x: number, y: number, more = '') => `(symbol (lib_id "${id}") (at ${x} ${y} 0) (property "Reference" "${ref}") (property "Value" "${value}") ${more})`;
  const label = (kind: string, name: string, x: number, y: number) => `(${kind} "${name}" (at ${x} ${y} 0))`, wire = (kind: string, ...p: number[]) => `(${kind} (pts (xy ${p[0]} ${p[1]}) (xy ${p[2]} ${p[3]})))`;
  const dc = lib('Simulation_SPICE:VSIN', 'V', [[['1', 0, 5.08, 'passive', '~'], ['2', 0, -5.08, 'passive', '~']]]);
  const top = `(kicad_sch (version 20231120) (uuid "a") (lib_symbols ${two} ${dc})
    ${put('Device:R', 'R1', '4k7', 50, 50)} ${put('Device:R', 'R2', '1M', 60, 50, '(dnp yes) (property "LCSC" "C25803")')} ${label('label', 'DATA0', 50, 46.19)} ${label('label', 'DATA1', 60, 46.19)}
    ${put('Simulation_SPICE:VSIN', 'V1', '1', 80, 50, '(property "Sim.Params" "dc=2 ampl=0.5 f=1k")')}
    ${wire('bus', 100, 50, 120, 50)} ${label('label', 'DATA[0..1]', 110, 50)}
    (sheet (at 120 40) (property "Sheetname" "Sub") (property "Sheetfile" "sub.kicad_sch") (uuid "b") (pin "D[0..1]" input (at 120 50 180))))`;
  const sub = `(kicad_sch (version 20231120) (uuid "c") (lib_symbols ${two}) ${put('Device:R', 'R3', '10', 50, 50)} ${put('Device:R', 'R4', '22R', 60, 50)} ${label('label', 'D0', 50, 46.19)} ${label('label', 'D1', 60, 46.19)} ${wire('bus', 80, 50, 90, 50)} ${label('hierarchical_label', 'D[0..1]', 90, 50)})`;
  const { doc, legs, report } = await readSchematic([{ name: 'p/sub.kicad_sch', text: sub }, { name: 'p/top.kicad_sch', text: top }]), c = doc.sch, nets = schNets(c, c.sch!), net = (p: string) => nets.get(legs.get(p)!);
  expect(c.parts.map((p) => [p.id, p.type, p.p.resistance])).toEqual([['R1', 'resistor', 4700], ['R2', 'resistor', 1e6], ['V1', 'generator', undefined], ['R3', 'resistor', 10], ['R4', 'resistor', 22]]);
  expect(c.parts[2].p).toMatchObject({ waveform: 'sine', amplitude: 0.5, offset: 2, frequency: 1000 });
  expect(c.parts[1].buy?.lcsc).toBe('C25803');
  expect([net('R1.1') === net('R3.1'), net('R2.1') === net('R4.1'), net('R1.1') === net('R2.1')]).toEqual([true, true, false]);
  expect([report.name, report.notes.length]).toEqual(['top.kicad_sch', 1]); // the part that is not fitted
  expect(c.parts.every((p) => PART[p.type] && c.sch!.at[p.id])).toBe(true);
  // Without the other file the sheet stays, and the report says which one is missing.
  expect((await readSchematic([{ name: 'top.kicad_sch', text: top }])).report.notes[0]).toContain('sub.kicad_sch');
  await expect(readSchematic([{ name: 'x.kicad_sch', text: '(kicad_pcb)' }])).rejects.toThrow();
});

test('names of buses', () => {
  expect(busNets('D[7..5]')).toEqual(['D5', 'D6', 'D7']);
  expect(busNets('USB{DP DM}')).toEqual(['USB.DP', 'USB.DM']);
  expect(busNets('{mem}', new Map([['mem', ['A[0..1]', 'WE']]]))).toEqual(['A0', 'A1', 'WE']);
  expect(busNets('~{RESET}')).toBeNull();
});
