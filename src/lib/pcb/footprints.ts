// Footprints: the copper pads a part stands on, and the shape it has on the board. Every part has its through-hole one,
// made from its own legs; common kinds also come as surface-mount parts (chip sizes, SOT-23, SOIC, DPAK, SOT-223, SMA…).
// The pad sizes follow KiCad's footprint library (IPC-7351, nominal). Units: pitches, from the part's origin.
import { PART } from '../parts';
import type { Box, PartDef, Params, Solid, View } from '../parts/types';
import type { PartInst } from '../circuit';
import { LIKE } from '../parts/discretes';
import { fill, rgbMix, shine, unlit } from '../parts/light';
import { printed } from '../parts/passive';
import { MM, type PadEdit } from './types';
import { solidBounds, topView } from './topview';
import type { PartFile } from '../partfile/format';
import { footprintFile, padsFor, plainBody } from './ownfp';

/** A pad: `shape` with the size `w` × `h` (unturned); `drill` = hole of a through-hole pad (on every layer); without
 *  one the pad is on the part's own side only. `slot`: a thermal tab. */
export type Pad = { pin: string; x: number; y: number; w: number; h: number; shape: 'round' | 'rect' | 'oval'; drill?: number; /** a hole longer than wide: by how much, along the longer side of the pad (`tall`: along its height) */ slot?: number; tall?: boolean; join?: PadEdit['join']; turn?: number;
  /** on the other side of the board than the part (edge connectors) */ far?: true };
/** `named`: it is called by its name and drawn from above though its legs go through holes. */
export type Footprint = { id: string; name: string; smd: boolean; named?: true; kicad?: string; numbers?: string[]; pads: Pad[]; box: Box; solids?: (p: Params, v: View) => Solid[] };

const IDLE: View = { i: [], v: {}, failed: false };
const kin = (type: string) => LIKE[type] ?? type;
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const smd = (pin: string, x: number, y: number, w: number, h: number): Pad => ({ pin, x: r4(x * MM), y: r4(y * MM), w: r4(w * MM), h: r4(h * MM), shape: 'rect' });

// ---- through-hole pads ----

/** Hole and pad (mm) by what kind of leg goes in: thin legs, chips, headers, power parts… */
function holeOf(def: PartDef): [drill: number, pad: number] {
  const t = def.type;
  if (t === 'hole') return [3.2, 6];
  if (t === 'testpoint') return [1, 2];
  if (/^screw/.test(t)) return [1.3, 2.6];
  if (/^(header|jumper)/.test(t)) return [1, 1.7];
  if (/^(relay|transformer|varistor|motor|supercap|solar)$/.test(t)) return [1.3, 2.4];
  if (/^(button|button2|switch|potentiometer|encoder|seg7)$/.test(t)) return [1, 1.8];
  if (/^(diode3a|zener5w|tvs)$/.test(t)) return [1.3, 2.4];
  if (/220|126|^(l7805|lm317|lm337|reg1117|reg79|igbt|lm2596)$/.test(t)) return [1.1, 1.8];
  // Modules and boards stand on pin headers.
  if (/^(Microcontrollers|FPGA|Sensors|Outputs)$/.test(def.group) && !/TO-92/.test(String(def.packages))) return [1, 1.7];
  return [0.8, 1.6];
}

function through(def: PartDef): Footprint {
  const legs = def.pins.filter((p) => !p.terminal);
  const [drill, pad] = holeOf(def);
  // Neighbours keep at least 0.6 mm of space between their pads.
  let near = Infinity;
  legs.forEach((a, i) => legs.slice(0, i).forEach((b) => (near = Math.min(near, Math.hypot(a.x - b.x, a.y - b.y)))));
  const d = Math.min(pad, near * 2.54 - 0.6) * MM;
  return {
    id: '', name: 'Through-hole', smd: false, box: [0, 0, 0, 0],
    pads: legs.map((p, k) => ({ pin: p.id, x: p.x, y: p.y, w: r4(d), h: r4(d), shape: k === 0 && legs.length > 2 ? 'rect' : 'round', drill: r4(drill * MM) })),
  };
}

// ---- surface-mount bodies ----

const TIN = '#c9ccd1', EPOXY = '#1d1e21', CERAMIC = '#b8936a';
const box = (x: number, y: number, z: number, w: number, d: number, h: number, color: string, more: object = {}): Solid => ({ box: [w * MM, d * MM, h * MM], at: [x * MM, y * MM, (z + h / 2) * MM], color, ...more }) as Solid;
const label = (text: string, w: number, h: number, z: number, color = '#e8e8e8', y = 0): Solid => ({ decal: text, size: [w * MM, h * MM], at: [0, y * MM, (z + 0.02) * MM], color });

