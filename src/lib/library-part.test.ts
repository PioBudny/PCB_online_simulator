// Symbols and footprints written like those of KiCad's library (small ones made here) read, and the simulation they get.
import { describe, expect, it } from 'vitest';
import { readFootprint, readSymbol } from './boards/kicad-lib';
import { run } from './engine/netlist';
import { libraryPart, plainFootprint } from './library-part';
import { modelOfSymbol } from './library-models';
import { addParts, simulated } from './partfile';
import { designator, newPart } from './circuit';
import { PART } from './parts';
import type { Params, SimElement } from './parts/types';
import { footprintOf } from './pcb/footprints';
import { footprintFile, padsFor } from './pcb/ownfp';
import { specOf } from './bom';
import { symbolOf } from './schematic/symbols';

/** `pins`: "number name type" on alternating sides. */
const sym = (name: string, description: string, pins: string[], ref = 'U', extra = '') => `(kicad_symbol_lib (version 20241209) (generator "x")
 (symbol "${name}" (pin_names (offset 1.016)) (property "Reference" "${ref}" (at 0 0 0)) (property "Value" "${name}" (at 0 0 0)) (property "Footprint" "P:F" (at 0 0 0)) (property "Description" "${description}" (at 0 0 0)) ${extra}
  (symbol "${name}_0_1" (rectangle (start -7.62 7.62) (end 7.62 -20.32) (stroke (width 0.254) (type default)) (fill (type background))))
  (symbol "${name}_1_1" ${pins.map((p, k) => { const [num, n, type] = p.split(' '); return `(pin ${type} line (at ${k % 2 ? 10.16 : -10.16} ${5.08 - 2.54 * Math.floor(k / 2)} ${k % 2 ? 180 : 0}) (length 2.54) (name "${n}") (number "${num}"))`; }).join(' ')})))`;
const none = async () => { throw new Error('no parent'); };
const read = (...a: Parameters<typeof sym>) => readSymbol(sym(...a), none);
const FP = `(footprint "SOT-23-5" (version 20241229) (layer "F.Cu") (attr smd)
 (fp_line (start -0.8 -1.45) (end 0.8 -1.45) (stroke (width 0.1) (type solid)) (layer "F.Fab")) (fp_line (start 0.8 -1.45) (end 0.8 1.45) (stroke (width 0.1) (type solid)) (layer "F.Fab")) (fp_line (start 0.8 1.45) (end -0.8 1.45) (stroke (width 0.1) (type solid)) (layer "F.Fab")) (fp_line (start -0.8 1.45) (end -0.8 -1.45) (stroke (width 0.1) (type solid)) (layer "F.Fab"))
 ${[[1, -1.1375, -0.95], [2, -1.1375, 0], [3, -1.1375, 0.95], [4, 1.1375, 0.95], [5, 1.1375, -0.95]].map(([n, x, y]) => `(pad "${n}" smd roundrect (at ${x} ${y}) (size 1.325 0.6) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25))`).join(' ')})`;

const V = (a: string, volts: number, b = '0'): SimElement => ({ kind: 'voltage_source', pins: [a, b], params: { voltage: volts } });
const R = (a: string, b: string, resistance: number): SimElement => ({ kind: 'resistor', pins: [a, b], params: { resistance } });
/** The elements of a library part with its pins on nodes. */
async function put(s: Parameters<typeof sym>, lib: string, nodes: Record<string, string>): Promise<SimElement[]> {
  const got = libraryPart(await read(...s), lib).part;
  if (!('file' in got)) throw new Error(`${s[0]} is the simulator's ${got.type}`);
  const [def] = addParts([got.file], false);
  return def.sim(def.defaults as Params).map((e) => ({ ...e, pins: e.pins.map((q) => q && (nodes[q] ?? `u.${q}`)) }));
}

describe('KiCad library files', () => {
  it('a footprint: its pads, body and height', () => {
    const f = readFootprint(FP);
    expect(f.name).toBe('SOT-23-5');
    expect(f.pads.map((p) => [p.num, p.x, p.y, p.w, p.h])).toContainEqual(['4', 1.1375, 0.95, 1.325, 0.6]);
    expect(f.body.map((v) => +v.toFixed(2))).toEqual([-0.8, -1.45, 0.8, 1.45]);
  });
  it('a symbol: pins on the grid, drawing, texts, what it extends', async () => {
    const s = await read('X1', 'A thing', ['1 IN input', '2 ~{OUT} output', '3 GND power_in']);
    expect(s.pins.map((p) => [p.num, p.name, ...p.at])).toEqual([['1', 'IN', -4, -2, -1, 0], ['2', '/OUT', 4, -2, 1, 0], ['3', 'GND', -4, -1, -1, 0]]);
    expect(s.svg).toContain('<path');
    const child = await readSymbol('(kicad_symbol_lib (symbol "X2" (extends "X1") (property "Value" "X2" (at 0 0 0)) (property "Description" "Another" (at 0 0 0))))', async () => sym('X1', 'A thing', ['1 IN input']));
    expect([child.name, child.description, child.ref, child.pins.length]).toEqual(['X2', 'Another', 'U', 1]);
  });
});

