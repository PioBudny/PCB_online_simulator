// More analog chips: quad op-amps, comparators, the double 555, regulators in other packages and for negative
// voltages, voltage references, drivers, an audio amplifier, optocouplers and temperature sensors.
import { getPartLibrary, setPartLibrary } from 'brownout';
import { chipIcon, dipArt, dipPins, lm317 } from './dip';
import { modelParam, withModels, type Model } from './models';
import { OPAMP_OMITS, opamps } from './opamp-models';
import { TO220_BOX, printed, to220 } from './semis';
import type { Param, Params, PartDef, SimElement } from './types';

const TO92_BOX: [number, number, number, number] = [-0.1, -2.25, 2.1, -0.55];
const modelId = (models: Model[]) => (p: Params) => String(p.model ?? models[0].id);
export const real = (id: string, about: string, pkg: string, sim: Model['sim'], o: Partial<Model> = {}): Model => ({ id, name: id, fidelity: 'datasheet', about, pkg, sim, ...o });

/** A chip in DIP: its pins as [name, what it does], its models. */
export function dip(type: string, name: string, icon: string, pins: [string, string][], models: Model[], o: Partial<PartDef> = {}): PartDef {
  const n = pins.length;
  const id = modelId(models);
  return withModels<PartDef>({
    type, name,
    group: 'Integrated circuits',
    ref: 'u',
    box: [-0.6, -3.05, n / 2 - 0.4, 0.05],
    symbol: chipIcon(icon),
    pins: dipPins(pins.map((p) => p[0]), pins.map((p) => p[1])),
    models,
    sim: () => [],
    label: () => '',
    art: { '2d': (p, v) => dipArt(n, id(p))['2d'](p, v), '3d': (p, v) => dipArt(n, id(p))['3d'](p, v) },
    ...o,
    params: { model: modelParam(models), ...o.params },
    defaults: { model: models[0].id, ...o.defaults },
  });
}
/** A chip with three legs (TO-92 or TO-220): pins [id, name, what it does] from left to right, seen from the front. */
export function three(type: string, name: string, icon: string, pins: [string, string, string][], models: Model[], o: Partial<PartDef> = {}): PartDef {
  const big = models[0].pkg === 'TO-220';
  const id = modelId(models);
  return withModels<PartDef>({
    type, name,
    group: 'Integrated circuits',
    ref: 'u',
    box: big ? TO220_BOX : TO92_BOX,
    symbol: `<rect x='1' y='-0.9' width='2' height='1.4'/><path d='M0 -0.2H1M3 -0.2H4M2 0.5V1.3'/><text x='2' y='0.05' text-anchor='middle' style='font-size:0.55px'>${icon}</text>`,
    pins: pins.map(([pin, label, does], x) => ({ id: pin, x, y: 0, name: label, does })),
    models,
    sim: () => [],
    label: () => '',
    art: big ? { '2d': (p, v) => to220(id(p))['2d'](p, v), '3d': (p, v) => to220(id(p))['3d'](p, v) } : printed(id),
    ...o,
    params: { model: modelParam(models), ...o.params },
    defaults: { model: models[0].id, ...o.defaults },
  });
}

// --- Op-amps, comparators, timers ---

