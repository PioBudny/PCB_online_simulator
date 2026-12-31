// Against interference: rows of vias that join ground copper of several layers (along the edge, along a track, over the
// board), guard tracks of ground beside a track, and what is worth a second look: signals without ground copper under
// them, changes of the layer without a ground via near, chips without a capacitor close by.
import type { Circuit, Pt } from '../circuit';
import { tr } from '../i18n';
import { PART } from '../parts';
import { copperOf, covers, type Copper } from './copper';
import { edgeOf } from './edge';
import { offBoard } from './footprints';
import { at, dist, gap, pathLength } from './geom';
import { beside } from './pair';
import { chainOf, type Line, type Plan } from './router';
import { Space } from './search';
import { BIT, classOf, layersOf, mm, snap, toMm, type Layer, type Net, type Pcb } from './types';

/** The ground net of a board: by its name, else the one copper areas are of. */
export function groundOf(b: Pcb): Net | undefined {
  return b.nets.find((n) => /^(gnd|vss|0 ?v|ground|masa)$/i.test(n.name)) ?? b.nets.find((n) => /gnd/i.test(n.name)) ?? b.nets.find((n) => n.cls === 'power' && b.zones.some((z) => z.net === n.id));
}
export const nodesOf = (cu: Copper, net: string) => new Set([...cu.nets].filter(([, s]) => s.has(net)).map(([n]) => n));
const plain = (add: Line[], vias: Plan['vias'], end: Pt): Plan => ({ ok: true, add, vias, moved: [], remove: [], hits: [], end });

/** A look at the ground copper: on which layers it covers a place. */
function ground(c: Circuit, cu: Copper, net: string) {
  const own = nodesOf(cu, net), areas = cu.areas.filter((a) => own.has(a.node));
  return { own, areas, mask: (p: Pt) => areas.reduce((m, a) => (!(m & a.layer) && covers(a.fill, p) ? m | a.layer : m), 0) };
}
const bits = (m: number) => { let n = 0; for (; m; m &= m - 1) n++; return n; };

/** Vias at some places that join the ground copper of at least two layers there, as far as there is room. */
function vias(c: Circuit, net: Net, places: Pt[], apart: number, least = 2): Plan['vias'] {
  const b = c.pcb!, cu = copperOf(c), g = ground(c, cu, net.id), k = classOf(b, net), d = snap(mm(k.via)), h = snap(mm(k.drill)), space = new Space(c, g.own), out: Plan['vias'] = [];
  const old = cu.items.filter((x) => x.hole && g.own.has(cu.node.get(x.ref)!)).map((x) => x.c);
  for (const q of places) {
    const p = { x: snap(q.x), y: snap(q.y) };
    if (bits(g.mask(p)) < least || [...old, ...out].some((o) => dist(o, p) < apart) || space.viaHits(p, d, h)?.length !== 0) continue;
    // Not into a pad of its own: solder would run through it.
    if (cu.items.some((x) => x.kind === 'pad' && gap({ pts: [p], r: d / 2 }, x) < mm(0.1))) continue;
    out.push({ ...p, d, h, net: net.id });
  }
  return out;
}
/** Places along a line, a step apart. */
function along(pts: Pt[], step: number, closed = false): Pt[] {
  const l = closed ? [...pts, pts[0]] : pts, total = pathLength(l), n = Math.max(1, Math.round(total / step)), out: Pt[] = [];
  let k = 1, done = 0;
  for (let i = 0; i <= (closed ? n - 1 : n); i++) {
    const want = (total * i) / n;
    while (k < l.length - 1 && done + dist(l[k - 1], l[k]) < want - 1e-9) done += dist(l[k - 1], l[k++]);
    out.push(at(l[k - 1], l[k], Math.min(1, (want - done) / (dist(l[k - 1], l[k]) || 1))));
  }
  return out;
}

