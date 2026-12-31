import { syncEnds, type Circuit, type PartInst, type Wire } from './circuit';
import { PART } from './parts';
import { BEHIND } from './place';
import { BOARD_H, BOARD_STEP } from './board';
import { DIGITAL_EXAMPLES } from './examples-digital';
import { FPGA_EXAMPLES } from './examples-fpga';
import { MCU_EXAMPLES } from './examples-mcu';
import { MODULE_EXAMPLES, buck } from './examples-modules';
import { BUS_EXAMPLES } from './examples-buses';

export const part = (id: string, type: string, x: number, y: number, p = {}, rot = 0): PartInst =>
  ({ id, type, x, y, rot, p: { ...PART[type].defaults, ...p } });
export const wire = (id: string, ax: number, ay: number, bx: number, by: number, color = 'green'): Wire =>
  ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, color });
/** A wire from an instrument terminal ("part.pin") to a hole, in the terminal's color. */
export const lead = (id: string, on: string, bx: number, by: number, color: string): Wire => ({ id, a: { x: 0, y: 0, on }, b: { x: bx, y: by }, color });
/** Puts the wire ends on terminals where the terminals are. */
const synced = (c: Circuit) => (syncEnds(c), c);
/** Adds the 9 V battery behind the board at column x, its leads in the top rails at column `rail` (red +, black −). */
export const withBattery = (c: Circuit, x = -1, rail = 1): Circuit => synced({
  ...c,
  parts: [part('bat', 'battery', x, BEHIND), ...c.parts],
  wires: [lead('bp', 'bat.pos', rail, 0, 'red'), lead('bn', 'bat.neg', rail, 1, 'black'), ...c.wires],
});

// Battery leads in the top rails, resistor C4–C8, LED E8–E9, wires to the rails.
const led = (r = 330): Circuit => withBattery({
  parts: [part('r', 'resistor', 3, 5, { resistance: r }), part('d', 'led', 7, 7)],
  wires: [wire('w1', 2, 0, 3, 3, 'red'), wire('w2', 8, 3, 8, 1, 'black')],
});

// R 330: B4–B8, LED: E8–E9, transistor: C9–C11, Rb 10k: D10–D14, button across the channel in columns 14 and 16.
const transistor = (pressed = 0): Circuit => withBattery({
  parts: [
    part('r', 'resistor', 3, 4),
    part('d', 'led', 7, 7, { color: 'green' }),
    part('q', 'transistor', 8, 5),
    part('rb', 'resistor', 9, 6, { resistance: 10000 }),
    part('s', 'button', 13, 7, { pressed }),
  ],
  wires: [wire('w1', 2, 0, 3, 3, 'red'), wire('w2', 10, 3, 10, 1, 'black'), wire('w3', 15, 3, 15, 0, 'red')],
});

// Potentiometer as a dimmer: the wiper sets the LED current (100 Ω protects the LED at the end stop).
const dimmer: Circuit = withBattery({
  parts: [
    part('pot', 'potentiometer', 4, 7, { rTotal: 1000, position: 0.5 }),
    part('r', 'resistor', 5, 3, { resistance: 100 }),
    part('d', 'led', 9, 6, { color: 'yellow' }),
  ],
  wires: [wire('w1', 4, 3, 4, 0, 'red'), wire('w2', 10, 3, 10, 1, 'black')],
});

// A capacitor charging through a resistor and an LED: the LED fades as the capacitor fills up (τ = 1 kΩ × 470 µF ≈ 0.5 s).
// The probe shows the capacitor voltage. Reset the simulation (Options) to start again with an empty capacitor.
const rc: Circuit = withBattery({
  parts: [
    part('r', 'resistor', 3, 4, { resistance: 1000 }),
    part('d', 'led', 7, 7),
    part('vc', 'probe', 8, 3),
    part('c', 'electrolytic', 12, 14, { capacitance: 4.7e-4 }),
  ],
  wires: [wire('w1', 2, 0, 3, 3, 'red'), wire('w2', 8, 4, 12, 10, 'orange'), wire('w3', 13, 10, 13, 1, 'black')],
});

