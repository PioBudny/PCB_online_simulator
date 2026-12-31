<script lang="ts">
  // The window that compares the schematic with the board (Board → Schematic and board) and carries the schematic over.
  // A click on a difference shows its part where it is.
  import { tr } from '../lib/i18n';
  import Dialog from './Dialog.svelte';
  import type { Doc } from '../lib/circuit';
  import type { Circuit } from '../lib/circuit';
  import { compare, remarks, transfer, type Difference } from '../lib/pcb/sync';

  let { open = $bindable(), doc, show, put }: {
    open: boolean;
    doc: () => Doc;
    /** Selects a part on the schematic or on the board. */
    show: (part: string, where: 'sch' | 'pcb') => void;
    put: (c: Circuit, route: boolean, text: string) => void;
  } = $props();
  let remove = $state(false), route = $state(false);
  const list = $derived<Difference[]>(open ? compare(doc().sch, doc().pcb) : []);
  const also = $derived(open ? remarks(doc().sch, doc().pcb) : { own: [], cases: [] });
  const few = (l: string[]) => l.slice(0, 12).join(', ') + (l.length > 12 ? '…' : '');
  const empty = $derived(open && !doc().sch.parts.length);
  const extra = $derived(list.some((d) => d.kind === 'extra'));
  const GROUPS: [string, Difference['kind'][]][] = [
    ['Parts', ['missing', 'extra', 'type']],
    ['Values', ['value']],
    ['Connections', ['open', 'joined']],
  ];
  const pins = (l: string[][]) => l.map((p) => p.slice(0, 4).join(', ') + (p.length > 4 ? '…' : '')).join(' | ');
  function text(d: Difference) {
    switch (d.kind) {
      case 'missing': return tr`${d.part} is only on the schematic`;
      case 'extra': return tr`${d.part} is only on the board`;
      case 'type': return tr`${d.part}: ${tr(d.sch)} on the schematic, ${tr(d.pcb)} on the board`;
      case 'value': return tr`${d.part}, ${tr(d.label)}: ${d.sch} on the schematic, ${d.pcb} on the board`;
      case 'open': return tr`Net ${d.net} is in ${d.pins.length} pieces on the board: ${pins(d.pins)}`;
      case 'joined': return tr`Net ${d.net} of the board joins nets the schematic keeps apart: ${pins(d.pins)}`;
    }
  }
  const partOf = (d: Difference) => ('part' in d ? d.part : d.pins[1][0].slice(0, d.pins[1][0].lastIndexOf('.')));
  function carry() {
    const t = transfer(doc().sch, doc().pcb, { remove });
    open = false;
    put(t.circuit, route, tr`Carried over: ${t.added.length} parts added, ${t.changed.length} changed, ${t.gone.length} taken off.`);
  }
</script>

<Dialog title={tr('Schematic and board')} bind:open>
  {#if empty}
    <p>{tr('The schematic is empty: draw the circuit there first.')}</p>
  {:else if !list.length}
    <p class="good" role="status">{tr('The board has the parts, values and connections of the schematic.')}</p>
  {:else}
    <p role="status">{tr`${list.length} differences between the schematic and the board.`}</p>
    <div class="scroll">
      {#each GROUPS as [name, kinds] (name)}
        {@const some = list.filter((d) => kinds.includes(d.kind))}
        {#if some.length}
          <h3>{tr(name)} ({some.length})</h3>
          <ul>
            {#each some as d}
              <li><button data-diff={d.kind} onclick={() => ((open = false), show(partOf(d), d.kind === 'missing' ? 'sch' : 'pcb'))}>{text(d)}</button></li>
            {/each}
          </ul>
        {/if}
      {/each}
    </div>
    <p class="note">{tr('Carrying over puts the missing parts on the board, sets the values and joins the pins as on the schematic. What is on the board already keeps its place, and tracks stay.')}</p>
    {#if extra}<label><input type="checkbox" bind:checked={remove} data-remove /> {tr('Take off the parts the schematic does not have')}</label>{/if}
    <label><input type="checkbox" bind:checked={route} data-route /> {tr('Then lay the tracks')}</label>
    <div class="buttons"><button class="primary" data-carry onclick={carry}>{tr('Carry the schematic over to the board')}</button></div>
  {/if}
  {#if !empty}
    {#if also.cases.length}<p class="note" data-cases>{tr`Cases are chosen on the board, so these differ from the schematic: ${few(also.cases)}.`}</p>{/if}
    {#if also.own.length}<p class="note" data-own>{tr`On the board only: ${few(also.own)}. That is fine for connectors, test points and holes.`}</p>{/if}
  {/if}
</Dialog>

<style>
  p { font-size: 0.9rem; }
  .good { color: var(--ok, var(--accent)); }
  .note { color: var(--muted); font-size: 0.82rem; }
  h3 { font-size: 0.86rem; margin: 0.5rem 0 0.2rem; }
  .scroll { max-height: 18rem; overflow-y: auto; }
  ul { list-style: none; margin: 0; padding: 0; }
  li button { border: none; background: none; width: 100%; text-align: left; font-size: 0.84rem; padding: 0.2rem 0.3rem; border-radius: 4px; overflow-wrap: anywhere; }
  li button:hover { background: var(--hover, var(--line)); }
  label { display: block; font-size: 0.86rem; margin: 0.2rem 0; }
  .buttons { display: flex; justify-content: flex-end; margin-top: 0.6rem; }
  .primary { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
</style>
