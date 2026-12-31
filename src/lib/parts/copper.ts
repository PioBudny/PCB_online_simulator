// The copper of small modules (sensors, displays, LED boards): their makers publish no layout, so the tracks are drawn by
// the autorouter (route.ts) from the pins to the legs of the parts on the board, once, when a module is first shown.
import { PAINT, circle, paintLayers, strokes, svgLayers, type Layer } from './pcb';
import { route, type Pad } from './route';
import type { Solid } from './types';

type Rect = [x: number, y: number, w: number, h: number];
/** A small soldered part: resistor, capacitor, LED, the current shunt "R100" or a three-legged transistor or
 *  regulator. `v`: it stands along y. `n`: what its legs are joined to (pin tags, 'gnd', 'vcc' or any other name;
 *  without it the supply and ground). Where they sit follows the usual modules only roughly. */
export type Smd = { k: 'R' | 'C' | 'LED' | 'S' | 'Q'; x: number; y: number; v?: boolean; n?: string[] };
export type Copper = {
  /** The board and the color of its solder mask. */
  area: Rect; color: string;
  /** Holes of the header; the names tell ground and supply. */
  pins: { x: number; y: number; tag?: string }[];
  /** Chips: tracks go to their legs. */
  chips?: Rect[];
  /** Bigger bodies (a display's glass, a joystick): tracks end under them. */
  bodies?: Rect[];
  smd?: Smd[];
  /** More pads with their nets; one whose net is nowhere else is joined to the nearest free leg. */
  pads?: Pad[];
  /** Tracks already laid ([x0, y0, x1, y1, width]), for boards of many equal parts: nothing is routed. */
  tracks?: number[][];
  /** The holes of the pins are seen (no header is drawn over them). */
  bare?: boolean;
  /** Where nothing goes: mounting holes. */
  keep?: Pad[];
  /** Tracks only here (a big board covered by its display). */
  within?: Rect;
  /** A ring instead of a rectangle: its middle and radii. */
  ring?: [x: number, y: number, inner: number, outer: number];
};

const WIDTH = 0.13, WIDE = 0.24, GAP = 0.07, VIA = 0.16, EDGE = 0.12;
const TIN = '#c9ccd0', GOLD = '#d8b45a', DRILL = '#0c0d10';
const GND = /^(gnd|vss|k|(in|out)?[−-])$/i, VCC = /^(vcc|vdd|vin|\+?5v|3v3|a|(in)?\+)$/i;
export const netOf = (tag = '') => (GND.test(tag) ? 'gnd' : VCC.test(tag) ? 'vcc' : undefined);

const hex = (c: string) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));
/** The mask over copper: a little lighter than over the bare board. */
const lighter = (c: string) => '#' + hex(c).map((v) => Math.round(v + (255 - v) * 0.13).toString(16).padStart(2, '0')).join('');

/** Legs along the two longer sides of a chip (outside its edge), or just inside the edge of a bigger body. */
function legsOf([x, y, w, h]: Rect, inside: boolean): Pad[] {
  const wide = w >= h, long = Math.max(w, h);
  const n = Math.max(2, Math.min(12, Math.round((long - 0.1) / 0.5))), gap = Math.min(long / n, inside ? 9 : 0.5);
  return Array.from({ length: n }, (_, k) => (k - (n - 1) / 2) * gap).flatMap((t) => [-1, 1].map((s): Pad => {
    const off = s * ((wide ? h : w) / 2 + (inside ? -0.3 : 0.08));
    return wide ? { x: x + w / 2 + t, y: y + h / 2 + off, w: 0.2, h: 0.36, hidden: inside } : { x: x + w / 2 + off, y: y + h / 2 + t, w: 0.36, h: 0.2, hidden: inside };
  }));
}

/** The pads of the board with their nets: every pin to the nearest free leg, the supply to every part, and a few
 *  tracks from each part to the next. */
