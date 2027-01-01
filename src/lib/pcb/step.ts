// The board with its parts as a STEP file (ISO 10303-21, AP214) for mechanical CAD: real solids with flat, round and conical faces,
// not triangles. An assembly: the board, the copper when asked for, and every part under its own name; parts that look the same
// share one shape. The parts are the solids of the 3D view (parts/types.ts `Solid`).
import ClipperLib from 'clipper-lib';
import { stackLift, type Circuit, type PartInst, type Pt } from '../circuit';
import { nameOf } from '../parts/names';
import { PART } from '../parts';
import type { Solid, Vec, View } from '../parts/types';
import { copperOf, itemsOf } from './copper';
import { edgeOf } from './edge';
import { footprintOf, offBoard, solidsOf } from './footprints';
import { outline } from './geom';
import { maskOfStack, thickness } from './stack';
import { BIT } from './types';

const MM = 2.54;
type V3 = [number, number, number];
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const neg = (a: V3): V3 => [-a[0], -a[1], -a[2]];
/** A right-handed frame to build a solid in: `w` is the way it is raised or turned about. */
type Frame = { o: V3; u: V3; v: V3; w: V3 };
const UP: Frame = { o: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], w: [0, 0, 1] };
type Loop = V3[] | { c: [number, number]; r: number } | [number, number][];

/** Numbered entities of the file; equal points and directions are written once. */
class Step {
  lines: string[] = [];
  private known = new Map<string, number>();
  add(text: string) { this.lines.push(text); return this.lines.length; }
  once(text: string) { let n = this.known.get(text); if (!n) this.known.set(text, (n = this.add(text))); return n; }
  num(x: number) { const s = (Math.round(x * 1e6) / 1e6 || 0).toString(); return /[.e]/.test(s) ? s.replace('e', 'E') : `${s}.`; }
  point = (p: V3) => this.once(`CARTESIAN_POINT('',(${p.map((x) => this.num(x)).join(',')}))`);
  dir = (d: V3) => this.once(`DIRECTION('',(${unit(d).map((x) => this.num(x)).join(',')}))`);
  axes = (o: V3, w: V3, u: V3) => this.once(`AXIS2_PLACEMENT_3D('',#${this.point(o)},#${this.dir(w)},#${this.dir(u)})`);
}

