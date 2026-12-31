// Other parts: buzzer, motor, net label, voltage probe, clock source and logic probe.
import { si } from './format';
import { brightness } from './light';
import { METAL, leg, type Params, type PartDef, type Solid, type Vec, type View } from './types';

/** A small shake of a sounding buzzer (pitches), different every frame. */
const shake = (v: View) => (v.state?.sounding ? 0.05 * Math.sin(Date.now() / 3) : 0);

export const buzzer = {
  type: 'buzzer',
  name: 'Buzzer (with generator)',
  group: 'Outputs',
  symbol: "<path d='M0 0H1.4V-0.6M4 0H2.6V-0.6M1 -0.6H3A1 1 0 0 0 1 -0.6ZM0.5 -1.1H0.9M0.7 -1.3V-0.9'/>",
  // 12 mm active buzzer: its own oscillator beeps at about 2.3 kHz on DC. The longer leg (+) is marked on the top.
  pins: [
    { id: 'p', x: 0, y: 0, name: '+ (longer leg)', does: 'to + (3–12 V)', tag: '+' },
    { id: 'n', x: 3, y: 0, name: '−', does: 'to −', tag: '−' },
  ],
  params: {},
  defaults: {},
  // It draws about 45 mA at 9 V and sounds above 1.5 V.
  sim: () => [{ kind: 'buzzer', pins: ['p', 'n'], params: { type: 'active', resistance: 200 } }],
  label: () => '',
  box: [-0.9, -2.4, 3.9, 2.4],
  art: {
    '2d': (_, v) => {
      const s = shake(v);
      const on = !!v.state?.sounding;
      return `
    ${on ? [2.6, 3.1].map((r, k) => `<circle cx="1.5" cy="0" r="${r}" fill="none" stroke="#f5a623" stroke-width="0.1" opacity="${0.7 - 0.3 * k}" stroke-dasharray="0.5 0.35"/>`).join('') : ''}
    <g transform="translate(${s} ${-s})">
      <circle cx="1.5" cy="0" r="2.3" fill="#1d1d1d" stroke="#000" stroke-width="0.06"/>
      <circle cx="1.5" cy="0" r="1.75" fill="none" stroke="#2e2e2e" stroke-width="0.12"/>
      <circle cx="1.5" cy="0" r="0.32" fill="#050505" stroke="#3a3a3a" stroke-width="0.05"/>
      <text x="0.15" y="-0.75" font-size="0.75" fill="#ddd" font-family="sans-serif">+</text>
      <path d="M0.2 -1.2 a2 2 0 0 1 1.2 -0.85" stroke="#fff" stroke-width="0.1" stroke-linecap="round" fill="none" opacity="0.25"/>
    </g>`;
    },
    // Black plastic cylinder 12 mm across, 9.5 mm high, sound hole in the middle; it shakes while it sounds.
    '3d': (_, v) => {
      const s = shake(v);
      const rings: Solid[] = v.state?.sounding
        ? [2.6, 3.1].map((r, k) => ({ lathe: [[r, 0], [r + 0.06, 0], [r + 0.06, 0.06], [r, 0.06]], at: [1.5, 0, 4 + 0.5 * k], color: '#f5a623', opacity: 0.6 - 0.25 * k }))
        : [];
      return [
        leg(0, 0, 0.3),
        leg(3, 0, 0.3),
        { lathe: [[0, 0], [2.36, 0], [2.36, 3.6], [2.25, 3.74], [0.4, 3.74], [0.4, 3.2], [0, 3.2]], at: [1.5 + s, -s, 0.25], color: '#1b1b1b' },
        { decal: '+', size: [0.7, 0.7], at: [0.6 + s, -1 - s, 4], color: '#ddd' },
        ...rings,
      ];
    },
  },
} satisfies PartDef;

