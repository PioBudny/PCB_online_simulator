// Bodies and symbols of imported parts, made from a few presets: where the legs are, the 2D drawing, the 3D model,
// the area it covers (collisions) and the schematic symbol. Sizes are in grid pitches (2.54 mm).
import { leg, METAL, type Art, type Art3d, type Box, type Solid, type Vec } from '../parts/types';
import { chipIcon, dipArt } from '../parts/dip';
import { to92 } from '../parts/semis';
import { PART } from '../parts';
import { symbolOf, type Sym, type SymPin } from '../schematic/symbols';

export const BODY_PRESETS = ['axial', 'radial', 'to92', 'to220', 'dip', 'sip', 'box'] as const;
export type BodyPreset = (typeof BODY_PRESETS)[number];

/** How the body looks: colors as #rgb / #rrggbb, sizes in pitches. Which ones apply depends on the preset. */
export type BodyLook = {
  preset: BodyPreset;
  color?: string;
  /** Printed on the body (default: the part's label). */
  text?: string;
  ink?: string;
  /** axial: distance between the legs (3–10, default 4), body length and diameter. */
  span?: number;
  length?: number;
  diameter?: number;
  /** radial, sip, box: height of the body (above the board in 3D; radial and sip also in 2D). */
  height?: number;
  /** axial: the pin whose end gets a band (a diode's cathode). */
  band?: string;
  /** box: the area of the body [x0, y0, x1, y1] (default: around the pins). */
  box?: Box;
};

/** Number of pins a preset needs (dip: even, 4–40; sip and box: 1–40), or null when it is wrong. */
export function pinCountError(preset: BodyPreset, n: number): string | null {
  const need: Partial<Record<BodyPreset, number>> = { axial: 2, radial: 2, to92: 3, to220: 3 };
  if (need[preset] !== undefined && n !== need[preset]) return `A ${preset} body has ${need[preset]} pins, the part has ${n}.`;
  if (preset === 'dip' && (n < 4 || n > 40 || n % 2)) return 'A DIP body has an even number of pins, 4 to 40.';
  if ((preset === 'sip' || preset === 'box') && (n < 1 || n > 40)) return `A ${preset} body has 1 to 40 pins.`;
  return null;
}

/** Where the preset puts the legs, in the order of the part's pins (box: none, the file gives them). */
export function presetPins(look: BodyLook, n: number): [number, number][] | null {
  switch (look.preset) {
    case 'axial':
      return [[0, 0], [look.span ?? 4, 0]];
    case 'radial':
      return [[0, 0], [1, 0]];
    case 'dip':
      return Array.from({ length: n }, (_, k) => (k < n / 2 ? [k, 0] : [n - 1 - k, -3]));
    case 'box':
      return null;
    default:
      return Array.from({ length: n }, (_, k) => [k, 0]);
  }
}

const LEAD = 'stroke="#a8a8a8" stroke-width="0.12" fill="none" stroke-linecap="round" stroke-linejoin="round"';
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const darker = (hex: string) => {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return '#' + (full.match(/../g) ?? ['00', '00', '00']).map((x) => Math.round(parseInt(x, 16) * 0.6).toString(16).padStart(2, '0')).join('');
};
/** Text that fits a width: the font size from its length. */
const fit = (text: string, width: number, max: number) => Math.max(0.2, Math.min(max, (1.7 * width) / Math.max(1, text.length)));
const text2d = (s: string, x: number, y: number, width: number, max: number, ink: string) =>
  s ? `<text x="${x}" y="${y + fit(s, width, max) * 0.35}" font-size="${+fit(s, width, max).toFixed(3)}" fill="${ink}" text-anchor="middle" font-family="sans-serif" font-weight="bold">${esc(s)}</text>` : '';

export type Body = { box: Box; art: { '2d': Art; '3d': Art3d } };

