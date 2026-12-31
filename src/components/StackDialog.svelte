<script lang="ts">
  // The window of the layer stack (Board → Layer stack and vias): what the board is built of, layer by layer, its colors, and
  // the kinds of vias: which layers they join and how large they are. Kinds of vias can be kept for other boards.
  import { tr } from '../lib/i18n';
  import Dialog from './Dialog.svelte';
  import { layerName, setLayers, collidingLayers } from '../lib/pcb/layers';
  import { BUILDS, COPPER, FINISHES, KIND_NAMES, MASKS, MATERIALS, buildsOf, cleanSpan, depthOf, kindOf, stackOf, thickness } from '../lib/pcb/stack';
  import { addVia, fitsBoard, forgetVia, readyVias, savedVias, saveVia, type Saved } from '../lib/pcb/viatypes';
  import { BIT, LAYER_COLORS, layersOf, spanMask, toMm, type Layer, type Pcb, type Sheet, type Stack, type ViaType } from '../lib/pcb/types';

  type Props = { open: boolean; tab: 'stack' | 'vias'; pcb: Pcb; change: (f: (b: Pcb) => void) => void; chosen: string; onuse: (id: string) => void; onohms: () => void };
  let { open = $bindable(), tab = $bindable(), pcb, change, chosen, onuse, onohms }: Props = $props();
  const plain = $derived($state.snapshot(pcb) as Pcb);
  const layers = $derived(layersOf(pcb));
  const stack = $derived(stackOf(plain));
  const total = $derived(thickness(plain));
  const build = $derived(buildsOf(pcb.layers).find((b) => JSON.stringify([b.stack.cu, b.stack.gaps]) === JSON.stringify([stack.cu, stack.gaps]))?.id ?? '');
  let saved = $state<Saved[]>([]);
  $effect(() => { if (open) saved = savedVias(); });

  const r4 = (x: number) => +x.toFixed(4);
  const same = (s: Stack) => structuredClone($state.snapshot(s)) as Stack;
  function edit(f: (s: Stack) => void) { const s = same(stack); f(s); change((b) => (b.stack = s)); }
  const num = (e: Event, lo: number, hi: number, set: (v: number) => void, old: number) => {
    const el = e.currentTarget as HTMLInputElement, v = parseFloat(el.value.replace(',', '.'));
    if (v >= lo && v <= hi) set(r4(v)); else el.value = String(old);
  };
  /** Another number of layers; the look of the board stays. */
  function count(n: Pcb['layers']) { const next = setLayers($state.snapshot(pcb) as Pcb, n); change((b) => { delete b.stack; delete b.names; delete b.viaTypes; Object.assign(b, next); }); }
  function choose(id: string) {
    const s = BUILDS.find((b) => b.id === id);
    if (s) change((b) => (b.stack = { ...structuredClone(s.stack), ...(stack.mask && !s.stack.mask && { mask: stack.mask }), ...(stack.finish && { finish: stack.finish }) }));
  }
  function gap(k: number, g: Partial<Sheet>) { edit((s) => (s.gaps[k] = { ...s.gaps[k], ...g })); }
  function rename(l: Layer, name: string) { change((b) => { const n = { ...b.names }; if (name.trim()) n[l] = name.trim().slice(0, 24); else delete n[l]; if (Object.keys(n).length) b.names = n; else delete b.names; }); }

  // The picture: thin sheets drawn thicker than they are, or nothing would be seen of them.
  const cut = $derived.by(() => {
    const rows: { y: number; h: number; layer?: Layer; gap?: number }[] = [];
    let y = 0;
    const add = (h: number, more: { layer?: Layer; gap?: number }) => { rows.push({ y, h, ...more }); y += h; };
    layers.forEach((l, k) => { if (layers.length === 1) add(38, { gap: 0 }); add(5 + stack.cu[k] * 60, { layer: l }); if (stack.gaps[k] && layers.length > 1) add(9 + 24 * Math.sqrt(stack.gaps[k].h), { gap: k }); });
    return { rows, h: y };
  });
  const types = $derived((pcb.viaTypes ?? []) as ViaType[]);
  /** The vias side by side in the picture: that of the design rules first. */
  const pillars = $derived([{ id: '', name: tr('as the net'), d: pcb.rules.via, h: pcb.rules.drill }, ...types].slice(0, 12).map((t, k, all) => {
    const m = spanMask(t as ViaType), on = cut.rows.filter((r) => r.layer && m & BIT[r.layer]), y0 = layers.length === 1 ? 0 : on[0]?.y ?? 0, last = on.at(-1);
    return { ...t, x: (300 * (k + 0.5)) / all.length, w: Math.min(16, 4 + 14 * t.d), hole: Math.max(1.5, Math.min(12, 14 * t.h)), y0, y1: last ? last.y + last.h : cut.h, on };
  }));
  function setType(t: ViaType, c: Partial<ViaType>) {
    change((b) => (b.viaTypes = (b.viaTypes ?? []).map((o) => { if (o.id !== t.id) return o; const { from, to, ...n } = { ...($state.snapshot(o) as ViaType), ...c }; return { ...n, ...cleanSpan(b, { from: from ?? layers[0], to: to ?? layers.at(-1) }), ...(n.auto ? {} : { auto: undefined }) }; })));
  }
  function add(v: string) {
    const [where, k] = v.split(':'), kind: Saved | undefined = where === 'ready' ? readyVias(pcb.layers)[+k] : where === 'saved' ? saved[+k] : undefined;
    change((b) => addVia(b, kind ? { ...($state.snapshot(kind) as Saved), name: where === 'ready' ? tr(kind.name) : kind.name } : { name: tr`Via ${types.length + 1}`, d: b.rules.via, h: b.rules.drill }));
  }
  function drop(t: ViaType) { change((b) => { b.viaTypes = b.viaTypes!.filter((o) => o.id !== t.id); if (!b.viaTypes.length) delete b.viaTypes; }); }
  const used = (t: ViaType) => pcb.vias.filter((v) => Math.abs(toMm(v.d) - t.d) < 0.002 && Math.abs(toMm(v.h) - t.h) < 0.002 && v.from === t.from && v.to === t.to).length;
