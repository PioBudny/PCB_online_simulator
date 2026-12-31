// Passive parts: resistor, capacitors, potentiometer, photoresistor and thermistor.
import { tr } from '../i18n';
import { ohm } from './format';
import { stepLinear } from './bench';
import { leg, type Params, type PartDef, type Solid, type Vec } from './types';

const BAND = ['#000', '#8b4513', '#e00', '#f80', '#fd0', '#2a2', '#22d', '#a2d', '#888', '#fff'];

const GOLD = '#c9a227';
const SILVER = '#c0c0c0';

/** Color code: 2 digits, multiplier and gold (5 %) for values with two significant digits (E6–E24);
 *  otherwise 3 digits, multiplier and brown (1 %), the value rounded to three digits. */
export function bands(r: number) {
  const n = +r.toPrecision(2) === +r.toPrecision(3) ? 2 : 3;
  let exp = Math.floor(Math.log10(r)) - (n - 1);
  let digits = Math.round(r / 10 ** exp);
  if (digits >= 10 ** n) (digits /= 10), exp++; // 9.996 kΩ → 10.0 kΩ
  const multiplier = exp === -1 ? GOLD : exp === -2 ? SILVER : BAND[exp];
  return [...String(digits).split('').map((d) => BAND[+d]), multiplier, n === 2 ? GOLD : BAND[1]];
}

/** Value as printed on a body (IEC 60062 RKM code): the prefix letter is the decimal point, R for ohms, three digits at
 *  most, e.g. 4700 → "4k7", 330 → "330R", 1e6 → "1M", 0.47 → "R47". */
export function printed(r: number) {
  const v = +r.toPrecision(3);
  const [d, p] = v >= 1e6 ? [1e6, 'M'] : v >= 1e3 ? [1e3, 'k'] : [1, 'R'];
  const [whole, frac = ''] = String(+(v / d).toPrecision(3)).split('.');
  return `${whole === '0' ? '' : whole}${p}${frac}`;
}

/** Body outline along its length (2.48 = 6.3 mm): [radius, position], wider ends. */
const HALF: [number, number][] = [[0, 0], [0.25, 0.03], [0.38, 0.08], [0.45, 0.16], [0.47, 0.28], [0.47, 0.52], [0.42, 0.72], [0.41, 0.8]];
const BODY = [...HALF, ...HALF.map(([r, t]): [number, number] => [r, 2.48 - t]).reverse()];
/** Body radius at a position along it. */
const radius = (t: number) => {
  const k = BODY.findIndex(([, u]) => u >= t);
  const [[r0, t0], [r1, t1]] = [BODY[Math.max(0, k - 1)], BODY[k]];
  return t1 > t0 ? r0 + ((r1 - r0) * (t - t0)) / (t1 - t0) : r1;
};

