// The board as it looks when it is made, painted for the 3D view: green mask over the copper, gold pads, white print.
// `colors`: overlay colors of the nets (their nodes), painted over the copper.
import type { Circuit } from '../circuit';
import { copperOf } from './copper';
import { cutRing, edgeOf } from './edge';
import { offBoard } from './footprints';
import { outline } from './geom';
import { PRINT, printOf } from './silk';
import { textLines } from './strokes';
import { finishOf, maskOfStack } from './stack';
import { BIT, layersOf, mm } from './types';

const HOLE = '#141a18';

/** Paints one side ('F': seen from above; 'B': the bottom, in the same coordinates, its texts mirrored). */
export function paintBoard(g: CanvasRenderingContext2D, c: Circuit, side: 'F' | 'B', px: number, colors?: Map<string, string>) {
  const b = c.pcb!, cu = copperOf(c), bit = BIT[side], has = layersOf(b).includes(side), look = maskOfStack(b), GOLD = finishOf(b).color, COVERED = look.over;
  const color = (ref: string, usual: string) => { const n = cu.node.get(ref); return (n && colors?.get(n)) ?? usual; };
  g.setTransform(px, 0, 0, px, 0, 0);
  g.fillStyle = look.color;
  g.clearRect(0, 0, b.w, b.h);
  // Nothing outside the outline and in the openings: the 3D board has its shape from the same lines.
  const rim = edgeOf(b), run = (l: { x: number; y: number }[]) => l.forEach((p, k) => (k ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
  g.save();
  if (!rim.plain) { g.beginPath(); for (const l of [rim.ring, ...(b.cuts ?? []).map(cutRing)]) run(l), g.closePath(); g.clip('evenodd'); }
  g.fillRect(0, 0, b.w, b.h);
  g.lineCap = g.lineJoin = 'round';
  if (has) {
    for (const a of cu.areas) if (a.layer & bit) {
      g.beginPath();
      for (const ring of [a.fill.outer, ...a.fill.holes]) ring.forEach((p, k) => (k ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))), g.closePath();
      g.fillStyle = colors?.get(a.node) ?? look.pour;
      g.globalAlpha = colors?.has(a.node) ? 0.55 : 1;
      g.fill('evenodd');
      g.globalAlpha = 1;
    }
    for (const t of b.tracks) if (t.layer === side) {
      g.beginPath();
      g.moveTo(t.a.x, t.a.y);
      g.lineTo(t.b.x, t.b.y);
      g.lineWidth = t.w;
      g.strokeStyle = color(t.id, COVERED);
      g.stroke();
    }
    for (const d of cu.drops) if (d.layer & bit) { g.beginPath(); run(d.pts); g.closePath(); g.fillStyle = color(d.track, COVERED); g.fill(); }
    for (const t of b.texts ?? []) if (t.layer === side) { g.beginPath(); textLines(t).forEach(run); g.lineWidth = mm(t.w); g.strokeStyle = COVERED; g.stroke(); }
  }
  for (const x of cu.items) if (x.kind !== 'track' && x.kind !== 'text' && x.mask & bit) {
    if (has || x.kind === 'pad') {
      g.beginPath();
      outline(x).forEach((p, k) => (k ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.closePath();
      g.fillStyle = color(x.ref, x.kind === 'pad' ? GOLD : COVERED);
      g.fill();
    }
    if (x.hole) {
      g.beginPath();
      for (const q of x.slot ?? [x.c]) g.moveTo(q.x + x.hole / 2, q.y), g.arc(q.x, q.y, x.hole / 2, 0, 2 * Math.PI);
      g.fillStyle = HOLE;
      g.fill();
      if (x.slot) { g.beginPath(); g.moveTo(x.slot[0].x, x.slot[0].y); g.lineTo(x.slot[1].x, x.slot[1].y); g.lineWidth = x.hole; g.strokeStyle = HOLE; g.stroke(); }
    }
  }
  // The print: where each part goes, which way round, and its name.
  g.strokeStyle = g.fillStyle = look.print;
  g.lineWidth = PRINT;
  for (const p of c.parts) {
    if (offBoard(p.type) || (p.side === 'b') !== (side === 'B')) continue;
    g.beginPath();
    printOf(p).forEach(run);
    g.stroke();
  }
  for (const t of b.texts ?? []) if (t.layer === `${side}S`) { g.beginPath(); textLines(t).forEach(run); g.lineWidth = mm(t.w); g.stroke(); }
  g.restore();
}
