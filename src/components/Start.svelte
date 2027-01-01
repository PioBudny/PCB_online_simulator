<script lang="ts">
  // The first steps, in the bottom left corner of an empty board or schematic: what to do, ticked off as it is done, and
  // the other ways to begin. It goes away when the circuit works or when it is closed (Help → First steps brings it back).
  import { tr } from '../lib/i18n';
  import { PART } from '../lib/parts';
  import type { Circuit } from '../lib/circuit';
  import type { Result } from '../lib/simulate';

  let { circuit, result, schematic, add, close, example, importBoard, fromSchematic }: {
    circuit: Circuit; result: Result; schematic: boolean; add: (type: string) => void; close: () => void;
    /** Ready circuits; a board of KiCad or Altium; the board from the schematic (when something is on it). */
    example: () => void; importBoard: () => void; fromSchematic?: () => void;
  } = $props();
  const supply = $derived(circuit.parts.some((p) => PART[p.type]?.group === 'Sources' || +(p.p.plugged ?? 0) > 0 || PART[p.type]?.program));
  const has = (type: string) => circuit.parts.some((p) => p.type === type);
  const flows = $derived(Object.values(result.partI).some((i) => Math.abs(i?.[0] ?? 0) > 1e-5));
  const joined = $derived(schematic ? (circuit.sch?.wires.length ?? 0) : (circuit.pcb?.tracks.length ?? 0) + circuit.wires.length);
  const steps = $derived([
    { done: supply, text: tr('Put a supply on it'), adds: [['battery', tr('9 V battery')]] },
    { done: has('resistor') && has('led'), text: tr('Add a resistor and an LED'), adds: [['resistor', tr('Resistor')], ['led', tr('LED')]].filter(([t]) => !has(t)) },
    { done: joined > 2 || flows, text: schematic ? tr('Join them in a ring: click a pin, then another one') : tr('Join them in a ring: take Track (X) or Wire (B), click a leg, then another one') },
    { done: flows, text: tr('The LED lights. Turn the values with a double click on a part') },
  ]);
</script>

<section class="start" aria-label={tr('First steps')}>
  <header><b>{schematic ? tr('An empty schematic: first steps') : tr('An empty board: first steps')}</b><button class="x" aria-label={tr('Close')} onclick={close}>✕</button></header>
  <p>{schematic ? tr('Here you draw what is joined with what, without thinking of places. The board is made from it later, or on its own.') : tr('Here parts stand where they will be soldered, and tracks of copper join their legs. All parts are in the list on the right.')}</p>
  <ol>
    {#each steps as s, k}
      <li class:done={s.done}><span class="mark" aria-hidden="true">{s.done ? '✓' : k + 1}</span><span>{s.text}
        {#if !s.done && s.adds}{#each s.adds as [type, name]}<button data-first={type} onclick={() => add(type)}>+ {name}</button>{/each}{/if}</span></li>
    {/each}
  </ol>
  <div class="ways">
    {#if fromSchematic}<button onclick={fromSchematic}>{tr('Make the board from the schematic')}</button>{/if}
    <button onclick={example}>{tr('Open a ready circuit')}</button>
    {#if !schematic}<button onclick={importBoard}>{tr('Import a board')}</button>{/if}
  </div>
</section>

<style>
  .start { position: absolute; z-index: 3; left: 0.6rem; bottom: 4.4rem; width: min(21rem, calc(100% - 1.2rem)); max-height: calc(100% - 8rem); overflow: auto; padding: 0.6rem 0.8rem 0.7rem; border: 1px solid var(--control-line); border-radius: 9px; background: var(--surface); box-shadow: 0 4px 16px var(--shadow); font-size: 0.82rem; line-height: 1.4; }
  header { display: flex; justify-content: space-between; align-items: baseline; }
  .x { border: none; background: none; padding: 0 0.2rem; }
  p { margin: 0.25rem 0 0.5rem; color: var(--muted); }
  ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.35rem; }
  li { display: flex; gap: 0.5rem; }
  .mark { flex: none; width: 1.25rem; height: 1.25rem; border-radius: 50%; border: 1px solid var(--control-line); display: grid; place-items: center; font-size: 0.72rem; }
  .done { color: var(--muted); }
  .done .mark { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  li button { margin: 0 0 0 0.4rem; padding: 0.05rem 0.45rem; font-size: 0.78rem; }
  .ways { display: flex; flex-wrap: wrap; gap: 0.35rem; margin-top: 0.6rem; }
  .ways button { font-size: 0.78rem; }
</style>