// A 100 Hz square wave through an RC low-pass filter (1 kΩ, 1 µF, τ = 1 ms): CH1 shows the input, CH2 the output.
// The instruments stand behind the board; wires go from their terminals to the board.
const filter: Circuit = synced({
  parts: [
    part('gen', 'generator', 0, BEHIND, { waveform: 'square', frequency: 100, amplitude: 2.5, offset: 2.5 }),
    part('osc', 'scope', 15, BEHIND, { tdiv: 0.002, trigLevel: 2.5 }),
    part('r', 'resistor', 10, 5, { resistance: 1000 }),
    part('c', 'capacitor', 14, 7, { capacitance: 1e-6 }),
    part('in', 'label', 10, 7, { name: 'IN' }),
    part('out', 'label', 14, 3, { name: 'OUT' }),
  ],
  wires: [
    lead('w1', 'gen.out', 10, 3, 'orange'), lead('w2', 'gen.gnd', 2, 1, 'black'),
    lead('w3', 'osc.ch1', 10, 4, 'orange'), lead('w4', 'osc.ch2', 14, 4, 'blue'), lead('w5', 'osc.gnd', 20, 1, 'black'),
    wire('w6', 16, 3, 16, 1, 'black'),
  ],
});

// A power supply drives an LED through 220 Ω. One multimeter in series measures the current, the other the LED voltage.
const meters: Circuit = synced({
  parts: [
    part('psu', 'psu', -2, BEHIND, { voltage: 5 }),
    part('r', 'resistor', 3, 5, { resistance: 220 }),
    part('ma', 'multimeter', 10, BEHIND, { mode: 'A' }),
    part('d', 'led', 13, 7, { color: 'green' }),
    part('mv', 'multimeter', 21, BEHIND, { mode: 'V' }),
  ],
  wires: [
    lead('w1', 'psu.pos', 1, 0, 'red'), lead('w2', 'psu.neg', 1, 1, 'black'), wire('w3', 2, 0, 3, 3, 'red'),
    lead('w4', 'ma.red', 7, 3, 'red'), lead('w5', 'ma.com', 13, 3, 'black'),
    lead('w6', 'mv.red', 13, 4, 'red'), lead('w7', 'mv.com', 14, 4, 'black'), wire('w8', 14, 5, 15, 1, 'black'),
  ],
});

// Voltage divider: 10 kΩ over 4.7 kΩ from 9 V; the multimeter shows 9 V × 4.7 / 14.7 ≈ 2.9 V across the lower resistor.
const divider: Circuit = withBattery({
  parts: [
    part('r1', 'resistor', 3, 5, { resistance: 10000 }),
    part('r2', 'resistor', 7, 6, { resistance: 4700 }),
    part('mv', 'multimeter', 21, BEHIND, { mode: 'V' }),
  ],
  wires: [
    wire('w1', 2, 0, 3, 3, 'red'), wire('w2', 11, 3, 11, 1, 'black'),
    lead('w3', 'mv.red', 7, 3, 'red'), lead('w4', 'mv.com', 11, 4, 'black'),
  ],
});

// Push button with a pull-down resistor driving a MOSFET: pressing the button puts 9 V on the gate and the LED lights;
// released, the 10 kΩ pull-down holds the gate at 0 V (a floating gate would keep whatever charge it had).
const pulldown = (pressed = 0): Circuit => withBattery({
  parts: [
    part('r', 'resistor', 3, 4, { resistance: 330 }),
    part('d', 'led', 7, 7, { color: 'green' }),
    part('q', 'mosfet', 8, 5),
    part('rg', 'resistor', 9, 7, { resistance: 10000 }),
    part('s', 'button', 15, 7, { pressed }),
  ],
  wires: [
    wire('w1', 2, 0, 3, 3, 'red'), wire('w2', 10, 3, 10, 1, 'black'), wire('w3', 13, 3, 13, 1, 'black'),
    wire('w4', 15, 3, 15, 0, 'red'), wire('w5', 17, 6, 9, 6, 'orange'),
  ],
});

// Night light: 47 kΩ and the photoresistor divide the supply at the transistor's base. In the dark the LDR has a high
// resistance, the base rises above 0.7 V and the LED lights; turn the light level up and the LED goes out.
const nightLight = (light = 0.2): Circuit => withBattery({
  parts: [
    part('r', 'resistor', 3, 4, { resistance: 470 }),
    part('d', 'led', 7, 7, { color: 'yellow' }),
    part('q', 'transistor', 8, 5),
    part('rb', 'resistor', 9, 6, { resistance: 47000 }),
    part('ldr', 'ldr', 9, 13, { light }),
  ],
  // The base strip goes on across the channel to the photoresistor; its other leg goes back up to the minus rail.
  wires: [
    wire('w1', 2, 0, 3, 3, 'red'), wire('w2', 10, 3, 10, 1, 'black'), wire('w3', 11, 3, 11, 1, 'black'),
    wire('w4', 13, 3, 13, 0, 'red'), wire('w5', 9, 7, 9, 10, 'orange'), wire('w6', 11, 10, 11, 7, 'black'),
  ],
});

