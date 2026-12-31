// The part file format (`*.part.json`): a part described as data, so users can add their own components without
// changing the code. See README.md (Importing parts) for the format. Part files come from anyone: `validatePart`
// checks every field, keeps only known ones, and returns a normalized copy; nothing in a file is ever run as code
// and its SVG is rebuilt from safe elements only (svg.ts).
import { PART } from '../parts';
import { GROUPS, type Box, type PartDef } from '../parts/types';
import { KIND_PINS } from '../simulate';
import type { SymPin } from '../schematic/symbols';
import { BODY_PRESETS, SYMBOL_PRESETS, SYMBOL_ROLES, pinCountError, presetPins, type BodyLook, type BodyPreset, type SymbolPreset } from './presets';
import { SpiceError, translate } from './spice';
import { VARIADIC } from '../engine/devices';
import { compile, emptyScope, parse } from './expr';

export const PART_FORMAT = 'breadboard-part';
export const PART_VERSION = 1;
/** Largest part file (characters). */
export const MAX_PART_FILE = 300_000;

export type PinSpec = { id: string; name: string; x: number; y: number; does?: string; tag?: string };
/** An engine element between pins of the part or nodes inside it (any other name). */
export type ElementSpec = { kind: string; pins: string[]; params: Record<string, number | string> };
export type ModelSpec =
  | { elements: ElementSpec[] }
  /** Works like a part of the simulator: its type, its settings, and which of this part's pins each of its pins is. */
  | { like: string; params?: Record<string, number | string>; pins: Record<string, string> }
  /** A SPICE `.model` or `.subckt`; `pins` = the part's pins in the order of its nodes, `use` = which one. */
  | { spice: string; use?: string; pins?: string[]; w?: number; l?: number; /** the pin that node 0 inside the subcircuit is */ ground?: string };
export type SymbolSpec = { preset: SymbolPreset; pins?: string[] } | { svg: string; at: Record<string, SymPin>; body: Box };
export type BodySpec = BodyLook & { svg?: string };
/** A pad of a part that brings its own ones (a board from another program): on its pin, sizes in pitches, `turn` in degrees
 *  clockwise; without a hole it is on the part's side only. */
export type LandSpec = { pin: string; x: number; y: number; w: number; h: number; shape: 'round' | 'rect' | 'oval'; drill?: number; turn?: number;
  /** on the other side of the board (edge connectors); `join`: how a copper area meets it */
  far?: true; join?: 'solid' };
export type PartFile = {
  format: typeof PART_FORMAT;
  version: number;
  name: string;
  /** Short name for ids and the type (default: from the name). */
  id: string;
  /** Short text on the body and in hover tips (default: the name). */
  label: string;
  group: (typeof GROUPS)[number];
  description?: string;
  /** Letters of its designators (default: from its symbol). */
  prefix?: string;
  /** Where it is from (a library and its license). */
  source?: string;
  /** The name of its footprint, for the list of parts. */
  footprint?: string;
  pins: PinSpec[];
  body: BodySpec;
  /** Pads of its own instead of holes at its pins: up to 2000 pins, anywhere, and no model needed. */
  pads?: LandSpec[];
  symbol?: SymbolSpec;
  model: ModelSpec;
};

export class PartFileError extends Error {}

/** A part others can work like: one whose engine elements are all of it (no program, display, instrument or battery). */
export const canBeLike = (d: PartDef) => !d.imported && !d.module && !d.program && !d.scope && !d.only && !d.pins.some((p) => p.terminal) && !/^(label|probe|crystal|logicprobe|clock|testpoint)$/.test(d.type) && d.sim(d.defaults).length > 0;

