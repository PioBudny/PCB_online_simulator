// Reads a KiCad schematic (`.kicad_sch`, versions 6 and later), with the files of its sheets: the parts with their values and cases,
// what its wires and labels join, and about where everything stands. The wires themselves are drawn again by this editor's own router.
import { boughtAs } from '../bom';
import { emptyDoc, type Doc, type PartInst, type Pt } from '../circuit';
import { FileError } from '../files';
import { tr } from '../i18n';
import { libraryPart, plainFootprint } from '../library-part';
import { kindOf, modelOfSymbol, type Found } from '../library-models';
import { addParts } from '../partfile';
import { spiceNumber } from '../partfile/spice';
import { PART } from '../parts';
import type { Params } from '../parts/types';
import type { FpFile } from '../pcb/ownfp';
import { footprintsOf } from '../pcb/footprints';
import { Joint } from '../schematic/netlist';
import { freeSpot } from '../schematic/layout';
import { portName, portsOf } from '../schematic/sheets';
import { extent, powerSym, symbolOf, toWorld } from '../schematic/symbols';
import type { Place, Power, Schematic } from '../schematic/types';
import { all, buyOf, isList, num, one, parseLists, points, word, type Node } from './kicad';
import { symbolFrom, type KiSymbol } from './kicad-lib';
import { libraryName } from './kicad-out';
import { padNumbers } from './kicad-sch';
import { valueOf } from './match';

export type SchReport = { name: string; parts: number; known: number; own: string[]; notes: string[] };
const MOST = { parts: 1000, sheets: 60, power: 3000 };
/** Steps of the grid here for 0.1 inch there: the symbols here are longer than KiCad's. */
const WIDER = 1.5, G = 2.54;
/** `lane`: a point that is on no wire of the drawing (a net of a bus). */
type Spot = Pt & { lane?: number };
const key = (p: Spot) => `${Math.round(p.x * 100)},${Math.round(p.y * 100)}${p.lane ? `,${p.lane}` : ''}`;
const pt = (n: Node | undefined): Pt => ({ x: num(n, 1), y: num(n, 2) });
const prop = (n: Node, name: string) => word(all(n, 'property').find((p) => word(p) === name), 2);
const yes = (n: Node | undefined) => !!n && word(n) !== 'no';
const bare = (path: string) => path.replace(/^.*[\\/]/, '').toLowerCase();

/** A name of a net as it can be written here; a line above it (`~{RESET}`) becomes an n before it. */
const netName = (s: string) => s.replace(/~\{([^}]*)\}/g, 'n$1').replace(/\{slash\}/g, '-').replace(/[^\w+\-.]/g, '_').slice(0, 16) || 'NET';
const isGround = (name: string) => /^(.?GND|GND.*|VSS.?|0V|EARTH|CHASSIS)$/i.test(name);

/** The nets of a bus by its name: `D[0..7]`, `{SCL SDA}`, `USB{DP DM}`; null for the name of one net. `also`: names given to groups. */
export function busNets(name: string, also: Map<string, string[]> = new Map(), depth = 0): string[] | null {
  const v = /^(.*?)\[(\d+)\.\.(\d+)\](.*)$/.exec(name);
  if (v) { const [a, b] = [Math.min(+v[2], +v[3]), Math.max(+v[2], +v[3])]; return Array.from({ length: Math.min(256, b - a + 1) }, (_, k) => `${v[1]}${a + k}${v[4]}`); }
  const g = /^(|.*[^~_^])\{(.*)\}$/.exec(name);
  if (!g || depth > 4) return null;
  return g[2].split(/\s+/).filter(Boolean).flatMap((m) => also.get(m)?.flatMap((q) => busNets(q, also, depth + 1) ?? [q]) ?? busNets(m, also, depth + 1) ?? [m]).map((m) => (g[1] ? `${g[1]}.${m}` : m));
}

/** Where a point of a symbol (y up, as in its library) is on the sheet. */
function placed(s: Node, p: Pt): Pt {
  const at = one(s, 'at'), a = (num(at, 3) * Math.PI) / 180, m = word(one(s, 'mirror'));
  let [x, y] = [p.x, -p.y];
  [x, y] = [x * Math.cos(a) + y * Math.sin(a), -x * Math.sin(a) + y * Math.cos(a)];
  if (m.includes('x')) y = -y;
  if (m.includes('y')) x = -x;
  return { x: num(at, 1) + x, y: num(at, 2) + y };
}

