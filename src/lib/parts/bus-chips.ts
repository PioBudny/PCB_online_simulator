// Chips and modules on I²C, SPI, RS-485 and CAN, as parts: connections and looks. What they do is in ../busparts.ts.
import { AdcSpi, CanDriver, ClockChip, CurrentMeter, DacI2c, DacSpi, Eeprom, MotionChip, PortExpander, Rs485, SdCard } from '../busparts';
import { dip, real } from './analog';
import { modelParam, withModels, type Model } from './models';
import { board2d, board3d, boxOf, type Board } from './modules';
import type { Param, Params, PartDef, SimElement } from './types';

export const SDA = 'I²C data', SCL = 'I²C clock', MINUS = 'ground (−)', PLUS = 'to + (3.3–5 V)';
const CS = 'chip select: low while the board talks to it', SCK = 'SPI clock', MOSI = 'SPI data from the board', MISO = 'SPI data to the board';
const NC = 'not connected inside';
/** The supply of a module (always the part's first element), with pull-up resistors on up to two pins. */
export const supply = (plus: string, minus: string, lines: string[] = [], pullup = 10_000): SimElement => ({ kind: 'i2c_module', pins: [plus, minus, lines[0] ?? '', lines[1] ?? ''], params: { pullup } });
export const drive = (pin: string, minus: string): SimElement => ({ kind: 'module_drive', pins: [pin, minus], params: {} });
export const R = (a: string, b: string, resistance: number): SimElement => ({ kind: 'resistor', pins: [a, b], params: { resistance } });
type Mod = NonNullable<PartDef['module']>;
const mod = (make: Mod['make'], on: [string, string], least: number, key: Mod['key'] = (p) => String(p.model)): Mod => ({ key, make, supply: on, least: () => least });

/** A module on its own board, with a row of pins. */
export function boardPart(o: Omit<PartDef, 'sim' | 'label' | 'box' | 'art' | 'pins' | 'params' | 'defaults'> & Partial<PartDef> & { pins: PartDef['pins']; models: Model[]; board: Omit<Board, 'pins'> }): PartDef {
  const { board, ...def } = o, b: Board = { ...board, pins: o.pins };
  return withModels<PartDef>({
    label: () => '', sim: () => [], printedPins: true, box: boxOf(b),
    art: { '2d': () => board2d(b), '3d': () => board3d(b) },
    ...def,
    params: { model: modelParam(o.models), ...o.params },
    defaults: { model: o.models[0].id, ...o.defaults },
  });
}
export const row = (list: [id: string, name: string, does: string][]): PartDef['pins'] => list.map(([id, name, does], x) => ({ id, x, y: 0, name, does, tag: name }));
/** A module's own picture in a schematic: a box with its name. */
export const boxIcon = (name: string) => `<rect x='0.7' y='-1.1' width='2.6' height='2.2' rx='0.12'/><text x='2' y='0.2' text-anchor='middle' style='font-size:0.6px'>${name}</text>`;
const ADDRESS = (n: number) => `address bit ${n}: low (or open) 0, high 1`;

// ---- Chips ----

const i2c = ['I2C', 'I²C'];
export const eeprom = dip('eeprom', 'Memory, I²C (EEPROM)', 'EEPROM', [
  ['A0', ADDRESS(0)], ['A1', ADDRESS(1)], ['A2', ADDRESS(2)], ['VSS (−)', MINUS], ['SDA', SDA], ['SCL', SCL], ['WP', 'write protect: high locks the memory, low (or open) lets it be written'], ['VCC (+, 2.5–5.5 V)', PLUS],
], [real('24LC256', 'memory of 32 KB that keeps its data without a supply, I²C', 'DIP-8', () => [supply('8', '4'), ...['1', '2', '3', '7'].map((q) => R(q, '4', 1e6))], { aka: ['AT24C256', '24C256', '24AA256'], values: 'addresses 0x50–0x57, pages of 64 bytes, 5 ms to write', omits: ['wear', 'the data is kept until the page is reloaded'] })],
{ words: [...i2c, 'pamięć', 'memory', 'Speicher', 'mémoire', 'memoria'], module: mod(() => new Eeprom(), ['8', '4'], 2.5) });