/** Kinds an imported part may use: every engine element the app maps, except the instruments' sources. */
const NOT_IN_PARTS = new Set(['battery_pack', 'bench_psu', 'signal_gen']);
export const allowedKinds = () => Object.keys(KIND_PINS).filter((k) => !NOT_IN_PARTS.has(k));
/** Parameters of the basic elements (chips take any). */
export const KIND_PARAMS: Record<string, string[]> = {
  resistor: ['resistance'],
  capacitor: ['capacitance', 'esr', 'leakageResistance'],
  inductor: ['inductance', 'dcr'],
  diode: ['Is', 'n', 'vf', 'iRated'],
  schottky_diode: ['Is', 'n', 'vf', 'iRated'],
  zener_diode: ['vz', 'vf', 'n', 'iRated', 'iz_knee'],
  led: ['color', 'vf', 'iRated', 'n', 'Is'],
  bjt_npn: ['Is', 'betaF', 'betaR', 'nF', 'nR', 'earlyVoltage'],
  bjt_pnp: ['Is', 'betaF', 'betaR', 'nF', 'nR', 'earlyVoltage'],
  nmos: ['vto', 'k', 'lambda'],
  pmos: ['vto', 'k', 'lambda'],
  njfet: ['vto', 'idss', 'lambda'],
  pjfet: ['vto', 'idss', 'lambda'],
  voltage_source: ['voltage'],
  thermistor: ['rNominal', 'beta', 'tempC'],
};
/** Parameters that must be there and positive. */
const REQUIRED: Record<string, string> = { resistor: 'resistance', capacitor: 'capacitance', inductor: 'inductance' };

const PIN_ID = /^[A-Za-z0-9_+-]{1,16}$/;
const NODE = /^[A-Za-z0-9_.:~+-]{1,64}$/;
const PARAM = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Plain text: no markup characters or control characters, trimmed, at most `max` long. */
export const plain = (s: unknown, max: number) =>
  typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f<>&"'`\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '';
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 16).replace(/-+$/, '') || 'part';

