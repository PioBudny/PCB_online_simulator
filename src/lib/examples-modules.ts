// Ready-made circuits with the newer modules: addressable LEDs, a stepper motor, a keypad with an LED matrix, a color display
// with a clock; and a step-down converter. Programs: samples/arduino and parts/programs.ts.
import type { Circuit, Wire } from './circuit';
import { BEHIND } from './place';
import { join, long, nano, nanoFive, nanoGround, part, pico, picoGround, wire, ledStage, type Pico } from './examples-mcu';

/** A wire from a terminal of a part on the desk to a hole. */
const plug = (on: string, x: number, y: number, color: string): Wire => ({ id: `t_${on.replace('.', '_')}`, a: { x: 0, y: 0, on }, b: { x, y }, color });
/** The Nano's 5 V on the top rail as well. */
const five = { parts: [], wires: [wire('v6', 17, 16, 17, 0, 'red')] };

export const ring = (): Circuit => join(
  { parts: [nano('ring'), part('leds', 'neopixel', 6, BEHIND, { model: 'WS2812B ring ×16' })], wires: [plug('leds.vcc', 20, 0, 'red'), plug('leds.gnd', 19, 1, 'black'), plug('leds.din', 8, 3, 'green')] },
  nanoGround, nanoFive, five,
);

export const stepperMotor = (): Circuit => join(
  {
    parts: [nano('stepper'), part('u', 'uln2003', 20, 10), part('step', 'stepper28', 14, BEHIND)],
    wires: [
      ...[8, 9, 10, 11].map((d, k) => wire(`d${d}`, 14 - d, 3 + (k % 2), 20 + k, 11 + (k % 2), ['blue', 'purple', 'white', 'orange'][k])),
      wire('ug', 27, 14, 27, 17, 'black'), wire('uc', 27, 3, 27, 0, 'red'),
      plug('step.com', 19, 0, 'red'), plug('step.a1', 20, 3, 'blue'), plug('step.b1', 21, 3, 'purple'), plug('step.a2', 22, 3, 'white'), plug('step.b2', 23, 3, 'orange'),
    ],
  },
  nanoGround, nanoFive, five,
);

export const keypadMatrix = (): Circuit => join(
  {
    parts: [nano('keypad'), part('keys', 'keypad', 8, BEHIND), part('matrix', 'matrix', -13, BEHIND, { model: 'MAX7219 8×8' })],
    wires: [
      ...['r1', 'r2', 'r3', 'r4', 'c1', 'c2', 'c3', 'c4'].map((q, k) => plug(`keys.${q}`, 5 + k, 3, k < 4 ? 'orange' : 'white')),
      plug('matrix.vcc', 1, 0, 'red'), plug('matrix.gnd', 2, 1, 'black'), plug('matrix.din', 2, 3, 'green'), plug('matrix.cs', 4, 3, 'blue'), plug('matrix.clk', 3, 3, 'purple'),
    ],
  },
  nanoGround, nanoFive, five,
);

export const tftClock = (): Circuit => long(join(
  {
    parts: [nano('tft_clock'), part('rtc', 'ds3231', 22, 14), part('tft', 'tft', 34, 14)],
    wires: [
      wire('sc', 10, 14, 24, 11, 'green'), wire('sd', 9, 14, 25, 12, 'blue'), wire('rv', 26, 13, 26, 16, 'red'), wire('rg', 27, 13, 27, 17, 'black'),
      wire('tl', 3, 14, 34, 13, 'red'), wire('ck', 2, 13, 35, 12, 'orange'), wire('da', 3, 3, 36, 10, 'purple'), wire('dc', 5, 3, 37, 11, 'white'), wire('rs', 6, 3, 38, 12, 'gray'), wire('cs', 4, 3, 39, 13, 'blue'),
      wire('tg', 40, 13, 40, 17, 'black'), wire('tv', 41, 13, 41, 16, 'red'),
    ],
  },
  nanoGround, nanoFive,
));

export const picoMatrix = (type: Pico = 'pico'): Circuit => join(
  { parts: [pico('neopixel', type), part('leds', 'neopixel', 6, BEHIND, { model: 'WS2812B 8×8' })], wires: [plug('leds.vcc', 1, 0, 'red'), plug('leds.gnd', 19, 1, 'black'), plug('leds.din', 20, 3, 'green'), wire('p5', 1, 3, 2, 0, 'red'), wire('pg2', 18, 3, 17, 1, 'black')] },
);
export const picoTft = (type: Pico = 'pico'): Circuit => long(join(
  {
    parts: [pico('tft', type), part('tft', 'tft', 28, 14)],
    wires: [
      wire('p3', 5, 3, 5, 0, 'red'), wire('p4', 22, 0, 22, 16, 'red'), wire('tl', 28, 13, 28, 16, 'red'), wire('ck', 17, 3, 29, 12, 'orange'), wire('da', 16, 3, 30, 11, 'purple'),
      wire('dc', 15, 3, 31, 12, 'white'), wire('rs', 14, 3, 32, 11, 'gray'), wire('cs', 19, 3, 33, 12, 'blue'), wire('tg', 34, 13, 34, 17, 'black'), wire('tv', 35, 13, 35, 16, 'red'),
    ],
  },
  picoGround,
));

