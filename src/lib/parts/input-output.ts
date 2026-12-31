// Modules for people and signals, as parts: keypads, joystick, rotary encoder, microphone, infrared receiver, scale (HX711),
// color display, addressable LEDs, LED matrix. How they work is in ../ioparts.ts.
import type { Screen } from '../displays';
import { tr } from '../i18n';
import { AddressableLeds, ColorDisplay, EncoderModule, InfraredModule, KeypadModule, MatrixDriver, MicrophoneModule, REMOTE, ScaleModule } from '../ioparts';
import { real } from './analog';
import { MINUS, PLUS, R, boardPart, drive, row, supply } from './bus-chips';
import { DESK, MM, cables2d, cables3d, n2, rect2d, slab, socketColumn } from './desk';
import { LOW, column2d, column3d } from './display';
import { modelParam, withModels } from './models';
import { copper2d, copper3d, copperFace, once, type Copper, smd3d } from './copper';
import { BOARD_TOP, board2d, board3d, text, type Board } from './modules';
import { leg, type Param, type Params, type PartDef, type Solid, type View } from './types';

const HELD: Param = { label: 'State', options: [[0, 'released'], [1, 'pressed']] };

// ---- Keypads ----

const KEYS = ['1', '2', '3', 'A', '4', '5', '6', 'B', '7', '8', '9', 'C', '*', '0', '#', 'D'];
/** A membrane keypad with `cols` columns (77 mm high). */
function keypad(type: string, name: string, cols: number): PartDef {
  const keys = KEYS.filter((_, k) => k % 4 < cols), n = 4 + cols;
  const W = (cols === 4 ? 69.2 : 56) * MM, H = 76.9 * MM, X = 3.2, Y = -H;
  const pitch = [(cols === 4 ? 15.8 : 16.5) * MM, 15.8 * MM], size = 11.5 * MM;
  const at = (k: number): [number, number] => [X + W / 2 + ((k % cols) - (cols - 1) / 2) * pitch[0], Y + 11 * MM + Math.floor(k / cols) * pitch[1]];
  const wires = (k: number): [string, string] => [`r${Math.floor(k / cols) + 1}`, `c${(k % cols) + 1}`];
  const pins = socketColumn(-15 - Math.floor(n / 2), [
    ...[1, 2, 3, 4].map((k): [string, string, string, string] => [`r${k}`, `R${k}`, `row ${k}`, 'orange']),
    ...Array.from({ length: cols }, (_, k): [string, string, string, string] => [`c${k + 1}`, `C${k + 1}`, `column ${k + 1}`, 'yellow']),
  ]);
  const color = (key: string) => (/\d/.test(key) ? '#2f6fd0' : '#c8322c');
  const mid = pins[0].y + (n - 1) / 2;
  const GREY = ['#d9dbde', '#c4c7cb'];
  return withModels({
    type, name, ref: 'keys', group: 'Basic parts', words: ['keypad', 'klawiatura', 'matrycowa', 'przyciski', 'buttons', 'Tastatur', 'clavier', 'teclado', 'tastiera'],
    symbol: "<rect x='0.9' y='-1.2' width='2.2' height='2.4' rx='0.1'/><path d='M1.4 -0.7H1.6M1.9 -0.7H2.1M2.4 -0.7H2.6M1.4 0H1.6M1.9 0H2.1M2.4 0H2.6M1.4 0.7H1.6M1.9 0.7H2.1M2.4 0.7H2.6'/>",
    place: 'top', flat: true, printedPins: true, pins,
    models: [real(cols === 4 ? 'Membrane 4×4' : 'Membrane 3×4', 'a key joins the wire of its row with the one of its column', cols === 4 ? '69 × 77 mm, 8 pins' : '56 × 77 mm, 7 pins',
      (p) => keys.map((key, k) => ({ kind: 'resistor', pins: wires(k), params: { resistance: p.key === key ? 50 : 1e10 } })), { aka: ['matrix keypad', `${cols}x4`, `4x${cols}`], omits: ['contact bounce', 'several keys at once'] })],
    params: { model: modelParam([real(cols === 4 ? 'Membrane 4×4' : 'Membrane 3×4', '', '', undefined)]), key: { label: 'Pressed key', options: [['', 'none'], ...keys.map((k): [string, string] => [k, k])] } },
    defaults: { key: '' },
    sim: () => [],
    label: () => '',
    module: { key: () => '', make: () => new KeypadModule(pins.map((p) => p.id), (p) => (keys.includes(String(p.key)) ? wires(keys.indexOf(String(p.key))) : null)), supply: ['r1', 'r1'] },
    controls: {
      list: () => keys.map((key, k) => ({ id: key, tip: tr`Key ${key}: click and hold`, box: [at(k)[0] - size / 2, at(k)[1] - size / 2, at(k)[0] + size / 2, at(k)[1] + size / 2] })),
      act: (_, id) => ({ key: id }),
      release: () => ({ key: '' }),
      quiet: keys,
    },
    box: [-1.6, Y, X + W, 0],
    art: {
      '2d': (p) => cables2d(pins, X, mid, GREY, 0.5) + rect2d([X, Y, W, H], '#26282d', 0.5) + rect2d([X + 0.4, Y + 0.4, W - 0.8, H - 0.8], 'none', 0.4, 'style="stroke:#e9eaec"') +
        keys.map((key, k) => rect2d([at(k)[0] - size / 2, at(k)[1] - size / 2, size, size], p.key === key ? '#7fb0ff' : color(key), 0.5, 'style="stroke:#fff"') + text(at(k)[0], at(k)[1] + 0.8, 2.2, key, '#fff')).join(''),
      '3d': (p): Solid[] => [
        ...cables3d(pins, X + 0.1, mid, DESK + 0.2, GREY, 0.5),
        slab([X, Y, W, H], DESK, DESK + 0.35, '#26282d'),
        ...keys.flatMap((key, k): Solid[] => [
          slab([at(k)[0] - size / 2, at(k)[1] - size / 2, size, size], DESK + 0.35, DESK + (p.key === key ? 0.4 : 0.55), p.key === key ? '#7fb0ff' : color(key), 0.1),
          { decal: key, size: [1.7, 2.4], at: [at(k)[0], at(k)[1], DESK + (p.key === key ? 0.42 : 0.57)], color: '#ffffff' },
        ]),
      ],
    },
  } satisfies PartDef as PartDef);
}
export const keypad16 = keypad('keypad', 'Keypad, 16 keys', 4);
export const keypad12 = keypad('keypad12', 'Keypad, 12 keys', 3);

