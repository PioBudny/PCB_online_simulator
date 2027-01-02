// The board of a circuit: outline, copper layers, tracks, vias, copper areas, declared nets and the rules they are
// checked against. Coordinates are pitches (1 = 2.54 mm), as everywhere in the page, from the board's top left corner;
// the rules are in millimetres, as in the data sheets of board makers.
import type { Pt } from '../circuit';
import { inside } from './geom';

/** Copper layers from the top: front, the inner ones, back. */
export type Layer = 'F' | '1' | '2' | '3' | '4' | '5' | '6' | 'B';
export const LAYERS: Layer[] = ['F', '1', '2', '3', '4', '5', '6', 'B'];
/** A layer as a bit, for sets of layers (a plated hole is on all of them). */
export const BIT: Record<Layer, number> = { F: 1, '1': 2, '2': 4, '3': 8, '4': 16, '5': 32, '6': 64, B: 128 };
export const ALL = 255;
/** The colors KiCad draws the copper layers in. */
export const LAYER_COLORS: Record<Layer, string> = { F: '#c83434', '1': '#7fc87f', '2': '#ce7d2c', '3': '#4fcbcb', '4': '#db628b', '5': '#a7a5c6', '6': '#28ccd9', B: '#4d7fc4' };
export const LAYER_NAMES: Record<Layer, string> = { F: 'Top copper', '1': 'Inner copper 1', '2': 'Inner copper 2', '3': 'Inner copper 3', '4': 'Inner copper 4', '5': 'Inner copper 5', '6': 'Inner copper 6', B: 'Bottom copper' };
export const isInner = (l: Layer) => l !== 'F' && l !== 'B';

export type Track = { id: string; layer: Layer; w: number; a: Pt; b: Pt };
/** `d` = outer diameter, `h` = hole. */
/** `net`: set for a via that joins copper areas and touches nothing else (stitching, guard tracks), so that they fill up to it. */
/** `from`, `to`: the layers a blind or buried via joins; without them it goes through the whole board. */
export type Via = Pt & { id: string; d: number; h: number; net?: string } & Span;
export type Span = { from?: Layer; to?: Layer };
/** The layers (bits) from one to another; all of them for a through via. */
export function spanMask(v: Span): number {
  if (!v.from || !v.to) return ALL;
  const [i, j] = [LAYERS.indexOf(v.from), LAYERS.indexOf(v.to)].sort((a, b) => a - b);
  let m = 0;
  for (let k = i; k <= j; k++) m |= BIT[LAYERS[k]];
  return m;
}
/** A via with a name, to be chosen again: diameter and hole (mm), what it joins; `auto`: the autorouter may use it. */
export type ViaType = { id: string; name: string; d: number; h: number; auto?: boolean } & Span;
/** A copper area ("pour"): fills its outline on one layer, keeping clear of every other net. */
export type Zone = {
  id: string; layer: Layer; pts: Pt[]; net: string; top?: number;
  /** Its own rules (mm), where they are not the board's: distance to other nets, thinnest copper, gap round pads of its net
   *  and width of the spokes to them; `join`: how it meets those pads (none: thin spokes). */
  clear?: number; min?: number; gap?: number; spoke?: number; join?: 'solid' | 'none';
  /** Islands: all stay, also those that reach nothing of the net; or those smaller than so many mm² go. */
  keep?: 'all' | number;
};
/** A place on the board with rules of its own (mm), such as that under a chip with fine legs: they take the place of those
 *  of the board and the classes. No layer: on all of them. `track`: width of new tracks and the thinnest one there. */
export type Room = { id: string; name: string; pts: Pt[]; layer?: Layer; clear?: number; track?: number };
/** Nets that have to be equally long: by how much the shortest may be behind (mm); `goal`: the length, if not that of the
 *  longest. */
export type Match = { id: string; name: string; nets: string[]; tol: number; goal?: number };
/** Pins that should be connected (from a "connect" line, the schematic or a loaded example); `cls`: its class (see
 *  `classesOf`), none = a signal. */
