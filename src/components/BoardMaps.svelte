<svelte:options namespace="svg" />

<script lang="ts">
  // The temperature map and the voltage-drop map in the 2D board's picture, over its copper.
  import { si } from '../lib/parts/format';
  import type { Circuit } from '../lib/circuit';
  import { area } from '../lib/place';
  import { copperOf } from '../lib/pcb/copper';
  import type { Maps } from '../lib/pcb/maps.svelte';
  import { mapCss } from '../lib/pcb/raster';
  import type { Layer } from '../lib/pcb/types';

  /** `show`: the maps under the parts, or the values over them. */
  let { show, maps, circuit, path = '', layers = [] }: { show: 'maps' | 'values'; maps: Maps; circuit: Circuit; path?: string; layers?: Layer[] } = $props();
  const heat = $derived(maps.heat), drop = $derived(maps.drop);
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
  .map .cells { image-rendering: pixelated; }
  .map line { stroke-linecap: round; }
  .tags { pointer-events: none; }
  .map-tag { font: 600 0.62px system-ui, sans-serif; text-anchor: middle; fill: #fff; stroke: #000a; stroke-width: 0.16; paint-order: stroke; }
  .zero { fill: none; stroke: #fff; stroke-width: 0.1; stroke-dasharray: 0.25 0.15; }
</style>
