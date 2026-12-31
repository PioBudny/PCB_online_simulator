// The document in a link, and the check of everything that comes from outside (links, files, autosave): only known parts,
// allowed values and copper that fits the board get through.
import { compressToEncodedURIComponent as pack, decompressFromEncodedURIComponent as unpack } from 'lz-string';
import { emptyDoc, emptySch, syncEnds, terminal, type Circuit, type Doc, type End, type PartInst, type Pt, type Wire } from './circuit';
import { PART } from './parts';
import { footprintsOf, offBoard } from './pcb/footprints';
import { emptyPcb, layersOf, LAYERS, RULES, snap, type Layer, type Net, type Pcb, type Rules } from './pcb/types';
import type { Params } from './parts/types';
import { cleanScopes } from './scopes';
import { useLib, withLib } from './partfile';
import { schPins } from './schematic/symbols';
import { syncSchematic } from './schematic/layout';
import type { Place, Power, SchWire, Schematic } from './schematic/types';

/** A document with the imported parts it uses, as it is saved. */
export function packed(d: Doc): Doc & { lib?: unknown[] } {
  const { lib } = withLib({ parts: [...d.pcb.parts, ...d.sch.parts], wires: [] });
  return lib ? { ...d, lib } : d;
}
/** The document in the link: `#` + compressed JSON (with the imported parts it uses). */
export const encode = (d: Doc) => pack(JSON.stringify(packed(d)));

const int = (v: unknown) => (Number.isInteger(v) && Math.abs(v as number) < 1000 ? (v as number) : 0);
/** A coordinate on the board. */
const num = (v: unknown) => (typeof v === 'number' && Math.abs(v) < 1000 ? snap(v) : 0);
const pt = (p: Pt): Pt => ({ x: num(p?.x), y: num(p?.y) });
const name = (v: unknown, max = 20) => String(v ?? '').replace(/[^\w-]/g, '').slice(0, max);
export const WIRE_COLORS = ['red', 'black', 'green', 'blue', 'orange', 'white', 'gray', 'purple', 'brown'];

/** A link can come from anyone, so only known types and allowed values get through. */
function cleanPart(p: PartInst): PartInst {
  const def = PART[p.type];
  const params: Params = { ...def.defaults };
  for (const [k, spec] of Object.entries(def.params)) {
    const v = p.p?.[k];
    if ('options' in spec ? spec.options.some(([o]) => o === v) : typeof v === 'number' && v >= spec.range[0] && v <= spec.range[1])
      params[k] = v;
  }
  for (const [k, max] of Object.entries(def.texts ?? {})) {
    const v = p.p?.[k];
    if (typeof v === 'string' && v.length <= max) params[k] = v;
  }
  const board = !offBoard(p.type);
  return {
    id: name(p.id), type: p.type, ...pt(p), rot: int(p.rot) & 3, p: params,
    ...(board && p.side === 'b' && { side: 'b' as const }),
    ...(board && p.fp && footprintsOf(p.type).some((f) => f.id === p.fp) && { fp: p.fp }),
  };
}

/** A cable end: on a pin ("part.pin", checked once the parts are known). */
const end = (e: End): End => ({ ...pt(e), on: typeof e?.on === 'string' ? e.on.slice(0, 50) : '', ...(e?.pad === true && { pad: true as const }) });
const cleanWire = (w: Wire): Wire => ({ id: name(w.id), a: end(w.a), b: end(w.b), color: WIRE_COLORS.includes(w.color) ? w.color : 'green' });

