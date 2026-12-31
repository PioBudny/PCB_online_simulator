// Power conversion and signal chips: switching regulators and controllers (LM2596, MC34063, TL494, UC3842 family), a
// charger module (TP4056), half-bridge drivers, a dual MOSFET, the CD4046 PLL, the LM13700, a varactor diode, 5 W Zener
// diodes and an inrush limiter. The clocked ones run on engine/switcher.ts.
import { dip, real } from './analog';
import { modelParam, withModels, type Model } from './models';
import { board2d, board3d, type Board } from './modules';
import { do201, twoLegs } from './power';
import { to220, printed, TO220_BOX } from './semis';
import { leg, type Param, type Params, type PartDef, type SimElement, type Solid } from './types';

const R = (a: string, b: string, resistance: number): SimElement => ({ kind: 'resistor', pins: [a, b], params: { resistance } });
/** A voltage (from the first pin to the second) or a current (from the first through it to the second) by a formula of `x0`, `x1`… */
const V = (pins: string[], expr: string): SimElement => ({ kind: 'bsource', pins, params: { mode: 'v', expr } });
const I = (pins: string[], expr: string): SimElement => ({ kind: 'bsource', pins, params: { mode: 'i', expr } });
const npn = (c: string, b: string, e: string, betaF = 120): SimElement => ({ kind: 'bjt_npn', pins: [c, b, e], params: { Is: 1e-13, betaF, betaR: 1, nF: 1, nR: 1, earlyVoltage: 100 } });
const NC: [string, string] = ['NC (not connected)', 'not connected inside'];
const PLUS = 'to +', MINUS = 'to −';
const POWER_WORDS = ['przetwornica', 'zasilacz', 'impulsowa', 'switching', 'converter', 'buck', 'boost', 'Schaltregler', 'convertisseur', 'convertidor', 'convertitore'];
const SHORT_STEP = 2.5e-7;

// ---- Step-down regulator ----

const HOW: Param = { label: 'Simulation', options: [['average', 'fast: average voltages, no ripple'], ['switching', 'every switching cycle (slow)']] };
const buckSim = (vref: number, rfb: number) => (p: Params): SimElement[] => [{ kind: p.how === 'switching' ? 'lm2596' : 'lm2596avg', pins: ['vin', 'out', 'gnd', 'fb', 'off'], params: { vref, rfb } }];
const buck = (suffix: string, volts: number) => real(`LM2596T-${suffix}`, volts ? `step-down converter, ${volts} V 3 A` : 'step-down converter, adjustable from 1.23 V, 3 A', 'TO-220-5', buckSim(volts || 1.23, volts ? 1e4 : 1e8), {
  aka: [`LM2596-${suffix}`, `LM2596S-${suffix}`], values: '4.5–40 V in, 150 kHz', max: { amps: 3 }, omits: ['soft start', 'thermal shutdown'],
});
const buckModels = [buck('ADJ', 0), buck('3.3', 3.3), buck('5.0', 5), buck('12', 12)];
const shift = (s: Solid, dx: number): Solid => ('lead' in s ? { ...s, lead: s.lead.map(([x, y, z]) => [x + dx, y, z]) } : 'prism' in s ? { ...s, prism: s.prism.map(([x, y]) => [x + dx, y]) } : { ...s, at: [s.at[0] + dx, s.at[1], s.at[2]] }) as Solid;
export const lm2596 = withModels<PartDef>({
  type: 'lm2596', name: 'Step-down converter (LM2596)', ref: 'u', group: 'Integrated circuits', words: [...POWER_WORDS, 'step-down', 'obniżająca'],
  symbol: "<rect x='1' y='-0.9' width='2' height='1.6'/><path d='M0 -0.2H1M3 -0.2H4M2 0.7V1.3M1.4 0.2V-0.4H1.8V0.2H2.2V-0.4H2.6V0.2'/>",
  // From the front: the coil goes from OUT to the output, a Schottky diode from − to OUT, a capacitor at the output.
  pins: ([['vin', 'VIN (+)', 'supply, 4.5–40 V'], ['out', 'OUT (switch)', 'to the coil and the cathode of a Schottky diode'], ['gnd', 'GND (−)', MINUS], ['fb', 'FB (feedback)', 'to the output voltage; adjustable type: to a divider that gives 1.23 V'], ['off', 'ON/OFF', 'to −: on, above 1.3 V: off']] as const)
    .map(([id, name, does], x) => ({ id, x, y: 0, name, does })),
  models: buckModels,
  params: { model: modelParam(buckModels), how: HOW },
  defaults: { model: 'LM2596T-ADJ', how: 'average' },
  sim: () => [], label: () => '',
  maxStep: (p) => (p.how === 'switching' ? SHORT_STEP : 1e-3),
  box: [TO220_BOX[0] + 1, TO220_BOX[1], TO220_BOX[2] + 1, TO220_BOX[3]],
  art: {
    '2d': (p, v) => `<path d="M0 0V-0.6L0.6 -1M4 0V-0.6L3.4 -1" stroke="#a8a8a8" stroke-width="0.24" fill="none"/><g transform="translate(1 0)">${to220('LM2596', String(p.model).split('-')[1])['2d'](p, v)}</g>`,
    '3d': (p, v) => [leg(0, 0, 0.8, [0.6, 0, 1.3]), leg(4, 0, 0.8, [3.4, 0, 1.3]), ...to220('LM2596', String(p.model).split('-')[1])['3d'](p, v).map((s) => shift(s, 1))],
  },
});

