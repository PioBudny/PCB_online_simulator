import { tr } from '../i18n';
import { METAL, type Params, type PartDef, type SimElement, type Solid, type View } from './types';
import { chipIcon } from './dip';
import { NUCLEO_IO } from '../mcu';
import { CHIP, GOLD, MAX_PROGRAM, NUCLEO_EXAMPLES, body2d, body3d, on, print, type Body } from './mcu';
import { PAINT, circle, paintLayers, strokes, svgLayers, type Layer } from './pcb';
import { NUCLEO_PCB } from './pcb-nucleo';
import { NUCLEO_TRACKS } from './pcb-nucleo-tracks';

// The NUCLEO-G0B1RE: ST's board with an STM32G0B1RE (Cortex-M0+) and a built-in ST-LINK. Too wide for a breadboard,
// it lies on the desk behind it, and jumper wires go from its Arduino sockets to the holes. MicroPython runs in the
// emulator of ../stm32.ts. Part units: pitches from the board's bottom left corner, y down (the board is at y < 0).

/** Pins of the engine element, in the order of `sim`: all I/O pins, then the supply. */
export const NUCLEO_PINS = [...NUCLEO_IO, '3v3', 'gnd'];

/** The headers from ST's user manual (UM2324): pin id, label, STM32 pin or what it is. */
type Row = [id: string, tag: string, what: string][];
const ANALOG: Row = [['a0', 'A0', 'pa0'], ['a1', 'A1', 'pa1'], ['a2', 'A2', 'pa4'], ['a3', 'A3', 'pb1'], ['a4', 'A4', 'pb11'], ['a5', 'A5', 'pb12']];
const POWER: Row = [['nc', 'NC', 'not connected'], ['ioref', 'IOREF', '3.3 V'], ['nrst', 'NRST', 'low resets the board'], ['3v3', '3V3', '3.3 V out (up to 500 mA)'], ['5v', '5V', '5 V out from USB (up to 500 mA)'], ['gnd', 'GND', 'ground (−)'], ['gnd2', 'GND', 'ground (−)'], ['vin', 'VIN', '7–12 V in (not needed on USB power)']];
const HIGH: Row = [['d15', 'D15', 'pb8'], ['d14', 'D14', 'pb9'], ['avdd', 'AVDD', 'reference for analog inputs (3.3 V)'], ['gnd3', 'GND', 'ground (−)'], ['d13', 'D13', 'pa5'], ['d12', 'D12', 'pa6'], ['d11', 'D11', 'pa7'], ['d10', 'D10', 'pb0'], ['d9', 'D9', 'pc7'], ['d8', 'D8', 'pa9']];
const LOW: Row = [['d7', 'D7', 'pa8'], ['d6', 'D6', 'pb14'], ['d5', 'D5', 'pb4'], ['d4', 'D4', 'pb5'], ['d3', 'D3', 'pb3'], ['d2', 'D2', 'pa10'], ['d1', 'D1', 'pc4'], ['d0', 'D0', 'pc5']];
/** The ST morpho headers, both columns from the top: STM32 pins, supply pins, or pins the board uses itself ('-…'). */
const CN7 = [
  'pc10 pc12 vdd -pa14 pd0 pd3 -pa13 pd4 pa15 gnd pb7 pc13 -pc14 -pc15 -pf0 -pf1 -vbat pc2 pc3',
  'pc11 pd2 -e5v gnd pd1 ioref nrst 3v3 5v gnd gnd vin pd5 pa0 pa1 pa4 pb1 pb11 pb12',
];
const CN10 = [
  'pc9 pb8 pb9 avdd gnd pa5 pa6 pa7 pb0 pc7 pa9 pa8 pb14 pb4 pb5 pb3 pa10 pc4 pc5',
  'pc8 pc6 pa3 -usb_chg pd6 pa12 pa11 pc1 pc0 gnd pb2 pb6 pb15 pb10 pb13 agnd pa2 pd8 pd9',
];
const ROWS = [{ row: POWER, x: 4, y: -15.99 }, { row: ANALOG, x: 4, y: -7 }, { row: HIGH, x: 23, y: -19.59 }, { row: LOW, x: 23, y: -9 }];
/** Where the board's columns of male pins are (single and double rows): x, first y, how many. */
const MORPHO = [1, 2, 25, 26].map((x, k) => ({ x, y: -20, list: [...CN7, ...CN10][k].split(' ') }));

