<script lang="ts">
  // The panel on the left (as Altium's “PCB” panel): the nets and the parts of what is shown. A click finds one on the board and
  // lights it, a double click opens its window.
  import { tr } from '../lib/i18n';
  import type { Circuit } from '../lib/circuit';
  import type { Result } from '../lib/simulate';
  import { PART } from '../lib/parts';
  import { nameOf } from '../lib/parts/names';
  import { copperOf } from '../lib/pcb/copper';
  import { airwires } from '../lib/pcb/ratsnest';
  import { lengthsOf } from '../lib/pcb/length';
  import { classOf } from '../lib/pcb/types';
  import { si } from '../lib/parts/format';
  import type { BoardTool } from '../lib/pcb/tool.svelte';

  type Props = { circuit: Circuit; result: Result; selected: string | null; schematic: boolean; tool: BoardTool; find: (id: string) => void; onedit: (id: string, x: number, y: number) => void; close: () => void };
  let { circuit, result, selected, schematic, tool, find, onedit, close }: Props = $props();
  let tab = $state<'nets' | 'parts'>('nets'), query = $state('');
  const shown = $derived(schematic ? 'parts' : tab);
  const has = (...t: string[]) => !query.trim() || t.some((s) => s.toLowerCase().includes(query.trim().toLowerCase()));

  const nets = $derived.by(() => {
    if (schematic || !circuit.pcb) return [];
    const missing = new Map<string, number>(), mm = new Map(lengthsOf(circuit).map((n) => [n.id, n]));
    for (const a of airwires(circuit)) missing.set(a.net.id, (missing.get(a.net.id) ?? 0) + 1);
    return circuit.pcb.nets.map((n) => ({ ...n, left: missing.get(n.id) ?? 0, laid: mm.get(n.id), kind: classOf(circuit.pcb!, n) })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  });
  const parts = $derived(circuit.parts.filter((p) => PART[p.type]).map((p) => ({ id: p.id, name: nameOf(PART[p.type]), value: tr(PART[p.type].label(p.p)), side: p.side })).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })));
  let net = $state<string | null>(null);
  /** The net's copper lights up until another one is picked or the panel is closed. */
  function light(id: string, pins: string[]) {
    net = net === id ? null : id;
    tool.lit = net ? (copperOf(circuit).node.get(pins[0]) ?? null) : null;
    tool.group = [];
    if (net && pins[0]) find(`n:${pins[0]}`);
  }
  $effect(() => () => void (tool.lit = null));
</script>

<aside aria-label={tr('Nets and parts')}>
  <header>
    <div role="tablist" aria-label={tr('Nets and parts')}>
      {#if !schematic}<button role="tab" aria-selected={shown === 'nets'} class:on={shown === 'nets'} onclick={() => (tab = 'nets')}>{tr('Nets')} <small>{nets.length}</small></button>{/if}
      <button role="tab" aria-selected={shown === 'parts'} class:on={shown === 'parts'} onclick={() => (tab = 'parts')}>{tr('Parts')} <small>{parts.length}</small></button>
    </div>
    <button class="x" aria-label={tr('Close')} title={tr('Close')} onclick={close}>✕</button>
  </header>
  <input type="search" placeholder={tr('Filter')} aria-label={tr('Filter')} bind:value={query} />
  <ul>
    {#if shown === 'nets'}
      {#each nets.filter((n) => has(n.name, ...n.pins)) as n (n.id)}
        <li><button class:on={net === n.id} data-net={n.name} title={n.pins.join(', ')} onclick={() => light(n.id, n.pins)} ondblclick={(e) => n.pins[0] && onedit(`n:${n.pins[0]}`, e.clientX + 60, e.clientY - 40)}>
          <span class="name">{n.name}</span><span class="v">{result.pinV[n.pins[0]] === undefined ? '' : si(result.pinV[n.pins[0]], 'V')}</span>
          <small>{tr`${n.pins.length} pads`} · {n.laid ? `${n.laid.mm.toFixed(1)} mm` : ''}{#if n.kind?.name} · {['', 'power', 'hv'].includes(n.kind.id) ? tr(n.kind.name) : n.kind.name}{/if}</small>
          <small class:left={n.left}>{n.left ? tr`${n.left} to lay` : tr('laid')}</small>
        </button></li>
      {:else}<li class="none">{query ? tr('Nothing like that here.') : tr('There are no nets yet: join pins with the Connection tool (N), or carry the schematic over.')}</li>{/each}
    {:else}
      {#each parts.filter((p) => has(p.id, p.name, p.value)) as p (p.id)}
        <li><button class:on={selected === p.id} data-nav-part={p.id} onclick={() => find(p.id)} ondblclick={(e) => onedit(p.id, e.clientX + 60, e.clientY - 40)}>
          <span class="name">{p.id}</span><span class="v">{p.value}</span><small>{p.name}</small><small>{p.side ? tr('bottom side') : ''}</small>
        </button></li>
      {:else}<li class="none">{query ? tr('Nothing like that here.') : tr('There are no parts yet: take them from the Components panel.')}</li>{/each}
    {/if}
  </ul>
</aside>

<style>
  aside { flex: none; width: 14.5rem; display: flex; flex-direction: column; min-height: 0; background: var(--bar); border-right: 1px solid var(--line); font-size: 0.8rem; }
  header { display: flex; align-items: center; justify-content: space-between; padding: 0.25rem 0.3rem 0; }
  header button { border: none; background: none; font-size: 0.82rem; padding: 0.25rem 0.55rem; border-radius: 0; }
  header button.on { box-shadow: inset 0 -2px var(--accent); font-weight: 600; }
  .x { color: var(--muted); }
  small { color: var(--muted); font-size: 0.72rem; font-weight: 400; }
  input { margin: 0.35rem 0.5rem; font-size: 0.8rem; }
  ul { flex: 1; overflow-y: auto; list-style: none; margin: 0; padding: 0 0.3rem 0.4rem; }
  li button { width: 100%; display: grid; grid-template-columns: 1fr auto; gap: 0 0.5rem; text-align: left; border: none; background: none; border-radius: 5px; padding: 0.25rem 0.4rem; font-size: 0.8rem; }
  li button:hover { background: var(--hover); }
  li button.on { background: color-mix(in srgb, var(--accent) 20%, transparent); }
  .name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; }
  .v { font-variant-numeric: tabular-nums; }
  .left { color: var(--warn); }
  .none { padding: 0.6rem 0.4rem; color: var(--muted); }
</style>