// ---- Controllers for circuits of your own ----

const OSC_OMITS = ['temperature effects', 'delays inside the chip'];
const step = { maxStep: () => SHORT_STEP };
export const mc34063 = dip('mc34063', 'DC/DC converter (MC34063)', 'DC/DC', [
  ['SWC (switch collector)', 'collector of the output switch, up to 1.5 A'], ['SWE (switch emitter)', 'emitter of the output switch: to − or to the coil'], ['CT (timing capacitor)', 'a capacitor to − sets the frequency (470 pF: about 50 kHz)'], ['GND (−)', MINUS],
  ['CII (feedback)', 'to a divider that gives 1.25 V at the wanted output'], ['VCC (+, 3–40 V)', PLUS], ['IPK (peak current)', 'to the coil side of the current-sense resistor (0.3 V ends the pulse)'], ['DRC (driver collector)', 'collector of the driver: to SWC or through a resistor to +'],
], [real('MC34063A', 'DC/DC converter: step-down, step-up or inverting, 1.5 A switch', 'DIP-8', () => [
  { kind: 'mc34063', pins: ['6', '4', '3', '5', '7', '~b', '2'], params: {} },
  npn('8', '~b', '~e', 80), R('~e', '2', 100), npn('1', '~e', '2', 80),
], { aka: ['MC34063', 'MC34063AP1', 'MC33063A'], values: '3–40 V, up to 100 kHz', omits: OSC_OMITS, max: { amps: 1.5 } })], { words: [...POWER_WORDS, 'step-up', 'step-down', 'podwyższająca'], ...step });

