// Reads single footprints (`.kicad_mod`) and symbols (`.kicad_sym`) of KiCad's libraries: a footprint of the user (ownfp.ts), and a
// symbol with its pins in the schematic's grid, both ready for a part file (partfile/format.ts).
import type { Pt } from '../circuit';
import type { SymPin } from '../schematic/symbols';
import { FP_FORMAT, validateFootprint, type FpFile } from '../pcb/ownfp';
import { pinSvg } from '../schematic/draw';
import { arc3 } from './raw';
import { all, isList, num, one, parseLists, points, readKicad, word, type Node } from './kicad';

export const KICAD_SOURCE = 'KiCad library, CC BY-SA 4.0';
/** About how high (mm) the bodies of a kind are. */
function heightOf(name: string, w: number, h: number, through: boolean): number {
  const said = /(?:_|x)H(\d+(?:\.\d+)?)mm/i.exec(name)?.[1] ?? /_(?:P[\d.]+mm_)?\d+(?:\.\d+)?x\d+(?:\.\d+)?x(\d+(?:\.\d+)?)mm/.exec(name)?.[1];
  if (said) return Math.min(50, +said);
  if (/QFN|DFN|SON|LGA|WLCSP|BGA|MLF/i.test(name)) return 0.9;
  if (/^TO-?(220|247|218|3P)/i.test(name)) return 15;
  if (/^(TO-?92)/i.test(name)) return 4.8;
  if (/^DIP|^CERDIP/i.test(name)) return 3.6;
  if (/^PinHeader|^PinSocket|^JST|^Molex|^TerminalBlock|^IDC/i.test(name)) return 8.5;
  if (/^[RCL]_0\d|^LED_0|^D_SOD/i.test(name)) return 0.6;
  if (/^CP?_(Radial|Elec)/i.test(name)) return Math.min(16, Math.max(5, Math.min(w, h) * 1.1));
  if (/^SW_|^Relay|^Crystal_HC/i.test(name)) return 4;
  return through ? 4 : Math.min(3, Math.max(0.8, Math.min(w, h) * 0.4));
}

