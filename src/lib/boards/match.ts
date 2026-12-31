// Finds which part of the simulator a part of an imported board is, from its designator (R12), value (4k7, 74HC595D) and
// footprint name, and lays it with its own pads where the file's pads are. No match: the part keeps only its copper.
import type { PartInst, Pt } from '../circuit';
import { rotate } from '../circuit';
import { LIKE } from '../parts/discretes';
import { PART } from '../parts';
import type { Params, PartDef } from '../parts/types';
import { footprintsOf, type Footprint } from '../pcb/footprints';
import { mm, snap, type PadEdit } from '../pcb/types';
import { padIn, type RawPad, type RawPart } from './raw';

export type Matched = PartInst & { /** which pad of the file each pad here is */ order: { pin: string; pad: RawPad }[] };

const SI: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, μ: 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };
/** The number in a part's value: "4k7", "4.7 kΩ", "100n", "0R22", "10uF/16V"; null when there is none. For resistors "m" and "M"
 *  are read as written, for capacitors a bare number is picofarads. */
export function valueOf(text: string, kind: 'R' | 'C' | 'L'): number | null {
  const s = text.trim().replace(/,(?=\d)/, '.');
  // The unit's letter in place of the decimal point.
  let m = /^(\d+)\s*([pnuµμmkKMGRrΩ])\s*(\d+)(?![\d.])/.exec(s);
  if (m) return +`${m[1]}.${m[3]}` * (SI[m[2]] ?? 1);
  m = /^(\d+(?:\.\d+)?|\.\d+)\s*([pnuµμmkKMG]?)\s*(?:ohm|ohms|Ω|Ω|R|r|F|f|H|h)?(?![\d.])/.exec(s);
  if (!m) return null;
  if (kind === 'C' && !m[2]) return /^[\d.]+\s*F/.test(s) ? +m[1] : +m[1] * (m[1].includes('.') ? 1e-6 : 1e-12);
  return +m[1] * (m[2] ? SI[m[2]] : 1);
}

/** Surface-mount versions of transistors and diodes the simulator has under the name of the leaded one: the same chip inside. */
const SAME: Record<string, string> = {
  BC846: 'BC546', BC847: 'BC547', BC848: 'BC548', BC849: 'BC549', BC850: 'BC550', BC856: 'BC556', BC857: 'BC557', BC858: 'BC558', BC817: 'BC337', BC807: 'BC327', BC237: 'BC547', BC307: 'BC557',
  MMBT3904: '2N3904', MMBT3906: '2N3906', MMBT2222: '2N2222', MMBT2907: '2N2907', '2N7002': '2N7000', LL4148: '1N4148',
};
const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9.]/g, '');
let chips: { name: string; type: string; model: string }[] | null = null;
/** Part numbers the simulator has a model of, the longest first. */
function numbers() {
  if (chips) return chips;
  chips = [];
  for (const def of Object.values(PART)) {
    if (def.imported || ['Microcontrollers', 'FPGA', 'Sensors', 'Outputs'].includes(def.group) || !def.models) continue;
    for (const m of def.models) if (m.id !== 'generic') for (const n of [m.name, ...(m.aka ?? [])]) if (/\d{2}/.test(n)) chips.push({ name: squash(n), type: def.type, model: m.id });
  }
  return chips.sort((a, b) => b.name.length - a.name.length);
}
/** Part types with a model of this number ("NE555DR", "SN74HC595N" and "LM358" say which), the best first. */
export function partNumber(value: string): { type: string; model: string }[] {
  let v = squash(value);
  for (const [a, b] of Object.entries(SAME)) if (v.startsWith(a)) v = b + v.slice(a.length);
  if (v.length < 4) return [];
  // The whole number, with a maker's letters before it and the package's after it.
  const hit = numbers().find((c) => { const k = v.indexOf(c.name); return k >= 0 && k <= 3 && !/\d$/.test(v.slice(0, k)) && !/^\d/.test(v.slice(k + c.name.length)) && c.name.length >= 4; });
  // The same number in other pin orders.
  return hit ? numbers().filter((c) => c.name === hit.name) : [];
}

const MARKS: Record<string, string[]> = { a: ['a', 'pos'], k: ['k', 'neg'], '+': ['pos', 'a'], '-': ['neg', 'k'], c: ['c'], b: ['b'], e: ['e'], g: ['g'], d: ['d'], s: ['s'] };
/** The number each pad of a case here has on a data sheet (and in other programs' libraries). */
export function numbered(def: PartDef, f: Footprint): string[] {
  const pins = [...new Set(f.pads.map((p) => p.pin))];
  if (def.pins.every((p, k) => p.id === String(k + 1))) return f.pads.map((p) => p.pin);
  if (f.id === 'DPAK') return ['1', '3', '2'];
  const t = LIKE[def.type] ?? def.type;
  if (/^(diode|zener|schottky|led|irled|tvs|varactor|photodiode|diode3a|zener5w|zener1w)$/.test(t) || def.pins.map((p) => p.id).join() === 'a,k') return f.pads.map((p) => (p.pin === 'k' ? '1' : '2'));
  if (def.type === 'button') return f.pads.map((p) => (p.pin === 'p1' || p.pin === 'p3' ? '1' : '2'));
  return f.pads.map((p) => String(pins.indexOf(p.pin) + 1));
}