/** The 2D drawing, 3D model and area of a body; `pins` are the part's pin positions and ids. */
export function makeBody(look: BodyLook, pins: { id: string; x: number; y: number }[], label: string): Body {
  const text = (look.text ?? label).slice(0, 24);
  const ink = look.ink ?? '#e8e8e8';
  switch (look.preset) {
    case 'axial': {
      const span = look.span ?? 4;
      const len = Math.min(look.length ?? Math.min(2.6, span - 1.4), span - 0.6);
      const d = look.diameter ?? 0.7;
      const color = look.color ?? '#2b2b2b';
      const [x0, x1] = [(span - len) / 2, (span + len) / 2];
      const bandAt = look.band === undefined ? null : pins.findIndex((p) => p.id === look.band) === 0 ? x0 + len * 0.12 : x1 - len * 0.12;
      const h = d / 2 + 0.05;
      return {
        box: [x0, -d / 2, x1, d / 2],
        art: {
          '2d': () => `<line x1="0" y1="0" x2="${span}" y2="0" ${LEAD}/>
            <rect x="${x0}" y="${-d / 2}" width="${len}" height="${d}" rx="${d * 0.3}" fill="${color}" stroke="${darker(color)}" stroke-width="0.04"/>
            ${bandAt === null ? '' : `<rect x="${bandAt - 0.1}" y="${-d / 2}" width="0.2" height="${d}" fill="#d8d8d8"/>`}
            <path d="M${x0 + 0.15} ${-d / 4} H${x1 - 0.15}" stroke="#fff" stroke-width="0.06" stroke-linecap="round" opacity="0.25"/>
            ${text2d(text, span / 2, 0, len * 0.7, d * 0.6, ink)}`,
          '3d': () => [
            leg(0, 0, h, [span, 0, h], [span, 0, -0.3]),
            { cyl: [d / 2, len], axis: 'x', at: [span / 2, 0, h], color },
            ...(bandAt === null ? [] : [{ cyl: [d / 2 + 0.01, 0.2], axis: 'x', at: [bandAt, 0, h], color: '#d8d8d8' } satisfies Solid]),
            ...(text ? [{ decal: text, size: [len * 0.7, d * 0.55], at: [span / 2, 0, h + d / 2 + 0.01], color: ink } satisfies Solid] : []),
          ],
        },
      };
    }
    case 'radial': {
      const d = look.diameter ?? 1.6;
      const hgt = look.height ?? 2.4;
      const color = look.color ?? '#1f4fa8';
      const [x0, y0] = [0.5 - d / 2, -0.9 - hgt];
      return {
        box: [x0, y0, x0 + d, -0.9],
        art: {
          '2d': () => `<path d="M0 0 V-0.9 M1 0 V-0.9" ${LEAD}/>
            <rect x="${x0}" y="${y0}" width="${d}" height="${hgt}" rx="${Math.min(0.3, d / 4)}" fill="${color}" stroke="${darker(color)}" stroke-width="0.05"/>
            <path d="M${x0 + 0.18} ${y0 + 0.2} V${-1.1}" stroke="#fff" stroke-width="0.08" stroke-linecap="round" opacity="0.3"/>
            ${text2d(text, 0.5, y0 + hgt / 2, d * 0.8, 0.5, ink)}`,
          '3d': () => [
            leg(0, 0, 0.3),
            leg(1, 0, 0.3),
            { cyl: [d / 2, hgt], at: [0.5, 0, 0.3 + hgt / 2], color },
            ...(text ? [{ decal: text, size: [d * 0.75, d * 0.35], at: [0.5, 0, 0.3 + hgt + 0.01], color: ink } satisfies Solid] : []),
          ],
        },
      };
    }
    case 'to92':
      return { box: [-0.1, -2.25, 2.1, -0.55], art: to92(esc(text.slice(0, 8))) };
    case 'to220': {
      const color = look.color ?? '#1d1d1d';
      return {
        box: [-1, -6.3, 3, -0.8],
        art: {
          '2d': () => `<path d="M0 0 V-0.8 M1 0 V-0.8 M2 0 V-0.8" ${LEAD}/>
            <rect x="-1" y="-6.3" width="4" height="2.4" rx="0.1" fill="${METAL}" stroke="#8a8d92" stroke-width="0.05"/>
            <circle cx="1" cy="-5.3" r="0.6" fill="#555" stroke="#8a8d92" stroke-width="0.05"/>
            <rect x="-1" y="-4.2" width="4" height="3.4" rx="0.08" fill="${color}" stroke="#000" stroke-width="0.05"/>
            ${text2d(text, 1, -2.5, 3.4, 0.6, ink)}`,
          '3d': () => [
            ...[0, 1, 2].map((x) => leg(x, 0, 0.7)),
            { box: [4, 0.5, 6], at: [1, -0.6, 3.6], color: METAL },
            { cyl: [0.6, 0.52], axis: 'y', at: [1, -0.6, 5.3], color: '#333' },
            { box: [4, 1.75, 3.5], at: [1, 0, 2.45], color },
            ...(text ? [{ decal: text, size: [3.4, 1.2], at: [1, 0.885, 2.6], facing: 'front', color: ink } satisfies Solid] : []),
          ],
        },
      };
    }
    case 'dip': {
      const n = pins.length;
      return { box: [-0.6, -3.05, n / 2 - 0.4, 0.05], art: dipArt(n, esc(text.slice(0, 12))) };
    }
    case 'sip': {
      const n = pins.length;
      const hgt = look.height ?? 1.6;
      const color = look.color ?? '#2a3d66';
      const [x0, x1, y0] = [-0.45, n - 0.55, -0.5 - hgt];
      return {
        box: [x0, y0, x1, -0.5],
        art: {
          '2d': () => `<path d="${pins.map((p) => `M${p.x} 0V-0.5`).join('')}" ${LEAD}/>
            <rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${hgt}" rx="0.12" fill="${color}" stroke="${darker(color)}" stroke-width="0.05"/>
            <circle cx="0" cy="${y0 + 0.3}" r="0.12" fill="#fff" opacity="0.7"/>
            ${text2d(text, (x0 + x1) / 2, y0 + hgt / 2, (x1 - x0) * 0.8, 0.55, ink)}`,
          '3d': () => [
            ...pins.map((p) => leg(p.x, 0, 0.4)),
            { box: [x1 - x0, 0.5, hgt], at: [(x0 + x1) / 2, 0, 0.4 + hgt / 2], color, round: 0.05 },
            { cyl: [0.12, 0.02], axis: 'y', at: [0, 0.26, 0.4 + hgt - 0.3], color: '#fff' },
            ...(text ? [{ decal: text, size: [(x1 - x0) * 0.8, hgt * 0.5], at: [(x0 + x1) / 2, 0.26, 0.4 + hgt / 2], facing: 'front', color: ink } satisfies Solid] : []),
          ],
        },
      };
    }
    case 'box': {
      const xs = pins.map((p) => p.x);
      const ys = pins.map((p) => p.y);
      const [x0, y0, x1, y1] = look.box ?? [Math.min(...xs) - 0.45, Math.min(...ys) - 0.45, Math.max(...xs) + 0.45, Math.max(...ys) + 0.45];
      const hgt = look.height ?? 1;
      const color = look.color ?? '#2f6b3a';
      const first = pins[0];
      return {
        box: [x0, y0, x1, y1],
        art: {
          '2d': () => `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" rx="0.12" fill="${color}" stroke="${darker(color)}" stroke-width="0.05"/>
            <circle cx="${first.x}" cy="${first.y}" r="0.15" fill="#fff" opacity="0.6"/>
            ${text2d(text, (x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) * 0.8, Math.min(0.8, (y1 - y0) * 0.5), ink)}`,
          '3d': () => [
            ...pins.map((p) => leg(p.x, p.y, 0.3)),
            { box: [x1 - x0, y1 - y0, hgt], at: [(x0 + x1) / 2, (y0 + y1) / 2, 0.3 + hgt / 2], color, round: 0.05 },
            { cyl: [0.12, 0.02], at: [first.x, first.y, 0.3 + hgt + 0.01], color: '#fff' } satisfies Solid,
            ...(text ? [{ decal: text, size: [(x1 - x0) * 0.8, Math.min(1, (y1 - y0) * 0.4)], at: [(x0 + x1) / 2, (y0 + y1) / 2, 0.3 + hgt + 0.01] as Vec, color: ink } satisfies Solid] : []),
          ],
        },
      };
    }
  }
}