export type Net = { id: string; name: string; pins: string[]; cls?: string };
/** What the tracks of some nets are like (mm): width, distance to other nets, vias. */
export type NetClass = {
  id: string; name: string; track: number; clear: number; via: number; drill: number;
  /** Limits the design rule check looks at: thinnest track, longest net, most vias of a net, largest difference in length
   *  within a pair. */
  min?: number; most?: number; vias?: number; skew?: number;
  /** Width and distance on single layers, where they are other ones; the layers its tracks may run on (none: all). */
  on?: Partial<Record<Layer, { track?: number; clear?: number }>>; only?: Layer[];
  /** Its differential pairs: width and gap; how long the two may run apart (mm). Impedance its tracks should have (Ω; of
   *  a pair: between the two). */
  pair?: { w: number; gap: number }; loose?: number; ohms?: number;
};
/** The distance nets of two classes keep from each other (mm), when it is more than either asks for by itself. */
export type Between = { a: string; b: string; clear: number };
/** What the design rule check looks for (drc.ts). */
export type Rule = 'short' | 'clearance' | 'width' | 'ring' | 'drill' | 'holes' | 'edge' | 'missing' | 'overlap' | 'outside' | 'dangling' | 'silk' | 'angle' | 'length' | 'vias' | 'skew' | 'deep' | 'layer' | 'match' | 'loose' | 'ohms';
export type Weight = 'error' | 'warning' | 'off';
/** Every check: how much it counts, and its name in the window of the rules. */
export const CHECKS: Record<Rule, [Weight, string]> = {
  short: ['error', 'Shorts between nets'], clearance: ['error', 'Copper too near'], width: ['error', 'Tracks too thin'], ring: ['error', 'Copper round holes'],
  drill: ['error', 'Holes too small'], holes: ['error', 'Holes too near'], edge: ['warning', 'Copper at the edge'], missing: ['warning', 'Connections not laid'],
  overlap: ['warning', 'Parts too near'], outside: ['error', 'Pads off the board'], dangling: ['warning', 'Loose ends'], silk: ['warning', 'Print on pads'],
  angle: ['off', 'Sharp bends of tracks'], length: ['error', 'Nets too long'], vias: ['warning', 'Too many vias'], skew: ['error', 'Pairs of uneven length'], deep: ['warning', 'Holes too deep'],
  layer: ['error', 'Tracks on other layers'], match: ['error', 'Groups of uneven length'], loose: ['warning', 'Pairs run apart'], ohms: ['warning', 'Impedance is off'],
};
export const RULE_LIST = Object.keys(CHECKS) as Rule[];
/** An opening in the board: a round hole (one point), a slot (two) or a cut-out (three and more). `r`: radius of the hole
 *  or slot, or of the cut-out's corners. No copper: a plated hole is a via or a pad. */
export type Cut = { id: string; pts: Pt[]; r: number };
/** Where a text can stand: white print on top or bottom, or in the copper of a layer. */
export type TextLayer = 'FS' | 'BS' | Layer;
/** `size`: height of its capitals, `w`: thickness of its lines (mm); `rot` in degrees, clockwise. */
export type BoardText = Pt & { id: string; text: string; size: number; w: number; rot: number; layer: TextLayer };
/** A sheet of insulation: thickness (mm), permittivity, material (stack.ts), hard core or prepreg that glues. */
export type Sheet = { h: number; er: number; mat: string; kind: 'core' | 'prepreg' };
/** What the board is built of, from the top: thickness of each copper layer (mm), the insulation between them (under the
 *  only copper of a one-sided board), color of the solder mask, finish of the pads. */
export type Stack = { cu: number[]; gaps: Sheet[]; mask?: string; finish?: string };
/** A pad changed by hand (in the part's own directions, pitches): its shape, size, place and hole; `join`: how a copper
 *  area meets it; `turn`: degrees clockwise (parts of imported boards that lie askew). */
export type PadEdit = { x?: number; y?: number; w?: number; h?: number; shape?: 'round' | 'rect' | 'oval'; drill?: number; join?: 'solid' | 'none'; turn?: number };
export type Rules = {
  /** Widths of new signal and power tracks. */
  track: number; power: number;
  /** Least track width, least distance between copper of different nets. */
  min: number; clear: number;
  /** New vias: diameter and hole; the least copper ring around a hole. */
  via: number; drill: number; ring: number;
  /** Least distance from copper to the board's edge, and between holes. */
  edge: number; holes: number;
  /** The smallest hole; least distance from white print to pads, and between parts. */
  hole: number; silk: number; parts: number;
};
/** `w` × `h`: the box the board fills. `shape`: its corners when it is no plain rectangle, `round`: radius of its corners. */
export type Pcb = {
  w: number; h: number; layers: 1 | 2 | 4 | 6 | 8; tracks: Track[]; vias: Via[]; zones: Zone[]; nets: Net[]; rules: Rules;
  shape?: Pt[]; round?: number; cuts?: Cut[]; texts?: BoardText[]; classes?: NetClass[]; stack?: Stack;
  /** Names given to copper layers; ready kinds of vias. */
  names?: Partial<Record<Layer, string>>; viaTypes?: ViaType[];
  tear?: Tear;
  /** Where coordinates are counted from; none: the top left corner. */
  origin?: Pt;
  /** Differential pairs: width of the two tracks and the gap between them (mm). */
  pair?: { w: number; gap: number };
  /** Constraints between classes; how much each check counts where it is not the usual; findings accepted as they are. */
  between?: Between[]; rooms?: Room[]; match?: Match[]; checks?: Partial<Record<Rule, Weight>>; waived?: string[];
  /** Versions of the board beside the first (''), which differ in the parts put on (`PartInst.out`), and the one that is shown. */
  variants?: { id: string; name: string }[]; variant?: string;
};