/** Which pad of the file goes to which pad of a case, or null when they do not fit. */
function pairUp(def: PartDef, f: Footprint, raw: RawPart): RawPad[] | null {
  const pads = raw.pads;
  if (f.pads.length !== pads.length) return null;
  // Pins by what they do, as the file or the footprint's name ("SOT23EBC") says; else by their numbers.
  const legs = /(?:SOT|TO)-?\d+[-_]?([EBC]{3}|[GDS]{3})(?![A-Z])/.exec(raw.lib)?.[1].toLowerCase(), fits = (l: string[]) => l.every((n) => def.pins.some((q) => q.id === n || MARKS[n]?.includes(q.id))) && !l.every((n) => /^\d+$/.test(n));
  const lists = [pads.map((p) => (p.role ?? '').toLowerCase()), pads.map((p) => (legs && legs[+p.num - 1]) || ''), pads.map((p) => p.num.toLowerCase())], byName = lists.some(fits), names = lists.find(fits) ?? lists[2];
  const want = byName ? null : numbered(def, f), free = pads.map((p, k) => ({ p, n: names[k] })), out: RawPad[] = [];
  for (let k = 0; k < f.pads.length; k++) {
    const pin = f.pads[k].pin, at = free.findIndex(({ n }) => (want ? n === want[k] : n === pin || MARKS[n]?.includes(pin)));
    if (at < 0) return null;
    out.push(free.splice(at, 1)[0].p);
  }
  // Pads of one pin must be on one net.
  return f.pads.every((p, k) => f.pads.every((q, j) => p.pin !== q.pin || out[k].net === out[j].net)) ? out : null;
}

/** Lays a part so that its pads are nearest to the file's, and gives it the file's pads. */
function lay(raw: RawPart, type: string, p: Params, o: Pt): Matched | null {
  const def = PART[type], through = raw.pads.some((q) => q.drill);
  if (!def || raw.pads.some((q) => !q.drill && q.back !== raw.back)) return null;
  let best: { d: number; inst: PartInst; f: Footprint; pads: RawPad[] } | null = null;
  for (const f of footprintsOf(type)) {
    if (f.smd === through) continue;
    const pads = pairUp(def, f, raw);
    if (!pads) continue;
    const mid = (l: Pt[]) => ({ x: l.reduce((s, q) => s + q.x, 0) / l.length, y: l.reduce((s, q) => s + q.y, 0) / l.length });
    const to = pads.map((q) => ({ x: mm(q.x - o.x), y: mm(q.y - o.y) })), c = mid(to), here = mid(f.pads);
    for (let rot = 0; rot < 4; rot++) {
      const s = raw.back ? -1 : 1, m = rotate(s * here.x, here.y, rot), inst: PartInst = { id: raw.ref, type, x: snap(c.x - m.x), y: snap(c.y - m.y), rot, p, ...(f.id && { fp: f.id }), ...(raw.back && { side: 'b' as const }) };
      const d = f.pads.reduce((sum, q, k) => { const r = rotate(s * q.x, q.y, rot); return sum + Math.hypot(inst.x + r.x - to[k].x, inst.y + r.y - to[k].y); }, 0);
      if (!best || d < best.d - 1e-6) best = { d, inst, f, pads };
    }
  }
  if (!best) return null;
  // Through-hole bodies do not bend: pads far from where its legs are belong to another shape.
  if (through && best.d / raw.pads.length > (raw.pads.length === 2 ? 9 : raw.pads.length === 3 ? 1.4 : 0.45)) return null;
  // Pads much closer than those of the smallest can: a tantalum in a chip's case.
  const span = (l: Pt[]) => Math.hypot(l[0].x - l[1].x, l[0].y - l[1].y);
  if (type === 'electrolytic' && !through && mm(span(best.pads)) < 0.65 * span(best.f.pads)) return null;
  const edits: Record<number, PadEdit> = {};
  best.f.pads.forEach((q, k) => {
    const e = padIn(best.inst, best.pads[k], o), out: PadEdit = {}, base = { ...q, drill: q.drill ?? 0, turn: 0 };
    for (const key of ['x', 'y', 'w', 'h', 'shape', 'drill', 'turn'] as const) if (typeof e[key] === 'number' ? Math.abs((e[key] as number) - (base[key] as number)) > 2e-3 : e[key] !== base[key]) Object.assign(out, { [key]: e[key] });
    if (Object.keys(out).length) edits[k] = out;
  });
  return { ...best.inst, ...(Object.keys(edits).length && { pads: edits }), order: best.f.pads.map((q, k) => ({ pin: q.pin, pad: best.pads[k] })) };
}

