// Where parts can go: the space each takes on the board and in 3D, what is in the way of what, and free spots for new
// parts. Also the mark of a burnt part, the same in every view.
import { newPart, rotate, stackLift, toBoard, type Circuit, type PartInst } from './circuit';
import { PART } from './parts';
import type { Params, Solid } from './parts/types';
import { copperOf, itemsOf } from './pcb/copper';
import { edgeOf } from './pcb/edge';
import { bodyBox, dressed, offBoard, solidsOf } from './pcb/footprints';
import { gap } from './pcb/geom';
import { mm } from './pcb/types';

/** Where instruments stand: their front 3 pitches behind the board's edge (the board does not hide their terminals in 3D). */
export const BEHIND = -3;
/** Thickness of the board (1.6 mm); its top is at z = 0. */
export let THICK = mm(1.6);
/** The build of the board shown sets it (Scene3D). */
export const setThick = (t: number) => { THICK = t; };

/** A rectangle on the board, in pitches. */
export type Rect = { x0: number; x1: number; y0: number; y1: number };

/** The area a part covers on the board (its courtyard, turned and mirrored with the part). */
export function area(p: PartInst): Rect {
  const b = bodyBox(p), [a, c] = [toBoard(p, b[0], b[1]), toBoard(p, b[2], b[3])];
  return { x0: Math.min(a.x, c.x), x1: Math.max(a.x, c.x), y0: Math.min(a.y, c.y), y1: Math.max(a.y, c.y) };
}
export const boardRect = (c: Circuit): Rect => ({ x0: 0, y0: 0, x1: c.pcb?.w ?? 0, y1: c.pcb?.h ?? 0 });
/** What the view starts on: the board, what lies off it, and what stands behind it. */
export const deskRects = (c: Circuit): Rect[] => [boardRect(c), ...c.parts.filter((p) => PART[p.type]).map(area)];
/** Two rectangles overlap by more than `gap` both ways (parts may touch). */
export const overlap = (a: Rect, b: Rect, gap = 0.05) => a.x0 + gap < b.x1 && b.x0 + gap < a.x1 && a.y0 + gap < b.y1 && b.y0 + gap < a.y1;

/** A box on the board: x, y in pitches, z = height above the board top. */
export type Body = Rect & { z0: number; z1: number };

/** Box of a solid in part-local units, or nothing for legs, cables and printed text (they do not collide). */
function solidBox(s: Solid): Body | undefined {
  const span = (at: number[], axis: 'x' | 'y' | 'z', r: number, lo: number, hi: number) => {
    const k = 'xyz'.indexOf(axis);
    const half = [0, 1, 2].map((d) => (d === k ? [at[d] + lo, at[d] + hi] : [at[d] - r, at[d] + r]));
    return { x0: half[0][0], x1: half[0][1], y0: half[1][0], y1: half[1][1], z0: half[2][0], z1: half[2][1] };
  };
  if ('box' in s) return { x0: s.at[0] - s.box[0] / 2, x1: s.at[0] + s.box[0] / 2, y0: s.at[1] - s.box[1] / 2, y1: s.at[1] + s.box[1] / 2, z0: s.at[2] - s.box[2] / 2, z1: s.at[2] + s.box[2] / 2 };
  if ('ball' in s) return span(s.at, 'z', s.ball, -s.ball, s.ball);
  if ('cyl' in s) return span(s.at, s.axis ?? 'z', s.cyl[0], -s.cyl[1] / 2, s.cyl[1] / 2);
  if ('lathe' in s) {
    const pos = s.lathe.map(([, t]) => t);
    return span(s.at, s.axis ?? 'z', Math.max(...s.lathe.map(([r]) => r)), Math.min(...pos), Math.max(...pos));
  }
  if ('prism' in s) {
    const xs = s.prism.map(([x]) => x);
    const ys = s.prism.map(([, y]) => y);
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), z0: s.z[0], z1: s.z[1] };
  }
}