/** A two-pad chip (resistor, capacitor, LED…): length, width and height, the width of its end caps. */
function chip(id: string, [l, w, h]: number[], pad: { x: number; w: number; h: number }, pins: [string, string], look: (p: Params, v: View) => { color: string; text?: string; ink?: string; glow?: number }): Footprint {
  const e = l * 0.17;
  return {
    id, name: `SMD ${id}`, smd: true, pads: [smd(pins[0], -pad.x, 0, pad.w, pad.h), smd(pins[1], pad.x, 0, pad.w, pad.h)],
    box: [-(pad.x + pad.w / 2) * MM, (-Math.max(w, pad.h) / 2) * MM, (pad.x + pad.w / 2) * MM, (Math.max(w, pad.h) / 2) * MM],
    solids: (p, v) => {
      const k = look(p, v);
      return [
        box(0, 0, 0.03, l - 2 * e, w, h, k.color, k.glow ? { glow: k.glow, lamp: true } : {}),
        box(-(l - e) / 2, 0, 0, e, w * 1.02, h * 1.05, TIN), box((l - e) / 2, 0, 0, e, w * 1.02, h * 1.05, TIN),
        ...(k.text ? [label(k.text, l - 2 * e, w * 0.8, h + 0.03, k.ink)] : []),
        ...(k.glow ? [{ halo: 1.2, at: [0, 0, h * MM], color: k.color, glow: k.glow } as Solid] : []),
      ];
    },
  };
}
const CHIP: Record<string, [number[], { x: number; w: number; h: number }]> = {
  '0402': [[1, 0.5, 0.35], { x: 0.51, w: 0.54, h: 0.64 }],
  '0603': [[1.6, 0.8, 0.45], { x: 0.825, w: 0.8, h: 0.95 }],
  '0805': [[2, 1.25, 0.5], { x: 0.9125, w: 1.025, h: 1.4 }],
  '1206': [[3.2, 1.6, 0.6], { x: 1.4625, w: 1.125, h: 1.75 }],
  '1210': [[3.2, 2.5, 1.6], { x: 1.4, w: 1.25, h: 2.7 }],
  '1812': [[4.5, 3.2, 1.8], { x: 2.05, w: 1.35, h: 3.4 }],
};

/** A molded two-lead diode body with a cathode band at its second pin. */
const diode = (id: string, [l, w, h]: number[], pad: { x: number; w: number; h: number }, pins: [string, string], band = true): Footprint => ({
  id, name: id, smd: true, pads: [smd(pins[0], -pad.x, 0, pad.w, pad.h), smd(pins[1], pad.x, 0, pad.w, pad.h)],
  box: [-(pad.x + pad.w / 2) * MM, (-Math.max(w, pad.h) / 2) * MM, (pad.x + pad.w / 2) * MM, (Math.max(w, pad.h) / 2) * MM],
  solids: () => [
    box(-pad.x, 0, 0, pad.w * 0.8, w * 0.55, 0.2, TIN), box(pad.x, 0, 0, pad.w * 0.8, w * 0.55, 0.2, TIN),
    box(0, 0, 0.1, l, w, h, EPOXY), ...(band ? [box(l * 0.33, 0, 0.12, l * 0.14, w * 1.004, h, '#c9c9c9')] : []),
  ],
});
const sod123 = (pins: [string, string]) => diode('SOD-123', [2.7, 1.6, 1], { x: 1.65, w: 0.9, h: 1.2 }, pins);
const sod323 = (pins: [string, string]) => diode('SOD-323', [1.75, 1.25, 0.95], { x: 1.05, w: 0.6, h: 0.45 }, pins);
const dfn = (pins: [string, string]) => diode('DFN1006', [1, 0.6, 0.45], { x: 0.4, w: 0.4, h: 0.6 }, pins);
const sma = (pins: [string, string], band = true) => diode('SMA', [4.3, 2.6, 2.2], { x: 2, w: 2.5, h: 1.8 }, pins, band);

const sot23 = (pins: [string, string, string]): Footprint => ({
  id: 'SOT-23', name: 'SOT-23', smd: true,
  pads: [smd(pins[0], -0.95, 1, 0.6, 1.3), smd(pins[1], 0.95, 1, 0.6, 1.3), smd(pins[2], 0, -1, 0.6, 1.3)],
  box: [-1.5 * MM, -1.7 * MM, 1.5 * MM, 1.7 * MM],
  solids: () => [box(-0.95, 1, 0, 0.42, 0.7, 0.18, TIN), box(0.95, 1, 0, 0.42, 0.7, 0.18, TIN), box(0, -1, 0, 0.42, 0.7, 0.18, TIN), box(0, 0, 0.08, 2.9, 1.3, 1, EPOXY)],
});

/** Small regulator case: three legs on one side, the middle one also the tab under the body. */
const sot89 = (pins: string[]): Footprint => ({
  id: 'SOT-89', name: 'SOT-89', smd: true,
  pads: [smd(pins[0], -1.5, 1.85, 0.9, 1.3), smd(pins[1], 0, 1.85, 0.9, 1.3), smd(pins[2], 1.5, 1.85, 0.9, 1.3), smd(pins[1], 0, -0.45, 1.8, 3.3)],
  box: [-2.25 * MM, -2.1 * MM, 2.25 * MM, 2.5 * MM],
  solids: (p) => [...[-1.5, 0, 1.5].map((x) => box(x, 1.8, 0, 0.45, 1.1, 0.4, TIN)), box(0, -1.55, 0, 1.7, 0.9, 0.4, TIN), box(0, 0, 0.03, 4.5, 2.5, 1.45, EPOXY), label(String(p.model ?? ''), 4, 1, 1.5)],
});

