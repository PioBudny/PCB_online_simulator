// Copies of parts with what joins them: taken from the schematic (symbols, labels, wires between them) or from the board (parts, tracks,
// vias, areas, texts), and put in again under free names. A copy stays in the page, so it can go into another project too.
import { designator, type Circuit, type PartInst, type Pt } from './circuit';
import type { Pcb, Net } from './pcb/types';
import { addClasses, classOf, nextId, snap } from './pcb/types';
import type { Place, Power, Schematic } from './schematic/types';
import { PART } from './parts';

export type Clip =
  | { kind: 'sch'; parts: PartInst[]; sch: Schematic }
  | { kind: 'pcb'; parts: PartInst[]; pcb: Pick<Pcb, 'tracks' | 'vias' | 'zones' | 'nets' | 'rules' | 'classes' | 'between'> & { texts: NonNullable<Pcb['texts']>; cuts: NonNullable<Pcb['cuts']> } };

const idOf = (ref: string) => ref.slice(0, ref.lastIndexOf('.'));

/** The chosen symbols (parts and `$` symbols; blocks of sheets and ports are left out) with the wires between them. */
export function takeSch(c: Circuit, refs: readonly string[]): Clip | null {
  const s = c.sch!, set = new Set(refs), parts = c.parts.filter((p) => set.has(p.id) && s.at[p.id]), power = s.power.filter((p) => set.has(p.id) && p.kind !== 'port');
  if (!parts.length && !power.length) return null;
  const has = new Set([...parts, ...power].map((p) => p.id)), inside = (w: readonly string[]) => w.every((r) => has.has(idOf(r)));
  // Pins joined through something that is not copied stay joined.
  const wires = s.wires.filter(inside), up = new Map<string, string>(), find = (r: string): string => { const u = up.get(r); return u === undefined || u === r ? r : find(u); };
  for (const [a, b] of wires) up.set(find(a), find(b));
  const all = new Map<string, string>(), whole = (r: string): string => { const u = all.get(r); return u === undefined || u === r ? r : whole(u); };
  for (const [a, b] of s.wires) all.set(whole(a), whole(b));
  const heads = new Map<string, string>(), out: [string, string][] = wires.map(([a, b]) => [a, b]);
  for (const r of new Set(s.wires.flat())) if (has.has(idOf(r))) {
    const g = whole(r), h = heads.get(g);
    if (h === undefined) heads.set(g, r);
    else if (find(h) !== find(r)) out.push([h, r]), up.set(find(h), find(r));
  }
  return structuredClone({ kind: 'sch', parts, sch: { at: Object.fromEntries(parts.map((p) => [p.id, s.at[p.id]])), power, wires: out, ...(s.bends && { bends: s.bends.filter((b) => inside(b.wire)) }) } });
}

/** Names for copies: the same letters, the next free number. */
function names(c: Circuit, parts: PartInst[]) {
  const taken = new Set(c.parts.map((p) => p.id)), map = new Map<string, string>();
  for (const p of parts) {
    const l = /^([A-Za-z_]+)\d+$/.exec(p.id)?.[1] ?? designator(p.type);
    let n = 1;
    while (taken.has(`${l}${n}`)) n++;
    taken.add(`${l}${n}`), map.set(p.id, `${l}${n}`);
  }
  return map;
}
const round = Math.round;

/** Puts a copy on the sheet `on` of the schematic (changed in place), its middle at `at`. The ids of what was added. */
export function putSch(c: Circuit, clip: Clip, at: Pt, on = ''): string[] {
  if (clip.kind !== 'sch') return [];
  const s = c.sch!, { parts, sch } = structuredClone(clip), known = parts.filter((p) => PART[p.type]), map = names(c, known);
  const places: Place[] = [...known.map((p) => sch.at[p.id]), ...sch.power], xs = places.map((p) => p.x), ys = places.map((p) => p.y);
  if (!places.length) return [];
  const dx = round(at.x - (Math.min(...xs) + Math.max(...xs)) / 2), dy = round(at.y - (Math.min(...ys) + Math.max(...ys)) / 2);
  for (const p of known) {
    const id = map.get(p.id)!, q = sch.at[p.id];
    c.parts.push({ ...p, id });
    s.at[id] = { ...q, x: q.x + dx, y: q.y + dy };
  }
  for (const p of sch.power) {
    let n = 1;
    while (s.power.some((q) => q.id === `$${n}`)) n++;
    map.set(p.id, `$${n}`);
    s.power.push({ ...p, id: `$${n}`, x: p.x + dx, y: p.y + dy } as Power);
  }
  const ref = (r: string) => `${map.get(idOf(r))}${r.slice(r.lastIndexOf('.'))}`, there = (w: readonly string[]) => w.every((r) => map.has(idOf(r)));
  for (const [a, b] of sch.wires) if (there([a, b])) s.wires.push([ref(a), ref(b)]);
  for (const b of sch.bends ?? []) if (there(b.wire)) (s.bends ??= []).push({ wire: [ref(b.wire[0]), ref(b.wire[1])], pts: b.pts.map((p) => ({ x: p.x + dx, y: p.y + dy })) });
  if (on) for (const id of map.values()) (s.on ??= {})[id] = on;
  return [...map.values()];
}