// ---- On the breadboard ----

const axis = (label: string): Param => ({ label, range: [-100, 100, 1], unit: '%', common: [0, -100, 100] });
const JOY: Board = {
  pins: row([['gnd', 'GND', MINUS], ['vcc', '+5V', PLUS], ['x', 'VRX', 'left and right: half of + in the middle'], ['y', 'VRY', 'up and down: half of + in the middle'], ['sw', 'SW', 'joined to − while the stick is pressed']]),
  area: [-3.1, -0.6, 26 * MM, 34 * MM], color: '#7a1f26', title: 'KY-023', at: [2, 12], chips: [], bodies: [[-1.2, 3.2, 6.4, 6.4]],
};
const JOY_AT: [number, number] = [2, 6.4], JOY_R = 3.1;
const stick = (p: Params): [number, number] => [JOY_AT[0] + (+p.x / 100) * 1.3, JOY_AT[1] - (+p.y / 100) * 1.3];
const half = (t: number) => Math.max(1, 10_000 * Math.min(1, Math.max(0, t)));
export const joystick = boardPart({
  type: 'joystick', name: 'Joystick', ref: 'joy', group: 'Basic parts', words: ['gałka', 'manipulator', 'analog', 'thumbstick', 'manette', 'palanca'], symbol: "<circle cx='2' cy='0' r='1.1'/><circle cx='2' cy='0' r='0.45' class='fill'/><path d='M2 -0.85V-0.6M2 0.6V0.85M1.15 0H1.4M2.6 0H2.85'/>",
  pins: JOY.pins, board: JOY,
  models: [real('KY-023', 'two potentiometers and a button under one stick', '26 × 34 mm, 5 pins', (p) => [
    R('vcc', 'x', half(0.5 - +p.x / 200)), R('x', 'gnd', half(0.5 + +p.x / 200)), R('vcc', 'y', half(0.5 - +p.y / 200)), R('y', 'gnd', half(0.5 + +p.y / 200)), R('sw', 'gnd', +p.pressed ? 0.1 : 1e10),
  ], { aka: ['PS2 joystick', 'HW-504'], values: '2 × 10 kΩ' })],
  params: { x: axis('Left and right'), y: axis('Up and down'), pressed: HELD }, defaults: { x: 0, y: 0, pressed: 0 },
  detail: (p) => `X ${p.x} %, Y ${p.y} %`,
  press: { param: 'pressed', mode: 'hold' },
  art: {
    '2d': (p) => {
      const [x, y] = stick(p);
      return board2d(JOY) + rect2d([JOY_AT[0] - 3.2, JOY_AT[1] - 3.2, 6.4, 6.4], '#2b2d31', 0.4) + `<circle cx="${JOY_AT[0]}" cy="${JOY_AT[1]}" r="${JOY_R}" fill="#1c1c1e" stroke="#000" stroke-width="0.06"/>
        <circle cx="${n2(x)}" cy="${n2(y)}" r="${+p.pressed ? 1.8 : 2}" fill="#3a3c41" stroke="#0a0a0b" stroke-width="0.12"/><circle cx="${n2(x)}" cy="${n2(y)}" r="1.2" fill="#2f3135" stroke="#4a4d53" stroke-width="0.08"/>`;
    },
    '3d': (p): Solid[] => {
      const [x, y] = stick(p), low = +p.pressed ? 0.25 : 0;
      return [
        ...board3d(JOY),
        slab([JOY_AT[0] - 3.2, JOY_AT[1] - 3.2, 6.4, 6.4], BOARD_TOP, BOARD_TOP + 3.4, '#2b2d31', 0.1),
        { lathe: [[JOY_R, 0], [2.7, 1.1], [1.6, 1.8], [0, 1.9]], at: [...JOY_AT, BOARD_TOP + 3.4], color: '#1c1c1e' },
        { lead: [[...JOY_AT, BOARD_TOP + 4], [x, y, BOARD_TOP + 6.6 - low]], r: 0.6, color: '#1c1c1e' },
        { lathe: [[1.8, 0], [2, 0.3], [1.9, 0.7], [1.3, 0.75], [0, 0.6]], at: [x, y, BOARD_TOP + 6.4 - low], color: '#3a3c41' },
      ];
    },
  },
});