/** Builds one solid: its corners, edges and faces belong to it alone. */
class Brep {
  private faces: number[] = [];
  private corners = new Map<string, number>();
  constructor(private s: Step, private f: Frame) {}
  at = (u: number, v: number, w: number): V3 => add(add(add(this.f.o, this.f.u, u), this.f.v, v), this.f.w, w);
  corner(p: V3) { const k = p.map((x) => x.toFixed(6)).join(), n = this.corners.get(k); if (n) return n; const m = this.s.add(`VERTEX_POINT('',#${this.s.point(p)})`); this.corners.set(k, m); return m; }
  line(a: V3, b: V3) {
    const d = add(b, a, -1), v = this.s.add(`VECTOR('',#${this.s.dir(d)},1.)`), l = this.s.add(`LINE('',#${this.s.point(a)},#${v})`);
    return this.s.add(`EDGE_CURVE('',#${this.corner(a)},#${this.corner(b)},#${l},.T.)`);
  }
  /** The two halves of a circle about `w`, counterclockwise: from angle 0 to 180° and on to 360°. */
  ring(c: [number, number], r: number, w: number): [number, number] {
    const o = this.at(c[0], c[1], w), k = this.s.add(`CIRCLE('',#${this.s.axes(o, this.f.w, this.f.u)},${this.s.num(r)})`), a = this.corner(add(o, this.f.u, r)), b = this.corner(add(o, this.f.u, -r));
    return [this.s.add(`EDGE_CURVE('',#${a},#${b},#${k},.T.)`), this.s.add(`EDGE_CURVE('',#${b},#${a},#${k},.T.)`)];
  }
  /** A face: its surface and the edges round it, negative ones run backwards; the first list is the outside. */
  face(surface: string, loops: number[][], same = true) {
    const sf = this.s.add(surface), bounds = loops.map((l, k) => this.s.add(`${k ? 'FACE_BOUND' : 'FACE_OUTER_BOUND'}('',#${this.s.add(`EDGE_LOOP('',(${l.map((e) => `#${this.s.add(`ORIENTED_EDGE('',*,*,#${Math.abs(e)},.${e > 0 ? 'T' : 'F'}.)`)}`).join(',')}))`)},.T.)`));
    this.faces.push(this.s.add(`ADVANCED_FACE('',(${bounds.map((b) => `#${b}`).join(',')}),#${sf},.${same ? 'T' : 'F'}.)`));
  }
  plane = (o: V3, n: V3, u: V3) => `PLANE('',#${this.s.axes(o, n, u)})`;
  done() { return this.s.add(`MANIFOLD_SOLID_BREP('',#${this.s.add(`CLOSED_SHELL('',(${this.faces.map((x) => `#${x}`).join(',')}))`)})`); }

  /** Raises an outline with holes from `z0` to `z1`. */
  raise(loops: Loop[], z0: number, z1: number) {
    const { w, u } = this.f, low: number[][] = [], high: number[][] = [];
    loops.forEach((l, k) => {
      if (!Array.isArray(l)) {
        const a = this.ring(l.c, l.r, z0), b = this.ring(l.c, l.r, z1), o = this.at(...l.c, z0), up = [1, -1].map((g) => this.line(add(o, u, g * l.r), add(this.at(...l.c, z1), u, g * l.r))), out = !k;
        for (const h of [0, 1]) this.face(`CYLINDRICAL_SURFACE('',#${this.s.axes(o, w, u)},${this.s.num(l.r)})`, [out ? [a[h], up[1 - h], -b[h], -up[h]] : [-a[h], up[h], b[h], -up[1 - h]]], out);
        low.push(out ? [-a[1], -a[0]] : [a[0], a[1]]), high.push(out ? [b[0], b[1]] : [-b[1], -b[0]]);
        return;
      }
      // Corners that fall together are one; the outside runs counterclockwise, holes the other way.
      let pts = (l as [number, number][]).filter((p, i, q) => Math.hypot(p[0] - q[(i + 1) % q.length][0], p[1] - q[(i + 1) % q.length][1]) > 2e-4);
      if (pts.length < 3) return;
      const turn = pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
      if (turn > 0 === !!k) pts = pts.reverse();
      const a = pts.map((p) => this.at(p[0], p[1], z0)), b = pts.map((p) => this.at(p[0], p[1], z1)), n = pts.length, up = a.map((p, i) => this.line(p, b[i])), lo = a.map((p, i) => this.line(p, a[(i + 1) % n])), hi = b.map((p, i) => this.line(p, b[(i + 1) % n]));
      for (let i = 0; i < n; i++) { const d = unit(add(a[(i + 1) % n], a[i], -1)); this.face(this.plane(a[i], cross(d, w), d), [[lo[i], up[(i + 1) % n], -hi[i], -up[i]]]); }
      low.push([...lo].reverse().map((e) => -e)), high.push(hi);
    });
    if (!low.length) return 0;
    this.face(this.plane(this.at(0, 0, z0), neg(w), u), low), this.face(this.plane(this.at(0, 0, z1), w, u), high);
    return this.done();
  }

  /** Turns an outline ([radius, height] points from end to end) about `w`. */
  turn(profile: [number, number][]) {
    let pts = profile.map(([r, z]): [number, number] => [r < 1e-4 ? 0 : r, z]).filter((p, i, l) => !i || Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) > 1e-4);
    // Closed to the axis at both ends, and running so that the solid is on its left.
    if (pts[0][0]) pts.unshift([0, pts[0][1]]);
    if (pts[pts.length - 1][0]) pts.push([0, pts[pts.length - 1][1]]);
    const turn = pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
    if (turn < 0) pts = pts.reverse();
    if (pts.length < 3 || Math.abs(turn) < 1e-7) return 0;
    const { w, u } = this.f, rings = pts.map(([r, z]) => (r ? this.ring([0, 0], r, z) : null)), spot = (k: number, a: number) => add(this.at(0, 0, pts[k][1]), u, a ? -pts[k][0] : pts[k][0]);
    for (let k = 0; k + 1 < pts.length; k++) {
      const [[r0, z0], [r1, z1]] = [pts[k], pts[k + 1]];
      if (!r0 && !r1) continue;
      if (Math.abs(z1 - z0) < 1e-6) {
        const up = r1 < r0, [big, small] = r0 > r1 ? [rings[k]!, rings[k + 1]] : [rings[k + 1]!, rings[k]], go = (e: [number, number], ccw: boolean) => (ccw ? [e[0], e[1]] : [-e[1], -e[0]]);
        this.face(this.plane(this.at(0, 0, z0), up ? w : neg(w), u), [go(big, up), ...(small ? [go(small, !up)] : [])]);
        continue;
      }
      const side = [0, 1].map((a) => this.line(spot(k, a), spot(k + 1, a))), out = z1 > z0;
      const surface = Math.abs(r1 - r0) < 1e-6 ? `CYLINDRICAL_SURFACE('',#${this.s.axes(this.at(0, 0, z0), w, u)},${this.s.num(r0)})`
        : (() => { const [r, z, grow] = r0 > r1 ? [r0, z0, z0 - z1] : [r1, z1, z1 - z0]; return `CONICAL_SURFACE('',#${this.s.axes(this.at(0, 0, z), grow > 0 ? w : neg(w), u)},${this.s.num(r)},${this.s.num(Math.atan(Math.abs((r1 - r0) / (z1 - z0))))})`; })();
      for (const h of [0, 1]) this.face(surface, [[...(rings[k] ? [rings[k]![h]] : []), side[1 - h], ...(rings[k + 1] ? [-rings[k + 1]![h]] : []), -side[h]]], out);
    }
    return this.done();
  }
}

/** A point of a part (pitches, y down) in millimeters, y up. */
const pos = (p: Vec): V3 => [p[0] * MM, -p[1] * MM, p[2] * MM];
/** One solid of a part; 0 for what is no body. */
function solid(s: Step, q: Solid): number[] {
  if ('halo' in q || 'decal' in q || (q.opacity !== undefined && q.opacity < 0.05)) return [];
  if ('prism' in q) return [new Brep(s, UP).raise([q.prism.map(([x, y]): [number, number] => [x * MM, -y * MM])], q.z[0] * MM, q.z[1] * MM)];
  if ('lead' in q) {
    const r = (q.r ?? 0.1) * MM, pts = q.lead.map(pos).filter((p, i, l) => !i || Math.hypot(...add(p, l[i - 1], -1)) > 1e-3);
    return pts.slice(1).map((b, i) => {
      // Straight pieces, each a little longer at the bends so that they meet.
      const a = pts[i], w = unit(add(b, a, -1)), u = unit(cross(Math.abs(w[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], w)), len = Math.hypot(...add(b, a, -1));
      return new Brep(s, { o: a, u, v: cross(w, u), w }).raise([{ c: [0, 0], r }], i ? -r * 0.4 : 0, len + (i + 2 < pts.length ? r * 0.4 : 0));
    });
  }
  const o = pos(q.at);
  if ('box' in q) {
    const [w, d, h] = q.box.map((x) => (x * MM) / 2), r = Math.min(q.round ? q.round * MM : 0, w, d), arc = (x: number, y: number, from: number) => Array.from({ length: 5 }, (_, k): [number, number] => { const a = ((from + k * 22.5) * Math.PI) / 180; return [x + r * Math.cos(a), y + r * Math.sin(a)]; });
    const pts: [number, number][] = r > 0.35 ? [...arc(w - r, d - r, 0), ...arc(r - w, d - r, 90), ...arc(r - w, r - d, 180), ...arc(w - r, r - d, 270)] : [[w, d], [-w, d], [-w, -d], [w, -d]];
    return h > 1e-4 && w > 1e-4 && d > 1e-4 ? [new Brep(s, { ...UP, o }).raise([pts], -h, h)] : [];
  }
  // Along x or y: the axis of turning; positions along y count down the board, that is backwards here.
  const axis = 'axis' in q ? q.axis : 'z', f: Frame = axis === 'x' ? { o, w: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1] } : axis === 'y' ? { o, w: [0, -1, 0], u: [1, 0, 0], v: cross([0, -1, 0], [1, 0, 0]) } : { ...UP, o };
  if ('cyl' in q) return [new Brep(s, f).raise([{ c: [0, 0], r: q.cyl[0] * MM }], (-q.cyl[1] * MM) / 2, (q.cyl[1] * MM) / 2)];
  if ('ball' in q) return [new Brep(s, f).turn(Array.from({ length: 13 }, (_, k): [number, number] => { const a = (k * Math.PI) / 12; return [q.ball * MM * Math.sin(a), -q.ball * MM * Math.cos(a)]; }))];
  return [new Brep(s, f).turn(q.lathe.map(([r, z]): [number, number] => [r * MM, z * MM]))];
}

const S = 1e5, path = (l: Pt[]) => l.map((p) => ({ X: Math.round(p.x * S), Y: Math.round(p.y * S) }));
/** Outlines less others: each piece with its holes. */
function less(a: Pt[][], b: Pt[][]): Pt[][][] {
  const c = new ClipperLib.Clipper(), tree = new ClipperLib.PolyTree(), nz = ClipperLib.PolyFillType.pftNonZero, wind = (l: Pt[]) => { const p = path(l); return p.reduce((n, a, k) => { const q = p[(k + 1) % p.length]; return n + a.X * q.Y - q.X * a.Y; }, 0) > 0 ? p : p.reverse(); };
  c.AddPaths(a.map(wind), ClipperLib.PolyType.ptSubject, true), c.AddPaths(b.map(wind), ClipperLib.PolyType.ptClip, true);
  c.Execute(ClipperLib.ClipType.ctDifference, tree, nz, nz);
  return ClipperLib.JS.PolyTreeToExPolygons(tree).map((e: { outer: { X: number; Y: number }[]; holes: { X: number; Y: number }[][] }) => [e.outer, ...e.holes].map((l) => l.map((p) => ({ x: p.X / S, y: p.Y / S }))));
}
const flat = (l: readonly Pt[]) => l.map((p): [number, number] => [p.x * MM, -p.y * MM]);

export type StepOptions = { parts?: boolean; copper?: boolean; title?: string; date?: string };
export function boardStep(c: Circuit, o: StepOptions = {}): string {
  const s = new Step(), b = c.pcb!, thick = thickness(b), edge = edgeOf(b), items = itemsOf(c), name = o.title ?? 'board';
  // Letters beyond ASCII as the standard writes them.
  const text = (t: string) => t.replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/[^\x20-\x7e]+/g, (q) => `\\X2\\${[...Array(q.length)].map((_, k) => q.charCodeAt(k).toString(16).toUpperCase().padStart(4, '0')).join('')}\\X0\\`);
  const title = text(name);
  const context = s.add("APPLICATION_CONTEXT('automotive design')");
  s.add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#${context})`);
  const pc = s.add(`PRODUCT_CONTEXT('',#${context},'mechanical')`), dc = s.add(`PRODUCT_DEFINITION_CONTEXT('part definition',#${context},'design')`);
  const mm = s.add('(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))'), rad = s.add('(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))'), sr = s.add('(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())');
  const close = s.add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-04),#${mm},'distance_accuracy_value','')`);
  const world = s.add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${close}))GLOBAL_UNIT_ASSIGNED_CONTEXT((#${mm},#${rad},#${sr}))REPRESENTATION_CONTEXT('','3D'))`);
  const origin = s.axes(UP.o, UP.w, UP.u), styled: number[] = [], looks = new Map<string, number>();
  const look = (color: string) => {
    let n = looks.get(color);
    if (n) return n;
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})/i.exec(color)?.[1] ?? '888888', full = hex.length === 3 ? [...hex].map((x) => x + x).join('') : hex, rgb = [0, 2, 4].map((k) => s.num(parseInt(full.slice(k, k + 2), 16) / 255));
    const area = s.add(`FILL_AREA_STYLE_COLOUR('',#${s.add(`COLOUR_RGB('',${rgb.join(',')})`)})`), side = s.add(`SURFACE_SIDE_STYLE('',(#${s.add(`SURFACE_STYLE_FILL_AREA(#${s.add(`FILL_AREA_STYLE('',(#${area}))`)})`)}))`);
    n = s.add(`PRESENTATION_STYLE_ASSIGNMENT((#${s.add(`SURFACE_STYLE_USAGE(.BOTH.,#${side})`)}))`);
    looks.set(color, n);
    return n;
  };
  const product = (name: string, solids: { id: number; color: string }[]) => {
    const p = s.add(`PRODUCT('${text(name)}','${text(name)}','',(#${pc}))`);
    s.add(`PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#${p}))`);
    const def = s.add(`PRODUCT_DEFINITION('design','',#${s.add(`PRODUCT_DEFINITION_FORMATION('','',#${p})`)},#${dc})`), shape = s.add(`PRODUCT_DEFINITION_SHAPE('','',#${def})`);
    for (const q of solids) styled.push(s.add(`STYLED_ITEM('color',(#${look(q.color)}),#${q.id})`));
    const items = [`#${origin}`, ...solids.map((q) => `#${q.id}`)].join(',');
    return { def, shape, items };
  };
  type Made = ReturnType<typeof product> & { rep: number };
  const single = (name: string, solids: { id: number; color: string }[]): Made => {
    const p = product(name, solids), rep = s.add(`ADVANCED_BREP_SHAPE_REPRESENTATION('${text(name)}',(${p.items}),#${world})`);
    s.add(`SHAPE_DEFINITION_REPRESENTATION(#${p.shape},#${rep})`);
    return { ...p, rep };
  };
  // The assembly's representation lists the places of all its parts: they are made before it.
  const places: { made: Made; name: string; at: number }[] = [];
  const put = (made: Made, name: string, at = origin) => places.push({ made, name, at });

  // The board: round holes stay round, those that meet another opening or the edge are cut out as they are.
  const holes = items.filter((i) => i.hole).map((i) => ({ c: i.c, r: i.hole! / 2, pts: i.slot })).filter((h, k, l) => l.findIndex((q) => Math.hypot(q.c.x - h.c.x, q.c.y - h.c.y) < 1e-4) === k);
  const free = (h: { c: Pt; r: number }) => edge.has(h.c) && [edge.ring, ...edge.cuts].every((l) => l.every((p, k) => { const q = l[(k + 1) % l.length], dx = q.x - p.x, dy = q.y - p.y, t = Math.max(0, Math.min(1, ((h.c.x - p.x) * dx + (h.c.y - p.y) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p.x + t * dx - h.c.x, p.y + t * dy - h.c.y) > h.r + 0.02; })) && !holes.some((q) => q !== h && Math.hypot(q.c.x - h.c.x, q.c.y - h.c.y) < q.r + h.r + 0.02);
  const round = holes.filter((h) => !h.pts && free(h)), rough = holes.filter((h) => !round.includes(h));
  const slabs = less([edge.ring], [...edge.cuts, ...rough.map((h) => outline({ pts: h.pts ?? [h.c], r: h.r }, 0, 32))]);
  const within = (p: Pt, l: Pt[]) => l.reduce((n, a, k) => { const q = l[(k + 1) % l.length]; return a.y > p.y !== q.y > p.y && p.x < ((q.x - a.x) * (p.y - a.y)) / (q.y - a.y) + a.x ? !n : n; }, false);
  put(single('PCB', slabs.map(([ring, ...inner]) => ({ id: new Brep(s, UP).raise([flat(ring), ...inner.map(flat), ...round.filter((h) => within(h.c, ring)).map((h) => ({ c: [h.c.x * MM, -h.c.y * MM] as [number, number], r: h.r * MM }))], -thick, 0), color: maskOfStack(b).pour })).filter((q) => q.id)), 'PCB');

  if (o.copper) for (const side of ['F', 'B'] as const) {
    if (side === 'F' && b.layers === 1) continue;
    const h = 0.035, z = side === 'F' ? 0 : -thick - h, shapes: number[] = [];
    // Pads, tracks and areas put together; the holes cut out.
    const cu = copperOf(c), on = cu.items.filter((i) => i.mask & BIT[side]), fills = cu.areas.filter((a) => a.layer === BIT[side]);
    const cut = [...holes.map((q) => outline({ pts: q.pts ?? [q.c], r: q.r }, 0, 24)), ...edge.cuts];
    for (const [ring, ...inner] of less(on.map((i) => outline(i, 0, 16)), cut)) shapes.push(new Brep(s, UP).raise([flat(ring), ...inner.map(flat)], z, z + h));
    // Areas are set back a little where they meet the rest, so that no two solids share a corner.
    for (const a of fills) for (const [ring, ...inner] of less([a.fill.outer], [...a.fill.holes, ...on.filter((i) => a.fill.outer.length && i.x1 > Math.min(...a.fill.outer.map((p) => p.x)) && i.x0 < Math.max(...a.fill.outer.map((p) => p.x))).map((i) => outline(i, 0, 16)), ...cut])) shapes.push(new Brep(s, UP).raise([flat(ring), ...inner.map(flat)], z, z + h));
    if (shapes.some((x) => x)) put(single(side === 'F' ? 'Copper top' : 'Copper bottom', shapes.filter((x) => x).map((id) => ({ id, color: '#c98a4b' }))), side === 'F' ? 'Copper top' : 'Copper bottom');
  }

  if (o.parts !== false) {
    const made = new Map<string, Made | null>(), still: View = { i: [], v: {}, failed: false };
    for (const inst of c.parts) {
      if (offBoard(inst.type) || !PART[inst.type]) continue;
      // Legs come out a millimeter under the board.
      const pins = footprintOf(inst).pads.filter((p) => p.drill && p.drill * MM < 2.5).map((p): Solid => ({ cyl: [p.drill! * 0.36, (thick + 1) / MM], at: [p.x, p.y, -(thick + 1) / MM / 2], color: '#c9ccd0' }));
      const shape = [...solidsOf(inst, still), ...pins], key = JSON.stringify(shape);
      if (!made.has(key)) { const l = shape.flatMap((q) => solid(s, q).filter((id) => id).map((id) => ({ id, color: 'color' in q ? q.color : '#888888' }))); made.set(key, l.length ? single(`${nameOf(PART[inst.type])}${inst.fp ? ` ${inst.fp}` : ''}`, l) : null); }
      const m = made.get(key);
      if (m) put(m, inst.id, placed(s, inst, thick, stackLift(c, inst)));
    }
  }

  const root = product(name, []), rep = s.add(`SHAPE_REPRESENTATION('${title}',(#${origin},${[...new Set(places.map((p) => p.at))].filter((a) => a !== origin).map((a) => `#${a}`).join(',')}${places.some((p) => p.at !== origin) ? '' : `#${origin}`}),#${world})`.replace(/,(?=\))/, ''));
  s.add(`SHAPE_DEFINITION_REPRESENTATION(#${root.shape},#${rep})`);
  places.forEach((p, k) => {
    const use = s.add(`NEXT_ASSEMBLY_USAGE_OCCURRENCE('${k + 1}','${text(p.name)}','',#${root.def},#${p.made.def},$)`), shape = s.add(`PRODUCT_DEFINITION_SHAPE('Placement','Placement of an item',#${use})`);
    const move = s.add(`ITEM_DEFINED_TRANSFORMATION('','',#${origin},#${p.at})`), rel = s.add(`(REPRESENTATION_RELATIONSHIP('','',#${p.made.rep},#${rep})REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#${move})SHAPE_REPRESENTATION_RELATIONSHIP())`);
    s.add(`CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(#${rel},#${shape})`);
  });
  s.add(`MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(${styled.map((n) => `#${n}`).join(',')}),#${world})`);
  const when = o.date ?? new Date().toISOString().slice(0, 19);
  return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('A circuit board with its parts'),'2;1');\nFILE_NAME('${title}.step','${when}',(''),(''),'PCB simulator','PCB simulator','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n${s.lines.map((l, k) => `#${k + 1}=${l};`).join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`;
}
/** Where a part lies: turned by quarter turns, on the bottom turned over about its up-and-down axis first. */
function placed(s: Step, p: PartInst, thick: number, lift: { dy: number; dz: number }) {
  const a = (-p.rot * Math.PI) / 2, turn = (x: number, y: number): V3 => [Math.round(x * Math.cos(a) - y * Math.sin(a)), Math.round(x * Math.sin(a) + y * Math.cos(a)), 0];
  return s.axes([p.x * MM, -(p.y + lift.dy) * MM, p.side ? -thick : lift.dz * MM], p.side ? [0, 0, -1] : [0, 0, 1], turn(p.side ? -1 : 1, 0));
}
