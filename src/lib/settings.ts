import type { ViewMode } from './parts/types';
import type { Series } from './units';
import type { LogicDefault } from './levels';
import { browserLang, type Lang } from './i18n';
import { BACKDROPS, type BackdropId } from './backdrops';

/** User options (Options window), kept in the browser between visits. */
export type Settings = {
  /** Language of the interface (see i18n.ts): the browser's until chosen in Options. */
  lang: Lang;
  running: boolean;
  showCurrent: boolean;
  /** Multiplier of the current dot speed. */
  currentSpeed: number;
  /** Overlays (see overlays.ts): voltage colors with logic levels, current values, part heat, warnings, pin labels. */
  showVoltage: boolean;
  showWireCurrent: boolean;
  showHeat: boolean;
  showWarnings: boolean;
  showPinLabels: boolean;
  /** Parts on the boards hidden, only their pins shown. */
  showPinsOnly: boolean;
  /** Overlays of the board: missing connections, broken design rules, how loaded the tracks are. */
  showMissing: boolean;
  showRules: boolean;
  showLoad: boolean;
  showTemp: boolean;
  showDrop: boolean;
  showDensity: boolean;
  showEmc: boolean;
  /** The field over the board: which one, how high over the copper (mm), and whether return currents flow right under the
   *  tracks, as those of fast signals do. */
  showField: boolean;
  field: 'magnetic' | 'electric';
  fieldHeight: number;
  fieldFast: boolean;
  /** Temperature of the air (°C) for the temperature map. */
  ambient: number;
  /** How the 2D board is drawn: copper layers in their colors, or as the made board looks. */
  look: 'layers' | 'real';
  /** The same for the board in 3D. */
  look3d: 'layers' | 'real';
  /** The copper layers other than the active one: drawn as they are, dimmed or hidden. */
  otherLayers: 'normal' | 'dim' | 'hide';
  /** Copper areas filled or only their outlines. */
  zoneFill: boolean;
  /** Drawing tracks: pushes other tracks aside, walks around them, or only marks what is in the way. */
  routeMode: 'push' | 'around' | 'mark';
  /** A new track that makes an older one of the same net unnecessary takes its place. */
  removeLoops: boolean;
  /** Tracks follow a dragged part. */
  dragTracks: boolean;
  /** Grid of parts and tracks (mm). */
  grid: number;
  /** Logic thresholds of nets without a logic chip (see levels.ts). */
  logicDefault: LogicDefault;
  /** The board in 2D or 3D, the schematic, or the programs of the microcontrollers beside one of them. */
  view: ViewMode | 'sch' | 'code';
  /** The board view last shown (2D or 3D): where V and P go back to from the schematic. */
  layer: ViewMode;
  /** The Program view works on the schematic's circuit instead of the board's, and shows it or only the states of its pins. */
  codeSch: boolean;
  preview: 'view' | 'states';
  /** Where the panels of the Program view are (see Ide.svelte): JSON, '' for the usual places. */
  ide: string;
  /** Lengths on the board are shown and typed in millimetres or mils. */
  units: 'mm' | 'mil';
  /** Simulated seconds per real second. */
  speed: number;
  /** The panel of nets and parts (on the left), and the box of layers (folded to its head when off). */
  nav: boolean;
  layerBox: boolean;
  /** The first steps show on an empty board. */
  firstSteps: boolean;
  /** Components panel open. */
  panel: boolean;
  /** A new Program window opens docked beside the board, and how wide the docked ones are (rem). */
  programDocked: boolean;
  programWidth: number;
  /** New parts come in their surface-mount case, where there is one. */
  smd: boolean;
  /** Typed resistor and capacitor values snap to this series of preferred values. */
  series: Series;
  /** Groups of the components panel that are folded away. */
  closedGroups: string[];
  /** The Advanced section of part windows is open. */
  advanced: boolean;
  /** Colors: light, dark or as the operating system is set. */
  theme: 'light' | 'dark' | 'system';
  /** Buzzers beep and relays click. */
  sound: boolean;
  /** Resistors show color bands or their value printed as text ("4k7"). */
  resistorMarking: 'bands' | 'printed';
  /** 3D view: High (full screen resolution), Balanced (at most 1.5 pixels per CSS pixel) or Low (no shadows, no
   *  smoothing, one pixel per CSS pixel). */
  quality3d: Quality3d;
  /** Format last chosen in the Save window. */
  saveFormat: SaveFormat;
  /** What lights up under the mouse: everything connected to it (net), or nothing. */
  highlight: 'net' | 'off';
  /** Brightness of the light around lit LEDs and lamps (0 = none, 1 = normal, 2 = strong). */
  ledGlow: number;
  /** Size of the current dots (1 = normal). */
  dotSize: number;
  /** 3D: parts and instruments cast shadows (also off at Low quality). */
  shadows: boolean;
  /** Simulation speed slider in the menu bar. */
  speedBar: boolean;
  /** What the board lies on in 2D and 3D (see backdrops.ts). */
  backdrop: BackdropId;
  /** 3D light (the lamp over the desk that casts the shadows): the direction it comes from (degrees round the desk,
   *  0 = from the right, 90 = from the front, 180 = from the left, 270 = from behind), how high it is (degrees above
   *  the desk, 90 = straight above) and how bright (1 = normal). */
  lightAngle: number;
  lightHeight: number;
  lightPower: number;
};

export type Quality3d = 'high' | 'balanced' | 'low';

/** What the Save window writes: the circuit file, a picture of the view or the SPICE netlist. */
export type SaveFormat = 'circuit' | 'png' | 'svg' | 'cir' | 'bom';

/** A phone held upright: the components panel would cover most of the board, so it starts closed. */
function narrow() {
  return typeof innerWidth === 'number' && innerWidth < 600;
}

export const DEFAULTS: Settings = { lang: browserLang(), running: true, showCurrent: true, currentSpeed: 1, showVoltage: false, showWireCurrent: false, showHeat: false, showWarnings: false, showPinLabels: false, showPinsOnly: false, showMissing: true, showRules: true, showLoad: false, showTemp: false, showDrop: false, showDensity: false, showEmc: false, showField: false, field: 'magnetic', fieldHeight: 1, fieldFast: false, ambient: 25, look: 'layers', look3d: 'real', otherLayers: 'normal', zoneFill: true, routeMode: 'push', removeLoops: true, dragTracks: true, grid: 1.27, units: 'mm', logicDefault: 'ttl', view: '2d', layer: '2d', codeSch: false, preview: 'view', ide: '', speed: 0.1, nav: false, layerBox: false, firstSteps: true, panel: !narrow(), programDocked: false, programWidth: 30, closedGroups: [], advanced: false, smd: true, series: 'any', theme: 'system', sound: true, resistorMarking: 'bands', quality3d: 'high', saveFormat: 'circuit', highlight: 'net', ledGlow: 1, dotSize: 1, shadows: true, speedBar: true, backdrop: 'plain', lightAngle: 207, lightHeight: 67, lightPower: 1 };
const KEY = 'pcb-settings';

/** What is drawn: the view, or the one beside the programs. */
export const shownView = (s: Settings): ViewMode | 'sch' => (s.view !== 'code' ? s.view : s.codeSch ? 'sch' : s.layer);

export function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (saved.backdrop && !BACKDROPS.some((b) => b.id === saved.backdrop)) delete saved.backdrop;
    return { ...DEFAULTS, ...saved };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {}
}
