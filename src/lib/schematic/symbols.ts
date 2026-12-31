// Schematic symbols: where each part's pins are on its symbol, which way they point, and the body the wires must
// not cross. Most parts use their components-panel symbol (`PartDef.symbol`, leads ending at x = 0 and x = 4);
// parts whose pins would fall off the grid (transistors, switches, the oscilloscope) get their own drawing here.
import { NUCLEO_EXTRA, NUCLEO_JOINED } from '../parts/nucleo';
import { PART } from '../parts';
import { LIKE } from '../parts/discretes';
import type { Params } from '../parts/types';
import { tag } from '../parts/dip';
import type { Place, Power } from './types';
import { logicSymbols } from './logic';

/** A pin: grid point [x, y] and the direction its lead points out of the symbol [dx, dy]. */
export type SymPin = [x: number, y: number, dx: number, dy: number];
export type Box = [x0: number, y0: number, x1: number, y1: number];
export type Sym = {
  /** The body reaches to the pins at its left and right edges (the block of a sheet): no wire runs along them. */
  edges?: true;
  pins: Record<string, SymPin>;
  /** Body (without leads): wires stay out of it. */
  body: Box;
  /** SVG fragment, local units; stroke = currentColor, `class="fill"` for filled shapes. */
  svg: (p: Params) => string;
  /** Short text drawn upright in the middle of the symbol (meter mode, label name). */
  center?: (p: Params) => string;
  /** Pins joined inside the part (push button): the first one stands for all of them on the schematic. */
  merge?: string[][];
  /** Spots of the symbol that work like the part's controls (DIP switch levers): a click there uses control `id`. */
  controls?: { id: string; box: Box }[];
};

const two = (a: string, b: string): Record<string, SymPin> => ({ [a]: [0, 0, -1, 0], [b]: [4, 0, 1, 0] });
const npnArrow = "<path class='fill' d='M1.85 0.84L1.46 0.78L1.67 0.49Z'/>";
const pnpArrow = "<path class='fill' d='M1.4 -0.52L1.79 -0.58L1.58 -0.87Z'/>";
const bjt = "<circle cx='1.6' cy='0' r='1.25'/><path d='M0 0H1.1M1.1 -0.7V0.7M1.1 -0.3L2 -0.95V-2M1.1 0.3L2 0.95V2'/>";

/** Op-amp or comparator triangle from (x, y0) to (x, y1), apex at x1, with + and − marks at the inputs (heights). */
const amp = (x: number, y0: number, y1: number, x1: number, plus: number, minus: number) =>
  `<path d='M${x} ${y0}V${y1}L${x1} ${(y0 + y1) / 2}Z'/><path d='M${x + 0.2} ${plus}H${x + 0.6}M${x + 0.4} ${plus - 0.2}V${plus + 0.2}M${x + 0.2} ${minus}H${x + 0.6}' style='stroke-width:0.08'/>`;
/** A chip drawn as a box: pins [id, x, y, name] on its edges (leads drawn from the pin to the box), names inside. */
function chip(box: Box, list: [id: string, x: number, y: number, name: string][], title = ''): Omit<Sym, 'svg'> & { svg: Sym['svg'] } {
  const [x0, y0, x1, y1] = box;
  const pins: Record<string, SymPin> = {};
  let leads = '';
  let text = '';
  for (const [id, x, y, name] of list) {
    const [dx, dy] = x <= x0 ? [-1, 0] : x >= x1 ? [1, 0] : y <= y0 ? [0, -1] : [0, 1];
    pins[id] = [x, y, dx, dy];
    const [ex, ey] = dx ? [dx < 0 ? x0 : x1, y] : [x, dy < 0 ? y0 : y1];
    leads += `M${x} ${y}L${ex} ${ey}`;
    const num = /^\d+$/.test(id); // pin numbers beside the leads
    text += dx
      ? tag(ex - dx * 0.15, y + 0.18, name, dx < 0 ? 'start' : 'end') + (num ? tag((x + ex) / 2, y - 0.12, id, 'middle', 0.4) : '')
      : tag(x, dy < 0 ? ey + 0.75 : ey - 0.25, name, 'middle') + (num ? tag(x + 0.15, (y + ey) / 2 + 0.15, id, 'start', 0.4) : '');
  }
  const svg = `<rect x='${x0}' y='${y0}' width='${x1 - x0}' height='${y1 - y0}' rx='0.15'/><path d='${leads}'/>${text}${title && tag((x0 + x1) / 2, y0 + 1.7, title, 'middle', 0.6)}`;
  return { pins, body: box, svg: () => svg };
}
/** Push button: the bar drops onto the contacts when pressed. */
const push = (p: Params) => {
  const y = p.pressed ? -0.12 : -0.6;
  return `<path d='M0 0H1.2M2.8 0H4M1 ${y}H3M2 ${y}V-1.3M1.6 -1.3H2.4'/><circle cx='1.2' cy='0' r='0.12'/><circle cx='2.8' cy='0' r='0.12'/>`;
};

const OPTO = "<rect x='0.6' y='-1.6' width='3.8' height='3.2' rx='0.15'/><path d='M0 -1H1.3V-0.4M0 1H1.3V0.4M0.9 -0.4H1.7L1.3 0.4ZM0.9 0.4H1.7M2 -0.3L2.6 -0.3M2 0.2H2.6M3 -0.7V0.7M3 -0.3L3.7 -0.8V-1H5M3 0.3L3.7 0.8V1H5'/><path class='fill' d='M2.75 -0.3L2.5 -0.42V-0.18ZM2.75 0.2L2.5 0.08V0.32ZM3.6 0.73L3.25 0.68L3.42 0.42Z'/>";

