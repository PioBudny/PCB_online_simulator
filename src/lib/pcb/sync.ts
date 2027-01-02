// The schematic and the board side by side: what differs between them, and the schematic carried over to the board. Parts
// belong together by their names (R1, U2). What is only on a board (connectors for the cables of instruments, test
// points, mounting holes) is no difference.
import { tr } from '../i18n';
import type { Param } from '../parts/types';
import { designator, newPart, syncEnds, type Circuit, type PartInst } from '../circuit';
import { addWire } from '../editor';
import { circuitNets, netOf } from '../nets';
import { specOn } from '../bom';
import { PART } from '../parts';
import { area, nearestFree, placeNew } from '../place';
import { schNets, Joint } from '../schematic/netlist';
import { connect, disconnect, removeSymbol, syncSchematic } from '../schematic/layout';
import { tidySheet } from '../schematic/sheets';
import { schPins } from '../schematic/symbols';
import { formatSI } from '../units';
import { autoplace } from './autoplace';
import { caseName, dressed, fits, footprintOf, offBoard } from './footprints';
import { nextId, snap, type Net } from './types';

export type Difference =
  /** A part that only one of the two has. */
  | { kind: 'missing' | 'extra'; part: string }
  /** Another type or setting: the schematic's and the board's. */
  | { kind: 'type'; part: string; sch: string; pcb: string }
  | { kind: 'value'; part: string; key: string; label: string; sch: string; pcb: string }
  /** Pins joined in the schematic whose board nets are apart (one list for each), and pins of the board's net that the
   *  schematic keeps apart. */
  | { kind: 'open' | 'joined'; net: string; pins: string[][] };

/** A connector, test point or hole: on a board of its own right. */
const boardOnly = (type: string) => PART[type]?.group === 'Connectors' && type !== 'jumper';
const inSch = (p: PartInst) => !!PART[p.type] && p.type !== 'label' && PART[p.type].only !== 'pcb';

/** Settings that make another part of it; what one does while it runs (a pressed button, a knob) is left out. */
const RUNTIME = new Set(['pressed', 'on', 'power', 'position', 'wiper', 'run', 'x', 'y']);
/** What is measured with, not built in. */
const TOOL = /^(multimeter|scope|generator|logicprobe|probe|psu)$/;
function shown(spec: Param | undefined, v: unknown) {
  if (!spec) { const s = String(v ?? '').trim(); return s.length > 24 ? `${s.slice(0, 22)}…` : s; }
  if ('options' in spec) return tr(spec.options.find(([o]) => o === v)?.[1] ?? String(v));
  return spec.unit ? formatSI(+(v as number), spec.unit) : `${Math.round(+(v as number) * 100)}%`;
}
function settings(a: PartInst, b: PartInst) {
  if (TOOL.test(a.type)) return [];
  const def = PART[a.type], out: { label: string; key: string; sch: string; pcb: string }[] = [];
  for (const key of [...Object.keys(def.params), ...Object.keys(def.texts ?? {})]) {
    if (RUNTIME.has(key) || a.p[key] === b.p[key]) continue;
    const spec = def.params[key];
    if (spec?.hidden) continue;
    out.push({ key, label: spec?.label ?? (key === 'label' || key === 'text' ? 'Text' : 'Program'), sch: shown(spec, a.p[key]), pcb: shown(spec, b.p[key]) });
  }
  // A case chosen on the schematic; without one the board says what case it is.
  if (a.fp && !offBoard(a.type) && a.fp !== b.fp) out.push({ key: 'fp', label: 'Case', sch: caseName(footprintOf({ type: a.type, fp: a.fp })), pcb: caseName(footprintOf({ type: b.type, fp: b.fp })) });
  return out;
}

/** Every pin's net on the board: the declared nets and what copper and cables join. */
export function boardNets(c: Circuit) {
  const physical = circuitNets(c), j = new Joint();
  for (const n of c.pcb!.nets) for (const p of n.pins) j.join(`d:${n.id}`, netOf(physical, p));
  return (pin: string) => j.find(netOf(physical, pin));
}

