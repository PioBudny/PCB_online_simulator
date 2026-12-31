// The picture of a footprint (mm): pads with their holes and numbers, and the body, for lists, previews and the editor.
import type { FpFile, FpPad } from './ownfp';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), r = (x: number) => +x.toFixed(3);
/** One pad with its number; `on`: chosen. */
export function padSvg(p: FpPad, on = false, number = true): string {
  const rx = p.shape === 'rect' ? 0 : Math.min(p.w, p.h) / 2, size = Math.min(p.h * 0.7, (p.w * 1.5) / Math.max(1, p.num.length), 1.4), tall = p.h > p.w * 1.6, s = tall ? Math.min(p.w * 0.7, (p.h * 1.5) / Math.max(1, p.num.length), 1.4) : size;
  return `<g transform="translate(${r(p.x)} ${r(p.y)})${p.turn ? ` rotate(${p.turn})` : ''}"><rect x="${r(-p.w / 2)}" y="${r(-p.h / 2)}" width="${r(p.w)}" height="${r(p.h)}" rx="${r(rx)}" fill="${on ? '#ffd24d' : p.drill ? '#c9a54a' : p.far ? '#4d7fc4' : '#c8443c'}"/>`
    + (p.drill ? `<circle r="${r(p.drill / 2)}" fill="#15191b"/>` : '') + (number && p.num && s > 0.08 ? `<text text-anchor="middle" y="${r(s * 0.35)}" font-size="${r(s)}" fill="${on ? '#222' : '#fff'}"${tall ? ' transform="rotate(-90)"' : ''}>${esc(p.num)}</text>` : '') + '</g>';
}
export const bodySvg = ([x0, y0, x1, y1]: FpFile['body']) => `<rect x="${r(x0)}" y="${r(y0)}" width="${r(x1 - x0)}" height="${r(y1 - y0)}" fill="none" stroke="#aeb4b8" stroke-width="${r(Math.max(0.03, Math.min(0.12, (x1 - x0) / 60)))}"/>`;
/** [x, y, w, h] round a footprint, with some room. */
export function viewOf(f: FpFile, room = 0.06): [number, number, number, number] {
  let [x0, y0, x1, y1] = f.body;
  for (const p of f.pads) { const a = p.turn ? Math.hypot(p.w, p.h) / 2 : 0, w = a || p.w / 2, h = a || p.h / 2; x0 = Math.min(x0, p.x - w); y0 = Math.min(y0, p.y - h); x1 = Math.max(x1, p.x + w); y1 = Math.max(y1, p.y + h); }
  const m = Math.max(x1 - x0, y1 - y0) * room + 0.2;
  return [x0 - m, y0 - m, x1 - x0 + 2 * m, y1 - y0 + 2 * m];
}
export const footSvg = (f: FpFile) => bodySvg(f.body) + f.pads.map((p) => padSvg(p, false, f.pads.length < 400)).join('');
