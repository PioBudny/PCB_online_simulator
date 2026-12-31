// Another number of copper layers for a board: what lay on a layer that goes is taken off (tracks, areas); vias go when
// only one side is left.
import { layersOf, type Pcb } from './types';

/** Tracks and areas that would have to go on a board with `n` layers. */
export function collidingLayers(b: Pcb, n: Pcb['layers']) {
  const l = layersOf({ layers: n });
  return b.tracks.filter((t) => !l.includes(t.layer)).length + b.zones.filter((z) => !l.includes(z.layer)).length;
}
export function setLayers(b: Pcb, n: Pcb['layers']): Pcb {
  const l = layersOf({ layers: n });
  return { ...b, layers: n, tracks: b.tracks.filter((t) => l.includes(t.layer)), zones: b.zones.filter((z) => l.includes(z.layer)), vias: n === 1 ? [] : b.vias };
}
