// Schematics of more than one sheet: a sheet is a block on its parent, the ports drawn inside are the pins of the block. The circuit
// stays one list of parts with one list of nets; `Schematic.on` says which sheet a symbol is drawn on. Everything that draws or
// lays out works on one sheet: `sheetOf` gives it as a circuit whose blocks are symbols like the others (`#sheet:…`, symbols.ts).
import type { Circuit, PartInst } from '../circuit';
import { layout, freeSpot, rewire } from './layout';
import { schNets, type Nets } from './netlist';
import { pinMap, symbols, wireGroups } from './route';
import { dirWorld, extent, symbolOf, type Box } from './symbols';
import type { Place, Power, Schematic, Sheet } from './types';

/** The sheet a symbol is drawn on, '' for the first one. */
export const where = (s: Schematic, ref: string) => s.on?.[ref] ?? '';
/** The ports of a sheet, each name once: those whose pin looks left are on the right side of the block. */
export function portsOf(s: Schematic, id: string) {
  const l: string[] = [], r: string[] = [];
  for (const p of s.power.filter((q) => q.kind === 'port' && where(s, q.id) === id).sort((a, b) => a.y - b.y || a.x - b.x)) if (!l.includes(p.name) && !r.includes(p.name)) (dirWorld(p, 1, 0).x < 0 ? r : l).push(p.name);
  return { l, r };
}
export const blockType = (s: Schematic, sheet: Sheet) => { const { l, r } = portsOf(s, sheet.id); return `#sheet:${sheet.name.replace(/\|/g, '/')}|${l}|${r}`; };

/** The sheets in the order of a table of contents, with how deep each lies. */
export function tree(s: Schematic): { sheet: Sheet; depth: number }[] {
  const out: { sheet: Sheet; depth: number }[] = [];
  const add = (on: string, depth: number) => { for (const sheet of s.sheets ?? []) if (where(s, sheet.id) === on && !out.some((o) => o.sheet === sheet)) out.push({ sheet, depth }), add(sheet.id, depth + 1); };
  add('', 1);
  return out;
}
/** The sheet and all under it. */
export function under(s: Schematic, id: string): Set<string> {
  const out = new Set([id]);
  for (let n = 0; n !== out.size; ) { n = out.size; for (const t of s.sheets ?? []) if (out.has(where(s, t.id))) out.add(t.id); }
  return out;
}

/** One sheet as a circuit of its own to draw: its parts and, as parts, the blocks of the sheets on it. */
export function sheetOf(c: Circuit, on: string): Circuit {
  const s = c.sch!;
  if (!s.sheets?.length) return c;
  const here = (ref: string) => where(s, ref) === on, at = Object.fromEntries(Object.entries(s.at).filter(([id]) => here(id)));
  const blocks: PartInst[] = [];
  for (const b of s.sheets) if (here(b.id)) blocks.push({ id: b.id, type: blockType(s, b), x: 0, y: 0, rot: 0, p: {} }), (at[b.id] = b);
  const mine = (ref: string) => here(ref.split('.')[0]);
  return { ...c, parts: [...c.parts.filter((p) => here(p.id)), ...blocks], sch: { at, power: s.power.filter((p) => here(p.id)), wires: s.wires.filter((w) => mine(w[0]) && mine(w[1])), ...(s.nc && { nc: s.nc.filter(mine) }), ...(s.bends && { bends: s.bends.filter((b) => mine(b.wire[0])) }) } };
}

const put = (s: Schematic, ref: string, on: string) => { if (on) (s.on ??= {})[ref] = on; else if (s.on) delete s.on[ref]; };
/** A name that is not taken yet: NAME, NAME2, NAME3… */
function unused(name: string, taken: Iterable<string>) {
  const t = new Set(taken);
  let out = name, n = 1;
  while (t.has(out)) out = `${name}${++n}`;
  return out;
}
export const portName = (name: string) => name.replace(/[^\w+-]/g, '_').slice(0, 16);

