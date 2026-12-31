// The board of a circuit: outline, copper layers, tracks, vias, copper areas, declared nets and the rules they are
// checked against. Coordinates are pitches (1 = 2.54 mm), as everywhere in the page, from the board's top left corner;
// the rules are in millimetres, as in the data sheets of board makers.
import type { Pt } from '../circuit';

/** Copper layers from the top: front, the two inner ones of a 4-layer board, back. */
export type Layer = 'F' | '1' | '2' | 'B';
export const LAYERS: Layer[] = ['F', '1', '2', 'B'];
/** A layer as a bit, for sets of layers (a plated hole is on all of them). */
export const BIT: Record<Layer, number> = { F: 1, '1': 2, '2': 4, B: 8 };
export const ALL = 15;
/** The colors KiCad draws the copper layers in. */
export const LAYER_COLORS: Record<Layer, string> = { F: '#c83434', '1': '#7fc87f', '2': '#ce7d2c', B: '#4d7fc4' };
export const LAYER_NAMES: Record<Layer, string> = { F: 'Top copper', '1': 'Inner copper 1', '2': 'Inner copper 2', B: 'Bottom copper' };

export type Track = { id: string; layer: Layer; w: number; a: Pt; b: Pt };
/** `d` = outer diameter, `h` = hole. */
export type Via = Pt & { id: string; d: number; h: number };
/** A copper area ("pour"): fills its outline on one layer, keeping clear of every other net. */
export type Zone = { id: string; layer: Layer; pts: Pt[]; net: string; top?: number };
/** Pins that should be connected (from a "connect" line or a loaded example); `cls`: power nets get wider tracks. */
export type Net = { id: string; name: string; pins: string[]; cls?: 'power' };
export type Rules = {
  /** Widths of new signal and power tracks. */
  track: number; power: number;
  /** Least track width, least distance between copper of different nets. */
  min: number; clear: number;
  /** New vias: diameter and hole; the least copper ring around a hole. */
  via: number; drill: number; ring: number;
  /** Least distance from copper to the board's edge, and between holes. */
  edge: number; holes: number;
};
export type Pcb = { w: number; h: number; layers: 1 | 2 | 4; tracks: Track[]; vias: Via[]; zones: Zone[]; nets: Net[]; rules: Rules };

export const MM = 1 / 2.54;
/** Millimetres to pitches, pitches to millimetres. */
export const mm = (x: number) => x * MM;
export const toMm = (p: number) => p * 2.54;
/** Coordinates are kept to 0.0001 pitch (0.25 µm). */
export const snap = (x: number) => Math.round(x * 1e4) / 1e4;

/** Easy to etch at home and accepted by every maker. */
export const RULES: Rules = { track: 0.25, power: 0.5, min: 0.2, clear: 0.2, via: 0.8, drill: 0.4, ring: 0.15, edge: 0.5, holes: 0.25 };
/** Sets of rules to choose from. The limits of JLCPCB are for 1 oz copper (jlcpcb.com/capabilities/pcb-capabilities). */
export const PRESETS: { id: string; name: string; rules: Rules }[] = [
  { id: 'std', name: 'Standard', rules: RULES },
  { id: 'home', name: 'Made at home', rules: { track: 0.6, power: 1, min: 0.4, clear: 0.4, via: 1.6, drill: 0.8, ring: 0.35, edge: 1, holes: 0.5 } },
  { id: 'jlc2', name: 'JLCPCB limits, 2 layers', rules: { track: 0.15, power: 0.4, min: 0.1, clear: 0.1, via: 0.45, drill: 0.2, ring: 0.1, edge: 0.2, holes: 0.2 } },
  { id: 'jlc4', name: 'JLCPCB limits, 4 layers', rules: { track: 0.12, power: 0.3, min: 0.09, clear: 0.09, via: 0.45, drill: 0.2, ring: 0.1, edge: 0.2, holes: 0.2 } },
];

/** A new board: 80 × 60 mm on the 2.54 mm grid. */
export const emptyPcb = (w = 32, h = 24, layers: Pcb['layers'] = 2): Pcb => ({ w, h, layers, tracks: [], vias: [], zones: [], nets: [], rules: { ...RULES } });
/** The copper layers a board has, from the top. A one-sided board has its copper at the bottom. */
export const layersOf = (b: { layers: number }): Layer[] => (b.layers === 1 ? ['B'] : b.layers === 2 ? ['F', 'B'] : LAYERS);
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
];
