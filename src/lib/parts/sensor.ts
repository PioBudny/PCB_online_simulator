// The servo and the sensors: thermometers on one wire, humidity, pressure, distance, motion. Their electronics are in
// ../sensors.ts; here are their connections and how they look. Sizes from the makers' drawings.
import { ClimateModule, DhtModule, EchoModule, MotionModule, OneWireThermometer, PressureModule, ServoModule } from '../sensors';
import { copper2d, copper3d, copperFace, once, type Copper, smd3d } from './copper';
import { LOW, PIN_TOP, column2d, column3d, slab } from './display';
import { modelParam, withModels, type Model } from './models';
import { to92 } from './semis';
import { METAL, leg, type Params, type PartDef, type SimElement, type Solid, type View } from './types';

const MM = 1 / 2.54;
const GOLD = '#d8b45a', BLACK = '#141416', INK = '#f2f2ee';
const n2 = (x: number) => +x.toFixed(2);
const text = (x: number, y: number, size: number, s: string, color = INK, more = '') =>
  `<text x="${n2(x)}" y="${n2(y)}" font-size="${size}" fill="${color}" text-anchor="middle" font-family="Arial, sans-serif"${more}>${s}</text>`;

/** What a module draws from its supply (the simulation sets how much), and a pull-up of `pullup` ohms to it on `lines`. */
const supply = (lines: string[] = [], pullup = 10_000): SimElement => ({ kind: 'i2c_module', pins: ['vcc', 'gnd', lines[0] ?? '', lines[1] ?? ''], params: { pullup } });
/** A weak path to − : an input that is on nothing reads low. */
const open = (pin: string, resistance = 1e6): SimElement => ({ kind: 'resistor', pins: [pin, 'gnd'], params: { resistance } });
const output = (pin: string, r: number, vio = 0): SimElement => ({ kind: 'module_out', pins: ['vcc', 'gnd', pin], params: { r, vio } });

const TEMP = (from: number, to: number, common: number[]) => ({ label: 'Temperature', range: [from, to, 0.5] as [number, number, number], unit: '°C', common });
const PLUS = 'to + (3.3–5 V)', MINUS = 'ground (−)';
const PULL = 'data; needs a 4.7 kΩ resistor to +';

type Pins = PartDef['pins'];
const row = (list: [id: string, name: string, does: string][]): Pins => list.map(([id, name, does], x) => ({ id, x, y: 0, name, does, tag: name }));
/** The header of a module that stands or lies over the board: pins with a black strip, and their names. */
const header = (pins: Pins): Solid[] => [...pins.map(({ x }) => leg(x, 0, 1.75)), { box: [pins.length, 0.98, 1], at: [(pins.length - 1) / 2, 0, 0.55], color: BLACK }];

// ---- Thermometers on a 1-Wire bus ----

const WIRE_OMITS = ['power from the data wire (parasite power)', 'the sensor warming itself'];
const wireModels: Model[] = [
  { id: 'DS18B20', name: 'DS18B20', aka: ['18B20', 'Dallas', '1-Wire'], fidelity: 'datasheet', pkg: 'TO-92', about: 'digital thermometer on one wire, ±0.5 °C', values: '−55…125 °C, 9–12 bits, 750 ms', omits: WIRE_OMITS },
  { id: 'DS1822', name: 'DS1822', aka: ['1822', 'Dallas', '1-Wire'], fidelity: 'datasheet', pkg: 'TO-92', about: 'digital thermometer on one wire, ±2 °C', values: '−55…125 °C, 9–12 bits, 750 ms', omits: WIRE_OMITS },
  { id: 'MAX31820', name: 'MAX31820', aka: ['31820', '1-Wire'], fidelity: 'datasheet', pkg: 'TO-92', about: 'digital thermometer on one wire, 3–3.7 V', values: '−55…125 °C, 9–12 bits, 750 ms', omits: WIRE_OMITS },
];
export const ds18b20 = withModels({
  type: 'ds18b20',
  name: 'Thermometer, 1-Wire',
  ref: 'temp',
  words: ['ds18b20', '1-wire', 'onewire', 'temperature', 'termometr', 'czujnik temperatury', 'Temperatursensor', 'thermomètre', 'termómetro', 'termometro'],
  group: 'Sensors',
  symbol: "<rect x='0.6' y='-1.2' width='2.8' height='2.4' rx='0.12'/><path d='M1.7 0.35V-0.7A0.3 0.3 0 0 1 2.3 -0.7V0.35A0.5 0.5 0 1 1 1.7 0.35M2 0.6V-0.3'/>",
  pins: [
    { id: 'gnd', x: 0, y: 0, name: 'GND', does: MINUS, tag: 'GND' },
    { id: 'data', x: 1, y: 0, name: 'DQ', does: PULL, tag: 'DQ' },
    { id: 'vcc', x: 2, y: 0, name: 'VDD', does: PLUS, tag: 'VDD' },
  ],
  models: wireModels,
  params: { model: modelParam(wireModels), temp: TEMP(-55, 125, [0, 20, 37, 100]) },
  defaults: { model: 'DS18B20', temp: 21 },
  sim: () => [supply(), open('data')],
  module: { key: (p) => String(p.model), make: (p, id) => new OneWireThermometer(id, p.model === 'DS1822' ? 0x22 : 0x28), supply: ['vcc', 'gnd'] },
  label: () => 'DS18B20',
  detail: (p) => `${p.temp} °C`,
  box: [-0.1, -2.25, 2.1, -0.55],
  art: { '2d': (p, v) => to92(String(p.model))['2d'](p, v), '3d': (p, v) => to92(String(p.model))['3d'](p, v) },
} satisfies PartDef as PartDef);

