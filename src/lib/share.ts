// The document in a link, and the check of everything that comes from outside (links, files, autosave): only known parts,
// allowed values and copper that fits the board get through.
import { compressToEncodedURIComponent as pack, decompressFromEncodedURIComponent as unpack } from 'lz-string';
import { emptyDoc, emptySch, syncEnds, terminal, type Circuit, type Doc, type End, type PartInst, type Pt, type Wire } from './circuit';
import { PART } from './parts';
import { cutRing, edgeOf } from './pcb/edge';
import { fits, footprintOf, offBoard } from './pcb/footprints';
import { asStack, cleanSpan } from './pcb/stack';
import { asTear } from './pcb/teardrop';
import { emptyPcb, layersOf, LAYERS, RULE_LIST, RULES, snap, TEXT_LAYERS, type Between, type BoardText, type Cut, type Layer, type Match, type Net, type NetClass, type PadEdit, type Pcb, type Room, type Rules, type ViaType } from './pcb/types';
import type { Params } from './parts/types';
import { cleanScopes } from './scopes';
import { useLib, withLib } from './partfile';
import { schPins } from './schematic/symbols';
import { syncSchematic } from './schematic/layout';
import type { Bend, Place, Power, SchWire, Schematic, Sheet } from './schematic/types';
import { portsOf } from './schematic/sheets';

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
  const board = !offBoard(p.type), fp = board && typeof p.fp === 'string' && fits(p.type, p.fp) ? p.fp : undefined, pads = board ? cleanPads(p.pads, footprintOf({ type: p.type, fp }).pads.length) : undefined;
  return {
    id: name(p.id), type: p.type, ...pt(p), rot: int(p.rot) & 3, p: params,
    ...(board && p.side === 'b' && { side: 'b' as const }),
    ...(fp && { fp }), ...(pads && { pads }), ...cleanBuy(p),
  };
}
/** Numbers to buy by, and the versions of the board without the part. */
function cleanBuy(p: PartInst): Partial<PartInst> {
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\p{C}/gu, '').trim().slice(0, max) : ''), mpn = text(p.buy?.mpn, 60), lcsc = /^C\d{1,12}$/.test(text(p.buy?.lcsc, 20)) ? p.buy!.lcsc! : '';
  const out = (Array.isArray(p.out) ? p.out : []).filter((v) => typeof v === 'string' && /^(e\d{1,3})?$/.test(v)).slice(0, 20);
  return { ...((mpn || lcsc) && { buy: { ...(mpn && { mpn }), ...(lcsc && { lcsc }), of: text(p.buy?.of, 160) } }), ...(out.length && { out }) };
}
/** Pads changed by hand: sizes up to 30 pitches, holes smaller than the pad's larger side. */
function cleanPads(raw: unknown, count: number): Record<number, PadEdit> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<number, PadEdit> = {}, n = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && v >= lo && v <= hi ? snap(v) : undefined);
  for (let k = 0; k < count; k++) {
    const e = (raw as Record<number, PadEdit>)[k];
    if (!e || typeof e !== 'object') continue;
    const q: PadEdit = { x: n(e.x, -100, 100), y: n(e.y, -100, 100), w: n(e.w, 0.03, 30), h: n(e.h, 0.03, 30), drill: n(e.drill, 0, 10), turn: n(e.turn, -360, 360), shape: ['round', 'rect', 'oval'].includes(e.shape!) ? e.shape : undefined, join: e.join === 'solid' || e.join === 'none' ? e.join : undefined };
    for (const key of Object.keys(q) as (keyof PadEdit)[]) if (q[key] === undefined) delete q[key];
    if (Object.keys(q).length) out[k] = q;
  }
  return Object.keys(out).length ? out : undefined;
}

/** A cable end: on a pin ("part.pin", checked once the parts are known). */
const end = (e: End): End => ({ ...pt(e), on: typeof e?.on === 'string' ? e.on.slice(0, 50) : '', ...(e?.pad === true && { pad: true as const }) });
const cleanWire = (w: Wire): Wire => ({ id: name(w.id), a: end(w.a), b: end(w.b), color: WIRE_COLORS.includes(w.color) ? w.color : 'green' });