// RC high-pass filter (1 µF, 1 kΩ, τ = 1 ms) on a 100 Hz square wave: only the edges get through, as spikes up and
// down that die away within a few milliseconds. CH1 shows the input, CH2 the output.
const highpass: Circuit = synced({
  parts: [
    part('gen', 'generator', 0, BEHIND, { waveform: 'square', frequency: 100, amplitude: 2.5, offset: 2.5 }),
    part('osc', 'scope', 15, BEHIND, { tdiv: 0.002, trigLevel: 2.5 }),
    part('c', 'capacitor', 10, 5, { capacitance: 1e-6 }),
    part('r', 'resistor', 12, 7, { resistance: 1000 }),
    part('in', 'label', 10, 7, { name: 'IN' }),
    part('out', 'label', 12, 6, { name: 'OUT' }),
  ],
  wires: [
    lead('w1', 'gen.out', 10, 3, 'orange'), lead('w2', 'gen.gnd', 2, 1, 'black'),
    lead('w3', 'osc.ch1', 10, 4, 'orange'), lead('w4', 'osc.ch2', 12, 4, 'blue'), lead('w5', 'osc.gnd', 20, 1, 'black'),
    wire('w6', 16, 3, 16, 1, 'black'),
  ],
});

// Half-wave rectifier: a 50 Hz sine (±5 V) through a diode charges a 100 µF capacitor (bottom half) that feeds a
// 1 kΩ load. CH1 shows the AC input, CH2 the DC output: the peak minus the diode's 0.7 V and the generator's 50 Ω
// drop, 3 to 3.5 V: the capacitor tops up at each peak and discharges into the load in between (a larger capacitor
// smooths it more).
const rectifier: Circuit = synced({
  parts: [
    part('gen', 'generator', 0, BEHIND, { waveform: 'sine', frequency: 50, amplitude: 5, offset: 0 }),
    part('osc', 'scope', 15, BEHIND, { tdiv: 0.005, trigLevel: 0 }),
    part('d', 'diode', 5, 5),
    part('r', 'resistor', 9, 7, { resistance: 1000 }),
    part('c', 'electrolytic', 15, 14, { capacitance: 1e-4 }),
    part('in', 'label', 5, 7, { name: 'IN' }),
    part('out', 'label', 9, 4, { name: 'OUT' }),
  ],
  wires: [
    lead('w1', 'gen.out', 5, 3, 'orange'), lead('w2', 'gen.gnd', 2, 1, 'black'),
    lead('w3', 'osc.ch1', 5, 4, 'orange'), lead('w4', 'osc.ch2', 9, 3, 'blue'), lead('w5', 'osc.gnd', 20, 1, 'black'),
    wire('w6', 13, 3, 13, 1, 'black'), wire('w7', 9, 6, 15, 10, 'orange'), wire('w8', 16, 10, 16, 1, 'black'),
  ],
});

// Zener regulator: 470 Ω from 9 V into a reversed 5.1 V Zener diode; the multimeter shows a steady 5.1 V across the
// 1 kΩ load. The Zener takes whatever current the load does not need.
const zener = (load = 1000): Circuit => withBattery({
  parts: [
    part('r', 'resistor', 3, 5, { resistance: 470 }),
    part('z', 'zener', 11, 6, { vz: 5.1 }, 2),
    part('rl', 'resistor', 7, 4, { resistance: load }),
    part('mv', 'multimeter', 21, BEHIND, { mode: 'V' }),
  ],
  wires: [
    wire('w1', 2, 0, 3, 3, 'red'), wire('w2', 11, 3, 11, 1, 'black'),
    lead('w3', 'mv.red', 7, 3, 'red'), lead('w4', 'mv.com', 11, 5, 'black'),
  ],
});

