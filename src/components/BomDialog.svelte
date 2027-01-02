<script lang="ts">
  import { tr } from '../lib/i18n';
  import Dialog from './Dialog.svelte';
  import { bom, bomCsv, bomHtml, bomText, itemText, refList, SECTION_NAMES, total, type BomSection } from '../lib/bom';
  import { download } from '../lib/files';
  import type { Circuit } from '../lib/circuit';

  /** Bill of materials window (File → Bill of materials…): what to buy to build the circuit, with CSV, copy and print.
   *  `circuit` is read when the window opens; `name` is the circuit's file name. */
  let { open = $bindable(), circuit, name, tell }: { open: boolean; circuit: () => Circuit; name: string; tell: (text: string, error?: boolean) => void } = $props();

  const list = $derived(open ? bom(circuit()) : { lines: [], designators: {} });
  const sections = $derived((['parts', 'wiring', 'tools'] as BomSection[]).map((s) => [s, list.lines.filter((l) => l.section === s)] as const).filter(([, l]) => l.length));
  const title = $derived(tr`Bill of materials – ${name}`);

  function csv() {
    const file = `${name}.bom.csv`;
    download(file, bomCsv(list), 'text/csv;charset=utf-8');
    tell(tr`Saved ${file}`);
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(bomText(list, title));
      tell(tr('Bill of materials copied'));
    } catch {
      tell(tr('The list could not be copied (the browser did not allow it).'), true);
    }
  }
  /** Prints the list on its own page (a hidden frame with the list and its print styles). */
  function print() {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
    frame.setAttribute('aria-hidden', 'true');
    frame.srcdoc = bomHtml(list, title);
    frame.onload = () => {
      frame.contentWindow?.print();
      setTimeout(() => frame.remove(), 1000);
    };
    document.body.append(frame);
  }
</script>

<Dialog title={tr('Bill of materials')} bind:open>
  <div class="bom">
    {#if !sections.length}
      <p class="empty">{tr('The board is empty: add parts to see what to buy.')}</p>
    {:else}
      <p class="sum">{tr`${total(list, 'parts')} components in ${list.lines.filter((l) => l.section === 'parts').length} kinds`}{#if total(list, 'tools')}{tr`, and ${total(list, 'tools')} instruments`}{/if}.</p>
      <div class="scroll">
        {#each sections as [section, lines]}
          <h3>{tr(SECTION_NAMES[section])}</h3>
          <table data-section={section}>
            <thead><tr><th class="n">{tr('Qty')}</th>{#if section === 'parts'}<th>{tr('Ref.')}</th>{/if}<th>{tr('Description')}</th><th>{tr('Package')}</th><th>{tr('Notes')}</th>{#if lines.some((l) => l.mpn || l.lcsc)}<th>{tr('Part number')}</th>{/if}</tr></thead>
            <tbody>
              {#each lines as l}
                <tr>
                  <td class="n">{l.qty}</td>
                  {#if section === 'parts'}<td class="refs" title={l.refs.join(', ')}>{refList(l.refs)}</td>{/if}
                  <td>{itemText(l)}</td>
                  <td class="pkg">{tr(l.pkg)}</td>
                  <td class="notes">{tr(l.notes)}</td>
                  {#if lines.some((l) => l.mpn || l.lcsc)}<td class="refs">{l.mpn ?? ''} {#if l.lcsc}<a href="https://www.lcsc.com/search?q={l.lcsc}" target="_blank" rel="noopener noreferrer">{l.lcsc}</a>{/if}</td>{/if}
                </tr>
              {/each}
            </tbody>
          </table>
        {/each}
      </div>
    {/if}
    <div class="buttons">
      <button onclick={copy} disabled={!sections.length}>{tr('Copy as text')}</button>
      <button onclick={print} disabled={!sections.length}>{tr('Print…')}</button>
      <button class="primary" onclick={csv} disabled={!sections.length}>{tr('Download CSV')}</button>
    </div>
  </div>
</Dialog>

<style>
  /* Wider than the other windows: the table needs the room. */
  :global(dialog[open]:has(> .bom)) { width: fit-content; max-width: min(62rem, 94vw); }
  .bom { display: grid; gap: 0.6rem; min-width: min(40rem, 88vw); }
  .sum, .empty { margin: 0; color: var(--muted); font-size: 0.9rem; }
  .scroll { max-height: 62vh; overflow: auto; border: 1px solid var(--line); border-radius: 6px; padding: 0 0.6rem 0.4rem; }
  h3 { font-size: 0.9rem; margin: 0.7rem 0 0.3rem; }
  table { border-collapse: collapse; width: 100%; font-size: 0.85rem; }
  th, td { text-align: left; padding: 0.25rem 0.5rem; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { color: var(--muted); font-weight: 600; font-size: 0.8rem; }
  .n { text-align: right; width: 2.5rem; font-variant-numeric: tabular-nums; }
  .refs { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 0.8rem; white-space: nowrap; }
  .pkg, .notes { color: var(--muted); }
  .buttons { display: flex; justify-content: flex-end; gap: 0.5rem; }
  .primary { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
</style>