/** Checks a part file and returns its normalized form. Throws `PartFileError` listing what is wrong. */
export function validatePart(data: unknown): PartFile {
  const errors: string[] = [];
  const bad = (msg: string) => void (errors.length < 12 && errors.push(msg));
  const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
  if (!obj(data)) throw new PartFileError('A part file is a JSON object.');
  const d = data;
  if (d.format !== undefined && d.format !== PART_FORMAT) throw new PartFileError(`This is not a part file (format must be "${PART_FORMAT}").`);
  if (typeof d.version === 'number' && d.version > PART_VERSION) throw new PartFileError('This part file was made for a newer version of the simulator.');
  const num = (x: unknown, what: string, lo: number, hi: number, int = false) => {
    if (typeof x !== 'number' || !Number.isFinite(x) || x < lo || x > hi || (int && !Number.isInteger(x))) {
      bad(`${what} must be ${int ? 'a whole number' : 'a number'} from ${lo} to ${hi}.`);
      return undefined;
    }
    return x;
  };
  const opt = <T>(x: unknown, f: (x: unknown) => T | undefined) => (x === undefined ? undefined : f(x));
  const box = (x: unknown, what: string, most = 40): Box | undefined => {
    if (!Array.isArray(x) || x.length !== 4 || x.some((v) => typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > most) || x[0] >= x[2] || x[1] >= x[3]) {
      bad(`${what} must be [x0, y0, x1, y1] with x0 < x1 and y0 < y1 (pitches, within ±${most}).`);
      return undefined;
    }
    return x.map((v) => +v.toFixed(3)) as Box;
  };

  const name = plain(d.name, 60);
  if (!name) bad('The part needs a name.');
  const label = plain(d.label, 24) || name.slice(0, 24);
  const id = slug(plain(d.id, 40) || label || name);
  const groupName = d.group === undefined ? 'Imported' : plain(d.group, 40);
  const group = GROUPS.find((g) => g.toLowerCase() === groupName.toLowerCase());
  if (!group) bad(`group must be one of: ${GROUPS.join(', ')}.`);
  const description = plain(d.description, 300) || undefined, source = plain(d.source, 120) || undefined, prefix = /^[A-Z]{1,4}$/.test(String(d.prefix)) ? String(d.prefix) : undefined;

  // Body first: its preset decides where the legs are.
  const b = obj(d.body) ? d.body : {};
  if (!obj(d.body)) bad('The part needs a body: { "preset": "axial" | "radial" | "to92" | "to220" | "dip" | "sip" | "box", … }.');
  const raw = String(b.preset ?? '').toLowerCase().replace(/[-_\s]/g, '');
  const m = /^([a-z]+?\d*?)(\d*)$/.exec(raw);
  const [presetName, count] = raw.startsWith('to') ? [raw, ''] : [m?.[1] ?? raw, m?.[2] ?? ''];
  const preset = BODY_PRESETS.find((p) => p === presetName) as BodyPreset | undefined;
  if (obj(d.body) && !preset) bad(`body.preset must be one of: axial, radial, TO-92, TO-220, DIP-N, SIP-N, box (not "${String(b.preset ?? '')}").`);

  // Pins.
  const list = Array.isArray(d.pins) ? d.pins : [], land = Array.isArray(d.pads) && d.pads.length > 0, most = land ? 2000 : 40, reach = land ? 100 : 30;
  if (!list.length || list.length > most) bad(`The part needs 1 to ${most} pins.`);
  if (land && preset && preset !== 'box') bad('A part with its own pads has a box body.');
  if (preset) {
    const e = pinCountError(preset, list.length);
    if (e && !land) bad(e);
    if (count && +count !== list.length) bad(`The body is ${raw.toUpperCase()} but the part has ${list.length} pins.`);
  }
  const look: BodyLook = { preset: preset ?? 'box' };
  if (preset === 'axial') look.span = opt(b.span, (x) => num(x, 'body.span', 3, 10, true));
  const at = preset && preset !== 'box' ? presetPins(look, list.length) : null;
  const pins: PinSpec[] = [];
  list.slice(0, most).forEach((p, k) => {
    if (!obj(p)) return bad(`pins[${k}] must be an object.`);
    const pid = typeof p.id === 'string' ? p.id : typeof p.id === 'number' ? String(p.id) : '';
    if (!PIN_ID.test(pid)) return bad(`pins[${k}].id must be 1–16 letters, digits, _ + or -.`);
    if (pins.some((q) => q.id === pid)) return bad(`Two pins have the id "${pid}".`);
    let x = opt(p.x, (v) => num(v, `pins[${k}].x`, -reach, reach, !land));
    let y = opt(p.y, (v) => num(v, `pins[${k}].y`, -reach, reach, !land));
    if (at?.[k]) {
      if ((x !== undefined && x !== at[k][0]) || (y !== undefined && y !== at[k][1]))
        bad(`pins[${k}] (${pid}) is not where a ${preset} body has its leg ${k + 1} (${at[k][0]}, ${at[k][1]}): leave x and y out.`);
      [x, y] = at[k];
    } else if (x === undefined || y === undefined) [x, y] = preset === 'box' && (p.x !== undefined || p.y !== undefined) ? [x ?? 0, y ?? 0] : [k, 0];
    const pin: PinSpec = { id: pid, name: plain(p.name, 60) || pid, x: x!, y: y! };
    const does = plain(p.does, 120);
    if (does) pin.does = does;
    const tag = plain(p.tag, 6);
    if (tag) pin.tag = tag;
    pins.push(pin);
  });
  const ids = pins.map((p) => p.id);
  const spots = new Set<string>();
  for (const p of pins) {
    if (spots.has(`${p.x},${p.y}`)) bad(`Two pins are at ${p.x}, ${p.y}.`);
    spots.add(`${p.x},${p.y}`);
  }
  // Positions are relative to the first pin (the body's area moves along).
  const [dx, dy] = pins.length && !land ? [pins[0].x, pins[0].y] : [0, 0];
  for (const p of pins) (p.x -= dx), (p.y -= dy);

  const pads: LandSpec[] = [];
  if (land) (d.pads as unknown[]).slice(0, 3000).forEach((p, k) => {
    if (!obj(p)) return bad(`pads[${k}] must be an object.`);
    if (!ids.includes(String(p.pin))) return bad(`pads[${k}].pin must be the id of a pin.`);
    const x = num(p.x, `pads[${k}].x`, -100, 100), y = num(p.y, `pads[${k}].y`, -100, 100), w = num(p.w, `pads[${k}].w`, 0.01, 40), h = num(p.h, `pads[${k}].h`, 0.01, 40);
    const drill = opt(p.drill, (v) => num(v, `pads[${k}].drill`, 0, 10)), turn = opt(p.turn, (v) => num(v, `pads[${k}].turn`, -360, 360));
    if (x === undefined || y === undefined || w === undefined || h === undefined) return;
    pads.push({ pin: String(p.pin), x, y, w, h, shape: p.shape === 'round' || p.shape === 'oval' ? p.shape : 'rect', ...(drill && { drill }), ...(turn && { turn }), ...(p.far === true && { far: true as const }), ...(p.join === 'solid' && { join: 'solid' as const }) });
  });

  // The rest of the body.
  const body: BodySpec = { preset: look.preset };
  if (look.span !== undefined) body.span = look.span;
  if (b.color !== undefined) typeof b.color === 'string' && COLOR.test(b.color) ? (body.color = b.color.toLowerCase()) : bad('body.color must be a color like #1a2b3c.');
  if (b.ink !== undefined) typeof b.ink === 'string' && COLOR.test(b.ink) ? (body.ink = b.ink.toLowerCase()) : bad('body.ink must be a color like #ffffff.');
  if (b.text !== undefined) body.text = plain(b.text, 24);
  for (const [k, lo, hi] of [['length', 0.3, 9], ['diameter', 0.2, 4], ['height', 0.2, 8]] as const) {
    const v = opt(b[k], (x) => num(x, `body.${k}`, lo, hi));
    if (v !== undefined) body[k] = v;
  }
  if (b.band !== undefined) ids.includes(String(b.band)) ? (body.band = String(b.band)) : bad('body.band must be the id of a pin.');
  if (b.box !== undefined) {
    const v = box(b.box, 'body.box', land ? 100 : 40);
    if (v) body.box = [v[0] - dx, v[1] - dy, v[2] - dx, v[3] - dy];
  }
  if (b.svg !== undefined) {
    try {
      body.svg = sanitizeSvg(b.svg as string);
    } catch (e) {
      bad(`body.svg: ${(e as Error).message}`);
    }
  }

  // The electrical model.
  const mdl = obj(d.model) ? d.model : null;
  let model: ModelSpec = { elements: [] };
  let spiceType: string | undefined;
  let spiceOrder: string[] | undefined;
  if (!mdl && land) {
    // Only copper and a body: nothing in it conducts.
  } else if (!mdl) bad('The part needs a model: { "elements": [...] } or { "spice": ".model …" }.');
  else if (typeof mdl.like === 'string') {
    const base = Object.hasOwn(PART, mdl.like) ? PART[mdl.like] : undefined, map: Record<string, string> = {}, params: Record<string, number | string> = {};
    if (!base || !canBeLike(base)) bad(`model.like: there is no part "${plain(mdl.like, 40)}" a part can work like.`);
    else {
      for (const [k, v] of Object.entries(obj(mdl.pins) ? mdl.pins : {})) if (base.pins.some((p) => p.id === k) && ids.includes(String(v))) map[k] = String(v);
      if (!Object.keys(map).length) bad('model.pins must say which pin of this part each pin of the other part is.');
      for (const [k, v] of Object.entries(obj(mdl.params) ? mdl.params : {})) {
        const spec = base.params[k], text = base.texts?.[k];
        if (spec ? ('options' in spec ? spec.options.some(([o]) => o === v) : typeof v === 'number' && v >= spec.range[0] && v <= spec.range[1]) : k === 'model' ? base.models?.some((q) => q.id === v) : typeof v === 'string' && text !== undefined && v.length <= text) params[k] = v as number | string;
      }
      model = { like: mdl.like, pins: map, ...(Object.keys(params).length && { params }) };
    }
  } else if (typeof mdl.spice === 'string') {
    const order = Array.isArray(mdl.pins) ? mdl.pins.map(String) : ids;
    if (order.some((p) => !ids.includes(p))) bad('model.pins must list ids of the part\'s pins.');
    const spec: ModelSpec = { spice: mdl.spice.slice(0, 200_000) };
    if (mdl.use !== undefined) spec.use = plain(mdl.use, 60);
    if (Array.isArray(mdl.pins)) spec.pins = order;
    if (mdl.w !== undefined) spec.w = num(mdl.w, 'model.w', 1e-9, 1);
    if (mdl.l !== undefined) spec.l = num(mdl.l, 'model.l', 1e-9, 1);
    if (mdl.ground !== undefined) {
      if (!ids.includes(String(mdl.ground))) bad('model.ground must be the id of one of the part\'s pins.');
      spec.ground = String(mdl.ground);
    }
    try {
      const t = translate(spec.spice, order, spec.use, { w: spec.w, l: spec.l }, { ground: spec.ground });
      spiceType = t.type === 'd' && t.elements.some((e) => e.kind === 'zener_diode') && +(t.elements.find((e) => e.kind === 'zener_diode')!.params.vz) < 30 ? 'zener' : t.type;
      spiceOrder = order;
    } catch (e) {
      if (e instanceof SpiceError) bad(`model.spice: ${e.message}`);
      else throw e;
    }
    model = spec;
  } else if (Array.isArray(mdl.elements)) {
    const kinds = allowedKinds();
    if ((!mdl.elements.length && !land) || mdl.elements.length > 200) bad('model.elements must have 1 to 200 elements.');
    const elements: ElementSpec[] = [];
    mdl.elements.slice(0, 200).forEach((el, k) => {
      const where = `model.elements[${k}]`;
      if (!obj(el)) return bad(`${where} must be an object.`);
      const kind = String(el.kind ?? '');
      if (!kinds.includes(kind)) return bad(`${where}.kind "${kind}" is not an element the simulator has (${kinds.join(', ')}).`);
      const free = VARIADIC.has(kind), want = free ? 2 : KIND_PINS[kind].length;
      const ep = Array.isArray(el.pins) ? el.pins.map((p) => (typeof p === 'number' ? String(p) : p)) : [];
      if (free ? ep.length < 2 || ep.length > KIND_PINS[kind].length : ep.length !== want) return bad(`${where}: a ${kind} has ${want} pins (${KIND_PINS[kind].join(', ')}), not ${ep.length}.`);
      if (ep.some((p) => typeof p !== 'string' || (p !== '' && !NODE.test(p)))) return bad(`${where}.pins: pin ids, names of nodes inside the part (letters, digits, _ . : ~ + -) or "" for not connected.`);
      const params: Record<string, number | string> = {};
      const known = KIND_PARAMS[kind];
      for (const [key, v] of Object.entries(obj(el.params) ? el.params : {})) {
        if (kind === 'bsource' && key === 'expr') {
          try { compile(parse(String(v).slice(0, 600)), emptyScope()); params[key] = String(v).slice(0, 600); } catch { bad(`${where}.params.expr is not a formula of v(x0), v(x1)…`); }
        } else if (!PARAM.test(key)) bad(`${where}.params: "${plain(key, 32)}" is not a parameter name.`);
        else if (known && !known.includes(key)) bad(`${where}.params: a ${kind} has no "${key}" (it takes ${known.join(', ')}).`);
        else if (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e15) params[key] = v;
        else if (typeof v === 'string' && /^[\w .+-]{0,32}$/.test(v)) params[key] = v;
        else bad(`${where}.params.${key} must be a number (or a short word).`);
      }
      const need = REQUIRED[kind];
      if (need && !(typeof params[need] === 'number' && (params[need] as number) > 0)) bad(`${where}: a ${kind} needs a positive ${need}.`);
      elements.push({ kind, pins: ep as string[], params });
    });
    model = { elements };
  } else if (typeof mdl.like !== 'string') bad('model must have "elements" (a list of engine elements) or "spice" (a .model or .subckt).');

  // The schematic symbol.
  let symbol: SymbolSpec | undefined;
  const s = d.symbol;
  if (s !== undefined) {
    if (!obj(s)) bad('symbol must be an object.');
    else if (s.svg !== undefined) {
      const atPins: Record<string, SymPin> = {};
      const given = obj(s.at) ? s.at : {};
      for (const pid of ids) {
        const v = given[pid];
        // A pin of a pad the symbol does not show (not connected, a mounting pad).
        if (v === undefined && land) continue;
        const ok = Array.isArray(v) && v.length === 4 && v.every((n) => Number.isInteger(n) && Math.abs(n as number) <= (land ? 3000 : 30)) && Math.abs(v[2] as number) + Math.abs(v[3] as number) === 1;
        if (!ok) bad(`symbol.at.${pid} must be [x, y, dx, dy]: whole grid numbers and the direction its lead points ([-1, 0] left, [1, 0] right, [0, -1] up, [0, 1] down).`);
        else atPins[pid] = v as SymPin;
      }
      const sb = box(s.body, 'symbol.body', land ? 3000 : 40);
      try {
        const svg = sanitizeSvg(s.svg as string);
        if (sb) symbol = { svg, at: atPins, body: sb };
      } catch (e) {
        if (e instanceof SvgError) bad(`symbol.svg: ${e.message}`);
        else throw e;
      }
    } else {
      const sp = SYMBOL_PRESETS.find((p) => p === String(s.preset ?? '').toLowerCase());
      if (!sp) bad(`symbol.preset must be one of: ${SYMBOL_PRESETS.join(', ')}.`);
      else {
        symbol = { preset: sp };
        if (s.pins !== undefined) {
          const roles = sp === 'box' ? ids : SYMBOL_ROLES[sp];
          const order = Array.isArray(s.pins) ? s.pins.map(String) : [];
          if (order.length !== roles.length || order.some((p) => !ids.includes(p)) || new Set(order).size !== order.length)
            bad(`symbol.pins must list ${roles.length} different pin ids (${sp === 'box' ? 'every pin' : roles.join(', ')}).`);
          else symbol.pins = order;
        } else if (sp !== 'box' && SYMBOL_ROLES[sp].length !== ids.length) bad(`A ${sp} symbol has ${SYMBOL_ROLES[sp].length} pins, the part has ${ids.length}.`);
      }
    }
  } else if (spiceType && spiceType in SYMBOL_ROLES) {
    // A SPICE model gets the symbol of its device, on the pins in the model's order.
    symbol = { preset: spiceType as SymbolPreset, pins: spiceOrder };
  }

  if (errors.length) throw new PartFileError(errors.join('\n'));
  const out: PartFile = { format: PART_FORMAT, version: PART_VERSION, name, id, label, group: group!, pins, body, model };
  if (description) out.description = description;
  if (prefix) out.prefix = prefix;
  if (source) out.source = source;
  if (plain(d.footprint, 80)) out.footprint = plain(d.footprint, 80);
  if (pads.length) out.pads = pads;
  if (symbol) out.symbol = symbol;
  return out;
}