// PNP high-side switch: the emitter is on +9 V, the LED and its resistor go from the collector to ground. With the
// slide switch to the left, the base is pulled to ground through 10 kΩ and the LED lights; to the right, the base is
// at +9 V and the transistor is off.
const pnpSwitch = (position = 0): Circuit => withBattery({
  parts: [
    part('q', 'pnp', 9, 7, {}, 2),
    part('d', 'led', 9, 5, { color: 'red' }),
    part('r', 'resistor', 10, 6, { resistance: 470 }),
    part('rb', 'resistor', 8, 4, { resistance: 10000 }, 2),
    part('s', 'switch', 3, 6, { position }),
  ],
  wires: [
    wire('w1', 7, 3, 7, 0, 'red'), wire('w2', 14, 3, 14, 1, 'black'), wire('w3', 3, 3, 3, 1, 'black'),
    wire('w4', 5, 3, 5, 0, 'red'),
  ],
});

// Darlington pair: the first transistor's emitter drives the second one's base, so the gains multiply (about
// 300 × 300). Even through 1 MΩ, a few microamps of base current switch the LED fully on.
const darlington: Circuit = withBattery({
  parts: [
    part('r', 'resistor', 3, 4, { resistance: 470 }),
    part('d', 'led', 7, 7, { color: 'green' }),
    part('q2', 'transistor', 8, 5),
    part('q1', 'transistor', 12, 5),
    part('rb', 'resistor', 13, 6, { resistance: 1e6 }),
  ],
  wires: [
    wire('w1', 2, 0, 3, 3, 'red'), wire('w2', 10, 3, 10, 1, 'black'),
    wire('w3', 12, 4, 8, 4, 'blue'), wire('w4', 14, 7, 9, 7, 'orange'), wire('w5', 17, 3, 17, 0, 'red'),
  ],
});

// NE555 astable: R1 1 kΩ (+ to DIS), R2 47 kΩ (DIS to THR/TRIG), C 10 µF: the LED blinks at
// f ≈ 1.44 / ((R1 + 2·R2)·C) ≈ 1.5 Hz. A jumper over the chip joins THR (6) and TRIG (2); RESET (4) goes to +.
const blinker: Circuit = withBattery({
  parts: [
    part('u', 'ne555', 14, 10),
    part('r1', 'resistor', 11, 5, { resistance: 1000 }),
    part('r2', 'resistor', 15, 4, { resistance: 47000 }),
    part('c', 'electrolytic', 19, 7, { capacitance: 1e-5 }),
    part('r3', 'resistor', 16, 13, { resistance: 470 }),
    part('d', 'led', 20, 11),
  ],
  wires: [
    wire('w1', 14, 3, 14, 0, 'red'), wire('w2', 11, 3, 11, 0, 'red'), wire('w3', 16, 6, 19, 6, 'orange'),
    wire('w4', 16, 5, 15, 11, 'orange'), wire('w5', 20, 3, 20, 1, 'black'), wire('w6', 14, 14, 14, 17, 'black'),
    wire('w7', 17, 14, 17, 16, 'red'), wire('w8', 21, 14, 21, 17, 'black'),
    wire('w9', 29, 0, 29, 16, 'red'), wire('w10', 28, 1, 28, 17, 'black'),
  ],
});

// The NE555 blinker with a knob: R2 is 4.7 kΩ in series with a 100 kΩ potentiometer (its wiper and one end). With 1 µF
// a blink takes 0.007 to 0.15 s of simulated time: about a second on the screen at the speed the page starts with
// (100 ms of simulated time a second). The first visit starts with this circuit.
const knobBlinker: Circuit = withBattery({
  parts: [
    part('u', 'ne555', 14, 10),
    part('r1', 'resistor', 11, 5, { resistance: 1000 }),
    part('r2', 'resistor', 16, 5, { resistance: 4700 }),
    part('pot', 'potentiometer', 20, 7, { rTotal: 100000, position: 0.5 }),
    part('c', 'capacitor', 11, 12, { capacitance: 1e-6 }),
    part('r3', 'resistor', 16, 13, { resistance: 470 }),
    part('d', 'led', 20, 11),
  ],
  wires: [
    wire('w1', 14, 3, 14, 0, 'red'), wire('w2', 11, 3, 11, 0, 'red'), wire('w3', 15, 3, 21, 3, 'orange'),
    wire('w4', 16, 6, 15, 11, 'orange'), wire('w5', 11, 14, 11, 17, 'black'), wire('w6', 14, 14, 14, 17, 'black'),
    wire('w7', 17, 14, 17, 16, 'red'), wire('w8', 21, 14, 21, 17, 'black'),
    wire('w9', 29, 0, 29, 16, 'red'), wire('w10', 28, 1, 28, 17, 'black'),
    wire('w11', 13, 13, 15, 13, 'orange'),
  ],
});

