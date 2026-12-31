// Ready-made circuits with a microcontroller board (the Microcontrollers group of the Circuits menu). The boards are
// powered from their USB port; each one runs the example program its LEDs, button or potentiometer are wired for
// (the same programs as in the Program window's Examples list).
import { syncEnds, type Circuit, type End, type PartInst, type Wire } from './circuit';
import { PART } from './parts';
import { ARDUINO_EXAMPLES, NUCLEO_EXAMPLES, PICO_EXAMPLES } from './parts/mcu';
import { BEHIND } from './place';

// (Own helpers, as in examples-digital.ts: examples.ts imports this file.)
export const part = (id: string, type: string, x: number, y: number, p = {}, rot = 0): PartInst => ({ id, type, x, y, rot, p: { ...PART[type].defaults, ...p } });
export const wire = (id: string, ax: number, ay: number, bx: number, by: number, color = 'green'): Wire => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, color });

/** The board with example program `id` loaded. */
export function nano(id: string): PartInst {
  const ex = ARDUINO_EXAMPLES.find((e) => e.id === id)!;
  return part('nano', 'nano', 2, 12, { hex: ex.hex, src: ex.src, program: ex.id });
}
/** (The Pico 2 has the Pico's pins in the same places and runs the same programs.) */
export type Pico = 'pico' | 'pico2';
export function pico(id: string, type: Pico): PartInst {
  const ex = PICO_EXAMPLES.find((e) => e.id === id)!;
  return part('pico', type, 1, 12, { script: ex.src, program: ex.id });
}

/** An LED with its resistor, laid out as in the LED example: the resistor's free end in column `c` (upper strips
 *  when `upper`, lower ones otherwise), its cathode wired to the − rail of that side. */
export function ledStage(k: string, c: number, upper: boolean, color: string, ohms = 220) {
  return upper
    ? { parts: [part(`r${k}`, 'resistor', c, 5, { resistance: ohms }), part(`d${k}`, 'led', c + 4, 7, { color })], wires: [wire(`g${k}`, c + 5, 3, c + 5, 1, 'black')] }
    : { parts: [part(`r${k}`, 'resistor', c, 12, { resistance: ohms }), part(`d${k}`, 'led', c + 4, 10, { color })], wires: [wire(`g${k}`, c + 5, 14, c + 5, 17, 'black')] };
}
export function join(...cs: { parts: PartInst[]; wires: Wire[] }[]): Circuit {
  const c = { parts: cs.flatMap((x) => x.parts), wires: cs.flatMap((x) => x.wires) };
  syncEnds(c); // wire ends on a board's sockets get their places
  return c;
}

// Arduino Nano at column 2: its top pins (D12 … D1) in row d, the bottom ones (D13, A0 … VIN) in row h.
// Its GND pins go to the − rails at the top (GND, column 13) and the bottom (GND, column 15).
export const nanoGround = { parts: [], wires: [wire('ng1', 13, 3, 13, 1, 'black'), wire('ng2', 15, 14, 15, 17, 'black')] };

export const nanoBlink = (program = 'blink'): Circuit => join(
  { parts: [nano(program)], wires: [wire('w13', 2, 14, 17, 13, 'blue')] },
  ledStage('1', 17, false, 'red'), nanoGround,
);

export const nanoTraffic = (): Circuit => join(
  { parts: [nano('traffic')], wires: [wire('wr', 12, 3, 17, 3, 'orange'), wire('wy', 11, 4, 23, 3, 'purple'), wire('wg', 10, 3, 17, 13, 'green')] },
  ledStage('r', 17, true, 'red'), ledStage('y', 23, true, 'yellow'), ledStage('g', 17, false, 'green'), nanoGround,
);

export const nanoButton = (): Circuit => join(
  { parts: [nano('button'), part('s', 'button', 24, 7)], wires: [wire('w2', 12, 3, 24, 3, 'orange'), wire('ws', 26, 3, 26, 1, 'black'), wire('w3', 11, 3, 17, 3, 'blue')] },
  ledStage('1', 17, true, 'green'), nanoGround,
);