/** Error amplifier: its output can only push the feedback pin up. */
const errorAmp = (plus: string, minus: string): SimElement => ({ kind: 'erramp', pins: [plus, minus, '3', '7'], params: { gm: 0.1, up: 0.004, down: 0, offset: 0, high: 4.5, low: 0 } });
export const tl494 = dip('tl494', 'PWM controller (TL494)', 'PWM', [
  ['1IN+ (amplifier 1)', 'the pulses get shorter when this is above 1IN−'], ['1IN− (amplifier 1)', 'the reference for 1IN+'], ['FB (feedback)', 'output of both amplifiers: 0.5 V full pulses, 3.5 V none'], ['DTC (dead time)', '0 V: full pulses, 3 V: none'],
  ['CT (timing capacitor)', 'a capacitor to −: with RT it sets the frequency, 1.1 / (RT · CT)'], ['RT (timing resistor)', 'a resistor to − (1.8–500 kΩ)'], ['GND (−)', MINUS], ['C1 (collector 1)', 'collector of output 1, up to 200 mA'],
  ['E1 (emitter 1)', 'emitter of output 1'], ['E2 (emitter 2)', 'emitter of output 2'], ['C2 (collector 2)', 'collector of output 2, up to 200 mA'], ['VCC (+, 7–40 V)', PLUS], ['OUTPUT CTRL', 'to −: both outputs together, to REF: in turns'], ['REF (5 V)', 'reference voltage, up to 10 mA'],
  ['2IN− (amplifier 2)', 'the reference for 2IN+'], ['2IN+ (amplifier 2)', 'the pulses get shorter when this is above 2IN−'],
], [real('TL494', 'PWM controller with two outputs and two error amplifiers', 'DIP-16', () => [
  { kind: 'tl494', pins: ['12', '7', '5', '6', '3', '4', '13', '14', '~b1', '9', '~b2', '10'], params: {} },
  errorAmp('1', '2'), errorAmp('16', '15'), ...['1', '2', '15', '16'].map((q) => R(q, '7', 1e7)),
  npn('8', '~b1', '9'), npn('11', '~b2', '10'),
], { aka: ['TL494CN', 'KA7500', 'KA7500B', 'IR3M02'], values: '7–40 V, 1–300 kHz', omits: OSC_OMITS, max: { amps: 0.2 } })], { words: POWER_WORDS, ...step });

const uc = (id: string, start: number, stop: number, half: number, aka: string[]) => real(id, `current-mode PWM controller, starts at ${start} V, pulses up to ${half ? 50 : 100} %`, 'DIP-8', () => [
  { kind: 'uc384x', pins: ['7', '5', '1', '3', '4', '6', '8'], params: { start, stop, half } },
  // The error amplifier pulls hard down and only weakly up.
{ kind: 'erramp', pins: ['5', '2', '1', '5'], params: { gm: 0.05, up: 0.001, down: 0.006, offset: 2.5, high: 5, low: 0.1 } },
  R('2', '5', 1e7), R('1', '5', 1e6),
], { aka, values: `off below ${stop} V, 5 V reference`, omits: OSC_OMITS });
export const uc3843 = dip('uc3843', 'Current-mode PWM controller (UC3843)', 'PWM', [
  ['COMP', 'output of the error amplifier: a resistor and a capacitor to VFB'], ['VFB (feedback)', 'to a divider that gives 2.5 V at the wanted output'], ['ISENSE (current sense)', 'voltage of the current-sense resistor: 1 V at most'], ['RT/CT', 'a resistor to VREF and a capacitor to − : frequency 1.72 / (RT · CT)'],
  ['GND (−)', MINUS], ['OUTPUT', 'to the gate of the MOSFET, through about 10 Ω'], ['VCC (+)', PLUS], ['VREF (5 V)', 'reference voltage, up to 20 mA'],
], [uc('UC3843', 8.4, 7.6, 0, ['UC3843A', 'UC3843BN', 'KA3843']), uc('UC3842', 16, 10, 0, ['UC3842A', 'UC3842BN', 'KA3842']), uc('UC3844', 16, 10, 1, ['UC3844BN']), uc('UC3845', 8.4, 7.6, 1, ['UC3845BN'])], { words: [...POWER_WORDS, 'flyback'], ...step });

// ---- Half-bridge drivers: the upper gate is driven from the capacitor between VB and VS ----

