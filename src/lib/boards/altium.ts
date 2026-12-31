// Reads an Altium Designer board (`.PcbDoc`): a compound file (cfb.ts) with a stream for each kind of object. Nets, parts,
// areas and rules are lists of `|KEY=VALUE`; pads, vias, tracks, arcs, texts and fills are binary records of a type byte and
// pieces with their lengths. Lengths are in 1/10000 mil, y up. The layout is not published; it is known from the importers
// of open programs (KiCad's among them) and from files.
import type { Pt } from '../circuit';
import { asStack, materialNamed } from '../pcb/stack';
import type { Sheet } from '../pcb/types';
import { tr } from '../i18n';
import { CompoundFile } from './cfb';
import { arc, emptyRaw, type RawBoard, type RawPad, type RawPart } from './raw';

export type Props = Record<string, string>;
export const UNIT = 2.54e-6; // 1/10000 mil in mm
const NONE = 0xffff;
const latin = new TextDecoder('latin1'), utf8 = new TextDecoder('utf-8'), wide = new TextDecoder('utf-16le');

export function propsOf(b: Uint8Array): Props {
  const out: Props = {};
  for (const part of latin.decode(b).replace(/\0.*$/s, '').split('|')) {
    const k = part.indexOf('=');
    if (k <= 0) continue;
    const key = part.slice(0, k).toUpperCase(), text = part.slice(k + 1).replace(/[\r\n]+$/, '');
    if (key.startsWith('%UTF8%')) out[key.slice(6)] = utf8.decode(Uint8Array.from(text, (c) => c.charCodeAt(0)));
    else out[key] ??= text;
  }
  return out;
}

/** Reads numbers one after another out of a stream, never past the end of the piece it is in. */
export class Reader {
  at = 0;
  private v: DataView;
  private b: Uint8Array;
  constructor(b: Uint8Array) { (this.b = b), (this.v = new DataView(b.buffer, b.byteOffset, b.byteLength)); }
  get left() { return this.b.length - this.at; }
  u8() { return this.at + 1 <= this.b.length ? this.v.getUint8(this.at++) : ((this.at = this.b.length), 0); }
  private num(size: number, f: () => number) { if (this.left < size) { this.at = this.b.length; return 0; } const x = f(); this.at += size; return x; }
  u16 = () => this.num(2, () => this.v.getUint16(this.at, true));
  u32 = () => this.num(4, () => this.v.getUint32(this.at, true));
  f64 = () => { const x = this.num(8, () => this.v.getFloat64(this.at, true)); return Number.isFinite(x) ? x : 0; };
  /** A length, in mm. */
  len = () => this.num(4, () => this.v.getInt32(this.at, true)) * UNIT;
  /** A place, in mm, y down. */
  pos = (): Pt => { const x = this.len(); return { x, y: -this.len() }; };
  skip(n: number) { this.at = Math.min(this.b.length, this.at + n); return this; }
  /** A piece with its length before it. */
  piece() { const n = this.u32(), from = this.at; this.skip(n); return new Reader(this.b.subarray(from, this.at)); }
  props() { const n = this.u32() & 0xffffff, from = this.at; this.skip(n); return propsOf(this.b.subarray(from, this.at)); }
  text() { const n = this.u8(), from = this.at; this.skip(n); return latin.decode(this.b.subarray(from, this.at)); }
}
export const lists = (b: Uint8Array) => { const r = new Reader(b), out: Props[] = []; while (r.left > 4) out.push(r.props()); return out; };

/** "12.5mil" in mm. */
export const mil = (s: string | undefined) => { const v = parseFloat(s ?? ''); return Number.isFinite(v) ? v * 0.0254 : 0; };
/** Corners of an outline in properties, its arcs as short lines. */
export function corners(p: Props): Pt[] {
  const out: Pt[] = [];
  for (let k = 0; p[`VX${k}`] !== undefined && k < 20000; k++) {
    const v = { x: mil(p[`VX${k}`]), y: -mil(p[`VY${k}`]) };
    if (+(p[`KIND${k}`] ?? 0) !== 1) { out.push(v); continue; }
    // From this corner round a middle to the next one; the angles are counterclockwise, from either end.
    const from = parseFloat(p[`SA${k}`]) || 0, to = parseFloat(p[`EA${k}`]) || 0, r = mil(p[`R${k}`]);
    const line = arc({ x: mil(p[`CX${k}`]), y: -mil(p[`CY${k}`]) }, r, -from, -((((to - from) % 360) + 360) % 360 || 360)), d = (q: Pt) => Math.hypot(q.x - v.x, q.y - v.y);
    out.push(...(d(line[0]) <= d(line[line.length - 1]) ? line : line.reverse()));
  }
  return out;
}

