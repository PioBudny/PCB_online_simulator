// Semiconductors: diodes (1N4148, Schottky, Zener) and transistors (NPN, PNP, MOSFET).
import { METAL, leg, type Param, type PartDef, type Solid } from './types';
import { BJT_OMITS, DIODES, DISCRETE, MOS_OMITS, NMOS, NPN, PNP, ZENERS_1N52, ZENERS_HALF_WATT } from './discrete-models';
import { BJT_CARDS, DIODE_CARDS, MOS_CARDS, modelParam, pkgOf, pkgParam, withModels, type Model } from './models';

/** DO-35 glass body (translucent, in the given color) with a black band on the cathode side. */
export const glassDiode = (color: string): PartDef['art'] => ({
  '2d': () => `
    <line x1="0" y1="0" x2="4" y2="0" stroke="#a8a8a8" stroke-width="0.12" stroke-linecap="round"/>
    <rect x="1.35" y="-0.28" width="1.3" height="0.56" rx="0.22" fill="${color}" fill-opacity="0.8" stroke="#00000055" stroke-width="0.04"/>
    <rect x="1.75" y="-0.08" width="0.5" height="0.16" fill="#000" opacity="0.25"/>
    <rect x="2.3" y="-0.28" width="0.18" height="0.56" fill="#1a1a1a"/>
    <path d="M1.5 -0.15 h1" stroke="#fff" stroke-width="0.07" stroke-linecap="round" opacity="0.5"/>`,
  // DO-35: 3.8 mm clear glass body with the metal slugs inside and a black band on the cathode side.
  '3d': () => [
    leg(0, 0, 0.42, [4, 0, 0.42], [4, 0, -0.3]),
    ...[1.5, 2.5].map((x): Solid => ({ cyl: [0.2, 0.42], axis: 'x', at: [x, 0, 0.42], color: METAL })),
    { box: [0.14, 0.24, 0.24], at: [2, 0, 0.42], color: '#3a3a3a' },
    { lathe: [[0, 0], [0.22, 0.02], [0.33, 0.08], [0.37, 0.2], [0.37, 1.3], [0.33, 1.42], [0.22, 1.48], [0, 1.5]], axis: 'x', at: [1.25, 0, 0.42], color, opacity: 0.55 },
    { lathe: [[0.375, 1.14], [0.375, 1.3]], axis: 'x', at: [1.25, 0, 0.42], color: '#151515' },
  ],
});

/** DO-41: black epoxy body 5 mm long with a gray band on the cathode side (1 A rectifiers, Schottky diodes). */
export const do41: PartDef['art'] = {
  '2d': () => `
    <line x1="0" y1="0" x2="4" y2="0" stroke="#a8a8a8" stroke-width="0.14" stroke-linecap="round"/>
    <rect x="1" y="-0.52" width="2" height="1.04" rx="0.18" fill="#1c1c1c" stroke="#000" stroke-width="0.04"/>
    <rect x="2.5" y="-0.52" width="0.22" height="1.04" fill="#b8bcc2"/>
    <path d="M1.15 -0.3 h1.25" stroke="#fff" stroke-width="0.08" stroke-linecap="round" opacity="0.25"/>`,
  '3d': () => [
    leg(0, 0, 0.6, [4, 0, 0.6], [4, 0, -0.3]),
    { lathe: [[0, 0], [0.44, 0.03], [0.53, 0.15], [0.53, 1.85], [0.44, 1.97], [0, 2]], axis: 'x', at: [1, 0, 0.6], color: '#1c1c1c' },
    { lathe: [[0.54, 1.5], [0.54, 1.72]], axis: 'x', at: [1, 0, 0.6], color: '#b8bcc2' },
  ],
};
const do35 = glassDiode('#e8732e');

