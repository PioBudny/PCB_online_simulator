import { PART } from './parts';
import type { Params, Vec } from './parts/types';
import type { Schematic } from './schematic/types';
import type { ScopePane } from './scopes';
import { footprintOf, offBoard } from './pcb/footprints';
import { emptyPcb, type PadEdit, type Pcb } from './pcb/types';

/** A part placed on the board. `rot` = quarter turns clockwise, 0–3; `side` 'b': on the board's bottom, seen through it
 *  (mirrored left to right, then turned); `fp`: its footprint, absent = the through-hole one (pcb/footprints.ts);
 *  `pads`: pads changed by hand, by their number in the footprint. */
export type PartInst = { id: string; type: string; x: number; y: number; rot: number; p: Params; side?: 'b'; fp?: string; pads?: Record<number, PadEdit>; buy?: Buy; /** versions of the board (`Pcb.variants`, '' the first) without it */ out?: string[] };
/** What exactly to buy: the maker's part number, LCSC's (C12345), and what part that was written for (it may have changed since). */
export type Buy = { mpn?: string; lcsc?: string; of: string };
/** The part is put on the board in the version that is shown. */
export const fitted = (c: Circuit, p: PartInst) => !p.out?.includes(c.pcb?.variant ?? '');
/** A cable between two pins (`on` = "part.pin"; x, y follow the pin): from an instrument's terminal to a pad, or from pad
 *  to pad (`pad`: that end is soldered to a pad). */
export type Wire = { id: string; a: End; b: End; color: string };
export type Pt = { x: number; y: number };
export type End = Pt & { on?: string; pad?: true };
/** One circuit: its parts, and what joins them. On a board (`pcb`) that is copper and cables, on a schematic (`sch`) its
 *  wires; a circuit has one of the two.
 *  `scopes`: the scope panes at the bottom of the window (see scopes.ts).
 *  `lib`: only in saved files and links: the part files of the imported parts the circuit uses (see partfile). */
export type Circuit = { parts: PartInst[]; wires: Wire[]; pcb?: Pcb; sch?: Schematic; scopes?: ScopePane[]; lib?: unknown[] };
/** What the page works on: a board and a schematic, each a circuit of its own with its own simulation. */
export type Doc = { pcb: Circuit; sch: Circuit };

export const empty = (): Circuit => ({ parts: [], wires: [], pcb: emptyPcb() });
export const emptySch = (): Circuit => ({ parts: [], wires: [], sch: { at: {}, power: [], wires: [] } });
export const emptyDoc = (): Doc => ({ pcb: empty(), sch: emptySch() });

export function rotate(x: number, y: number, rot: number): Pt {
  for (let i = 0; i < ((rot % 4) + 4) % 4; i++) [x, y] = [-y, x];
  return { x, y };
}

/** A point of a part (its own units) on the board. */
export function toBoard(inst: PartInst, x: number, y: number): Pt {
  const r = rotate(inst.side ? -x : x, y, inst.rot);
  return { x: Math.round((inst.x + r.x) * 1e4) / 1e4, y: Math.round((inst.y + r.y) * 1e4) / 1e4 };
}
/** The SVG transform that puts a part's drawing where it lies. */
export const transformOf = (inst: PartInst) => `translate(${inst.x} ${inst.y}) rotate(${inst.rot * 90})${inst.side ? ' scale(-1 1)' : ''}`;

/** Absolute positions of a part's pins: its pads on the board, or its terminals. */
export function pinPositions(inst: PartInst) {
  const pads = offBoard(inst.type) ? [] : footprintOf(inst).pads;
  return PART[inst.type].pins.map((pin) => {
    const at = pads.find((q) => q.pin === pin.id) ?? pin;
    return { ...pin, ...toBoard(inst, at.x, at.y) };
  });
}

