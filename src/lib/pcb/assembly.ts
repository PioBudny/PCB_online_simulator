// The assembly drawing as a PDF: each side with parts on a page of its own (the bottom as it is seen when the board is
// turned over), with outline, pads, frames of the parts, marks of pin 1 and polarity and designators, then the parts list.
// Everything is lines; texts are written with the strokes of the board's own texts, so no font has to be in the file.
import { fitted, type Circuit, type PartInst, type Pt } from '../circuit';
import { bom, itemText } from '../bom';
import { tr } from '../i18n';
import { PART } from '../parts';
import { area } from '../place';
import { copperOf } from './copper';
import { cutRing, edgeOf } from './edge';
import { offBoard } from './footprints';
import { inside, outline } from './geom';
import { marksOf } from './silk';
import { strokesOf } from './strokes';
import { BIT, mm, toMm } from './types';

/** An A4 page lying on its side (mm), its margin and the height of the table at its foot. */
const [W, H, M, FOOT] = [297, 210, 10, 16];
const SCALES = [10, 5, 4, 3, 2, 1.5, 1, 0.75, 0.5, 0.25, 0.1];
const PT = 72 / 25.4;
const f = (v: number) => String(+(v * PT).toFixed(2));

/** What is drawn on a page, in mm from its top left corner. */
class Page {
  private out: string[] = ['1 J 1 j'];
  private at = (p: Pt) => `${f(p.x)} ${f(H - p.y)}`;
  private path = (pts: readonly Pt[]) => pts.map((p, k) => `${this.at(p)} ${k ? 'l' : 'm'}`).join(' ');
  line(pts: readonly Pt[], w = 0.2, gray = 0) { this.out.push(`${gray} G ${f(w)} w ${this.path(pts.length > 1 ? pts : [pts[0], pts[0]])} S`); }
  fill(pts: readonly Pt[], gray: number, edge?: number) { this.out.push(`${gray} g ${edge === undefined ? '' : `${edge} G 0.3 w `}${this.path(pts)} h ${edge === undefined ? 'f' : 'B'}`); }
  /** A text by its middle, its left (`left`) or its right end; `up`: read from the right of the page. */
  text(s: string, x: number, y: number, size: number, to: 'middle' | 'left' | 'right' = 'middle', up = false, bold = false) {
    const w = widthOf(s, size), dx = to === 'left' ? w / 2 : to === 'right' ? -w / 2 : 0;
    for (const l of strokesOf(s, size)) this.line(l.map((p) => (up ? { x: x + p.y, y: y - p.x } : { x: x + dx + p.x, y: y + p.y })), size * (bold ? 0.14 : 0.09));
  }
  get data() { return this.out.join('\n'); }
}
/** How wide a text comes out: from the middle to the end of its strokes, twice. */
const widthOf = (s: string, size: number) => strokesOf(s, size).flat().reduce((m, p) => Math.max(m, Math.abs(p.x)), 0) * 2;
/** A text cut to a width. */
function cut(s: string, size: number, most: number) {
  if (widthOf(s, size) <= most) return s;
  while (s.length > 1 && widthOf(`${s}...`, size) > most) s = s.slice(0, -1);
  return `${s}...`;
}

function sidePage(c: Circuit, side: 'F' | 'B', title: string, foot: (p: Page, what: string) => void): Page {
  const b = c.pcb!, rim = edgeOf(b), page = new Page(), xs = rim.ring.map((p) => toMm(p.x)), ys = rim.ring.map((p) => toMm(p.y));
  const parts = c.parts.filter((p) => PART[p.type] && !offBoard(p.type) && !!p.side === (side === 'B'));
  // Parts may hang over the edge.
  for (const p of parts) { const a = area(p); xs.push(toMm(a.x0), toMm(a.x1)), ys.push(toMm(a.y0), toMm(a.y1)); }
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], roomy = { w: W - 2 * M - 6, h: H - 2 * M - FOOT - 8 };
  const k = SCALES.find((s) => (x1 - x0) * s <= roomy.w && (y1 - y0) * s <= roomy.h) ?? Math.min(roomy.w / (x1 - x0), roomy.h / (y1 - y0)), flip = side === 'B' ? -1 : 1;
  const mid = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, to = (p: Pt): Pt => ({ x: W / 2 + flip * (toMm(p.x) - mid.x) * k, y: (H - FOOT) / 2 + (toMm(p.y) - mid.y) * k }), ring = (r: readonly Pt[]) => [...r, r[0]].map(to);
  for (const x of copperOf(c).items) if (x.kind === 'pad' && x.mask & BIT[side]) { page.fill(outline(x, 0, 16).map(to), 0.82); if (x.hole && !x.slot) page.fill(outline({ pts: [x.c], r: x.hole / 2 }, 0, 16).map(to), 1); }
  page.line(ring(rim.ring), 0.35);
  for (const q of b.cuts ?? []) if (q.pts.some((p) => inside(p, rim.ring))) page.line(ring(cutRing(q)), 0.25);
  for (const p of parts) {
    const a = area(p), [u, v] = [to({ x: a.x0, y: a.y0 }), to({ x: a.x1, y: a.y1 })], w = Math.abs(u.x - v.x), h = Math.abs(u.y - v.y), up = h > w * 1.3;
    page.line(ring([{ x: a.x0, y: a.y0 }, { x: a.x1, y: a.y0 }, { x: a.x1, y: a.y1 }, { x: a.x0, y: a.y1 }]), 0.18, 0.25);
    if (!fitted(c, p)) page.line([{ x: a.x0, y: a.y0 }, { x: a.x1, y: a.y1 }].map(to), 0.18, 0.25), page.line([{ x: a.x1, y: a.y0 }, { x: a.x0, y: a.y1 }].map(to), 0.18, 0.25);
    for (const l of marksOf(p)) page.line(l.map(to), 0.25);
    const s = Math.max(0.7, Math.min(4, (up ? w : h) * 0.55, (2 * (up ? h : w)) / widthOf(p.id, 2) * 0.85));
    page.text(p.id, (u.x + v.x) / 2, (u.y + v.y) / 2, s, 'middle', up, true);
  }
  // How large it is: under the board and at its left.
  const e = rim.ring.map(to), [ex0, ex1, ey0, ey1] = [Math.min(...e.map((p) => p.x)), Math.max(...e.map((p) => p.x)), Math.min(...e.map((p) => p.y)), Math.max(...e.map((p) => p.y))], all = rim.ring, size = (g: 'x' | 'y') => toMm(Math.max(...all.map((p) => p[g])) - Math.min(...all.map((p) => p[g])));
  const low = Math.min(H - M - FOOT - 2, Math.max(ey1, to({ x: 0, y: mm(y1) }).y) + 4), left = Math.max(M + 2, Math.min(ex0, ...parts.map((p) => { const a = area(p); return Math.min(to({ x: a.x0, y: 0 }).x, to({ x: a.x1, y: 0 }).x); })) - 4);
  page.line([{ x: ex0, y: low }, { x: ex1, y: low }], 0.13, 0.4), page.line([{ x: left, y: ey0 }, { x: left, y: ey1 }], 0.13, 0.4);
  for (const x of [ex0, ex1]) page.line([{ x, y: low - 1 }, { x, y: low + 1 }], 0.13, 0.4);
  for (const y of [ey0, ey1]) page.line([{ x: left - 1, y }, { x: left + 1, y }], 0.13, 0.4);
  page.text(`${+size('x').toFixed(2)} mm`, (ex0 + ex1) / 2, low + 2.2, 2), page.text(`${+size('y').toFixed(2)} mm`, left - 2.2, (ey0 + ey1) / 2, 2, 'middle', true);
  const scale = k >= 1 ? `${+k.toFixed(2)}:1` : `1:${+(1 / k).toFixed(2)}`;
  foot(page, `${side === 'F' ? tr('Assembly, top side') : tr('Assembly, bottom side (seen from below)')}   ${tr`scale ${scale}`}`);
  void title;
  return page;
}