// ---- Temperature and humidity ----

const DHT_OMITS = ['the sensor\'s slow answer to a change'];
const dhtModels = (pkg: string): Model[] => [
  { id: 'DHT11', name: 'DHT11', aka: ['KY-015'], fidelity: 'datasheet', pkg, about: 'temperature and humidity, the simple one (blue)', values: '0…50 °C ±2 °C, 20–90 %, once a second', omits: DHT_OMITS },
  { id: 'DHT22', name: 'DHT22', aka: ['AM2302', 'AM2301'], fidelity: 'datasheet', pkg, about: 'temperature and humidity, the exact one (white)', values: '−40…80 °C ±0.5 °C, 0–100 %, once in 2 s', omits: DHT_OMITS },
];
const DHT_WORDS = ['dht11', 'dht22', 'am2302', 'temperature', 'humidity', 'temperatura', 'wilgotność', 'czujnik', 'Feuchte', 'humidité', 'humedad', 'umidità'];
const DHT_ICON = "<rect x='0.9' y='-1.3' width='2.2' height='2.4' rx='0.12'/><path d='M1.3 -0.8H2.7M1.3 -0.35H2.7M1.3 0.1H2.7M1.3 0.55H2.7'/>";
/** The body (mm): width, height, depth. */
const DHT_BODY = { DHT11: [12, 15.5, 5.5], DHT22: [15.1, 20, 7.7] };
const dhtIs = (p: Params): 'DHT11' | 'DHT22' => (p.model === 'DHT22' ? 'DHT22' : 'DHT11');
const dhtColor = (p: Params) => (dhtIs(p) === 'DHT22' ? { body: '#eceef0', slot: '#8f959c', ink: '#5a6068' } : { body: '#3f8fd0', slot: '#1d4f80', ink: '#e9f3fb' });
/** Its middle; its front stands at `y1` (the body reaches back from there). */
function dht2d(p: Params, cx: number, y1: number) {
  const [w, , d] = DHT_BODY[dhtIs(p)].map((x) => x * MM), c = dhtColor(p);
  return `<rect x="${n2(cx - w / 2)}" y="${n2(y1 - d)}" width="${n2(w)}" height="${n2(d)}" rx="0.15" fill="${c.body}" stroke="#0007" stroke-width="0.05"/>
    <path d="${Array.from({ length: 5 }, (_, k) => `M${n2(cx + (k - 2) * w * 0.17)} ${n2(y1 - 0.35)}V${n2(y1)}`).join('')}" stroke="${c.slot}" stroke-width="0.25"/>` + text(cx, y1 - d / 2 + 0.05, 0.62, dhtIs(p), c.ink);
}
function dht3d(p: Params, cx: number, y1: number, z: number): Solid[] {
  const [w, h, d] = DHT_BODY[dhtIs(p)].map((x) => x * MM), c = dhtColor(p);
  return [
    { box: [w, d, h], at: [cx, y1 - d / 2, z + h / 2], color: c.body, round: 0.1 },
    ...Array.from({ length: 6 }, (_, k) => [-0.24, 0.24].map((x): Solid => ({ box: [w * 0.36, 0.04, h * 0.07], at: [cx + x * w, y1, z + h * (0.32 + 0.11 * k)], color: c.slot }))).flat(),
    { decal: dhtIs(p), size: [w * 0.7, 0.6], at: [cx, y1 + 0.03, z + h * 0.15], facing: 'front', color: c.ink },
  ];
}
const HUMIDITY = { label: 'Humidity', range: [0, 100, 1] as [number, number, number], unit: '%', common: [30, 50, 80] };
const dhtParams = (models: Model[]) => ({ model: modelParam(models), temp: TEMP(-40, 80, [0, 20, 37, 50]), humidity: HUMIDITY });
const dhtSame = {
  name: 'Temperature and humidity sensor',
  ref: 'dht',
  words: DHT_WORDS,
  group: 'Sensors',
  symbol: DHT_ICON,
  defaults: { model: 'DHT11', temp: 21, humidity: 45 },
  module: { key: (p: Params) => dhtIs(p), make: (p: Params) => new DhtModule(dhtIs(p) === 'DHT22' ? 22 : 11), supply: ['vcc', 'gnd'] as [string, string] },
  label: (p: Params) => dhtIs(p),
  detail: (p: Params) => `${p.temp} °C, ${p.humidity} %`,
} as const;
const dhtBoxOf = (p: Params, cx: number, y1: number): [number, number, number, number] => {
  const [w, , d] = DHT_BODY[dhtIs(p)].map((x) => x * MM);
  return [cx - w / 2, y1 - d, cx + w / 2, y1];
};