/** Height of the board's top and of the ends of its headers (it stands on the morpho headers' lower pins). */
const TOP = 0.63;
const TALL = 3.35;
const color = (id: string) => (/^a?gnd/.test(id) ? 'black' : /^(3v3|5v|vin|vdd|ioref|avdd)/.test(id) ? 'red' : 'blue');
const isIo = (what: string) => /^p[a-f]\d+$/.test(what);
const joined = (id: string) => (/^a?gnd./.test(id) || id === 'agnd' ? 'gnd' : /^(ioref|avdd|vdd)$/.test(id) ? '3v3' : undefined);
const arduino: PartDef['pins'] = ROWS.flatMap(({ row, x, y }) => row.map(([id, tag, what], k) => ({
  id, x, y: y + k, tag,
  name: isIo(what) ? `${tag} (${what.toUpperCase()})` : tag,
  does: isIo(what) ? `digital pin, PWM${/^a[0-3]$/.test(id) ? ', analog input' : ''}` : what,
  terminal: { at: [x, y + k, TOP + TALL] as [number, number, number], color: color(id), up: true },
  ...(joined(id) && { same: joined(id) }),
})));
/** The part's pin for each STM32 pin on the Arduino sockets. */
const PIN_OF = new Map(ROWS.flatMap(({ row }) => row.map(([id, , what]) => [isIo(what) ? what : id, id])));
const OWN: Record<string, string> = { pa14: 'debugger clock (SWCLK)', pa13: 'debugger data (SWDIO)', pc14: '32 kHz crystal', pc15: '32 kHz crystal', pf0: 'external clock', pf1: 'external clock', vbat: 'backup supply', e5v: 'external 5 V in', usb_chg: '5 V from a USB charger' };
const morpho: PartDef['pins'] = MORPHO.flatMap(({ x, y, list }, col) => list.map((key, k) => {
  const own = key[0] === '-', what = own ? key.slice(1) : key;
  const twin = own ? undefined : PIN_OF.get(what);
  // A signal that is on an Arduino socket too gets the header's name in its id; the others are named as on the chip.
  const id = twin || /gnd|vdd/.test(what) ? `${what}_${col < 2 ? 'cn7' : 'cn10'}_${2 * k + 1 + (col % 2)}` : what;
  const tag = what === 'usb_chg' ? 'CHG' : what.toUpperCase();
  const same = /gnd/.test(what) ? 'gnd' : what === 'vdd' || what === 'ioref' || what === 'avdd' ? '3v3' : twin;
  return {
    id, x, y: y + k, tag, name: twin && isIo(what) ? `${tag} (${twin.toUpperCase()})` : tag,
    does: own ? `${OWN[what]}, not simulated` : isIo(what) ? 'digital pin' : same === 'gnd' ? 'ground (−)' : same === '3v3' ? '3.3 V' : POWER.find(([p]) => p === what)?.[2] ?? '',
    terminal: { at: [x, y + k, TOP + TALL] as [number, number, number], color: color(what), up: true },
    ...(same && { same }),
  };
}));
const pins = [...arduino, ...morpho];
/** Pins of the morpho headers with a signal of their own, and the ones joined to each supply or socket pin (for the
 *  schematic symbol). */
export const NUCLEO_EXTRA = morpho.filter((p) => !p.same).map((p) => p.id)
  .sort((a, b) => a.replace(/\d+/, (n) => n.padStart(2, '0')).localeCompare(b.replace(/\d+/, (n) => n.padStart(2, '0'))));
export const NUCLEO_JOINED = [...new Set(pins.flatMap((p) => p.same ?? []))].map((to) => [to, ...pins.filter((p) => p.same === to).map((p) => p.id)]);
/** The part's pin of an engine pin ('' if it is on no header). */
const partPin = (id: string) => PIN_OF.get(id) ?? (NUCLEO_EXTRA.includes(id) ? id : '');

