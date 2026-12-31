<script lang="ts">
  import { tr } from '../lib/i18n';
  // The scope panes at the bottom of the window, side by side, below a splitter that sets their height. The dock
  // keeps one recorder per quantity and time span and hands them to the simulation, which feeds them every step.
  import type { Circuit } from '../lib/circuit';
  import type { Sim } from '../lib/simulate';
  import { MAX_TRACES, Recorder, keysOf, loadDockHeight, saveDockHeight } from '../lib/scopes';
  import ScopePane from './ScopePane.svelte';
  import LogicPane from './LogicPane.svelte';
  import type { Levels } from '../lib/levels';

  /** `levels`: logic levels of the nets (thresholds and floating nets for the logic analyzer panes). */
  type Props = { circuit: Circuit; sim: Sim; t: number; dark: boolean; snapshot: () => void; levels: Levels | null };
  let { circuit, sim, t, dark, snapshot, levels }: Props = $props();

  let height = $state(loadDockHeight());
  const recs = new Map<string, Recorder>();
  const rec = (key: string, span: number) => recs.get(`${span}|${key}`);

  // Recorders for every trace (voltage and current, so switching either on shows what came before); ones still
  // wanted keep their recording.
  $effect(() => {
    const want = new Map<string, Recorder>();
    for (const pane of circuit.scopes ?? [])
      for (const x of pane.traces)
        for (const key of pane.logic ? [keysOf(x).v] : Object.values(keysOf(x))) {
          const id = `${pane.span}|${key}`;
          if (key && !want.has(id)) want.set(id, recs.get(id) ?? new Recorder(key, pane.span));
        }
    recs.clear();
    for (const [id, r] of want) recs.set(id, r);
    sim.recorders = [...want.values()];
  });
  $effect(() => () => (sim.recorders = []));

  function remove(k: number) {
    snapshot();
    const left = circuit.scopes!.filter((_, j) => j !== k);
    circuit.scopes = left.length ? left : undefined;
  }
  /** Moves pane `k`'s traces into pane `into` and removes pane `k`. */
  function combine(k: number, into: number) {
    const panes = circuit.scopes!;
    const target = panes[into];
    snapshot();
    for (const x of panes[k].traces) if (!target.traces.includes(x) && target.traces.length < MAX_TRACES) target.traces.push(x);
    target.i ||= panes[k].i;
    circuit.scopes = panes.filter((_, j) => j !== k);
  }

  // Splitter: drag (or arrow keys) to set the height; the board above takes the rest.
  const clamp = (v: number) => Math.round(Math.max(80, Math.min(innerHeight - 160, v)));
  let drag: { y: number; h: number } | null = null;
  const down = (e: PointerEvent) => {
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag = { y: e.clientY, h: height };
  };
  const move = (e: PointerEvent) => drag && (height = clamp(drag.h + drag.y - e.clientY));
  const up = () => drag && ((drag = null), saveDockHeight(height));
  function key(e: KeyboardEvent) {
    const d = { ArrowUp: 20, ArrowDown: -20 }[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    height = clamp(height + d);
    saveDockHeight(height);
  }
</script>

{#if circuit.scopes?.length}
  <div class="dock" style:height="{height}px">
    <!-- A focusable separator is the ARIA window splitter pattern (arrow keys resize). -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="splitter"
      role="separator"
      aria-orientation="horizontal"
      aria-label={tr('Scope height')}
      aria-valuenow={height}
      tabindex="0"
      title={tr('Drag to resize the scopes')}
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
      onkeydown={key}
    ></div>
    <div class="panes">
      {#each circuit.scopes as pane, k (pane)}
        {#if pane.logic}
          <LogicPane {circuit} {pane} index={k} {rec} {t} {dark} {snapshot} {levels} remove={() => remove(k)} />
        {:else}
          <ScopePane {circuit} {pane} index={k} count={circuit.scopes.length} {rec} {t} {dark} {snapshot} remove={() => remove(k)} combine={(into) => combine(k, into)} />
        {/if}
      {/each}
    </div>
  </div>
{/if}

<style>
  .dock { flex: none; display: flex; flex-direction: column; min-height: 0; background: var(--line); }
  .splitter { flex: none; height: 6px; cursor: row-resize; background: var(--bar); border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); touch-action: none; }
  .splitter:hover, .splitter:focus-visible { background: var(--hover); outline: none; }
  .panes { flex: 1; min-height: 0; display: flex; gap: 1px; }
</style>
