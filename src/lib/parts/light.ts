
import { IrLedModule } from '../ioparts';
import { METAL, leg, type Params, type PartDef, type SimElement, type Solid, type Vec, type View } from './types';

// How lamps (LEDs, display segments) look lit and dark, shared by the parts that have them.

/** Brightness 0–1 from the current: full at `full` amps; the eye sees a few mA already clearly, so it rises fast. */
export const brightness = (i: number, full: number, failed = false) => (failed ? 0 : Math.min(1, Math.sqrt(Math.max(0, i) / full)));

const rgb = (hex: string) => {
  const h = hex.replace('#', '');
  const f = h.length === 3 ? h.split('').map((c) => c + c) : h.match(/../g)!;
  return f.map((x) => parseInt(x, 16));
};
const hex = (c: number[]) => '#' + c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');
/** A color mixed toward another (k = 0: unchanged, 1: the other). */
export const mix = (a: string, b: string, k: number) => hex(rgb(a).map((x, i) => x + (rgb(b)[i] - x) * k));

/** How strong the light round lit lamps is drawn (Options, 0–2; 1 = normal). Set by the views before drawing. */
export const lightLook = { glow: 1 };
/** Sets `lightLook.glow` (in a drawing call: returns nothing to spread into the view). */
export const useGlow = (g: number) => ((lightLook.glow = g), {});

/** A dark lamp: the colored epoxy without light behind it, darker and grayer. */
export const unlit = (color: string) => mix(color, '#3c3836', 0.6);

/** The light of a lit lamp in 2D (SVG): a wide colored glow, a hot white core. */
export const glow2d = (cx: number, cy: number, color: string, glow: number, r = 1) =>
  glow > 0.02 && lightLook.glow > 0
    ? `<circle cx="${cx}" cy="${cy}" r="${r * (0.9 + 0.6 * glow) * (0.6 + 0.4 * lightLook.glow)}" fill="${color}" opacity="${Math.min(0.9, (0.2 + 0.35 * glow) * lightLook.glow)}" filter="url(#blur)"/>`
    : '';
export const core2d = (cx: number, cy: number, glow: number, r = 1) =>
  glow > 0.02 ? `<circle cx="${cx}" cy="${cy}" r="${r * (0.25 + 0.2 * glow)}" fill="#fff" opacity="${0.55 + 0.45 * glow}" filter="url(#blur)"/>` : '';

/** The light of a lit lamp in 3D: its halo (nothing when dark). */
export const halo3d = (at: Vec, color: string, glow: number, r = 2): Solid[] =>
  glow > 0.02 && lightLook.glow > 0 ? [{ halo: r * (0.6 + 0.4 * lightLook.glow), at, color, glow: Math.min(1, glow * lightLook.glow) }] : [];

const COLORS: Record<string, { fill: string; vf: number; name: string }> = {
  red: { fill: '#e22', vf: 1.8, name: 'red' },
  green: { fill: '#2b2', vf: 2, name: 'green' },
  yellow: { fill: '#fc0', vf: 2.1, name: 'yellow' },
};
/** The lens of an infrared LED (not one of the colors of `led`). */
const IR_LENS = '#8d9ccb';
export const fill = (p: Params) => COLORS[String(p.color)]?.fill ?? IR_LENS;
/** How bright a lamp looks: by its current, or (infrared, which the eye does not see) a faint mark while it sends. */
export const shine = (p: Params, v: View) => (p.color ? brightness(v.i[0] ?? 0, 0.015, v.failed) : !v.failed && v.state?.sends ? 0.12 : 0);