/** Can outline (top view): a circle 12 mm across with flats 10 mm apart, centered at (1, −2.6). */
const [CX, CY, R, FLAT] = [1, -2.6, 2.36, 1.97];
const CAN = Array.from({ length: 48 }, (_, k): [number, number] => {
  const a = (k * Math.PI) / 24;
  return [CX + R * Math.cos(a), CY + Math.max(-FLAT, Math.min(FLAT, R * Math.sin(a)))];
});
const HEIGHT = 5.9; // 15 mm
/** A point at radius r and angle a (rad) around the shaft. */
const around = (r: number, a: number): [number, number] => [CX + r * Math.cos(a), CY + r * Math.sin(a)];

export const motor = {
  type: 'motor',
  name: 'DC motor',
  group: 'Outputs',
  symbol: "<circle cx='2' cy='0' r='1.1'/><path d='M0 0H0.9M3.1 0H4M1.5 0.45V-0.45L2 0.1L2.5 -0.45V0.45'/>",
  // Small 12 mm DC motor standing on its end behind its two leads, a wheel with a mark on the shaft.
  pins: [
    { id: 'm1', x: 0, y: 0, name: 'red lead', does: 'swap the leads to reverse', tag: '+' },
    { id: 'm2', x: 2, y: 0, name: 'black lead', does: 'swap the leads to reverse', tag: '−' },
  ],
  params: {},
  defaults: {},
  // Winding 8 Ω with back EMF: at 9 V it spins up in about a second to some 7000 rpm and then draws 150 mA.
  sim: () => [{ kind: 'dc_motor', pins: ['m1', 'm2'], params: { windingR: 8, windingL: 0.001, Ke: 0.01, Kt: 0.01, inertia: 1e-5, friction: 2e-6, loadTorque: 0 } }],
  label: () => '',
  box: [-1.4, -4.6, 3.4, 0.2],
  art: {
    '2d': (_, v) => {
      const a = v.state?.angle ?? 0;
      const speed = Math.min(1, Math.abs(v.state?.omega ?? 0) / 400);
      const [mx, my] = around(1.3, a);
      return `
    <path d="M0 0 V-1" stroke="#d22" stroke-width="0.16"/><path d="M2 0 V-1" stroke="#222" stroke-width="0.16"/>
    <path d="M${CAN.map((q) => q.join(' ')).join(' L')} Z" fill="#c4c8cd" stroke="#7d8186" stroke-width="0.06"/>
    <circle cx="${CX}" cy="${CY}" r="0.7" fill="#aeb2b7" stroke="#80858a" stroke-width="0.05"/>
    <circle cx="${CX}" cy="${CY}" r="1.6" fill="#f2b705" stroke="#a87e00" stroke-width="0.07"/>
    ${speed > 0.05 ? `<circle cx="${CX}" cy="${CY}" r="1.25" fill="none" stroke="#7a5b00" stroke-width="0.45" opacity="${0.5 * speed}"/>` : ''}
    <line x1="${CX}" y1="${CY}" x2="${mx}" y2="${my}" stroke="#6b4f00" stroke-width="0.35" stroke-linecap="round" opacity="${1 - 0.6 * speed}"/>
    <circle cx="${CX}" cy="${CY}" r="0.3" fill="${METAL}" stroke="#777" stroke-width="0.05"/>`;
    },
    // The can stands on the board, the leads come out at its foot; the wheel on top turns with the rotor.
    '3d': (_, v) => {
      const a = v.state?.angle ?? 0;
      const mark = [[0.3, -0.14], [1.45, -0.14], [1.45, 0.14], [0.3, 0.14]].map(([r, w]): [number, number] => {
        const [x, y] = around(r, a);
        return [x - w * Math.sin(a), y + w * Math.cos(a)];
      });
      const wire = (x: number, color: string): Solid => ({ lead: [[x, 0, -0.3], [x, 0, 0.25], [x, -0.9, 0.25], [x * 0.5 + 0.5, -1.2, 0.6]] as Vec[], r: 0.1, color });
      return [
        wire(0, '#d22'),
        wire(2, '#222'),
        { prism: CAN, z: [0, HEIGHT], color: '#9da2a8' },
        { cyl: [0.7, 0.5], at: [CX, CY, HEIGHT + 0.25], color: '#aeb2b7' },
        { cyl: [0.16, 1.16], at: [CX, CY, HEIGHT + 0.78], color: METAL },
        { cyl: [1.6, 0.4], at: [CX, CY, HEIGHT + 1.2], color: '#f2b705' },
        { prism: mark, z: [HEIGHT + 1.4, HEIGHT + 1.46], color: '#6b4f00' },
      ];
    },
  },
} satisfies PartDef;