export const resistor = {
  type: 'resistor',
  name: 'Resistor',
  group: 'Basic parts',
  box: [0.65, -0.45, 3.35, 0.4],
  symbol: "<path d='M0 0H1M3 0H4'/><rect x='1' y='-0.45' width='2' height='0.9'/>",
  pins: [
    { id: 'a', x: 0, y: 0, name: 'leg 1', does: 'either way round' },
    { id: 'b', x: 4, y: 0, name: 'leg 2', does: 'either way round' },
  ],
  params: {
    resistance: { label: 'Resistance', range: [1, 10e6, 0], unit: 'Ω', series: true, common: [100, 220, 330, 470, 1000, 2200, 4700, 10000, 47000, 100000] },
  },
  defaults: { resistance: 330 },
  sim: (p) => [{ kind: 'resistor', pins: ['a', 'b'], params: { resistance: p.resistance } }],
  label: (p) => ohm(+p.resistance),
  // Dog-bone body (wider ends), color bands or the printed value (Options), leads to the pins.
  art: {
    '2d': (p, v) => {
    const b = v.printed ? [] : bands(+p.resistance);
    // [x, band height]: bands on the wide ends are taller than in the middle
    const x = b.length === 4 ? [1.12, 1.55, 1.9, 2.72] : [1.12, 1.5, 1.78, 2.06, 2.72];
    const pos = b.map((c, i): [string, number, number] => [c, x[i], i === 0 || i === b.length - 1 ? 0.76 : 0.6]);
    return `
    <line x1="0" y1="0" x2="4" y2="0" stroke="#a8a8a8" stroke-width="0.13" stroke-linecap="round"/>
    <path d="M1.05 -0.38 a0.38 0.38 0 0 0 0 0.76 c0.3 0 0.35 -0.08 0.55 -0.08 h0.8 c0.2 0 0.25 0.08 0.55 0.08
      a0.38 0.38 0 0 0 0 -0.76 c-0.3 0 -0.35 0.08 -0.55 0.08 h-0.8 c-0.2 0 -0.25 -0.08 -0.55 -0.08 z"
      fill="#e6cf9c" stroke="#a88f5a" stroke-width="0.05"/>
    ${pos.map(([c, x, h]) => `<rect x="${x}" y="${-h / 2}" width="0.2" height="${h}" fill="${c}"/>`).join('')}
    <path d="M0.85 -0.2 h2.3" stroke="#fff" stroke-width="0.1" stroke-linecap="round" opacity="0.35"/>
    ${v.printed ? `<text x="2" y="0.17" font-size="0.5" fill="#3a2a10" text-anchor="middle" font-family="sans-serif" font-weight="bold">${printed(+p.resistance)}</text>` : ''}`;
  },
    // 1/4 W carbon film body: 6.3 mm long, 2.4 mm thick, wider at the ends; it lies on its bent leads.
    '3d': (p, v) => [
      leg(0, 0, 0.5, [4, 0, 0.5], [4, 0, -0.3]),
      { lathe: BODY, axis: 'x', at: [0.76, 0, 0.5], color: '#d9c18f' },
      // Printed along the thin middle, on top (between the wide ends).
      ...(v.printed ? [{ decal: printed(+p.resistance), size: [0.88, 0.34], at: [2, 0, 0.92], color: '#3a2a10' } satisfies Solid] : []),
      ...(v.printed ? [] : bands(+p.resistance)).map((color, i, b): Solid => {
        const t = (b.length === 4 ? [0.42, 0.92, 1.22, 2.06] : [0.42, 0.82, 1.06, 1.3, 2.06])[i];
        return { lathe: [t - 0.1, t - 0.05, t, t + 0.05, t + 0.1].map((u) => [radius(u) + 0.008, u]), axis: 'x', at: [0.76, 0, 0.5], color };
      }),
    ],
  },
} satisfies PartDef;

/** Capacitance with pF / nF / µF, e.g. 1e-7 → "100 nF". */
export function farad(c: number) {
  const [d, p] = c >= 1e-6 ? [1e-6, 'µ'] : c >= 1e-9 ? [1e-9, 'n'] : [1e-12, 'p'];
  return `${+(c / d).toPrecision(3)} ${p}F`;
}

/** Code printed on ceramic capacitors: two digits and the number of zeros in pF (100 nF → 104), rounded to two
 *  digits; below 10 pF the value with R for the decimal point (4.7 pF → 4R7). */
export function code(c: number) {
  const pf = +(c * 1e12).toPrecision(2);
  if (pf < 10) return pf.toFixed(1).replace('.', 'R');
  const zeros = Math.floor(Math.log10(pf)) - 1;
  return `${Math.round(pf / 10 ** zeros)}${zeros}`;
}

