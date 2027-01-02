// Shared shape of a part definition. One file in this folder = one part.
// Coordinates are in grid pitches (2.54 mm) relative to the first pin; drawings use the same units.
import type { Sym } from '../schematic/symbols';
import type { Model } from './models';
import type { Module, Screen } from '../displays';

export type Value = number | string;
export type Params = Record<string, Value>;

/** A part setting: a choice from `options`, or a number in `range` [min, max, step] set with a slider (step 0: a
 *  fine or, over a wide range, logarithmic slider). A number with a `unit` is also typed in with SI prefixes ("4k7",
 *  "100n"); without a unit it is 0–100 %. `series`: the value snaps to the E series chosen in the options; `common`:
 *  a typical value (the first one is the example in a hint). `advanced`: shown under the part window's Advanced header;
 *  `hidden`: not in the part window at all (state of an instrument's front panel, such as what its knob sets).
 *  `of`: the number is a fraction (0–1) of another parameter and is shown and typed as that part of it, in `unit`
 *  (the potentiometer's wiper as the resistance from leg 1). */
export type Param = { label: string; advanced?: boolean; hidden?: boolean; /** only for the generic model (see `models`) */ generic?: boolean } & (
  | { options: [Value, string][] }
  | { range: [number, number, number]; unit?: string; series?: boolean; common?: number[]; of?: string }
);

/** A Brownout engine element; pins refer to this part's pin ids ('' = not connected, '~name' = a node inside the
 *  part that joins its elements). `uid`: the engine catalog entry that sets its logic family and supply range. */
export type SimElement = { kind: string; pins: string[]; params: Record<string, Value>; uid?: string };

/** Simulation state the drawing needs: currents of the `sim()` elements (A), pin voltages (V, by pin id),
 *  whether the part burnt out, for an oscilloscope the samples of each channel across the screen, and the state of
 *  moving parts (relay `on`, motor `omega` and `angle`, buzzer `sounding`). `printed`: resistors show their value as
 *  text instead of color bands (Options). */
export type View = {
  i: number[]; v: Record<string, number>; failed: boolean; trace?: number[][]; status?: string; state?: Record<string, number>; printed?: boolean;
  /** What a display shows. */
  screen?: Screen;
  /** Spread of the voltage from the first pin to the second (`d`) and of the first element's current (`i`) over the
   *  last readout window (meters averaging or taking the RMS). */
  stat?: { d?: { min: number; max: number; avg: number; rms?: number }; i?: { min: number; max: number; avg: number; rms?: number } };
};

/** Oscilloscope acquisition: trigger channel (index), edge, level (V), mode, running or stopped, and which channels are
 *  AC coupled (their average is filtered out). */
export type Trigger = {
  source: number; edge: 'rising' | 'falling'; level: number; mode: 'auto' | 'normal' | 'single'; run: boolean; ac: boolean[];
  /** Counters: a new `arm` value starts a new sweep (Single again), a new `force` value also starts it at once. */
  arm?: number; force?: number;
};

/** A button or a knob on an instrument's front panel, in panel units (see bench.ts): a button's `box`
 *  [x0, y0, x1, y1] or a knob's center and radius. `tip` is shown when the mouse is over it. */
export type Control = { id: string; tip: string; box?: [number, number, number, number]; knob?: [number, number, number] };
/** Front panel controls: the ones there are with these settings, and what using one changes. `act` gets the
 *  control's id and, for a knob, how many steps it turned (positive = clockwise), 0 for a button; it returns the
 *  changed parameters (none: nothing to do). Controls in `quiet` change no setting worth an undo step. */
export type Controls = { list(p: Params): Control[]; act(p: Params, id: string, steps: number, v: View): Params | null; quiet?: string[];
  /** What letting go of a button changes (push buttons: held only while the mouse is down). */
  release?(p: Params, id: string): Params };

export type ViewMode = '2d' | '3d';
/** 2D drawing: an SVG fragment. */
export type Art = (p: Params, v: View) => string;

