// Switching and protection: thyristors, triacs, diac, opto-triac, IGBT, 3 A diodes, surge protectors, bridge
// rectifier and transformer. The parts that latch run on engine/thyristor.ts.
import { DISCRETE, DIODES_3A } from './discrete-models';
import { dip, real, three } from './analog';
import { modelParam, withModels, type Model } from './models';
import { do41, glassDiode } from './semis';
import { leg, type Params, type PartDef, type SimElement } from './types';

const LATCH_OMITS = ['turn-on by a fast rise of the voltage', 'temperature effects', 'breakdown'];
const amp = (a: number) => (a < 1 ? `${+(a * 1000).toPrecision(3)} mA` : `${a} A`);
type Latch = { igt: number; ih: number; vt?: number; ron?: number };
const scrSim = ({ igt, ih, vt = 0.9, ron = 0.05 }: Latch) => (): SimElement[] => [
  { kind: 'resistor', pins: ['g', '~g'], params: { resistance: 20 } },
  { kind: 'diode', pins: ['~g', 'k'], params: { vf: 0.7 } },
  { kind: 'thyristor', pins: ['a', 'k', 'g', '~g'], params: { igt, rg: 20, ih, vt, ron } },
];
const triacSim = ({ igt, ih, vt = 0.95, ron = 0.05 }: Latch) => (): SimElement[] => [
  { kind: 'resistor', pins: ['g', '~g'], params: { resistance: 20 } },
  { kind: 'diode', pins: ['~g', 't1'], params: { vf: 0.7 } },
  { kind: 'diode', pins: ['t1', '~g'], params: { vf: 0.7 } },
  { kind: 'thyristor', pins: ['t2', 't1', 'g', '~g'], params: { bidir: 1, igt, rg: 20, ih, vt, ron } },
];
type Row = [id: string, volts: number, amps: number, latch: Latch, aka?: string[]];
const latching = (what: 'SCR' | 'triac', pkg: string, rows: Row[]) => rows.map(([id, v, a, latch, aka]) =>
  real(id, `${what}, ${v} V ${amp(a)}`, pkg, (what === 'SCR' ? scrSim : triacSim)(latch), { aka, omits: LATCH_OMITS, max: { amps: a, watts: pkg === 'TO-92' ? 0.6 : 2 }, values: `gate current ${amp(latch.igt)}, holding current ${amp(latch.ih)}` }));

const SCR_WORDS = ['tyrystor', 'thyristor', 'SCR', 'Thyristor', 'tiristor', 'tiristore'];
const [ANODE, GATE, CATHODE]: [string, string, string][] = [
  ['a', 'anode (A)', 'to the load (toward +)'], ['g', 'gate (G)', 'a small current in here (through a resistor) turns it on; it stays on until the main current stops'], ['k', 'cathode (K)', 'to −'],
];
const SEMI = { group: 'Semiconductors' } as const;
const scrOpt = { ...SEMI, ref: 'scr', words: SCR_WORDS, symbol: "<path d='M0 0H1.5M2.5 0H4M1.5 -0.7V0.7L2.5 0ZM2.5 -0.7V0.7M2.5 0.3L3.1 1.2H4'/>" };
export const scr = three('scr', 'Thyristor (K G A)', 'SCR', [CATHODE, GATE, ANODE], latching('SCR', 'TO-92', [
  ['2N5060', 30, 0.8, { igt: 5e-5, ih: 1e-3 }], ['MCR100-6', 400, 0.8, { igt: 4e-5, ih: 5e-4 }, ['MCR100', 'MCR100-8']],
]), scrOpt);
export const scr220 = three('scr220', 'Power thyristor (TO-220)', 'SCR', [CATHODE, ANODE, GATE], latching('SCR', 'TO-220', [
  ['BT151', 500, 12, { igt: 2e-3, ih: 7e-3 }, ['BT151-500R', 'BT151-650R']], ['TIC106D', 400, 5, { igt: 6e-5, ih: 3e-3 }, ['TIC106']],
]), scrOpt);
const T1: [string, string, string] = ['t1', 'main terminal 1 (T1)', 'the gate current is measured to this side'];
const T2: [string, string, string] = ['t2', 'main terminal 2 (T2)', 'to the load'];
const TG: [string, string, string] = ['g', 'gate (G)', 'a small current either way turns it on; it goes off when the main current passes through zero'];
const triacOpt = { ...SEMI, ref: 'triac', words: ['triak', 'triac', 'ściemniacz', 'dimmer'], symbol: "<path d='M0 0H1.5M2.5 0H4M1.5 -1.3V1.3M2.5 -1.3V1.3M1.5 -1.1V-0.1L2.5 -0.6ZM2.5 0.1V1.1L1.5 0.6ZM2.5 0.9L3.1 1.4H4'/>" };
export const triac = three('triac', 'Triac (TO-92)', 'TRIAC', [T1, TG, T2], latching('triac', 'TO-92', [['MAC97A6', 400, 0.6, { igt: 5e-3, ih: 5e-3 }, ['MAC97', '97A6']]]), triacOpt);
export const triac220 = three('triac220', 'Power triac (TO-220)', 'TRIAC', [T1, T2, TG], latching('triac', 'TO-220', [
  ['BT136', 600, 4, { igt: 5e-3, ih: 7e-3 }, ['BT136-600']], ['BT137', 600, 8, { igt: 5e-3, ih: 5e-3 }, ['BT137-600']], ['BT139', 600, 16, { igt: 5e-3, ih: 6e-3 }, ['BT139-600']],
]), triacOpt);