/* What is on the board, placed on the pads of ST's drawing (pcb-nucleo.ts); parts that ST leaves out are left out. */
const [X0, Y0, X1, Y1] = [-0.28, -32.47, 27.28, 0.01];
const [B1, B2] = [{ x: 10.25, y: -21 }, { x: 16.75, y: -21 }];
/** BOARD: the white solder mask over copper; BARE: where there is no copper under it, round the tracks (darker in 3D,
 *  where the light washes it out). */
const BOARD = '#eef3f7', BARE = '#b4c4d0', BARE_3D = '#90a5b4', INK = '#1c8fd0', PLASTIC = '#1b1b1d';
/** Its outline: the ST-LINK part, the strip between the slots, the main part. */
const SLOT = [-22.808, -22.415];
const OUTLINES: [number, number][][] = [
  [[X0 + 0.23, Y0 + 0.23], [0.5, Y0], [26.5, Y0], [X1 - 0.23, Y0 + 0.23], [X1, Y0 + 0.79], [X1, SLOT[0]], [X0, SLOT[0]], [X0, Y0 + 0.79]],
  ...([[6.02, 7.0], [14.88, 16.3], [19.58, 20.78]].map(([a, b]) => [[a, SLOT[0]], [b, SLOT[0]], [b, SLOT[1]], [a, SLOT[1]]]) as [number, number][][]),
  [[X0, SLOT[1]], [X1, SLOT[1]], [X1, -1.56], [X1 - 0.23, -1], [26.5, -0.77], [18.8, -0.77], [18.03, Y1], [5.04, Y1], [4.25, -0.77], [0.5, -0.77], [X0 + 0.23, -1], [X0, -1.56]],
];
/** Mounting holes (from the mechanical drawing, Figure 5). */
const DRILLS = [[4, -21.49], [23, -20.99], [17, -0.97]];

