<script lang="ts">
  // Buttons in the corner of the view: nearer, farther, everything in view, and how near the view is (100 % = all in view).
  import { tr } from '../lib/i18n';
  let { zoom, fit, level }: { zoom: (k: number) => void; fit: () => void; level?: number } = $props();
</script>

<div class="zoom" role="group" aria-label={tr('Zoom')}>
  <button aria-label={tr('Zoom in')} title={tr('Zoom in')} data-zoom="in" onclick={() => zoom(1.3)}>+</button>
  {#if level !== undefined}<button class="level" title={tr('How near the view is: 100% shows everything. A click goes back to that')} data-zoom="level" onclick={fit}>{Math.round(level * 100)}%</button>{/if}
  <button aria-label={tr('Zoom out')} title={tr('Zoom out')} data-zoom="out" onclick={() => zoom(1 / 1.3)}>−</button>
  <button aria-label={tr('Show everything')} title={`${tr('Show everything')} (Home)`} data-zoom="fit" onclick={fit}>
    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" /></svg></button>
</div>

<style>
  .zoom { position: absolute; z-index: 2; left: 0.6rem; top: 0.6rem; width: 2.5rem; display: grid; border: 1px solid var(--control-line); border-radius: 7px; overflow: hidden; background: var(--control); }
  button { border: none; border-radius: 0; background: none; padding: 0.15rem 0; font-size: 1rem; line-height: 1.3; }
  button + button { border-top: 1px solid var(--line); }
  button:hover { background: var(--hover); }
  .level { font-size: 0.68rem; font-variant-numeric: tabular-nums; color: var(--muted); }
  svg { display: block; width: 0.9rem; height: 1.2rem; margin: auto; fill: none; stroke: currentColor; stroke-width: 1.5; }
</style>