const OPAMP_WORDS = ['wzmacniacz', 'operacyjny', 'opamp', 'amplifier'];
const inv = (x: string) => `op-amp ${x}: output goes down when this goes up`;
const non = (x: string) => `op-amp ${x}: output goes up when this goes up`;
export const opamp4 = dip('opamp4', 'Op-amp (quad)', 'OP ×4', [
  ['OUT A', 'output of op-amp A'], ['IN− A (inverting)', inv('A')], ['IN+ A (non-inverting)', non('A')], ['V+ (+)', 'to +'],
  ['IN+ B (non-inverting)', non('B')], ['IN− B (inverting)', inv('B')], ['OUT B', 'output of op-amp B'],
  ['OUT C', 'output of op-amp C'], ['IN− C (inverting)', inv('C')], ['IN+ C (non-inverting)', non('C')], ['V− (−)', 'negative supply: to −'],
  ['IN+ D (non-inverting)', non('D')], ['IN− D (inverting)', inv('D')], ['OUT D', 'output of op-amp D'],
], [
  // Two of the engine's own LM358, like the dual one.
  real('LM324', 'four LM358 op-amps in one chip: single supply 3–32 V, output down to 0 V', 'DIP-14', () => [
    { kind: 'lm358', pins: ['1', '2', '3', '11', '5', '6', '7', '4'], params: {} },
    { kind: 'lm358', pins: ['8', '9', '10', '11', '12', '13', '14', '4'], params: {} },
  ], { aka: ['LM324N', 'LM2902'], omits: OPAMP_OMITS, values: '1 MHz, 0.3 V/µs' }),
  ...opamps(['TL074', 'TL084', 'TL064', 'LM348', 'LM837', 'MCP604', 'MCP6004', 'LMV324', 'LMC6484', 'TLC2274'], 'DIP-14', [['3', '2', '4', '11', '1'], ['5', '6', '4', '11', '7'], ['10', '9', '4', '11', '8'], ['12', '13', '4', '11', '14']]),
], { words: [...OPAMP_WORDS, 'poczwórny', 'quad'] });

const COMP_WORDS = ['komparator', 'comparator'];
const COMP_OMITS = ['input bias and offset', 'response time'];
const low = 'output pulls low when IN− is above IN+';
const lets = 'output lets go when IN+ is above IN−';
const OC = 'pulls low or lets go: needs a pull-up resistor or a load to +';
const unit = (pins: string[]): SimElement => ({ kind: 'lm393', pins, params: {} });
const lm393Models = ([['LM393', ['LM393N', 'LM293']], ['LM2903', []]] as [string, string[]][]).map(([id, aka]) =>
  real(id, 'dual comparator, open-collector outputs, 2–36 V', 'DIP-8', () => [unit(['1', '2', '3', '4', '5', '6', '7', '8'])], { aka, omits: COMP_OMITS }));
export const lm393 = dip('lm393', 'Comparator (dual)', '393', [
  ['OUT A (open collector)', OC], ['IN− A (inverting)', low], ['IN+ A (non-inverting)', lets], ['GND (−)', 'to −'],
  ['IN+ B (non-inverting)', lets], ['IN− B (inverting)', low], ['OUT B (open collector)', OC], ['V+ (+)', 'to +'],
], lm393Models, { words: COMP_WORDS });
export const lm339 = dip('lm339', 'Comparator (quad)', '339', [
  ['OUT B (open collector)', OC], ['OUT A (open collector)', OC], ['V+ (+)', 'to +'], ['IN− A (inverting)', low], ['IN+ A (non-inverting)', lets], ['IN− B (inverting)', low], ['IN+ B (non-inverting)', lets],
  ['IN− C (inverting)', low], ['IN+ C (non-inverting)', lets], ['IN− D (inverting)', low], ['IN+ D (non-inverting)', lets], ['GND (−)', 'to −'], ['OUT D (open collector)', OC], ['OUT C (open collector)', OC],
], [['LM339', 'LM339N', 'LM239'], ['LM2901']].map(([id, ...aka]) => real(id, 'quad comparator, open-collector outputs, 2–36 V', 'DIP-14', () => [unit(['2', '4', '5', '12', '7', '6', '1', '3']), unit(['14', '8', '9', '12', '11', '10', '13', '3'])], { aka, omits: COMP_OMITS })), { words: COMP_WORDS });