const LEGS = (d: number, does = 'either way round'): PartDef['pins'] => [{ id: 'a', x: 0, y: 0, name: 'leg 1', does }, { id: 'b', x: d, y: 0, name: 'leg 2', does }];
const AK = (d: number, a: string, k: string): PartDef['pins'] => [{ id: 'a', x: 0, y: 0, name: 'anode', does: a }, { id: 'k', x: d, y: 0, name: 'cathode (banded side)', does: k }];
/** A two-legged part with models: what it shares. */
export const twoLegs = (d: Pick<PartDef, 'type' | 'name' | 'box' | 'symbol' | 'pins' | 'art'> & Partial<PartDef>, models: Model[]): PartDef =>
  withModels<PartDef>({ group: 'Semiconductors', sim: () => [], label: () => '', ...d, models, params: { model: modelParam(models), ...d.params }, defaults: { model: models[0].id, ...d.defaults } });

const diacModel = (id: string, v: number) => real(id, `diac, conducts either way from ${v} V`, 'DO-35', () => [{ kind: 'thyristor', pins: ['a', 'b', 'a', 'a'], params: { bidir: 1, vbo: v, vt: v - 10, ron: 3, ih: 1e-3 } }], { omits: LATCH_OMITS });
export const diac = twoLegs({
  type: 'diac', name: 'Diac', ref: 'd', words: ['diak', 'ściemniacz', 'dimmer'], box: [1.3, -0.3, 2.7, 0.3], pins: LEGS(4), art: glassDiode('#5a7fb0'),
  symbol: "<path d='M0 0H1.5M2.5 0H4M1.5 -1.3V1.3M2.5 -1.3V1.3M1.5 -1.1V-0.1L2.5 -0.6ZM2.5 0.1V1.1L1.5 0.6Z'/>",
}, [diacModel('DB3', 32), diacModel('DB4', 40)]);

const tvsModel = (v: number, id: string) => real(id, `clamps voltage spikes above ${v} V, 600 W for 1 ms`, 'DO-15', () => [{ kind: 'zener_diode', pins: ['a', 'k'], params: { vf: 0.7, vz: v } }], { omits: ['junction capacitance and switching times', 'temperature effects'], max: { watts: 5 } });
export const tvs = twoLegs({
  type: 'tvs', name: 'TVS diode (surge protector)', ref: 'd', words: ['transil', 'zabezpieczenie', 'przepięcie', 'surge', 'suppressor'], box: [0.95, -0.55, 3.05, 0.55], art: do41,
  pins: AK(4, 'to −', 'to the line it protects'),
  symbol: "<path d='M0 0H1.5M2.5 0H4M1.5 -0.7V0.7L2.5 0ZM2.3 -0.9L2.5 -0.7V0.7L2.7 0.9'/>",
}, [tvsModel(6.8, 'P6KE6.8A'), tvsModel(15, 'P6KE15A'), tvsModel(27, 'P6KE27A')]);

