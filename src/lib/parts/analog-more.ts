// More analog parts: transistor array, instrumentation amplifiers, multiplier, MOSFET drivers, precision references,
// Hall and current sensors, light sensors (photodiode, phototransistor, solar cell), filament lamp, supercapacitor.
import { dip, real, three } from './analog';
import { si } from './format';
import { brightness, core2d, glow2d, halo3d } from './light';
import { leg, type Param, type Params, type PartDef, type SimElement } from './types';

const V = (pins: string[], expr: string): SimElement => ({ kind: 'bsource', pins, params: { mode: 'v', expr } });
const R = (a: string, b: string, resistance: number): SimElement => ({ kind: 'resistor', pins: [a, b], params: { resistance } });
const NC: [string, string] = ['NC (not connected)', 'not connected inside'];

// --- Chips ---

const npn = (c: string, b: string, e: string): SimElement => ({ kind: 'bjt_npn', pins: [c, b, e], params: { Is: 1e-15, betaF: 100, betaR: 1, nF: 1, nR: 1, earlyVoltage: 80 } });
const C = (n: string): [string, string] => [`collector ${n}`, 'to the load (toward +)'];
const B = (n: string): [string, string] => [`base ${n}`, 'control current in here, through a resistor'];
const E = (n: string): [string, string] => [`emitter ${n}`, 'toward −'];
export const ca3046 = dip('ca3046', 'Transistor array, 5 × NPN', 'Q ×5', [
  C('1'), B('1'), ['emitters 1 and 2', 'toward −'], B('2'), C('2'), B('3'), E('3'), C('3'), B('4'), E('4'), C('4'), B('5'), ['emitter 5 (chip body)', 'to the most negative point of the circuit'], C('5'),
], [real('CA3046', 'five matched NPN transistors, 15 V 50 mA', 'DIP-14', () => [npn('1', '2', '3'), npn('5', '4', '3'), npn('8', '6', '7'), npn('11', '9', '10'), npn('14', '12', '13')], { aka: ['LM3046', 'CA3045', 'CA3086'], values: 'current gain about 100', omits: ['diodes to the chip body', 'temperature effects', 'breakdown'], max: { amps: 0.05 } })],
{ words: ['tranzystor', 'matryca', 'transistor array', 'para dopasowana', 'matched pair'] });

/** G = base + k / Rg. The input voltages are copied to the two RG pins, so the current through the resistor between them sets the gain. */
const instAmp = (id: string, base: number, k: number, head: number, aka: string[]) => real(id, `instrumentation amplifier, gain ${base} + ${k / 1000} kΩ / RG`, 'DIP-8', () => [
  V(['1', '4', '2', '4'], 'v(x0,x1)'),
  V(['~g', '4', '3', '4'], 'v(x0,x1)'),
  R('~g', '8', 0.1),
  V(['~o', '4', '3', '2', '~g', '8', '5', '7', '4'], `max(min(${base}*v(x0,x1)+${k / 0.1}*v(x2,x3)+v(x4,x6), v(x5,x6)-${head}), ${head})`),
  R('~o', '6', 10), R('2', '4', 1e9), R('3', '4', 1e9), R('5', '4', 1e6), R('7', '4', 2e4),
], { aka, omits: ['bandwidth and slew rate', 'offset and noise', 'input range'], values: `gain ${base} without RG` });
export const ad620 = dip('ad620', 'Instrumentation amplifier', 'IN A', [
  ['RG', 'a resistor to pin 8 sets the gain'], ['IN− (inverting)', 'output goes down when this goes up'], ['IN+ (non-inverting)', 'output goes up when this goes up'], ['V− (−)', 'negative supply: to −'],
  ['REF (reference)', 'the output is measured from here: to 0 V'], ['OUT (output)', '(IN+ minus IN−) times the gain, plus REF'], ['V+ (+)', 'to +'], ['RG', 'a resistor to pin 1 sets the gain'],
], [instAmp('AD620', 1, 49400, 1.2, ['AD620AN', 'AD620ANZ']), instAmp('INA126', 5, 80000, 0.8, ['INA126P', 'INA126PA'])],
{ words: ['wzmacniacz', 'pomiarowy', 'instrumentalny', 'różnicowy', 'instrumentation'] });