// Op-amp non-inverting amplifier: a 100 Hz sine (1 V ± 0.2 V) at IN+ (pin 3), gain 1 + R2/R1 = 1 + 47k/10k = 5.7.
// R2 goes from OUT (pin 6, top row) over the center channel to IN− (pin 2), R1 from IN− to ground.
// CH1 shows the input, CH2 the output (5.7 V ± 1.14 V). The power supply gives the op-amp 9 V at V+ (pin 7).
const amplifier: Circuit = synced({
  parts: [
    part('psu', 'psu', -12, BEHIND, { voltage: 9 }),
    part('gen', 'generator', 0, BEHIND, { waveform: 'sine', frequency: 100, amplitude: 0.2, offset: 1 }),
    part('osc', 'scope', 15, BEHIND, { tdiv: 0.002, vdiv1: 0.5, vdiv2: 2, trigLevel: 1 }),
    part('u', 'opamp', 14, 10),
    part('r2', 'resistor', 11, 13, { resistance: 47000 }),
    part('r1', 'resistor', 15, 12, { resistance: 10000 }),
    part('out', 'label', 16, 3, { name: 'OUT' }),
  ],
  wires: [
    lead('w1', 'psu.pos', 1, 0, 'red'), lead('w2', 'psu.neg', 1, 1, 'black'),
    lead('w3', 'gen.out', 16, 14, 'orange'), lead('w4', 'gen.gnd', 3, 1, 'black'),
    lead('w5', 'osc.ch1', 16, 12, 'orange'), lead('w6', 'osc.ch2', 16, 5, 'blue'), lead('w7', 'osc.gnd', 22, 1, 'black'),
    wire('w8', 15, 3, 15, 0, 'red'), wire('w9', 11, 12, 11, 6, 'green'), wire('w13', 11, 4, 16, 4, 'green'),
    wire('w10', 17, 14, 17, 17, 'black'), wire('w11', 19, 14, 19, 17, 'black'), wire('w12', 29, 1, 29, 17, 'black'),
  ],
});

// LM311 night light: the photoresistor and 47 kΩ divide the supply at IN−, the potentiometer sets the threshold at
// IN+. In the dark the LDR's resistance rises, IN− goes above IN+ and the open-collector output pulls the LED on.
const nightLight311: Circuit = withBattery({
  parts: [
    part('u', 'lm311', 20, 10),
    part('r1', 'resistor', 21, 5, { resistance: 470 }, 2),
    part('d', 'led', 16, 7),
    part('r2', 'resistor', 26, 14, { resistance: 47000 }, 2),
    part('ldr', 'ldr', 22, 13, { light: 0.3 }),
    part('pot', 'potentiometer', 15, 11, { rTotal: 10000, position: 0.5 }),
  ],
  // The LED and its resistor go left from OUT (7), clear of the chip; the 47 kΩ passes under the photoresistor.
  wires: [
    wire('w1', 20, 3, 20, 0, 'red'), wire('w2', 16, 3, 16, 0, 'red'), wire('w3', 20, 14, 20, 17, 'black'),
    wire('w4', 23, 11, 24, 11, 'black'), wire('w5', 24, 10, 25, 1, 'black'), wire('w6', 16, 12, 21, 12, 'orange'),
    wire('w7', 15, 14, 15, 17, 'black'), wire('w8', 17, 14, 17, 16, 'red'),
    wire('w9', 28, 0, 28, 16, 'red'), wire('w10', 29, 1, 29, 17, 'black'), wire('w11', 26, 13, 26, 16, 'red'),
  ],
});

// 7805 regulator: 9 V in, a steady 5 V out for an LED with 330 Ω; the multimeter shows the output voltage.
const regulator: Circuit = withBattery({
  parts: [
    part('mv', 'multimeter', 21, BEHIND),
    part('u', 'l7805', 8, 12),
    part('r', 'resistor', 10, 14, { resistance: 330 }),
    part('d', 'led', 14, 12, { color: 'green' }),
  ],
  wires: [
    wire('w1', 2, 0, 2, 16, 'red'), wire('w2', 3, 1, 3, 17, 'black'),
    wire('w3', 8, 14, 8, 16, 'red'), wire('w4', 9, 14, 9, 17, 'black'), wire('w5', 15, 14, 15, 17, 'black'),
    lead('w6', 'mv.red', 10, 13, 'red'), lead('w7', 'mv.com', 9, 13, 'black'),
  ],
});