const IDLE = { i: [], v: {}, failed: false };
/** Bodies of a part type at 0, 0 by its settings: the 3D model only depends on the settings for its size. */
const local = new Map<string, Body[]>();
function localBodies(p: PartInst): Body[] {
  const id = `${p.type}|${p.fp ?? ''}|${JSON.stringify(p.p)}`;
  let list = local.get(id);
  if (!list) {
    list = solidsOf(p, IDLE).flatMap((s) => solidBox(s) ?? []);
    if (local.size > 500) local.clear();
    local.set(id, list);
  }
  return list;
}

/** The solid bodies of a part placed on the board (its 3D model without legs and cables): what cables are routed over
 *  in 3D. */
export function bodies(p: PartInst, lift?: { dy: number; dz: number }): Body[] {
  const [dy, dz] = [lift?.dy ?? 0, lift?.dz ?? 0];
  // Standing on another instrument: without the riser under it (see `stackLift`).
  return localBodies(p).flatMap((b) => {
    if (dz > 0 && b.z1 <= 0.01) return [];
    // On the bottom: mirrored, and hanging down from the board's lower face.
    const k = p.side ? -1 : 1;
    const [a, c] = [rotate(k * b.x0, b.y0, p.rot), rotate(k * b.x1, b.y1, p.rot)];
    if (p.side) return [{ x0: p.x + Math.min(a.x, c.x), x1: p.x + Math.max(a.x, c.x), y0: p.y + Math.min(a.y, c.y), y1: p.y + Math.max(a.y, c.y), z0: -THICK - b.z1, z1: -THICK - b.z0 }];
    return [{ x0: p.x + Math.min(a.x, c.x), x1: p.x + Math.max(a.x, c.x), y0: p.y + dy + Math.min(a.y, c.y), y1: p.y + dy + Math.max(a.y, c.y), z0: b.z0 + dz, z1: b.z1 + dz }];
  });
}

/** Two parts are in each other's way: they are on the same side of the board (or both beside it) and overlap. */
export function clash(a: PartInst, b: PartInst) {
  const [oa, ob] = [offBoard(a.type), offBoard(b.type)];
  if (oa !== ob) return overlap(area(a), area(b));
  if (!oa && (a.side ?? '') !== (b.side ?? '')) return false;
  return overlap(area(a), area(b), 0.01);
}

/** Whether a part is in the way of another part of the circuit, or an instrument stands on the board. */
export function collides(c: Circuit, inst: PartInst) {
  if (offBoard(inst.type) && overlap(area(inst), boardRect(c), 0.01)) return true;
  return c.parts.some((o) => o.id !== inst.id && clash(inst, o));
}

/** The free spot nearest to where a part is (its place if that is free), at most `reach` pitches away. A part that stands
 *  on the board stays on it while there is room. */
export function nearestFree(c: Circuit, inst: PartInst, reach = 3, step = 0.5): PartInst | undefined {
  const spots: { x: number; y: number; d: number }[] = [];
  for (let dx = -reach; dx <= reach; dx += step) for (let dy = -reach; dy <= reach; dy += step) spots.push({ x: inst.x + dx, y: inst.y + dy, d: Math.hypot(dx, dy) });
  spots.sort((a, b) => a.d - b.d);
  const board = c.pcb && !offBoard(inst.type) ? boardRect(c) : null;
  const out = (p: PartInst) => { const b = area(p); return !board || b.x0 < board.x0 || b.y0 < board.y0 || b.x1 > board.x1 || b.y1 > board.y1; };
  const stay = !!board && inst.x > board.x0 && inst.x < board.x1 && inst.y > board.y0 && inst.y < board.y1;
  let beside: PartInst | undefined;
  for (const s of spots) {
    const at = { ...inst, x: s.x, y: s.y };
    if (stay && beside && out(at)) continue;
    if (collides(c, at)) continue;
    if (!stay || !s.d || !out(at)) return at;
    beside = at;
  }
  return beside;
}

