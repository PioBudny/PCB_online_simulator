// Modules that lie on the desk with a column of sockets at their left side (keypad, motors, LED strips): their pins, and
// drawings shared by them. Units are pitches (2.54 mm); lengths of the real things are given in mm.
import { LOW, PIN_TOP, column2d, column3d, slab } from './display';
import type { PartDef, Solid } from './types';

export const MM = 1 / 2.54;
/** The desk, below the board's top. */
export const DESK = -3.3;
export const n2 = (x: number) => +x.toFixed(2);
type Pins = PartDef['pins'];
type Rect = [x: number, y: number, w: number, h: number];

/** A column of sockets at x = 0 from row `y` down: [id, name, what it does, wire color]. */
export const socketColumn = (y: number, list: [id: string, name: string, does: string, color: string][]): Pins =>
  list.map(([id, name, does, color], k) => ({ id, x: 0, y: y + k, name, tag: name, does, terminal: { at: [0, y + k, PIN_TOP], color, up: true } }));

/** Cables from the sockets to the point (x, y) of the thing, side by side. */
export const cables2d = (pins: Pins, x: number, y: number, colors: string[], gap = 0.3) =>
  pins.map((p, k) => {
    const to = n2(y + (k - (pins.length - 1) / 2) * gap);
    return `<path d="M0.3 ${p.y}C${n2(x * 0.6)} ${p.y} ${n2(x * 0.4)} ${to} ${n2(x)} ${to}" fill="none" stroke="${colors[k % colors.length]}" stroke-width="0.24"/>`;
  }).join('') + column2d(pins);
export const cables3d = (pins: Pins, x: number, y: number, z: number, colors: string[], gap = 0.32): Solid[] => [
  ...pins.map((p, k): Solid => {
    const to = y + (k - (pins.length - 1) / 2) * gap;
    return { lead: [[0, p.y, LOW - 0.6], [x * 0.5, (p.y + to) / 2, DESK + 0.25], [x, to, z]], r: 0.13, color: colors[k % colors.length] };
  }),
  ...column3d(pins),
];

/** A pointer on a shaft at (x, y): `angle` in degrees, 0 to the right, counterclockwise; `r` its length. */
export function pointer(x: number, y: number, r: number, angle: number): [number, number][] {
  const a = (angle * Math.PI) / 180, w = r * 0.13;
  return ([[-0.25, -1.6], [1, -0.6], [1, 0.6], [-0.25, 1.6]] as const).map(([u, v]) => [x + u * r * Math.cos(a) + v * w * Math.sin(a), y - u * r * Math.sin(a) + v * w * Math.cos(a)]);
}
export const outline = (pts: [number, number][]) => pts.map(([x, y], k) => `${k ? 'L' : 'M'}${n2(x)} ${n2(y)}`).join('') + 'Z';
export const rect2d = ([x, y, w, h]: Rect, fill: string, rx = 0.15, more = '') =>
  `<rect x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" rx="${rx}" fill="${fill}" stroke="#0007" stroke-width="0.05" ${more}/>`;
export { slab };
