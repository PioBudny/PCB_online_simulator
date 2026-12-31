// Ready-made circuits with logic chips (the Digital group). Each chip's unused inputs are tied to + or −, as CMOS
// inputs must not float. Shown in the Examples menu after the other examples (see examples.ts).
import { syncEnds, type Circuit, type PartInst, type Wire } from './circuit';
import { PART } from './parts';
import { BEHIND } from './place';

const part = (id: string, type: string, x: number, y: number, p = {}, rot = 0): PartInst => ({ id, type, x, y, rot, p: { ...PART[type].defaults, ...p } });
const wire = (id: string, ax: number, ay: number, bx: number, by: number, color = 'green'): Wire => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, color });
const lead = (id: string, on: string, bx: number, by: number, color: string): Wire => ({ id, a: { x: 0, y: 0, on }, b: { x: bx, y: by }, color });
/** Power behind the board (a 9 V battery, or the bench supply set to `volts`), its leads in the top rails at column
 *  1; the top rails joined to the bottom ones at the right end. */
function powered(c: Circuit, volts?: number): Circuit {
  const src = volts ? part('psu', 'psu', -12, BEHIND, { voltage: volts }) : part('bat', 'battery', -1, BEHIND);
  const out: Circuit = {
    ...c,
    parts: [src, ...c.parts],
    wires: [
      lead('bp', `${src.id}.pos`, 1, 0, 'red'), lead('bn', `${src.id}.neg`, 1, 1, 'black'),
      wire('rp', 29, 0, 29, 16, 'red'), wire('rn', 28, 1, 28, 17, 'black'), ...c.wires,
    ],
  };
  syncEnds(out);
  return out;
}

// NAND latch (CD4011, 9 V): gates 1 and 2 cross-coupled. SET (left button) pulls input 1 low: Q (pin 3) goes high
// and stays high after the button is let go; RESET (right button) pulls input 6 low: Q goes low and stays low. The
// 10 kΩ resistors hold both inputs high between presses. Gates 3 and 4 are not used: their inputs are tied to +.
export const nandLatch = (set = 0, reset = 0): Circuit => powered({
  parts: [
    part('u', 'cd4011', 3, 10),
    part('r1', 'resistor', 3, 16, { resistance: 10000 }, 3),
    part('r2', 'resistor', 8, 13, { resistance: 10000 }),
    part('set', 'button2', 1, 11, { pressed: set }),
    part('reset', 'button2', 8, 11, { pressed: reset }),
    part('r3', 'resistor', 14, 14, { resistance: 1000 }),
    part('d', 'led', 18, 13, { color: 'green' }),
  ],
  wires: [
    wire('w1', 3, 3, 3, 0, 'red'), wire('w2', 9, 14, 9, 17, 'black'),
    wire('w3', 1, 13, 1, 17, 'black'), wire('w4', 10, 14, 10, 17, 'black'), wire('w13', 12, 14, 13, 16, 'red'),
    wire('w5', 4, 11, 6, 11, 'blue'), wire('w6', 5, 13, 7, 13, 'orange'),
    wire('w7', 3, 5, 4, 5, 'red'), wire('w8', 4, 6, 5, 6, 'red'), wire('w9', 8, 3, 8, 0, 'red'), wire('w10', 8, 5, 9, 5, 'red'),
    wire('w11', 5, 12, 14, 12, 'orange'), wire('w12', 19, 14, 19, 17, 'black'),
  ],
});