export const nanoInfrared = (): Circuit => join(
  {
    parts: [nano('ir'), part('r1', 'resistor', 17, 5, { resistance: 220 }), part('d1', 'irled', 21, 7), part('ir', 'infrared', 26, 12)],
    wires: [
      wire('g1', 22, 3, 22, 1, 'black'), wire('w3', 11, 3, 17, 3, 'blue'), wire('w2', 12, 3, 26, 14, 'orange'),
      wire('v5', 13, 14, 13, 16, 'red'), wire('iv', 28, 14, 28, 16, 'red'), wire('ig', 27, 14, 27, 17, 'black'),
    ],
  },
  nanoGround,
);

export const nanoDimmer = (program = 'dimmer'): Circuit => join(
  {
    parts: [nano(program), part('pot', 'potentiometer', 24, 10, { rTotal: 10000, position: 0.5 })],
    wires: [
      wire('w9', 5, 3, 17, 3, 'blue'), wire('wa0', 5, 13, 25, 13, 'purple'),
      wire('v5', 13, 14, 13, 16, 'red'), wire('pp', 24, 14, 23, 16, 'red'), wire('pn', 26, 14, 26, 17, 'black'),
    ],
  },
  ledStage('1', 17, true, 'yellow'), nanoGround,
);

// (The rails have no holes in columns 0, 6, 12, 18 and 24.)
// Raspberry Pi Pico at column 1: GP0 … GP15 in row h, VBUS … GP16 in row c. GP15 is column 20.
export const picoGround = { parts: [], wires: [wire('pg1', 18, 14, 17, 17, 'black')] };

export const picoBlink = (program = 'blink', type: Pico = 'pico'): Circuit => join(
  { parts: [pico(program, type)], wires: [wire('w15', 20, 14, 22, 14, 'blue')] },
  ledStage('1', 22, false, 'red'), picoGround,
);

export const picoButton = (type: Pico = 'pico'): Circuit => join(
  {
    parts: [pico('button', type), part('s', 'button', 21, 7)],
    wires: [wire('w15', 20, 13, 22, 14, 'blue'), wire('w14', 19, 14, 21, 14, 'orange'), wire('ws', 23, 3, 23, 1, 'black'), wire('pg2', 18, 3, 17, 1, 'black')],
  },
  ledStage('1', 22, false, 'green'), picoGround,
);

export const picoDimmer = (type: Pico = 'pico'): Circuit => join(
  {
    parts: [pico('dimmer', type), part('pot', 'potentiometer', 22, 7, { rTotal: 10000, position: 0.5 })],
    wires: [wire('w15', 20, 14, 22, 14, 'blue'), wire('p3', 22, 3, 5, 3, 'red'), wire('pw', 23, 3, 10, 3, 'purple'), wire('pn', 24, 3, 25, 1, 'black'), wire('pg2', 3, 3, 3, 1, 'black')],
  },
  ledStage('1', 22, false, 'yellow'), picoGround,
);

// The NUCLEO-G0B1RE lies on the desk behind the breadboard; jumper wires go from its sockets to the holes.
export function nucleo(id: string): PartInst {
  const ex = NUCLEO_EXAMPLES.find((e) => e.id === id)!;
  return part('nucleo', 'nucleo', 1, BEHIND, { script: ex.src, program: ex.id });
}
export const jumper = (id: string, pin: string, x: number, y: number, color: string): Wire => ({ id, a: { x: 0, y: 0, on: `nucleo.${pin}` }, b: { x, y }, color });
export const nucleoGround = { parts: [], wires: [jumper('ug', 'gnd', 2, 1, 'black')] };

export const nucleoOnboard = (): Circuit => ({ parts: [nucleo('onboard')], wires: [] });