const does555 = {
  DIS: 'shorted to − between pulses: empties the timing capacitor', THR: 'the pulse ends when it rises above ⅔ of VCC', CV: 'sets the thresholds; usually 10 nF to − or open',
  RESET: 'low stops the timer: tie to +', OUT: 'high (near VCC) during a pulse, low otherwise', TRIG: 'a pulse starts when it falls below ⅓ of VCC',
};
const half = (n: number, order: (keyof typeof does555)[]) => order.map((k): [string, string] => [`${n} ${k}`, does555[k]]);
export const ne556 = dip('ne556', 'NE556 dual timer', '556', [
  ...half(1, ['DIS', 'THR', 'CV', 'RESET', 'OUT', 'TRIG']), ['GND (−)', 'to −'],
  ...half(2, ['TRIG', 'OUT', 'RESET', 'CV', 'THR', 'DIS']), ['VCC (+, 4.5–16 V)', 'to +'],
], [real('NE556', 'two 555 timers in one chip', 'DIP-14', () => [['7', '6', '5', '4', '3', '2', '1', '14'], ['7', '8', '9', '10', '11', '12', '13', '14']].map((pins) => ({ kind: 'ne555', pins, params: {} })), { aka: ['LM556', 'SA556'] })], { words: ['timer', '556', 'generator'] });

// --- Voltage regulators and references ---

const REG_WORDS = ['stabilizator', 'regulator napięcia', 'regulator', 'LDO', 'zasilacz'];
const REG_OMITS = ['ripple rejection', 'line and load regulation errors', 'thermal shutdown'];
const OUT = ['out', 'OUT (output)', 'regulated output'] as [string, string, string];
const IN = ['in', 'IN (input)', 'unregulated input, higher than the output'] as [string, string, string];
const GND = ['gnd', 'GND (−)', 'common ground (−)'] as [string, string, string];
const fixed = (id: string, v: number, amps: number, drop: number, pkg: string, aka: string[] = []) =>
  real(id, `fixed ${v} V regulator, ${amps < 1 ? `${amps * 1000} mA` : `${amps} A`}`, pkg, () => [{ kind: 'linear_reg', pins: ['in', 'gnd', 'out'], params: { vout: v, vdropout: drop, iLimit: amps } }], {
    aka, omits: REG_OMITS, values: `${v} V out, ${drop} V dropout, ${amps < 1 ? `${amps * 1000} mA` : `${amps} A`} limit`, kind: 'Voltage regulator', max: { amps },
  });
const two = (v: number) => String(v).padStart(2, '0');

/** 78xx's neighbours with the same pins. */
export const reg78l = three('reg78l', 'Small voltage regulator (TO-92)', '78L', [OUT, GND, IN], [
  ...[5, 6, 8, 9, 12, 15].map((v) => fixed(`78L${two(v)}`, v, 0.1, 1.7, 'TO-92', [`L78L${two(v)}`, `LM78L${two(v)}`])),
  fixed('LP2950-3.3', 3.3, 0.1, 0.38, 'TO-92'), fixed('LP2950-5.0', 5, 0.1, 0.38, 'TO-92', ['LP2950CZ-5.0']), fixed('LM2931-5.0', 5, 0.1, 0.3, 'TO-92', ['LM2931AZ-5.0']),
], { words: REG_WORDS });
export const reg1117 = three('reg1117', 'Low-dropout regulator (TO-220)', '1117', [GND, OUT, IN], [
  ['LD1117V33', 3.3], ['LD1117V18', 1.8], ['LD1117V25', 2.5], ['LD1117V50', 5],
].map(([id, v]) => fixed(String(id), +v, 0.8, 1.1, 'TO-220', [`LM1117T-${(+v).toFixed(1)}`, `AMS1117-${(+v).toFixed(1)}`])), { words: REG_WORDS });
export const regldo = three('regldo', 'Low-dropout regulator (TO-92)', 'LDO', [GND, IN, OUT], [
  fixed('MCP1700-3302', 3.3, 0.25, 0.18, 'TO-92', ['MCP1700-3302E']), fixed('MCP1700-1802', 1.8, 0.25, 0.18, 'TO-92'), fixed('MCP1700-5002', 5, 0.25, 0.18, 'TO-92'),
  fixed('HT7333', 3.3, 0.25, 0.1, 'TO-92', ['HT7333-A']), fixed('HT7350', 5, 0.25, 0.1, 'TO-92', ['HT7350-A']),
], { words: REG_WORDS });

