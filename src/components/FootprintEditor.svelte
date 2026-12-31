<script lang="ts">
  // The editor of footprints: pads are dragged on a grid or written in numbers, or made all at once from a case's sizes; the body
  // shows on the board and in 3D. All in millimetres from the middle.
  import { tr } from '../lib/i18n';
  import { untrack } from 'svelte';
  import Dialog from './Dialog.svelte';
  import { FP_FORMAT, validateFootprint, type FpFile, type FpPad } from '../lib/pcb/ownfp';
  import { bodySvg, padSvg, viewOf } from '../lib/pcb/fpview';
  import { bodyFor, generate, GEN_PRESETS, type GenSpec } from '../lib/pcb/fpgen';

  type Props = { open: boolean; file: FpFile | null; /** what the button says */ action: string; onsave: (f: FpFile) => void };
  let { open = $bindable(), file, action, onsave }: Props = $props();
  const START = GEN_PRESETS[0];
  const fresh = (g: GenSpec, name: string): FpFile => ({ format: FP_FORMAT, version: 1, name, pads: generate(g), body: bodyFor(g), height: g.height });
  let f = $state<FpFile>(fresh(START.spec, tr('My footprint'))), gen = $state<GenSpec>({ ...START.spec }), chosen = $state<number[]>([]), grid = $state(0.1), tool = $state<'select' | 'pad'>('select'), making = $state(false), error = $state('');
  let past: string[] = [], view = $state({ x: 0, y: 0, k: 40 }), size = $state({ w: 0, h: 0 }), svg = $state<SVGSVGElement>(), was = false;
  $effect(() => {
    if (open && !was) untrack(() => { if (start && of === file && JSON.stringify(f) !== start) (resumed = true), (error = ''); else begin(); });
    was = open;
  });
  /** A footprint left without saving (Esc, ✕) is there again when the window opens for the same one. */
  let start = '', of: FpFile | null = null, resumed = $state(false);
  function begin() {
    f = file ? (structuredClone($state.snapshot(file)) as FpFile) : fresh(START.spec, tr('My footprint')); past = []; chosen = []; making = !file; tool = 'select'; error = ''; queueMicrotask(fit);
    resumed = false; of = file; start = JSON.stringify(f);
  }
  let sized = false;
  $effect(() => { if (size.w && !sized) (sized = true), fit(); });
  function fit() { if (!size.w) return; const [x, y, w, h] = viewOf($state.snapshot(f) as FpFile, 0.12); view = { x: x + w / 2, y: y + h / 2, k: Math.min(size.w / w, size.h / h) }; }
  const r = (x: number) => +x.toFixed(4) || 0, on = (x: number) => r(Math.round(x / grid) * grid);
  const keep = () => { past.push(JSON.stringify(f)); if (past.length > 100) past.shift(); };
  const undo = () => { const p = past.pop(); if (p) (f = JSON.parse(p)), (chosen = chosen.filter((k) => k < f.pads.length)); };
  const nextNum = () => { const n = f.pads.map((p) => parseInt(p.num)).filter((x) => x > 0); return String(n.length ? Math.max(...n) + 1 : 1); };
  const last = $derived(f.pads[chosen[chosen.length - 1]] as FpPad | undefined);

  function make() { keep(); const g = $state.snapshot(gen) as GenSpec; f.pads = generate(g); f.body = bodyFor(g); f.height = g.height; delete f.pins; chosen = []; fit(); }
  function set(c: Partial<FpPad>) { keep(); for (const k of chosen) { Object.assign(f.pads[k], c); if (!f.pads[k].drill) delete f.pads[k].drill; if (!f.pads[k].turn) delete f.pads[k].turn; if (!f.pads[k].far) delete f.pads[k].far; if (f.pads[k].drill! > Math.min(f.pads[k].w, f.pads[k].h) * 0.95) f.pads[k].drill = r(Math.min(f.pads[k].w, f.pads[k].h) * 0.6); } }
  const num = (e: Event, lo: number, hi: number, go: (v: number) => void, old: number) => { const el = e.currentTarget as HTMLInputElement, v = parseFloat(el.value.replace(',', '.')); if (v >= lo && v <= hi) go(r(v)); else el.value = String(old); };
  function remove() { if (!chosen.length) return; keep(); f.pads = f.pads.filter((_, k) => !chosen.includes(k)); chosen = []; }
  function twice() { if (!chosen.length) return; keep(); const from = f.pads.length; for (const k of chosen) f.pads.push({ ...$state.snapshot(f.pads[k]) as FpPad, num: nextNum(), x: r(f.pads[k].x + Math.max(grid, f.pads[k].w * 1.4)) }); chosen = chosen.map((_, i) => from + i); }
  function turnAll() { if (!chosen.length) return; keep(); for (const k of chosen) [f.pads[k].w, f.pads[k].h] = [f.pads[k].h, f.pads[k].w]; }

  // The pointer.
  const at = (e: MouseEvent) => { const b = svg!.getBoundingClientRect(); return { x: view.x + (e.clientX - b.left - b.width / 2) / view.k, y: view.y + (e.clientY - b.top - b.height / 2) / view.k }; };
  let drag: { kind: 'move'; x: number; y: number; from: { x: number; y: number }[]; moved: boolean } | { kind: 'pan'; x: number; y: number } | null = null, band = $state<{ x: number; y: number; x1: number; y1: number } | null>(null), cursor = $state({ x: 0, y: 0 });
  const hit = (p: { x: number; y: number }) => { for (let k = f.pads.length - 1; k >= 0; k--) { const q = f.pads[k], a = (-(q.turn ?? 0) * Math.PI) / 180, [dx, dy] = [p.x - q.x, p.y - q.y]; if (Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= q.w / 2 && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= q.h / 2) return k; } return -1; };
  function down(e: PointerEvent) {
    svg!.focus();
    svg!.setPointerCapture(e.pointerId);
    const p = at(e);
    if (e.button) return void (drag = { kind: 'pan', x: e.clientX, y: e.clientY });
    if (tool === 'pad') { keep(); const like = f.pads[f.pads.length - 1]; f.pads.push({ ...(like ? ($state.snapshot(like) as FpPad) : { w: 1, h: 1, shape: 'rect' as const }), num: nextNum(), x: on(p.x), y: on(p.y) }); chosen = [f.pads.length - 1]; return; }
    const k = hit(p);
    if (k < 0) { if (!e.shiftKey) chosen = []; band = { x: p.x, y: p.y, x1: p.x, y1: p.y }; return; }
    if (e.shiftKey) chosen = chosen.includes(k) ? chosen.filter((c) => c !== k) : [...chosen, k];
    else if (!chosen.includes(k)) chosen = [k];
    drag = { kind: 'move', ...p, from: chosen.map((c) => ({ x: f.pads[c].x, y: f.pads[c].y })), moved: false };
  }
  function move(e: PointerEvent) {
    const p = at(e);
    cursor = { x: on(p.x), y: on(p.y) };
    if (band) return void (band = { ...band, x1: p.x, y1: p.y });
    if (!drag) return;
    if (drag.kind === 'pan') { view = { ...view, x: view.x - (e.clientX - drag.x) / view.k, y: view.y - (e.clientY - drag.y) / view.k }; drag.x = e.clientX; drag.y = e.clientY; return; }
    const lead = drag.from[drag.from.length - 1];
    if (!lead) return;
    const dx = on(lead.x + p.x - drag.x) - lead.x, dy = on(lead.y + p.y - drag.y) - lead.y;
    if (!drag.moved) { if (Math.hypot(p.x - drag.x, p.y - drag.y) * view.k < 3) return; keep(); drag.moved = true; }
    chosen.forEach((c, i) => { const o = (drag as { from: { x: number; y: number }[] }).from[i]; f.pads[c].x = r(o.x + dx); f.pads[c].y = r(o.y + dy); });
  }
  function up() {
    if (band) { const [x0, x1] = [Math.min(band.x, band.x1), Math.max(band.x, band.x1)], [y0, y1] = [Math.min(band.y, band.y1), Math.max(band.y, band.y1)], got = f.pads.flatMap((p, k) => (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 ? [k] : [])); chosen = [...new Set([...chosen, ...got])]; band = null; }
    drag = null;
  }
  function wheel(e: WheelEvent) { e.preventDefault(); const p = at(e), k = Math.max(3, Math.min(800, view.k * Math.exp(-e.deltaY * 0.0015))); view = { k, x: p.x - ((p.x - view.x) * view.k) / k, y: p.y - ((p.y - view.y) * view.k) / k }; }
  $effect(() => { const el = svg; el?.addEventListener('wheel', wheel, { passive: false }); return () => el?.removeEventListener('wheel', wheel); });
  function key(e: KeyboardEvent) {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (step && chosen.length) { keep(); for (const c of chosen) (f.pads[c].x = r(f.pads[c].x + step[0] * grid)), (f.pads[c].y = r(f.pads[c].y + step[1] * grid)); }
    else if (e.key === 'Delete' || e.key === 'Backspace') remove();
    else if (ctrl && k === 'z') undo();
    else if (ctrl && k === 'd') twice();
    else if (ctrl && k === 'a') chosen = f.pads.map((_, i) => i);
    else if (!ctrl && k === 'r') turnAll();
    else if (!ctrl && k === 'p') tool = tool === 'pad' ? 'select' : 'pad';
    else if (e.key === 'Escape' && (tool === 'pad' || chosen.length)) (tool = 'select'), (chosen = []);
    else return;
    e.preventDefault(); e.stopPropagation();
  }
  function save() { try { onsave(validateFootprint($state.snapshot(f))); start = ''; open = false; } catch (e) { error = tr((e as Error).message); } }
  /** Lines of the grid far enough apart to be seen. */
  const mesh = $derived.by(() => { let s = grid; while (s * view.k < 9) s *= s * 1.0001 < 0.1 ? 2 : 5; return s; });
