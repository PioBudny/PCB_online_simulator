<script lang="ts">
  import { tr } from '../lib/i18n';
  import type { ImportReport } from '../lib/partfile';
  import Dialog from './Dialog.svelte';

  /** What an import of parts brought (File → Import part…): shown when something was left out or could not be read. */
  let { open = $bindable(), report }: { open: boolean; report: ImportReport | null } = $props();
</script>

<Dialog title={tr('Import part')} bind:open>
  {#if report}
    <div class="report">
      {#if report.parts.length}<p>{tr`Added to the components panel (group Imported): ${report.parts.join(', ')}.`}</p>{/if}
      {#if report.errors.length}
        <p class="bad">{tr('Not imported:')}</p>
        <ul>{#each report.errors as e}<li class="bad">{tr(e)}</li>{/each}</ul>
      {/if}
      {#if report.notes.length}
        <p>{tr('What the simulation leaves out:')}</p>
        <ul>{#each report.notes as n}<li>{tr(n)}</li>{/each}</ul>
      {/if}
      <button onclick={() => (open = false)}>{'OK'}</button>
    </div>
  {/if}
</Dialog>

<style>
  .report { font-size: 0.88rem; line-height: 1.4; }
  .report ul { padding-left: 1.1rem; max-height: 16rem; overflow-y: auto; }
  .report .bad { color: var(--error); white-space: pre-line; }
</style>
