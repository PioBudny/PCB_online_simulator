<script lang="ts" module>
  export type Curve = { name: string; color: string; x: number[]; y: number[]; bold?: boolean };
</script>

<script lang="ts">
  // A plot of curves over a linear or logarithmic axis, with a hair line that reads the nearest curve under the mouse.
  import { si } from '../lib/parts/format';
  import { niceStep } from '../lib/scopes';

  /** `mark`: number of the curve to bring out. */
  let { title, curves, log = false, xUnit, yUnit, mark = null, pick }: { title: string; curves: Curve[]; log?: boolean; xUnit: string; yUnit: string; mark?: number | null; pick?: (k: number | null) => void } = $props();
  let w = $state(600), h = $state(200), at = $state<{ x: number; y: number } | null>(null);
  const [L, R, T, B] = [56, 12, 8, 20];
  const pw = $derived(Math.max(10, w - L - R)), ph = $derived(Math.max(10, h - T - B));
  const num = (v: number, unit: string) => (unit === 'dB' || unit === '°' ? `${+v.toFixed(1)} ${unit}` : si(v, unit));

  const box = $derived.by(() => {
    let [x0, x1, lo, hi] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const c of curves) c.x.forEach((x, k) => {
      const y = c.y[k];
      if (!Number.isFinite(y)) return;
      x0 = Math.min(x0, x), x1 = Math.max(x1, x), lo = Math.min(lo, y), hi = Math.max(hi, y);
    });
    if (!(x1 > x0)) [x0, x1] = [x0 - 1, x0 + 1];
    if (!Number.isFinite(x0)) [x0, x1, lo, hi] = [1, 10, 0, 1];
    if (hi - lo < 1e-9 + 0.001 * Math.abs(hi)) { const d = Math.max(Math.abs(hi) * 0.1, yUnit === 'dB' || yUnit === '°' ? 1 : 1e-6); (lo -= d), (hi += d); }
    const aim = (hi - lo) / 5, step = yUnit === '°' ? ([5, 15, 30, 45, 90, 180, 360].find((s) => s >= aim) ?? 720) : niceStep(aim);
    return { x0, x1, step, lo: Math.floor(lo / step + 0.02) * step, hi: Math.ceil(hi / step - 0.02) * step };
  });
  const logs = $derived(log && box.x0 > 0);
  const X = (x: number) => L + pw * (logs ? Math.log(x / box.x0) / Math.log(box.x1 / box.x0) : (x - box.x0) / (box.x1 - box.x0));
  const Y = (y: number) => T + (ph * (box.hi - y)) / (box.hi - box.lo);
  const ys = $derived(Array.from({ length: Math.round((box.hi - box.lo) / box.step) + 1 }, (_, k) => box.lo + k * box.step));
  /** Grid of the axis: decades with their parts (only decades are written), or round steps. */
  const xs = $derived.by(() => {
    const out: { x: number; text: boolean }[] = [];
    if (logs) {
      const wide = box.x1 / box.x0 > 30;
      for (let d = 10 ** Math.floor(Math.log10(box.x0)); d <= box.x1 * 1.001; d *= 10)
        for (let m = 1; m < 10; m++) if (d * m >= box.x0 * 0.999 && d * m <= box.x1 * 1.001) out.push({ x: d * m, text: m === 1 || (!wide && (m === 2 || m === 5)) });
    } else {
      const s = niceStep((box.x1 - box.x0) / Math.max(2, Math.floor(pw / 90)));
      for (let x = Math.ceil(box.x0 / s - 1e-6) * s; x <= box.x1 + s * 1e-6; x += s) out.push({ x: Math.abs(x) < s * 1e-6 ? 0 : x, text: true });
    }
    return out;
  });
  const path = (c: Curve) => {
    let d = '', pen = false;
    c.x.forEach((x, k) => {
      if (!Number.isFinite(c.y[k])) return void (pen = false);
      d += `${pen ? 'L' : 'M'}${X(x).toFixed(1)} ${Y(c.y[k]).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  /** The point of each curve nearest to the hair line, and of those the one nearest to the mouse. */
  const near = $derived.by(() => {
    if (!at || !curves.length) return null;
    const q = (at.x - L) / pw, x = logs ? box.x0 * (box.x1 / box.x0) ** q : box.x0 + q * (box.x1 - box.x0);
    let best: { c: number; x: number; y: number; d: number } | null = null;
    curves.forEach((c, j) => {
      let lo = 0, hi = c.x.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c.x[m] <= x) lo = m; else hi = m; }
      const k = c.x[hi] - x < x - c.x[lo] ? hi : lo, d = Math.abs(Y(c.y[k]) - at!.y);
      if (Number.isFinite(c.y[k]) && (!best || d < best.d)) best = { c: j, x: c.x[k], y: c.y[k], d };
    });
    return best as { c: number; x: number; y: number } | null;
  });
  function move(e: PointerEvent) {
    const r = (e.currentTarget as Element).getBoundingClientRect(), x = ((e.clientX - r.left) * w) / r.width, y = ((e.clientY - r.top) * h) / r.height;
    at = x >= L && x <= w - R ? { x, y } : null;
    pick?.(near?.c ?? null);
  }
</script>

<figure>
  <figcaption>{title}</figcaption>
  <div class="area" bind:clientWidth={w} bind:clientHeight={h}>
    <!-- The values are also in the table under the plots and in the saved file. -->
    <svg viewBox="0 0 {w} {h}" role="img" aria-label={title} onpointermove={move} onpointerleave={() => ((at = null), pick?.(null))}>
      {#each xs as g}<line class="grid" x1={X(g.x)} x2={X(g.x)} y1={T} y2={T + ph} class:faint={!g.text} />{#if g.text}<text x={Math.min(w - R - 10, X(g.x))} y={h - 6} text-anchor="middle">{num(g.x, xUnit)}</text>{/if}{/each}
      {#each ys as y}<line class="grid" x1={L} x2={L + pw} y1={Y(y)} y2={Y(y)} class:zero={Math.abs(y) < box.step * 1e-6} /><text x={L - 5} y={Y(y) + 3.5} text-anchor="end">{num(Math.abs(y) < box.step * 1e-6 ? 0 : y, yUnit)}</text>{/each}
      {#each curves as c, k}<path d={path(c)} stroke={c.color} class:bold={c.bold || mark === k} class:dim={mark !== null && mark !== k} />{#if c.x.length === 1}<circle cx={X(c.x[0])} cy={Y(c.y[0])} r="4" fill={c.color} />{/if}{/each}
      {#if near}<line class="hair" x1={X(near.x)} x2={X(near.x)} y1={T} y2={T + ph} /><circle class="dot" cx={X(near.x)} cy={Y(near.y)} r="4.5" fill={curves[near.c]?.color} />{/if}
    </svg>
    {#if near}<div class="tip" style:left="{X(near.x) < w / 2 ? X(near.x) + 10 : 0}px" style:right={X(near.x) < w / 2 ? 'auto' : `${w - X(near.x) + 10}px`} class:right={X(near.x) >= w / 2}><b>{num(near.y, yUnit)}</b> {num(near.x, xUnit)}{#if curves.length > 1}<br />{curves[near.c]?.name}{/if}</div>{/if}
  </div>
</figure>

<style>
  figure { margin: 0.4rem 0; }
  figcaption { font-size: 0.78rem; color: var(--muted); }
  .area { position: relative; height: 12rem; }
  svg { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: pan-y; }
  text { font-size: 10px; fill: var(--muted); }
  .grid { stroke: var(--line); stroke-width: 1; }
  .faint { opacity: 0.45; }
  .zero { stroke: var(--faint); }
  path { fill: none; stroke-width: 1.5; stroke-linejoin: round; }
  .bold { stroke-width: 2.4; }
  .dim { opacity: 0.35; }
  .hair { stroke: var(--accent); stroke-dasharray: 3 3; }
  .dot { stroke: var(--surface); stroke-width: 2; }
  .tip { position: absolute; top: 0.4rem; padding: 0.15rem 0.45rem; font-size: 0.75rem; background: var(--surface); border: 1px solid var(--line); border-radius: 5px; pointer-events: none; white-space: nowrap; }
  .tip.right { left: auto !important; }
</style>