/** Pins of one unit of a symbol, where the library has them. */
function pinsOf(lib: Node, unit: number, style: number): { num: string; name: string; type: string; at: Pt; hidden: boolean }[] {
  return all(lib, 'symbol').flatMap((s) => {
    const m = /_(\d+)_(\d+)$/.exec(word(s));
    if (!m || (+m[1] && +m[1] !== unit) || (+m[2] && +m[2] !== style)) return [];
    return all(s, 'pin').map((p) => ({ num: word(one(p, 'number')), name: word(one(p, 'name')), type: word(p), at: pt(one(p, 'at')), hidden: p.includes('hide') || word(one(p, 'hide')) === 'yes' }));
  });
}

/** One of the simulator's parts for a symbol, or an approximate model, by its library, its letters and the value written on it. */
function found(s: KiSymbol, lib: string, value: string): { s: KiSymbol; lib: string; m: Found } {
  const named = { ...s, name: value || s.name, description: `${s.description} ${value}` }, kind = kindOf(s), two = s.pins.length === 2;
  const tries: [KiSymbol, string][] = [[s, lib], [s, kind], [named, lib], [named, kind], ...(two && /^[RCL]$/.test(s.ref) ? [[{ ...s, source: 'file' }, 'Device'] as [KiSymbol, string]] : []),
    // Plain devices under names of other libraries.
    ...(s.pins.length === 3 && /^(RV|VR|P|POT)$/.test(s.ref) && /pot/i.test(s.name) ? [[{ ...s, name: 'R_Potentiometer' }, 'Device'] as [KiSymbol, string]] : []), ...(two && /^(X|Y)$/.test(s.ref) && /cryst|quar|xtal/i.test(s.name) ? [[{ ...s, name: 'Crystal' }, 'Device'] as [KiSymbol, string]] : [])];
  const got = tries.map(([q, l]) => ({ s: q, lib: l, m: modelOfSymbol(q, l) }));
  return got.find((g) => g.m.how === 'own') ?? got.find((g) => g.m.how === 'like') ?? got[0];
}

/** The value in a text, also inside a part's name ("R1206_10K_1%"). */
function written(text: string, kind: 'R' | 'C' | 'L'): number | null {
  const unit = kind === 'C' ? /^[\d.]+[pnuµμm]F?$/i : kind === 'L' ? /^[\d.]+[nuµμm]H?$/i : /^[\d.]+(?:[kKMR]\d*|ohms?|Ω)$/;
  return valueOf(text, kind) ?? text.split(/[\s_,/-]+/).filter((w) => unit.test(w)).map((w) => valueOf(kind === 'R' ? w : w.replace(/[A-Z]+$/, (l) => l.toLowerCase().replace('f', 'F').replace('h', 'H')), kind)).find((v) => v) ?? null;
}
/** Numbers brought into the range a part can be set to. */
const within = (type: string, p: Params): Params => Object.fromEntries(Object.entries(p).map(([k, v]) => { const q = PART[type].params[k]; return [k, typeof v === 'number' && q && 'range' in q ? Math.min(q.range[1], Math.max(q.range[0], v)) : v]; }));
/** The value written on a part, for the one the simulator has. */
function valued(type: string, p: Params, value: string): Params {
  const set = (k: string, v: number | null) => { const q = PART[type].params[k]; return v === null || !(v > 0) || !q ? p : { ...p, ...within(type, { [k]: v }) }; };
  const volts = /(\d+(?:\.\d+)?)\s*V/i.exec(value)?.[1];
  switch (type) {
    case 'resistor': return set('resistance', written(value, 'R'));
    case 'potentiometer': return set('rTotal', written(value, 'R'));
    case 'capacitor': case 'electrolytic': case 'film': case 'supercap': return set('capacitance', written(value, 'C'));
    case 'inductor': return set('inductance', written(value, 'L'));
    case 'fuse': return set('rating', +(/([\d.]+)\s*A/i.exec(value)?.[1] ?? 0) || null);
    case 'zener': return set('vz', +(volts ?? 0) || null);
    case 'psu': return set('voltage', +(volts ?? /\d+(\.\d+)?/.exec(value)?.[0] ?? 0) || null);
    case 'led': { const c = ['red', 'green', 'blue', 'yellow', 'white', 'orange'].find((w) => new RegExp(w, 'i').test(value)), q = PART.led.params.color; return c && q && 'options' in q && q.options.some(([v]) => v === c) ? { ...p, color: c } : p; }
    case 'crystal': {
      const f = /(\d+(?:\.\d+)?)\s*([kM])/i.exec(value), hz = f ? +f[1] * (/k/i.test(f[2]) ? 1e3 : 1e6) : 0;
      const m = PART.crystal.models?.find((q) => { const g = /([\d.]+) ([kM])/.exec(q.name); return g && Math.abs(+g[1] * (g[2] === 'k' ? 1e3 : 1e6) - hz) < hz * 1e-3; });
      return m && hz ? { ...p, model: m.id } : p;
    }
  }
  return p;
}