// RGB LED (common cathode): each potentiometer sets the current of one color through its own 220 Ω resistor,
// the colors mix in the diffused lens. Turn a knob toward its first leg for more of that color.
const rgb: Circuit = withBattery({
  parts: [
    ...[1, 5, 9].map((x, k) => part(`p${'rgb'[k]}`, 'potentiometer', x, 6, { rTotal: 1000, position: [0.1, 1, 0.3][k] })),
    ...[2, 6, 10].map((x, k) => part(`r${'rgb'[k]}`, 'resistor', x, 7, { resistance: 220 }, 1)),
    part('d', 'rgbled', 14, 10),
  ],
  wires: [
    wire('w1', 1, 3, 2, 0, 'red'), wire('w2', 5, 3, 5, 0, 'red'), wire('w3', 9, 3, 9, 0, 'red'),
    wire('w4', 2, 12, 14, 12, 'orange'), wire('w5', 6, 13, 16, 13, 'green'), wire('w6', 10, 14, 17, 14, 'blue'),
    wire('w7', 15, 12, 15, 17, 'black'), wire('w8', 29, 1, 29, 17, 'black'),
  ],
});

// A transistor switches a relay; the relay's contacts switch the motor. The 100 Ω resistor drops the 9 V to the
// coil's 5 V. The 1N4148 across the coil catches the voltage spike when the coil switches off (remove it and see
// the warning). Hold the button: the relay clicks over from NC to NO and the motor spins up.
const relay: Circuit = withBattery({
  parts: [
    part('r', 'resistor', 10, 4, { resistance: 100 }),
    part('d', 'diode', 18, 5, {}, 2),
    part('k', 'relay', 14, 7),
    part('q', 'transistor', 18, 4),
    part('rb', 'resistor', 19, 5, { resistance: 10000 }),
    part('s', 'button2', 23, 6),
    part('m', 'motor', 26, 14, {}, 2),
  ],
  wires: [
    wire('w1', 10, 3, 10, 0, 'red'), wire('w2', 20, 3, 20, 1, 'black'), wire('w3', 25, 5, 25, 0, 'red'),
    wire('w4', 28, 0, 28, 16, 'red'), wire('w5', 29, 1, 29, 17, 'black'),
    wire('w6', 14, 12, 14, 16, 'red'), wire('w7', 18, 11, 26, 11, 'orange'), wire('w8', 24, 12, 19, 17, 'black'),
  ],
});

// ── Circuits on more than one breadboard. Holes of the second board are the first board's shifted by BOARD_STEP
// (to the right) or BOARD_H (below); wires go from board to board like any other wire.
const R = BOARD_STEP;

// A 7805 on the first board turns the 9 V battery into 5 V; one wire takes the 5 V to the rails of the second board,
// where three LEDs, each with its own 330 Ω resistor, light up ((5 V − 2 V) / 330 Ω ≈ 9 mA).
const twoBoardsPower: Circuit = withBattery({
  boards: [{ x: 0, y: 0 }, { x: R, y: 0 }],
  parts: [
    part('u', 'l7805', 8, 12),
    part('out', 'label', 10, 13, { name: 'OUT' }),
    ...['red', 'green', 'yellow'].flatMap((color, k) => [
      part(`r${k}`, 'resistor', R + 9 * k + 3, 5, { resistance: 330 }),
      part(`d${k}`, 'led', R + 9 * k + 7, 7, { color }),
    ]),
  ],
  wires: [
    wire('w1', 2, 0, 2, 16, 'red'), wire('w2', 3, 1, 3, 17, 'black'),
    wire('w3', 8, 14, 8, 16, 'red'), wire('w4', 9, 14, 9, 17, 'black'),
    wire('w5', 10, 11, R + 1, 0, 'orange'), wire('w6', 4, 1, R + 4, 1, 'black'),
    ...[0, 1, 2].flatMap((k) => [
      wire(`a${k}`, R + 9 * k + 2, 0, R + 9 * k + 3, 3, 'orange'),
      wire(`b${k}`, R + 9 * k + 8, 3, R + 9 * k + 8, 1, 'black'),
    ]),
  ],
});