const diodeModels: Model[] = [
  {
    id: '1N4148', name: '1N4148', aka: ['LL4148'], fidelity: 'datasheet', pkg: 'DO-35',
    about: 'small-signal switching diode, 100 V 200 mA', values: 'forward drop 0.7 V', omits: DISCRETE,
    sim: () => [{ kind: 'diode', pins: ['a', 'k'], params: { vf: 0.7 } }],
  },
  {
    id: '1N4007', name: '1N4007', kind: 'Rectifier diode', aka: ['rectifier'], fidelity: 'datasheet', pkg: 'DO-41',
    about: 'rectifier diode, 1000 V 1 A', values: 'IS = 7 nA, N = 1.8, RS = 40 mΩ (about 0.9 V at 1 A)', omits: DISCRETE,
    spice: { text: DIODE_CARDS, use: 'd1n4007', pins: ['a', 'k'] },
  },
  {
    id: '1N5819', name: '1N5819', kind: 'Schottky diode', aka: ['SS14', 'schottky'], fidelity: 'datasheet', pkg: 'DO-41',
    about: 'Schottky diode, 40 V 1 A, low forward drop', values: 'forward drop 0.3 V', omits: DISCRETE,
    sim: () => [{ kind: 'schottky_diode', pins: ['a', 'k'], params: { vf: 0.3 } }],
  },
  ...DIODES,
  {
    id: 'generic', name: 'Generic', fidelity: 'ideal', about: 'a diode with the forward drop you set', omits: DISCRETE,
  },
];

const DIODE_KIND = { models: diodeModels, packages: ['DO-35', 'DO-41'] };
export const diode = withModels({
  type: 'diode',
  name: 'Diode',
  words: ['dioda', 'prostownicza', 'rectifier', 'Schottky', 'Schottky\'ego'],
  group: 'Semiconductors',
  box: (p) => (pkgOf(DIODE_KIND, p) === 'DO-41' ? [0.95, -0.55, 3.05, 0.55] : [1.3, -0.3, 2.7, 0.3]),
  symbol: "<path d='M0 0H1.5M2.5 0H4M1.5 -0.7V0.7L2.5 0ZM2.5 -0.7V0.7'/>",
  pins: [
    { id: 'a', x: 0, y: 0, name: 'anode', does: 'current flows in here' },
    { id: 'k', x: 4, y: 0, name: 'cathode (banded side)', does: 'and out here (toward −)' },
  ],
  models: diodeModels,
  packages: ['DO-35', 'DO-41'],
  params: {
    model: modelParam(diodeModels),
    pkg: pkgParam(['DO-35', 'DO-41']),
    vf: { label: 'Forward voltage', range: [0.15, 1.5, 0.01], unit: 'V', common: [0.3, 0.7, 1], generic: true },
  },
  defaults: { model: '1N4148', pkg: 'DO-35', vf: 0.7 },
  sim: (p) => [{ kind: 'diode', pins: ['a', 'k'], params: { vf: +p.vf } }],
  label: (p) => `diode ${p.vf} V`,
  art: {
    '2d': (p, v) => (pkgOf(DIODE_KIND, p) === 'DO-41' ? do41 : do35)['2d'](p, v),
    '3d': (p, v) => (pkgOf(DIODE_KIND, p) === 'DO-41' ? do41 : do35)['3d'](p, v),
  },
} satisfies PartDef);

// Kept so that circuits saved with it still open; the components panel offers it as the Diode's 1N5819 model.
export const schottky = {
  type: 'schottky',
  name: '1N5819 Schottky diode',
  group: 'Semiconductors',
  box: [0.95, -0.55, 3.05, 0.55],
  symbol: "<path d='M0 0H1.5M2.5 0H4M1.5 -0.7V0.7L2.5 0ZM2.2 -0.5V-0.7H2.5V0.7H2.8V0.5'/>",
  pins: [
    { id: 'a', x: 0, y: 0, name: 'anode', does: 'current flows in here' },
    { id: 'k', x: 4, y: 0, name: 'cathode (banded side)', does: 'and out here (toward −)' },
  ],
  params: {},
  defaults: {},
  // About 0.3 V forward drop, 1 A: for supplies and polarity protection.
  sim: () => [{ kind: 'schottky_diode', pins: ['a', 'k'], params: { vf: 0.3 } }],
  label: () => '1N5819',
  art: do41,
} satisfies PartDef;

