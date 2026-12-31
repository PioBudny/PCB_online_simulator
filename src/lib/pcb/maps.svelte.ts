// The two maps laid over the board, temperature and voltage lost along a net, as they are shown: worked out again now and
// then from the running simulation, with their pictures.
import type { Circuit } from '../circuit';
import type { Result } from '../simulate';
import { dropMap, padFlows, type DropMap } from './drop';
import { picture } from './raster';
import { heatMap, smooth, sourcesOf, type HeatMap, type Sources } from './thermal';
import type { Layer } from './types';

export class Maps {
  heat = $state.raw<(HeatMap & { url: string; top: number; ambient: number }) | null>(null);
  drop = $state.raw<(DropMap & { net: string; urls: [Layer, string][] }) | null>(null);
  /** The chosen net; empty: ground, else the first supply. */
  net = $state('');
  private sources: Sources | null = null;
  private of = '';

  /** The net whose map is shown. */
  shown(c: Circuit) {
    const l = c.pcb!.nets;
    return l.find((n) => n.id === this.net) ?? l.find((n) => /^(gnd|vss|0 ?v|ground)$/i.test(n.name)) ?? l.find((n) => n.cls === 'power') ?? l[0];
  }
  temperature(c: Circuit, r: Result, ambient: number) {
    const key = c.parts.map((p) => p.id).join();
    if (key !== this.of) (this.of = key), (this.sources = null);
    this.sources = smooth(this.sources, sourcesOf(c, r), 0.25);
    const m = heatMap(c, this.sources, ambient), top = Math.max(ambient + 10, m.max);
    this.heat = { ...m, top, ambient, url: picture(m.grid, (k) => (Number.isNaN(m.t[k]) ? -1 : (m.t[k] - ambient) / (top - ambient))) };
  }
  voltage(c: Circuit, r: Result) {
    const net = this.shown(c), into = padFlows(c, r);
    // The piece of the net that carries the most.
    const ref = net && [...net.pins].sort((p, q) => Math.abs(into[q] ?? 0) - Math.abs(into[p] ?? 0))[0], m = ref ? dropMap(c, ref, into) : null;
    this.drop = m && net ? { ...m, net: net.name, urls: [...m.areas].map(([l, a]) => [l, picture(m.grid, (k) => (Number.isNaN(a[k]) ? -1 : a[k] / (m.max || 1)))]) } : null;
  }
}
