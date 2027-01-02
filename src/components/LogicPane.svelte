<script lang="ts">
  import { tr } from '../lib/i18n';
  import { uiScale } from '../lib/windows';
  // A scope pane showing its traces as logic channels (the scope's "Logic channels" option): each channel (a net) as a digital timeline over the last `span` seconds of simulated time:
  // high and low lines, a hatched band where the voltage is between the thresholds (X), a dashed middle line while the
  // net floats (Z). The thresholds are those of the logic chips on the net (levels.ts). The mouse over the plot moves a
  // time cursor: every channel's value at that moment is shown on the right.
  import type { Circuit } from '../lib/circuit';
  import { si } from '../lib/parts/format';
  import { SPANS, bitAt, bitRuns, describe, exists, keysOf, labelOf, niceStep, type Bit, type BitRun, type Recorder, type ScopePane } from '../lib/scopes';
  import { LEVEL_COLORS, defaultThresholds, targetNet, type Levels } from '../lib/levels';

  type Props = {
    circuit: Circuit;
    pane: ScopePane;
    index: number;
    rec: (key: string, span: number) => Recorder | undefined;
    t: number;
    dark: boolean;
    snapshot: () => void;
    levels: Levels | null;
    remove: () => void;
  };
  let { circuit, pane, index, rec, t, dark, snapshot, levels, remove }: Props = $props();

  const LIGHT = ['#1f6fd1', '#d4462f', '#1f8f47', '#b06f00', '#8a4fd0', '#0b8f9e', '#c2185b', '#5d6d00'];
  const DARK = ['#62a8ff', '#ff806c', '#5fd38a', '#f0b542', '#c39bff', '#45d0de', '#ff7eb6', '#c6d64f'];
  const colors = $derived(dark ? DARK : LIGHT);

  let canvas = $state<HTMLCanvasElement>();
  let w = $state(0);
  let h = $state(0);
  let menu = $state(false);
  /** Mouse position over the plot (css px from its left edge), or null. */
  let mouse = $state<number | null>(null);

  const channels = $derived(pane.traces.filter((x) => exists(circuit, x)));
  const [L, R, T, B] = [96, 30, 4, 18];

  /** Each channel's recording as runs of one value, with its thresholds. */
  function runsOf(x: string): { runs: BitRun[]; r?: Recorder; th: { vil: number; vih: number; family: string } } {
    const r = rec(keysOf(x).v, pane.span);
    const plan = levels?.plan;
    const net = plan && targetNet(plan, circuit, x);
    const th = (net && levels?.byNet.get(net)?.th) || defaultThresholds('ttl', 5);
    const floating = !!(net && plan?.floating.has(net));
    return { runs: r ? bitRuns(r, th, floating) : [], r, th };
  }

  /** Time range of the plot. */
  function timeRange(list: { r?: Recorder }[]) {
    const end = Math.max(pane.span, ...list.map((c) => c.r?.end ?? 0));
    return { start: end - pane.span, end };
  }
  /** The time under the mouse, or null. */
  let cursorT = $state<number | null>(null);
  /** Values shown on the right: at the cursor, else the latest. */
  let values = $state<(Bit | 'Z' | undefined)[]>([]);

  const BIT_TEXT = (b: Bit | 'Z' | undefined) => (b === undefined ? '–' : b === 'T' ? '↕' : String(b));

  function draw() {
    const ctx = canvas?.getContext('2d');
    if (!ctx || !canvas || w < 10 || h < 10) return;
    const dpr = devicePixelRatio || 1;
    const k = uiScale(); // drawn in 1/k of the size, then enlarged: the lettering grows with the interface
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr * k, 0, 0, dpr * k, 0, 0);
    const [cw, ch] = [w / k, h / k];
    const css = getComputedStyle(canvas);
    const color = (name: string) => css.getPropertyValue(name).trim();
    ctx.clearRect(0, 0, cw, ch);
    ctx.font = '10px system-ui, sans-serif';
    const [pw, ph] = [cw - L - R, ch - T - B];
    if (pw < 10 || ph < 10) return;
    const list = channels.map(runsOf);
    const { start, end } = timeRange(list);
    const X = (tt: number) => L + ((tt - start) / pane.span) * pw;
    const n = Math.max(1, list.length);
    const rh = ph / n;

    // Time grid and labels.
    ctx.strokeStyle = color('--line');
    ctx.fillStyle = color('--muted');
    ctx.lineWidth = 1;
    ctx.strokeRect(L + 0.5, T + 0.5, pw - 1, ph - 1);
    const tstep = niceStep(pane.span / Math.max(2, Math.floor(pw / 90)));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let tt = Math.ceil(start / tstep - 1e-9) * tstep; tt <= end + tstep * 1e-6; tt += tstep) {
      const x = Math.round(X(tt)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, T);
      ctx.lineTo(x, T + ph);
      ctx.stroke();
      ctx.fillText(si(Math.abs(tt) < tstep * 1e-6 ? 0 : tt, 's'), Math.min(L + pw - 16, Math.max(L + 16, x)), T + ph + 3);
    }

    const ct = mouse === null || mouse < L || mouse > L + pw ? null : start + ((mouse - L) / pw) * pane.span;
    const hatch = ctx.createPattern(stripes(), 'repeat');
    const vals = list.map((c) => (ct === null ? c.runs[c.runs.length - 1]?.bit : bitAt(c.runs, ct)));
    cursorT = ct;
    values = vals;
    list.forEach((c, k) => {
      const top = T + k * rh;
      const [hi, lo, mid] = [top + rh * 0.22, top + rh * 0.78, top + rh / 2];
      if (k) {
        ctx.strokeStyle = color('--line');
        ctx.beginPath();
        ctx.moveTo(L, Math.round(top) + 0.5);
        ctx.lineTo(L + pw, Math.round(top) + 0.5);
        ctx.stroke();
      }
      // Name and thresholds on the left, the value on the right.
      const col = colors[k % colors.length];
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = col;
      ctx.font = '600 11px system-ui, sans-serif';
      ctx.fillText(clip(ctx, labelOf(circuit, channels[k]), L - 8), L - 6, rh > 26 ? mid - 6 : mid);
      ctx.font = '10px system-ui, sans-serif';
      if (rh > 26) {
        ctx.fillStyle = color('--faint');
        ctx.fillText(clip(ctx, `${c.th.family}`, L - 8), L - 6, mid + 7);
      }
      const v = vals[k];
      ctx.textAlign = 'center';
      ctx.font = '600 12px ui-monospace, monospace';
      ctx.fillStyle = v === 1 ? LEVEL_COLORS.H : v === 0 ? LEVEL_COLORS.L : v === 'Z' ? LEVEL_COLORS.Z : v === 'X' ? '#b38f00' : color('--muted');
      ctx.fillText(BIT_TEXT(v), L + pw + R / 2, mid);
      ctx.font = '10px system-ui, sans-serif';

      ctx.save();
      ctx.beginPath();
      ctx.rect(L, top, pw, rh);
      ctx.clip();
      ctx.lineWidth = 1.6;
      let prev: Bit | 'Z' | undefined;
      for (const run of c.runs) {
        const [x0, x1] = [X(run.t0), X(run.t1)];
        if (x1 < L || x0 > L + pw) continue;
        ctx.strokeStyle = col;
        if (run.bit === 0 || run.bit === 1) {
          const y = run.bit ? hi : lo;
          ctx.beginPath();
          // An edge from the run before (a low-high step).
          if (prev === 0 || prev === 1 || prev === 'T') ctx.moveTo(x0, prev === 1 ? hi : prev === 0 ? lo : y);
          else ctx.moveTo(x0, y);
          ctx.lineTo(x0, y);
          ctx.lineTo(x1, y);
          ctx.stroke();
        } else if (run.bit === 'T') {
          ctx.fillStyle = col + '55';
          ctx.fillRect(x0, hi, Math.max(1, x1 - x0), lo - hi);
          ctx.beginPath();
          ctx.moveTo(x0, hi);
          ctx.lineTo(x1, hi);
          ctx.moveTo(x0, lo);
          ctx.lineTo(x1, lo);
          ctx.stroke();
        } else if (run.bit === 'X') {
          ctx.fillStyle = hatch ?? LEVEL_COLORS.X;
          ctx.fillRect(x0, hi, Math.max(1, x1 - x0), lo - hi);
        } else {
          ctx.strokeStyle = LEVEL_COLORS.Z;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(x0, mid);
          ctx.lineTo(x1, mid);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        prev = run.bit;
      }
      ctx.restore();
    });
    if (!list.length) return;

    // Time cursor.
    if (ct !== null) {
      const x = Math.round(X(ct)) + 0.5;
      ctx.strokeStyle = color('--accent');
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, T);
      ctx.lineTo(x, T + ph);
      ctx.stroke();
    }
  }
  /** A tile of yellow and dark stripes for undefined levels. */
  let tile: HTMLCanvasElement | undefined;
  function stripes() {
    if (tile) return tile;
    tile = document.createElement('canvas');
    tile.width = tile.height = 8;
    const c = tile.getContext('2d')!;
    c.fillStyle = LEVEL_COLORS.X;
    c.fillRect(0, 0, 8, 8);
    c.strokeStyle = '#3a3a3a';
    c.lineWidth = 2;
    c.beginPath();
    for (const d of [-8, 0, 8]) (c.moveTo(d, 8), c.lineTo(d + 8, 0));
    c.stroke();
    return tile;
  }
  function clip(ctx: CanvasRenderingContext2D, text: string, max: number) {
    if (ctx.measureText(text).width <= max) return text;
    while (text.length > 2 && ctx.measureText(text + '…').width > max) text = text.slice(0, -1);
    return text + '…';
  }
  $effect(() => {
    void [t, w, h, dark, colors, pane.span, channels, levels, mouse];
    draw();
  });

  function change(f: () => void) {
    snapshot();
    f();
  }
  const clear = () => {
    for (const x of pane.traces) rec(keysOf(x).v, pane.span)?.clear();
    draw();
  };