// Schematic symbols. A preset symbol takes the part's pins in the order of its roles.
export const SYMBOL_PRESETS = ['resistor', 'capacitor', 'inductor', 'diode', 'zener', 'schottky', 'led', 'npn', 'pnp', 'nmos', 'pmos', 'box'] as const;
export type SymbolPreset = (typeof SYMBOL_PRESETS)[number];
/** The roles of each symbol's pins, in order (box: every pin). */
export const SYMBOL_ROLES: Record<Exclude<SymbolPreset, 'box'>, string[]> = {
  resistor: ['a', 'b'], capacitor: ['a', 'b'], inductor: ['a', 'b'], diode: ['a', 'k'], zener: ['a', 'k'], schottky: ['a', 'k'], led: ['a', 'k'],
  npn: ['c', 'b', 'e'], pnp: ['c', 'b', 'e'], nmos: ['d', 'g', 's'], pmos: ['d', 'g', 's'],
};
/** The built-in part whose symbol a preset uses. */
const BUILT_IN: Partial<Record<SymbolPreset, string>> = {
  resistor: 'resistor', capacitor: 'capacitor', diode: 'diode', zener: 'zener', schottky: 'schottky', led: 'led', npn: 'transistor', pnp: 'pnp', nmos: 'mosfet', pmos: 'mosfet',
};
const INDUCTOR = "<path d='M0 0H0.8A0.4 0.4 0 0 1 1.6 0A0.4 0.4 0 0 1 2.4 0A0.4 0.4 0 0 1 3.2 0H4'/>";
const MOS_ARROW = "<path class='fill' d='M1.35 0L1.7 -0.18L1.7 0.18Z'/>";
const PMOS_ARROW = "<path class='fill' d='M1.95 0L1.6 -0.18L1.6 0.18Z'/>";

