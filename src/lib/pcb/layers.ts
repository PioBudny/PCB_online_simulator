// Another number of copper layers for a board: what lay on a layer that goes is taken off (tracks, areas); vias go when
// only one side is left.
import { tr } from '../i18n';
import { buildsOf, cleanSpan } from './stack';
import { LAYER_NAMES, PRINT_NAMES, layersOf, type Layer, type Pcb, type TextLayer } from './types';

/** What a layer is called on this board: the name it was given, or the usual one. */
export const layerName = (b: Pick<Pcb, 'names'>, l: TextLayer) => (l === 'FS' || l === 'BS' ? tr(PRINT_NAMES[l]) : b.names?.[l] ?? tr(LAYER_NAMES[l]));

/** Tracks and areas that would have to go on a board with `n` layers. */
export function collidingLayers(b: Pcb, n: Pcb['layers']) {
  const l = layersOf({ layers: n });
  return b.tracks.filter((t) => !l.includes(t.layer)).length + b.zones.filter((z) => !l.includes(z.layer)).length;
}
export function setLayers(b: Pcb, n: Pcb['layers']): Pcb {
  const l = layersOf({ layers: n });
  const { stack: old, names, viaTypes, ...rest } = b; // the build is that of the old number of layers; its colors stay
  const kept = Object.fromEntries(Object.entries(names ?? {}).filter(([k]) => l.includes(k as Layer))), usual = buildsOf(n)[0].stack, stack = old && (old.mask || old.finish) ? { ...usual, ...(old.mask && { mask: old.mask }), ...(old.finish && { finish: old.finish }) } : undefined;
  // A via that ends on a layer that goes, goes through the whole board.
  const fit = <T extends { from?: Layer; to?: Layer }>({ from, to, ...v }: T) => ({ ...v, ...cleanSpan({ layers: n }, { from, to }) }) as unknown as T;
  // Texts in copper that is gone become print.
  const texts = b.texts?.map((t) => (t.layer.length > 1 || l.includes(t.layer as Layer) ? t : { ...t, layer: t.layer === 'B' ? ('BS' as const) : ('FS' as const) }));
  return { ...rest, ...(texts && { texts }), layers: n, tracks: b.tracks.filter((t) => l.includes(t.layer)), zones: b.zones.filter((z) => l.includes(z.layer)), vias: n === 1 ? [] : b.vias.map(fit), ...(stack && { stack }), ...(Object.keys(kept).length && { names: kept }), ...(viaTypes?.length && { viaTypes: viaTypes.map(fit) }) };
}
