<script lang="ts" module>
  /** Puts a node of a view (its tools) into the bar above the stage. */
  export function inBar(node: HTMLElement) {
    document.getElementById('bar-tools')?.append(node);
    return { destroy: () => node.remove() };
  }
</script>

<script lang="ts">
  // The tool bar under the menus, as in Altium: the views, the tools of the view that is shown (put here by the view
  // itself, see `inBar`), the overlays, and on the right the panels that can be opened.
  import { tr } from '../lib/i18n';
  import type { Settings } from '../lib/settings';
  import Drop, { type DropItem } from './Drop.svelte';
  import Overlays from './Overlays.svelte';

  let { settings = $bindable(), show, programs, overlaysOpen = $bindable(), panels, undo, redo, canUndo, canRedo }: { settings: Settings; show: (v: Settings['view']) => void; /** there is something to program */ programs: boolean; overlaysOpen: boolean; panels: DropItem[]; undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean } = $props();
  const VIEWS = [['sch', 'Schematic', '1'], ['2d', '2D', '2'], ['3d', '3D', '3'], ['code', 'Program', '4']] as const;
  const TIPS = { sch: 'The schematic', '2d': 'The board from above, as it is drawn', '3d': 'The board as it will look; everything can be drawn there too', code: 'The programs of the microcontrollers, with the board or the schematic beside them' };
</script>

<div class="bar">
  <div class="views" role="tablist" aria-label={tr('View')}>
    {#each VIEWS.filter(([v]) => v !== 'code' || programs) as [v, name, key] (v)}
      <button role="tab" aria-selected={settings.view === v} class:on={settings.view === v} title="{tr(TIPS[v])} ({key})" onclick={() => show(v)}>{tr(name)}</button>
    {/each}
  </div>
  <div class="back">
    <button aria-label={tr('Undo')} title="{tr('Undo')} (Ctrl+Z)" disabled={!canUndo} data-undo onclick={undo}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7.5 4L3.5 8l4 4M4 8h7.5a4 4 0 0 1 0 8H9" /></svg></button>
    <button aria-label={tr('Redo')} title="{tr('Redo')} (Ctrl+Y)" disabled={!canRedo} data-redo onclick={redo}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 4l4 4-4 4M16 8H8.5a4 4 0 0 0 0 8H11" /></svg></button>
  </div>
  <div class="tools" id="bar-tools"></div>
  <Overlays bind:settings bind:open={overlaysOpen} />
  <Drop id="panels" title={tr('Panels: what is shown around the board, and its windows')} label={tr('Panels')} right items={panels} />
</div>

<style>
  .bar { position: relative; z-index: 12; display: flex; align-items: center; gap: 0.5rem; min-height: 2.3rem; padding: 0.15rem 0.5rem; background: var(--bar); border-bottom: 1px solid var(--line); }
  .views { flex: none; display: flex; border: 1px solid var(--control-line); border-radius: 6px; overflow: hidden; background: var(--control); }
  .views button { border: none; border-radius: 0; padding: 0.2rem 0.65rem; font-size: 0.8rem; background: none; }
  .views button + button { border-left: 1px solid var(--control-line); }
  .views button:hover { background: var(--hover); }
  .views button.on { background: var(--accent); color: var(--on-accent); }
  .back { flex: none; display: flex; }
  .back button { width: 1.75rem; height: 1.85rem; padding: 0.25rem; border: none; border-radius: 5px; background: none; }
  .back button:hover:not(:disabled) { background: var(--hover); }
  .back button:disabled { opacity: 0.35; cursor: default; }
  .back svg { display: block; width: 100%; height: 100%; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  .tools { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; }
  /* Phones: the drawing tools have rows of their own under the rest. */
  @media (max-width: 600px) {
    .bar { flex-wrap: wrap; gap: 0.2rem 0.4rem; }
    .tools { order: 1; flex: 1 0 100%; }
  }
</style>
