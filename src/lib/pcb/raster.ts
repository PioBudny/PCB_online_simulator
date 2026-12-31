// Copper laid on a grid of square cells, conjugate gradients on a network of conductances, and pictures of a grid: shared by
// the temperature map (thermal.ts) and the voltage-drop map (drop.ts).
import type { Pt } from '../circuit';
import type { Fill } from './zones';

export type Grid = { s: number; nx: number; ny: number };
/** Square cells over a board, no smaller than `least` and at most `most` of them. */
export function gridOf(b: { w: number; h: number }, least: number, most: number): Grid {
  const s = Math.max(least, Math.sqrt((b.w * b.h) / most));
  return { s, nx: Math.max(1, Math.ceil(b.w / s - 1e-9)), ny: Math.max(1, Math.ceil(b.h / s - 1e-9)) };
}

/** Marks the cells whose middle lies in a polygon with holes (rings, even-odd). */
export function cover(g: Grid, rings: readonly (readonly Pt[])[], set: (k: number) => void) {
  let y0 = Infinity, y1 = -Infinity;
  for (const r of rings) for (const p of r) (y0 = Math.min(y0, p.y)), (y1 = Math.max(y1, p.y));
  for (let j = Math.max(0, Math.floor(y0 / g.s - 0.5)); j < g.ny && (j + 0.5) * g.s <= y1; j++) {
    const y = (j + 0.5) * g.s, xs: number[] = [];
    for (const r of rings) for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) for (let i = Math.max(0, Math.ceil(xs[k] / g.s - 0.5)); i < g.nx && (i + 0.5) * g.s <= xs[k + 1]; i++) set(j * g.nx + i);
  }
}
export const ringsOf = (f: Fill) => [f.outer, ...f.holes];

/** A network of conductances between nodes, each with a leak to 0: finds the values for what flows into every node.
 *  `x` starts as the guess (the last result) and is changed. */
export class Network {
  private from: number[] = [];
  private to: number[] = [];
  private g: number[] = [];
  private start?: Int32Array;
  private other!: Int32Array;
  private cond!: Float64Array;
  readonly leak: Float64Array;
  constructor(readonly n: number) { this.leak = new Float64Array(n); }
  join(a: number, b: number, g: number) { if (a !== b && g > 0) this.from.push(a), this.to.push(b), this.g.push(g); }
  private build() {
    const { n, from, to, g } = this, start = new Int32Array(n + 1);
    for (let k = 0; k < g.length; k++) start[from[k] + 1]++, start[to[k] + 1]++;
    for (let i = 0; i < n; i++) start[i + 1] += start[i];
    const at = start.slice(0, n), other = new Int32Array(2 * g.length), cond = new Float64Array(2 * g.length);
    for (let k = 0; k < g.length; k++) for (const [a, b] of [[from[k], to[k]], [to[k], from[k]]]) (other[at[a]] = b), (cond[at[a]++] = g[k]);
    (this.start = start), (this.other = other), (this.cond = cond);
  }
  solve(into: Float64Array, x: Float64Array = new Float64Array(this.n), eps = 1e-9): Float64Array {
    if (!this.start) this.build();
    const { n, leak, other, cond } = this, start = this.start!, diag = new Float64Array(n);
    for (let i = 0; i < n; i++) { let d = leak[i]; for (let k = start[i]; k < start[i + 1]; k++) d += cond[k]; diag[i] = d || 1; }
    const mul = (p: Float64Array, q: Float64Array) => { for (let i = 0; i < n; i++) { let v = (diag[i] === 1 && start[i] === start[i + 1] && !leak[i] ? 1 : diag[i]) * p[i]; for (let k = start[i]; k < start[i + 1]; k++) v -= cond[k] * p[other[k]]; q[i] = v; } };
    const r = new Float64Array(n), z = new Float64Array(n), p = new Float64Array(n), q = new Float64Array(n);
    // Symmetric Gauss-Seidel before each step.
    const ease = () => {
      for (let i = 0; i < n; i++) { let v = r[i]; for (let k = start[i]; k < start[i + 1]; k++) if (other[k] < i) v += cond[k] * z[other[k]]; z[i] = v / diag[i]; }
      for (let i = n - 1; i >= 0; i--) { let v = 0; for (let k = start[i]; k < start[i + 1]; k++) if (other[k] > i) v += cond[k] * z[other[k]]; z[i] += v / diag[i]; }
    };
    mul(x, q);
    let size = 0;
    for (let i = 0; i < n; i++) (r[i] = into[i] - q[i]), (size += (into[i] * into[i]) / diag[i]);
    ease();
    p.set(z);
    let rz = 0;
    for (let i = 0; i < n; i++) rz += r[i] * z[i];
    for (let it = 0; it < 2000 && rz > eps * eps * size && rz > 1e-300; it++) {
      mul(p, q);
      let pq = 0;
      for (let i = 0; i < n; i++) pq += p[i] * q[i];
      if (!(pq > 0)) break;
      const a = rz / pq;
      for (let i = 0; i < n; i++) (x[i] += a * p[i]), (r[i] -= a * q[i]);
      ease();
      let next = 0;
      for (let i = 0; i < n; i++) next += r[i] * z[i];
      const b = next / rz;
      rz = next;
      for (let i = 0; i < n; i++) p[i] = z[i] + b * p[i];
    }
    return x;
  }
}

/** Colors of the maps, from the least to the most: dark blue, violet, red, orange, pale yellow. */
const STOPS: [number, number, number][] = [[22, 26, 84], [92, 36, 146], [205, 52, 98], [248, 137, 52], [253, 243, 160]];
export function mapColor(k: number): [number, number, number] {
  const x = Math.min(0.9999, Math.max(0, k)) * (STOPS.length - 1), i = Math.floor(x), f = x - i;
  return STOPS[i].map((c, n) => Math.round(c + (STOPS[i + 1][n] - c) * f)) as [number, number, number];
}
export const mapCss = (k: number) => `rgb(${mapColor(k).join(' ')})`;
export const MAP_GRADIENT = `linear-gradient(90deg, ${STOPS.map((c) => `rgb(${c.join(' ')})`).join(', ')})`;

/** A grid as a picture (data URL); `value` gives 0…1, or less than 0 for an empty cell. */
export function picture(g: Grid, value: (k: number) => number): string {
  const canvas = document.createElement('canvas');
  (canvas.width = g.nx), (canvas.height = g.ny);
  const x = canvas.getContext('2d')!, img = x.createImageData(g.nx, g.ny);
  for (let k = 0; k < g.nx * g.ny; k++) {
    const v = value(k);
    if (v < 0) continue;
    const [r, gr, b] = mapColor(v);
    img.data.set([r, gr, b, 255], k * 4);
  }
  x.putImageData(img, 0, 0);
  return canvas.toDataURL();
}