export function match(raw: RawPart, o: Pt): Matched | null {
  const letters = /^[A-Za-z]+/.exec(raw.ref)?.[0].toUpperCase() ?? '', words = `${raw.lib} ${raw.value}`, n = raw.pads.length;
  /** A part with a value in its range (the nearest one the part can have). */
  const put = (type: string, p: Params = {}): Matched | null => {
    const def = PART[type];
    if (!def) return null;
    const all: Params = { ...def.defaults, ...p };
    for (const [k, v] of Object.entries(p)) { const q = def.params[k]; if (typeof v === 'number' && q && 'range' in q) all[k] = Math.min(q.range[1], Math.max(q.range[0], v)); }
    return lay(raw, type, all, o);
  };
  if (n === 2 && !/^(RN|RT|RV|RL)/.test(letters)) {
    if (/^(R|FB)$/.test(letters)) { const v = letters === 'R' ? valueOf(raw.value, 'R') : 0; if (v !== null) return put('resistor', { resistance: v }); }
    if (letters === 'C') {
      const v = valueOf(raw.value, 'C');
      if (v !== null && v > 0) return (/\bCP_|C?Elec|polar|tantal|radial_d|CAPPR|CAPAE/i.test(raw.lib) && !/disc|ceram/i.test(raw.lib)) || v > 10e-6 ? put('electrolytic', { capacitance: v }) ?? put('capacitor', { capacitance: v }) : put('capacitor', { capacitance: v });
    }
    if (letters === 'L') { const v = valueOf(raw.value, 'L'); if (v) return put('inductor', { inductance: v }); }
    if (/^(D|LED|DS|ZD|CR)$/.test(letters)) {
      if (/led/i.test(words)) { const color = ['red', 'green', 'blue', 'yellow', 'white', 'orange'].find((c) => new RegExp(c, 'i').test(words)); return put('led', color && PART.led.params.color && 'options' in PART.led.params.color && PART.led.params.color.options.some(([v]) => v === color) ? { color } : {}); }
      for (const { type, model } of partNumber(raw.value)) { const got = put(type, { model }); if (got) return got; }
      if (/\bTVS\b|SMAJ|SMBJ|P6KE|ESD/i.test(words)) { const got = put('tvs'); if (got) return got; }
      const z = /(?:BZX\w*[- ]?[BC]?|^|\s)(\d{1,2})V(\d)/i.exec(raw.value);
      if (z) return put('zener', { vz: +`${z[1]}.${z[2]}` });
      return /schottky|BAT\d|SS[1-5]\d|MBR|1N58|SK\d/i.test(words) && PART.schottky ? put('schottky') : put('diode');
    }
    if (/^(Y|X|XTAL|Q)$/.test(letters)) {
      const f = /(\d+(?:\.\d+)?)\s*([kM])/i.exec(raw.value), hz = f ? +f[1] * (/k/i.test(f[2]) ? 1e3 : 1e6) : 0;
      const m = PART.crystal.models?.find((q) => { const g = /([\d.]+) ([kM])/.exec(q.name); return g && Math.abs(+g[1] * (g[2] === 'k' ? 1e3 : 1e6) - hz) < hz * 1e-3; });
      if (m && hz) return put('crystal', { model: m.id });
    }
    if (letters === 'F') return put('fuse', /ptc|poly|resettable/i.test(words) ? {} : { rating: +(/([\d.]+)\s*A/.exec(raw.value)?.[1] ?? 0.5) });
    if (/^(SW|S|BTN|KEY)$/.test(letters) && !/dip|slide|spdt/i.test(words)) return put('button2');
  }
  if (n === 4 && /^(SW|S|BTN|KEY)$/.test(letters)) { const got = put('button'); if (got) return got; }
  if (n === 3 && /^(RV|VR|POT|P)$/.test(letters) && valueOf(raw.value, 'R')) { const got = put('potentiometer', { rTotal: valueOf(raw.value, 'R')! }); if (got) return got; }
  if (n === 1 && letters === 'TP') return put('testpoint');
  // Pin headers in one row on the 2.54 mm grid.
  if (/^(J|P|CN|CON|H|X|JP)$/.test(letters) && [2, 3, 4, 6, 8].includes(n) && raw.pads.every((q) => q.drill && q.drill < 1.25)) {
    const at = [...raw.pads].sort((a, b) => +a.num - +b.num);
    if (at.slice(1).every((q, k) => Math.abs(Math.hypot(q.x - at[k].x, q.y - at[k].y) - 2.54) < 0.05)) { const got = put(`header${n}`); if (got) return got; }
  }
  // Terminal blocks.
  if (/^(J|P|CN|CON|X|TB|K)$/.test(letters) && (n === 2 || n === 3) && raw.pads.every((q) => q.drill)) {
    const [a, b, c] = [...raw.pads].sort((p, q) => +p.num - +q.num), step = Math.hypot(a.x - b.x, a.y - b.y);
    if (step > 3.4 && step < 5.2 && (!c || Math.abs(Math.hypot(c.x - b.x, c.y - b.y) - step) < 0.05)) { const got = put(`screw${n}`); if (got) return got; }
  }
  if (n >= 3 || /^(U|IC|Q|T|VT|D|V)$/.test(letters)) for (const name of [raw.value, raw.lib.split(/[:\s]/)[0]]) for (const { type, model } of partNumber(name)) { const got = put(type, { model }); if (got) return got; }
  return null;
}