const GATE_OMITS = ['switching times', 'dead time'];
const GATES = ['sterownik', 'bramki', 'półmostek', 'mostek', 'half bridge', 'gate driver', 'bootstrap', 'Halbbrücke', 'demi-pont', 'medio puente', 'semiponte'];
const VS: [string, string] = ['VS', 'to the point between the two MOSFETs'], VB: [string, string] = ['VB', 'through a diode to VCC, and a capacitor (1 µF) to VS'];
const HO: [string, string] = ['HO (upper output)', 'to the gate of the upper MOSFET'], LO: [string, string] = ['LO (lower output)', 'to the gate of the lower MOSFET'];
export const ir2104 = dip('ir2104', 'Half-bridge driver (one input)', 'IR', [
  ['VCC (+, 10–20 V)', PLUS], ['IN (input)', 'high: upper MOSFET on, low: lower one'], ['SD (shutdown)', 'low switches both off'], ['COM (−)', MINUS], LO, VS, HO, VB,
], [real('IR2104', 'half-bridge driver, one input, 600 V', 'DIP-8', () => [{ kind: 'halfbridge', pins: ['1', '4', '5', '6', '7', '8', '2', '', '3', '4', ''], params: { one: 1 } }], { aka: ['IR2104PBF', 'IRS2104'], values: '130 mA up, 270 mA down', omits: GATE_OMITS })], { words: GATES });
export const ir2110 = dip('ir2110', 'Half-bridge driver (two inputs)', 'IR', [
  LO, ['COM (−)', MINUS], ['VCC (+, 10–20 V)', PLUS], NC, VS, VB, HO,
  NC, ['VDD (logic +)', 'supply of the inputs, 3.3–20 V'], ['HIN (upper input)', 'high: upper MOSFET on'], ['SD (shutdown)', 'high switches both off'], ['LIN (lower input)', 'high: lower MOSFET on'], ['VSS (logic −)', MINUS], NC,
], [real('IR2110', 'half-bridge driver, two inputs, 500 V', 'DIP-14', () => [{ kind: 'halfbridge', pins: ['3', '2', '1', '5', '7', '6', '10', '12', '11', '13', '9'], params: { one: 0 } }, R('9', '13', 1e5), R('13', '2', 1)], { aka: ['IR2110PBF', 'IR2113'], values: '2 A', omits: GATE_OMITS })], { words: GATES });

// ---- Li-ion battery: charger module, protection MOSFETs ----

const nmos = (d: string, g: string, s: string): SimElement[] => [{ kind: 'nmos', pins: [d, g, s], params: { vto: 0.9, k: 20, lambda: 0.01 } }, { kind: 'diode', pins: [s, d], params: { vf: 0.8 } }];
export const fs8205 = dip('fs8205', 'MOSFET (N), dual, common drain', '8205', [
  ['drain (D1, D2)', 'both drains are joined'], ['source 1 (S1)', 'to − of the battery'], ['source 1 (S1)', 'joined with pin 2'], ['gate 1 (G1)', 'control: on above about 1 V (no current)'],
  ['gate 2 (G2)', 'control: on above about 1 V (no current)'], ['source 2 (S2)', 'to − of the load'], ['source 2 (S2)', 'joined with pin 7'], ['drain (D1, D2)', 'joined with pin 1'],
], [real('FS8205A', 'two N-channel MOSFETs with common drain, 20 V 6 A', 'TSSOP-8 adapter', () => [
  ...nmos('1', '4', '2'), ...nmos('1', '5', '7'), R('1', '8', 0.005), R('2', '3', 0.005), R('6', '7', 0.005), R('4', '2', 1e8), R('5', '7', 1e8),
], { aka: ['FS8205', 'DW8205'], values: 'about 25 mΩ at 4.5 V', omits: ['gate and junction capacitances (switching speed)', 'temperature effects', 'breakdown'], max: { amps: 6 } })],
{ group: 'Semiconductors', words: ['tranzystor', 'zabezpieczenie', 'akumulator', 'ochrona', 'protection', 'Li-ion'], ref: 'q' });