/** A regulator for negative voltages: the output is held `v` below its reference pin, as far as the input allows. */
const negative = (ref: string, v: number, drop: number): SimElement => ({ kind: 'bsource', pins: ['out', 'in', ref, 'in'], params: { mode: 'v', expr: `min(max(v(x0,x1)-${v}, ${drop}), max(v(x0,x1), 0))` } });
const NEG_OMITS = [...REG_OMITS, 'output current limit'];
export const reg79 = three('reg79', '79xx negative voltage regulator', '79xx', [GND, ['in', 'IN (negative input, tab)', 'unregulated negative input, at least 2 V below the output'], ['out', 'OUT (negative output)', 'regulated negative output (−5 V for the 7905, −12 V for the 7912…)']],
  [5, 6, 8, 9, 12, 15, 24].map((v) => real(`L79${two(v)}`, `fixed −${v} V regulator, 1 A`, 'TO-220', () => [negative('gnd', v, 1.5)], { aka: [`LM79${two(v)}`, `79${two(v)}`, `MC79${two(v)}`], omits: NEG_OMITS, values: `−${v} V out, 1.5 V dropout`, kind: 'Voltage regulator', max: { amps: 1 } })),
  { words: [...REG_WORDS, 'ujemny', 'negative'] });
export const reg79l = three('reg79l', '79Lxx negative voltage regulator (TO-92)', '79L', [GND, ['in', 'IN (negative input)', 'unregulated negative input, at least 2 V below the output'], ['out', 'OUT (negative output)', 'regulated negative output (−5 V for the 79L05, −12 V for the 79L12…)']],
  [5, 12, 15].map((v) => real(`79L${two(v)}`, `fixed −${v} V regulator, 100 mA`, 'TO-92', () => [negative('gnd', v, 1.7)], { aka: [`L79L${two(v)}`, `LM79L${two(v)}`, `MC79L${two(v)}`], omits: NEG_OMITS, values: `−${v} V out, 1.7 V dropout`, kind: 'Voltage regulator', max: { amps: 0.1 } })),
  { words: [...REG_WORDS, 'ujemny', 'negative'] });
export const lm337 = three('lm337', 'LM337 adjustable negative regulator', '337', [
  ['adj', 'ADJ (adjust)', 'between R1 (to OUT) and R2 (to −): sets the output'], ['in', 'IN (negative input, tab)', 'unregulated negative input, at least 2 V below the output'], ['out', 'OUT (negative output)', '1.25 V below ADJ'],
], [real('LM337', 'adjustable negative regulator, 1.5 A', 'TO-220', () => [negative('adj', 1.25, 2)], { aka: ['LM337T'], omits: ['ADJ pin current (50 µA)', ...NEG_OMITS], values: '1.25 V reference, 2 V dropout', max: { amps: 1.5 } })], { words: [...REG_WORDS, 'ujemny', 'negative', 'regulowany'] });
export const lm317l = three('lm317l', 'LM317L adjustable regulator (TO-92)', '317L', lm317.pins.map((p) => [p.id, p.id === 'out' ? 'OUT (output)' : p.name, p.does ?? '']),
  [real('LM317L', 'adjustable regulator 1.25–37 V, 100 mA', 'TO-92', () => [{ kind: 'lm317', pins: ['in', 'adj', 'out'], params: { vref: 1.25, vdropout: 2, iLimit: 0.1 } }], { aka: ['LM317LZ'], omits: lm317.models?.[0].omits, max: { amps: 0.1 } })], { words: REG_WORDS });

