const PREFIXES: [number, string][] = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']];

/** Formats a value with an SI prefix, e.g. 0.0217 A → "21.7 mA", 4700 Ω → "4.7 kΩ". */
export function si(v: number, unit: string) {
  const a = Math.abs(v);
  const [d, p] = a === 0 ? [1, ''] : (PREFIXES.find(([d]) => a >= d * 0.9995) ?? PREFIXES[PREFIXES.length - 1]);
  const n = v / d;
  return `${n.toLocaleString('en-US', { maximumFractionDigits: Math.abs(n) < 10 ? 2 : 1, useGrouping: false })} ${p}${unit}`;
}

export const ohm = (r: number) => si(r, 'Ω');
