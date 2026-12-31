<svelte:options namespace="svg" />

<script lang="ts">
  // The temperature map, the voltage-drop map and the field with its lines in the 2D board's picture, over its copper.
  import { si } from '../lib/parts/format';
  import type { Circuit } from '../lib/circuit';
  import { area } from '../lib/place';
  import { copperOf } from '../lib/pcb/copper';
  import type { Maps } from '../lib/pcb/maps.svelte';
  import { mapCss } from '../lib/pcb/raster';
  import type { Layer } from '../lib/pcb/types';

  /** `show`: the maps under the parts, or the values over them. */
  let { show, maps, circuit, path = '', layers = [] }: { show: 'maps' | 'values'; maps: Maps; circuit: Circuit; path?: string; layers?: Layer[] } = $props();
  const heat = $derived(maps.heat), drop = $derived(maps.drop), field = $derived(maps.field);
  const r3 = (x: number) => +x.toFixed(3);
  /** All lines as one path, and an arrow in the middle of each. */
  const lines = $derived(field?.lines.map((l) => `M${l.filter((_, k) => k % 2 === 0 || k === l.length - 1).map((p) => `${r3(p.x)} ${r3(p.y)}`).join('L')}`).join('') ?? '');
  const arrows = $derived(field?.lines.map((l) => {
    const k = l.length >> 1, [p, q] = [l[Math.max(0, k - 1)], l[Math.min(l.length - 1, k + 1)]], d = Math.hypot(q.x - p.x, q.y - p.y) || 1, u = { x: (q.x - p.x) / d, y: (q.y - p.y) / d }, a = field!.apart * 0.28, m = l[k];
    return `M${r3(m.x + u.x * a)} ${r3(m.y + u.y * a)}L${r3(m.x - u.x * a - u.y * a * 0.8)} ${r3(m.y - u.y * a + u.x * a * 0.8)}L${r3(m.x - u.x * a + u.y * a * 0.8)} ${r3(m.y - u.y * a - u.x * a * 0.8)}Z`;
  }).join('') ?? '');
  const hot = $derived(heat ? heat.parts.filter((p) => p.t > heat.ambient + 5).slice(0, 12) : []);
  /** The pads that lose the most, one for each place. */
  const worst = $derived.by(() => {
    if (!drop) return [];
    const cu = copperOf(circuit), at = (ref: string) => cu.items.find((x) => x.kind === 'pad' && x.ref === ref)?.c;
    return drop.pads.filter((p) => Math.abs(p.i) > 1e-7 && p.v > 0.3 * drop.max).slice(0, 5).flatMap((p) => { const c = at(p.ref); return c ? [{ ...p, ...c }] : []; });
  });
  const start = $derived(drop ? copperOf(circuit).items.find((x) => x.kind === 'pad' && x.ref === drop.from)?.c : undefined);
</script>

{#if show === 'maps'}
<defs><clipPath id="map-clip"><path d={path} clip-rule="evenodd" /></clipPath></defs>
{#if heat}
  <g class="map" clip-path="url(#map-clip)" data-map="heat">
    <image href={heat.url} width={heat.grid.nx * heat.grid.s} height={heat.grid.ny * heat.grid.s} preserveAspectRatio="none" />
  </g>
{/if}
{#if field?.max}
  <g class="map field" clip-path="url(#map-clip)" data-map={field.kind} data-lines={field.lines.length}>
    <image href={field.url} width={field.w} height={field.h} preserveAspectRatio="none" />
    <path class="shade" d={lines} stroke-width={field.apart * 0.16} /><path class="line" d={lines} stroke-width={field.apart * 0.07} /><path class="arrow" d={arrows} stroke-width={field.apart * 0.06} />
  </g>
{/if}
{#if drop}
  <g class="map" data-map="drop">
    {#each drop.urls.filter(([l]) => layers.includes(l)) as [l, url] (l)}
      <image class="cells" href={url} width={drop.grid.nx * drop.grid.s} height={drop.grid.ny * drop.grid.s} preserveAspectRatio="none" />
    {/each}
    {#each drop.tracks.filter((t) => layers.includes(t.layer)) as t}
      <line x1={t.a.x} y1={t.a.y} x2={t.b.x} y2={t.b.y} stroke-width={t.w} stroke={mapCss((t.u + t.v) / 2 / (drop.max || 1))} />
    {/each}
  </g>
{/if}
{:else}
{#snippet tag(x: number, y: number, text: string, id: string)}<text class="map-tag" {x} {y} data-map-tag={id}>{text}</text>{/snippet}
<g class="tags">
  {#if heat}
    {#each hot as p (p.id)}
      {@const inst = circuit.parts.find((q) => q.id === p.id)}
      {#if inst}{@const a = area(inst)}{@render tag((a.x0 + a.x1) / 2, a.y1 + 0.75, `${Math.round(p.t)} °C`, p.id)}{/if}
    {/each}
  {/if}
  {#if drop}
    {#if start}<circle class="zero" cx={start.x} cy={start.y} r="0.45" />{/if}
    {#each worst as p (p.ref)}{@render tag(p.x, p.y - 0.5, si(p.v, 'V'), p.ref)}{/each}
  {/if}
</g>
{/if}

<style>
  .map { pointer-events: none; }
  .map image { opacity: 0.85; }
  .field image { opacity: 0.72; }
  .field path { fill: none; stroke-linejoin: round; stroke-linecap: round; }
  .field .shade { stroke: #0007; }
  .field .line { stroke: #fff; }
  .field .arrow { fill: #fff; stroke: #000a; }
  .map .cells { image-rendering: pixelated; }
  .map line { stroke-linecap: round; }
  .tags { pointer-events: none; }
  .map-tag { font: 600 0.62px system-ui, sans-serif; text-anchor: middle; fill: #fff; stroke: #000a; stroke-width: 0.16; paint-order: stroke; }
  .zero { fill: none; stroke: #fff; stroke-width: 0.1; stroke-dasharray: 0.25 0.15; }
</style>