export function addSheet(s: Schematic, on: string, at: { x: number; y: number }, name: string): Sheet {
  const id = unused('$S1', []).replace(/1$/, String(Math.max(0, ...(s.sheets ?? []).map((t) => +t.id.slice(2))) + 1));
  const sheet: Sheet = { id, name: unused(name, (s.sheets ?? []).map((t) => t.name)), x: Math.round(at.x), y: Math.round(at.y), rot: 0 };
  (s.sheets ??= []).push(sheet);
  put(s, id, on);
  return sheet;
}
export function addPort(s: Schematic, on: string, at: Place, name: string): Power {
  let n = 1;
  while (s.power.some((p) => p.id === `$${n}`)) n++;
  const p: Power = { id: `$${n}`, kind: 'port', name: portName(name) || 'IN', ...at };
  s.power.push(p);
  put(s, p.id, on);
  return p;
}
/** Another name for a port: all ports of that name on the sheet, and the wire at the block. */
export function renamePort(s: Schematic, id: string, name: string) {
  const p = s.power.find((q) => q.id === id), to = portName(name);
  if (!p || !to || to === p.name) return;
  const on = where(s, id), old = p.name, from = `${on}.${old}`;
  for (const q of s.power) if (q.kind === 'port' && q.name === old && where(s, q.id) === on) q.name = to;
  for (const w of s.wires) for (const k of [0, 1]) if (w[k] === from) w[k] = `${on}.${to}`;
}
/** Wires at pins a block no longer has are taken away (its last port of that name is gone). */
export function dropLoose(s: Schematic) {
  const blocks = new Map((s.sheets ?? []).map((t) => { const { l, r } = portsOf(s, t.id); return [t.id, new Set([...l, ...r])]; }));
  s.wires = s.wires.filter((w) => w.every((r) => { const [id, pin] = r.split('.'); return !id.startsWith('$S') || !!blocks.get(id)?.has(pin); }));
  return s;
}

const boxOf = (c: Circuit, s: Schematic, refs: Set<string>): Box => {
  const list = symbols(c, s).filter((q) => refs.has(q.ref)).map((q) => extent(q.sym, q.at));
  return list.length ? [Math.min(...list.map((b) => b[0])), Math.min(...list.map((b) => b[1])), Math.max(...list.map((b) => b[2])), Math.max(...list.map((b) => b[3]))] : [0, 0, 0, 0];
};
/** Joins these pins (of one net) into one group of wires again, as they are joined already where they are. */
function join(s: Schematic, pins: string[]) {
  const groups = wireGroups(s), heads: string[] = [], seen = new Set<string[]>();
  for (const p of pins) { const g = groups.find((q) => q.includes(p)); if (!g) heads.push(p); else if (!seen.has(g)) seen.add(g), heads.push(p); }
  for (let i = 1; i < heads.length; i++) s.wires.push([heads[i - 1], heads[i]]);
}

