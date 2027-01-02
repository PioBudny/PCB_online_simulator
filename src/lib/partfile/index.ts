// Imported parts: part files (format.ts) turned into part definitions, the user's library of them (kept in the
// browser), the parts embedded in saved circuits and links, and reading files the user imports (part files or SPICE
// libraries).
import { PART, registerPart, unregisterPart } from '../parts';
import { FP_FORMAT, footprintsIn, useFootprints } from '../pcb/ownfp';
import { LIKE } from '../parts/discretes';
import type { Params, PartDef, SimElement } from '../parts/types';
import type { Circuit } from '../circuit';
import { chipIcon } from '../parts/dip';
import { symbolOf, type Sym } from '../schematic/symbols';
import { makeBody, presetIcon, presetSymbol, ownSymbol, SYMBOL_ROLES } from './presets';
import { MAX_PART_FILE, PART_FORMAT, PartFileError, plain, validatePart, type ModelSpec, type PartFile, type PinSpec } from './format';
import { parseSpice, translate, SpiceError, MODEL_PINS, type SpiceLib, type ModelType, type Files } from './spice';

export { PartFileError, validatePart, type PartFile } from './format';
export { SpiceError } from './spice';

/** FNV-1a hash of a text, 6 base-36 digits. */
function hash(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36).padStart(7, '0').slice(-6);
}
/** The part type of a (normalized) part file: its id and a hash of its contents, so two different files never share
 *  a type, and the same file gets the same type on every computer. */
export const typeOf = (f: PartFile) => `imp-${f.id}-${hash(JSON.stringify(f))}`;

/** The engine elements of a part file, and what was left out of its SPICE model. */
export function elementsOf(f: PartFile): { elements: SimElement[]; notes: string[] } {
  const m = f.model;
  if ('elements' in m) return { elements: m.elements, notes: [] };
  if ('like' in m) return { elements: likeSim(m)(PART[m.like].defaults), notes: [] };
  const t = translate(m.spice, m.pins ?? f.pins.map((p) => p.id), m.use, { w: m.w, l: m.l }, { ground: m.ground });
  return { elements: t.elements, notes: t.notes };
}

/** The elements of the part it works like, on this part's pins; a pin it does not have is a node inside. */
const likeSim = (m: Extract<ModelSpec, { like: string }>) => {
  const base = PART[m.like], to = (pin: string) => m.pins[pin] ?? (base.pins.some((p) => p.id === pin) ? `~${pin}` : pin);
  return (p: Params): SimElement[] => base.sim(p).map((e) => ({ ...e, pins: e.pins.map(to) }));
};
/** A symbol with other names of its pins. */
const renamed = (s: Sym, pins: Record<string, string>): Sym => ({ ...s, pins: Object.fromEntries(Object.entries(s.pins).flatMap(([p, at]) => (pins[p] ? [[pins[p], at]] : []))), merge: s.merge?.map((g) => g.flatMap((p) => pins[p] ?? [])).filter((g) => g.length > 1) });
/** Whether something is simulated in a part. */
export const simulated = (def: PartDef) => { const m = (def.imported?.file as PartFile | undefined)?.model; return !m || !('elements' in m) || m.elements.length > 0; };

/** Pins of a role-based symbol: given in the file, else matched by id (c, b, e…), else in the file's order. */
function rolePins(f: PartFile, roles: string[]) {
  const ids = f.pins.map((p) => p.id);
  const byId = roles.map((r) => ids.find((id) => id.toLowerCase() === r));
  return byId.every(Boolean) ? (byId as string[]) : ids.slice(0, roles.length);
}