/** The components-panel icon of a symbol preset (box -0.2..4.2 × -1.5..1.5). */
export function presetIcon(preset: SymbolPreset, label: string): string {
  if (preset === 'inductor') return INDUCTOR;
  const own = BUILT_IN[preset];
  if (!own || !PART[own]) return chipIcon(esc(label.slice(0, 6) || 'IC'));
  return preset === 'pmos' ? PART[own].symbol.replace('M2.0 -0.2L1.8 0L2.0 0.2', 'M1.8 -0.2L2.0 0L1.8 0.2') : PART[own].symbol;
}

/** A preset symbol on the part's pins: `roles` = the part's pin ids in the order of the preset's roles. */
export function presetSymbol(preset: SymbolPreset, roles: string[], allPins: string[]): Sym {
  if (preset === 'box') return boxSymbol(allPins.length ? allPins : roles);
  if (preset === 'inductor') return { pins: { [roles[0]]: [0, 0, -1, 0], [roles[1]]: [4, 0, 1, 0] }, body: [0.8, -0.5, 3.2, 0.1], svg: () => INDUCTOR };
  const base = symbolOf(BUILT_IN[preset]!);
  const names = SYMBOL_ROLES[preset];
  const pins: Record<string, SymPin> = {};
  names.forEach((role, k) => (pins[roles[k]] = base.pins[role]));
  const svg = (p: Record<string, string | number>) => (preset === 'pmos' ? base.svg(p).replace(MOS_ARROW, PMOS_ARROW) : base.svg(p));
  return { pins, body: base.body, svg };
}

/** A box with the pins on its left and right sides (counted down the left, up the right), their ids inside. */
function boxSymbol(pins: string[]): Sym {
  const half = Math.ceil(pins.length / 2);
  const out: Record<string, SymPin> = {};
  pins.forEach((id, i) => (out[id] = i < half ? [0, i * 2, -1, 0] : [4, (pins.length - 1 - i) * 2, 1, 0]));
  const h = Math.max(0, half - 1) * 2;
  const leads = Object.values(out).map(([x, y]) => `M${x} ${y}H${x ? 3.2 : 0.8}`).join('');
  const names = pins.map((id) => {
    const [x, y] = out[id];
    return `<text x='${x ? 3.05 : 0.95}' y='${y + 0.15}' text-anchor='${x ? 'end' : 'start'}' style='font-size:0.4px'>${esc(id)}</text>`;
  });
  // The schematic writes the part's label beside it.
  return { pins: out, body: [0.8, -0.8, 3.2, h + 0.8], svg: () => `<rect x='0.8' y='-0.8' width='2.4' height='${h + 1.6}' rx='0.2'/><path d='${leads}'/>${names.join('')}` };
}

/** A symbol drawn by the part file (sanitized SVG) with its own pin ends and body. */
export const ownSymbol = (svg: string, pins: Record<string, SymPin>, body: Box): Sym => ({ pins, body, svg: () => svg.replace(/ font-size="([\d.]+)"/g, " style='font-size:$1px'") });