const OWN: Record<string, Omit<Sym, 'svg'> & { svg?: Sym['svg'] }> = {
  battery: { pins: two('pos', 'neg'), body: [1.7, -1, 2.3, 1] },
  cells: { pins: two('pos', 'neg'), body: [1.2, -1, 2.8, 1] },
  resistor: { pins: two('a', 'b'), body: [1, -0.45, 3, 0.45] },
  capacitor: { pins: two('a', 'b'), body: [1.7, -1, 2.3, 1] },
  electrolytic: { pins: two('pos', 'neg'), body: [0.9, -1.15, 2.65, 1] },
  led: { pins: two('a', 'k'), body: [1.5, -1.5, 3.5, 0.7] },
  diode: { pins: two('a', 'k'), body: [1.5, -0.7, 2.5, 0.7] },
  zener: { pins: two('a', 'k'), body: [1.5, -0.9, 2.7, 0.9] },
  ldr: { pins: two('a', 'b'), body: [1, -1.5, 3, 0.45] },
  psu: {
    pins: two('pos', 'neg'), body: [0.9, -1.1, 3.1, 1.1],
    svg: () => "<circle cx='2' cy='0' r='1.1'/><path d='M0 0H0.9M3.1 0H4M1.75 -0.6V0.6M2.25 -0.3V0.3M0.35 -0.55H0.75M0.55 -0.75V-0.35'/>",
  },
  generator: { pins: two('out', 'gnd'), body: [0.9, -1.1, 3.1, 1.1] },
  multimeter: {
    pins: two('red', 'com'), body: [0.8, -1.2, 3.2, 1.2],
    svg: () => "<circle cx='2' cy='0' r='1.2'/><path d='M0 0H0.8M3.2 0H4M0.35 -0.55H0.75M0.55 -0.75V-0.35'/>",
    center: (p) => ({ A: 'A', AAC: 'A~', VAC: 'V~', R: 'Ω', CONT: 'Ω' })[String(p.mode)] ?? 'V',
  },
  potentiometer: {
    pins: { cw: [0, 0, -1, 0], w: [2, -2, 0, -1], ccw: [4, 0, 1, 0] }, body: [1, -1.4, 3, 0.45],
    svg: () => PART.potentiometer.symbol + "<path d='M2 -1.4V-2'/>",
  },
  switch: {
    pins: { com: [0, 0, -1, 0], l: [4, -1, 1, 0], r: [4, 1, 1, 0] }, body: [1.1, -1.1, 2.9, 1.1],
    svg: (p) => `<path d='M0 0H1.2M2.8 -1H4M2.8 1H4M1.2 0L2.75 ${p.position ? 0.85 : -0.85}'/><circle cx='1.2' cy='0' r='0.12'/><circle cx='2.8' cy='-1' r='0.12'/><circle cx='2.8' cy='1' r='0.12'/>`,
  },
  // Four switches one under the other, pin k on the left joined to its partner on the right while switch k is on.
  dipswitch: {
    pins: Object.fromEntries([0, 1, 2, 3].flatMap((k) => [[`a${k + 1}`, [0, 2 * k, -1, 0]], [`b${k + 1}`, [4, 2 * k, 1, 0]]])),
    body: [0.8, -1, 3.2, 7],
    controls: [0, 1, 2, 3].map((k) => ({ id: `sw${k + 1}`, box: [0.9, 2 * k - 0.9, 3.1, 2 * k + 0.5] as Box })),
    svg: (p) =>
      `<rect x='0.8' y='-1' width='2.4' height='8' rx='0.15' stroke-dasharray='0.25 0.15'/>` +
      [0, 1, 2, 3].map((k) => {
        const y = 2 * k;
        const on = !!+p[`sw${k + 1}`];
        return `<path d='M0 ${y}H1.3M2.7 ${y}H4M1.3 ${y}L2.65 ${on ? y - 0.1 : y - 0.75}'/><circle cx='1.3' cy='${y}' r='0.1'/><circle cx='2.7' cy='${y}' r='0.1'/>` + tag(2, y + 0.45, String(k + 1), 'middle', 0.35);
      }).join(''),
  },
  button: { pins: two('p1', 'p2'), body: [1, -1.3, 3, 0.2], merge: [['p1', 'p3'], ['p2', 'p4']], svg: (p) => push(p) },
  button2: { pins: two('p1', 'p2'), body: [1, -1.3, 3, 0.2], svg: (p) => push(p) },
  reed: { pins: two('a', 'b'), body: [0.8, -0.9, 3.2, 0.5] },
  thermistor: { pins: two('a', 'b'), body: [0.4, -1.4, 3.3, 1] },
  schottky: { pins: two('a', 'k'), body: [1.5, -0.7, 2.8, 0.7] },
  buzzer: { pins: two('p', 'n'), body: [0.5, -1.7, 3, 0] },
  motor: { pins: two('m1', 'm2'), body: [0.9, -1.1, 3.1, 1.1], svg: () => "<circle cx='2' cy='0' r='1.1'/><path d='M0 0H0.9M3.1 0H4'/>", center: () => 'M' },
  rgbled: {
    pins: { r: [0, -2, -1, 0], g: [0, 0, -1, 0], b: [0, 2, -1, 0], com: [4, 0, 1, 0] }, body: [1.2, -2.8, 3, 2.8],
    svg: (p) => {
      // Three LEDs, their cathodes (or anodes) joined to the common pin.
      const diode = (y: number) => (p.common === 'anode' ? `M2.2 ${y - 0.5}V${y + 0.5}L1.4 ${y}ZM1.4 ${y - 0.5}V${y + 0.5}` : `M1.4 ${y - 0.5}V${y + 0.5}L2.2 ${y}ZM2.2 ${y - 0.5}V${y + 0.5}`);
      const ys = [-2, 0, 2];
      return `<path d='${ys.map((y) => `M0 ${y}H1.4M2.2 ${y}H3${diode(y)}M2 ${y - 0.6}L2.4 ${y - 1}`).join('')}M3 -2V2M3 0H4'/>` +
        ['R', 'G', 'B'].map((c, k) => `<text x='0.2' y='${ys[k] - 0.2}'>${c}</text>`).join('');
    },
  },
  seg7: {
    pins: {
      a: [0, -3, -1, 0], b: [0, -1, -1, 0], c: [0, 1, -1, 0], d: [0, 3, -1, 0],
      e: [4, -3, 1, 0], f: [4, -1, 1, 0], g: [4, 1, 1, 0], dp: [4, 3, 1, 0], com: [2, 5, 0, 1],
    },
    body: [0.8, -4, 3.2, 4], merge: [['com', 'com2']],
    svg: () =>
      "<rect x='0.8' y='-4' width='2.4' height='8' rx='0.2'/><path d='M0 -3H0.8M0 -1H0.8M0 1H0.8M0 3H0.8M3.2 -3H4M3.2 -1H4M3.2 1H4M3.2 3H4M2 4V5" +
      "M1.6 -1.6H2.4M2.5 -1.5V-0.1M2.5 0.1V1.5M1.6 1.6H2.4M1.5 0.1V1.5M1.5 -1.5V-0.1M1.6 0H2.4'/><circle class='fill' cx='2.75' cy='1.6' r='0.08'/>",
  },
  servo: chip([0.8, -1, 6.2, 3], [['vcc', 3, -2, '+'], ['sig', 0, 1, 'PWM'], ['gnd', 3, 4, '−']], 'M'),
  ds18b20: chip([0.8, -1, 6.2, 3], [['vcc', 3, -2, 'VDD'], ['data', 0, 1, 'DQ'], ['gnd', 3, 4, 'GND']], '1-Wire'),
  dht: chip([0.8, -1, 6.2, 3], [['vcc', 3, -2, 'VCC'], ['data', 0, 1, 'DATA'], ['nc', 7, 1, 'NC'], ['gnd', 3, 4, 'GND']], 'DHT'),
  dht_module: chip([0.8, -1, 6.2, 3], [['vcc', 3, -2, 'VCC'], ['data', 0, 1, 'OUT'], ['gnd', 3, 4, 'GND']], 'DHT'),
  hcsr04: chip([0.8, -1, 6.2, 3], [['vcc', 3, -2, 'VCC'], ['trig', 0, 0, 'TRIG'], ['echo', 0, 2, 'ECHO'], ['gnd', 3, 4, 'GND']], 'SR04'),
  bmp280: chip([0.8, -1, 7.2, 3], [['vcc', 4, -2, 'VCC'], ['sda', 0, 0, 'SDA'], ['scl', 0, 2, 'SCL'], ['csb', 8, 0, 'CSB'], ['sdo', 8, 2, 'SDO'], ['gnd', 4, 4, 'GND']], 'BMP'),
  bme280: chip([0.8, -1, 7.2, 3], [['vcc', 4, -2, 'VCC'], ['sda', 0, 0, 'SDA'], ['scl', 0, 2, 'SCL'], ['csb', 8, 0, 'CSB'], ['sdo', 8, 2, 'SDO'], ['gnd', 4, 4, 'GND']], 'BME'),
  ...Object.fromEntries(['oled_ws', 'oled_gray', 'oled_rgb'].map((type) => [type, chip([0.8, -1, 6.2, 9], [
    ['vcc', 3, -2, 'VCC'], ['din', 0, 0, 'DIN'], ['clk', 0, 2, 'CLK'], ['cs', 0, 4, 'CS'], ['dc', 0, 6, 'D/C'], ['rst', 0, 8, 'RES'], ['gnd', 3, 10, 'GND'], ...(type === 'oled_ws' ? [['nc', 7, 0, 'NC'] as [string, number, number, string]] : []),
  ], 'OLED')])),
  crystal: { pins: two('a', 'b'), body: [1.3, -1.1, 2.7, 1.1], svg: () => "<path d='M0 0H1.3M1.3 -0.9V0.9M2.7 -0.9V0.9M2.7 0H4'/><rect x='1.65' y='-1.1' width='0.7' height='2.2'/>" },
  pir: chip([0.8, -1, 6.2, 3], [['vcc', 3, -2, 'VCC'], ['out', 7, 1, 'OUT'], ['gnd', 3, 4, 'GND']], 'PIR'),
  lcd: chip([0.8, -1, 7.2, 13], [
    ['vdd', 4, -2, 'VDD'], ...['d7', 'd6', 'd5', 'd4', 'e', 'rs', 'rw'].map((id, k): [string, number, number, string] => [id, 0, k, id === 'rw' ? 'R/W' : id.toUpperCase()]),
    ...[3, 2, 1, 0].map((k): [string, number, number, string] => [`d${k}`, 0, 11 - k, `D${k}`]),
    ['vo', 8, 0, 'V0'], ['a', 8, 4, 'A'], ['k', 8, 6, 'K'], ['vss', 4, 14, 'VSS'],
  ], 'LCD'),
  lcd_i2c: chip([0.8, -1, 6.2, 3], [['vcc', 3, -2, 'VCC'], ['sda', 0, 0, 'SDA'], ['scl', 0, 2, 'SCL'], ['gnd', 3, 4, 'GND']], 'LCD'),
  oled: chip([0.8, -1, 6.2, 3], [['vcc', 3, -2, 'VCC'], ['sda', 0, 0, 'SDA'], ['scl', 0, 2, 'SCL'], ['gnd', 3, 4, 'GND']], 'OLED'),
  oled32: chip([0.8, -1, 6.2, 3], [['vcc', 3, -2, 'VCC'], ['sda', 0, 0, 'SDA'], ['scl', 0, 2, 'SCL'], ['gnd', 3, 4, 'GND']], 'OLED'),
  relay: {
    pins: { a: [0, -1, -1, 0], b: [0, 1, -1, 0], com: [2, 2, 0, 1], nc: [4, -1, 1, 0], no: [4, 1, 1, 0] }, body: [0.6, -1.2, 3, 1.2],
    svg: () =>
      "<rect x='0.6' y='-0.8' width='0.8' height='1.6'/><path d='M0 -1H1V-0.8M0 1H1V0.8M2 2V1.2L2.9 -0.85M3 -1H4M3 1H4'/>" +
      "<path d='M1.4 0H2.45' stroke-dasharray='0.2 0.15'/><circle cx='2' cy='1.2' r='0.1'/><circle cx='3' cy='-1' r='0.1'/><circle cx='3' cy='1' r='0.1'/>",
  },
  transistor: { pins: { b: [0, 0, -1, 0], c: [2, -2, 0, -1], e: [2, 2, 0, 1] }, body: [0.35, -1.25, 2.85, 1.25], svg: () => bjt + npnArrow },
  pnp: { pins: { b: [0, 0, -1, 0], e: [2, -2, 0, -1], c: [2, 2, 0, 1] }, body: [0.35, -1.25, 2.85, 1.25], svg: () => bjt + pnpArrow },
  mosfet: {
    pins: { g: [0, 0, -1, 0], d: [2, -2, 0, -1], s: [2, 2, 0, 1] }, body: [0.9, -0.9, 2, 0.9],
    svg: () => "<path d='M0 0H1M1 -0.8V0.8M1.3 -0.9V-0.45M1.3 -0.2V0.2M1.3 0.45V0.9M1.3 -0.7H2V-2M1.3 0.7H2V2M1.3 0H2V0.7'/><path class='fill' d='M1.35 0L1.7 -0.18L1.7 0.18Z'/>",
  },
  // P-channel: the source on top (toward +), the arrow points out of the channel.
  pmos: {
    pins: { g: [0, 0, -1, 0], s: [2, -2, 0, -1], d: [2, 2, 0, 1] }, body: [0.9, -0.9, 2, 0.9],
    svg: () => "<path d='M0 0H1M1 -0.8V0.8M1.3 -0.9V-0.45M1.3 -0.2V0.2M1.3 0.45V0.9M1.3 -0.7H2V-2M1.3 0.7H2V2M1.3 0H2V-0.7'/><path class='fill' d='M1.95 0L1.6 -0.18L1.6 0.18Z'/>",
  },
  jfet: {
    pins: { g: [0, 0, -1, 0], d: [2, -2, 0, -1], s: [2, 2, 0, 1] }, body: [0.9, -0.9, 2, 0.9],
    svg: () => "<path d='M0 0H1.3M1.3 -0.9V0.9M1.3 -0.6H2V-2M1.3 0.6H2V2'/><path class='fill' d='M1.25 0L0.9 -0.18L0.9 0.18Z'/>",
  },
  pjfet: {
    pins: { g: [0, 0, -1, 0], s: [2, -2, 0, -1], d: [2, 2, 0, 1] }, body: [0.9, -0.9, 2, 0.9],
    svg: () => "<path d='M0 0H1.3M1.3 -0.9V0.9M1.3 -0.6H2V-2M1.3 0.6H2V2'/><path class='fill' d='M0.85 0L1.2 -0.18L1.2 0.18Z'/>",
  },
  scope: {
    pins: { ch1: [0, -1, -1, 0], ch2: [0, 1, -1, 0], gnd: [2, 2, 0, 1] }, body: [0.5, -1.6, 3.5, 1.6],
    svg: () => "<rect x='0.5' y='-1.6' width='3' height='3.2' rx='0.25'/><path d='M0 -1H0.5M0 1H0.5M2 1.6V2M0.8 0.1C1.2 -0.9 1.6 -0.9 2 0.1S2.8 1.1 3.2 0.1'/><text x='0.75' y='-0.8'>1</text><text x='0.75' y='1.3'>2</text>",
  },
  ne555: chip([0.8, -3.2, 5.2, 3.2], [
    ['4', 2, -4, 'RST'], ['8', 4, -4, 'VCC'], ['7', 0, -1, 'DIS'], ['6', 0, 1, 'THR'], ['2', 0, 2, 'TRIG'],
    ['3', 6, 0, 'OUT'], ['5', 6, 2, 'CV'], ['1', 3, 4, 'GND'],
  ], '555'),
  lm358: {
    pins: { '3': [0, -3, -1, 0], '2': [0, -1, -1, 0], '1': [5, -2, 1, 0], '5': [0, 1, -1, 0], '6': [0, 3, -1, 0], '7': [5, 2, 1, 0], '8': [2, -5, 0, -1], '4': [2, 5, 0, 1] },
    body: [1.2, -3.7, 4, 3.7],
    svg: () => amp(1.2, -3.7, -0.3, 4, -3, -1) + amp(1.2, 0.3, 3.7, 4, 1, 3) +
      "<path d='M0 -3H1.2M0 -1H1.2M0 1H1.2M0 3H1.2M4 -2H5M4 2H5M2 -5V-3.21M2 3.21V5'/>" +
      [['3', 0.5, -3], ['2', 0.5, -1], ['5', 0.5, 1], ['6', 0.5, 3], ['1', 4.5, -2], ['7', 4.5, 2]].map(([t, x, y]) => tag(+x, +y - 0.12, String(t), 'middle', 0.4)).join('') +
      tag(2.15, -4.2, '8', 'start', 0.4) + tag(2.15, 4.4, '4', 'start', 0.4),
  },
  lm311: {
    pins: { '2': [0, -1, -1, 0], '3': [0, 1, -1, 0], '7': [5, 0, 1, 0], '8': [2, -3, 0, -1], '4': [2, 3, 0, 1], '1': [3, 3, 0, 1], '5': [1, -3, 0, -1], '6': [3, -3, 0, -1] },
    body: [0.8, -1.8, 4, 1.8],
    svg: () => amp(0.8, -1.8, 1.8, 4, -1, 1) +
      "<path d='M0 -1H0.8M0 1H0.8M4 0H5M2 -3V-1.13M2 3V1.13M3 3V0.56M1 -3V-1.69M3 -3V-0.56'/>" +
      tag(0.4, -1.12, '2', 'middle', 0.4) + tag(0.4, 0.88, '3', 'middle', 0.4) + tag(4.5, -0.12, '7', 'middle', 0.4) +
      [['8', 2], ['5', 1], ['6', 3]].map(([t, x]) => tag(+x + 0.12, -2.3, String(t), 'start', 0.4)).join('') +
      tag(2.12, 2.6, '4', 'start', 0.4) + tag(3.12, 2.6, '1', 'start', 0.4),
  },
  // Single op-amp: one triangle, supplies above and below, the offset pins (1, 5) and NC (8) left unconnected.
  opamp: {
    pins: { '3': [0, -1, -1, 0], '2': [0, 1, -1, 0], '6': [5, 0, 1, 0], '7': [2, -3, 0, -1], '4': [2, 3, 0, 1], '1': [1, 3, 0, 1], '5': [3, 3, 0, 1], '8': [3, -3, 0, -1] },
    body: [0.8, -1.8, 4, 1.8],
    svg: () => amp(0.8, -1.8, 1.8, 4, -1, 1) +
      "<path d='M0 -1H0.8M0 1H0.8M4 0H5M2 -3V-1.13M2 3V1.13M1 3V1.69M3 3V0.56M3 -3V-2.4'/>" +
      tag(0.4, -1.12, '3', 'middle', 0.4) + tag(0.4, 0.88, '2', 'middle', 0.4) + tag(4.5, -0.12, '6', 'middle', 0.4) +
      tag(2.12, -2.3, '7', 'start', 0.4) + tag(3.12, -2.3, '8', 'start', 0.4) +
      [['4', 2], ['1', 1], ['5', 3]].map(([t, x]) => tag(+x + 0.12, 2.6, String(t), 'start', 0.4)).join(''),
  },
  cd4017: chip([0.8, -6, 4.2, 7], [
    ['16', 2, -7, 'VDD'], ['14', 0, -4, 'CLK'], ['13', 0, -2, 'INH'], ['15', 0, 0, 'RST'],
    ...['3', '2', '4', '7', '10', '1', '5', '6', '9', '11'].map((id, k): [string, number, number, string] => [id, 5, k - 4, `Q${k}`]),
    ['12', 5, 6, 'CO'], ['8', 2, 8, 'VSS'],
  ], '4017'),
  // Microcontroller boards: power and analog pins on the left, digital pins on the right, grounds at the bottom.
  nano: {
    ...chip([0.8, -1, 6.2, 19], [
      ['vin', 0, 0, 'VIN'], ['5v', 0, 1, '5V'], ['3v3', 0, 2, '3V3'], ['aref', 0, 3, 'AREF'], ['reset', 0, 4, 'RST'],
      ...[0, 1, 2, 3, 4, 5, 6, 7].map((k): [string, number, number, string] => [`a${k}`, 0, 6 + k, `A${k}`]),
      ...Array.from({ length: 14 }, (_, k): [string, number, number, string] => [`d${k}`, 7, k, `D${k}`]),
      ['gnd', 3, 20, 'GND'],
    ], 'NANO'),
    merge: [['gnd', 'gnd2'], ['reset', 'reset2']],
  },
  pico: {
    ...chip([0.8, -1, 6.2, 26], [
      ['vbus', 0, 0, 'VBUS'], ['vsys', 0, 1, 'VSYS'], ['3v3', 0, 2, '3V3'], ['3v3_en', 0, 3, '3V3_EN'], ['adc_vref', 0, 4, 'VREF'], ['run', 0, 5, 'RUN'],
      ['gp26', 0, 7, 'GP26'], ['gp27', 0, 8, 'GP27'], ['gp28', 0, 9, 'GP28'],
      ...Array.from({ length: 23 }, (_, k): [string, number, number, string] => [`gp${k}`, 7, k, `GP${k}`]),
      ['gnd', 3, 27, 'GND'],
    ], 'PICO'),
    merge: [['gnd', 'gnd2', 'gnd3', 'gnd4', 'gnd5', 'gnd6', 'gnd7', 'agnd']],
  },
  pico2: {
    ...chip([0.8, -1, 6.2, 26], [
      ['vbus', 0, 0, 'VBUS'], ['vsys', 0, 1, 'VSYS'], ['3v3', 0, 2, '3V3'], ['3v3_en', 0, 3, '3V3_EN'], ['adc_vref', 0, 4, 'VREF'], ['run', 0, 5, 'RUN'],
      ['gp26', 0, 7, 'GP26'], ['gp27', 0, 8, 'GP27'], ['gp28', 0, 9, 'GP28'],
      ...Array.from({ length: 23 }, (_, k): [string, number, number, string] => [`gp${k}`, 7, k, `GP${k}`]),
      ['gnd', 3, 27, 'GND'],
    ], 'PICO 2'),
    merge: [['gnd', 'gnd2', 'gnd3', 'gnd4', 'gnd5', 'gnd6', 'gnd7', 'agnd']],
  },
  // Below the Arduino pins: the ones only on the morpho headers.
  nucleo: {
    ...chip([0.8, -1, 7.2, 37], [
      ['vin', 0, 0, 'VIN'], ['5v', 0, 1, '5V'], ['3v3', 0, 2, '3V3'], ['nrst', 0, 3, 'NRST'], ['nc', 0, 4, 'NC'],
      ...[0, 1, 2, 3, 4, 5].map((k): [string, number, number, string] => [`a${k}`, 0, 6 + k, `A${k}`]),
      ...Array.from({ length: 16 }, (_, k): [string, number, number, string] => [`d${k}`, 8, k, `D${k}`]),
      ...NUCLEO_EXTRA.map((id, k): [string, number, number, string] => [id, k % 2 ? 8 : 0, 17 + (k >> 1), id.toUpperCase().replace('USB_', '')]),
      ['gnd', 4, 38, 'GND'],
    ], 'NUCLEO'),
    merge: NUCLEO_JOINED,
  },
  tinyfpga: {
    ...chip([0.8, -1, 6.2, 13], [
      ['vin', 0, 0, 'VIN'], ['3v3', 7, 0, '3V3'],
      ...Array.from({ length: 24 }, (_, k): [string, number, number, string] => [`pin_${k + 1}`, k < 12 ? 0 : 7, 1 + (k % 12), String(k + 1)]),
      ['gnd', 3, 14, 'GND'],
    ], 'FPGA'),
    merge: [['gnd', 'gnd2']],
  },
  l7805: chip([0.8, -1, 5.2, 1], [['in', 0, 0, 'IN'], ['out', 6, 0, 'OUT'], ['gnd', 3, 2, 'GND']]),
  lm337: chip([0.8, -1, 5.2, 1], [['in', 0, 0, 'IN'], ['out', 6, 0, 'OUT'], ['adj', 3, 2, 'ADJ']], '337'),
  lm317: chip([0.8, -1, 5.2, 1], [['in', 0, 0, 'IN'], ['out', 6, 0, 'OUT'], ['adj', 3, 2, 'ADJ']], '317'),
  // The voltage reference: a Zener diode with a third leg.
  tl431: { pins: { anode: [0, 0, -1, 0], cathode: [4, 0, 1, 0], ref: [2, -2, 0, -1] }, body: [1.5, -0.9, 2.7, 0.9], svg: () => "<path d='M0 0H1.5M2.5 0H4M1.5 -0.7V0.7L2.5 0ZM2.3 -0.9L2.5 -0.7V0.7L2.7 0.9M2 -2V-0.35'/>" },
  // An LED and a phototransistor in one box.
  pc817: { pins: { '1': [0, -1, -1, 0], '2': [0, 1, -1, 0], '4': [5, -1, 1, 0], '3': [5, 1, 1, 0] }, body: [0.6, -1.6, 4.4, 1.6], svg: () => OPTO },
  opto6: {
    pins: { '1': [0, -1, -1, 0], '2': [0, 1, -1, 0], '3': [1, 3, 0, 1], '5': [5, -1, 1, 0], '4': [5, 1, 1, 0], '6': [3, 3, 0, 1] }, body: [0.6, -1.6, 4.4, 1.6],
    svg: () => OPTO + "<path d='M1 3V1.6M3 3V0.7'/>",
  },
  // Logic chips: gates drawn as gates, the rest as labeled boxes.
  ...logicSymbols(chip),
  solar: { pins: two('pos', 'neg'), body: [0.4, -1.9, 3.1, 1.1] },
  photodiode: { pins: two('a', 'k'), body: [1, -2, 2.7, 0.8] },
  phototransistor: { pins: two('e', 'c'), body: [0.9, -2, 3.1, 0.9] },
  diac: { pins: two('a', 'b'), body: [1.4, -1.4, 2.6, 1.4] },
  scr: { pins: { a: [0, 0, -1, 0], k: [4, 0, 1, 0], g: [3, 2, 0, 1] }, body: [1.4, -0.8, 3.2, 1.2], svg: () => "<path d='M0 0H1.5M2.5 0H4M1.5 -0.7V0.7L2.5 0ZM2.5 -0.7V0.7M2.5 0L3 0.8V2'/>" },
  triac: { pins: { t2: [0, 0, -1, 0], t1: [4, 0, 1, 0], g: [3, 2, 0, 1] }, body: [1.4, -1.3, 3.2, 1.3], svg: () => "<path d='M0 0H1.5M2.5 0H4M1.5 -1.2V1.2M2.5 -1.2V1.2M1.5 -1.1V-0.1L2.5 -0.6ZM2.5 0.1V1.1L1.5 0.6ZM2.5 0.6L3 0.9V2'/>" },
  igbt: { pins: { g: [0, 0, -1, 0], c: [2, -2, 0, -1], e: [2, 2, 0, 1] }, body: [0.9, -1.25, 2.6, 1.25], svg: () => "<path d='M0 0H1M1 -0.8V0.8M1.3 -0.8V0.8M1.3 -0.4L2 -0.9V-2M1.3 0.4L2 0.9V2'/><path class='fill' d='M1.9 0.83L1.52 0.76L1.72 0.48Z'/>" },
  // AC on the left and right, + on top, − at the bottom.
  bridge: { pins: { '1': [0, 0, -1, 0], '2': [6, 0, 1, 0], '3': [3, 3, 0, 1], '4': [3, -3, 0, -1] }, body: [0.8, -2.2, 5.2, 2.2], svg: () => "<path d='M0 0H1M5 0H6M3 -3V-2M3 2V3M1 0L3 -2L5 0L3 2Z'/><path class='fill' d='M2.3 -1.3L1.65 -1.05L2.05 -0.65ZM3.7 -1.3L4.35 -1.05L3.95 -0.65ZM1.7 0.7L2.35 0.95L1.95 1.35ZM4.3 0.7L3.65 0.95L4.05 1.35Z' transform='translate(0 0)'/><text x='3' y='-1.1' text-anchor='middle' style='font-size:0.6px'>+</text><text x='3' y='1.5' text-anchor='middle' style='font-size:0.6px'>−</text>" },
  transformer: { pins: { p1: [0, 0, -1, 0], p2: [0, 4, -1, 0], s1: [4, 0, 1, 0], s2: [4, 4, 1, 0] }, body: [0.9, -0.3, 3.1, 4.3], svg: () => "<path d='M0 0H1.2V0.4A0.4 0.4 0 0 1 1.2 1.2A0.4 0.4 0 0 1 1.2 2A0.4 0.4 0 0 1 1.2 2.8A0.4 0.4 0 0 1 1.2 3.6V4H0M4 0H2.8V0.4A0.4 0.4 0 0 0 2.8 1.2A0.4 0.4 0 0 0 2.8 2A0.4 0.4 0 0 0 2.8 2.8A0.4 0.4 0 0 0 2.8 3.6V4H4M1.85 0.3V3.7M2.15 0.3V3.7'/><circle class='fill' cx='1' cy='0.45' r='0.1'/><circle class='fill' cx='3' cy='0.45' r='0.1'/>" },
  probe: { pins: { p: [0, 0, -1, 0] }, body: [0.9, -1.1, 3.1, 1.1], svg: () => "<circle cx='2' cy='0' r='1.1'/><path d='M0 0H0.9'/>", center: () => 'V' },
  label: {
    pins: { p: [0, 0, -1, 0] }, body: [0.6, -0.55, 4, 0.55],
    svg: () => "<path d='M0 0H0.6L1.1 -0.55H4V0.55H1.1Z'/>",
    center: (p) => String(p.name),
  },
};

