// Arranges the parts of a board by their connections: simulated annealing over places and turns. What counts is the length
// of the nets (half the outline of the box round their pins), parts that would overlap, and the size of the board they
// take up. Connectors are drawn to the board's upper edge, where the cables come from.
import type { Circuit, PartInst } from '../circuit';
import { pinPositions } from '../circuit';
import { area, type Rect } from '../place';
import { offBoard } from './footprints';
import { snap } from './types';

export type Placed = { parts: PartInst[]; w: number; h: number; cost: number };
/** Free space kept round each part: more above it, where its name is printed. */
const ROOM = { x: 0.35, up: 0.75, down: 0.3 };

/** Runs in steps (each `yield` is a place to draw the page or stop). `seed`: another start gives another arrangement. */
export function* autoplace(c: Circuit, o: { seed?: number; steps?: number; edge?: (p: PartInst) => boolean; keepSize?: boolean } = {}): Generator<number, Placed> {
  let s = (o.seed ?? 1) * 7919 + 13;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const all = c.parts.filter((p) => !offBoard(p.type)), n = all.length;
  if (!n) return { parts: c.parts, w: c.pcb!.w, h: c.pcb!.h, cost: 0 };
  const edge = o.edge ?? ((p: PartInst) => /^(screw|header)/.test(p.type));
  // Every part in its four turns, at 0, 0.
  const shapes = all.map((p) => [0, 1, 2, 3].map((rot) => {
    const q = { ...p, x: 0, y: 0, rot }, a = area(q);
    return { box: { x0: a.x0 - ROOM.x, x1: a.x1 + ROOM.x, y0: a.y0 - ROOM.up, y1: a.y1 + ROOM.down }, pins: new Map(pinPositions(q).map((t) => [`${p.id}.${t.id}`, t])) };
  }));
  const nets = c.pcb!.nets.map((net) => ({ k: net.cls === 'power' ? 0.45 : 1, pins: net.pins.flatMap((ref) => { const i = all.findIndex((p) => ref.startsWith(`${p.id}.`)); return i < 0 ? [] : [{ i, ref }]; }) })).filter((t) => t.pins.length > 1);
  const of = all.map((_, i) => nets.map((t, k) => (t.pins.some((q) => q.i === i) ? k : -1)).filter((k) => k >= 0));
  /** Upside down is harder to read, the more so on something big. */
  const upright = shapes.map(([{ box: b }]) => 0.4 + Math.min(8, (b.x1 - b.x0) * (b.y1 - b.y0) * 0.05));
  const total = shapes.reduce((m, [{ box: b }]) => m + (b.x1 - b.x0) * (b.y1 - b.y0), 0);
  const W = o.keepSize ? c.pcb!.w : Math.max(...shapes.map(([{ box: b }]) => Math.min(b.x1 - b.x0, b.y1 - b.y0)), Math.sqrt(total * 1.9 * 1.35)), H = o.keepSize ? c.pcb!.h : Math.max(4, (total * 1.9) / W);
  const at = all.map(() => ({ x: Math.round(rnd() * W), y: Math.round(rnd() * H), rot: Math.floor(rnd() * 4) }));
  const boxOf = (i: number): Rect => { const b = shapes[i][at[i].rot].box, p = at[i]; return { x0: p.x + b.x0, x1: p.x + b.x1, y0: p.y + b.y0, y1: p.y + b.y1 }; };
  const boxes = all.map((_, i) => boxOf(i));
  const netLen = (k: number) => {
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const { i, ref } of nets[k].pins) { const q = shapes[i][at[i].rot].pins.get(ref); if (!q) continue; const x = at[i].x + q.x, y = at[i].y + q.y; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return x1 < x0 ? 0 : nets[k].k * (x1 - x0 + y1 - y0);
  };
  const lens = nets.map((_, k) => netLen(k));
  const over = (a: Rect, b: Rect) => { const x = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), y = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0); return x > 1e-6 && y > 1e-6 ? 3 + x * y : 0; };
  const own = (i: number, hard: number) => {
    const b = boxes[i];
    let sum = 0;
    for (let j = 0; j < n; j++) if (j !== i) sum += over(b, boxes[j]);
    const out = Math.max(0, -b.x0) + Math.max(0, -b.y0) + Math.max(0, b.x1 - W) + Math.max(0, b.y1 - H);
    return hard * (sum + out * 3) + (edge(all[i]) ? Math.max(0, b.y0) * 2.5 : 0) + (at[i].rot > 1 ? upright[i] : 0);
  };
  const steps = o.steps ?? 6000 + n * 2500;
  for (let k = 0; k < steps; k++) {
    if (k % 2000 === 1999) yield k / steps;
    const f = k / steps, heat = Math.max(0.02, 12 * (1 - f) ** 3), hard = 1 + 14 * f, i = Math.floor(rnd() * n), swap = rnd() < 0.15 && n > 1 ? Math.floor(rnd() * n) : i;
    const list = swap === i ? [i] : [i, swap], touched = [...new Set(list.flatMap((j) => of[j]))], old = list.map((j) => ({ ...at[j] }));
    const cost = () => list.reduce((m, j) => m + own(j, hard), 0) + touched.reduce((m, t) => m + lens[t], 0);
    const before = cost(), was = touched.map((t) => lens[t]);
    if (swap !== i) ([at[i].x, at[swap].x] = [at[swap].x, at[i].x]), ([at[i].y, at[swap].y] = [at[swap].y, at[i].y]);
    else if (rnd() < 0.2) at[i].rot = Math.floor(rnd() * 4);
    else { const r = Math.max(1, Math.round((1 - f) * Math.max(W, H) * 0.6)); (at[i].x += Math.round((rnd() * 2 - 1) * r)), (at[i].y += Math.round((rnd() * 2 - 1) * r)); }
    for (const j of list) boxes[j] = boxOf(j);
    for (const t of touched) lens[t] = netLen(t);
    if (cost() - before > -heat * Math.log(rnd() || 1e-9)) {
      list.forEach((j, q) => Object.assign(at[j], old[q]));
      for (const j of list) boxes[j] = boxOf(j);
      touched.forEach((t, q) => (lens[t] = was[q]));
    }
  }
  // What still overlaps moves to the nearest free place.
  for (let i = 0; i < n; i++) {
    const free = () => boxes.every((b, j) => j === i || !over(b, boxes[i])) && (!o.keepSize || (boxes[i].x0 >= 0 && boxes[i].y0 >= 0 && boxes[i].x1 <= W && boxes[i].y1 <= H));
    const from = { ...at[i] };
    search: for (let r = 0; r < 60; r++) for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      (at[i].x = from.x + dx), (at[i].y = from.y + dy), (boxes[i] = boxOf(i));
      if (free()) break search;
    }
  }
  const x0 = Math.min(...boxes.map((b) => b.x0)), y0 = Math.min(...boxes.map((b) => b.y0)), x1 = Math.max(...boxes.map((b) => b.x1)), y1 = Math.max(...boxes.map((b) => b.y1));
  const [dx, dy] = o.keepSize ? [0, 0] : [Math.ceil(0.9 - x0), Math.ceil(0.7 - y0)];
  const parts = c.parts.map((p) => { const i = all.indexOf(p); return i < 0 ? p : { ...p, x: at[i].x + dx, y: at[i].y + dy, rot: at[i].rot }; });
  const [w, h] = o.keepSize ? [W, H] : [snap(Math.max(6, Math.ceil(x1 + dx + 0.8))), snap(Math.max(5, Math.ceil(y1 + dy + 0.9)))];
  return { parts, w, h, cost: lens.reduce((a, b) => a + b, 0) + 0.15 * w * h };
}