export const ad633 = dip('ad633', 'Analog multiplier', '×', [
  ['X1', 'first number: X1 minus X2'], ['X2', 'to 0 V, or a second voltage to subtract'], ['Y1', 'second number: Y1 minus Y2'], ['Y2', 'to 0 V, or a second voltage to subtract'],
  ['VS− (−)', 'negative supply (−8 to −18 V)'], ['Z', 'added to the result: to 0 V when unused'], ['W (output)', 'X times Y divided by 10 V, plus Z'], ['VS+ (+)', 'positive supply (8 to 18 V)'],
], [real('AD633', 'analog multiplier, W = X · Y / 10 V + Z', 'DIP-8', () => [
  V(['~o', '5', '1', '2', '3', '4', '6', '8', '5'], 'max(min(v(x0,x1)*v(x2,x3)/10+v(x4,x6), v(x5,x6)-2), 2)'),
  R('~o', '7', 10), ...['1', '2', '3', '4', '6'].map((p) => R(p, '5', 1e7)), R('8', '5', 5e3),
], { aka: ['AD633JN', 'AD633JNZ'], omits: ['bandwidth and slew rate', 'offset and noise'] })], { words: ['mnożnik', 'mnożarka', 'modulator', 'multiplier'] });

const gate = (id: string, inverting: boolean, aka: string[]) => real(id, inverting ? 'MOSFET driver, 6 A, inverting' : 'MOSFET driver, 6 A, not inverting', 'DIP-8', () => {
  const [on, off] = [['2', '4'], ['4', '2']];
  const sw = (pins: string[], high: boolean, ron: number): SimElement => ({ kind: 'vswitch', pins, params: { ron, roff: 1e8, vt: high ? 1.6 : -1.4, vh: 0 } });
  return [
    sw(['1', '6', ...(inverting ? off : on)], !inverting, 2.1), sw(['6', '4', ...(inverting ? on : off)], inverting, 1.5),
    R('1', '8', 0.01), R('4', '5', 0.01), R('6', '7', 0.01), R('2', '4', 1e7), R('1', '4', 3e4),
  ];
}, { aka, omits: ['switching times'], values: '4.5–18 V, about 2 Ω when on', max: { amps: 1.5 } });
export const tc4420 = dip('tc4420', 'MOSFET driver', 'DRV', [
  ['VDD (+, 4.5–18 V)', 'to +, together with pin 8'], ['IN (input)', 'high above 2.4 V'], NC, ['GND (−)', 'to −'],
  ['GND (−)', 'to −'], ['OUT (output)', 'to the gate, together with pin 7'], ['OUT (output)', 'to the gate, together with pin 6'], ['VDD (+, 4.5–18 V)', 'to +, together with pin 1'],
], [gate('TC4420', false, ['TC4420CPA', 'MIC4420']), gate('TC4429', true, ['TC4429CPA', 'MIC4429'])], { words: ['sterownik', 'bramki', 'gate driver', 'driver'] });

export const ref02 = dip('ref02', 'Precision voltage reference (REF02)', 'REF', [
  NC, ['VIN (+)', 'supply, at least 3 V above the output'], ['TEMP', 'not simulated'], ['GND (−)', 'to −'], ['TRIM', 'fine adjustment; may stay open (not simulated)'], ['VOUT (output)', 'the reference voltage'], NC, NC,
], ([['REF02', 5], ['REF01', 10]] as [string, number][]).map(([id, v]) => real(id, `precision voltage reference ${v} V`, 'DIP-8', () => [{ kind: 'linear_reg', pins: ['2', '4', '6'], params: { vout: v, vdropout: 3, iLimit: 0.02 } }], { aka: [`${id}CP`, `${id}HP`], omits: ['temperature effects', 'noise'], max: { amps: 0.02 } })),
{ words: ['źródło napięcia odniesienia', 'napięcie odniesienia', 'reference'] });