// The NE555 blinker on the first board; its output (pin 3) also drives a transistor stage on the second board
// through 10 kΩ, so the green LED there blinks together with the red one.
const twoBoardsBlinker = (): Circuit => {
  const c = structuredClone(blinker);
  c.boards = [{ x: 0, y: 0 }, { x: R, y: 0 }];
  c.parts.push(
    part('r4', 'resistor', R + 3, 4),
    part('d2', 'led', R + 7, 7, { color: 'green' }),
    part('q', 'transistor', R + 8, 5),
    part('rb', 'resistor', R + 9, 6, { resistance: 10000 }),
  );
  c.wires.push(
    wire('w11', 26, 0, R + 1, 0, 'red'), wire('w12', 27, 1, R + 4, 1, 'black'),
    wire('w13', R + 2, 0, R + 3, 3, 'red'), wire('w14', R + 10, 3, R + 10, 1, 'black'),
    wire('w15', 16, 12, R + 13, 3, 'orange'),
  );
  return c;
};

// The RC low-pass filter of the generator example with the capacitor on a second board below the first one.
// Both boards share the ground: the first board's bottom − rail is wired to the second board's top − rail.
const twoBoardsFilter = (): Circuit => {
  const c = structuredClone(filter);
  const B = BOARD_H;
  c.boards = [{ x: 0, y: 0 }, { x: 0, y: B }];
  c.parts.find((p) => p.id === 'c')!.y += B;
  c.wires = c.wires.filter((w) => w.id !== 'w6');
  c.wires.push(
    wire('w6', 14, 6, 14, B + 3, 'blue'), wire('w7', 16, B + 3, 16, B + 1, 'black'),
    wire('w8', 28, 1, 28, 17, 'black'), wire('w9', 22, 17, 22, B + 1, 'black'),
  );
  return c;
};

// A heavy circuit for testing speed: 10 boards (5 across, 2 down), each with an NE555 blinker (its own blink rate)
// and two more LEDs on its rails. The 9 V battery feeds the first board; each board in the top row takes the supply
// from the rails of the one on its left, each board in the bottom row from the bottom rails of the one above it.
// About 110 parts, 10 timers switching on their own.
const tenBoards = (): Circuit => {
  const B = BOARD_H;
  const parts: PartInst[] = [];
  const wires: Wire[] = [];
  const boards = Array.from({ length: 10 }, (_, k) => ({ x: (k % 5) * R, y: Math.floor(k / 5) * B }));
  const colors = ['red', 'green', 'yellow'];
  boards.forEach((b, k) => {
    const at = (x: number, y: number) => [b.x + x, b.y + y] as const;
    const P = (id: string, type: string, x: number, y: number, p = {}) => parts.push(part(`${id}_${k + 1}`, type, ...at(x, y), p));
    const W = (id: string, ax: number, ay: number, bx: number, by: number, color: string) => wires.push(wire(`${id}_${k + 1}`, ...at(ax, ay), ...at(bx, by), color));
    // The blinker (as in Analog ICs → NE555 LED blinker), slower on each next board.
    P('u', 'ne555', 14, 10);
    P('r1', 'resistor', 11, 5, { resistance: 1000 });
    P('r2', 'resistor', 15, 4, { resistance: Math.round(47000 * (1 + 0.25 * k)) });
    P('c', 'electrolytic', 19, 7, { capacitance: 1e-5 });
    P('r3', 'resistor', 16, 13, { resistance: 470 });
    P('d', 'led', 20, 11, { color: colors[k % colors.length] });
    W('w1', 14, 3, 14, 0, 'red'); W('w2', 11, 3, 11, 0, 'red'); W('w3', 16, 6, 19, 6, 'orange');
    W('w4', 16, 5, 15, 11, 'orange'); W('w5', 20, 3, 20, 1, 'black'); W('w6', 14, 14, 14, 17, 'black');
    W('w7', 17, 14, 17, 16, 'red'); W('w8', 21, 14, 21, 17, 'black');
    W('w9', 29, 0, 29, 16, 'red'); W('w10', 28, 1, 28, 17, 'black');
    // Two LEDs that stay lit: one on the top rails, one on the bottom rails.
    P('ra', 'resistor', 23, 5, { resistance: 1000 });
    P('da', 'led', 27, 7, { color: 'green' });
    W('wa1', 22, 0, 23, 3, 'red'); W('wa2', 28, 3, 26, 1, 'black');
    P('rb', 'resistor', 23, 12, { resistance: 1000 });
    P('db', 'led', 27, 13, { color: 'yellow' });
    W('wb1', 23, 14, 22, 16, 'red'); W('wb2', 28, 14, 26, 17, 'black');
    // The supply: from the board on the left (top row) or from the one above (bottom row).
    if (k >= 5) {
      wires.push(wire(`vp_${k + 1}`, b.x + 3, b.y - B + 16, b.x + 2, b.y, 'red'), wire(`vn_${k + 1}`, b.x + 4, b.y - B + 17, b.x + 3, b.y + 1, 'black'));
    } else if (k > 0) {
      wires.push(wire(`vp_${k + 1}`, b.x - R + 25, b.y, b.x + 2, b.y, 'red'), wire(`vn_${k + 1}`, b.x - R + 25, b.y + 1, b.x + 2, b.y + 1, 'black'));
    }
  });
  return withBattery({ boards, parts, wires });
};