/** Legs in two rows, counted around from the bottom left as a chip's: `row` = from the middle to a pad's middle. */
const rows = (id: string, name: string, pins: string[], pitch: number, row: number, pad: [number, number], [l, w, h]: number[], more: (p: Params) => Solid[] = () => [], color = EPOXY): Footprint => {
  const half = pins.length / 2, at = (k: number): [number, number] => (k < half ? [(k - (half - 1) / 2) * pitch, row] : [((half - 1) / 2 - (k - half)) * pitch, -row]);
  const x = Math.max(l / 2, ((half - 1) / 2) * pitch + pad[0] / 2), y = Math.max(w / 2, row + pad[1] / 2);
  return {
    id, name, smd: true, pads: pins.map((q, k) => smd(q, ...at(k), ...pad)), box: [-x * MM, -y * MM, x * MM, y * MM],
    solids: (p) => [
      ...pins.map((_, k) => { const [a, b] = at(k), reach = Math.max(0.5, row + pad[1] * 0.3 - w / 2 + 0.2); return box(a, Math.sign(b) * (w / 2 - 0.2 + reach / 2), 0, pad[0] * 0.65, reach, 0.2, TIN); }),
      box(0, 0, 0.08, l, w, h, color), ...more(p),
    ],
  };
};
const named = (def: PartDef, w: number, h: number, z: number) => (p: Params) => [label(chipName(def, p), w, h, z, '#d5d5d5')];

/** An aluminium can on its square plastic foot; the black sector is at the minus. */
const can = (d: number, h: number, pins: [string, string]): Footprint => ({
  id: `CAN-${d}`, name: `SMD Ø${d}×${h}`, smd: true, pads: [smd(pins[0], -d * 0.43, 0, d * 0.55, 1.6), smd(pins[1], d * 0.43, 0, d * 0.55, 1.6)],
  box: [-d * 0.71 * MM, -d * 0.525 * MM, d * 0.71 * MM, d * 0.525 * MM],
  solids: (p) => [
    box(0, 0, 0, d * 1.3, 0.9, 0.2, TIN), box(0, 0, 0.1, d * 1.05, d * 1.05, 0.6, EPOXY),
    { cyl: [(d / 2) * MM, (h - 0.7) * MM], at: [0, 0, ((h + 0.7) / 2) * MM], color: '#cfd2d6' }, box(d * 0.36, 0, h - 0.02, d * 0.14, d * 0.62, 0.05, '#26272b'),
    { decal: farads(+p.capacitance), size: [d * 0.62 * MM, d * 0.26 * MM], at: [-d * 0.06 * MM, 0, (h + 0.05) * MM], color: '#26272b' },
  ],
});
const farads = (c: number) => String(+(c * 1e6).toPrecision(3));

