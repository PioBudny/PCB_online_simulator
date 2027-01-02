// A page for putting the parts on by hand: the parts list beside a drawing of both sides of the board. A click on a line shows its
// parts and a click on a part its line; what is already on is ticked off and kept in the browser. One file, works without a network.
import { fitted, type Circuit, type PartInst, type Pt } from '../circuit';
import { bom, itemText, refList } from '../bom';
import { lang, tr } from '../i18n';
import { PART } from '../parts';
import { area } from '../place';
import { copperOf } from './copper';
import { cutRing, edgeOf } from './edge';
import { offBoard } from './footprints';
import { inside, outline } from './geom';
import { marksOf } from './silk';
import { BIT, toMm } from './types';

const esc = (s: string | number) => String(s).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const n2 = (v: number) => +toMm(v).toFixed(2);
const path = (pts: readonly Pt[], closed = true) => pts.map((p, k) => `${k ? 'L' : 'M'}${n2(p.x)} ${n2(p.y)}`).join('') + (closed ? 'Z' : '');

function side(c: Circuit, s: 'F' | 'B', parts: PartInst[], lineOf: Map<string, number>) {
  const b = c.pcb!, rim = edgeOf(b), on = parts.filter((p) => !!p.side === (s === 'B')), boxes = on.map((p) => area(p));
  if (!on.length) return '';
  const xs = [...rim.ring.map((p) => p.x), ...boxes.flatMap((a) => [a.x0, a.x1])].map(toMm), ys = [...rim.ring.map((p) => p.y), ...boxes.flatMap((a) => [a.y0, a.y1])].map(toMm);
  const [x0, y0] = [Math.min(...xs) - 1, Math.min(...ys) - 1], [w, h] = [Math.max(...xs) + 1 - x0, Math.max(...ys) + 1 - y0];
  const pads = copperOf(c).items.filter((x) => x.kind === 'pad' && x.mask & BIT[s]);
  // The bottom is drawn as it is seen with the board turned over.
  const flip = s === 'B' ? ` transform="matrix(-1 0 0 1 ${(2 * x0 + w).toFixed(2)} 0)"` : '';
  return `<figure><figcaption>${esc(s === 'F' ? tr('Top') : tr('Bottom (seen from below)'))}</figcaption><svg viewBox="${x0.toFixed(2)} ${y0.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)}"><g${flip}>
<path class="board" fill-rule="evenodd" d="${path(rim.ring)}${(b.cuts ?? []).filter((q) => q.pts.some((p) => inside(p, rim.ring))).map((q) => path(cutRing(q))).join('')}"/>
<path class="pad" d="${pads.map((x) => path(outline(x, 0, 24))).join('')}"/>
${on.map((p, k) => {
    const a = boxes[k], up = a.y1 - a.y0 > (a.x1 - a.x0) * 1.3, [cx, cy] = [n2((a.x0 + a.x1) / 2), n2((a.y0 + a.y1) / 2)], long = toMm(up ? a.y1 - a.y0 : a.x1 - a.x0), size = Math.max(0.6, Math.min(2.2, toMm(up ? a.x1 - a.x0 : a.y1 - a.y0) * 0.6, (long / p.id.length) * 1.5));
    return `<g class="part${lineOf.has(p.id) ? '' : ' none'}" data-line="${lineOf.get(p.id) ?? ''}" data-ref="${esc(p.id)}"><rect x="${n2(a.x0)}" y="${n2(a.y0)}" width="${n2(a.x1 - a.x0)}" height="${n2(a.y1 - a.y0)}"/><path d="${marksOf(p).map((l) => path(l, false)).join('')}"/><text font-size="${size.toFixed(2)}" transform="translate(${cx} ${cy})${s === 'B' ? ' scale(-1 1)' : ''}${up ? ' rotate(-90)' : ''}">${esc(p.id)}</text></g>`;
  }).join('\n')}</g></svg></figure>`;
}