// --- Magnetic and current sensors ---

const SUPPLY: [string, string, string] = ['vcc', 'VCC (+, 5 V)', 'to +'];
const GND: [string, string, string] = ['gnd', 'GND (−)', 'to −'];
export const hall = three('hall', 'Hall switch', 'H', [SUPPLY, GND, ['out', 'OUT (open collector)', 'low near a magnet; needs a resistor to +']], [
  real('A3144', 'Hall switch, 4.5–24 V, 25 mA', 'TO-92', (p) => [
    R('vcc', 'gnd', 1e4),
    ...(+(p.magnet ?? 0) ? [{ kind: 'vswitch', pins: ['out', 'gnd', 'vcc', 'gnd'], params: { ron: 15, roff: 1e8, vt: 3.5, vh: 0 } }] : [R('out', 'gnd', 1e8)]),
  ], { aka: ['A3144E', 'OH3144', 'US5881'], omits: ['switching times', 'hysteresis'], max: { amps: 0.025 } }),
], {
  words: ['hallotron', 'czujnik Halla', 'magnes', 'Hall sensor', 'magnet'], params: { magnet: { label: 'Magnet', options: [[0, 'away'], [1, 'near']] } }, defaults: { magnet: 0 },
  press: { param: 'magnet', mode: 'toggle' }, detail: (p) => (+p.magnet ? 'near' : 'away'),
});
export const hall_lin = three('hall_lin', 'Magnetic field sensor (Hall)', 'mT', [SUPPLY, GND, ['out', 'OUT (output)', 'half the supply without a field, 14 mV more for each millitesla']], [
  real('SS49E', 'linear Hall sensor, 14 mV per mT, 2.7–6.5 V', 'TO-92', (p) => [
    V(['~o', 'gnd', 'vcc', 'gnd'], `max(min(v(x0,x1)/2+${+(0.014 * +(p.field ?? 0)).toFixed(4)}, v(x0,x1)-0.8), min(0.8, v(x0,x1)/2))`), R('~o', 'out', 10), R('vcc', 'gnd', 1e3),
  ], { aka: ['49E', 'OH49E', 'AH49E'], omits: ['temperature effects', 'noise'] }),
], {
  words: ['hallotron', 'czujnik Halla', 'magnes', 'pole magnetyczne', 'Hall sensor', 'magnet'],
  params: { field: { label: 'Magnetic field', range: [-100, 100, 1], unit: 'mT' } }, defaults: { field: 0 }, detail: (p) => `${p.field} mT`,
});

const two = (v: number) => String(v).padStart(2, '0');
const IP = (s: string): [string, string] => [`IP${s}`, s === '+' ? 'the measured current flows in here' : 'and out here'];
export const acs712 = dip('acs712', 'Current sensor (Hall)', 'A', [
  IP('+'), IP('+'), IP('−'), IP('−'), ['GND (−)', 'to −'], ['FILTER', 'a capacitor to − (1 nF) lowers the noise; may stay open'], ['VIOUT (output)', 'half the supply without a current; more when it flows from IP+ to IP−'], ['VCC (+, 5 V)', 'to +'],
], ([[5, 0.185], [20, 0.1], [30, 0.066]] as [number, number][]).map(([a, k]) => real(`ACS712-${two(a)}`, `current sensor ±${a} A, ${k * 1000} mV per ampere`, 'DIP-8 adapter', () => [
  R('1', '2', 1e-3), R('3', '4', 1e-3), R('1', '3', 1.2e-3),
  V(['~o', '5', '1', '3', '8', '5'], `max(min(v(x2,x3)/2+${+(k / 1.2e-3).toFixed(4)}*v(x0,x1), v(x2,x3)-0.3), 0)`),
  R('~o', '7', 10), R('8', '5', 500),
], { aka: [`ACS712ELC-${two(a)}`, `ACS712T-${two(a)}`], omits: ['noise', 'bandwidth and slew rate'], max: { amps: a } })), { words: ['czujnik prądu', 'natężenie', 'amperomierz', 'current sensor'] });