const dhtModModels = dhtModels('module, 3 pins');
const modPins = row([['vcc', '+', PLUS], ['data', 'OUT', 'data (the module has its pull-up resistor)'], ['gnd', '−', MINUS]]);
const DHT_PCB = (p: Params) => (dhtIs(p) === 'DHT22' ? 16 : 13) * MM;
/** Its front (it stands): the pins at the lower edge, tracks to the sensor. */
const dhtCoppers = once((model: string) => {
  const p = { model }, w = DHT_PCB(p), h = (DHT_BODY[dhtIs(p)][1] + 9) * MM, low = 0.32 + h / 2;
  return { area: [1 - w / 2, 0.325 - h / 2, w, h], color: '#17407c', bare: true, pins: modPins.map(({ x, tag }) => ({ x, y: low - 0.45, tag })), chips: [[0.6, low - 1.65, 0.8, 0.4]], bodies: [[1 - w / 2 + 0.4, 0.32 - h / 2 + 0.4, w - 0.8, h - 8 * MM - 0.5]] };
});
const dhtCopper = (p: Params) => dhtCoppers(String(p.model));
export const dhtModule = withModels({
  ...dhtSame,
  words: [...dhtSame.words],
  type: 'dht_module',
  pins: modPins,
  models: dhtModModels,
  params: dhtParams(dhtModModels),
  sim: () => [supply(['data'])],
  box: (p) => {
    const [x0, , x1] = dhtBoxOf(p, 1, 0), half = Math.max(DHT_PCB(p) / 2, (x1 - x0) / 2);
    return [1 - half, -0.45, 1 + half, 0.55 + DHT_BODY[dhtIs(p)][2] * MM];
  },
  // It stands, its front toward you: the board, the sensor before it.
  art: {
    '2d': (p) => `<rect x="${n2(1 - DHT_PCB(p) / 2)}" y="-0.32" width="${n2(DHT_PCB(p))}" height="0.64" rx="0.08" fill="#17407c" stroke="#0b2347" stroke-width="0.05"/>` + dht2d(p, 1, 0.4 + DHT_BODY[dhtIs(p)][2] * MM),
    '3d': (p) => {
      const w = DHT_PCB(p), h = (DHT_BODY[dhtIs(p)][1] + 9) * MM, front = 0.32;
      return [
        ...modPins.map(({ x }) => leg(x, 0, 1.2)),
        { box: [3, 0.98, 0.9], at: [1, 0, 0.5], color: BLACK },
        { box: [w, 0.63, h], at: [1, 0, 0.95 + h / 2], color: '#17407c' },
        copperFace(dhtCopper(p), 0.95 + h / 2, true),
        ...modPins.map(({ x, tag }): Solid => ({ decal: tag!, size: [0.8, 0.55], at: [x, front + 0.02, 1.45], facing: 'front', color: INK })),
        { box: [0.8, 0.12, 0.4], at: [1, front + 0.06, 2.4], color: '#1c1c1c' },
        ...dht3d(p, 1, 0.4 + DHT_BODY[dhtIs(p)][2] * MM, 0.95 + 8 * MM),
      ];
    },
  },
} satisfies PartDef as PartDef);

const dhtBareModels = dhtModels('4 pins');
const barePins = row([['vcc', 'VCC', PLUS], ['data', 'DATA', PULL], ['nc', 'NC', 'not connected'], ['gnd', 'GND', MINUS]]);
/** The sensor alone. */
export const dht = withModels({
  ...dhtSame,
  words: [...dhtSame.words],
  type: 'dht',
  name: 'Temperature and humidity sensor, no module',
  pins: barePins,
  models: dhtBareModels,
  params: dhtParams(dhtBareModels),
  sim: () => [supply(), open('data')],
  box: (p) => dhtBoxOf(p, 1.5, DHT_BODY[dhtIs(p)][2] * MM * 0.6).map((v, k) => (k === 3 ? v + 0.13 : v)) as [number, number, number, number],
  art: {
    '2d': (p) => dht2d(p, 1.5, DHT_BODY[dhtIs(p)][2] * MM * 0.6),
    '3d': (p) => [...barePins.map(({ x }) => leg(x, 0, 1)), ...dht3d(p, 1.5, DHT_BODY[dhtIs(p)][2] * MM * 0.6, 0.6)],
  },
} satisfies PartDef as PartDef);

// ---- Distance ----

