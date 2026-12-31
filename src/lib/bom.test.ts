import { describe, expect, it } from 'vitest';
import npn from '../../samples/parts/2n2222.part.json?raw';
import { bom, bomCsv, bomHtml, bomText, csvField, designators, itemOf, refList, seriesOf, specOf, total } from './bom';
import { EXAMPLES, lead, part, wire, withBattery } from './examples';
import { PART, PARTS } from './parts';
import { addParts, validatePart } from './partfile';
import type { Circuit } from './circuit';
import { SAVE_FORMATS, stem } from './files';

const example = (name: string) => EXAMPLES.find((e) => e.name.startsWith(name))!.circuit();
const line = (c: Circuit, text: string) => bom(c).lines.find((l) => l.item.includes(text));

describe('bill of materials', () => {
  it('transistor switch: every part with its designator, value and package', () => {
    const b = bom(example('Transistor switch'));
    const items = b.lines.filter((l) => l.section === 'parts').map((l) => [l.qty, l.refs.join(' '), l.item, l.pkg]);
    expect(items).toEqual([
      [1, 'BT1', '9 V battery 6LR61 (PP3)', '9 V block'],
      [1, 'R1', 'Resistor 330 Ω 0.25 W 5% (E24)', 'axial, through-hole'],
      [1, 'R2', 'Resistor 10 kΩ 0.25 W 5% (E24)', 'axial, through-hole'],
      [1, 'D1', 'LED 5 mm green', '5 mm (T-1¾)'],
      [1, 'Q1', 'BC546B NPN transistor', 'TO-92'],
      [1, 'SW1', 'Tactile push button 6×6 mm', 'through-hole, 4 legs'],
    ]);
    const wiring = b.lines.filter((l) => l.section === 'wiring').map((l) => `${l.qty} ${l.item}`);
    expect(wiring).toContain('1 Breadboard 400 points (half size)');
    expect(wiring).toContain('1 9 V battery clip with leads');
    // Three wires: red C4–top rail (3.6 pitches), black, red: all short.
    expect(wiring).toContain('2 Jumper wire, red, short (< 2 cm)');
    expect(wiring).toContain('1 Jumper wire, black, short (< 2 cm)');
    expect(total(b, 'tools')).toBe(0);
  });

  it('groups equal parts and counts them; designators in natural order with ranges', () => {
    const c: Circuit = {
      parts: [12, 2, 5, 1, 3, 4, 10, 11].map((x, k) => part(`a${k}`, 'resistor', x * 2, 3, { resistance: k === 7 ? 4700 : 1000 })),
      wires: [],
    };
    const b = bom(c);
    const k1 = b.lines.find((l) => l.item.startsWith('Resistor 1 kΩ'))!;
    expect(k1.qty).toBe(7);
    // Numbered left to right: the 4.7 kΩ (x = 22) is R7, before the 1 kΩ at x = 24.
    expect(k1.refs).toEqual(['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R8']);
    expect(refList(['R1', 'R2', 'R3', 'R5', 'R7', 'R8', 'R10'])).toBe('R1–R3, R5, R7, R8, R10');
    expect(b.lines.find((l) => l.item.startsWith('Resistor 4.7 kΩ'))!.refs).toEqual(['R7']);
  });

  it('designators: ids that already are designators stay; the others are numbered in board order', () => {
    const c: Circuit = {
      parts: [part('R2', 'resistor', 10, 3), part('x', 'resistor', 20, 3), part('y', 'resistor', 1, 3), part('c1', 'capacitor', 5, 5), part('q', 'transistor', 8, 5), part('other', 'resistor', 3, 4, {}), part('lab', 'label', 0, 9)],
      wires: [],
      boards: [{ x: 0, y: 0 }, { x: 33, y: 0 }],
    };
    c.parts.push(part('z', 'resistor', 34, 3)); // on the second board: after everything on the first
    const d = designators(c);
    expect(d).toEqual({ R2: 'R2', y: 'R1', other: 'R3', x: 'R4', z: 'R5', c1: 'C1', q: 'Q1' });
    // Stable: the same circuit gets the same designators, whatever order the parts are listed in.
    expect(designators({ ...c, parts: [...c.parts].reverse() })).toEqual(d);
    // A duplicate ("r1" and "R1") keeps the first and renumbers the other.
    const dup = designators({ parts: [part('R1', 'resistor', 1, 3), part('r1', 'resistor', 5, 3)], wires: [] });
    expect(Object.values(dup).sort()).toEqual(['R1', 'R2']);
  });

  it('values in the form they are bought in', () => {
    expect(seriesOf(330)).toBe('E24');
    expect(seriesOf(4700)).toBe('E24');
    expect(seriesOf(4750)).toBe('E96');
    expect(seriesOf(1234)).toBe(null);
    const item = (type: string, p = {}) => itemOf(specOf({ type, p }));
    expect(item('resistor', { resistance: 4750 })).toBe('Resistor 4.75 kΩ 0.25 W 1% (E96)');
    expect(item('resistor', { resistance: 1234 })).toBe('Resistor 1.23 kΩ 0.25 W 1%');
    expect(specOf({ type: 'resistor', p: { resistance: 1234 } }).notes).toMatch(/not a standard value/);
    expect(item('resistor', { resistance: 1e6 })).toBe('Resistor 1 MΩ 0.25 W 5% (E24)');
    expect(item('electrolytic', { capacitance: 1e-4 })).toBe('Electrolytic capacitor 100 µF 16 V');
    expect(specOf({ type: 'electrolytic', p: { capacitance: 1e-4 } }).pkg).toBe('radial 6.3×11 mm');
    expect(item('capacitor', { capacitance: 1e-7 })).toBe('Ceramic capacitor 100 nF 50 V');
    expect(specOf({ type: 'capacitor', p: { capacitance: 1e-7 } }).notes).toBe('marked 104');
    expect(item('led', { color: 'red' })).toBe('LED 5 mm red');
    expect(item('zener', { vz: 5.1 })).toBe('Zener diode 5.1 V 0.5 W (BZX55C5V1)');
    expect(item('zener', { vz: 12 })).toBe('Zener diode 12 V 0.5 W (BZX55C12V)');
    expect(item('potentiometer', { rTotal: 10000 })).toBe('Trimmer potentiometer 10 kΩ linear');
    expect(item('ne555')).toBe('NE555 timer');
    expect(item('transistor')).toBe('BC546B NPN transistor');
    expect(specOf({ type: 'ne555', p: {} }).pkg).toBe('DIP-8');
    expect(item('74hc00')).toBe('74HC00 quad NAND gate');
    expect(specOf({ type: '74hc00', p: {} }).value).toBe('74HC00');
    expect(specOf({ type: '74hc595', p: {} }).pkg).toBe('DIP-16');
    expect(specOf({ type: 'cd4011', p: {} }).pkg).toBe('DIP-14');
  });

  it('every built-in part type gives a sensible line', () => {
    for (const d of PARTS.filter((d) => !d.imported)) {
      const s = specOf({ type: d.type, p: d.defaults });
      if (s.skip) {
        expect(['probe', 'label']).toContain(d.type);
        continue;
      }
      expect(s.kind, d.type).toMatch(/\w/);
      expect(s.kind, d.type).not.toMatch(/undefined|NaN|\[object/);
      expect(s.value ?? '', d.type).not.toMatch(/undefined|NaN|\[object/);
      if (s.tool) {
        expect(['psu', 'generator', 'multimeter', 'scope', 'logicprobe'], d.type).toContain(d.type);
        continue;
      }
      expect(s.prefix, d.type).toMatch(/^[A-Z]{1,2}$/);
      expect(s.pkg, d.type).toMatch(/\w/);
      // As a line in a circuit: counted once, with a designator of its kind.
      const b = bom({ parts: [part('a', d.type, 3, 7)], wires: [] });
      const l = b.lines.find((l) => l.section === 'parts')!;
      expect(l.qty, d.type).toBe(1);
      expect(l.refs, d.type).toEqual([`${s.prefix}1`]);
    }
  });

  it('instruments are tools, with their leads in the wiring section', () => {
    const c = example('Signal generator and oscilloscope');
    const b = bom(c);
    const tools = b.lines.filter((l) => l.section === 'tools').map((l) => l.item);
    expect(tools).toEqual(expect.arrayContaining(['Function generator', 'Oscilloscope 2 channels']));
    expect(b.lines.filter((l) => l.section === 'parts').every((l) => !/generator|Oscilloscope/.test(l.item))).toBe(true);
    expect(line(c, 'Oscilloscope probe')!.section).toBe('wiring');
    expect(line(c, 'BNC to crocodile clip lead')!.qty).toBe(1);
    // Banana test leads by color.
    const psu: Circuit = { parts: [part('p', 'psu', 0, -8)], wires: [lead('a', 'p.pos', 1, 0, 'red'), lead('b', 'p.neg', 1, 1, 'black')] };
    expect(line(psu, 'Test lead, red')!.qty).toBe(1);
    expect(line(psu, 'Test lead, black')!.qty).toBe(1);
    expect(line(psu, 'Bench DC power supply')!.notes).toMatch(/set to \d+\.\d V/);
  });

  it('jumper wires by color and length', () => {
    const c: Circuit = { parts: [], wires: [wire('a', 0, 3, 3, 3, 'red'), wire('b', 0, 4, 15, 4, 'red'), wire('c', 0, 5, 29, 14, 'blue'), wire('d', 1, 3, 4, 3, 'red')] };
    const items = bom(c).lines.map((l) => `${l.qty} ${l.item}`);
    expect(items).toEqual(expect.arrayContaining(['2 Jumper wire, red, short (< 2 cm)', '1 Jumper wire, red, medium (2–5 cm)', '1 Jumper wire, blue, long (> 5 cm)']));
  });

  it('several boards are counted', () => {
    const c: Circuit = { ...withBattery({ parts: [part('r', 'resistor', 3, 4)], wires: [] }), boards: [{ x: 0, y: 0 }, { x: 33, y: 0 }, { x: 0, y: 22 }] };
    expect(line(c, 'Breadboard')!.qty).toBe(3);
  });

  it('imported parts are listed by their name and package', () => {
    const [def] = addParts([validatePart(JSON.parse(npn))], false);
    const c: Circuit = { parts: [part('x', def.type, 3, 7), part('y', def.type, 8, 7)], wires: [] };
    const l = bom(c).lines.find((l) => l.section === 'parts')!;
    expect(l.item).toBe('2N2222 transistor (NPN)');
    expect(l.pkg).toBe('TO-92');
    expect(l.qty).toBe(2);
    expect(l.refs).toEqual(['Q1', 'Q2']);
    expect(l.notes).toBe('imported part');
    expect(PART[def.type].imported).toBeTruthy();
  });

  it('CSV: UTF-8 byte order mark, quoting, CRLF', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a, b')).toBe('"a, b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('two\nlines')).toBe('"two\nlines"');
    expect(csvField('=1+1')).toBe("'=1+1");
    expect(csvField(3)).toBe('3');
    const csv = bomCsv(bom(example('Transistor switch')));
    expect(csv.startsWith('\uFEFFSection,Qty,Designators,Description,Type,Value,Package,Notes\r\n')).toBe(true);
    expect(csv).toContain('Components,1,R1,Resistor 330 Ω 0.25 W 5% (E24),Resistor,330 Ω 0.25 W 5% (E24),"axial, through-hole",\r\n');
    expect(csv.endsWith('\r\n')).toBe(true);
    // Every row has the same number of fields.
    const rows = csv.slice(1).trim().split('\r\n');
    const fields = (r: string) => r.replace(/"([^"]|"")*"/g, 'x').split(',').length;
    for (const r of rows) expect(fields(r), r).toBe(8);
  });

  it('text table and printable page', () => {
    const b = bom(example('Transistor switch'));
    const text = bomText(b, 'Transistor switch');
    expect(text).toMatch(/^Transistor switch\n\nComponents:\nQty +Designators +Description/);
    expect(text).toMatch(/\n {2}1 +R1 +Resistor 330 Ω/);
    expect(text).toContain('Breadboard and wiring:');
    const html = bomHtml(b, 'A <b> & "c"');
    expect(html).toContain('<title>A &lt;b&gt; &amp; &quot;c&quot;</title>');
    expect(html).toContain('@media print');
    expect(html).toContain('<td>R1</td><td>Resistor 330 Ω 0.25 W 5% (E24)</td>');
  });

  it('is a format of the Save window', () => {
    expect(SAVE_FORMATS.bom.ext).toBe('.bom.csv');
    expect(stem('parts.bom.csv')).toBe('parts');
    expect(stem('parts.csv')).toBe('parts');
  });

  it('an empty board gives an empty list', () => {
    expect(bom({ parts: [], wires: [] }).lines).toEqual([]);
  });

  it('every example gives a list without empty or broken lines', () => {
    for (const ex of EXAMPLES) {
      const b = bom(ex.circuit());
      expect(b.lines.length, ex.name).toBeGreaterThan(0);
      for (const l of b.lines) {
        expect(l.qty, ex.name).toBeGreaterThan(0);
        expect(l.item, ex.name).not.toMatch(/undefined|NaN/);
        if (l.section === 'parts') expect(l.refs.length, `${ex.name}: ${l.item}`).toBe(l.qty);
      }
    }
  });
});
