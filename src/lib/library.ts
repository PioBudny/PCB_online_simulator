// KiCad's official libraries (22 thousand symbols, 15 thousand footprints): a list to search comes with the page (public/kicad, made
// by scripts/kicad), a chosen symbol or footprint is read from KiCad's server when it is wanted.
import { KICAD_SOURCE, readFootprint, readSymbol, type KiSymbol } from './boards/kicad-lib';
import type { FpFile } from './pcb/ownfp';

export const KICAD_TAG = '10.0.9';
/** `sim`: o one of the simulator's parts, l an approximate model of its family, p nothing to simulate, n not simulated. */
export type LibSymbol = { lib: string; name: string; pins: number; sim: 'o' | 'l' | 'p' | 'n'; footprint: string; about: string; words: string; key: string };
export type LibFoot = { lib: string; name: string; key: string };

const SERVER = 'https://gitlab.com/api/v4/projects/kicad%2Flibraries%2Fkicad-', plainKey = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}.]+/gu, ' ');
/** What is searched: the words without signs, and the name as it is. */
export const symbolKey = (name: string, lib: string, about: string, words: string) => ` ${plainKey(`${name} ${lib} ${about} ${words}`)} ${name.toLowerCase()}`;
const lines = (text: string) => text.split('\n').filter((l) => l && !l.startsWith('#'));
export function readSymbolList(text: string): LibSymbol[] {
  const out: LibSymbol[] = [];
  let lib = '', about = '', words = '';
  for (const l of lines(text)) {
    if (l[0] === '@') { lib = l.slice(1); continue; }
    const [file, pins, sim, footprint, a, b] = l.split('\t'), name = file.replace(/\{slash\}/g, '/');
    if (a !== '"') (about = a ?? ''), (words = b ?? '');
    out.push({ lib, name, pins: +pins, sim: sim as LibSymbol['sim'], footprint, about, words, key: symbolKey(name, lib, about, words) });
  }
  return out;
}
export function readFootList(text: string): LibFoot[] {
  let lib = '';
  return lines(text).flatMap((l) => (l[0] === '@' ? ((lib = l.slice(1)), []) : [{ lib, name: l, key: ` ${plainKey(`${l} ${lib}`)} ${l.toLowerCase()}` }]));
}

const kept = new Map<string, Promise<unknown>>();
/** Once for each key; a failure is tried again the next time. */
function once<T>(key: string, get: () => Promise<T>): Promise<T> {
  const there = kept.get(key) as Promise<T> | undefined;
  if (there) return there;
  const p = get();
  kept.set(key, p);
  p.catch(() => kept.delete(key));
  return p;
}
async function text(url: string) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status}`);
  return r.text();
}
export const symbolList = () => once('symbols', async () => readSymbolList(await text('./kicad/symbols.txt')));
export const footList = () => once('footprints', async () => readFootList(await text('./kicad/footprints.txt')));

const file = (kind: 'symbols' | 'footprints', path: string) => once(`${kind}/${path}`, () => text(`${SERVER}${kind}/repository/files/${encodeURIComponent(path)}/raw?ref=${KICAD_TAG}`));
export const fetchSymbol = (lib: string, name: string): Promise<KiSymbol> => {
  const get = (n: string) => file('symbols', `${lib}.kicad_symdir/${n.replace(/\//g, '{slash}')}.kicad_sym`);
  return once(`s:${lib}:${name}`, async () => readSymbol(await get(name), get));
};
/** `id`: "library:name". */
export const fetchFootprint = (id: string): Promise<FpFile> => {
  const [lib, name] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
  return once(`f:${id}`, async () => readFootprint(await file('footprints', `${lib}.pretty/${name}.kicad_mod`), KICAD_SOURCE));
};

/** The entries with every word of the query, best first: the name itself, its start, a part of it, the rest; those that work in the
 *  simulation before the others of the same rank. */
export function find<T extends { name: string; key: string; sim?: string }>(list: T[], query: string, most = 80): { hits: T[]; all: number } {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!words.length) return { hits: [], all: 0 };
  const hits: [number, T][] = [];
  for (const x of list) {
    if (!words.every((w) => x.key.includes(w))) continue;
    const n = x.name.toLowerCase(), w = words[0];
    hits.push([(n === w ? 0 : n.startsWith(w) ? 2 : n.includes(w) ? 4 : x.key.includes(` ${w}`) ? 6 : 8) + (x.sim === 'n' ? 1 : 0), x]);
  }
  hits.sort((a, b) => a[0] - b[0] || a[1].name.length - b[1].name.length || (a[1].name < b[1].name ? -1 : 1));
  return { hits: hits.slice(0, most).map(([, x]) => x), all: hits.length };
}

const glob = (s: string) => new RegExp(`^${s.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
/** How many pads a footprint's name says it has (SOIC-8, DFN-8-1EP: 9), if it does. */
function padsNamed(name: string): number | undefined {
  const m = /^[A-Za-z]+(?:-?[A-Za-z]+)*-(\d+)(?:-(\d+)EP)?(?=[_-]|$)/.exec(name);
  return m ? +m[1] + +(m[2] ?? 0) : undefined;
}
/** Cases people solder most, the usual size of each first. */
const USUAL = [/^SOIC-\d+W?_(3\.9|7\.5)x/, /^DIP-\d+_W7\.62mm$/, /^SOT-23/, /^TO-92/, /^TO-220-\d_Vertical$/, /^SOT-/, /^TO-/, /^SOIC/, /^DIP/, /^TSSOP/, /^MSOP/, /^SO/, /^LQFP/, /^QFN/, /^PinHeader/];
/** The footprints a symbol is meant for: its own one first, then those its filters let through: with as many pads as it has
 *  pins, the usual cases before the rare ones. */
export function feetFor(s: Pick<KiSymbol, 'footprint' | 'filters'> & Partial<Pick<KiSymbol, 'pins'>>, list: LibFoot[], most = 150): string[] {
  const res = s.filters.map((f) => ({ re: glob(f.replace(/^.*:/, '')), lib: f.includes(':') ? glob(f.replace(/:.*$/, '')) : null }));
  const l = list.filter((f) => res.some((r) => r.re.test(f.name) && (!r.lib || r.lib.test(f.lib)))).map((f) => `${f.lib}:${f.name}`).filter((id) => id !== s.footprint);
  // Hand-solder and thermal-via variants after the plain ones.
  const pins = s.pins?.reduce((n, p) => n + 1 + (p.same?.length ?? 0), 0);
  const rank = (id: string) => {
    const name = id.slice(id.indexOf(':') + 1), n = padsNamed(name), k = USUAL.findIndex((r) => r.test(name));
    return +/HandSolder|ThermalVias|Pad\d/.test(id) * 1000 + id.length + (k < 0 ? USUAL.length : k) * 200 + (pins === undefined || n === pins ? 0 : n === undefined ? 1e4 : 1e5);
  };
  return [...(s.footprint ? [s.footprint] : []), ...l.sort((a, b) => rank(a) - rank(b)).slice(0, most)];
}