const zenerModels: Model[] = [
  { id: 'generic', name: 'Generic', fidelity: 'ideal', about: 'a Zener diode with the voltage you set', omits: ['temperature effects'] },
  ...ZENERS_HALF_WATT,
  ...ZENERS_1N52,
];
export const zener = withModels({
  type: 'zener',
  name: 'Zener diode',
  group: 'Semiconductors',
  box: [1.3, -0.3, 2.7, 0.3],
  symbol: "<path d='M0 0H1.5M2.5 0H4M1.5 -0.7V0.7L2.5 0ZM2.3 -0.9L2.5 -0.7V0.7L2.7 0.9'/>",
  pins: [
    { id: 'a', x: 0, y: 0, name: 'anode', does: 'to − in a voltage reference' },
    { id: 'k', x: 4, y: 0, name: 'cathode (banded side)', does: 'to + through a resistor: holds the Zener voltage' },
  ],
  models: zenerModels,
  params: { model: modelParam(zenerModels), vz: { label: 'Zener voltage', range: [2.4, 47, 0], unit: 'V', common: [3.3, 4.7, 5.1, 6.2, 9.1, 12], generic: true } },
  defaults: { model: 'generic', vz: 5.1 },
  // Used in reverse (cathode toward +): above its Zener voltage it conducts and holds that voltage.
  sim: (p) => [{ kind: 'zener_diode', pins: ['a', 'k'], params: { vf: 0.7, vz: p.vz } }],
  label: (p) => `${p.vz} V`,
  art: glassDiode('#b8c4d6'),
} satisfies PartDef);

/** TO-92 package from above: black D shape, flat labeled face toward the pins, legs bent to the grid. */
export const to92 = (label: string): PartDef['art'] => ({
  '2d': () => `
    <path d="M0 0 V-0.3 L0.55 -0.65 M1 0 V-0.65 M2 0 V-0.3 L1.45 -0.65" stroke="#a8a8a8" stroke-width="0.12" fill="none" stroke-linejoin="round"/>
    <path d="M-0.05 -0.6 H2.05 V-1.15 A1.05 1.05 0 0 0 -0.05 -1.15 Z" fill="#1e1e1e" stroke="#000" stroke-width="0.05"/>
    <rect x="-0.05" y="-0.78" width="2.1" height="0.18" fill="#3a3a3a"/>
    <path d="M0.25 -1.6 a0.9 0.9 0 0 1 0.6 -0.5" stroke="#fff" stroke-width="0.08" stroke-linecap="round" fill="none" opacity="0.25"/>
    <text x="1" y="-1.05" font-size="${Math.min(0.42, 3.4 / label.length).toFixed(2)}" fill="#ccc" text-anchor="middle" font-family="sans-serif">${label}</text>`,
  // TO-92: 4.6 mm D-shaped epoxy body, flat face (printed type) toward the viewer, legs spread to the grid.
  '3d': () => {
    const d = Array.from({ length: 41 }, (_, k): [number, number] => [1 + 0.84 * Math.cos((k * Math.PI) / 20), -0.3 + Math.min(0.46, 0.84 * Math.sin((k * Math.PI) / 20))]);
    return [
      ...[0, 1, 2].map((x) => leg(x, 0, 0.35, [1 + (x - 1) * 0.5, 0, 0.75], [1 + (x - 1) * 0.5, 0, 1.1])),
      { prism: d, z: [1, 2.8], color: '#1d1d1d' },
      { decal: label.replace(/^([A-Z]+)/, '$1\n'), size: [1.4, 1.1], at: [1, 0.25, 2.05], facing: 'front', color: '#c9c9c9' },
    ];
  },
});

/** A TO-92 drawing with the part number of the chosen model printed on it. */
export const printed = (text: (p: Record<string, number | string>) => string): PartDef['art'] => ({
  '2d': (p, v) => to92(text(p))['2d'](p, v),
  '3d': (p, v) => to92(text(p))['3d'](p, v),
});
/** The part number printed on a TO-92 body: the model's, or the kind for a generic part. */
export const marking = (models: Model[], kind: string) => (p: Record<string, number | string>) => (p.model === 'generic' ? kind : String(p.model ?? models[0].id));