/** The part definition of a (normalized) part file. */
export function buildPart(f: PartFile): PartDef {
  const type = typeOf(f);
  const { elements, notes } = elementsOf(f);
  const pins = f.pins.map((p: PinSpec) => ({ id: p.id, x: p.x, y: p.y, name: p.name, ...(p.does && { does: p.does }), ...(p.tag && { tag: p.tag }) }));
  const body = makeBody(f.body, pins, f.label);
  const ids = pins.map((p) => p.id);
  const s = f.symbol, m = f.model, base = 'like' in m ? PART[m.like] : undefined;
  let sym: Sym | undefined;
  const schematic = () =>
    (sym ??=
      !s && base && 'like' in m ? renamed(symbolOf(base.type), m.pins)
      : !s ? presetSymbol('box', ids, ids)
      : 'svg' in s ? ownSymbol(s.svg, s.at, s.body)
      : s.preset === 'box' ? presetSymbol('box', s.pins ?? ids, s.pins ?? ids)
      : presetSymbol(s.preset, s.pins ?? rolePins(f, SYMBOL_ROLES[s.preset]), ids));
  const icon = s && 'preset' in s ? presetIcon(s.preset, f.label) : base && base.pins.length < 4 ? base.symbol : chipIcon(f.label.slice(0, 6).replace(/[^\w .+-]/g, '') || 'IC');
  const svg = f.body.svg;
  return {
    type,
    name: f.name,
    group: f.group,
    box: svg && f.body.box ? f.body.box : body.box,
    symbol: icon,
    pins,
    ...(base && 'like' in m
      ? { params: base.params, defaults: { ...base.defaults, ...m.params }, sim: likeSim(m), label: (p) => (base.pins.length < 4 ? base.label(p) : f.label), press: base.press, models: base.models, texts: base.texts, words: base.words, controls: base.controls, maxStep: base.maxStep }
      // Fresh copies: the engine may keep state in an element's parameters.
      : { params: {}, defaults: {}, sim: () => elements.map((e) => ({ kind: e.kind, pins: [...e.pins], params: { ...e.params } })), label: () => f.label }),
    detail: f.description ? () => f.description! : undefined,
    art: { '2d': svg ? () => svg : body.art['2d'], '3d': body.art['3d'] },
    imported: { file: f, notes },
    schematic,
    ref: `${f.id}-`,
  };
}

// The library: part files the user imported, kept in the browser; they are in the components panel on every visit.
const STORE = 'pcb-parts';
/** Most parts in the library. */
export const MAX_LIBRARY = 200;
let library: PartFile[] = [];

function store() {
  try {
    localStorage.setItem(STORE, JSON.stringify(library));
  } catch {}
}

/** Adds (normalized) part files to the components panel; `keep`: also to the library in the browser. Returns
 *  their definitions. A file already there is not added twice. */
export function addParts(files: PartFile[], keep = true): PartDef[] {
  const defs: PartDef[] = [];
  for (const f of files) {
    const type = typeOf(f);
    const def = PART[type]?.imported ? PART[type] : buildPart(f);
    registerPart(def);
    if ('like' in f.model) LIKE[def.type] = LIKE[f.model.like] ?? f.model.like;
    defs.push(def);
    if (keep && !library.some((g) => typeOf(g) === type)) library.push(f);
  }
  if (library.length > MAX_LIBRARY) library = library.slice(-MAX_LIBRARY);
  if (keep) store();
  return defs;
}

/** Takes an imported part type out of the components panel and the library. Parts of it in the circuit stay. */
export function removePart(type: string) {
  library = library.filter((f) => typeOf(f) !== type);
  store();
  unregisterPart(type);
}

/** The part files in the user's library. */
export const libraryFiles = () => [...library];

/** Reads the library from the browser (done once when the app starts). Files that no longer pass are skipped. */
export function loadLibrary() {
  library = [];
  let list: unknown;
  try {
    list = JSON.parse(localStorage.getItem(STORE) ?? '[]');
  } catch {
    return;
  }
  if (!Array.isArray(list)) return;
  const ok: PartFile[] = [];
  for (const x of list.slice(0, MAX_LIBRARY))
    try {
      ok.push(validatePart(x));
    } catch {}
  addParts(ok, false);
  library = ok;
}
if (typeof localStorage !== 'undefined') loadLibrary();

// Embedding: a saved circuit or a link carries the part files of the imported parts it uses, so it opens anywhere.
/** Most part files embedded in one circuit. */
export const MAX_EMBEDDED = 400;

/** The circuit with `lib`: the part files of the imported parts it uses (the circuit itself when there are none). */
export function withLib(c: Circuit): Circuit {
  const files = [...new Set(c.parts.map((p) => p.type))].map((t) => PART[t]?.imported?.file).filter(Boolean) as PartFile[];
  const own = footprintsIn(c.parts);
  return files.length || own.length ? { ...c, lib: [...files, ...own] } : c;
}

/** Registers the part files embedded in a circuit from outside (for this visit; they are not added to the library).
 *  Files that do not pass the checks are skipped: the parts that use them are then dropped like unknown parts. */
