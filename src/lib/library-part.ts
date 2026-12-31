// Turns a symbol and a footprint of KiCad's library into a part for the board: one of the simulator's own parts with that
// footprint when it is one, else an imported part (partfile/format.ts) with an approximate model or none.
import type { KiPin, KiSymbol } from './boards/kicad-lib';
import { KICAD_SOURCE } from './boards/kicad-lib';
import { modelOfSymbol } from './library-models';
import { PART_FORMAT, PART_VERSION, plain, slug, validatePart, type ModelSpec, type PartFile } from './partfile/format';
import { addFootprint, type FpFile } from './pcb/ownfp';
import { footprintFrom } from './pcb/fpgen';
import { fits } from './pcb/footprints';
import { MM } from './pcb/types';
import { PART } from './parts';
import type { Params } from './parts/types';

export type LibPart = { type: string; params: Params; fp?: string } | { file: PartFile };
const numbers = (s: KiSymbol) => s.pins.flatMap((p) => [p.num, ...p.same]);

/** A footprint for a symbol no case was found for: two rows of holes, a grid when there are many. */
export function plainFootprint(s: KiSymbol): FpFile {
  const nums = numbers(s), n = nums.length, one = n < 5;
  const f = footprintFrom(n > 100 ? { layout: 'grid', pins: n, pitch: 0.8, span: 0, long: 0.4, wide: 0.4, drill: 0, heat: 0, height: 1.2 } : { layout: one ? 'row' : 'dual', pins: n, pitch: 2.54, span: n > 24 ? 15.24 : 7.62, long: 1.6, wide: 1.6, drill: 0.8, heat: 0, height: 3.6 }, n > 100 ? `BGA-${n}` : one ? `${n} pins` : `DIP-${n}`);
  const byNumber = [...nums].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return { ...f, pads: f.pads.map((p, k) => ({ ...p, num: byNumber[k] })) };
}

/** The part file of a symbol with a footprint and a model. */
export function partFile(s: KiSymbol, fp: FpFile, model: ModelSpec, source = KICAD_SOURCE): PartFile {
  const main = new Map(s.pins.flatMap((p) => [p.num, ...p.same].map((n) => [n, p.num] as const))), r4 = (x: number) => Math.round(x * MM * 1e4) / 1e4;
  const pins = s.pins.map((p) => pinOf(p, fp)), used = new Set(pins.map((p) => p.id));
  const pads = fp.pads.map((p) => {
    let id = main.get(p.num);
    if (!id) {
      // A pad the symbol does not have: the metal tab, a mounting pad.
      id = p.num && !used.has(p.num) ? p.num : p.num;
      if (!id) for (let k = 1; used.has((id = `NC${k}`)); k++);
      if (!used.has(id)) used.add(id), pins.push({ id, name: p.num ? `pad ${p.num}` : 'mounting pad', x: r4(p.x), y: r4(p.y), does: 'not in the symbol' });
    }
    return { pin: id, x: r4(p.x), y: r4(p.y), w: r4(p.w), h: r4(p.h), shape: p.shape, ...(p.drill && { drill: r4(p.drill) }), ...(p.turn && { turn: p.turn }), ...(p.far && { far: true as const }) };
  });
  // Two pins cannot be at one place: only where a pin has no pad of its own.
  const spots = new Set<string>();
  for (const p of pins) { while (spots.has(`${p.x},${p.y}`)) p.x = +(p.x + 0.01).toFixed(4); spots.add(`${p.x},${p.y}`); }
  const [x0, y0, x1, y1] = fp.body.map(r4), label = plain(s.name, 24);
  return validatePart({
    format: PART_FORMAT, version: PART_VERSION, name: s.name, id: slug(s.name), label, group: 'Imported', description: plain(s.description, 300), source, footprint: fp.name, prefix: /^[A-Z]{1,4}$/.test(s.ref) ? s.ref : 'U',
    pins, pads, body: { preset: 'box', box: [x0, y0, x1, y1], text: label, height: Math.min(8, Math.max(0.2, r4(fp.height))) },
    symbol: { svg: s.svg, at: Object.fromEntries(s.pins.filter((p) => !p.off).map((p) => [p.num, p.at])), body: s.body },
    model,
  });
  function pinOf(p: KiPin, f: FpFile) {
    const pad = f.pads.find((q) => q.num === p.num || p.same.includes(q.num)), does = { input: 'input', output: 'output', bidirectional: 'input and output', tri_state: 'three-state output', passive: '', power_in: 'supply input', power_out: 'supply output', open_collector: 'open-collector output', open_emitter: 'open-emitter output', no_connect: 'not connected' }[p.type];
    return { id: p.num, name: plain(p.name, 60) || p.num, x: pad ? r4(pad.x) : 0, y: pad ? r4(pad.y) : 0, ...(does && { does }) };
  }
}

/** The part for a symbol of KiCad's library `lib` with one of its footprints (none: rows of pins). `kind`: what its model was taken
 *  from; null: it is not simulated, undefined: there is nothing in it to simulate. */
/** `look`: only what it would be, no footprint is kept. */
export function libraryPart(s: KiSymbol, lib: string, footprint?: FpFile, look = false): { part: LibPart; kind?: string | null } {
  const m = modelOfSymbol(s, lib);
  if (m.how === 'own') {
    if (!footprint || look) return { part: { type: m.type, params: m.params }, kind: PART[m.type].name };
    const fp = addFootprint({ ...footprint, pins: m.pins }, false);
    if (fits(m.type, fp)) return { part: { type: m.type, params: m.params, fp }, kind: PART[m.type].name };
    return { part: { type: m.type, params: m.params }, kind: PART[m.type].name };
  }
  return { part: { file: partFile(s, footprint ?? plainFootprint(s), m.how === 'like' ? m.model : { elements: [] }, s.source) }, kind: m.how === 'like' ? m.kind : m.how === 'none' ? null : undefined };
}