/** A 6 × 6 mm key: legs 1 and 3, 2 and 4 joined inside. */
const key6 = (pins: string[]): Footprint => ({
  id: 'SMD-6x6', name: 'SMD 6×6 mm', smd: true, pads: [smd(pins[0], -3.975, -2.25, 1.55, 1.3), smd(pins[1], 3.975, -2.25, 1.55, 1.3), smd(pins[2], -3.975, 2.25, 1.55, 1.3), smd(pins[3], 3.975, 2.25, 1.55, 1.3)],
  box: [-4.75 * MM, -3.1 * MM, 4.75 * MM, 3.1 * MM],
  solids: (p) => [
    ...[-2.25, 2.25].map((y) => box(0, y, 0, 8.6, 0.7, 0.2, TIN)), box(0, 0, 0.05, 6, 6, 3.2, '#1b1b1d'), box(0, 0, 3.25, 5.6, 5.6, 0.25, '#b9bcc1'),
    { cyl: [1.75 * MM, 1.2 * MM], at: [0, 0, (p.pressed ? 3.5 : 3.9) * MM], color: p.pressed ? '#9a1c1c' : '#cf2a2a' },
  ],
});
const key2 = (pins: string[]): Footprint => ({
  id: 'SMD-6x3.5', name: 'SMD 6×3.5 mm', smd: true, pads: [smd(pins[0], -3.9, 0, 1.5, 1.5), smd(pins[1], 3.9, 0, 1.5, 1.5)], box: [-4.65 * MM, -1.75 * MM, 4.65 * MM, 1.75 * MM],
  solids: (p) => [box(0, 0, 0, 8.4, 0.8, 0.2, TIN), box(0, 0, 0.05, 6, 3.5, 3.2, '#1b1b1d'), box(0, 0, 3.25, 5.7, 3.2, 0.25, '#b9bcc1'), box(0, 0, 3.4, 2.4, 1.4, p.pressed ? 0.4 : 0.9, p.pressed ? '#4a4a4e' : '#2a2a2a')],
});
/** A slide switch with three legs. */
const slide = (pins: string[]): Footprint => ({
  id: 'SMD-slide', name: 'SMD 6.7×2.6 mm', smd: true, pads: [smd(pins[0], -2.25, 2.1, 0.7, 1.5), smd(pins[1], 0, 2.1, 0.7, 1.5), smd(pins[2], 2.25, 2.1, 0.7, 1.5)],
  box: [-3.35 * MM, -2.7 * MM, 3.35 * MM, 2.85 * MM],
  solids: (p) => [...[-2.25, 0, 2.25].map((x) => box(x, 1.7, 0, 0.4, 1.6, 0.2, TIN)), box(0, 0, 0.05, 6.7, 2.6, 1.4, '#b9bcc1'), box(p.position ? 0.75 : -0.75, -1.9, 0.4, 1.3, 1.5, 0.7, '#e6e6e6')],
});
/** A 4 mm trimmer. It stands where the through-hole one has its body, so that it is turned at the same place. */
const trimmer = (pins: string[]): Footprint => {
  const [cx, cy] = [2.54, -1.5 * 2.54];
  return {
    id: 'SMD-trimmer', name: 'SMD 4×4.5 mm', smd: true, pads: [smd(pins[0], cx - 1, cy + 1.8, 1.2, 1.2), smd(pins[1], cx, cy - 1.8, 1.6, 1.5), smd(pins[2], cx + 1, cy + 1.8, 1.2, 1.2)],
    box: [(cx - 2) * MM, (cy - 2.6) * MM, (cx + 2) * MM, (cy + 2.45) * MM],
    solids: (p) => {
      const a = Math.PI * (1.25 - 1.5 * +p.position), dot = (k: number, r: number, color: string): Solid => ({ cyl: [r * MM, 0.05 * MM], at: [(cx + k * Math.cos(a)) * MM, (cy - k * Math.sin(a)) * MM, 1.95 * MM], color });
      return [
        ...[-1, 1].map((x) => box(cx + x, cy + 1.9, 0, 0.8, 0.8, 0.3, TIN)), box(cx, cy - 1.9, 0, 1.2, 0.8, 0.3, TIN),
        box(cx, cy, 0.05, 3.8, 3.8, 1.1, '#2f6fd0'), { cyl: [1.5 * MM, 0.75 * MM], at: [cx * MM, cy * MM, 1.52 * MM], color: '#d9d5c8' },
        ...[-0.9, -0.6, -0.3, 0, 0.3, 0.6].map((k) => dot(k, 0.2, '#55524a')), dot(1.05, 0.24, '#d22222'),
      ];
    },
  };
};
/** Quartz in cans: 3.2 × 1.5 mm for the watch crystal, the low HC-49 for the others. */
const quartz = (id: string, name: string, [l, w, h]: number[], pad: { x: number; w: number; h: number }, pins: [string, string]): Footprint => ({
  id, name, smd: true, pads: [smd(pins[0], -pad.x, 0, pad.w, pad.h), smd(pins[1], pad.x, 0, pad.w, pad.h)],
  box: [-(pad.x + pad.w / 2) * MM, (-Math.max(w, pad.h) / 2) * MM, (pad.x + pad.w / 2) * MM, (Math.max(w, pad.h) / 2) * MM],
  solids: (p) => [box(0, 0, 0, l, w, h * 0.3, EPOXY), box(0, 0, h * 0.3, l * 0.92, w * 0.9, h * 0.7, '#c4c7cc'), label(String(p.model).replace(/ [kM]Hz/, ''), l * 0.7, w * 0.45, h, '#33363b')],
});
/** An RGB LED, 3.5 × 2.8 mm. */
const plcc4 = (): Footprint => ({
  id: 'PLCC-4', name: 'PLCC-4', smd: true, pads: [smd('r', -1.5, -0.95, 1.5, 0.9), smd('com', -1.5, 0.95, 1.5, 0.9), smd('g', 1.5, -0.95, 1.5, 0.9), smd('b', 1.5, 0.95, 1.5, 0.9)],
  box: [-2.25 * MM, -1.4 * MM, 2.25 * MM, 1.4 * MM],
  solids: (_, v) => {
    const { color, glow } = rgbMix(v);
    return [
      ...[-1.6, 1.6].flatMap((x) => [-0.75, 0.75].map((y) => box(x, y, 0, 0.5, 0.8, 0.6, TIN))), box(0, 0, 0.05, 3.2, 2.8, 1.8, '#f0efe9'),
      { cyl: [1.2 * MM, 0.06 * MM], at: [0, 0, 1.86 * MM], color, ...(glow > 0.02 && { glow, lamp: true }) } as Solid,
      ...(glow > 0.02 ? [{ halo: 1.4, at: [0, 0, 1.9 * MM], color, glow } as Solid] : []),
    ];
  },
});