</script>

{#snippet n(label: string, value: number, lo: number, hi: number, go: (v: number) => void, name = '')}
  <label>{label}<input value={value} inputmode="decimal" data-fp={name || null} onchange={(e) => num(e, lo, hi, go, value)} /></label>
{/snippet}

<Dialog title={tr('Footprint editor')} bind:open wide="full">
  {#if resumed}<p role="status">{tr('This is the footprint you had not finished.')} <button onclick={begin}>{tr('Start again')}</button></p>{/if}
  <div class="ed">
    <div class="table">
      <div class="bar">
        <button aria-pressed={tool === 'select'} onclick={() => (tool = 'select')}>{tr('Select')}</button>
        <button aria-pressed={tool === 'pad'} data-add-pad onclick={() => (tool = 'pad')} title={tr('A click puts a pad like the last one (P)')}>{tr('Add pads')}</button>
        <button disabled={!chosen.length} onclick={twice} title="Ctrl+D">{tr('Duplicate')}</button>
        <button disabled={!chosen.length} onclick={turnAll} title="R">{tr('Turn')}</button>
        <button disabled={!chosen.length} onclick={remove} title="Del">{tr('Delete')}</button>
        <button onclick={undo} title="Ctrl+Z">{tr('Undo')}</button>
        <button onclick={fit}>{tr('Whole')}</button>
        <label>{tr('Grid')} <select bind:value={grid}>{#each [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 0.635, 1.27] as g}<option value={g}>{g} mm</option>{/each}</select></label>
      </div>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <div class="canvas" bind:clientWidth={size.w} bind:clientHeight={size.h}>
        <svg bind:this={svg} data-fp-canvas tabindex="0" role="application" aria-label={tr('Footprint editor')} viewBox="{view.x - size.w / view.k / 2} {view.y - size.h / view.k / 2} {size.w / view.k || 1} {size.h / view.k || 1}" class:adding={tool === 'pad'}
          onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} oncontextmenu={(e) => e.preventDefault()} onkeydown={key}>
          <defs><pattern id="fp-grid" width={mesh} height={mesh} patternUnits="userSpaceOnUse"><path d="M{mesh} 0H0V{mesh}" fill="none" stroke="#2b3639" stroke-width={1 / view.k} /></pattern></defs>
          <rect x={view.x - size.w / view.k} y={view.y - size.h / view.k} width={(2 * size.w) / view.k} height={(2 * size.h) / view.k} fill="url(#fp-grid)" />
          <path d="M-0.5 0H0.5M0 -0.5V0.5" stroke="#5d6e73" stroke-width={1.5 / view.k} />
          {@html bodySvg(f.body)}
          {#each f.pads as p, k (k)}<g data-pad={p.num}>{@html padSvg(p, chosen.includes(k))}</g>{/each}
          {#if band}<rect x={Math.min(band.x, band.x1)} y={Math.min(band.y, band.y1)} width={Math.abs(band.x1 - band.x)} height={Math.abs(band.y1 - band.y)} fill="#5b9bf022" stroke="#5b9bf0" stroke-width={1 / view.k} />{/if}
        </svg>
        <span class="where">{cursor.x.toFixed(2)}, {cursor.y.toFixed(2)} mm</span>
      </div>
    </div>
    <div class="side">
      <label class="wide">{tr('Name')}<input bind:value={f.name} maxlength="80" data-fp-name /></label>
      <details bind:open={making}>
        <summary>{tr('Make the pads from sizes')}</summary>
        <div class="fields">
          <label class="wide">{tr('Begin with')}<select data-fp-preset onchange={(e) => { const p = GEN_PRESETS[+e.currentTarget.value]; gen = { ...p.spec }; f.name = tr(p.name); make(); }}>{#each GEN_PRESETS as p, k}<option value={k}>{tr(p.name)}</option>{/each}</select></label>
          <label class="wide">{tr('Pads')}<select bind:value={gen.layout}><option value="row">{tr('in one row')}</option><option value="dual">{tr('in two rows')}</option><option value="quad">{tr('on four sides')}</option><option value="grid">{tr('in a grid (BGA)')}</option></select></label>
          {@render n(tr('Number of pins'), gen.pins, 1, 1000, (v) => (gen.pins = Math.round(v)), 'pins')}
          {@render n(tr('Pitch'), gen.pitch, 0.2, 20, (v) => (gen.pitch = v), 'pitch')}
          {#if gen.layout === 'dual' || gen.layout === 'quad'}{@render n(tr('Between rows'), gen.span, 0.3, 100, (v) => (gen.span = v), 'span')}{/if}
          {@render n(tr('Pad length'), gen.long, 0.1, 20, (v) => (gen.long = v), 'long')}
          {@render n(tr('Pad width'), gen.wide, 0.1, 20, (v) => (gen.wide = v), 'wide')}
          {@render n(tr('Hole'), gen.drill, 0, 10, (v) => (gen.drill = v), 'drill')}
          {#if gen.layout !== 'grid'}{@render n(tr('Thermal pad'), gen.heat, 0, 40, (v) => (gen.heat = v), 'heat')}{/if}
          <button class="wide" data-fp-make onclick={make}>{tr('Make the pads')}</button>
        </div>
      </details>
      <h3>{chosen.length > 1 ? tr`${chosen.length} pads chosen` : last ? tr`Pad ${last.num || '–'}` : tr`${f.pads.length} pads`}</h3>
      {#if last}
        <div class="fields">
          {#if chosen.length === 1}
            <label>{tr('Number')}<input value={last.num} maxlength="16" data-fp="num" onchange={(e) => set({ num: e.currentTarget.value.replace(/[^A-Za-z0-9_+-]/g, '') })} /></label>
            <span></span>
            {@render n('X', last.x, -200, 200, (v) => set({ x: v }), 'x')}
            {@render n('Y', last.y, -200, 200, (v) => set({ y: v }), 'y')}
          {/if}
          {@render n(tr('Width'), last.w, 0.05, 80, (v) => set({ w: v }), 'w')}
          {@render n(tr('Height'), last.h, 0.05, 80, (v) => set({ h: v }), 'h')}
          <label>{tr('Shape')}<select value={last.shape} onchange={(e) => set({ shape: e.currentTarget.value as FpPad['shape'] })}><option value="rect">{tr('rectangle')}</option><option value="round">{tr('round')}</option><option value="oval">{tr('oval')}</option></select></label>
          {@render n(tr('Hole'), last.drill ?? 0, 0, 20, (v) => set({ drill: v }), 'hole')}
          {@render n(tr('Angle (°)'), last.turn ?? 0, -360, 360, (v) => set({ turn: v }))}
          <label>{tr('Side')}<select value={last.far ? 'b' : 'f'} disabled={!!last.drill} onchange={(e) => set({ far: e.currentTarget.value === 'b' || undefined })}><option value="f">{tr('of the part')}</option><option value="b">{tr('the other one')}</option></select></label>
        </div>
      {:else}<p class="note">{tr('Click a pad to change it, drag it to move it. Drag over empty space to choose several, right button moves the view.')}</p>{/if}
      <h3>{tr('Body')}</h3>
      <div class="fields">
        {@render n(tr('Width'), r(f.body[2] - f.body[0]), 0.1, 200, (v) => { keep(); const c = (f.body[0] + f.body[2]) / 2; f.body = [r(c - v / 2), f.body[1], r(c + v / 2), f.body[3]]; }, 'bw')}
        {@render n(tr('Length'), r(f.body[3] - f.body[1]), 0.1, 200, (v) => { keep(); const c = (f.body[1] + f.body[3]) / 2; f.body = [f.body[0], r(c - v / 2), f.body[2], r(c + v / 2)]; }, 'bh')}
        {@render n(tr('Height'), f.height, 0.05, 60, (v) => { keep(); f.height = v; }, 'height')}
        <label>{tr('Color')}<input type="color" value={f.color ?? '#1d1e21'} onchange={(e) => { keep(); f.color = e.currentTarget.value; }} /></label>
      </div>
      {#if error}<p class="bad" role="alert">{error}</p>{/if}
      <button class="main" data-fp-save onclick={save} disabled={!f.pads.length}>{action}</button>
    </div>
  </div>
</Dialog>

<style>
  .ed { display: grid; grid-template-columns: minmax(0, 1fr) 17rem; gap: 1rem; height: min(40rem, calc(100vh - 7rem)); }
  .table { display: flex; flex-direction: column; gap: 0.4rem; min-height: 0; }
  .bar { display: flex; flex-wrap: wrap; gap: 0.3rem; align-items: center; font-size: 0.82rem; }
  .bar button[aria-pressed='true'] { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  .bar label { margin-left: auto; }
  .canvas { flex: 1; min-height: 16rem; position: relative; }
  svg { position: absolute; inset: 0; width: 100%; height: 100%; background: #1d2427; border-radius: 6px; touch-action: none; font-family: system-ui, sans-serif; user-select: none; }
  svg.adding { cursor: crosshair; }
  .where { position: absolute; left: 0.5rem; bottom: 0.35rem; color: #9fb0b5; font-size: 0.75rem; font-variant-numeric: tabular-nums; pointer-events: none; }
  .side { overflow-y: auto; display: flex; flex-direction: column; gap: 0.45rem; font-size: 0.82rem; padding-right: 0.2rem; }
  .side h3 { margin: 0.3rem 0 0; font-size: 0.85rem; }
  .fields { display: grid; grid-template-columns: 1fr 1fr; gap: 0.35rem 0.6rem; }
  label { display: flex; flex-direction: column; gap: 0.1rem; color: var(--muted); }
  .bar label { flex-direction: row; align-items: center; gap: 0.3rem; }
  .wide { grid-column: 1 / -1; }
  input:not([type='color']) { width: 100%; box-sizing: border-box; padding: 0.25rem 0.4rem; border: 1px solid var(--control-line); border-radius: 5px; background: var(--control); color: var(--fg); }
  input[type='color'] { width: 100%; height: 1.75rem; padding: 0.1rem; }
  summary { cursor: pointer; font-weight: 600; margin-bottom: 0.3rem; }
  .note { color: var(--muted); margin: 0; }
  .bad { color: var(--error); margin: 0; }
  .main { background: var(--accent); border-color: var(--accent); color: var(--on-accent); margin-top: 0.4rem; }
  @media (max-width: 760px) { .ed { grid-template-columns: 1fr; height: auto; } .canvas { min-height: 20rem; } }
</style>
