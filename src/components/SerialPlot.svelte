<script lang="ts">
  // The Plot panel of the big Program view: the numbers the board prints to its serial port, drawn as curves.
  import { tr } from '../lib/i18n';
  import { curves } from '../lib/plot';

  let { text }: { text: string } = $props();
  const COLORS = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#a855f7', '#14b8a6'];
  const data = $derived(curves(text));
  const all = $derived(data.flatMap((c) => c.values.filter((v) => v !== null)));
  const lo = $derived(all.length ? Math.min(...all) : 0);
  const hi = $derived(all.length ? Math.max(...all) : 1);
  const span = $derived(hi - lo || 1);
  const line = (values: (number | null)[]) =>
    values.map((v, i) => (v === null ? '' : `${((i / Math.max(1, values.length - 1)) * 100).toFixed(2)},${(96 - ((v - lo) / span) * 92).toFixed(2)}`)).join(' ');
  const short = (v: number) => String(+v.toFixed(2));
</script>

{#if !data.length}
  <p>{tr('Numbers that the program prints (Serial.println, print) are drawn here as curves.')}</p>
{:else}
  <ul>
    {#each data as c, k (c.name)}<li><i style:background={COLORS[k]}></i>{c.name}: <b>{short(c.values.filter((v) => v !== null).at(-1) ?? 0)}</b></li>{/each}
  </ul>
  <div class="frame">
    <span>{short(hi)}</span>
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={tr('Plot')}>
      <path d="M0 4H100M0 50H100M0 96H100" />
      {#each data as c, k (c.name)}<polyline points={line(c.values)} stroke={COLORS[k]} />{/each}
    </svg>
    <span>{short(lo)}</span>
  </div>
{/if}

<style>
  p { margin: 0.3rem 0; font-size: 0.8rem; color: var(--muted); }
  ul { display: flex; flex-wrap: wrap; gap: 0.2rem 0.9rem; margin: 0; padding: 0; list-style: none; font-size: 0.8rem; }
  i { display: inline-block; width: 0.7rem; height: 0.25rem; margin-right: 0.35rem; vertical-align: middle; }
  .frame { flex: 1; min-height: 5rem; display: flex; flex-direction: column; font-size: 0.7rem; color: var(--muted); }
  svg { flex: 1; min-height: 0; width: 100%; background: var(--bg); border: 1px solid var(--line); border-radius: 4px; }
  path { stroke: var(--line); fill: none; vector-effect: non-scaling-stroke; }
  polyline { fill: none; stroke-width: 1.8; vector-effect: non-scaling-stroke; }
</style>
