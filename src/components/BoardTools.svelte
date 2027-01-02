<script lang="ts">
  // Around the board, in 2D and in 3D: the drawing tools (in the bar above), what the one in the hand is set to below, and the layers in the
  // bottom right corner.
  import { tr } from '../lib/i18n';
  import type { Settings } from '../lib/settings';
  import { layerName } from '../lib/pcb/layers';
  import { LAYER_COLORS, TEXT_LAYERS, mm, snap, toMm } from '../lib/pcb/types';
  import { ALIGN, GRIDS, ROUTE_MODES, SHAPES, STEPS, TOOLS, VIAS, WIDTHS, type BoardTool, type ToolName } from '../lib/pcb/tool.svelte';
  import Drop, { type DropItem } from './Drop.svelte';
  import { len, shown, typedPlace, unitName } from '../lib/units.svelte';
  import { inBar } from './TopBar.svelte';
  import { offBoard } from '../lib/pcb/footprints';
  import { airwires } from '../lib/pcb/ratsnest';
  import type { Circuit } from '../lib/circuit';

  let { tool, settings = $bindable(), circuit, onedit, flat = true, selected = null }: { selected?: string | null; /** The 2D view. */ flat?: boolean; tool: BoardTool; settings: Settings; circuit: Circuit; onedit: (id: string, x: number, y: number) => void } = $props();
  const pcb = $derived(circuit.pcb!);
  const picked = $derived(!!selected && !tool.group.length && circuit.parts.some((p) => p.id === selected && !offBoard(p.type)));
  let typing = $state(false);
  $effect(() => { if (tool.typePlace) (typing = true), (tool.typePlace = false); });
  function goTyped(el: HTMLInputElement) {
    const t = typedPlace(el.value);
    if (!t) return tool.tellPlace();
    const from = t.from ? tool.last : tool.origin;
    tool.goTo({ x: snap(from.x + mm(t.x)), y: snap(from.y + mm(t.y)) });
    el.value = '';
    if (tool.tool === 'select') typing = false;
  }
  const left = $derived(airwires(circuit).length);
  const width = $derived(+toMm(tool.routing?.from.w ?? tool.widthFor()).toFixed(3));
  const widths = $derived([...new Set([...WIDTHS, pcb.rules.track, pcb.rules.power, width])].sort((a, b) => a - b));
  /** Sizes to choose from, with the one in use among them. */
  const list = (l: number[], now: number) => [...new Set([...l, now])].sort((a, b) => a - b);
  const ICONS: Record<ToolName, string> = {
    select: '<path d="M5 3l11 8-5 .8 2.8 5-2 1.1-2.8-5L5 16.5z" fill="currentColor" stroke="none"/>',
    route: '<path d="M4 15h4l6-9h3" /><circle cx="3.6" cy="15" r="1.7" fill="currentColor" stroke="none"/><circle cx="16.6" cy="6" r="1.7" fill="currentColor" stroke="none"/>',
    via: '<circle cx="10" cy="10" r="6" /><circle cx="10" cy="10" r="2" fill="currentColor"/>',
    zone: '<path d="M3 6l6-3 8 4-2 9-9 1z" fill="currentColor" fill-opacity="0.35"/>',
    text: '<path d="M4.5 5.5v-1.5h11v1.5M10 4v12M7.5 16h5"/>',
    shape: '<path d="M3 5a2 2 0 0 1 2-2h7l5 5v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="8" cy="12" r="2.2"/>',
    pair: '<path d="M3 13h5l4-6h5M3 17h7l4-6h3"/><circle cx="3.4" cy="5" r="0.1"/><path d="M2.5 5.5h3M4 4v3M15 3.5h3" stroke-width="1.2"/>',
    tune: '<path d="M2 12h2.5V6h3v9h3V6h3v9h3v-3H18"/>',
    cable: '<path d="M3 15c4 0 3-10 7-10s3 10 7 10"/>',
    connect: '<path d="M5 15L15 5" stroke-dasharray="2.4 2"/><circle cx="4" cy="16" r="1.8"/><circle cx="16" cy="4" r="1.8"/>',
    measure: '<path d="M2.5 13.5l11-11 4 4-11 11z"/><path d="M6 10l1.6 1.6M8.6 7.4l1.6 1.6M11.2 4.8l1.6 1.6" />',
  };
  /** What the arrow beside a tool offers: its kinds, and what else is done with such things. */
  const more: Partial<Record<ToolName, DropItem[]>> = $derived({
    select: [
      { label: tr('Select everything'), key: 'Ctrl+A', id: 'all', action: () => (tool.pick('select'), tool.selectAll()) },
      { label: tr('Lasso: draw a line round them'), key: 'Shift+Alt', id: 'lasso', on: tool.lasso, action: () => (tool.pick('select'), (tool.lasso = !tool.lasso)) },
      { label: tr('What the box (Shift and a drag) takes') },
      ...([['parts', 'Parts'], ['copper', 'Tracks and vias'], ['areas', 'Copper areas'], ['prints', 'Texts and openings']] as const).map(([k, name]) => ({ label: tr(name), id: `only-${k}`, on: tool.only[k], action: () => (tool.only[k] = !tool.only[k]) })),
      { label: tr('Line up the selected parts') },
      ...ALIGN.map(([how, name]) => ({ label: tr(name), id: how, disabled: tool.group.length < 2, action: () => tool.align(how) })),
    ],
    route: [
      { label: tr('Obstacles'), key: 'Shift+R' },
      ...ROUTE_MODES.map(([v, name]) => ({ label: tr(name), id: v, on: settings.routeMode === v, action: () => ((settings.routeMode = v), tool.tool !== 'route' && tool.pick('route')) })),
      { label: tr('All tracks') },
      { label: tr('Lay all tracks (autorouter)'), id: 'auto', disabled: !!tool.auto, action: () => tool.autorun() },
      { label: tr('Take all tracks off'), id: 'unroute', disabled: !pcb.tracks.length, action: () => tool.unroute() },
    ],
    tune: [{ label: tr('Track lengths…'), action: () => tool.openWindow('lengths') }, { label: tr('Teardrops…'), action: () => tool.openWindow('tear') }],
    via: [
      { label: tr('One via'), id: 'one', on: tool.tool === 'via' && tool.viaMode === 'one', action: () => (tool.pick('via'), (tool.viaMode = 'one')) },
      { label: tr('Grid of vias'), id: 'grid', on: tool.tool === 'via' && tool.viaMode === 'grid', action: () => (tool.pick('via'), (tool.viaMode = 'grid')) },
      { label: tr('Kind') },
      { label: tr('as the net'), on: !tool.viaType, action: () => (tool.viaType = '') },
      ...(pcb.viaTypes ?? []).map((t) => ({ label: t.name, on: tool.viaType === t.id, action: () => (tool.viaType = t.id) })),
      { label: tr('Kinds of vias…'), action: () => tool.openWindow('vias') },
    ],
    zone: [{ label: tr('Draw its corners'), on: tool.tool === 'zone' && tool.zoneMode === 'copper', action: () => (tool.pick('zone'), (tool.zoneMode = 'copper')) }, { label: tr('Fill the whole board'), id: 'whole', action: () => tool.addZone() },
      { label: tr('Area with its own rules') }, { label: tr('Draw its corners'), id: 'room', on: tool.tool === 'zone' && tool.zoneMode === 'room', action: () => (tool.pick('zone'), (tool.zoneMode = 'room')) },
      { label: tr('Round the selected parts'), id: 'room-round', disabled: !tool.group.length && !picked, action: () => tool.roomRound(tool.group.length ? tool.group : [selected!]) }],
    text: TEXT_LAYERS(pcb).map((l) => ({ label: layerName(pcb, l), on: tool.tool === 'text' && tool.textLayer === l, action: () => (tool.pick('text'), (tool.textLayer = l)) })),
    shape: SHAPES.map(([v, name]) => ({ label: tr(name), id: v, on: tool.tool === 'shape' && tool.shape === v, action: () => (tool.pick('shape'), (tool.shape = v), (tool.corners = [])) })),
  });