// Inline SVG from part files. A part file can come from anyone, so its drawing is never inserted as it is: it is
// read into elements and attributes, and written out again with only simple shapes and plain presentation
// attributes whose values are numbers, colors or path data. Scripts, event handlers, links, styles, images,
// foreignObject, entities and anything that could load something from outside are dropped.

/** Shapes and groups that are kept; everything else is dropped together with what is inside it. */
const ELEMENTS = new Set(['g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan']);

const NUMBER = /^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;
const LENGTH = /^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?(px|%)?$/i;
const NUMBERS = /^[-+0-9.eE,\s]*$/;
const PATH = /^[-+0-9.eE,\sMmLlHhVvCcSsQqTtAaZz]*$/;
const SVG_COLOR = /^(#[0-9a-f]{3,8}|[a-z]{1,20}|none|currentcolor)$/i;
const TRANSFORM = /^\s*((translate|rotate|scale|matrix|skewX|skewY)\s*\([-+0-9.eE,\s]*\)\s*,?\s*)*$/;
const WORD = /^[a-z][a-z-]{0,20}$/i;

/** Allowed attributes and the values they take. */
const ATTRIBUTES: Record<string, RegExp> = {
  x: LENGTH, y: LENGTH, x1: LENGTH, y1: LENGTH, x2: LENGTH, y2: LENGTH, cx: LENGTH, cy: LENGTH, r: LENGTH, rx: LENGTH, ry: LENGTH,
  width: LENGTH, height: LENGTH, dx: LENGTH, dy: LENGTH,
  d: PATH, points: NUMBERS, transform: TRANSFORM,
  fill: SVG_COLOR, stroke: SVG_COLOR, 'stroke-width': LENGTH, 'stroke-dasharray': NUMBERS, 'stroke-linecap': WORD, 'stroke-linejoin': WORD,
  opacity: NUMBER, 'fill-opacity': NUMBER, 'stroke-opacity': NUMBER, 'fill-rule': WORD,
  'font-size': LENGTH, 'font-weight': /^(bold|normal|[1-9]00)$/, 'text-anchor': /^(start|middle|end)$/,
  'font-family': /^[a-z0-9 ,-]{1,60}$/i,
  class: /^(fill|pins)$/,
};

export class SvgError extends Error {}

const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** The few character references a drawing needs; any other entity is dropped. */
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]\w{0,30})?;?/gi, (_, e: string | undefined) => {
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (!e) return '';
    if (e[0] !== '#') return named[e.toLowerCase()] ?? '';
    const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code >= 32 && code < 0xd800 ? String.fromCodePoint(code) : '';
  });

