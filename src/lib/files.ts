// Saving the work: as a file (`<name>.pcb.json`), and automatically in the browser (the last one comes back
// when the page is opened without one in its link). Files can come from anyone, so they go through the same
// checks as links (share.ts).
import type { Circuit, Doc, PartInst, Pt, Wire } from './circuit';
import { clean, packed } from './share';
import type { SaveFormat } from './settings';
import { dropOldest } from './versions';
import { nextId, type Pcb } from './pcb/types';
import { symbolOf, extent, powerSym } from './schematic/symbols';
import { blockType } from './schematic/sheets';

/** Marks our files; `version` goes up when the format changes in a way older versions cannot read. */
export const FORMAT = 'pcb-project';
export const VERSION = 1;
/** Files larger than this are not circuits (the largest realistic circuit is well under 1 MB). */
export const MAX_FILE = 5_000_000;

export type CircuitFile = { format: typeof FORMAT; version: number; name: string; saved: string; doc: Doc };

/** A file name without characters that file systems refuse, and without our extension. */
export function baseName(name: string) {
  const n = name
    .replace(/\.pcb\.json$|\.json$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
    .trim()
    .slice(0, 80);
  return n || 'board';
}

/** The file contents: pretty JSON with the format and version. */
export function serialize(d: Doc, name = 'board', now = new Date()): string {
  // Imported parts travel with the file (`doc.lib`), so it opens anywhere.
  const file: CircuitFile = { format: FORMAT, version: VERSION, name: baseName(name), saved: now.toISOString(), doc: packed(d) };
  return JSON.stringify(file, null, 2) + '\n';
}

/** A file that is not a circuit, with a message for the user. */
export class FileError extends Error {}

/** Reads a file (also a bare `{ pcb, sch }` object). Throws `FileError` with a short reason. */
export function parse(text: string): Doc {
  if (text.length > MAX_FILE) throw new FileError('The file is too large to be a circuit.');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new FileError('This is not a circuit file (it is not valid JSON).');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new FileError('This is not a circuit file.');
  const d = data as Partial<CircuitFile> ;
  if ('format' in d && d.format !== FORMAT) throw new FileError('This is not a circuit file (unknown format).');
  if (typeof d.version === 'number' && d.version > VERSION)
    throw new FileError('This circuit was saved by a newer version of the simulator. Reload the page and try again.');
  const body = d.format ? d.doc : d;
  try {
    return clean(body);
  } catch {
    throw new FileError('This file has no circuit in it.');
  }
}

/** Reads a file the user picked or dropped. */
export async function readFile(file: Blob): Promise<Doc> {
  if (file.size > MAX_FILE) throw new FileError('The file is too large to be a circuit.');
  return parse(await file.text());
}

// Autosave: the circuit is kept in localStorage after every change (the app delays it a little).
const AUTOSAVE = 'pcb-autosave';

export function autosave(d: Doc) {
  const text = JSON.stringify(packed(d));
  // No room left in the browser: older versions make way for it.
  do
    try {
      return localStorage.setItem(AUTOSAVE, text);
    } catch {}
  while (dropOldest());
}

/** The last autosaved circuit (also an empty one); null when nothing was saved in this browser yet. */
export function restoreAutosave(): Doc | null {
  try {
    const text = localStorage.getItem(AUTOSAVE);
    if (!text) return null;
    return clean(JSON.parse(text));
  } catch {
    return null;
  }
}

/** Tells the next start of this tab that the link in the address is older than the autosave (see `linkIsOld`). */
const OLD_LINK = 'pcb-old-link';
export function markOldLink() {
  try {
    sessionStorage.setItem(OLD_LINK, location.hash);
  } catch {}
}
/** The page was left before its link followed the last change: the autosave has it, the link does not. */
export function linkIsOld() {
  try {
    const old = sessionStorage.getItem(OLD_LINK);
    sessionStorage.removeItem(OLD_LINK);
    return !!old && old === location.hash;
  } catch {
    return false;
  }
}

/** Offers a download: text, a Blob or a data URL. */
export function download(name: string, data: string | Blob, type = 'application/json') {
  const isUrl = typeof data === 'string' && data.startsWith('data:');
  const url = isUrl ? data : URL.createObjectURL(typeof data === 'string' ? new Blob([data], { type }) : data);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  if (!isUrl) setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The formats of the Save window: file name ending, MIME type, name in the browser's Save window. */
export const SAVE_FORMATS: Record<SaveFormat, { ext: string; type: string; description: string }> = {
  circuit: { ext: '.pcb.json', type: 'application/json', description: 'Project file' },
  png: { ext: '.png', type: 'image/png', description: 'PNG picture' },
  svg: { ext: '.svg', type: 'image/svg+xml', description: 'SVG picture' },
  cir: { ext: '.cir', type: 'text/plain', description: 'SPICE netlist' },
  bom: { ext: '.bom.csv', type: 'text/csv', description: 'Bill of materials (CSV)' },
};
/** A name typed in the Save window without the ending of any format. */
export const stem = (name: string) => baseName(name.replace(/(\.bom)?\.csv$|\.(png|svg|cir)$/i, ''));

/** The browser's "Save as" window (File System Access API; Chromium-based browsers only). */
type SavePicker = (o: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<{
  name: string;
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>;
}>;

/** A data URL as a Blob. */
export const blobOf = async (data: string | Blob, type: string) => (typeof data !== 'string' ? data : data.startsWith('data:') ? (await fetch(data)).blob() : new Blob([data], { type }));

/**
 * Saves a file: in the browser's own "Save as" window where there is one (so the folder can be chosen), otherwise
 * as a download. `make` builds the contents after the window has been answered (it must open while the click that
 * asked for it still counts). Returns the name it was saved under, or null when the user cancelled.
 */
export async function saveAs(name: string, kind: { description: string; type: string; ext: string }, make: () => Promise<string | Blob>): Promise<string | null> {
  const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  let handle;
  try {
    handle = picker && (await picker.call(window, { suggestedName: name, types: [{ description: kind.description, accept: { [kind.type]: [kind.ext] } }] }));
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return null;
    console.warn(e); // not allowed here (e.g. in a frame): a download instead
  }
  if (!handle) {
    download(name, await make(), kind.type);
    return name;
  }
  const out = await handle.createWritable();
  await out.write(await blobOf(await make(), kind.type));
  await out.close();
  return handle.name;
}

// Inserting a saved project into the open one: its board is joined to the right of the open one, its schematic goes to the
// right of what is drawn there, and names that are taken get new numbers.

/** A name like `base` that is not in `taken`: the same one if free, else the base's letters with the next number. */
function freeName(id: string, taken: Set<string>) {
  if (!taken.has(id)) return id;
  const stem = id.replace(/\d+$/, '');
  let n = 1;
  while (taken.has(`${stem}${n}`)) n++;
  return `${stem}${n}`;
}

export class MergeError extends Error {}
/** The largest board (pitches): half a metre. */
export const MAX_SIDE = 200;

/** The parts of `extra` named so that they fit next to those of `base`, and the new name of a pin ("part.pin"). */
function renamed(base: Circuit, extra: Circuit) {
  const taken = new Set(base.parts.map((p) => p.id)), rename = new Map<string, string>();
  const parts: PartInst[] = extra.parts.map((p) => {
    const id = freeName(p.id, taken);
    taken.add(id);
    rename.set(p.id, id);
    return { ...structuredClone(p), id };
  });
  return { parts, ref: (r: string) => r.replace(/^[^.]+/, (id) => rename.get(id) ?? id), id: (id: string) => rename.get(id) ?? id };
}

export function mergeBoard(base: Circuit, extra: Circuit): Circuit {
  if (!extra.parts.length && !extra.pcb!.tracks.length) return base;
  const blank = !base.parts.length && !base.pcb!.tracks.length && !base.pcb!.zones.length;
  if (blank) return structuredClone(extra);
  const b = structuredClone(base.pcb!), e = extra.pcb!, dx = b.w;
  if (b.w + e.w > MAX_SIDE) throw new MergeError('The two boards side by side would be too wide.');
  const n = renamed(base, extra), move = (p: Pt) => ({ x: p.x + dx, y: p.y });
  const parts = n.parts.map((p) => ({ ...p, x: p.x + dx }));
  const nets = new Map<string, string>();
  const pcb: Pcb = { ...b, w: b.w + e.w, h: Math.max(b.h, e.h), layers: Math.max(b.layers, e.layers) as Pcb['layers'] };
  for (const x of e.nets) {
    const id = nextId(pcb.nets, 'n'), names = new Set(pcb.nets.map((o) => o.name));
    nets.set(x.id, id);
    pcb.nets.push({ ...x, id, name: freeName(x.name, names), pins: x.pins.map(n.ref) });
  }
  for (const t of e.tracks) pcb.tracks.push({ ...t, id: nextId(pcb.tracks, 't'), a: move(t.a), b: move(t.b) });
  for (const v of e.vias) pcb.vias.push({ ...v, id: nextId(pcb.vias, 'v'), x: v.x + dx, ...(v.net && { net: nets.get(v.net) }) });
  // Side by side they are one rectangle again; the openings stay.
  delete pcb.shape, delete pcb.round;
  for (const k of e.cuts ?? []) (pcb.cuts ??= []).push({ ...k, id: nextId(pcb.cuts, 'c'), pts: k.pts.map(move) });
  for (const t of e.texts ?? []) (pcb.texts ??= []).push({ ...t, id: nextId(pcb.texts, 's'), x: t.x + dx });
  for (const k of e.classes ?? []) if (!pcb.classes?.some((q) => q.id === k.id)) (pcb.classes ??= []).push({ ...k });
  for (const k of e.between ?? []) if (!pcb.between?.some((q) => (q.a === k.a && q.b === k.b) || (q.a === k.b && q.b === k.a))) (pcb.between ??= []).push({ ...k });
  for (const r of e.rooms ?? []) (pcb.rooms ??= []).push({ ...r, id: nextId(pcb.rooms, 'r'), pts: r.pts.map(move) });
  for (const m of e.match ?? []) (pcb.match ??= []).push({ ...m, id: nextId(pcb.match, 'm'), nets: m.nets.flatMap((n) => nets.get(n) ?? []) });
  for (const z of e.zones) pcb.zones.push({ ...z, id: nextId(pcb.zones, 'z'), pts: z.pts.map(move), net: nets.get(z.net) ?? '' });
  const ids = new Set(base.wires.map((w) => w.id));
  const end = (x: Wire['a']) => ({ ...x, ...move(x), ...(x.on && { on: n.ref(x.on) }) });
  const wires: Wire[] = extra.wires.map((w) => {
    const id = freeName(w.id, ids);
    ids.add(id);
    return { ...w, id, a: end(w.a), b: end(w.b) };
  });
  return { ...structuredClone(base), parts: [...structuredClone(base.parts), ...parts], wires: [...structuredClone(base.wires), ...wires], pcb };
}

/** How far a schematic reaches: its left and right edges and its top. */
function reach(c: Circuit) {
  const s = c.sch!;
  const boxes = [...c.parts.filter((p) => s.at[p.id] && !s.on?.[p.id]).map((p) => extent(symbolOf(p.type), s.at[p.id])), ...s.power.filter((p) => !s.on?.[p.id]).map((p) => extent(powerSym(p), p)), ...(s.sheets ?? []).filter((t) => !s.on?.[t.id]).map((t) => extent(symbolOf(blockType(s, t)), t))];
  return { x0: Math.min(...boxes.map((b) => b[0])), x1: Math.max(...boxes.map((b) => b[2])), y0: Math.min(...boxes.map((b) => b[1])) };
}
export function mergeSchematic(base: Circuit, extra: Circuit): Circuit {
  if (!extra.parts.length && !extra.sch!.power.length) return base;
  if (!base.parts.length && !base.sch!.power.length) return structuredClone(extra);
  const [a, b] = [reach(base), reach(extra)], n = renamed(base, extra);
  const dx = Math.ceil(a.x1 - b.x0 + 4), dy = Math.round(a.y0 - b.y0);
  const s = structuredClone(base.sch!), power = new Map<string, string>(), e = extra.sch!;
  // Sheets get numbers of their own; the first sheet of `extra` is drawn beside what is on the first one here.
  const first = Math.max(0, ...(s.sheets ?? []).map((t) => +t.id.slice(2))), sheets = new Map((e.sheets ?? []).map((t, k) => [t.id, `$S${first + k + 1}`])), apart = (ref: string) => (e.on?.[ref] ? { dx: 0, dy: 0 } : { dx, dy });
  for (const [id, at] of Object.entries(extra.sch!.at)) s.at[n.id(id)] = { ...at, x: at.x + apart(id).dx, y: at.y + apart(id).dy };
  for (const t of e.sheets ?? []) (s.sheets ??= []).push({ ...t, id: sheets.get(t.id)!, x: t.x + apart(t.id).dx, y: t.y + apart(t.id).dy });
  for (const p of extra.sch!.power) {
    let k = 1;
    while (s.power.some((q) => q.id === `$${k}`)) k++;
    power.set(p.id, `$${k}`);
    s.power.push({ ...p, id: `$${k}`, x: p.x + apart(p.id).dx, y: p.y + apart(p.id).dy });
  }
  for (const [id, on] of Object.entries(e.on ?? {})) { const to = id.startsWith('$S') ? sheets.get(id) : id.startsWith('$') ? power.get(id) : n.id(id); if (to && sheets.get(on)) (s.on ??= {})[to] = sheets.get(on)!; }
  const ref = (r: string) => (r.startsWith('$S') ? `${sheets.get(r.split('.')[0])}.${r.split('.')[1]}` : r.startsWith('$') ? `${power.get(r.split('.')[0])}.p` : n.ref(r));
  for (const [p, q] of extra.sch!.wires) s.wires.push([ref(p), ref(q)]);
  for (const t of e.bends ?? []) { const by = apart(t.wire[0].split('.')[0]); (s.bends ??= []).push({ wire: [ref(t.wire[0]), ref(t.wire[1])], pts: t.pts.map((p) => ({ x: p.x + by.dx, y: p.y + by.dy })) }); }
  return { ...structuredClone(base), parts: [...structuredClone(base.parts), ...n.parts], sch: s };
}

/** `base` with `extra` added (neither is changed); the scope panes of `extra` are left out. */
export const mergeDocs = (base: Doc, extra: Doc): Doc => ({ pcb: mergeBoard(base.pcb, extra.pcb), sch: mergeSchematic(base.sch, extra.sch) });