const npnModels: Model[] = [
  { id: 'BC546', name: 'BC546', aka: ['BC546B'], fidelity: 'datasheet', pkg: 'TO-92', about: 'small-signal NPN, 65 V 100 mA', values: 'β = 300, VA = 75 V', omits: BJT_OMITS,
    sim: () => [{ kind: 'bjt_npn', pins: ['c', 'b', 'e'], params: { Is: 1e-14, betaF: 300, betaR: 1, nF: 1, nR: 1, earlyVoltage: 75 } }] },
  { id: 'BC547', name: 'BC547', aka: ['BC547B'], fidelity: 'datasheet', pkg: 'TO-92', about: 'small-signal NPN, 45 V 100 mA', values: 'β = 290, VA = 63 V', omits: BJT_OMITS,
    spice: { text: BJT_CARDS, use: 'bc547b', pins: ['c', 'b', 'e'] } },
  ...NPN.cbe,
  { id: 'generic', name: 'Generic', fidelity: 'ideal', about: 'an NPN transistor with the gain you set', omits: BJT_OMITS },
];
const bjtParams: Record<string, Param> = {
  betaF: { label: 'Current gain β', range: [10, 1000, 0], common: [100, 300], generic: true },
  earlyVoltage: { label: 'Early voltage', range: [5, 500, 0], unit: 'V', advanced: true, generic: true },
};

export const transistor = withModels({
  type: 'transistor',
  name: 'NPN transistor',
  words: ['tranzystor', 'bipolarny', 'BJT', 'npn'],
  group: 'Semiconductors',
  box: [-0.1, -2.25, 2.1, -0.55],
  symbol: "<circle cx='2.2' cy='0' r='1.25'/><path d='M0 0H1.6M1.6 -0.7V0.7M1.6 -0.3L2.6 -0.9V-1.5M1.6 0.3L2.6 0.9V1.5M2.15 0.85L2.6 0.9L2.4 0.45'/>",
  pins: [
    { id: 'c', x: 0, y: 0, name: 'collector (C)', does: 'to the load (toward +)' },
    { id: 'b', x: 1, y: 0, name: 'base (B)', does: 'control: a small current through a resistor' },
    { id: 'e', x: 2, y: 0, name: 'emitter (E)', does: 'to −' },
  ],
  models: npnModels,
  params: { model: modelParam(npnModels), ...bjtParams },
  defaults: { model: 'BC546', betaF: 300, earlyVoltage: 75 },
  sim: (p) => [{ kind: 'bjt_npn', pins: ['c', 'b', 'e'], params: { Is: 1e-14, betaF: +p.betaF, betaR: 1, nF: 1, nR: 1, earlyVoltage: +p.earlyVoltage } }],
  label: (p) => `NPN β ${p.betaF}`,
  art: printed(marking(npnModels, 'NPN')),
} satisfies PartDef);

const ebcModels: Model[] = [
  { id: '2N2222', name: '2N2222', max: { amps: 0.6 }, aka: ['PN2222', 'PN2222A', '2N2222A'], fidelity: 'datasheet', pkg: 'TO-92', about: 'general-purpose NPN, 40 V 600 mA (pins E B C)', values: 'β = 200, VA = 74 V', omits: BJT_OMITS,
    spice: { text: BJT_CARDS, use: 'q2n2222a', pins: ['c', 'b', 'e'] } },
  { id: '2N3904', name: '2N3904', max: { amps: 0.2 }, aka: ['MMBT3904'], fidelity: 'datasheet', pkg: 'TO-92', about: 'small-signal NPN, 40 V 200 mA (pins E B C)', values: 'β = 300, VA = 74 V', omits: BJT_OMITS,
    spice: { text: BJT_CARDS, use: 'q2n3904', pins: ['c', 'b', 'e'] } },
  ...NPN.ebc,
];
/** NPN transistors with the American pin order E B C (seen from the flat side). */
export const npnEbc = withModels({
  type: 'npn_ebc',
  name: 'NPN transistor (E B C)',
  words: ['tranzystor', 'bipolarny', 'BJT', 'npn'],
  group: 'Semiconductors',
  ref: 'transistor',
  box: [-0.1, -2.25, 2.1, -0.55],
  symbol: "<circle cx='2.2' cy='0' r='1.25'/><path d='M0 0H1.6M1.6 -0.7V0.7M1.6 -0.3L2.6 -0.9V-1.5M1.6 0.3L2.6 0.9V1.5M2.15 0.85L2.6 0.9L2.4 0.45'/>",
  pins: [
    { id: 'e', x: 0, y: 0, name: 'emitter (E)', does: 'to −' },
    { id: 'b', x: 1, y: 0, name: 'base (B)', does: 'control: a small current through a resistor' },
    { id: 'c', x: 2, y: 0, name: 'collector (C)', does: 'to the load (toward +)' },
  ],
  models: ebcModels,
  params: { model: modelParam(ebcModels) },
  defaults: { model: '2N2222' },
  sim: () => [],
  label: () => '',
  art: printed(marking(ebcModels, 'NPN')),
} satisfies PartDef);