export function readAltium(bytes: Uint8Array): RawBoard {
  let file: CompoundFile;
  try {
    file = new CompoundFile(bytes);
  } catch {
    throw new Error(tr('This is not an Altium board, or the file is damaged.'));
  }
  const get = (name: string) => file.get(`${name}/Data`), raw = emptyRaw(), board = Object.assign({}, ...lists(get('Board6')).reverse()) as Props;
  if (!Object.keys(board).length) throw new Error(tr('This Altium file has no board in it (or it was saved by a very old version).'));

  // Copper layers from the top: 1 is the top, 2 to 31 between, 32 the bottom, 39 to 54 the planes. Each names the next one.
  const plane = (l: number) => l >= 39 && l <= 54, order: number[] = [];
  for (let l = 1; l && !order.includes(l) && order.length < 48; l = +(board[`LAYER${l}NEXT`] ?? 0)) order.push(l);
  if (order.length < 2 || order[order.length - 1] !== 32) order.splice(0, order.length, 1, 32);
  const nameOf = (l: number) => board[`LAYER${l}NAME`] || (l === 1 ? 'Top' : l === 32 ? 'Bottom' : `Layer ${l}`), label = new Map<number, string>();
  for (const l of order) { let n = nameOf(l); while ([...label.values()].includes(n)) n += "'"; label.set(l, n); }
  raw.layers = order.map((l) => label.get(l)!);
  const cu = (l: number) => (l === 74 ? undefined : label.get(l));
  const byWord = (w = '') => { const m = /^(MID|PLANE|TOP|BOTTOM)(\d*)/.exec(w.toUpperCase()); return !m || /^(TOP|BOTTOM)\w/.test(w.toUpperCase()) ? 0 : m[1] === 'TOP' ? 1 : m[1] === 'BOTTOM' ? 32 : m[1] === 'MID' ? 1 + +m[2] : 38 + +m[2]; };
  const gaps = order.slice(0, -1).map((l): Sheet => { const er = parseFloat(board[`LAYER${l}DIELCONST`]) || 4.5; return { h: mil(board[`LAYER${l}DIELHEIGHT`]), er, mat: materialNamed(board[`LAYER${l}DIELMATERIAL`] ?? '', er), kind: board[`LAYER${l}DIELTYPE`] === '2' ? 'prepreg' : 'core' }; });
  if (gaps.every((g) => g.h > 0.02) && [2, 4, 6, 8].includes(order.length)) raw.stack = asStack({ cu: order.map((l) => mil(board[`LAYER${l}COPTHICK`]) || 0.035), gaps }, order.length);

  const nets = lists(get('Nets6')).map((p) => p.NAME ?? ''), net = (k: number) => (k === NONE ? '' : nets[k] ?? '');
  const outline = corners(board);
  if (outline.length > 2) raw.edge.push([...outline, outline[0]]);

  // Names and values the texts and parameters give the parts.
  const words = new Map<number, string>(), w = new Reader(get('WideStrings6'));
  while (w.left >= 8) { const k = w.u32(), n = w.u32(), from = w.at; w.skip(n > 2 ? n : 0); if (n > 2) words.set(k, wide.decode(get('WideStrings6').subarray(from, from + n - 2))); }
  const about = new Map<string, Props>();
  { let id = ''; for (const p of lists(get('PrimitiveParameters'))) { if (p.PRIMITIVEID !== undefined) id = p.PRIMITIVEID; else if (id && p.NAME) { const q = about.get(id) ?? {}; q[p.NAME.toUpperCase()] = p.VALUE ?? ''; about.set(id, q); } } }
  const comps = lists(get('Components6')), parts: RawPart[] = comps.map((p) => ({ ref: p.SOURCEDESIGNATOR ?? '', value: '', lib: `${p.PATTERN ?? ''} ${p.SOURCELIBREFERENCE ?? ''} ${p.SOURCEDESCRIPTION ?? ''} ${p.FOOTPRINTDESCRIPTION ?? ''}`, x: mil(p.X), y: -mil(p.Y), rot: parseFloat(p.ROTATION) || 0, back: /^BOTTOM/.test(p.LAYER ?? ''), pads: [], tall: mil(p.HEIGHT) }));

  const t = new Reader(get('Texts6'));
  while (t.left > 5) {
    if (t.u8() !== 5) break;
    const r = t.piece(), s = t.piece(), layer = r.u8();
    r.skip(6);
    const own = r.u16();
    r.skip(4);
    const at = r.pos(), size = r.len();
    r.skip(2);
    const rot = r.f64(), mirrored = r.u8() !== 0, line = r.len(), comment = r.left > 0 && r.u8() !== 0, name = r.left > 0 && r.u8() !== 0;
    const kind = r.skip(1).u8();
    r.skip(2 + 64 + 1 + 4);
    const text = ((r.left >= 4 && words.get(r.u32())) || s.text()).replace(/\r\n?/g, '\n'), part = parts[own];
    if (part && comment) part.value = text;
    if (part && name && text && !text.startsWith('.')) part.ref ||= text;
    const on = layer === 33 ? 'FS' : layer === 34 ? 'BS' : cu(layer);
    if (own !== NONE || !on || !text.trim() || /^\.\w+$/.test(text)) continue;
    // Here a text stands by the middle of its letters, in Altium by its bottom left corner.
    const a = (rot * Math.PI) / 180, cap = kind === 1 ? size * 0.72 : size;
    raw.texts.push({ x: at.x - (cap / 2) * Math.sin(a) * (mirrored ? -1 : 1), y: at.y - (cap / 2) * Math.cos(a), rot, text, size: cap, w: kind === 1 ? cap * 0.14 : line, layer: on, align: 'l' });
  }
  comps.forEach((p, k) => {
    const q = about.get(p.UNIQUEID ?? '') ?? {}, v = parts[k].value, f = v.startsWith('=') ? q[v.slice(1).toUpperCase()] : v;
    parts[k].value = f || q.VALUE || q.COMMENT || (p.SOURCELIBREFERENCE ?? '');
  });

  let slots = 0;
  const loose: RawPart[] = [], r = new Reader(get('Pads6'));
  while (r.left > 5) {
    if (r.u8() !== 2) break;
    const num = r.piece().text();
    r.piece(), r.piece(), r.piece();
    const p = r.piece(), more = r.piece(), layer = p.u8();
    p.skip(2);
    const n = p.u16();
    p.skip(2);
    const own = p.u16();
    p.skip(4);
    const at = p.pos(), top = [p.len(), p.len()];
    p.skip(8);
    const bottom = [p.len(), p.len()], hole = p.len(), forms = [p.u8(), p.u8(), p.u8()], rot = p.f64(), plated = p.u8() !== 0;
    const through = layer === 74 || (hole > 0 && !cu(layer)), back = layer === 32, [wd, ht] = back ? bottom : top, form = forms[back ? 2 : 0];
    if (!through && !cu(layer)) continue;
    if (more.left >= 596) { more.skip(29 * 8 + 29 + 1); if (more.u8() === 2 && more.len() > hole + 0.01) slots++; }
    if (through && (!plated || Math.min(wd, ht) <= hole + 0.02) && hole > 0) { raw.holes.push({ pts: [at], r: hole / 2 }); continue; }
    if (!(wd > 0 && ht > 0)) continue;
    const pad: RawPad = { num, net: net(n), x: at.x, y: at.y, w: wd, h: ht, rot, shape: form !== 1 ? 'rect' : Math.abs(wd - ht) < 1e-4 ? 'round' : 'oval', back, ...(through && hole > 0 && { drill: hole }) };
    if (parts[own]) parts[own].pads.push(pad);
    else loose.push({ ref: `PAD${loose.length + 1}`, value: num || 'Pad', lib: 'Pad', x: at.x, y: at.y, rot: 0, back, pads: [pad] });
  }
  raw.parts = [...parts, ...loose];

  const v = new Reader(get('Vias6'));
  while (v.left > 5) {
    if (v.u8() !== 3) break;
    const p = v.piece().skip(3), n = p.u16();
    p.skip(8);
    const at = p.pos(), d = p.len(), h = p.len();
    const i = raw.layers.indexOf(cu(p.u8()) ?? ''), j = raw.layers.indexOf(cu(p.u8()) ?? '');
    if (d > 0) raw.vias.push({ ...at, d, h: h || d / 2, net: net(n), ...(i >= 0 && j > i && j - i < raw.layers.length - 1 && { span: [raw.layers[i], raw.layers[j]] as [string, string] }) });
  }

  // Tracks and arcs; those poured as the filling of an area are made again here.
  const e = new Reader(get('Tracks6'));
  while (e.left > 5) {
    if (e.u8() !== 4) break;
    const p = e.piece(), layer = cu(p.u8()), outlineOf = p.u8() & 2, keep = p.u8() === 2;
    p.skip(2);
    const poured = p.u16();
    p.skip(6);
    const a = p.pos(), b = p.pos(), wide = p.len();
    if (layer && !outlineOf && !keep && poured === NONE) raw.tracks.push({ layer, w: wide, a, b });
  }
  const c = new Reader(get('Arcs6'));
  while (c.left > 5) {
    if (c.u8() !== 1) break;
    const p = c.piece(), layer = cu(p.u8()), outlineOf = p.u8() & 2, keep = p.u8() === 2;
    p.skip(2);
    const poured = p.u16();
    p.skip(6);
    const m = p.pos(), rad = p.len(), from = p.f64(), to = p.f64(), wide = p.len();
    if (!layer || outlineOf || keep || poured !== NONE) continue;
    const line = arc(m, rad, -from, -((((to - from) % 360) + 360) % 360 || 360));
    for (let k = 1; k < line.length; k++) raw.tracks.push({ layer, w: wide, a: line[k - 1], b: line[k] });
  }

  // Areas: poured ones, planes of one net, and drawn pieces of copper.
  const polys = lists(get('Polygons6'));
  polys.forEach((p) => {
    const layer = cu(byWord(p.LAYER)), pts = corners(p);
    if (layer && pts.length > 2) raw.zones.push({ layer, pts, net: p.NET === undefined ? '' : net(+p.NET), top: 1000 - (parseInt(p.POURINDEX ?? '0') || 0) });
  });
  for (const l of order.filter(plane)) {
    const name = board[`PLANE${l - 38}NETNAME`] ?? '';
    if (nets.includes(name) && outline.length > 2) raw.zones.push({ layer: label.get(l)!, pts: outline, net: name, top: -1 });
  }
  const g = new Reader(get('Regions6'));
  while (g.left > 5) {
    if (g.u8() !== 11) break;
    const p = g.piece(), layer = cu(p.u8()), keep = p.skip(1).u8() === 2, n = p.u16(), poured = p.u16();
    p.skip(2 + 5 + 2 + 2);
    const q = p.props(), count = p.u32(), pts: Pt[] = [];
    for (let k = 0; k < count && p.left >= 16; k++) { const x = p.f64() * UNIT; pts.push({ x, y: -p.f64() * UNIT }); }
    if (pts.length < 3 || +(q.KIND ?? 0) !== 0) continue;
    if (/^T/.test(q.ISBOARDCUTOUT ?? '')) raw.edge.push([...pts, pts[0]]);
    else if (layer && !keep && poured === NONE) raw.zones.push({ layer, pts, net: net(n), top: 1e6 });
  }
  const f = new Reader(get('Fills6'));
  while (f.left > 5) {
    if (f.u8() !== 6) break;
    const p = f.piece(), layer = cu(p.u8()), keep = p.skip(1).u8() === 2, n = p.u16();
    p.skip(8);
    const a = p.pos(), b = p.pos(), t = (p.f64() * Math.PI) / 180, m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, [x, y] = [Math.abs(a.x - b.x) / 2, Math.abs(a.y - b.y) / 2];
    if (layer && !keep && x > 0 && y > 0) raw.zones.push({ layer, net: net(n), top: 1e6, pts: [[-x, -y], [x, -y], [x, y], [-x, y]].map(([u, w]) => ({ x: m.x + u * Math.cos(t) + w * Math.sin(t), y: m.y - u * Math.sin(t) + w * Math.cos(t) })) });
  }

  // Rules for everything, and those of net classes.
  const rules: Props[] = [], k = new Reader(get('Rules6'));
  while (k.left > 6) { k.skip(2); rules.push(k.props()); }
  const on = rules.filter((p) => p.ENABLED !== 'FALSE'), find = (kind: string, scope: RegExp) => on.find((p) => p.RULEKIND === kind && scope.test(p.SCOPE1EXPRESSION ?? '') && /^(All)?$/i.test(p.SCOPE2EXPRESSION ?? ''));
  const rule = (name: string, scope: RegExp, list: string[]) => ({ name, nets: list, track: mil(find('Width', scope)?.PREFEREDWIDTH), clear: mil(find('Clearance', scope)?.GAP), via: mil(find('RoutingVias', scope)?.WIDTH), drill: mil(find('RoutingVias', scope)?.HOLEWIDTH) });
  raw.classes.push(rule('Default', /^All$/i, []));
  for (const p of lists(get('Classes6'))) {
    if (p.KIND !== '0' || p.SUPERCLASS === 'TRUE' || !p.NAME) continue;
    const list = Object.keys(p).filter((key) => /^M\d+$/.test(key)).map((key) => p[key]), own = rule(p.NAME, new RegExp(`^\\(?InNetClass\\('${p.NAME.replace(/[^\w ]/g, '\\$&')}'\\)\\)?$`, 'i'), list);
    if (list.length) raw.classes.push(own);
  }
  if (slots) raw.notes.push(tr`${slots} plated slots became round holes.`);
  return raw;
}
