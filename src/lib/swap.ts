// A part with two legs turned round where it stands, so that each leg meets what the other one met: how a diode put in the
// wrong way round is put right. Turning it (R) does not do that, because its tracks and wires go along.
import { offBoard } from './pcb/footprints';
import { snap } from './pcb/types';
import { PART } from './parts';
import { pinPositions, syncEnds, type Circuit } from './circuit';
import { symbolOf, toWorld } from './schematic/symbols';

/** The two legs of a part that can be turned round. */
export const twoLegs = (type: string) => (PART[type]?.pins.length === 2 ? PART[type].pins.map((p) => p.id) : undefined);

/** Changes the circuit. False when the part has other than two legs, or its pads would not come to lie on each other's place. */
export function swapLegs(c: Circuit, id: string): boolean {
  const inst = c.parts.find((p) => p.id === id), legs = inst && twoLegs(inst.type);
  if (!inst || !legs) return false;
  const [a, b] = legs.map((l) => `${id}.${l}`), other = (s: string) => (s === a ? b : s === b ? a : s);
  if (c.sch) {
    const at = c.sch.at[id], pins = symbolOf(inst.type).pins, mid = () => { const l = legs.map((p) => pins[p]).filter((p) => p).map((p) => toWorld(at, p[0], p[1])); return { x: l.reduce((s, p) => s + p.x, 0) / l.length, y: l.reduce((s, p) => s + p.y, 0) / l.length }; };
    c.sch.wires = c.sch.wires.map(([p, q]) => [other(p), other(q)]);
    if (c.sch.bends) c.sch.bends = c.sch.bends.map((b) => ({ ...b, wire: [other(b.wire[0]), other(b.wire[1])] }));
    if (at) { const was = mid(); at.rot = (at.rot + 2) % 4; const now = mid(); (at.x += Math.round(was.x - now.x)), (at.y += Math.round(was.y - now.y)); }
    return true;
  }
  if (!offBoard(inst.type)) {
    const was = pinPositions(inst), next = { ...inst, rot: (inst.rot + 2) % 4 }, l = pinPositions(next);
    next.x = snap(next.x + (was[0].x + was[1].x - l[0].x - l[1].x) / 2), next.y = snap(next.y + (was[0].y + was[1].y - l[0].y - l[1].y) / 2);
    const now = pinPositions(next);
    if (was.length !== 2 || Math.hypot(now[0].x - was[1].x, now[0].y - was[1].y) > 0.02) return false;
    Object.assign(inst, { x: next.x, y: next.y, rot: next.rot });
  }
  for (const n of c.pcb?.nets ?? []) n.pins = n.pins.map(other);
  for (const w of c.wires) for (const e of [w.a, w.b]) if (e.on) e.on = other(e.on);
  syncEnds(c);
  return true;
}
