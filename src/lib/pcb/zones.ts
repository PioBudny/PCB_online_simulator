// Fills a copper area: its outline inside the board, minus a gap around everything of another net, with thermal spokes to
// the pads of its own net, and without slivers thinner than the least track (Clipper does the polygon work).
import ClipperLib from 'clipper-lib';
import type { Pt } from '../circuit';
import type { Edge } from './edge';
import { outline, type Shape } from './geom';

const S = 1e5; // Clipper works on whole numbers
type Path = { X: number; Y: number }[];
const to = (pts: readonly Pt[]): Path => pts.map((p) => ({ X: Math.round(p.x * S), Y: Math.round(p.y * S) }));
const from = (p: Path): Pt[] => p.map((q) => ({ x: Math.round((q.X / S) * 1e4) / 1e4, y: Math.round((q.Y / S) * 1e4) / 1e4 }));
const area = (p: readonly Pt[]) => p.reduce((s, a, i) => s + a.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * a.y, 0) / 2;

/** One island of a filled area. */
export type Fill = { outer: Pt[]; holes: Pt[][] };

function clip(subject: Path[], cut: Path[], op: number): Path[] {
  const c = new ClipperLib.Clipper(), out: Path[] = [], nz = ClipperLib.PolyFillType.pftNonZero;
  c.AddPaths(subject, ClipperLib.PolyType.ptSubject, true);
  if (cut.length) c.AddPaths(cut, ClipperLib.PolyType.ptClip, true);
  c.Execute(op, out, nz, nz);
  return out;
}
function grow(paths: Path[], by: number): Path[] {
  const o = new ClipperLib.ClipperOffset(2, 0.002 * S), out: Path[] = [];
  o.AddPaths(paths, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  o.Execute(out, by * S);
  return out;
}
/** Polygons all turning the same way, so overlapping ones add up. */
const wound = (pts: Pt[]) => to(area(pts) < 0 ? [...pts].reverse() : pts);

/** The gap that makes round ends drawn with 20 straight pieces keep the whole gap in the middle of each. */
const round = (r: number, gap: number) => (r + gap) / Math.cos(Math.PI / 20) - r;

export function fillZone(o: {
  zone: Pt[]; board: Edge; edge: number;
  /** Copper of other nets, with the gap to keep; pads of the zone's own net (they get spokes). */
  foreign: Iterable<{ shape: Shape; gap: number }>; own: Iterable<Shape>;
  /** Already filled areas that go first, with the gap to keep. */
  before: { fill: Fill; gap: number }[];
  thermal: number; spoke: number; least: number;
}): Fill[] {
  const e = o.edge, D = ClipperLib.ClipType.ctDifference;
  const { w, h } = o.board.b, plain = o.board.plain;
  // The board without a rim along its edge and round its openings.
  const frame = plain ? [to([{ x: e, y: e }, { x: w - e, y: e }, { x: w - e, y: h - e }, { x: e, y: h - e }])]
    : clip(grow([wound(o.board.ring)], -e), o.board.cuts.flatMap((c) => grow([wound(c)], Math.max(e, 1e-3))), D);
  let area = clip([wound(o.zone)], frame, ClipperLib.ClipType.ctIntersection);
  const far: Path[] = [], spokes: Path[] = [];
  for (const { shape, gap } of o.foreign) far.push(wound(outline(shape, round(shape.r, gap), 20)));
  for (const b of o.before) far.push(...grow([wound(b.fill.outer), ...b.fill.holes.map((h) => wound(h).reverse())], b.gap));
  const cut = [...far];
  for (const pad of o.own) {
    cut.push(wound(outline(pad, o.thermal, 20)));
    const xs = pad.pts.map((p) => p.x), ys = pad.pts.map((p) => p.y), k = o.spoke / 2;
    const [cx, cy] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    const [rx, ry] = [(Math.max(...xs) - Math.min(...xs)) / 2 + pad.r + o.thermal * 1.6, (Math.max(...ys) - Math.min(...ys)) / 2 + pad.r + o.thermal * 1.6];
    for (const [w, h] of [[rx, k], [k, ry]]) spokes.push(to([{ x: cx - w, y: cy - h }, { x: cx + w, y: cy - h }, { x: cx + w, y: cy + h }, { x: cx - w, y: cy + h }]));
  }
  area = clip(area, cut, D);
  if (spokes.length) {
    // Spokes stay inside the area's outline and off other nets.
    const legs = clip(clip(spokes, [wound(o.zone)], ClipperLib.ClipType.ctIntersection), far, D);
    area = clip([...area, ...clip(legs, frame, ClipperLib.ClipType.ctIntersection)], [], ClipperLib.ClipType.ctUnion);
  }
  // Nothing thinner than the least track: shrink and grow back.
  area = clip(grow(grow(area, -o.least / 2), o.least / 2), frame, ClipperLib.ClipType.ctIntersection);
  const tree = new ClipperLib.PolyTree(), c = new ClipperLib.Clipper(), nz = ClipperLib.PolyFillType.pftNonZero;
  c.AddPaths(ClipperLib.Clipper.CleanPolygons(area, 0.001 * S).filter((p) => p.length > 2), ClipperLib.PolyType.ptSubject, true);
  c.Execute(ClipperLib.ClipType.ctUnion, tree, nz, nz);
  return ClipperLib.JS.PolyTreeToExPolygons(tree).map((x) => ({ outer: from(x.outer), holes: x.holes.map(from) }));
}

export const fillPath = (f: Fill) => [f.outer, ...f.holes].map((r) => `M${r.map((p) => `${p.x} ${p.y}`).join('L')}Z`).join('');