const PROG: [number, string][] = [[1000, '1 A (R_PROG 1.2 kΩ)'], [500, '500 mA (2.4 kΩ)'], [250, '250 mA (4.8 kΩ)'], [130, '130 mA (10 kΩ)']];
const chargePins: PartDef['pins'] = ([['in+', 'IN+', 'to +5 V', 0, 0], ['in-', 'IN−', 'ground (−)', 5, 0], ['out+', 'OUT+', '+ of the load', 0, -9], ['b+', 'B+', '+ of the Li-ion cell', 2, -9], ['b-', 'B−', '− of the Li-ion cell', 3, -9], ['out-', 'OUT−', '− of the load', 5, -9]] as const)
  .map(([id, name, does, x, y]) => ({ id, x, y, name, does, tag: name }));
const chargeBoard: Board = { pins: chargePins,
  smd: [{ k: 'R', x: 0.4, y: -4.8, v: true }, { k: 'R', x: 0.4, y: -3.5, v: true }, { k: 'C', x: 4.6, y: -4.8, v: true }, { k: 'C', x: 4.6, y: -3.5, v: true }, { k: 'R', x: 0.9, y: -6, v: true }, { k: 'R', x: 4.1, y: -6, v: true }], area: [-0.85, -9.75, 6.7, 11], color: '#1f4f9c', title: 'TP4056', at: [2.5, -1.9], chips: [[1.7, 0.2, 1.6, 1.05, '#c9ccd1'], [1.7, -5.2, 1.6, 2, '#1b1b1d'], [3.6, -7.2, 1.2, 0.7, '#1b1b1d'], [1.4, -7.2, 1.2, 0.7, '#1b1b1d']] };
/** Its two lamps: charging (red), full (blue). The current of element 0 tells which. */
const lamps = (p: Params, i: number, on: boolean): [number, number, string, boolean][] => [[4.6, -2.6, '#ff3b30', on && i > +p.current / 1e4], [4.6, -3.5, '#3b8cff', on && i <= +p.current / 1e4]];
const chargeModels = [real('TP4056', 'charger for one Li-ion cell, up to 1 A, with protection', '28 × 17 mm, 6 pins', (p) => [
  // Constant current up to 4.2 V, then as much as holds 4.2 V; a tenth of it into an empty cell.
  I(['in+', 'b+', 'in+', 'in-', 'b+', 'b-', 'in+', 'b+'], `limit(20*(4.2-v(x2,x3)),0,${+p.current / 1000})*(0.1+0.9*limit((v(x2,x3)-2.9)/0.05,0,1))*limit((v(x0,x1)-4)/0.2,0,1)*limit(v(x4,x5)/0.1,0,1)`),
  R('in+', 'in-', 2e3), R('in-', '~m', 0.001), R('~m', 'out-', 0.001),
  // The protection chip opens the way to − when the cell is nearly empty (2.4 V).
  V(['~on', 'b-', 'b+', 'b-'], 'u(v(x0,x1)-2.4)'),
  { kind: 'vswitch', pins: ['b-', '~m', '~on', 'b-'], params: { ron: 0.05, roff: 1e6, vt: 0.5, vh: 0 } }, { kind: 'diode', pins: ['b-', '~m'], params: { vf: 0.7 } }, R('b+', 'out+', 0.005),
], { aka: ['TC4056A', '03962A'], values: '4.5–6 V in, 4.2 V ± 1 %', omits: ['the end of charging at a tenth of the current', 'thermal shutdown'], max: { amps: 1 } })];
export const tp4056 = withModels<PartDef>({
  type: 'tp4056', name: 'Li-ion charger module', ref: 'chg', group: 'Sources', words: ['ładowarka', 'ładowanie', 'akumulator', 'Li-ion', '18650', 'charger', 'Ladegerät', 'chargeur', 'cargador', 'caricabatterie'],
  symbol: "<rect x='0.8' y='-1.1' width='2.4' height='2.2' rx='0.12'/><path d='M0 -0.6H0.8M0 0.6H0.8M3.2 -0.6H4M3.2 0.6H4M1.6 -0.5V0.5M2 -0.25V0.25M2.4 -0.5V0.5'/>",
  pins: chargePins, models: chargeModels, printedPins: true,
  params: { model: modelParam(chargeModels), current: { label: 'Charging current', options: PROG } }, defaults: { model: 'TP4056', current: 1000 },
  sim: () => [], label: () => '',
  box: [-0.85, -9.75, 5.85, 1.25],
  art: {
    '2d': (p, v) => board2d(chargeBoard) + lamps(p, v.i[0] ?? 0, (v.v['in+'] ?? 0) - (v.v['in-'] ?? 0) > 4).map(([x, y, c, on]) => `<rect x="${x - 0.3}" y="${y - 0.2}" width="0.6" height="0.4" fill="${on ? c : '#dfe3e6'}"/>`).join(''),
    '3d': (p, v) => [...board3d(chargeBoard), ...lamps(p, v.i[0] ?? 0, (v.v['in+'] ?? 0) - (v.v['in-'] ?? 0) > 4).map(([x, y, c, on]): Solid => ({ box: [0.6, 0.4, 0.3], at: [x, y, 1.85], color: on ? c : '#dfe3e6', ...(on && { glow: 1, lamp: true }) }))],
  },
});