export const led = {
  type: 'led',
  name: 'LED',
  group: 'Semiconductors',
  box: [-0.15, -2.45, 1.05, -0.9],
  symbol: "<path d='M0 0H1.5M2.5 0H4M1.5 -0.7V0.7L2.5 0ZM2.5 -0.7V0.7M2.4 -0.9L3 -1.5M2.9 -0.6L3.5 -1.2'/>",
  pins: [
    { id: 'a', x: 0, y: 0, name: 'anode (+, longer leg)', does: 'to + (through a resistor)', tag: '+' },
    { id: 'k', x: 1, y: 0, name: 'cathode (−, shorter leg)', does: 'to −; flat side of the rim', tag: '−' },
  ],
  params: {
    color: { label: 'Color', options: Object.entries(COLORS).map(([k, c]) => [k, c.name]) },
  },
  defaults: { color: 'red' },
  sim: (p) => [{ kind: 'led', pins: ['a', 'k'], params: { color: p.color, vf: COLORS[p.color].vf } }],
  label: (p) => COLORS[p.color].name,
  // 5 mm LED from the side: dome, collar with a flat edge on the cathode side, longer (bent) anode leg.
  art: {
    '2d': (p, v) => {
    const glow = shine(p, v);
    const base = fill(p);
    // Lit: the lens in its full color, brighter toward white with the current, in a glow; dark: dull and grayish.
    const c = v.failed ? '#5a3a30' : glow > 0.02 ? mix(base, '#fff', 0.35 * glow) : unlit(base);
    return `
    <path d="M0.25 -1 V-0.6 L0 -0.35 V0 M0.75 -1 V0 H1" stroke="#a8a8a8" stroke-width="0.12" fill="none" stroke-linejoin="round"/>
    ${glow2d(0.5, -1.75, base, glow)}
    <path d="M-0.08 -0.95 v-0.25 h0.13 v-0.75 a0.45 0.45 0 0 1 0.9 0 v0.75 h0.05 v0.25 z"
      fill="${c}" fill-opacity="${v.failed ? 1 : glow > 0.02 ? 0.85 + 0.15 * glow : 0.9}" stroke="${v.failed ? '#222' : '#0004'}" stroke-width="0.05"/>
    <path d="M0.33 -1.2 v-0.5" stroke="#0004" stroke-width="0.06"/><path d="M0.5 -1.2 v-0.35 l0.25 -0.15 v0.5 z" fill="#0004"/>
    ${core2d(0.5, -1.75, glow)}
    <path d="M0.22 -1.95 v-0.1 a0.3 0.3 0 0 1 0.22 -0.3" stroke="#fff" stroke-width="0.09" stroke-linecap="round" fill="none" opacity="${glow > 0.02 ? 0.6 : 0.35}"/>
    ${v.failed ? '<path d="M0.3 -2.3 l0.15 0.3 l-0.12 0.25 l0.2 0.3" stroke="#111" stroke-width="0.06" fill="none"/><circle cx="0.6" cy="-1.85" r="0.22" fill="#111" opacity="0.6"/>' : ''}`;
  },
    // 5 mm LED: glossy diffused epoxy lens on a flange that has a flat on the cathode side.
    '3d': (p, v) => {
      const glow = shine(p, v);
      const base = fill(p);
      const lit = glow > 0.02;
      // Tinted, see-through epoxy (the lead frame shows inside it); lit, the small chip on the cathode's cup shines
      // and the diffused lens glows softly around it, keeping its shape and highlights.
      const color = v.failed ? '#3a2a20' : lit ? base : unlit(base);
      const lens = { color, glow: glow * 0.35, opacity: v.failed ? 0.97 : lit ? 0.93 : 0.86 };
      const flange = Array.from({ length: 40 }, (_, k): [number, number] => [0.5 + Math.min(0.95, 1.14 * Math.cos((k * Math.PI) / 20)), 1.14 * Math.sin((k * Math.PI) / 20)]);
      const dome = Array.from({ length: 9 }, (_, k): [number, number] => [0.98 * Math.cos((k * Math.PI) / 16), 1.7 + 0.98 * Math.sin((k * Math.PI) / 16)]);
      return [
        leg(0, 0, 1),
        leg(1, 0, 1),
        // Lead frame inside the lens: the anode post and the cathode's wider anvil with the chip in its cup.
        { lead: [[0, 0, 1], [0, 0, 1.75], [0.3, 0, 1.9]], r: 0.045, color: METAL },
        { box: [0.42, 0.12, 0.5], at: [0.82, 0, 1.55], color: METAL },
        { ball: 0.2, at: [0.72, 0, 1.88], color: lit ? mix(base, '#fff', 0.65) : '#555', glow: lit ? 1 : 0, lamp: true },
        { prism: flange, z: [0.8, 1.2], ...lens },
        { lathe: [[0, 0], [0.98, 0], ...dome, [0, 2.68]], at: [0.5, 0, 1.2], ...lens },
        ...halo3d([0.5, 0, 2.2], base, glow, 1.6),
      ];
    },
  },
} satisfies PartDef;