// The same part in another package or pin order is drawn the same.
for (const [type, like] of Object.entries(LIKE)) OWN[type] = OWN[like];

/** Any other built-in chip: a box with its pins as on the package, and their short names. */
function labeled(type: string): Sym {
  const pins = PART[type].pins;
  const half = Math.ceil(pins.length / 2);
  const dip = pins.some((p) => p.y);
  const short = (name: string) => name.replace(/^pin \d+: /, '').replace(/ \(.*/, '');
  return chip([0.8, -1, 6.2, 2 * half - 1], pins.map((p, i) => [p.id, i < half ? 0 : 7, 2 * (i < half ? i : dip ? pins.length - 1 - i : i - half), short(p.name)]));
}

/** An imported part: a box with its pins on the left and right sides. */
function generic(type: string): Sym {
  const pins = PART[type].pins;
  const half = Math.ceil(pins.length / 2);
  const rows = Math.max(1, half);
  const out: Record<string, SymPin> = {};
  pins.forEach((p, i) => (out[p.id] = i < half ? [0, i * 2, -1, 0] : [4, (i - half) * 2, 1, 0]));
  const h = (rows - 1) * 2;
  const leads = Object.values(out).map(([x, y]) => `M${x} ${y}H${x ? 3.2 : 0.8}`).join('');
  return { pins: out, body: [0.8, -0.8, 3.2, h + 0.8], svg: () => `<rect x='0.8' y='-0.8' width='2.4' height='${h + 1.6}' rx='0.2'/><path d='${leads}'/>` };
}

const cache = new Map<string, Sym>();
/** The schematic symbol of a part type. */
export function symbolOf(type: string): Sym {
  if (type[0] === '#') return cache.get(type) ?? made(type);
  const own = PART[type]?.schematic;
  if (own) return own();
  let s = cache.get(type);
  if (!s) {
    const own = OWN[type];
    s = own ? { ...own, svg: own.svg ?? (() => PART[type].symbol) } : PART[type].pins.length === 2 ? { pins: two(PART[type].pins[0].id, PART[type].pins[1].id), body: [0.9, -1.1, 3.1, 1.1], svg: () => PART[type].symbol } : PART[type].imported ? generic(type) : labeled(type);
    cache.set(type, s);
  }
  return s;
}

/** Symbols that are no parts, by a name that says all of them: `#port:NAME`, and the block of a sheet with its ports on the left
 *  and on the right, `#sheet:name|A,B|C`. */
function made(type: string): Sym {
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), [, kind, rest] = /^#(\w+):(.*)$/s.exec(type)!;
  let s: Sym;
  if (kind === 'vcc' || kind === 'gnd') s = POWER[kind];
  else if (kind === 'port') {
    const w = 0.7 + rest.length * 0.5;
    s = { pins: { p: [0, 0, 1, 0] }, body: [-w - 0.5, -0.55, -0.6, 0.55], svg: () => `<path d='M0 0L-0.5 -0.55H${-w - 0.5}V0.55H-0.5Z'/><text x='${-w / 2 - 0.4}' y='0.28' text-anchor='middle'>${esc(rest)}</text>` };
  } else {
    const [name, l, r] = rest.split('|'), sides = [l, r].map((t) => (t ? t.split(',') : [])), long = (t: string[]) => Math.max(0, ...t.map((p) => p.length));
    const w = Math.max(6, Math.ceil(name.length * 0.55 + 1), Math.ceil((long(sides[0]) + long(sides[1])) * 0.5 + 2.5)), h = Math.max(4, 2 * Math.max(sides[0].length, sides[1].length) + 2), pins: Record<string, SymPin> = {};
    sides.forEach((t, k) => t.forEach((p, i) => (pins[p] = [k ? w : 0, 2 + 2 * i, k ? 1 : -1, 0])));
    s = { pins, edges: true, body: [0.3, 0, w - 0.3, h], svg: () => `<rect class='sheet' x='0' y='0' width='${w}' height='${h}'/><path d='M0 1H${w}'/><text x='${w / 2}' y='0.75' text-anchor='middle'>${esc(name)}</text>${Object.entries(pins).map(([p, [x, y]]) => `<path d='M${x ? w : 0} ${y - 0.3}L${x ? w - 0.4 : 0.4} ${y}L${x ? w : 0} ${y + 0.3}'/><text x='${x ? w - 0.6 : 0.6}' y='${y + 0.28}' text-anchor='${x ? 'end' : 'start'}'>${esc(p)}</text>`).join('')}` };
  }
  cache.set(type, s);
  return s;
}
/** The symbol of a power symbol or port. */
export const powerSym = (p: { kind: Power['kind']; name: string }): Sym => (p.kind === 'port' ? symbolOf(`#port:${p.name}`) : POWER[p.kind]);