</script>

<Dialog title={tr('Layer stack and vias')} bind:open wide>
  <div class="tabs" role="tablist">
    <button role="tab" aria-selected={tab === 'stack'} onclick={() => (tab = 'stack')}>{tr('Layers')}</button>
    <button role="tab" aria-selected={tab === 'vias'} data-vias-tab onclick={() => (tab = 'vias')}>{tr('Vias')}</button>
  </div>
  <svg viewBox="0 0 300 {cut.h}" style:height="{Math.min(190, cut.h * 1.2)}px" preserveAspectRatio="none" role="img" aria-label={tr('Cut across the board')}>
    {#each cut.rows as r}
      {#if r.layer}<rect x="0" y={r.y} width="300" height={r.h} fill={LAYER_COLORS[r.layer]} opacity={tab === 'vias' ? 0.55 : 1}><title>{layerName(pcb, r.layer)}</title></rect>
      {:else}<rect class={stack.gaps[r.gap!].kind} x="0" y={r.y} width="300" height={r.h}><title>{tr(MATERIALS.find((m) => m.id === stack.gaps[r.gap!].mat)?.name ?? 'FR-4')}</title></rect>{/if}
    {/each}
    {#if tab === 'vias' && layers.length > 1}
      {#each pillars as p}
        <g class="pillar" class:on={chosen === p.id}>
          <rect class="barrel" x={p.x - p.hole / 2 - 1.6} y={p.y0} width={p.hole + 3.2} height={p.y1 - p.y0} />
          {#each p.on as r}<rect class="barrel" x={p.x - p.w / 2} y={r.y} width={p.w} height={r.h} />{/each}
          <rect class="hole" x={p.x - p.hole / 2} y={p.y0} width={p.hole} height={p.y1 - p.y0} />
          <title>{p.name}</title>
        </g>
      {/each}
    {/if}
  </svg>

  {#if tab === 'stack'}
    <div class="top">
      <label>{tr('Copper layers')}
        <select value={pcb.layers} data-stack-layers onchange={(e) => count(+e.currentTarget.value as Pcb['layers'])}>
          {#each [1, 2, 4, 6, 8] as const as n}{@const lost = collidingLayers(pcb, n)}<option value={n}>{n}{lost ? tr` – takes ${lost} tracks off` : ''}</option>{/each}
        </select></label>
      <label class="grow">{tr('Build')}
        <select value={build} data-stack-build onchange={(e) => choose(e.currentTarget.value)}>
          {#if !build}<option value="">{tr('Own')}</option>{/if}
          {#each buildsOf(pcb.layers) as b}<option value={b.id}>{tr(b.name)}</option>{/each}
        </select></label>
      <span class="total">{tr('Thickness')} <b data-stack-total>{total.toFixed(2)} mm</b></span>
    </div>
    <table>
      <thead><tr><th>{tr('Layer')}</th><th>{tr('Material')}</th><th>{tr('Thickness')}</th><th title={tr('Permittivity')}>ε<sub>r</sub></th></tr></thead>
      <tbody>
        {#each layers as l, k (l)}
          {#if layers.length === 1}{@render sheet(0)}{/if}
          <tr class="cu">
            <td><i style:background={LAYER_COLORS[l]}></i><input type="text" value={layerName(pcb, l)} maxlength="24" spellcheck="false" data-layer-name={l} aria-label={tr('Name of the layer')} onchange={(e) => { const v = e.currentTarget.value; rename(l, v === layerName({}, l) ? '' : v); }} /></td>
            <td>{tr('copper')}</td>
            <td><select value={stack.cu[k]} data-copper={l} aria-label={tr('Copper thickness')} onchange={(e) => edit((s) => (s.cu[k] = +e.currentTarget.value))}>{#each [...new Set([...COPPER, stack.cu[k]])].sort((a, b) => a - b) as t}<option value={t}>{r4(t * 1000)} µm</option>{/each}</select></td>
            <td></td>
          </tr>
          {#if layers.length > 1 && stack.gaps[k]}{@render sheet(k)}{/if}
        {/each}
      </tbody>
    </table>
    <div class="top">
      <label>{tr('Solder mask')} <select value={stack.mask ?? 'green'} data-stack-mask onchange={(e) => edit((s) => { if (e.currentTarget.value === 'green') delete s.mask; else s.mask = e.currentTarget.value; })}>{#each Object.entries(MASKS) as [id, m]}<option value={id}>{tr(m.name)}</option>{/each}</select></label>
      <label>{tr('Pads')} <select value={stack.finish ?? 'enig'} data-stack-finish onchange={(e) => edit((s) => { if (e.currentTarget.value === 'enig') delete s.finish; else s.finish = e.currentTarget.value; })}>{#each Object.entries(FINISHES) as [id, m]}<option value={id}>{tr(m.name)}</option>{/each}</select></label>
      <button onclick={() => { open = false; onohms(); }}>{tr('Track impedance…')}</button>
    </div>
    <p class="note">{tr('The simulation takes the resistance of tracks, how much current they carry, how heat spreads, impedances and fields from this build.')}</p>
  {:else if layers.length < 2}
    <p class="note">{tr('This board has copper on one side only.')}</p>
  {:else}
    <table class="vias">
      <thead><tr><th>{tr('Name')}</th><th>{tr('Hole')}</th><th>{tr('Diameter')}</th><th>{tr('From')}</th><th>{tr('To')}</th><th title={tr('The autorouter may use it')}>{tr('Auto')}</th><th></th></tr></thead>
      <tbody>
        <tr class:on={!chosen}><td><button class="use" onclick={() => onuse('')}>{tr('as the net')}</button></td><td>{pcb.rules.drill}</td><td>{pcb.rules.via}</td><td colspan="2">{tr('through')}</td><td>✓</td><td></td></tr>
        {#each types as t (t.id)}
          {@const kind = kindOf(plain, { from: t.from, to: t.to, hole: t.h })}{@const deep = (kind === 'through' ? total : depthOf(plain, $state.snapshot(t) as ViaType, kind === 'micro')) / t.h}
          <tr class:on={chosen === t.id} data-via-type={t.name}>
            <td><input type="text" value={t.name} maxlength="24" spellcheck="false" aria-label={tr('Name')} onchange={(e) => setType(t, { name: e.currentTarget.value.trim() || t.name })} />
              <small class:bad={deep > (kind === 'micro' ? 1.02 : 10.2)} title={tr('Depth of the hole to its width: a drill makes up to 10 to 1, a laser 1 to 1')}>{tr(KIND_NAMES[kind])} · {deep.toFixed(1)} : 1 · {tr`${used(t)} on the board`}</small></td>
            <td><input class="n" type="text" inputmode="decimal" value={t.h} aria-label={tr('Hole')} data-via-hole onchange={(e) => num(e, 0.05, t.d - 0.05, (v) => setType(t, { h: v }), t.h)} /></td>
            <td><input class="n" type="text" inputmode="decimal" value={t.d} aria-label={tr('Diameter')} data-via-d onchange={(e) => num(e, t.h + 0.05, 10, (v) => setType(t, { d: v }), t.d)} /></td>
            <td><select value={t.from ?? layers[0]} aria-label={tr('From')} data-via-from onchange={(e) => setType(t, { from: e.currentTarget.value as Layer })}>{#each layers.slice(0, -1) as l}<option value={l} disabled={layers.indexOf(l) >= layers.indexOf(t.to ?? 'B')}>{layerName(pcb, l)}</option>{/each}</select></td>
            <td><select value={t.to ?? layers.at(-1)} aria-label={tr('To')} data-via-to onchange={(e) => setType(t, { to: e.currentTarget.value as Layer })}>{#each layers.slice(1) as l}<option value={l} disabled={layers.indexOf(l) <= layers.indexOf(t.from ?? 'F')}>{layerName(pcb, l)}</option>{/each}</select></td>
            <td><input type="checkbox" checked={!!t.auto} data-via-auto aria-label={tr('The autorouter may use it')} onchange={(e) => setType(t, { auto: e.currentTarget.checked })} /></td>
            <td class="acts">
              <button data-via-use aria-pressed={chosen === t.id} title={tr('Take this via in hand')} onclick={() => onuse(t.id)}>{tr('Use')}</button>
              <button data-via-save title={tr('Keep it in this browser for other boards')} onclick={() => (saved = saveVia(plain, $state.snapshot(t) as ViaType))}>{saved.some((s) => s.name === t.name && s.d === t.d && s.h === t.h && s.from === t.from && s.to === t.to) ? '★' : '☆'}</button>
              <button aria-label={tr`Delete ${t.name}`} title={tr('Delete')} onclick={() => drop(t)}>✕</button>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
    <div class="top">
      <button data-via-add onclick={() => add('')}>{tr('New kind of via')}</button>
      <label class="grow">{tr('Ready ones')}
        <select value="" data-via-ready onchange={(e) => { if (e.currentTarget.value) add(e.currentTarget.value); e.currentTarget.value = ''; }}>
          <option value="">…</option>
          {#if saved.length}<optgroup label={tr('My saved ones')}>{#each saved as v, k}<option value="saved:{k}" disabled={!fitsBoard(plain, v)}>{v.name} ({v.d} / {v.h} mm)</option>{/each}</optgroup>{/if}
          <optgroup label={tr('Usual ones')}>{#each readyVias(pcb.layers) as v, k}<option value="ready:{k}">{tr(v.name)} ({v.d} / {v.h} mm)</option>{/each}</optgroup>
        </select></label>
    </div>
    {#if saved.length}
      <p class="note">{tr('Saved in this browser:')} {#each saved as v (v.name)}<span class="chip">{v.name} <button aria-label={tr`Forget ${v.name}`} onclick={() => (saved = forgetVia(v.name))}>✕</button></span>{/each}</p>
    {/if}
    <p class="note">{tr('Blind and buried vias join only some layers and leave the others free. Board makers ask more for them: each pair of layers is drilled and plated by itself.')}</p>
  {/if}
</Dialog>

{#snippet sheet(k: number)}
  {@const g = stack.gaps[k]}
  <tr class="gap">
    <td>{g.kind === 'core' ? tr('core') : tr('prepreg')} <button class="swap" title={tr('Core is hard and has copper on both sides; prepreg glues cores together')} aria-label={tr('Core or prepreg')} onclick={() => gap(k, { kind: g.kind === 'core' ? 'prepreg' : 'core' })}>⇄</button></td>
    <td><select value={g.mat} data-sheet-mat={k} aria-label={tr('Material')} onchange={(e) => { const m = MATERIALS.find((x) => x.id === e.currentTarget.value)!; gap(k, { mat: m.id, er: m.er }); }}>{#each MATERIALS.filter((m) => m.id !== 'alu' || layers.length === 1) as m}<option value={m.id}>{tr(m.name)}</option>{/each}</select></td>
    <td><input class="n" type="text" inputmode="decimal" value={r4(g.h)} data-sheet={k} aria-label={tr('Thickness')} onchange={(e) => num(e, 0.01, 6, (v) => gap(k, { h: v }), g.h)} /> mm</td>
    <td><input class="n" type="text" inputmode="decimal" value={g.er} data-sheet-er={k} aria-label={tr('Permittivity')} onchange={(e) => num(e, 1, 15, (v) => gap(k, { er: v }), g.er)} /></td>
  </tr>
{/snippet}

<style>
  .tabs { display: flex; gap: 0.2rem; margin-bottom: 0.5rem; border-bottom: 1px solid var(--line); }
  .tabs button { border: none; border-bottom: 2px solid transparent; border-radius: 0; background: none; padding: 0.2rem 0.6rem; color: var(--muted); }
  .tabs button[aria-selected='true'] { border-bottom-color: var(--accent); color: var(--fg); font-weight: 600; }
  svg { display: block; width: 100%; border-radius: 5px; }
  .core { fill: #c2b06c; }
  .prepreg { fill: #a9b36f; }
  .barrel { fill: #d08a3c; }
  .on .barrel { fill: #ffc14d; }
  .hole { fill: #14191a; }
  .top { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem 0.9rem; margin: 0.6rem 0; font-size: 0.84rem; }
  .top label { display: flex; align-items: center; gap: 0.35rem; }
  .grow { flex: 1; }
  .grow select { flex: 1; min-width: 0; }
  .total b { font-variant-numeric: tabular-nums; }
  table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
  th { font-weight: 500; text-align: left; color: var(--muted); font-size: 0.76rem; }
  td, th { padding: 0.12rem 0.3rem; }
  tbody tr { border-bottom: 1px solid var(--line); }
  .cu td { font-weight: 600; }
  .gap td { color: var(--muted); padding-left: 0.3rem; }
  td i { display: inline-block; width: 0.75rem; height: 0.75rem; margin-right: 0.35rem; border-radius: 2px; vertical-align: -1px; }
  td:has(> input.n) { white-space: nowrap; }
  td select, td input { font-size: 0.8rem; max-width: 100%; }
  td input[type='text'] { width: 10rem; }
  td input.n { width: 3.6rem; }
  .vias td input[type='text']:not(.n) { width: 9.5rem; }
  .vias td input.n { width: 3rem; }
  .vias td select { width: 7.4rem; }
  .vias small { display: block; color: var(--muted); font-size: 0.72rem; }
  .vias small.bad { color: var(--warn); }
  tr.on { background: color-mix(in srgb, var(--accent) 14%, transparent); }
  .acts { white-space: nowrap; }
  .acts button, .swap, .chip button { padding: 0 0.3rem; font-size: 0.78rem; }
  .use, .swap, .chip button { border: none; background: none; }
  .acts button[aria-pressed='true'] { background: var(--accent); color: var(--on-accent); }
  .note { margin: 0.4rem 0; color: var(--muted); font-size: 0.8rem; }
  .chip { display: inline-block; margin-right: 0.3rem; padding: 0 0.1rem 0 0.4rem; border: 1px solid var(--line); border-radius: 9px; color: var(--fg); }
</style>