const echoModels: Model[] = [
  { id: 'HC-SR04', name: 'HC-SR04', aka: ['HCSR04', 'SR04'], fidelity: 'datasheet', pkg: '45 × 20 mm, 4 pins', about: 'ultrasonic distance sensor, 5 V', values: '2–400 cm, ECHO 58 µs a centimetre', omits: ['the angle and the material of what it sees', 'the speed of sound changing with temperature'] },
  { id: 'HC-SR04P', name: 'HC-SR04P', aka: ['HCSR04P', 'RCWL-9610'], fidelity: 'datasheet', pkg: '45 × 20 mm, 4 pins', about: 'ultrasonic distance sensor, 3–5.5 V', values: '2–400 cm, ECHO 58 µs a centimetre', omits: ['the angle and the material of what it sees', 'the speed of sound changing with temperature'] },
];
export const echoWorks = (p: Params) => (p.model === 'HC-SR04P' ? 3 : 4.5);
const echoPins = row([['vcc', 'VCC', 'to + (HC-SR04: 5 V, HC-SR04P: 3–5.5 V)'], ['trig', 'TRIG', 'a pulse of 10 µs starts a measurement'], ['echo', 'ECHO', 'high as long as the sound travels'], ['gnd', 'GND', MINUS]]);
const [EW, EH, EX] = [45 * MM, 20 * MM, 13 * MM];
/** The board's front (it stands): the pins at its lower edge, tracks to the pads behind the two cans. */
const ECHO: Copper = {
  area: [1.5 - EW / 2, 0.325 - EH / 2, EW, EH], color: '#1c5aa8', bare: true, pins: echoPins.map(({ x, tag }) => ({ x, y: 0.32 + EH / 2 - 0.45, tag })),
  bodies: [-1, 1].map((s) => [1.5 + s * EX - 1.5, 0.32 - 1, 3, 2]),
};
export const hcsr04 = withModels({
  type: 'hcsr04',
  name: 'Distance sensor, ultrasonic',
  ref: 'dist',
  words: ['hc-sr04', 'ultrasonic', 'distance', 'odległość', 'ultradźwiękowy', 'sonar', 'Abstand', 'Ultraschall', 'ultrason', 'distancia', 'distanza'],
  group: 'Sensors',
  symbol: "<rect x='0.3' y='-0.9' width='3.4' height='1.8' rx='0.12'/><circle cx='1.15' cy='0' r='0.6'/><circle cx='2.85' cy='0' r='0.6'/>",
  pins: echoPins,
  models: echoModels,
  params: { model: modelParam(echoModels), distance: { label: 'Distance', range: [1, 450, 1], unit: 'cm', common: [10, 50, 100, 200] } },
  defaults: { model: 'HC-SR04', distance: 20 },
  sim: () => [supply(), output('echo', 1000), open('trig', 100_000)],
  module: { key: (p) => String(p.model), make: (p) => new EchoModule(echoWorks(p)), supply: ['vcc', 'gnd'] },
  label: () => 'HC-SR04',
  detail: (p) => `${p.distance} cm`,
  box: [1.5 - EW / 2, -0.45, 1.5 + EW / 2, 0.32 + 12 * MM],
  // It stands and looks toward you.
  art: {
    '2d': (p) => `<rect x="${n2(1.5 - EW / 2)}" y="-0.32" width="${n2(EW)}" height="0.64" rx="0.08" fill="#1c5aa8" stroke="#0b2f5e" stroke-width="0.05"/>` +
      [-1, 1].map((s) => `<rect x="${n2(1.5 + s * EX - 8 * MM)}" y="0.32" width="${n2(16 * MM)}" height="${n2(12 * MM)}" rx="0.25" fill="#c9ccd1" stroke="#6d7178" stroke-width="0.06"/>
        <rect x="${n2(1.5 + s * EX - 7 * MM)}" y="${n2(0.32 + 10.6 * MM)}" width="${n2(14 * MM)}" height="${n2(1.4 * MM)}" fill="#3c3f45"/>`).join('') +
      text(1.5, 1.1, 0.55, String(p.model), '#7a808a', ' class="ink"') + text(1.5 - EX, 2.6, 0.9, 'T', '#6d7178') + text(1.5 + EX, 2.6, 0.9, 'R', '#6d7178'),
    '3d': (p) => {
      const z = 1.05, mid = z + 0.8 + EH / 2, front = 0.32;
      return [
        ...header(echoPins),
        { box: [EW, 0.63, EH], at: [1.5, 0, z + EH / 2], color: '#1c5aa8' },
        copperFace(ECHO, z + EH / 2, true),
        ...[-1, 1].flatMap((s): Solid[] => [
          { cyl: [8 * MM, 12 * MM], axis: 'y', at: [1.5 + s * EX, front + 6 * MM, mid - 0.5], color: METAL },
          { cyl: [7 * MM, 0.05], axis: 'y', at: [1.5 + s * EX, front + 12 * MM + 0.01, mid - 0.5], color: '#33363c' },
          { cyl: [3 * MM, 0.05], axis: 'y', at: [1.5 + s * EX, front + 12 * MM + 0.04, mid - 0.5], color: '#6b7078' },
          { decal: s < 0 ? 'T' : 'R', size: [0.8, 0.8], at: [1.5 + s * (EW / 2 - 0.7), front + 0.02, z + 0.7], facing: 'front', color: INK },
        ]),
        { decal: String(p.model), size: [3, 0.7], at: [1.5, front + 0.02, z + EH - 0.8], facing: 'front', color: INK },
        ...echoPins.map(({ x, tag }): Solid => ({ decal: tag!, size: [0.92, 0.42], at: [x, front + 0.02, z + 1.2], facing: 'front', color: INK })),
      ];
    },
  },
} satisfies PartDef as PartDef);

// ---- Pressure and temperature on I²C ----