/** Its pads keep clear of the copper that is there. */
function clear(c: Circuit, inst: PartInst) {
  if (!c.pcb) return true;
  const cu = copperOf(c), room = mm(c.pcb.rules.clear), rim = edgeOf(c.pcb);
  return itemsOf({ parts: [inst], wires: [], pcb: { ...c.pcb, tracks: [], vias: [], zones: [] } }).every((x) => (rim.plain || rim.room(x) >= mm(c.pcb!.rules.edge)) && [...cu.index.near(x, room)].every((y) => !(x.mask & y.mask) || gap(x, y) >= room));
}

/** A new part at the first free spot on the board: not over another part, its pads clear of the copper. With no room left it
 *  waits beside the board. Instruments and sources stand behind the board, side by side. */
export function placeNew(c: Circuit, type: string, params: Params = {}, smd = false): PartInst {
  const made = newPart(c, type, 0, 0, params);
  if (!c.pcb) return made;
  const inst = smd ? dressed(made) : made;
  if (inst.fp && c.pcb.layers === 1) inst.side = 'b'; // where the copper is
  const board = boardRect(c);
  if (offBoard(type)) {
    const b = area(inst), y = BEHIND - b.y1;
    for (let x = 0; ; x++) {
      Object.assign(inst, { x, y });
      if (!collides(c, inst) && !collides(c, { ...inst, x: x - 1 })) return inst;
    }
  }
  const own = area(inst), pad = 0.4;
  const roomy = (at: PartInst) => {
    const a = area(at), big = { x0: a.x0 - pad, y0: a.y0 - pad, x1: a.x1 + pad, y1: a.y1 + pad };
    return !c.parts.some((o) => !offBoard(o.type) && !o.side && overlap(big, area(o))) && clear(c, at);
  };
  for (let y = Math.ceil(0.6 - own.y0); y + own.y1 <= board.y1 - 0.4; y++)
    for (let x = Math.ceil(0.6 - own.x0); x + own.x1 <= board.x1 - 0.4; x++) if (roomy(Object.assign(inst, { x, y }))) return inst;
  // Beside the board on the right, from the top.
  for (let x = Math.ceil(board.x1 + 1.5 - own.x0); ; x += 2)
    for (let y = Math.ceil(-own.y0); y + own.y1 <= Math.max(board.y1, own.y1 - own.y0 + 1); y++) if (!collides(c, Object.assign(inst, { x, y }))) return inst;
}

// The mark of a burnt part, the same in the 2D board, the schematic and (as a texture) the 3D view.

/** Where a burnt part's badge goes: the top right corner of its body (board units, z = height of its top). */
export function badgeSpot(inst: PartInst) {
  const b = bodies(inst);
  if (b.length) return { x: Math.max(...b.map((q) => q.x1)), y: Math.min(...b.map((q) => q.y0)), z: Math.max(...b.map((q) => q.z1)) };
  const a = area(inst);
  return { x: a.x1, y: a.y0, z: 1 };
}

/** The badge in SVG, centered on 0,0 with radius `r`: two wisps of smoke rising from a red disc with a "!".
 *  Colors come from CSS variables (--burnt-smoke, --burnt-ring) so it follows the theme. */
export const badgeSvg = (r = 0.45) => `
  <g class="smoke" fill="none" stroke="var(--burnt-smoke, #6668)" stroke-width="${r * 0.28}" stroke-linecap="round">
    <path d="M${-r * 0.35} ${-r * 1.05} c${-r * 0.5} ${-r * 0.5} ${r * 0.45} ${-r * 0.8} 0 ${-r * 1.4}" />
    <path d="M${r * 0.4} ${-r * 1.0} c${r * 0.45} ${-r * 0.45} ${-r * 0.4} ${-r * 0.75} 0 ${-r * 1.2}" opacity="0.7" />
  </g>
  <circle r="${r}" fill="#d84315" stroke="var(--burnt-ring, #fff)" stroke-width="${r * 0.18}" />
  <rect x="${-r * 0.11}" y="${-r * 0.58}" width="${r * 0.22}" height="${r * 0.7}" rx="${r * 0.1}" fill="#fff" />
  <circle cy="${r * 0.42}" r="${r * 0.13}" fill="#fff" />`;
