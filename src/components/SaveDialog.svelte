<script lang="ts">
  import { tr } from '../lib/i18n';
  import Dialog from './Dialog.svelte';
  import { SAVE_FORMATS, stem } from '../lib/files';
  import type { SaveFormat } from '../lib/settings';

  /** Save window (Ctrl+S): the file name and what to save – the circuit, a picture of the view, the SPICE netlist or
   *  the bill of materials.
   *  `view`: name of the current view for the picture choices; `noSvg`: the view cannot be saved as SVG (3D). */
  let {
    open = $bindable(),
    name,
    format = $bindable(),
    view,
    noSvg,
    save,
  }: { open: boolean; name: string; format: SaveFormat; view: string; noSvg: boolean; save: (name: string, format: SaveFormat) => void } = $props();

  let typed = $state('');
  let input = $state<HTMLInputElement>();
  // Each time the window opens: the last name, selected so that typing replaces it.
  $effect(() => {
    if (!open) return;
    typed = name;
    if (noSvg && format === 'svg') format = 'png';
    queueMicrotask(() => input?.select());
  });

  const choices = $derived<[SaveFormat, string, string][]>([
    ['circuit', tr('Project'), tr('opens again here (File → Open, Ctrl+O)')],
    ['png', tr('PNG picture'), view],
    ['svg', tr('SVG picture'), noSvg ? tr('not for the 3D view') : tr`${view} (scalable)`],
    ['cir', tr('SPICE netlist'), tr('for other circuit simulators')],
    ['bom', tr('Bill of materials'), tr('parts list as CSV for a spreadsheet')],
  ]);

  function submit(e: SubmitEvent) {
    e.preventDefault();
    open = false;
    save(stem(typed), format);
  }
</script>

<Dialog title={tr('Save')} bind:open>
  <form class="save" onsubmit={submit}>
    <label class="name">
      {tr('File name')}
      <span class="field">
        <input bind:this={input} bind:value={typed} spellcheck="false" autocomplete="off" />
        <span class="ext">{SAVE_FORMATS[format].ext}</span>
      </span>
    </label>
    <fieldset>
      <legend>{tr('Format')}</legend>
      {#each choices as [f, label, note]}
        <label class="choice" class:off={f === 'svg' && noSvg}>
          <input type="radio" name="format" value={f} bind:group={format} disabled={f === 'svg' && noSvg} />
          <span><b>{label}</b> <code>{SAVE_FORMATS[f].ext}</code> <small>{note}</small></span>
        </label>
      {/each}
    </fieldset>
    <div class="buttons">
      <button type="button" onclick={() => (open = false)}>{tr('Cancel')}</button>
      <button type="submit" class="primary">{tr('Save')}</button>
    </div>
  </form>
</Dialog>

<style>
  .save { display: grid; gap: 0.8rem; min-width: 22rem; }
  .name { display: grid; gap: 0.25rem; font-size: 0.9rem; }
  .field { display: flex; align-items: center; gap: 0.3rem; }
  .field input { flex: 1; min-width: 0; }
  .ext { color: var(--muted); font-size: 0.85rem; }
  fieldset { border: 1px solid var(--line); border-radius: 6px; margin: 0; padding: 0.3rem 0.7rem 0.5rem; display: grid; gap: 0.35rem; }
  legend { font-size: 0.85rem; color: var(--muted); padding: 0 0.3rem; }
  .choice { display: flex; gap: 0.5rem; align-items: baseline; font-size: 0.9rem; }
  .choice.off { opacity: 0.5; }
  small { color: var(--muted); }
  code { font-size: 0.8rem; }
  .buttons { display: flex; justify-content: flex-end; gap: 0.5rem; }
  .primary { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
</style>
