// Version history (File → Version history…): older versions of the circuits made in this browser, kept in localStorage
// next to the autosave (files.ts). While a circuit is being changed its newest version is brought up to date; a new one
// is started every few minutes and whenever another circuit is opened. Circuits that were only looked at (an example,
// a link, a file) are not kept until they are changed.
import type { Circuit, Doc } from './circuit';
import { decompressFromEncodedURIComponent as unpack } from 'lz-string';
import { decode, encode } from './share';

/** `id`: when the version was started (ms), `time`: its last change, `key`: tells contents apart, `data`: the circuit,
 *  packed as in a link. */
export type Version = { id: number; time: number; name: string; key: string; data: string };

const KEY = 'pcb-versions';
export const MAX_VERSIONS = 40;
/** Characters of circuits kept in all (browsers give a site about 5 million, also for the autosave and settings). */
export const MAX_SIZE = 1_500_000;
/** A version takes in the changes of this long (ms), then the next one is started. */
export const SPAN = 5 * 60_000;

const blank = (c: Circuit) => !c.parts.length && !c.wires.length && !c.pcb?.tracks.length && !c.pcb?.zones.length && !c.sch?.power.length;
const isEmpty = (d: Doc) => blank(d.pcb) && blank(d.sch);
/** What makes a different version: not the scope panes. */
const contents = (d: Doc) => JSON.stringify([d.pcb.parts, d.pcb.wires, d.pcb.pcb, d.sch.parts, d.sch.sch], sorted);
/** Fields in the order of their names: a circuit read from a link has them in another order. */
const sorted = (_: string, v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v;

/** A short key of a circuit's contents (their length and an FNV-1a hash). */
export function keyOf(c: Doc) {
  const s = contents(c);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return `${s.length}-${(h >>> 0).toString(36)}`;
}

const valid = (v: Partial<Version> | null): v is Version =>
  !!v && typeof v.id === 'number' && Number.isFinite(v.time) && typeof v.name === 'string' && typeof v.key === 'string' && typeof v.data === 'string';

/** The kept versions, newest first. */
export function versions(): Version[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter(valid) : [];
  } catch {
    return [];
  }
}

/** Writes the list without its oldest versions where there are too many, or no room for them in the browser. */
function store(list: Version[]) {
  let size = 0;
  const kept = list.slice(0, MAX_VERSIONS).filter((v, k) => (size += v.data.length) <= MAX_SIZE || k === 0);
  for (;;)
    try {
      return localStorage.setItem(KEY, JSON.stringify(kept));
    } catch {
      if (!kept.pop()) return;
    }
}

/** Takes the oldest version out (to make room for the autosave). False when there is none left. */
export function dropOldest() {
  const list = versions();
  if (!list.length) return false;
  store(list.slice(0, -1));
  return versions().length < list.length;
}

/** The circuit of a version, checked like a link. */
export const open = (v: Version): Doc => decode(v.data);

/** What a version holds, unchecked, just to show it (not checking it saves time). */
export function peek(v: Version): Doc | undefined {
  try {
    const c = JSON.parse(unpack(v.data) ?? '');
    return Array.isArray(c?.pcb?.parts) && c.pcb.pcb && Array.isArray(c?.sch?.parts) ? c : undefined;
  } catch {}
}

/** Keeps the versions of the circuit being worked on in this tab. */
export class Recorder {
  /** The circuit as it was opened, until it is changed. */
  private opened?: { circuit: Doc; name: string };
  private openedKey = '';
  /** The version being brought up to date. */
  private current = 0;

  /** Another circuit was opened: what was there keeps its last version. */
  begin(c: Doc, name: string) {
    this.opened = { circuit: c, name };
    this.openedKey = keyOf(c);
    this.current = 0;
  }

  /** Keeps the circuit as it is now, if it was changed since it was opened. */
  record(c: Doc, name: string, now = Date.now()) {
    const key = keyOf(c);
    if (this.opened) {
      if (key === this.openedKey) return;
      // The first change: the circuit as it was opened is a version to go back to.
      const first = this.opened;
      this.opened = undefined;
      this.add(first.circuit, first.name, this.openedKey, now - 1);
    }
    if (isEmpty(c)) return;
    const mine = versions().find((v) => v.id === this.current);
    if (!mine || now - mine.id >= SPAN) this.current = 0;
    this.current = this.add(c, name, key, now, this.current) ?? this.current;
  }

  /** Adds a version, in place of version `id` if given; returns its id. The same contents are kept once. */
  private add(c: Doc, name: string, key: string, now: number, id = 0) {
    const list = versions();
    if (isEmpty(c) || list.some((v) => v.key === key)) return;
    const v: Version = { id: id || now, time: now, name, key, data: encode(c) };
    store([v, ...list.filter((o) => o.id !== v.id)]);
    return v.id;
  }
}