/** The chosen things of a board: ids as the board's tools have them (part, `t:`, `z:`, `s:`, `c:`). */
export function takePcb(c: Circuit, ids: readonly string[]): Clip | null {
  const b = c.pcb!, set = new Set(ids), parts = c.parts.filter((p) => set.has(p.id)), has = new Set(parts.map((p) => p.id));
  const pcb = {
    tracks: b.tracks.filter((t) => set.has(`t:${t.id}`)), vias: b.vias.filter((v) => set.has(`t:${v.id}`)), zones: b.zones.filter((z) => set.has(`z:${z.id}`)),
    texts: (b.texts ?? []).filter((t) => set.has(`s:${t.id}`)), cuts: (b.cuts ?? []).filter((k) => set.has(`c:${k.id}`)),
    nets: [] as Net[], rules: b.rules, classes: b.classes ?? [], between: b.between ?? [],
  };
  const used = new Set([...pcb.zones.map((z) => z.net), ...pcb.vias.map((v) => v.net)]);
  pcb.nets = b.nets.map((n) => ({ ...n, pins: n.pins.filter((r) => has.has(idOf(r))) })).filter((n) => n.pins.length || used.has(n.id));
  if (!parts.length && ![pcb.tracks, pcb.vias, pcb.zones, pcb.texts, pcb.cuts].some((l) => l.length)) return null;
  return structuredClone({ kind: 'pcb', parts, pcb });
}
/** Ground and supplies are the same net wherever a copy stands; other nets of a copy are nets of their own. */
const common = (n: Net) => n.cls === 'power' || /^(GND|[AP]GND|VCC|VDD|VSS|[+-]?\d+V\d*)$/i.test(n.name);

/** Puts a copy on a board (changed in place), moved so that its middle is at `at`. The ids of what was added. */
export function putPcb(c: Circuit, clip: Clip, at: Pt, grid = 0.5): string[] {
  if (clip.kind !== 'pcb') return [];
  const b = c.pcb!, { parts, pcb } = structuredClone(clip), known = parts.filter((p) => PART[p.type]), map = names(c, known), ids: string[] = [];
  const pts: Pt[] = [...known, ...pcb.tracks.flatMap((t) => [t.a, t.b]), ...pcb.vias, ...pcb.zones.flatMap((z) => z.pts), ...pcb.texts, ...pcb.cuts.flatMap((k) => k.pts)];
  if (!pts.length) return [];
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y), g = (v: number) => round(v / grid) * grid;
  const dx = g(at.x - (Math.min(...xs) + Math.max(...xs)) / 2), dy = g(at.y - (Math.min(...ys) + Math.max(...ys)) / 2), mv = <T extends Pt>(p: T): T => ({ ...p, x: snap(p.x + dx), y: snap(p.y + dy) });
  for (const p of known) { const id = map.get(p.id)!; c.parts.push({ ...mv(p), id }); ids.push(id); }
  const nets = new Map<string, string>(), ref = (r: string) => `${map.get(idOf(r))}${r.slice(r.lastIndexOf('.'))}`;
  const cls = addClasses(b, pcb, pcb.nets.map((n) => n.cls ?? ''));
  for (const n of pcb.nets) {
    const pins = n.pins.filter((r) => map.has(idOf(r))).map(ref), same = common(n) ? b.nets.find((q) => q.name === n.name) : undefined;
    if (same) {
      same.pins.push(...pins), nets.set(n.id, same.id);
      // The shared net keeps the larger distance of the two.
      if (classOf(b, { ...n, cls: cls(n.cls) }).clear > classOf(b, same).clear) same.cls = cls(n.cls);
      continue;
    }
    if (pins.length < 2 && !common(n)) continue;
    let name = n.name, k = 2;
    while (b.nets.some((q) => q.name === name)) name = `${n.name}_${k++}`;
    const id = nextId(b.nets, 'n');
    b.nets.push({ ...n, id, name, pins, cls: cls(n.cls) });
    nets.set(n.id, id);
  }
  for (const t of pcb.tracks) { const id = nextId(b.tracks, 't'); b.tracks.push({ ...t, id, a: mv(t.a), b: mv(t.b) }); ids.push(`t:${id}`); }
  for (const v of pcb.vias) { const id = nextId(b.vias, 'v'), { net, ...rest } = v, to = net && nets.get(net); b.vias.push({ ...mv(rest), id, ...(to && { net: to }) }); ids.push(`t:${id}`); }
  for (const z of pcb.zones) { const id = nextId(b.zones, 'z'); b.zones.push({ ...z, id, pts: z.pts.map(mv), net: nets.get(z.net) ?? '' }); ids.push(`z:${id}`); }
  for (const t of pcb.texts) { const id = nextId((b.texts ??= []), 's'); b.texts.push({ ...mv(t), id }); ids.push(`s:${id}`); }
  for (const k of pcb.cuts) { const id = nextId((b.cuts ??= []), 'c'); b.cuts.push({ ...k, id, pts: k.pts.map(mv) }); ids.push(`c:${id}`); }
  return ids;
}
