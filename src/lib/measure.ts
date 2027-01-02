// What a scope measures on a recording (mean, RMS, frequency, phase, distortion) and its spectrum.
import { SPANS, type Recorder } from './scopes';

type Points = { t: number[]; x: number[] };

/** The moments at which the signal goes up through the middle of its range (with a tenth of it as hysteresis). */
function risings({ t, x }: Points, lo: number, hi: number): number[] {
  const mid = (lo + hi) / 2, gap = (hi - lo) * 0.1, out: number[] = [];
  let low = false, at = NaN;
  for (let k = 0; k < x.length; k++) {
    if (x[k] < mid - gap) (low = true), (at = NaN);
    if (low && k && x[k - 1] < mid && x[k] >= mid) at = t[k - 1] + ((t[k] - t[k - 1]) * (mid - x[k - 1])) / (x[k] - x[k - 1]);
    if (low && x[k] > mid + gap) out.push(at), (low = false);
  }
  return out;
}
function columns(r: Recorder): Points {
  const out: Points = { t: [], x: [] };
  r.each((t, a, b) => (out.t.push(t), out.x.push((a + b) / 2)));
  return out;
}
/** The points to measure on: the steps themselves when they hold whole periods or the whole span, else the columns. */
function points(r: Recorder): Points & { ups: number[] } {
  const [lo, hi] = r.range(), raw = r.raw();
  const ups = hi - lo > 1e-9 ? risings(raw, lo, hi) : [];
  if (ups.length > 2 || (raw.t.length > 1 && raw.t[0] - Math.max(0, r.end - r.span) < 0.02 * r.span)) return { ...raw, ups };
  const cols = columns(r);
  return { ...cols, ups: hi - lo > 1e-9 ? risings(cols, lo, hi) : [] };
}
/** Integral of f(x, t) over the points between t0 and t1, straight between the points (the ends are found in between). */
function integral({ t, x }: Points, t0: number, t1: number, f: (x: number, t: number) => number): number {
  let sum = 0;
  for (let k = 1; k < t.length; k++) {
    const a = Math.max(t0, t[k - 1]), b = Math.min(t1, t[k]);
    if (b <= a) continue;
    const at = (s: number) => x[k - 1] + ((x[k] - x[k - 1]) * (s - t[k - 1])) / (t[k] - t[k - 1]);
    sum += ((f(at(a), a) + f(at(b), b)) / 2) * (b - a);
  }
  return sum;
}

export type Measures = { lo: number; hi: number; mean: number; rms: number; /** Hz */ f?: number; /** radians of the basic wave at time 0 */ angle?: number; /** 0–1 */ duty?: number; /** harmonics 2–10 against the basic wave, 0–1 */ thd?: number };
/** Measures a recording, over whole periods when the signal repeats. Null while there is too little. */
export function measure(r: Recorder): Measures | null {
  const [lo, hi] = r.range(), pts = points(r), n = pts.t.length;
  if (!Number.isFinite(lo) || n < 2) return null;
  const ups = pts.ups, periodic = ups.length > 1;
  const [t0, t1] = periodic ? [ups[0], ups[ups.length - 1]] : [pts.t[0], pts.t[n - 1]], T = t1 - t0;
  const over = (f: (x: number, t: number) => number) => integral(pts, t0, t1, f) / T;
  const out: Measures = { lo, hi, mean: over((x) => x), rms: Math.sqrt(over((x) => x * x)) };
  if (!periodic) return out;
  const f = (ups.length - 1) / T, w = 2 * Math.PI * f, mid = (lo + hi) / 2;
  const wave = (k: number): [number, number] => [over((x, t) => (x - out.mean) * Math.cos(k * w * t)), over((x, t) => -(x - out.mean) * Math.sin(k * w * t))];
  const base = wave(1), size = Math.hypot(...base);
  Object.assign(out, { f, angle: Math.atan2(base[1], base[0]), duty: over((x) => (x > mid ? 1 : 0)) });
  // Ten points a period are too few to tell the harmonics.
  if ((n * (1 / f)) / (pts.t[n - 1] - pts.t[0]) > 30 && size > 0) out.thd = Math.hypot(...[2, 3, 4, 5, 6, 7, 8, 9, 10].map((k) => Math.hypot(...wave(k)))) / size;
  return out;
}
/** Phase of `a` against `b` in degrees (−180 … 180, minus: later), if both repeat equally fast. */
export function phase(a: Measures | null, b: Measures | null): number | undefined {
  if (!a?.f || !b?.f || Math.abs(a.f / b.f - 1) > 0.02) return undefined;
  const d = (((a.angle! - b.angle!) * 180) / Math.PI) % 360;
  return d > 180 ? d - 360 : d <= -180 ? d + 360 : d;
}
/** A time span that shows about three periods of a signal. */
export const spanFor = (f: number) => SPANS.find((s) => s >= 2.5 / f) ?? SPANS[SPANS.length - 1];