/** TSAL6200: an infrared LED. What it sends, and who receives it, is worked out in ../ioparts.ts. */
export const irled: PartDef = {
  ...led,
  type: 'irled',
  name: 'Infrared LED',
  words: ['TSAL6200', 'IR', 'podczerwień', 'nadajnik', 'pilot', 'transmitter', 'remote', '940 nm', 'NEC', 'Infrarot', 'Sender', 'infrarouge', 'émetteur', 'infrarrojos', 'emisor', 'infrarossi', 'trasmettitore'],
  params: {},
  defaults: {},
  sim: () => [{ kind: 'led', pins: ['a', 'k'], params: { color: 'red', vf: 1.35, iRated: 0.1 } }],
  label: () => '940 nm',
  // (Not a whole number of carrier periods, so that the steps come at different points of them: see ../ioparts.ts.)
  maxStep: () => 0.97e-3,
  module: { key: () => '', make: (_, id) => new IrLedModule(id), supply: ['a', 'k'] },
};

/** The three chips: pin, engine color, forward voltage. */
const CHIPS = [['r', 'red', 1.9], ['g', 'green', 3], ['b', 'blue', 3]] as const;

/** Brightness of each chip (0–1, full at 15 mA). */
export const rgbLevels = (v: View) => [0, 1, 2].map((k) => (v.failed ? 0 : Math.min(1, Math.max(0, v.i[k] ?? 0) / 0.015)));

/** The color the lens shows: the chips' light mixed, as bright as the brightest one; milky white when dark. */
export function rgbMix(v: View) {
  const l = rgbLevels(v);
  const m = Math.max(...l);
  if (v.failed) return { color: '#4a3a34', glow: 0 };
  if (m < 0.02) return { color: '#cfccc5', glow: 0 };
  const c = l.map((x) => Math.round((255 * x) / m));
  // The eye sees a few mA already clearly: the glow rises fast with the current.
  return { color: `rgb(${c.join(',')})`, glow: Math.sqrt(m) };
}

export const rgbled = {
  type: 'rgbled',
  name: 'RGB LED',
  group: 'Semiconductors',
  box: [0.9, -2.45, 2.05, -0.9],
  symbol: "<path d='M0 0H1.5M2.5 0H4M1.5 -0.7V0.7L2.5 0ZM2.5 -0.7V0.7M2.4 -0.9L3 -1.5M2.9 -0.6L3.5 -1.2'/><circle cx='0.6' cy='-0.9' r='0.25' fill='#e22' stroke='none'/><circle cx='1.2' cy='-0.9' r='0.25' fill='#2b2' stroke='none'/><circle cx='1.8' cy='-0.9' r='0.25' fill='#36f' stroke='none'/>",
  // 5 mm diffused RGB LED, four legs: red, common (the longest), green, blue.
  pins: [
    { id: 'r', x: 0, y: 0, name: 'red', does: 'red chip (through a resistor)', tag: 'R' },
    { id: 'com', x: 1, y: 0, name: 'common (longest leg)', does: 'common cathode to − (or anode to +)', tag: 'COM' },
    { id: 'g', x: 2, y: 0, name: 'green', does: 'green chip (through a resistor)', tag: 'G' },
    { id: 'b', x: 3, y: 0, name: 'blue', does: 'blue chip (through a resistor)', tag: 'B' },
  ],
  params: { common: { label: 'Common leg', options: [['cathode', 'cathode (−)'], ['anode', 'anode (+)']] } },
  defaults: { common: 'cathode' },
  sim: (p: Params) =>
    CHIPS.map(([pin, color, vf]): SimElement => ({ kind: 'led', pins: p.common === 'anode' ? ['com', pin] : [pin, 'com'], params: { color, vf } })),
  label: (p) => `common ${p.common}`,
  art: {
    '2d': (_, v) => {
      const { color, glow } = rgbMix(v);
      return `
    <path d="M0 0 V-0.5 L1.2 -0.95 M1 0 V-0.95 M2 0 V-0.5 L1.75 -0.95 M3 0 V-0.5 L1.85 -0.95" stroke="#a8a8a8" stroke-width="0.12" fill="none" stroke-linejoin="round"/>
    ${glow2d(1.5, -1.75, color, glow)}
    <path d="M0.92 -0.95 v-0.25 h0.13 v-0.75 a0.45 0.45 0 0 1 0.9 0 v0.75 h0.05 v0.25 z" fill="${color}" fill-opacity="${glow > 0.02 ? 0.85 + 0.15 * glow : 0.9}" stroke="#0004" stroke-width="0.05"/>
    ${core2d(1.5, -1.75, glow)}
    <path d="M1.22 -1.95 v-0.1 a0.3 0.3 0 0 1 0.22 -0.3" stroke="#fff" stroke-width="0.09" stroke-linecap="round" fill="none" opacity="0.6"/>`;
    },
    // 5 mm diffused lens on a flange; the legs bend in from the four holes.
    '3d': (_, v) => {
      const { color, glow } = rgbMix(v);
      const dome = Array.from({ length: 9 }, (_, k): [number, number] => [0.98 * Math.cos((k * Math.PI) / 16), 1.7 + 0.98 * Math.sin((k * Math.PI) / 16)]);
      return [
        ...[0, 1, 2, 3].map((x) => leg(x, 0, 0.4, [1.5 + (x - 1.5) * 0.3, 0, 0.9])),
        { lathe: [[0, 0], [1.14, 0], [1.14, 0.4], [0.98, 0.4], ...dome, [0, 2.68]], at: [1.5, 0, 0.8], color, glow, lamp: true },
        ...halo3d([1.5, 0, 2.2], color, glow, 2),
      ];
    },
  },
} satisfies PartDef;

