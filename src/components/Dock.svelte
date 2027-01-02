<script lang="ts" module>
  import type { Snippet } from 'svelte';
  export type Panel = { id: string; title: string; open: boolean; show: string; hide: string; toggle: () => void; body: Snippet<[string]>; wide?: boolean };
</script>

<script lang="ts">
  import { slide } from 'svelte/transition';
  import { tr } from '../lib/i18n';
  import { uiScale } from '../lib/windows';

  // The right side of the board: the panels docked there (two open ones get half the height each) and their tabs, which
  // hang over the upper corner of the board and take no room from it. With a `wide` panel open (the program) the side
  // takes `width` rem, and its inner edge resizes it. On a phone the panels lie over the board.
  // Without `tabs` (the Program view) only the Panels button of the tool bar opens them.
  let { panels, tabs = true, width = $bindable() }: { panels: Panel[]; tabs?: boolean; width: number } = $props();
  const wide = $derived(panels.some((p) => p.wide && p.open));
  const fit = (rem: number) => (width = Math.round(Math.max(18, Math.min(rem, (innerWidth * 0.6) / 16 / uiScale())) * 10) / 10);
  let dock: HTMLElement;
  function drag(e: PointerEvent) {
    e.preventDefault();
    const edge = dock.getBoundingClientRect().right;
    const move = (m: PointerEvent) => fit((edge - m.clientX) / 16 / uiScale());
    const up = () => (removeEventListener('pointermove', move), removeEventListener('pointerup', up), removeEventListener('pointercancel', up));
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  }
  const arrows = (e: KeyboardEvent) => {
    const step = { ArrowLeft: 1, ArrowRight: -1 }[e.key];
    if (step) (e.preventDefault(), e.stopPropagation(), fit(width + step));
  };
  const ms = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 250;
</script>

<div class="dock" bind:this={dock} style:--dock-width={wide ? `min(${width}rem, 80vw)` : null}>
  {#each panels as p (p.id)}
    {#if p.open}
      <aside aria-label={p.title} transition:slide={{ axis: 'x', duration: ms }}>
        <h2>{p.title}</h2>
        {@render p.body(p.id)}
      </aside>
    {/if}
  {/each}
  {#if wide}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div class="grip" role="separator" aria-orientation="vertical" aria-label={tr('Panel width')} aria-valuenow={width} tabindex="0" onpointerdown={drag} onkeydown={arrows}></div>
  {/if}
  {#if tabs}<div class="tabs">
    {#each panels as p (p.id)}
      <button aria-expanded={p.open} aria-label={p.open ? p.hide : p.show} title={p.open ? p.hide : p.show} onclick={p.toggle}>
        <span>{p.open ? '›' : '‹'}</span> {p.title}
      </button>
    {/each}
  </div>{/if}
</div>

<style>
  .dock { position: relative; z-index: 3; display: flex; flex-direction: column; min-height: 0; background: var(--bar); font-size: 0.8rem; }
  aside { flex: 1 1 0; display: flex; flex-direction: column; min-height: 0; overflow: hidden; border-left: 1px solid var(--line); }
  aside + aside { border-top: 1px solid var(--line); }
  /* Their own width, so that the text does not wrap anew while a panel slides. */
  aside > :global(*) { width: var(--dock-width); box-sizing: border-box; }
  h2 { flex: none; margin: 0; padding: 0.3rem 0.7rem; border-bottom: 1px solid var(--line); font-size: 0.85rem; }
  .grip { position: absolute; z-index: 1; top: 0; bottom: 0; left: 0; width: 6px; cursor: ew-resize; touch-action: none; }
  .grip:hover, .grip:focus-visible { background: var(--accent); }
  .tabs { position: absolute; top: 0.5rem; right: 100%; display: flex; flex-direction: column; gap: 0.4rem; }
  .tabs button { width: var(--tab-width); writing-mode: vertical-rl; display: flex; align-items: center; gap: 0.4rem; padding: 0.6rem 0.2rem; border: 1px solid var(--line); border-right: none; border-radius: 6px 0 0 6px; background: var(--bar); color: var(--muted); }
  .tabs button:hover { background: var(--hover); }
  .tabs span { writing-mode: horizontal-tb; font-size: 1.1rem; line-height: 1; }
  @media (max-width: 600px) { .dock { position: absolute; top: 0; bottom: 0; right: 0; } }
</style>