// ---- PLL and transconductance amplifier ----

export const cd4046 = dip('cd4046', 'Phase-locked loop (CD4046)', 'PLL', [
  ['PHASE PULSES', 'high while the loop is locked (comparator II)'], ['PC1 OUT', 'comparator I: high when its inputs differ (XOR)'], ['COMP IN', 'from the oscillator, straight or through a divider'], ['VCO OUT', 'the oscillator: a square wave'], ['INHIBIT', 'high stops the oscillator: to −'], ['C1A', 'the capacitor to C1B sets the frequency'], ['C1B', 'the capacitor to C1A sets the frequency'], ['VSS (−)', MINUS],
  ['VCO IN', 'voltage that sets the frequency, from the loop filter'], ['SF OUT', 'follows VCO IN (10 kΩ to −)'], ['R1', 'a resistor to − : highest frequency about 1 / (R1 · C1)'], ['R2', 'a resistor to − : lowest frequency 1 / (R2 · C1); open: 0 Hz'], ['PC2 OUT', 'comparator II: to the loop filter'], ['SIG IN', 'the signal to follow'], ['ZENER', '5.4 V Zener diode to −'], ['VDD (+, 3–15 V)', PLUS],
], [real('CD4046B', 'phase-locked loop: oscillator set by a voltage, two phase comparators', 'DIP-16', () => [{ kind: 'cd4046', pins: [16, 8, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15].map(String), params: {} }],
  { aka: ['CD4046BE', 'CD4046', 'HEF4046'], values: 'up to about 50 kHz here', omits: ['the shape of the voltage at C1A and C1B', 'frequencies above 50 kHz'] })],
{ group: 'Digital', words: ['pętla fazowa', 'PLL', 'VCO', 'generator', 'phase-locked loop', 'Phasenregelschleife'], maxStep: () => 1e-6 });