const bmpModels: Model[] = [
  { id: 'BMP280', name: 'BMP280', aka: ['GY-BMP280', 'BMP280-3.3'], fidelity: 'datasheet', pkg: '15 × 12 mm, 6 pins', about: 'pressure and temperature on I²C', values: '3.3 V, 300–1100 hPa, −40…85 °C', omits: ['SPI', 'noise of the readings'] },
];
const bmpPins = row([['vcc', 'VCC', 'to +3.3 V'], ['gnd', 'GND', MINUS], ['scl', 'SCL', 'I²C clock'], ['sda', 'SDA', 'I²C data'], ['csb', 'CSB', 'leave open for I²C'], ['sdo', 'SDO', 'open: address 0x76, to +3.3 V: 0x77']]);
const [BW, BH] = [15.3 * MM, 11.5 * MM], BX = 2.5 - (15.3 * MM) / 2, BY = -0.6;
const BMP: Copper = {
  area: [BX, BY, BW, BH], color: '#6a3fa0', pins: bmpPins, chips: [[2, 1.75, 1, 0.8]],
  // Four 10 kΩ resistors and two capacitors, as on the usual purple board.
  smd: [
    { k: 'R', x: 0.15, y: 1.55, v: true, n: ['vcc', 'SCL'] }, { k: 'R', x: 0.75, y: 1.55, v: true, n: ['vcc', 'SDA'] },
    { k: 'R', x: 4.25, y: 1.55, v: true, n: ['vcc', 'CSB'] }, { k: 'R', x: 4.85, y: 1.55, v: true, n: ['SDO', 'gnd'] },
    { k: 'C', x: 1.45, y: 2.3, v: true }, { k: 'C', x: 3.55, y: 2.3, v: true },
  ],
  keep: [BX + 1, BX + BW - 1].map((x) => ({ x, y: BY + BH - 0.95, w: 1.3, h: 1.3, round: true, through: true })),
};
/** The two sensors are sold on the same board; the BME280 measures humidity too. */
const bosch = (chip: 'BMP280' | 'BME280', def: Pick<PartDef, 'type' | 'name' | 'words' | 'detail'> & { models: Model[]; make(): PressureModule; params?: PartDef['params']; defaults?: Params }) => withModels({
  type: def.type,
  name: def.name,
  ref: 'bmp',
  words: def.words,
  group: 'Sensors',
  symbol: "<rect x='0.7' y='-1.2' width='2.6' height='2.4' rx='0.12'/><circle cx='2' cy='0' r='0.75'/><path d='M2 0L2.4 -0.45M1.45 0.3H1.55M2.45 0.3H2.55M2 -0.6V-0.5'/>",
  pins: bmpPins,
  models: def.models,
  params: { model: modelParam(def.models), pressure: { label: 'Pressure', range: [300, 1100, 1], unit: 'hPa', common: [1013, 900, 700] }, temp: TEMP(-40, 85, [0, 20, 37]), ...def.params },
  defaults: { model: chip, pressure: 1013, temp: 21, ...def.defaults },
  sim: () => [supply(['scl', 'sda']), { kind: 'resistor', pins: ['vcc', 'csb'], params: { resistance: 10_000 } }, open('sdo', 10_000)],
  module: { key: () => '', make: def.make, supply: ['vcc', 'gnd'] },
  label: () => chip,
  detail: def.detail,
  box: [BX, BY, BX + BW, BY + BH],
  printedPins: true,
  art: {
    '2d': () => `<rect x="${n2(BX)}" y="${BY}" width="${n2(BW)}" height="${n2(BH)}" rx="0.2" fill="#6a3fa0" stroke="#3b2061" stroke-width="0.05"/>${copper2d(BMP)}
      ${[BX + 1, BX + BW - 1].map((x) => `<circle cx="${n2(x)}" cy="${n2(BY + BH - 0.95)}" r="0.55" fill="#e8e8e8" stroke="${GOLD}" stroke-width="0.18"/>`).join('')}
      <rect x="2" y="1.75" width="1" height="0.8" rx="0.06" fill="#c9ccd1" stroke="#777" stroke-width="0.04"/><circle cx="2.8" cy="1.92" r="0.06" fill="#222"/>
      ${bmpPins.map(({ x, tag }) => `<circle cx="${x}" cy="0" r="0.33" fill="${GOLD}"/>` + text(x, 0.75, 0.4, tag!)).join('')}` + text(2.5, 3.5, 0.5, chip),
    '3d': () => {
      const z = 1.05, top = z + 0.63;
      return [
        ...header(bmpPins),
        copper3d(BMP, z, top),
        ...smd3d(BMP, top),
        slab([2, 1.75, 1, 0.8], top, top + 0.37, METAL, 0.04),
        { cyl: [0.07, 0.02], at: [2.8, 1.92, top + 0.38], color: '#222' },
        ...[BX + 1, BX + BW - 1].map((x): Solid => ({ cyl: [0.55, 0.02], at: [x, BY + BH - 0.95, top + 0.01], color: GOLD })),
        ...bmpPins.flatMap(({ x, tag }): Solid[] => [
          { cyl: [0.32, 0.04], at: [x, 0, top + 0.01], color: GOLD },
          { decal: tag!, size: [0.9, 0.42], at: [x, 0.65, top + 0.01], color: INK },
        ]),
        { decal: chip, size: [1.8, 0.5], at: [2.5, 3.35, top + 0.01], color: INK },
      ];
    },
  },
} satisfies PartDef as PartDef);
export const bmp280 = bosch('BMP280', {
  type: 'bmp280', name: 'Pressure sensor, I²C', models: bmpModels, make: () => new PressureModule(), detail: (p) => `${p.pressure} hPa, ${p.temp} °C`,
  words: ['bmp280', 'pressure', 'barometer', 'ciśnienie', 'barometr', 'wysokość', 'altitude', 'Luftdruck', 'pression', 'presión', 'pressione'],
});
const bmeModels: Model[] = [
  { id: 'BME280', name: 'BME280', aka: ['GY-BME280', 'BME280-3.3'], fidelity: 'datasheet', pkg: '15 × 12 mm, 6 pins', about: 'pressure, temperature and humidity on I²C', values: '3.3 V, 300–1100 hPa, −40…85 °C, 0–100 %', omits: ['SPI', 'noise of the readings'] },
];
export const bme280 = bosch('BME280', {
  type: 'bme280', name: 'Pressure and humidity sensor, I²C', models: bmeModels, make: () => new ClimateModule(), detail: (p) => `${p.pressure} hPa, ${p.temp} °C, ${p.humidity} %`,
  params: { humidity: HUMIDITY }, defaults: { humidity: 45 },
  words: ['bme280', 'pressure', 'humidity', 'barometer', 'ciśnienie', 'wilgotność', 'barometr', 'stacja pogodowa', 'weather', 'Luftdruck', 'Luftfeuchte', 'pression', 'humidité', 'presión', 'humedad', 'pressione', 'umidità'],
});

// ---- Motion ----

