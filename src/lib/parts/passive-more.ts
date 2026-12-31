// More passive parts: inductor, film capacitor, resistor network, fuse, resettable fuse and speaker.
import { si, ohm } from './format';
import { farad } from './passive';
import { METAL, leg, type PartDef, type Solid } from './types';

const EITHER = 'either way round';
/** Two legs `d` holes apart. */
const legs = (d: number): PartDef['pins'] => [{ id: 'a', x: 0, y: 0, name: 'leg 1', does: EITHER }, { id: 'b', x: d, y: 0, name: 'leg 2', does: EITHER }];

export const inductor = {
  type: 'inductor',
  name: 'Inductor',
  words: ['cewka', 'dławik', 'indukcyjność', 'coil', 'choke', 'Spule', 'bobine', 'bobina'],
  group: 'Basic parts',
  ref: 'l',
  box: [0.6, -0.55, 3.4, 0.55],
  symbol: "<path d='M0 0H0.8A0.4 0.4 0 0 1 1.6 0A0.4 0.4 0 0 1 2.4 0A0.4 0.4 0 0 1 3.2 0H4'/>",
  pins: legs(4),
  params: {
    inductance: { label: 'Inductance', range: [1e-6, 1, 0], unit: 'H', series: true, common: [10e-6, 47e-6, 100e-6, 220e-6, 1e-3, 10e-3, 100e-3] },
    dcr: { label: 'Wire resistance', range: [0.01, 100, 0], unit: 'Ω', advanced: true },
  },
  defaults: { inductance: 1e-3, dcr: 2 },
  sim: (p) => [{ kind: 'inductor', pins: ['a', 'b'], params: { inductance: p.inductance, dcr: p.dcr, coreLossResistance: 1e5 } }],
  label: (p) => si(+p.inductance, 'H'),
  // Axial choke: a green lacquered body, thicker at the ends.
  art: {
    '2d': (p) => `
    <line x1="0" y1="0" x2="4" y2="0" stroke="#a8a8a8" stroke-width="0.13" stroke-linecap="round"/>
    <path d="M0.95 -0.5 a0.5 0.5 0 0 0 0 1 c0.25 0 0.3 -0.08 0.5 -0.08 h1.1 c0.2 0 0.25 0.08 0.5 0.08 a0.5 0.5 0 0 0 0 -1 c-0.25 0 -0.3 0.08 -0.5 0.08 h-1.1 c-0.2 0 -0.25 -0.08 -0.5 -0.08 z" transform="translate(0.24 0) scale(0.88 1)" fill="#5f8f6a" stroke="#345c3e" stroke-width="0.05"/>
    <text x="2" y="0.16" font-size="0.46" fill="#fff" text-anchor="middle" font-family="sans-serif">${si(+p.inductance, 'H').replace(' ', '')}</text>`,
    '3d': (p) => [
      leg(0, 0, 0.6, [4, 0, 0.6], [4, 0, -0.3]),
      { lathe: [[0, 0], [0.4, 0.04], [0.54, 0.2], [0.54, 0.45], [0.48, 0.65], [0.48, 1.75], [0.54, 1.95], [0.54, 2.2], [0.4, 2.36], [0, 2.4]], axis: 'x', at: [0.8, 0, 0.6], color: '#5f8f6a' },
      { decal: si(+p.inductance, 'H').replace(' ', ''), size: [1, 0.4], at: [2, 0, 1.09], color: '#ffffff' },
    ],
  },
} satisfies PartDef;

