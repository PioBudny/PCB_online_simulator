<script lang="ts">
  // The property window's contents for what the board is made of: the board itself, a track, a via, a copper area, and the
  // name and class of a net.
  import type { Snippet } from 'svelte';
  import { tr } from '../lib/i18n';
  import type { Circuit } from '../lib/circuit';
  import type { Result } from '../lib/simulate';
  import { si } from '../lib/parts/format';
  import { trackLimit } from '../lib/overlays';
  import { MAX_SIDE } from '../lib/files';
  import { copperOf } from '../lib/pcb/copper';
  import { LAYER_NAMES, PRESETS, layersOf, mm, snap, toMm, type Layer, type Pcb, type Rules } from '../lib/pcb/types';
  import { collidingLayers, setLayers } from '../lib/pcb/layers';
  import type { BoardTool } from '../lib/pcb/tool.svelte';

  type Props = { circuit: Circuit; result: Result; id: string; tool: BoardTool; snapshot: () => void; title: Snippet<[text: string, small?: string]>; close: () => void };
  let { circuit, result, id, tool, snapshot, title, close }: Props = $props();
  const pcb = $derived(circuit.pcb!);
  const plain = $derived($state.snapshot(circuit) as Circuit);
  const what = $derived(id.slice(2));
  const track = $derived(id.startsWith('t:') ? pcb.tracks.find((t) => t.id === what) : undefined);
  const via = $derived(id.startsWith('t:') ? pcb.vias.find((v) => v.id === what) : undefined);
  const zone = $derived(id.startsWith('z:') ? pcb.zones.find((z) => z.id === what) : undefined);
  const layers = $derived(layersOf(pcb));
  const len = $derived(track ? toMm(Math.hypot(track.a.x - track.b.x, track.a.y - track.b.y)) : 0);
  const amps = $derived(Math.abs(result.trackI[what] ?? 0));
  const limit = $derived(track ? trackLimit(toMm(track.w), track.layer === '1' || track.layer === '2') : 1);
  /** The declared net of the thing the window is about. */
  const net = $derived.by(() => {
    if (id.startsWith('n:')) return pcb.nets.find((n) => n.pins.includes(what));
    if (zone) return pcb.nets.find((n) => n.id === zone.net);
    if (!track && !via) return;
    const cu = copperOf(plain), own = [...(cu.nets.get(cu.node.get(what) ?? '') ?? [])][0];
    return pcb.nets.find((n) => n.id === own);
  });
  const volts = $derived(track || via ? result.v[copperOf(plain).node.get(what) ?? ''] : undefined);

  const RULES: [keyof Rules, string, number, number][] = [
    ['track', 'New track', 0.09, 5], ['power', 'New power track', 0.09, 10], ['clear', 'Clearance', 0.05, 5], ['min', 'Thinnest track', 0.05, 5],
    ['via', 'New via', 0.3, 5], ['drill', 'Hole of a new via', 0.1, 4], ['ring', 'Copper round a hole', 0, 2], ['edge', 'Copper to edge', 0, 5], ['holes', 'Hole to hole', 0, 5],
  ];
  const preset = $derived(PRESETS.find((p) => JSON.stringify(p.rules) === JSON.stringify($state.snapshot(pcb.rules)))?.id ?? '');
  /** A number field in mm: takes what is typed when it is within the range. */
  function take(e: Event & { currentTarget: HTMLInputElement }, now: number, lo: number, hi: number, set: (mm: number) => void) {
    const v = parseFloat(e.currentTarget.value.replace(',', '.'));
    if (!(v >= lo && v <= hi)) return void (e.currentTarget.value = String(now));
    if (Math.abs(v - now) > 1e-6) snapshot(), set(v);
  }
  const r2 = (x: number) => +x.toFixed(3);
  function changeLayers(n: Pcb['layers']) {
    const c = setLayers($state.snapshot(pcb) as Pcb, n);
    snapshot();
    circuit.pcb = c;
  }
  const lost = $derived(([1, 2, 4] as const).map((n) => collidingLayers(pcb, n)));
</script>