// D flip-flop as a divider by two (74HC74, bench supply 5 V): D (pin 2) joined to /Q (pin 6), so every rising edge
// of the 2 Hz clock flips Q (pin 5): the LED blinks at 1 Hz, half the clock's blink rate. /CLR and /PRE are tied to
// +; the second flip-flop is not used (its inputs to +).
export const toggle = (): Circuit => powered({
  parts: [
    part('u', '74hc74', 3, 10),
    part('clk', 'clock', 12, 11, { frequency: 2, level: 5 }),
    part('r', 'resistor', 15, 12, { resistance: 330 }),
    part('d', 'led', 19, 13),
  ],
  wires: [
    wire('w1', 3, 3, 3, 0, 'red'), wire('w2', 9, 13, 9, 17, 'black'),
    wire('w3', 3, 13, 3, 16, 'red'), wire('w4', 6, 13, 7, 16, 'red'),
    wire('w5', 4, 11, 8, 11, 'blue'), wire('w6', 12, 12, 5, 12, 'orange'), wire('w7', 13, 13, 13, 17, 'black'),
    wire('w8', 3, 4, 4, 4, 'red'), wire('w9', 4, 5, 5, 5, 'red'), wire('w10', 5, 6, 6, 6, 'red'), wire('w11', 6, 4, 7, 4, 'red'),
    wire('w12', 7, 14, 15, 14, 'orange'), wire('w13', 20, 14, 20, 17, 'black'),
  ],
}, 5);

// CD4060 binary counter (9 V) with its own oscillator: 47 kΩ from RTC (pin 10) and 220 nF from CTC (pin 9) to CLK
// (pin 11) make about 42 Hz. Q4 (÷16) blinks the first LED at about 2.6 Hz, Q5 at half that, Q6 and Q7 slower still:
// the four LEDs count in binary.
export const counter4060 = (): Circuit => powered({
  parts: [
    part('u', 'cd4060', 3, 10),
    part('rt', 'resistor', 9, 5, { resistance: 47000 }),
    part('ct', 'capacitor', 8, 4, { capacitance: 220e-9 }),
    // Q4 and Q5 on the lower half, Q6 and Q7 on the upper half (LEDs turned to face down).
    ...[14, 18].flatMap((x, k) => [part(`d${k}`, 'led', x, 12, { color: ['red', 'yellow'][k] }), part(`r${k}`, 'resistor', x + 1, 13, { resistance: 1000 }, 1)]),
    ...[22, 27].flatMap((x, k) => [part(`d${k + 2}`, 'led', x, 6, { color: ['green', 'red'][k] }, 2), part(`r${k + 2}`, 'resistor', x - 1, 5, { resistance: 1000 }, 3)]),
  ],
  wires: [
    wire('w1', 3, 3, 3, 0, 'red'), wire('w2', 10, 14, 10, 17, 'black'), wire('w3', 7, 3, 7, 1, 'black'),
    wire('w4', 13, 6, 8, 6, 'blue'),
    // Q4 (pin 7), Q5 (5), Q6 (4), Q7 (6) to the LEDs.
    wire('q4', 9, 14, 14, 14, 'orange'), wire('q5', 7, 13, 18, 13, 'orange'), wire('q6', 6, 13, 27, 3, 'orange'), wire('q7', 8, 12, 22, 4, 'orange'),
  ],
});