/** Names of supplies: +5V, 3V3, VCC, VDD… A symbol with another name on it (BUS_P) is a signal. */
const SUPPLY = /^([+\-−]?\d|[+\-−]V|[AD]?V(CC|DD|SS|EE|BAT|IN|OUT|BUS|SYS|M|PP|IO|MOT)?([\d_+\-. ]|$)|[ADP]?GND|PWR|POWER|SUPPLY|BAT|MAINS)/i;
/** The name a net of the schematic has: that of its label or power symbol, else none. */
export function namesOf(sch: Circuit) {
  const raw = schNets(sch, sch.sch!), join = new Joint();
  // Labels of the same name are one net.
  const at = (p: PartInst) => raw.get(`${p.id}.${PART.label.pins[0].id}`);
  for (const p of sch.parts) if (p.type === 'label' && at(p)) join.join(`l:${p.p.name}`, at(p)!);
  const nets = new Map([...raw].map(([pin, n]) => [pin, join.find(n)])), out = new Map<string, { name: string; cls?: string }>(), s = sch.sch!;
  const j = new Map<string, string>(); // power symbol → net
  for (const [a, b] of s.wires) for (const [p, q] of [[a, b], [b, a]]) if (p.startsWith('$')) { const n = nets.get(q); if (n) j.set(p.split('.')[0], n); }
  for (const p of s.power) if (p.kind !== 'port') { const n = j.get(p.id); if (n) out.set(n, { name: p.name || (p.kind === 'gnd' ? 'GND' : 'VCC'), ...((p.kind === 'gnd' || SUPPLY.test(p.name || 'VCC')) && { cls: 'power' }) }); }
  for (const p of sch.parts) if (p.type === 'label') { const n = nets.get(`${p.id}.${PART.label.pins[0].id}`); if (n && !out.has(n)) out.set(n, { name: String(p.p.name || p.id) }); }
  // The names of ports, those nearest to the first sheet first.
  for (const p of [...s.power].filter((q) => q.kind === 'port').sort((a, b) => (s.on?.[a.id] ?? '').localeCompare(s.on?.[b.id] ?? ''))) { const n = j.get(p.id); if (n && !out.has(n)) out.set(n, { name: p.name }); }
  return { nets, names: out };
}

/** Parts from files of another program: the schematic's has a symbol, the board's only its pads. They are one when the pins fit. */
const alike = (p: PartInst, q: PartInst) => p.type !== q.type && !!PART[p.type].imported && !!PART[q.type]?.imported && PART[p.type].pins.every((a) => a.does === 'not in the symbol' || PART[q.type].pins.some((b) => b.id === a.id));

/** What differs. An empty list: the board is the schematic's. */
export function compare(sch: Circuit, pcb: Circuit): Difference[] {
  const out: Difference[] = [], board = new Map(pcb.parts.map((p) => [p.id, p])), plan = sch.parts.filter(inSch), ids = new Set(plan.map((p) => p.id));
  const both = new Set<string>();
  for (const p of plan) {
    const q = board.get(p.id);
    if (!q || (q.type !== p.type && boardOnly(q.type) && !boardOnly(p.type))) { out.push({ kind: 'missing', part: p.id }); continue; }
    if (alike(p, q)) { both.add(p.id); continue; }
    if (q.type !== p.type) { out.push({ kind: 'type', part: p.id, sch: PART[p.type].name, pcb: PART[q.type].name }); continue; }
    both.add(p.id);
    for (const s of settings(p, q)) out.push({ kind: 'value', part: p.id, key: s.key, label: s.label, sch: s.sch, pcb: s.pcb });
  }
  for (const q of pcb.parts) if (PART[q.type] && !ids.has(q.id) && !boardOnly(q.type)) out.push({ kind: 'extra', part: q.id });

  const { nets, names } = namesOf(sch), there = boardNets(pcb), merged = new Map<string, Map<string, string[]>>(), split = new Map<string, Map<string, string[]>>();
  const add = (m: Map<string, Map<string, string[]>>, a: string, b: string, pin: string) => { const x = m.get(a) ?? m.set(a, new Map()).get(a)!; (x.get(b) ?? x.set(b, []).get(b)!).push(pin); };
  for (const [pin, net] of nets) if (both.has(pin.split('.')[0])) { add(split, net, there(pin), pin); add(merged, there(pin), net, pin); }
  const title = (pin: string) => pcb.pcb!.nets.find((n) => n.pins.includes(pin))?.name;
  const sorted = (m: Map<string, string[]>) => [...m.values()].map((l) => l.sort()).sort((a, b) => b.length - a.length || (a[0] < b[0] ? -1 : 1));
  for (const [net, by] of split) if (by.size > 1) { const pins = sorted(by); out.push({ kind: 'open', net: names.get(net)?.name ?? title(pins[0][0]) ?? pins[0][0], pins }); }
  for (const [, by] of merged) if (by.size > 1) { const pins = sorted(by); out.push({ kind: 'joined', net: title(pins[0][0]) ?? pins[0][0], pins }); }
  return out;
}