/** DO-201: a body as long as five holes, 5.3 mm thick. */
export const do201: PartDef['art'] = {
  '2d': () => `
    <line x1="0" y1="0" x2="6" y2="0" stroke="#a8a8a8" stroke-width="0.24" stroke-linecap="round"/>
    <rect x="1.2" y="-1" width="3.6" height="2" rx="0.25" fill="#1c1c1c" stroke="#000" stroke-width="0.05"/>
    <rect x="4" y="-1" width="0.4" height="2" fill="#b8bcc2"/>
    <path d="M1.45 -0.6 h2.2" stroke="#fff" stroke-width="0.1" stroke-linecap="round" opacity="0.25"/>`,
  '3d': () => [
    leg(0, 0, 1.05, [6, 0, 1.05], [6, 0, -0.3]),
    { lathe: [[0, 0], [0.9, 0.04], [1, 0.2], [1, 3.4], [0.9, 3.56], [0, 3.6]], axis: 'x', at: [1.2, 0, 1.05], color: '#1c1c1c' },
    { lathe: [[1.01, 2.8], [1.01, 3.2]], axis: 'x', at: [1.2, 0, 1.05], color: '#b8bcc2' },
  ],
};
export const diode3a = twoLegs({
  type: 'diode3a', name: 'Power diode (3 A)', ref: 'diode', words: ['dioda', 'prostownicza', 'rectifier', 'Schottky', 'mocy'], box: [1.15, -1.05, 4.85, 1.05], art: do201,
  pins: AK(6, 'current flows in here', 'and out here (toward −)'), symbol: "<path d='M0 0H1.5M2.5 0H4M1.5 -0.7V0.7L2.5 0ZM2.5 -0.7V0.7'/>",
}, DIODES_3A);

export const varistor: PartDef = {
  type: 'varistor', name: 'Varistor (MOV)', words: ['warystor', 'zabezpieczenie', 'przepięcie', 'MOV', 'VDR', 'surge'],
  group: 'Basic parts', ref: 'rv', box: [-0.05, -2.75, 2.05, -0.6],
  symbol: "<rect x='1' y='-0.45' width='2' height='0.9'/><path d='M0 0H1M3 0H4M0.7 1H1.3L2.9 -1'/>",
  pins: LEGS(2),
  params: { clamp: { label: 'Voltage', options: [18, 27, 39, 56, 100, 430].map((v) => [v, `${v} V`]) } },
  defaults: { clamp: 27 },
  // Blocks below its voltage, conducts either way above it.
  sim: (p) => [
    { kind: 'zener_diode', pins: ['~m', 'a'], params: { vf: 0.7, vz: +p.clamp - 0.7 } },
    { kind: 'zener_diode', pins: ['~m', 'b'], params: { vf: 0.7, vz: +p.clamp - 0.7 } },
  ],
  label: (p) => `${p.clamp} V`,
  art: {
    '2d': (p) => `
    <path d="M0 0 V-0.45 L0.4 -0.9 M2 0 V-0.45 L1.6 -0.9" stroke="#a8a8a8" stroke-width="0.12" fill="none" stroke-linejoin="round"/>
    <circle cx="1" cy="-1.7" r="1" fill="#2f6fb5" stroke="#1c4676" stroke-width="0.06"/>
    <text x="1" y="-1.52" font-size="0.5" fill="#fff" text-anchor="middle" font-family="sans-serif">${p.clamp}V</text>`,
    '3d': (p) => [
      leg(0, 0, 0.45, [0.5, 0, 1]), leg(2, 0, 0.45, [1.5, 0, 1]),
      { lathe: [[0, 0], [0.9, 0.03], [1, 0.15], [1, 0.45], [0.9, 0.57], [0, 0.6]], axis: 'y', at: [1, -0.3, 1.8], color: '#2f6fb5' },
      { decal: `${p.clamp}V`, size: [1.3, 0.6], at: [1, 0.31, 1.8], facing: 'front', color: '#ffffff' },
    ],
  },
};

const bridgeOf = (p: string, n: string, a: string, b: string): SimElement[] => [[a, p], [b, p], [n, a], [n, b]].map((pins) => ({ kind: 'diode', pins, params: { Is: 7e-9, n: 1.8 } }));
export const bridge = dip('bridge', 'Bridge rectifier', '~ +−', [['~ (AC)', 'alternating voltage, either way round'], ['~ (AC)', 'alternating voltage, either way round'], ['minus (−)', 'negative output'], ['plus (+)', 'positive output: to a smoothing capacitor']],
  ([['DB107', 1000], ['DB104', 400]] as [string, number][]).map(([id, v]) => real(id, `four rectifier diodes, ${v} V 1 A`, 'DB (DIP-4)', () => bridgeOf('4', '3', '1', '2'), { omits: DISCRETE, max: { amps: 1, watts: 1.5 }, aka: [`${id}S`] })),
  { ...SEMI, ref: 'd', words: ['mostek', 'prostowniczy', 'Graetz', 'rectifier'], symbol: "<path d='M0 0H0.7L2 -1.3L3.3 0H4M0.7 0L2 1.3L3.3 0M1.6 0H2.4M2.2 -0.3L2.5 0L2.2 0.3'/>" });