type Part = { inst: PartInst; on: string; pins: Record<string, string>; units: { num: string; at: Pt }[] };
type Flag = { at: Spot; name: string; kind: 'net' | 'local' | 'port' };
type Page = { id: string; node: Node; name: string };

/** The files by name; `legs`: which pin here each numbered pin there is ("R1.1": "R1.a"); `foot`: gives a footprint of KiCad's library ("library:name"). The first sheet is the one no other names. */
export async function readSchematic(files: { name: string; text: string }[], foot?: (id: string) => Promise<FpFile>): Promise<{ doc: Doc; report: SchReport; legs: Map<string, string> }> {
  const tops = new Map<string, Node>();
  for (const f of files) { const n = parseLists(f.text).find((x): x is Node => isList(x) && x[0] === 'kicad_sch'); if (n) tops.set(bare(f.name), n); }
  if (!tops.size) throw new FileError(files.some((f) => /^EESchema/.test(f.text)) ? tr('This schematic is from KiCad 5 or older. Open it in a newer KiCad, save it, and open it here again.') : tr('This is not a KiCad schematic.'));
  const fileOf = (s: Node) => prop(s, 'Sheetfile') || prop(s, 'Sheet file'), under = new Set([...tops.values()].flatMap((n) => all(n, 'sheet').map((s) => bare(fileOf(s)))));
  const first = [...tops.keys()].find((n) => !under.has(n)) ?? [...tops.keys()][0], root = tops.get(first)!;

  const sch: Schematic = { at: {}, power: [], wires: [] }, parts: Part[] = [], notes: string[] = [], missing = new Set<string>(), ids = new Set<string>(), on: Record<string, string> = {};
  const older = new Map(all(one(root, 'symbol_instances') ?? [], 'path').map((p) => [word(p), { ref: word(one(p, 'reference')), unit: num(one(p, 'unit')) || 1 }]));
  const feet = new Map<string, FpFile | null>(), wantFoot = async (id: string) => { if (!feet.has(id)) feet.set(id, null), await foot!(id).then((f) => feet.set(id, f), () => {}); };
  const spot = (p: Pt) => ({ x: Math.round((p.x / G) * WIDER), y: Math.round((p.y / G) * WIDER) });
  const led = new Set<string>(); // pins far from their symbol that have their label
  let sheetNo = 0, powerNo = 0, left = 0, odd = 0;
  const offs: string[] = [], bodies = new Map<string, Part>();

  // The footprints first, all at once: the cases of the parts here are known, the others come from KiCad's server.
  const every = [...tops.values()].flatMap((n) => all(n, 'symbol')), ownNames = new Set(['resistor', 'capacitor', 'led', 'inductor', 'diode', 'electrolytic'].flatMap((type) => footprintsOf(type).map((f) => libraryName({ id: 'X1', type, x: 0, y: 0, rot: 0, p: PART[type].defaults, fp: f.id }))));
  if (foot) await Promise.all([...new Set(every.map((s) => prop(s, 'Footprint')))].filter((id) => /^[\w.-]+:[^\s/]+$/.test(id) && !ownNames.has(id)).slice(0, 300).map(wantFoot));

  const groups = new Map([...tops.values()].flatMap((t) => all(t, 'bus_alias')).map((a) => [word(a), (one(a, 'members') ?? []).slice(1).filter((m): m is string => typeof m === 'string')]));

  const page = async (p: Page, path: string, depth: number): Promise<void> => {
    const libs = new Map(all(one(p.node, 'lib_symbols') ?? [], 'symbol').map((s) => [word(s), s])), made = new Map<string, KiSymbol>();
    const j = new Joint(), pins: { ref: string; at: Spot }[] = [], away: { ref: string; at: Pt; on: string }[] = [], flags: Flag[] = [];
    const put = (id: string) => p.id && (on[id] = p.id);

    for (const s of all(p.node, 'symbol')) {
      const libId = word(one(s, 'lib_id')), lib = libs.get(word(one(s, 'lib_name')) || libId) ?? libs.get(libId);
      if (!lib) { odd++; continue; }
      const uuid = word(one(s, 'uuid')), said = all(one(s, 'instances') ?? [], 'project').flatMap((q) => all(q, 'path')).find((q) => word(q) === path) ?? undefined, old = older.get(`${path.replace(/^\/[^/]*/, '')}/${uuid}`);
      const ref = word(one(said, 'reference')) || old?.ref || prop(s, 'Reference'), unit = num(one(said, 'unit')) || old?.unit || num(one(s, 'unit')) || 1, value = prop(s, 'Value').replace(/~\{([^}]*)\}/g, '$1');
      const legs = pinsOf(lib, unit, num(one(s, 'body_style')) || num(one(s, 'convert')) || 1).map((l) => ({ ...l, at: placed(s, l.at) }));
      if (one(lib, 'power') || ref.startsWith('#')) {
        if (!/PWR_FLAG/i.test(libId + value)) for (const l of legs) flags.push({ at: l.at, name: value || l.name, kind: 'net' });
        continue;
      }
      if (!legs.length) continue;
      // The other units of a part that is there already: their pins are on its symbol.
      const base = ref.replace(/[^\w-]/g, '').slice(0, 16) || 'X', same = /\d/.test(ref) ? bodies.get(ref) : undefined;
      let part = same;
      if (!part) {
        if (parts.length >= MOST.parts) { left++; continue; }
        let id = /\d/.test(base) ? base : `${base}1`;
        for (let n = 2; ids.has(id); n++) id = `${base}_${n}`;
        ids.add(id);
        const whole = made.get(word(lib)) ?? symbolFrom(lib, lib);
        made.set(word(lib), whole);
        try { part = make(id, { ...whole, value }, libId.replace(/:.*$/, ''), value, prop(s, 'Footprint'), prop(s, 'Sim.Params')); } catch (e) { console.warn(ref, e); odd++; continue; }
        part.on = p.id;
        const buy = buyOf(s);
        if (buy) part.inst.buy = { ...buy, of: boughtAs(part.inst) };
        if (yes(one(s, 'dnp'))) offs.push(id);
        parts.push(part), bodies.set(ref, part), put(id);
      }
      const units = part.units;
      for (const l of legs) {
        const pin = part.pins[l.num.replace(/[^A-Za-z0-9_+-]/g, '').slice(0, 16)];
        if (pin === undefined) continue;
        const own = `${part.inst.id}.${pin}`;
        // A hidden supply pin is joined to the net of its name.
        if (l.hidden && l.type === 'power_in') flags.push({ at: l.at, name: l.name, kind: 'net' });
        // A unit on another sheet than the symbol, or far from it, is joined by labels.
        if (part.on !== p.id || (same && Math.hypot(l.at.x - units[0].at.x, l.at.y - units[0].at.y) > 10 * G)) { away.push({ ref: own, at: l.at, on: part.on }); continue; }
        pins.push({ ref: own, at: l.at });
        if (!same) units.push({ num: pin, at: l.at });
      }
    }

    const lanes: { at: Pt; nets: string[]; group: boolean; kind: Flag['kind'] | 'sheet'; id?: string }[] = [];
    const ends: Pt[] = [...all(p.node, 'junction').map((n) => pt(one(n, 'at')))];
    for (const kind of ['label', 'global_label', 'hierarchical_label'] as const) for (const n of all(p.node, kind)) {
      const nets = busNets(word(n), groups), flag = { at: pt(one(n, 'at')), name: word(n), kind: kind === 'label' ? 'local' as const : kind === 'global_label' ? 'net' as const : 'port' as const };
      if (nets) lanes.push({ ...flag, nets, group: word(n).includes('{') }); else flags.push(flag);
    }
    // The sheets under this one.
    const under: [Node, string, Node | undefined][] = [];
    for (const s of all(p.node, 'sheet')) {
      if (sheetNo >= MOST.sheets || depth > 8) break;
      const id = `$S${++sheetNo}`, name = prop(s, 'Sheetname') || prop(s, 'Sheet name') || `Sheet ${sheetNo}`, node = tops.get(bare(fileOf(s)));
      (sch.sheets ??= []).push({ id, name: name.slice(0, 40), ...spot(pt(one(s, 'at'))), rot: 0 }), put(id);
      if (!node) missing.add(fileOf(s).replace(/^.*[\\/]/, ''));
      under.push([s, id, node]);
      for (const q of all(s, 'pin')) { const nets = busNets(word(q), groups), at = pt(one(q, 'at')); if (nets) lanes.push({ at, nets, group: word(q).includes('{'), kind: 'sheet', id }); else pins.push({ ref: `${id}.${portName(netName(word(q)))}`, at }); }
    }

    // Wires: joined at their ends, and where a dot or a label lies on one.
    const wires = all(p.node, 'wire').map((w) => points(one(w, 'pts'))).filter((l) => l.length > 1), at = (q: Pt) => `@${key(q)}`;
    wires.push(...all(p.node, 'bus').map((w) => points(one(w, 'pts'))).filter((l) => l.length > 1));
    for (const l of wires) for (const q of l.slice(1)) j.join(at(l[0]), at(q));
    ends.push(...[...flags, ...lanes].map((f) => f.at));
    for (const q of ends) for (const l of wires) for (let k = 1; k < l.length; k++) {
      const [a, b] = [l[k - 1], l[k]], d = Math.hypot(b.x - a.x, b.y - a.y), off = Math.abs((b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x)) / (d || 1);
      if (off < 0.02 && q.x > Math.min(a.x, b.x) - 0.02 && q.x < Math.max(a.x, b.x) + 0.02 && q.y > Math.min(a.y, b.y) - 0.02 && q.y < Math.max(a.y, b.y) + 0.02) j.join(at(a), at(q));
    }

    // Everything that names one bus has the same nets in the same order: each is a piece of wire of its own, off the drawing.
    const buses = new Map<string, typeof lanes>(), rank = { local: 0, net: 1, port: 2, sheet: 3 };
    for (const l of lanes) { const r = j.find(at(l.at)); buses.set(r, [...(buses.get(r) ?? []), l]); }
    let lane = 0;
    for (const l of buses.values()) {
      // `D[0..7]` and `A[0..7]`: in order; groups (`{SCL SDA}`): by the names in them.
      const inOrder = l.every((q) => !q.group), same = new Map<string | number, { q: (typeof l)[0]; net: string }[]>();
      for (const q of l.sort((a, b) => rank[a.kind] - rank[b.kind])) q.nets.forEach((net, k) => { const at = inOrder ? k : net.replace(/^.*\./, ''); same.set(at, [...(same.get(at) ?? []), { q, net }]); });
      for (const all of same.values()) {
        const { q: main, net: name } = all[0];
        for (const { q, net } of all) {
          const off = { x: q.at.x, y: q.at.y, lane: ++lane };
          flags.push({ at: off, name, kind: main.kind === 'sheet' ? 'local' : main.kind });
          if (q.kind === 'sheet') pins.push({ ref: `${q.id}.${portName(netName(net))}`, at: off }); else if (net !== name) flags.push({ at: off, name: net, kind: q.kind });
        }
      }
    }

    // Each piece of wire: its pins, and a symbol for every label that leads somewhere else.
    const names = new Map<string, { wide: boolean; port: boolean }>();
    for (const f of flags) { const n = names.get(f.name) ?? { wide: false, port: false }; n.wide ||= f.kind === 'net'; n.port ||= f.kind === 'port'; names.set(f.name, n); }
    const pieces = new Map<string, { pins: typeof pins; flags: Flag[] }>();
    const piece = (q: Pt) => { const r = j.find(at(q)); return pieces.get(r) ?? pieces.set(r, { pins: [], flags: [] }).get(r)!; };
    for (const q of pins) { const l = piece(q.at).pins; if (!l.some((o) => o.ref === q.ref)) l.push(q); }
    for (const f of flags) piece(f.at).flags.push(f);
    for (const r of new Set(away.map((q) => j.find(at(q.at))))) {
      const there = away.filter((q) => j.find(at(q.at)) === r), q = piece(there[0].at), wide = q.flags.find((f) => names.get(f.name)!.wide), name = wide?.name ?? there[0].ref;
      if (!wide && !q.pins.length && !q.flags.length && there.length < 2) continue;
      if (!wide) q.flags.push({ at: there[0].at, name, kind: 'net' }), names.set(name, { wide: true, port: false });
      for (const o of there) {
        if (led.has(`${o.ref}:${name}`)) continue;
        led.add(`${o.ref}:${name}`);
        const id = `$${++powerNo}`;
        sch.power.push({ id, kind: isGround(netName(name)) ? 'gnd' : 'vcc', name: netName(name), x: NaN, y: NaN, rot: 0 }), sch.wires.push([o.ref, `${id}.p`]);
        if (o.on) on[id] = o.on;
      }
    }
    const often = new Map<string, number>();
    for (const q of pieces.values()) for (const n of new Set(q.flags.map((f) => f.name))) often.set(n, (often.get(n) ?? 0) + 1);
    for (const q of pieces.values()) {
      if (!q.pins.length && new Set(q.flags.map((f) => f.name)).size < 2) continue;
      const nodes: { ref: string; at: Pt }[] = [...q.pins], done = new Set<string>();
      for (const f of q.flags) {
        const n = names.get(f.name)!, name = netName(f.name);
        for (const kind of [...(n.wide || (!(n.port && p.id) && often.get(f.name)! > 1) ? ['net' as const] : []), ...(n.port && p.id ? ['port' as const] : [])]) {
          // Supply symbols stay one for each pin; a name is written once on a piece of wire.
          const own = isGround(name) && kind === 'net' && f.kind === 'net', k = own ? key(f.at) : `${kind}:${name}`;
          if (done.has(k) || sch.power.length >= MOST.power) continue;
          done.add(k);
          const id = `$${++powerNo}`, here = spot(f.at), ground = isGround(name);
          // A name of this sheet alone must not meet the same name elsewhere.
          const as = kind === 'port' ? portName(name) : n.wide || !p.id ? name : `${name.slice(0, 12)}.${p.id.slice(2)}`;
          sch.power.push({ id, kind: kind === 'port' ? 'port' : ground ? 'gnd' : 'vcc', name: as, ...here, rot: 0 }), put(id);
          nodes.push({ ref: `${id}.p`, at: f.at });
        }
      }
      // The shortest tree between them.
      const tree = nodes.slice(0, 1), rest = nodes.slice(1);
      while (rest.length) {
        let best = [0, 0, Infinity];
        rest.forEach((r, i) => tree.forEach((t, k) => { const d = Math.abs(r.at.x - t.at.x) + Math.abs(r.at.y - t.at.y); if (d < best[2]) best = [i, k, d]; }));
        const [r] = rest.splice(best[0], 1);
        sch.wires.push([tree[best[1]].ref, r.ref]), tree.push(r);
      }
    }
    const free = new Set(all(p.node, 'no_connect').map((n) => key(pt(one(n, 'at')))));
    for (const q of pins) if (free.has(key(q.at)) && !q.ref.startsWith('$') && !sch.wires.some((w) => w.includes(q.ref))) (sch.nc ??= []).push(q.ref);
    for (const [s, id, node] of under) if (node) await page({ id, node, name: '' }, `${path}/${word(one(s, 'uuid'))}`, depth + 1);
  };

  function make(id: string, s: KiSymbol, lib: string, value: string, footprint: string, model: string): Part {
    const source = lib.replace(/[^\w -]/g, '') || 'file', blank = (type: string, p: Params, fp?: string): PartInst => ({ id, type, x: 0, y: 0, rot: 0, p: { ...PART[type].defaults, ...p }, ...(fp && { fp }) });
    // Symbols written from here: the type is in their name.
    const mine = lib === 'PCB_simulator' ? Object.keys(PART).filter((t) => s.name.startsWith(`${t.replace(/[^\w.-]/g, '_')}_`)).sort((a, b) => b.length - a.length)[0] : undefined;
    if (mine) {
      const p = valued(mine, {}, value), inst = blank(mine, p, footprintsOf(mine).find((q) => footprint && libraryName(blank(mine, p, q.id)) === footprint)?.id);
      // Pins joined inside the part (legs of a button, its grounds) are drawn as the first of them.
      const first = new Map((symbolOf(mine).merge ?? []).flatMap((g) => g.map((q) => [q, g[0]]))), to = new Map([...padNumbers(inst)].flatMap(([pin, nums]) => nums.map((n) => [n, first.get(pin) ?? pin])));
      if (s.pins.every((q) => to.has(q.num))) return { inst, on: '', pins: Object.fromEntries(s.pins.flatMap((q) => [q.num, ...q.same].flatMap((n) => (to.has(n) ? [[n, to.get(n)!]] : [])))), units: [] };
    }
    const from = /^(VDC|BATTERY(_CELL)?|V)$/i.test(s.name) && s.pins.length === 2 ? 'psu' : /^(VSIN|VPULSE)$/i.test(s.name) && s.pins.length === 2 ? 'generator' : '';
    if (from) {
      const [a, b] = s.pins, def = PART[from].pins, q = Object.fromEntries([...model.matchAll(/(\w+)\s*=\s*([\d.]+(?:meg|[fpnumkgt])?)/gi)].map((m) => [m[1].toLowerCase(), spiceNumber(m[2]) ?? 0]));
      const wave: Params = /SIN/i.test(s.name) ? { waveform: 'sine', amplitude: q.ampl ?? 1, offset: q.dc ?? 0, frequency: q.f ?? 1000 } : { waveform: 'square', amplitude: ((q.y2 ?? 5) - (q.y1 ?? 0)) / 2, offset: ((q.y2 ?? 5) + (q.y1 ?? 0)) / 2, ...(q.per && { frequency: 1 / q.per, duty: Math.round((100 * (q.tw ?? q.per / 2)) / q.per) }) };
      return { inst: blank(from, from === 'psu' ? valued(from, {}, value) : within(from, wave)), on: '', pins: { [a.num]: def[0].id, [b.num]: def[1].id }, units: [] };
    }
    const f = found(s, lib, value), file = feet.get(footprint) ?? undefined;
    if (f.m.how === 'own') {
      let { type, pins, params } = f.m;
      // Large and polarized ones are electrolytic.
      if (type === 'capacitor' && (/^CP|polar/i.test(s.name) || (written(value, 'C') ?? 0) > 10.1e-6)) type = 'electrolytic', pins = Object.fromEntries(Object.entries(pins).map(([n, q]) => [n, (q === 'a') !== s.pins.some((l) => l.num === n && l.name === '-') ? 'pos' : 'neg']));
      const p = valued(type, params, value), known = footprintsOf(type).find((q) => footprint && libraryName(blank(type, p, q.id)) === footprint);
      const got = known ? undefined : libraryPart(f.s, f.lib, file).part;
      return { inst: blank(type, p, known?.id ?? (got && 'type' in got ? got.fp : undefined)), on: '', pins, units: [] };
    }
    const got = libraryPart({ ...f.s, name: value && value !== '~' ? value.slice(0, 60) : s.name, source }, f.lib, file && s.pins.every((p) => file.pads.some((q) => q.num === p.num)) ? file : plainFootprint(s)).part;
    if (!('file' in got)) throw new Error(s.name);
    const [def] = addParts([got.file], false);
    return { inst: blank(def.type, {}), on: '', pins: Object.fromEntries(s.pins.flatMap((p) => [p.num, ...p.same].map((n) => [n, p.num]))), units: [] };
  }

  await page({ id: '', node: root, name: '' }, `/${word(one(root, 'uuid'))}`, 0);

  // Every part is turned as its pins are in the file, and moved aside when something stands there.
  const doc = emptyDoc(), c = doc.sch, view = new Map<string, Schematic>();
  c.parts = parts.map((p) => p.inst), c.sch = sch;
  const sheet = (id: string) => view.get(id) ?? view.set(id, { at: {}, power: [], wires: [] }).get(id)!;
  for (const p of parts) {
    const sym = symbolOf(p.inst.type), to = p.units.filter((u) => sym.pins[u.num]), mid = (l: Pt[]) => ({ x: l.reduce((s, q) => s + q.x, 0) / (l.length || 1), y: l.reduce((s, q) => s + q.y, 0) / (l.length || 1) });
    const far = to.map((u) => ({ x: (u.at.x / G) * WIDER, y: (u.at.y / G) * WIDER })), goal = mid(far);
    let best: { d: number; at: Place } = { d: Infinity, at: { x: 0, y: 0, rot: 0 } };
    for (const flip of [false, true]) for (let rot = 0; rot < 4; rot++) {
      const q = to.map((u) => toWorld({ x: 0, y: 0, rot, flip }, sym.pins[u.num][0], sym.pins[u.num][1])), m = mid(q), d = q.reduce((s, r, k) => s + Math.hypot(r.x - m.x - far[k].x + goal.x, r.y - m.y - far[k].y + goal.y), 0);
      if (d < best.d - 1e-6) best = { d, at: { x: Math.round(goal.x - m.x), y: Math.round(goal.y - m.y), rot, ...(flip && { flip }) } };
    }
    const s = sheet(p.on), box = extent(sym, best.at), there = Object.entries(s.at).some(([id, a]) => { const b = extent(symbolOf(c.parts.find((q) => q.id === id)!.type), a); return b[0] < box[2] + 0.5 && b[2] > box[0] - 0.5 && b[1] < box[3] + 0.5 && b[3] > box[1] - 0.5; });
    s.at[p.inst.id] = sch.at[p.inst.id] = there ? { ...freeSpot(c, s, p.inst.type, best.at), ...(best.at.rot % 2 === 0 && { rot: best.at.rot }), ...(best.at.flip && { flip: true }) } : best.at;
  }
  settle(c.parts, sch, on);
  if (Object.keys(on).length) sch.on = on;
  // Pins of a block without a port inside lead nowhere.
  const ports = new Set((sch.sheets ?? []).flatMap((t) => { const { l, r } = portsOf(sch, t.id); return [...l, ...r].map((n) => `${t.id}.${n}`); }));
  sch.wires = sch.wires.filter((w) => w.every((r) => !r.startsWith('$S') || ports.has(r)));

  if (missing.size) notes.push(tr`Sheets without their files: ${[...missing].join(', ')}. Choose all .kicad_sch files of the project at once, or a ZIP of it.`);
  if (left) notes.push(tr`Only the first ${MOST.parts} parts were taken.`);
  if (odd) notes.push(tr`Symbols that could not be read: ${odd}`);
  if (offs.length) notes.push(tr`Marked "do not populate" in KiCad: ${offs.slice(0, 40).join(', ')}.`);
  const own = parts.filter((p) => PART[p.inst.type].imported);
  return { doc, legs: new Map(parts.flatMap((p) => Object.entries(p.pins).map(([n, pin]) => [`${p.inst.id}.${n}`, `${p.inst.id}.${pin}`]))), report: { name: files.length > 1 ? first : files[0].name, parts: parts.length, known: parts.length - own.length, own: own.filter((p) => { const m = (PART[p.inst.type].imported!.file as { model?: { elements?: unknown[] } }).model; return m?.elements && !m.elements.length; }).map((p) => p.inst.id), notes } };
}