/** The page. */
export function assemblyPage(c: Circuit, title: string): string {
  const parts = c.parts.filter((p) => PART[p.type] && !offBoard(p.type) && p.type !== 'hole'), { lines: all, designators } = bom({ ...c, parts });
  const lines = all.filter((l) => l.section === 'parts'), byRef = new Map(lines.flatMap((l, k) => l.refs.map((r) => [r, k] as const)));
  const lineOf = new Map(parts.filter((p) => fitted(c, p)).flatMap((p) => { const k = byRef.get(designators[p.id]); return k === undefined ? [] : [[p.id, k] as const]; }));
  const version = c.pcb?.variants?.find((v) => v.id === c.pcb!.variant)?.name;
  const head = version ? `${title} – ${version}` : title, numbers = lines.some((l) => l.mpn || l.lcsc);
  return `<!DOCTYPE html><html lang="${lang()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(head)}</title><style>
:root { color-scheme: light dark; --bg: light-dark(#fff, #16191d); --fg: light-dark(#1b1f24, #e6e9ec); --line: light-dark(#d5dade, #343b43); --soft: light-dark(#5b6570, #9aa4af); --on: #e8590c; --ok: light-dark(#2b8a3e, #69db7c); }
* { box-sizing: border-box } body { margin: 0; font: 14px system-ui, sans-serif; background: var(--bg); color: var(--fg); display: grid; grid-template: auto 1fr / minmax(20rem, 2fr) 3fr; height: 100vh }
header { grid-column: 1 / -1; display: flex; gap: 1rem; align-items: baseline; padding: .6rem 1rem; border-bottom: 1px solid var(--line) } h1 { font-size: 1.05rem; margin: 0 } header span { color: var(--soft) }
.list { overflow: auto } table { width: 100%; border-collapse: collapse } th, td { text-align: left; padding: .35rem .5rem; border-bottom: 1px solid var(--line); vertical-align: top } th { color: var(--soft); font-weight: 600; position: sticky; top: 0; background: var(--bg) } tbody tr { cursor: pointer } tr.on { background: color-mix(in srgb, var(--on) 18%, transparent) } tr.done td { color: var(--soft) }
.draw { overflow: auto; padding: .5rem; border-left: 1px solid var(--line) } figure { margin: 0 0 1rem } figcaption { color: var(--soft) } svg { width: 100%; max-height: 85vh }
.board { fill: light-dark(#f3f5f4, #20262b); stroke: var(--fg); stroke-width: .2 } .pad { fill: light-dark(#c9a14a, #a88438) }
.part { cursor: pointer } .part rect { fill: transparent; stroke: var(--soft); stroke-width: .12 } .part path { fill: none; stroke: var(--soft); stroke-width: .15 } .part text { text-anchor: middle; dominant-baseline: central; font-family: system-ui, sans-serif; font-weight: 600; fill: var(--fg) }
.part.done rect { fill: color-mix(in srgb, var(--ok) 35%, transparent) } .part.on rect { fill: color-mix(in srgb, var(--on) 60%, transparent); stroke: var(--on) } .none { opacity: .3 }
@media (max-width: 700px) { body { display: block; height: auto } .draw { position: sticky; top: 0; max-height: 45vh; background: var(--bg); border: 0 } .list { overflow: visible } th { position: static } }
</style></head><body><header><h1>${esc(head)}</h1><span id="count"></span></header>
<div class="draw" style="order: 2">${side(c, 'F', parts, lineOf)}${side(c, 'B', parts, lineOf)}</div>
<div class="list"><table><thead><tr><th>✓</th><th>${esc(tr('Qty'))}</th><th>${esc(tr('Designators'))}</th><th>${esc(tr('Description'))}</th><th>${esc(tr('Package'))}</th>${numbers ? `<th>${esc(tr('Part number'))}</th>` : ''}</tr></thead><tbody>
${lines.map((l, k) => `<tr data-line="${k}" data-key="${esc(`${l.item}|${l.refs.join(',')}`)}"><td><input type="checkbox" aria-label="${esc(tr('Put on'))}"></td><td>${l.qty}</td><td>${esc(refList(l.refs))}</td><td>${esc(itemText(l))}</td><td>${esc(tr(l.pkg))}</td>${numbers ? `<td>${esc([l.mpn, l.lcsc].filter(Boolean).join(' · '))}</td>` : ''}</tr>`).join('\n')}
</tbody></table></div><script>
const key = 'assembly:' + document.title, rows = [...document.querySelectorAll('tbody tr')], parts = [...document.querySelectorAll('.part')];
let done = []; try { done = JSON.parse(localStorage.getItem(key)) || [] } catch {}
const mark = () => { let n = 0; for (const r of rows) { const box = r.querySelector('input'); r.classList.toggle('done', box.checked); n += box.checked; for (const p of parts) if (p.dataset.line === r.dataset.line) p.classList.toggle('done', box.checked) } document.getElementById('count').textContent = n + ' / ' + rows.length };
const show = (k) => { for (const x of [...rows, ...parts]) x.classList.toggle('on', k !== '' && x.dataset.line === k) };
for (const r of rows) { const box = r.querySelector('input'); box.checked = done.includes(r.dataset.key); box.onchange = () => { mark(); try { localStorage.setItem(key, JSON.stringify(rows.filter((q) => q.querySelector('input').checked).map((q) => q.dataset.key))) } catch {} }; r.onclick = () => show(r.dataset.line) }
for (const p of parts) p.onclick = () => { show(p.dataset.line); const r = rows[p.dataset.line]; if (r) r.scrollIntoView({ block: 'nearest' }) };
mark();
</script></body></html>`;
}