export const capacitor = {
  type: 'capacitor',
  name: 'Ceramic capacitor',
  group: 'Basic parts',
  box: [-0.05, -3, 2.05, -0.8],
  symbol: "<path d='M0 0H1.7M2.3 0H4M1.7 -1V1M2.3 -1V1'/>",
  pins: [
    { id: 'a', x: 0, y: 0, name: 'leg 1', does: 'either way round' },
    { id: 'b', x: 2, y: 0, name: 'leg 2', does: 'either way round' },
  ],
  params: {
    capacitance: { label: 'Capacitance', range: [1e-12, 10e-6, 0], unit: 'F', series: true, common: [22e-12, 100e-12, 1e-9, 10e-9, 22e-9, 47e-9, 1e-7, 2.2e-7, 4.7e-7, 1e-6] },
  },
  defaults: { capacitance: 1e-7 },
  sim: (p) => [{ kind: 'capacitor', pins: ['a', 'b'], params: { capacitance: p.capacitance, esr: 0.05, leakageResistance: 1e10 } }],
  label: (p) => farad(+p.capacitance),
  // 5 mm ceramic disc standing on two legs 5.08 mm apart, code printed on its face.
  art: {
    '2d': (p) => `
    <path d="M0 0 V-0.45 L0.6 -1.05 M2 0 V-0.45 L1.4 -1.05" stroke="#a8a8a8" stroke-width="0.12" fill="none" stroke-linejoin="round"/>
    <ellipse cx="1" cy="-1.05" rx="0.55" ry="0.22" fill="#c4741f"/>
    <circle cx="1" cy="-1.95" r="1" fill="#d98a2b" stroke="#9a5a16" stroke-width="0.06"/>
    <path d="M0.3 -2.3 a0.75 0.75 0 0 1 0.6 -0.55" stroke="#fff" stroke-width="0.1" stroke-linecap="round" fill="none" opacity="0.4"/>
    <text x="1" y="-1.72" font-size="0.62" fill="#4a2a08" text-anchor="middle" font-family="sans-serif" font-weight="bold">${code(+p.capacitance)}</text>`,
    '3d': (p) => [
      leg(0, 0, 0.45, [0.55, 0, 1.15]),
      leg(2, 0, 0.45, [1.45, 0, 1.15]),
      // The dipped coating runs a little down the legs.
      { ball: 0.3, at: [0.65, 0, 1.15], color: '#c97a24' },
      { ball: 0.3, at: [1.35, 0, 1.15], color: '#c97a24' },
      { lathe: [[0, -0.42], [0.75, -0.42], [0.93, -0.34], [1, -0.16], [1, 0.16], [0.93, 0.34], [0.75, 0.42], [0, 0.42]], axis: 'y', at: [1, 0, 1.95], color: '#d98a2b' },
      { decal: code(+p.capacitance), size: [1.1, 0.55], at: [1, 0.43, 1.95], facing: 'front', color: '#4a2a08' },
    ],
  },
} satisfies PartDef;

/** Can size [diameter, height] in pitches of common 16 V radial capacitors. */
export function size(c: number): [number, number] {
  const mm: [number, number] = c <= 22e-6 ? [5, 11] : c <= 100e-6 ? [6.3, 11] : c <= 220e-6 ? [8, 11.5] : c <= 470e-6 ? [10, 12.5] : [10, 16];
  return [mm[0] / 2.54, mm[1] / 2.54];
}
/** Value and voltage printed along the sleeve, e.g. "100µF 16V" (the sizes above are those of 16 V capacitors). */
export const capPrinted = (c: number) => `${farad(c).replace(' ', '')} 16V`;

const SLEEVE = '#1f2733';
const STRIPE = '#b9bec7';

/** Ring sector (board x, y) around (cx, 0) from angle a0 to a1, radii r0..r1: the stripe wrapped around the can. */
function sector(cx: number, r0: number, r1: number, a0: number, a1: number): [number, number][] {
  const n = 10;
  const arc = (r: number) => Array.from({ length: n + 1 }, (_, k): [number, number] => {
    const a = a0 + ((a1 - a0) * k) / n;
    return [cx + r * Math.cos(a), r * Math.sin(a)];
  });
  return [...arc(r1), ...arc(r0).reverse()];
}