/** Segments in engine order: a–g, then the decimal point. Ends in digit units (x 0–1, y 0–2, top left = 0, 0). */
const SEGS: [string, [number, number], [number, number]][] = [
  ['a', [0, 0], [1, 0]], ['b', [1, 0], [1, 1]], ['c', [1, 1], [1, 2]], ['d', [0, 2], [1, 2]],
  ['e', [0, 1], [0, 2]], ['f', [0, 0], [0, 1]], ['g', [0, 1], [1, 1]],
];
/** Digit size on the face (pitches) and its top-left corner; the digit leans right by `SLANT` per unit of height. */
const [W, H, X0, Y0, SLANT] = [2, 2.25, 1, 0.75, 0.12];
const at = ([x, y]: [number, number]): [number, number] => [X0 + x * W - (y - 1) * H * SLANT, Y0 + y * H];

/** A segment as a hexagon (board units), a little shorter than its ends so neighbors do not touch. */
function hexagon(p: [number, number], q: [number, number]): [number, number][] {
  const [a, b] = [at(p), at(q)];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [dx, dy] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const [t, gap] = [0.17, 0.12];
  const pt = (s: number, n: number): [number, number] => [a[0] + dx * s - dy * n, a[1] + dy * s + dx * n];
  return [pt(gap, 0), pt(gap + t, t), pt(len - gap - t, t), pt(len - gap, 0), pt(len - gap - t, -t), pt(gap + t, -t)];
}
const SHAPES = SEGS.map(([, p, q]) => hexagon(p, q));
const DP = at([1.28, 2]);

/** Brightness of each segment and the point (0–1, full at 10 mA). */
const levels = (i: number[], failed: boolean) => Array.from({ length: 8 }, (_, k) => brightness(i[k] ?? 0, 0.01, failed));
const ON = '#ff2a1a';
const OFF = '#4a3b38';

