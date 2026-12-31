// Small circuit boards with a pin header, as sensors and drivers are sold: one drawing for all of them, given by where
// their pins and chips are. Units are pitches (2.54 mm).
import { copper2d, copper3d, once, smd3d, type Smd } from './copper';
import { slab } from './display';
import { leg, type PartDef, type Solid } from './types';

type Rect = [x: number, y: number, w: number, h: number];
export type Board = {
  pins: PartDef['pins'];
  /** The board; its color; its name and where it is printed. */
  area: Rect; color: string; title: string; at: [number, number]; size?: number;
  /** Chips and other boxes on it: corner, size, color and height. */
  chips: [x: number, y: number, w: number, h: number, color: string, tall?: number][];
  /** Bigger things on it that are drawn elsewhere: tracks end under them. */
  bodies?: Rect[];
  /** Resistors, capacitors and the like (see copper.ts). */
  smd?: Smd[];
  ink?: string;
};
/** Its copper: tracks from the pins to the chips; those as big as a display have no legs to be seen. */
const copper = once((b: Board) => {
  const boxes = b.chips.map(([x, y, w, h]): Rect => [x, y, w, h]), big = ([, , w, h]: Rect) => Math.max(w, h) > 5;
  return { area: b.area, color: b.color, smd: b.smd, pins: b.pins.map(({ x, y, tag }) => ({ x, y, tag })), chips: boxes.filter((r) => !big(r)), bodies: [...boxes.filter(big), ...(b.bodies ?? [])] };
});
const GOLD = '#d8b45a', INK = '#f2f2ee', BLACK = '#141416';
/** Bottom and top of a board that stands on its header. */
export const BOARD_Z = 1.05, BOARD_TOP = BOARD_Z + 0.63;
const n2 = (x: number) => +x.toFixed(2);
export const text = (x: number, y: number, size: number, s: string, color = INK) =>
  `<text x="${n2(x)}" y="${n2(y)}" font-size="${size}" fill="${color}" text-anchor="middle" font-family="Arial, sans-serif">${s}</text>`;
/** Pin names are printed on the side of the board's middle. */
const inward = (b: Board, y: number) => (y > b.area[1] + b.area[3] / 2 ? -1 : 1);

export const board2d = (b: Board) => {
  const [x, y, w, h] = b.area;
  return `<rect x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" rx="0.15" fill="${b.color}" stroke="#0007" stroke-width="0.05"/>${copper2d(copper(b))}
    ${b.chips.map(([cx, cy, cw, ch, color]) => `<rect x="${n2(cx)}" y="${n2(cy)}" width="${n2(cw)}" height="${n2(ch)}" rx="0.08" fill="${color}" stroke="#0006" stroke-width="0.04"/>`).join('')}
    ${b.pins.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="0.33" fill="${GOLD}"/>` + text(p.x, p.y + (inward(b, p.y) > 0 ? 0.75 : -0.45), 0.4, p.tag ?? '', b.ink)).join('')}` + text(b.at[0], b.at[1] + 0.2, b.size ?? 0.55, b.title, b.ink);
};
/** `head`: with a black strip under the pins. */
export const board3d = (b: Board): Solid[] => {
  const rows = [...new Set(b.pins.map((p) => p.y))];
  return [
    ...b.pins.map((p) => leg(p.x, p.y, 1.75)),
    ...rows.map((y): Solid => {
      const xs = b.pins.filter((p) => p.y === y).map((p) => p.x), [a, z] = [Math.min(...xs), Math.max(...xs)];
      return { box: [z - a + 1, 0.98, 1], at: [(a + z) / 2, y, 0.55], color: BLACK };
    }),
    copper3d(copper(b), BOARD_Z, BOARD_TOP),
    ...smd3d(copper(b), BOARD_TOP),
    ...b.chips.map(([x, y, w, h, color, tall = 0.4]) => slab([x, y, w, h], BOARD_TOP, BOARD_TOP + tall, color, 0.04)),
    ...b.pins.flatMap((p): Solid[] => [
      { cyl: [0.32, 0.04], at: [p.x, p.y, BOARD_TOP + 0.01], color: GOLD },
      { decal: p.tag ?? '', size: [0.9, 0.42], at: [p.x, p.y + inward(b, p.y) * 0.62, BOARD_TOP + 0.01], color: b.ink ?? INK },
    ]),
    { decal: b.title, size: [Math.min(b.area[2] - 0.4, b.title.length * 0.42), 0.6], at: [b.at[0], b.at[1], BOARD_TOP + 0.01], color: b.ink ?? INK },
  ];
};
/** The box of a part that is just its board. */
export const boxOf = (b: Board): [number, number, number, number] => [b.area[0], b.area[1], b.area[0] + b.area[2], b.area[1] + b.area[3]];