// --- Light ---

const LIGHT: Param = { label: 'Light level', range: [0, 1, 0.01] };
/** Share of the full light's current, on a logarithmic scale like the photoresistor's; none in the dark. */
const lit = (p: Params) => (+p.light ? 1000 ** (+p.light - 1) : 0);
const RAYS = 'M1.1 -1.7L1.7 -1M1.7 -1.35V-1H1.35M1.9 -1.9L2.5 -1.2M2.5 -1.55V-1.2H2.15';

/** A 5 mm lens like an LED's, clear or black. */
const lens = (color: string): PartDef['art'] => ({
  '2d': () => `
    <path d="M0.25 -1 V-0.6 L0 -0.35 V0 M0.75 -1 V0 H1" stroke="#a8a8a8" stroke-width="0.12" fill="none" stroke-linejoin="round"/>
    <path d="M-0.08 -0.95 v-0.25 h0.13 v-0.75 a0.45 0.45 0 0 1 0.9 0 v0.75 h0.05 v0.25 z" fill="${color}" stroke="#0006" stroke-width="0.05"/>
    <path d="M0.22 -1.95 v-0.1 a0.3 0.3 0 0 1 0.22 -0.3" stroke="#fff" stroke-width="0.09" stroke-linecap="round" fill="none" opacity="0.5"/>`,
  '3d': () => [
    leg(0, 0, 1), leg(1, 0, 1),
    { lathe: [[0, 0], [1.1, 0], [1.1, 0.4], [0.98, 0.4], [0.98, 1.7], ...Array.from({ length: 9 }, (_, k): [number, number] => [0.98 * Math.cos((k * Math.PI) / 16), 1.7 + 0.98 * Math.sin((k * Math.PI) / 16)])], at: [0.5, 0, 0.8], color, opacity: 0.92 },
  ],
});
export const photodiode: PartDef = {
  type: 'photodiode', name: 'Photodiode', words: ['fotodioda', 'światło', 'BPW34', 'SFH203', 'light sensor'], group: 'Semiconductors', ref: 'd',
  box: [-0.15, -2.45, 1.05, -0.9], symbol: `<path d='M0 0H1.5M2.5 0H4M1.5 -0.7V0.7L2.5 0ZM2.5 -0.7V0.7${RAYS}'/>`,
  pins: [{ id: 'a', x: 0, y: 0, name: 'anode (longer leg)', does: 'to − when used in reverse; gives a small + voltage in light' }, { id: 'k', x: 1, y: 0, name: 'cathode (shorter leg)', does: 'to + when used in reverse' }],
  params: { light: LIGHT }, defaults: { light: 0.5 },
  sim: (p): SimElement[] => [{ kind: 'diode', pins: ['a', 'k'], params: { Is: 1e-11, n: 1.1 } }, { kind: 'current_source', pins: ['a', 'k'], params: { current: 1e-4 * lit(p) } }],
  label: (p) => si(1e-4 * lit(p), 'A'), art: lens('#3a3f4c'),
};
export const phototransistor: PartDef = {
  type: 'phototransistor', name: 'Phototransistor', words: ['fototranzystor', 'światło', 'BPW85', 'L-53P3C', 'light sensor'], group: 'Semiconductors', ref: 'q',
  box: [-0.15, -2.45, 1.05, -0.9], symbol: `<path d='M0 0H1L1.7 0.7M4 0H3L2.3 0.7M1.2 0.7H2.8M1 0L1.35 0.05M1 0L1.05 0.35${RAYS}'/>`,
  pins: [{ id: 'e', x: 0, y: 0, name: 'emitter (longer leg)', does: 'to −' }, { id: 'c', x: 1, y: 0, name: 'collector (shorter leg)', does: 'to + through a resistor; conducts in light' }],
  params: { light: LIGHT }, defaults: { light: 0.5 },
  sim: (p): SimElement[] => [{ kind: 'bjt_npn', pins: ['c', '~b', 'e'], params: { Is: 1e-14, betaF: 200, betaR: 1, nF: 1, nR: 1, earlyVoltage: 80 } }, { kind: 'current_source', pins: ['~b', 'c'], params: { current: 2.5e-5 * lit(p) } }],
  label: (p) => si(5e-3 * lit(p), 'A'), art: lens('#c9d6e2'),
};