export const igbt = three('igbt', 'IGBT (N-channel, TO-220)', 'IGBT', [
  ['g', 'gate (G)', 'control: on above about 5 V (no current)'], ['c', 'collector (C)', 'to the load (toward +)'], ['e', 'emitter (E)', 'to −'],
], ([['IRG4BC30UD', 600, 12], ['IRG4BC20UD', 600, 6.5]] as [string, number, number][]).map(([id, v, a]) => real(id, `IGBT, ${v} V ${a} A`, 'TO-220', (): SimElement[] => [
  // A MOSFET that feeds the base of a PNP transistor, and the diode across them.
  { kind: 'nmos', pins: ['~b', 'g', 'e'], params: { vto: 4.5, k: 1, lambda: 0.01 } },
  { kind: 'bjt_pnp', pins: ['e', '~b', 'c'], params: { Is: 1e-12, betaF: 2, betaR: 0.1, nF: 1, nR: 1, earlyVoltage: 200 } },
  { kind: 'diode', pins: ['e', 'c'], params: { vf: 0.9 } },
], { omits: ['switching times and tail current', 'temperature effects', 'breakdown'], max: { amps: a, watts: 2 } })),
{ ...SEMI, ref: 'igbt', words: ['tranzystor', 'mocy', 'power', 'IGBT'], symbol: "<path d='M0 0H1.3M1.3 -0.8V0.8M1.7 -0.8V0.8M1.7 -0.5L2.6 -0.9V-1.5M1.7 0.5L2.6 0.9V1.5M2.1 0.9L2.6 0.9L2.35 0.5'/>" });

const triacOpto = (id: string, ma: number, zero: boolean, aka: string[] = []) => real(id, zero ? `opto-triac, turns on near zero volts, LED ${ma} mA` : `opto-triac, turns on at any moment, LED ${ma} mA`, 'DIP-6', (): SimElement[] => [
  { kind: 'diode', pins: ['1', '~k'], params: { vf: 1.2 } },
  { kind: 'resistor', pins: ['~k', '2'], params: { resistance: 5 } },
  { kind: 'thyristor', pins: ['6', '4', '~k', '2'], params: { bidir: 1, igt: (ma * 0.7) / 1000, rg: 5, ih: 1e-4, vt: 1.5, ron: 5, vzc: zero ? 10 : 0 } },
], { aka, omits: ['turn-on by a fast rise of the voltage', 'temperature effects'], max: { amps: 0.1 } });
const NC: [string, string] = ['NC (not connected)', 'not connected inside'];
export const optotriac = dip('optotriac', 'Optocoupler with triac output', 'MOC', [
  ['anode of the LED', 'current flows in here, through a resistor (5–20 mA)'], ['cathode of the LED', 'and out here (toward −)'], NC,
  ['T1 (triac output)', 'to the gate of a big triac'], NC, ['T2 (triac output)', 'through a resistor to the T2 side of the big triac'],
], [triacOpto('MOC3021', 15, false, ['MOC3020']), triacOpto('MOC3023', 5, false), triacOpto('MOC3041', 15, true, ['MOC3061']), triacOpto('MOC3043', 5, true, ['MOC3063'])], { words: ['transoptor', 'optotriak', 'optocoupler', 'triak'] });