export const MM = 1 / 2.54;
/** Millimetres to pitches, pitches to millimetres. */
export const mm = (x: number) => x * MM;
export const toMm = (p: number) => p * 2.54;
/** Coordinates are kept to 0.0001 pitch (0.25 µm). */
export const snap = (x: number) => Math.round(x * 1e4) / 1e4;

/** Easy to etch at home and accepted by every maker. */
export const RULES: Rules = { track: 0.25, power: 0.5, min: 0.2, clear: 0.2, via: 0.8, drill: 0.4, ring: 0.15, edge: 0.5, holes: 0.25, hole: 0.2, silk: 0, parts: 0 };
/** Sets of rules to choose from. The limits of JLCPCB are for 1 oz copper (jlcpcb.com/capabilities/pcb-capabilities). */
export const PRESETS: { id: string; name: string; rules: Rules }[] = [
  { id: 'std', name: 'Standard', rules: RULES },
  { id: 'home', name: 'Made at home', rules: { track: 0.6, power: 1, min: 0.4, clear: 0.4, via: 1.6, drill: 0.8, ring: 0.35, edge: 1, holes: 0.5, hole: 0.6, silk: 0, parts: 0 } },
  { id: 'jlc', name: 'JLCPCB, no surcharge', rules: { track: 0.2, power: 0.5, min: 0.15, clear: 0.15, via: 0.6, drill: 0.3, ring: 0.15, edge: 0.3, holes: 0.45, hole: 0.3, silk: 0.15, parts: 0 } },
  { id: 'jlc2', name: 'JLCPCB limits, 2 layers (may cost more)', rules: { track: 0.15, power: 0.4, min: 0.1, clear: 0.1, via: 0.45, drill: 0.2, ring: 0.1, edge: 0.2, holes: 0.2, hole: 0.15, silk: 0.15, parts: 0 } },
  { id: 'jlc4', name: 'JLCPCB limits, 4 layers (may cost more)', rules: { track: 0.12, power: 0.3, min: 0.09, clear: 0.09, via: 0.45, drill: 0.2, ring: 0.1, edge: 0.2, holes: 0.2, hole: 0.15, silk: 0.15, parts: 0 } },
];

/** Teardrops: where, whether their sides are bent, and how long and wide (a share of the pad in %, and at most, mm). */
export type Tear = { pads: boolean; vias: boolean; joins: boolean; curved: boolean; length: number; width: number; long: number; wide: number };

/** A new board: 80 × 60 mm on the 2.54 mm grid. */
export const emptyPcb = (w = 32, h = 24, layers: Pcb['layers'] = 2): Pcb => ({ w, h, layers, tracks: [], vias: [], zones: [], nets: [], rules: { ...RULES } });
/** The copper layers a board has, from the top. A one-sided board has its copper at the bottom. */
export const layersOf = (b: { layers: number }): Layer[] => (b.layers === 1 ? ['B'] : [...LAYERS.slice(0, b.layers - 1), 'B']);
export const maskOf = (b: { layers: number }) => layersOf(b).reduce((m, l) => m | BIT[l], 0);

/** The next free id with a prefix: t1, t2… */
export function nextId(list: { id: string }[], prefix: string) {
  let n = 0;
  for (const x of list) if (x.id.startsWith(prefix)) n = Math.max(n, +x.id.slice(prefix.length) || 0);
  return `${prefix}${n + 1}`;
}
/** The rules as they stand in the board's window: name, least and largest value (mm). */
export const RULE_FIELDS: [keyof Rules, string, number, number][] = [
  ['track', 'New track', 0.09, 5], ['power', 'New power track', 0.09, 10], ['clear', 'Clearance', 0.05, 5], ['min', 'Thinnest track', 0.05, 5],
  ['via', 'New via', 0.3, 5], ['drill', 'Hole of a new via', 0.1, 4], ['ring', 'Copper round a hole', 0, 2], ['edge', 'Copper to edge', 0, 5], ['holes', 'Hole to hole', 0, 5],
  ['hole', 'Smallest hole', 0.05, 5], ['silk', 'Print to pads', 0, 5], ['parts', 'Between parts', 0, 20],
];

