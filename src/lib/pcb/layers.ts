// Another number of copper layers for a board: what lay on a layer that goes is taken off (tracks, areas); vias go when
// only one side is left.
import { layersOf, type Layer, type Pcb } from './types';

/** Tracks and areas that would have to go on a board with `n` layers. */
export function collidingLayers(b: Pcb, n: Pcb['layers']) {
  const l = layersOf({ layers: n });
  return b.tracks.filter((t) => !l.includes(t.layer)).length + b.zones.filter((z) => !l.includes(z.layer)).length;
}
export function setLayers(b: Pcb, n: Pcb['layers']): Pcb {
  const l = layersOf({ layers: n });
  const { stack: _, ...rest } = b; // the build is that of the old number of layers
  // Texts in copper that is gone become print.
  const texts = b.texts?.map((t) => (t.layer.length > 1 || l.includes(t.layer as Layer) ? t : { ...t, layer: t.layer === 'B' ? ('BS' as const) : ('FS' as const) }));
  return { ...rest, ...(texts && { texts }), layers: n, tracks: b.tracks.filter((t) => l.includes(t.layer)), zones: b.zones.filter((z) => l.includes(z.layer)), vias: n === 1 ? [] : b.vias };
}