const pnpModels: Model[] = [
  { id: 'BC556', name: 'BC556', aka: ['BC556B'], fidelity: 'datasheet', pkg: 'TO-92', about: 'small-signal PNP, 65 V 100 mA', values: 'β = 300, VA = 100 V', omits: BJT_OMITS,
    sim: () => [{ kind: 'bjt_pnp', pins: ['c', 'b', 'e'], params: { Is: 1e-14, betaF: 300, betaR: 1, nF: 1, nR: 1, earlyVoltage: 100 } }] },
  { id: 'BC557', name: 'BC557', aka: ['BC557B'], fidelity: 'datasheet', pkg: 'TO-92', about: 'small-signal PNP, 45 V 100 mA', values: 'β = 250, VA = 45 V', omits: BJT_OMITS,
    spice: { text: BJT_CARDS, use: 'bc557b', pins: ['c', 'b', 'e'] } },
  ...PNP.cbe,
  { id: 'generic', name: 'Generic', fidelity: 'ideal', about: 'a PNP transistor with the gain you set', omits: BJT_OMITS },
];
export const pnp = withModels({
  type: 'pnp',
  name: 'PNP transistor',
  words: ['tranzystor', 'bipolarny', 'BJT', 'pnp'],
  group: 'Semiconductors',
  box: [-0.1, -2.25, 2.1, -0.55],
  symbol: "<circle cx='2.2' cy='0' r='1.25'/><path d='M0 0H1.6M1.6 -0.7V0.7M1.6 -0.3L2.6 -0.9V-1.5M1.6 0.3L2.6 0.9V1.5M1.75 0.75L1.65 0.3L2.1 0.35'/>",
  pins: [
    { id: 'c', x: 0, y: 0, name: 'collector (C)', does: 'to the load (toward −)' },
    { id: 'b', x: 1, y: 0, name: 'base (B)', does: 'control: pulled below the emitter through a resistor' },
    { id: 'e', x: 2, y: 0, name: 'emitter (E, toward +)', does: 'to +' },
  ],
  models: pnpModels,
  params: { model: modelParam(pnpModels), ...bjtParams },
  defaults: { model: 'BC556', betaF: 300, earlyVoltage: 100 },
  sim: (p) => [{ kind: 'bjt_pnp', pins: ['c', 'b', 'e'], params: { Is: 1e-14, betaF: +p.betaF, betaR: 1, nF: 1, nR: 1, earlyVoltage: +p.earlyVoltage } }],
  label: (p) => `PNP β ${p.betaF}`,
  art: printed(marking(pnpModels, 'PNP')),
} satisfies PartDef);

