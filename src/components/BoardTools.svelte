<script lang="ts">
  // Around the 2D board: the drawing tools on the left, what the one in the hand is set to below, and the layers in the
  // bottom right corner.
  import { tr } from '../lib/i18n';
  import type { Settings } from '../lib/settings';
  import { LAYER_COLORS, LAYER_NAMES, toMm } from '../lib/pcb/types';
  import { GRIDS, TOOLS, WIDTHS, type BoardTool, type ToolName } from '../lib/pcb/tool.svelte';
  import { airwires } from '../lib/pcb/ratsnest';
  import type { Circuit } from '../lib/circuit';

  let { tool, settings = $bindable(), circuit, onedit }: { tool: BoardTool; settings: Settings; circuit: Circuit; onedit: (id: string, x: number, y: number) => void } = $props();
  const pcb = $derived(circuit.pcb!);
  const left = $derived(airwires(circuit).length);
  const width = $derived(+toMm(tool.routing?.from.w ?? tool.widthFor()).toFixed(3));
  const widths = $derived([...new Set([...WIDTHS, pcb.rules.track, pcb.rules.power, width])].sort((a, b) => a - b));
  const ICONS: Record<ToolName, string> = {
    select: '<path d="M5 3l11 8-5 .8 2.8 5-2 1.1-2.8-5L5 16.5z" fill="currentColor" stroke="none"/>',
    route: '<path d="M4 15h4l6-9h3" /><circle cx="3.6" cy="15" r="1.7" fill="currentColor" stroke="none"/><circle cx="16.6" cy="6" r="1.7" fill="currentColor" stroke="none"/>',
    via: '<circle cx="10" cy="10" r="6" /><circle cx="10" cy="10" r="2" fill="currentColor"/>',
    zone: '<path d="M3 6l6-3 8 4-2 9-9 1z" fill="currentColor" fill-opacity="0.35"/>',
    cable: '<path d="M3 15c4 0 3-10 7-10s3 10 7 10"/>',
    connect: '<path d="M5 15L15 5" stroke-dasharray="2.4 2"/><circle cx="4" cy="16" r="1.8"/><circle cx="16" cy="4" r="1.8"/>',
    measure: '<path d="M2.5 13.5l11-11 4 4-11 11z"/><path d="M6 10l1.6 1.6M8.6 7.4l1.6 1.6M11.2 4.8l1.6 1.6" />',
  };
  const MODES = [['push', 'Push others aside'], ['around', 'Walk around'], ['mark', 'Mark what is in the way']] as const;
</script>