/** Moves the symbols `refs` of the sheet `on` to a new sheet under it: a net that runs across gets a port (a supply net its symbol). */
export function collapse(c: Circuit, on: string, refs: string[], name: string, ground: (pin: string) => boolean = () => false): { sch: Schematic; id: string } {
  const s = structuredClone(c.sch!), view = sheetOf({ ...c, sch: s }, on), list = symbols(view, view.sch!), pins = pinMap(list), moved = new Set(refs.filter((r) => list.some((q) => q.ref === r)));
  // A ground or a supply label that marks only what goes, goes along.
  for (const p of view.sch!.power) if (p.kind !== 'port' && !moved.has(p.id)) { const to = view.sch!.wires.filter((w) => w.includes(`${p.id}.p`)).map((w) => (w[0] === `${p.id}.p` ? w[1] : w[0]).split('.')[0]); if (to.length && to.every((r) => moved.has(r))) moved.add(p.id); }
  const box = boxOf(view, view.sch!, moved), mid = (box[0] + box[2]) / 2, inside = (r: string) => moved.has(r.split('.')[0]);
  const crossing = wireGroups(view.sch!).map((g) => ({ in: g.filter(inside), out: g.filter((r) => !inside(r)) })).filter((g) => g.in.length && g.out.length);
  const sheet = addSheet(s, on, { x: mid - 4, y: box[1] }, name);
  for (const r of moved) put(s, r, sheet.id);
  const taken: string[] = [], spots = new Set<string>();
  // From the top, so that ports and pins of the block stand in the same order.
  const top = (l: string[]) => Math.min(...l.map((r) => pins.get(r)!.p.y));
  for (const g of crossing.sort((a, b) => top(a.in) - top(b.in))) {
    s.wires = s.wires.filter((w) => !(w.every((r) => g.in.includes(r) || g.out.includes(r)) && inside(w[0]) !== inside(w[1])));
    join(s, g.in), join(s, g.out);
    const near = [...g.in].sort((a, b) => pins.get(a)!.p.x - pins.get(b)!.p.x), out = g.out.map((r) => pins.get(r)!.p.x).reduce((a, x) => a + x, 0) / g.out.length;
    const symbol = [...g.in, ...g.out].map((r) => s.power.find((p) => p.id === r.split('.')[0] && p.kind !== 'port')).find((p) => p);
    if (symbol || [...g.in, ...g.out].some(ground)) {
      // A supply is the same net on every sheet: the side without its symbol gets one.
      const kind = symbol?.kind ?? 'gnd', label = symbol?.name ?? 'GND';
      for (const [side, to] of [[g.in, sheet.id], [g.out, on]] as const) if (!side.some((r) => s.power.some((p) => p.id === r.split('.')[0] && p.kind === kind))) {
        const { p, d } = pins.get(side[0])!, there = sheetOf({ ...c, sch: s }, to), q = addPort(s, to, freeSpot(there, there.sch!, 'testpoint', { x: p.x + d.x, y: p.y + (kind === 'gnd' ? 1 : -1) }), 'IN');
        (q.kind = kind), (q.name = label), s.wires.push([side[0], `${q.id}.p`]);
      }
      continue;
    }
    const left = out <= mid, end = left ? near[0] : near[near.length - 1], net = [...g.in, ...g.out].map((r) => c.parts.find((p) => p.id === r.split('.')[0] && p.type === 'label')?.p.name).find((n) => n);
    const label = unused(portName(String(net ?? end.replace('.', '_'))).toUpperCase(), taken);
    taken.push(label);
    const x = left ? Math.floor(box[0]) - 4 : Math.ceil(box[2]) + 4;
    let y = Math.round(pins.get(end)!.p.y);
    while (spots.has(`${x},${y}`) || spots.has(`${x},${y - 1}`)) y++;
    spots.add(`${x},${y}`);
    const port = addPort(s, sheet.id, { x, y, rot: left ? 0 : 2 }, label);
    s.wires.push([end, `${port.id}.p`], [g.out[0], `${sheet.id}.${port.name}`]);
  }
  // The block stands in the middle of the room that is free now.
  const b = symbolOf(blockType(s, sheet)).body;
  (sheet.x = Math.round(mid - b[2] / 2)), (sheet.y = Math.round((box[1] + box[3] - b[3]) / 2));
  return { sch: s, id: sheet.id };
}

