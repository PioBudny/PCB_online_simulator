// Footprints: the copper pads a part stands on, and the shape it has on the board. Every part has its through-hole one,
// made from its own legs; common kinds also come as surface-mount parts (chip sizes, SOT-23, SOIC, DPAK, SOT-223, SMA…).
// The pad sizes follow KiCad's footprint library (IPC-7351, nominal). Units: pitches, from the part's origin.
import { PART } from '../parts';
import type { Box, PartDef, Params, Solid, View } from '../parts/types';
import type { PartInst } from '../circuit';
import { LIKE } from '../parts/discretes';
import { fill, shine, unlit } from '../parts/light';
import { printed } from '../parts/passive';
import { MM } from './types';
import { solidBounds, topView } from './topview';

/** A pad: `shape` with the size `w` × `h` (unturned); `drill` = hole of a through-hole pad (on every layer); without
 *  one the pad is on the part's own side only. `slot`: a thermal tab. */
export type Pad = { pin: string; x: number; y: number; w: number; h: number; shape: 'round' | 'rect' | 'oval'; drill?: number };
export type Footprint = { id: string; name: string; smd: boolean; pads: Pad[]; box: Box; solids?: (p: Params, v: View) => Solid[] };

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
  '0603': [[1.6, 0.8, 0.45], { x: 0.825, w: 0.8, h: 0.95 }],
  '0805': [[2, 1.25, 0.5], { x: 0.9125, w: 1.025, h: 1.4 }],
  '1206': [[3.2, 1.6, 0.6], { x: 1.4625, w: 1.125, h: 1.75 }],
  '1210': [[3.2, 2.5, 1.6], { x: 1.4, w: 1.25, h: 2.7 }],
};

/** A molded two-lead diode body with a cathode band at its second pin. */
const diode = (id: string, [l, w, h]: number[], pad: { x: number; w: number; h: number }, pins: [string, string]): Footprint => ({
  id, name: id, smd: true, pads: [smd(pins[0], -pad.x, 0, pad.w, pad.h), smd(pins[1], pad.x, 0, pad.w, pad.h)],
  box: [-(pad.x + pad.w / 2) * MM, (-Math.max(w, pad.h) / 2) * MM, (pad.x + pad.w / 2) * MM, (Math.max(w, pad.h) / 2) * MM],
  solids: () => [
    box(-pad.x, 0, 0, pad.w * 0.8, w * 0.55, 0.2, TIN), box(pad.x, 0, 0, pad.w * 0.8, w * 0.55, 0.2, TIN),
    box(0, 0, 0.1, l, w, h, EPOXY), box(l * 0.33, 0, 0.12, l * 0.14, w * 1.004, h, '#c9c9c9'),
  ],
});

const sot23 = (pins: [string, string, string]): Footprint => ({
  id: 'SOT-23', name: 'SOT-23', smd: true,
  pads: [smd(pins[0], -0.95, 1, 0.6, 1.3), smd(pins[1], 0.95, 1, 0.6, 1.3), smd(pins[2], 0, -1, 0.6, 1.3)],
  box: [-1.5 * MM, -1.7 * MM, 1.5 * MM, 1.7 * MM],
  solids: () => [box(-0.95, 1, 0, 0.42, 0.7, 0.18, TIN), box(0.95, 1, 0, 0.42, 0.7, 0.18, TIN), box(0, -1, 0, 0.42, 0.7, 0.18, TIN), box(0, 0, 0.08, 2.9, 1.3, 1, EPOXY)],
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
  switch (t) {
    case 'resistor': return two(['0603', '0805', '1206'], (p) => ({ color: '#16171a', text: printed(+p.resistance), ink: '#f2f2f2' }));
    case 'capacitor': return two(['0603', '0805', '1206'], () => ({ color: CERAMIC }));
    case 'inductor': return two(['0805', '1210'], () => ({ color: '#3b3f45' }));
    case 'fuse': case 'ptc': return two(['1206'], () => ({ color: '#e4e0d4', text: 'F', ink: '#333' }));
    case 'thermistor': return two(['0805'], () => ({ color: '#33443a' }));
    case 'led': return two(['0805', '1206'], (p, v) => {
      const glow = shine(p, v);
      return { color: v.failed ? '#4a3a34' : glow > 0.02 ? fill(p) : unlit(fill(p)), glow: glow > 0.02 ? glow : 0 };
    });
    case 'diode': case 'schottky': return [diode('SOD-123', [2.7, 1.6, 1], { x: 1.65, w: 0.9, h: 1.2 }, [ids[0], ids[1]]), diode('SMA', [4.3, 2.6, 2.2], { x: 2, w: 2.5, h: 1.8 }, [ids[0], ids[1]])];
    case 'zener': case 'tvs': case 'diode3a': return [diode('SMA', [4.3, 2.6, 2.2], { x: 2, w: 2.5, h: 1.8 }, [ids[0], ids[1]])];
    // SOT-23 of bipolar transistors: 1 base, 2 emitter, 3 collector; of MOSFETs: 1 gate, 2 source, 3 drain.
    case 'transistor': case 'pnp': if (ids.includes('b')) return [sot23(['b', 'e', 'c'])]; break;
    case 'mosfet': case 'pmos': if (ids.includes('g')) return def.type.includes('220') ? [tab('DPAK', ['g', 'd', 's'])] : [sot23(['g', 's', 'd'])]; break;
  }
  if (['l7805', 'lm317', 'reg1117', 'reg79', 'lm337', 'igbt'].includes(def.type)) return [tab('DPAK', ids), ...(def.type === 'reg1117' || def.type === 'lm317' ? [tab('SOT-223', ids)] : [])];
  return isDip(def) ? [soic(def)] : [];
}

const known = new Map<PartDef, Footprint[]>();
/** The footprints a type comes in; the first one is its through-hole one. */
export function footprintsOf(type: string): Footprint[] {
  const def = PART[type];
  let list = known.get(def);
  if (!list) known.set(def, (list = [through(def), ...surface(def)]));
  return list;
}
export const footprintOf = (inst: Pick<PartInst, 'type' | 'fp'>): Footprint => {
  const l = footprintsOf(inst.type);
  return l.find((f) => f.id === (inst.fp ?? '')) ?? l[0];
};
/** Whether the part stands beside the board (a battery, an instrument) instead of on it. */
export const offBoard = (type: string) => !!PART[type]?.pins.some((p) => p.terminal);

/** The part's body in 3D on this footprint. */
export const solidsOf = (inst: PartInst, v: View): Solid[] => footprintOf(inst).solids?.(inst.p, v) ?? PART[inst.type].art['3d'](inst.p, v);

const boxes = new Map<string, Box>();
/** The area the part covers on the board, pads included (its courtyard), in part units. */
export function bodyBox(inst: PartInst): Box {
  const def = PART[inst.type];
  if (offBoard(inst.type)) return typeof def.box === 'function' ? def.box(inst.p) : def.box;
  const key = `${inst.type}|${inst.fp ?? ''}|${JSON.stringify({ ...inst.p, code: 0, script: 0, hdl: 0, pressed: 0 })}`;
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
  if (footprintOf(inst).smd) return true;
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