const R = '#1c1c1c', C = '#b59a6a';
/** Resistors and capacitors 0603: x, y; the first list lies along x, the second along y. */
const FLAT: [string, number[][]][] = [
  [R, [[4.55, -30.89], [4.55, -27.99], [4.55, -27.4], [4.55, -26.81], [4.55, -26.22], [16.2, -26.1], [9.66, -10.8], [9.66, -10.2]]],
  [C, [[16.2, -27.74], [9.05, -26.95], [9.05, -26.2], [10.65, -25.19], [7.32, -11], [7.32, -10.02]]],
];
const UPRIGHT: [string, number[][]][] = [
  [R, [[11.8, -29.08], [13.11, -29.08], [14.2, -29.08], [14.81, -29.08], [16.7, -29.08], [17.3, -29.08], [20.84, -29.08], [21.44, -29.08], [22.03, -29.08], [23.21, -29.08], [23.8, -29.08],
    [25.11, -27.32], [26.33, -27.32], [26.1, -25.82], [11.74, -23.7], [12.34, -23.7], [15.19, -23.7], [7.45, -21.59], [6.86, -20.35], [20.26, -20.4], [21.57, -20.4], [3.98, -18.01]]],
  [C, [[12.42, -29.08], [20.25, -29.08], [21.59, -25.83], [22.19, -25.83], [23.68, -25.83], [24.43, -24.27], [19.7, -24.29], [20.3, -24.29], [20.89, -24.29], [14.6, -23.7], [7.45, -20.35],
    [15.65, -15.68], [16.25, -15.68], [18.46, -15.63], [19.06, -15.63]]],
];
const FIXED: Body[] = [
  ...FLAT.flatMap(([color, at]) => at.map(([x, y]) => ({ x, y, w: 0.63, h: 0.32, tall: 0.2, color, ends: true }))),
  ...UPRIGHT.flatMap(([color, at]) => at.map(([x, y]) => ({ x, y, w: 0.32, h: 0.63, tall: 0.2, color, ends: true }))),
  ...[[6.1, -18.04], [11, -16.22]].map(([x, y]) => ({ x, y, w: 0.49, h: 0.79, tall: 0.45, color: C, ends: true })), // C17, C18
  ...[[6.62, -3.36], [6.63, -2.76]].map(([x, y]) => ({ x, y, w: 0.63, h: 0.32, tall: 0.18, color: R, ends: true })), // solder bridges fitted: SB4, SB3
  ...[-29.04, -26.16, -25.43, -24.67].map((y, k) => ({ x: k ? 18.61 : 4.93, y, w: 0.67, h: 0.49, tall: 0.4, color: CHIP })), // D1, D3, D5, D4
  { x: 15.53, y: -29.1, w: 0.49, h: 0.67, tall: 0.4, color: CHIP }, // D2
  { x: 10.4, y: -26.57, w: 0.98, h: 1.26, tall: 0.3, color: '#4c4a47' }, // X1
  { x: 8.43, y: -10.52, w: 0.59, h: 1.26, tall: 0.3, color: '#b58a5a', ends: true }, // X2
  { x: 21.81, y: -30.79, w: 1.14, h: 0.51, tall: 0.4, color: CHIP }, // T1
  { x: 18.29, y: -29.28, w: 1.14, h: 0.63, tall: 0.45, color: CHIP }, // U1
  { x: 20.33, y: -25.82, w: 0.63, h: 1.14, tall: 0.45, color: CHIP }, // U3
  { x: 24.62, y: -25.77, w: 1.14, h: 0.63, tall: 0.45, color: CHIP }, // U4
  { x: 8.38, y: -17.37, w: 2.56, h: 1.38, tall: 0.63, color: CHIP }, // U5, the 3.3 V regulator
  { x: 17.35, y: -15.63, w: 1.18, h: 1.18, tall: 0.3, color: CHIP }, // U6
  { x: 13.5, y: -26.46, w: 2.76, h: 2.76, tall: 0.55, color: CHIP }, // U2, the ST-LINK's chip
  { x: 13.5, y: -9.7, w: 3.94, h: 3.94, tall: 0.55, color: CHIP }, // U7, the STM32G0B1RE
  ...[B1, B2].map((b) => ({ ...b, w: 2.4, h: 2.4, tall: 1.35, color: '#26262a' })),
];
/** LEDs: power (LD3), the user's (LD4), the ST-LINK's (LD1, green once it is connected), USB overcurrent (LD2). */
const lamps = (v: View): Body[] => [
  { x: 20.26, y: -21.56, w: 0.32, h: 0.63, tall: 0.2, color: '#cde6d0', lamp: '#3dff6a', lit: on(v, '5v', 4) },
  { x: 21.58, y: -21.55, w: 0.32, h: 0.63, tall: 0.2, color: '#cde6d0', lamp: '#3dff6a', lit: !!v.state?.led },
  { x: 25.73, y: -27.3, w: 0.32, h: 0.63, tall: 0.2, color: '#e6d3cd', lamp: '#ff4a3d', lit: false },
  { x: 23.51, y: -30.66, w: 0.95, h: 1.1, tall: 0.4, color: '#f1f1ea', lamp: '#3dff6a', lit: on(v, '5v', 4) },
];
/** Rows of male pins that wires do not go to: ST-LINK headers and jumpers; `cap`: with a jumper on it. */
const strip = (x: number, y: number, n: number, dx = 0, dy = 1) => Array.from({ length: n }, (_, k) => ({ x: x + k * dx, y: y + k * dy }));
const POSTS = [
  ...strip(1, -30.99, 2), ...strip(26, -30.99, 2), ...strip(3, -28.99, 6), ...strip(5, -24.99, 2), ...strip(8.5, -31.49, 4), ...strip(12.75, -31.49, 2, 1, 0),
  ...strip(12.75, -16.74, 2, 1, 0), ...strip(16.5, -17.99, 4, 1, 0), ...strip(16.5, -16.99, 4, 1, 0),
];
const CAPS = [{ x: 1, y: -30.49 }, { x: 26, y: -30.49 }, { x: 8.5, y: -30.99 }, { x: 8.5, y: -28.99 }, { x: 13.25, y: -16.74, flat: true }, { x: 19.5, y: -17.49 }]
  .map((c) => ({ ...c, w: c.flat ? 1.96 : 0.96, h: c.flat ? 0.96 : 1.96 }));