/** The contents of a sheet back on its parent, beside what is there; the ports become wires again. */
export function unpack(c: Circuit, id: string): Schematic {
  const s = structuredClone(c.sch!), up = where(s, id), inner = sheetOf({ ...c, sch: s }, id), outer = sheetOf({ ...c, sch: s }, up), sheet = s.sheets!.find((t) => t.id === id)!;
  const ports = s.power.filter((p) => p.kind === 'port' && where(s, p.id) === id), gone = new Set(ports.map((p) => p.id));
  const refs = new Set(symbols(inner, inner.sch!).map((q) => q.ref).filter((r) => !gone.has(r))), box = boxOf(inner, inner.sch!, refs);
  const others = symbols(outer, outer.sch!).filter((q) => q.ref !== id).map((q) => extent(q.sym, q.at)), w = box[2] - box[0], h = box[3] - box[1];
  let x = sheet.x, y = sheet.y;
  if (others.some((b) => b[0] < x + w + 1 && x - 1 < b[2] && b[1] < y + h + 1 && y - 1 < b[3])) y = Math.max(...others.map((b) => b[3])) + 4;
  const dx = Math.round(x - box[0]), dy = Math.round(y - box[1]);
  for (const b of s.bends ?? []) if (refs.has(b.wire[0].split('.')[0]) && refs.has(b.wire[1].split('.')[0])) b.pts = b.pts.map((p) => ({ x: p.x + dx, y: p.y + dy }));
  const groups = wireGroups(s), names = new Map<string, string[]>();
  for (const p of ports) (names.get(p.name) ?? names.set(p.name, []).get(p.name)!).push(`${p.id}.p`);
  const nets = [...names].map(([name, l]) => [...l, `${id}.${name}`].flatMap((r) => groups.find((g) => g.includes(r)) ?? []).filter((r) => !gone.has(r.split('.')[0]) && !r.startsWith(`${id}.`)));
  const dead = (r: string) => gone.has(r.split('.')[0]) || r.startsWith(`${id}.`);
  s.wires = s.wires.filter((v) => !v.some(dead));
  s.power = s.power.filter((p) => !gone.has(p.id));
  s.sheets = s.sheets!.filter((t) => t.id !== id);
  delete s.on?.[id];
  for (const r of gone) delete s.on?.[r];
  for (const r of refs) { put(s, r, up); const at = s.at[r] ?? s.power.find((p) => p.id === r) ?? s.sheets.find((t) => t.id === r); if (at) (at.x += dx), (at.y += dy); }
  for (const net of nets) join(s, [...new Set(net)]);
  return tidied(s);
}
/** Without empty lists, as a schematic of one sheet is kept. */
function tidied(s: Schematic): Schematic {
  if (!s.sheets?.length) delete s.sheets;
  if (s.on && !Object.keys(s.on).length) delete s.on;
  return s;
}
/** A sheet with all that is on it and under it, taken away: the ids of the parts that go with it. */
export function removeSheet(s: Schematic, id: string): string[] {
  const all = under(s, id), dead = new Set([...Object.keys(s.at), ...s.power.map((p) => p.id), ...(s.sheets ?? []).map((t) => t.id)].filter((r) => all.has(where(s, r)) || all.has(r))), parts = Object.keys(s.at).filter((r) => dead.has(r));
  // What the block joined outside stays joined.
  for (const pin of new Set(s.wires.flat().filter((r) => r.startsWith(`${id}.`)))) { const g = wireGroups(s).find((q) => q.includes(pin))!; s.wires = s.wires.filter((w) => !w.includes(pin)); join(s, g.filter((r) => r !== pin)); }
  s.wires = s.wires.filter((w) => !w.some((r) => dead.has(r.split('.')[0])));
  for (const r of parts) delete s.at[r];
  s.power = s.power.filter((p) => !dead.has(p.id));
  s.sheets = s.sheets?.filter((t) => !dead.has(t.id));
  for (const r of dead) delete s.on?.[r];
  tidied(s);
  return parts;
}