export const electrolytic = {
  type: 'electrolytic',
  name: 'Electrolytic capacitor',
  group: 'Basic parts',
  symbol: "<path d='M0 0H1.7M2.45 0H4M1.7 -1V1M2.65 -1Q2.2 0 2.65 1M0.9 -0.95H1.3M1.1 -1.15V-0.75'/>",
  // The can from the side (legs left out): as wide and as tall as its size (up to 10 × 16 mm, 3.9 × 6.3 pitches).
  box: (p) => {
    const [d, h] = size(+p.capacitance);
    return [0.45 - d / 2, -0.3 - h, 0.55 + d / 2, -0.15];
  },
  pins: [
    { id: 'pos', x: 0, y: 0, name: 'plus (+, longer leg)', does: 'to the higher voltage', tag: '+' },
    { id: 'neg', x: 1, y: 0, name: 'minus (−, stripe side)', does: 'to the lower voltage; reversed it is damaged', tag: '−' },
  ],
  params: {
    capacitance: { label: 'Capacitance', range: [0.1e-6, 10e-3, 0], unit: 'F', series: true, common: [1e-6, 2.2e-6, 4.7e-6, 1e-5, 2.2e-5, 4.7e-5, 1e-4, 2.2e-4, 4.7e-4, 1e-3] },
  },
  defaults: { capacitance: 1e-4 },
  // Polarized: the plus leg must face the higher voltage. A small leakage current flows through the electrolyte.
  sim: (p) => [{ kind: 'capacitor', pins: ['pos', 'neg'], params: { capacitance: p.capacitance, esr: 0.1, leakageResistance: 1e6 } }],
  label: (p) => farad(+p.capacitance),
  // Radial can from the side: dark sleeve, light stripe with minus signs over the minus leg, value printed along it.
  art: {
    '2d': (p) => {
      const [d, h] = size(+p.capacitance);
      const [x0, y1] = [0.5 - d / 2, -0.25];
      const y0 = y1 - h;
      const fs = Math.min(0.5, d * 0.22);
      const minus = Array.from({ length: Math.floor(h / 0.9) }, (_, k) => y0 + 0.6 + k * 0.9);
      return `
    <path d="M0 0 V-0.3 M1 0 V-0.3" stroke="#a8a8a8" stroke-width="0.12"/>
    <rect x="${x0 + 0.08}" y="${y1 - 0.15}" width="${d - 0.16}" height="0.2" fill="#111"/>
    <rect x="${x0}" y="${y0}" width="${d}" height="${h - 0.1}" rx="0.25" fill="${SLEEVE}" stroke="#0b0f15" stroke-width="0.05"/>
    <rect x="${0.5 + d * 0.18}" y="${y0 + 0.05}" width="${d * 0.28}" height="${h - 0.2}" fill="${STRIPE}"/>
    ${minus.map((y) => `<rect x="${0.5 + d * 0.32 - 0.14}" y="${y}" width="0.28" height="0.08" fill="${SLEEVE}"/>`).join('')}
    <path d="M${x0} ${y0 + 0.45} H${x0 + d}" stroke="#000" stroke-width="0.08" opacity="0.5"/>
    <rect x="${x0 + 0.12}" y="${y0 + 0.08}" width="0.16" height="${h - 0.4}" rx="0.08" fill="#fff" opacity="0.18"/>
    <text transform="translate(${0.5 - d * 0.12} ${y0 + h / 2}) rotate(-90)" font-size="${fs}" fill="#dfe3ea" text-anchor="middle" font-family="sans-serif">${capPrinted(+p.capacitance)}</text>`;
    },
    '3d': (p) => {
      const [d, h] = size(+p.capacitance);
      const r = d / 2;
      const z = 0.2;
      return [
        leg(0, 0, z + 0.1),
        leg(1, 0, z + 0.1),
        { cyl: [r * 0.9, 0.12], at: [0.5, 0, z + 0.05], color: '#111' },
        { lathe: [[r * 0.92, 0], [r, 0.1], [r, h * 0.12], [r * 0.95, h * 0.14], [r, h * 0.16], [r, h - 0.12], [r * 0.95, h - 0.04], [r * 0.86, h - 0.02], [r * 0.86, h - 0.06], [0, h - 0.06]], at: [0.5, 0, z], color: SLEEVE },
        { prism: sector(0.5, r - 0.12, r - 0.055, -Math.PI / 4, Math.PI / 4), z: [z + 0.25, z + h - 0.2], color: STRIPE } satisfies Solid,
        { cyl: [r * 0.86, 0.03], at: [0.5, 0, z + h - 0.06], color: '#b4b9c1' },
        { box: [r * 1.3, 0.06, 0.03], at: [0.5, 0, z + h - 0.035], color: '#7d838c' },
        { box: [0.06, r * 1.3, 0.03], at: [0.5, 0, z + h - 0.035], color: '#7d838c' },
        // Reads upward along the front of the sleeve, as in 2D.
        { decal: capPrinted(+p.capacitance), size: [h * 0.7, Math.min(0.42, d * 0.24)], at: [0.5, r + 0.005, z + h / 2], facing: 'front', turn: 1, color: '#dfe3ea' },
      ];
    },
  },
} satisfies PartDef;