export const seg7 = {
  type: 'seg7',
  name: '7-segment display',
  group: 'Outputs',
  symbol: "<rect x='1' y='-1.4' width='2' height='2.8' rx='0.15'/><path d='M1.6 -1H2.4M2.45 -0.9V-0.1M2.45 0.1V0.9M1.6 1H2.4M1.55 0.1V0.9M1.55 -0.9V-0.1M1.6 0H2.4M0 0H1M3 0H4'/>",
  // 0.56" single digit. It straddles the channel: g f com a b on top, e d com c dp below (pin 1 = e, bottom left).
  pins: [
    { id: 'g', x: 0, y: 0, name: 'segment g (middle)', does: 'middle bar' },
    { id: 'f', x: 1, y: 0, name: 'segment f (top left)', does: 'upper left bar' },
    { id: 'com', x: 2, y: 0, name: 'common', does: 'common: to − (cathode) or + (anode)' },
    { id: 'a', x: 3, y: 0, name: 'segment a (top)', does: 'top bar' },
    { id: 'b', x: 4, y: 0, name: 'segment b (top right)', does: 'upper right bar' },
    { id: 'e', x: 0, y: 6, name: 'segment e (bottom left)', does: 'lower left bar' },
    { id: 'd', x: 1, y: 6, name: 'segment d (bottom)', does: 'bottom bar' },
    { id: 'com2', x: 2, y: 6, name: 'common', does: 'common (joined to the other common pin)', tag: 'com' },
    { id: 'c', x: 3, y: 6, name: 'segment c (bottom right)', does: 'lower right bar' },
    { id: 'dp', x: 4, y: 6, name: 'decimal point', does: 'decimal point', tag: 'DP' },
  ],
  params: { common: { label: 'Common pins', options: [['cathode', 'cathode (−)'], ['anode', 'anode (+)']] } },
  defaults: { common: 'cathode' },
  // A red LED per segment between its pin and the common pins (joined inside).
  sim: (p: Params) => [
    ...[...SEGS.map(([s]) => s), 'dp'].map((s): SimElement => ({ kind: 'led', pins: p.common === 'anode' ? ['com', s] : [s, 'com'], params: { color: 'red', vf: 2 } })),
    { kind: 'resistor', pins: ['com', 'com2'], params: { resistance: 0.01 } },
  ],
  label: (p) => `common ${p.common}`,
  box: [-0.6, -0.9, 4.6, 6.9],
  art: {
    '2d': (_, v) => {
      const l = levels(v.i, v.failed);
      const seg = (pts: [number, number][], k: number) => `<polygon points="${pts.map((q) => q.join(',')).join(' ')}" fill="${l[k] > 0.03 ? ON : OFF}" fill-opacity="${l[k] > 0.03 ? 0.75 + 0.25 * l[k] : 1}"/>`;
      const glow = (pts: [number, number][], k: number) => (l[k] > 0.03 ? `<polygon points="${pts.map((q) => q.join(',')).join(' ')}" fill="${ON}" opacity="${0.8 * l[k]}" stroke="${ON}" stroke-width="0.25" filter="url(#blur)"/>` : '');
      return `
    <rect x="-0.6" y="-0.9" width="5.2" height="7.8" rx="0.12" fill="#1c1c1c" stroke="#000" stroke-width="0.05"/>
    <rect x="-0.4" y="-0.7" width="4.8" height="7.4" rx="0.08" fill="#262424"/>
    ${SHAPES.map(glow).join('')}${l[7] > 0.03 ? `<circle cx="${DP[0]}" cy="${DP[1]}" r="0.3" fill="${ON}" opacity="${0.8 * l[7]}" filter="url(#blur)"/>` : ''}
    ${SHAPES.map(seg).join('')}
    <circle cx="${DP[0]}" cy="${DP[1]}" r="0.18" fill="${l[7] > 0.03 ? ON : OFF}"/>`;
    },
    // Black case standing 8 mm high on its ten legs, the digit's segments set into the gray face.
    '3d': (_, v) => {
      const l = levels(v.i, v.failed);
      const lit = (k: number) => (l[k] > 0.03 ? { color: ON, glow: 0.4 + 0.6 * l[k], lamp: true } : { color: OFF });
      // A soft red light over the face from the lit segments (one halo for the digit, as bright as its brightest segment).
      const on = Math.max(...l);
      return [
        ...[0, 1, 2, 3, 4].flatMap((x) => [leg(x, 0, 0.3), leg(x, 6, 0.3)]),
        { box: [5.2, 7.8, 3], at: [2, 3, 1.8], round: 0.05, color: '#1a1a1a' },
        { box: [4.9, 7.5, 0.02], at: [2, 3, 3.31], color: '#2c2a2a' },
        ...SHAPES.map((pts, k): Solid => ({ prism: pts, z: [3.3, 3.34], ...lit(k) })),
        { cyl: [0.18, 0.04], at: [DP[0], DP[1], 3.32], ...lit(7) },
        ...halo3d([2, 3, 3.6], ON, on > 0.03 ? on * 0.6 : 0, 3),
      ];
    },
  },
} satisfies PartDef;
