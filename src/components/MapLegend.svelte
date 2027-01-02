<script lang="ts">
  // The scales of the temperature map, the voltage-drop map, the current density and the field, with what they are set to.
  import { tr } from '../lib/i18n';
  import type { Circuit } from '../lib/circuit';
  import { si } from '../lib/parts/format';
  import type { Maps } from '../lib/pcb/maps.svelte';
  import { MAP_GRADIENT } from '../lib/pcb/raster';
  import type { Settings } from '../lib/settings';
  import type { BusLine } from '../lib/buslines';
  import BusLegend from './BusLegend.svelte';

  let { maps, circuit, settings, lines }: { maps: Maps; circuit: Circuit; settings: Settings; lines: Map<string, BusLine> | null } = $props();
  const hottest = $derived(maps.heat?.parts[0]);
</script>

<div class="legends">
  {#if lines}<BusLegend {lines} />{/if}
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
  {#if settings.showDensity}
    {@const d = maps.density}
    <div class="legend" role="group" aria-label={tr('Current density')} title={tr('Amperes for each square millimeter of the copper’s cross-section. Tracks on the outside of a board usually carry 40 to 100 A/mm² before they get 10 °C warmer; wide ones less than narrow ones.')}>
      <b>{tr('Current density')}</b>
      {#if d}<span>0</span><i style:background={MAP_GRADIENT}></i><span data-density={d.max}>{+d.max.toPrecision(2)} A/mm²</span>
      {:else}<span class="more">{tr('No current flows in the copper.')}</span>{/if}
    </div>
  {/if}
  {#if settings.showField}
    {@const f = maps.field}
    <div class="legend" role="group" aria-label={tr('Field lines')} title={tr('An estimate of the near field of the copper alone: coils, transformers and cables are not in it, and it is no EMC measurement. For comparison: the magnetic field of the Earth is about 50 µT.')}>
      <b>{tr('Field')}</b>
      <select bind:value={settings.field} aria-label={tr('Which field')} data-field-kind><option value="magnetic">{tr('magnetic')}</option><option value="electric">{tr('electric')}</option></select>
      <label title={tr('Height over the copper of the side you look at')}>{tr('Height')} <select bind:value={settings.fieldHeight} data-field-height>{#each [0.5, 1, 2, 3, 5, 10] as h}<option value={h}>{h} mm</option>{/each}</select></label>
      {#if settings.field === 'magnetic'}<label title={tr('The return current of a fast signal flows in the copper area right under its track; a steady current spreads over the whole area')}><input type="checkbox" bind:checked={settings.fieldFast} data-field-fast /> {tr('fast signals')}</label>{/if}
      {#if f?.max && f.kind === settings.field}
        {@const unit = f.kind === 'magnetic' ? 'T' : 'V/m'}
        <span>0</span><i style:background={MAP_GRADIENT} title={tr`In the middle: ${si(f.max / 4, unit)}`}></i><span data-field={f.max}>{si(f.max, unit)}</span>
      {:else if f}<span class="more">{settings.field === 'magnetic' ? tr('No current flows in the copper.') : tr('All copper is at the same voltage.')}</span>{/if}
    </div>
  {/if}
</div>

<style>
  .legends { position: absolute; z-index: 1; top: 0.5rem; left: 3.7rem; display: grid; gap: 0.3rem; justify-items: start; max-width: calc(100% - 10.6rem); }
  .legend { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 0.2rem 0.5rem; padding: 0.2rem 0.6rem; border: 1px solid var(--control-line); border-radius: 7px; background: var(--control); font-size: 0.76rem; font-variant-numeric: tabular-nums; }
  b { font-weight: 600; }
  i { width: 7rem; height: 0.6rem; border-radius: 3px; }
  .more, label { color: var(--muted); }
  input[type='checkbox'] { width: auto; }
  input { width: 3.4rem; font-size: 0.74rem; }
  select { font-size: 0.74rem; max-width: 8rem; }
</style>