const mosModels: Model[] = [
  { id: 'BS170', name: 'BS170', fidelity: 'datasheet', pkg: 'TO-92', about: 'small N-channel MOSFET, 60 V 0.5 A', values: 'threshold 2.1 V, k = 0.1 A/V²', omits: MOS_OMITS,
    sim: () => [{ kind: 'nmos', pins: ['d', 'g', 's'], params: { vto: 2.1, k: 0.1, lambda: 0.02 } }] },
  ...NMOS.dgs,
  { id: 'generic', name: 'Generic', fidelity: 'ideal', about: 'an N-channel MOSFET with the threshold you set', omits: MOS_OMITS },
];
export const mosfet = withModels({
  type: 'mosfet',
  name: 'MOSFET (N-channel)',
  words: ['tranzystor', 'polowy', 'mosfet', 'FET', 'nmos'],
  group: 'Semiconductors',
  box: [-0.1, -2.25, 2.1, -0.55],
  symbol: "<circle cx='2.2' cy='0' r='1.25'/><path d='M0 0.5H1.5V-0.6M1.8 -0.7V-0.3M1.8 -0.15V0.15M1.8 0.3V0.7M1.8 -0.5H2.6V-1.5M1.8 0.5H2.6V1.5M1.8 0H2.6V0.5M2.0 -0.2L1.8 0L2.0 0.2'/>",
  pins: [
    { id: 'd', x: 0, y: 0, name: 'drain (D)', does: 'to the load (toward +)' },
    { id: 'g', x: 1, y: 0, name: 'gate (G)', does: 'control: on above about 2 V (no current)' },
    { id: 's', x: 2, y: 0, name: 'source (S, toward −)', does: 'to −' },
  ],
  models: mosModels,
  params: {
    model: modelParam(mosModels),
    vto: { label: 'Threshold voltage', range: [0.5, 5, 0.1], unit: 'V', common: [2.1], generic: true },
    k: { label: 'Transconductance k', range: [0.001, 10, 0], unit: 'A/V²', advanced: true, generic: true },
  },
  defaults: { model: 'BS170', vto: 2.1, k: 0.1 },
  // Turns on above about 2 V between gate and source; the gate draws no current.
  sim: (p) => [{ kind: 'nmos', pins: ['d', 'g', 's'], params: { vto: +p.vto, k: +p.k, lambda: 0.02 } }],
  label: (p) => `NMOS ${p.vto} V`,
  art: printed(marking(mosModels, 'NMOS')),
} satisfies PartDef);

/** TO-220 package (power transistors, regulators): black body with the printed type, the metal tab with its
 *  mounting hole above it, three legs. */
