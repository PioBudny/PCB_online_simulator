// Reads a KiCad board (`.kicad_pcb`, versions 5 to 10): nested lists in brackets, millimetres, y down, angles counterclockwise.
// The format is described at dev-docs.kicad.org (Board File Format).
import type { Pt } from '../circuit';
import { asStack, materialNamed } from '../pcb/stack';
import type { Sheet } from '../pcb/types';
import { tr } from '../i18n';
import { arc, arc3, emptyRaw, type RawBoard, type RawPad, type RawPart } from './raw';

export type Node = (string | Node)[];

/** The nested lists of a file. */
export function parseLists(text: string): Node {
  const top: Node = [], stack: Node[] = [top];
  // A quoted text (with \" and \n in it), a bracket, or a bare word.
  const re = /"((?:[^"\\]|\\[^])*)"|([()])|([^\s()"]+)/g;
  for (let m; (m = re.exec(text)); ) {
    const now = stack[stack.length - 1];
    if (m[2] === '(') { const n: Node = []; now.push(n); stack.push(n); }
    else if (m[2]) { if (stack.length < 2) break; stack.pop(); }
    else now.push(m[3] ?? m[1].replace(/\\([^])/g, (_, c) => (c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '' : c)));
  }
  return top;
}
export const isList = (x: string | Node): x is Node => Array.isArray(x);
export const all = (n: Node, name: string) => n.filter((x): x is Node => isList(x) && x[0] === name);
export const one = (n: Node | undefined, name: string) => n?.find((x): x is Node => isList(x) && x[0] === name);
export const num = (n: Node | undefined, k = 1) => { const v = +(n?.[k] as string); return Number.isFinite(v) ? v : 0; };
export const word = (n: Node | undefined, k = 1) => (typeof n?.[k] === 'string' ? (n[k] as string) : '');
const pt = (n: Node | undefined): Pt => ({ x: num(n, 1), y: num(n, 2) });
const copper = (layer: string) => /\.Cu$/.test(layer);

/** The line a drawn element makes (outline of a rectangle, circle…), closed ones with their first point again. */
function lineOf(n: Node): Pt[] {
  const kind = word(n, 0).replace(/^(gr|fp)_/, ''), a = pt(one(n, 'start')), b = pt(one(n, 'end'));
  if (kind === 'line') return [a, b];
  if (kind === 'rect') return [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }, a];
  if (kind === 'circle') { const c = pt(one(n, 'center')), r = Math.hypot(b.x - c.x, b.y - c.y); return arc(c, r, 0, 360); }
  if (kind === 'arc') {
    const m = one(n, 'mid');
    if (m) return arc3(a, pt(m), b);
    // Up to KiCad 5: the middle, one end and the angle, clockwise.
    return arc(a, Math.hypot(b.x - a.x, b.y - a.y), (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI, num(one(n, 'angle')));
  }
  if (kind === 'poly') { const p = points(one(n, 'pts')); return p.length ? [...p, p[0]] : []; }
  if (kind === 'curve') {
    const q = points(one(n, 'pts'));
    return q.length < 4 ? q : Array.from({ length: 17 }, (_, k) => { const t = k / 16, u = 1 - t, f = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]; return { x: f.reduce((s, v, i) => s + v * q[i].x, 0), y: f.reduce((s, v, i) => s + v * q[i].y, 0) }; });
  }
  return [];
}
/** Corners of a polygon: `(xy …)` and arcs between them. */
export const points = (n: Node | undefined): Pt[] => (n ?? []).filter(isList).flatMap((p) => (p[0] === 'xy' ? [pt(p)] : p[0] === 'arc' ? arc3(pt(one(p, 'start')), pt(one(p, 'mid')), pt(one(p, 'end'))) : []));