export type Stitch = { along: 'edge' | 'board' | { track: string }; step: number };
/** A row (or a field) of vias to ground, `step` mm apart; no vias: there is no room, or no ground copper on two layers. */
export function stitch(c: Circuit, net: Net, o: Stitch): Plan {
  const b = c.pcb!, step = mm(o.step), k = classOf(b, net), r = mm(k.via) / 2, places: Pt[] = [];
  if (o.along === 'edge') {
    // Its outline pulled in: as near the edge as the ground copper lets a via be.
    const e = edgeOf(b), inset = mm(b.rules.edge) + r + mm(0.15);
    for (const p of along(e.ring, step / 4, true)) for (let n = 0; n < 16; n++) {
      const a = (n * Math.PI) / 8, q = { x: p.x + Math.cos(a) * inset, y: p.y + Math.sin(a) * inset };
      if (e.has(q) && Math.abs(e.room({ pts: [q], r: 0 }) - inset) < 0.02) { places.push(q); break; }
    }
  } else if (o.along === 'board') {
    for (let y = step / 2; y < b.h; y += step) for (let x = step / 2; x < b.w; x += step) places.push({ x, y });
  } else {
    const ch = chainOf(copperOf(c), o.along.track);
    if (!ch) return plain([], [], { x: 0, y: 0 });
    // Each side by itself: the two rows stand closer together than a step.
    const rows = [1, -1].map((s) => vias(c, net, [0.1, 0.6].flatMap((extra) => { const l = beside(ch.pts, s * (ch.w / 2 + mm(Math.max(k.clear, b.rules.clear, 0.2)) + r + mm(extra))); return l ? along(l, step) : []; }), step * 0.75));
    return plain([], rows.flat(), { x: 0, y: 0 });
  }
  return plain([], vias(c, net, places, step * 0.75), { x: 0, y: 0 });
}

/** Ground tracks on both sides of a track, held by vias to ground copper of other layers; empty when there is no room. */
export function guard(c: Circuit, track: string, net: Net, step: number): Plan {
  const b = c.pcb!, cu = copperOf(c), ch = chainOf(cu, track), k = classOf(b, net), w = snap(mm(b.rules.track)), g = ground(c, cu, net.id), space = new Space(c, g.own), bit = ch ? BIT[ch.layer] : 0;
  const lines: Line[] = [], holes: Plan['vias'] = [];
  if (!ch || g.own.has(ch.node)) return plain([], [], { x: 0, y: 0 });
  const need = Math.max(cu.clear.get(ch.node) ?? cu.usual, mm(k.clear)), off = ch.w / 2 + need + Math.max(w, mm(k.via)) / 2 + 2e-3;
  for (const s of [1, -1]) {
    const l = beside(ch.pts, s * off);
    if (!l) continue;
    // The pieces of the line where there is room, as runs of points close together.
    const fine: Pt[] = [];
    for (let i = 1; i < l.length; i++) { const n = Math.max(1, Math.ceil(dist(l[i - 1], l[i]) / 0.1)); for (let j = i === 1 ? 0 : 1; j <= n; j++) fine.push(j === n ? l[i] : j ? at(l[i - 1], l[i], j / n) : l[i - 1]); }
    let run: Pt[] = [];
    const end = () => {
      if (pathLength(run) > mm(2.5)) {
        const v = vias(c, net, along(run, mm(step)), mm(step) * 0.6, 1).filter((p) => !holes.some((q) => dist(p, q) < 1.5 * p.d));
        // Ground copper on the same layer holds it too, but a guard joined to nothing would be an antenna.
        if (v.length || run.some((p) => g.areas.some((a) => a.layer === bit && covers(a.fill, p)))) {
          for (let i = 1, from = 0; i < run.length; i++) if (i === run.length - 1 || !straight(run[from], run[i], run[i + 1])) { lines.push({ layer: ch.layer, w, a: snapped(run[from]), b: snapped(run[i]) }); from = i; }
          holes.push(...v);
        }
      }
      run = [];
    };
    for (let i = 0; i < fine.length; i++) {
      if (i && run.length && space.free(fine[i - 1], fine[i], w, bit)) run.push(fine[i]);
      else { end(); if (space.free(fine[i], fine[i], w, bit)) run = [fine[i]]; }
    }
    end();
  }
  return plain(lines, holes, { x: 0, y: 0 });
}
const snapped = (p: Pt) => ({ x: snap(p.x), y: snap(p.y) });
const straight = (a: Pt, b: Pt, c: Pt) => Math.abs((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)) < 1e-6 * (1 + dist(a, b));