/** Panels: open-circuit voltage, short-circuit current in full light. */
const PANELS: Record<string, [volts: number, amps: number]> = { '0.55 V 0.5 A': [0.55, 0.5], '2 V 0.16 A': [2.2, 0.16], '5 V 0.1 A': [6, 0.1], '6 V 0.2 A': [7.2, 0.2] };
export const solar: PartDef = {
  type: 'solar', name: 'Solar cell', words: ['ogniwo słoneczne', 'fotowoltaiczne', 'panel', 'Solarzelle', 'cellule solaire', 'solar panel', 'photovoltaic'], group: 'Sources', ref: 'pv',
  box: [-1.6, -5.4, 2.6, -0.4], symbol: `<circle cx='2' cy='0' r='1'/><path d='M0 0H1.8M2.2 0H4M1.8 -0.7V0.7M2.2 -0.4V0.4M0.5 -1.6L1.1 -0.9M1.1 -1.25V-0.9H0.75M1.1 -1.8L1.6 -1.15M1.6 -1.5V-1.15H1.25'/>`,
  pins: [{ id: 'pos', x: 0, y: 0, name: 'plus (+)', does: 'positive output' }, { id: 'neg', x: 1, y: 0, name: 'minus (−)', does: 'negative output' }],
  params: { panel: { label: 'Panel', options: Object.keys(PANELS).map((k) => [k, k]) }, light: { label: 'Light level', range: [0, 1, 0.01] } }, defaults: { panel: '5 V 0.1 A', light: 1 },
  // A light current with the cell's own diode across it: `n` for all the cells in series, the open voltage at full light.
  sim: (p) => {
    const [v, i] = PANELS[String(p.panel)] ?? PANELS['5 V 0.1 A'];
    const n = (v / 0.6) * 1.2;
    return [
      { kind: 'current_source', pins: ['~p', 'neg'], params: { current: i * +p.light } },
      { kind: 'diode', pins: ['~p', 'neg'], params: { Is: +(i / Math.exp(v / (n * 0.02585))).toPrecision(4), n: +n.toFixed(3) } },
      R('~p', 'neg', +((v / i) * 50).toPrecision(3)), R('~p', 'pos', +((v / i) * 0.03).toPrecision(3)),
    ];
  },
  label: (p) => String(p.panel),
  art: {
    '2d': (p) => `
    <path d="M0 0V-0.6M1 0V-0.6" stroke="#a8a8a8" stroke-width="0.12"/>
    <rect x="-1.55" y="-5.35" width="4.1" height="4.9" rx="0.12" fill="${+p.light > 0.02 ? '#1f3f86' : '#1a2747'}" stroke="#c9ccd1" stroke-width="0.1"/>
    <path d="M-0.2 -5.3V-0.5M1.2 -5.3V-0.5M-1.5 -4.1H2.5M-1.5 -2.9H2.5M-1.5 -1.7H2.5" stroke="#b7c4dd" stroke-width="0.05"/>`,
    '3d': () => [
      leg(0, 0, 0.5, [0, -0.7, 0.6]), leg(1, 0, 0.5, [1, -0.7, 0.6]),
      { box: [4.1, 4.9, 0.2], at: [0.5, -2.9, 0.7], round: 0.04, color: '#e4e6ea' },
      ...[-0.85, 0.5, 1.85].flatMap((x) => [-4.6, -3.45, -2.3, -1.15].map((y) => ({ box: [1.25, 1.05, 0.04] as [number, number, number], at: [x, y, 0.81] as [number, number, number], color: '#1f3f86' }))),
    ],
  },
};

