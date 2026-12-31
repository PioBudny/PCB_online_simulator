// Symbols drawn by hand (PartEditor.svelte): shapes and pins as data, the SVG fragment made of them, and back. What belongs to the
// pins (leads, names, numbers) is in one group, `<g class="pins">`, so that it can be made anew when a pin moves.
import type { Pt } from '../circuit';
import type { SymPin } from './symbols';
import { marks, type Mark } from './shapes';

/** `at`: the end on the grid and the way it points; `len`: its lead, towards the body. */
export type DrawnPin = { num: string; name: string; at: SymPin; len: number };
export type Drawing = { shapes: Mark[]; pins: DrawnPin[] };

const r3 = (x: number) => +x.toFixed(3) || 0;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function shapeSvg(m: Mark): string {
  if (m.kind === 'text') return `<text x="${r3(m.at.x)}" y="${r3(m.at.y)}" text-anchor="${m.anchor}" font-size="${r3(m.size)}">${esc(m.text)}</text>`;
  const look = `${m.fill ? ' class="fill"' : ''}${m.w ? ` stroke-width="${r3(m.w)}"` : ''}`;
  if (m.kind === 'circle') return `<circle${look} cx="${r3(m.at.x)}" cy="${r3(m.at.y)}" r="${r3(m.r)}"/>`;
  return `<path${look} d="M${m.pts.map((p) => `${r3(p.x)} ${r3(p.y)}`).join('L')}${m.closed ? 'Z' : ''}"${m.dash ? ' stroke-dasharray="0.3 0.2"' : ''}/>`;
}
/** The lead of a pin, its name inside the body and its number over the lead. */
export function pinSvg(p: DrawnPin, names = true): string {
  const [x, y, dx, dy] = p.at, inner = { x: x - dx * p.len, y: y - dy * p.len };
  return (p.len > 0.02 ? `<path d="M${x} ${y}L${r3(inner.x)} ${r3(inner.y)}"/>` : '')
    + (names && p.name ? dx ? `<text x="${r3(inner.x - dx * 0.18)}" y="${r3(inner.y + 0.17)}" text-anchor="${dx < 0 ? 'start' : 'end'}" font-size="0.48">${esc(p.name)}</text>` : `<text x="${r3(inner.x)}" y="${r3(inner.y - dy * 0.35 + (dy > 0 ? 0 : 0.35))}" text-anchor="middle" font-size="0.48">${esc(p.name)}</text>` : '')
    + (names && p.len > 0.4 ? dx ? `<text x="${r3((x + inner.x) / 2)}" y="${r3(y - 0.12)}" text-anchor="middle" font-size="0.4">${esc(p.num)}</text>` : `<text x="${r3(x + 0.12)}" y="${r3((y + inner.y) / 2 + 0.14)}" text-anchor="start" font-size="0.4">${esc(p.num)}</text>` : '');
}
export const drawingSvg = (d: Drawing) => `${d.shapes.map(shapeSvg).join('')}<g class="pins">${d.pins.map((p) => pinSvg(p)).join('')}</g>`;

/** The box round the shapes (without the pins): the body of the symbol. */
export function bodyOf(d: Drawing): [number, number, number, number] {
  const pts: Pt[] = d.shapes.flatMap((m) => (m.kind === 'line' ? m.pts : m.kind === 'circle' ? [{ x: m.at.x - m.r, y: m.at.y - m.r }, { x: m.at.x + m.r, y: m.at.y + m.r }] : []));
  if (!pts.length) pts.push(...d.pins.map((p) => ({ x: p.at[0] - p.at[2] * p.len, y: p.at[1] - p.at[3] * p.len })), { x: 0, y: 0 });
  const b = [Math.min(...pts.map((p) => p.x)), Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.y))];
  for (const i of [0, 1]) if (b[i + 2] - b[i] < 0.4) (b[i] -= 0.2), (b[i + 2] += 0.2);
  return b.map(r3) as [number, number, number, number];
}

/** The shapes and pins of a symbol made here or read from a library. */
export function readDrawing(svg: string, at: Record<string, SymPin>, name: (pin: string) => string): Drawing {
  const own = /<g class="pins">([^]*?)<\/g>/.exec(svg)?.[1] ?? '', leads = marks(own).filter((m) => m.kind === 'line');
  return {
    shapes: marks(svg.replace(/<g class="pins">[^]*?<\/g>/g, '')),
    pins: Object.entries(at).map(([num, p]) => {
      const lead = leads.find((m) => m.pts[0].x === p[0] && m.pts[0].y === p[1]);
      return { num, name: name(num), at: [...p] as SymPin, len: lead ? Math.hypot(lead.pts[1].x - p[0], lead.pts[1].y - p[1]) : 0 };
    }),
  };
}

/** A box with its pins on the sides they are given: the symbol to begin with. */
export function boxDrawing(pins: { num: string; name: string; side: 'l' | 'r' | 't' | 'b' }[]): Drawing {
  const of = (s: string) => pins.filter((p) => p.side === s), long = (l: typeof pins) => Math.max(0, ...l.map((p) => p.name.length)) * 0.3;
  const [l, r, t, b] = ['l', 'r', 't', 'b'].map(of), rows = Math.max(l.length, r.length, 1), cols = Math.max(t.length, b.length);
  const w = Math.max(4, Math.ceil((long(l) + long(r) + 1.2) / 2) * 2, cols * 2 + 2), h = rows + 1 + (t.length ? 1 : 0) + (b.length ? 1 : 0), x1 = w / 2, top = -Math.ceil(h / 2), first = top + 1 + (t.length ? 1 : 0);
  const across = (k: number, n: number) => (k - Math.floor((n - 1) / 2)) * 2;
  return {
    shapes: [{ kind: 'line', pts: [{ x: -x1, y: top }, { x: x1, y: top }, { x: x1, y: top + h }, { x: -x1, y: top + h }], closed: true, fill: false }],
    pins: [
      ...l.map((p, k): DrawnPin => ({ num: p.num, name: p.name, at: [-x1 - 2, first + k, -1, 0], len: 2 })), ...r.map((p, k): DrawnPin => ({ num: p.num, name: p.name, at: [x1 + 2, first + k, 1, 0], len: 2 })),
      ...t.map((p, k): DrawnPin => ({ num: p.num, name: p.name, at: [across(k, t.length), top - 2, 0, -1], len: 2 })), ...b.map((p, k): DrawnPin => ({ num: p.num, name: p.name, at: [across(k, b.length), top + h + 2, 0, 1], len: 2 })),
    ],
  };
}