/** Moves grounds and labels off the pins they would cover. */
function settle(parts: PartInst[], s: Schematic, on: Record<string, string>) {
  const boxes = parts.map((p) => ({ on: on[p.id] ?? '', b: extent(symbolOf(p.type), s.at[p.id]) })), type = new Map(parts.map((p) => [p.id, p.type]));
  const pinAt = (ref: string) => { const k = ref.indexOf('.'), id = ref.slice(0, k), q = type.has(id) && symbolOf(type.get(id)!).pins[ref.slice(k + 1)]; return q ? toWorld(s.at[id], q[0], q[1]) : undefined; };
  const taken: { on: string; b: number[] }[] = [];
  for (const p of s.power) {
    const here = on[p.id] ?? '', mate = s.wires.find((w) => w.includes(`${p.id}.p`)), pin = mate && pinAt(mate[0] === `${p.id}.p` ? mate[1] : mate[0]), want: Pt = pin && !(Math.hypot(pin.x - p.x, pin.y - p.y) >= 3) ? { x: pin.x, y: pin.y + (p.kind === 'gnd' ? 1 : p.kind === 'vcc' ? -1 : 0) } : p;
    const free = (q: Place) => { const b = extent(powerSym(p as Power), q); return ![...boxes, ...taken].some((o) => o.on === here && o.b[0] < b[2] && o.b[2] > b[0] && o.b[1] < b[3] && o.b[3] > b[1]); };
    if (Number.isNaN(p.x)) Object.assign(p, pin ? { x: pin.x, y: pin.y } : { x: 0, y: 0 });
    search: for (let r = 0; r < 12; r++) for (let dy = -r; dy <= r; dy++) for (const dx of [r - Math.abs(dy), Math.abs(dy) - r]) {
      const q = { ...p, x: want.x + dx, y: want.y + dy };
      if (free(q)) { p.x = q.x, p.y = q.y; break search; }
    }
    taken.push({ on: here, b: extent(powerSym(p as Power), p) });
  }
}
