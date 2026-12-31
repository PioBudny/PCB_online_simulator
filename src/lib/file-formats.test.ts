import { describe, it, expect } from 'vitest';
import { FILE_FORMATS } from './file-formats';
import { parse } from './files';
import { addParts, isPartFileName, looksLikePartFile, readParts } from './partfile';
import { ready } from './mcu';
import { Sim, part, wire, withBattery } from './testboard';

const example = (id: string) => FILE_FORMATS.find((f) => f.id === id)!.example;
const run = (c: Parameters<Sim['load']>[0], t = 0.05) => {
  const sim = new Sim();
  sim.load(c);
  sim.advance(t, 100_000);
  return sim.read();
};

describe('file examples in Help', () => {
  it('each example file has an ending its format lists', () => {
    for (const f of FILE_FORMATS) expect(f.ext.some((e) => f.example.file.endsWith(e)), f.id).toBe(true);
  });

  it('the project opens with every part, and its LED is lit on the board and on the schematic', () => {
    const c = parse(example('circuit').text);
    expect(c.pcb.parts.map((p) => p.type)).toEqual(['battery', 'resistor', 'led', 'screw2']);
    expect(c.sch.parts.map((p) => p.type)).toEqual(['battery', 'resistor', 'led']);
    for (const side of [c.pcb, c.sch]) expect(run(side).partI.D1[0]).toBeGreaterThan(0.015);
  });

  it('the part file imports, and the part halves the voltage', () => {
    const { file, text } = example('part');
    expect(isPartFileName(file) && looksLikePartFile(text)).toBe(true);
    const { files, notes } = readParts(file, text);
    expect(notes).toEqual([]);
    const [def] = addParts(files, false);
    // IN, OUT, GND in columns 6–8, the battery on IN and GND.
    const v = run(withBattery({ parts: [part('u', def.type, 5, 5)], wires: [wire('a', 5, 3, 5, 0), wire('b', 7, 3, 7, 1)] })).pinV;
    expect((v['u.out'] - v['u.gnd']) / (v['u.in'] - v['u.gnd'])).toBeCloseTo(0.5, 3);
    expect(v['u.in'] - v['u.gnd']).toBeGreaterThan(8);
  });

  it('the SPICE library gives the diode and the amplifier, with nothing left out', () => {
    const { file, text } = example('spice');
    expect(isPartFileName(file)).toBe(true);
    const { files, notes } = readParts(file, text);
    expect(notes).toEqual([]);
    expect(files.map((f) => f.name).sort()).toEqual(['AMP10', 'DFAST']);
    const [amp] = addParts(files.filter((f) => f.name === 'AMP10'), false);
    // 9 V over 100 kΩ + 1 kΩ gives about 89 mV at the input.
    const v = run(withBattery({
      parts: [part('u', amp.type, 8, 5), part('r1', 'resistor', 4, 6, { resistance: 100_000 }), part('r2', 'resistor', 8, 7, { resistance: 1000 })],
      wires: [wire('a', 4, 3, 4, 0), wire('b', 10, 3, 10, 1), wire('c', 12, 3, 12, 1)],
    })).pinV;
    const vin = v['u.in'] - v['u.gnd'];
    expect(vin).toBeGreaterThan(0.05);
    expect((v['u.out'] - v['u.gnd']) / vin).toBeCloseTo(10, 1);
  });

  it('the HEX file has right checksums and drives D13 high', async () => {
    const { text } = example('hex');
    for (const l of text.trim().split('\n')) {
      const bytes = l.slice(1).match(/../g)!.map((b) => parseInt(b, 16));
      expect(bytes.reduce((a, b) => a + b, 0) & 255, l).toBe(0);
    }
    const c = { parts: [part('n', 'nano', 2, 12, { hex: text })], wires: [] };
    const sim = new Sim();
    sim.load(c);
    await ready('arduino_nano');
    await new Promise((r) => setTimeout(r, 0));
    sim.advance(0.1, 100_000);
    expect(sim.read().pinV['n.d13']).toBeGreaterThan(4);
  });
});
