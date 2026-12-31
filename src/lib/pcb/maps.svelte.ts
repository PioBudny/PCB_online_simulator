// The maps laid over the board, temperature, voltage lost along a net, current density and the field with its lines, as they are shown: worked out again now and
// then from the running simulation, with their pictures.
import type { Circuit } from '../circuit';
import type { Result } from '../simulate';
import { densityMap, dropMap, padFlows, type DensityMap, type DropMap } from './drop';
import { electric, fieldLines, magneticOf, piecesOf, planeOf, spacing, type View } from './field';
import { picture } from './raster';
import { heatMap, smooth, sourcesOf, type HeatMap, type Sources } from './thermal';
import type { Layer } from './types';
import { copperOf } from './copper';
import type { Pt } from '../circuit';

export type FieldKind = 'magnetic' | 'electric';
/** `max` in T or V/m; `apart`: how far apart the lines are. */
export type FieldMap = { kind: FieldKind; url: string; w: number; h: number; max: number; lines: Pt[][]; apart: number };

export class Maps {
  heat = $state.raw<(HeatMap & { url: string; top: number; ambient: number }) | null>(null);
  drop = $state.raw<(DropMap & { net: string; urls: [Layer, string][] }) | null>(null);
  density = $state.raw<(DensityMap & { urls: [Layer, string][] }) | null>(null);
  field = $state.raw<FieldMap | null>(null);
  private fieldOf = '';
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
  /** The field over the side looked at; worked out again only when its currents or voltages changed. */
  lines(c: Circuit, r: Result, kind: FieldKind, o: View & { fast: boolean }) {
    const pieces = kind === 'magnetic' ? piecesOf(c, r, o) : [], volts = kind === 'electric' ? [...copperOf(c).members.keys()].map((n) => r.v[n] ?? 0) : [];
    // Two and a half digits of the largest value: less is not seen.
    const now = pieces.length ? pieces.map((p) => p.i) : volts, top = now.reduce((m, x) => Math.max(m, Math.abs(x)), 0) || 1;
    const key = [kind, o.height, o.below, o.fast, top.toPrecision(2), now.map((x) => Math.round((x / top) * 300)).join()].join('|');
    if (this.field && key === this.fieldOf && this.fieldCopper === copperOf(c)) return;
    (this.fieldOf = key), (this.fieldCopper = copperOf(c));
    const f = kind === 'magnetic' ? magneticOf(planeOf(c, o).grid, pieces, planeOf(c, o).z) : electric(c, r, o), { nx, ny, s } = f.grid, apart = spacing(f.grid);
    // 1 nT and 0.1 V/m are nothing; the colors follow the root, so that the weak places are seen too.
    const some = f.max > (kind === 'magnetic' ? 1e-3 : 0.1);
    this.field = { kind, w: nx * s, h: ny * s, apart, max: some ? f.max * (kind === 'magnetic' ? 1e-6 : 1) : 0, lines: some ? fieldLines(f, apart) : [], url: some ? picture(f.grid, (k) => Math.sqrt(Math.hypot(f.x[k], f.y[k], f.z[k]) / f.max)) : '' };
  }
  private fieldCopper: unknown;
  crowding(c: Circuit, r: Result) {
    const m = densityMap(c, padFlows(c, r));
    // The colors follow the root, so that the weak places are seen too.
    this.density = m && { ...m, urls: [...m.areas].map(([l, j]) => [l, picture(m.grid, (k) => (Number.isNaN(j[k]) ? -1 : Math.min(1, Math.sqrt(j[k] / m.max))))]) };
  }
  voltage(c: Circuit, r: Result) {
    const net = this.shown(c), into = padFlows(c, r);
    // The piece of the net that carries the most.
    const ref = net && [...net.pins].sort((p, q) => Math.abs(into[q] ?? 0) - Math.abs(into[p] ?? 0))[0], m = ref ? dropMap(c, ref, into) : null;
    this.drop = m && net ? { ...m, net: net.name, urls: [...m.areas].map(([l, a]) => [l, picture(m.grid, (k) => (Number.isNaN(a[k]) ? -1 : a[k] / (m.max || 1)))]) } : null;
  }
}
