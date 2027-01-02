// Libraries the user opens from the disk, searched in the library window beside KiCad's: Altium's (.SchLib, .PcbLib, .IntLib) and
// single files of KiCad (.kicad_sym, .kicad_mod). They stay in this browser (IndexedDB) and are not sent anywhere.
import { kindOf, modelOfSymbol } from './library-models';
import { partFile, plainFootprint } from './library-part';
import { readAltiumLib } from './boards/altium-lib';
import { readFootprint, readSymbol, symbolNames, type KiSymbol } from './boards/kicad-lib';
import { symbolKey, type LibFoot, type LibSymbol } from './library';
import type { FpFile } from './pcb/ownfp';

export type OwnLib = { name: string; symbols: (LibSymbol & { read: KiSymbol })[]; feet: (LibFoot & { file: FpFile })[] };
export { isLibraryName, LIB_FILES } from './library-names';

export async function readLibrary(name: string, bytes: Uint8Array): Promise<OwnLib> {
  let symbols: KiSymbol[] = [], feet: FpFile[] = [];
  if (/\.kicad_sym$/i.test(name)) {
    const text = new TextDecoder().decode(bytes);
    for (const n of symbolNames(text).slice(0, 5000)) try { symbols.push(await readSymbol(text, async () => text, n)); } catch {}
  } else if (/\.kicad_mod$/i.test(name)) feet.push(readFootprint(new TextDecoder().decode(bytes), `file ${name}`));
  else ({ symbols, feet } = await readAltiumLib(bytes, name));
  if (!symbols.length && !feet.length) throw new Error('nothing in it');
  const ok = symbols.flatMap((s) => { try { const m = modelOfSymbol(s, kindOf(s)); partFile(s, plainFootprint(s), m.how === 'like' ? m.model : { elements: [] }); return [{ s, m }]; } catch { return []; } });
  return {
    name,
    symbols: ok.map(({ s, m }) => ({ lib: name, name: s.name, pins: s.pins.length, sim: m.how[0] as LibSymbol['sim'], footprint: s.footprint, about: s.description, words: s.words, key: symbolKey(s.name, name, s.description, s.words), read: s })),
    feet: feet.map((f) => ({ lib: name, name: f.name, key: symbolKey(f.name, name, '', ''), file: f })),
  };
}

let libs: OwnLib[] = [], loading: Promise<OwnLib[]> | undefined;
const base = () => new Promise<IDBDatabase>((yes, no) => { const q = indexedDB.open('pcb-libraries', 1); q.onupgradeneeded = () => q.result.createObjectStore('files'); q.onsuccess = () => yes(q.result); q.onerror = () => no(q.error); });
const ask = async <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => { const db = await base(); try { return await new Promise<T>((yes, no) => { const q = f(db.transaction('files', mode).objectStore('files')); q.onsuccess = () => yes(q.result); q.onerror = () => no(q.error); }); } finally { db.close(); } };

/** The libraries opened in this browser before. */
export const ownLibraries = () => (loading ??= (async () => {
  try {
    const names = await ask('readonly', (s) => s.getAllKeys()), data = await ask('readonly', (s) => s.getAll());
    for (const [k, n] of names.entries()) try { libs.push(await readLibrary(String(n), new Uint8Array(data[k] as ArrayBuffer))); } catch {}
  } catch {}
  return libs;
})());
/** Opens library files; returns the libraries there are now and the names of the files that could not be read. */
export async function openLibraries(files: File[]): Promise<{ libs: OwnLib[]; bad: string[] }> {
  await ownLibraries();
  const bad: string[] = [];
  for (const f of files) {
    try {
      const data = await f.arrayBuffer(), lib = await readLibrary(f.name, new Uint8Array(data));
      libs = [...libs.filter((l) => l.name !== f.name), lib];
      await ask('readwrite', (s) => s.put(data, f.name)).catch(() => {});
    } catch (e) { console.warn(f.name, e); bad.push(f.name); }
  }
  loading = Promise.resolve(libs);
  return { libs, bad };
}
export async function closeLibrary(name: string): Promise<OwnLib[]> {
  libs = libs.filter((l) => l.name !== name);
  loading = Promise.resolve(libs);
  await ask('readwrite', (s) => s.delete(name)).catch(() => {});
  return libs;
}