/** Power packages with a tab: SOT-223 and DPAK. The middle pin of a TO-220 is its tab here too. */
const tab = (id: 'SOT-223' | 'DPAK', pins: string[]): Footprint => {
  const big = id === 'DPAK';
  const legs = big ? [smd(pins[0], -2.28, 4.2, 1.2, 2.2), smd(pins[2], 2.28, 4.2, 1.2, 2.2), smd(pins[1], 0, -2.1, 5.8, 6.4)] : [smd(pins[0], -2.3, 3.15, 1.5, 2), smd(pins[1], 0, 3.15, 1.5, 2), smd(pins[2], 2.3, 3.15, 1.5, 2), smd(pins[1], 0, -3.15, 3.8, 2)];
  return {
    id, name: id, smd: true, pads: legs, box: big ? [-3.4 * MM, -5.4 * MM, 3.4 * MM, 5.4 * MM] : [-3.4 * MM, -4.2 * MM, 3.4 * MM, 4.2 * MM],
    solids: (p) => big
      ? [box(-2.28, 3.9, 0, 0.8, 2.4, 0.5, TIN), box(2.28, 3.9, 0, 0.8, 2.4, 0.5, TIN), box(0, -3.4, 0, 5.3, 2.6, 0.5, TIN), box(0, 0.2, 0.05, 6.6, 6.1, 2.3, EPOXY), label(String(p.model ?? ''), 5.8, 1.8, 2.35)]
      : [...[-2.3, 0, 2.3].map((x) => box(x, 2.6, 0, 0.7, 1.7, 0.25, TIN)), box(0, -2.6, 0, 3, 1.7, 0.25, TIN), box(0, 0, 0.05, 6.5, 3.5, 1.6, EPOXY), label(String(p.model ?? ''), 5.6, 1.5, 1.65)],
  };
};

/** SOIC of `n` pins: narrow (3.9 mm body) up to 16 pins, wide (7.5 mm) above; pin 1 bottom left, as the DIP drawn here. */
function soic(def: PartDef): Footprint {
  const n = def.pins.length, wide = n > 16, half = n / 2, row = wide ? 4.65 : 2.475, len = half * 1.27 + 0.1, body = wide ? 7.5 : 3.9;
  const at = (k: number): [number, number] => (k < half ? [(k - (half - 1) / 2) * 1.27, row] : [((half - 1) / 2 - (k - half)) * 1.27, -row]);
  return {
    id: 'SOIC', name: `SOIC-${n}${wide ? 'W' : ''}`, smd: true,
    pads: def.pins.map((p, k) => smd(p.id, ...at(k), 0.6, wide ? 2.05 : 1.95)),
    box: [(-len / 2) * MM, -(row + 1) * MM, (len / 2) * MM, (row + 1) * MM],
    solids: (p) => [
      ...def.pins.map((_, k) => { const [x, y] = at(k); return box(x, y * 0.93, 0, 0.42, row * 0.42, 0.2, TIN); }),
      box(0, 0, 0.12, len, body, 1.5, EPOXY),
      { cyl: [0.3 * MM, 0.04 * MM], at: [(-len / 2 + 0.7) * MM, (body / 2 - 0.7) * MM, 1.64 * MM], color: '#4a4a4e' },
      label(chipName(def, p), len - 1.2, Math.min(1.6, body * 0.4), 1.62, '#d5d5d5'),
    ],
  };
}
const chipName = (def: PartDef, p: Params) => String(p.model ?? '') || (def.name.match(/[A-Z0-9]*\d[A-Z0-9-]*/)?.[0] ?? def.type.toUpperCase());

/** Whether a part is a chip in a DIP case (two rows of legs 7.62 mm apart, counted around). */
const isDip = (def: PartDef) =>
  (def.group === 'Integrated circuits' || def.group === 'Digital') && !['fs8205', 'dipswitch', 'pc817', 'opto6', 'optotriac', 'acs712'].includes(def.type) && [8, 14, 16, 18, 20, 24, 28].includes(def.pins.length) &&
  def.pins.every((p, k) => !p.terminal && p.id === String(k + 1) && p.y === (k < def.pins.length / 2 ? 0 : -3));

