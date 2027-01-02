// The numbers that a board prints, as curves: each line of the serial text with a number in it is one point. A name before
// a number ("temp: 21.5", "x=3") makes a curve of its own, others are counted by their place in the line.

export type Curve = { name: string; values: (number | null)[] };

export function curves(text: string, points = 200, most = 6): Curve[] {
  // (The last piece is a line still being printed.)
  const rows = text.split('\n').slice(0, -1).map((line) => [...line.matchAll(/(?:([A-Za-z_]\w*)\s*[:=]\s*)?(-?\d+(?:\.\d+)?)/g)].slice(0, most))
    .filter((r) => r.length).slice(-points);
  const out = new Map<string, Curve>();
  rows.forEach((r, i) => r.forEach((m, k) => {
    const name = m[1] ?? String(k + 1);
    if (!out.has(name)) {
      if (out.size === most) return;
      out.set(name, { name, values: Array(rows.length).fill(null) });
    }
    out.get(name)!.values[i] = Number(m[2]);
  }));
  return [...out.values()];
}