/** A `.kicad_mod` file as a footprint. */
export function readFootprint(text: string, source?: string): FpFile {
  const top = parseLists(text).find((x): x is Node => isList(x) && (x[0] === 'footprint' || x[0] === 'module'));
  if (!top) throw new Error('This is not a KiCad footprint.');
  const name = word(top).replace(/^.*:/, '') || 'Footprint', at = text.search(/\((footprint|module)[\s"]/);
  // Read like a board with this one footprint in its corner.
  const part = readKicad(`(kicad_pcb (layers (0 "F.Cu" signal) (31 "B.Cu" signal)) ${text.slice(at)})`).parts[0];
  if (!part) throw new Error('The footprint has no pads.');
  const xs = part.pads.map((p) => p.x), ys = part.pads.map((p) => p.y), b = part.body ?? { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2, w: Math.max(1, Math.max(...xs) - Math.min(...xs)), h: Math.max(1, Math.max(...ys) - Math.min(...ys)) };
  return validateFootprint({
    format: FP_FORMAT, version: 1, name, body: [b.x - b.w / 2, b.y - b.h / 2, b.x + b.w / 2, b.y + b.h / 2], height: heightOf(name, b.w, b.h, part.pads.some((p) => p.drill)), ...(source && { source }),
    pads: part.pads.map((p) => {
      let turn = ((-p.rot % 180) + 180) % 180, [w, h] = [p.w, p.h];
      if (p.shape === 'round') turn = 0;
      if (Math.abs(turn - 90) < 0.01) [w, h, turn] = [h, w, 0];
      return { num: p.num.replace(/[^A-Za-z0-9_+-]/g, '').slice(0, 16), x: p.x, y: p.y, w: Math.max(0.05, w), h: Math.max(0.05, h), shape: p.shape, ...(p.drill && { drill: p.drill }), ...(turn > 0.01 && { turn }), ...(p.back && !p.drill && { far: true as const }) };
    }),
  });
}

/** `type`: KiCad's electrical type (input, output, power_in…); `same`: numbers of pins that lie on this one; `off`: not drawn. */
export type KiPin = { num: string; name: string; type: string; unit: number; at: SymPin; same: string[]; off?: true };
export type KiSymbol = { name: string; ref: string; value: string; description: string; words: string; footprint: string; filters: string[]; datasheet: string; pins: KiPin[]; svg: string; body: [number, number, number, number]; units: number; /** where it is from, when not KiCad's library */ source?: string };

const clean = (s: string) => s.replace(/~\{([^}]*)\}/g, '/$1').replace(/\{slash\}/g, '/').replace(/^~$/, '');
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const r3 = (x: number) => +x.toFixed(3) || 0;

/** Names of the symbols in a `.kicad_sym` file. */
export const symbolNames = (text: string): string[] => all(parseLists(text).find((x): x is Node => isList(x) && x[0] === 'kicad_symbol_lib') ?? [], 'symbol').map((s) => word(s).replace(/^.*:/, ''));

/** The symbol a `.kicad_sym` file has; `base`: gives the file of the symbol it extends. */
export async function readSymbol(text: string, base: (name: string) => Promise<string>, want?: string): Promise<KiSymbol> {
  const lib = parseLists(text).find((x): x is Node => isList(x) && x[0] === 'kicad_symbol_lib');
  const top = all(lib ?? [], 'symbol').find((s) => !want || word(s).replace(/^.*:/, '') === want) ?? all(lib ?? [], 'symbol')[0];
  if (!top) throw new Error('This is not a KiCad symbol.');
  const parent = word(one(top, 'extends')), under = parent ? await readTop(await base(parent), parent) : top;
  return symbolFrom(top, under);
  async function readTop(t: string, name: string, depth = 0): Promise<Node> {
    const l = parseLists(t).find((x): x is Node => isList(x) && x[0] === 'kicad_symbol_lib'), s = all(l ?? [], 'symbol').find((q) => word(q) === name) ?? all(l ?? [], 'symbol')[0], up = word(one(s, 'extends'));
    if (!s) throw new Error('This is not a KiCad symbol.');
    return up && depth < 4 ? readTop(await base(up), up, depth + 1) : s;
  }
}

export type Raw = { unit: number; pins: { num: string; name: string; type: string; x: number; y: number; len: number; dx: number; dy: number; hide: boolean }[]; art: ((k: number, ox: number, oy: number) => string)[]; box: number[] };
/** `under`: the symbol `top` extends, or itself. */
export function symbolFrom(top: Node, under: Node): KiSymbol {
  const prop = (k: string) => { const f = (s: Node) => all(s, 'property').find((p) => word(p) === k); return word(f(top), 2) || (k === 'Footprint' || k === 'ki_fp_filters' || k === 'Reference' ? word(f(under), 2) : ''); };
  const name = word(top).replace(/^.*:/, ''), pinNames = one(under, 'pin_names'), hidden = (n: Node | undefined) => !!n && (n.includes('hide') || word(one(n, 'hide')) === 'yes');
  const showNames = !hidden(pinNames) && !(one(pinNames, 'offset') && num(one(pinNames, 'offset')) === 0), showNums = !hidden(one(under, 'pin_numbers'));
  const units = new Map<number, Raw>(), shared: Node[] = [];
  const unit = (k: number) => units.get(k) ?? units.set(k, { unit: k, pins: [], art: [], box: [Infinity, Infinity, -Infinity, -Infinity] }).get(k)!;
  const U = 2.54, P = (q: Pt): Pt => ({ x: q.x / U, y: -q.y / U });
  const put = (r: Raw, n: Node) => {
    for (const x of n) {
      if (!isList(x)) continue;
      const kind = word(x, 0), stroke = one(x, 'stroke'), w = num(one(stroke, 'width')) / U, filled = word(one(one(x, 'fill'), 'type')) === 'outline';
      const line = (pts: Pt[], closed: boolean) => {
        if (pts.length < 2) return;
        const q = pts.map(P);
        for (const p of q) (r.box[0] = Math.min(r.box[0], p.x)), (r.box[1] = Math.min(r.box[1], p.y)), (r.box[2] = Math.max(r.box[2], p.x)), (r.box[3] = Math.max(r.box[3], p.y));
        r.art.push((k, ox, oy) => `<path${filled ? ' class="fill"' : ''} d="M${q.map((p) => `${r3(p.x * k + ox)} ${r3(p.y * k + oy)}`).join('L')}${closed ? 'Z' : ''}"${w > 0.13 ? ` stroke-width="${r3(w)}"` : ''}/>`);
      };
      const at = (k: string): Pt => ({ x: num(one(x, k)), y: num(one(x, k), 2) });
      if (kind === 'rectangle') { const a = at('start'), b = at('end'); line([a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], true); }
      else if (kind === 'polyline') { const l = points(one(x, 'pts')), closed = l.length > 3 && Math.hypot(l[0].x - l[l.length - 1].x, l[0].y - l[l.length - 1].y) < 1e-3; line(closed ? l.slice(0, -1) : l, closed); }
      else if (kind === 'arc') line(thinned(arc3(at('start'), at('mid'), at('end'))), false);
      else if (kind === 'circle') {
        const c = P(at('center')), rad = num(one(x, 'radius')) / U;
        for (const [i, s] of [[0, -1], [2, 1]] as const) (r.box[i] = (s < 0 ? Math.min : Math.max)(r.box[i], c.x + s * rad)), (r.box[i + 1] = (s < 0 ? Math.min : Math.max)(r.box[i + 1], c.y + s * rad));
        r.art.push((k, ox, oy) => `<circle${filled ? ' class="fill"' : ''} cx="${r3(c.x * k + ox)}" cy="${r3(c.y * k + oy)}" r="${r3(rad * k)}"/>`);
      } else if (kind === 'text') {
        const c = P(at('at')), t = clean(word(x)), size = Math.min(0.9, (num(one(one(one(x, 'effects'), 'font'), 'size')) || 1.27) / U);
        if (t && t.length < 40) r.art.push((k, ox, oy) => `<text x="${r3(c.x * k + ox)}" y="${r3(c.y * k + oy + size * 0.35)}" text-anchor="middle" font-size="${r3(size)}">${esc(t)}</text>`);
      } else if (kind === 'pin') {
        const o = one(x, 'at'), p = P({ x: num(o), y: num(o, 2) }), a = (num(o, 3) * Math.PI) / 180;
        r.pins.push({ num: word(one(x, 'number')), name: clean(word(one(x, 'name'))), type: word(x), x: p.x, y: p.y, len: num(one(x, 'length')) / U, dx: -Math.round(Math.cos(a)), dy: Math.round(Math.sin(a)), hide: hidden(x) });
      }
    }
  };
  for (const s of all(under, 'symbol')) {
    const m = /_(\d+)_(\d+)$/.exec(word(s));
    if (!m || +m[2] > 1) continue; // another way to draw the same (De Morgan)
    if (+m[1] === 0) shared.push(s);
    else put(unit(+m[1]), s);
  }
  if (!units.size) unit(1);
  for (const s of shared) for (const r of units.values()) put(r, s);
  const { pins, svg, body, count } = assemble([...units.values()], showNames, showNums);
  return {
    name, ref: prop('Reference').replace(/[^A-Z]/g, '') || 'U', value: prop('Value') || name, description: prop('Description') || word(all(top, 'property').find((p) => word(p) === 'ki_description'), 2), words: prop('ki_keywords'), footprint: prop('Footprint'), filters: prop('ki_fp_filters').split(/\s+/).filter(Boolean), datasheet: prop('Datasheet').replace(/^~$/, ''),
    pins, svg, body, units: count,
  };
}
/** The units of a symbol (places in pitches, y down) put together as one, one under another, with the pins on the whole grid. */
export function assemble(units: Raw[], showNames: boolean, showNums: boolean): { pins: KiPin[]; svg: string; body: KiSymbol['body']; count: number } {
  const list = [...units].sort((a, b) => a.unit - b.unit), every = list.flatMap((r) => r.pins);
  // Pins must lie on the whole grid: the drawing is moved, or made twice as large, until they do.
  const off = (v: number) => +(((v % 1) + 1) % 1).toFixed(2) % 1, across = (r: Raw) => [r.pins.filter((p) => p.dy).map((p) => off(p.x)), r.pins.filter((p) => p.dx).map((p) => off(p.y))];
  const k = list.every((r) => across(r).every((l) => new Set(l).size < 2)) ? 1 : every.every((p) => [p.x, p.y].every((v) => Math.abs(v * 2 - Math.round(v * 2)) < 0.01)) ? 2 : 1;
  const pins: KiPin[] = [], art: string[] = [], legs: string[] = [], body = [Infinity, Infinity, -Infinity, -Infinity], spots = new Map<string, KiPin>();
  let low = 0, first = true;
  for (const r of list) {
    const [xs, ys] = across(r).map((l) => (k === 1 && l.length ? l[0] : 0)), ox = -xs, bare = !r.art.length && !first;
    const box = [...r.box], reach = [...r.pins.map((p) => p.y * k), ...(r.art.length ? [box[1] * k, box[3] * k] : [])];
    // The units one under another; supply pins without a drawing stay with the first one.
    const high = Math.min(...reach, 0), oy = (first ? 0 : bare ? 0 : Math.ceil(low - high + 1)) - ys;
    if (!bare) low = Math.max(...reach, 0) + oy;
    first = false;
    for (const f of r.art) art.push(f(k, ox, oy));
    if (r.art.length) (body[0] = Math.min(body[0], box[0] * k + ox)), (body[1] = Math.min(body[1], box[1] * k + oy)), (body[2] = Math.max(body[2], box[2] * k + ox)), (body[3] = Math.max(body[3], box[3] * k + oy));
    for (const p of r.pins) {
      const inner = { x: (p.x - p.dx * p.len) * k + ox, y: (p.y - p.dy * p.len) * k + oy }, end = { x: p.x * k + ox, y: p.y * k + oy };
      // Along its lead a pin may reach on to the next line of the grid.
      const x = p.dx ? (p.dx > 0 ? Math.ceil(end.x - 0.02) : Math.floor(end.x + 0.02)) : Math.round(end.x), y = p.dy ? (p.dy > 0 ? Math.ceil(end.y - 0.02) : Math.floor(end.y + 0.02)) : Math.round(end.y), key = `${x},${y}`, there = spots.get(key);
      const id = p.num.replace(/[^A-Za-z0-9_+-]/g, '').slice(0, 16);
      if (!id || pins.some((q) => q.num === id || q.same.includes(id))) continue;
      if (there && !p.hide === !there.off) { there.same.push(id); continue; }
      if (there) { if (p.type === there.type || p.hide) { if (p.type !== 'no_connect') { there.same.push(id); continue; } } }
      const pin: KiPin = { num: id, name: p.name, type: p.type, unit: r.unit, at: [x, y, p.dx, p.dy], same: [], ...(p.hide && p.type !== 'power_in' && { off: true as const }) };
      pins.push(pin);
      if (pin.off) continue;
      spots.set(key, pin);
      const lead = Math.hypot(x - inner.x, y - inner.y), drawn = { num: showNums ? p.num : '', name: showNames && !p.hide ? p.name : '', at: pin.at, len: lead };
      legs.push(!r.art.length && bare ? pinSvg({ ...drawn, name: '', num: '' }) : pinSvg(drawn));
    }
  }
  if (!Number.isFinite(body[0])) { const on = pins.filter((p) => !p.off); body.splice(0, 4, Math.min(...on.map((p) => p.at[0]), 0) - 0.2, Math.min(...on.map((p) => p.at[1]), 0) - 0.2, Math.max(...on.map((p) => p.at[0]), 0) + 0.2, Math.max(...on.map((p) => p.at[1]), 0) + 0.2); }
  for (const i of [0, 1]) if (body[i + 2] - body[i] < 0.4) (body[i] -= 0.2), (body[i + 2] += 0.2);
  return { pins, svg: `${art.join('')}<g class="pins">${legs.join('')}</g>`, body: body.map(r3) as KiSymbol['body'], count: list.filter((r) => r.art.length).length || 1 };
}
const thinned = (l: Pt[]) => (l.length > 14 ? l.filter((_, i) => i % Math.ceil(l.length / 14) === 0 || i === l.length - 1) : l);
