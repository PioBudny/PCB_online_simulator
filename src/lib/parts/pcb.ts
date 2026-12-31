// Printed circuit boards drawn from their real design files (Pico, Pico 2, Nano): copper, pads, holes and silkscreen, as SVG
// (2D) and painted on a canvas (the board's top face in 3D). The board data lives in pcb-*.ts (scripts/pcb).

/** A board's top side in part units (pitches, y down). Rows: tracks [x0, y0, x1, y1, width, other], vias
 *  [x, y, r, drill r, other], pads [x, y, w, h, turn°, other, round (1)], holes (plated, with a ring) [x, y, r, drill r, other],
 *  silk [x0, y0, x1, y1, width], texts [text, x, y, height, turn° (clockwise), anchor], parts [ref, x0, y0, x1, y1, …]
 *  (the extent of each part's pads). `pour`: copper areas, each a list of rings (holes in it included, even-odd).
 *  `iso`: the pour is one plain area that keeps this clearance from copper of other nets (`other` = 1); without it
 *  the areas already have their voids.
 *  A board whose file has shapes instead of rows (the Pico 2) gives closed rings: `edge` its outline with the half
 *  holes at its edges, `bare` openings in the solder mask,
 *  `gold` pads (each a list of rings, holes in it included), `drills` holes and `print` silkscreen (like `gold`). */
export type Pcb = {
  outline: [x0: number, y0: number, x1: number, y1: number, r: number];
  iso?: number;
  pour: [number, number][][][];
  tracks: number[][];
  vias: number[][];
  pads: number[][];
  holes: number[][];
  silk: number[][];
  texts: [string, number, number, number, number, string][];
  parts: [string, number, number, number, number, ...(string | number)[]][];
  edge?: [number, number][];
  bare?: [number, number][][];
  gold?: [number, number][][][];
  drills?: [number, number][][];
  print?: [number, number][][][];
};

/** mask: the board under the solder mask; copper: copper seen through the mask; pad: bare copper (gold); drill: a
 *  hole's inside; silk: the white print. */
export type PcbColors = { mask: string; copper: string; pad: string; drill: string; silk: string };

/** One drawn layer: an SVG path, filled or stroked with round ends. */
export type Layer = { d: string; fill?: string; stroke?: string; width?: number; evenodd?: boolean };

const f = (v: number) => +v.toFixed(3);
export const circle = (x: number, y: number, r: number) => `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`;
const poly = (pts: [number, number][]) => 'M' + pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L') + 'Z';
/** A w × h rectangle centered at (x, y), turned by `deg`, grown by `grow` on every side. */
const rect = (x: number, y: number, w: number, h: number, deg: number, grow = 0) => {
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  const [a, b] = [w / 2 + grow, h / 2 + grow];
  return poly(([[-a, -b], [a, -b], [a, b], [-a, b]] as [number, number][]).map(([u, v]) => [x + u * c - v * s, y + u * s + v * c]));
};
const roundRect = ([x0, y0, x1, y1, r]: Pcb['outline']) =>
  `M${f(x0 + r)} ${f(y0)}H${f(x1 - r)}A${f(r)} ${f(r)} 0 0 1 ${f(x1)} ${f(y0 + r)}V${f(y1 - r)}A${f(r)} ${f(r)} 0 0 1 ${f(x1 - r)} ${f(y1)}` +
  `H${f(x0 + r)}A${f(r)} ${f(r)} 0 0 1 ${f(x0)} ${f(y1 - r)}V${f(y0 + r)}A${f(r)} ${f(r)} 0 0 1 ${f(x0 + r)} ${f(y0)}Z`;

/** Lines grouped by width: one stroked layer per width. */
export function strokes(rows: number[][], color: string, grow = 0): Layer[] {
  const by = new Map<number, string>();
  for (const [x0, y0, x1, y1, w] of rows) by.set(w, (by.get(w) ?? '') + `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`);
  return [...by].map(([w, d]) => ({ d, stroke: color, width: w + 2 * grow }));
}

const pad = ([x, y, w, h, t, , round]: number[], grow = 0) => (round ? circle(x, y, Math.min(w, h) / 2 + grow) : rect(x, y, w, h, t, grow));