function surface(def: PartDef): Footprint[] {
  const t = kin(def.type), ids = def.pins.map((p) => p.id);
  const two = (names: string[], look: Parameters<typeof chip>[4]) => names.map((s) => chip(s, CHIP[s][0], CHIP[s][1], [ids[0], ids[1]], look));
  const pair: [string, string] = [ids[0], ids[1]];
  // Real cases have their pins in an order of their own.
  switch (def.type) {
    case 'crystal': return [quartz('3215', 'SMD 3.2×1.5 mm', [3.2, 1.5, 0.8], { x: 1.25, w: 1, h: 1.8 }, pair), quartz('HC49-SD', 'HC-49/SD', [11.4, 4.7, 4], { x: 4.75, w: 5.5, h: 2 }, pair)];
    case 'electrolytic': return [can(5, 5.4, pair), can(6.3, 7.7, pair), can(10, 10.2, pair)];
    case 'varistor': return two(['1812'], () => ({ color: '#4a4c52' }));
    case 'irled': return two(['1206'], (p, v) => { const glow = shine(p, v); return { color: '#3a3b52', glow: glow > 0.02 ? glow : 0 }; });
    case 'photodiode': case 'phototransistor': return two(['1206'], () => ({ color: def.type === 'photodiode' ? '#2b2c33' : '#8f9aa8' }));
    case 'button': return [key6(ids)];
    case 'button2': return [key2(ids)];
    case 'switch': return [slide(ids)];
    case 'potentiometer': return [trimmer(ids)];
    case 'rgbled': return [plcc4()];
    case 'jfet': case 'jfet_dgs': case 'jfet_gsd': case 'pjfet': return [sot23(['d', 's', 'g'])];
    case 'npn_126': case 'npn_220': case 'pnp_126': case 'pnp_220': return [tab('DPAK', ['b', 'c', 'e'])];
    case 'scr': return [tab('SOT-223', ['k', 'a', 'g'])];
    case 'triac': return [tab('SOT-223', ['t1', 't2', 'g'])];
    case 'scr220': return [tab('DPAK', ['k', 'a', 'g'])];
    case 'triac220': return [tab('DPAK', ['t1', 't2', 'g'])];
    case 'diac': return [sma(pair, false)];
    case 'varactor': return [sod123(pair)];
    case 'zener5w': return [diode('SMB', [4.6, 3.95, 2.3], { x: 2.15, w: 2.5, h: 2.3 }, pair)];
    case 'bridge': return [rows('DFS', 'DFS', ids, 5.1, 4.25, [1.5, 1.6], [8.3, 6.5, 2.4], named(def, 6, 1.4, 2.5))];
    case 'fs8205': return [rows('TSSOP', 'TSSOP-8', ids, 0.65, 2.8625, [0.4, 1.475], [3, 4.4, 1], named(def, 2.6, 0.9, 1.1))];
    case 'pc817': case 'opto6': case 'optotriac': return [rows('SMDIP', `SMDIP-${ids.length}`, ids, 2.54, 4.765, [1.78, 2], [ids.length * 1.27 - 0.5, 6.4, 3.5], named(def, ids.length * 1.27 - 1, 1.4, 3.6))];
    case 'dipswitch': return [rows('SMDIP', 'SMD, 2.54 mm', [...ids.slice(0, 4), ...ids.slice(4).reverse()], 2.54, 4.3, [1.12, 2.44], [11.7, 6.2, 2.8], (p) => [0, 1, 2, 3].map((k) => box((k - 1.5) * 2.54, p[`sw${k + 1}`] ? -0.7 : 0.7, 2.8, 1.2, 1.3, 0.5, '#f0f0f0')), '#b3261e')];
    case 'acs712': return [soic(def)];
    case 'tl431': return [sot23(['cathode', 'ref', 'anode'])];
    case 'lm385': return [sot23(['k', 'a', 'nc'])];
    case 'lm35': return [sot23(['vs', 'out', 'gnd'])];
    case 'hall': case 'hall_lin': return [sot23(['vcc', 'out', 'gnd'])];
    case 'reg78l': case 'regldo': case 'reg79l': case 'lm317l': return [sot89(ids)];
  }
  switch (t) {
    case 'resistor': return two(['0402', '0603', '0805', '1206'], (p) => ({ color: '#16171a', text: printed(+p.resistance), ink: '#f2f2f2' }));
    case 'capacitor': return two(['0402', '0603', '0805', '1206'], () => ({ color: CERAMIC }));
    case 'inductor': return two(['0402', '0603', '0805', '1210'], () => ({ color: '#3b3f45' }));
    case 'fuse': case 'ptc': return two(['1206'], () => ({ color: '#e4e0d4', text: 'F', ink: '#333' }));
    case 'thermistor': return two(['0805'], () => ({ color: '#33443a' }));
    case 'led': return two(['0603', '0805', '1206'], (p, v) => {
      const glow = shine(p, v);
      return { color: v.failed ? '#4a3a34' : glow > 0.02 ? fill(p) : unlit(fill(p)), glow: glow > 0.02 ? glow : 0 };
    });
    case 'diode': case 'schottky': return def.type === 'diode3a' ? [sma(pair), sod123(pair)] : [sod123(pair), sma(pair), sod323(pair), dfn(pair)];
    case 'zener': case 'tvs': case 'diode3a': return [sma(pair), sod323(pair), dfn(pair)];
    // SOT-23 of bipolar transistors: 1 base, 2 emitter, 3 collector; of MOSFETs: 1 gate, 2 source, 3 drain.
    case 'transistor': case 'pnp': if (ids.includes('b')) return [sot23(['b', 'e', 'c'])]; break;
    case 'mosfet': case 'pmos': if (ids.includes('g')) return def.type.includes('220') ? [tab('DPAK', ['g', 'd', 's'])] : [sot23(['g', 's', 'd'])]; break;
  }
  if (['l7805', 'lm317', 'reg1117', 'reg79', 'lm337', 'igbt'].includes(def.type)) return [tab('DPAK', ids), ...(def.type === 'reg1117' || def.type === 'lm317' ? [tab('SOT-223', ids)] : [])];
  return isDip(def) ? [soic(def)] : [];
}

/** The surface-mount case a new part gets (none: it comes only with legs). Sizes that can be soldered by hand and stand
 *  the usual power and voltage. */