/** What is no difference, but good to know: parts that are only on the board (connectors, holes), and cases that are not
 *  those the schematic says. */
export function remarks(sch: Circuit, pcb: Circuit): { own: string[]; cases: string[] } {
  const plan = new Map(sch.parts.map((p) => [p.id, p]));
  return {
    own: pcb.parts.filter((p) => boardOnly(p.type) && !plan.has(p.id)).map((p) => p.id),
    cases: pcb.parts.flatMap((q) => {
      const p = plan.get(q.id), pins = PART[q.type]?.pins.length ?? 0;
      if (!p || p.type !== q.type || pins < 3 || offBoard(q.type)) return [];
      if (p.fp) return []; // that is a difference
      const [a, b] = [specOn(p).pkg, specOn(q).pkg];
      return a && b && a !== b ? [`${q.id} (${a} → ${b})`] : [];
    }),
  };
}

/** Names a difference: what is not ticked in the window stays as it is on the board. */
export const keyOf = (d: Difference) => ('pins' in d ? `${d.kind}:${d.pins.flat().sort().join(',')}` : `${d.kind}:${d.part}${'key' in d ? `:${d.key}` : ''}`);

export type Transfer = { circuit: Circuit; added: string[]; gone: string[]; changed: string[] };
/** The board with the schematic's parts, values and connections. Parts that are there stay where they are, and so do the
 *  tracks. `remove`: parts the schematic does not have are taken off (all, or those of the list). `skip`: differences that stay as
 *  they are, by `keyOf`. */