describe('parts from the library', () => {
  it('one of the own parts gets the footprint, its pins by the numbers of the symbol', async () => {
    const { part } = libraryPart(await read('BC847', '0.1A Ic, 45V Vce, NPN Transistor, SOT-23', ['1 B input', '2 E passive', '3 C passive'], 'Q'), 'Transistor_BJT', readFootprint(FP));
    if ('file' in part) throw new Error('a file');
    const inst = { ...newPart({ parts: [], wires: [] }, part.type, 5, 5, part.params), fp: part.fp };
    const pads = padsFor(footprintFile(part.fp)!, PART[part.type], new Map());
    expect(pads.slice(0, 3).map((p) => p.pin)).toEqual(['b', 'e', 'c']);
    expect(footprintOf(inst).pads.length).toBe(5);
  });
  it('a part without a simulation is a part with pads, a symbol and letters', async () => {
    const got = libraryPart(await read('MCU9', 'A microcontroller', ['1 VDD power_in', '2 GND power_in', '3 PA0 bidirectional', '4 PA1 bidirectional', '5 PA2 bidirectional']), 'MCU_X', readFootprint(FP));
    expect(got.kind).toBeNull();
    if (!('file' in got.part)) throw new Error('no file');
    const [def] = addParts([got.part.file], false), inst = newPart({ parts: [], wires: [] }, def.type, 5, 5);
    expect(simulated(def)).toBe(false);
    expect([designator(def.type), specOf(inst).pkg, footprintOf(inst).pads.length]).toEqual(['U', 'SOT-23-5', 5]);
    expect(Object.keys(symbolOf(def.type).pins)).toEqual(['1', '2', '3', '4', '5']);
  });
  it('a connector is not said to lack a simulation; rows of pins without a case', async () => {
    const s = await read('Conn_01x03', 'Generic connector', ['1 Pin_1 passive', '2 Pin_2 passive', '3 Pin_3 passive'], 'J');
    expect(libraryPart(s, 'Connector_Generic').kind).toBeUndefined();
    expect(plainFootprint(s).pads.map((p) => p.num)).toEqual(['1', '2', '3']);
  });
  it('gates of small and other families are the ones the simulator has', async () => {
    const small = modelOfSymbol(await read('74LVC1G08', 'Single AND Gate, Low-Voltage CMOS', ['1 A input', '2 B input', '3 GND power_in', '4 ~ output', '5 VCC power_in']), '74xGxx');
    expect(small).toMatchObject({ how: 'like', model: { like: '74hc08' } });
    const other = modelOfSymbol(await read('4011', 'Quad Nand 2 inputs', Array.from({ length: 14 }, (_, k) => `${k + 1} p${k + 1} input`)), '4xxx');
    expect(other).toMatchObject({ how: 'own', type: 'cd4011' });
  });
});