export const nucleoBlink = (program = 'blink'): Circuit => join(
  { parts: [nucleo(program)], wires: [jumper('w9', 'd9', 17, 3, 'blue')] },
  ledStage('1', 17, true, 'red'), nucleoGround,
);

export const nucleoButton = (): Circuit => join(
  { parts: [nucleo('button'), part('s', 'button', 9, 7)], wires: [jumper('w9', 'd9', 17, 3, 'blue'), jumper('w8', 'd8', 9, 3, 'orange'), wire('ws', 11, 3, 11, 1, 'black')] },
  ledStage('1', 17, true, 'green'), nucleoGround,
);

export const nucleoDimmer = (): Circuit => join(
  {
    parts: [nucleo('dimmer'), part('pot', 'potentiometer', 8, 7, { rTotal: 10000, position: 0.5 })],
    wires: [jumper('w9', 'd9', 17, 3, 'blue'), jumper('p3', '3v3', 8, 3, 'red'), jumper('pw', 'a0', 9, 3, 'purple'), wire('pn', 10, 3, 10, 1, 'black')],
  },
  ledStage('1', 17, true, 'yellow'), nucleoGround,
);

export const nucleoTraffic = (): Circuit => join(
  { parts: [nucleo('traffic')], wires: [jumper('w7', 'd7', 8, 3, 'orange'), jumper('w8', 'd8', 15, 3, 'purple'), jumper('w9', 'd9', 22, 3, 'green')] },
  ledStage('r', 8, true, 'red'), ledStage('y', 15, true, 'yellow'), ledStage('g', 22, true, 'green'), nucleoGround,
);

// Displays. The 16 pins of a character LCD need a long board; the I²C one lies on the desk in front of it.
/** An LCD1602 with its first pin in column `x` of the bottom row, and the potentiometer of its contrast beside it.
 *  `rails`: columns of the bottom rails for + (two) and − (two). Its two + and three − pins are joined on their strips; the board brings 5 V and − to the bottom rails. */
const lcdStage = (x: number, pot: number, [p1, p2, m1, m2]: number[]) => ({
  parts: [part('lcd', 'lcd', x, 14), part('pot', 'potentiometer', pot, 10, { rTotal: 10000, position: 0.94 })],
  wires: [
    wire('lg', x, 12, m2, 17, 'black'), wire('lv', x + 1, 12, p2, 16, 'red'), wire('lc', x + 2, 12, pot + 1, 13, 'white'),
    wire('lw', x + 4, 12, x, 11, 'black'), wire('lk', x + 15, 12, x, 10, 'black'), wire('la', x + 14, 11, x + 1, 11, 'red'),
    wire('pp', pot, 14, p1, 16, 'red'), wire('pn', pot + 2, 14, m1, 17, 'black'),
  ],
});
/** Wires to RS, E, D4 … D7 of that LCD from the given holes. */
const lcdBus = (x: number, from: [number, number][]) => ({
  parts: [], wires: from.map(([a, b], k) => wire(`l${k}`, a, b, x + [3, 5, 10, 11, 12, 13][k], 10, ['orange', 'brown', 'green', 'blue', 'purple', 'gray'][k])),
});
export const long = (c: Circuit): Circuit => ({ ...c, boards: [{ x: 0, y: 0, size: 830 }] });
export const nanoFive = { parts: [], wires: [wire('v5', 13, 14, 13, 16, 'red')] };

export const nanoLcd = (): Circuit => long(join(
  { parts: [nano('lcd')], wires: [] }, lcdStage(29, 20, [19, 25, 22, 23]),
  lcdBus(29, [[2, 3], [3, 3], [9, 3], [10, 3], [11, 3], [12, 3]]), nanoFive, nanoGround,
));