export function transfer(sch: Circuit, pcb: Circuit, o: { remove?: boolean | ReadonlySet<string>; smd?: boolean; skip?: ReadonlySet<string> } = {}): Transfer {
  const c: Circuit = structuredClone(pcb), b = c.pcb!, skip = o.skip ?? new Set<string>();
  const plan = sch.parts.filter((p) => inSch(p) && !skip.has(`missing:${p.id}`)), ids = new Set(sch.parts.filter(inSch).map((p) => p.id));
  const added: string[] = [], gone: string[] = [], changed: string[] = [], blank = !c.parts.some((p) => !offBoard(p.type));

  // A connector made for a cable gives way when the schematic has a part of that name.
  for (const q of c.parts) if (ids.has(q.id) && boardOnly(q.type) && !boardOnly(plan.find((p) => p.id === q.id)?.type ?? q.type)) {
    let n = 1;
    const l = designator(q.type);
    while (ids.has(`${l}${n}`) || c.parts.some((p) => p.id === `${l}${n}`)) n++;
    const from = q.id, to = `${l}${n}`, ref = (r?: string) => (r?.startsWith(`${from}.`) ? to + r.slice(from.length) : r);
    q.id = to;
    for (const w of c.wires) (w.a.on = ref(w.a.on)), (w.b.on = ref(w.b.on));
    for (const net of b.nets) net.pins = net.pins.map((r) => ref(r)!);
  }
  if (o.remove) for (const q of [...c.parts]) if (!ids.has(q.id) && !boardOnly(q.type) && (o.remove === true || o.remove.has(q.id))) { gone.push(q.id); c.parts = c.parts.filter((p) => p !== q); }

  const fresh: PartInst[] = [];
  for (const p of plan) {
    const k = c.parts.findIndex((q) => q.id === p.id), made: PartInst = { id: p.id, type: p.type, x: 0, y: 0, rot: 0, p: structuredClone(p.p), ...(p.fp && { fp: p.fp }), ...(p.buy && { buy: { ...p.buy } }) };
    const dress = (q: PartInst) => (o.smd === false || q.fp ? q : dressed(q));
    if (k < 0) { fresh.push(dress(made)); continue; }
    const q = c.parts[k];
    if (q.type === p.type) {
      const list = settings(p, q), kept = list.filter((s) => skip.has(`value:${p.id}:${s.key}`)).map((s) => s.key);
      if (list.length > kept.length) changed.push(p.id);
      const run = Object.fromEntries(Object.entries(q.p).filter(([key]) => RUNTIME.has(key) || kept.includes(key)));
      q.p = { ...made.p, ...run };
      if (p.fp && !kept.includes('fp') && p.fp !== q.fp) { delete q.pads; c.parts[k] = { ...q, fp: p.fp }; }
    } else if (alike(p, q) || skip.has(`type:${p.id}`)) {
      continue;
    } else {
      changed.push(p.id);
      const next = dress(made);
      c.parts[k] = { ...next, x: q.x, y: q.y, rot: q.rot, ...(q.side && { side: q.side }), ...(!p.fp && q.fp && fits(p.type, q.fp) && { fp: q.fp }) };
    }
  }
  // The new ones side by side where there is room; an empty board is arranged as a whole.
  for (const p of fresh) {
    let at = placeNew(c, p.type, p.p, o.smd !== false);
    if (p.fp && p.fp !== at.fp) { at = { ...at, fp: p.fp }; at = nearestFree(c, at, 12) ?? at; }
    c.parts.push({ ...at, id: p.id });
    added.push(p.id);
  }

  // Nets: those of the schematic, each with the id, class and areas of the board's net that shares the most pins with it.
  const { nets, names } = namesOf(sch), groups = new Map<string, string[]>();
  // Connections that are to stay as they are on the board: their pins go by the board's nets.
  for (const s of skip) if (/^(open|joined):/.test(s)) for (const r of s.slice(s.indexOf(':') + 1).split(',')) nets.delete(r);
  const pinsNow = new Set(c.parts.flatMap((p) => PART[p.type].pins.map((q) => `${p.id}.${q.id}`)));
  for (const r of [...nets.keys()]) if (!pinsNow.has(r)) nets.delete(r);
  for (const [pin, net] of nets) if (c.parts.some((p) => p.id === pin.split('.')[0])) (groups.get(net) ?? groups.set(net, []).get(net)!).push(pin);
  const typeOf = (ref: string) => c.parts.find((p) => p.id === ref.slice(0, ref.lastIndexOf('.')))!.type, onBoard = (ref: string) => !offBoard(typeOf(ref));
  const live = new Set(c.parts.flatMap((p) => PART[p.type].pins.map((q) => `${p.id}.${q.id}`))), before = b.nets, taken = new Set<string>(), next: Net[] = [];
  const connector = (type: string) => { const p = newPart(c, type, 0, 0), at = placeNew(c, type, {}, false); c.parts.push({ ...at, id: p.id }); added.push(p.id); return p.id; };

  // What stands beside the board gets a connector for its cables, unless they are there.
  const wired = circuitNets(c);
  for (const p of [...c.parts].filter((q) => offBoard(q.type))) {
    const used = PART[p.type].pins.map((q) => `${p.id}.${q.id}`).filter((r) => (groups.get(nets.get(r) ?? '') ?? []).length > 1);
    // A cable that leads into another net of the schematic is taken off.
    const right = (r: string) => (groups.get(nets.get(r)!) ?? []).some((x) => x !== r && netOf(wired, x) === netOf(wired, r)) || (before.some((n) => n.pins.some((x) => netOf(wired, x) === netOf(wired, r)) && n.pins.some((x) => nets.get(x) === nets.get(r))));
    const wrong = used.filter((r) => !right(r)), lines = new Map(wrong.map((r) => [r, c.wires.filter((w) => w.a.on === r || w.b.on === r)]));
    for (const [r, l] of lines) {
      const other = l.map((w) => (w.a.on === r ? w.b.on! : w.a.on!)), spare = other.find((x) => !nets.has(x) && live.has(x) && !before.some((n) => n.pins.length > 1 && n.pins.includes(x)));
      if (spare) { groups.get(nets.get(r)!)!.push(spare); lines.delete(r); } // a connector that waits to be joined
      else c.wires = c.wires.filter((w) => !l.includes(w));
    }
    const left = wrong.filter((r) => lines.has(r));
    const probes = ['multimeter', 'scope', 'generator', 'logicprobe', 'probe'].includes(p.type) || left.length === 1 || left.length > 8;
    const j = !probes && left.length ? connector(left.length === 2 ? 'screw2' : left.length === 3 ? 'screw3' : left.length === 4 ? 'screw4' : left.length <= 4 ? 'header4' : left.length <= 6 ? 'header6' : 'header8') : '';
    left.forEach((r, i) => {
      const group = groups.get(nets.get(r)!)!, to = probes ? (group.find((x) => typeOf(x) === 'testpoint') ?? `${connector('testpoint')}.p`) : `${j}.${i + 1}`;
      if (!group.includes(to)) group.push(to);
      addWire(c, { x: 0, y: 0, on: r }, { x: 0, y: 0, on: to, pad: true });
    });
  }
  // Connectors that are there stay on the net their cable or copper is on.
  const wires = circuitNets(c);
  for (const [, group] of groups) {
    const mine = new Set(group.map((r) => netOf(wires, r)));
    for (const p of c.parts) if (boardOnly(p.type) && !ids.has(p.id)) for (const q of PART[p.type].pins) { const r = `${p.id}.${q.id}`; if (!group.includes(r) && mine.has(netOf(wires, r))) group.push(r); }
  }
  const extra = (n: Net) => n.pins.filter((r) => live.has(r) && !nets.has(r));
  const list = [...groups].map(([key, pins]) => ({ key, pins: [...new Set(pins)].filter(onBoard) })).filter((g) => g.pins.length > 1 || names.has(g.key));
  const share = (n: Net, pins: string[]) => n.pins.filter((r) => pins.includes(r)).length;
  for (const g of list.sort((p, q) => q.pins.length - p.pins.length)) {
    const from = before.filter((n) => !taken.has(n.id)).map((n) => ({ n, k: share(n, g.pins) })).filter((x) => x.k).sort((p, q) => q.k - p.k)[0]?.n;
    if (from) taken.add(from.id);
    const label = names.get(g.key), cls = from?.cls ?? label?.cls;
    next.push({ id: from?.id ?? '', name: label?.name ?? (from && !next.some((n) => n.name === from.name) ? from.name : ''), pins: g.pins, ...(cls && { cls }) });
  }
  // Pins only the board has keep their net.
  const placed = new Set(next.flatMap((n) => n.pins));
  for (const n of before) {
    const pins = extra(n).filter((r) => !placed.has(r)), home = next.find((q) => q.id === n.id);
    if (home) home.pins.push(...pins);
    else if (pins.length > 1 || b.zones.some((z) => z.net === n.id)) next.push({ ...n, pins });
  }
  for (const n of next) if (!n.id) n.id = nextId([...before, ...next.filter((q) => q.id)], 'n');
  const used = new Set<string>();
  let no = 0;
  for (const n of next) {
    let name = n.name || '';
    if (!name) do name = `N${++no}`; while (next.some((q) => q.name === name));
    for (let k = 2, base = name; used.has(name); k++) name = `${base}_${k}`;
    used.add((n.name = name));
  }
  b.nets = next;

  if (blank && fresh.some((p) => !offBoard(p.type))) {
    const g = autoplace(c, { keepSize: false });
    let s = g.next();
    while (!s.done) s = g.next();
    c.parts = s.value.parts;
    if (!b.shape && !b.cuts?.length) (b.w = Math.max(s.value.w, 4)), (b.h = Math.max(s.value.h, 4));
  } else {
    // Room for parts that lie beside the board.
    const right = Math.max(...c.parts.filter((p) => !offBoard(p.type)).map((p) => area(p).x1), 0);
    if (right > b.w && right + 1 <= 200 && !b.shape) b.w = snap(Math.ceil(right + 1));
  }
  syncEnds(c);
  return { circuit: c, added, gone, changed };
}