describe('approximate models of families', () => {
  const v = (els: SimElement[], n: string) => run(els, 0.01, 1e-4).v(n);
  it('regulators: positive, negative, adjustable', async () => {
    const pos = await put(['ZX2112K-3.3', '600mA low dropout linear regulator, with enable pin, 3.8V-6V input voltage range, 3.3V fixed positive output, SOT-23-5', ['1 VIN power_in', '2 GND power_in', '3 EN input', '4 NC no_connect', '5 VOUT power_out']], 'Regulator_Linear', { 1: 'in', 2: '0', 5: 'out' });
    expect(v([V('in', 5), ...pos, R('out', '0', 100)], 'out')).toBeCloseTo(3.3, 1);
    const neg = await put(['NCX4912', 'Negative 1A 35V Linear Regulator, Fixed Output 12V, TO-220', ['1 GND power_in', '2 VI power_in', '3 VO power_out']], 'Regulator_Linear', { 1: '0', 2: 'in', 3: 'out' });
    expect(v([V('in', -18), ...neg, R('out', '0', 100)], 'out')).toBeCloseTo(-12, 1);
    const adj = await put(['LX8384-ADJ', '800mA Low-Dropout Linear Regulator, adjustable output, TO-252', ['1 ADJ input', '2 VO power_out', '3 VI power_in']], 'Regulator_Linear', { 1: 'adj', 2: 'out', 3: 'in' });
    expect(v([V('in', 9), ...adj, R('out', 'adj', 120), R('adj', '0', 360), R('out', '0', 200)], 'out')).toBeCloseTo(5, 0);
  });
  it('an isolated converter gives its voltage and takes the energy from its input', async () => {
    const dc = await put(['TMA-0505S', '1W DC/DC converter unregulated, 4.5-5.5V input, 5V output voltage, 200mA output, 1.5kVDC isolation, SIP-7', ['1 +VIN power_in', '2 -VIN power_in', '4 -VOUT power_out', '6 +VOUT power_out']], 'Converter_DCDC_Isolated', { 1: 'in', 2: '0', 4: 'g', 6: 'out' });
    const r = run([V('src', 5), R('src', 'in', 0.1), ...dc, R('out', 'g', 50), R('g', '0', 1e6)], 0.01, 1e-4);
    expect(r.v('out') - r.v('g')).toBeCloseTo(5, 1);
    expect((r.v('src') - r.v('in')) / 0.1).toBeCloseTo(0.1 / 0.85, 1);
  });
  it('a relay closes with its coil voltage', async () => {
    const k = (volts: number) => put(['G5LE-1', 'Omron G5LE relay, Miniature Single Pole, SPDT, 10A, coil 12V', ['11 ~ passive', '12 ~ passive', '14 ~ passive', 'A1 ~ passive', 'A2 ~ passive'], 'K'], 'Relay', { A1: 'c', A2: '0', 11: 'com', 14: 'no', 12: 'nc' }).then((els) => v([V('c', volts), V('com', 9), ...els, R('no', '0', 1000), R('nc', '0', 1000)], 'no'));
    expect(await k(12)).toBeGreaterThan(8.5);
    expect(await k(2)).toBeLessThan(0.1);
  });
  it('transistors: a MOSFET with the resistance in its description, one with resistors at its base', async () => {
    const fet = await put(['XY60N03', '60A Id, 30V Vds, 10mOhm Ron, N-Channel MOSFET, TO-252', ['1 G input', '2 D passive', '3 S passive'], 'Q'], 'Transistor_FET', { 1: 'g', 2: 'd', 3: '0' });
    const r = run([V('g', 10), V('vcc', 10), R('vcc', 'd', 1), ...fet], 0.001, 1e-5);
    expect(r.v('d') / 10).toBeCloseTo(0.01, 1);
    const pre = await put(['DTC143X', 'Digital NPN Transistor, R1 = 4.7kohms, R2 = 10kohms, SOT-23', ['1 B input', '2 E passive', '3 C passive'], 'Q'], 'Transistor_BJT', { 1: 'b', 2: '0', 3: 'c' });
    expect(v([V('b', 5), V('vcc', 5), R('vcc', 'c', 1000), ...pre], 'c')).toBeLessThan(0.3);
  });
  it('a current-sense amplifier multiplies the drop on the shunt', async () => {
    const ina = await put(['INA180A1', 'Current Sense Amplifier, 1 Circuit, Rail-to-Rail, 26V, Gain 20 V/V, SOT-23-5', ['1 ~ output', '2 GND power_in', '3 + input', '4 - input', '5 V+ power_in']], 'Amplifier_Current', { 1: 'out', 2: '0', 3: 'p', 4: 'm', 5: 'vcc' });
    expect(v([V('vcc', 5), V('p', 12.05), V('m', 12), ...ina, R('out', '0', 1e5)], 'out')).toBeCloseTo(1, 1);
  });
  it('diodes: a pair with one cathode, a two-way TVS diode', async () => {
    const pair = await put(['BAT54C', 'dual schottky barrier diode, common cathode', ['1 A passive', '2 A passive', '3 K passive'], 'D'], 'Diode', { 1: 'a', 2: 'b', 3: 'k' });
    expect(v([V('a', 5), V('b', 3), ...pair, R('k', '0', 1000)], 'k')).toBeGreaterThan(4.5);
    const tvs = await put(['SMAJ12CA', '400W bidirectional Transient Voltage Suppressor, 12.0Vr, SMA', ['1 A1 passive', '2 A2 passive'], 'D'], 'Diode', { 1: 'a', 2: '0' });
    expect(v([V('s', 40), R('s', 'a', 100), ...tvs], 'a')).toBeLessThan(16);
    expect(v([V('s', -40), R('s', 'a', 100), ...tvs], 'a')).toBeGreaterThan(-16);
  });
});