export const potentiometer = {
  type: 'potentiometer',
  name: 'Potentiometer',
  group: 'Basic parts',
  box: [-0.5, -3.25, 2.5, -0.3],
  symbol: "<path d='M0 0H1M3 0H4M2 -1.4V-0.55M1.75 -0.85L2 -0.55L2.25 -0.85'/><rect x='1' y='-0.45' width='2' height='0.9'/>",
  pins: [
    { id: 'cw', x: 0, y: 0, name: 'leg 1', does: 'one end of the track', tag: '1' },
    { id: 'w', x: 1, y: 0, name: 'leg 2: wiper (middle)', does: 'slides along the track: divides the resistance', tag: '2' },
    { id: 'ccw', x: 2, y: 0, name: 'leg 3', does: 'other end of the track', tag: '3' },
  ],
  params: {
    rTotal: { label: 'Total resistance', range: [100, 1e6, 0], unit: 'Ω', series: true, common: [1000, 4700, 10000, 47000, 100000] },
    // Stored as the wiper's place along the track (0 at leg 1, 1 at leg 3), set as the resistance from leg 1.
    position: { label: 'Resistance 1–2 (leg 1 to wiper)', range: [0, 1, 0.001], unit: 'Ω', of: 'rTotal' },
  },
  defaults: { rTotal: 10000, position: 0.5 },
  // Two resistors: the wiper splits the total resistance. At least 1 Ω so there is never an ideal short.
  sim: (p) => [
    { kind: 'resistor', pins: ['cw', 'w'], params: { resistance: Math.max(1, +p.rTotal * +p.position) } },
    { kind: 'resistor', pins: ['w', 'ccw'], params: { resistance: Math.max(1, +p.rTotal * (1 - +p.position)) } },
  ],
  label: (p) => ohm(+p.rTotal),
  // The rotor turns with the mouse wheel over it, like the knobs of the instruments. Its middle
  // only: the body round it still moves the part. (The center lies between the 2D drawing's and the 3D model's.)
  controls: {
    list: (p) => [{ id: 'turn', knob: [1, -1.5, 0.7], tip: tr`Wiper · 1–2: ${ohm(+p.rTotal * +p.position)} · 2–3: ${ohm(+p.rTotal * (1 - +p.position))} · scroll to turn` }],
    act: (p, id, steps) => (id === 'turn' && steps ? { position: stepLinear(+p.position, steps, 0.025, 0, 1) } : null),
  },
  detail: (p) => `1–2: ${ohm(+p.rTotal * +p.position)} · 2–3: ${ohm(+p.rTotal * (1 - +p.position))}`,
  // Blue trimmer: square body, white shaft with a slot and a position mark.
  art: {
    '2d': (p) => {
    const a = Math.PI * (1.25 - 1.5 * +p.position); // 0 → bottom left, 1 → bottom right (270° range)
    const dx = Math.cos(a), dy = -Math.sin(a);
    const [cx, cy] = [1, -1.75];
    return `
    <path d="M0 0 V-0.4 M1 0 V-0.4 M2 0 V-0.4" stroke="#a8a8a8" stroke-width="0.14"/>
    <rect x="-0.45" y="-3.2" width="2.9" height="2.85" rx="0.25" fill="#2f6fd0" stroke="#1d4a91" stroke-width="0.07"/>
    <rect x="-0.3" y="-3.05" width="2.6" height="0.25" rx="0.1" fill="#fff" opacity="0.15"/>
    <circle cx="${cx}" cy="${cy}" r="1" fill="#e9e6dc" stroke="#9c988c" stroke-width="0.06"/>
    <circle cx="${cx}" cy="${cy}" r="0.75" fill="none" stroke="#c9c5b8" stroke-width="0.05"/>
    <line x1="${cx - 0.7 * dx}" y1="${cy - 0.7 * dy}" x2="${cx + 0.7 * dx}" y2="${cy + 0.7 * dy}" stroke="#555" stroke-width="0.16" stroke-linecap="round"/>
    <circle cx="${cx + 0.85 * dx}" cy="${cy + 0.85 * dy}" r="0.12" fill="#d22"/>`;
  },
    // Blue 7 mm trimmer: square body over the legs, white rotor with a screwdriver slot and a pointer.
    '3d': (p) => {
      const a = Math.PI * (1.25 - 1.5 * +p.position);
      const [dx, dy] = [Math.cos(a), -Math.sin(a)];
      // A point u along the pointer and w across it, on the rotor.
      const rotor = (pts: [number, number][]) => pts.map(([u, w]): [number, number] => [1 + u * dx - w * dy, -1.15 + u * dy + w * dx]);
      return [
        ...[0, 1, 2].map((x) => leg(x, 0, 0.2)),
        { box: [2.9, 2.9, 1.1], at: [1, -1.15, 0.62], round: 0.12, color: '#2a62c9' },
        { lathe: [[0, 0], [0.95, 0], [0.95, 0.36], [0.88, 0.42], [0, 0.42]], at: [1, -1.15, 1.12], color: '#eeebe3' },
        { prism: rotor([[-0.62, -0.09], [0.5, -0.09], [0.5, 0.09], [-0.62, 0.09]]), z: [1.5, 1.56], color: '#6a6a6a' },
        { prism: rotor([[-0.09, -0.5], [0.09, -0.5], [0.09, 0.5], [-0.09, 0.5]]), z: [1.5, 1.56], color: '#6a6a6a' },
        { prism: rotor([[0.58, -0.16], [0.86, 0], [0.58, 0.16]]), z: [1.5, 1.56], color: '#d22' },
      ];
    },
  },
} satisfies PartDef;

