// Pictures of the 2D board and the schematic: a copy of the view's SVG that stands on its own (the styles from the
// page's CSS written into each element, the theme background behind it, framed around the whole drawing), as SVG
// text or drawn into a PNG.

/** Style properties that SVG drawings use; copied from the page into the exported elements. */
const PROPS = [
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
  'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit', 'opacity', 'visibility', 'display', 'color',
  'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'text-anchor', 'dominant-baseline',
  'paint-order', 'stop-color', 'stop-opacity', 'flood-color', 'flood-opacity', 'mix-blend-mode',
];
/** Default values that need not be written. */
const SKIP: Record<string, string> = {
  'fill-opacity': '1', 'stroke-opacity': '1', opacity: '1', visibility: 'visible', 'stroke-dashoffset': '0px',
  'stroke-miterlimit': '4', 'fill-rule': 'nonzero', 'letter-spacing': 'normal', 'font-style': 'normal',
  'dominant-baseline': 'auto', 'paint-order': 'normal', 'mix-blend-mode': 'normal', 'stop-opacity': '1',
  'flood-opacity': '1', 'stroke-dasharray': 'none', display: 'inline',
};
/** Properties that children take from their parent. */
const INHERITED = new Set(PROPS.filter((p) => !['opacity', 'display', 'mix-blend-mode', 'stop-color', 'stop-opacity', 'flood-color', 'flood-opacity'].includes(p)));

export type Picture = { svg: string; width: number; height: number };

/**
 * A stand-alone copy of `svg` showing everything in it (plus `margin` around), `scale` pixels per unit.
 * `drop`: selectors of elements left out (hover marks, the moving current dots, the wire being drawn).
 */
export function picture(svg: SVGSVGElement, opts: { background: string; drop?: string; margin?: number; scale?: number; maxSide?: number }): Picture {
  const { background, drop, margin = 1, maxSide = 4000 } = opts;
  const copy = svg.cloneNode(true) as SVGSVGElement;
  // Styles from the page, element by element (both trees have the same shape).
  const from = [svg, ...svg.querySelectorAll('*')];
  const to = [copy, ...copy.querySelectorAll('*')];
  // Inherited values are written only where they change. A CSS filter (selection outline, drop shadows) is a screen
  // effect and is not copied; filters set as attributes stay.
  const seen = new Map<Element, Record<string, string>>();
  from.forEach((el, k) => {
    const out = to[k] as SVGElement;
    for (const a of ['class', 'role', 'tabindex', 'aria-label', 'data-key', 'data-i']) out.removeAttribute(a);
    if (el.closest('defs') && el.tagName !== 'pattern' && !el.closest('pattern')) return; // filters and gradients keep their attributes
    const cs = getComputedStyle(el);
    const parent = el === svg ? {} : (seen.get(el.parentElement!) ?? {});
    const mine: Record<string, string> = {};
    const style: string[] = [];
    for (const p of PROPS) {
      const v = (mine[p] = cs.getPropertyValue(p));
      if (!v || (INHERITED.has(p) ? parent[p] === v : SKIP[p] === v)) continue;
      if (el === svg && SKIP[p] === v) continue;
      style.push(`${p}:${v}`);
    }
    seen.set(el, mine);
    // Circle radius set from CSS (the schematic's open pins).
    if (el.tagName === 'circle' && cs.getPropertyValue('r')) style.push(`r:${cs.getPropertyValue('r')}`);
    out.setAttribute('style', style.join(';'));
  });
  // Left out: found in the page (the copy has no classes any more), removed from the copy.
  from.forEach((el, k) => (drop && el.matches(drop)) || getComputedStyle(el).display === 'none' ? to[k].remove() : undefined);

  // Frame: the drawing's extent in its own units.
  const ghost = drop ? [...svg.querySelectorAll(drop)] : [];
  const keep = [...svg.children].filter((el) => el.tagName !== 'defs' && !ghost.includes(el)) as SVGGraphicsElement[];
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const el of keep) {
    if (!el.getBBox || el.getAttribute('fill')?.startsWith('url(#sch-grid')) continue; // the grid fills the whole view
    let b: DOMRect;
    try {
      b = el.getBBox();
    } catch {
      continue;
    }
    if (!b.width && !b.height) continue;
    // Elements inside a transformed group: getBBox is in the element's own units, so map its corners.
    const m = el.transform?.baseVal.consolidate()?.matrix;
    const pts = [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]].map(([x, y]) =>
      m ? [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f] : [x, y],
    );
    for (const [x, y] of pts) (x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y));
  }
  if (!Number.isFinite(x0)) [x0, y0, x1, y1] = [0, 0, 10, 10];
  [x0, y0, x1, y1] = [x0 - margin, y0 - margin, x1 + margin, y1 + margin];
  const [w, h] = [x1 - x0, y1 - y0];
  const scale = Math.min(opts.scale ?? 20, maxSide / Math.max(w, h));
  const r = (n: number) => +n.toFixed(3);
  copy.setAttribute('viewBox', `${r(x0)} ${r(y0)} ${r(w)} ${r(h)}`);
  copy.setAttribute('width', String(Math.round(w * scale)));
  copy.setAttribute('height', String(Math.round(h * scale)));
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  // The grid pattern of the schematic covered the old view: make it cover the new one.
  for (const el of copy.querySelectorAll('rect[fill^="url(#sch-grid"]'))
    for (const [k, v] of [['x', x0], ['y', y0], ['width', w], ['height', h]] as const) el.setAttribute(k, String(r(v)));
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  for (const [k, v] of [['x', x0], ['y', y0], ['width', w], ['height', h]] as const) bg.setAttribute(k, String(r(v)));
  bg.setAttribute('fill', background);
  copy.insertBefore(bg, copy.firstChild);
  const text = new XMLSerializer().serializeToString(copy);
  return { svg: `<?xml version="1.0" encoding="UTF-8"?>\n${text}\n`, width: Math.round(w * scale), height: Math.round(h * scale) };
}

/** Draws a picture into a PNG (data URL), `pixelRatio` pixels per SVG pixel. */
export async function toPng(p: Picture, pixelRatio = 2): Promise<string> {
  const url = URL.createObjectURL(new Blob([p.svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(p.width * pixelRatio);
    canvas.height = Math.round(p.height * pixelRatio);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}