export function netlist(c: Copper): Pad[] {
  const pins: Pad[] = c.pins.map((p, k) => ({ x: p.x, y: p.y, w: 0.66, h: 0.66, round: true, through: true, net: netOf(p.tag) ?? `p${k}` }));
  // A socket at the board's edge has no legs beyond it.
  const [x, y, w, h] = c.area, m = EDGE + 0.2;
  const parts = [...(c.chips ?? []).map((r) => legsOf(r, false)), ...(c.bodies ?? []).map((r) => legsOf(r, true))]
    .map((legs) => legs.filter((p) => p.x > x + m && p.x < x + w - m && p.y > y + m && p.y < y + h - m));
  const far = (a: Pad, b: Pad) => Math.hypot(a.x - b.x, a.y - b.y);
  const take = (from: Pad, legs: Pad[], net: string) => {
    const free = legs.filter((q) => !q.net);
    if (free.length) free.reduce((a, b) => (far(a, from) <= far(b, from) ? a : b)).net = net;
  };
  const legs = parts.flat(), more = c.pads ?? [];
  for (const p of more) if (p.net && !['gnd', 'vcc'].includes(p.net) && more.filter((q) => q.net === p.net).length < 2) take(p, legs, p.net);
  for (const p of pins) if (!['gnd', 'vcc'].includes(p.net!)) take(p, legs, p.net!);
  for (const net of ['vcc', 'gnd']) {
    const p = pins.find((q) => q.net === net);
    if (p) for (const part of parts) take(p, part, net);
  }
  for (let k = 0; k + 1 < parts.length; k++) for (let n = 0; n < 2; n++) {
    const free = parts[k].filter((q) => !q.net);
    if (!free.length || !parts[k + 1].some((q) => !q.net)) break;
    const to = parts[k + 1][0], from = free.reduce((a, b) => (far(a, to) <= far(b, to) ? a : b));
    from.net = `l${k}_${n}`;
    take(from, parts[k + 1], from.net);
  }
  return [...pins, ...legs, ...more, ...smdPads(c)];
}

/** Length and width of each kind (pitches: an 0603 is 1.6 × 0.8 mm). */
const SMD: Record<Smd['k'], [number, number, string]> = {
  R: [0.63, 0.32, '#1b1b1d'], C: [0.63, 0.32, '#b08a5c'], LED: [0.63, 0.32, '#dff5d8'], S: [2.4, 1.1, '#242427'], Q: [1.15, 0.55, '#1b1b1d'],
};
/** Each leg of a part: its middle, along and across the part. */
const smdLegs = ({ k }: Smd): [number, number, number, number][] => {
  const [l, w] = SMD[k];
  if (k === 'Q') return [[-0.37, 0.4, 0.2, 0.28], [0.37, 0.4, 0.2, 0.28], [0, -0.4, 0.2, 0.28]];
  const end = k === 'S' ? 0.45 : 0.18;
  return [-1, 1].map((s) => [s * (l / 2 - end / 2 + 0.05), 0, end, w]);
};
/** A rectangle given along and across the part, as one on the board. */
const placed = (p: Smd, [a, b, l, w]: [number, number, number, number]): Rect => (p.v ? [p.x + b - w / 2, p.y + a - l / 2, w, l] : [p.x + a - l / 2, p.y + b - w / 2, l, w]);
function smdPads(c: Copper): Pad[] {
  const net = (tag: string) => netOf(tag) ?? (c.pins.some((p) => p.tag === tag) ? `p${c.pins.findIndex((p) => p.tag === tag)}` : tag);
  return (c.smd ?? []).flatMap((p) => smdLegs(p).map((leg, i): Pad => {
    const [x, y, w, h] = placed(p, leg);
    return { x: x + w / 2, y: y + h / 2, w, h, net: net((p.n ?? ['vcc', 'gnd'])[i] ?? 'gnd') };
  }));
}
/** The parts over their pads: the body, and the tin ends of the two-legged ones. */
function smdShapes(c: Copper): { r: Rect; color: string; tall: number }[] {
  return (c.smd ?? []).flatMap((p) => {
    const [l, w, color] = SMD[p.k], tall = p.k === 'S' ? 0.25 : 0.2;
    const body = { r: placed(p, [0, 0, l, w]), color, tall };
    const ends = p.k === 'Q' ? smdLegs(p).map((leg) => ({ r: placed(p, leg), color: TIN, tall: 0.07 }))
      : [-1, 1].map((s) => ({ r: placed(p, [s * (l / 2 - 0.07), 0, 0.14, w + 0.02]), color: TIN, tall: tall + 0.01 }));
    return [body, ...ends];
  });
}
const shunts = (c: Copper) => (c.smd ?? []).filter((p) => p.k === 'S');

