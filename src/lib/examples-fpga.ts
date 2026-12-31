// Ready-made circuits with an FPGA board (the FPGA group of the Circuits menu), each with the design of
// hdl/examples.ts that its LEDs, button or display are wired for, half of them in VHDL and half in SystemVerilog.
import type { Circuit, PartInst, Wire } from './circuit';
import { PART } from './parts';
import { HDL_EXAMPLES } from './hdl/examples';
import type { Lang } from './hdl';
import { ledStage, part, wire } from './examples-mcu';

/** The TinyFPGA BX at column 2: GND, 1 … 13 in row h (13 in column 15), VIN, GND, 3V3, 24 … 14 in row d (14 in
 *  column 15), with a design from the examples and both GND pins on the − rails. */
export function board(id: string, lang: Lang): { parts: PartInst[]; wires: Wire[] } {
  const ex = HDL_EXAMPLES.find((e) => e.id === id)!;
  return {
    parts: [part('fpga', 'tinyfpga', 2, 12, { ...PART.tinyfpga.defaults, src: ex[lang], lang, pcf: ex.pcf, program: ex.id })],
    wires: [wire('fg1', 2, 14, 2, 17, 'black'), wire('fg2', 3, 3, 3, 1, 'black')],
  };
}
const join = (...cs: { parts: PartInst[]; wires: Wire[] }[]): Circuit => ({ parts: cs.flatMap((x) => x.parts), wires: cs.flatMap((x) => x.wires) });

export const fpgaLed = (id: string, lang: Lang) => join(board(id, lang), { parts: [], wires: [wire('w13', 15, 14, 17, 13, 'blue')] }, ledStage('1', 17, false, 'red'));
export const fpgaCounter = (lang: Lang) => join(
  board('counter', lang),
  { parts: [], wires: [wire('w14', 15, 3, 17, 3, 'orange'), wire('w15', 14, 4, 23, 3, 'purple'), wire('w13', 15, 14, 17, 13, 'blue'), wire('w12', 14, 13, 23, 14, 'green')] },
  ledStage('3', 17, true, 'red'), ledStage('2', 23, true, 'red'), ledStage('1', 17, false, 'red'), ledStage('0', 23, false, 'red'),
);
export const fpgaButton = (lang: Lang) => join(
  board('button', lang),
  { parts: [part('s', 'button', 24, 7)], wires: [wire('w14', 15, 3, 17, 3, 'blue'), wire('w15', 14, 4, 24, 3, 'orange'), wire('ws', 26, 3, 26, 1, 'black')] },
  ledStage('1', 17, true, 'green'),
);
export const fpgaTraffic = (lang: Lang) => join(
  board('traffic', lang),
  { parts: [], wires: [wire('wr', 15, 3, 17, 3, 'orange'), wire('wy', 14, 4, 23, 3, 'purple'), wire('wg', 15, 14, 17, 13, 'green')] },
  ledStage('r', 17, true, 'red'), ledStage('y', 23, true, 'yellow'), ledStage('g', 17, false, 'green'),
);
/** Each segment has its own resistor, so every digit is as bright. */
export const fpgaSeg7 = (lang: Lang) => join(
  board('seg7', lang),
  {
    parts: [
      part('disp', 'seg7', 21, 6),
      ...([['g', 17, 4], ['f', 18, 3], ['a', 24, 4], ['b', 25, 3], ['e', 17, 14], ['d', 16, 11], ['c', 24, 14]] as const).map(([s, x, y]) => part(`r${s}`, 'resistor', x, y, { resistance: 330 })),
    ],
    wires: [
      wire('wg', 15, 5, 17, 5, 'white'), wire('wf', 14, 4, 18, 5, 'gray'), wire('wa', 13, 3, 28, 5, 'orange'), wire('wb', 12, 3, 29, 5, 'brown'),
      wire('we', 15, 13, 17, 13, 'blue'), wire('wd', 14, 14, 16, 14, 'green'), wire('wd2', 20, 13, 22, 13, 'green'), wire('wc', 13, 13, 28, 13, 'purple'), wire('gd', 23, 3, 23, 1, 'black'),
    ],
  },
);

/** The FPGA group of the Circuits menu. */
export const FPGA_EXAMPLES: { name: string; circuit: () => Circuit }[] = [
  { name: 'TinyFPGA BX: two LEDs take turns (SystemVerilog)', circuit: () => fpgaLed('blink', 'sv') },
  { name: 'TinyFPGA BX: binary counter on four LEDs (VHDL)', circuit: () => fpgaCounter('vhdl') },
  { name: 'TinyFPGA BX: button switches an LED on and off (SystemVerilog)', circuit: () => fpgaButton('sv') },
  { name: 'TinyFPGA BX: fade an LED in and out with PWM (VHDL)', circuit: () => fpgaLed('pwm', 'vhdl') },
  { name: 'TinyFPGA BX: traffic lights, a state machine (VHDL)', circuit: () => fpgaTraffic('vhdl') },
  { name: 'TinyFPGA BX: counter on a 7-segment display (SystemVerilog)', circuit: () => fpgaSeg7('sv') },
];