/** OLED displays of Waveshare on SPI: 1.3″ on the board, 1.5″ on its cable. */
export const nanoSh1106 = (): Circuit => long(join(
  {
    parts: [nano('sh1106'), part('oled', 'oled_ws', 28, 14, { model: '1.3inch OLED' })],
    wires: [
      wire('v', 3, 14, 28, 13, 'red'), wire('g', 29, 13, 29, 17, 'black'), wire('di', 3, 3, 31, 10, 'blue'), wire('ck', 2, 13, 32, 12, 'orange'),
      wire('cs', 4, 3, 33, 11, 'purple'), wire('dc', 6, 3, 34, 12, 'green'), wire('rs', 5, 3, 35, 13, 'white'),
    ],
  },
  nanoGround,
));
export const picoOledSpi = (id: 'oled_gray' | 'oled_rgb', type: Pico = 'pico'): Circuit => join(
  {
    parts: [pico(id, type), part('oled', id, 6, BEHIND)],
    wires: [
      wire('p3', 5, 3, 5, 0, 'red'), wire('pg2', 18, 3, 17, 1, 'black'), plug('oled.vcc', 3, 0, 'red'), plug('oled.gnd', 3, 1, 'black'), plug('oled.din', 16, 3, 'blue'), plug('oled.clk', 17, 3, 'brown'),
      plug('oled.cs', 19, 3, 'orange'), plug('oled.dc', 15, 3, 'green'), plug('oled.rst', 14, 3, 'white'),
    ],
  },
  picoGround,
);

/** 12 V to 5 V: the converter wastes little, an LM7805 would turn more than half into heat. */
export const buck = (): Circuit => long(join(
  {
    parts: [
      part('psu', 'psu', 1, BEHIND, { voltage: 12 }), part('mv', 'multimeter', 16, BEHIND, { mode: 'V' }),
      part('u', 'lm2596', 8, 10, { model: 'LM2596T-5.0' }), part('d', 'diode', 12, 12, { model: '1N5819' }), part('l', 'inductor', 16, 10, { inductance: 100e-6 }), part('c', 'electrolytic', 23, 12, { capacitance: 220e-6 }),
    ],
    wires: [
      plug('psu.pos', 1, 0, 'red'), plug('psu.neg', 1, 1, 'black'), wire('r1', 3, 0, 3, 16, 'red'), wire('r2', 5, 1, 5, 17, 'black'),
      wire('vi', 8, 14, 8, 16, 'red'), wire('g1', 10, 14, 10, 17, 'black'), wire('g2', 12, 14, 13, 17, 'black'), wire('sw', 9, 13, 16, 13, 'white'),
      wire('fb', 11, 14, 20, 14, 'green'), wire('g3', 24, 14, 25, 17, 'black'), wire('o', 20, 11, 23, 10, 'orange'), wire('o2', 23, 14, 28, 14, 'orange'),
      plug('mv.red', 28, 11, 'red'), plug('mv.com', 22, 1, 'black'),
    ],
  },
  ledStage('led', 28, false, 'green', 330),
));

export const MODULE_EXAMPLES: { name: string; circuit: () => Circuit }[] = [
  { name: 'Arduino Nano: ring of addressable LEDs (D6)', circuit: ring },
  { name: 'Arduino Nano: stepper motor with a ULN2003 (D8 to D11)', circuit: stepperMotor },
  { name: 'Arduino Nano: keypad and LED matrix', circuit: keypadMatrix },
  { name: 'Arduino Nano: clock on a color display (DS3231, ST7735)', circuit: tftClock },
  { name: 'Raspberry Pi Pico: 8×8 addressable LEDs (GP16)', circuit: () => picoMatrix() },
  { name: 'Raspberry Pi Pico: color display (SPI)', circuit: () => picoTft() },
  { name: 'Arduino Nano: OLED display 1.3″, SH1106 (SPI)', circuit: nanoSh1106 },
  { name: 'Raspberry Pi Pico: OLED display 1.5″, 16 grays (SPI)', circuit: () => picoOledSpi('oled_gray') },
  { name: 'Raspberry Pi Pico: OLED display 1.5″, color (SPI)', circuit: () => picoOledSpi('oled_rgb') },
];