<div class="tools" role="toolbar" aria-orientation="vertical" aria-label={tr('Drawing tools')}>
  {#each TOOLS as t (t.id)}
    <button class:on={tool.tool === t.id} aria-pressed={tool.tool === t.id} aria-label={tr(t.name)} title="{tr(t.name)} ({t.key}) · {tr(t.hint)}" data-tool={t.id} onclick={() => tool.pick(t.id)}>
      <svg viewBox="0 0 20 20" aria-hidden="true">{@html ICONS[t.id]}</svg>
    </button>
  {/each}
  <hr />
  <button aria-label={tr('Lay all tracks')} title={tr('Lays all connections that are missing by itself (autorouter)')} data-tool="auto" class:on={!!tool.auto} onclick={() => (tool.auto ? tool.cancel() : tool.autorun())}>
    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 16h4l3-5h3" /><path d="M14 3l1 2.6 2.6 1-2.6 1L14 10.2 13 7.6l-2.6-1 2.6-1z" fill="currentColor" stroke="none" /></svg>
  </button>
</div>

<div class="status">
  {#if tool.auto}
    <span role="status">{tr`Laying tracks: ${tool.auto.done} of ${tool.auto.total}`}</span>
    <progress max={tool.auto.total} value={tool.auto.done}></progress>
    <button onclick={() => tool.cancel()}>{tr('Stop')}</button>
  {:else if tool.picking}
    <span role="status">{tr('Click a pad of the net this copper area belongs to.')}</span>
  {:else if tool.tool === 'route'}
    <label title={tr('Width of the track (W wider, Shift+W thinner)')}>{tr('Width')}
      <select value={width} onchange={(e) => { tool.width = +e.currentTarget.value; if (tool.routing) tool.routing = { ...tool.routing, from: { ...tool.routing.from, w: +e.currentTarget.value / 2.54 } }; }}>
        {#each widths as w}<option value={w}>{w} mm</option>{/each}
      </select>
    </label>
    <label title={tr('What to do about other tracks in the way (Shift+R)')}>{tr('Obstacles')}
      <select bind:value={settings.routeMode}>{#each MODES as [v, name]}<option value={v}>{tr(name)}</option>{/each}</select>
    </label>
    <span class="hint">{tool.routing ? tr('Click: bend · V: via · /: turn the bend · Backspace: back · Ctrl+click: finish · Esc: stop') : tr('Click a pad or a track to start')}</span>
  {:else if tool.tool === 'via'}
    <span class="hint">{tr`Via ${pcb.rules.via} mm, hole ${pcb.rules.drill} mm`}</span>
  {:else if tool.tool === 'zone'}
    <span class="hint">{tr('Click the corners, then the first one again')}</span>
    <button onclick={() => tool.addZone()}>{tr('Fill the whole board')}</button>
  {:else if tool.tool === 'connect'}
    <span class="hint">{tool.from ? tr`${tool.from.ref} belongs with…` : tr('Click two pads that belong together')}</span>
  {:else if tool.tool === 'cable'}
    <span class="hint">{tr('Click two pads, or a terminal of an instrument and a pad')}</span>
  {:else if tool.tool === 'measure'}
    <span class="hint">{tr('Click two places')}</span>
  {:else if tool.group.length}
    <span>{tr`${tool.group.length} selected`}</span>
  {/if}
  <label title={tr('Grid of parts, tracks and vias (G)')}>{tr('Grid')}
    <select bind:value={settings.grid}>{#each GRIDS as g}<option value={g}>{g} mm</option>{/each}</select>
  </label>
  {#if pcb.nets.length}<span class="left" title={tr('Connections still without copper')}>{left ? tr`${left} to lay` : tr('all laid')}</span>{/if}
</div>

<div class="layers" role="group" aria-label={tr('Layers')}>
  <div class="head">
    <b>{tr('Layers')}</b>
    <select aria-label={tr('Look')} title={tr('Copper in the colors of its layers, or as the finished board looks')} bind:value={settings.look}>
      <option value="layers">{tr('By layers')}</option><option value="real">{tr('Finished board')}</option>
    </select>
  </div>
  {#each tool.layers as l (l)}
    <div class="row" class:active={tool.active === l}>
      <button class="eye" class:off={tool.hidden[l]} aria-pressed={!tool.hidden[l]} aria-label={tr`Show ${tr(LAYER_NAMES[l])}`} title={tool.hidden[l] ? tr('Show') : tr('Hide')} onclick={() => (tool.hidden[l] = !tool.hidden[l])}>{tool.hidden[l] ? '○' : '●'}</button>
      <button class="name" aria-pressed={tool.active === l} data-layer-button={l} title={tr('The active layer: new tracks go there (PgUp, PgDn)')} onclick={() => tool.setLayer(l)}><i style:background={LAYER_COLORS[l]}></i>{tr(LAYER_NAMES[l])}</button>
    </div>
  {/each}
  <label title={tr('Ctrl+H')}>{tr('Other layers')}
    <select bind:value={settings.otherLayers}><option value="normal">{tr('normal')}</option><option value="dim">{tr('dimmed')}</option><option value="hide">{tr('hidden')}</option></select>
  </label>
  <label>{tr('Parts')}
    <select bind:value={tool.parts}><option value="solid">{tr('as they look')}</option><option value="faded">{tr('see-through')}</option><option value="outline">{tr('outlines')}</option></select>
  </label>
  <label class="check"><input type="checkbox" bind:checked={settings.zoneFill} /> {tr('Copper areas filled')}</label>
  <div class="foot">
    <button aria-pressed={tool.flipped} class:on={tool.flipped} title={tr('Look at the board from below (Shift+F)')} onclick={() => (tool.flipped = !tool.flipped)}>{tr('From below')}</button>
    <button title={tr('Size, number of layers and design rules')} onclick={(e) => onedit('board', e.clientX - 260, e.clientY - 420)}>{tr('Board…')}</button>
  </div>
</div>

<style>
  .tools { position: absolute; z-index: 2; left: 0.6rem; top: 3rem; display: grid; gap: 1px; padding: 2px; border: 1px solid var(--control-line); border-radius: 7px; background: var(--control); }
  .tools button { width: 2rem; height: 2rem; padding: 0.25rem; border: none; border-radius: 5px; background: none; }
  .tools button:hover { background: var(--hover); }
  .tools button.on { background: var(--accent); color: #fff; }
  .tools svg { display: block; width: 100%; height: 100%; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  hr { width: 80%; margin: 1px auto; border: none; border-top: 1px solid var(--control-line); }
  .status { position: absolute; z-index: 2; left: 0.6rem; bottom: 0.5rem; max-width: calc(100% - 14rem); display: flex; flex-wrap: wrap; align-items: center; gap: 0.3rem 0.8rem; padding: 0.25rem 0.6rem; border: 1px solid var(--control-line); border-radius: 7px; background: var(--control); font-size: 0.78rem; }
  .status label { display: flex; align-items: center; gap: 0.3rem; color: var(--muted); }
  select { font-size: 0.76rem; padding: 0.05rem 0.2rem; }
  .status button { font-size: 0.76rem; padding: 0.1rem 0.5rem; }
  .hint { color: var(--muted); }
  .left { font-variant-numeric: tabular-nums; }
  progress { width: 7rem; }
  .layers { position: absolute; z-index: 2; right: 0.6rem; bottom: 0.5rem; width: 12rem; display: grid; gap: 0.15rem; padding: 0.4rem 0.5rem; border: 1px solid var(--control-line); border-radius: 7px; background: var(--control); font-size: 0.78rem; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 0.3rem; margin-bottom: 0.15rem; }
  .row { display: flex; align-items: center; border-radius: 4px; }
  .row.active { background: color-mix(in srgb, var(--accent) 20%, transparent); }
  .row button { border: none; background: none; font-size: 0.78rem; padding: 0.12rem 0.25rem; }
  .eye { width: 1.3rem; }
  .eye.off { color: var(--faint); }
  .name { flex: 1; display: flex; align-items: center; gap: 0.35rem; text-align: left; }
  .name i { width: 0.75rem; height: 0.75rem; border-radius: 2px; }
  .layers label { display: flex; align-items: center; justify-content: space-between; gap: 0.3rem; color: var(--muted); }
  .layers label select { max-width: 6.2rem; }
  .layers .check { justify-content: flex-start; }
  .foot { display: flex; gap: 0.3rem; margin-top: 0.2rem; }
  .foot button { flex: 1; font-size: 0.76rem; padding: 0.15rem 0.3rem; }
  .foot button.on { background: var(--accent); color: #fff; }
</style>