const pirModels: Model[] = [
  { id: 'HC-SR501', name: 'HC-SR501', aka: ['SR501', 'HCSR501'], fidelity: 'datasheet', pkg: '32 × 24 mm, 3 pins', about: 'motion sensor (PIR), 5–20 V, output 3.3 V', values: 'high for the time you set (3 s to 5 min)', omits: ['the minute it needs after switching on', 'the pause after each signal (3 s)'] },
  { id: 'AM312', name: 'AM312', aka: ['MH-SR602'], fidelity: 'datasheet', pkg: '10 × 8 mm, 3 pins', about: 'small motion sensor (PIR), 2.7–12 V', values: 'high for 2 s', omits: ['the time it needs after switching on'] },
];
const small = (p: Params) => p.model === 'AM312';
export const pirWorks = (p: Params) => (small(p) ? 2.7 : 4.5);
const pirPins = row([['vcc', 'VCC', 'to + (HC-SR501: 5–20 V, AM312: 2.7–12 V)'], ['out', 'OUT', 'high (3.3 V) while something moves'], ['gnd', 'GND', MINUS]]);
/** The board (pitches, from its corner) and the middle and radius of the lens. */
const pirShape = (p: Params) => (small(p) ? { box: [-0.97, -0.5, 3.94, 3.15], at: [1, 1.35], r: 1.55 } : { box: [1 - 16.3 * MM, -0.6, 32.6 * MM, 24.4 * MM], at: [1, -0.6 + 12.2 * MM], r: 11.5 * MM });
const pirCoppers = once((model: string) => {
  const { box, at: [x, y], r } = pirShape({ model });
  return { area: box as Copper['area'], color: '#1f6b3a', pins: pirPins, bodies: [[x - r * 0.7, y - r * 0.6, r * 1.4, r * 1.2]],
    // The big one's trimmers and its jumper are on the back: their pins show in the corners.
    pads: small({ model }) ? [] : [[-4.8, 7.4], [-4.8, 8.4], [-3.8, 8.4], [4.8, 8.4], [5.8, 8.4], [6.8, 8.4], [5.8, 0.2], [6.8, 0.2], [6.8, 1.2]]
      .map(([px, py], k) => ({ x: px, y: py, w: 0.6, h: 0.6, round: true, through: true, net: k % 3 === 2 ? 'gnd' : `t${k}` })) };
});
const pirCopper = (p: Params) => pirCoppers(String(p.model));
/** Waves in front of the lens while something moves. */
const waves = (x: number, y: number, r: number) => [0.55, 0.85].map((d, k) => `<circle cx="${n2(x)}" cy="${n2(y)}" r="${n2(r + d)}" fill="none" stroke="#e8483f" stroke-width="0.12" stroke-dasharray="0.6 0.4" opacity="${0.8 - 0.35 * k}"/>`).join('');
export const pir = withModels({
  type: 'pir',
  name: 'Motion sensor (PIR)',
  ref: 'pir',
  words: ['pir', 'hc-sr501', 'motion', 'ruch', 'czujnik ruchu', 'podczerwień', 'Bewegungsmelder', 'mouvement', 'movimiento', 'movimento'],
  group: 'Sensors',
  symbol: "<rect x='0.7' y='-1.2' width='2.6' height='2.4' rx='0.12'/><path d='M1.1 0.6A0.9 0.9 0 0 1 2.9 0.6ZM2 -0.3V-0.9M1.3 -0.1L0.95 -0.6M2.7 -0.1L3.05 -0.6'/>",
  pins: pirPins,
  models: pirModels,
  params: { model: modelParam(pirModels), motion: { label: 'Something moves', options: [[0, 'no'], [1, 'yes']] }, hold: { label: 'Output stays high for (HC-SR501)', range: [3, 300, 1], unit: 's', common: [3, 10, 60] } },
  defaults: { model: 'HC-SR501', motion: 0, hold: 3 },
  press: { param: 'motion', mode: 'toggle' },
  sim: () => [supply(), output('out', 1000, 3.3)],
  module: { key: (p) => String(p.model), make: (p) => new MotionModule(pirWorks(p), small(p) ? 2 : 0), supply: ['vcc', 'gnd'] },
  label: () => 'HC-SR501',
  detail: () => 'Click it to make something move in front of it, click again to stop.',
  box: (p) => {
    const [x, y, w, h] = pirShape(p).box;
    return [x, y, x + w, y + h];
  },
  printedPins: true,
  art: {
    '2d': (p) => {
      const { box: [x, y, w, h], at: [cx, cy], r } = pirShape(p);
      return `<rect x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" rx="0.15" fill="#1f6b3a" stroke="#0f3f20" stroke-width="0.05"/>${copper2d(pirCopper(p))}
        ${pirPins.map(({ x, tag }) => `<circle cx="${x}" cy="0" r="0.28" fill="${GOLD}"/>` + (small(p) ? '' : text(x, 0.62, 0.36, tag!))).join('')}
        <circle cx="${n2(cx)}" cy="${n2(cy)}" r="${n2(r)}" fill="#f3f4f2" fill-opacity="0.94" stroke="#b9bcb8" stroke-width="0.06"/>
        ${[0.75, 0.45].map((k) => `<circle cx="${n2(cx)}" cy="${n2(cy)}" r="${n2(r * k)}" fill="none" stroke="#c9ccc8" stroke-width="0.06"/>`).join('')}
        <path d="${[0, 1, 2, 3, 4, 5].map((k) => `M${n2(cx + 0.45 * r * Math.cos((k * Math.PI) / 3))} ${n2(cy + 0.45 * r * Math.sin((k * Math.PI) / 3))}L${n2(cx + r * Math.cos((k * Math.PI) / 3))} ${n2(cy + r * Math.sin((k * Math.PI) / 3))}`).join('')}" stroke="#c9ccc8" stroke-width="0.06"/>` +
        (+p.motion ? waves(cx, cy, r * 0.55) : '');
    },
    '3d': (p) => {
      const { box, at: [cx, cy], r } = pirShape(p), z = 1.05, top = z + 0.63;
      const dome = Array.from({ length: 9 }, (_, k): [number, number] => [r * Math.cos((k * Math.PI) / 16), 0.5 + r * Math.sin((k * Math.PI) / 16)]);
      return [
        ...header(pirPins),
        copper3d(pirCopper(p), z, top),
        ...(small(p) ? [] : pirPins.map(({ x, tag }): Solid => ({ decal: tag!, size: [0.9, 0.4], at: [x, 0.02, top + 0.01], color: INK }))),
        { lathe: [[0, 0], [r, 0], ...dome], at: [cx, cy, top], color: '#f3f4f2' },
        ...(+p.motion ? [0.4, 1].map((d, k): Solid => ({ lathe: [[r * 0.6, 0], [r * 0.6 + 0.08, 0], [r * 0.6 + 0.08, 0.08], [r * 0.6, 0.08]], at: [cx, cy, top + 0.5 + r + d], color: '#e8483f', opacity: 0.8 - 0.3 * k })) : []),
      ];
    },
  },
} satisfies PartDef as PartDef);

