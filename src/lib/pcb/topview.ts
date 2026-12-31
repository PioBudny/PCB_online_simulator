// A part seen from above, drawn in SVG from its 3D model: the solids from the lowest to the highest, each with a little
// light on it. The board uses it for parts whose own drawing shows them from the front.
import type { Box, Solid } from '../parts/types';

const n = (x: number) => +x.toFixed(3);
/** The area a solid covers seen from above; none for legs, light and printed text. */
export function solidBounds(s: Solid): Box | undefined {
  if ('box' in s) return [s.at[0] - s.box[0] / 2, s.at[1] - s.box[1] / 2, s.at[0] + s.box[0] / 2, s.at[1] + s.box[1] / 2];
  if ('ball' in s) return [s.at[0] - s.ball, s.at[1] - s.ball, s.at[0] + s.ball, s.at[1] + s.ball];
  if ('prism' in s) {
    const [xs, ys] = [s.prism.map((p) => p[0]), s.prism.map((p) => p[1])];
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  if ('cyl' in s || 'lathe' in s) {
    const [r, a, b] = 'cyl' in s ? [s.cyl[0], -s.cyl[1] / 2, s.cyl[1] / 2] : [Math.max(...s.lathe.map((q) => q[0])), Math.min(...s.lathe.map((q) => q[1])), Math.max(...s.lathe.map((q) => q[1]))];
    if (s.axis === 'x') return [s.at[0] + a, s.at[1] - r, s.at[0] + b, s.at[1] + r];
    if (s.axis === 'y') return [s.at[0] - r, s.at[1] + a, s.at[0] + r, s.at[1] + b];
    return [s.at[0] - r, s.at[1] - r, s.at[0] + r, s.at[1] + r];
  }
}

/** The height a solid reaches (what is higher is drawn later). */
function top(s: Solid): number {
  if ('box' in s) return s.at[2] + s.box[2] / 2;
  if ('ball' in s) return s.at[2] + s.ball;
  if ('prism' in s) return s.z[1];
  if ('lead' in s) return Math.min(0.5, Math.max(...s.lead.map((p) => p[2])));
  if ('halo' in s) return 99;
  if ('decal' in s) return s.at[2] + 0.001;
  const [r, b] = 'cyl' in s ? [s.cyl[0], s.cyl[1] / 2] : [Math.max(...s.lathe.map((q) => q[0])), Math.max(...s.lathe.map((q) => q[1]))];
  return s.at[2] + (s.axis === 'x' || s.axis === 'y' ? r : b);
}
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function draw(s: Solid): string {
  const look = `fill="${s.color}"${s.opacity !== undefined && s.opacity < 1 ? ` fill-opacity="${Math.max(0.75, s.opacity)}"` : ''} stroke="#000" stroke-opacity="0.35" stroke-width="0.03"`;
  if ('box' in s) {
    const [w, h] = s.box, r = Math.min(s.round ?? 0, w / 2, h / 2);
    const [x, y] = [s.at[0] - w / 2, s.at[1] - h / 2];
    return `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(r)}" ${look}/>${s.text ? words(s.text, s.at[0], s.at[1], w * 0.9, h * 0.8, s.ink ?? '#ddd') : ''}`;
  }
  if ('prism' in s) return `<polygon points="${s.prism.map(([x, y]) => `${n(x)},${n(y)}`).join(' ')}" ${look}/>`;
  if ('ball' in s) return disc(s.at[0], s.at[1], s.ball, look);
  if ('lead' in s) {
    const pts = s.lead.filter((p, i, l) => !i || Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) > 0.01);
    return pts.length < 2 ? '' : `<polyline points="${pts.map((p) => `${n(p[0])},${n(p[1])}`).join(' ')}" fill="none" stroke="${s.color}" stroke-width="${n(2 * (s.r ?? 0.09))}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  if ('decal' in s) {
    if (s.facing === 'front' || s.picture || s.paint) return '';
    return words(s.decal, s.at[0], s.at[1], s.size[0], s.size[1], s.color, (s.turn ?? 0) * -90);
  }
  if ('halo' in s) return `<circle cx="${n(s.at[0])}" cy="${n(s.at[1])}" r="${n(s.halo * 0.9)}" fill="${s.color}" opacity="${n(0.65 * (s.glow ?? 0))}" filter="url(#blur)"/>`;
  const b = solidBounds(s)!;
  if (s.axis === 'x' || s.axis === 'y') {
    const [w, h] = [b[2] - b[0], b[3] - b[1]];
    // Lying along x or y: its profile, with a line of light along it.
    const out = 'lathe' in s && s.lathe.length > 2
      ? `<polygon points="${[...s.lathe.map(([r, t]) => [t, -r]), ...[...s.lathe].reverse().map(([r, t]) => [t, r])].map(([t, r]) => (s.axis === 'x' ? `${n(s.at[0] + t)},${n(s.at[1] + r)}` : `${n(s.at[0] + r)},${n(s.at[1] + t)}`)).join(' ')}" ${look}/>`
      : `<rect x="${n(b[0])}" y="${n(b[1])}" width="${n(w)}" height="${n(h)}" ${look}/>`;
    const long = Math.max(w, h) > 0.8;
    return out + (long ? `<path d="${s.axis === 'x' ? `M${n(b[0] + w * 0.12)} ${n(b[1] + h * 0.27)}H${n(b[2] - w * 0.12)}` : `M${n(b[0] + w * 0.27)} ${n(b[1] + h * 0.12)}V${n(b[3] - h * 0.12)}`}" stroke="#fff" stroke-opacity="0.28" stroke-width="${n(Math.min(w, h) * 0.13)}" stroke-linecap="round"/>` : '');
  }
  const r = 'cyl' in s ? s.cyl[0] : Math.max(...s.lathe.map((q) => q[0]));
  if ('lathe' in s) {
    // Upright body of revolution: its rim, and the ring where its top begins.
    const high = Math.max(...s.lathe.map((q) => q[1])), cap = Math.max(...s.lathe.filter((q) => q[1] > high - 0.25 * r - 0.02).map((q) => q[0]));
    return disc(s.at[0], s.at[1], r, look) + (cap < r * 0.97 && cap > r * 0.2 ? `<circle cx="${n(s.at[0])}" cy="${n(s.at[1])}" r="${n(cap)}" fill="#fff" fill-opacity="0.12"/>` : '') + `<circle cx="${n(s.at[0] - r * 0.33)}" cy="${n(s.at[1] - r * 0.33)}" r="${n(r * 0.22)}" fill="#fff" fill-opacity="0.35"/>`;
  }
  return disc(s.at[0], s.at[1], r, look);
}
const disc = (x: number, y: number, r: number, look: string) => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" ${look}/>`;
function words(text: string, x: number, y: number, w: number, h: number, color: string, turn = 0) {
  if (!text.trim()) return '';
  const size = Math.min(h * 0.9, (w / Math.max(1, text.length)) * 1.6);
  return `<text x="${n(x)}" y="${n(y)}" dy="0.35em" font-size="${n(size)}" text-anchor="middle" fill="${color}" font-family="ui-monospace, Menlo, Consolas, monospace" font-weight="bold"${turn ? ` transform="rotate(${turn} ${n(x)} ${n(y)})"` : ''}>${esc(text)}</text>`;
}

/** The whole part from above. */
export const topView = (solids: Solid[]): string => solids.map((s) => ({ s, z: top(s) })).filter(({ z }) => z > -0.05).sort((a, b) => a.z - b.z).map(({ s }) => draw(s)).join('');
