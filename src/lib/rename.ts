// Names of parts (R1, U2): giving a part another one, and numbering all of them again from the top left to the bottom right. A name
// stands in many places (wires, nets, the schematic, scopes), and the board and the schematic know each other's parts by it, so both change.
import { designator, type Circuit, type Doc, type PartInst } from './circuit';
import { offBoard } from './pcb/footprints';

/** What a name can be: a letter first, then letters, digits and _. */
export const NAME = /^[A-Za-z][A-Za-z0-9_]{0,15}$/;

/** A circuit with parts named anew, all at once (so two can change places). */
export function renamed(c: Circuit, map: ReadonlyMap<string, string>): Circuit {
  if (!map.size) return c;
  const id = (s: string) => map.get(s) ?? s, ref = (r: string) => { const k = r.indexOf('.'); return k < 0 ? id(r) : id(r.slice(0, k)) + r.slice(k); };
  const words = (s: string) => s.replace(/[A-Za-z_$][\w]*/g, id), out: Circuit = { ...structuredClone(c) };
  for (const p of out.parts) p.id = id(p.id);
  for (const w of out.wires) for (const e of [w.a, w.b]) if (e.on) e.on = ref(e.on);
  if (out.pcb) {
    for (const n of out.pcb.nets) n.pins = n.pins.map(ref);
    if (out.pcb.waived) out.pcb.waived = out.pcb.waived.map((w) => { const k = w.indexOf(':'); return w.slice(0, k + 1) + words(w.slice(k + 1)); });
  }
  if (out.sch) {
    const s = out.sch, keys = <T>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [id(k), v]));
    s.at = keys(s.at);
    if (s.on) s.on = keys(s.on);
    s.wires = s.wires.map(([a, b]) => [ref(a), ref(b)]);
    if (s.bends) for (const b of s.bends) b.wire = [ref(b.wire[0]), ref(b.wire[1])];
    if (s.nc) s.nc = s.nc.map(ref);
  }
  for (const p of out.scopes ?? []) p.traces = p.traces.map((t) => { const k = t.indexOf(':'); return t.slice(0, k + 1) + ref(t.slice(k + 1)); });
  return out;
}

/** The same on the other circuit: a part there that has one of the new names and is not renamed itself gives way. */
function giveWay(c: Circuit, map: ReadonlyMap<string, string>, used: ReadonlySet<string>): Map<string, string> {
  const own = new Map([...map].filter(([from]) => c.parts.some((p) => p.id === from))), taken = new Set(own.values());
  for (const p of c.parts) if (!own.has(p.id) && taken.has(p.id)) {
    const l = p.id.replace(/\d+$/, '') || 'X';
    let n = 1;
    while (taken.has(`${l}${n}`) || used.has(`${l}${n}`) || c.parts.some((q) => q.id === `${l}${n}`)) n++;
    own.set(p.id, `${l}${n}`), taken.add(`${l}${n}`);
  }
  return own;
}
/** Both circuits with the parts of the shown one (`on`) named anew. */
export function renameBoth(d: Doc, on: 'pcb' | 'sch', map: ReadonlyMap<string, string>): Doc {
  const other = on === 'pcb' ? 'sch' : 'pcb';
  const now = renamed(d[on], map);
  return { ...d, [on]: now, [other]: renamed(d[other], giveWay(d[other], map, new Set(now.parts.map((p) => p.id)))) };
}

/** Names from 1 for each kind, in reading order: rows from the top (`band` high), each from the left. On the board what lies beside it
 *  comes last, and so do the further sheets of a schematic. Only what changes is in the list. */
export function numbered(c: Circuit): Map<string, string> {
  const s = c.sch, band = s ? 3 : 2;
  const spot = (p: PartInst) => { const at = s?.at[p.id] ?? p; return { sheet: s ? s.on?.[p.id] ?? '' : offBoard(p.type) ? '1' : p.side ? '0b' : '0', row: Math.floor(at.y / band), x: at.x, y: at.y }; };
  const list = c.parts.map((p) => ({ p, at: spot(p) })).sort((a, b) => a.at.sheet.localeCompare(b.at.sheet, 'en', { numeric: true }) || a.at.row - b.at.row || a.at.x - b.at.x || a.at.y - b.at.y);
  const count = new Map<string, number>(), out = new Map<string, string>();
  for (const { p } of list) {
    // The letters it has stay (an X3 someone named so), when they end in a number.
    const l = /^([A-Za-z_]+)\d+$/.exec(p.id)?.[1] ?? designator(p.type), n = (count.get(l) ?? 0) + 1;
    count.set(l, n);
    if (p.id !== `${l}${n}`) out.set(p.id, `${l}${n}`);
  }
  return out;
}