const lcdWire = (id: string, pin: string, x: number, y: number, color: string): Wire => ({ id, a: { x: 0, y: 0, on: `lcd.${pin}` }, b: { x, y }, color });
export const nanoLcdI2c = (): Circuit => join(
  {
    parts: [nano('lcd_i2c'), part('lcd', 'lcd_i2c', -1, 35), part('pot', 'potentiometer', 24, 10, { rTotal: 10000, position: 0.5 })],
    wires: [
      lcdWire('lg', 'gnd', 1, 17, 'black'), lcdWire('lv', 'vcc', 2, 16, 'red'), lcdWire('ld', 'sda', 9, 14, 'blue'), lcdWire('lc', 'scl', 10, 14, 'green'),
      wire('wa0', 5, 13, 25, 13, 'purple'), wire('pp', 24, 14, 23, 16, 'red'), wire('pn', 26, 14, 26, 17, 'black'),
    ],
  },
  nanoFive, nanoGround,
);

/** An OLED with its first pin in column `x` of the bottom row: GND and VCC to the bottom rails, SCL and SDA. */
const oledStage = (x: number, scl: End, sda: End) => ({
  parts: [part('oled', 'oled', x, 14)],
  wires: [
    wire('og', x, 12, x - 6, 17, 'black'), wire('ov', x + 1, 12, x - 5, 16, 'red'),
    { id: 'oc', a: scl, b: { x: x + 2, y: 12 }, color: 'green' }, { id: 'od', a: sda, b: { x: x + 3, y: 11 }, color: 'blue' },
  ],
});
export const nanoOled = (): Circuit => join({ parts: [nano('oled')], wires: [] }, oledStage(25, { x: 10, y: 14 }, { x: 9, y: 14 }), nanoFive, nanoGround);

export const picoOled = (type: Pico = 'pico'): Circuit => join(
  { parts: [pico('oled', type)], wires: [wire('p3', 5, 3, 5, 0, 'red'), wire('p4', 21, 0, 21, 16, 'red')] },
  oledStage(25, { x: 7, y: 14 }, { x: 6, y: 14 }), picoGround,
);

// GP10 … GP15 are columns 14, 15, 16, 17, 19, 20.
export const picoLcd = (type: Pico = 'pico'): Circuit => long(join(
  { parts: [pico('lcd', type)], wires: [wire('p5', 1, 3, 1, 0, 'red'), wire('p6', 23, 0, 23, 16, 'red')] },
  lcdStage(34, 25, [25, 29, 27, 28]), lcdBus(34, [[20, 14], [19, 14], [17, 14], [16, 14], [15, 14], [14, 14]]), picoGround,
));

export const nucleoOled = (): Circuit => join(
  { parts: [nucleo('oled'), part('oled', 'oled', 12, 14)], wires: [
    jumper('ug', 'gnd', 12, 10, 'black'), jumper('uv', '3v3', 13, 10, 'red'), jumper('uc', 'd15', 14, 10, 'green'), jumper('ud', 'd14', 15, 10, 'blue'),
  ] },
);

export const nucleoLcdI2c = (): Circuit => join(
  {
    parts: [nucleo('lcd_i2c'), part('lcd', 'lcd_i2c', -1, 35), part('pot', 'potentiometer', 14, 10, { rTotal: 10000, position: 0.5 })],
    wires: [
      jumper('ug', 'gnd', 2, 17, 'black'), jumper('u5', '5v', 3, 16, 'red'), jumper('ud', 'd14', 7, 10, 'blue'), jumper('uc', 'd15', 9, 10, 'green'),
      lcdWire('lg', 'gnd', 1, 17, 'black'), lcdWire('lv', 'vcc', 2, 16, 'red'), lcdWire('ld', 'sda', 7, 14, 'blue'), lcdWire('lc', 'scl', 9, 14, 'green'),
      jumper('up', '3v3', 14, 14, 'orange'), jumper('ua', 'a0', 15, 14, 'purple'), wire('pn', 16, 14, 16, 17, 'black'),
    ],
  },
);