// ---- Servo ----

type Servo = { size: [w: number, d: number, h: number]; ears: number; color: string; clear: number; speed: number; idle: number; moving: number; turns?: boolean };
/** Sizes in mm; speed in degrees a second at 4.8 V; currents in A. */
const SERVOS: Record<string, Servo> = {
  SG90: { size: [22.5, 12.2, 22.7], ears: 32.2, color: '#2f6fd0', clear: 0.8, speed: 600, idle: 0.006, moving: 0.15 },
  MG90S: { size: [22.8, 12.2, 22.5], ears: 32.5, color: '#3a3f47', clear: 0.9, speed: 600, idle: 0.006, moving: 0.18 },
  MG996R: { size: [40.7, 19.7, 37], ears: 54.5, color: '#1b1c1f', clear: 1, speed: 353, idle: 0.01, moving: 0.5 },
  FS90R: { size: [22.8, 12.2, 22.5], ears: 32.5, color: '#26282c', clear: 1, speed: 660, idle: 0.006, moving: 0.12, turns: true },
};
const SERVO_OMITS = ['the load on the shaft and the current of a blocked motor', 'the play of the gears'];
const servoModels: Model[] = [
  { id: 'SG90', name: 'SG90', aka: ['SG-90', '9g'], fidelity: 'datasheet', pkg: '23 × 12 mm', about: 'micro servo, plastic gears, 180°', values: '4.8–6 V, 0.1 s for 60°', omits: SERVO_OMITS },
  { id: 'MG90S', name: 'MG90S', aka: ['MG-90S'], fidelity: 'datasheet', pkg: '23 × 12 mm', about: 'micro servo, metal gears, 180°', values: '4.8–6 V, 0.1 s for 60°', omits: SERVO_OMITS },
  { id: 'MG996R', name: 'MG996R', aka: ['MG995'], fidelity: 'datasheet', pkg: '41 × 20 mm', about: 'strong servo, metal gears, 180°', values: '4.8–7.2 V, 0.17 s for 60°', omits: SERVO_OMITS },
  { id: 'FS90R', name: 'FS90R', aka: ['360'], fidelity: 'datasheet', pkg: '23 × 12 mm', about: 'servo that turns round and round: the pulse sets its speed', values: '4.8–6 V, 110 turns a minute', omits: SERVO_OMITS },
];
const servoOf = (p: Params) => SERVOS[String(p.model)] ?? SERVOS.SG90;
/** The desk, below the board's top. */
const DESK = -3.3;
const servoPins: Pins = ([['gnd', 'GND', 'ground (−), brown wire', 'brown'], ['vcc', '+5V', 'to +5 V, red wire', 'red'], ['sig', 'PWM', 'pulses of 1–2 ms, 50 a second, orange wire', 'orange']] as const)
  .map(([id, name, does, color], k) => ({ id, x: 0, y: -4 + k, name, tag: name, does, terminal: { at: [0, -4 + k, PIN_TOP], color, up: true } }));
