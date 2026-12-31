<script lang="ts">
  // The viewer of files for production (File → Look at Gerber files): the files this board gives, or files opened from the
  // disk, read back and drawn layer by layer. A click on a name shows one layer alone, the arrow keys step through them.
  import { tr } from '../lib/i18n';
  import Dialog from './Dialog.svelte';
  import type { Circuit, Pt } from '../lib/circuit';
  import { fabFiles } from '../lib/pcb/fab';
  import { inOrder, readFab, type Sheet } from '../lib/pcb/gerber';
  import { LAYER_COLORS, type Layer } from '../lib/pcb/types';
  import { unzip } from '../lib/zip';

  let { open = $bindable(), circuit, name }: { open: boolean; circuit: () => Circuit; name: string } = $props();
  type Row = { s: Sheet; label: string; color: string };
  let rows = $state.raw<Row[]>([]), shown = $state<boolean[]>([]), alone = $state<number | null>(null), own = $state(true), error = $state('');
  let flip = $state(false), clear = $state(75), canvas = $state<HTMLCanvasElement>(), size = $state({ w: 0, h: 0 }), picker: HTMLInputElement;
  /** Middle of the view (mm) and pixels for a millimetre. */
  let view = $state({ x: 0, y: 0, k: 8 }), at = $state<Pt | null>(null), mark = $state<Pt | null>(null);

  const COLORS: Record<Sheet['kind'], [string, string]> = { copper: [LAYER_COLORS.F, LAYER_COLORS.B], mask: ['#c05ad6', '#3fa3a0'], paste: ['#a7adb5', '#7b8794'], print: ['#f3f1e4', '#d9b7ec'], outline: ['#ffe14d', '#ffe14d'], drill: ['#0c1214', '#0c1214'], other: ['#8fd3ff', '#8fd3ff'] };
  function rowOf(s: Sheet, most: number): Row {
    const bottom = s.side === 'bottom' || (s.kind === 'copper' && s.at === most && most > 1);
    const inner = s.kind === 'copper' && !bottom && s.at && s.at > 1 ? LAYER_COLORS[String(Math.min(6, s.at - 1)) as Layer] : undefined;
    const label = s.kind === 'copper' ? (bottom ? tr('Bottom copper') : inner ? tr(`Inner copper ${Math.min(6, s.at! - 1)}`) : tr('Top copper'))
      : s.kind === 'drill' ? (s.span && s.plated && s.span[1] - s.span[0] + 1 < most ? tr`Plated holes, layers ${s.span[0]} to ${s.span[1]}` : s.plated === false ? tr('Holes without copper') : tr('Plated holes'))
      : s.kind === 'outline' ? tr('Outline and cut-outs') : s.kind === 'other' ? tr('Unknown layer')
      : { mask: [tr('Solder mask, top'), tr('Solder mask, bottom')], paste: [tr('Solder paste, top'), tr('Solder paste, bottom')], print: [tr('Top print'), tr('Bottom print')] }[s.kind][+bottom];
    return { s, label, color: inner ?? (s.kind === 'drill' ? (s.plated === false ? '#4b2c2c' : '#0c1214') : COLORS[s.kind][+bottom]) };
  }
  function take(list: Sheet[]) {
    const most = Math.max(1, ...list.map((s) => (s.kind === 'copper' && s.at !== 99 ? s.at ?? 1 : s.span?.[1] ?? 1)), ...(list.some((s) => s.at === 99) ? [list.filter((s) => s.kind === 'copper').length] : []));
    for (const s of list) if (s.at === 99) s.at = most;
    rows = inOrder(list).map((s) => rowOf(s, most));
    shown = rows.map((r) => r.s.kind !== 'paste');
    alone = null; mark = null;
    fit();
  }
  const mine = () => ((own = true), (error = ''), take(fabFiles(circuit(), name).flatMap((f) => readFab(f.name, f.data) ?? [])));
  let was = false;
  $effect(() => { if (open && !was) queueMicrotask(mine); was = open; });
  async function read(files: File[]) {
    try {
      const all: Sheet[] = [];
      for (const f of files) {
        if (f.size > 60e6) throw new Error('large');
        const b = new Uint8Array(await f.arrayBuffer());
        const parts = b[0] === 0x50 && b[1] === 0x4b ? await unzip(b) : [{ name: f.name, data: b }];
        for (const p of parts) { const s = readFab(p.name.replace(/^.*[\\/]/, ''), new TextDecoder().decode(p.data)); if (s) all.push(s); }
      }
      if (!all.length) return void (error = tr('No Gerber or drill file was found.'));
      own = false; error = '';
      take(all);
    } catch { error = tr('This file cannot be read.'); }
  }

  const box = $derived.by(() => {
    const edge = rows.find((r) => r.s.kind === 'outline' && r.s.box), l = edge ? [edge] : rows.filter((r) => r.s.box);
    return l.length ? { x0: Math.min(...l.map((r) => r.s.box!.x0)), y0: Math.min(...l.map((r) => r.s.box!.y0)), x1: Math.max(...l.map((r) => r.s.box!.x1)), y1: Math.max(...l.map((r) => r.s.box!.y1)) } : null;
  });
  function fit() {
    if (!box || !size.w) return;
    view = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2, k: 0.92 * Math.min(size.w / Math.max(1, box.x1 - box.x0), size.h / Math.max(1, box.y1 - box.y0)) };
  }
  let sized = false;
  $effect(() => { if (size.w && !sized) (sized = true), fit(); });
  const visible = (k: number) => (alone === null ? shown[k] : alone === k || rows[k].s.kind === 'outline');

  // Every layer is painted on a sheet of its own, so taking copper away there leaves the other layers alone.
  $effect(() => {
    const g = canvas?.getContext('2d');
    if (!g || !size.w || !open) return;
    const dpr = devicePixelRatio || 1, [w, h] = [Math.round(size.w * dpr), Math.round(size.h * dpr)], k = view.k * dpr;
    if (canvas!.width !== w || canvas!.height !== h) (canvas!.width = w), (canvas!.height = h);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.fillStyle = '#182023';
    g.fillRect(0, 0, w, h);
    const sheet = new OffscreenCanvas(w, h), q = sheet.getContext('2d')!;
    // The side one looks at is painted last; holes over everything.
    const order = rows.map((_, i) => i).filter(visible), rank = (i: number) => (rows[i].s.kind === 'drill' ? 2 : rows[i].s.kind === 'outline' ? 1 : 0);
    if (!flip) order.reverse();
    order.sort((a, b) => rank(a) - rank(b));
    for (const i of order) {
      const { s, color } = rows[i];
      q.setTransform(1, 0, 0, 1, 0, 0);
      q.clearRect(0, 0, w, h);
      q.setTransform(flip ? -k : k, 0, 0, -k, w / 2 - (flip ? -k : k) * view.x, h / 2 + k * view.y);
      q.lineCap = q.lineJoin = 'round';
      q.fillStyle = q.strokeStyle = s.kind === 'drill' && alone === i ? '#e9eef0' : color;
      for (const m of s.marks) {
        q.globalCompositeOperation = m.dark ? 'source-over' : 'destination-out';
        q.beginPath();
        // A line without length is a dot, which a canvas does not draw as a line.
        if (m.line?.every((p) => p.x === m.line![0].x && p.y === m.line![0].y)) { q.arc(m.line[0].x, m.line[0].y, Math.max(m.w! / 2, 0.5 / k), 0, 2 * Math.PI); q.fill(); continue; }
        for (const r of m.fill ?? [m.line!]) { r.forEach((p, n) => (n ? q.lineTo(p.x, p.y) : q.moveTo(p.x, p.y))); if (m.fill) q.closePath(); else if (r.length === 1) q.lineTo(r[0].x, r[0].y); }
        if (m.fill) q.fill('evenodd'); else (q.lineWidth = Math.max(m.w!, 1 / k)), q.stroke();
      }
      q.globalCompositeOperation = 'source-over';
      g.globalAlpha = alone !== null || s.kind === 'drill' || s.kind === 'outline' ? 1 : clear / 100;
      g.drawImage(sheet, 0, 0);
    }
    g.globalAlpha = 1;
    if (mark) {
      const x = w / 2 + (flip ? -k : k) * (mark.x - view.x), y = h / 2 - k * (mark.y - view.y);
      g.strokeStyle = '#fff'; g.lineWidth = dpr;
      g.beginPath(); g.moveTo(x - 8 * dpr, y); g.lineTo(x + 8 * dpr, y); g.moveTo(x, y - 8 * dpr); g.lineTo(x, y + 8 * dpr); g.stroke();
    }
  });

  const place = (e: MouseEvent): Pt => { const r = canvas!.getBoundingClientRect(); return { x: view.x + ((flip ? -1 : 1) * (e.clientX - r.left - r.width / 2)) / view.k, y: view.y - (e.clientY - r.top - r.height / 2) / view.k }; };
  function wheel(e: WheelEvent) {
    e.preventDefault();
    const p = place(e), k = Math.max(0.5, Math.min(2000, view.k * Math.exp(-e.deltaY * 0.0015))), f = view.k / k;
    view = { x: p.x + (view.x - p.x) * f, y: p.y + (view.y - p.y) * f, k };
  }
  let pan: { x: number; y: number; from: typeof view; moved: boolean } | null = null;
  function move(e: PointerEvent) {
    at = place(e);
    if (!pan) return;
    const [dx, dy] = [e.clientX - pan.x, e.clientY - pan.y];
    if (Math.hypot(dx, dy) > 3) pan.moved = true;
    if (pan.moved) view = { ...view, x: pan.from.x - ((flip ? -1 : 1) * dx) / view.k, y: pan.from.y + dy / view.k };
  }
  const step = (n: number) => { if (rows.length) alone = alone === null ? (n > 0 ? 0 : rows.length - 1) : (alone + n + rows.length) % rows.length; };
  function key(e: KeyboardEvent) {
    if ((e.target as Element).matches('input[type=range]')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') e.preventDefault(), step(e.key === 'ArrowDown' ? 1 : -1);
  }
  const about = (s: Sheet) => s.kind === 'drill' ? s.tools.map((t) => `${t.n} × ${+t.d.toFixed(3)} mm`).join(', ') : s.widths.length ? (s.widths.length > 1 ? tr`lines ${+s.widths[0].toFixed(3)} to ${+s.widths[s.widths.length - 1].toFixed(3)} mm` : tr`lines ${+s.widths[0].toFixed(3)} mm`) : '';
  const notes = $derived([...new Set(rows.flatMap((r) => r.s.notes))]);
</script>

<Dialog title={tr('Look at Gerber files')} bind:open wide="full">
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="viewer" onkeydown={key} ondragover={(e) => e.preventDefault()} ondrop={(e) => (e.preventDefault(), e.stopPropagation(), read([...(e.dataTransfer?.files ?? [])]))}>
    <div class="picture" bind:clientWidth={size.w} bind:clientHeight={size.h}>
      <canvas bind:this={canvas} data-gerber aria-label={tr('Layers of the production files')} onwheel={wheel} onpointermove={move} onpointerleave={() => (at = null)}
        onpointerdown={(e) => ((pan = { x: e.clientX, y: e.clientY, from: view, moved: false }), canvas!.setPointerCapture(e.pointerId))}
        onpointerup={(e) => { if (pan && !pan.moved) mark = place(e); pan = null; }}></canvas>
      <p class="where">{#if at}X {at.x.toFixed(2)} Y {at.y.toFixed(2)} mm{#if mark} · {tr`from the mark ${Math.hypot(at.x - mark.x, at.y - mark.y).toFixed(3)} mm`}{/if}{:else if box}{tr`Size ${(box.x1 - box.x0).toFixed(1)} × ${(box.y1 - box.y0).toFixed(1)} mm`}{/if}</p>
    </div>
    <div class="list">
      <div class="acts">
        <button onclick={() => picker.click()}>{tr('Open files or a ZIP…')}</button>
        {#if !own}<button data-gerber-own onclick={mine}>{tr('Files of this board')}</button>{/if}
        <button aria-pressed={flip} onclick={() => (flip = !flip)}>{tr('From below')}</button>
        <button onclick={fit}>{tr('Whole board')}</button>
      </div>
      <input bind:this={picker} type="file" multiple hidden data-gerber-open onchange={(e) => (read([...(e.currentTarget.files ?? [])]), (e.currentTarget.value = ''))} />
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <ul>
        {#each rows as r, k (k)}
          <li class:alone={alone === k} class:off={!visible(k)}>
            <input type="checkbox" checked={shown[k]} aria-label={r.label} onchange={(e) => ((alone = null), (shown[k] = e.currentTarget.checked))} />
            <i style:background={r.color}></i>
            <button data-gerber-layer={r.s.name} aria-pressed={alone === k} title={tr('Show this layer alone')} onclick={() => (alone = alone === k ? null : k)}>{r.label}<small>{r.s.name}{about(r.s) && ` · ${about(r.s)}`}</small></button>
          </li>
        {/each}
      </ul>
      <label class="see">{tr('See-through')} <input type="range" min="20" max="100" value={120 - clear} oninput={(e) => (clear = 120 - +e.currentTarget.value)} /></label>
      <p class="note">{tr('This is read back from the files themselves, as a board maker sees them. Click a name to see one layer, ↑ and ↓ go through them. A click in the picture sets a mark to measure from.')}</p>
      {#each notes as n}<p class="note">{tr(n)}</p>{/each}
    </div>
  </div>
</Dialog>

<style>
  .viewer { display: grid; grid-template-columns: 1fr 17rem; gap: 0.8rem; height: min(38rem, calc(100vh - 8rem)); }
  .picture { position: relative; min-width: 0; min-height: 0; border-radius: 6px; overflow: hidden; background: #182023; }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; cursor: crosshair; touch-action: none; }
  .where { position: absolute; left: 0.5rem; bottom: 0.4rem; margin: 0; padding: 0.1rem 0.4rem; border-radius: 4px; background: #000a; color: #e9eef0; font-size: 0.76rem; font-variant-numeric: tabular-nums; pointer-events: none; }
  .list { overflow-y: auto; min-height: 0; }
  .acts { display: flex; flex-wrap: wrap; gap: 0.3rem; }
  .acts button { font-size: 0.8rem; }
  .acts button[aria-pressed='true'] { background: var(--accent); color: var(--on-accent); }
  ul { list-style: none; margin: 0.5rem 0; padding: 0; }
  li { display: flex; align-items: center; gap: 0.4rem; padding: 0.1rem 0.2rem; border-radius: 5px; }
  li.off { opacity: 0.55; }
  li.alone { background: color-mix(in srgb, var(--accent) 16%, transparent); }
  li input { margin: 0; }
  li i { flex: none; width: 0.8rem; height: 0.8rem; border: 1px solid var(--line); border-radius: 3px; }
  li button { flex: 1; min-width: 0; border: none; background: none; padding: 0.1rem 0; text-align: left; font-size: 0.84rem; }
  li small { display: block; color: var(--muted); font-size: 0.7rem; overflow-wrap: anywhere; }
  .see { display: flex; align-items: center; gap: 0.5rem; font-size: 0.82rem; }
  .see input { flex: 1; min-width: 0; }
  .note { color: var(--muted); font-size: 0.78rem; }
  .error { color: var(--error); font-size: 0.84rem; }
  @media (max-width: 44rem) { .viewer { grid-template-columns: 1fr; grid-template-rows: 1fr 14rem; } }
</style>