/** The Microcontrollers group of the Circuits menu. */
export const MCU_EXAMPLES: { name: string; circuit: () => Circuit }[] = [
  { name: 'Arduino Nano: blink an LED (D13)', circuit: () => nanoBlink() },
  { name: 'Arduino Nano: SOS in Morse code (D13)', circuit: () => nanoBlink('sos') },
  { name: 'Arduino Nano: plain C program, registers instead of Arduino functions (D13)', circuit: () => nanoBlink('c_blink') },
  { name: 'Arduino Nano: traffic lights (D2–D4)', circuit: nanoTraffic },
  { name: 'Arduino Nano: button lights an LED (D2, D3)', circuit: nanoButton },
  { name: 'Arduino Nano: infrared transmitter and receiver (38 kHz)', circuit: nanoInfrared },
  { name: 'Arduino Nano: potentiometer dims an LED (A0, D9 PWM)', circuit: () => nanoDimmer() },
  { name: 'Arduino Nano: character LCD 16×2, 4 data wires', circuit: nanoLcd },
  { name: 'Arduino Nano: character LCD with I²C shows a voltage', circuit: nanoLcdI2c },
  { name: 'Arduino Nano: OLED display 128×64 (I²C)', circuit: nanoOled },
  { name: 'Raspberry Pi Pico: blink an LED (GP15, MicroPython)', circuit: () => picoBlink() },
  { name: 'Raspberry Pi Pico: fade an LED in and out (GP15 PWM)', circuit: () => picoBlink('fade') },
  { name: 'Raspberry Pi Pico: PIO state machine blinks an LED (GP15)', circuit: () => picoBlink('pio') },
  { name: 'Raspberry Pi Pico: button lights an LED (GP14, GP15)', circuit: () => picoButton() },
  { name: 'Raspberry Pi Pico: potentiometer dims an LED (GP26, GP15)', circuit: () => picoDimmer() },
  { name: 'Raspberry Pi Pico: OLED display 128×64 (I²C)', circuit: () => picoOled() },
  { name: 'Raspberry Pi Pico: character LCD 16×2, 4 data wires', circuit: () => picoLcd() },
  { name: 'Raspberry Pi Pico 2: blink an LED (GP15, MicroPython)', circuit: () => picoBlink('blink', 'pico2') },
  { name: 'Raspberry Pi Pico 2: fade an LED in and out (GP15 PWM)', circuit: () => picoBlink('fade', 'pico2') },
  { name: 'Raspberry Pi Pico 2: PIO state machine blinks an LED (GP15)', circuit: () => picoBlink('pio', 'pico2') },
  { name: 'Raspberry Pi Pico 2: button lights an LED (GP14, GP15)', circuit: () => picoButton('pico2') },
  { name: 'Raspberry Pi Pico 2: potentiometer dims an LED (GP26, GP15)', circuit: () => picoDimmer('pico2') },
  { name: 'Raspberry Pi Pico 2: OLED display 128×64 (I²C)', circuit: () => picoOled('pico2') },
  { name: 'STM32 NUCLEO-G0B1RE: its blue button and LED (nothing to wire, MicroPython)', circuit: nucleoOnboard },
  { name: 'STM32 NUCLEO-G0B1RE: blink an LED (D9)', circuit: () => nucleoBlink() },
  { name: 'STM32 NUCLEO-G0B1RE: fade an LED in and out (D9 PWM)', circuit: () => nucleoBlink('fade') },
  { name: 'STM32 NUCLEO-G0B1RE: button lights an LED (D8, D9)', circuit: nucleoButton },
  { name: 'STM32 NUCLEO-G0B1RE: potentiometer dims an LED (A0, D9)', circuit: nucleoDimmer },
  { name: 'STM32 NUCLEO-G0B1RE: traffic lights (D7–D9)', circuit: nucleoTraffic },
  { name: 'STM32 NUCLEO-G0B1RE: OLED display 128×64 (I²C)', circuit: nucleoOled },
  { name: 'STM32 NUCLEO-G0B1RE: character LCD with I²C shows a voltage', circuit: nucleoLcdI2c },
];
