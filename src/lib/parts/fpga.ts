import { METAL, type Params, type PartDef, type SimElement, type Solid, type View } from './types';
import { chipIcon } from './dip';
import { CHIP, GOLD, MAX_PROGRAM, board3d, body2d, body3d, headers3d, on, passives, pins2d, print, rows, usb, usb2d, type Body } from './mcu';
import { TINYFPGA_COPPER } from './pcb-tinyfpga';
import { PAINT, paintPcb, pcbSvg, type Pcb, type PcbColors } from './pcb';
import { HDL_EXAMPLES } from '../hdl/examples';

// FPGA boards. The design is written in VHDL or SystemVerilog in the Program window and runs in ../fpga.ts. Parameters:
// `src` the program, `lang` its language, `pcf` the pins of its ports (a constraint file).
// The TinyFPGA BX (Lattice iCE40LP8K, 16 MHz) plugs into the breadboard across the channel, its rows 6 pitches apart
// (d and h), with the USB connector on the left. The pins, the row
// spacing and the places of the parts and the copper (pcb-tinyfpga.ts) are from the board's design files.

/** Pins of the engine elements: the header, first the bottom row, then the top one. */
export const FPGA_PINS: Record<string, string[]> = {
  tinyfpga_bx: ['gnd', ...Array.from({ length: 13 }, (_, k) => `pin_${k + 1}`), 'vin', 'gnd2', '3v3', ...Array.from({ length: 11 }, (_, k) => `pin_${24 - k}`)],
};

const bxPins = rows(FPGA_PINS.tinyfpga_bx, 14, 6, (id) => {
  const n = /^pin_(\d+)$/.exec(id)?.[1];
  if (n) return [n, 'input or output, set by the design (3.3 V)'];
  return id === '3v3' ? ['3V3', '3.3 V out (up to 100 mA)'] : id === 'vin' ? ['VIN', '5 V from USB (or 3.5–5.5 V in)'] : ['GND', 'ground (−)'];
});

const MASK = '#0d4a1c';
const COLORS: PcbColors = { mask: MASK, copper: '#17642a', pad: GOLD, drill: '#0a1a0d', silk: '#f2f2ee' };
// Where the parts are, from the board's KiCad file (github.com/tinyfpga/TinyFPGA-BX, CERN OHL 1.2).
/** Its resistors, capacitors and bead (all but the 0603 ones are 0402): [name, x, y, along x, 0603]. */
const SMALL: [string, number, number, number, number][] = [
  ['C1', 2.41, -4.89, 0, 0], ['C2', 3.83, -4.89, 0, 0], ['C3', 4.77, -4.89, 0, 0], ['C4', 3.36, -4.89, 0, 0], ['C6', 8.79, -3.24, 1, 1], ['C7', 7.82, -3.24, 1, 0],
  ['C8', 7.88, -2.09, 1, 0], ['C9', 7.76, -3.83, 1, 0], ['C10', 3.76, -1.97, 0, 0], ['C11', 6.43, -1.54, 0, 0], ['C12', 6.74, -1.54, 0, 0], ['C13', 6.44, -4.28, 0, 0],
  ['C14', 5.76, -4.17, 0, 0], ['C15', 5.18, -3.0, 1, 0], ['C16', 8.12, -2.77, 1, 0], ['C17', 1.23, -4.93, 1, 1], ['L1', 1.82, -4.08, 0, 1], ['R1', 1.94, -2.41, 1, 0],
  ['R2', 1.94, -2.8, 1, 0], ['R3', 1.94, -3.2, 1, 0], ['R4', 8.91, -3.71, 1, 0], ['R5', 6.95, -4.1, 1, 0], ['R6', 12.82, -4.34, 1, 0], ['R7', 11.48, -1.33, 0, 0],
  ['R8', 3.1, -1.85, 1, 0], ['R9', 3.1, -1.05, 1, 0], ['R10', 11.52, -4.58, 0, 0],
];
const size = (big: number) => (big ? { pad: 0.33, at: 0.3, w: 0.63, h: 0.31 } : { pad: 0.22, at: 0.18, w: 0.39, h: 0.2 });
const BX: Pcb = {
  outline: [-0.5, -6.5, 13.5, 0.5, 0.05], ...TINYFPGA_COPPER,
  pads: SMALL.flatMap(([, x, y, along, big]) => {
    const s = size(big);
    return [-s.at, s.at].map((d): Pcb['pads'][number] => (along ? [x + d, y, s.pad, s.h * 1.2, 0, 0] : [x, y + d, s.h * 1.2, s.pad, 0, 0]));
  }),
  holes: bxPins.map((p) => [p.x, p.y, 0.34, 0.2, 0]),
  silk: [],
  texts: [
    ...bxPins.map((p): Pcb['texts'][number] => [p.tag!, p.x, p.y ? -5.32 : -0.45, 0.32, 0, 'middle']),
    ['TinyFPGA BX', 8.9, -1.05, 0.32, 0, 'middle'], ['RST', 12.57, -1.75, 0.24, 0, 'middle'], ['PWR', 1.58, -1.85, 0.2, 0, 'middle'], ['LED', 1.58, -1.05, 0.2, 0, 'middle'],
  ],
  parts: SMALL.map(([ref, x, y, along, big]): Pcb['parts'][number] => {
    const { w, h } = size(big), [a, b] = along ? [w / 2, h / 2] : [h / 2, w / 2];
    return [ref.replace('L', 'C9'), // the bead looks like a capacitor; its number is one no other part has
      x - a, y - b, x + a, y + b];
  }),
};
PAINT.set('tinyfpga_bx', (g) => paintPcb(g, BX, COLORS));