// A watch crystal (32 768 cycles a second) at the oscillator pins 10 and 11 of a CD4060 (9 V): divided by 2 fourteen times it
// gives exactly 2 Hz on Q14 (pin 3). The 10 MΩ and the two 22 pF are what a real crystal needs to start.
const crystalParts = () => [
  part('u', 'cd4060', 3, 10),
  part('x', 'crystal', 13, 5),
  part('rf', 'resistor', 9, 6, { resistance: 10e6 }),
  part('c1', 'capacitor', 9, 3, { capacitance: 22e-12 }, 3), part('c2', 'capacitor', 13, 3, { capacitance: 22e-12 }, 3),
];
const crystalWires = () => [wire('w1', 3, 3, 3, 0, 'red'), wire('w2', 10, 14, 10, 17, 'black'), wire('w3', 7, 3, 7, 1, 'black'), wire('xi', 8, 5, 13, 4, 'green'), wire('xo', 9, 4, 15, 6, 'blue')];
export const crystalBlink = (): Circuit => powered({
  parts: [...crystalParts(), part('d', 'led', 14, 12), part('r', 'resistor', 15, 13, { resistance: 1000 }, 1)],
  wires: [...crystalWires(), wire('q', 5, 13, 14, 13, 'orange')],
});
/** The same, halved once more by a flip-flop: one count a second on the display. */
export const crystalSeconds = (): Circuit => {
  const c = counter4026(), move = 23, moved = c.wires.filter((w) => w.b.x < 28 && !w.a.on && !['w6', 'w7', 'w8'].includes(w.id));
  return { ...powered({
    parts: [...crystalParts(), part('ff', 'cd4013', 17, 10), part('cnt', 'cd4026', 3 + move, 10), part('disp', 'seg7', 16 + move, 7)],
    wires: [
      ...crystalWires(), wire('q', 5, 13, 19, 13, 'orange'), wire('dq', 18, 14, 21, 14, 'blue'), wire('sec', 17, 12, 3 + move, 13, 'orange'),
      wire('fv', 17, 3, 17, 0, 'red'), wire('com', 41, 4, 41, 1, 'black'), ...[20, 22, 23].map((x) => wire(`fb${x}`, x, 14, x, 17, 'black')), ...[20, 21, 22, 23].map((x) => wire(`ft${x}`, x, 3, x, 1, 'black')),
      ...moved.map((w) => ({ ...w, id: `c${w.id}`, a: { x: w.a.x + move, y: w.a.y }, b: { x: w.b.x + move, y: w.b.y } })),
    ],
  }), boards: [{ x: 0, y: 0, size: 830 }] };
};

// Counter and decoder on a 7-segment display (bench supply 5 V): the 74LS161 counts the 2 Hz clock in binary
// (QA–QD), the 74LS47 turns the count into segments and pulls them low; the display is a common-anode one, its
// common through 220 Ω to +. It counts 0–15: 10–15 show the 74LS47's odd symbols.
export const counter161 = (): Circuit => powered({
  parts: [
    part('clk', 'clock', 0, 12, { frequency: 2, level: 5 }),
    part('u', '74ls161', 3, 10),
    part('dec', '74ls47', 12, 10),
    part('disp', 'seg7', 22, 7, { common: 'anode' }),
    part('r', 'resistor', 24, 3, { resistance: 220 }),
  ],
  wires: [
    // 74LS161: VCC, GND, /CLR, ENP, ENT and /LOAD; the clock into CLK (pin 2).
    wire('w1', 3, 3, 3, 0, 'red'), wire('w2', 10, 14, 10, 17, 'black'), wire('w3', 3, 14, 3, 16, 'red'), wire('w4', 9, 14, 9, 16, 'red'),
    wire('w5', 9, 3, 9, 0, 'red'), wire('w6', 10, 4, 10, 0, 'red'), wire('w7', 0, 13, 4, 12, 'orange'), wire('w8', 1, 14, 1, 17, 'black'),
    // QA–QD to A–D of the 74LS47.
    wire('qa', 5, 5, 18, 11, 'blue'), wire('qb', 6, 6, 12, 12, 'blue'), wire('qc', 7, 4, 13, 13, 'blue'), wire('qd', 8, 6, 17, 13, 'blue'),
    // 74LS47: VCC, GND; segments to the display.
    wire('w9', 12, 3, 11, 0, 'red'), wire('w10', 19, 14, 19, 17, 'black'),
    wire('sf', 13, 6, 23, 6, 'orange'), wire('sg', 14, 5, 22, 5, 'orange'), wire('sa', 15, 4, 25, 4, 'orange'), wire('sb', 16, 6, 26, 5, 'orange'),
    wire('sc', 17, 5, 25, 14, 'orange'), wire('sd', 18, 4, 23, 14, 'orange'), wire('se', 19, 5, 22, 14, 'orange'),
    wire('w11', 28, 4, 28, 0, 'red'),
  ],
}, 5);