export function smdOf(type: string, p: Params): string | undefined {
  if (PART[type].feet) return undefined; // as it usually comes
  const list = footprintsOf(type).filter((f) => f.smd), has = (id: string) => list.find((f) => f.id === id)?.id;
  const t = kin(type), farad = +p.capacitance;
  if (t === 'resistor') return has(+p.resistance < 680 ? '1206' : '0805'); // small ones get warm at 9 V
  if (t === 'capacitor') return has(farad >= 4e-6 ? '1206' : '0805');
  if (type === 'electrolytic') return has(farad <= 50e-6 ? 'CAN-5' : farad <= 250e-6 ? 'CAN-6.3' : 'CAN-10');
  if (type === 'crystal') return has(String(p.model).includes('kHz') ? '3215' : 'HC49-SD');
  return list[0]?.id;
}
/** A new part's case, surface-mount where there is one. */
export const dressed = (inst: PartInst): PartInst => { const fp = smdOf(inst.type, inst.p); return fp ? { ...inst, fp } : inst; };
/** The power (W) a resistor stands in its case. */
export const wattsOf = (inst: Pick<PartInst, 'fp'>) => ({ '0402': 0.063, '0603': 0.1, '0805': 0.125, '1206': 0.25 })[inst.fp ?? ''] ?? 0.25;

/** The pads an imported part brings itself (a part of a board from another program), with a plain body. */
function own(def: PartDef): Footprint[] | null {
  const f = def.imported?.file as PartFile | undefined;
  if (!f?.pads) return null;
  const area = f.body.box ?? def.box as Box;
  return [{
    id: '', name: f.pads.every((p) => !p.drill) ? 'Surface-mount' : 'Through-hole', smd: true, box: area, pads: f.pads.map((p) => ({ ...p })),
    solids: () => plainBody(f.pads!, area, f.body.height ?? 0.4, f.body.text ?? f.label, f.body.color, f.body.ink, f.pads!.find((p) => p.pin === '1' || p.pin === 'A1')),
  }];
}

/** The footprints a part brings itself (connectors). */
const stood = (def: PartDef): Footprint[] => (def.feet ?? []).map((f) => {
  const pads = f.pads.map(([pin, x, y, w, h, m = {}]): Pad => ({ ...smd(pin, x, y, w, h), shape: m.shape ?? 'rect', ...(m.drill && { drill: r4(m.drill * MM) }), ...(m.slot && { slot: r4(m.slot * MM) }), ...(m.tall && { tall: true }), ...(m.far && { far: true as const }) }));
  const list = [...f.solids(def.defaults, IDLE).flatMap((s) => { const q = solidBounds(s); return q ? [q] : []; }), ...pads.map((p): Box => [p.x - p.w / 2, p.y - p.h / 2, p.x + p.w / 2, p.y + p.h / 2])];
  const box: Box = [Math.min(...list.map((q) => q[0])), Math.min(...list.map((q) => q[1])), Math.max(...list.map((q) => q[2])), Math.max(...list.map((q) => q[3]))];
  return { id: f.id, name: f.name, smd: pads.every((p) => !p.drill), named: true, pads, box, solids: f.solids, kicad: f.kicad, numbers: f.numbers };
});
/** What a footprint is called in lists. */
export const caseName = (f: Footprint) => (f.smd || f.named ? f.name : 'Through hole');

/** The number each pad of a case here has on a data sheet (and in other programs' libraries). */
export function numbered(def: PartDef, f: Footprint): string[] {
  if (def.imported && (def.imported.file as PartFile).pads) return f.pads.map((p) => p.pin);
  if (f.numbers) return f.numbers;
  const pins = [...new Set(f.pads.map((p) => p.pin))];
  if (def.pins.every((p, k) => p.id === String(k + 1))) return f.pads.map((p) => p.pin);
  if (f.id === 'DPAK') return ['1', '3', '2'];
  const t = LIKE[def.type] ?? def.type;
  if (/^(diode|zener|schottky|led|irled|tvs|varactor|photodiode|diode3a|zener5w|zener1w)$/.test(t) || def.pins.map((p) => p.id).join() === 'a,k') return f.pads.map((p) => (p.pin === 'k' ? '1' : '2'));
  if (def.type === 'button') return f.pads.map((p) => (p.pin === 'p1' || p.pin === 'p3' ? '1' : '2'));
  return f.pads.map((p) => String(pins.indexOf(p.pin) + 1));
}

/** How far (degrees, counterclockwise) a part is turned from how KiCad's library has its case, which machines that put parts on
 *  go by: pin 1 (a diode's cathode) left, or at the top left of a case with two rows. */
export function standardTurn(inst: PartInst): number {
  const f = footprintOf(inst), def = PART[inst.type];
  let more = 0;
  if (!def.imported && footprintsOf(inst.type).some((q) => q.id === f.id)) {
    // Rows of pins run down in KiCad's library and across here.
    if (/^(header|dual|jumper)/.test(inst.type)) more = 90;
    else if (/^(SOT|DPAK|SOIC|TSSOP|SMDIP|DFS)/.test(f.id)) more = 90;
    else if (f.smd && f.pads.length === 2 && f.pads[numbered(def, f).indexOf('1')]?.x > 0) more = 180;
  }
  return ((((inst.side === 'b' ? 180 - more : more) - inst.rot * 90) % 360) + 360) % 360;
}

