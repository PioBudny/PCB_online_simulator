// Impedance of tracks: the electric field in a cut across the board is worked out on a grid (finite volumes), once with the
// board's insulation and once with air in its place. The two capacitances give the impedance and the speed of a signal.
// Only a half is worked out: the middle is a mirror of a single track, and at 0 V between the tracks of a pair.
import { stackOf } from './stack';
import { layersOf, type Layer, type Pcb } from './types';

/** A cut across the board, sizes in mm. `below`, `above`: insulation to the ground planes; no `above`: a track outside, with
 *  air over it. `gap`: to the other track of a pair; `side`: to ground copper beside the tracks on the same layer; `mask`:
 *  thickness of the solder mask over an outer track. */
export type Cut = { w: number; t: number; below: number; above?: number; er: number; /** of the insulation above, when it is another one */ over?: number; gap?: number; side?: number; mask?: number };
export type Impedance = {
  /** Of a single track; of one track of a pair driven the opposite way. */
  z: number;
  /** Between the two tracks of a pair. */
  diff?: number;
  /** What the signal sees as permittivity, and its delay (ps per mm). */
  eff: number; delay: number;
};
const C = 2.99792458e8, E0 = 8.8541878128e-12, MASK_ER = 3.8;

/** Grid lines through some places, close together there and further apart in between. */
function lines(marks: number[], fine: number, grow = 1.22): number[] {
  const at = [...new Set(marks.map((m) => +m.toFixed(9)))].sort((a, b) => a - b), out = [at[0]];
  for (let i = 1; i < at.length; i++) {
    const a = at[i - 1], b = at[i], L = b - a, half: number[] = [];
    let step = Math.min(fine, L / 4), sum = 0;
    while (sum + step < L / 2) (half.push(step), (sum += step), (step *= grow));
    if (!half.length) half.push(L / 2);
    const k = L / 2 / half.reduce((s, x) => s + x, 0);
    let x = a;
    for (const h of [...half, ...[...half].reverse()]) out.push((x += h * k));
    out[out.length - 1] = b;
  }
  return out;
}

/** Capacitance to ground of a half, F/m, with insulation and with air. */
function capacitances(c: Cut): [number, number] {
  const big = Math.max(c.below, c.above ?? 0, c.w, c.t, c.gap ?? 0), pair = c.gap !== undefined;
  const x0 = pair ? c.gap! / 2 : 0, x1 = pair ? x0 + c.w : c.w / 2, side = c.side !== undefined ? x1 + c.side : undefined;
  const right = side !== undefined ? side + 4 * Math.max(c.side!, c.below) : x1 + 9 * big, top = c.above !== undefined ? c.t + c.above : c.t + 9 * big;
  const mask = c.above === undefined && c.mask ? c.mask : 0;
  const fine = Math.min(c.w, c.t, c.below, c.above ?? Infinity, c.gap || Infinity, c.side || Infinity) / 7;
  const X = lines([0, ...(pair ? [x0] : []), x1, ...(side !== undefined ? [side] : []), right], Math.max(fine, c.w / 60));
  const Y = lines([-c.below, 0, c.t, ...(mask ? [c.t + mask] : []), top], Math.max(Math.min(fine, c.t / 3), c.below / 120));
  const nx = X.length, ny = Y.length, n = nx * ny, id = (i: number, j: number) => j * nx + i;
  // Cells between the lines: which insulation.
  const er = (x: number, y: number) => {
    if (y < 0) return c.er;
    if (c.above !== undefined) return c.over ?? c.er;
    if (!mask) return 1;
    // The mask covers the board and runs over the copper.
    const copper = (x > x0 && x < x1) || (side !== undefined && x > side), near = x > x0 - mask && x < x1 + mask;
    return y < (copper || near ? c.t + mask : mask) ? MASK_ER : 1;
  };
  // Potentials that are given: the track 1 V, ground 0 V.
  const V = new Float64Array(n), fixed = new Uint8Array(n);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = X[i], y = Y[j], e = 1e-9, k = id(i, j);
    if (y >= -e && y <= c.t + e && x >= x0 - e && x <= x1 + e) (V[k] = 1), (fixed[k] = 1);
    else if (j === 0 || i === nx - 1 || j === ny - 1 || (pair && i === 0) || (side !== undefined && x >= side - e && y >= -e && y <= c.t + e)) fixed[k] = 1;
  }
  const solve = (air: boolean, v: Float64Array): number => {
    // Conductance along x to the right (gx) and along y upwards (gy), from the four cells round each piece.
    const gx = new Float64Array(n), gy = new Float64Array(n), cell = (i: number, j: number) => (i < 0 || j < 0 || i >= nx - 1 || j >= ny - 1 ? 0 : air ? 1 : er((X[i] + X[i + 1]) / 2, (Y[j] + Y[j + 1]) / 2));
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = id(i, j);
      if (i < nx - 1) gx[k] = ((j ? cell(i, j - 1) * (Y[j] - Y[j - 1]) : 0) + (j < ny - 1 ? cell(i, j) * (Y[j + 1] - Y[j]) : 0)) / 2 / (X[i + 1] - X[i]);
      if (j < ny - 1) gy[k] = ((i ? cell(i - 1, j) * (X[i] - X[i - 1]) : 0) + (i < nx - 1 ? cell(i, j) * (X[i + 1] - X[i]) : 0)) / 2 / (Y[j + 1] - Y[j]);
    }
    const diag = new Float64Array(n);
    for (let k = 0; k < n; k++) diag[k] = gx[k] + (k % nx ? gx[k - 1] : 0) + gy[k] + (k >= nx ? gy[k - nx] : 0);
    const mul = (p: Float64Array, q: Float64Array) => {
      for (let k = 0; k < n; k++) {
        if (fixed[k]) { q[k] = 0; continue; }
        let s = diag[k] * p[k];
        if (k % nx) s -= gx[k - 1] * p[k - 1];
        if ((k + 1) % nx) s -= gx[k] * p[k + 1];
        if (k >= nx) s -= gy[k - nx] * p[k - nx];
        if (k < n - nx) s -= gy[k] * p[k + nx];
        q[k] = s;
      }
    };
    // Conjugate gradients with symmetric Gauss-Seidel steps before each.
    const r = new Float64Array(n), z = new Float64Array(n), p = new Float64Array(n), q = new Float64Array(n);
    const ease = () => {
      for (let k = 0; k < n; k++) { if (fixed[k]) { z[k] = 0; continue; } let s = r[k]; if (k % nx) s += gx[k - 1] * z[k - 1]; if (k >= nx) s += gy[k - nx] * z[k - nx]; z[k] = s / diag[k]; }
      for (let k = n - 1; k >= 0; k--) { if (fixed[k]) continue; let s = 0; if ((k + 1) % nx) s += gx[k] * z[k + 1]; if (k < n - nx) s += gy[k] * z[k + nx]; z[k] += s / diag[k]; }
    };
    mul(v, r);
    for (let k = 0; k < n; k++) r[k] = -r[k];
    ease();
    p.set(z);
    let rz = 0;
    for (let k = 0; k < n; k++) rz += r[k] * z[k];
    const goal = rz * 1e-12;
    for (let it = 0; it < 600 && rz > goal && rz > 1e-30; it++) {
      mul(p, q);
      let pq = 0;
      for (let k = 0; k < n; k++) pq += p[k] * q[k];
      const a = rz / pq;
      for (let k = 0; k < n; k++) (v[k] += a * p[k]), (r[k] -= a * q[k]);
      ease();
      let next = 0;
      for (let k = 0; k < n; k++) next += r[k] * z[k];
      const b = next / rz;
      rz = next;
      for (let k = 0; k < n; k++) p[k] = z[k] + b * p[k];
    }
    // The energy of the field gives the capacitance.
    let w = 0;
    for (let k = 0; k < n; k++) {
      if ((k + 1) % nx) w += gx[k] * (v[k] - v[k + 1]) ** 2;
      if (k < n - nx) w += gy[k] * (v[k] - v[k + nx]) ** 2;
    }
    return w * E0;
  };
  const full = solve(false, V);
  return [full, solve(true, V)];
}