/** 3D model as a list of simple solids. x, y follow the board grid (pitches), z is the height above the board.
 *  `glow` (0–1) makes a solid light up in its own color; cylinders lie along `axis` (default z = upright). */
export type Vec = [number, number, number];
/** `lamp`: the solid is a light source (LED lens, display segment): with `glow` it shines much brighter. */
type Look = { color: string; glow?: number; opacity?: number; lamp?: boolean };
/** Text printed on the top face of a box (labels, displays), or `paint`: a picture painted on it (a painter in
 *  PAINT, parts/pcb.ts: a circuit board's top). */
type Print = { text?: string; ink?: string; paint?: string };
export type Solid =
  | ({ box: Vec; at: Vec; round?: number } & Print & Look)
  | ({ cyl: [radius: number, length: number]; at: Vec; axis?: 'x' | 'y' | 'z' } & Look)
  | ({ ball: number; at: Vec } & Look)
  | ({ lead: Vec[]; r?: number } & Look)
  /** A body of revolution along `axis`: `profile` = [radius, position] points from one end to the other. */
  | ({ lathe: [number, number][]; at: Vec; axis?: 'x' | 'y' | 'z' } & Look)
  /** A flat outline (board x, y) raised from height `z[0]` to `z[1]`. */
  | ({ prism: [number, number][]; z: [number, number] } & Look)
  /** Text printed on a flat face (no background, `color` = ink), `size` [w, h], facing up or toward the viewer (+y),
   *  turned by `turn` quarter turns counterclockwise (1: reads upward). `paint`: a painter's picture instead of the
   *  text (see Print); `picture`: one that changes (a display), `px` pixels, drawn again when its `id` changes. */
  | ({ decal: string; paint?: string; picture?: { id: string; px: [number, number]; draw(g: CanvasRenderingContext2D): void }; size: [number, number]; at: Vec; facing?: 'up' | 'front'; turn?: number; lit?: boolean } & Look)
  /** The light around a lit lamp, `halo` = its radius: a soft glow in the air and a spot on the board under it
   *  (z = 0); `glow` (0–1) = how bright. It is not a body (nothing collides with it or picks it). */
  | ({ halo: number; at: Vec } & Look);
export type Art3d = (p: Params, v: View) => Solid[];

/** A metal leg from inside the hole at (x, y) up to height z. */
export const leg = (x: number, y: number, z: number, ...more: Vec[]): Solid => ({
  lead: [[x, y, -0.3], [x, y, z], ...more],
  color: METAL,
});
export const METAL = '#c9ccd1';

/** [x0, y0, x1, y1] in local units. */
export type Box = [number, number, number, number];

/** A pad of a foot: its pin, its middle and size (mm), and if it has a hole: its width, and for a slot how much longer it is than
 *  wide (along the longer side of the pad; `tall`: along y). */
export type FootPad = [pin: string, x: number, y: number, w: number, h: number, more?: { drill?: number; slot?: number; tall?: boolean; shape?: 'round' | 'rect' | 'oval'; far?: true }];
/** One way a part stands on a board, made to a real drawing. `kicad`: its footprint in KiCad's library; `numbers`: what that
 *  calls the pads, if they are not numbered by pin. */
export type Foot = { id: string; name: string; pads: FootPad[]; solids: Art3d; kicad?: string; numbers?: string[] };