type Drawn = { id: string; layers: Layer[]; failed: string[]; svg?: string };
const drawn = new WeakMap<Copper, Drawn>();
let count = 0;
/** Makes each board's description once (the drawings ask for it at every frame, and its copper is kept with it). */
export function once<K>(make: (key: K) => Copper): (key: K) => Copper {
  const made = new Map<K, Copper>();
  return (key) => made.get(key) ?? (made.set(key, make(key)), made.get(key)!);
}
/** The board's copper, bottom layer first (over the board in its own color). */
export function copperOf(c: Copper): Drawn {
  let d = drawn.get(c);
  if (d) return d;
  const [x, y, w, h] = c.area, pads = netlist(c), copper = lighter(c.color);
  const [ax, ay, aw, ah] = c.within ?? c.area, m = EDGE + WIDTH;
  const { tracks, vias, failed } = c.tracks ? { tracks: c.tracks, vias: [], failed: [] } : route({
    area: [ax + m, ay + m, ax + aw - m, ay + ah - m], pads: [...pads, ...(c.keep ?? [])], poured: ['gnd'],
    width: WIDTH, wideWidth: WIDE, wide: ['vcc'], gap: GAP, step: 0.1, via: VIA, back: 1.6,
    ...(c.ring && { ring: [c.ring[0], c.ring[1], c.ring[2] + m, c.ring[3] - m] as [number, number, number, number] }),
  });
  const path = (p: Pad, grow = 0) => (p.round ? circle(p.x, p.y, p.w / 2 + grow)
    : `M${(p.x - p.w / 2 - grow).toFixed(3)} ${(p.y - p.h / 2 - grow).toFixed(3)}h${(p.w + 2 * grow).toFixed(3)}v${(p.h + 2 * grow).toFixed(3)}h${(-p.w - 2 * grow).toFixed(3)}Z`);
  const all = (list: Pad[], grow = 0) => list.map((p) => path(p, grow)).join('');
  const pour = c.ring ? circle(c.ring[0], c.ring[1], c.ring[3] - EDGE) + circle(c.ring[0], c.ring[1], c.ring[2] + EDGE)
    : path({ x: x + w / 2, y: y + h / 2, w: w - 2 * EDGE, h: h - 2 * EDGE });
  const holes = [...(c.bare ? pads.filter((p) => p.through && !c.pads?.includes(p)) : []), ...(c.pads ?? []).filter((p) => p.through)];
  const at = (r: number) => vias.map(([a, b]) => circle(a, b, r)).join('');
  const layers: Layer[] = [
    { d: pour, fill: copper, evenodd: true },
    ...strokes(tracks, c.color, GAP),
    { d: at(VIA + GAP) + all(pads.filter((p) => p.net !== 'gnd'), GAP) + all(c.keep ?? [], GAP), fill: c.color },
    ...strokes(tracks, copper),
    { d: at(VIA), fill: copper }, { d: at(0.07), fill: DRILL },
    { d: all(pads.filter((p) => !p.through && !p.hidden)), fill: TIN },
    { d: all(holes) + all(c.keep ?? []), fill: GOLD }, { d: all(holes, -0.16) + all(c.keep ?? [], -0.16), fill: DRILL },
  ].filter((l) => l.d);
  d = { id: `copper${count++}`, layers, failed };
  drawn.set(c, d);
  PAINT.set(d.id, (g) => {
    g.fillStyle = c.color;
    if (!c.ring) g.fillRect(...c.area);
    paintLayers(g, layers);
  });
  return d;
}

/** The copper as SVG, to be drawn over the board's rectangle. */
export function copper2d(c: Copper): string {
  const d = copperOf(c);
  return (d.svg ??= `<g class="copper">${svgLayers(d.layers)}</g>` +
    smdShapes(c).map(({ r: [x, y, w, h], color }) => `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" rx="0.03" fill="${color}"/>`).join('') +
    shunts(c).map((p) => `<text x="${p.x}" y="${p.y + 0.18}" font-size="0.52" fill="#f2f2ee" text-anchor="middle" font-family="Arial, sans-serif">R100</text>`).join(''));
}
/** The soldered parts standing on a board whose top is at height `top`. */
export const smd3d = (c: Copper, top: number): Solid[] => [
  ...smdShapes(c).map(({ r: [x, y, w, h], color, tall }): Solid => ({ box: [w, h, tall], at: [x + w / 2, y + h / 2, top + tall / 2], color })),
  ...shunts(c).map((p): Solid => ({ decal: 'R100', size: [1.3, 0.55], at: [p.x, p.y, top + 0.27], color: '#f2f2ee' })),
];
/** The board lying from height `z0` to `z1`, its top with the copper. */
export const copper3d = (c: Copper, z0: number, z1: number): Solid => {
  const [x, y, w, h] = c.area;
  return { box: [w, h, z1 - z0], at: [x + w / 2, y + h / 2, (z0 + z1) / 2], color: c.color, paint: copperOf(c).id };
};
/** The copper alone on a face at height `z`: a ring, or (`front`) a standing board seen from the front, whose area is
 *  given as if it lay with its lower edge toward you, its middle at the depth `area` has. */
export const copperFace = (c: Copper, z: number, front = false): Solid => {
  const [x, y, w, h] = c.area;
  return { decal: '', paint: copperOf(c).id, size: [w, h], at: [x + w / 2, y + h / 2, z], color: '#fff', ...(front && { facing: 'front' as const }) };
};
