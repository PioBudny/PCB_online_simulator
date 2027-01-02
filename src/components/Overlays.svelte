<script lang="ts">
  import { tr } from '../lib/i18n';
  // The Overlays button of the tool bar: a list of the overlays to switch on and off (with their keys), the
  // views each works in, their legends and options (current dot speed, logic thresholds of nets without a chip).
  import { shownView, type Settings } from '../lib/settings';
  import { OVERLAYS, overlaysOn } from '../lib/overlays';
  import { LEVEL_COLORS, LEVEL_NAMES, type Level } from '../lib/levels';

  let { settings = $bindable(), open = $bindable(false) }: { settings: Settings; open?: boolean } = $props();
  const view = $derived(shownView(settings));
  const count = $derived(overlaysOn(settings));
  const VIEW_NAMES = { '2d': '2D', '3d': '3D', sch: 'schematic' } as const;
</script>

<svelte:window onpointerdown={(e) => open && !(e.target as Element).closest?.('.overlays') && (open = false)} onkeydown={(e) => open && e.key === 'Escape' && (open = false)} />

<div class="overlays">
  <button class="toggle" class:on={count > 0} aria-haspopup="true" aria-expanded={open} title={tr('Overlays: current flow and values, voltage and logic levels, heat, warnings…')} onclick={() => (open = !open)}>
    {tr('Overlays')}{#if count}<span class="count">{count}</span>{/if} ▾
  </button>
  {#if open}
    <div class="list" role="group" aria-label={tr('Overlays')}>
      {#each OVERLAYS as o (o.key)}
        {@const here = o.views.includes(view)}
        <label class:off={!here} title={tr(o.hint)}>
          <input type="checkbox" bind:checked={settings[o.key]} />
          <span class="name">{tr(o.name)}</span>
          {#if !here}<small>{view === 'sch' ? tr('not in the schematic') : tr`not in the ${VIEW_NAMES[view]}`}</small>{/if}
          <kbd>{o.shortcut}</kbd>
        </label>
        {#if o.key === 'showCurrent' && settings.showCurrent}
          <label class="sub">{tr('Speed')} <input type="range" min="0.2" max="4" step="0.1" bind:value={settings.currentSpeed} aria-label={tr('Current dot speed')} /></label>
        {/if}
        {#if o.key === 'showVoltage' && settings.showVoltage}
          <div class="sub legend">
            <span><i class="bar volt"></i>− · 0 V · +</span>
            {#each ['H', 'L', 'X', 'Z'] as const as l}<span><i class="sw {l}" style:--c={LEVEL_COLORS[l as Level]}></i>{LEVEL_NAMES[l as Level]}</span>{/each}
          </div>
          <label class="sub" title={tr('Nets with a logic chip use its family (LS-TTL 0.8 V / 2.0 V, 74HC and CMOS 4000 30 % / 70 % of their supply)')}>
            {tr('Logic without a chip')}
            <select bind:value={settings.logicDefault}>
              <option value="ttl">{tr('TTL (0.8 V / 2.0 V)')}</option>
              <option value="cmos">{tr('CMOS (30/70 % of the highest voltage)')}</option>
            </select>
          </label>
        {/if}
        {#if o.key === 'showHeat' && settings.showHeat}
          <div class="sub legend"><span><i class="bar heat"></i>{tr('a little · at the rating · over')}</span></div>
        {/if}
        {#if o.key === 'showWarnings' && settings.showWarnings}
          <div class="sub legend"><span><i class="ring open"></i>{tr('connected to nothing')}</span><span><i class="ring floating"></i>{tr('floating CMOS input')}</span></div>
        {/if}
      {/each}
    </div>
  {/if}
</div>

<style>
  .overlays { position: relative; }
  .toggle { border: 1px solid var(--control-line); border-radius: 6px; background: var(--control); padding: 0.2rem 0.6rem; font-size: 0.8rem; display: flex; align-items: center; gap: 0.3rem; }
  .toggle.on { border-color: var(--accent); }
  .count { background: var(--accent); color: var(--on-accent); border-radius: 999px; padding: 0 0.4rem; font-size: 0.7rem; line-height: 1.3; }
  .list { position: absolute; z-index: 10; top: calc(100% + 0.25rem); right: 0; min-width: 19.5rem; display: grid; gap: 0.15rem; padding: 0.45rem 0.55rem; font-size: 0.82rem; background: var(--surface); border: 1px solid var(--control-line); border-radius: 8px; box-shadow: 0 6px 20px var(--shadow); }
  label { display: flex; align-items: center; gap: 0.45rem; padding: 0.15rem 0.1rem; }
  label.off .name { color: var(--faint); }
  small { color: var(--faint); font-size: 0.72rem; }
  kbd { margin-left: auto; font: inherit; font-size: 0.75rem; color: var(--muted); border: 1px solid var(--control-line); border-radius: 3px; padding: 0 0.3rem; }
  .sub { padding-left: 1.6rem; font-size: 0.78rem; color: var(--muted); }
  .sub select { margin-left: auto; font-size: 0.75rem; padding: 0.05rem 0.2rem; max-width: 11rem; }
  .sub input[type='range'] { flex: 1; }
  .legend { display: flex; flex-wrap: wrap; gap: 0.2rem 0.7rem; }
  .legend span { display: inline-flex; align-items: center; gap: 0.25rem; }
  .sw { display: inline-block; width: 0.75rem; height: 0.75rem; border-radius: 2px; background: var(--c); }
  .sw.X { background: repeating-linear-gradient(45deg, var(--c) 0 3px, #3a3a3a 3px 5px); }
  .sw.Z { background: repeating-linear-gradient(45deg, var(--c) 0 2px, transparent 2px 4px); outline: 1px solid var(--c); }
  .bar { display: inline-block; width: 3.2rem; height: 0.6rem; border-radius: 2px; }
  .bar.volt { background: linear-gradient(90deg, rgb(230, 40, 40), rgb(128, 128, 128), rgb(0, 190, 40)); }
  .bar.heat { background: linear-gradient(90deg, hsl(52, 100%, 72%), hsl(25, 95%, 52%), hsl(0, 85%, 35%), hsl(0, 75%, 16%)); }
  .ring { display: inline-block; width: 0.7rem; height: 0.7rem; border-radius: 50%; border: 2px solid; }
  .ring.open { border-color: #e8590c; }
  .ring.floating { border-color: #d6336c; border-style: dashed; }
</style>