/** Resistance falls from about 1 MΩ in the dark to about 500 Ω in bright light (log scale). */
export const ldrOhms = (p: Params) => Math.round(1e6 ** (1 - +p.light) * 500 ** +p.light);

export const ldr = {
  type: 'ldr',
  name: 'Photoresistor (LDR)',
  group: 'Basic parts',
  box: [0, -2.2, 2, -0.2],
  symbol: "<path d='M0 0H1M3 0H4M1 -1.5L1.7 -0.7M1.8 -1.5L2.5 -0.7'/><rect x='1' y='-0.45' width='2' height='0.9'/>",
  pins: [
    { id: 'a', x: 0, y: 0, name: 'leg 1', does: 'either way round; less resistance in light' },
    { id: 'b', x: 2, y: 0, name: 'leg 2', does: 'either way round' },
  ],
  params: { light: { label: 'Light level', range: [0, 1, 0.01] } },
  defaults: { light: 0.5 },
  sim: (p) => [{ kind: 'resistor', pins: ['a', 'b'], params: { resistance: ldrOhms(p) } }],
  label: (p) => ohm(ldrOhms(p)),
  // Round ceramic disc with the zigzag light-sensitive track on top.
  art: {
    '2d': () => `
    <path d="M0 0 V-0.6 M2 0 V-0.6" stroke="#a8a8a8" stroke-width="0.12"/>
    <circle cx="1" cy="-1.2" r="0.95" fill="#d9c8a0" stroke="#9b8a62" stroke-width="0.05"/>
    <path d="M0.35 -1.6 H1.65 V-1.4 H0.35 V-1.2 H1.65 V-1 H0.35 V-0.8 H1.65" stroke="#b5331f" stroke-width="0.09" fill="none"/>`,
    // GL5528: 5 mm ceramic disc facing up, the orange zigzag track between two electrodes on its face.
    '3d': () => {
      const track: Vec[] = [];
      for (let k = 0; k < 7; k++) {
        const y = -0.54 + k * 0.18;
        const w = Math.min(0.6, Math.sqrt(0.75 ** 2 - y * y));
        track.push(...(k % 2 ? [w, -w] : [-w, w]).map((x): Vec => [1 + x, y, 1.74]));
      }
      const electrode = (s: number) => Array.from({ length: 13 }, (_, k): [number, number] => {
        const t = ((k / 12 - 0.5) * Math.PI) / 1.6;
        return [1 + s * 0.92 * Math.cos(t), 0.92 * Math.sin(t)];
      });
      return [
        leg(0, 0, 0.5, [0.35, 0, 1], [0.35, 0, 1.3]),
        leg(2, 0, 0.5, [1.65, 0, 1], [1.65, 0, 1.3]),
        { lathe: [[0, 0], [0.98, 0], [0.98, 0.64], [0.92, 0.72], [0, 0.72]], at: [1, 0, 1], color: '#efe9dc' },
        { prism: electrode(1), z: [1.69, 1.73], color: '#bdb6a6' },
        { prism: electrode(-1), z: [1.69, 1.73], color: '#bdb6a6' },
        { lead: track, r: 0.05, color: '#c4602c' },
      ];
    },
  },
} satisfies PartDef;