const BULBS: Record<string, [volts: number, amps: number]> = { '3 V 100 mA': [3, 0.1], '6 V 100 mA': [6, 0.1], '6.3 V 0.3 A': [6.3, 0.3], '12 V 50 mA': [12, 0.05], '12 V 100 mA': [12, 0.1], '24 V 50 mA': [24, 0.05] };
const bulbOf = (p: Params) => BULBS[String(p.bulb)] ?? BULBS['6 V 100 mA'];
/** Light from the filament's current: it starts to glow at about half of the rated one. */
const shine = (p: Params, i: number[], failed: boolean, rms?: number) => brightness(Math.max(0, (rms ?? Math.abs(i[0] ?? 0)) / bulbOf(p)[1] - 0.45), 0.55, failed);
export const lamp: PartDef = {
  type: 'lamp', name: 'Filament lamp', words: ['żarówka', 'lampka', 'Glühlampe', 'ampoule', 'bombilla', 'lampadina', 'light bulb', 'incandescent'], group: 'Outputs', ref: 'la',
  box: [-0.15, -3.05, 2.15, -0.35], symbol: "<circle cx='2' cy='0' r='1'/><path d='M0 0H1M3 0H4M1.3 -0.7L2.7 0.7M1.3 0.7L2.7 -0.7'/>",
  pins: [{ id: 'a', x: 0, y: 0, name: 'leg 1', does: 'either way round' }, { id: 'b', x: 2, y: 0, name: 'leg 2', does: 'either way round' }],
  params: { bulb: { label: 'Rating', options: Object.keys(BULBS).map((k) => [k, k]) } }, defaults: { bulb: '6 V 100 mA' },
  // The filament's resistance rises tenfold as it heats up, so the current grows about as the root of the voltage.
  sim: (p) => {
    const [v, i] = bulbOf(p);
    return [{ kind: 'bsource', pins: ['a', 'b', 'a', 'b'], params: { mode: 'i', expr: `v(x0,x1)/(${+(v / i / 10).toPrecision(5)}*(1+9999*(v(x0,x1)/${v})^2)^0.25)` } }];
  },
  label: (p) => String(p.bulb),
  art: {
    '2d': (p, v) => {
      const glow = shine(p, v.i, v.failed, v.stat?.i?.rms);
      return `
    <path d="M0 0V-0.4H0.55M2 0V-0.4H1.45" stroke="#a8a8a8" stroke-width="0.12" fill="none"/>
    ${glow2d(1, -2, '#ffd36b', glow, 1.3)}
    <circle cx="1" cy="-1.95" r="1.05" fill="${glow > 0.02 ? '#ffe9a8' : '#dfe8ee'}" fill-opacity="${0.45 + 0.4 * glow}" stroke="#8a9aa3" stroke-width="0.06"/>
    <rect x="0.45" y="-1.1" width="1.1" height="0.75" rx="0.08" fill="#c9a24a" stroke="#7d6018" stroke-width="0.05"/>
    <path d="M0.75 -1.1L0.6 -1.9L0.8 -2.1L0.95 -1.9L1.05 -2.1L1.2 -1.9L1.4 -1.9L1.25 -1.1" fill="none" stroke="${glow > 0.02 ? '#ff9a1f' : '#6b6b6b'}" stroke-width="0.07"/>
    ${core2d(1, -1.95, glow, 1.2)}`;
    },
    '3d': (p, v) => {
      const glow = shine(p, v.i, v.failed, v.stat?.i?.rms);
      const on = glow > 0.02;
      return [
        leg(0, 0, 0.35, [0.5, 0, 0.45]), leg(2, 0, 0.35, [1.5, 0, 0.45]),
        { cyl: [0.55, 1], at: [1, 0, 0.9], color: '#c9a24a' },
        { lead: [[0.8, 0, 1.4], [0.65, 0, 2.3], [0.85, 0, 2.5], [1, 0, 2.3], [1.15, 0, 2.5], [1.35, 0, 2.3], [1.2, 0, 1.4]], r: 0.04, color: on ? '#ffd36b' : '#777', glow: on ? glow : 0, lamp: true },
        { lathe: [[0.5, 0], [0.75, 0.25], [1, 0.75], [1.05, 1.1], [0.95, 1.55], [0.6, 1.95], [0, 2.1]], at: [1, 0, 1.4], color: on ? '#ffe9a8' : '#dfe8ee', opacity: 0.4, glow: 0.3 * glow },
        ...halo3d([1, 0, 2.4], '#ffd36b', glow, 2.4),
      ];
    },
  },
};