/** The letters a part's name on the board starts with (R1, C3, U2), as KiCad and IEEE 315 have them. */
const LETTERS: Record<string, string> = Object.fromEntries(Object.entries({
  BT: 'battery cells solar', PS: 'psu', G: 'generator clock', P: 'multimeter scope logicprobe probe', R: 'resistor ldr inrush', RT: 'thermistor', RV: 'potentiometer varistor', RN: 'rnet',
  C: 'capacitor electrolytic supercap film', L: 'inductor', T: 'transformer', F: 'fuse ptc', Y: 'crystal', SW: 'button button2 switch reed dipswitch keypad keypad12 joystick encoder', K: 'relay',
  D: 'led irled diode diode3a zener zener1w zener5w schottky rgbled diac bridge tvs varactor photodiode neopixel',
  Q: 'transistor npn_ebc npn_ecb npn_126 npn_220 pnp pnp_ebc pnp_ecb pnp_126 pnp_220 mosfet pmos mosfet220 mosfet_sgd pmos_sgd pmos220 jfet jfet_dgs jfet_gsd pjfet scr scr220 triac triac220 igbt fs8205 phototransistor',
  DS: 'seg7 lcd oled lcd_i2c oled32 oled_ws oled_gray oled_rgb tft matrix lamp', LS: 'speaker', BZ: 'buzzer', M: 'motor gearmotor servo stepper28 stepper17', MK: 'microphone',
  J: 'header2 header3 header4 header6 header8 screw2 screw3 microsd', JP: 'jumper', TP: 'testpoint', H: 'hole', NET: 'label',
  A: 'nano pico pico2 nucleo tinyfpga tp4056 lm2596',
}).flatMap(([k, v]) => v.split(' ').map((t) => [t, k])));
/** An imported part's letters come from its symbol, else a chip's. */
const SYMBOL_LETTERS: Record<string, string> = { resistor: 'R', capacitor: 'C', inductor: 'L', diode: 'D', zener: 'D', schottky: 'D', led: 'D', npn: 'Q', pnp: 'Q', nmos: 'Q', pmos: 'Q' };
export const designator = (type: string) => {
  const f = PART[type]?.imported?.file as { symbol?: { preset?: string }; prefix?: string; model?: { like?: string } } | undefined;
  return f?.prefix ?? LETTERS[type] ?? SYMBOL_LETTERS[f?.symbol?.preset ?? ''] ?? LETTERS[f?.model?.like ?? ''] ?? (f ? 'U' : (PART[type]?.ref ?? 'U'));
};

export function newPart(c: Circuit, type: string, x: number, y: number, params: Params = {}): PartInst {
  const ref = designator(type);
  let n = 1;
  while (c.parts.some((p) => p.id === `${ref}${n}`)) n++;
  return { id: `${ref}${n}`, type, x, y, rot: 0, p: { ...PART[type].defaults, ...params } };
}

/** An instrument terminal ("part.pin"): its board position, 3D position and the direction its face looks to. */
/** How far an instrument is lifted in 3D because it stands on another one: in 2D (the front view of the bench) it is
 *  drawn right on top of it, its bottom on the other's top edge, at least 2 pitches over it. In 3D it then stands on
 *  that instrument, its front in line with it: moved forward by `dy` and up by `dz`. Not lifted: 0, 0. */
export function stackLift(c: Circuit, inst: PartInst, depth = 0): { dy: number; dz: number; on?: string } {
  const def = PART[inst.type];
  if (def?.place !== 'top' || def.flat || inst.rot % 4 || depth > 8) return { dy: 0, dz: 0 };
  const box = (p: PartInst) => {
    const d = PART[p.type];
    return typeof d.box === 'function' ? d.box(p.p) : d.box;
  };
  const b = box(inst);
  for (const o of c.parts) {
    if (o.id === inst.id || PART[o.type]?.place !== 'top' || PART[o.type].flat || o.rot % 4) continue;
    const ob = box(o);
    if (Math.abs(inst.y + b[3] - (o.y + ob[1])) > 0.01) continue;
    const over = Math.min(inst.x + b[2], o.x + ob[2]) - Math.max(inst.x + b[0], o.x + ob[0]);
    if (over < 2) continue;
    const below = stackLift(c, o, depth + 1);
    return { dy: o.y + below.dy - inst.y, dz: below.dz - ob[1], on: o.id };
  }
  return { dy: 0, dz: 0 };
}

export function terminal(c: Circuit, on: string) {
  const [id, pinId] = on.split('.');
  const inst = c.parts.find((p) => p.id === id);
  const pin = inst && PART[inst.type].pins.find((p) => p.id === pinId);
  if (!inst || !pin) return undefined;
  if (!pin.terminal) {
    const at = pinPositions(inst).find((p) => p.id === pinId)!;
    return { pos: { x: at.x, y: at.y }, at: [at.x, at.y, 0.05] as Vec, out: { x: 0, y: 1 }, up: true, pad: true, color: '', name: `${inst.id} ${pin.name}` };
  }
  const [x, y, z] = pin.terminal.at;
  const r = rotate(pin.x, pin.y, inst.rot);
  const r3 = rotate(x, y, inst.rot);
  const lift = stackLift(c, inst);
  return {
    pos: { x: inst.x + r.x, y: inst.y + r.y },
    at: [inst.x + r3.x, inst.y + r3.y + lift.dy, z + lift.dz] as Vec,
    out: rotate(0, 1, inst.rot),
    up: !!pin.terminal.up,
    pad: false,
    color: pin.terminal.color,
    name: `${PART[inst.type].name} ${pin.name}`,
  };
}