const REF_WORDS = ['źródło napięcia odniesienia', 'napięcie odniesienia', 'reference', 'stabilizator'];
export const tl431 = three('tl431', 'TL431 adjustable reference', '431', [
  ['ref', 'REF (reference)', 'the chip conducts when it rises above 2.5 V'], ['anode', 'anode (A)', 'to −'], ['cathode', 'cathode (K)', 'to + through a resistor: joined with REF it holds 2.5 V'],
], [real('TL431', 'adjustable shunt reference, 2.5–36 V', 'TO-92', () => [{ kind: 'tl431', pins: ['ref', 'anode', 'cathode'], params: {} }], { aka: ['LM431', 'KA431', 'TL431A'], values: '2.495 V reference, 1–100 mA', omits: ['temperature effects', 'noise'] })], { words: REF_WORDS });
export const lm385 = three('lm385', 'Fixed voltage reference (LM385, LM4040)', '385', [
  ['nc', 'NC (not connected)', 'not connected inside'], ['k', 'cathode (K)', 'to + through a resistor: holds the reference voltage'], ['a', 'anode (A)', 'to −'],
], [['LM385Z-2.5', 2.5], ['LM385Z-1.2', 1.235], ['LM4040AIZ-2.5', 2.5], ['LM4040AIZ-4.1', 4.096], ['LM4040AIZ-5.0', 5]].map(([id, v]) => real(String(id), `voltage reference ${v} V`, 'TO-92', () => [{ kind: 'zener_diode', pins: ['a', 'k'], params: { vf: 0.7, vz: +v, iz_knee: 5e-4 } }], { omits: ['temperature effects', 'noise'] })), { words: REF_WORDS });

// --- Drivers and amplifiers ---

const DRIVER = ['sterownik', 'driver', 'Darlington', 'silnik', 'przekaźnik'];
const ulnPins = (n: number): [string, string][] => [
  ...Array.from({ length: n }, (_, k): [string, string] => [`IN${k + 1} (input ${k + 1})`, 'high (over 2.5 V) switches its output on']),
  ['GND (−)', 'to −'], ['COM (diodes)', 'to the + of the load: catches the voltage spikes of coils'],
  ...Array.from({ length: n }, (_, k): [string, string] => [`OUT${n - k} (output ${n - k})`, 'pulls the load to − when its input is high (500 mA at most)']),
];
const seq = (n: number) => Array.from({ length: n }, (_, k) => String(k + 1));
export const uln2003 = dip('uln2003', 'ULN2003 driver, 7 outputs', '2003', ulnPins(7), [real('ULN2003A', '7 Darlington switches to −, 50 V 500 mA', 'DIP-16', () => [{ kind: 'uln2003', pins: seq(16), params: {} }], { aka: ['ULN2003AN', 'ULN2003'], values: 'about 5 Ω when on' })], { words: DRIVER });
export const uln2803 = dip('uln2803', 'ULN2803 driver, 8 outputs', '2803', ulnPins(8), [real('ULN2803A', '8 Darlington switches to −, 50 V 500 mA', 'DIP-18', () => [{ kind: 'uln2803', pins: seq(18), params: {} }], { aka: ['ULN2803APG', 'ULN2803'], values: 'about 5 Ω when on' })], { words: DRIVER });

