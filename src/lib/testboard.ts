// For the unit tests: circuits written down short, on a grid whose holes are joined in fives (x 0–29; y 3–7 and 10–14: columns; y 0, 1,
// 16, 17: rails), and the ready circuits by their names. `joined` makes a board of such a circuit: the parts apart, the pads of a column
// joined by cables. `Sim`, `simulate`, `diagnose` and `spice` here take both kinds of circuit. (Not used by the app.)
import raw from '../../scripts/examples/circuits.json';
import { emptySch, syncEnds as syncBoard, terminal, toBoard, type Circuit, type End, type PartInst, type Wire } from './circuit';
import { whole } from './examples';
import DATA from './examples-data.json';
import { diagnose as diagnoseBoard } from './messages';
import { PART } from './parts';
import type { Params } from './parts/types';
import { emptyPcb } from './pcb/types';
import { area } from './place';
import { decode, encode } from './share';
import { Sim as BoardSim, simulate as simulateBoard, type Result } from './simulate';
import { spice as spiceBoard } from './spice';
import { bench } from './testbench';

/** The y of what stands behind the grid. */
export const BEHIND = -6;
export const part = (id: string, type: string, x: number, y: number, p: Params = {}, rot = 0): PartInst => ({ id, type, x, y, rot, p: { ...PART[type].defaults, ...p } });
export const wire = (id: string, ax: number, ay: number, bx: number, by: number, color = 'green'): Wire => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, color });
/** A cable from the terminal of an instrument ("part.pin") to a hole. */
export const lead = (id: string, on: string, bx: number, by: number, color: string): Wire => ({ id, a: { x: 0, y: 0, on }, b: { x: bx, y: by }, color });
/** With the 9 V battery on the top rails (+ y 0, − y 1). */
export const withBattery = (c: Circuit, x = -1, rail = 1): Circuit => ({
  ...c,
  parts: [part('bat', 'battery', x, BEHIND), ...c.parts],
  wires: [lead('bp', 'bat.pos', rail, 0, 'red'), lead('bn', 'bat.neg', rail, 1, 'black'), ...c.wires],
});

/** What a hole is joined to: "x g" (y 3–7), "x d" (y 10–14), or a rail. */
export function strip(x: number, y: number): string | undefined {
  if (x < 0 || x > 62 || !Number.isInteger(x)) return undefined;
  return [0, 1, 16, 17].includes(y) ? `rail${y}` : y >= 3 && y <= 7 ? `${x}g` : y >= 10 && y <= 14 ? `${x}d` : undefined;
}
export function joined(c: Circuit): Circuit {
  if (c.pcb || c.sch) return c;
  const out: Circuit = { ...c, parts: [], wires: [], pcb: emptyPcb(1000, 60) }, pads = new Map<string, string[]>();
  let x = 1;
  const put = (p: PartInst) => { const a = area({ ...p, x: 0, y: 0 }); out.parts.push({ ...p, x: Math.ceil(x - a.x0), y: 40 }); x = Math.ceil(x - a.x0) + a.x1 + 1; };
  for (const p of c.parts) {
    put(p);
    for (const pin of PART[p.type].pins) {
      if (pin.terminal) continue;
      const at = toBoard({ ...p, side: undefined }, pin.x, pin.y), s = strip(Math.round(at.x * 100) / 100, Math.round(at.y * 100) / 100);
      if (s) pads.set(s, [...(pads.get(s) ?? []), `${p.id}.${pin.id}`]);
    }
  }
  const end = (e: End): End | undefined => {
    if (e.on) return { ...e };
    const s = strip(e.x, e.y);
    if (!s) return undefined;
    if (!pads.has(s)) { put(part(`at_${s}`, 'testpoint', 0, 0)); pads.set(s, [`at_${s}.p`]); }
    return { x: 0, y: 0, on: pads.get(s)![0], pad: true };
  };
  for (const w of c.wires) {
    const a = end(w.a), b = end(w.b);
    if (a && b && a.on !== b.on) out.wires.push({ ...w, a, b });
  }
  for (const list of pads.values()) list.forEach((on, k) => k && out.wires.push({ id: `~${on}`, a: { x: 0, y: 0, on: list[0], pad: true }, b: { x: 0, y: 0, on, pad: true }, color: 'gray' }));
  syncBoard(out);
  return out;
}

/** Puts the ends of cables on the terminals (what is in holes stays). */
export function syncEnds(c: Circuit) {
  if (c.pcb || c.sch) return syncBoard(c);
  for (const w of c.wires) for (const e of [w.a, w.b]) if (e.on) Object.assign(e, terminal(c, e.on)?.pos);
}
/** A board as it comes out of a link. */
export const sent = (c: Circuit): Circuit => decode('#' + encode({ pcb: joined(c), sch: emptySch() })).pcb;