const ENC: Board = {
  pins: row([['clk', 'CLK', 'contact A: goes low first when turned to the right'], ['dt', 'DT', 'contact B'], ['sw', 'SW', 'joined to − while the knob is pressed'], ['vcc', '+', PLUS], ['gnd', 'GND', MINUS]]),
  area: [-1.75, -0.6, 19 * MM, 30 * MM], color: '#1c1c1e', title: 'KY-040', at: [2, 1.6], chips: [], bodies: [[-0.4, 4.2, 4.8, 5]],
};
const ENC_AT: [number, number] = [2, 6.7];
export const encoder = boardPart({
  type: 'encoder', name: 'Rotary encoder', ref: 'enc', group: 'Basic parts', words: ['enkoder', 'impulsator', 'pokrętło', 'obrotowy', 'knob', 'Drehgeber', 'encodeur', 'codificador'], symbol: "<circle cx='2' cy='0' r='1.1'/><path d='M2 0L2.7 -0.7M1.1 1.3A1.5 1.5 0 0 0 2.9 1.3M2.9 1.3L2.6 1.35M2.9 1.3L2.8 1'/>",
  pins: ENC.pins, board: ENC,
  models: [real('KY-040', 'a knob that turns without end, 20 clicks a turn, with a button', '19 × 30 mm, 5 pins', (p) => [
    R('vcc', 'gnd', 1e7), drive('clk', 'gnd'), drive('dt', 'gnd'), R('clk', 'vcc', 10_000), R('dt', 'vcc', 10_000), R('sw', 'gnd', +p.pressed ? 0.1 : 1e10),
  ], { aka: ['EC11', 'HW-040'], values: '10 kΩ to + on CLK and DT', omits: ['contact bounce'] })],
  params: { position: { label: 'Clicks turned', range: [-200, 200, 1], common: [0, 5, -5] }, pressed: HELD }, defaults: { position: 0, pressed: 0 },
  detail: (p) => `${p.position}`,
  press: { param: 'pressed', mode: 'hold' },
  controls: {
    list: () => [{ id: 'position', tip: tr('Turn with the mouse wheel; click to press the button'), knob: [...ENC_AT, 2.4] }],
    act: (p, _, steps) => (steps ? { position: Math.max(-200, Math.min(200, +p.position + steps)) } : null),
  },
  module: { key: () => '', make: () => new EncoderModule(), supply: ['vcc', 'gnd'] },
  maxStep: () => 5e-4,
  art: {
    '2d': (p, v) => {
      const a = ((v.state?.angle ?? +p.position * 18) * Math.PI) / 180, [x, y] = ENC_AT;
      return board2d(ENC) + rect2d([x - 2.4, y - 2.5, 4.8, 5], '#b9bdc3', 0.2) + `<circle cx="${x}" cy="${y}" r="${+p.pressed ? 2.1 : 2.3}" fill="#2b2d31" stroke="#0a0a0b" stroke-width="0.12"/><circle cx="${x}" cy="${y}" r="1.7" fill="#3a3c41"/>
        <path d="M${n2(x + 0.7 * Math.sin(a))} ${n2(y - 0.7 * Math.cos(a))}L${n2(x + 2 * Math.sin(a))} ${n2(y - 2 * Math.cos(a))}" stroke="#fff" stroke-width="0.25" stroke-linecap="round"/>`;
    },
    '3d': (p, v): Solid[] => {
      const a = ((v.state?.angle ?? +p.position * 18) * Math.PI) / 180, [x, y] = ENC_AT, z = BOARD_TOP + 2.6 - (+p.pressed ? 0.2 : 0);
      const at = (r: number, w: number): [number, number] => [x + r * Math.sin(a) + w * Math.cos(a), y - r * Math.cos(a) + w * Math.sin(a)];
      return [
        ...board3d(ENC),
        slab([x - 2.4, y - 2.5, 4.8, 5], BOARD_TOP, BOARD_TOP + 2.4, '#b9bdc3', 0.05),
        { cyl: [2.3, 5], at: [x, y, z + 2.5], color: '#2b2d31' },
        { prism: [at(0.7, -0.13), at(2, -0.13), at(2, 0.13), at(0.7, 0.13)], z: [z + 5, z + 5.05], color: '#ffffff' },
      ];
    },
  },
});

const MIC: Board = {
  pins: row([['out', 'OUT', 'half of +, and the sound on it'], ['gnd', 'GND', MINUS], ['vcc', 'VCC', 'to + (2.4–5.5 V)']]),
  area: [-1, -0.6, 4, 8.4], color: '#20569c', title: 'MAX4466', at: [1, 2.2], chips: [[0.6, 2.8, 0.8, 0.8, '#1b1b1d']], bodies: [[-0.2, 4.6, 2.4, 2.4]],
  smd: [{ k: 'R', x: -0.4, y: 2.9, v: true }, { k: 'R', x: -0.4, y: 3.7, v: true }, { k: 'C', x: 2.35, y: 2.9, v: true }, { k: 'R', x: 2.35, y: 3.7, v: true }],
};
export const microphone = boardPart({
  type: 'microphone', name: 'Microphone', ref: 'mic', group: 'Sensors', words: ['mikrofon', 'dźwięk', 'sound', 'Mikrofon', 'micro', 'micrófono', 'microfono', 'KY-037', 'audio'], symbol: "<circle cx='2' cy='0' r='0.95'/><path d='M1.05 -1V1M0 -0.5H1.2M0 0.5H1.2'/>",
  pins: MIC.pins, board: MIC,
  models: [real('MAX4466', 'microphone with an amplifier: hears the tone set here', '10 × 21 mm, 3 pins', () => [supply('vcc', 'gnd'), drive('out', 'gnd')], { aka: ['GY-MAX4466', 'electret'], values: 'gain 25–125, 20 Hz–20 kHz', omits: ['noise', 'the sound of your room'] })],
  params: { loudness: { label: 'Loudness', range: [0, 1, 0] }, frequency: { label: 'Frequency', range: [50, 4000, 0], unit: 'Hz', common: [440, 1000] } }, defaults: { loudness: 0.5, frequency: 440 },
  module: { key: () => '', make: () => new MicrophoneModule(), supply: ['vcc', 'gnd'], least: () => 2.4 },
  maxStep: (p) => 1 / (24 * +p.frequency),
  art: {
    '2d': () => board2d(MIC) + '<circle cx="1" cy="5.8" r="1.9" fill="#c3c7cc" stroke="#7d8186" stroke-width="0.08"/><circle cx="1" cy="5.8" r="1.5" fill="#17181a"/>',
    '3d': (): Solid[] => [...board3d(MIC), { cyl: [1.9, 2], at: [1, 5.8, BOARD_TOP + 1], color: '#c3c7cc' }, { cyl: [1.5, 0.05], at: [1, 5.8, BOARD_TOP + 2.02], color: '#17181a' }],
  },
});

