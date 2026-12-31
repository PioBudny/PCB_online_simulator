<script lang="ts">
  // The window that works out the impedance of a track or a pair on this board (Board → Track impedance), and the width it
  // needs for a wanted one; the width can be given to a net class or to the pairs.
  import { tr } from '../lib/i18n';
  import Dialog from './Dialog.svelte';
  import { cutOf, impedance, widthFor } from '../lib/pcb/impedance';
  import { LAYER_NAMES, classesOf, layersOf, stackOf, type Layer, type NetClass, type Pcb, type Stack } from '../lib/pcb/types';

  let { open = $bindable(), pcb, change }: { open: boolean; pcb: Pcb; change: (f: (b: Pcb) => void) => void } = $props();
  let kind = $state<'single' | 'pair'>('single'), chosen = $state<Layer>('F'), w = $state(0.35), gap = $state(0.2), ground = $state(false), side = $state(0.3), mask = $state(true), want = $state(50), cls = $state('');
  const layer = $derived(layersOf(pcb).includes(chosen) ? chosen : layersOf(pcb)[0]);
  const stack = $derived(stackOf(pcb));
  const cut = $derived(cutOf(pcb, layer, { w, mask, ...(kind === 'pair' ? { gap } : {}), ...(ground ? { side } : {}) }));
  const q = $derived(open ? impedance(cut) : null);
  let found = $state<number | null | undefined>();
  $effect(() => { void cut; void want; found = undefined; });
  const STACK: [keyof Stack, string, number, number][] = $derived([
    ['cu', 'Outer copper', 0.005, 0.3], ...(pcb.layers === 4 ? [['inner', 'Inner copper', 0.005, 0.3], ['pre', 'Under the outer layers', 0.03, 4], ['core', 'In the middle', 0.03, 4]] as [keyof Stack, string, number, number][] : [['core', 'Board', 0.03, 4]] as [keyof Stack, string, number, number][]), ['er', 'Permittivity', 1, 15],
  ]);
  const num = (e: Event, lo: number, hi: number, set: (v: number) => void, old: number) => {
    const el = e.currentTarget as HTMLInputElement, v = parseFloat(el.value.replace(',', '.'));
    if (v >= lo && v <= hi) set(v); else el.value = String(old);
  };
  const r3 = (x: number) => +x.toFixed(3);
  function find() {
    const x = widthFor(cut, want, 0.05, 12);
    if (x === null) return void (found = null);
    w = r3(x);
    queueMicrotask(() => (found = w));
  }
  const className = (c: NetClass) => (['', 'power', 'hv'].includes(c.id) ? tr(c.name) : c.name);
  function use() {
    change((b) => {
      if (kind === 'pair') return void (b.pair = { w, gap });
      if (!cls) return void (b.rules.track = w);
      if (cls === 'power') return void (b.rules.power = w);
      const now = classesOf(b).find((c) => c.id === cls)!;
      b.classes = [...(b.classes ?? []).filter((c) => c.id !== cls), { ...now, track: w }];
    });
  }
  // The drawing: millimetres, the copper drawn thicker than it is.
  const pic = $derived.by(() => {
    const T = 0.09 * Math.max(cut.below, 0.4), W = Math.max(cut.w * (kind === 'pair' ? 2 : 1) + (kind === 'pair' ? gap : 0) + (ground ? 2 * side : 0), cut.below) * 1.7 + 0.4;
    const tracks = kind === 'pair' ? [-gap / 2 - w, gap / 2] : [-w / 2], edge = Math.max(...tracks) + w;
    return { T, W, tracks, edge, top: cut.above ?? Math.max(0.35 * cut.below, 2.5 * T), H: cut.below + (cut.above ?? Math.max(0.35 * cut.below, 2.5 * T)) + 2 * T };
  });
</script>