export class Sim extends BoardSim {
  load(c: Circuit) { super.load(joined(c)); }
}
export const simulate = (c: Circuit, time?: number): Result => simulateBoard(joined(c), time);
export const diagnose = (c: Circuit, r: Result, ...more: Parameters<typeof diagnoseBoard> extends [unknown, unknown, ...infer M] ? M : never) => diagnoseBoard(joined(c), r, ...more);
export const spice = (c: Circuit, title?: string) => spiceBoard(joined(c), title);

type Raw = { group: string; name: string; parts: [string, string, Params][]; nets: string[][]; only?: string };
/** All ready circuits, parts apart and joined by cables, with the names of parts as in circuits.json. */
export const READY = (raw as unknown as Raw[]).map(({ group, name, parts, nets }) => ({
  group, name, circuit: () => bench(Object.fromEntries(parts.map(([id, type, p]) => [id, [type, p]])), nets.map((n) => n.join(' '))),
}));
/** The ready circuit whose name starts with this. */
export function readyCircuit(name: string): Circuit {
  const e = READY.find((x) => x.name.startsWith(name));
  if (!e) throw new Error(`no circuit ${name}`);
  return e.circuit();
}

// Resistor in y 5, LED in y 7, wires to the rails.
const led = (r = 330): Circuit => withBattery({
  parts: [part('r', 'resistor', 3, 5, { resistance: r }), part('d', 'led', 7, 7)],
  wires: [wire('w1', 2, 0, 3, 3, 'red'), wire('w2', 8, 3, 8, 1, 'black')],
});
const transistor = (pressed = 0): Circuit => withBattery({
  parts: [part('r', 'resistor', 3, 4), part('d', 'led', 7, 7, { color: 'green' }), part('q', 'transistor', 8, 5), part('rb', 'resistor', 9, 6, { resistance: 10000 }), part('s', 'button', 13, 7, { pressed })],
  wires: [wire('w1', 2, 0, 3, 3, 'red'), wire('w2', 10, 3, 10, 1, 'black'), wire('w3', 15, 3, 15, 0, 'red')],
});
const named = {
  dimmer: 'Potentiometer dimmer', rc: 'RC charging', filter: 'Signal generator and oscilloscope', meters: 'Multimeter: LED', nightLight: 'Night light', relay: 'Relay with', rgb: 'RGB LED',
  regulator: '7805', blinker: 'NE555 LED blinker', amplifier: 'Op-amp amplifier', divider: 'Voltage divider', pulldown: 'Push button', highpass: 'RC high-pass', rectifier: 'Half-wave',
  nightLight311: 'LM311 night', zener: 'Zener', pnpSwitch: 'PNP high', darlington: 'Darlington',
} as const;
export const fixtures = { led, transistor, ...(Object.fromEntries(Object.entries(named).map(([k, n]) => [k, () => readyCircuit(n)])) as Record<keyof typeof named, () => Circuit>) };

/** Takes a pin ("part.pin") off its net; what else is joined stays joined. */
export function cut(c: Circuit, pin: string) {
  const at = c.wires.filter((w) => w.a.on === pin || w.b.on === pin), ends = at.map((w) => (w.a.on === pin ? w.b : w.a));
  c.wires = c.wires.filter((w) => !at.includes(w));
  ends.forEach((e, k) => k && c.wires.push({ id: `${at[k].id}_`, a: ends[0], b: e, color: at[k].color }));
}
/** The boards of the ready circuits by short names; `on('pico', 'blink')` is "Raspberry Pi Pico: blink …". */
const BOARDS = { nano: 'Arduino Nano', pico: 'Raspberry Pi Pico', pico2: 'Raspberry Pi Pico 2', nucleo: 'STM32 NUCLEO-G0B1RE', fpga: 'TinyFPGA BX' };
export type Board = 'nano' | 'pico' | 'pico2' | 'nucleo';
export const on = (b: keyof typeof BOARDS, what: string) => readyCircuit(`${BOARDS[b]}: ${what}`);
export function nandLatch(set = 0, reset = 0): Circuit {
  const c = readyCircuit('NAND latch');
  for (const p of c.parts) if (p.id === 'set' || p.id === 'reset') p.p.pressed = p.id === 'set' ? set : reset;
  return c;
}
/** A ready circuit as its schematic ("LED with resistor": parts BT1, R1, D1). */
export const schematicOf = (name: string): Circuit => {
  const e = (DATA as unknown as { name: string; sch?: Circuit }[]).find((x) => x.name === name);
  if (!e?.sch) throw new Error(`no schematic ${name}`);
  return whole(e.sch);
};
/** A ready circuit as its board, with tracks. */
export const boardOf = (name: string): Circuit => whole((DATA as unknown as { name: string; pcb: Circuit }[]).find((x) => x.name === name)!.pcb);
