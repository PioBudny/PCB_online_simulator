// Numbers as SPICE writes them.

/** A SPICE number: 4.7k, 100n, 2.2meg, 1e-14, 10uF (a unit after the suffix is ignored). Null if it is not one. */
export function spiceNumber(s: string): number | null {
  const m = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(meg|mil|[fpnumkgt])?([a-z]*)$/i.exec(s);
  if (!m) return null;
  const exp: Record<string, number> = { f: -15, p: -12, n: -9, u: -6, m: -3, k: 3, meg: 6, g: 9, t: 12 };
  const suffix = m[2]?.toLowerCase();
  if (suffix === 'mil') return null; // 25.4 µm, not milli: refused rather than misread
  // 100n as 100e-9 (exact), not 100 × 1e-9.
  const x = !suffix ? +m[1] : /e/i.test(m[1]) ? +m[1] * 10 ** exp[suffix] : +`${m[1]}e${exp[suffix]}`;
  return Number.isFinite(x) ? x : null;
}