const POWER: Record<'gnd' | 'vcc', Sym> = {
  gnd: { pins: { p: [0, 0, 0, -1] }, body: [-0.8, 0.7, 0.8, 1.4], svg: () => "<path d='M0 0V0.7M-0.8 0.7H0.8M-0.5 1.05H0.5M-0.2 1.4H0.2'/>" },
  vcc: { pins: { p: [0, 0, 0, 1] }, body: [-0.8, -1.7, 0.8, -0.7], svg: () => "<path d='M0 0V-0.7M-0.7 -0.7H0.7'/>" },
};

/** Pins a part shows on the schematic (merged pins appear once). */
export function schPins(type: string): string[] {
  return Object.keys(symbolOf(type).pins);
}

/** A local point of a symbol on the schematic. */
export function toWorld(at: Place, x: number, y: number) {
  if (at.flip) x = -x;
  for (let i = 0; i < ((at.rot % 4) + 4) % 4; i++) [x, y] = [-y, x];
  return { x: at.x + x, y: at.y + y };
}
/** The symbol's own point at a point of the schematic (the inverse of `toWorld`). */
export function toLocal(at: Place, wx: number, wy: number) {
  let [x, y] = [wx - at.x, wy - at.y];
  for (let i = 0; i < ((at.rot % 4) + 4) % 4; i++) [x, y] = [y, -x];
  return { x: at.flip ? -x : x, y };
}
/** A direction of a symbol on the schematic. */
export const dirWorld = (at: Place, dx: number, dy: number) => {
  const p = toWorld({ ...at, x: 0, y: 0 }, dx, dy);
  return { x: Math.round(p.x), y: Math.round(p.y) };
};