</script>

<svelte:window onpointerdown={(e) => menu && !(e.target as Element).closest?.('.menu, .more') && (menu = false)} />

<section class="pane" aria-label={tr`Scope ${index + 1} (logic)`} data-logic-pane={index}>
  <header>
    <span class="name">{tr`Scope ${index + 1} · logic`}</span>
    <span class="at" data-cursor>{cursorT === null ? tr('now') : `t = ${si(cursorT, 's')}`}</span>
    <div class="values">
      {#each channels as x, k (x)}
        <span title={describe(circuit, x)} data-channel={x} data-bit={values[k] ?? ''} style:--c={colors[k % colors.length]}><i></i>{labelOf(circuit, x)} <b>{BIT_TEXT(values[k])}</b></span>
      {/each}
      {#if !channels.length}<span class="gone">{tr('What this scope showed was removed (Undo brings it back)')}</span>{/if}
    </div>
    <span class="span" title={tr('Time span')}>{si(pane.span, 's')}</span>
    <button class="more" aria-label={tr`Scope ${index + 1} menu`} aria-expanded={menu} onclick={() => (menu = !menu)}>⋯</button>
  </header>
  <div class="plot" bind:clientWidth={w} bind:clientHeight={h}>
    <canvas bind:this={canvas} style:width="{w}px" style:height="{h}px" onpointermove={(e) => (mouse = e.offsetX / uiScale())} onpointerleave={() => (mouse = null)}></canvas>
  </div>
  {#if menu}
    <div class="menu" role="menu" aria-label={tr`Scope ${index + 1} menu`}>
      <label title={tr('Each trace as a digital channel: HIGH, LOW, undefined (X) or floating (Z), with the thresholds of the logic chips on its net')}>
        <input type="checkbox" checked onchange={() => ((menu = false), change(() => delete pane.logic))} /> {tr('Logic channels')}
      </label>
      <label>
        {tr('Time span')}
        <select value={pane.span} onchange={(e) => change(() => (pane.span = SPANS[e.currentTarget.selectedIndex]))}>
          {#each SPANS as s}<option value={s}>{si(s, 's')}</option>{/each}
        </select>
      </label>
      <div class="traces">
        {#each pane.traces as x, k (x)}
          <span><i style:background={colors[k % colors.length]}></i>{labelOf(circuit, x)}
            <button aria-label={tr`Remove ${labelOf(circuit, x)} from this scope`} title={tr('Remove this channel')} onclick={() => change(() => pane.traces.splice(k, 1))}>×</button></span>
        {/each}
      </div>
      <div class="row">
        <button onclick={() => ((menu = false), clear())}>{tr('Clear')}</button>
        <button onclick={() => ((menu = false), remove())}>{tr('Remove scope')}</button>
      </div>
    </div>
  {/if}
</section>

<style>
  .pane { position: relative; flex: 1; min-width: 0; display: flex; flex-direction: column; background: var(--surface); }
  header { display: flex; align-items: flex-start; gap: 0.6rem; padding: 0.2rem 0.3rem 0.1rem 0.6rem; font-size: 0.75rem; color: var(--muted); line-height: 1.5; }
  .name { font-weight: 600; color: var(--fg); white-space: nowrap; }
  .at { font-variant-numeric: tabular-nums; white-space: nowrap; min-width: 4.5rem; }
  .values { flex: 1; min-width: 0; overflow: hidden; display: flex; flex-wrap: wrap; gap: 0 0.8rem; }
  .values span { display: inline-flex; align-items: center; gap: 0.25rem; white-space: nowrap; }
  .values i, .traces i { display: inline-block; width: 0.6rem; height: 0.6rem; border-radius: 2px; background: var(--c); }
  .values b { font-family: ui-monospace, monospace; color: var(--fg); }
  .gone { color: var(--faint); font-style: italic; }
  .span { color: var(--faint); white-space: nowrap; }
  .more { padding: 0 0.45rem; border: none; background: none; font-size: 1rem; line-height: 1.2; }
  .more:hover, .more[aria-expanded='true'] { background: var(--hover); }
  .plot { position: relative; flex: 1; min-height: 0; overflow: hidden; }
  canvas { position: absolute; inset: 0; display: block; cursor: crosshair; }
  .menu { position: absolute; z-index: 5; bottom: calc(100% + 0.15rem); right: 0.3rem; display: grid; gap: 0.4rem; min-width: 12rem; padding: 0.5rem 0.6rem; font-size: 0.8rem; background: var(--surface); border: 1px solid var(--control-line); border-radius: 8px; box-shadow: 0 6px 20px var(--shadow); }
  .menu label { display: flex; align-items: center; gap: 0.4rem; }
  .menu select { padding: 0.1rem 0.3rem; font-size: 0.8rem; margin-left: auto; }
  .traces { display: grid; gap: 0.2rem; padding: 0.3rem 0; border-block: 1px solid var(--line); }
  .traces span { display: flex; align-items: center; gap: 0.35rem; }
  .traces button { margin-left: auto; padding: 0 0.4rem; font-size: 0.8rem; }
  .row { display: flex; gap: 0.4rem; }
  .row button { flex: 1; padding: 0.2rem 0.4rem; font-size: 0.8rem; }
</style>
