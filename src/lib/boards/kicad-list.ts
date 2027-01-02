// The nested lists KiCad's files are made of, written out (kicad.ts reads them).
/** A list `(name a b (c …))`: texts in quotes, numbers and words as they are. */
export type Atom = string | number | List;
export type List = [string, ...Atom[]];
export const word = (s: string) => ({ word: s }) as unknown as string;
export const n4 = (v: number) => String(+v.toFixed(4) || 0);
export function write(l: List, depth = 0): string {
  const [name, ...rest] = l, pad = '\t'.repeat(depth);
  const atom = (a: Atom): string => (typeof a === 'number' ? n4(a) : typeof a === 'string' ? `"${a.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"` : (a as unknown as { word: string }).word);
  const flat = rest.filter((a) => !Array.isArray(a)).map((a) => ` ${atom(a)}`).join(''), kids = rest.filter((a): a is List => Array.isArray(a));
  // KiCad reads some lists only in their own order: a word after a list stays there.
  if (rest.some((x, k) => !Array.isArray(x) && Array.isArray(rest[k - 1]))) return `${pad}(${name} ${rest.map((x) => (Array.isArray(x) ? write(x) : atom(x))).join(' ')})`;
  if (kids.every((k) => k.every((a) => !Array.isArray(a))) && kids.length < 4) return `${pad}(${name}${flat}${kids.map((k) => ` ${write(k)}`).join('')})`;
  return `${pad}(${name}${flat}\n${kids.map((k) => write(k, depth + 1)).join('\n')}\n${pad})`;
}