const [R25, BETA] = [10000, 3950];
/** NTC resistance at the part's temperature (B-parameter equation): 10 kΩ at 25 °C, less when warmer. */
export const ntcOhms = (p: Params) => R25 * Math.exp(BETA * (1 / (+p.temp + 273.15) - 1 / 298.15));

export const thermistor = {
  type: 'thermistor',
  name: 'Thermistor (NTC 10 kΩ)',
  group: 'Basic parts',
  box: [0.05, -2.4, 1.95, -0.7],
  symbol: "<path d='M0 0H1M3 0H4M0.9 1L1.4 1H3.2L3.2 -0.9'/><rect x='1' y='-0.45' width='2' height='0.9'/><text x='0.4' y='-0.8' font-size='0.7' stroke='none' fill='currentColor'>−t°</text>",
  pins: [
    { id: 'a', x: 0, y: 0, name: 'leg 1', does: 'either way round; less resistance when hot' },
    { id: 'b', x: 2, y: 0, name: 'leg 2', does: 'either way round' },
  ],
  params: { temp: { label: 'Temperature', range: [-20, 120, 1], unit: '°C', common: [0, 25, 37, 50, 80, 100] } },
  defaults: { temp: 25 },
  // The engine's thermistor also warms itself a little with its own current.
  sim: (p) => [{ kind: 'thermistor', pins: ['a', 'b'], params: { rNominal: R25, beta: BETA, tempC: p.temp } }],
  label: (p) => `${p.temp} °C, ${ohm(ntcOhms(p))}`,
  // Epoxy-dipped disc on two legs; it turns from dark green toward red as it gets warm.
  art: {
    '2d': (p) => {
      const hot = Math.min(1, Math.max(0, (+p.temp - 25) / 75));
      return `
    <path d="M0 0 V-0.4 L0.75 -0.9 M2 0 V-0.4 L1.25 -0.9" stroke="#a8a8a8" stroke-width="0.12" fill="none" stroke-linejoin="round"/>
    <ellipse cx="1" cy="-1.55" rx="0.9" ry="0.8" fill="rgb(${30 + 180 * hot},${70 - 30 * hot},${40 - 10 * hot})" stroke="#0006" stroke-width="0.05"/>
    <text x="1" y="-1.4" font-size="0.42" fill="#eee" text-anchor="middle" font-family="sans-serif">103</text>
    <path d="M0.45 -1.9 a0.7 0.6 0 0 1 0.5 -0.35" stroke="#fff" stroke-width="0.08" stroke-linecap="round" fill="none" opacity="0.4"/>`;
    },
    '3d': (p) => {
      const hot = Math.min(1, Math.max(0, (+p.temp - 25) / 75));
      return [
        leg(0, 0, 0.5, [0.75, 0, 1.1]),
        leg(2, 0, 0.5, [1.25, 0, 1.1]),
        { lathe: [[0, 0], [0.8, 0.05], [0.95, 0.25], [0.95, 0.55], [0.8, 0.75], [0, 0.8]], axis: 'y', at: [1, -0.4, 1.95], color: `rgb(${Math.round(30 + 180 * hot)},${Math.round(70 - 30 * hot)},${Math.round(40 - 10 * hot)})` },
        { decal: '103', size: [1, 0.5], at: [1, 0.42, 2], facing: 'front', color: '#eee' },
      ];
    },
  },
} satisfies PartDef;
