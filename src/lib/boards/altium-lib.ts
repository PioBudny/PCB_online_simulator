// Reads Altium's libraries: schematic symbols (`.SchLib`), footprints (`.PcbLib`) and integrated libraries (`.IntLib`: both, packed).
// Compound files (cfb.ts) with a folder for each symbol or footprint; the layout is known from KiCad's importer and from files.
import type { Pt } from '../circuit';
import { FP_FORMAT, validateFootprint, type FpFile, type FpPad } from '../pcb/ownfp';
import { Reader, mil, type Props } from './altium';
import { CompoundFile, isCompound } from './cfb';
import { assemble, type KiSymbol, type Raw } from './kicad-lib';
import { arc } from './raw';

export type AltiumLib = { symbols: KiSymbol[]; feet: FpFile[] };
const TYPES = ['input', 'bidirectional', 'output', 'open_collector', 'passive', 'tri_state', 'open_emitter', 'power_in'];
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), r3 = (x: number) => +x.toFixed(3) || 0;
/** "~" marks a name with a line over it here as in KiCad's files; Altium writes a backslash after each letter of it. */
const plainName = (s: string) => (/\\/.test(s) ? `/${s.replace(/\\/g, '')}` : s);

export async function readAltiumLib(bytes: Uint8Array, label: string): Promise<AltiumLib> {
  const out: AltiumLib = { symbols: [], feet: [] };
  const take = async (b: Uint8Array, depth = 0) => {
    if (!isCompound(b)) throw new Error('not an Altium library');
    const f = new CompoundFile(b), names = f.names(), folders = names.filter((n) => /^[^/]+\/data$/.test(n) && !/^(library|fileversioninfo|storage|additional|models|textures|modelsnoembed|padvialibrary|layerkindmapping|componentparamstoc)\//.test(n));
    // An integrated library: whole libraries inside, packed.
    for (const n of names.filter((n) => /^(schlib|pcblib)\/[^/]+\.(schlib|pcblib)$/.test(n))) if (depth < 2) await take(await unpacked(f.get(n)), depth + 1);
    for (const n of folders) {
      const data = f.get(n), props = f.get(n.replace(/data$/, 'parameters'));
      if (data.length < 8) continue;
      try {
        if (names.includes('fileheader') && isRecord(data)) out.symbols.push(symbol(data, label));
        else { const p = foot(data, props, n.slice(0, -5), label); if (p) out.feet.push(p); }
      } catch (e) { console.warn(`${label}: ${n}`, e); }
    }
  };
  await take(bytes);
  if (!out.symbols.length && !out.feet.length) throw new Error('no symbols or footprints');
  // The pins of a symbol say nothing about a case: the first footprint it names that is in the library is its own.
  return out;
}
const isRecord = (b: Uint8Array) => { const r = new Reader(b); return 'RECORD' in r.props(); };
async function unpacked(b: Uint8Array): Promise<Uint8Array> {
  if (b[0] !== 2) return b.slice(1);
  return new Uint8Array(await new Response(new Blob([b.slice(1)]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
}

/** Lengths of a schematic: ten to a pitch, with a hundred thousandths kept apart. */
const len = (p: Props, k: string) => ((parseInt(p[k] ?? '0') || 0) + (parseInt(p[`${k}_FRAC`] ?? '0') || 0) / 1e5) / 10;
function symbol(data: Uint8Array, source: string): KiSymbol {
  const r = new Reader(data), units = new Map<number, Raw>(), top = r.props();
  const unit = (k: number) => units.get(k) ?? units.set(k, { unit: k, pins: [], art: [], box: [Infinity, Infinity, -Infinity, -Infinity] }).get(k)!;
  let ref = 'U', value = '', footprint = '', extra = '', datasheet = '';
  const shared: ((u: Raw) => void)[] = [];
  while (r.left > 4) {
    const size = r.u32(), binary = size >>> 24 === 1, piece = new Reader(data.subarray(r.at, r.at + (size & 0xffffff)));
    r.skip(size & 0xffffff);
    if (binary) {
      if (piece.u32() !== 2) continue;
      piece.skip(1);
      const part = piece.u16(), mode = piece.u8();
      piece.skip(4);
      piece.text();
      piece.skip(1);
      const kind = piece.u8(), look = piece.u8(), s16 = () => (piece.u16() << 16) >> 16, long = s16() / 10, x = s16() / 10, y = -s16() / 10;
      piece.skip(4);
      const name = plainName(piece.text()), num = piece.text(), [dx, dy] = [[1, 0], [0, -1], [-1, 0], [0, 1]][look & 3];
      if (mode) continue; // another way to draw the same
      const pin = { num, name: look & 8 || !(look & 4) ? name : name, type: TYPES[kind] ?? 'passive', x: x + dx * long, y: y + dy * long, len: long, dx, dy, hide: !!(look & 4) };
      if (part > 0) unit(part).pins.push(pin); else shared.push((u) => u.pins.push(pin));
      continue;
    }
    const p = props(data, r.at - (size & 0xffffff), size & 0xffffff), kind = +(p.RECORD ?? 0), part = +(p.OWNERPARTID ?? -1);
    if (+(p.OWNERPARTDISPLAYMODE ?? 0)) continue;
    if (kind === 34) { ref = (p.TEXT ?? '').replace(/[^A-Za-z]/g, '').toUpperCase() || 'U'; continue; }
    if (kind === 41) { const n = (p.NAME ?? '').toUpperCase(); if (n === 'COMMENT' && p.TEXT && !/^[=*]/.test(p.TEXT)) value = p.TEXT; else if (/DATASHEET|COMPONENTLINK\dURL/.test(n) && /^http/.test(p.TEXT ?? '')) datasheet = p.TEXT; else if (/VALUE|MANUFACTURER|PART/.test(n)) extra += ` ${p.TEXT ?? ''}`; continue; }
    if (kind === 45) { if (/PCBLIB/i.test(p.MODELTYPE ?? '') && (!footprint || p.ISCURRENT === 'T')) footprint = p.MODELNAME ?? ''; continue; }
    const draw = shape(kind, p);
    if (draw) (part > 0 ? [unit(part)] : [null]).forEach((u) => (u ? draw(u) : shared.push(draw)));
  }
  if (!units.size) unit(1);
  for (const f of shared) for (const u of units.values()) f(u);
  const made = assemble([...units.values()], true, true);
  if (!made.pins.length) throw new Error('no pins');
  const name = top.LIBREFERENCE || top.DESIGNITEMID || 'Part';
  return { name, ref, value: value || name, description: top.COMPONENTDESCRIPTION ?? '', words: extra.trim(), footprint, filters: [], datasheet, pins: made.pins, svg: made.svg, body: made.body, units: made.count || 1, source: `Altium library ${source}` };
}
const props = (b: Uint8Array, at: number, n: number): Props => { const q = new Uint8Array(n + 4); new DataView(q.buffer).setUint32(0, n, true); q.set(b.subarray(at, at + n), 4); return new Reader(q).props(); };

/** One drawn thing of a symbol, in pitches, y down. */
function shape(kind: number, p: Props): ((u: Raw) => void) | null {
  const at = (x: string, y: string): Pt => ({ x: len(p, x), y: -len(p, y) }), solid = p.ISSOLID === 'T' && p.TRANSPARENT !== 'T' && dark(+(p.AREACOLOR ?? 0xffffff));
  const line = (pts: Pt[], closed: boolean, fill = false) => (u: Raw) => {
    if (pts.length < 2) return;
    for (const q of pts) (u.box[0] = Math.min(u.box[0], q.x)), (u.box[1] = Math.min(u.box[1], q.y)), (u.box[2] = Math.max(u.box[2], q.x)), (u.box[3] = Math.max(u.box[3], q.y));
    u.art.push((k, ox, oy) => `<path${fill ? ' class="fill"' : ''} d="M${pts.map((q) => `${r3(q.x * k + ox)} ${r3(q.y * k + oy)}`).join('L')}${closed ? 'Z' : ''}"/>`);
  };
  const list = () => Array.from({ length: Math.min(500, +(p.LOCATIONCOUNT ?? 0)) }, (_, k) => at(`X${k + 1}`, `Y${k + 1}`));
  const round = (rx: number, ry: number, from = 0, to = 360) => { const c = at('LOCATION.X', 'LOCATION.Y'), by = ((to - from) % 360 + 360) % 360 || 360, n = Math.max(4, Math.ceil(by / 15)); return Array.from({ length: n + 1 }, (_, k): Pt => { const a = ((from + (by * k) / n) * Math.PI) / 180; return { x: c.x + rx * Math.cos(a), y: c.y - ry * Math.sin(a) }; }); };
  if (kind === 6) return line(list(), false);
  if (kind === 7) return line(list(), true, solid);
  if (kind === 5) { const c = list(), out: Pt[] = c.slice(0, 1); for (let k = 0; k + 3 < c.length; k += 3) for (let s = 1; s <= 8; s++) { const t = s / 8, v = 1 - t, w = [v ** 3, 3 * v * v * t, 3 * v * t * t, t ** 3]; out.push({ x: w.reduce((a, m, i) => a + m * c[k + i].x, 0), y: w.reduce((a, m, i) => a + m * c[k + i].y, 0) }); } return line(out, false); }
  if (kind === 13) return line([at('LOCATION.X', 'LOCATION.Y'), at('CORNER.X', 'CORNER.Y')], false);
  if (kind === 14 || kind === 10) { const a = at('LOCATION.X', 'LOCATION.Y'), b = at('CORNER.X', 'CORNER.Y'); return line([a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], true, solid); }
  if (kind === 8) return line(round(len(p, 'RADIUS'), len(p, 'SECONDARYRADIUS') || len(p, 'RADIUS')).slice(0, -1), true, solid);
  if (kind === 12 || kind === 11) return line(round(len(p, 'RADIUS'), kind === 11 ? len(p, 'SECONDARYRADIUS') || len(p, 'RADIUS') : len(p, 'RADIUS'), parseFloat(p.STARTANGLE ?? '0') || 0, parseFloat(p.ENDANGLE ?? '360') || 360), false);
  if (kind === 4 && p.TEXT && p.TEXT.length < 40 && !p.TEXT.startsWith('=')) { const c = at('LOCATION.X', 'LOCATION.Y'), anchor = ['start', 'middle', 'end'][(+(p.JUSTIFICATION ?? 0) || 0) % 3]; return (u) => u.art.push((k, ox, oy) => `<text x="${r3(c.x * k + ox)}" y="${r3(c.y * k + oy)}" text-anchor="${anchor}" font-size="0.6">${esc(p.TEXT)}</text>`); }
  return null;
}
const dark = (c: number) => (c & 255) + ((c >> 8) & 255) + ((c >> 16) & 255) < 300;

function foot(data: Uint8Array, params: Uint8Array, folder: string, source: string): FpFile | null {
  const r = new Reader(data), about = params.length > 4 ? new Reader(params).props() : {}, inside = r.piece().text(), pads: FpPad[] = [];
  const name = about.PATTERN || inside || folder;
  // The body: 3D bodies when there are any, else the print on the part's side.
  const solid: Pt[] = [], print: Pt[] = [];
  let tall = 0;
  reading: while (r.left > 5) {
    const kind = r.u8();
    switch (kind) {
      case 1: { const p = r.piece(), layer = p.u8(); p.skip(12); const m = p.pos(), rad = p.len(), from = p.f64(), to = p.f64(); if (layer === 33) print.push(...arc(m, rad, -from, -((((to - from) % 360) + 360) % 360 || 360))); break; }
      case 2: {
        const num = r.piece().text();
        r.piece(), r.piece(), r.piece();
        const p = r.piece(), more = r.piece(), layer = p.u8();
        p.skip(12);
        const at = p.pos(), top = [p.len(), p.len()];
        p.skip(8);
        const bottom = [p.len(), p.len()], hole = p.len(), forms = [p.u8(), p.u8(), p.u8()], rot = p.f64(), plated = p.u8() !== 0;
        void more;
        const back = layer === 32, [w0, h0] = back ? bottom : top, form = forms[back ? 2 : 0];
        if (!(w0 > 0 && h0 > 0) || !(layer === 1 || layer === 32 || layer === 74 || hole > 0)) break;
        let turn = ((-rot % 180) + 180) % 180, [w, h] = [w0, h0];
        const shape = form !== 1 ? 'rect' : Math.abs(w - h) < 1e-4 ? 'round' : 'oval';
        if (shape === 'round') turn = 0;
        if (Math.abs(turn - 90) < 0.01) [w, h, turn] = [h, w, 0];
        pads.push({ num: plated || !hole ? num.replace(/[^A-Za-z0-9_+-]/g, '').slice(0, 16) : '', x: at.x, y: at.y, w: Math.max(w, 0.05), h: Math.max(h, 0.05), shape, ...(hole > 0 && { drill: hole }), ...(turn > 0.01 && { turn }), ...(back && !(hole > 0) && { far: true as const }) });
        break;
      }
      case 3: r.piece(); break;
      case 4: { const p = r.piece(), layer = p.u8(); p.skip(12); const a = p.pos(), b = p.pos(); if (layer === 33) print.push(a, b); break; }
      case 5: r.piece(), r.piece(); break;
      case 6: r.piece(); break;
      case 11: r.piece(); break;
      case 12: {
        const p = r.piece();
        p.skip(18);
        const q = p.props(), n = p.u32();
        for (let k = 0; k < n && p.left >= 16; k++) { const x = p.f64() * 2.54e-6; solid.push({ x, y: -p.f64() * 2.54e-6 }); }
        tall = Math.max(tall, mil(q.OVERALLHEIGHT));
        break;
      }
      default: break reading; // something newer: what was read so far counts
    }
  }
  if (!pads.length) return null;
  const on = solid.length > 2 ? solid : print.length > 1 ? print : pads.map((p) => ({ x: p.x, y: p.y })), x = on.map((p) => p.x), y = on.map((p) => p.y);
  let box = [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)];
  // Altium counts from the first pad or the corner: here the middle of the pads is 0, 0.
  const px = pads.map((p) => p.x), py = pads.map((p) => p.y), [cx, cy] = [(Math.min(...px) + Math.max(...px)) / 2, (Math.min(...py) + Math.max(...py)) / 2];
  box = [box[0] - cx, box[1] - cy, box[2] - cx, box[3] - cy];
  return validateFootprint({ format: FP_FORMAT, version: 1, name, pads: pads.map((p) => ({ ...p, x: p.x - cx, y: p.y - cy })), body: box, height: Math.max(0.2, Math.min(50, tall || mil(about.HEIGHT) || 1)), source: `Altium library ${source}` });
}