export type PartDef = {
  type: string;
  name: string;
  /** A pin with `terminal` is a jack on an instrument's case, not a leg in a hole: wires go from it to the board.
   *  `at` is its 3D position (local units), `color` the wire color it suggests. `does`: what the pin is for, in a
   *  few words (the pinout window of the components panel). `tag`: a short label for the pin where the body hides it
   *  (see `pins.ts`; by default taken from the name). A terminal with `up` is a socket of a board lying on the desk:
   *  its plug goes in from above. `same`: the pin (id) it is joined with in copper (a signal on two headers); list
   *  them in the symbol's `merge` too. */
  pins: { id: string; x: number; y: number; name: string; does?: string; terminal?: { at: Vec; color: string; up?: boolean }; tag?: string; same?: string }[];
  params: Record<string, Param>;
  defaults: Params;
  sim(p: Params): SimElement[];
  label(p: Params): string;
  /** More about the setting than `label`, for the hover tip and the part window (the potentiometer's resistances). */
  detail?(p: Params): string;
  /** Clicking the part changes this parameter: `hold` sets it to 1 while the mouse is down, `toggle` flips it. */
  press?: { param: string; mode: 'hold' | 'toggle' };
  art: { '2d': Art; '3d': Art3d };
  /** Optional SVG path (local units) for current dots of sim element k, from its first pin to its last. */
  flow?: Record<number, string>;
  /** The same for the 3D view: a polyline in local 3D coordinates. */
  flow3d?: Record<number, Vec[]>;
  /** Group in the components panel, and the schematic symbol shown there (SVG fragment, box -0.2..4.2 × -1.5..1.5). */
  group: (typeof GROUPS)[number];
  symbol: string;
  /** Where a new part goes: pins in a + and a − rail (battery), or on the desk behind the board (instruments). */
  place?: 'rail' | 'top';
  /** A board lying on the desk (`place` 'top'): its 2D drawing is the view from above, not a front panel, so nothing
   *  stands on it, its controls are on its top. */
  flat?: boolean;
  /** Area the body of the 2D drawing covers (legs and glow left out), [x0, y0, x1, y1] in local units, or
   *  a function of the settings when its size changes with them. Two parts whose areas overlap collide (see
   *  place.ts; their 3D bodies must not overlap either). An e2e test checks it against the drawing. */
  box: Box | ((p: Params) => Box);
  /** Its pin names are printed on the body next to each pin (a microcontroller board): no labels over it on hover. */
  printedPins?: boolean;
  /** Longest simulation time step the part needs (signal generator, oscilloscope), in seconds. */
  maxStep?(p: Params): number;
  /** Oscilloscope: the voltages it records, each [pin, reference pin], the time across the screen (s) and the trigger. */
  scope?: { channels: [string, string][]; window(p: Params): number; trigger(p: Params): Trigger };
  /** Buttons and knobs on the front panel that work (instruments). */
  controls?: Controls;
  /** A larger view shown in the part's window (meter display, oscilloscope screen): SVG fragment, viewBox 0 0 100 70. */
  panel?: Art;
  /** Imported from a part file (see ../partfile): its file, kept to save it with circuits that use it. */
  imported?: { file: unknown; notes: string[] };
  /** Own schematic symbol (imported parts); built-in parts have theirs in schematic/symbols.ts. */
  schematic?: () => Sym;
  /** Shown only for the board (a mounting hole is not on a schematic). */
  only?: 'pcb';
  /** Start of the ids of new parts of this type (default: the type). */
  ref?: string;
  /** Real parts and a generic one this type can be (the first is the default); chosen with the `model` parameter
   *  (see models.ts). Parameters marked `generic` are settings of the generic model only. */
  models?: Model[];
  /** Packages the generic model can be drawn in (`pkg` parameter); a real part has its own. */
  packages?: string[];
  /** Footprints of its own (connectors); the one with an empty id is its usual one. */
  feet?: Foot[];
  /** Words it is found by in the components search, besides its name (Polish and English). */
  words?: string[];
  /** Settings kept as text (a microcontroller's program), each with its longest length; not in the part window. */
  texts?: Record<string, number>;
  /** A microcontroller or FPGA board: how it is programmed (the Program window, see ../mcu.ts). */
  program?: 'arduino' | 'micropython' | 'hdl';
  /** The electronics of a module that the engine does not simulate (see ../displays.ts); made again when these
   *  settings (`key`) change. */
  module?: { key(p: Params): string; make(p: Params, id: string): Module; /** the pins of its supply */ supply: [string, string]; /** the lowest supply that it works from (V) */ least?(p: Params): number };
};

export const GROUPS = ['Sources', 'Instruments', 'Connectors', 'Basic parts', 'Semiconductors', 'Integrated circuits', 'Digital', 'Microcontrollers', 'FPGA', 'Outputs', 'Sensors', 'Tools', 'Imported'] as const;