/** The pin of a part each pad number is. */
export function pinNumbers(type: string, smd = true): Map<string, string> {
  const def = PART[type], l = footprintsOf(type), f = l.find((q) => q.smd === smd && q.id) ?? l[0], num = numbered(def, f);
  return new Map(f.pads.map((p, k) => [num[k], p.pin]));
}
const laid = new Map<string, Footprint>();
/** A footprint of the user (ownfp.ts) on a part's pins. */
function drawn(type: string, id: string): Footprint | undefined {
  const f = footprintFile(id), key = `${type}|${id}`;
  if (!f) return undefined;
  let out = laid.get(key);
  if (!out) {
    const smd = f.pads.every((p) => !p.drill), pads = padsFor(f, PART[type], pinNumbers(type, smd)), body = f.body.map((v) => v * MM) as unknown as Box, k = f.pads.findIndex((p) => p.num === '1' || p.num === 'A1');
    laid.set(key, (out = { id, name: f.name, smd: true, box: body, pads, solids: (p) => plainBody(pads, body, f.height * MM, String(PART[type].label(p) ?? '').slice(0, 14), f.color, undefined, pads[Math.max(0, k)]) }));
  }
  return out;
}

const known = new Map<PartDef, Footprint[]>();
/** The footprints a type comes in; the first one is its through-hole one. */
export function footprintsOf(type: string): Footprint[] {
  const def = PART[type];
  let list = known.get(def);
  if (!list) known.set(def, (list = own(def) ?? (def.feet?.some((f) => !f.id) ? stood(def) : [through(def), ...surface(def), ...stood(def)])));
  return list;
}
export const footprintOf = (inst: Pick<PartInst, 'type' | 'fp' | 'pads'>): Footprint => {
  const l = footprintsOf(inst.type), f = (inst.fp?.startsWith('own-') && drawn(inst.type, inst.fp)) || (l.find((q) => q.id === (inst.fp ?? '')) ?? l[0]);
  return inst.pads ? { ...f, pads: f.pads.map((p, k) => editPad(p, inst.pads![k])) } : f;
};
/** A pad with what was changed by hand; a hole of 0 makes it a surface pad. */
export function editPad(p: Pad, e?: PadEdit): Pad {
  if (!e) return p;
  const q = { ...p, ...e };
  if (!q.drill) delete q.drill;
  if (!q.turn) delete q.turn;
  if (q.shape === 'round') q.w = q.h = Math.min(q.w, q.h);
  return q;
}
/** Whether a part of this type can have the footprint. */
export const fits = (type: string, fp: string) => !!footprintFile(fp) || footprintsOf(type).some((f) => f.id === fp);
/** Whether the part stands beside the board (a battery, an instrument) instead of on it. */
export const offBoard = (type: string) => !!PART[type]?.pins.some((p) => p.terminal);

/** The part's body in 3D on this footprint. */
export const solidsOf = (inst: PartInst, v: View): Solid[] => footprintOf(inst).solids?.(inst.p, v) ?? PART[inst.type].art['3d'](inst.p, v);

const boxes = new Map<string, Box>();
/** The area the part covers on the board, pads included (its courtyard), in part units. */
export function bodyBox(inst: PartInst): Box {
  const def = PART[inst.type];
  if (offBoard(inst.type)) return typeof def.box === 'function' ? def.box(inst.p) : def.box;
  const key = `${inst.type}|${inst.fp ?? ''}|${inst.pads ? JSON.stringify(inst.pads) : ''}|${JSON.stringify({ ...inst.p, code: 0, script: 0, hdl: 0, pressed: 0 })}`;
  let b = boxes.get(key);
  if (!b) {
    const f = footprintOf(inst);
    const list = [...solidsOf({ ...inst, p: { ...inst.p } }, IDLE).flatMap((s) => { const q = solidBounds(s); return q ? [q] : []; }), ...f.pads.map((p): Box => [p.x - p.w / 2, p.y - p.h / 2, p.x + p.w / 2, p.y + p.h / 2])];
    b = [Math.min(...list.map((q) => q[0])), Math.min(...list.map((q) => q[1])), Math.max(...list.map((q) => q[2])), Math.max(...list.map((q) => q[3]))];
    if (boxes.size > 1000) boxes.clear();
    boxes.set(key, b);
  }
  return b;
}

/** Parts whose 2D drawing in the parts folder shows them from the front, standing on their legs (an LED, a TO-92): on
 *  the board they are drawn from above, from their 3D model. */
const upright = new Map<string, boolean>();
export function drawnFromAbove(inst: PartInst) {
  const f = footprintOf(inst);
  if (f.smd || f.named) return true;
  if (offBoard(inst.type) || inst.type === 'hole') return false;
  let on = upright.get(inst.type);
  if (on === undefined) {
    const def = PART[inst.type], flat = typeof def.box === 'function' ? def.box(def.defaults) : def.box;
    const [, y0, , y1] = bodyBox({ ...inst, fp: undefined, p: def.defaults });
    // The drawing reaches farther up than the body really does.
    upright.set(inst.type, (on = flat[1] < y0 - 0.25 || flat[3] > y1 + 0.6));
  }
  return on;
}
/** The part's 2D drawing on the board, seen from above. */
export const art2d = (inst: PartInst, v: View): string => (drawnFromAbove(inst) ? topView(solidsOf(inst, v)) : PART[inst.type].art['2d'](inst.p, v));