export const film = {
  type: 'film',
  name: 'Film capacitor',
  words: ['kondensator', 'foliowy', 'MKT', 'MKP', 'Folienkondensator'],
  group: 'Basic parts',
  ref: 'c',
  box: [-0.45, -0.55, 2.45, 0.55],
  symbol: "<path d='M0 0H1.7M2.3 0H4M1.7 -1V1M2.3 -1V1'/>",
  pins: legs(2),
  params: { capacitance: { label: 'Capacitance', range: [1e-9, 10e-6, 0], unit: 'F', series: true, common: [1e-9, 10e-9, 47e-9, 1e-7, 2.2e-7, 4.7e-7, 1e-6] } },
  defaults: { capacitance: 1e-7 },
  sim: (p) => [{ kind: 'capacitor', pins: ['a', 'b'], params: { capacitance: p.capacitance, esr: 0.02, leakageResistance: 1e11 } }],
  label: (p) => farad(+p.capacitance),
  // A red box 7.2 × 2.5 mm standing on its legs 5.08 mm apart.
  art: {
    '2d': (p) => `
    <rect x="-0.42" y="-0.5" width="2.84" height="1" rx="0.08" fill="#b8362c" stroke="#6d1c15" stroke-width="0.05"/>
    <path d="M-0.3 -0.38 H2.3" stroke="#fff" stroke-width="0.06" opacity="0.3"/>
    <text x="1" y="0.18" font-size="0.5" fill="#fff" text-anchor="middle" font-family="sans-serif">${farad(+p.capacitance).replace(' ', '')}</text>`,
    '3d': (p) => [
      leg(0, 0, 0.3),
      leg(2, 0, 0.3),
      { box: [2.84, 1, 2.6], at: [1, 0, 1.55], round: 0.06, color: '#b8362c' },
      { decal: farad(+p.capacitance).replace(' ', ''), size: [2, 0.8], at: [1, 0.51, 1.7], facing: 'front', color: '#ffffff' },
    ],
  },
} satisfies PartDef;

export const rnet = {
  type: 'rnet',
  name: 'Resistor network (8 + common)',
  words: ['drabinka', 'rezystorowa', 'sieć rezystorów', 'resistor array', 'SIP-9', 'Widerstandsnetzwerk'],
  group: 'Basic parts',
  ref: 'rn',
  box: [-0.5, -0.5, 8.5, 0.5],
  symbol: "<path d='M0 0H0.8M3.2 0H4'/><rect x='0.8' y='-0.9' width='2.4' height='1.8'/><path d='M1.1 0.6V-0.5M1.7 0.6V-0.5M2.3 0.6V-0.5M2.9 0.6V-0.5M1.1 -0.5H2.9'/>",
  // Eight equal resistors, one end of each on pin 1 (marked with a dot).
  pins: [
    { id: 'com', x: 0, y: 0, name: 'common (dot)', does: 'joined with one end of every resistor' },
    ...Array.from({ length: 8 }, (_, k) => ({ id: `r${k + 1}`, x: k + 1, y: 0, name: `resistor ${k + 1}`, does: 'the other end of this resistor' })),
  ],
  params: { resistance: { label: 'Resistance', range: [10, 1e6, 0], unit: 'Ω', series: true, common: [220, 330, 470, 1000, 4700, 10000, 100000] } },
  defaults: { resistance: 330 },
  sim: (p) => Array.from({ length: 8 }, (_, k) => ({ kind: 'resistor', pins: ['com', `r${k + 1}`], params: { resistance: p.resistance } })),
  label: (p) => `8 × ${ohm(+p.resistance)}`,
  art: {
    '2d': (p) => `
    <rect x="-0.45" y="-0.45" width="8.9" height="0.9" rx="0.12" fill="#22262b" stroke="#000" stroke-width="0.05"/>
    <circle cx="0" cy="-0.2" r="0.12" fill="#f2f2f2"/>
    <text x="4.2" y="0.2" font-size="0.6" fill="#ddd" text-anchor="middle" font-family="sans-serif">8 × ${ohm(+p.resistance)}</text>`,
    '3d': (p) => [
      ...Array.from({ length: 9 }, (_, x) => leg(x, 0, 0.5)),
      { box: [8.9, 0.9, 1.9], at: [4, 0, 1.4], round: 0.08, color: '#22262b' },
      { cyl: [0.13, 0.02], at: [0, 0.455, 1], axis: 'y', color: '#f2f2f2' },
      { decal: `8 × ${ohm(+p.resistance)}`, size: [4, 0.9], at: [4.2, 0.46, 1.5], facing: 'front', color: '#dddddd' },
    ],
  },
} satisfies PartDef;