// CD4026 counter (9 V): every rising edge of the 1 Hz clock counts one up and the display shows 0 … 9. The chip
// drives the common-cathode display's segments directly (its outputs are weak enough); INH and RESET are tied to −,
// DEI to +.
export const counter4026 = (): Circuit => powered({
  parts: [
    part('clk', 'clock', 0, 12, { frequency: 1, level: 9 }),
    part('u', 'cd4026', 3, 10),
    part('disp', 'seg7', 16, 7),
  ],
  wires: [
    wire('w1', 3, 3, 3, 0, 'red'), wire('w2', 10, 14, 10, 17, 'black'), wire('w3', 4, 3, 4, 1, 'black'),
    wire('w4', 4, 14, 4, 17, 'black'), wire('w5', 5, 13, 5, 16, 'red'), wire('w6', 0, 13, 3, 13, 'orange'), wire('w7', 1, 14, 1, 17, 'black'),
    // Segments a b c d e f g.
    wire('sa', 9, 6, 19, 6, 'orange'), wire('sb', 7, 5, 20, 5, 'orange'), wire('sc', 6, 4, 19, 14, 'orange'), wire('sd', 10, 5, 17, 14, 'orange'),
    wire('se', 8, 4, 16, 14, 'orange'), wire('sf', 8, 12, 17, 4, 'orange'), wire('sg', 9, 12, 16, 5, 'orange'),
    wire('w8', 18, 4, 19, 1, 'black'),
  ],
});

// XOR comparator (CD4070, 9 V): DIP switches 1 and 3 set the inputs A and B (10 kΩ pull-downs: off = low). The LED
// lights when A and B differ. Gates 2–4 are not used: their inputs are tied to + or −.
export const xorCompare = (a = 0, b = 0): Circuit => powered({
  parts: [
    part('sw', 'dipswitch', 2, 10, { sw1: a, sw3: b }),
    part('ra', 'resistor', 2, 13, { resistance: 10000 }, 1),
    part('rb', 'resistor', 4, 13, { resistance: 10000 }, 1),
    part('u', 'cd4070', 8, 10),
    part('d', 'led', 15, 12),
    part('r', 'resistor', 16, 13, { resistance: 1000 }, 1),
  ],
  wires: [
    wire('w1', 2, 3, 2, 0, 'red'), wire('w2', 4, 3, 4, 0, 'red'),
    wire('wa', 2, 12, 8, 12, 'orange'), wire('wb', 4, 11, 9, 11, 'blue'),
    wire('w3', 8, 3, 8, 0, 'red'), wire('w4', 14, 14, 14, 17, 'black'),
    wire('w5', 8, 4, 9, 4, 'red'), wire('w6', 9, 5, 10, 5, 'red'), wire('w7', 12, 11, 13, 11, 'black'), wire('w8', 13, 12, 14, 12, 'black'),
    wire('w9', 13, 3, 13, 1, 'black'), wire('w10', 14, 3, 14, 1, 'black'),
    wire('wy', 10, 13, 15, 13, 'orange'),
  ],
});

export const DIGITAL_EXAMPLES: { name: string; circuit: () => Circuit }[] = [
  { name: 'NAND latch with two buttons (CD4011)', circuit: () => nandLatch() },
  { name: 'D flip-flop halves a clock (74HC74, LED)', circuit: () => toggle() },
  { name: 'Binary counter blinking LEDs (CD4060)', circuit: () => counter4060() },
  { name: 'Watch crystal blinks an LED twice a second (CD4060)', circuit: () => crystalBlink() },
  { name: 'Counter and decoder on a 7-segment display (74LS161, 74LS47)', circuit: () => counter161() },
  { name: 'Decade counter with a 7-segment display (CD4026)', circuit: () => counter4026() },
  { name: 'Seconds counted from a watch crystal (CD4060, CD4013, CD4026)', circuit: () => crystalSeconds() },
  { name: 'XOR comparator with DIP switches (CD4070)', circuit: () => xorCompare() },
];