const NAMES = ['IN', 'OUT', 'IN1', 'IN2', 'OUT1', 'OUT2', 'VCC', 'GND', 'A', 'B', 'C'];
/** Tag color: inputs green, outputs orange, supply red, ground gray, others blue. */
const color = (n: string) => (n.startsWith('IN') ? '#2e9d57' : n.startsWith('OUT') ? '#e07b1f' : n === 'VCC' ? '#d03030' : n === 'GND' ? '#6b7280' : '#2d6cdf');
/** Where the tag's point is: up and to the right of the hole, a leader goes to it. */
const TIP = [0.4, -0.65];
/** A net-label tag like in a schematic: its point next to the hole, the body up and to the right of it. GND gets a ground symbol in front of the name. Outline in local units, text box. */
function tag(n: string) {
  const sym = n === 'GND' ? 0.55 : 0;
  const [x0, x1, y0, y1] = [0.75, 0.75 + 0.25 + sym + n.length * 0.36, -1.0, -0.3];
  const outline: [number, number][] = [[TIP[0], TIP[1]], [x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  return { outline, text: { x: (x0 + sym + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0 - sym - 0.15 }, ground: sym ? x0 + 0.3 : 0 };
}
/** Ground symbol (three bars getting shorter) centered at x, around the tag's middle (−0.65): lines. */
const ground = (x: number): [number, number, number, number][] => [
  [x, -0.92, x, -0.72], [x - 0.22, -0.72, x + 0.22, -0.72], [x - 0.14, -0.6, x + 0.14, -0.6], [x - 0.06, -0.48, x + 0.06, -0.48],
];

export const label = {
  type: 'label',
  name: 'Label',
  group: 'Tools',
  symbol: "<path d='M0 0H1.2L1.8 -0.7H3.9V0.7H1.8L1.2 0'/>",
  box: (p) => [-0.25, -1.05, tag(String(p.name)).outline[2][0] + 0.05, 0.25],
  pins: [{ id: 'p', x: 0, y: 0, name: 'pin', does: 'joined to every label with the same name' }],
  params: { name: { label: 'Name', options: NAMES.map((n) => [n, n]) } },
  defaults: { name: 'IN' },
  // Marks a point of the circuit (input, output, supply); it is not connected to anything.
  sim: () => [],
  label: (p) => String(p.name),
  art: {
    '2d': (p) => {
      const n = String(p.name);
      const { outline, text, ground: g } = tag(n);
      return `
    <circle cx="0" cy="0" r="0.2" fill="${color(n)}" stroke="#0005" stroke-width="0.04"/>
    <path d="M0 0 L${TIP[0]} ${TIP[1]}" stroke="${color(n)}" stroke-width="0.1" stroke-linecap="round"/>
    <path d="M${outline.map(([x, y]) => `${x} ${y}`).join(' L')} Z" fill="${color(n)}" stroke="#0005" stroke-width="0.05" stroke-linejoin="round"/>
    ${g ? `<path d="${ground(g).map(([a, b, c, d]) => `M${a} ${b} L${c} ${d}`).join(' ')}" stroke="#fff" stroke-width="0.07" stroke-linecap="round"/>` : ''}
    <text x="${text.x}" y="${text.y + 0.19}" font-size="0.52" fill="#fff" text-anchor="middle" font-family="sans-serif" font-weight="bold">${n}</text>`;
    },
    // In 3D a thin tag lying just above the board on a short pin, readable from above.
    '3d': (p) => {
      const n = String(p.name);
      const { outline, text, ground: g } = tag(n);
      const top = 0.62;
      return [
        { lead: [[0, 0, -0.3], [0, 0, 0.4], [TIP[0], TIP[1], top - 0.05]], r: 0.05, color: '#c9ccd1' },
        { prism: outline, z: [top - 0.1, top], color: color(n) },
        { decal: n, size: [text.w, 0.55], at: [text.x, text.y, top + 0.005], color: '#ffffff' },
        ...ground(g).filter(() => g).map(([a, b, c, d]): Solid => ({ lead: [[a, b, top + 0.02], [c, d, top + 0.02]], r: 0.035, color: '#ffffff' })),
      ];
    },
  },
} satisfies PartDef;

/** Voltage text of the readout: against the circuit's ground (the minus of the first source). */
const volts = (v: number) => `${Math.abs(v) < 0.005 ? '0.00' : v.toFixed(2)} V`;
/** The readout above the clip, sized to its text: width, bottom (2D y) and height. */
const bubble = (text: string) => ({ w: 0.5 + text.length * 0.33, y: -0.45, h: 0.8 });

export const probe = {
  type: 'probe',
  name: 'Voltage probe',
  group: 'Tools',
  symbol: "<circle cx='2' cy='0' r='1.1'/><path d='M0 0H0.9M1.55 -0.5L2 0.5L2.45 -0.5'/>",
  box: [-1.6, -1.3, 1.6, 0.3],
  pins: [{ id: 'p', x: 0, y: 0, name: 'tip', does: 'the point whose voltage is shown' }],
  params: {},
  defaults: {},
  // Measures only: the voltage of its strip against ground, shown on the readout.
  sim: () => [],
  label: () => '',
  // A red hook clip on the hole and a small dark readout above it, pointing down at the clip.
  art: {
    '2d': (_, v) => {
      const t = volts(v.v.p ?? 0);
      const { w, y, h } = bubble(t);
      return `
    <circle cx="0" cy="0" r="0.24" fill="#d42a2a" stroke="#7a1010" stroke-width="0.05"/>
    <circle cx="0" cy="0" r="0.09" fill="#c9ccd1"/>
    <path d="M${-w / 2} ${y - h + 0.18} a0.18 0.18 0 0 1 0.18 -0.18 H${w / 2 - 0.18} a0.18 0.18 0 0 1 0.18 0.18 V${y - 0.18} a0.18 0.18 0 0 1 -0.18 0.18 H0.16 L0 ${y + 0.16} L-0.16 ${y} H${-w / 2 + 0.18} a0.18 0.18 0 0 1 -0.18 -0.18 Z"
      fill="#1d232c" stroke="#d42a2a" stroke-width="0.05"/>
    <text x="0" y="${y - h / 2 + 0.2}" font-size="0.55" fill="#9df5b8" text-anchor="middle" font-family="ui-monospace, monospace" font-weight="bold">${t}</text>`;
    },
    // In 3D the readout stands on the clip, facing the viewer.
    '3d': (_, v) => {
      const t = volts(v.v.p ?? 0);
      const { w } = bubble(t);
      return [
        leg(0, 0, 0.25),
        { lathe: [[0.12, 0], [0.22, 0.1], [0.22, 0.75], [0.16, 0.85], [0.07, 0.95]], at: [0, 0, 0.25], color: '#d42a2a' },
        { lead: [[0, 0, 1.15], [0, 0, 1.45]], r: 0.05, color: '#3a3f47' },
        { box: [w * 1.15, 0.16, 0.95], at: [0, 0, 1.92], round: 0.07, color: '#1d232c' },
        { decal: t, size: [w * 1.15 - 0.12, 0.74], at: [0, 0.085, 1.92], facing: 'front', color: '#9df5b8', glow: 0.6 },
      ];
    },
  },
} satisfies PartDef;

const hz = (f: number) => si(f, 'Hz');

/** Output level now (V from − to OUT). */
const out = (v: View) => (v.v.out ?? 0) - (v.v.gnd ?? 0);
const lit = (p: Params, v: View) => out(v) > +p.level / 2;

// Clock module: a small board with its own oscillator that gives a square wave on OUT (0 V / the set level, against
// its − pin, 50 Ω output). Two header pins in one row.
export const clock = {
  type: 'clock',
  name: 'Clock (square wave)',
  group: 'Digital',
  symbol: "<circle cx='2' cy='0' r='1.1'/><path d='M0 0H0.9M3.1 0H4M1.4 0.4H1.75V-0.4H2.25V0.4H2.6V-0.4'/>",
  pins: [
    { id: 'out', x: 0, y: 0, name: 'OUT (clock output)', does: 'square wave: 0 V and the set level, against −', tag: 'OUT' },
    { id: 'gnd', x: 1, y: 0, name: '− (ground)', does: 'to the circuit’s −', tag: '−' },
  ],
  params: {
    frequency: { label: 'Frequency', range: [0.1, 10000, 0], unit: 'Hz', common: [0.5, 1, 2, 10, 100, 1000] },
    level: { label: 'High level', options: [[3.3, '3.3 V'], [5, '5 V'], [9, '9 V'], [12, '12 V']] },
    duty: { label: 'Duty cycle', advanced: true, range: [0.1, 0.9, 0.05] },
  },
  defaults: { frequency: 1, level: 5, duty: 0.5 },
  sim: (p) => [{ kind: 'signal_gen', pins: ['out', 'gnd'], params: { waveform: 'square', frequency: p.frequency, amplitude: +p.level / 2, offset: +p.level / 2, duty: p.duty, rSource: 50 } }],
  maxStep: (p) => Math.min(0.01, 1 / (+p.frequency * 40)),
  label: (p) => `${hz(+p.frequency)} ${p.level} V`,
  box: [-0.6, -2.6, 1.6, 0.45],
  art: {
    '2d': (p, v) => `
    <rect x="-0.6" y="-2.6" width="2.2" height="3.05" rx="0.15" fill="#1f5fa8" stroke="#0d2f57" stroke-width="0.06"/>
    <rect x="-0.35" y="-2.35" width="1.1" height="0.8" rx="0.05" fill="#111"/>
    <circle cx="1.15" cy="-1.95" r="0.25" fill="${lit(p, v) ? '#ff3b2f' : '#5a2320'}"/>
    ${lit(p, v) ? `<circle cx="1.15" cy="-1.95" r="0.55" fill="#ff3b2f" opacity="0.45" filter="url(#blur)"/>` : ''}
    <text x="0.5" y="-0.95" font-size="0.42" fill="#fff" text-anchor="middle" font-family="sans-serif">${hz(+p.frequency)}</text>
    <text x="0" y="-0.25" font-size="0.32" fill="#dfe8f5" text-anchor="middle" font-family="sans-serif">OUT</text>
    <text x="1" y="-0.25" font-size="0.36" fill="#dfe8f5" text-anchor="middle" font-family="sans-serif">−</text>
    <circle cx="0" cy="0" r="0.2" fill="#d9b44a"/><circle cx="1" cy="0" r="0.2" fill="#d9b44a"/>`,
    // A blue module board on two header pins, an oscillator chip and an LED that blinks with the output.
    '3d': (p, v) => [
      leg(0, 0, 1.2),
      leg(1, 0, 1.2),
      { box: [0.5, 0.5, 1], at: [0, 0, 0.6], color: '#151515' },
      { box: [0.5, 0.5, 1], at: [1, 0, 0.6], color: '#151515' },
      { box: [2.2, 3.05, 0.16], at: [0.5, -1.075, 1.2], color: '#1f5fa8' },
      { box: [1.1, 0.8, 0.35], at: [0.2, -1.95, 1.45], color: '#111' },
      { cyl: [0.25, 0.3], at: [1.15, -1.95, 1.45], color: '#ff3b2f', glow: lit(p, v) ? brightness(0.01, 0.01) : 0, lamp: true },
      { decal: hz(+p.frequency), size: [1.8, 0.5], at: [0.5, -0.95, 1.29], color: '#ffffff' },
      { box: [0.1, 0.1, 0.1], at: [0, 0, 1.33], color: METAL },
    ],
  },
} satisfies PartDef;

/** What the probe shows: 'H' (tip above 70 % of its supply), 'L' (below 30 %), 'Z' (in between: not driven, the
 *  probe's own 1 MΩ divider holds it at half), '' without a supply. */
export function probeState(v: View): 'H' | 'L' | 'Z' | '' {
  const s = (v.v.vcc ?? 0) - (v.v.gnd ?? 0);
  if (s < 2) return '';
  const x = ((v.v.tip ?? 0) - (v.v.gnd ?? 0)) / s;
  return x >= 0.7 ? 'H' : x <= 0.3 ? 'L' : 'Z';
}
const LAMPS: [string, string, number][] = [['H', '#ff3b2f', -0.15], ['L', '#3bdc4a', 0.85], ['Z', '#ffb020', 1.85]];

// Logic probe: + and − from the circuit's supply, the middle leg on the point to test. Red H = high, green L = low,
// amber Z = not driven (open input or output switched off).
export const logicprobe = {
  type: 'logicprobe',
  name: 'Logic probe',
  group: 'Digital',
  symbol: "<rect x='1' y='-1' width='2.6' height='2' rx='0.3'/><path d='M0 0H1'/><text x='2.3' y='0.3' text-anchor='middle' style='font-size:0.8px'>H/L</text>",
  pins: [
    { id: 'vcc', x: 0, y: 0, name: '+ (supply)', does: 'to the circuit’s + (2–15 V)', tag: '+' },
    { id: 'tip', x: 1, y: 0, name: 'tip (input)', does: 'the point to test: H, L or Z (not driven)', tag: 'IN' },
    { id: 'gnd', x: 2, y: 0, name: '− (supply)', does: 'to the circuit’s −', tag: '−' },
  ],
  params: {},
  defaults: {},
  // 1 MΩ to each supply pin: an undriven tip floats to half the supply (Z).
  sim: () => [
    { kind: 'resistor', pins: ['tip', 'vcc'], params: { resistance: 1e6 } },
    { kind: 'resistor', pins: ['tip', 'gnd'], params: { resistance: 1e6 } },
  ],
  label: () => 'H / L / Z',
  box: [-0.6, -2.7, 2.6, 0.45],
  art: {
    '2d': (_: Params, v) => {
      const s = probeState(v);
      return `
    <rect x="-0.6" y="-2.7" width="3.2" height="3.15" rx="0.3" fill="#2b2f36" stroke="#111" stroke-width="0.06"/>
    ${LAMPS.map(([t, c, x]) => `
    ${s === t ? `<circle cx="${x + 0.15}" cy="-1.8" r="0.75" fill="${c}" opacity="0.5" filter="url(#blur)"/>` : ''}
    <circle cx="${x + 0.15}" cy="-1.8" r="0.32" fill="${s === t ? c : '#3d3d3d'}" stroke="#111" stroke-width="0.04"/>
    <text x="${x + 0.15}" y="-0.85" font-size="0.5" fill="#e8e8e8" text-anchor="middle" font-family="sans-serif" font-weight="bold">${t}</text>`).join('')}
    <text x="0" y="-0.15" font-size="0.36" fill="#ff8a80" text-anchor="middle" font-family="sans-serif">+</text>
    <text x="1" y="-0.15" font-size="0.3" fill="#ccc" text-anchor="middle" font-family="sans-serif">IN</text>
    <text x="2" y="-0.15" font-size="0.36" fill="#ccc" text-anchor="middle" font-family="sans-serif">−</text>`;
    },
    // A dark module on three pins with three lamps on top: H (red), L (green), Z (amber).
    '3d': (_: Params, v) => {
      const s = probeState(v);
      return [
        ...[0, 1, 2].map((x) => leg(x, 0, 0.6)),
        { box: [3.2, 3.15, 0.9], at: [1, -1.125, 0.7], round: 0.1, color: '#2b2f36' },
        ...LAMPS.flatMap(([t, c, x]) => [
          { cyl: [0.3, 0.3] as [number, number], at: [x + 0.15, -1.8, 1.25] as [number, number, number], color: s === t ? c : '#4a4a4a', glow: s === t ? 1 : 0, lamp: true },
          { decal: t, size: [0.5, 0.5] as [number, number], at: [x + 0.15, -0.85, 1.16] as [number, number, number], color: '#e8e8e8' },
        ]),
      ];
    },
  },
} satisfies PartDef;