<Dialog title={tr('Track impedance')} bind:open>
  <p class="note">{tr('How a fast signal sees a track over whole ground copper on the next layer. Without that copper there is no such impedance.')}</p>
  <svg viewBox="{-pic.W / 2} {-pic.top - pic.T} {pic.W} {pic.H + pic.T}" role="img" aria-label={tr('Cut across the board')}>
    <rect class="board" x={-pic.W / 2} y={cut.above ? -cut.above : 0} width={pic.W} height={cut.below + (cut.above ?? 0)} />
    <rect class="copper gnd" x={-pic.W / 2} y={cut.below} width={pic.W} height={pic.T} />
    {#if cut.above}<rect class="copper gnd" x={-pic.W / 2} y={-cut.above - pic.T} width={pic.W} height={pic.T} />{/if}
    {#each pic.tracks as x}<rect class="copper" {x} y={-pic.T} width={w} height={pic.T} />{/each}
    {#if ground}<rect class="copper gnd" x={pic.edge + side} y={-pic.T} width={pic.W} height={pic.T} /><rect class="copper gnd" x={-pic.edge - side - pic.W} y={-pic.T} width={pic.W} height={pic.T} />{/if}
  </svg>
  <div class="grid">
    <label>{tr('Tracks')} <select bind:value={kind} data-z-kind onchange={() => (want = kind === 'pair' ? 100 : 50)}><option value="single">{tr('One track')}</option><option value="pair">{tr('Differential pair')}</option></select></label>
    <label>{tr('Layer')} <select value={layer} data-z-layer onchange={(e) => (chosen = e.currentTarget.value as Layer)}>{#each layersOf(pcb) as l}<option value={l}>{tr(LAYER_NAMES[l])}</option>{/each}</select></label>
    <label>{tr('Width')} <span><input type="text" inputmode="decimal" value={r3(w)} data-z-width onchange={(e) => num(e, 0.05, 20, (v) => (w = v), r3(w))} /> mm</span></label>
    {#if kind === 'pair'}<label>{tr('Gap')} <span><input type="text" inputmode="decimal" value={gap} data-z-gap onchange={(e) => num(e, 0.05, 10, (v) => (gap = v), gap)} /> mm</span></label>{/if}
    <label class="check"><input type="checkbox" bind:checked={ground} /> {tr('Ground copper beside it')}</label>
    {#if ground}<label>{tr('Distance')} <span><input type="text" inputmode="decimal" value={side} onchange={(e) => num(e, 0.05, 10, (v) => (side = v), side)} /> mm</span></label>{/if}
    {#if !cut.above}<label class="check"><input type="checkbox" bind:checked={mask} /> {tr('Solder mask over it')}</label>{/if}
  </div>
  {#if q}
    <p class="result" role="status" data-z={(q.diff ?? q.z).toFixed(1)}>
      <b>{(q.diff ?? q.z).toFixed(1)} Ω</b>
      <span>{q.diff ? tr`between the two tracks (${q.z.toFixed(1)} Ω each)` : tr('to ground')} · {tr`delay ${q.delay.toFixed(2)} ps/mm`} · ε<sub>eff</sub> {q.eff.toFixed(2)}</span>
    </p>
  {/if}
  <div class="row">
    <label>{tr('Wanted')} <input type="text" inputmode="decimal" value={want} data-z-want onchange={(e) => num(e, 5, 400, (v) => (want = v), want)} /> Ω</label>
    <button data-z-find onclick={find}>{tr('Find the width')}</button>
    {#if found === null}<span class="warn">{tr('No width gives that here.')}</span>{/if}
  </div>
  <div class="row">
    {#if kind === 'single'}<label>{tr('Class')} <select bind:value={cls} data-z-class>{#each classesOf(pcb) as c (c.id)}<option value={c.id}>{className(c)}</option>{/each}</select></label>{/if}
    <button class="primary" data-z-use onclick={use}>{kind === 'pair' ? tr`Lay pairs ${r3(w)} mm wide, ${gap} mm apart` : tr`New tracks of the class ${r3(w)} mm wide`}</button>
  </div>
  <details>
    <summary>{tr('What the board is built of')}</summary>
    <div class="grid">
      {#each STACK as [k, name, lo, hi] (k)}
        <label>{tr(name)} <span><input type="text" inputmode="decimal" value={stack[k]} data-stack={k} onchange={(e) => num(e, lo, hi, (v) => change((b) => (b.stack = { ...stackOf(b), [k]: v })), stack[k])} /> {k === 'er' ? '' : 'mm'}</span></label>
      {/each}
    </div>
    {#if pcb.stack}<button onclick={() => change((b) => delete b.stack)}>{tr('As usual again')}</button>{/if}
  </details>
</Dialog>

<style>
  p { font-size: 0.88rem; }
  .note { color: var(--muted); font-size: 0.82rem; }
  svg { display: block; width: 100%; height: 8rem; margin: 0.3rem 0 0.6rem; }
  .board { fill: #3f7d4e; opacity: 0.55; }
  .copper { fill: #d08a3c; }
  .gnd { fill: #a56a2a; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0.3rem 1rem; font-size: 0.86rem; }
  label { display: flex; align-items: center; justify-content: space-between; gap: 0.4rem; }
  .check { justify-content: flex-start; }
  input[type='text'] { width: 4rem; }
  .result { display: flex; align-items: baseline; gap: 0.7rem; margin: 0.7rem 0; }
  .result b { font-size: 1.35rem; white-space: nowrap; }
  .result span { color: var(--muted); font-size: 0.82rem; }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem 0.7rem; margin: 0.4rem 0; font-size: 0.86rem; }
  .warn { color: var(--warn); }
  details { margin-top: 0.6rem; font-size: 0.86rem; }
  summary { cursor: pointer; margin-bottom: 0.3rem; }
  .primary { background: var(--accent); color: #fff; border-color: var(--accent); }
</style>