{#snippet num(label: string, now: number, lo: number, hi: number, set: (mm: number) => void)}
  <label class="field">{label}
    <span><input type="text" inputmode="decimal" value={r2(now)} spellcheck="false" autocomplete="off" onchange={(e) => take(e, r2(now), lo, hi, set)} /> mm</span>
  </label>
{/snippet}
{#snippet netFields()}
  {#if net}
    <div class="grid">
      <label class="field">{tr('Net')}
        <input type="text" value={net.name} maxlength="16" spellcheck="false" aria-label={tr('Name of the net')} onchange={(e) => { const v = e.currentTarget.value.trim(); if (v && !pcb.nets.some((n) => n !== net && n.name === v)) snapshot(), (net!.name = v); else e.currentTarget.value = net!.name; }} />
      </label>
      <label class="field">{tr('Class')}
        <select value={net.cls ?? ''} title={tr('Power nets get wider tracks')} onchange={(e) => { snapshot(); if (e.currentTarget.value) net!.cls = 'power'; else delete net!.cls; }}>
          <option value="">{tr('signal')}</option><option value="power">{tr('power')}</option>
        </select>
      </label>
    </div>
    <p class="pins">{net.pins.join(', ')}</p>
  {/if}
{/snippet}

{#if id === 'board'}
  {@render title(tr('Board'), `${r2(toMm(pcb.w))} × ${r2(toMm(pcb.h))} mm`)}
  <div class="grid">
    {@render num(tr('Width'), toMm(pcb.w), 10, toMm(MAX_SIDE), (v) => (pcb.w = snap(mm(v))))}
    {@render num(tr('Height'), toMm(pcb.h), 10, toMm(MAX_SIDE), (v) => (pcb.h = snap(mm(v))))}
    <label class="field wide">{tr('Copper layers')}
      <select value={pcb.layers} data-board-layers onchange={(e) => changeLayers(+e.currentTarget.value as Pcb['layers'])}>
        {#each [1, 2, 4] as const as n, k}<option value={n}>{n === 1 ? tr('1 (bottom only)') : n === 2 ? tr('2 (top and bottom)') : tr('4 (two inside)')}{lost[k] ? tr` – takes ${lost[k]} tracks off` : ''}</option>{/each}
      </select>
    </label>
    <label class="field wide">{tr('Design rules')}
      <select value={preset} onchange={(e) => { const p = PRESETS.find((q) => q.id === e.currentTarget.value); if (p) snapshot(), (pcb.rules = { ...p.rules }); }}>
        {#if !preset}<option value="">{tr('Own')}</option>{/if}
        {#each PRESETS as p}<option value={p.id}>{tr(p.name)}</option>{/each}
      </select>
    </label>
    {#each RULES as [k, label, lo, hi] (k)}{@render num(tr(label), pcb.rules[k], lo, hi, (v) => (pcb.rules[k] = v))}{/each}
  </div>
  <p class="pins">{tr`${pcb.tracks.length} tracks, ${pcb.vias.length} vias, ${pcb.zones.length} copper areas, ${pcb.nets.length} nets`}</p>
{:else if track}
  {@render title(tr('Track'), tr(LAYER_NAMES[track.layer]))}
  <div class="grid">
    {@render num(tr('Width'), toMm(track.w), pcb.rules.min, 20, (v) => (track!.w = snap(mm(v))))}
    <label class="field">{tr('Layer')}
      <select value={track.layer} onchange={(e) => { snapshot(); track!.layer = e.currentTarget.value as Layer; }}>
        {#each layers as l}<option value={l}>{tr(LAYER_NAMES[l])}</option>{/each}
      </select>
    </label>
  </div>
  <p class="readout">
    <span>{tr('Length')}</span><b>{len.toFixed(2)} mm</b>
    <span>{tr('Voltage')}</span><b>{si(volts ?? 0, 'V')}</b>
    <span>{tr('Current')}</span><b>{si(amps, 'A')}</b>
    <span title={tr('The current that warms this track by 10 °C (IPC-2221, 35 µm copper)')}>{tr('Can carry')}</span><b class:over={amps > limit}>{si(limit, 'A')}</b>
  </p>
  {@render netFields()}
  <div class="acts">
    <button onclick={() => (tool.selectNet(what), close())}>{tr('Select the whole net')}</button>
    <button onclick={() => { snapshot(); const own = new Set(copperOf(plain).members.get(copperOf(plain).node.get(what)!)?.map((x) => x.ref)); for (const t of pcb.tracks) if (own.has(t.id)) t.w = track!.w; }}>{tr('This width for the whole net')}</button>
  </div>
{:else if via}
  {@render title(tr('Via'))}
  <div class="grid">
    {@render num(tr('Diameter'), toMm(via.d), toMm(via.h) + 0.05, 10, (v) => (via!.d = snap(mm(v))))}
    {@render num(tr('Hole'), toMm(via.h), 0.1, toMm(via.d) - 0.05, (v) => (via!.h = snap(mm(v))))}
  </div>
  <p class="readout"><span>{tr('Voltage')}</span><b>{si(volts ?? 0, 'V')}</b></p>
  {@render netFields()}
{:else if zone}
  {@render title(tr('Copper area'), tr(LAYER_NAMES[zone.layer]))}
  <div class="grid">
    <label class="field">{tr('Net')}
      <select value={zone.net} data-zone-net onchange={(e) => { snapshot(); zone!.net = e.currentTarget.value; }}>
        {#if !net}<option value={zone.net}>{tr('none')}</option>{/if}
        {#each pcb.nets as n}<option value={n.id}>{n.name}</option>{/each}
      </select>
    </label>
    <label class="field">{tr('Layer')}
      <select value={zone.layer} onchange={(e) => { snapshot(); zone!.layer = e.currentTarget.value as Layer; }}>
        {#each layers as l}<option value={l}>{tr(LAYER_NAMES[l])}</option>{/each}
      </select>
    </label>
    <label class="field wide" title={tr('Where areas of two nets overlap, the one with the higher number gets the place')}>{tr('Priority')}
      <input type="number" min="0" max="99" value={zone.top ?? 0} onchange={(e) => { snapshot(); zone!.top = Math.max(0, Math.min(99, Math.round(+e.currentTarget.value) || 0)); }} />
    </label>
  </div>
  <div class="acts">
    <button onclick={() => { tool.picking = zone!.id; close(); }}>{tr('Pick the net on the board')}</button>
    <button onclick={() => (tool.remove([id]), close())}>{tr('Delete')}</button>
  </div>
{:else}
  {@render netFields()}
  <div class="acts">
    {#if net}
      <button onclick={() => (tool.autorun(new Set([net!.id])), close())}>{tr('Lay this net')}</button>
      <button title={tr('The copper stays; only the note of what belongs together goes')} onclick={() => { snapshot(); pcb.nets = pcb.nets.filter((n) => n !== net); close(); }}>{tr('Forget the connection')}</button>
    {/if}
  </div>
{/if}

<style>
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0.35rem 0.5rem; margin-bottom: 0.4rem; }
  .field { display: flex; flex-direction: column; gap: 0.1rem; min-width: 0; font-size: 0.8rem; color: var(--muted); }
  .wide { grid-column: 1 / -1; }
  .field input, .field select { box-sizing: border-box; width: 100%; min-width: 0; padding: 0.15rem 0.3rem; font-size: 0.85rem; color: var(--fg); }
  .field span { display: flex; align-items: center; gap: 0.25rem; }
  .readout { display: grid; grid-template-columns: auto 1fr; gap: 0.15rem 0.6rem; margin: 0.4rem 0; }
  .readout > span { color: var(--muted); }
  .over { color: var(--error); }
  .pins { margin: 0 0 0.4rem; font-size: 0.78rem; color: var(--muted); overflow-wrap: anywhere; max-height: 4.5rem; overflow: auto; }
  .acts { display: flex; flex-wrap: wrap; gap: 0.3rem; margin: 0.4rem 0 0.1rem; }
  .acts button { flex: 1 1 auto; font-size: 0.8rem; padding: 0.2rem 0.5rem; }
</style>
