// The print of a part on the made board: its frame, its name, and which way round it goes (a mark at pin 1; a bar at the
// cathode and a plus of parts with two legs). The production files, the KiCad board and the 3D view take it from here.
import { toBoard, type PartInst, type Pt } from '../circuit';
import { PART } from '../parts';
import { area } from '../place';
import { footprintOf, numbered } from './footprints';
import { strokesOf } from './strokes';
import { mm } from './types';

/** The legs of parts with two of them that must not be exchanged. */
const PLUS = ['a', 'pos', 'p'], BAR = ['k'];
/** Kinds that work any way round. */
const EITHER = new Set(['button', 'hole', 'testpoint', 'dipswitch', 'reed']);

/** Lines that say how the part is to be turned, on the board. */
export function marksOf(inst: PartInst): Pt[][] {
  const f = footprintOf(inst), def = PART[inst.type], a = area(inst), pads = f.pads.map((q) => ({ pin: q.pin, ...toBoard(inst, q.x, q.y) }));
  if (EITHER.has(inst.type) || pads.length < 2) return [];
  const [cx, cy] = [(a.x0 + a.x1) / 2, (a.y0 + a.y1) / 2], polar = pads.length === 2 && def.pins.some((p) => p.id === 'k' || p.id === 'pos' || p.id === 'p');
  if (polar) {
    // The end of the frame a leg is at.
    const wide = Math.abs(pads[0].x - pads[1].x) >= Math.abs(pads[0].y - pads[1].y), out: Pt[][] = [], s = mm(0.45);
    const end = (p: Pt) => (wide ? Math.sign(p.x - pads[0].x - (pads[1].x - pads[0].x) / 2) : Math.sign(p.y - pads[0].y - (pads[1].y - pads[0].y) / 2));
    for (const p of pads) {
      const e = end(p), at = (d: number) => (wide ? (e > 0 ? a.x1 : a.x0) : e > 0 ? a.y1 : a.y0) + e * mm(d);
      if (BAR.includes(p.pin)) for (const d of [0.15, 0.3]) out.push(wide ? [{ x: at(d), y: a.y0 }, { x: at(d), y: a.y1 }] : [{ x: a.x0, y: at(d) }, { x: a.x1, y: at(d) }]);
      if (PLUS.includes(p.pin)) { const c = wide ? { x: at(0.8), y: p.y } : { x: p.x, y: at(0.8) }; out.push([{ x: c.x - s, y: c.y }, { x: c.x + s, y: c.y }], [{ x: c.x, y: c.y - s }, { x: c.x, y: c.y + s }]); }
    }
    return out;
  }
  if (pads.length === 2 && def.pins[0]?.id === 'a' && def.pins[1]?.id === 'b') return [];
  const num = numbered(def, f), first = pads[num.findIndex((n) => n === '1' || n === 'A1')];
  if (!first || (pads.length === 2 && ['p1', 'm1'].includes(first.pin))) return [];
  // A small triangle at the edge of the frame that pin 1 is nearest to, pointing at it; not under the name.
  const half = Math.max(1, inst.id.length * 0.45) * mm(1), named = Math.abs(first.x - cx) < half + mm(0.6);
  const edges = [
    { d: first.x - a.x0, p: { x: a.x0, y: first.y }, n: { x: -1, y: 0 } }, { d: a.x1 - first.x, p: { x: a.x1, y: first.y }, n: { x: 1, y: 0 } },
    { d: a.y1 - first.y, p: { x: first.x, y: a.y1 }, n: { x: 0, y: 1 } }, { d: first.y - a.y0 + (named ? 1e3 : 0), p: { x: first.x, y: a.y0 }, n: { x: 0, y: -1 } },
  ].sort((p, q) => p.d - q.d || (p.p.x - cx) * p.n.x - (q.p.x - cx) * q.n.x || p.p.y - cy - (q.p.y - cy));
  const { p, n } = edges[0], [g, h, w] = [mm(0.2), mm(0.9), mm(0.45)], tip = { x: p.x + n.x * g, y: p.y + n.y * g }, back = { x: p.x + n.x * h, y: p.y + n.y * h };
  const l = { x: back.x - n.y * w, y: back.y + n.x * w }, r = { x: back.x + n.y * w, y: back.y - n.x * w };
  return [[tip, l, r, tip, back]];
}

/** Everything printed for a part, as lines on the board (0.15 mm wide). The name reads right from the part's side. */
export function printOf(inst: PartInst): Pt[][] {
  const a = area(inst), m = inst.side === 'b' ? -1 : 1, x = (a.x0 + a.x1) / 2, y = a.y0 - 0.3;
  return [
    [{ x: a.x0, y: a.y0 }, { x: a.x1, y: a.y0 }, { x: a.x1, y: a.y1 }, { x: a.x0, y: a.y1 }, { x: a.x0, y: a.y0 }],
    ...marksOf(inst), ...strokesOf(inst.id, mm(1)).map((l) => l.map((q) => ({ x: x + m * q.x, y: y + q.y }))),
  ];
}
export const PRINT = mm(0.15);

/** The plus and the minus of a part that must not be turned round, beside its legs: for the drawing of the board while it is
 *  being designed. */
export function signsOf(inst: PartInst): { x: number; y: number; sign: '+' | '−' }[] {
  const def = PART[inst.type], led = inst.type === 'led' || inst.type === 'irled';
  if (!def || def.place === 'top') return [];
  const plus = def.pins.find((p) => p.tag === '+' || p.id === 'pos' || (led && p.id === 'a')), minus = def.pins.find((p) => p.tag === '−' || p.id === 'neg' || (led && p.id === 'k') || (inst.type === 'buzzer' && p.id === 'm'));
  if (!plus || !minus) return [];
  const pads = footprintOf(inst).pads, at = (id: string) => { const q = pads.find((x) => x.pin === id); return q && toBoard(inst, q.x, q.y); }, [p, m] = [at(plus.id), at(minus.id)];
  if (!p || !m) return [];
  // Each on its own side of the body, where its leg is.
  const a = area(inst), wide = Math.abs(p.x - m.x) >= Math.abs(p.y - m.y);
  const beside = (q: Pt, o: Pt) => (wide ? { x: q.x > o.x ? a.x1 + 0.3 : a.x0 - 0.3, y: q.y } : { x: q.x, y: q.y > o.y ? a.y1 + 0.3 : a.y0 - 0.3 });
  return [{ ...beside(p, m), sign: '+' }, { ...beside(m, p), sign: '−' }];
}