const CABLE = ['#6b4423', '#d8322a', '#f08a24'];
/** Where things are (pitches): the body's corner, its shaft. */
function servoPlan(s: Servo) {
  const [w, d] = [s.size[0] * MM, s.size[1] * MM], ear = ((s.ears - s.size[0]) / 2) * MM;
  const x = 3.2 + ear, y = -3 - d / 2;
  return { x, y, w, d, ear, shaft: [x + w - d / 2, y + d / 2] as [number, number], arm: d * 1.35 };
}
/** The horn: an arm to one side of the shaft; 90° points up, 0° to the right. */
function horn(plan: ReturnType<typeof servoPlan>, angle: number): [number, number][] {
  const a = (angle * Math.PI) / 180, r0 = plan.d * 0.24, r1 = plan.d * 0.12, L = plan.arm;
  const at = (u: number, v: number): [number, number] => [plan.shaft[0] + u * Math.cos(a) + v * Math.sin(a), plan.shaft[1] - u * Math.sin(a) + v * Math.cos(a)];
  const arc = (c: number, r: number, from: number) => Array.from({ length: 9 }, (_, k) => at(c + r * Math.cos(from + (k * Math.PI) / 8), r * Math.sin(from + (k * Math.PI) / 8)));
  return [...arc(0, r0, Math.PI / 2), ...arc(L, r1, -Math.PI / 2)];
}
const angleOf = (v: View) => Math.round(v.state?.angle ?? 90);
export const servo = withModels({
  type: 'servo',
  name: 'Servo',
  words: ['servo', 'sg90', 'serwo', 'serwomechanizm', 'pwm', 'Servomotor', 'servomoteur', 'servomotor', 'servomotore'],
  group: 'Outputs',
  symbol: "<rect x='0.4' y='-0.7' width='3' height='1.6' rx='0.1'/><circle cx='2.6' cy='0.1' r='0.45'/><path d='M2.6 0.1L3.7 -1.1M0.4 -0.3H0M0.4 0.1H0M0.4 0.5H0'/>",
  place: 'top',
  flat: true,
  pins: servoPins,
  models: servoModels,
  params: { model: modelParam(servoModels) },
  defaults: { model: 'SG90' },
  sim: () => [supply(), open('sig', 100_000)],
  module: { key: (p) => String(p.model), make: (p) => new ServoModule(servoOf(p).speed, servoOf(p), servoOf(p).turns), supply: ['vcc', 'gnd'] },
  label: () => 'SG90',
  box: (p) => {
    const s = servoPlan(servoOf(p));
    // With the horn where it stands at the start (90°, pointing up).
    return [-1.9, s.shaft[1] - s.arm - s.d * 0.12, s.x + s.w + s.ear, Math.max(-1.5, s.y + s.d)];
  },
  printedPins: true,
  art: {
    '2d': (p, v) => {
      const o = servoOf(p), s = servoPlan(o), pts = horn(s, angleOf(v));
      return servoPins.map(({ y }, k) => `<path d="M0.3 ${y}C1.8 ${y} 1.6 ${n2(s.y + s.d / 2 + (k - 1) * 0.3)} ${n2(s.x)} ${n2(s.y + s.d / 2 + (k - 1) * 0.3)}" fill="none" stroke="${CABLE[k]}" stroke-width="0.28"/>`).join('') + column2d(servoPins) + `
        <rect x="${n2(s.x - s.ear)}" y="${n2(s.y)}" width="${n2(s.w + 2 * s.ear)}" height="${n2(s.d)}" rx="0.15" fill="${o.color}" stroke="#0008" stroke-width="0.05"/>
        ${[s.x - s.ear / 2, s.x + s.w + s.ear / 2].map((x) => `<circle cx="${n2(x)}" cy="${n2(s.y + s.d / 2)}" r="0.42" fill="#e9eaec" stroke="#0006" stroke-width="0.05"/>`).join('')}
        <rect x="${n2(s.x)}" y="${n2(s.y)}" width="${n2(s.w)}" height="${n2(s.d)}" fill="#ffffff14" stroke="#0005" stroke-width="0.05"/>
        <circle cx="${n2(s.shaft[0])}" cy="${n2(s.shaft[1])}" r="${n2(s.d * 0.44)}" fill="#ffffff22" stroke="#0004" stroke-width="0.05"/>
        ${text(s.x + s.w * 0.27, s.y + s.d / 2 + 0.2, 0.6, String(p.model))}
        <path d="${pts.map(([x, y], k) => `${k ? 'L' : 'M'}${n2(x)} ${n2(y)}`).join('')}Z" fill="#f4f5f6" stroke="#8a8f96" stroke-width="0.06"/>
        <circle cx="${n2(s.shaft[0])}" cy="${n2(s.shaft[1])}" r="0.2" fill="#8a8f96"/>`;
    },
    '3d': (p, v) => {
      const o = servoOf(p), s = servoPlan(o), top = DESK + o.size[2] * MM, ears = DESK + o.size[2] * MM * 0.7;
      return [
        ...column3d(servoPins),
        ...servoPins.map(({ y }, k): Solid => ({ lead: [[0, y, LOW - 0.6], [1.6, s.y + s.d / 2 + (k - 1) * 0.35, DESK + 0.25], [s.x, s.y + s.d / 2 + (k - 1) * 0.35, DESK + 0.8]], r: 0.15, color: CABLE[k] })),
        slab([s.x, s.y, s.w, s.d], DESK, top, o.color, 0.06),
        ...[s.x - s.ear, s.x + s.w].map((x) => slab([x, s.y, s.ear, s.d], ears, ears + 0.95, o.color)),
        ...[s.x - s.ear / 2, s.x + s.w + s.ear / 2].map((x): Solid => ({ cyl: [0.42, 0.03], at: [x, s.y + s.d / 2, ears + 0.96], color: '#0c0c0e' })),
        { cyl: [s.d * 0.47, 1.6], at: [s.shaft[0], s.shaft[1], top + 0.8], color: o.color },
        { cyl: [s.d * 0.2, 1.1], at: [s.shaft[0], s.shaft[1], top + 2], color: p.model === 'SG90' ? '#f4f5f6' : GOLD },
        { prism: horn(s, angleOf(v)), z: [top + 2.1, top + 2.7], color: '#f4f5f6' },
        { cyl: [0.25, 0.1], at: [s.shaft[0], s.shaft[1], top + 2.72], color: '#5c6067' },
        { decal: String(p.model), size: [s.w * 0.45, 0.9], at: [s.x + s.w * 0.27, s.y + s.d / 2, top + 0.02], color: INK },
      ];
    },
  },
} satisfies PartDef as PartDef);

/** The lowest supply a part of this file works from (V), for the messages. */
export function lowestSupply(type: string, p: Params): number | undefined {
  return ({ servo: 4, hcsr04: echoWorks(p), pir: pirWorks(p), dht: 3, dht_module: 3, ds18b20: 2.8, bmp280: 1.8, bme280: 1.8 } as Record<string, number>)[type];
}