/** The whole drawing. */
export function assemblyPdf(c: Circuit, title: string, when = new Date()): string {
  const pages: Page[] = [], on = (p: PartInst) => PART[p.type] && !offBoard(p.type), marks: (() => void)[] = [];
  const foot = (p: Page, what: string) => {
    const y = H - M - FOOT + 6, n = pages.length + 1;
    p.line([{ x: M, y: M }, { x: W - M, y: M }, { x: W - M, y: H - M }, { x: M, y: H - M }, { x: M, y: M }], 0.3);
    p.line([{ x: M, y }, { x: W - M, y }], 0.3);
    p.text(cut(title, 3.5, 110), M + 3, y + 5, 3.5, 'left', false, true), p.text(what, W / 2 + 10, y + 5, 2.6);
    marks.push(() => p.text(`${when.toISOString().slice(0, 10)}   ${n}/${pages.length}`, W - M - 3, y + 5, 2.6, 'right'));
  };
  const sides = (['F', 'B'] as const).filter((s) => c.parts.some((p) => on(p) && !!p.side === (s === 'B')));
  for (const s of sides.length ? sides : (['F'] as const)) pages.push(sidePage(c, s, title, foot));

  // The parts list: number, what it is, case, designators (on as many lines as they take).
  const lines = bom({ ...c, parts: c.parts.filter(on) }).lines.filter((l) => l.section === 'parts'), cols = [M + 3, M + 16, M + 116, M + 166], step = 5, size = 2.1;
  let page: Page | undefined, y = 0;
  const open = () => {
    page = new Page(), y = M + 8;
    foot(page, tr('Parts list')), pages.push(page);
    [tr('Qty'), tr('Item'), tr('Package'), tr('Designators')].forEach((t, k) => page!.text(t, cols[k], y, size, 'left', false, true));
    page.line([{ x: M, y: y + 3 }, { x: W - M, y: y + 3 }], 0.2), (y += step + 1.5);
  };
  for (const l of lines) {
    const refs = [''];
    for (const r of l.refs) { const last = refs.length - 1, more = refs[last] ? `${refs[last]}, ${r}` : r; if (widthOf(more, size) > W - M - 3 - cols[3]) refs.push(r); else refs[last] = more; }
    if (!page || y + refs.length * step > H - M - FOOT + 4) open();
    page!.text(String(l.qty), cols[0], y, size, 'left'), page!.text(cut(itemText(l), size, cols[2] - cols[1] - 3), cols[1], y, size, 'left'), page!.text(cut(tr(l.pkg) || '-', size, cols[3] - cols[2] - 3), cols[2], y, size, 'left');
    for (const r of refs) page!.text(r, cols[3], y, size, 'left'), (y += step);
  }
  marks.forEach((m) => m());

  // The file: a catalog, the pages, and what is on each; then where each object starts.
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, k) => `${3 + 2 * k} 0 R`).join(' ')}] >>`,
    ...pages.flatMap((p, k) => [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /Resources << >> /Contents ${4 + 2 * k} 0 R >>`, `<< /Length ${p.data.length} >>\nstream\n${p.data}\nendstream`])];
  let text = '%PDF-1.4\n';
  const starts = objects.map((o, k) => { const at = text.length; text += `${k + 1} 0 obj\n${o}\nendobj\n`; return at; }), xref = text.length;
  return `${text}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.map((s) => `${String(s).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}