/** Turns ratio, primary inductance (H), winding resistances (Ω) and coupling. */
const wound = (id: string, about: string, ratio: number, inductance: number, dcr1: number, dcr2: number, k: number, amps: number): Model => ({
  id, name: id, fidelity: 'datasheet', about, pkg: 'PCB, 4 pins', omits: ['core losses', 'saturation'], max: { amps },
  sim: () => [{ kind: 'coupled_inductor', pins: ['p1', 'p2', 's1', 's2'], params: { l1: inductance, l2: +(inductance / ratio ** 2).toPrecision(4), k, dcr1, dcr2 } }],
});
const RATIO: Record<string, number> = { '230 V / 12 V 6 VA': 17, 'EE16 flyback 10:1': 10, 'Pulse 1:1 1 mH': 1 };
const ratioOf = (p: Params) => RATIO[String(p.model)] ?? +p.ratio;
const turns = (p: Params) => (ratioOf(p) < 1 ? `1 : ${Math.round(1 / ratioOf(p))}` : `${ratioOf(p)} : 1`);
const transformers: Model[] = [
  { id: 'generic', name: 'Generic', fidelity: 'ideal', about: 'any turns ratio' },
  wound('230 V / 12 V 6 VA', 'mains transformer, 50 Hz', 17, 25, 700, 2.4, 0.998, 0.5),
  wound('EE16 flyback 10:1', 'flyback transformer, 5 V 1 A, 60–130 kHz', 10, 1.2e-3, 3, 0.05, 0.99, 1),
  wound('Pulse 1:1 1 mH', 'pulse transformer for signals and gates', 1, 1e-3, 0.5, 0.5, 0.998, 0.1),
];
/** Windings: the primary's inductance is set so that it takes little current from 50 Hz up. */
export const transformer: PartDef = withModels<PartDef>({
  type: 'transformer', name: 'Transformer', words: ['transformator', 'trafo', 'Transformator', 'transformateur', 'transformador', 'trasformatore'],
  group: 'Basic parts', ref: 't', box: [-0.55, -3.35, 4.55, 0.35],
  symbol: "<path d='M0 -1H1.3A0.33 0.33 0 0 1 1.3 -0.33A0.33 0.33 0 0 1 1.3 0.33A0.33 0.33 0 0 1 1.3 1H0M4 -1H2.7A0.33 0.33 0 0 0 2.7 -0.33A0.33 0.33 0 0 0 2.7 0.33A0.33 0.33 0 0 0 2.7 1H4M1.9 -1V1M2.1 -1V1'/>",
  pins: [
    { id: 'p1', x: 0, y: 0, name: 'primary, start (dot)', does: 'alternating voltage in' }, { id: 'p2', x: 4, y: 0, name: 'primary, end', does: 'alternating voltage in' },
    { id: 's1', x: 0, y: -3, name: 'secondary, start (dot)', does: 'in step with the start of the primary' }, { id: 's2', x: 4, y: -3, name: 'secondary, end', does: 'alternating voltage out' },
  ],
  models: transformers,
  params: {
    model: modelParam(transformers),
    ratio: { generic: true, label: 'Turns ratio', options: [[0.1, '1 : 10'], [0.2, '1 : 5'], [0.5, '1 : 2'], [1, '1 : 1'], [2, '2 : 1'], [5, '5 : 1'], [10, '10 : 1']] },
    inductance: { generic: true, label: 'Primary inductance', range: [1e-4, 10, 0], unit: 'H', advanced: true },
  },
  defaults: { model: 'generic', ratio: 2, inductance: 1 },
  sim: (p) => [{ kind: 'coupled_inductor', pins: ['p1', 'p2', 's1', 's2'], params: { l1: +p.inductance, l2: +p.inductance / (+p.ratio) ** 2, k: 0.999, dcr1: 1, dcr2: +(1 / (+p.ratio) ** 2).toPrecision(3) } }],
  label: (p) => turns(p),
  // A small core with its two windings side by side, legs on either side of the board's channel.
  art: {
    '2d': (p) => `
    <rect x="-0.5" y="-3.3" width="5" height="3.6" rx="0.1" fill="#6f757d" stroke="#3c4046" stroke-width="0.06"/>
    <rect x="0.35" y="-3.05" width="3.3" height="1.4" rx="0.2" fill="#c98a3a" stroke="#7d5118" stroke-width="0.05"/>
    <rect x="0.35" y="-1.35" width="3.3" height="1.4" rx="0.2" fill="#b5652a" stroke="#6d3912" stroke-width="0.05"/>
    <text x="2" y="-0.45" font-size="0.62" fill="#fff" text-anchor="middle" font-family="sans-serif">${turns(p)}</text>
    <circle cx="0" cy="-0.5" r="0.12" fill="#fff"/><circle cx="0" cy="-2.5" r="0.12" fill="#fff"/>`,
    '3d': (p) => [
      ...[[0, 0], [4, 0], [0, -3], [4, -3]].map(([x, y]) => leg(x, y, 0.5)),
      { box: [5, 3.6, 0.5], at: [2, -1.5, 0.5], color: '#33363b' },
      { box: [5, 1, 3], at: [2, -1.5, 2.2], round: 0.04, color: '#7b8088' },
      { box: [3, 3.2, 2], at: [2, -1.5, 2.2], round: 0.15, color: '#bd7431' },
      { decal: turns(p), size: [2, 0.8], at: [2, -1.5, 3.71], color: '#ffffff' },
    ],
  },
});

export const POWER_PANEL: PartDef[] = [scr, triac, diac, igbt, bridge, tvs];
export const POWER_VARIANTS: PartDef[] = [scr220, triac220, diode3a, optotriac];
export const POWER_BASIC: PartDef[] = [varistor, transformer];