/** Amplitude spectrum of a recording: `amp[k]` is the amplitude at k · df Hz. Null while there is too little. */
export function spectrum(r: Recorder, size = 2048): { df: number; amp: Float64Array } | null {
  const { t, x } = points(r), n = t.length;
  if (n < 16 || x.some((v) => !Number.isFinite(v))) return null;
  const T = t[n - 1] - t[0], dt = T / size, re = new Float64Array(size), im = new Float64Array(size);
  const mean = integral({ t, x }, t[0], t[n - 1], (v) => v) / T;
  let j = 1;
  for (let k = 0; k < size; k++) {
    const at = t[0] + k * dt;
    while (j < n - 1 && t[j] < at) j++;
    const v = x[j - 1] + ((x[j] - x[j - 1]) * (at - t[j - 1])) / (t[j] - t[j - 1]);
    // (A Hann window: a signal whose period does not fit the span leaks less.)
    re[k] = (v - mean) * (1 - Math.cos((2 * Math.PI * k) / size));
  }
  fft(re, im);
  // No more than what the points can tell: half of their rate.
  const half = Math.min(size / 2, Math.floor(n / 2));
  const amp = new Float64Array(half);
  for (let k = 1; k < half; k++) amp[k] = (2 * Math.hypot(re[k], im[k])) / size;
  amp[0] = Math.abs(mean);
  return { df: 1 / T, amp };
}
/** Fourier transform in place; the length is a power of two. */
export function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) ([re[i], re[j]] = [re[j], re[i]]), ([im[i], im[j]] = [im[j], im[i]]);
  }
  for (let len = 2; len <= n; len <<= 1)
    for (let k = 0; k < len / 2; k++) {
      const a = (-2 * Math.PI * k) / len, [c, s] = [Math.cos(a), Math.sin(a)];
      for (let i = k; i < n; i += len) {
        const j = i + len / 2, [x, y] = [re[j] * c - im[j] * s, re[j] * s + im[j] * c];
        (re[j] = re[i] - x), (im[j] = im[i] - y), (re[i] += x), (im[i] += y);
      }
    }
}

/** The recordings of a pane as a table: time, then the lowest and highest value of each column of each line. */
export function scopeCsv(lines: { name: string; r: Recorder }[]): string {
  const cell = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const rows = new Map<string, string[]>();
  lines.forEach(({ r }, k) => r.each((t, a, b) => {
    const key = String(+t.toPrecision(9)), row = rows.get(key) ?? Array(2 * lines.length).fill('');
    (row[2 * k] = String(+a.toPrecision(6))), (row[2 * k + 1] = String(+b.toPrecision(6)));
    rows.set(key, row);
  }));
  return [[cell('t [s]'), ...lines.flatMap((l) => [cell(`${l.name} min`), cell(`${l.name} max`)])], ...[...rows].sort((a, b) => +a[0] - +b[0]).map(([t, r]) => [t, ...r])].map((r) => r.join(',')).join('\n') + '\n';
}
