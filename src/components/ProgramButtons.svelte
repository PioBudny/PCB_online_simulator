<script lang="ts" module>
  import type { Slots, Tool } from './Ide.svelte';
  /** Where a Program window is and what its title's buttons do (from App.svelte). */
  export type Frame = {
    docked: boolean;
    /** It is in the big Program view: no window, the view has the choice of the board. */
    big: boolean;
    /** There: the panels for the pieces beside the code, when this board is the chosen one; brings one to the front;
     *  lets simulated time run. */
    tools: Slots;
    show: (t: Tool) => void;
    run: () => void;
    /** The boards of the circuit that take a program, for choosing another one. */
    boards: { id: string; title: string }[];
    pick: (id: string) => void;
    enlarge: () => void;
    dock: () => void;
    close: () => void;
  };
</script>

<script lang="ts">
  // The end of a Program window's title: the choice of the board, the big view, docking, minimizing, closing.
  import { tr } from '../lib/i18n';
  let { frame, id }: { frame: Frame; id: string } = $props();
  const dockText = $derived(frame.docked ? tr('Make it a window again') : tr('Dock to the side'));
</script>

{#if !frame.big}
  {#if frame.boards.length > 1}
    <span class="boards" title={tr('Program another board of this circuit')}>▾<select aria-label={tr('Microcontroller')} value={id} onchange={(e) => { const to = e.currentTarget.value; e.currentTarget.value = id; frame.pick(to); }}>
      {#each frame.boards as b (b.id)}<option value={b.id}>{b.title}</option>{/each}
    </select></span>
  {/if}
  <button title={tr('Open in the big Program view')} aria-label={tr('Open in the big Program view')} onclick={frame.enlarge}>⤢</button>
  <button title={dockText} aria-label={dockText} onclick={frame.dock}>{frame.docked ? '❐' : '◧'}</button>
  {#if !frame.docked}<button data-min title={tr('Minimize')} aria-label={tr('Minimize')}>−</button>{/if}
  <button title={tr('Close')} aria-label={tr('Close')} onclick={frame.close}>×</button>
{/if}

<style>
  button { padding: 0 0.3rem; border: none; background: none; font-size: 1rem; color: var(--muted); }
  /* Only an arrow before the board's name, with the list over it. */
  .boards { order: -1; position: relative; padding: 0 0.4rem; border: 1px solid var(--control-line); border-radius: 4px; }
  .boards:hover { background: var(--hover); }
  .boards:focus-within { outline: 2px solid var(--accent); }
  select { position: absolute; inset: 0; width: 100%; padding: 0; opacity: 0; }
  option { color: var(--fg); background: var(--control); }
</style>