const PORTS = ['4', '5', '6', '7', '9', '10', '11', '12'];
export const pcf8574 = dip('pcf8574', 'Port expander, I²C', '8 I/O', [
  ['A0', ADDRESS(0)], ['A1', ADDRESS(1)], ['A2', ADDRESS(2)], ...[0, 1, 2, 3].map((k): [string, string] => [`P${k}`, 'input or output: takes up to 25 mA when low, gives almost nothing when high']), ['VSS (−)', MINUS],
  ...[4, 5, 6, 7].map((k): [string, string] => [`P${k}`, 'input or output: takes up to 25 mA when low, gives almost nothing when high']), ['INT', 'pulled low when an input changes, until it is read'], ['SCL', SCL], ['SDA', SDA], ['VDD (+, 2.5–6 V)', PLUS],
], ([['PCF8574', 0x20], ['PCF8574A', 0x38]] as [string, number][]).map(([id, base]) => real(id, `eight more inputs or outputs on I²C, from address 0x${base.toString(16)}`, 'DIP-16', () => [supply('16', '8'), ...[...PORTS, '13'].map((q) => drive(q, '8')), ...['1', '2', '3'].map((q) => R(q, '8', 1e6))],
  { aka: [`${id}P`, `${id}N`], values: `addresses 0x${base.toString(16)}–0x${(base + 7).toString(16)}`, omits: ['the short strong pulse when a pin goes high'], max: { amps: 0.025 } })),
{ words: [...i2c, 'ekspander', 'wejścia', 'wyjścia', 'GPIO', 'port'], module: mod((p) => new PortExpander(p.model === 'PCF8574A' ? 0x38 : 0x20), ['16', '8'], 2.5) });

const SPI = ['SPI'];
export const mcp3008 = dip('mcp3008', 'A/D converter, SPI', 'ADC', [
  ...Array.from({ length: 8 }, (_, k): [string, string] => [`CH${k}`, 'voltage to measure, 0 V to VREF']),
  ['DGND (−)', MINUS], ['CS', CS], ['DIN', MOSI], ['DOUT', MISO], ['CLK', SCK], ['AGND (−)', MINUS], ['VREF', 'highest voltage that it measures: to +'], ['VDD (+, 2.7–5.5 V)', PLUS],
], [real('MCP3008', 'eight analog inputs, 10 bits, on SPI', 'DIP-16', () => [supply('16', '9'), drive('12', '9'), R('9', '14', 5), R('15', '14', 25_000), R('10', '16', 1e6)], { aka: ['MCP3008-I/P', 'MCP3208'].slice(0, 1), values: '0–1023, up to 1.35 MHz clock at 2.7 V', omits: ['the time that the input needs to settle', 'offset and gain errors'] })],
{ words: [...SPI, 'przetwornik', 'analogowo-cyfrowy', 'ADC', 'A/D', 'analog'], module: mod(() => new AdcSpi(), ['16', '9'], 2.7) });
export const mcp4921 = dip('mcp4921', 'D/A converter, SPI', 'DAC', [
  ['VDD (+, 2.7–5.5 V)', PLUS], ['CS', CS], ['SCK', SCK], ['SDI', MOSI], ['LDAC', 'low: the output changes when CS goes high'], ['VREFA', 'highest voltage of the output: to +'], ['AVSS (−)', MINUS], ['VOUTA', 'the voltage out: 0 V to VREF in 4096 steps'],
], [real('MCP4921', 'one analog output, 12 bits, on SPI', 'DIP-8', () => [supply('1', '7'), drive('8', '7'), R('5', '7', 1e6), R('6', '7', 165_000), R('2', '1', 1e6)], { aka: ['MCP4921-E/P'], values: '0–4095, twice VREF possible', omits: ['settling time (4.5 µs)', 'output current limit (15 mA)'] })],
{ words: [...SPI, 'przetwornik', 'cyfrowo-analogowy', 'DAC', 'D/A', 'analog'], module: mod(() => new DacSpi(), ['1', '7'], 2.7) });