export const infrared = withModels({
  type: 'infrared', name: 'Infrared receiver', ref: 'ir', group: 'Sensors', words: ['pilot', 'podczerwień', 'IR', 'NEC', 'VS1838', 'remote', 'Fernbedienung', 'Infrarot', 'télécommande', 'mando', 'telecomando'], symbol: "<path d='M1.2 -1V1H2A1 1 0 0 0 2 -1ZM0 -0.6H1.2M0 0H1.2M0 0.6H1.2M4 -0.9L3.3 -0.4M4 -0.1L3.3 0.4'/>",
  pins: [{ id: 'out', x: 0, y: 0, name: 'OUT', does: 'low while light of 38 kHz comes in', tag: 'OUT' }, { id: 'gnd', x: 1, y: 0, name: 'GND', does: MINUS, tag: 'GND' }, { id: 'vcc', x: 2, y: 0, name: 'VS', does: PLUS, tag: 'VS' }],
  models: [real('TSOP38238', 'receives a remote control with 38 kHz; a remote is in the part\'s window', '3 legs, 5 × 7 mm', () => [supply('vcc', 'gnd'), drive('out', 'gnd'), R('out', 'vcc', 30_000)], { aka: ['TSOP4838', 'VS1838B', 'TSOP1738', 'KY-022'], values: '2.5–5.5 V, NEC code, address 0', omits: ['other light', 'distance', 'direction'] })],
  params: { key: { label: 'Key of the remote', options: REMOTE.map(([name, code]) => [code, name]) }, pressed: { label: 'Remote', options: [[0, 'released'], [1, 'pressed']] } },
  defaults: { key: 0x0c, pressed: 0 },
  sim: () => [], label: () => '',
  detail: (p) => REMOTE.find(([, c]) => c === +p.key)?.[0] ?? '',
  press: { param: 'pressed', mode: 'hold' },
  module: { key: () => '', make: () => new InfraredModule(), supply: ['vcc', 'gnd'], least: () => 2.5 },
  box: [-0.2, -2.1, 2.2, 0.1],
  art: {
    '2d': (p) => `<rect x="-0.05" y="-0.6" width="0.1" height="0.7" fill="#b9bcc1"/><rect x="0.95" y="-0.6" width="0.1" height="0.7" fill="#b9bcc1"/><rect x="1.95" y="-0.6" width="0.1" height="0.7" fill="#b9bcc1"/>
      <rect x="-0.2" y="-2" width="2.4" height="1.6" rx="0.15" fill="#1c1d20" stroke="#000" stroke-width="0.05"/><circle cx="1" cy="-1.25" r="0.75" fill="${+p.pressed ? '#6b1f2a' : '#2b2d33'}" stroke="#0a0a0b" stroke-width="0.05"/>`,
    '3d': (p): Solid[] => [
      ...[0, 1, 2].map((x) => leg(x, 0, 1.6, [x, -0.6, 2])),
      { box: [2.2, 1.1, 2.8], at: [1, -1, 2.9], round: 0.08, color: '#1c1d20' },
      { ball: 0.95, at: [1, -0.55, 3.2], color: +p.pressed ? '#6b1f2a' : '#2b2d33' },
    ],
  },
} satisfies PartDef as PartDef);
infrared.params = { model: modelParam(infrared.models!), ...infrared.params };

// ---- Scale ----

const scalePins = socketColumn(-5, [['vcc', 'VCC', PLUS, 'red'], ['sck', 'SCK', 'clock from the board', 'yellow'], ['dt', 'DT', 'data: low when a number is ready', 'green'], ['gnd', 'GND', MINUS, 'black']]);
const HX711: Copper = { area: [-0.7, -7.6, 33 * MM, 20 * MM], color: '#1f6b3a', pins: [...scalePins, ...[0, 1, 2, 3].map((k) => ({ x: 11.5, y: -5.9 + k * 0.7, tag: ['E+', 'E−', 'A+', 'A−'][k][0] + k }))], chips: [[4, -5.2, 3.9, 1.6]],
  smd: [{ k: 'C', x: 2.8, y: -5.4, v: true }, { k: 'C', x: 2.8, y: -4, v: true }, { k: 'R', x: 8.7, y: -5.2, v: true }, { k: 'R', x: 9.4, y: -5.2, v: true }, { k: 'C', x: 8.7, y: -3.6, v: true }, { k: 'Q', x: 4.6, y: -2.6, n: ['vcc', 'base', 'avdd'] }, { k: 'R', x: 6.4, y: -2.6, n: ['base', 'avdd'] }, { k: 'C', x: 8, y: -2.6, n: ['avdd', 'gnd'] }] };