</script>

{#snippet viaKinds()}
  <label title={tr('Size of new vias and the layers they join')}>{tr('Via')}
    <select value={tool.viaType} data-via-kind onchange={(e) => { if (e.currentTarget.value === '…') { e.currentTarget.value = tool.viaType; tool.openWindow('vias'); } else tool.viaType = e.currentTarget.value; }}>
      <option value="">{tr('as the net')}</option>
      {#each pcb.viaTypes ?? [] as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
      <option value="…">{tr('Kinds of vias…')}</option>
    </select></label>
{/snippet}

<div class="tools" role="toolbar" aria-label={tr('Drawing tools')} use:inBar>
  {#each TOOLS as t (t.id)}
    <div class="tool" class:on={tool.tool === t.id}>
      <button class:on={tool.tool === t.id} aria-pressed={tool.tool === t.id} aria-label={tr(t.name)} data-tool={t.id} onclick={() => tool.pick(t.id)}>
        <svg viewBox="0 0 20 20" aria-hidden="true">{@html ICONS[t.id]}</svg>
        <span class="tip" aria-hidden="true"><b>{tr(t.name)}</b> <kbd>{t.key}</kbd><br />{tr(t.hint)}</span>
      </button>
      {#if more[t.id]}<Drop id={t.id} title={tr`More: ${tr(t.name)}`} items={more[t.id]!} />{/if}
    </div>
  {/each}
  <button aria-label={tr('Lay all tracks')} data-tool="auto" class:on={!!tool.auto} onclick={() => (tool.auto ? tool.cancel() : tool.autorun())}>
    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 16h4l3-5h3" /><path d="M14 3l1 2.6 2.6 1-2.6 1L14 10.2 13 7.6l-2.6-1 2.6-1z" fill="currentColor" stroke="none" /></svg>
    <span class="tip" aria-hidden="true"><b>{tr('Lay all tracks')}</b><br />{tr('Lays all connections that are missing by itself (autorouter)')}</span>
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
        {#each widths as w}<option value={w}>{len(w, 3)}</option>{/each}
      </select>
    </label>
    <label title={tr('What to do about other tracks in the way (Shift+R)')}>{tr('Obstacles')}
      <select bind:value={settings.routeMode}>{#each ROUTE_MODES as [v, name]}<option value={v}>{tr(name)}</option>{/each}</select>
    </label>
    {#if pcb.viaTypes?.length}{@render viaKinds()}{/if}
    <span class="hint">{tool.routing ? tr('Click: bend · V: via · /: turn the bend · Backspace: back · Ctrl+click: finish · Esc: stop') : tr('Click a pad or a track to start')}</span>
  {:else if tool.tool === 'pair'}
    <label>{tr('Width')} <select value={tool.pairSize.w} data-pair-width onchange={(e) => tool.setPair({ w: +e.currentTarget.value })}>{#each list(WIDTHS.filter((w) => w >= pcb.rules.min - 1e-6), tool.pairSize.w) as w}<option value={w}>{len(w, 3)}</option>{/each}</select></label>
    <label title={tr('Between the two tracks')}>{tr('Gap')} <select value={tool.pairSize.gap} data-pair-gap onchange={(e) => tool.setPair({ gap: +e.currentTarget.value })}>{#each list([0.1, 0.13, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5].filter((w) => w >= pcb.rules.clear - 1e-6), tool.pairSize.gap) as w}<option value={w}>{len(w, 3)}</option>{/each}</select></label>
    <span class="hint">{tool.pairing ? tr('Click: bend · V: via · Backspace: back · click a pad of the pair: finish · Esc: stop') : tr('Click a pad of a pair (nets named like D+ and D−)')}</span>
  {:else if tool.tool === 'tune'}
    <label title={tr('How long the net should be')}>{tr('Length')}
      <select value={tool.goal === 'auto' ? 'auto' : 'mm'} data-goal onchange={(e) => (tool.goal = e.currentTarget.value === 'auto' ? 'auto' : Math.ceil(tool.measuredNet?.now ?? 50))}><option value="auto">{tr('like its pair or class')}</option><option value="mm">{tr('enter it')}</option></select>
    </label>
    {#if tool.goal !== 'auto'}<label><input type="number" min="1" max="2000" step="0.1" value={tool.goal} data-goal-mm onchange={(e) => (tool.goal = Math.max(0.1, +e.currentTarget.value || 1))} /> mm</label>{/if}
    <label title={tr('How far the meanders go to the side')}>{tr('Height')} <select bind:value={tool.amp}>{#each [0.5, 1, 1.5, 2, 3, 4, 6, 8] as a}<option value={a}>{len(a, 3)}</option>{/each}</select></label>
    {#if tool.measuredNet}
      {@const n = tool.measuredNet}
      <span role="status" data-length>{n.goal ? (n.goal.from ? tr`${n.name}: ${n.now.toFixed(2)} mm of ${n.goal.mm.toFixed(2)} mm (${n.goal.from})` : tr`${n.name}: ${n.now.toFixed(2)} mm of ${n.goal.mm.toFixed(2)} mm`) : `${n.name}: ${n.now.toFixed(2)} mm`}</span>
    {:else}<span class="hint">{tr('Click a straight piece of the track that is too short')}</span>{/if}
    <button data-lengths onclick={() => tool.openWindow('lengths')}>{tr('All lengths…')}</button>
  {:else if tool.tool === 'via'}
    {@render viaKinds()}
    <label><select bind:value={tool.viaMode} data-via-mode aria-label={tr('What the via tool puts')} onchange={() => ((tool.corners = []), (tool.plan = null))}>
      <option value="one">{tr('One via')}</option><option value="grid">{tr('Grid of vias')}</option>
    </select></label>
    {#if tool.viaMode === 'grid'}
      <label title={tr('Distance between the vias, across and down')}>{tr('Every')}
        <select bind:value={tool.gridStep.x} data-grid-x>{#each STEPS as s}<option value={s}>{s}</option>{/each}</select> ×
        <select bind:value={tool.gridStep.y} data-grid-y aria-label={tr('Distance between the rows')}>{#each STEPS as s}<option value={s}>{s}</option>{/each}</select> mm</label>
      <label title={tr('Every other row is moved by half the distance')}><input type="checkbox" bind:checked={tool.gridStep.stagger} data-grid-stagger style="width: auto" /> {tr('Staggered')}</label>
      <label>{tr('Via')}
        <select value={tool.gridVia ? `${tool.gridVia.d}/${tool.gridVia.h}` : ''} data-grid-via onchange={(e) => { const [d, h] = e.currentTarget.value.split('/').map(Number); tool.gridVia = d ? { d, h } : null; }}>
          <option value="">{tr('as the net')}</option>{#each VIAS as [d, h]}<option value={`${d}/${h}`}>{d} / {h} mm</option>{/each}
        </select></label>
      <label>{tr('Net')}
        <select bind:value={tool.gridNet} data-grid-net><option value="">{tr('of the copper there')}</option>{#each pcb.nets as n (n.id)}<option value={n.id}>{n.name}</option>{/each}</select></label>
      <span class="hint" role="status">{tool.corners.length && tool.plan?.ok ? tr`${tool.plan.vias.length} vias` : tr('Click two opposite corners')}</span>
    {:else}<span class="hint">{tr`Via ${tool.viaKind?.d ?? pcb.rules.via} mm, hole ${tool.viaKind?.h ?? pcb.rules.drill} mm`}</span>{/if}
  {:else if tool.tool === 'zone'}
    <span class="hint">{tr('Click the corners, then the first one again')}</span>
    {#if tool.zoneMode === 'copper'}<button onclick={() => tool.addZone()}>{tr('Fill the whole board')}</button>{:else}<span>{tr('Area with its own rules')}</span>{/if}
  {:else if tool.tool === 'text'}
    <label>{tr('Layer')}
      <select bind:value={tool.textLayer} data-text-layer>{#each TEXT_LAYERS(pcb) as l}<option value={l}>{layerName(pcb, l)}</option>{/each}</select>
    </label>
    <label>{tr('Height')}
      <select bind:value={tool.textSize}>{#each [0.8, 1, 1.5, 2, 3, 5, 8] as s}<option value={s}>{len(s, 3)}</option>{/each}</select>
    </label>
    <span class="hint">{tr('Click where the text goes')}</span>
  {:else if tool.tool === 'shape'}
    <label>{tr('Shape')}
      <select bind:value={tool.shape} data-shape onchange={() => (tool.corners = [])}>{#each SHAPES as [v, name]}<option value={v}>{tr(name)}</option>{/each}</select>
    </label>
    {#if tool.shape === 'hole' || tool.shape === 'slot'}
      <label>{tool.shape === 'hole' ? tr('Diameter') : tr('Width')}
        <select bind:value={tool.holeSize}>{#each [...new Set([1, 1.5, 2, 2.2, 2.7, 3.2, 4.3, 5.3, 6, 8, 10, 15, 20, tool.holeSize])].sort((a, b) => a - b) as d}<option value={d}>{len(d, 3)}</option>{/each}</select>
      </label>
    {:else if tool.shape !== 'outline'}
      <label>{tr('Rounded corners')}
        <select bind:value={tool.cutRadius}>{#each [0, 0.5, 1, 2, 3, 5] as d}<option value={d}>{len(d, 3)}</option>{/each}</select>
      </label>
    {/if}
    <span class="hint">{tool.shape === 'hole' ? tr('Click where the hole goes') : tool.shape === 'slot' ? tr('Click both ends of the slot') : tool.shape === 'rect' ? tr('Click two opposite corners') : tr('Click the corners, then the first one again')}</span>
  {:else if tool.tool === 'connect'}
    <span class="hint">{tool.from ? tr`${tool.from.ref} belongs with…` : tr('Click two pads that belong together')}</span>
  {:else if tool.tool === 'cable'}
    <span class="hint">{tr('Click two pads, or a terminal of an instrument and a pad')}</span>
  {:else if tool.tool === 'measure'}
    <span class="hint">{tr('Click two places')}</span>
  {:else if picked}
    <span class="hint" data-hint="part">{tr('Click one of its pads: a track starts there · double click: its window · R: turn')}</span>
  {:else if tool.group.length}
    <span>{tr`${tool.group.length} selected`}</span>
    {#if tool.carrying}<span class="hint">{tr('Click: put it down · Esc: not at all')}</span>{:else}<button data-group onclick={(e) => onedit('group', e.clientX, e.clientY - 360)}>{tr('Change them…')}</button>{/if}
  {/if}
  {#if tool.gauge}
    {@const g = tool.gauge} {@const low = g.goal !== undefined && g.now < g.goal - g.tol} {@const high = (g.goal !== undefined && g.now > g.goal + g.tol) || (g.most !== undefined && g.now > g.most)}
    <span class="gauge" class:low class:high role="status" data-gauge title={tr('Length of the net with the track being drawn')}>
      {g.name} <meter min="0" max={(g.goal ?? g.most ?? 1) * 1.25} value={g.now}></meter> {len(g.now)} / {len(g.goal ?? g.most!)}{g.from ? ` (${g.from})` : ''}</span>
  {/if}
  <span class="xy">
    {#if typing}
      <!-- svelte-ignore a11y_autofocus -->
      <input autofocus data-typed-place placeholder={tr('x y, or @ x y')} title={tr('A place counted from the origin, or with @ from the last click. Enter: the tool in hand clicks there, or the selected part goes there.')} spellcheck="false" autocomplete="off"
        onkeydown={(e) => { if (e.key === 'Escape') (e.stopPropagation(), (typing = false)); if (e.key === 'Enter') goTyped(e.currentTarget); }} onblur={() => (typing = false)} /> {unitName()}
    {:else}<button data-xy title={tr('Where the mouse is. Click (or press =) to type a place in')} onclick={() => (typing = true)}>X {shown(toMm(tool.mouseAt.x - tool.origin.x), 2)} Y {shown(toMm(tool.mouseAt.y - tool.origin.y), 2)}</button>{/if}
    <button data-unit title={tr('Millimetres or mils')} onclick={() => (settings.units = settings.units === 'mm' ? 'mil' : 'mm')}>{unitName()}</button>
    <button data-zero title={tr('Count coordinates from the last place clicked')} onclick={() => tool.setOrigin(tool.origin.x === tool.last.x && tool.origin.y === tool.last.y ? undefined : tool.last)}>⌖</button>
  </span>
  <label title={tr('Grid of parts, tracks and vias (G)')}>{tr('Grid')}
    <select bind:value={settings.grid}>{#each GRIDS as g}<option value={g}>{len(g, 3)}</option>{/each}</select>
  </label>
  {#if pcb.nets.length}<span class="left" title={tr('Connections still without copper')}>{left ? tr`${left} to lay` : tr('all laid')}</span>{/if}
</div>

<div class="layers" role="group" aria-label={tr('Layers')}>
  <div class="head">
    <button class="fold" aria-expanded={settings.layerBox} title={settings.layerBox ? tr('Fold away') : tr('Unfold')} onclick={() => (settings.layerBox = !settings.layerBox)}>{settings.layerBox ? '▾' : '▸'} {tr('Layers')}</button>
    <select aria-label={tr('Look')} title={tr('Copper in the colors of its layers, or as the finished board looks')} value={flat ? settings.look : settings.look3d} onchange={(e) => { const v = e.currentTarget.value as Settings['look']; if (flat) settings.look = v; else settings.look3d = v; }}>
      <option value="layers">{tr('By layers')}</option><option value="real">{tr('Finished board')}</option>
    </select>
  </div>
  {#if settings.layerBox}
  {#each tool.layers as l (l)}
    <div class="row" class:active={tool.active === l}>
      <button class="eye" class:off={tool.hidden[l]} aria-pressed={!tool.hidden[l]} aria-label={tr`Show ${layerName(pcb, l)}`} title={tool.hidden[l] ? tr('Show') : tr('Hide')} onclick={() => (tool.hidden[l] = !tool.hidden[l])}>{tool.hidden[l] ? '○' : '●'}</button>
      <button class="name" aria-pressed={tool.active === l} data-layer-button={l} title={tr('The active layer: new tracks go there (PgUp, PgDn)')} onclick={() => tool.setLayer(l)}><i style:background={LAYER_COLORS[l]}></i>{layerName(pcb, l)}</button>
    </div>
  {/each}
  <label title={tr('Ctrl+H')}>{tr('Other layers')}
    <select bind:value={settings.otherLayers}><option value="normal">{tr('normal')}</option><option value="dim">{tr('dimmed')}</option><option value="hide">{tr('hidden')}</option></select>
  </label>
  <label title={flat ? 'Shift+Z' : tr('3D models of the parts on the board: on, see-through or off (Shift+Z)')}>{flat ? tr('Parts') : tr('3D models')}
    <select bind:value={tool.parts} data-models><option value="solid">{tr('as they look')}</option><option value="faded">{tr('see-through')}</option><option value="outline">{flat ? tr('outlines') : tr('off')}</option></select>
  </label>
  <label class="check"><input type="checkbox" bind:checked={settings.zoneFill} /> {tr('Copper areas filled')}</label>
  <div class="foot">
    <button aria-pressed={tool.flipped} class:on={tool.flipped} title={tr('Look at the board from below (Shift+F)')} onclick={() => tool.turnOver()}>{tr('From below')}</button>
    <button title={tr('Size, number of layers and design rules')} onclick={(e) => onedit('board', e.clientX - 260, e.clientY - 420)}>{tr('Board…')}</button>
  </div>
  {/if}
</div>

<style>
  .tools { display: flex; flex-wrap: wrap; align-items: center; gap: 1px; }
  .tool { display: flex; border-radius: 5px; }
  .tool.on { background: color-mix(in srgb, var(--accent) 22%, transparent); }
  .tools button[data-tool] { width: 1.85rem; height: 1.85rem; padding: 0.22rem; border: none; border-radius: 5px; background: none; }
  .tools button[data-tool]:hover { background: var(--hover); }
  .tools button[data-tool].on { background: var(--accent); color: var(--on-accent); }
  .tools button[data-tool] { position: relative; }
  /* The name of a tool shows at once, not after the browser's pause. */
  .tip { display: none; position: absolute; z-index: 30; top: calc(100% + 5px); left: 0; width: max-content; max-width: 19rem; padding: 0.35rem 0.6rem; border: 1px solid var(--control-line); border-radius: 6px; background: var(--surface); color: var(--fg); box-shadow: 0 4px 12px var(--shadow); font-size: 0.76rem; line-height: 1.35; text-align: left; white-space: normal; pointer-events: none; }
  .tip kbd { font: inherit; opacity: 0.65; }
  @media (hover: hover) { button:hover > .tip { display: block; } }
  button:focus-visible > .tip { display: block; }
  .tools svg { display: block; width: 100%; height: 100%; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  .status { position: absolute; z-index: 2; left: 0.6rem; bottom: 0.5rem; max-width: calc(100% - 19.5rem); display: flex; flex-wrap: wrap; align-items: center; gap: 0.3rem 0.8rem; padding: 0.25rem 0.6rem; border: 1px solid var(--control-line); border-radius: 7px; background: var(--control); font-size: 0.78rem; }
  .status label { display: flex; align-items: center; gap: 0.3rem; color: var(--muted); }
  select { font-size: 0.76rem; padding: 0.05rem 0.2rem; }
  .status input { width: 4.2rem; font-size: 0.76rem; }
  .status button { font-size: 0.76rem; padding: 0.1rem 0.5rem; }
  .hint { color: var(--muted); }
  .left { font-variant-numeric: tabular-nums; }
  progress { width: 7rem; }
  .gauge meter { width: 5rem; vertical-align: middle; }
  .gauge.low { color: var(--warn); }
  .gauge.high { color: var(--error); }
  .xy { display: inline-flex; align-items: center; gap: 0.2rem; font-variant-numeric: tabular-nums; }
  .xy button { padding: 0.05rem 0.3rem; font-size: 0.75rem; }
  .xy [data-xy] { min-width: 8.2rem; text-align: left; }
  .xy input { width: 8rem; padding: 0.05rem 0.3rem; font-size: 0.78rem; }
  .layers { position: absolute; z-index: 2; right: 0.6rem; bottom: 0.5rem; width: 15.5rem; display: grid; gap: 0.15rem; padding: 0.4rem 0.5rem; border: 1px solid var(--control-line); border-radius: 7px; background: var(--control); font-size: 0.78rem; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 0.3rem; margin-bottom: 0.15rem; }
  .fold { border: none; background: none; padding: 0; font-size: 0.8rem; font-weight: 700; }
  .row { display: flex; align-items: center; border-radius: 4px; }
  .row.active { background: color-mix(in srgb, var(--accent) 20%, transparent); }
  .row button { border: none; background: none; font-size: 0.78rem; padding: 0.12rem 0.25rem; }
  .eye { width: 1.3rem; }
  .eye.off { color: var(--faint); }
  .name { flex: 1; display: flex; align-items: center; gap: 0.35rem; text-align: left; }
  .name i { width: 0.75rem; height: 0.75rem; border-radius: 2px; }
  .layers label { display: flex; align-items: center; justify-content: space-between; gap: 0.3rem; color: var(--muted); }
  .layers label select { max-width: 8.2rem; }
  .layers .check { justify-content: flex-start; }
  .foot { display: flex; gap: 0.3rem; margin-top: 0.2rem; }
  .foot button { flex: 1; font-size: 0.76rem; padding: 0.15rem 0.3rem; }
  .foot button.on { background: var(--accent); color: var(--on-accent); }
  /* Phones: what the tool is set to takes the bottom, the layers stand above it. */
  @media (max-width: 600px) {
    .status { left: 0.3rem; right: 0.3rem; bottom: 0.3rem; max-width: none; }
    .status .xy [data-xy] { min-width: 0; }
    .layers { right: 0.3rem; bottom: 4.2rem; max-width: 70vw; }
    .layers:not(:has(.row)) { width: auto; }
  }
</style>
