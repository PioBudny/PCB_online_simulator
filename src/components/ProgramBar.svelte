<script lang="ts">
  // The row of buttons above the panels of the big Program view, as CubeIDE has it: debug and run, the steps of the
  // debugger, skipping the breakpoints, and the chosen board's examples and .hex.
  import { tr } from '../lib/i18n';
  import type { DebugSession } from '../lib/debug/session.svelte';
  import { COMMANDS, type Command } from '../lib/debug/types';
  import type { Example } from '../lib/parts/mcu';

  type Props = {
    session: DebugSession;
    python: boolean;
    busy: boolean;
    changed: boolean;
    able: boolean;
    run: () => void;
    debug: () => void;
    command: (c: Command) => void;
    examples: Example[];
    example: (e: Example) => void;
    hex: (e: Event & { currentTarget: HTMLInputElement }) => void;
  };
  let { session, python, busy, changed, able, run, debug, command, examples, example, hex }: Props = $props();
  const stopped = $derived(session.state === 'stopped');
  const off = (c: Command) => !session.on || (c === 'pause' ? stopped : ['run', 'over', 'into', 'out'].includes(c) && !stopped);
  /** 16×16 drawings, in the order of the commands. */
  const ICONS: Record<Command, string> = {
    run: '<path d="M3 2v12"/><path class="fill" d="M6 2.5 14 8l-8 5.5z"/>',
    pause: '<path d="M5.5 3v10M10.5 3v10" stroke-width="2.6"/>',
    over: '<path d="M2 8a6 5 0 0 1 11.5-1"/><path d="M13.8 3v4.2H9.6"/><circle class="fill" cx="8" cy="12.5" r="1.8"/>',
    into: '<path d="M8 1.5v7M4.8 5.6 8 8.8l3.2-3.2"/><circle class="fill" cx="8" cy="12.8" r="1.8"/>',
    out: '<path d="M8 9V2M4.8 5 8 1.8 11.2 5"/><circle class="fill" cx="8" cy="12.8" r="1.8"/>',
    restart: '<path d="M3 8a5 5 0 1 0 1.6-3.7"/><path d="M3.5 1.5v3.6h3.6"/>',
    stop: '<rect class="fill" x="3" y="3" width="10" height="10" rx="1"/>',
  };
  const runName = $derived(python ? tr('▶ Run on the board') : busy ? tr('Compiling…') : tr('▶ Compile and upload'));
</script>

{#snippet icon(path: string)}<svg viewBox="0 0 16 16" aria-hidden="true">{@html path}</svg>{/snippet}

<div class="row" role="toolbar" aria-label={tr('Debugging')}>
  <button class="debug" disabled={!able || session.state === 'starting'} title="{tr('Run the program step by step (F5)')}" aria-label={session.on ? tr('Restart') : tr('▶ Start debugging')} onclick={debug}>
    {@render icon('<ellipse class="fill" cx="8" cy="9.5" rx="3.4" ry="4.4"/><path d="M5.5 3.5 7 5.5M10.5 3.5 9 5.5M1.5 6.5l3 1.8M14.5 6.5l-3 1.8M1.5 10h3M14.5 10h-3M2.5 14.5l2.700-2M13.500 14.500l-2.7-2"/>')}
  </button>
  <button class="go" disabled={python ? !changed : busy || !able} title="{runName} (Ctrl+Enter)" aria-label={runName} onclick={run}>
    {@render icon('<circle class="fill" cx="8" cy="8" r="7"/><path d="M6 4.500 11.500 8 6 11.500z" fill="#fff" stroke="none"/>')}
  </button>
  <i class="sep"></i>
  {#each COMMANDS as c (c.does)}
    {#if c.does !== (stopped || !session.on ? 'pause' : 'run') && c.does !== 'restart'}
      <button class={c.does} disabled={off(c.does)} title="{tr(c.name)} ({c.key})" aria-label={tr(c.name)} onclick={() => command(c.does)}>{@render icon(ICONS[c.does])}</button>
    {/if}
  {/each}
  <button class="skip" aria-pressed={session.muted} title={tr('Skip all breakpoints')} aria-label={tr('Skip all breakpoints')} onclick={() => session.mute()}>
    {@render icon('<circle cx="7" cy="9" r="4.500"/><path d="M2 14.500 14.500 2"/>')}
  </button>
  <i class="sep"></i>
  <span class="menu" title={tr('Load an example')}>
    {@render icon('<path d="M1.500 3.500h5l1.500 2h6.500v8h-13z"/>')}▾
    <select aria-label={tr('Load an example')} value="" onchange={(e) => { const ex = examples[+e.currentTarget.value]; e.currentTarget.value = ''; if (ex) example(ex); }}>
      <option value="" disabled>{tr('Examples…')}</option>
      {#each examples as ex, k}<option value={k}>{tr(ex.name)}</option>{/each}
    </select>
  </span>
  {#if !python}
    <span class="menu" title={tr('Load .hex…')}>
      {@render icon('<path d="M3 1.500h7l3 3v10H3zM8 12.500v-6M5.500 9 8 6.500 10.500 9"/>')}
      <input type="file" accept=".hex,.ihx" aria-label={tr('Load .hex…')} onchange={hex} />
    </span>
  {/if}
  <span class="state" role="status">{session.state === 'starting' ? tr('Starting…') : !session.on ? '' : !stopped ? tr('Running…') : session.line ? tr`Stopped at line ${session.line}` : tr('Stopped')}</span>
</div>

<style>
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.15rem; padding: 0.2rem 0.5rem; }
  button, .menu { display: inline-flex; align-items: center; gap: 0.1rem; height: 1.8rem; padding: 0 0.4rem; border: 1px solid transparent; border-radius: 4px; background: none; font-size: 0.65rem; color: var(--fg); }
  button:hover:enabled, .menu:hover { background: var(--hover); }
  button:disabled { opacity: 0.35; }
  [aria-pressed='true'] { background: var(--hover); border-color: var(--accent); }
  svg { width: 1.15rem; height: 1.15rem; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
  svg :global(.fill) { fill: currentColor; }
  .debug { color: #3f9c4a; }
  .go svg, .run { color: #2e9b45; }
  .stop { color: var(--error); }
  .over, .into, .out { color: #c99a1a; }
  .sep { width: 1px; height: 1.3rem; margin: 0 0.3rem; background: var(--control-line); }
  .menu { position: relative; cursor: pointer; }
  .menu select, .menu input { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: pointer; }
  option { color: var(--fg); background: var(--control); }
  .state { margin-left: 0.5rem; font-size: 0.8rem; color: var(--muted); }
</style>