const CELL = { x: 15.5, y: -6.9, w: 75 * MM, h: 12.7 * MM }, CELL_WIRES = ['#d8322a', '#26272a', '#e9eaec', '#2e9a4a'];
const weigh = (p: Params) => (+p.weight >= 1 ? 2.2 + 3.4 * Math.sqrt(+p.weight / 5000) : 0);
export const scale = withModels({
  type: 'scale', name: 'Scale (load cell)', ref: 'scale', group: 'Sensors', words: ['HX711', 'waga', 'belka', 'tensometr', 'tensometryczna', 'weight', 'strain gauge', 'Waage', 'Wägezelle', 'balance', 'báscula', 'bilancia'], symbol: "<path d='M0.8 0.9H3.2M1.2 0.9V0.3H2.8V0.9M1.4 0.3V-0.2H2.6V0.3M1.5 -0.2L1.7 -0.9H2.3L2.5 -0.2'/>",
  place: 'top', flat: true, printedPins: true, pins: scalePins,
  models: [real('HX711 + 5 kg', 'load cell with its converter, 24 bits, 10 times a second', '75 mm beam, board 33 × 20 mm', () => [supply('vcc', 'gnd'), drive('dt', 'gnd'), R('sck', 'gnd', 1e6)], { aka: ['HX711', 'load cell', 'YZC-131'], values: '1 mV/V at 5 kg, gain 128', omits: ['noise and drift', 'channel B'] })],
  params: { weight: { label: 'Weight', range: [0, 5000, 1], unit: 'g', common: [100, 500, 1000] } }, defaults: { weight: 0 },
  sim: () => [], label: () => '',
  detail: (p) => `${p.weight} g`,
  module: { key: () => '', make: () => new ScaleModule(), supply: ['vcc', 'gnd'], least: () => 2.6 },
  box: [-1.9, -7.6, CELL.x + CELL.w, 0.3],
  art: {
    '2d': (p) => {
      const r = weigh(p), x = CELL.x + CELL.w - 3.6, y = CELL.y + CELL.h / 2;
      return rect2d(HX711.area, HX711.color) + copper2d(HX711) + rect2d([4, -5.2, 3.9, 1.6], '#1b1b1d', 0.08) + text(6, -1, 0.7, 'HX711') + column2d(scalePins) +
        CELL_WIRES.map((c, k) => `<path d="M11.8 ${n2(-5.6 + k * 0.5)}H${n2(CELL.x + 0.2)}" stroke="${c}" stroke-width="0.22"/>`).join('') +
        rect2d([CELL.x, CELL.y, CELL.w, CELL.h], '#c9cdd2') + `<circle cx="${n2(CELL.x + CELL.w / 2 - 1)}" cy="${n2(y)}" r="1.4" fill="#8f949a"/><circle cx="${n2(CELL.x + CELL.w / 2 + 1)}" cy="${n2(y)}" r="1.4" fill="#8f949a"/>` + text(CELL.x + 5, y + 0.3, 0.9, '5 kg', '#4a4e55') +
        (r ? `<circle cx="${n2(x)}" cy="${n2(y)}" r="${n2(Math.min(r, 3.5))}" fill="#b98a3a" stroke="#6e4f1c" stroke-width="0.12"/>` + text(x, y + 0.35, 1, `${Math.round(+p.weight)} g`, '#fff') : '');
    },
    '3d': (p): Solid[] => {
      const r = Math.min(3.5, weigh(p)), x = CELL.x + CELL.w - 3.6, y = CELL.y + CELL.h / 2, top = DESK + 1.5 + 5;
      return [
        ...column3d(scalePins),
        copper3d(HX711, LOW - 0.6, LOW), ...smd3d(HX711, LOW), slab([4, -5.2, 3.9, 1.6], LOW, LOW + 0.5, '#1b1b1d'),
        { decal: 'HX711', size: [3, 0.8], at: [6, -1.3, LOW + 0.02], color: '#f2f2ee' },
        ...CELL_WIRES.map((color, k): Solid => ({ lead: [[11.8, -5.6 + k * 0.5, LOW], [13.6, -5.6 + k * 0.4, DESK + 0.4], [CELL.x + 0.1, -5 + k * 0.3, DESK + 3]], r: 0.11, color })),
        slab([CELL.x, CELL.y, 4, CELL.h], DESK, DESK + 1.5, '#5c6067'),
        slab([CELL.x, CELL.y, CELL.w, CELL.h], DESK + 1.5, top, '#c9cdd2', 0.05),
        ...[-1, 1].map((k): Solid => ({ cyl: [1.4, CELL.h + 0.04], at: [CELL.x + CELL.w / 2 + k, y, DESK + 4], axis: 'y', color: '#5c6067' })),
        ...(r ? [{ cyl: [r, r * 1.3], at: [x, y, top + r * 0.65], color: '#b98a3a' }, { cyl: [r * 0.35, 0.8], at: [x, y, top + r * 1.3 + 0.4], color: '#b98a3a' }] as Solid[] : []),
      ];
    },
  },
} satisfies PartDef as PartDef);
scale.params = { model: modelParam(scale.models!), ...scale.params };

// ---- Displays ----

/** A 24-bit BMP picture (rows from the bottom up) as a data address. */
const bitmaps = new WeakMap<Uint8Array, string>();
function bitmap(rgb: Uint8Array, w: number, h: number): string {
  let url = bitmaps.get(rgb);
  if (url) return url;
  const line = (w * 3 + 3) & ~3, b = new Uint8Array(54 + line * h), d = new DataView(b.buffer);
  b.set([0x42, 0x4d]), d.setUint32(2, b.length, true), d.setUint32(10, 54, true), d.setUint32(14, 40, true), d.setInt32(18, w, true), d.setInt32(22, h, true), d.setUint16(26, 1, true), d.setUint16(28, 24, true);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) b[54 + (h - 1 - y) * line + 3 * x + c] = rgb[(y * w + x) * 3 + 2 - c];
  let s = '';
  for (let k = 0; k < b.length; k += 8192) s += String.fromCharCode(...b.subarray(k, k + 8192));
  bitmaps.set(rgb, (url = `data:image/bmp;base64,${btoa(s)}`));
  return url;
}
const TFT: Board = {
  pins: row([['led', 'LED', 'light behind the glass: to 3.3 V'], ['sck', 'SCK', 'SPI clock'], ['sda', 'SDA', 'SPI data from the board (MOSI)'], ['dc', 'A0', 'low: a command, high: data (also called DC)'], ['rst', 'RES', 'a low pulse starts the display again'], ['cs', 'CS', 'chip select: low while the board talks to it'], ['gnd', 'GND', MINUS], ['vcc', 'VCC', PLUS]]),
  area: [-3.3, -0.7, 14.2, 22.8], color: '#a3262c', title: '1.8″ 128×160', at: [3.5, 20.9], chips: [[-2.3, 2.2, 12.2, 17.6, '#e3e5e8', 0.7]],
};
// 28 × 35 mm of dots.
const GLASS_AT: [number, number, number, number] = [-2, 3, 28 * MM, 35 * MM];
type Tft = Extract<Screen, { kind: 'tft' }>;
export const tftOf = (v: View) => (v.screen?.kind === 'tft' ? v.screen : undefined);
export const tftSvg = (s: Tft | undefined, [x, y, w, h]: number[]) => {
  const light = Math.round((s?.light ?? 0) * 20) / 20;
  return `<rect x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" fill="${light && !s!.on ? '#e8ebf0' : '#0b0c0e'}"/>` +
    (s?.on ? `<image href="${bitmap(s.rgb, s.w, s.h)}" x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" preserveAspectRatio="none" style="image-rendering:pixelated" opacity="${n2(0.08 + 0.92 * light)}"/>` : '');
};
/** The screen of a color display as the face of its glass at height `z`. */
export function tftFace(s: Tft | undefined, [x, y, w, h]: number[], z: number, [cols, rows]: [number, number] = [128, 160]): Solid {
  const light = Math.round((s?.light ?? 0) * 20) / 20;
  return { decal: '', size: [w, h], at: [x + w / 2, y + h / 2, z], color: '#fff', glow: light, picture: {
    id: `${s?.id}|${s?.on}|${light}`, px: [cols, rows],
    draw(g) {
      const white = !s?.on && light ? 235 : 10, img = g.createImageData(cols, rows);
      for (let k = 0; k < cols * rows; k++) {
        for (let c = 0; c < 3; c++) img.data[4 * k + c] = s?.on ? s.rgb[3 * k + c] : white;
        img.data[4 * k + 3] = 255;
      }
      g.putImageData(img, 0, 0);
    },
  } };
}
export const tft = boardPart({
  type: 'tft', name: 'Color display (TFT)', ref: 'tft', group: 'Outputs', words: ['ST7735', 'wyświetlacz', 'kolorowy', 'ekran', 'SPI', 'LCD', 'Farbdisplay', 'écran', 'pantalla', 'schermo', 'color'], symbol: "<rect x='1' y='-1.25' width='2' height='2.5' rx='0.12'/><rect x='1.2' y='-1' width='1.6' height='1.8'/><path d='M1.3 0.6L1.8 -0.1L2.1 0.3L2.4 -0.2L2.7 0.6'/>",
  pins: TFT.pins, board: TFT,
  models: [real('ST7735', '1.8″ color display, 128 × 160 dots, on SPI', '58 × 36 mm, 8 pins', () => [supply('vcc', 'gnd'), R('led', 'gnd', 220), ...['sck', 'sda', 'dc'].map((q) => R(q, 'gnd', 1e6)), R('rst', 'vcc', 1e5), R('cs', 'vcc', 1e5)], { aka: ['ST7735S', 'ST7735R', '1.8 TFT'], values: '3.3–5 V, black tab', omits: ['reading the display', 'scrolling', 'the card slot on the back'] })],
  module: { key: () => '', make: () => new ColorDisplay(), supply: ['vcc', 'gnd'], least: () => 2.8 },
  panel: (_, v) => tftSvg(tftOf(v), [22, 0, 56, 70]),
  art: {
    '2d': (_, v) => board2d(TFT) + tftSvg(tftOf(v), GLASS_AT),
    '3d': (_, v): Solid[] => [...board3d(TFT), tftFace(tftOf(v), GLASS_AT, BOARD_TOP + 0.73)],
  },
});