const EN = (x: string) => `high switches outputs ${x} on; low lets them go`;
const [Y, A, HS] = ['to the motor: follows its input, up to the motor supply', 'high or low sets its output', 'to − (also takes the heat away)'];
const bridge = (): SimElement[] => [
  { kind: 'l293d', pins: seq(16), params: {} },
  // The four ground pins are one piece of metal; the engine reads the first.
  ...['5', '12', '13'].map((g) => ({ kind: 'resistor', pins: ['4', g], params: { resistance: 0.01 } })),
];
export const l293d = dip('l293d', 'L293D motor driver', '293D', [
  ['EN12 (enable 1 and 2)', EN('1 and 2')], ['1A (input 1)', A], ['1Y (output 1)', Y], ['GND (−)', HS], ['GND (−)', HS], ['2Y (output 2)', Y], ['2A (input 2)', A], ['VCC2 (+ of the motors, 4.5–36 V)', 'motor supply'],
  ['EN34 (enable 3 and 4)', EN('3 and 4')], ['3A (input 3)', A], ['3Y (output 3)', Y], ['GND (−)', HS], ['GND (−)', HS], ['4Y (output 4)', Y], ['4A (input 4)', A], ['VCC1 (+ of the logic, 5 V)', 'logic supply: to 5 V'],
], [
  real('L293D', 'two H-bridges with diodes inside, 600 mA', 'DIP-16', bridge, { aka: ['L293DNE', 'L293'], values: 'about 2 Ω when on' }),
  real('SN754410', 'two H-bridges with diodes inside, 1 A', 'DIP-16', bridge, { aka: ['SN754410NE'], values: 'about 2 Ω when on' }),
], { words: [...DRIVER, 'mostek H', 'H-bridge', 'motor'] });

const gainOf: Param = { label: 'Gain (pins 1 and 8)', options: [[20, '20: open'], [50, '50: 10 µF and 1.2 kΩ'], [200, '200: 10 µF']] };
export const lm386 = dip('lm386', 'LM386 audio amplifier', '386', [
  ['GAIN', 'gain: with a capacitor to pin 8 (see the setting)'], ['IN− (inverting)', 'output goes down when this goes up'], ['IN+ (non-inverting)', 'output goes up when this goes up'], ['GND (−)', 'to −'],
  ['OUT (output)', 'to the speaker through a capacitor (220 µF)'], ['VS (+, 4–12 V)', 'to +'], ['BYPASS', 'a capacitor to − keeps noise out; may stay open'], ['GAIN', 'gain: with a capacitor to pin 1 (see the setting)'],
], [real('LM386', 'small audio amplifier, 4–12 V, 0.3 W', 'DIP-8', (p) => [{ kind: 'lm386', pins: seq(8), params: { gain: +(p.gain ?? 20) } }], { aka: ['LM386N', 'LM386N-1'], omits: ['noise', 'distortion'] })],
{ words: ['wzmacniacz', 'audio', 'amplifier', 'głośnik'], params: { gain: gainOf }, defaults: { gain: 20 } });

// --- Optocouplers ---

/** An LED and a phototransistor with nothing but light between them: `ctr` = collector current / LED current. The LED
 *  current is read on 1 Ω in series and a share of it is fed into the transistor's base. */