/** The LED on pin LED ("Boot" on the real board) and the power LED: 0603, along x. */
const LED = { x: 2.2, y: -1.05 };
const PWR = { x: 2.2, y: -1.85 };
const RESET = { x: 12.57, y: -3.0 };
const FPGA = { x: 6.42, y: -3.0 };
const FLASH = { x: 10.42, y: -3.0 };
const lit = (v: View) => Math.min(1, Math.sqrt(Math.max(0, v.state?.led ?? 0)));
const BODIES: Body[] = [
  { ...FPGA, w: 1.58, h: 1.58, tall: 0.39, color: CHIP }, // iCE40LP8K, 4 × 4 mm
  { ...FLASH, w: 1.93, h: 1.54, tall: 0.6, color: CHIP }, // flash with the design
  ...[-0.75, -0.25, 0.25, 0.75].flatMap((d) => [-1, 1].map((k): Body => ({ x: FLASH.x + d, y: FLASH.y + k * 0.98, w: 0.17, h: 0.42, tall: 0.1, color: METAL }))),
  { x: 4.55, y: -1.78, w: 0.98, h: 1.26, tall: 0.33, color: CHIP }, // 16 MHz oscillator
  { x: 2.9, y: -3.98, w: 0.6, h: 1.1, tall: 0.4, color: CHIP }, // regulators, 3.3 V and 1.2 V
  { x: 4.3, y: -4.1, w: 0.79, h: 0.49, tall: 0.37, color: CHIP },
  { ...RESET, w: 1.26, h: 1.65, tall: 0.45, color: '#d9dadc' },
  ...passives(BX),
];
const power = (v: View): Body => ({ ...PWR, w: 0.63, h: 0.31, tall: 0.22, color: '#dfeadb', lamp: '#6dff6d', lit: on(v, '3v3', 2.5) });
const mix = (a: number[], b: number[], t: number) => `#${a.map((x, k) => Math.round(x + (b[k] - x) * t).toString(16).padStart(2, '0')).join('')}`;

export const tinyfpga = {
  type: 'tinyfpga',
  name: 'TinyFPGA BX',
  ref: 'fpga',
  words: ['fpga', 'vhdl', 'verilog', 'systemverilog', 'hdl', 'lattice', 'ice40', 'ice40lp8k', 'programowalny', 'pld', 'cpld'],
  group: 'FPGA',
  symbol: chipIcon('FPGA'),
  pins: bxPins,
  params: {},
  defaults: { src: HDL_EXAMPLES[0].sv, lang: 'sv', pcf: HDL_EXAMPLES[0].pcf, program: 'blink' },
  texts: { src: MAX_PROGRAM, lang: 4, pcf: 4000, program: 40 },
  program: 'hdl',
  // Powered from its USB port; the pins drive 3.3 V.
  sim: (p): SimElement[] => [{
    kind: 'tinyfpga_bx', pins: FPGA_PINS.tinyfpga_bx,
    params: { script: String(p.src ?? '').trim() ? JSON.stringify({ src: p.src, lang: p.lang, pcf: p.pcf ?? '' }) : '', vcc: 3.3, usb_power: 1 },
  }, { kind: 'bench_psu', pins: ['vin', 'gnd'], params: { voltage: 5, iLimit: 0.5 } }],
  label: (p) => `TinyFPGA BX${p.program ? ` · ${p.program}` : ''}`,
  detail: () => 'Right-click → Program… to write its design in VHDL or SystemVerilog and to choose the pins.',
  box: [-0.9, -6.6, 13.6, 0.6],
  printedPins: true,
  art: {
    '2d': (_p: Params, v: View) => {
      const l = lit(v);
      return pcbSvg(BX, COLORS) + [...BODIES, power(v)].map(body2d).join('') +
        `<ellipse cx="${RESET.x}" cy="${RESET.y}" rx="0.36" ry="0.46" fill="#2b2b2e"/>` +
        print(FPGA.x, FPGA.y - 0.2, 'LATTICE', 0.26, '#a9a9a9') + print(FPGA.x, FPGA.y + 0.2, 'iCE40', 0.32, '#c9c9c9') +
        (l > 0.05 ? `<circle cx="${LED.x}" cy="${LED.y}" r="0.9" fill="#ffc64a" opacity="${(0.45 * l).toFixed(2)}" filter="url(#blur)"/>` : '') +
        `<rect x="${LED.x - 0.315}" y="${LED.y - 0.155}" width="0.63" height="0.31" fill="${mix([227, 214, 176], [255, 190, 40], l)}"/>` +
        usb2d(-0.85, 1.2, -3, 2.95) + pins2d(bxPins);
    },
    '3d': (_p: Params, v: View) => {
      const z = 1.0, top = z + 0.63;
      return [
        ...headers3d(bxPins, z, top),
        board3d(BX, 'tinyfpga_bx', MASK, z, 0.63),
        ...[...BODIES, power(v)].flatMap((b) => body3d(b, top)),
        { cyl: [0.36, 0.2], at: [RESET.x, RESET.y, top + 0.54], axis: 'z', color: '#2b2b2e' },
        { decal: 'iCE40', size: [1.2, 0.4], at: [FPGA.x, FPGA.y, top + 0.395], color: '#c9c9c9' },
        { box: [0.63, 0.31, 0.22], at: [LED.x, LED.y, top + 0.11], color: lit(v) > 0.05 ? '#ffbe28' : '#e3d6b0', glow: lit(v), lamp: true },
        ...usb(-0.85, 1.2, -3, 2.95, 1.05, top),
      ] satisfies Solid[];
    },
  },
} satisfies PartDef;