/** Largest drawing accepted (characters). */
export const MAX_SVG = 400_000;

/**
 * A safe copy of an SVG fragment: allowed elements with allowed attributes, text escaped. Unknown elements are
 * dropped with everything inside them; unknown attributes and values that do not fit are dropped. Throws
 * `SvgError` for text that is not well-formed (unclosed tags) or too large.
 */
export function sanitizeSvg(src: string): string {
  if (typeof src !== 'string') throw new SvgError('The drawing must be SVG text.');
  if (src.length > MAX_SVG) throw new SvgError(`The drawing is too large (over ${MAX_SVG} characters).`);
  // Comments, CDATA, doctype and processing instructions go first.
  const text = src.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<![^>]*>/g, '').replace(/<\?[\s\S]*?\?>/g, '');
  const out: string[] = [];
  /** Open elements: name and whether it is kept (a dropped one drops everything inside it). */
  const stack: { name: string; keep: boolean; bare?: boolean }[] = [];
  const keeping = () => stack.every((s) => s.keep);
  const tag = /<\s*(\/?)\s*([a-zA-Z][\w:.-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)\s*>/g;
  let at = 0;
  for (let m; (m = tag.exec(text)); ) {
    const between = text.slice(at, m.index);
    if (between.includes('<')) throw new SvgError('The drawing is not well-formed SVG.');
    if (keeping() && between.trim()) out.push(escapeText(decode(between)));
    at = tag.lastIndex;
    const [, close, rawName, attrs, selfClose] = m;
    const name = rawName.toLowerCase();
    if (close) {
      const open = stack.pop();
      if (!open || open.name !== name) throw new SvgError(`The drawing is not well-formed SVG (</${rawName}>).`);
      if (open.keep && !open.bare && keeping()) out.push(`</${name}>`);
      continue;
    }
    // An <svg> wrapper is left out, what is inside it is kept.
    if (name === 'svg') {
      if (!selfClose) stack.push({ name, keep: true, bare: true });
      continue;
    }
    const keep = ELEMENTS.has(name);
    if (keep && keeping()) {
      const kept: string[] = [];
      const attr = /([^\s=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g;
      for (let a; (a = attr.exec(attrs)); ) {
        const key = a[1].toLowerCase();
        const value = decode((a[2] ?? '').replace(/^["']|["']$/g, '')).trim();
        const rule = Object.hasOwn(ATTRIBUTES, key) ? ATTRIBUTES[key] : undefined;
        if (rule && value.length <= 4000 && rule.test(value) && !/url|script|expression/i.test(value)) kept.push(`${key}="${value}"`);
      }
      out.push(`<${name}${kept.map((k) => ' ' + k).join('')}${selfClose ? '/' : ''}>`);
    }
    if (!selfClose) stack.push({ name, keep });
  }
  const rest = text.slice(at);
  if (rest.includes('<') || stack.length) throw new SvgError('The drawing is not well-formed SVG (an element is not closed).');
  if (keeping() && rest.trim()) out.push(escapeText(decode(rest)));
  return out.join('');
}