const FUSE_AMPS = [0.1, 0.25, 0.5, 1, 2, 5];
export const fuse = {
  type: 'fuse',
  name: 'Fuse',
  words: ['bezpiecznik', 'topikowy', 'Sicherung', 'fusible', 'fusibile'],
  group: 'Basic parts',
  ref: 'f',
  box: [0.75, -0.5, 3.25, 0.5],
  symbol: "<rect x='1' y='-0.45' width='2' height='0.9'/><path d='M0 0H4'/>",
  pins: legs(4),
  params: { rating: { label: 'Rated current', options: FUSE_AMPS.map((a) => [a, si(a, 'A')]) } },
  defaults: { rating: 0.5 },
  // Blows after a while above its current, faster the more flows; Reset the simulation to put in a new one.
  sim: (p) => [{ kind: 'fuse', pins: ['a', 'b'], params: { iRating: p.rating, rNormal: +(0.1 / +p.rating).toPrecision(2) } }],
  label: (p) => si(+p.rating, 'A'),
  // A glass tube with metal caps and the wire inside; broken wire and a dark tube when blown.
  art: {
    '2d': (_, v) => `
    <line x1="0" y1="0" x2="4" y2="0" stroke="#a8a8a8" stroke-width="0.13" stroke-linecap="round"/>
    <rect x="0.8" y="-0.45" width="2.4" height="0.9" rx="0.12" fill="${v.failed ? '#8d8d86' : '#dfeaf0'}" stroke="#8a9aa3" stroke-width="0.05"/>
    <path d="${v.failed ? 'M1.3 0H1.7M2.3 0.1H2.7' : 'M1.3 0H2.7'}" stroke="#6b6b6b" stroke-width="0.06"/>
    <path d="M0.8 -0.45H1.35V0.45H0.8ZM2.65 -0.45H3.2V0.45H2.65Z" fill="#c4c7cc" stroke="#8a8d92" stroke-width="0.05"/>`,
    '3d': (_, v): Solid[] => [
      leg(0, 0, 0.5, [0.9, 0, 0.5]),
      leg(4, 0, 0.5, [3.1, 0, 0.5]),
      { cyl: [0.47, 0.55], axis: 'x', at: [1.07, 0, 0.5], color: METAL },
      { cyl: [0.47, 0.55], axis: 'x', at: [2.93, 0, 0.5], color: METAL },
      ...(v.failed ? [] : [{ cyl: [0.03, 1.4], axis: 'x', at: [2, 0, 0.5], color: '#6b6b6b' } satisfies Solid]),
      { cyl: [0.42, 1.4], axis: 'x', at: [2, 0, 0.5], color: v.failed ? '#6d6d66' : '#dfeaf0', opacity: 0.4 },
    ],
  },
} satisfies PartDef;