/** Moves wire ends on terminals along with their instrument and drops wires whose instrument is gone. */
export function syncEnds(c: Circuit) {
  const gone = (w: Wire) => [w.a, w.b].some((e) => !e.on || !terminal(c, e.on));
  if (c.wires.some(gone)) c.wires = c.wires.filter((w) => !gone(w));
  for (const w of c.wires)
    for (const e of [w.a, w.b]) {
      const t = e.on && terminal(c, e.on);
      if (t && (t.pos.x !== e.x || t.pos.y !== e.y)) (e.x = t.pos.x), (e.y = t.pos.y);
    }
}

/** 2D path of a wire, from a to b: straight between pads. From an instrument terminal it is a cable that hangs
 *  down from the jack and comes to a pad from above, so a cable between two jacks sags like a rope. */
export function wirePath({ a, b }: { a: End; b: End }, bow = 0) {
  const r = (n: number) => Math.round(n * 100) / 100;
  if (a.pad && b.pad) {
    if (!bow) return `M${a.x} ${a.y} L${b.x} ${b.y}`;
    // A quadratic curve whose middle is `bow` off the line: its control point is twice as far.
    const m = wireMid({ a, b }, bow * 2);
    return `M${a.x} ${a.y} Q${r(m.x)} ${r(m.y)} ${b.x} ${b.y}`;
  }
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const k = Math.min(6, 0.6 + len * 0.4);
  const ctl = (e: End, o: End) => (!e.pad ? [e.x, e.y + k] : [e.x + (o.x - e.x) * 0.15, e.y - k * 0.6]);
  return `M${a.x} ${a.y} C${[...ctl(a, b), ...ctl(b, a)].map(r).join(' ')} ${b.x} ${b.y}`;
}

/** How far (pitches) the middle of a bent wire is off its straight line, per lane (see wireBows). */
export const WIRE_BOW = 0.42;

/** The side a straight wire bends to: its normal, the same whichever end is `a` (the line runs left to right, or
 *  top to bottom when vertical). */
function wireNormal({ a, b }: { a: Pt; b: Pt }) {
  let dx = b.x - a.x, dy = b.y - a.y;
  if (dx < 0 || (dx === 0 && dy < 0)) (dx = -dx), (dy = -dy);
  const len = Math.hypot(dx, dy) || 1;
  return { x: -dy / len, y: dx / len };
}

/** The middle of a wire as drawn: on the line, or `bow` off it for a bent wire. */
export function wireMid(w: { a: Pt; b: Pt }, bow = 0) {
  const n = wireNormal(w);
  return { x: (w.a.x + w.b.x) / 2 + n.x * bow, y: (w.a.y + w.b.y) / 2 + n.y * bow };
}

/** Straight wires (pad to pad) that lie on the same line and share a stretch of it would be drawn one on top of
 *  the other and look like one wire. The longest one of such a group stays straight and each other one bends a
 *  little to one side (next: to the other side, then further out), so every wire shows. Returns the bend of each
 *  bent wire (pitches, signed; see wireMid); straight wires are not in the map. */
export function wireBows(wires: Wire[]): Map<string, number> {
  const eps = 1e-3;
  const straight = wires
    .filter((w) => w.a.pad && w.b.pad && Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) > eps)
    .map((w) => ({ w, len: Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) }))
    .sort((p, q) => q.len - p.len || (p.w.id < q.w.id ? -1 : p.w.id > q.w.id ? 1 : 0));
  /** Whether two straight wires lie on one line and overlap along more than a point. */
  const overlap = (p: Wire, q: Wire) => {
    const ux = (p.b.x - p.a.x), uy = (p.b.y - p.a.y);
    const len = Math.hypot(ux, uy);
    const off = (e: Pt) => Math.abs((e.x - p.a.x) * uy - (e.y - p.a.y) * ux) / len;
    if (off(q.a) > eps || off(q.b) > eps) return false;
    const at = (e: Pt) => ((e.x - p.a.x) * ux + (e.y - p.a.y) * uy) / len;
    const [s, t] = [at(q.a), at(q.b)].sort((m, n) => m - n);
    return Math.min(t, len) - Math.max(s, 0) > eps;
  };
  const lanes = new Map<Wire, number>();
  const bows = new Map<string, number>();
  for (const { w } of straight) {
    const taken = new Set([...lanes].filter(([o]) => overlap(o, w)).map(([, l]) => l));
    let lane = 0;
    while (taken.has(lane)) lane++;
    lanes.set(w, lane);
    // Lanes 1, 2, 3, 4…: one side, the other side, one side further out…
    if (lane) bows.set(w.id, Math.ceil(lane / 2) * (lane % 2 ? 1 : -1) * WIRE_BOW);
  }
  return bows;
}
