// The board as it looks when it is made, painted for the 3D view: green mask over the copper, gold pads, white print.
// `colors`: overlay colors of the nets (their nodes), painted over the copper.
import type { Circuit } from '../circuit';
import { area } from '../place';
import { copperOf } from './copper';
import { offBoard } from './footprints';
import { outline } from './geom';
import { BIT, layersOf } from './types';

export const MASK = '#17633d';
const COVERED = '#23804f', POUR = '#1d7046', GOLD = '#d9b45c', HOLE = '#141a18';

/** Paints one side ('F': seen from above; 'B': the bottom, in the same coordinates, its texts mirrored). */
export function paintBoard(g: CanvasRenderingContext2D, c: Circuit, side: 'F' | 'B', px: number, colors?: Map<string, string>) {
  const b = c.pcb!, cu = copperOf(c), bit = BIT[side], has = layersOf(b).includes(side);
  const color = (ref: string, usual: string) => { const n = cu.node.get(ref); return (n && colors?.get(n)) ?? usual; };
  g.setTransform(px, 0, 0, px, 0, 0);
  g.fillStyle = MASK;
  g.fillRect(0, 0, b.w, b.h);
  g.lineCap = g.lineJoin = 'round';
  if (has) {
    for (const a of cu.areas) if (a.layer & bit) {
      g.beginPath();
      for (const ring of [a.fill.outer, ...a.fill.holes]) ring.forEach((p, k) => (k ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))), g.closePath();
      g.fillStyle = colors?.get(a.node) ?? POUR;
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
  }
  for (const x of cu.items) if (x.kind !== 'track' && (x.mask & bit || x.hole)) {
    if (has || x.kind === 'pad') {
      g.beginPath();
      outline(x).forEach((p, k) => (k ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.closePath();
      g.fillStyle = color(x.ref, x.kind === 'pad' ? GOLD : COVERED);
      if (x.mask & bit) g.fill();
    }
    if (x.hole) {
      g.beginPath();
      g.arc(x.c.x, x.c.y, x.hole / 2, 0, 2 * Math.PI);
      g.fillStyle = HOLE;
      g.fill();
    }
  }
  // The print: where each part goes, and its name.
  g.strokeStyle = g.fillStyle = '#e8eee9';
  g.lineWidth = 0.06;
  g.font = '600 0.62px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  for (const p of c.parts) {
    if (offBoard(p.type) || (p.side === 'b') !== (side === 'B')) continue;
    const a = area(p);
    g.strokeRect(a.x0, a.y0, a.x1 - a.x0, a.y1 - a.y0);
    g.save();
    g.translate((a.x0 + a.x1) / 2, a.y0 - 0.14);
    if (side === 'B') g.scale(-1, 1);
    g.fillText(p.id, 0, 0);
    g.restore();
  }
}