/** The classes a net can be of: signals and power as the design rules say, high voltage, and the board's own ones. A class
 *  in `b.classes` with the id of a ready one takes its place. */
export function classesOf(b: Pick<Pcb, 'rules' | 'classes'>): NetClass[] {
  const { track, power, clear, via, drill } = b.rules, own = b.classes ?? [];
  const ready: NetClass[] = [
    { id: '', name: 'signal', track, clear, via, drill }, { id: 'power', name: 'power', track: power, clear, via, drill },
    { id: 'hv', name: 'high voltage', track: Math.max(power, 0.5), clear: Math.max(clear, 2.5), via, drill },
  ];
  return [...ready.map((c) => ({ ...c, ...own.find((o) => o.id === c.id), ...(c.id === 'power' ? { track: power } : c.id ? {} : ready[0]) })), ...own.filter((o) => !ready.some((c) => c.id === o.id))];
}
export const classOf = (b: Pcb, net?: Net): NetClass => { const l = classesOf(b); return (net?.cls && l.find((c) => c.id === net.cls)) || l[0]; };

/** Brings classes (`ids`) of another board, with the distances between them, to the nets that go over to this one (changed in
 *  place). Every board counts its classes k1, k2…, so the same id may be another class here: that one comes under a new id.
 *  The function gives the class a net has here. */
export function addClasses(b: Pcb, from: Pick<Pcb, 'rules' | 'classes' | 'between'>, ids: Iterable<string>) {
  const used = new Set(ids), to = new Map<string, string>(), ready = ['', 'power', 'hv'];
  const own = (x: Pick<Pcb, 'classes'>, id: string) => x.classes?.some((c) => c.id === id);
  const values = ({ id: _, name: __, ...k }: NetClass) => JSON.stringify(Object.entries(k).sort());
  for (const id of used) {
    let k = classesOf(from).find((c) => c.id === id);
    const here = classesOf(b), there = here.find((c) => c.id === id);
    if (!k) { to.set(id, ''); continue; }
    // The ready classes follow the general rules of their board: they come along when those are stricter than the ones here.
    if (!own(from, id) && k.clear <= there!.clear && from.rules.min <= b.rules.min) continue;
    if (from.rules.min > b.rules.min) k = { ...k, clear: Math.max(k.clear, there?.clear ?? 0), min: Math.max(k.min ?? 0, from.rules.min) };
    const its = k, same = here.find((c) => (c.name === its.name || c.name.startsWith(`${its.name}_`)) && values(c) === values(its));
    if (same) { to.set(id, same.id); continue; }
    let name = k.name, n = 2;
    while (here.some((c) => c.name === name)) name = `${k.name.slice(0, 20)}_${n++}`;
    const as = there ? nextId(b.classes ?? [], 'k') : id;
    (b.classes ??= []).push({ ...k, id: as, name });
    to.set(id, as);
  }
  const at = (id: string) => to.get(id) ?? id;
  for (const q of from.between ?? []) {
    if (![q.a, q.b].every((id) => used.has(id) || ready.includes(id))) continue;
    const [x, y] = [at(q.a), at(q.b)], old = b.between?.find((o) => (o.a === x && o.b === y) || (o.a === y && o.b === x));
    if (old) old.clear = Math.max(old.clear, q.clear);
    else (b.between ??= []).push({ a: x, b: y, clear: q.clear });
  }
  return (cls?: string) => to.get(cls ?? '') ?? cls;
}

/** What a class asks for on a layer (mm). */
export const trackOn = (k: NetClass, l: Layer) => k.on?.[l]?.track ?? k.track;
export const clearOn = (k: NetClass, l: Layer) => k.on?.[l]?.clear ?? k.clear;
/** The room a place lies in (the last one drawn, of several). */
export const roomAt = (b: Pick<Pcb, 'rooms'>, p: Pt, l: Layer): Room | undefined => [...(b.rooms ?? [])].reverse().find((r) => (!r.layer || r.layer === l) && inside(p, r.pts));

export const TEXT_LAYERS = (b: { layers: number }): TextLayer[] => ['FS', 'BS', ...layersOf(b)];
export const PRINT_NAMES: Record<'FS' | 'BS', string> = { FS: 'Top print', BS: 'Bottom print' };
