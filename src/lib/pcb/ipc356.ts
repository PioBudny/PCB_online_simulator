// The netlist for the electrical test of bare boards, IPC-D-356A: one line of fixed columns for each pad and via, with its
// net, place and size in 0.0001 inch. The maker compares it with the copper of the Gerber files. Places as in those: from
// the bottom left corner, y up.
import type { Circuit } from '../circuit';
import { PART } from '../parts';
import { copperOf } from './copper';
import { footprintOf, numbered } from './footprints';
import { netNames } from './netnames';
import { kindOf } from './stack';
import { BIT, layersOf, toMm } from './types';

const tenths = (pitches: number) => Math.round((toMm(pitches) / 25.4) * 1e4);
const num = (v: number, digits: number) => String(Math.abs(v)).padStart(digits, '0');
const place = (v: number) => `${v < 0 ? '-' : '+'}${num(v, 6)}`;

export function ipc356(c: Circuit, title: string): string {
  const b = c.pcb!, cu = copperOf(c), nets = netNames(c), layers = layersOf(b), plain = (s: string) => s.normalize('NFD').replace(/ł/g, 'l').replace(/[^\x21-\x7e]/g, '');
  // A name has 14 columns: a longer one (or two that read the same) goes by an alias told at the top.
  const short = new Map<string, string>(), taken = new Set<string>(), alias: string[] = [];
  for (const n of nets.names.filter(Boolean)) {
    let s = plain(n);
    if (!s || s.length > 14 || taken.has(s)) alias.push(`P  NNAME${alias.length + 1} ${s || '?'}`), (s = `NNAME${alias.length}`);
    taken.add(s), short.set(n, s);
  }
  const parts = new Map(c.parts.map((p) => [p.id, { inst: p, numbers: PART[p.type] ? numbered(PART[p.type], footprintOf(p)) : [] }]));
  const vias = new Map(b.vias.map((v) => [v.id, v])), rows: string[] = [], outer = (m: number) => !!(m & BIT.F) || !!(m & BIT.B);
  for (const x of cu.items) {
    if (x.kind !== 'pad' && x.kind !== 'via') continue;
    const via = x.kind === 'via' ? vias.get(x.ref) : undefined, blind = via && layers.length > 1 && kindOf(b, via) !== 'through', [id, pin = ''] = via ? ['VIA'] : x.ref.split('.');
    const part = parts.get(id), number = via ? '' : part?.numbers[x.pad ?? 0] ?? pin, turn = x.pts.length > 1 ? ((-Math.atan2(x.pts[1].y - x.pts[0].y, x.pts[1].x - x.pts[0].x) * 180) / Math.PI + 360) % 180 : 0;
    const long = (i: number, j: number) => (x.pts[i] && x.pts[j] ? Math.hypot(x.pts[i].x - x.pts[j].x, x.pts[i].y - x.pts[j].y) : 0) + 2 * x.r;
    // Width and height as they lie, or along the pad with its angle.
    const askew = Math.round(turn) % 90 !== 0, w = tenths(askew ? long(0, 1) : x.x1 - x.x0), h = tenths(askew ? (x.pts.length > 2 ? long(1, 2) : 2 * x.r) : x.y1 - x.y0), round = x.pts.length === 1;
    const mid = { x: (x.x0 + x.x1) / 2, y: (x.y0 + x.y1) / 2 }, far = !x.hole && !(x.mask & BIT.F);
    // The side a probe reaches it from: 0 both, 1 top, and the number of layers for the bottom.
    const access = x.hole && !blind ? 0 : outer(x.mask) ? (x.mask & BIT.F ? 1 : layers.length === 1 ? 1 : layers.length) : layers.findIndex((l) => x.mask & BIT[l]) + 1;
    const code = blind ? 307 : x.hole ? 317 : 327, net = short.get(nets.of(x.ref)) ?? 'N/C';
    rows.push(
      `${code}${net.padEnd(14)}   ${plain(id).slice(0, 6).padEnd(6)}${via ? ' ' : '-'}${plain(number).slice(0, 4).padEnd(4)}${via ? 'M' : ' '}` +
      `${x.hole ? `D${num(tenths(x.hole), 4)}P` : '      '}A${num(access, 2)}X${place(tenths(mid.x))}Y${place(tenths(b.h - mid.y))}X${num(w, 4)}Y${round ? '0000' : num(h, 4)}R${num(askew ? Math.round(turn) : 0, 3)}` +
      // Vias are under the mask on both sides, holes of parts are open, a pad has the mask on the other side.
      `S${via ? 3 : x.hole ? 0 : far ? 1 : 2}`,
    );
  }
  // Round holes and slots without copper.
  (b.cuts ?? []).filter((k) => k.pts.length < 3).forEach((k, i) => {
    const [p, q = p] = k.pts, d = tenths(2 * k.r), long = tenths(Math.hypot(q.x - p.x, q.y - p.y)), turn = long ? Math.round(((-Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI + 360) % 180) : 0;
    rows.push(`367${'N/C'.padEnd(14)}   ${`H${i + 1}`.padEnd(6)}${' '.repeat(6)}D${num(d, 4)}UA00X${place(tenths((p.x + q.x) / 2))}Y${place(tenths(b.h - (p.y + q.y) / 2))}X${num(d + long, 4)}Y${long ? num(d, 4) : '0000'}R${num(turn, 3)}S0`);
  });
  return ['P  JOB   ' + (plain(title) || 'board'), 'P  CODE 00', 'P  UNITS CUST 0', 'P  DIM   N', ...alias, ...rows, '999', ''].join('\r\n');
}