const ota = (bias: string, diode: string, plus: string, minus: string, out: string, k: number): SimElement[] => [
  { kind: 'diode', pins: [bias, `~j${k}`], params: { vf: 0.6 } }, { kind: 'diode', pins: [`~j${k}`, `~s${k}`], params: { vf: 0.6 } }, R(`~s${k}`, '6', 10),
  I(['11', out, `~s${k}`, '6', plus, minus, '11', out, out, '6'], 'max(v(x0,x1)/10*tanh(v(x2,x3)/0.052),0)*limit((v(x4,x5)-0.7)/0.2,0,1)'),
  I([out, '6', `~s${k}`, '6', minus, plus, '11', out, out, '6'], 'max(v(x0,x1)/10*tanh(v(x2,x3)/0.052),0)*limit((v(x6,x7)-0.7)/0.2,0,1)'),
  { kind: 'diode', pins: [diode, plus], params: { vf: 0.6 } }, { kind: 'diode', pins: [diode, minus], params: { vf: 0.6 } }, R(plus, '6', 1e8), R(minus, '6', 1e8), R(out, '6', 1e9),
];
const buffer = (b: string, e: string, k: number) => [npn('11', b, `~d${k}`, 100), npn('11', `~d${k}`, e, 100), R(`~d${k}`, e, 1e5)];
const amp = (n: number): Record<string, [string, string]> => ({
  bias: [`I_ABC ${n}`, 'the current into this pin sets the gain (up to 2 mA, through a resistor)'], diode: [`diode bias ${n}`, 'less distortion with a current here; may stay open'], plus: [`IN+ ${n}`, 'output gives current when this is higher'], minus: [`IN− ${n}`, 'output takes current when this is higher'],
  out: [`OUT ${n} (current)`, 'a current: through a resistor to 0 V it makes a voltage'], bin: [`buffer ${n} input`, 'to the output, when the buffer is used'], bout: [`buffer ${n} output`, 'follows its input 1.4 V lower; needs a resistor to −'],
});
const [A1, A2] = [amp(1), amp(2)];
export const lm13700 = dip('lm13700', 'Transconductance amplifier (dual)', 'OTA', [
  A1.bias, A1.diode, A1.plus, A1.minus, A1.out, ['V− (−)', 'negative supply: to −'], A1.bin, A1.bout, A2.bout, A2.bin, ['V+ (+)', PLUS], A2.out, A2.minus, A2.plus, A2.diode, A2.bias,
], [real('LM13700', 'two amplifiers whose gain is set by a current, with buffers', 'DIP-16', () => [...ota('1', '2', '3', '4', '5', 1), ...ota('16', '15', '14', '13', '12', 2), ...buffer('7', '8', 1), ...buffer('10', '9', 2)],
  { aka: ['LM13700N', 'NE5517', 'LM13600'], values: 'gain 19 · I_ABC, ±5–18 V', omits: ['bandwidth and slew rate', 'offset and noise'] })], { words: ['wzmacniacz', 'transkonduktancyjny', 'OTA', 'VCA', 'VCF', 'amplifier'] });

// ---- Diodes and the inrush limiter ----

export const varactor: PartDef = withModels<PartDef>({
  type: 'varactor', name: 'Varactor diode', ref: 'd', group: 'Semiconductors', words: ['dioda', 'pojemnościowa', 'warikap', 'varicap', 'strojenie', 'tuning', 'Kapazitätsdiode'],
  symbol: "<path d='M0 0H1.4M2.2 0L1.4 -0.7V0.7ZM2.2 -0.7V0.7M2.5 -0.7V0.7M2.5 0H4'/>", box: [-0.1, -2.25, 2.1, -0.55],
  pins: [{ id: 'a', x: 0, y: 0, name: 'anode', does: MINUS }, { id: 'k', x: 2, y: 0, name: 'cathode', does: 'to + : the higher the voltage, the smaller the capacitance' }],
  sim: () => [], label: () => '', art: printed((p) => String(p.model)),
  models: ([['MV2109', 33, 4], ['BB112', 440, 1], ['MV2105', 15, 4]] as [string, number, number][]).map(([id, pf, at]) => {
    const m = id === 'BB112' ? 1.2 : 0.45;
    return real(id, `varactor diode, ${pf} pF at ${at} V`, 'TO-92', (): SimElement[] => [{ kind: 'varactor', pins: ['k', 'a'], params: { cj0: pf * 1e-12 * (1 + at / 0.75) ** m, m } }, { kind: 'diode', pins: ['a', 'k'], params: { vf: 0.7 } }], { omits: ['temperature effects', 'series resistance'] });
  }),
  params: {}, defaults: { model: 'MV2109' },
});
varactor.params = { model: modelParam(varactor.models!) };

