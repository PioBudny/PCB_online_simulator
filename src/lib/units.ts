// Typed component values: SI input like "4k7" or "100n", and the E series of preferred values.

const PREFIX: Record<string, number> = { p: -12, n: -9, u: -6, µ: -6, μ: -6, m: -3, '': 0, r: 0, R: 0, k: 3, K: 3, M: 6, meg: 6, G: 9 };

/** Reads a value typed with an optional SI prefix and unit: "4.7k", "4k7", "4R7", "2u2", "100 nF", "1e-6",
 *  "4,7 kΩ". The prefix may stand in place of the decimal point. m is milli, M (or meg) is mega. */
export function parseSI(text: string, unit = ''): number | null {
  let s = text.trim().replace(',', '.');
  if (unit && s.endsWith(unit)) s = s.slice(0, -unit.length);
  if (unit === 'Ω') s = s.replace(/ohms?$/i, '');
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(meg|[pnuµμmrRkKMG])?(\d*)$/i.exec(s.trimEnd());
  if (!m) return null;
  const [, num, pre = '', tail] = m;
  const known = pre in PREFIX ? pre : pre.toLowerCase(); // "MEG", "Meg"
  if (!(known in PREFIX) || (tail && (!pre || /[.e]/i.test(num)))) return null;
  const v = parseFloat(tail ? `${num}.${tail}` : num) * 10 ** PREFIX[known];
  return Number.isFinite(v) ? clean(v) : null;
}

/** Drops floating point noise: 4.7 × 1000 = 4700.000000000001 → 4700. */
const clean = (v: number) => +v.toPrecision(12);

const E24 = [10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91];
const E96 = Array.from({ length: 96 }, (_, k) => Math.round(100 * 10 ** (k / 96)));

/** Preferred values per decade (mantissas). E6/E12 are every 4th/2nd E24 value, E48 every 2nd E96 value. */
export const SERIES = {
  E6: E24.filter((_, k) => k % 4 === 0),
  E12: E24.filter((_, k) => k % 2 === 0),
  E24,
  E48: E96.filter((_, k) => k % 2 === 0),
  E96,
};
export type Series = keyof typeof SERIES | 'any';
export const SERIES_NAMES: Series[] = ['any', 'E96', 'E48', 'E24', 'E12', 'E6'];

/** The value of the series nearest to `v` (on a log scale); `v` itself for "any" or a value ≤ 0. */
export function snap(v: number, series: Series): number {
  if (!Object.hasOwn(SERIES, series) || !(v > 0)) return v;
  const list = SERIES[series as keyof typeof SERIES];
  const scale = 10 ** (Math.floor(Math.log10(v)) - Math.floor(Math.log10(list[0])));
  const best = [...list, list[0] * 10].map((m) => m * scale).reduce((a, b) => (Math.abs(Math.log(b / v)) < Math.abs(Math.log(a / v)) ? b : a));
  return clean(best);
}

const NAMES = ['p', 'n', 'µ', 'm', '', 'k', 'M', 'G'];
/** A value for a text field: up to 4 significant digits and an SI prefix, e.g. 4750 Ω → "4.75 kΩ". */
export function formatSI(v: number, unit: string) {
  const e = v === 0 ? 0 : Math.min(3, Math.max(-4, Math.floor(Math.log10(Math.abs(v)) / 3)));
  return `${+(v / 1000 ** e).toPrecision(4)} ${NAMES[e + 4]}${unit}`;
}