const LINE = ['transceiver', 'magistrala', 'nadajnik', 'odbiornik', 'bus'];
export const max485 = dip('max485', 'RS-485 transceiver', 'RS-485', [
  ['RO', 'to RX of the board: what is on the line'], ['RE', 'low: listens'], ['DE', 'high: sends; often joined with RE'], ['DI', 'from TX of the board: what to send'], ['GND (−)', MINUS], ['A', 'line: to A of the other chips'], ['B', 'line: to B of the other chips'], ['VCC (+5 V)', 'to +5 V'],
], [real('MAX485', 'two-wire line for many boards, half duplex', 'DIP-8', () => [supply('8', '5'), drive('1', '5'), drive('6', '5'), drive('7', '5'), R('6', '5', 12_000), R('7', '5', 12_000), R('4', '8', 1e6), R('2', '8', 1e6), R('3', '5', 1e6)], { aka: ['MAX485CPA', 'SN75176', 'SP485', 'MAX481'], values: 'up to 2.5 Mbit/s', omits: ['line length and reflections', 'the state of an open line without resistors'] })],
{ words: ['RS485', 'RS-485', 'Modbus', 'UART', ...LINE], module: mod(() => new Rs485(), ['8', '5'], 4) });
export const mcp2551 = dip('mcp2551', 'CAN transceiver', 'CAN', [
  ['TXD', 'what to send: low is a 0 on the bus'], ['VSS (−)', MINUS], ['VDD (+5 V)', 'to +5 V'], ['RXD', 'to the board: what is on the bus'], ['VREF', 'half of the supply'], ['CANL', 'bus: to CANL of the other chips'], ['CANH', 'bus: to CANH of the other chips'], ['RS', 'low (or through a resistor to −): works; high: only listens'],
], [real('MCP2551', 'puts a board on a CAN bus: a 0 wins over a 1', 'DIP-8', () => [supply('3', '2'), drive('4', '2'), drive('7', '2'), drive('6', '2'), R('8', '2', 1e5), R('1', '3', 25_000), R('3', '5', 10_000), R('5', '2', 10_000)], { aka: ['MCP2551-I/P', 'TJA1050', 'SN65HVD230'].slice(0, 2), values: 'up to 1 Mbit/s', omits: ['a CAN controller: none of the boards here has one, so the program sends the bits itself or uses the serial port', 'line length and reflections'] })],
{ words: ['CAN', 'CAN bus', ...LINE], module: mod(() => new CanDriver(), ['3', '2'], 4) });

// ---- Modules ----

