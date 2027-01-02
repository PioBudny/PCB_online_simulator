// Files a board maker needs: copper, solder mask, solder paste, print and outline as Gerber (RS-274X with the X2 attributes
// of the Ucamco format specification), holes as Excellon drill files, and the places of the parts and a parts list for
// the machine that puts them on. Millimetres, y up, from the bottom left corner of the board's box.
import { fitted, type Circuit, type Pt } from '../circuit';
import { bom, csvField, itemOf, specOn } from '../bom';
import { PART } from '../parts';
import { assemblyPage } from './ibom';
import { assemblyPdf } from './assembly';
import { copperOf, type Item } from './copper';
import { cutRing, edgeOf } from './edge';
import { footprintOf, offBoard, standardTurn } from './footprints';
import { inside, outline } from './geom';
import { ipc2581 } from './ipc2581';
import { ipc356 } from './ipc356';
import { PRINT, printOf } from './silk';
import { textLines } from './strokes';
import { kindOf } from './stack';
import { BIT, LAYER_NAMES, layersOf, mm, toMm, type Layer } from './types';

/** `extra`: not in the ZIP for the maker's upload page, to be taken one by one. */
export type FabFile = { name: string; what: string; data: string; extra?: true };
/** The mask is open this much wider than the pads (mm). */
const MASK = 0.05;

const f6 = (v: number) => String(Math.round(v * 1e6));
/** One Gerber file being written: apertures are made as they are needed. */
class Gerber {
  private tools = new Map<string, number>();
  private body: string[] = [];
  private now = 0;
  private dark = true;
  constructor(private head: string[], private h: number) {}
  private xy(p: Pt) { return `X${f6(toMm(p.x))}Y${f6(toMm(this.h - p.y))}`; }
  private use(def: string) {
    let n = this.tools.get(def);
    if (!n) this.tools.set(def, (n = 10 + this.tools.size));
    if (n !== this.now) this.body.push(`D${n}*`), (this.now = n);
  }
  polarity(dark: boolean) { if (dark !== this.dark) this.body.push(`%LP${dark ? 'D' : 'C'}*%`), (this.dark = dark); }
  line(pts: readonly Pt[], w: number) {
    this.use(`C,${toMm(w).toFixed(4)}`);
    pts.forEach((p, k) => this.body.push(`${this.xy(p)}D0${k ? 1 : 2}*`));
    if (pts.length === 1) this.body.push(`${this.xy(pts[0])}D01*`);
  }
  region(ring: readonly Pt[]) {
    this.body.push('G36*');
    ring.forEach((p, k) => this.body.push(`${this.xy(p)}D0${k ? 1 : 2}*`));
    this.body.push(`${this.xy(ring[0])}D01*`, 'G37*');
  }
  /** A pad: flashed as a circle, an obround, or a rectangle with round corners. */
  flash(x: Pick<Item, 'pts' | 'r' | 'c'>, by = 0) {
    const r = toMm(x.r) + by, xs = x.pts.map((p) => toMm(p.x)), ys = x.pts.map((p) => toMm(p.y)), w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    if (r <= 0) return;
    // A pad turned by another angle than a right one is drawn as its outline.
    if (x.pts.some((p, k) => { const q = x.pts[(k + 1) % x.pts.length]; return Math.abs(p.x - q.x) > 1e-4 && Math.abs(p.y - q.y) > 1e-4; })) return this.region(outline(x, mm(by)));
    if (x.pts.length > 2) this.use(`RR,${[r, w / 2, h / 2].map((v) => v.toFixed(4)).join('X')}X${(w + 2 * r).toFixed(4)}X${(h + 2 * r).toFixed(4)}`);
    else this.use(w + h < 1e-4 ? `C,${(2 * r).toFixed(4)}` : `O,${(w + 2 * r).toFixed(4)}X${(h + 2 * r).toFixed(4)}`);
    const c = { x: mm((Math.max(...xs) + Math.min(...xs)) / 2), y: mm((Math.max(...ys) + Math.min(...ys)) / 2) };
    this.body.push(`${this.xy(c)}D03*`);
  }
  text() {
    // $1: corner radius, $2, $3: half the way between the corners' middles, $4, $5: whole width and height.
    const round = '%AMRR*0 Rectangle with round corners*21,1,$4,2X$3,0,0,0*21,1,2X$2,$5,0,0,0*1,1,2X$1,$2,$3*1,1,2X$1,0-$2,$3*1,1,2X$1,0-$2,0-$3*1,1,2X$1,$2,0-$3*%';
    const defs = [...this.tools].map(([d, n]) => `%ADD${n}${d}*%`);
    return [...this.head, '%FSLAX46Y46*%', '%MOMM*%', '%LPD*%', 'G01*', ...([...this.tools.keys()].some((d) => d.startsWith('RR')) ? [round] : []), ...defs, ...this.body, 'M02*', ''].join('\n');
  }
}