const copy = (c: Circuit) => () => structuredClone(c);
/** The circuit of the first visit: it works by itself, and its knob invites to change something. */
export const starter = copy(knobBlinker);
/** Circuits menu: its sections in menu order, each with its examples. */
const MENU: [group: string, examples: [name: string, circuit: () => Circuit][]][] = [
  ['Basics', [
    ['LED with resistor', () => led()],
    ['Potentiometer dimmer', copy(dimmer)],
    ['RC charging (capacitor and LED)', copy(rc)],
    ['Multimeter: LED current and voltage', copy(meters)],
    ['Voltage divider (multimeter)', copy(divider)],
    ['RGB LED: mixing colors with potentiometers', copy(rgb)],
  ]],
  ['Transistors', [
    ['Transistor switch (button)', () => transistor()],
    ['Push button with pull-down resistor (MOSFET)', () => pulldown()],
    ['Night light (photoresistor and transistor)', () => nightLight()],
    ['PNP high-side switch', () => pnpSwitch()],
    ['Darlington pair', copy(darlington)],
    ['Relay with a transistor and a flyback diode (motor)', copy(relay)],
  ]],
  ['Filters and power', [
    ['Signal generator and oscilloscope (RC filter)', copy(filter)],
    ['RC high-pass filter (generator and oscilloscope)', copy(highpass)],
    ['Half-wave rectifier with smoothing capacitor', copy(rectifier)],
    ['Zener voltage regulator (5.1 V)', () => zener()],
    ['7805 voltage regulator (multimeter)', copy(regulator)],
    ['LM2596 step-down converter: 12 V to 5 V', copy(buck())],
  ]],
  ['Analog ICs', [
    ['NE555 LED blinker', copy(blinker)],
    ['NE555 LED blinker with a speed knob (potentiometer)', copy(knobBlinker)],
    ['Op-amp amplifier (generator and oscilloscope)', copy(amplifier)],
    ['LM311 night light (photoresistor)', copy(nightLight311)],
  ]],
  ['Digital', DIGITAL_EXAMPLES.map((ex) => [ex.name, ex.circuit])],
  ['Microcontrollers', MCU_EXAMPLES.map((ex) => [ex.name, ex.circuit])],
  ['Buses, servo and sensors', Object.values(BUS_EXAMPLES).flat().map((ex) => [ex.name, ex.circuit])],
  ['Displays, LEDs, keys and motors', MODULE_EXAMPLES.map((ex) => [ex.name, ex.circuit])],
  ['FPGA', FPGA_EXAMPLES.map((ex) => [ex.name, ex.circuit])],
  ['More breadboards', [
    ['Two boards: 5 V regulator feeds an LED board', copy(twoBoardsPower)],
    ['Two boards: NE555 blinker drives a transistor stage', twoBoardsBlinker],
    ['Two boards, one below the other: RC filter (oscilloscope)', twoBoardsFilter],
    ['Ten boards: 10 NE555 blinkers (heavy, for testing speed)', tenBoards],
  ]],
];
/** `heavy`: an example for testing speed (left out of the slowest unit tests). */
export const EXAMPLES: { name: string; group: string; circuit: () => Circuit; heavy?: boolean }[] = MENU.flatMap(([group, list]) =>
  list.map(([name, circuit]) => ({ name, group, circuit, ...(circuit === tenBoards && { heavy: true }) })),
);
export const fixtures = { led, transistor, dimmer, rc, filter, meters, divider, pulldown, nightLight, highpass, rectifier, zener, pnpSwitch, darlington, blinker, knobBlinker, amplifier, nightLight311, regulator, rgb, relay, twoBoardsPower, twoBoardsBlinker, twoBoardsFilter, tenBoards };