/** The numbers a footprint or a symbol says it is bought by. */
export function buyOf(f: Node): { mpn?: string; lcsc?: string } | undefined {
  const field = (names: RegExp) => word(all(f, 'property').find((p) => names.test(word(p)) && word(p, 2)), 2), lcsc = field(/^(LCSC|JLC(PCB)?)( ?(Part|PN|P\/N)?( ?#| Number)?)?$/i), mpn = field(/^(MPN|Manufacturer[ _]Part[ _]Number|Mfr[ .]*(Part|PN).*)$/i);
  return lcsc || mpn ? { ...(mpn && { mpn: mpn.slice(0, 60) }), ...(/^C\d{1,12}$/.test(lcsc) && { lcsc }) } : undefined;
}

export function readKicad(text: string): RawBoard {
  const top = parseLists(text).find((x): x is Node => isList(x) && x[0] === 'kicad_pcb');
  if (!top) throw new Error(tr('This is not a KiCad board.'));
  const raw = emptyRaw();
  // Layers: number, name, kind, own name. The copper ones from the top: F, In1, In2…, B.
  const rank = (l: string) => (l === 'F.Cu' ? 0 : l === 'B.Cu' ? 1e3 : +(/\d+/.exec(l)?.[0] ?? 500));
  raw.layers = (one(top, 'layers') ?? []).filter(isList).map((l) => word(l)).filter(copper).sort((a, b) => rank(a) - rank(b));
  if (raw.layers.length < 2) raw.layers = ['F.Cu', 'B.Cu'];
  /** The copper layers a list like `"*.Cu" "F.Mask"` means. */
  const on = (n: Node | undefined) => raw.layers.filter((l) => n?.slice(1).some((x) => x === l || x === '*.Cu' || (x === 'F&B.Cu' && (l === 'F.Cu' || l === 'B.Cu'))));
  // Nets have numbers and names up to KiCad 9, only names from 10.
  const nets = new Map(all(top, 'net').map((n) => [word(n), word(n, 2)]));
  const netOf = (n: Node): string => { const q = one(n, 'net'); return !q ? word(one(n, 'net_name')) : q.length > 2 ? word(q, 2) : nets.size ? nets.get(word(q)) ?? word(one(n, 'net_name')) : word(q); };

  const setup = one(top, 'setup'), built = all(one(setup, 'stackup') ?? [], 'layer');
  if (built.length) {
    const cu = built.filter((l) => /copper/i.test(word(one(l, 'type')))), film = built.filter((l) => /^dielectric/i.test(word(l)) || /core|prepreg/i.test(word(one(l, 'type')))), er = film.map((l) => num(one(l, 'epsilon_r'))).find((v) => v > 1) ?? 4.5;
    // Between two copper layers there may be several sheets.
    const gaps: Sheet[] = [];
    for (let k = 1; k < cu.length; k++) {
      const l = film.filter((f) => built.indexOf(f) > built.indexOf(cu[k - 1]) && built.indexOf(f) < built.indexOf(cu[k])), h = l.reduce((a, f) => a + num(one(f, 'thickness')), 0), e = num(one(l[0], 'epsilon_r')) || er;
      if (h > 0) gaps.push({ h: +h.toFixed(4), er: e, mat: materialNamed(word(one(l[0], 'material')), e), kind: /prepreg/i.test(word(one(l[0], 'type'))) ? 'prepreg' : 'core' });
    }
    const color = word(one(built.find((l) => /solder mask/i.test(word(one(l, 'type')))), 'color')).toLowerCase(), finish = word(one(one(setup, 'stackup'), 'copper_finish'));
    if (cu.length > 1 && gaps.length === cu.length - 1) raw.stack = asStack({ cu: cu.map((l) => num(one(l, 'thickness')) || 0.035), gaps, mask: color, finish: /hasl|hal/i.test(finish) ? 'hasl' : /osp/i.test(finish) ? 'osp' : 'enig' }, cu.length);
  }
  for (const c of all(top, 'net_class')) raw.classes.push({ name: word(c), clear: num(one(c, 'clearance')), track: num(one(c, 'trace_width')), via: num(one(c, 'via_dia')), drill: num(one(c, 'via_drill')), nets: all(c, 'add_net').map((n) => word(n)) });

  let slots = 0, custom = 0, keepouts = 0, drawn = 0;
  for (const f of [...all(top, 'footprint'), ...all(top, 'module')]) {
    const at = one(f, 'at'), o = pt(at), rot = num(at, 3), back = word(one(f, 'layer')) === 'B.Cu', a = (rot * Math.PI) / 180;
    const put = (p: Pt): Pt => ({ x: o.x + p.x * Math.cos(a) + p.y * Math.sin(a), y: o.y - p.x * Math.sin(a) + p.y * Math.cos(a) });
    const text = (kind: string) => word(all(f, 'property').find((p) => word(p) === kind), 2) || word(all(f, 'fp_text').find((p) => word(p) === kind.toLowerCase()), 2);
    const part: RawPart = { ref: text('Reference'), value: text('Value'), lib: `${word(f)} ${word(one(f, 'descr'))}`, x: o.x, y: o.y, rot, back, pads: [] };
    const buy = buyOf(f);
    if (buy) part.buy = buy;
    if (one(f, 'attr')?.includes('dnp')) part.out = true;
    for (const p of all(f, 'pad')) {
      const type = word(p, 2), form = word(p, 3), layers = on(one(p, 'layers')), size = one(p, 'size'), place = one(p, 'at'), drill = one(p, 'drill'), oval = word(drill) === 'oval';
      const dia = oval ? [num(drill, 2), num(drill, 3) || num(drill, 2)] : [num(drill), num(drill)], hole = Math.min(...dia), pr = num(place, 3), t = (pr * Math.PI) / 180, c = put(pt(place));
      const shift = one(drill, 'offset'), dx = num(shift), dy = num(shift, 2);
      const w = num(size), h = num(size, 2) || num(size);
      if (type === 'np_thru_hole' || (type === 'thru_hole' && !layers.length)) {
        // A hole without copper: a hole or slot of the board.
        const half = Math.abs(dia[0] - dia[1]) / 2, [ux, uy] = dia[0] > dia[1] ? [Math.cos(t), -Math.sin(t)] : [Math.sin(t), Math.cos(t)];
        if (hole > 0) raw.holes.push({ r: hole / 2, pts: half > 0.02 ? [{ x: c.x - ux * half, y: c.y - uy * half }, { x: c.x + ux * half, y: c.y + uy * half }] : [c] });
        continue;
      }
      if (!layers.length || !(w > 0)) continue; // only paste or mask
      if (oval && dia[0] !== dia[1]) slots++;
      const role = word(one(p, 'pinfunction')), pad: RawPad = { num: word(p), ...(role && { role }), net: netOf(p), x: c.x + dx * Math.cos(t) + dy * Math.sin(t), y: c.y - dx * Math.sin(t) + dy * Math.cos(t), w, h, rot: pr, shape: form === 'circle' ? 'round' : form === 'oval' ? 'oval' : 'rect', back: !layers.includes('F.Cu'), ...(type === 'thru_hole' && hole > 0 && { drill: hole }) };
      if (form === 'custom') {
        pad.shape = word(one(one(p, 'options'), 'anchor')) === 'circle' ? 'round' : 'rect';
        const polys = all(one(p, 'primitives') ?? [], 'gr_poly').map((q) => points(one(q, 'pts'))).filter((q) => q.length > 2);
        if (polys.length) {
          custom++;
          const xs = polys.flat().map((q) => q.x), ys = polys.flat().map((q) => q.y), box = [Math.min(...xs, -w / 2), Math.min(...ys, -h / 2), Math.max(...xs, w / 2), Math.max(...ys, h / 2)], area = (q: Pt[]) => Math.abs(q.reduce((s, u, i) => s + u.x * q[(i + 1) % q.length].y - q[(i + 1) % q.length].x * u.y, 0) / 2);
          const [bw, bh] = [box[2] - box[0], box[3] - box[1]], turn = (x: number, y: number): Pt => ({ x: c.x + x * Math.cos(t) + y * Math.sin(t), y: c.y - x * Math.sin(t) + y * Math.cos(t) });
          if (polys.reduce((s, q) => s + area(q), 0) > bw * bh * 0.7) {
            // Nearly a rectangle.
            const m = turn((box[0] + box[2]) / 2, (box[1] + box[3]) / 2);
            Object.assign(pad, { x: m.x, y: m.y, w: bw, h: bh, shape: 'rect' });
          } else {
            pad.join = 'solid';
            for (const q of polys) for (const layer of layers.slice(0, pad.drill ? 9 : 1)) raw.zones.push({ layer, net: pad.net, top: 1e6, pts: q.map((u) => turn(u.x, u.y)) });
          }
        }
      }
      part.pads.push(pad);
    }
    // The body, from the drawing of the assembly layer, else from the courtyard.
    const reach = (layer: string) => f.filter((x): x is Node => isList(x) && /^fp_(line|rect|circle|arc|poly)$/.test(word(x, 0)) && word(one(x, 'layer')) === layer).flatMap(lineOf);
    const fab = reach(back ? 'B.Fab' : 'F.Fab'), yard = fab.length > 2 ? [] : reach(back ? 'B.CrtYd' : 'F.CrtYd'), q = fab.length > 2 ? fab : yard, room = fab.length > 2 ? 0 : 0.25;
    if (q.length > 2) {
      const xs = q.map((p) => p.x), ys = q.map((p) => p.y), x0 = Math.min(...xs) + room, x1 = Math.max(...xs) - room, y0 = Math.min(...ys) + room, y1 = Math.max(...ys) - room, m = put({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 });
      part.body = { ...m, w: x1 - x0, h: y1 - y0 };
    }
    if (part.pads.length) raw.parts.push(part);
    for (const x of f) if (isList(x) && /^fp_/.test(word(x, 0)) && word(one(x, 'layer')) === 'Edge.Cuts') raw.edge.push(lineOf(x).map(put));
    for (const z of all(f, 'zone')) zone(z);
  }

  function spanOf(l: Node | undefined): { span?: [string, string] } {
    const i = raw.layers.indexOf(word(l)), j = raw.layers.indexOf(word(l, 2));
    return i < 0 || j < 0 || Math.abs(i - j) === raw.layers.length - 1 ? {} : { span: [raw.layers[Math.min(i, j)], raw.layers[Math.max(i, j)]] };
  }
  function zone(z: Node) {
    if (one(z, 'keepout')) return void keepouts++;
    if (one(one(z, 'attr'), 'teardrop')) return; // rounds off where a track meets a pad
    const layers = on(one(z, 'layers') ?? one(z, 'layer'));
    for (const p of all(z, 'polygon')) for (const layer of layers) raw.zones.push({ layer, net: netOf(z), top: num(one(z, 'priority')), pts: points(one(p, 'pts')) });
  }
  for (const n of top) {
    if (!isList(n)) continue;
    const kind = word(n, 0), layer = word(one(n, 'layer'));
    if (kind === 'segment') raw.tracks.push({ layer, w: num(one(n, 'width')), a: pt(one(n, 'start')), b: pt(one(n, 'end')) });
    else if (kind === 'arc') { const p = arc3(pt(one(n, 'start')), pt(one(n, 'mid')), pt(one(n, 'end'))); for (let k = 1; k < p.length; k++) raw.tracks.push({ layer, w: num(one(n, 'width')), a: p[k - 1], b: p[k] }); }
    else if (kind === 'via') raw.vias.push({ ...pt(one(n, 'at')), d: num(one(n, 'size')), h: num(one(n, 'drill')) || num(one(n, 'size')) / 2, net: netOf(n), ...spanOf(one(n, 'layers')) });
    else if (kind === 'zone') zone(n);
    else if (/^gr_(line|arc|circle|rect|poly|curve)$/.test(kind)) {
      if (layer === 'Edge.Cuts') raw.edge.push(lineOf(n));
      else if (copper(layer) && kind === 'gr_poly') raw.zones.push({ layer, net: netOf(n), top: 1e6, pts: points(one(n, 'pts')) });
      else if (copper(layer)) { const p = lineOf(n), w = num(one(one(n, 'stroke'), 'width')) || num(one(n, 'width')); for (let k = 1; k < p.length && w > 0; k++) raw.tracks.push({ layer, w, a: p[k - 1], b: p[k] }); }
      else if (/SilkS$/.test(layer)) drawn++;
    } else if (kind === 'gr_text' && (copper(layer) || /SilkS$/.test(layer))) {
      const at = one(n, 'at'), fx = one(n, 'effects'), font = one(fx, 'font'), just = one(fx, 'justify') ?? [];
      if (one(n, 'hide') || n.includes('hide')) continue;
      const size = num(one(font, 'size')) || 1;
      raw.texts.push({ ...pt(at), rot: num(at, 3), text: word(n), size, w: num(one(font, 'thickness')) || size * 0.15, layer: layer === 'F.SilkS' ? 'FS' : layer === 'B.SilkS' ? 'BS' : layer, ...(just.includes('left') ? { align: 'l' as const } : just.includes('right') ? { align: 'r' as const } : {}) });
    }
  }
  if (slots) raw.notes.push(tr`${slots} plated slots became round holes.`);
  if (custom) raw.notes.push(tr`${custom} pads of a free shape became rectangles or copper areas.`);
  if (keepouts) raw.notes.push(tr`${keepouts} keep-out areas were left out.`);
  if (drawn) raw.notes.push(tr`${drawn} lines drawn on the print were left out.`);
  return raw;
}