/** The document of a link; null when the link is damaged (cut short by a messenger, for example). */
export function fromLink(hash: string): Doc | null {
  try {
    return clean(JSON.parse(unpack(hash.replace(/^#/, '')) ?? ''));
  } catch {
    return null;
  }
}
export const decode = (hash: string): Doc => fromLink(hash) ?? emptyDoc();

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
  const layers = ([1, 4, 6, 8] as const).find((n) => n === b.layers) ?? 2, on = layersOf({ layers });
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
  const rules = Object.fromEntries(Object.entries(RULES).map(([k, v]) => [k, typeof b.rules?.[k as keyof Rules] === 'number' && b.rules[k as keyof Rules] >= (/^(ring|edge|holes|silk|parts)$/.test(k) ? 0 : 0.02) && b.rules[k as keyof Rules] <= 20 ? b.rules[k as keyof Rules] : v])) as Rules;
  const pins = new Set(parts.flatMap((p) => PART[p.type].pins.map((q) => `${p.id}.${q.id}`)));
  const used = new Set<string>();
  const nets: Net[] = listOf<Net>(b.nets, 2000).map((n) => ({
    id: id(n.id, 'n'), name: String(n.name ?? '').replace(/[^\p{L}\p{N}_+\-./ ()~#]/gu, '').slice(0, 24) || 'Net',
    pins: (Array.isArray(n.pins) ? n.pins : []).filter((p) => typeof p === 'string' && pins.has(p) && !used.has(p) && used.add(p)),
    ...(typeof n.cls === 'string' && name(n.cls) && { cls: name(n.cls) }),
  }));
  const kept = new Set(nets.map((n) => n.id));
  // Names of classes and nets, and the board's own shape, openings, texts and build: only what differs from a plain board.
  const word = (v: unknown, max: number) => String(v ?? '').replace(/[^\p{L}\p{N}_+\-./ ()~#]/gu, '').slice(0, max);
  const within = (v: unknown, lo: number, hi: number, or: number) => (typeof v === 'number' && v >= lo && v <= hi ? v : or);
  const seenClass = new Set<string>();
  /** What a class asks for on single layers, and of its pairs. */
  const perLayer = (k: NetClass): Partial<NetClass> => {
    const on = Object.fromEntries(LAYERS.flatMap((l) => {
      const q = k.on?.[l], one = { ...(within(q?.track, 0.05, 20, 0) && { track: q!.track }), ...(within(q?.clear, 0.05, 20, 0) && { clear: q!.clear }) };
      return Object.keys(one).length ? [[l, one]] : [];
    })), only = Array.isArray(k.only) ? LAYERS.filter((l) => k.only!.includes(l)) : [];
    return { ...(Object.keys(on).length && { on }), ...(only.length && { only }), ...(k.pair && typeof k.pair === 'object' && { pair: { w: within(k.pair.w, 0.05, 20, rules.track), gap: within(k.pair.gap, 0.05, 20, 0.2) } }) };
  };
  const classes = listOf<NetClass>(b.classes, 50).map((k) => ({ id: name(k.id), name: word(k.name, 24), track: within(k.track, 0.05, 20, rules.track), clear: within(k.clear, 0.05, 20, rules.clear), via: within(k.via, 0.2, 10, rules.via), drill: within(k.drill, 0.1, 9, rules.drill),
    ...Object.fromEntries(([['min', 0.02, 20], ['most', 0.1, 10000], ['vias', 0, 1000], ['skew', 0, 1000], ['loose', 0, 10000], ['ohms', 5, 400]] as const).flatMap(([f, lo, hi]) => (typeof k[f] === 'number' && k[f]! >= lo && k[f]! <= hi ? [[f, k[f]]] : []))), ...perLayer(k) }))
    .filter((k) => (k.id || k.on || k.only || k.pair || k.ohms || k.loose !== undefined) && k.name && !seenClass.has(k.id) && seenClass.add(k.id));
  for (const n of nets) if (n.cls && n.cls !== 'power' && n.cls !== 'hv' && !seenClass.has(n.cls)) delete n.cls;
  const known = (id: unknown): id is string => id === '' || id === 'power' || id === 'hv' || seenClass.has(id as string);
  const match = listOf<Match>(b.match, 50).map((m) => ({ id: id(m.id, 'm'), name: word(m.name, 24) || 'Group', nets: (Array.isArray(m.nets) ? m.nets : []).filter((n) => kept.has(n)), tol: within(m.tol, 0, 1000, 1), ...(within(m.goal, 0.1, 10000, 0) && { goal: m.goal }) }));
  const between = listOf<Between>(b.between, 100).filter((k) => known(k.a) && known(k.b)).map((k) => ({ a: k.a, b: k.b, clear: within(k.clear, 0.02, 50, rules.clear) }));
  const checks = Object.fromEntries(RULE_LIST.flatMap((r) => { const v = b.checks?.[r]; return v === 'error' || v === 'warning' || v === 'off' ? [[r, v]] : []; }));
  const waived = (Array.isArray(b.waived) ? b.waived : []).filter((s) => typeof s === 'string' && s.length < 120 && /^[a-z]+:[\p{L}\p{N}_+\-.,/~# ()]*$/u.test(s)).slice(0, 500);
  const w = size(b.w, base.w), h = size(b.h, base.h), corners = listOf<Pt>(b.shape, 400).filter(real).map((p) => ({ x: Math.min(w, Math.max(0, num(p.x))), y: Math.min(h, Math.max(0, num(p.y))) }));
  const shape = corners.length > 2 ? corners : undefined, round = within(b.round, 0.001, 100, 0);
  const cuts = listOf<Cut>(b.cuts, 300).map((k) => ({ id: id(k.id, 'c'), pts: listOf<Pt>(k.pts, 200).filter(real).map(pt), r: within(k.r, 0, 100, 0) })).filter((k) => k.pts.length && (k.pts.length > 2 || k.r > 0.01) && cutRing(k).length > 2);
  const texts = listOf<BoardText>(b.texts, 500).filter(real).map((t) => ({ id: id(t.id, 's'), ...pt(t), text: String(t.text ?? '').replace(/[^\P{C}\n]/gu, '').slice(0, 200), size: within(t.size, 0.3, 50, 1.5), w: within(t.w, 0.05, 10, 0.2), rot: ((Math.round(within(t.rot, -360, 360, 0)) % 360) + 360) % 360, layer: TEXT_LAYERS({ layers }).includes(t.layer) ? t.layer : ('FS' as const) })).filter((t) => t.text.trim());
  const stack = asStack(b.stack, layers);
  const names = Object.fromEntries(on.flatMap((l) => { const n = word(b.names?.[l], 24).trim(); return n ? [[l, n]] : []; }));
  const rooms = listOf<Room>(b.rooms, 100).map((r) => ({ id: id(r.id, 'r'), name: word(r.name, 24) || 'Area', pts: listOf<Pt>(r.pts, 500).filter(real).map(pt), ...(LAYERS.includes(r.layer!) && { layer: r.layer }), ...(within(r.clear, 0.02, 20, 0) && { clear: r.clear }), ...(within(r.track, 0.02, 20, 0) && { track: r.track }) })).filter((r) => r.pts.length > 2);
  const viaTypes = listOf<ViaType>(b.viaTypes, 30).map((t) => { const d = within(t.d, 0.1, 10, rules.via); return { id: id(t.id, 'y'), name: word(t.name, 24) || 'Via', d, h: Math.min(within(t.h, 0.05, 9, rules.drill), +(d * 0.9).toFixed(3)), ...cleanSpan({ layers }, t), ...(t.auto === true && { auto: true }) }; });
  const variants = listOf<{ id: string; name: string }>(b.variants, 20).map((v) => ({ id: id(v.id, 'e'), name: word(v.name, 24) || 'Version' }));
  const board: Pcb = {
    w, h, layers,
    tracks: listOf<Pcb['tracks'][0]>(b.tracks, 20000).filter((t) => LAYERS.includes(t.layer) && real(t.a) && real(t.b)).map((t) => ({ id: id(t.id, 't'), layer: layer(t.layer), w: width(t.w, 0.1), a: pt(t.a), b: pt(t.b) })).filter((t) => t.a.x !== t.b.x || t.a.y !== t.b.y),
    vias: listOf<Pcb['vias'][0]>(b.vias, 5000).filter(real).map((v) => { const d = width(v.d, 0.315); return { id: id(v.id, 'v'), ...pt(v), d, h: Math.min(width(v.h, 0.1575), snap(d * 0.9)), ...cleanSpan({ layers }, v), ...(typeof v.net === 'string' && v.net && { net: v.net.slice(0, 20) }) }; }),
    zones: listOf<Pcb['zones'][0]>(b.zones, 200).map((z) => ({ id: id(z.id, 'z'), layer: layer(z.layer), pts: listOf<Pt>(z.pts, 500).filter(real).map(pt), net: String(z.net ?? '').slice(0, 20), ...(int(z.top) && { top: int(z.top) }),
      ...Object.fromEntries(([['clear', 0.02, 20], ['min', 0.02, 10], ['gap', 0.02, 10], ['spoke', 0.02, 10]] as const).flatMap(([f, lo, hi]) => (within(z[f], lo, hi, 0) ? [[f, z[f]]] : []))),
      ...((z.join === 'solid' || z.join === 'none') && { join: z.join }), ...((z.keep === 'all' || within(z.keep, 0.01, 1e5, 0)) && { keep: z.keep }) })).filter((z) => z.pts.length > 2 && (kept.has(z.net) || (z.net = '', true))),
    nets, rules, ...(variants.length && { variants, ...(variants.some((v) => v.id === b.variant) && { variant: b.variant }) }), ...(rooms.length && { rooms }), ...(match.length && { match }), ...(b.origin && real(b.origin) && { origin: pt(b.origin) }), ...(shape && { shape }), ...(round && { round }), ...(cuts.length && { cuts }), ...(texts.length && { texts }), ...(classes.length && { classes }), ...(between.length && { between }), ...(Object.keys(checks).length && { checks }), ...(waived.length && { waived }), ...(stack && { stack }), ...(Object.keys(names).length && { names }), ...(viaTypes.length && { viaTypes }), ...(b.tear && typeof b.tear === 'object' && { tear: asTear(b.tear) }), ...(b.pair && typeof b.pair === 'object' && { pair: { w: within(b.pair.w, 0.05, 5, rules.track), gap: within(b.pair.gap, 0.05, 5, Math.max(rules.clear, 0.2)) } }),
  };
  // An outline that crosses itself into nothing is no board.
  if (edgeOf(board).ring.length < 3) delete board.shape;
  return board;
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
  for (const p of Array.isArray(s.power) ? s.power.slice(0, 3000) : []) {
    if (typeof p?.id !== 'string' || !/^\$\d{1,4}$/.test(p.id) || power.some((q) => q.id === p.id)) continue;
    if (p.kind !== 'gnd' && p.kind !== 'vcc' && p.kind !== 'port') continue;
    const name = String(p.name ?? '').replace(/[^\w+\-.]/g, '').slice(0, 16).replace(/\./g, p.kind === 'port' ? '_' : '.') || (p.kind === 'gnd' ? 'GND' : p.kind === 'vcc' ? 'VCC' : 'IN');
    power.push({ id: p.id, kind: p.kind, name, ...place(p) });
  }
  // Sheets, each on one that leads back to the first.
  const sheets: Sheet[] = [], on: Record<string, string> = {}, said = s.on && typeof s.on === 'object' ? s.on : {};
  for (const t of Array.isArray(s.sheets) ? s.sheets.slice(0, 100) : []) if (typeof t?.id === 'string' && /^\$S\d{1,3}$/.test(t.id) && !sheets.some((q) => q.id === t.id)) sheets.push({ id: t.id, name: String(t.name ?? '').slice(0, 40) || t.id.slice(1), ...place({ x: t.x, y: t.y }) });
  const known = new Set(sheets.map((t) => t.id));
  for (const id of [...parts.map((p) => p.id), ...power.map((p) => p.id), ...known]) if (Object.hasOwn(said, id) && known.has(said[id]) && said[id] !== id) on[id] = said[id];
  for (const id of known) { const seen = new Set([id]); for (let at = on[id]; at; at = on[at]) if (seen.has(at)) { delete on[id]; break; } else seen.add(at); }
  const more = sheets.length ? { sheets, ...(Object.keys(on).length && { on }) } : {}, blocks = sheets.flatMap((t) => { const { l, r } = portsOf({ at, power, wires: [], ...more }, t.id); return [...l, ...r].map((p) => `${t.id}.${p}`); });
  const pins = new Set([...parts.flatMap((p) => schPins(p.type).map((pin) => `${p.id}.${pin}`)), ...power.map((p) => `${p.id}.p`), ...blocks]);
  const wires: SchWire[] = (Array.isArray(s.wires) ? s.wires.slice(0, 8000) : [])
    .filter((w): w is SchWire => Array.isArray(w) && w.length === 2 && w.every((r) => typeof r === 'string' && pins.has(r)) && w[0] !== w[1])
    .map(([a, b]) => [a, b]);
  const joined = new Set(wires.flatMap(([a, b]) => [`${a}|${b}`, `${b}|${a}`]));
  const bends = (Array.isArray(s.bends) ? s.bends.slice(0, 2000) : []).filter((b) => Array.isArray(b?.wire) && Array.isArray(b.pts) && joined.has(`${b.wire[0]}|${b.wire[1]}`)).map((b): Bend => ({ wire: [b.wire[0], b.wire[1]], pts: b.pts.slice(0, 40).map((p) => ({ x: int(p?.x), y: int(p?.y) })) }));
  const used = new Set(wires.flat()), nc = [...new Set(Array.isArray(s.nc) ? s.nc.slice(0, 5000) : [])].filter((r) => pins.has(r) && !r.startsWith('$') && !used.has(r));
  return { at, power, wires, ...more, ...(bends.length && { bends }), ...(nc.length && { nc }) };
}
