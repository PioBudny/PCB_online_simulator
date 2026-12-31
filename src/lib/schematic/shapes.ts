// The drawing of a symbol (an SVG fragment of paths, circles, rectangles and texts, see symbols.ts) as plain shapes, for files of
// other programs: lines through points, circles and texts, in the symbol's own units.
import type { Pt } from '../circuit';

export type Mark =
  | { kind: 'line'; pts: Pt[]; closed: boolean; fill: boolean; w?: number; dash?: boolean }
  | { kind: 'circle'; at: Pt; r: number; fill: boolean; w?: number }
  | { kind: 'text'; at: Pt; text: string; size: number; anchor: 'start' | 'middle' | 'end' };

const STEPS = 12;
/** The lines of an SVG path: curves and arcs as points on them. */
export function pathLines(d: string): { pts: Pt[]; closed: boolean }[] {
  const out: { pts: Pt[]; closed: boolean }[] = [], tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  let k = 0, cmd = '', now: Pt = { x: 0, y: 0 }, start = now, ctrl: Pt | null = null;
  const num = () => +tokens[k++], last = () => out[out.length - 1];
  const go = (p: Pt) => { if (!last() || last().closed) out.push({ pts: [now], closed: false }); last().pts.push(p); now = p; };
  while (k < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[k])) cmd = tokens[k++];
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), o = rel ? now : { x: 0, y: 0 }, pt = (): Pt => { const x = num(); return { x: o.x + x, y: o.y + num() }; }, before = k;
    if (C === 'M') { now = pt(); start = now; out.push({ pts: [now], closed: false }); cmd = rel ? 'l' : 'L'; }
    else if (C === 'L') go(pt());
    else if (C === 'H') go({ x: o.x + num(), y: now.y });
    else if (C === 'V') go({ x: now.x, y: o.y + num() });
    else if (C === 'C' || C === 'S' || C === 'Q' || C === 'T') {
      const a = now, mirror: Pt = ctrl ? { x: 2 * now.x - ctrl.x, y: 2 * now.y - ctrl.y } : now;
      const p = C === 'C' ? [pt(), pt(), pt()] : C === 'S' ? [mirror, pt(), pt()] : C === 'Q' ? [pt(), pt()] : [mirror, pt()], end = p[p.length - 1];
      const next = p[p.length - 2];
      for (let s = 1; s <= STEPS; s++) {
        const t = s / STEPS, u = 1 - t, f = p.length === 3 ? [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t] : [u * u, 2 * u * t, t * t], q = [a, ...p];
        go({ x: f.reduce((v, w, i) => v + w * q[i].x, 0), y: f.reduce((v, w, i) => v + w * q[i].y, 0) });
      }
      now = end; ctrl = next;
      continue;
    } else if (C === 'A') {
      let [rx, ry] = [Math.abs(num()), Math.abs(num())];
      const phi = (num() * Math.PI) / 180, large = num(), sweep = num(), to = pt(), a = now, [c, s] = [Math.cos(phi), Math.sin(phi)];
      const x = (c * (a.x - to.x) + s * (a.y - to.y)) / 2, y = (-s * (a.x - to.x) + c * (a.y - to.y)) / 2, l = (x / rx) ** 2 + (y / ry) ** 2;
      if (!(rx > 0 && ry > 0) || (!x && !y)) { go(to); continue; }
      if (l > 1) (rx *= Math.sqrt(l)), (ry *= Math.sqrt(l));
      const f = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * y * y - ry * ry * x * x) / (rx * rx * y * y + ry * ry * x * x))), [cx, cy] = [(f * rx * y) / ry, (-f * ry * x) / rx];
      const mid = { x: c * cx - s * cy + (a.x + to.x) / 2, y: s * cx + c * cy + (a.y + to.y) / 2 }, t0 = Math.atan2((y - cy) / ry, (x - cx) / rx);
      let by = Math.atan2((-y - cy) / ry, (-x - cx) / rx) - t0;
      if (sweep && by < 0) by += 2 * Math.PI;
      if (!sweep && by > 0) by -= 2 * Math.PI;
      const n = Math.max(4, Math.ceil(Math.abs(by) / 0.26));
      for (let i = 1; i < n; i++) { const t = t0 + (by * i) / n, [u, v] = [rx * Math.cos(t), ry * Math.sin(t)]; go({ x: c * u - s * v + mid.x, y: s * u + c * v + mid.y }); }
      go(to);
    } else if (C === 'Z') { if (last()) last().closed = true; now = start; if (/[-+.\d]/.test(tokens[k]?.[0] ?? '')) break; }
    else break;
    ctrl = null;
    if (k === before && C !== 'Z') break;
  }
  return out.filter((l) => l.pts.length > 1);
}

const unescape = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(0x10ffff, +n))).replace(/&amp;/g, '&').trim();
export function marks(svg: string): Mark[] {
  const out: Mark[] = [];
  for (const m of svg.matchAll(/<(path|circle|rect|line|polyline|polygon|ellipse|text)\b([^>]*?)(?:\/>|>([^]*?)<\/\1>)/g)) {
    const of = (name: string) => new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|'([^']*)')`).exec(m[2])?.slice(1).find((x) => x !== undefined);
    const n = (name: string, or = 0) => { const v = parseFloat(of(name) ?? ''); return Number.isFinite(v) ? v : or; }, style = of('style') ?? '';
    const width = parseFloat(/stroke-width:\s*([\d.]+)/.exec(style)?.[1] ?? of('stroke-width') ?? ''), more = { fill: /\bfill\b/.test(of('class') ?? '') || !['none', 'transparent', undefined].includes(of('fill')), ...(width > 0 && { w: width }), ...(of('stroke-dasharray') && { dash: true }) };
    const line = (pts: Pt[], closed: boolean) => pts.length > 1 && out.push({ kind: 'line', pts, closed, ...more });
    const list = () => { const v = (of('points') ?? '').match(/[-+]?[\d.]+/g)?.map(Number) ?? []; return Array.from({ length: v.length >> 1 }, (_, k) => ({ x: v[2 * k], y: v[2 * k + 1] })); };
    if (m[1] === 'path') for (const l of pathLines(of('d') ?? '')) line(l.pts, l.closed);
    else if (m[1] === 'rect') { const [x, y, w, h] = [n('x'), n('y'), n('width'), n('height')]; line([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], true); }
    else if (m[1] === 'line') line([{ x: n('x1'), y: n('y1') }, { x: n('x2'), y: n('y2') }], false);
    else if (m[1] === 'polyline' || m[1] === 'polygon') line(list(), m[1] === 'polygon');
    else if (m[1] === 'circle') out.push({ kind: 'circle', at: { x: n('cx'), y: n('cy') }, r: n('r'), fill: more.fill, ...(more.w && { w: more.w }) });
    else if (m[1] === 'ellipse') line(Array.from({ length: 24 }, (_, k) => ({ x: n('cx') + n('rx') * Math.cos((k * Math.PI) / 12), y: n('cy') + n('ry') * Math.sin((k * Math.PI) / 12) })), true);
    else if (m[1] === 'text') { const text = unescape(m[3] ?? ''), a = of('text-anchor'); if (text) out.push({ kind: 'text', at: { x: n('x'), y: n('y') }, text, size: parseFloat(/font-size:\s*([\d.]+)/.exec(style)?.[1] ?? of('font-size') ?? '') || 0.8, anchor: a === 'middle' || a === 'end' ? a : 'start' }); }
  }
  return out;
}