const I2C_PINS = (more: [string, string, string][] = [], vcc = PLUS) => row([['vcc', 'VCC', vcc], ['gnd', 'GND', MINUS], ['scl', 'SCL', SCL], ['sda', 'SDA', SDA], ...more]);
const temp: Param = { label: 'Temperature', range: [-40, 85, 0.25], unit: '°C', common: [0, 20, 37] };
export const ds3231 = boardPart({
  type: 'ds3231', name: 'Clock, I²C', ref: 'rtc', group: 'Integrated circuits', words: [...i2c, 'RTC', 'zegar', 'czas', 'clock', 'time', 'Uhr', 'horloge', 'reloj', 'orologio'], symbol: boxIcon('RTC'),
  pins: row([['32k', '32K', NC], ['sqw', 'SQW', 'a pulse each second, if the program asks for it; needs a resistor to +'], ['scl', 'SCL', SCL], ['sda', 'SDA', SDA], ['vcc', 'VCC', PLUS], ['gnd', 'GND', MINUS]]),
  models: [real('DS3231', 'clock and calendar with its own battery, and a thermometer', '38 × 22 mm, 6 pins', () => [supply('vcc', 'gnd', ['scl', 'sda'], 4700), R('32k', 'gnd', 1e7), drive('sqw', 'gnd')], { aka: ['ZS-042', 'DS3231SN'], values: 'address 0x68; starts with the time of your computer', omits: ['alarms', 'the 32 kHz output', 'the memory chip on the same board'] })],
  params: { temp }, defaults: { temp: 21 },
  module: mod(() => new ClockChip(), ['vcc', 'gnd'], 2.3),
  board: { area: [-1.2, -0.6, 7.4, 8.7], color: '#1d4d8f', title: 'DS3231', at: [2.5, 7.2], smd: [{ k: 'R', x: -0.5, y: 2, v: true, n: ['vcc', 'SCL'] }, { k: 'R', x: 0.1, y: 2, v: true, n: ['vcc', 'SDA'] }, { k: 'R', x: -0.5, y: 3.1, v: true, n: ['vcc', 'SQW'] }, { k: 'C', x: 0.5, y: 3.1, v: true }, { k: 'R', x: -0.4, y: 4.6, n: ['vcc', 'led'] }, { k: 'LED', x: -0.4, y: 5.4, n: ['led', 'gnd'] }, { k: 'C', x: 5, y: 5, v: true }, { k: 'C', x: 5, y: 1.3 }, { k: 'R', x: 0.4, y: 6.3, n: ['32K', 'gnd'] }], chips: [[1.2, 1.5, 2.8, 4.1, '#1b1b1d'], [4.5, 2, 1, 2, '#1b1b1d']] },
});
const ADDR: Param = { label: 'Address (solder bridges)', options: [[0x40, '0x40'], [0x41, '0x41'], [0x44, '0x44'], [0x45, '0x45']] };
export const ina219 = boardPart({
  type: 'ina219', name: 'Current sensor, I²C', ref: 'ina', group: 'Sensors', words: [...i2c, 'prąd', 'amperomierz', 'moc', 'current', 'power', 'Strom', 'courant', 'corriente', 'corrente'], symbol: boxIcon('INA'),
  pins: I2C_PINS([['vin-', 'VIN−', 'to the load'], ['vin+', 'VIN+', 'from + of the supply of the load']]),
  models: [real('INA219', 'measures the current into a load and its voltage', '25 × 22 mm, 6 pins', () => [supply('vcc', 'gnd', ['scl', 'sda']), R('vin+', 'vin-', 0.1), R('vin-', 'gnd', 3e5)], { aka: ['GY-219', 'CJMCU-219'], values: '0–26 V, ±3.2 A, steps of 0.1 mA', omits: ['noise', 'the time of a measurement (0.5 ms)'], max: { amps: 3.2 } })],
  params: { address: ADDR }, defaults: { address: 0x40 },
  module: mod((p) => new CurrentMeter(+p.address), ['vcc', 'gnd'], 3, (p) => String(p.address)),
  board: { area: [-1.9, -0.6, 8.8, 8.2], color: '#4a2b7a', title: 'INA219', at: [2.5, 5.7], smd: [{ k: 'S', x: 2.5, y: 4.1, n: ['VIN+', 'VIN−'] }, { k: 'C', x: 1.1, y: 2.2, v: true }, { k: 'C', x: 3.9, y: 2.2, v: true }, { k: 'R', x: -0.2, y: 2.2, v: true, n: ['vcc', 'SCL'] }, { k: 'R', x: 0.4, y: 2.2, v: true, n: ['vcc', 'SDA'] }, { k: 'R', x: 4.8, y: 2.2, v: true, n: ['vcc', 'gnd'] }], chips: [[1.8, 1.7, 1.4, 1.2, '#1b1b1d']] },
});
export const mcp4725 = boardPart({
  type: 'mcp4725', name: 'D/A converter, I²C', ref: 'dac', group: 'Integrated circuits', words: [...i2c, 'przetwornik', 'cyfrowo-analogowy', 'DAC', 'D/A'], symbol: boxIcon('DAC'),
  pins: row([['out', 'OUT', 'the voltage out: 0 V to VCC in 4096 steps'], ['gnd', 'GND', MINUS], ['scl', 'SCL', SCL], ['sda', 'SDA', SDA], ['vcc', 'VCC', PLUS], ['a0', 'A0', 'open: address 0x60, to +: 0x61']]),
  models: [real('MCP4725', 'one analog output, 12 bits, on I²C', '15 × 14 mm, 6 pins', () => [supply('vcc', 'gnd', ['scl', 'sda'], 4700), drive('out', 'gnd'), R('a0', 'gnd', 1e5)], { aka: ['GY-MCP4725', 'CJMCU-4725'], values: '0–4095, address 0x60 or 0x61', omits: ['settling time (6 µs)', 'output current limit (25 mA)'] })],
  module: mod(() => new DacI2c(), ['vcc', 'gnd'], 2.7),
  board: { area: [-0.55, -0.6, 6.1, 5.4], color: '#7a1f26', title: 'MCP4725', at: [2.5, 3.9], smd: [{ k: 'R', x: 0.4, y: 1.95, v: true, n: ['vcc', 'SCL'] }, { k: 'R', x: 1.1, y: 1.95, v: true, n: ['vcc', 'SDA'] }, { k: 'C', x: 3.8, y: 1.95, v: true }, { k: 'R', x: 4.6, y: 1.95, v: true, n: ['A0', 'gnd'] }, { k: 'C', x: 2.5, y: 3.0 }], chips: [[1.9, 1.7, 1.2, 0.8, '#1b1b1d']] },
});
const tilt = (axis: string): Param => ({ label: `Tilt about ${axis}`, range: [-90, 90, 1], unit: '°', common: [0, 30, 45, 90] });
export const mpu6050 = boardPart({
  type: 'mpu6050', name: 'Accelerometer and gyroscope, I²C', ref: 'imu', group: 'Sensors', words: [...i2c, 'akcelerometr', 'żyroskop', 'przyspieszenie', 'przechylenie', 'accelerometer', 'gyroscope', 'tilt', 'IMU', 'Beschleunigung', 'accéléromètre', 'acelerómetro', 'accelerometro'], symbol: boxIcon('IMU'),
  pins: I2C_PINS([['xda', 'XDA', NC], ['xcl', 'XCL', NC], ['ad0', 'AD0', 'open: address 0x68, to +: 0x69'], ['int', 'INT', NC]]),
  models: [real('MPU-6050', 'acceleration and turning on three axes', '21 × 16 mm, 8 pins', () => [supply('vcc', 'gnd', ['scl', 'sda'], 4700), R('ad0', 'gnd', 4700), ...['xda', 'xcl', 'int'].map((q) => R(q, 'gnd', 1e7))], { aka: ['GY-521', 'MPU6050'], values: '±2–16 g, ±250–2000 °/s, address 0x68 or 0x69', omits: ['the interrupt pin and the queue (FIFO)', 'the motion processor (DMP)', 'noise and offsets'] })],
  params: { tiltX: tilt('X'), tiltY: tilt('Y') }, defaults: { tiltX: 0, tiltY: 0 },
  detail: (p: Params) => `X ${p.tiltX}°, Y ${p.tiltY}°`,
  module: mod(() => new MotionChip(), ['vcc', 'gnd'], 2.8),
  board: { area: [-0.65, -0.6, 8.3, 6.3], color: '#20569c', title: 'MPU-6050', at: [3.5, 4.8], smd: [{ k: 'R', x: 0.1, y: 2, v: true, n: ['vcc', 'SCL'] }, { k: 'R', x: 0.7, y: 2, v: true, n: ['vcc', 'SDA'] }, { k: 'R', x: 0.4, y: 3.3, n: ['AD0', 'gnd'] }, { k: 'C', x: 1.9, y: 2.6, v: true }, { k: 'C', x: 4.8, y: 2.6, v: true }, { k: 'C', x: 3.5, y: 3.95 }, { k: 'C', x: 6.8, y: 2.4, v: true }, { k: 'LED', x: 6.7, y: 3.8, n: ['led', 'gnd'] }, { k: 'R', x: 5.7, y: 3.8, n: ['vcc', 'led'] }], chips: [[2.7, 1.8, 1.6, 1.6, '#1b1b1d'], [5.4, 2, 0.8, 1.2, '#1b1b1d']] },
});
export const microsd = boardPart({
  type: 'microsd', name: 'microSD card module', ref: 'sd', group: 'Integrated circuits', words: [...SPI, 'SD', 'karta', 'pamięć', 'pliki', 'card', 'memory', 'files', 'Speicherkarte', 'carte', 'tarjeta', 'scheda'], symbol: boxIcon('SD'),
  pins: row([['gnd', 'GND', MINUS], ['vcc', 'VCC', 'to +5 V (or 3.3 V on a module without a regulator)'], ['miso', 'MISO', MISO], ['mosi', 'MOSI', MOSI], ['sck', 'SCK', SCK], ['cs', 'CS', CS]]),
  models: [real('microSD module', 'a memory card for files, on SPI', '42 × 24 mm, 6 pins', () => [supply('vcc', 'gnd'), { kind: 'module_drive', pins: ['miso', 'gnd'], params: {} }, R('cs', 'vcc', 1e5)], { aka: ['Micro SD', 'SD card', 'HW-125', 'Catalex'], values: '32 MB, FAT16, with the file HELLO.TXT', omits: ['taking the card out', 'the time that writing takes', 'the files are kept until the page is reloaded'] })],
  module: mod(() => new SdCard(), ['vcc', 'gnd'], 3, () => ''),
  board: { area: [-2, -0.6, 9, 11.6], color: '#1d4d8f', title: 'microSD', at: [2.5, 4.0], chips: [[-0.3, 4.6, 5.6, 5.8, '#c3c7cc', 0.7], [0.3, 8.6, 4.4, 2.2, '#1b1b1d', 0.4], [0.6, 1.4, 1.2, 1, '#1b1b1d'], [2.6, 1.5, 2.4, 1.5, '#1b1b1d']],
    smd: [{ k: 'C', x: -0.6, y: 1.7, v: true }, { k: 'C', x: -0.6, y: 3, v: true }, { k: 'R', x: 5.7, y: 1.8, v: true, n: ['CS', 'gnd'] }, { k: 'R', x: 6.3, y: 1.8, v: true, n: ['SCK', 'gnd'] }, { k: 'R', x: 5.7, y: 3.1, v: true, n: ['MOSI', 'gnd'] }, { k: 'C', x: 0.4, y: 3.6 }, { k: 'C', x: 4.6, y: 3.6 }] },
});

export const BUS_PANEL: PartDef[] = [eeprom, ds3231, pcf8574, mcp3008, mcp4921, max485, mcp2551, microsd];
export const BUS_SENSORS: PartDef[] = [ina219, mpu6050];
export const BUS_VARIANTS: PartDef[] = [mcp4725];
