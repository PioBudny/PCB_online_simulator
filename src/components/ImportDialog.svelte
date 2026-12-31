<script lang="ts">
  import { tr } from '../lib/i18n';
  import type { ImportReport } from '../lib/partfile';
  import Dialog from './Dialog.svelte';

  /** What an import of parts brought (File → Import part…): shown when something was left out or could not be read. */
  let { open = $bindable(), report }: { open: boolean; report: ImportReport | null } = $props();
</script>

<Dialog title={report?.board ? tr('Import board') : tr('Import part')} bind:open>
  {#if report?.board}
    {@const b = report.board}
    <div class="report" data-board-report>
      <p>{tr`${b.name}: ${b.known} of ${b.parts} parts are ones the simulator knows, with their values. The board has the copper, holes and texts of the file.`}</p>
      {#if b.own.length}<p>{tr`These have only their pads and are not simulated: ${b.own.slice(0, 60).join(', ')}${b.own.length > 60 ? '…' : ''}.`}</p>{/if}
      {#if b.notes.length}
        <p>{tr('What else to know:')}</p>
        <ul>{#each b.notes as n}<li>{n}</li>{/each}</ul>
      {/if}
      <p class="next">{tr('To bring it to life, add a power supply beside the board and connect it with cables. The schematic stays empty: a board file has none.')}</p>
      <button onclick={() => (open = false)}>{'OK'}</button>
    </div>
  {:else if report}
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
  .next { color: var(--muted); }
  .report .bad { color: var(--error); white-space: pre-line; }
</style>