/** The color of an LED as the eye sees it: even weak light is well seen. */
const seen = (v: number) => Math.round(255 * Math.pow(v / 255, 0.45));
const lit = (rgb: Uint8Array | undefined, k: number, off: string): [string, number] => {
  const c = rgb ? [...rgb.subarray(3 * k, 3 * k + 3)] : [0, 0, 0], top = Math.max(0, ...c);
  return top ? [`rgb(${c.map(seen).join(',')})`, 0.3 + (0.7 * seen(top)) / 255] : [off, 0];
};
const ledsOf = (v: View) => (v.screen?.kind === 'leds' ? v.screen : undefined);
const stripPins = socketColumn(-4, [['vcc', '5V', 'to +5 V', 'red'], ['gnd', 'GND', MINUS, 'black'], ['din', 'DIN', 'data from the board, or from DOUT of the LEDs before', 'green'], ['dout', 'DOUT', 'data for the next LEDs', 'blue']]);
/** Shapes with addressable LEDs: the board (mm) and the middle of each LED on it. */
const SHAPES: Record<string, { n: number; size: [number, number]; at(k: number): [number, number]; ring?: number }> = {
  'WS2812B ×8': { n: 8, size: [51, 10.2], at: (k) => [3.3 + k * 6.35, 5.1] },
  'WS2812B ring ×16': { n: 16, size: [44.5, 44.5], at: (k) => [22.25 + 19 * Math.sin((k * Math.PI) / 8), 22.25 - 19 * Math.cos((k * Math.PI) / 8)], ring: 15.8 },
  'WS2812B 8×8': { n: 64, size: [65, 65], at: (k) => [4.15 + (k % 8) * 8.1, 4.15 + (k >> 3) * 8.1] },
};
const shapeOf = (p: Params) => SHAPES[String(p.model)] ?? SHAPES['WS2812B ×8'];
const STRIP_X = 3.4;
const STRIP_WIRES = ['#d8322a', '#26272a', '#2e9a4a', '#2f6fd0'];
const stripY = (p: Params) => -0.5 - shapeOf(p).size[1] * MM;
const stripAt = (p: Params, k: number): [number, number] => shapeOf(p).at(k).map((q, i) => q * MM + [STRIP_X, stripY(p)][i]) as [number, number];
/** Its copper: + along each row (round the ring), the data from each LED to the next, ground all round. */
const ledsCopper = once((model: string) => {
  const p = { model }, s = shapeOf(p), [w, h] = s.size.map((q) => q * MM), y = stripY(p), tracks: number[][] = [];
  const line = (width: number, ...pts: [number, number][]) => pts.slice(1).forEach((q, k) => tracks.push([...pts[k], ...q, width].map(n2)));
  const at = (k: number) => stripAt(p, k), DATA = 0.13, PLUS_W = 0.3;
  const mid: [number, number] = [STRIP_X + w / 2, y + h / 2];
  if (s.ring) {
    const on = (r: number, a: number): [number, number] => [mid[0] + r * Math.sin(a), mid[1] - r * Math.cos(a)], r0 = s.ring * MM + 0.4;
    for (let k = 0; k < 64; k++) line(PLUS_W, on(r0, (k * Math.PI) / 32), on(r0, ((k + 1) * Math.PI) / 32));
    for (let k = 0; k < s.n; k++) {
      line(PLUS_W, on(r0, (2 * k * Math.PI) / s.n), at(k));
      if (k + 1 < s.n) line(DATA, at(k), at(k + 1));
    }
  } else {
    const n = s.n > 8 ? 8 : s.n, x0 = at(0)[0], x1 = at(n - 1)[0];
    for (let k = 0; k < s.n; k++) {
      const [x, yy] = at(k), last = k % n === n - 1;
      line(PLUS_W, [x - 1, yy - 0.6], [x - 1, yy - 1.45]);
      if (!last) line(DATA, [x + 1, yy + 0.6], [at(k + 1)[0] - 1, yy + 0.6]);
      if (last) line(PLUS_W, [x0 - 1, yy - 1.45], [x1 + (s.n > n ? 1.4 : -1), yy - 1.45], ...(k + 1 < s.n ? [[x1 + 1.4, at(k + 1)[1] - 1.45] as [number, number]] : []));
      if (last && k + 1 < s.n) line(DATA, [x + 1, yy + 0.6], [x + 1.12, yy + 0.72], [x + 1.12, yy + 1.1], [x + 0.97, yy + 1.25], [x0 - 1.15, yy + 1.25], [x0 - 1.35, yy + 1.45], [x0 - 1.35, at(k + 1)[1] + 0.35], [x0 - 1, at(k + 1)[1] + 0.6]);
    }
  }
  const pads = s.ring ? [] : Array.from({ length: s.n }, (_, k) => k).flatMap((k) => ([[-1, -0.6, 'vcc'], [-1, 0.6, 'in'], [1, 0.6, 'out'], [1, -0.6, 'gnd']] as const)
    .map(([i, j, net]) => ({ x: n2(at(k)[0] + i), y: n2(at(k)[1] + j), w: 0.36, h: 0.36, net })));
  return { area: [STRIP_X, y, w, h], color: '#17181a', pins: [], pads, tracks, ...(s.ring && { ring: [...mid, s.ring * MM, w / 2] as [number, number, number, number] }) };
});
const ledCopper = (p: Params) => ledsCopper(String(p.model));
export const neopixel = withModels({
  type: 'neopixel', name: 'Addressable LEDs', ref: 'leds', group: 'Outputs', words: ['WS2812', 'NeoPixel', 'SK6812', 'RGB', 'diody', 'adresowalne', 'taśma', 'pasek', 'strip', 'ring', 'matrix', 'LED-Streifen', 'ruban', 'tira', 'striscia'], symbol: "<rect x='0.3' y='-0.6' width='3.4' height='1.2' rx='0.1'/><circle cx='0.95' cy='0' r='0.35'/><circle cx='2' cy='0' r='0.35' class='fill'/><circle cx='3.05' cy='0' r='0.35'/>",
  place: 'top', flat: true, printedPins: true, pins: stripPins,
  models: Object.entries(SHAPES).map(([id, s]) => real(id, `${s.n} color LEDs on one wire: each has its own color`, `${s.size.map(Math.round).join(' × ')} mm, 4 pins`, () => [supply('vcc', 'gnd'), R('din', 'gnd', 1e6), R('dout', 'gnd', 1e6)], { aka: ['WS2812B', 'NeoPixel', 'SK6812'], values: `5 V, up to ${n2(s.n * 0.037)} A`, omits: ['the order of the bits on the pin is read exactly, short dips of the supply are not'] })),
  params: {}, defaults: {},
  sim: () => [], label: () => '',
  module: { key: (p) => String(p.model), make: (p) => new AddressableLeds(shapeOf(p).n), supply: ['vcc', 'gnd'], least: () => 3 },
  box: (p) => { const s = shapeOf(p), y = stripY(p); return [-2.1, y, STRIP_X + s.size[0] * MM, -0.5]; },
  art: {
    '2d': (p, v) => {
      const s = shapeOf(p), y = stripY(p), [w, h] = s.size.map((q) => q * MM), leds = ledsOf(v), mid = y + h / 2;
      return cables2d(stripPins, STRIP_X + 0.2, s.ring ? mid : -2.5, STRIP_WIRES) +
        (s.ring ? `<circle cx="${n2(STRIP_X + w / 2)}" cy="${n2(mid)}" r="${n2((w / 2 + s.ring * MM) / 2)}" fill="none" stroke="#17181a" stroke-width="${n2(w / 2 - s.ring * MM)}"/>` : rect2d([STRIP_X, y, w, h], '#17181a')) + copper2d(ledCopper(p)) +
        Array.from({ length: s.n }, (_, k) => {
          const [x, yy] = stripAt(p, k), [c, g] = lit(leds?.rgb, k, '#d9dbdd');
          return `<rect x="${n2(x - 0.98)}" y="${n2(yy - 0.98)}" width="1.96" height="1.96" rx="0.1" fill="#eceef0"/><circle cx="${n2(x)}" cy="${n2(yy)}" r="0.8" fill="${c}"/>${g ? `<circle cx="${n2(x)}" cy="${n2(yy)}" r="1.3" fill="${c}" opacity="${n2(g * 0.4)}"/>` : ''}`;
        }).join('');
    },
    '3d': (p, v): Solid[] => {
      const s = shapeOf(p), y = stripY(p), [w, h] = s.size.map((q) => q * MM), leds = ledsOf(v), top = DESK + 0.65, mid = y + h / 2;
      const ring = s.ring ? Array.from({ length: 32 }, (_, k): Solid => {
        const a = (k * Math.PI) / 16, b = ((k + 1) * Math.PI) / 16, at = (r: number, t: number): [number, number] => [STRIP_X + w / 2 + r * Math.sin(t), mid - r * Math.cos(t)];
        return { prism: [at(s.ring! * MM, a), at(w / 2, a), at(w / 2, b), at(s.ring! * MM, b)], z: [DESK, top], color: '#17181a' };
      }) : [copper3d(ledCopper(p), DESK, top)];
      return [
        ...cables3d(stripPins, STRIP_X + 0.3, s.ring ? mid : -2.5, top, STRIP_WIRES), ...ring, ...(s.ring ? [copperFace(ledCopper(p), top + 0.005)] : []),
        ...Array.from({ length: s.n }, (_, k): Solid[] => {
          const [x, yy] = stripAt(p, k), [color, glow] = lit(leds?.rgb, k, '#d9dbdd');
          return [slab([x - 0.98, yy - 0.98, 1.96, 1.96], top, top + 0.6, '#eceef0'), { cyl: [0.8, 0.05], at: [x, yy, top + 0.62], color, glow, lamp: true }];
        }).flat(),
      ];
    },
  },
} satisfies PartDef as PartDef);
neopixel.params = { model: modelParam(neopixel.models!) };