/** Square pads cut at the board's edge (pads that run over it: castellated edges). */
function cut(b: Pcb): number[][] {
  const [ox0, oy0, ox1, oy1] = b.outline;
  return b.pads.map((p) => {
    const [x, y, w, h, t] = p;
    if (t || p[6]) return p;
    const [x0, y0, x1, y1] = [Math.max(ox0, x - w / 2), Math.max(oy0, y - h / 2), Math.min(ox1, x + w / 2), Math.min(oy1, y + h / 2)];
    return [(x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0, 0, ...p.slice(5)];
  });
}

/** The board itself where nothing covers it. */
const BARE = '#a8a06a';

/** The board's layers, bottom first. */
export function pcbLayers(board: Pcb, c: PcbColors): Layer[] {
  const b = { ...board, pads: cut(board) };
  const out: Layer[] = [{ d: roundRect(b.outline), fill: b.edge ? c.drill : c.mask }];
  if (b.edge) out.push({ d: poly(b.edge), fill: c.mask });
  out.push({ d: b.pour.map((rings) => rings.map(poly).join('')).join(''), fill: c.copper, evenodd: true });
  if (b.iso) {
    // Clearance cut out of the pour round copper of other nets (the pour's own net joins it).
    const g = b.iso;
    const other = (r: number[]) => r[r.length - 1] === 1;
    out.push(...strokes(b.tracks.filter(other), c.mask, g));
    const d = b.vias.filter(other).map(([x, y, r]) => circle(x, y, r + g)).join('') +
      b.holes.filter(other).map(([x, y, r]) => circle(x, y, r + g)).join('') +
      b.pads.filter((p) => p[5] === 1).map((p) => pad(p, g)).join('');
    out.push({ d, fill: c.mask });
  }
  out.push(...strokes(b.tracks, c.copper));
  out.push({ d: b.vias.map(([x, y, r]) => circle(x, y, r)).join(''), fill: c.copper });
  out.push({ d: b.pads.map((p) => pad(p)).join('') + b.holes.map(([x, y, r]) => circle(x, y, r)).join(''), fill: c.pad });
  out.push({ d: b.vias.map(([x, y, , r]) => circle(x, y, r)).join('') + b.holes.map(([x, y, , r]) => circle(x, y, r)).join(''), fill: c.drill });
  const rings = (r: [number, number][][] = []) => r.map(poly).join('');
  out.push({ d: rings(b.bare), fill: BARE });
  out.push({ d: rings(b.gold?.flat()), fill: c.pad, evenodd: true });
  out.push({ d: rings(b.drills), fill: c.drill });
  out.push({ d: rings(b.print?.flat()), fill: c.silk, evenodd: true });
  out.push(...strokes(b.silk, c.silk));
  return out.filter((l) => l.d);
}

const FONT = 'Arial, Helvetica, sans-serif';
/** A font size whose capital letters are about `h` high (narrow enough for the boards' tight labels). */
const em = (h: number) => h / 0.9;

/** Layers as SVG. */
export const svgLayers = (layers: Layer[]) => layers.map((l) => l.fill
    ? `<path d="${l.d}" fill="${l.fill}"${l.evenodd ? ' fill-rule="evenodd"' : ''}/>`
    : `<path d="${l.d}" fill="none" stroke="${l.stroke}" stroke-width="${f(l.width!)}" stroke-linecap="round"/>`).join('');

/** The board as SVG. */
export function pcbSvg(b: Pcb, c: PcbColors): string {
  const texts = b.texts.map(([s, x, y, h, t, anchor]) =>
    `<text x="${x}" y="${y}" font-size="${f(em(h))}" fill="${c.silk}" text-anchor="${anchor}" font-family="${FONT}"${t ? ` transform="rotate(${t} ${x} ${y})"` : ''}>${s}</text>`);
  return svgLayers(pcbLayers(b, c)) + texts.join('');
}

/** Layers painted on a canvas whose units are part units. */
export function paintLayers(g: CanvasRenderingContext2D, layers: Layer[]) {
  g.lineCap = 'round';
  for (const l of layers) {
    const p = new Path2D(l.d);
    if (l.fill) {
      g.fillStyle = l.fill;
      g.fill(p, l.evenodd ? 'evenodd' : 'nonzero');
    } else {
      g.strokeStyle = l.stroke!;
      g.lineWidth = l.width!;
      g.stroke(p);
    }
  }
}

/** The board painted on a canvas whose units are part units. */
export function paintPcb(g: CanvasRenderingContext2D, b: Pcb, c: PcbColors) {
  paintLayers(g, pcbLayers(b, c));
  g.fillStyle = c.silk;
  for (const [s, x, y, h, t, anchor] of b.texts) {
    g.save();
    g.translate(x, y);
    g.rotate((t * Math.PI) / 180);
    // Canvas text is drawn at a larger scale: small fonts are rounded to whole pixels.
    g.scale(0.01, 0.01);
    g.font = `${em(h) * 100}px ${FONT}`;
    g.textAlign = anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left';
    g.textBaseline = 'alphabetic';
    g.fillText(s, 0, 0);
    g.restore();
  }
}

/** Painters for the printed top of a box (a `paint` id in a 3D model): each draws in part units. */
export const PAINT = new Map<string, (g: CanvasRenderingContext2D) => void>();