export const to220 = (top: string, bottom = ''): PartDef['art'] => ({
  '2d': () => `
    <path d="M0 0 V-0.75 M1 0 V-0.75 M2 0 V-0.75" stroke="#a8a8a8" stroke-width="0.16"/>
    <path d="M-0.98 -4.7 H2.98 V-3.05 H-0.98 Z" fill="#c4c7cc" stroke="#8a8d92" stroke-width="0.05"/>
    <path d="M-0.98 -4.15 h0.25 v-0.25 h-0.25 M2.98 -4.15 h-0.25 v-0.25 h0.25" fill="#9da0a5"/>
    <circle cx="1" cy="-3.95" r="0.36" fill="#55585d" stroke="#8a8d92" stroke-width="0.05"/>
    <rect x="-0.98" y="-3.1" width="3.96" height="2.4" rx="0.08" fill="#1d1d1f" stroke="#000" stroke-width="0.05"/>
    <path d="M-0.85 -3 H2.85" stroke="#fff" stroke-width="0.06" opacity="0.18"/>
    <text x="1" y="-1.95" font-size="${top.length > 6 ? 0.5 : 0.62}" fill="#d5d5d5" text-anchor="middle" font-family="ui-monospace, Menlo, Consolas, monospace" font-weight="bold">${top}</text>
    <text x="1" y="-1.2" font-size="0.42" fill="#a5a5a5" text-anchor="middle" font-family="ui-monospace, Menlo, Consolas, monospace">${bottom}</text>`,
  // TO-220 standing upright: 10 × 9 × 4.5 mm body, 1.3 mm tab rising 6.5 mm above it, printed face toward the viewer.
  '3d': () => [
    ...[0, 1, 2].map((x) => leg(x, 0, 1.3)),
    { box: [3.94, 1.25, 3.6], at: [1, 0.05, 3.1], round: 0.06, color: '#1b1b1d' },
    { box: [3.9, 0.5, 6.06], at: [1, -0.8, 4.37], color: METAL },
    { cyl: [0.36, 0.54], at: [1, -0.8, 6.15], axis: 'y', color: '#3d4045' },
    { decal: bottom ? `${top}\n${bottom}` : top, size: [3, 1.6], at: [1, 0.69, 3.3], facing: 'front', color: '#d0d0d0' },
  ],
});
/** TO-126 package (medium-power transistors): a small flat black body with its mounting hole, legs one pitch apart. */
export const to126 = (label: string): PartDef['art'] => ({
  '2d': () => `
    <path d="M0 0 V-0.75 M1 0 V-0.75 M2 0 V-0.75" stroke="#a8a8a8" stroke-width="0.14"/>
    <rect x="-0.53" y="-5" width="3.06" height="4.3" rx="0.1" fill="#1d1d1f" stroke="#000" stroke-width="0.05"/>
    <circle cx="1" cy="-3.6" r="0.6" fill="#6b6e73" stroke="#000" stroke-width="0.05"/>
    <text x="1" y="-1.6" font-size="0.62" fill="#d5d5d5" text-anchor="middle" font-family="ui-monospace, Menlo, Consolas, monospace" font-weight="bold">${label}</text>`,
  '3d': () => [
    ...[0, 1, 2].map((x) => leg(x, 0, 1.3)),
    { box: [3.06, 1, 4.2], at: [1, 0, 3.4], round: 0.05, color: '#1b1b1d' },
    { cyl: [0.6, 1.02], at: [1, 0, 4.7], axis: 'y', color: '#6b6e73' },
    { decal: label, size: [2.4, 0.9], at: [1, 0.51, 2.7], facing: 'front', color: '#d0d0d0' },
  ],
});
export const TO126_BOX: [number, number, number, number] = [-0.6, -5.05, 2.6, -0.65];
export const TO220_BOX: [number, number, number, number] = [-1.05, -4.75, 3.05, -0.65];

const powerModels: Model[] = [
  { id: 'IRLZ44N', name: 'IRLZ44N', aka: ['IRLZ44'], fidelity: 'datasheet', pkg: 'TO-220', about: 'logic-level power MOSFET, 55 V 47 A, fully on at 5 V (pins G D S)', values: 'threshold 1.8 V, on-resistance about 22 mΩ', omits: MOS_OMITS,
    spice: { text: MOS_CARDS, use: 'irlz44n', pins: ['d', 'g', 's'] } },
  ...NMOS.to220,
];
/** Power MOSFETs in TO-220: pins G D S. */
export const mosfet220 = withModels({
  type: 'mosfet220',
  name: 'Power MOSFET (N-channel, TO-220)',
  words: ['tranzystor', 'polowy', 'mocy', 'mosfet', 'FET', 'nmos', 'power'],
  group: 'Semiconductors',
  ref: 'mosfet',
  box: TO220_BOX,
  symbol: "<circle cx='2.2' cy='0' r='1.25'/><path d='M0 0.5H1.5V-0.6M1.8 -0.7V-0.3M1.8 -0.15V0.15M1.8 0.3V0.7M1.8 -0.5H2.6V-1.5M1.8 0.5H2.6V1.5M1.8 0H2.6V0.5M2.0 -0.2L1.8 0L2.0 0.2'/>",
  pins: [
    { id: 'g', x: 0, y: 0, name: 'gate (G)', does: 'control: no current; see the model for its threshold voltage' },
    { id: 'd', x: 1, y: 0, name: 'drain (D, tab)', does: 'to the load (toward +)' },
    { id: 's', x: 2, y: 0, name: 'source (S)', does: 'to −' },
  ],
  models: powerModels,
  params: { model: modelParam(powerModels) },
  defaults: { model: 'IRLZ44N' },
  sim: () => [],
  label: () => '',
  art: {
    '2d': (p, v) => to220(String(p.model ?? 'IRLZ44N'))['2d'](p, v),
    '3d': (p, v) => to220(String(p.model ?? 'IRLZ44N'))['3d'](p, v),
  },
} satisfies PartDef);