const matrixPins = socketColumn(-8.5, [['vcc', 'VCC', 'to +5 V', 'red'], ['gnd', 'GND', MINUS, 'black'], ['din', 'DIN', 'SPI data from the board', 'green'], ['cs', 'CS', 'chip select: low while the board talks to it; when it goes high, the LEDs change', 'blue'], ['clk', 'CLK', 'SPI clock', 'yellow']]);
const INKS: Record<string, [number, number, number]> = { red: [255, 30, 20], green: [40, 255, 60], blue: [50, 90, 255] };
const blocks = (p: Params) => (p.model === 'MAX7219 8×8' ? 1 : 4);
const SIDE = 32 * MM, MAT_X = 1.2, MAT_Y = -6.5 - SIDE / 2;
export const matrix = withModels({
  type: 'matrix', name: 'LED matrix', ref: 'matrix', group: 'Outputs', words: ['MAX7219', '8x8', 'matryca', 'dot matrix', 'SPI', 'Punktmatrix', 'matrice', 'matriz'], symbol: "<rect x='0.9' y='-1.1' width='2.2' height='2.2' rx='0.1'/><path d='M1.4 -0.6H1.5M2 -0.6H2.1M2.6 -0.6H2.7M1.4 0H1.5M2 0H2.1M2.6 0H2.7M1.4 0.6H1.5M2 0.6H2.1M2.6 0.6H2.7'/>",
  place: 'top', flat: true, printedPins: true, pins: matrixPins,
  models: [['MAX7219 8×8', 1], ['MAX7219 32×8', 4]].map(([id, n]) => real(String(id), `${+n * 64} LEDs with a driver chip on SPI`, `${32 * +n} × 32 mm, 5 pins`, () => [supply('vcc', 'gnd'), R('din', 'gnd', 1e6), R('clk', 'gnd', 1e6), R('cs', 'vcc', 1e5)], { aka: ['MAX7219', 'FC-16', '1088AS'], values: '5 V, 16 levels of brightness', omits: ['the output for more modules (DOUT)', 'digits (decode mode)'] })),
  params: { color: { label: 'Color', options: [['red', 'red'], ['green', 'green'], ['blue', 'blue']] } }, defaults: { color: 'red' },
  sim: () => [], label: () => '',
  module: { key: (p) => `${p.model} ${p.color}`, make: (p) => new MatrixDriver(blocks(p), INKS[String(p.color)] ?? INKS.red), supply: ['vcc', 'gnd'], least: () => 3 },
  box: (p) => [-1.9, MAT_Y, MAT_X + SIDE * blocks(p), MAT_Y + SIDE],
  art: {
    '2d': (p, v) => {
      const n = blocks(p), leds = ledsOf(v), w = 8 * n, q = SIDE / 8;
      const dots = (on: boolean) => Array.from({ length: 64 * n }, (_, k) => k).filter((k) => !!leds?.rgb.subarray(3 * k, 3 * k + 3).some(Boolean) === on)
        .map((k) => `M${n2(MAT_X + ((k % w) + 0.5) * q - 0.6)} ${n2(MAT_Y + (Math.floor(k / w) + 0.5) * q)}a0.6 0.6 0 1 0 1.2 0a0.6 0.6 0 1 0 -1.2 0`).join('');
      const c = INKS[String(p.color)] ?? INKS.red, on = leds ? leds.rgb.findIndex(Boolean) : -1, bright = on < 0 ? 0 : Math.max(...leds!.rgb.subarray(3 * Math.floor(on / 3), 3 * Math.floor(on / 3) + 3)) / 255;
      return cables2d(matrixPins, MAT_X + 0.1, -6.5, ['#d8322a', '#26272a', '#2e9a4a', '#2f6fd0', '#e8c62a']) +
        Array.from({ length: n }, (_, k) => rect2d([MAT_X + k * SIDE, MAT_Y, SIDE, SIDE], '#17181a', 0.1)).join('') +
        `<path d="${dots(false)}" fill="#cfd1d4" opacity="0.35"/>${on < 0 ? '' : `<path d="${dots(true)}" fill="rgb(${c.join(',')})" opacity="${n2(0.4 + 0.6 * bright)}"/>`}`;
    },
    '3d': (p, v): Solid[] => {
      const n = blocks(p), leds = ledsOf(v), w = 8 * n, top = DESK + 4;
      return [
        ...cables3d(matrixPins, MAT_X + 0.1, -6.5, DESK + 0.6, ['#d8322a', '#26272a', '#2e9a4a', '#2f6fd0', '#e8c62a']),
        ...Array.from({ length: n }, (_, k) => slab([MAT_X + k * SIDE + 0.03, MAT_Y, SIDE - 0.06, SIDE], DESK, top, '#17181a', 0.03)),
        { decal: '', size: [SIDE * n, SIDE], at: [MAT_X + (SIDE * n) / 2, MAT_Y + SIDE / 2, top + 0.02], color: '#fff', glow: leds?.rgb.some(Boolean) ? 1 : 0, picture: {
          id: `${n}|${leds?.id}`, px: [128 * n, 128],
          draw(g) {
            (g.fillStyle = '#17181a'), g.fillRect(0, 0, 128 * n, 128);
            for (let k = 0; k < 64 * n; k++) {
              const c = leds?.rgb.subarray(3 * k, 3 * k + 3);
              g.fillStyle = c?.some(Boolean) ? `rgb(${c.join(',')})` : '#4a4c50';
              g.beginPath(), g.arc((k % w) * 16 + 8, Math.floor(k / w) * 16 + 8, 6, 0, 7), g.fill();
            }
          },
        } },
      ];
    },
  },
} satisfies PartDef as PartDef);
matrix.params = { model: modelParam(matrix.models!), ...matrix.params };

export const INPUT_PANEL: PartDef[] = [keypad16, joystick, encoder];
export const INPUT_VARIANTS: PartDef[] = [keypad12];
export const OUTPUT_PANEL: PartDef[] = [tft, neopixel, matrix];
export const SENSOR_PANEL: PartDef[] = [microphone, infrared, scale];