export function useLib(lib: unknown) {
  if (!Array.isArray(lib)) return;
  useFootprints(lib);
  const ok: PartFile[] = [];
  for (const x of lib.slice(0, MAX_EMBEDDED * 2).filter((x) => x?.format !== FP_FORMAT))
    try {
      ok.push(validatePart(x));
    } catch {}
  addParts(ok, false);
}

// Importing files.
/** A file that is a part file or a SPICE library rather than a circuit. */
export const isPartFileName = (name: string) => /\.(part\.json|lib|mod|sub|sp|spi|spice)$/i.test(name);
/** Text that is a part file (or a list of them), not a circuit. */
export const looksLikePartFile = (text: string) => text.includes(`"${PART_FORMAT}"`) && !text.includes('"pcb-project"');

export type ImportResult = { files: PartFile[]; notes: string[] };

/** Reads an imported file: a part file, a list of part files, or SPICE text with models and subcircuits. Throws
 *  `PartFileError` / `SpiceError` when nothing in it can be used. */
export function readParts(name: string, text: string, others: Files = new Map()): ImportResult {
  if (text.length > MAX_PART_FILE * 10) throw new PartFileError('The file is too large.');
  const json = /\.json$/i.test(name) || /^\s*[[{]/.test(text);
  if (!json) return partsFromSpice(text, others);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new PartFileError('This is not a part file (it is not valid JSON).');
  }
  const list = Array.isArray(data) ? data : [data];
  if (!list.length) throw new PartFileError('The file has no parts in it.');
  const files: PartFile[] = [];
  const notes: string[] = [];
  for (const [k, x] of list.slice(0, 50).entries())
    try {
      files.push(validatePart(x));
    } catch (e) {
      if (list.length === 1 || !(e instanceof PartFileError)) throw e;
      notes.push(`Part ${k + 1} skipped: ${e.message}`);
    }
  if (!files.length) throw new PartFileError(notes.join('\n'));
  return { files, notes: [...notes, ...files.flatMap((f) => elementsOf(f).notes.map((n) => `${f.name}: ${n}`))] };
}

/** Names as written in the file (the reader works in lower case). */
const original = (text: string, card: string, fallback: string) => new RegExp(`\\${card}\\s+(\\S+)`, 'i').exec(text)?.[1] ?? fallback;

/** SPICE text with the cards a subcircuit needs: itself, the models and subcircuits it uses. */
function textFor(lib: SpiceLib, name: string, seen = new Set<string>()): string {
  if (seen.has(name)) return '';
  seen.add(name);
  const sub = lib.subckts.get(name);
  if (!sub) return lib.models.get(name)?.text ?? '';
  const used = new Set(sub.cards.flatMap((c) => c.tokens));
  const models = [...lib.models.values()].filter((m) => used.has(m.name) && !sub.text.includes(m.text)).map((m) => m.text);
  const subs = [...lib.subckts.keys()].filter((s) => s !== name && used.has(s)).map((s) => textFor(lib, s, seen));
  return [sub.text, ...models, ...subs].filter(Boolean).join('\n');
}
/** The same with the library's global `.param` and `.func` cards before it. */
const partText = (lib: SpiceLib, name: string) => [lib.header, textFor(lib, name)].filter(Boolean).join('\n');

/** The port a subcircuit that uses node 0 inside has as its ground: the one named like a negative supply. */
function ground(ports: string[], cards: { tokens: string[] }[]) {
  if (!cards.some((c) => !c.tokens[0].startsWith('.') && c.tokens.slice(1).some((t) => t === '0' || t === 'gnd'))) return undefined;
  const id = (p: string) => p.replace(/[^A-Za-z0-9_+-]/g, '_').slice(0, 14) || 'p';
  const pick = ports.find((p) => /^(gnd|vss|vee|v-|vn|neg|com|0)$/i.test(p)) ?? ports.find((p) => /gnd|vss|vee|neg|-$/i.test(p));
  return pick && id(pick);
}

/** Part files made from SPICE text: one per subcircuit (SIP body, box symbol, pins in the order of its nodes) and
 *  one per model that no subcircuit uses (diodes: axial body; transistors: TO-92, pins C B E / D G S). */
export function partsFromSpice(text: string, others: Files = new Map()): ImportResult {
  // Included files are copied into each part's SPICE text, so the part works without them.
  const lib = parseSpice(text, others);
  const notes = [...lib.notes];
  const files: PartFile[] = [];
  const usedInside = new Set([...lib.subckts.values()].flatMap((s) => s.cards.flatMap((c) => c.tokens)));
  const tryAdd = (what: string, data: unknown) => {
    try {
      files.push(validatePart(data));
    } catch (e) {
      if (!(e instanceof PartFileError || e instanceof SpiceError)) throw e;
      notes.push(`${what} skipped: ${e.message}`);
    }
  };
  for (const sub of [...lib.subckts.values()].slice(0, 50)) {
    const name = original(sub.text, '.subckt', sub.name.toUpperCase());
    const ids: string[] = [];
    for (const port of sub.ports) {
      let id = port.replace(/[^A-Za-z0-9_+-]/g, '_').slice(0, 14) || 'p';
      for (let n = 2; ids.includes(id); n++) id = `${id.slice(0, 13)}${n}`;
      ids.push(id);
    }
    const portNames = sub.text.split('\n')[0].trim().split(/\s+/).slice(2, 2 + sub.ports.length);
    tryAdd(`.subckt ${name}`, {
      format: PART_FORMAT, name, label: name,
      pins: ids.map((id, k) => ({ id, name: plain(portNames[k], 30) || id, does: `subcircuit node ${k + 1}` })),
      body: { preset: sub.ports.length <= 40 ? 'sip' : 'box' },
      symbol: { preset: 'box' },
      model: { spice: partText(lib, sub.name), use: sub.name, ...(ground(sub.ports, sub.cards) && { ground: ground(sub.ports, sub.cards) }) },
    });
  }
  const ROLE_NAMES: Record<string, string> = { a: 'anode', k: 'cathode (banded side)', c: 'collector (C)', b: 'base (B)', e: 'emitter (E)', d: 'drain (D)', g: 'gate (G)', s: 'source (S)' };
  for (const m of [...lib.models.values()].slice(0, 100)) {
    if (usedInside.has(m.name) || !(m.type in MODEL_PINS)) continue;
    const name = original(m.text, '.model', m.name.toUpperCase());
    const roles = MODEL_PINS[m.type as ModelType];
    const diode = m.type === 'd';
    tryAdd(`.model ${name}`, {
      format: PART_FORMAT, name, label: name,
      description: diode ? undefined : 'Pins in the order C B E (D G S): check the real part\'s pinout in its datasheet.',
      pins: roles.map((r) => ({ id: r, name: ROLE_NAMES[r] })),
      body: diode ? { preset: 'axial', band: 'k' } : { preset: 'to92' },
      ...(m.type === 'njf' || m.type === 'pjf' ? { symbol: { preset: 'box' } } : {}),
      model: { spice: [lib.header, m.text].filter(Boolean).join('\n'), use: m.name },
    });
  }
  if (!files.length) throw new SpiceError(notes.length ? notes.join('\n') : 'The SPICE text has no .model or .subckt in it.');
  return { files, notes: [...notes, ...files.flatMap((f) => elementsOf(f).notes.map((n) => `${f.name}: ${n}`))] };
}

/** What an import brought: the names of the parts, what the simulation leaves out, and the files that could not be read. */
export type ImportReport = { parts: string[]; notes: string[]; errors: string[]; /** a whole board from another program */ board?: import('../boards').BoardReport; schematic?: import('../boards').BoardReport };

/** Reads part files and SPICE libraries chosen together and adds their parts to the components. */
export async function importFiles(files: File[]): Promise<ImportReport> {
  const done: string[] = [];
  const notes: string[] = [];
  const errors: string[] = [];
  // Files imported together can include each other (.include, .lib).
  const texts = new Map(await Promise.all(files.map(async (f) => [f.name, await f.text()] as [string, string])));
  // A file another one includes is read as part of that one, not on its own.
  const base = (s: string) => s.replace(/^["']|["']$/g, '').split(/[\\/]/).pop()!.toLowerCase();
  const included = new Set([...texts.values()].flatMap((t) => [...t.matchAll(/^\s*\.(?:include|inc|lib)\s+("[^"]+"|\S+)\s*\S*\s*$/gim)].map((m) => base(m[1]))));
  for (const file of files.filter((f) => files.length === 1 || !included.has(base(f.name))))
    try {
      const got = readParts(file.name, texts.get(file.name)!, texts);
      done.push(...addParts(got.files).map((d) => d.name));
      notes.push(...got.notes);
    } catch (e) {
      errors.push(`${file.name}: ${e instanceof Error ? e.message : 'cannot be read'}`);
      if (!(e instanceof Error)) console.error(e);
    }
  return { parts: done, notes, errors };
}