/** Legs of the two LQFP chips: [x, y, w, h]. */
const LEGS = [{ x: 13.5, y: -26.46, n: 12, half: 1.38, long: 0.4 }, { x: 13.5, y: -9.7, n: 16, half: 1.97, long: 0.4 }].flatMap(({ x, y, n, half, long }) =>
  Array.from({ length: n }, (_, k) => (k - (n - 1) / 2) * 0.197).flatMap((t) => [-1, 1].flatMap((s) => [
    [x + s * (half + long / 2), y + t, long, 0.09], [x + t, y + s * (half + long / 2), 0.09, long],
  ])));

/** The gap round copper that is not joined to the ground area. */
const GAP = 0.05;
const isGround = (x: number, y: number) => NUCLEO_TRACKS.ground.some(([a, b]) => Math.hypot(a - x, b - y) < 0.02);
const PADS = NUCLEO_PCB.pads.split('M').filter(Boolean).map((s) => {
  const n = s.match(/-?\d+(\.\d+)?/g)!.map(Number), xs = n.filter((_, k) => k % 2 === 0), ys = n.filter((_, k) => k % 2);
  return { d: `M${s}`, x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
});
const holePath = ([x, y, r, square]: number[], grow = 0) => (square ? `M${x - r - grow} ${y - r - grow}h${2 * (r + grow)}v${2 * (r + grow)}h${-2 * (r + grow)}Z` : circle(x, y, r + grow));
/** The copper under the mask: a ground area with the tracks and vias cut out of it. */
const copper = (bare: string): Layer[] => [
  ...strokes(NUCLEO_TRACKS.tracks, bare, GAP),
  { d: NUCLEO_TRACKS.vias.map(([x, y]) => circle(x, y, 0.11 + GAP)).join('') + NUCLEO_PCB.holes.filter(([x, y]) => !isGround(x, y)).map((h) => holePath(h, GAP)).join(''), fill: bare },
  { d: PADS.filter((p) => !isGround(p.x, p.y)).map((p) => p.d).join(''), stroke: bare, width: 2 * GAP },
  ...strokes(NUCLEO_TRACKS.tracks, BOARD),
  { d: NUCLEO_TRACKS.vias.map(([x, y]) => circle(x, y, 0.11)).join(''), fill: BOARD },
  { d: NUCLEO_TRACKS.vias.map(([x, y]) => circle(x, y, 0.045)).join(''), fill: bare },
];
/** The printed board, bottom layer first: white solder mask over the copper, tinned pads, ST's blue print. */
const layers = (bare = BARE): Layer[] => [
  { d: OUTLINES.map((o) => 'M' + o.map((p) => p.join(' ')).join('L') + 'Z').join(''), fill: BOARD },
  ...copper(bare),
  { d: NUCLEO_PCB.pads, fill: '#c9ccd0' },
  { d: NUCLEO_PCB.holes.map((h) => holePath(h)).join(''), fill: '#c9ccd0' },
  { d: NUCLEO_PCB.fill, fill: INK, evenodd: true },
  ...NUCLEO_PCB.silk.map(([width, d]) => ({ d, stroke: INK, width })),
  { d: DRILLS.map(([x, y]) => circle(x, y, 0.63)).join(''), fill: '#5b6068' },
];
PAINT.set('nucleo', (g) => paintLayers(g, layers(BARE_3D)));
let drawn = '';
/** The board and everything on it that never changes, as SVG (made once). */
const board2d = () => (drawn ||= svgLayers(layers()) +
  `<path d="${NUCLEO_PCB.edge}" fill="none" stroke="#b9c2ca" stroke-width="0.05"/>` +
  `<path d="${LEGS.map(([x, y, w, h]) => `M${(x - w / 2).toFixed(3)} ${(y - h / 2).toFixed(3)}h${w}v${h}h${-w}Z`).join('')}" fill="#9fa3a8"/>` +
  FIXED.map(body2d).join('') +
  print(13.5, -10.2, 'STM32G0B1', 0.42, '#b9b9b9') + print(13.5, -9.5, 'RET6', 0.42, '#b9b9b9') + print(13.5, -26.4, 'STM32F103', 0.34, '#9a9a9a') +
  USB2D +
  [...arduinoStrips(), ...morphoStrips()].map((s) => `<rect x="${s.x - s.w / 2}" y="${s.y - s.h / 2}" width="${s.w}" height="${s.h}" fill="${PLASTIC}"/>`).join('') +
  arduino.map((p) => `<rect x="${p.x - 0.17}" y="${p.y - 0.17}" width="0.34" height="0.34" fill="#050505" stroke="#4a4a4d" stroke-width="0.05"/>`).join('') +
  POSTS.map((p) => `<rect x="${p.x - 0.48}" y="${p.y - 0.48}" width="0.96" height="0.96" fill="${PLASTIC}"/>`).join('') +
  [...morpho, ...POSTS].map((p) => `<rect x="${p.x - 0.13}" y="${p.y - 0.13}" width="0.26" height="0.26" fill="${GOLD}"/>`).join('') +
  CAPS.map((c) => `<rect x="${c.x - c.w / 2}" y="${c.y - c.h / 2}" width="${c.w}" height="${c.h}" rx="0.08" fill="#0e0e10" stroke="#3a3a3e" stroke-width="0.05"/>`).join(''));
const USB2D = '<rect x="16.8" y="-32.85" width="2.9" height="2.2" rx="0.1" fill="#c4c8ce" stroke="#7d8187" stroke-width="0.05"/><rect x="17.2" y="-32.85" width="2.1" height="0.2" fill="#2a2c30"/>';
const arduinoStrips = () => ROWS.map(({ row, x, y }) => ({ x, y: y + (row.length - 1) / 2, w: 0.98, h: row.length }));
const morphoStrips = () => [1.5, 25.5].map((x) => ({ x, y: -11, w: 2, h: 19 }));

export const nucleo = {
  type: 'nucleo',
  name: 'STM32 NUCLEO-G0B1RE',
  ref: 'nucleo',
  words: ['stm32', 'nucleo', 'st', 'cortex', 'arm', 'micropython', 'python', 'microcontroller', 'mikrokontroler', 'programowanie', 'mcu'],
  group: 'Microcontrollers',
  symbol: chipIcon('STM32'),
  place: 'top',
  flat: true,
  pins,
  params: {
    b1: { label: 'Button B1', hidden: true, options: [[0, 'released'], [1, 'pressed']] },
    b2: { label: 'Button B2 (reset)', hidden: true, options: [[0, 'released'], [1, 'pressed']] },
  },
  defaults: { script: NUCLEO_EXAMPLES[0].src, program: NUCLEO_EXAMPLES[0].id, b1: 0, b2: 0 },
  texts: { script: MAX_PROGRAM, program: 40, blocks: MAX_PROGRAM },
  program: 'micropython',
  // Powered from its USB port: 3.3 V from the regulator (the engine's board element) and 5 V, both up to 0.5 A. The
  // blue button B1 pulls PC13 (4.7 kΩ to 3.3 V) to ground, the black B2 the reset pin.
  sim: (p): SimElement[] => [
    { kind: 'nucleo_g0b1re', pins: NUCLEO_PINS.map(partPin), params: { script: String(p.script ?? ''), vcc: 3.3, usb_power: 1 } },
    { kind: 'bench_psu', pins: ['5v', 'gnd'], params: { voltage: 5, iLimit: 0.5 } },
    { kind: 'resistor', pins: ['pc13', '3v3'], params: { resistance: 4700 } },
    ...(+p.b1 ? [{ kind: 'resistor', pins: ['pc13', 'gnd'], params: { resistance: 100 } }] : []),
    ...(+p.b2 ? [{ kind: 'resistor', pins: ['nrst', 'gnd'], params: { resistance: 100 } }] : []),
  ],
  label: (p) => `NUCLEO-G0B1RE${p.program ? ` · ${p.program}` : ''}`,
  detail: () => 'Right-click → Program… to write its MicroPython program or build it from blocks, and to open the serial monitor.',
  controls: {
    list: () => [
      { id: 'b1', tip: tr('B1, the blue user button (PC13): low while pressed'), box: [B1.x - 1.2, B1.y - 1.2, B1.x + 1.2, B1.y + 1.2] },
      { id: 'b2', tip: tr('B2, the black reset button'), box: [B2.x - 1.2, B2.y - 1.2, B2.x + 1.2, B2.y + 1.2] },
    ],
    act: (_p, id) => ({ [id]: 1 }),
    release: (_p, id) => ({ [id]: 0 }),
    quiet: ['b1', 'b2'],
  },
  box: [X0, -32.85, X1, Y1],
  printedPins: true,
  art: {
    '2d': (p: Params, v: View) => board2d() + lamps(v).map((b) => body2d({ ...b, color: b.lit ? b.lamp! : b.color })).join('') +
      [B1, B2].map((b, k) => `<circle cx="${b.x}" cy="${b.y}" r="${+p[k ? 'b2' : 'b1'] ? 0.66 : 0.72}" fill="${k ? '#0c0c0e' : '#1e88e5'}" stroke="${k ? '#3c3c40' : '#125a9c'}" stroke-width="0.08"/>`).join(''),
    '3d': (p: Params, v: View): Solid[] => [
      ...OUTLINES.map((prism): Solid => ({ prism, z: [0, TOP], color: BOARD })),
      { decal: '', paint: 'nucleo', size: [X1 - X0, Y1 - Y0], at: [(X0 + X1) / 2, (Y0 + Y1) / 2, TOP + 0.005], color: '#fff' },
      ...FIXED.flatMap((b) => body3d(b, TOP)),
      ...lamps(v).flatMap((b) => body3d(b, TOP)),
      ...LEGS.map(([x, y, w, h]): Solid => ({ box: [w, h, 0.08], at: [x, y, TOP + 0.05], color: METAL })),
      { decal: 'STM32G0B1RET6', size: [3, 0.5], at: [13.5, -9.7, TOP + 0.56], color: '#b9b9b9' },
      { box: [2.9, 2.2, 1.0], at: [18.25, -31.75, TOP + 0.5], round: 0.12, color: METAL },
      { box: [2.2, 0.06, 0.6], at: [18.25, -32.85, TOP + 0.5], color: '#1c1d20' },
      // Buttons: a round cap, lower while pressed.
      ...[B1, B2].map((b, k): Solid => ({ cyl: [0.69, 0.5], at: [b.x, b.y, TOP + 1.35 + (+p[k ? 'b2' : 'b1'] ? 0.12 : 0.25)], axis: 'z', color: k ? '#0c0c0e' : '#1e88e5' })),
      // Arduino sockets: as high as the male pins beside them, a hole at each contact.
      ...arduinoStrips().map((s): Solid => ({ box: [s.w, s.h, TALL], at: [s.x, s.y, TOP + TALL / 2], color: PLASTIC })),
      ...arduino.map((q): Solid => ({ box: [0.34, 0.34, 0.02], at: [q.x, q.y, TOP + TALL + 0.01], color: '#000' })),
      // Morpho headers: pins through the board, plastic on both sides; the board stands on the lower ends.
      ...morphoStrips().flatMap((s): Solid[] => [
        { box: [s.w, s.h, 1], at: [s.x, s.y, TOP + 0.5], color: PLASTIC }, { box: [s.w, s.h, 1], at: [s.x, s.y, -0.5], color: PLASTIC },
      ]),
      ...morpho.map((q): Solid => ({ box: [0.25, 0.25, TOP + TALL + 3.3], at: [q.x, q.y, (TOP + TALL - 3.3) / 2], color: GOLD })),
      ...POSTS.flatMap((q): Solid[] => [{ box: [0.98, 0.98, 1], at: [q.x, q.y, TOP + 0.5], color: PLASTIC }, { box: [0.25, 0.25, 3.35], at: [q.x, q.y, TOP + 1.68], color: GOLD }]),
      ...CAPS.map((c): Solid => ({ box: [c.w, c.h, 2.4], at: [c.x, c.y, TOP + 2.25], round: 0.08, color: '#0e0e10' })),
    ],
  },
} satisfies PartDef;
