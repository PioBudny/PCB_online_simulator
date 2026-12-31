<script lang="ts">
  import { floating } from '../lib/windows';
  import { tr } from '../lib/i18n';
  import type { Snippet } from 'svelte';

  let { title, open = $bindable(), wide = false, children }: { title: string; open: boolean; wide?: boolean | 'full'; children: Snippet } = $props();
  let dialog: HTMLDialogElement;

  $effect(() => {
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  });
</script>

<!-- A close event arrives a task after close(): by then the dialog may be open again (closed and reopened quickly). -->
<dialog class:wide={wide === true} class:full={wide === 'full'} bind:this={dialog} use:floating onclose={() => !dialog.open && (open = false)} aria-label={title}>
  <header>
    <h2>{title}</h2>
    <button aria-label={tr('Close')} onclick={() => (open = false)}>✕</button>
  </header>
  {@render children()}
</dialog>

<style>
  /* One fixed size: opening a section inside (Help) scrolls the window instead of growing it. */
  dialog { border: 1px solid var(--control-line); border-radius: 8px; padding: 0 1rem 1rem; width: min(34rem, calc(100vw - 2rem)); max-width: none; max-height: min(40rem, calc(100vh - 3rem)); overflow-y: auto; overscroll-behavior: contain; box-shadow: 0 8px 30px var(--shadow); }
  .wide { width: min(46rem, calc(100vw - 2rem)); }
  .full { width: min(76rem, calc(100vw - 2rem)); max-height: calc(100vh - 2rem); }
  header { display: flex; justify-content: space-between; align-items: center; position: sticky; top: 0; z-index: 1; background: inherit; }
  h2 { font-size: 1.05rem; }
  header button { border: none; background: none; font-size: 1rem; }
</style>
