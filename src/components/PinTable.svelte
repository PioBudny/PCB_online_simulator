<script lang="ts">
  // The pins of a microcontroller board in the big Program view, live: how the program set each one, its level and voltage.
  import { tr } from '../lib/i18n';
  import { pinPositions, type PartInst } from '../lib/circuit';
  import { readout } from '../lib/editor';
  import { netMembers, netOf, type NetIndex } from '../lib/nets';
  import type { Result, Sim } from '../lib/simulate';

  let { inst, sim, modes, result, nets }: { inst: PartInst; sim: Sim; modes: Record<string, string>; result: Result; nets: NetIndex } = $props();
  /** The pins the program can use, with the node each is on and what else is connected there. */
  const pins = $derived(pinPositions(inst).filter((p) => p.id in modes && p.id !== 'nrst').map((p) => {
    const ref = `${inst.id}.${p.id}`;
    const others = [...netMembers(nets, netOf(nets, ref)).pins].filter((q) => q !== ref);
    return { id: p.id, ref, node: sim.nodeOf(ref), others };
  }));
  // (The Picos' pins start with a pull-down: those the program left alone are not listed.)
  const rows = $derived(pins.filter((p) => p.others.length || !['input', 'input-pulldown'].includes(modes[p.id])));
  const SET: Record<string, () => string> = { 'input-pullup': () => tr('input with pull-up'), 'input-pulldown': () => tr('input with pull-down'), input: () => tr('input') };
</script>

<div class="pins">
  <table aria-label={tr('Pins')}>
    <tbody>
      {#each rows as p (p.id)}
        {@const m = modes[p.id]}
        <tr>
          <td class="name">{p.id.toUpperCase()}</td>
          <td>{m.startsWith('out') ? tr('output') : (SET[m] ?? SET.input)()}</td>
          <td>{#if m.startsWith('out')}<span class={m}>{m === 'out-high' ? 'HIGH' : 'LOW'}</span>{/if}</td>
          <td class="v">{readout(result, `v:${p.node}`, result.pinV[p.ref] ?? 0, 'V')}</td>
          <td class="to" title={p.others.join(', ')}>{p.others.join(', ')}</td>
        </tr>
      {:else}<tr><td>{tr('No pin set up by the program yet.')}</td></tr>{/each}
    </tbody>
  </table>
</div>

<style>
  .pins { overflow: auto; border: 1px solid var(--line); border-radius: 4px; }
  table { width: 100%; border-collapse: collapse; font-size: 0.8rem; }
  td { padding: 0.1rem 0.4rem; border-bottom: 1px solid var(--line); white-space: nowrap; color: var(--muted); }
  .name { font-family: ui-monospace, Menlo, Consolas, monospace; color: var(--fg); }
  .v { text-align: right; color: var(--fg); font-variant-numeric: tabular-nums; }
  .to { max-width: 9rem; overflow: hidden; text-overflow: ellipsis; }
  span { padding: 0.05rem 0.3rem; border-radius: 3px; font: 0.72rem/1.2 ui-monospace, Menlo, Consolas, monospace; color: #fff; }
  .out-high { background: #c0392b; }
  .out-low { background: #34495e; }
</style>