export type EmcRule = 'noground' | 'gap' | 'return' | 'edge' | 'cap';
export type Finding = { rule: EmcRule; at: Pt; refs: string[]; net?: string; value?: number };
const found = new WeakMap<Copper, Finding[]>();

/** What is worth a second look; not errors: slow circuits work all the same. */
export function emc(c: Circuit): Finding[] {
  const b = c.pcb!, cu = copperOf(c), known = found.get(cu);
  if (known) return known;
  const out: Finding[] = [], gnd = groundOf(b), power = new Set(b.nets.filter((n) => n.cls === 'power' || n === gnd).map((n) => n.id)), all = layersOf(b);
  found.set(cu, out);
  const netOf = (ref: string) => { const id = [...(cu.nets.get(cu.node.get(ref)!) ?? [])][0]; return id ? b.nets.find((n) => n.id === id) : undefined; };
  const signals = b.tracks.filter((t) => { const n = netOf(t.id); return n && !power.has(n.id); });
  // Copper areas of ground or a supply carry a signal's current back, on the layer next to it.
  const back = cu.areas.filter((a) => [...(cu.nets.get(a.node) ?? [])].some((n) => power.has(n)));
  if (!back.length) { if (signals.length) out.push({ rule: 'noground', at: { x: b.w / 2, y: b.h / 2 }, refs: [] }); }
  else {
    const near = (l: Layer) => { const k = all.indexOf(l); return back.filter((a) => (k > 0 && a.layer === BIT[all[k - 1]]) || (k + 1 < all.length && a.layer === BIT[all[k + 1]])); };
    const under = new Map(all.map((l) => [l, near(l)])), pads = cu.items.filter((x) => x.kind === 'pad' || x.kind === 'via');
    // Runs without copper under them, by net and layer; those that touch are one.
    const runs: { net: Net; layer: Layer; pts: Pt[]; mm: number; ref: string }[] = [];
    for (const t of signals) {
      const areas = under.get(t.layer)!, n = Math.max(1, Math.ceil(dist(t.a, t.b) / 0.2)), net = netOf(t.id)!;
      let pts: Pt[] = [];
      const end = () => { if (pts.length > 1) runs.push({ net, layer: t.layer, pts, mm: toMm(pathLength(pts)), ref: t.id }); pts = []; };
      for (let k = 0; k <= n; k++) { const p = at(t.a, t.b, k / n); if (areas.some((a) => covers(a.fill, p)) || pads.some((x) => x.hole && cu.node.get(x.ref) === cu.node.get(t.id) && dist(x.c, p) < x.r + mm(b.rules.clear) + 0.1)) end(); else pts.push(p); }
      end();
    }
    for (let again = true; again; ) {
      again = false;
      for (let i = 0; i < runs.length && !again; i++) for (let j = 0; j < i; j++) {
        const [p, q] = [runs[i], runs[j]];
        if (p.net !== q.net || p.layer !== q.layer || ![p.pts[0], p.pts.at(-1)!].some((e) => [q.pts[0], q.pts.at(-1)!].some((f) => dist(e, f) < 0.02))) continue;
        q.mm += p.mm;
        if (p.pts.length > q.pts.length) (q.ref = p.ref), ([q.pts, p.pts] = [p.pts, q.pts]);
        runs.splice(i, 1);
        again = true;
        break;
      }
    }
    for (const r of runs) if (r.mm > 4) out.push({ rule: 'gap', at: r.pts[r.pts.length >> 1], refs: [r.ref], net: r.net.name, value: r.mm });
    // A signal that changes the layer: its return current needs a way beside it.
    if (gnd && all.length > 1) {
      const own = nodesOf(cu, gnd.id), ways = pads.filter((x) => x.hole && own.has(cu.node.get(x.ref)!));
      for (const v of b.vias) { const n = netOf(v.id); if (n && !power.has(n.id) && !ways.some((x) => dist(x.c, v) < mm(4))) out.push({ rule: 'return', at: v, refs: [v.id], net: n.name }); }
    }
  }
  // Long signals close along the edge radiate from there.
  const rim = edgeOf(b);
  for (const t of signals) { const d = toMm(Math.min(rim.room({ pts: [t.a], r: t.w / 2 }), rim.room({ pts: [t.b], r: t.w / 2 }))); if (toMm(dist(t.a, t.b)) > 10 && toMm(rim.room({ pts: [at(t.a, t.b, 0.5)], r: t.w / 2 })) < 1.5 && d < 1.5) out.push({ rule: 'edge', at: at(t.a, t.b, 0.5), refs: [t.id], net: netOf(t.id)!.name, value: d }); }
  // Chips: a capacitor between their supply and ground, close to the supply pin.
  if (gnd) {
    const want = (ref: string) => cu.want.get(ref), caps = c.parts.filter((p) => /capacitor|electrolytic|tantalum/.test(p.type)), pad = (ref: string) => cu.items.find((x) => x.kind === 'pad' && x.ref === ref);
    for (const p of c.parts) {
      const def = PART[p.type];
      if (!def || offBoard(p.type) || !['Digital', 'Integrated circuits'].includes(def.group)) continue;
      const pins = def.pins.map((q) => `${p.id}.${q.id}`);
      if (!pins.some((r) => want(r) === gnd)) continue;
      const supply = pins.filter((r) => { const n = want(r); return n && n !== gnd && n.cls === 'power'; });
      for (const r of supply.slice(0, 1)) {
        const from = pad(r);
        if (!from) continue;
        const best = Math.min(Infinity, ...caps.flatMap((k) => { const l = PART[k.type].pins.map((q) => `${k.id}.${q.id}`), on = l.find((q) => want(q) === want(r)); const to = on && l.some((q) => want(q) === gnd) && pad(on); return to ? [toMm(gap(from, to))] : []; }));
        if (best > 8) out.push({ rule: 'cap', at: from.c, refs: [p.id, r], ...(Number.isFinite(best) && { value: best }) });
      }
    }
  }
  return out;
}

export function emcText(f: Finding): { text: string; fix: string } {
  const n = (x = 0) => `${x.toFixed(1)} mm`;
  switch (f.rule) {
    case 'noground': return { text: tr('The board has no copper area of ground or a supply.'), fix: tr('Fill a layer with ground (Z): signals then have a short way back, which keeps interference low.') };
    case 'gap': return { text: tr`${f.net ?? ''} runs ${n(f.value)} without ground copper on the next layer.`, fix: tr('Lead it where the ground copper is whole, or lead the track that cuts the copper another way.') };
    case 'return': return { text: tr`${f.net ?? ''} changes the layer, and no ground via is within 4 mm.`, fix: tr('Put a ground via beside it: its return current changes the layer there too.') };
    case 'edge': return { text: tr`${f.net ?? ''} runs ${n(f.value)} from the edge of the board.`, fix: tr('Lead it further in, or put ground copper with a row of vias between it and the edge.') };
    case 'cap': return { text: f.value === undefined ? tr`${f.refs[0]} has no capacitor between its supply and ground.` : tr`The nearest capacitor on the supply of ${f.refs[0]} is ${n(f.value)} away.`, fix: tr('Put 100 nF between supply and ground right at the chip.') };
  }
}
