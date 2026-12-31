<script lang="ts">
  // The window of the export to STEP (File → Export a 3D model): what goes into the file; it is made when the button is pressed.
  import { tr } from '../lib/i18n';
  import Dialog from './Dialog.svelte';
  import type { Circuit } from '../lib/circuit';
  import { download } from '../lib/files';

  let { open = $bindable(), circuit, name }: { open: boolean; circuit: () => Circuit; name: string } = $props();
  let parts = $state(true), copper = $state(false), busy = $state(false);
  async function save() {
    busy = true;
    try {
      const { boardStep } = await import('../lib/pcb/step');
      download(`${name}.step`, new Blob([boardStep(circuit(), { parts, copper, title: name })], { type: 'model/step' }));
      open = false;
    } finally { busy = false; }
  }
</script>

<Dialog title={tr('Export a 3D model (STEP)')} bind:open>
  <p>{tr('The board in millimeters as solids, for FreeCAD, Fusion, SolidWorks and other mechanical programs. The outline, the holes and each part under its name.')}</p>
  <label><input type="checkbox" bind:checked={parts} data-step-parts /> {tr('Models of the parts')}</label>
  <label><input type="checkbox" bind:checked={copper} data-step-copper /> {tr('Copper of the outer layers (a bigger file)')}</label>
  <div class="buttons"><button class="primary" data-step-save disabled={busy} onclick={save}>{busy ? tr('Working…') : tr('Download')}</button></div>
</Dialog>

<style>
  p { font-size: 0.9rem; }
  label { display: flex; gap: 0.5rem; align-items: center; font-size: 0.9rem; margin: 0.3rem 0; }
  .buttons { display: flex; justify-content: flex-end; margin-top: 0.8rem; }
  .primary { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
</style>