const zeners5w: Model[] = ([['1N5333B', 3.3], ['1N5338B', 5.1], ['1N5344B', 8.2], ['1N5349B', 12], ['1N5352B', 15], ['1N5359B', 24], ['1N5369B', 51]] as [string, number][]).map(([id, v]) =>
  real(id, `Zener diode ${v} V, 5 W`, 'DO-201', () => [{ kind: 'zener_diode', pins: ['a', 'k'], params: { vf: 0.7, vz: v } }], { aka: [id.slice(0, -1)], omits: ['temperature effects'], max: { watts: 5 } }));
export const zener5w = twoLegs({
  type: 'zener5w', name: 'Zener diode (5 W)', ref: 'zener', words: ['dioda', 'Zenera', 'stabilizacyjna'], box: [1.15, -1.05, 4.85, 1.05], art: do201,
  pins: [{ id: 'a', x: 0, y: 0, name: 'anode', does: 'to − in a voltage reference' }, { id: 'k', x: 6, y: 0, name: 'cathode (banded side)', does: 'to + through a resistor: holds the Zener voltage' }],
  symbol: "<path d='M0 0H1.5M2.5 0H4M1.5 -0.7V0.7L2.5 0ZM2.3 -0.9L2.5 -0.7V0.7L2.7 0.9'/>",
}, zeners5w);

const ntc = (id: string, r25: number, amps: number, loss: number, heat: number) => real(id, `inrush limiter, ${r25} Ω cold, ${amps} A`, 'radial, 5.08 mm pitch', () => [{ kind: 'inrush', pins: ['a', 'b'], params: { r25, loss, heat } }], { values: 'warms up in about half a minute', omits: [], max: { amps } });
export const inrush = twoLegs({
  type: 'inrush', name: 'Inrush limiter (NTC)', ref: 'rt', group: 'Basic parts', words: ['termistor', 'NTC', 'ogranicznik', 'prąd rozruchowy', 'soft start', 'Heißleiter'], box: [-0.05, -2.75, 2.05, -0.6],
  symbol: "<rect x='1' y='-0.45' width='2' height='0.9'/><path d='M0 0H1M3 0H4M0.7 1H1.3L2.9 -1'/>",
  pins: [0, 2].map((x, k) => ({ id: 'ab'[k], x, y: 0, name: `leg ${k + 1}`, does: 'in series with the supply, either way round' })),
  art: {
    '2d': (p) => `
    <path d="M0 0 V-0.45 L0.4 -0.9 M2 0 V-0.45 L1.6 -0.9" stroke="#a8a8a8" stroke-width="0.12" fill="none" stroke-linejoin="round"/>
    <circle cx="1" cy="-1.7" r="1" fill="#2f5d43" stroke="#173524" stroke-width="0.06"/>
    <text x="1" y="-1.52" font-size="0.5" fill="#fff" text-anchor="middle" font-family="sans-serif">${String(p.model).slice(4)}</text>`,
    '3d': (p) => [
      leg(0, 0, 0.45, [0.5, 0, 1]), leg(2, 0, 0.45, [1.5, 0, 1]),
      { lathe: [[0, 0], [0.9, 0.03], [1, 0.15], [1, 0.45], [0.9, 0.57], [0, 0.6]], axis: 'y', at: [1, -0.3, 1.8], color: '#2f5d43' },
      { decal: String(p.model).slice(4), size: [1.4, 0.6], at: [1, 0.31, 1.8], facing: 'front', color: '#ffffff' },
    ],
  },
}, [ntc('NTC 5D-9', 5, 3, 0.011, 0.38), ntc('NTC 10D-9', 10, 2, 0.011, 0.35), ntc('NTC 5D-11', 5, 4, 0.013, 0.59)]);

export const CONVERTER_PANEL: PartDef[] = [lm2596, mc34063, tl494, uc3843, ir2104, lm13700];
export const CONVERTER_VARIANTS: PartDef[] = [ir2110, zener5w];