/** SVG transform that draws a symbol at its place. */
export const transformOf = (at: Place) => `translate(${at.x} ${at.y}) rotate(${(at.rot % 4) * 90})${at.flip ? ' scale(-1 1)' : ''}`;

/** CSS transform that keeps a symbol's text readable: not mirrored and not upside down. */
export const upright = (at: Place) => `${at.flip ? 'scale(-1, 1) ' : ''}${((at.rot % 4) + 4) % 4 === 2 ? 'rotate(180deg)' : ''}` || 'none';

/** A box in world coordinates. */
export function boxWorld(at: Place, b: Box): Box {
  const a = toWorld(at, b[0], b[1]);
  const c = toWorld(at, b[2], b[3]);
  return [Math.min(a.x, c.x), Math.min(a.y, c.y), Math.max(a.x, c.x), Math.max(a.y, c.y)];
}

/** Everything a symbol covers (body and pins), in world coordinates. */
export function extent(sym: Sym, at: Place): Box {
  const b = boxWorld(at, sym.body);
  for (const [x, y] of Object.values(sym.pins)) {
    const p = toWorld(at, x, y);
    b[0] = Math.min(b[0], p.x);
    b[1] = Math.min(b[1], p.y);
    b[2] = Math.max(b[2], p.x);
    b[3] = Math.max(b[3], p.y);
  }
  return b;
}