export const ptc = {
  type: 'ptc',
  name: 'Resettable fuse (PTC)',
  words: ['bezpiecznik', 'polimerowy', 'polyfuse', 'PTC', 'Polyswitch'],
  group: 'Basic parts',
  ref: 'f',
  box: [-0.05, -2.75, 2.05, -0.7],
  symbol: "<rect x='1' y='-0.45' width='2' height='0.9'/><path d='M0 0H4M0.9 1H1.4L3.2 -0.9'/>",
  pins: legs(2),
  params: { hold: { label: 'Holding current', options: [0.1, 0.25, 0.5, 0.9, 1.85].map((a) => [a, si(a, 'A')]) } },
  defaults: { hold: 0.5 },
  // Turns into a high resistance when too much current heats it, and back when it cools down.
  sim: (p) => [{ kind: 'ptc_fuse', pins: ['a', 'b'], params: { iHold: p.hold, rNormal: +(0.25 / +p.hold).toPrecision(2) } }],
  label: (p) => si(+p.hold, 'A'),
  art: {
    '2d': (p) => `
    <path d="M0 0 V-0.45 L0.6 -0.95 M2 0 V-0.45 L1.4 -0.95" stroke="#a8a8a8" stroke-width="0.12" fill="none" stroke-linejoin="round"/>
    <rect x="0" y="-2.7" width="2" height="1.95" rx="0.35" fill="#e3b527" stroke="#8f6f10" stroke-width="0.06"/>
    <text x="1" y="-1.55" font-size="0.5" fill="#3b2d02" text-anchor="middle" font-family="sans-serif" font-weight="bold">${si(+p.hold, 'A').replace(' ', '')}</text>`,
    '3d': (p) => [
      leg(0, 0, 0.45, [0.55, 0, 1.1]),
      leg(2, 0, 0.45, [1.45, 0, 1.1]),
      { box: [2, 0.7, 2], at: [1, 0, 1.9], round: 0.25, color: '#e3b527' },
      { decal: si(+p.hold, 'A').replace(' ', ''), size: [1.4, 0.6], at: [1, 0.36, 1.95], facing: 'front', color: '#3b2d02' },
    ],
  },
} satisfies PartDef;

export const speaker = {
  type: 'speaker',
  name: 'Speaker (8 Ω)',
  words: ['głośnik', 'loudspeaker', 'Lautsprecher', 'haut-parleur', 'altavoz', 'altoparlante'],
  group: 'Outputs',
  ref: 'ls',
  box: [-1.95, -5.1, 3.95, 0.8],
  symbol: "<path d='M0 0H1.2M2.8 0H4M1.2 -0.3H2.8V0.3H1.2ZM1.4 -0.3L0.9 -1.2H3.1L2.6 -0.3'/>",
  pins: legs(2),
  params: { resistance: { label: 'Impedance', options: [[4, '4 Ω'], [8, '8 Ω'], [16, '16 Ω'], [32, '32 Ω']] } },
  defaults: { resistance: 8 },
  // The voice coil as a resistance; it sounds while the voltage on it changes.
  sim: (p) => [{ kind: 'speaker', pins: ['a', 'b'], params: { resistance: p.resistance } }],
  label: (p) => ohm(+p.resistance),
  art: {
    '2d': (_, v) => `
    <circle cx="1" cy="-2.15" r="2.9" fill="#3a3d42" stroke="#1b1c1e" stroke-width="0.08"/>
    <circle cx="1" cy="-2.15" r="2.35" fill="#17181a"/>
    <circle cx="1" cy="-2.15" r="1" fill="#2a2c30" stroke="#000" stroke-width="0.05"/>
    ${v.state?.sounding ? [1.4, 1.8, 2.2].map((r, k) => `<circle cx="1" cy="-2.15" r="${r}" fill="none" stroke="#f5a623" stroke-width="0.1" opacity="${0.8 - 0.2 * k}" stroke-dasharray="0.5 0.35"/>`).join('') : ''}
    <path d="M0 0V0.3M2 0V0.3" stroke="#a8a8a8" stroke-width="0.12"/>`,
    // 57 mm would cover half the board: a small 15 mm one, facing up.
    '3d': (_, v) => [
      leg(0, 0, 0.3),
      leg(2, 0, 0.3),
      { lathe: [[0, 0], [1.6, 0], [2.9, 0.9], [2.9, 1.1], [2.35, 1.1], [1, 0.7], [0, 0.8]], at: [1, -2.15, 0.35], color: '#2b2d31' },
      ...(v.state?.sounding ? [{ lathe: [[2.5, 0], [2.56, 0], [2.56, 0.05], [2.5, 0.05]], at: [1, -2.15, 1.7], color: '#f5a623', opacity: 0.7 } satisfies Solid] : []),
    ],
  },
} satisfies PartDef;

export const PASSIVE_PANEL: PartDef[] = [inductor, film, rnet, fuse, ptc];
