<script lang="ts">
  import { tr } from '../lib/i18n';
  // Help: the files the simulator reads, each with a working example to look at, save, or (parts) import at once.
  import { FILE_FORMATS } from '../lib/file-formats';
  import { download } from '../lib/files';

  let { onimport }: { /** imports an example part file */ onimport: (file: File) => void } = $props();
</script>

<p class="note">{tr('Everything is read in your browser; no file is sent anywhere. Open an example to see what the file looks like inside.')}</p>
{#each FILE_FORMATS as f (f.id)}
  <section data-format={f.id}>
    <h3>{tr(f.title)} {#each f.ext as e, i}{i ? ' ' : ''}<code>{e}</code>{/each}</h3>
    <p>{tr(f.what)}</p>
    <p><b>{tr('Add it:')}</b> {tr(f.how)}</p>
    <ul>{#each f.notes as n}<li>{tr(n)}</li>{/each}</ul>
    <details>
      <summary>{tr`Example: ${f.example.file}`}</summary>
      <p>{tr(f.example.does)}</p>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (scrolls with the keyboard) -->
      <pre tabindex="0">{f.example.text}</pre>
      <div class="buttons">
        <button onclick={() => download(f.example.file, f.example.text, 'text/plain')}>{tr('Save example')}</button>
        {#if f.id === 'part' || f.id === 'spice'}
          <button onclick={() => onimport(new File([f.example.text], f.example.file))}>{tr('Import example')}</button>
        {/if}
      </div>
    </details>
  </section>
{/each}
<p class="note">{@html tr('Not read: LTspice schematics (.asc), KiCad, Eagle and Fritzing files, Gerber files, pictures. The PNG, SVG, CSV and SPICE netlist files that File → Save writes are for other programs; to open a circuit again, save it as <code>.circuit.json</code>.')}</p>

<style>
  section { border-top: 1px solid var(--line); padding: 0.5rem 0; }
  h3 { font-size: 0.9rem; margin: 0; }
  h3 code { font-weight: 400; font-size: 0.8rem; }
  p { margin: 0.25rem 0; }
  ul { padding-left: 1.1rem; margin: 0.25rem 0; }
  summary { cursor: pointer; font-weight: 600; }
  pre { margin: 0.3rem 0; padding: 0.5rem 0.6rem; max-height: 16rem; overflow: auto; border: 1px solid var(--line); border-radius: 4px; font: 0.76rem/1.4 ui-monospace, monospace; }
  .buttons { display: flex; gap: 0.5rem; margin-bottom: 0.3rem; }
  .note { color: var(--muted); font-size: 0.85rem; }
</style>