export function impedance(c: Cut): Impedance {
  const pair = c.gap !== undefined, k = pair ? 1 : 2, [a, b] = capacitances(c).map((x) => x * k), z = 1 / (C * Math.sqrt(a * b)), eff = a / b;
  return { z, ...(pair && { diff: 2 * z }), eff, delay: (Math.sqrt(eff) / C) * 1e9 };
}

/** The width (mm) at which a track, or a pair, has an impedance; null when no width between the two does. */
export function widthFor(c: Cut, ohms: number, lo = 0.05, hi = 12): number | null {
  const of = (w: number) => { const q = impedance({ ...c, w }); return q.diff ?? q.z; };
  let a = Math.log(lo), b = Math.log(hi), fa = of(lo) - ohms, fb = of(hi) - ohms;
  if (fa < 0 || fb > 0) return null;
  for (let i = 0; i < 24 && b - a > 1e-3; i++) {
    // Straight line between the two, kept off their ends.
    const m = Math.min(Math.max(a + ((b - a) * fa) / (fa - fb), a + (b - a) * 0.08), b - (b - a) * 0.08), f = of(Math.exp(m)) - ohms;
    if (Math.abs(f) < ohms * 2e-4) return Math.exp(m);
    if (f > 0) (a = m), (fa = f); else (b = m), (fb = f);
  }
  return Math.exp((a + b) / 2);
}

/** The cut through a track of a layer over (and under) the next layers, taken as whole ground planes. */
export function cutOf(b: Pcb, layer: Layer, o: { w: number; gap?: number; side?: number; mask?: boolean }): Cut {
  const { cu, gaps } = stackOf(b), l = layersOf(b), k = l.indexOf(layer), more = { ...(o.gap !== undefined && { gap: o.gap }), ...(o.side !== undefined && { side: o.side }) };
  if (k > 0 && k < l.length - 1) return { w: o.w, t: cu[k], below: gaps[k].h, above: gaps[k - 1].h, er: gaps[k].er, over: gaps[k - 1].er, ...more };
  const under = gaps[k ? k - 1 : 0];
  return { w: o.w, t: cu[Math.max(0, k)], below: under.h, er: under.er, ...(o.mask !== false && { mask: 0.02 }), ...more };
}
