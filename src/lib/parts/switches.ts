// Switches: push buttons, slide switch, reed switch, DIP switch and relay.
import { tr } from '../i18n';
import { METAL, leg, type Control, type Params, type PartDef, type Solid } from './types';

export const button = {
  type: 'button',
  name: 'Push button',
  group: 'Basic parts',
  box: [-0.25, 0.25, 2.25, 2.75],
  symbol: "<path d='M0 0.4H1.2M2.8 0.4H4M1 -0.2H3M2 -0.2V-1M1.6 -1H2.4'/><circle cx='1.2' cy='0.4' r='0.12'/><circle cx='2.8' cy='0.4' r='0.12'/>",
  // The button straddles the board's center channel. Pins 1–3 and 2–4 are always connected; pressing connects 1 to 2.
  pins: [
    { id: 'p1', x: 0, y: 0, name: 'leg 1', does: 'joined to leg 3; to leg 2 while pressed', tag: '1' },
    { id: 'p2', x: 2, y: 0, name: 'leg 2', does: 'joined to leg 4; to leg 1 while pressed', tag: '2' },
    { id: 'p3', x: 0, y: 3, name: 'leg 3', does: 'joined to leg 1', tag: '3' },
    { id: 'p4', x: 2, y: 3, name: 'leg 4', does: 'joined to leg 2', tag: '4' },
  ],
  params: {},
  defaults: { pressed: 0 },
  press: { param: 'pressed', mode: 'hold' },
  sim: (p) => [
    { kind: 'resistor', pins: ['p1', 'p3'], params: { resistance: 0.01 } },
    { kind: 'resistor', pins: ['p2', 'p4'], params: { resistance: 0.01 } },
    ...(p.pressed ? [{ kind: 'resistor', pins: ['p1', 'p2'], params: { resistance: 0.05 } }] : []),
  ],
  label: () => '',
  // 6×6 mm tactile switch: 4 metal legs, black base, metal plate, round cap (pressed = darker, lower).
  art: {
    '2d': (p) => `
    <path d="M0 0 V0.5 M2 0 V0.5 M0 3 V2.5 M2 3 V2.5" stroke="#a8a8a8" stroke-width="0.22"/>
    <rect x="-0.2" y="0.3" width="2.4" height="2.4" rx="0.15" fill="#222" stroke="#000" stroke-width="0.05"/>
    <rect x="-0.05" y="0.45" width="2.1" height="2.1" rx="0.1" fill="#a9adb2" stroke="#7c8086" stroke-width="0.04"/>
    ${[[0.15, 0.65], [1.85, 0.65], [0.15, 2.35], [1.85, 2.35]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="0.08" fill="#6b6f75"/>`).join('')}
    <circle cx="1" cy="1.5" r="0.78" fill="#222"/>
    <circle cx="1" cy="1.5" r="${p.pressed ? 0.6 : 0.68}" fill="${p.pressed ? '#8a1a1a' : '#d82b2b'}" stroke="${p.pressed ? '#4a0d0d' : '#8e1616'}" stroke-width="0.06"/>
    ${p.pressed ? '' : '<path d="M0.55 1.3 a0.5 0.5 0 0 1 0.4 -0.4" stroke="#fff" stroke-width="0.1" stroke-linecap="round" fill="none" opacity="0.55"/>'}`,
    // 6 × 6 × 5 mm tactile switch: black base, steel cover with side tabs, round stem (goes down when pressed).
    '3d': (p) => [
      ...[[0, 0], [2, 0], [0, 3], [2, 3]].map(([x, y]) => leg(x, y, 0.2, [x, y ? 2.62 : 0.38, 0.2], [x, y ? 2.62 : 0.38, 0.5])),
      { box: [2.36, 2.36, 1.3], at: [1, 1.5, 0.65], round: 0.06, color: '#1e1e1e' },
      { box: [2.4, 2.4, 0.05], at: [1, 1.5, 1.32], color: METAL },
      ...[-1.2, 1.2].map((dx): Solid => ({ box: [0.04, 1.1, 0.95], at: [1 + dx, 1.5, 0.88], color: METAL })),
      ...[[-0.85, -0.85], [0.85, -0.85], [-0.85, 0.85], [0.85, 0.85]].map(([dx, dy]): Solid => ({ cyl: [0.13, 0.1], at: [1 + dx, 1.5 + dy, 1.37], color: '#1e1e1e' })),
      { lathe: [[0.69, 0], [0.69, 0.5], [0.62, 0.6], [0, 0.62]], at: [1, 1.5, p.pressed ? 1.16 : 1.34], color: p.pressed ? '#9a1c1c' : '#cf2a2a' },
    ],
  },
} satisfies PartDef;

export const button2 = {
  type: 'button2',
  name: 'Push button (2 legs)',
  group: 'Basic parts',
  box: [-0.3, -0.75, 2.3, 0.75],
  symbol: "<path d='M0 0.4H1.2M2.8 0.4H4M1 -0.2H3M2 -0.2V-1M1.6 -1H2.4'/><circle cx='1.2' cy='0.4' r='0.12'/><circle cx='2.8' cy='0.4' r='0.12'/>",
  // 6 × 3.5 mm tact switch with two legs 5 mm apart: it fits a breadboard row. Pressing connects the legs.
  pins: [
    { id: 'p1', x: 0, y: 0, name: 'leg 1', does: 'joined to leg 2 while pressed', tag: '1' },
    { id: 'p2', x: 2, y: 0, name: 'leg 2', does: 'joined to leg 1 while pressed', tag: '2' },
  ],
  params: {},
  defaults: { pressed: 0 },
  press: { param: 'pressed', mode: 'hold' },
  sim: (p) => (p.pressed ? [{ kind: 'resistor', pins: ['p1', 'p2'], params: { resistance: 0.05 } }] : []),
  label: () => '',
  art: {
    '2d': (p) => `
    <rect x="-0.25" y="-0.7" width="2.5" height="1.4" rx="0.12" fill="#222" stroke="#000" stroke-width="0.05"/>
    <rect x="0.15" y="-0.55" width="1.7" height="1.1" rx="0.08" fill="#a9adb2" stroke="#7c8086" stroke-width="0.04"/>
    <rect x="0.55" y="${p.pressed ? -0.3 : -0.38}" width="0.9" height="${p.pressed ? 0.6 : 0.76}" rx="0.1" fill="${p.pressed ? '#2a2a2a' : '#3a3a3a'}" stroke="#111" stroke-width="0.05"/>`,
    // Black base, steel cover, square black stem that goes down when pressed.
    '3d': (p) => [
      leg(0, 0, 0.3),
      leg(2, 0, 0.3),
      { box: [2.4, 1.4, 1], at: [1, 0, 0.55], round: 0.05, color: '#1e1e1e' },
      { box: [1.8, 1.2, 0.05], at: [1, 0, 1.07], color: METAL },
      { box: [0.9, 0.8, 0.9], at: [1, 0, p.pressed ? 1.25 : 1.45], round: 0.08, color: '#2a2a2a' },
    ],
  },
} satisfies PartDef;

export const slide = {
  type: 'switch',
  name: 'Slide switch',
  group: 'Basic parts',
  box: [-0.45, -1.55, 2.45, -0.35],
  symbol: "<path d='M0 0H1.2L2.8 -0.6M2.8 -0.6H4M2.8 0.6H4'/><circle cx='1.2' cy='0' r='0.12'/>",
  // Click it to slide. The middle leg connects to the left or the right leg.
  pins: [
    { id: 'l', x: 0, y: 0, name: 'left leg', does: 'joined to the middle in the left position', tag: 'L' },
    { id: 'com', x: 1, y: 0, name: 'middle (common)', does: 'the switched contact', tag: 'C' },
    { id: 'r', x: 2, y: 0, name: 'right leg', does: 'joined to the middle in the right position', tag: 'R' },
  ],
  params: { position: { label: 'Position', options: [[0, 'left'], [1, 'right']] } },
  defaults: { position: 0 },
  press: { param: 'position', mode: 'toggle' },
  sim: (p) => [{ kind: 'resistor', pins: ['com', p.position ? 'r' : 'l'], params: { resistance: 0.05 } }],
  label: (p) => (p.position ? 'right' : 'left'),
  art: {
    '2d': (p) => `
    <path d="M0 0 V-0.5 M1 0 V-0.5 M2 0 V-0.5" stroke="#a8a8a8" stroke-width="0.12"/>
    <rect x="-0.4" y="-1.5" width="2.8" height="1.1" rx="0.1" fill="#3b3b3b" stroke="#111" stroke-width="0.05"/>
    <rect x="-0.2" y="-1.25" width="2.4" height="0.6" rx="0.08" fill="#1a1a1a"/>
    <rect x="${p.position ? 1.15 : 0}" y="-1.4" width="0.85" height="0.9" rx="0.1" fill="#e6e6e6" stroke="#999" stroke-width="0.05"/>`,
    // SS12D00 mini slide switch: black base, steel case over the legs, black lever that slides left or right.
    '3d': (p) => [
      ...[0, 1, 2].map((x) => leg(x, 0, 0.2)),
      { box: [3.4, 1.42, 0.45], at: [1, 0, 0.3], round: 0.05, color: '#1e1e1e' },
      { box: [3.36, 1.46, 0.9], at: [1, 0, 0.95], round: 0.04, color: METAL },
      { box: [1.6, 0.6, 0.02], at: [1, 0, 1.405], color: '#111' },
      { box: [0.5, 0.5, 1.5], at: [p.position ? 1.45 : 0.55, 0, 1.9], round: 0.06, color: '#1e1e1e' },
    ],
  },
} satisfies PartDef;

export const reed = {
  type: 'reed',
  name: 'Reed switch',
  group: 'Basic parts',
  symbol: "<path d='M0 0H1.2L2.8 -0.6M2.8 0H4'/><circle cx='1.2' cy='0' r='0.12'/><rect x='0.8' y='-0.9' width='2.4' height='1.4' rx='0.7'/>",
  // Two steel reeds in a glass tube: a magnet nearby closes them. Click it to bring the magnet near or take it away.
  pins: [
    { id: 'a', x: 0, y: 0, name: 'leg 1', does: 'closes to leg 2 near a magnet' },
    { id: 'b', x: 5, y: 0, name: 'leg 2', does: 'closes to leg 1 near a magnet' },
  ],
  params: { magnet: { label: 'Magnet', options: [[0, 'away'], [1, 'near']] } },
  defaults: { magnet: 0 },
  press: { param: 'magnet', mode: 'toggle' },
  sim: (p) => (p.magnet ? [{ kind: 'resistor', pins: ['a', 'b'], params: { resistance: 0.1 } }] : []),
  label: (p) => (p.magnet ? 'closed' : 'open'),
  // The magnet is drawn above the tube when it is near.
  box: (p) => [0.95, p.magnet ? -1.8 : -0.35, 4.05, 0.35],
  art: {
    '2d': (p) => `
    <line x1="0" y1="0" x2="5" y2="0" stroke="#a8a8a8" stroke-width="0.12" stroke-linecap="round"/>
    <rect x="1" y="-0.3" width="3" height="0.6" rx="0.3" fill="#cfe6ef" fill-opacity="0.5" stroke="#8fb3c2" stroke-width="0.05"/>
    <path d="M1.1 0 H2.6 M3.9 0 H2.4" stroke="#7d6c4a" stroke-width="0.1"/>
    <path d="M2.4 ${p.magnet ? 0 : -0.1} H2.6" stroke="#5a4a2a" stroke-width="0.12"/>
    <path d="M1.2 -0.18 h2.6" stroke="#fff" stroke-width="0.06" stroke-linecap="round" opacity="0.6"/>
    ${p.magnet ? '<rect x="1.5" y="-1.8" width="1" height="0.9" fill="#d33"/><rect x="2.5" y="-1.8" width="1" height="0.9" fill="#36c"/><text x="2" y="-1.15" font-size="0.5" fill="#fff" text-anchor="middle" font-family="sans-serif">N</text><text x="3" y="-1.15" font-size="0.5" fill="#fff" text-anchor="middle" font-family="sans-serif">S</text>' : ''}`,
    // 14 mm glass tube on its bent leads; the reeds overlap in the middle; a red-blue magnet lies beside it when near.
    '3d': (p) => [
      leg(0, 0, 0.45, [5, 0, 0.45], [5, 0, -0.3]),
      { lathe: [[0, 0], [0.22, 0.05], [0.3, 0.3], [0.3, 2.7], [0.22, 2.95], [0, 3]], axis: 'x', at: [1, 0, 0.45], color: '#cfe6ef', opacity: 0.4 },
      { box: [1.4, 0.12, 0.05], at: [1.85, 0, 0.45], color: '#8a7a55' },
      { box: [1.4, 0.12, 0.05], at: [3.15, 0, p.magnet ? 0.5 : 0.56], color: '#8a7a55' },
      ...(p.magnet ? [['#d33', 2], ['#36c', 3]].map(([color, x]): Solid => ({ box: [1, 0.8, 0.8], at: [+x, -1.35, 0.4], color: String(color) })) : []),
    ],
  },
} satisfies PartDef;

const N = 4;
const on = (p: Params, k: number) => !!+p[`sw${k + 1}`];

// 4-way DIP switch: it straddles the board's center channel like a chip; switch k joins its two pins (k in row f,
// the same column in row e) when it is on (lever up, toward ON). Click a lever to flip it.
export const dipswitch = {
  type: 'dipswitch',
  name: 'DIP switch (4-way)',
  group: 'Digital',
  box: [-0.6, -3.05, N - 0.4, 0.05],
  symbol: "<rect x='1' y='-1.2' width='2' height='2.4' rx='0.1'/><path d='M0 -0.6H1M0 0.6H1M3 -0.6H4M3 0.6H4'/><rect x='1.6' y='-0.85' width='0.8' height='0.5' class='fill'/><rect x='1.6' y='0.35' width='0.8' height='0.5'/>",
  pins: [
    ...Array.from({ length: N }, (_, k) => ({ id: `a${k + 1}`, x: k, y: 0, name: `switch ${k + 1}, pin ${k + 1}`, does: `joined to pin ${2 * N - k} while switch ${k + 1} is on`, tag: `${k + 1}` })),
    ...Array.from({ length: N }, (_, k) => ({ id: `b${k + 1}`, x: k, y: -3, name: `switch ${k + 1}, pin ${2 * N - k}`, does: `joined to pin ${k + 1} while switch ${k + 1} is on`, tag: `${2 * N - k}` })),
  ],
  params: Object.fromEntries(Array.from({ length: N }, (_, k) => [`sw${k + 1}`, { label: `Switch ${k + 1}`, options: [[0, 'off'], [1, 'on']] }])),
  defaults: Object.fromEntries(Array.from({ length: N }, (_, k) => [`sw${k + 1}`, 0])),
  sim: (p) => Array.from({ length: N }, (_, k) => ({ kind: 'resistor', pins: [`a${k + 1}`, `b${k + 1}`], params: { resistance: on(p, k) ? 0.05 : 1e10 } })),
  label: (p) => Array.from({ length: N }, (_, k) => (on(p, k) ? '1' : '0')).join(''),
  // The levers work in the 2D view: a click flips one.
  controls: {
    list: () => Array.from({ length: N }, (_, k): Control => ({ id: `sw${k + 1}`, tip: tr`Switch ${k + 1}: click to flip`, box: [k - 0.4, -2.6, k + 0.4, -0.4] })),
    act: (p, id) => ({ [id]: +p[id] ? 0 : 1 }),
  },
  art: {
    '2d': (p) => `
    ${Array.from({ length: N }, (_, k) => `<rect x="${k - 0.2}" y="-0.4" width="0.4" height="0.45" fill="#b9bcc1"/><rect x="${k - 0.2}" y="-3.05" width="0.4" height="0.45" fill="#b9bcc1"/>`).join('')}
    <rect x="-0.6" y="-2.7" width="${N + 0.2}" height="2.4" rx="0.1" fill="#c62828" stroke="#7f1010" stroke-width="0.05"/>
    <text x="-0.45" y="-2.25" font-size="0.32" fill="#fff" font-family="sans-serif">ON</text>
    ${Array.from({ length: N }, (_, k) => `
    <rect x="${k - 0.28}" y="-2.15" width="0.56" height="1.5" rx="0.05" fill="#5a0d0d"/>
    <rect x="${k - 0.24}" y="${on(p, k) ? -2.1 : -1.3}" width="0.48" height="0.62" rx="0.05" fill="#f2f2f2" stroke="#999" stroke-width="0.03"/>
    <text x="${k}" y="-0.42" font-size="0.3" fill="#fff" text-anchor="middle" font-family="sans-serif">${k + 1}</text>`).join('')}`,
    // Red housing over 8 legs; white levers that slide toward ON (the far row) or away from it.
    '3d': (p): Solid[] => [
      ...Array.from({ length: N }, (_, k): Solid[] => [leg(k, 0, 0.3), leg(k, -3, 0.3)]).flat(),
      { box: [N + 0.2, 2.4, 0.9], at: [(N - 1) / 2, -1.5, 0.75], round: 0.05, color: '#c62828' },
      ...Array.from({ length: N }, (_, k): Solid[] => [
        { box: [0.56, 1.5, 0.05], at: [k, -1.4, 1.2], color: '#4a0a0a' },
        { box: [0.48, 0.62, 0.3], at: [k, on(p, k) ? -1.85 : -0.99, 1.35], round: 0.04, color: '#f2f2f2' },
      ]).flat(),
      { decal: 'ON', size: [0.8, 0.4], at: [-0.1, -2.45, 1.21], color: '#ffffff' },
    ],
  },
} satisfies PartDef;

/** Tip of the moving contact (y): on the NC contact at rest, on the NO contact when the coil pulls it over. */
const tip = (on: boolean) => (on ? 2.6 : 1.7);

export const relay = {
  type: 'relay',
  name: 'Relay 5 V',
  group: 'Outputs',
  symbol: "<rect x='0.5' y='-0.6' width='1' height='1.2'/><path d='M0 0H0.5M1.5 0H2.2M2.2 0L3.4 -0.6M3.3 -0.9H4M3.3 0.6H4M1.5 -1.2V1.2' stroke-dasharray='0.2 0.15'/>",
  // Sealed signal relay in a clear case. It straddles the channel: the coil's legs on top (a 1N4148 fits across
  // them), COM, NC and NO below.
  pins: [
    { id: 'a', x: 0, y: 0, name: 'coil', does: '5 V between the two coil legs pulls the switch over', tag: 'coil' },
    { id: 'b', x: 4, y: 0, name: 'coil', does: 'other end of the coil', tag: 'coil' },
    { id: 'com', x: 0, y: 3, name: 'COM (common contact)', does: 'the switched contact', tag: 'COM' },
    { id: 'nc', x: 2, y: 3, name: 'NC (closed at rest)', does: 'joined to COM while the coil is off', tag: 'NC' },
    { id: 'no', x: 4, y: 3, name: 'NO (closed when on)', does: 'joined to COM while the coil is on', tag: 'NO' },
  ],
  params: {},
  defaults: {},
  // Coil 125 Ω (40 mA at 5 V) with its inductance; it pulls in above 3.75 V and lets go below 0.5 V. Switching the
  // coil off makes a high voltage spike: a diode across the coil (cathode to +) takes it.
  sim: () => [{ kind: 'relay', pins: ['a', 'b', 'com', 'no', 'nc'], params: { coilR: 125, coilL: 0.03, vPull: 3.75, vDrop: 0.5 } }],
  label: () => 'coil 125 Ω',
  box: [-0.7, -0.6, 4.7, 3.6],
  art: {
    '2d': (_, v) => {
      const on = !!v.state?.on;
      return `
    <rect x="-0.7" y="-0.6" width="5.4" height="4.2" rx="0.15" fill="#dfe8ee" fill-opacity="0.55" stroke="#7c8a94" stroke-width="0.06"/>
    <path d="M0 0 H0.4 M4 0 V0.7 H3.1 M2 3 V3.35 H4.45 V1.7 H3.9 M4 3 V2.6 H3.9 M0 3 V2.15" stroke="#b9a36a" stroke-width="0.1" fill="none"/>
    <rect x="0.4" y="0.15" width="2.7" height="1.1" rx="0.15" fill="#b86a2c" stroke="#7a4518" stroke-width="0.05"/>
    ${[0.7, 1.05, 1.4, 1.75, 2.1, 2.45, 2.8].map((x) => `<path d="M${x} 0.2 v1" stroke="#8a4b1c" stroke-width="0.05"/>`).join('')}
    <rect x="${on ? 3.15 : 3.3}" y="0.1" width="0.22" height="1.2" fill="#8d949a"/>
    <circle cx="3.9" cy="1.7" r="0.14" fill="#d9c27a"/><circle cx="3.9" cy="2.6" r="0.14" fill="#d9c27a"/>
    <path d="M0 2.15 L3.75 ${tip(on)}" stroke="#c9b06a" stroke-width="0.13" stroke-linecap="round"/>
    <text x="1.55" y="2.95" font-size="0.4" fill="#4a5560" font-family="sans-serif">NC</text>
    <text x="3.05" y="3.45" font-size="0.4" fill="#4a5560" font-family="sans-serif">NO</text>
    <path d="M-0.4 -0.35 h4.6" stroke="#fff" stroke-width="0.1" stroke-linecap="round" opacity="0.5"/>`;
    },
    // Clear case on a black base: copper coil, armature and the contact blade that flips from NC to NO.
    '3d': (_, v) => {
      const on = !!v.state?.on;
      return [
        ...[[0, 0], [4, 0], [0, 3], [2, 3], [4, 3]].map(([x, y]) => leg(x, y, 0.3)),
        { box: [5.4, 4.2, 0.5], at: [2, 1.5, 0.35], round: 0.05, color: '#1c1c1c' },
        { cyl: [0.55, 2.7], axis: 'x', at: [1.75, 0.7, 1.3], color: '#b86a2c' },
        { box: [0.22, 1.2, 1.6], at: [on ? 3.26 : 3.42, 0.7, 1.4], color: '#8d949a' },
        ...[1.7, 2.6].map((y): Solid => ({ box: [0.12, 0.3, 1.9], at: [3.95, y, 1.55], color: '#d9c27a' })),
        { box: [0.15, 0.15, 1.9], at: [0, 2.15, 1.55], color: '#c9b06a' },
        { lead: [[0, 2.15, 2.3], [3.85, tip(on), 2.3]], r: 0.07, color: '#c9b06a' },
        { box: [5.4, 4.2, 3.4], at: [2, 1.5, 2.3], round: 0.08, color: '#e8f0f4', opacity: 0.15 },
        { decal: 'RELAY 5V', size: [3.6, 0.8], at: [2, 3.1, 4.02], color: '#3a4650' },
      ];
    },
  },
} satisfies PartDef;