/** Places the symbols of one sheet anew. Its ports stand at the sides, supply labels above their pins. */
export function tidySheet(c: Circuit, on: string): Schematic {
  const s = c.sch!;
  if (!s.sheets?.length) return layout(c);
  const whole = schNets(c, s), view = sheetOf(c, on), v = view.sch!, keep = v.power.filter((p) => p.kind !== 'gnd');
  // The nets of the sheet, by the names they have in the whole circuit; pins of blocks and ports too.
  const all = netsWith(c, whole), nets: Nets = new Map();
  for (const p of view.parts) for (const pin of Object.keys(symbolOf(p.type).pins)) { const k = `${p.id}.${pin}`; nets.set(k, all(k)); }
  const gnd = v.power.find((p) => p.kind === 'gnd'), ground = gnd && all(`${gnd.id}.p`), flat: Circuit = { ...view, wires: [], sch: v };
  if (!view.parts.length) return s;
  const laid = layout(flat, nets, ground), base: Circuit = { ...flat, sch: laid }, pins = pinMap(symbols(base, { ...laid, power: [] }));
  const at = { ...laid.at }, box = boxOf(base, { ...laid, power: [] }, new Set(Object.keys(at))), extra: PartInst[] = [], taken = new Set<string>();
  for (const p of keep) {
    const net = all(`${p.id}.p`), first = [...pins].filter(([r]) => nets.get(r) === net).sort((a, b) => (p.kind === 'port' && dirWorld(p, 1, 0).x < 0 ? b[1].p.x - a[1].p.x : a[1].p.x - b[1].p.x))[0]?.[1];
    extra.push({ id: p.id, type: `#${p.kind}:${p.kind === 'port' ? p.name : ''}`, x: 0, y: 0, rot: 0, p: {} });
    nets.set(`${p.id}.p`, net);
    if (p.kind === 'vcc') { at[p.id] = { ...freeSpot({ ...base, sch: { ...laid, at, power: [] }, parts: [...view.parts, ...extra] }, { ...laid, at, power: [] }, 'testpoint', first ? { x: first.p.x + first.d.x, y: first.p.y - 2 } : { x: box[0], y: box[1] - 3 }), rot: 0 }; continue; }
    const right = dirWorld(p, 1, 0).x < 0, x = right ? Math.ceil(box[2]) + 4 : Math.floor(box[0]) - 4;
    let y = first ? first.p.y : Math.ceil(box[3]) + 2;
    while (taken.has(`${x},${y}`) || taken.has(`${x},${y - 1}`) || taken.has(`${x},${y + 1}`)) y++;
    taken.add(`${x},${y}`);
    at[p.id] = { x, y, rot: right ? 2 : 0 };
  }
  const done = rewire({ ...flat, parts: [...view.parts, ...extra] }, { at, power: [], wires: [] }, nets, ground);
  // Back into the whole: places of parts, blocks, ports and labels; grounds with ids nobody has.
  const out = structuredClone(s), here = (r: string) => where(s, r.split('.')[0]) === on, old = new Set(v.power.filter((p) => p.kind === 'gnd').map((p) => p.id));
  out.power = out.power.filter((p) => !old.has(p.id));
  for (const r of old) delete out.on?.[r];
  out.wires = out.wires.filter((w) => !here(w[0]));
  for (const [r, p] of Object.entries(at)) { const q = out.at[r] ?? out.power.find((x) => x.id === r) ?? out.sheets!.find((x) => x.id === r); if (q) { (q.x = p.x), (q.y = p.y), (q.rot = p.rot); if (p.flip) q.flip = true; else delete q.flip; } }
  const names = new Map<string, string>();
  for (const p of done.power) { let n = 1; while (out.power.some((q) => q.id === `$${n}`)) n++; names.set(p.id, `$${n}`); out.power.push({ ...p, id: `$${n}` }); put(out, `$${n}`, on); }
  // The new grounds count from $1 as well: a wire's second end is a ground when its number is one of theirs and it is made for it.
  const grounds = new Set(done.power.map((p) => p.id));
  for (const [a, b] of done.wires) { const [id] = b.split('.'), isGround = grounds.has(id) && ground !== undefined && nets.get(a) === ground; out.wires.push([a, isGround ? `${names.get(id)}.p` : b]); }
  return out;
}
/** The net of any pin of a schematic: of parts, blocks, ports and power symbols. */
export function netsWith(c: Circuit, parts: Nets) {
  const s = c.sch!, extra = (s.sheets ?? []).map((b): PartInst => ({ id: b.id, type: blockType(s, b), x: 0, y: 0, rot: 0, p: {} })), power = s.power.map((p): PartInst => ({ id: p.id, type: `#port:${p.name}`, x: 0, y: 0, rot: 0, p: {} }));
  const n = schNets({ ...c, parts: [...c.parts, ...extra, ...power] }, s);
  return (ref: string) => n.get(ref) ?? parts.get(ref) ?? ref;
}