export const supercap: PartDef = {
  type: 'supercap', name: 'Supercapacitor', words: ['superkondensator', 'kondensator', 'podtrzymanie', 'ultracapacitor', 'EDLC'], group: 'Basic parts', ref: 'c',
  box: [-1.45, -2.55, 3.45, -0.35], symbol: "<path d='M0 0H1.7M2.3 0H4M1.7 -1V1M2.6 -1A2 2 0 0 0 2.6 1M0.9 -0.9H1.4M1.15 -1.15V-0.65'/>",
  pins: [{ id: 'pos', x: 0, y: 0, name: 'plus (+)', does: 'to +' }, { id: 'neg', x: 2, y: 0, name: 'minus (−)', does: 'to −' }],
  params: { capacitance: { label: 'Capacitance', options: [0.047, 0.1, 0.22, 0.47, 1, 1.5].map((c) => [c, `${c} F`]) } }, defaults: { capacitance: 0.1 },
  sim: (p) => [{ kind: 'capacitor', pins: ['pos', 'neg'], params: { capacitance: p.capacitance, esr: +p.capacitance < 1 ? 50 : 30, leakageResistance: 5e6 } }],
  label: (p) => `${p.capacitance} F`,
  detail: (p) => `${p.capacitance} F, 5.5 V`,
  // A coin standing on its edge, 5.5 V.
  art: {
    '2d': (p) => `
    <path d="M0 0V-0.5M2 0V-0.5" stroke="#a8a8a8" stroke-width="0.12"/>
    <rect x="-1.4" y="-2.5" width="4.8" height="2.1" rx="0.25" fill="#2b2f36" stroke="#000" stroke-width="0.05"/>
    <text x="1" y="-1.25" font-size="0.62" fill="#e8e8e8" text-anchor="middle" font-family="sans-serif">${p.capacitance} F</text>
    <text x="-1" y="-0.7" font-size="0.6" fill="#e8e8e8" text-anchor="middle" font-family="sans-serif">+</text><text x="3" y="-0.7" font-size="0.6" fill="#e8e8e8" text-anchor="middle" font-family="sans-serif">−</text>`,
    '3d': (p) => [
      leg(0, 0, 0.3, [0, -0.8, 0.4]), leg(2, 0, 0.3, [2, -0.8, 0.4]),
      { lathe: [[0, 0], [2.3, 0], [2.4, 0.1], [2.4, 1.9], [2.3, 2], [0, 2]], axis: 'y', at: [1, -2.45, 2.75], color: '#2b2f36' },
      { decal: `${p.capacitance} F`, size: [3, 1.1], at: [1, -0.44, 2.75], facing: 'front', color: '#e8e8e8' },
    ],
  },
};

export const ANALOG_MORE: PartDef[] = [ca3046, ad620, ad633, tc4420, acs712, hall, hall_lin];
export const LIGHT_PANEL: PartDef[] = [photodiode, phototransistor];
export const ANALOG_MORE_VARIANTS: PartDef[] = [ref02];