export function decode(hash: string): Doc {
  try {
    return clean(JSON.parse(unpack(hash.replace(/^#/, '')) ?? ''));
  } catch {
    return emptyDoc();
  }
}

/** Checks a document from outside: unknown parts, bad values and dangling wires are dropped. Throws when it is not a
 *  document at all. */
export function clean(data: unknown): Doc {
  const d = data as Partial<Doc> & { lib?: unknown };
  const list = (c: unknown): c is Circuit => Array.isArray((c as Circuit)?.parts);
  if (!list(d?.pcb) && !list(d?.sch)) throw new Error('not a document');
  // Imported parts that came with it (checked like any part file) become known part types.
  useLib(d.lib);
  const out = { pcb: cleanCircuit(list(d.pcb) ? d.pcb : { parts: [], wires: [] }, true), sch: list(d.sch) ? cleanCircuit(d.sch, false) : emptySch() };
  return out;
}

const listOf = <T>(v: unknown, max: number): T[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object').slice(0, max) : []);

function cleanCircuit(c: Circuit, board: boolean): Circuit {
  const parts = listOf<PartInst>(c.parts, 2000).filter((p) => Object.hasOwn(PART, p?.type) && !(PART[p.type].only === 'pcb' && !board)).map(cleanPart);
  if (!board) for (const p of parts) delete p.side, delete p.fp;
  const wires = board ? listOf<Wire>(c.wires, 2000).map(cleanWire) : [];
  // Ids must be non-empty and unique (parts and wires together).
  const ids = new Set<string>();
  for (const x of [...parts, ...wires]) {
    let id = x.id || 'x';
    for (let n = 2; ids.has(id); n++) id = `${x.id || 'x'}_${n}`;
    ids.add((x.id = id));
  }
  const out: Circuit = { parts, wires, ...(board ? { pcb: cleanPcb(c.pcb, parts) } : { sch: cleanSchematic(c.sch, parts) ?? emptySch().sch }) };
  if (board) {
    out.wires = wires.filter((w) => [w.a, w.b].every((e) => { const t = terminal(out, e.on!); return t && t.pad === !!e.pad; }));
    syncEnds(out);
  } else out.sch = syncSchematic(out);
  const scopes = cleanScopes(c.scopes, out);
  if (scopes) out.scopes = scopes;
  return out;
}

/** The board of a circuit: every number in range, copper on the layers there are, nets of pins that exist. */
export function cleanPcb(raw: unknown, parts: PartInst[]): Pcb {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Partial<Pcb>, base = emptyPcb();
  const size = (v: unknown, or: number) => (typeof v === 'number' && v >= 2 && v <= 200 ? snap(v) : or);
  const layers = b.layers === 1 || b.layers === 4 ? b.layers : 2, on = layersOf({ layers });
  const layer = (l: unknown): Layer => (on.includes(l as Layer) ? (l as Layer) : LAYERS.includes(l as Layer) && l === 'F' ? on[0] : 'B');
  const width = (v: unknown, or: number, max = 8) => (typeof v === 'number' && v > 0.01 && v <= max ? snap(v) : or);
  const real = (p?: Partial<Pt>) => Number.isFinite(p?.x) && Number.isFinite(p?.y);
  const seen = new Set<string>();
  const id = (v: unknown, prefix: string) => {
    let s = name(v);
    if (!/^[a-z]\d+$/.test(s) || s[0] !== prefix || seen.has(s)) for (let n = 1; seen.has((s = `${prefix}${n}`)); n++);
    seen.add(s);
    return s;
  };
  const rules = Object.fromEntries(Object.entries(RULES).map(([k, v]) => [k, typeof b.rules?.[k as keyof Rules] === 'number' && b.rules[k as keyof Rules] >= 0.02 && b.rules[k as keyof Rules] <= 10 ? b.rules[k as keyof Rules] : v])) as Rules;
  const pins = new Set(parts.flatMap((p) => PART[p.type].pins.map((q) => `${p.id}.${q.id}`)));
  const used = new Set<string>();
  const nets: Net[] = listOf<Net>(b.nets, 2000).map((n) => ({
    id: id(n.id, 'n'), name: String(n.name ?? '').replace(/[^\p{L}\p{N}_+\-./ ()~#]/gu, '').slice(0, 24) || 'Net',
    pins: (Array.isArray(n.pins) ? n.pins : []).filter((p) => typeof p === 'string' && pins.has(p) && !used.has(p) && used.add(p)),
    ...(n.cls === 'power' && { cls: 'power' as const }),
  }));
  const kept = new Set(nets.map((n) => n.id));
  return {
    w: size(b.w, base.w), h: size(b.h, base.h), layers,
    tracks: listOf<Pcb['tracks'][0]>(b.tracks, 20000).filter((t) => LAYERS.includes(t.layer) && real(t.a) && real(t.b)).map((t) => ({ id: id(t.id, 't'), layer: layer(t.layer), w: width(t.w, 0.1), a: pt(t.a), b: pt(t.b) })).filter((t) => t.a.x !== t.b.x || t.a.y !== t.b.y),
    vias: listOf<Pcb['vias'][0]>(b.vias, 5000).filter(real).map((v) => { const d = width(v.d, 0.315); return { id: id(v.id, 'v'), ...pt(v), d, h: Math.min(width(v.h, 0.1575), snap(d * 0.9)) }; }),
    zones: listOf<Pcb['zones'][0]>(b.zones, 200).map((z) => ({ id: id(z.id, 'z'), layer: layer(z.layer), pts: listOf<Pt>(z.pts, 500).filter(real).map(pt), net: String(z.net ?? '').slice(0, 20), ...(int(z.top) && { top: int(z.top) }) })).filter((z) => z.pts.length > 2 && (kept.has(z.net) || (z.net = '', true))),
    nets, rules,
  };
}

// Checks schematic data from a link: only placements of existing parts, known power symbols and wires between
// pins that exist get through.

const place = (p: Partial<Place>): Place => ({ x: int(p?.x), y: int(p?.y), rot: int(p?.rot) & 3, ...(p?.flip === true && { flip: true }) });

export function cleanSchematic(raw: unknown, parts: PartInst[]): Schematic | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const s = raw as Partial<Schematic>;
  const at: Record<string, Place> = {};
  for (const p of parts) if (s.at && typeof s.at === 'object' && Object.hasOwn(s.at, p.id)) at[p.id] = place(s.at[p.id]);
  const power: Power[] = [];
  for (const p of Array.isArray(s.power) ? s.power.slice(0, 500) : []) {
    if (typeof p?.id !== 'string' || !/^\$\d{1,4}$/.test(p.id) || power.some((q) => q.id === p.id)) continue;
    if (p.kind !== 'gnd' && p.kind !== 'vcc') continue;
    const name = String(p.name ?? '').replace(/[^\w+\-.]/g, '').slice(0, 8) || (p.kind === 'gnd' ? 'GND' : 'VCC');
    power.push({ id: p.id, kind: p.kind, name, ...place(p) });
  }
  const pins = new Set([...parts.flatMap((p) => schPins(p.type).map((pin) => `${p.id}.${pin}`)), ...power.map((p) => `${p.id}.p`)]);
  const wires: SchWire[] = (Array.isArray(s.wires) ? s.wires.slice(0, 2000) : [])
    .filter((w): w is SchWire => Array.isArray(w) && w.length === 2 && w.every((r) => typeof r === 'string' && pins.has(r)) && w[0] !== w[1])
    .map(([a, b]) => [a, b]);
  return { at, power, wires };
}
