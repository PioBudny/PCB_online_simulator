<script lang="ts">
  // The scale of the temperature map and of the voltage-drop map, and the net the second one is of.
  import { tr } from '../lib/i18n';
  import type { Circuit } from '../lib/circuit';
  import { si } from '../lib/parts/format';
  import type { Maps } from '../lib/pcb/maps.svelte';
  import { MAP_GRADIENT } from '../lib/pcb/raster';
  import type { Settings } from '../lib/settings';

  let { maps, circuit, settings }: { maps: Maps; circuit: Circuit; settings: Settings } = $props();
  const hottest = $derived(maps.heat?.parts[0]);
</script>

<div class="legends">
  {#if settings.showTemp && maps.heat}
    {@const m = maps.heat}
    <div class="legend" role="group" aria-label={tr('Board temperature')} title={tr('An estimate for still air: the heat of parts and tracks spreads through the board and its copper')}>
      <b>{tr('Temperature')}</b>
      <span>{Math.round(m.ambient)} °C</span><i style:background={MAP_GRADIENT}></i><span>{Math.round(m.top)} °C</span>
      {#if hottest && hottest.t > m.ambient + 1}<span class="more" data-hottest>{tr`hottest: ${hottest.id}, ${Math.round(hottest.t)} °C`}</span>{/if}
      <label>{tr('Air')} <input type="number" min="-40" max="100" bind:value={settings.ambient} data-ambient /> °C</label>
    </div>
  {/if}
  {#if settings.showDrop}
    {@const net = maps.shown(circuit)}
    <div class="legend" role="group" aria-label={tr('Voltage drop')}>
      <b>{tr('Voltage drop')}</b>
      <select value={net?.id} aria-label={tr('Net')} data-drop-net onchange={(e) => (maps.net = e.currentTarget.value)}>
        {#each [...circuit.pcb!.nets].sort((a, b) => +(b.cls === 'power') - +(a.cls === 'power')) as n (n.id)}<option value={n.id}>{n.name}</option>{/each}
      </select>
      {#if maps.drop}
        <span>0 V</span><i style:background={MAP_GRADIENT}></i><span data-drop={maps.drop.max}>{si(maps.drop.max, 'V')}</span>
        <span class="more">{tr`measured from ${maps.drop.from}`}</span>
      {:else}<span class="more">{tr('No current flows in its copper.')}</span>{/if}
    </div>
  {/if}
</div>

<style>
  .legends { position: absolute; z-index: 1; top: 0.45rem; left: 22.5rem; display: grid; gap: 0.3rem; justify-items: start; max-width: calc(100% - 23rem); }
  .legend { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 0.2rem 0.5rem; padding: 0.2rem 0.6rem; border: 1px solid var(--control-line); border-radius: 7px; background: var(--control); font-size: 0.76rem; font-variant-numeric: tabular-nums; }
  b { font-weight: 600; }
  i { width: 7rem; height: 0.6rem; border-radius: 3px; }
  .more, label { color: var(--muted); }
  input { width: 3.4rem; font-size: 0.74rem; }
  select { font-size: 0.74rem; max-width: 8rem; }
  @media (max-width: 900px) { .legends { top: 3rem; left: 3.4rem; max-width: calc(100% - 4rem); } }
</style>