const attributes = (fn: string, positive = true) => ['%TF.GenerationSoftware,PCB online simulator*%', '%TF.SameCoordinates,Original*%', `%TF.FileFunction,${fn}*%`, ...(positive ? ['%TF.FilePolarity,Positive*%'] : [])];

/** All the files, named after the project. */
export function fabFiles(c: Circuit, name: string): FabFile[] {
  const b = c.pcb!, cu = copperOf(c), h = b.h, layers = layersOf(b), rim = edgeOf(b), out: FabFile[] = [];
  const add = (file: string, what: string, data: string) => out.push({ name: `${name}-${file}`, what, data });
  const pads = cu.items.filter((x) => x.kind === 'pad');
  const copperLayer = (l: Layer) => {
    const k = layers.length === 1 ? 1 : layers.indexOf(l) + 1, side = l === 'F' ? 'Top' : l === 'B' ? 'Bot' : 'Inr';
    const g = new Gerber(attributes(`Copper,L${k},${side}`), h);
    // Areas first, the large ones before what stands in their holes.
    const size = (r: Pt[]) => Math.abs(r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length].y - r[(i + 1) % r.length].x * p.y, 0));
    const islands = cu.areas.filter((a) => a.layer === BIT[l]).sort((p, q) => size(q.fill.outer) - size(p.fill.outer));
    for (const a of islands) { g.polarity(true); g.region(a.fill.outer); g.polarity(false); for (const q of a.fill.holes) g.region(q); }
    g.polarity(true);
    for (const d of cu.drops) if (d.layer === BIT[l]) g.region(d.pts);
    for (const x of cu.items) if (x.mask & BIT[l]) { if (x.kind === 'track' || x.kind === 'text') g.line(x.pts, 2 * x.r); else g.flash(x); }
    return g.text();
  };
  for (const l of layers) add(l === 'F' ? 'F_Cu.gtl' : l === 'B' ? 'B_Cu.gbl' : `In${l}_Cu.g${+l + 1}`, LAYER_NAMES[l], copperLayer(l));

  for (const side of ['F', 'B'] as const) {
    const bit = BIT[side], top = side === 'F', on = pads.filter((x) => x.mask & bit);
    // A board with copper at the bottom only has no mask or paste on top.
    if (layers.includes(side)) {
      const mask = new Gerber(attributes(`Soldermask,${top ? 'Top' : 'Bot'}`, false).concat('%TF.FilePolarity,Negative*%'), h);
      for (const x of on) mask.flash(x, MASK);
      add(`${side}_Mask.${top ? 'gts' : 'gbs'}`, top ? 'Solder mask, top' : 'Solder mask, bottom', mask.text());
      const paste = new Gerber(attributes(`Paste,${top ? 'Top' : 'Bot'}`), h);
      for (const x of on) if (!x.hole) paste.flash(x);
      add(`${side}_Paste.${top ? 'gtp' : 'gbp'}`, top ? 'Solder paste, top' : 'Solder paste, bottom', paste.text());
    }
    const print = new Gerber(attributes(`Legend,${top ? 'Top' : 'Bot'}`), h);
    for (const p of c.parts) {
      if (offBoard(p.type) || (p.side === 'b') === top) continue;
      for (const l of printOf(p)) print.line(l, PRINT);
    }
    for (const t of b.texts ?? []) if (t.layer === `${side}S`) for (const l of textLines(t)) print.line(l, mm(t.w));
    // No print on pads.
    print.polarity(false);
    for (const x of on) print.flash(x, MASK);
    add(`${side}_Silkscreen.${top ? 'gto' : 'gbo'}`, top ? 'Top print' : 'Bottom print', print.text());
  }

  const profile = new Gerber(attributes('Profile,NP'), h), closed = (l: Pt[]) => profile.line([...l, l[0]], mm(0.1));
  closed(rim.ring);
  const cuts = (b.cuts ?? []).filter((k) => k.pts.some((p) => inside(p, rim.ring)));
  for (const k of cuts) if (k.pts.length > 1) closed(cutRing(k));
  add('Edge_Cuts.gm1', 'Outline and cut-outs', profile.text());

  /** `span`: the layers a drill file goes through, counted from the top, and what they are called. */
  const xy = (p: Pt) => `X${toMm(p.x).toFixed(3)}Y${toMm(h - p.y).toFixed(3)}`;
  const drill = (holes: { p: Pt; d: number; to?: Pt }[], plated: boolean, span = `1,${layers.length},${plated ? 'PTH' : 'NPTH'}`) => {
    const sizes = [...new Set(holes.map((q) => q.d.toFixed(3)))].sort((p, q) => +p - +q);
    return ['M48', '; #@! TF.GenerationSoftware,PCB online simulator', `; #@! TF.FileFunction,${plated ? 'Plated' : 'NonPlated'},${span}`, 'FMAT,2', 'METRIC',
      ...sizes.map((d, k) => `T${k + 1}C${d}`), '%', 'G90', 'G05',
      ...sizes.flatMap((d, k) => [`T${k + 1}`, ...holes.filter((q) => q.d.toFixed(3) === d).map((q) => `${xy(q.p)}${q.to ? `G85${xy(q.to)}` : ''}`)]), 'M30', ''].join('\n');
  };
  const blind = new Map(b.vias.filter((v) => kindOf(b, v) !== 'through').map((v) => [v.id, v]));
  add('PTH.drl', 'Plated holes', drill(cu.items.flatMap((x) => (x.hole && !blind.has(x.ref) ? [{ p: x.slot?.[0] ?? x.c, d: toMm(x.hole), to: x.slot?.[1] }] : [])), true));
  add('NPTH.drl', 'Holes without copper', drill(cuts.flatMap((k) => (k.pts.length === 1 ? [{ p: k.pts[0], d: toMm(2 * k.r) }] : [])), false));

  // Blind and buried vias are drilled one pair of layers at a time: a file for each.
  const spans = new Map<string, { p: Pt; d: number }[]>();
  for (const v of blind.values()) { const k = `${layers.indexOf(v.from!) + 1},${layers.indexOf(v.to!) + 1},${kindOf(b, v) === 'buried' ? 'Buried' : 'Blind'}`; (spans.get(k) ?? spans.set(k, []).get(k)!).push({ p: v, d: toMm(v.h) }); }
  for (const [k, holes] of [...spans].sort()) { const [i, j] = k.split(','); add(`PTH-L${i}-L${j}.drl`, `Plated holes, layers ${i} to ${j}`, drill(holes, true, k)); }

  // Places of the parts: the middle of their pads; turned counterclockwise from how KiCad's library has the case.
  const rows = c.parts.filter((p) => PART[p.type] && !offBoard(p.type) && p.type !== 'hole' && fitted(c, p)).map((p) => {
    const own = pads.filter((x) => x.ref.startsWith(`${p.id}.`)), s = specOn(p);
    const mid = (k: 'x' | 'y') => (Math.min(...own.map((x) => x[`${k}0`])) + Math.max(...own.map((x) => x[`${k}1`]))) / 2;
    const x = own.length ? mid('x') : p.x, y = own.length ? mid('y') : p.y;
    return [p.id, s.value || itemOf(s), s.pkg || footprintOf(p).id || 'THT', toMm(x).toFixed(4), toMm(h - y).toFixed(4), String(standardTurn(p)), p.side ? 'bottom' : 'top'];
  });
  const csv = (l: string[][]) => l.map((r) => r.map(csvField).join(',')).join('\r\n') + '\r\n';
  add('pos.csv', 'Places of the parts (pos, CPL)', csv([['Designator', 'Val', 'Package', 'Mid X', 'Mid Y', 'Rotation', 'Layer'], ...rows]));
  add('bom.csv', 'Parts list for assembly', csv([['Comment', 'Designator', 'Footprint', 'Quantity', 'LCSC Part #', 'Manufacturer Part Number'], ...bom({ ...c, parts: c.parts.filter((p) => !offBoard(p.type)) }).lines.filter((l) => l.section === 'parts').map((l) => [l.value || l.item, l.refs.join(','), l.pkg, String(l.qty), l.lcsc ?? '', l.mpn ?? ''])]));
  // For the electrical test, for makers that take one file instead of many, and for putting the parts on by hand.
  const extra = (file: string, what: string, data: string) => out.push({ name: `${name}-${file}`, what, data, extra: true });
  extra('netlist.ipc', 'Netlist for the electrical test (IPC-D-356A)', ipc356(c, name));
  extra('ipc2581.xml', 'The whole board in one file (IPC-2581)', ipc2581(c, name));
  extra('assembly.html', 'Parts list with a drawing to click, for putting the parts on', assemblyPage(c, name));
  extra('assembly.pdf', 'Assembly drawing (PDF)', assemblyPdf(c, name));
  return out;
}