const opto = (ctr: number, [a, k, e, c, b]: string[]): SimElement[] => [
  { kind: 'diode', pins: [a, '~k'], params: { vf: 1.2 } },
  { kind: 'resistor', pins: ['~k', k], params: { resistance: 1 } },
  { kind: 'vccs', pins: [c, b, '~k', k], params: { gm: ctr / 200 } },
  { kind: 'bjt_npn', pins: [c, b, e], params: { Is: 1e-14, betaF: 200, betaR: 1, nF: 1, nR: 1, earlyVoltage: 100 } },
];
const OPTO_WORDS = ['transoptor', 'optoizolator', 'optocoupler', 'optoisolator'];
const OPTO_OMITS = ['switching times', 'a transfer ratio that depends on the current'];
const optoModel = (id: string, pct: number, pins: string[], pkg: string, aka: string[] = []) => real(id, `optocoupler, transfer ratio ${pct} %`, pkg, () => opto(pct / 100, pins), { aka, omits: OPTO_OMITS, max: { amps: 0.05 } });
const LED_A: [string, string] = ['anode of the LED', 'current flows in here, through a resistor (5–20 mA)'];
const LED_K: [string, string] = ['cathode of the LED', 'and out here (toward −)'];
const EM: [string, string] = ['emitter (E)', 'to − of the other side'];
const CO: [string, string] = ['collector (C)', 'to the load (toward + of the other side)'];
const four = ['1', '2', '3', '4', '~b'];
const six = ['1', '2', '4', '5', '6'];
export const pc817 = dip('pc817', 'Optocoupler (4 pins)', '817', [LED_A, LED_K, EM, CO], [
  optoModel('PC817', 100, four, 'DIP-4', ['EL817', 'LTV-817', 'PC817C']), optoModel('PC817A', 120, four, 'DIP-4'), optoModel('PC817B', 190, four, 'DIP-4'), optoModel('PC817D', 450, four, 'DIP-4'), optoModel('SFH617A-3', 150, four, 'DIP-4'),
], { words: OPTO_WORDS });
export const opto6 = dip('opto6', 'Optocoupler (6 pins)', '4N', [LED_A, LED_K, ['NC (not connected)', 'not connected inside'], EM, CO, ['base (B)', 'usually left open']], [
  optoModel('4N35', 100, six, 'DIP-6', ['4N36', '4N37']), optoModel('4N25', 50, six, 'DIP-6', ['4N26']), optoModel('CNY17-3', 150, six, 'DIP-6', ['CNY17']), optoModel('MCT2E', 60, six, 'DIP-6'), optoModel('4N33', 500, six, 'DIP-6'),
], { words: OPTO_WORDS });

// --- Temperature sensors ---

/** The output follows the temperature (V = offset + slope · °C) as far as the supply allows. */
const thermometer = (offset: number, slope: number, head: number) => (p: Params): SimElement[] => [
  { kind: 'bsource', pins: ['~o', 'gnd', 'vs', 'gnd'], params: { mode: 'v', expr: `max(min(${+(offset + slope * +(p.temp ?? 25)).toFixed(4)}, v(x0,x1)-${head}), 0)` } },
  { kind: 'resistor', pins: ['~o', 'out'], params: { resistance: 10 } },
  { kind: 'resistor', pins: ['vs', 'gnd'], params: { resistance: 1e5 } },
];
const tempModels = [
  real('LM35', 'temperature sensor, 10 mV per °C, 4–30 V', 'TO-92', thermometer(0, 0.01, 1.5), { aka: ['LM35DZ', 'LM35CZ'], values: '0.25 V at 25 °C' }),
  real('TMP36', 'temperature sensor, 10 mV per °C from 0.5 V, 2.7–5.5 V', 'TO-92', thermometer(0.5, 0.01, 0.1), { aka: ['TMP36GT9Z'], values: '0.75 V at 25 °C' }),
];
export const lm35 = three('lm35', 'Analog temperature sensor', '°C', [
  ['vs', 'VS (+)', 'to +'], ['out', 'OUT (output)', '10 mV for each °C'], ['gnd', 'GND (−)', 'to −'],
], tempModels, {
  words: ['czujnik temperatury', 'termometr', 'temperature sensor'],
  params: { temp: { label: 'Temperature', range: [-20, 120, 1], unit: '°C', common: [0, 25, 37, 50, 80, 100] } },
  defaults: { temp: 25 },
  detail: (p) => `${p.temp} °C`,
});

// The CMOS versions of the 555 start at 2 V.
const ne555 = getPartLibrary().find((p) => p.kind === 'ne555')!;
setPartLibrary([...getPartLibrary(), { ...ne555, uid: 'cmos-555', electrical_specs: { ...ne555.electrical_specs, vcc_range: { min: 2, nominal: 5, max: 16 }, io_max: 0.1 } }]);

export const ANALOG_PANEL: PartDef[] = [uln2003, lm386, tl431, pc817, lm35];
export const ANALOG_VARIANTS: PartDef[] = [opamp4, lm393, lm339, ne556, reg78l, reg1117, regldo, reg79, reg79l, lm337, lm317l, lm385, uln2803, l293d, opto6];