/** The other way: the schematic with what was changed on the board (values, types, cases, parts, connections). Symbols and wires
 *  that fit stay as they are. `skip`: as in `transfer`. */
export function carryBack(sch: Circuit, pcb: Circuit, skip: ReadonlySet<string> = new Set()): Transfer {
  const c: Circuit = structuredClone(sch), s = c.sch!, added: string[] = [], gone: string[] = [], changed: string[] = [], there = new Map(pcb.parts.map((p) => [p.id, p])), list = compare(sch, pcb).filter((d) => !skip.has(keyOf(d)));
  const used = new Set(s.wires.flat());
  for (const d of list) {
    if ('pins' in d) continue;
    const q = there.get(d.part), k = c.parts.findIndex((p) => p.id === d.part);
    if (d.kind === 'extra' && q) c.parts.push({ id: q.id, type: q.type, x: 0, y: 0, rot: 0, p: structuredClone(q.p), ...(q.buy && { buy: { ...q.buy } }) }), added.push(q.id);
    else if (d.kind === 'missing' && k >= 0) { removeSymbol(s, d.part, schPins(c.parts[k].type)); delete s.on?.[d.part]; c.parts.splice(k, 1), gone.push(d.part); }
    else if (q && k >= 0) {
      const p = c.parts[k];
      if (!changed.includes(d.part)) changed.push(d.part);
      if (d.kind === 'type') c.parts[k] = { ...p, type: q.type, p: structuredClone(q.p), fp: undefined };
      else if (d.kind === 'value') { if (d.key === 'fp') p.fp = q.fp; else p.p = { ...p.p, [d.key]: q.p[d.key] }; }
      if (!c.parts[k].fp) delete c.parts[k].fp;
    }
  }
  // Wires of pins another type does not have go.
  c.sch = syncSchematic(c);
  // The connections, as they differ now: new parts are joined with the rest.
  const mine = new Set(c.parts.flatMap((p) => schPins(p.type).map((pin) => `${p.id}.${pin}`)));
  for (let again = 0; again < 3; again++) {
    const left = compare(c, pcb).filter((d): d is Extract<Difference, { pins: string[][] }> => 'pins' in d && !skip.has(keyOf(d)));
    if (!left.length) break;
    for (const d of left.filter((x) => x.kind === 'open')) for (const g of d.pins.slice(1)) {
      const pins = g.filter((r) => mine.has(r));
      for (const r of pins) disconnect(c.sch, r);
      for (const r of pins.slice(1)) connect(c.sch, pins[0], r);
    }
    for (const d of left.filter((x) => x.kind === 'joined')) for (const g of d.pins.slice(1)) if (mine.has(g[0]) && mine.has(d.pins[0][0])) connect(c.sch, d.pins[0][0], g[0]);
  }
  // Grounds and labels that lost their wire.
  const now = new Set(c.sch.wires.flat());
  c.sch.power = c.sch.power.filter((p) => now.has(`${p.id}.p`) || !used.has(`${p.id}.p`));
  if (!sch.parts.length) c.sch = tidySheet(c, '');
  return { circuit: c, added, gone, changed };
}
