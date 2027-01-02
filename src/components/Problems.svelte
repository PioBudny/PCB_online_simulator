<script lang="ts">
  import { tr } from '../lib/i18n';
  import type { Msg } from '../lib/messages';
  import { mendText, type Mend } from '../lib/mend';

  /** The problems button of the menu bar: the number of current diagnostics, and a list of them. Picking one
   *  selects the part or wire it is about (`onpick`). */
  let { messages, onpick, onswap, onmend }: { messages: Msg[]; onpick: (m: Msg) => void; onswap: (id: string) => void; /** Does what `m.mend` says. */ onmend: (m: Mend) => void } = $props();
  let open = $state(false);
  let root: HTMLElement;

  const ORDER = { error: 0, warn: 1, info: 2 };
  const LABEL = { error: 'Error', warn: 'Warning', info: 'Note' };
  const list = $derived([...messages].sort((a, b) => ORDER[a.level] - ORDER[b.level]));
  const errors = $derived(messages.filter((m) => m.level === 'error').length);
  const worst = $derived(list[0]?.level);
  $effect(() => {
    if (!messages.length) open = false;
  });

  function pick(m: Msg) {
    open = false;
    onpick(m);
  }
</script>

<svelte:window
  onpointerdown={(e) => open && !root.contains(e.target as Node) && (open = false)}
  onkeydown={(e) => open && e.key === 'Escape' && (open = false)}
/>

<div class="problems" bind:this={root}>
  <button
    class="count {worst ?? 'none'}"
    disabled={!messages.length}
    aria-expanded={open}
    aria-haspopup="true"
    title={messages.length ? (errors ? tr`Problems: ${messages.length}, serious: ${errors}. Click for the list` : tr`Problems: ${messages.length}. Click for the list`) : tr('No problems found')}
    onclick={() => (open = !open)}
  >
    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5 15 14H1z" /><rect x="7.2" y="5.5" width="1.6" height="4.6" rx="0.6" /><circle cx="8" cy="12" r="0.95" /></svg>
    <span aria-label={tr('Problems')}>{messages.length}</span>
  </button>
  {#if open}
    <ul class="list" role="list" aria-label={tr('Problems')}>
      {#each list as m, k (k)}
        <li>
          <button class="item {m.level}" onclick={() => pick(m)} data-problem={m.wire ?? m.part ?? ''}>
            <span class="head"><span class="level">{tr(LABEL[m.level])}</span>{m.part && m.part[0] !== '$' ? ` · ${m.part}` : ''}{m.wire ? tr` · wire ${m.wire}` : ''}</span>
            <span class="text">{m.text}</span>
            {#if m.fix}<span class="fix"><b>{tr('Fix:')}</b> {m.fix}</span>{/if}
          </button>
          {#if m.swap}<button class="do" data-swap={m.swap} onclick={() => ((open = false), onswap(m.swap!))}>{tr('Swap its legs')}</button>
          {:else if m.mend}<button class="do" data-mend={m.mend.kind} onclick={() => ((open = false), onmend(m.mend!))}>{tr('Fix it')}{#if mendText(m.mend) !== tr('Fix it')}: {mendText(m.mend)}{/if}</button>{/if}
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .problems { position: relative; }
  .count { display: flex; align-items: center; gap: 0.3rem; border: none; background: none; border-radius: 4px; padding: 0.2rem 0.45rem; font-size: 0.85rem; font-variant-numeric: tabular-nums; }
  .count:hover:not(:disabled) { background: var(--hover); }
  .count:disabled { color: var(--faint); cursor: default; }
  .count svg { width: 0.95rem; height: 0.95rem; }
  .count path { fill: currentColor; }
  .count rect, .count circle { fill: var(--bar); }
  .count.error { color: var(--error); font-weight: 600; }
  .count.warn { color: var(--warn); font-weight: 600; }
  .count.info { color: var(--accent); }
  .list { position: absolute; z-index: 20; top: calc(100% + 4px); right: 0; width: min(26rem, 80vw); max-height: 55vh; overflow: auto; margin: 0; padding: 0.25rem 0; list-style: none; background: var(--surface); border: 1px solid var(--control-line); border-radius: 6px; box-shadow: 0 6px 18px var(--shadow); }
  /* In a narrow window the button is near the left edge: the list keeps to the right edge of the page. */
  @media (max-width: 1150px) { .list { position: fixed; top: auto; right: 0.5rem; margin-top: 4px; } }
  .item { display: flex; flex-direction: column; gap: 0.1rem; width: 100%; text-align: left; border: none; border-radius: 0; background: none; padding: 0.4rem 0.7rem 0.4rem 0.6rem; border-left: 3px solid; font-size: 0.8rem; line-height: 1.35; color: var(--fg); }
  .item:hover, .item:focus-visible { background: var(--hover); }
  li + li .item { border-top: 1px solid var(--line); }
  .do { margin: 0 0.7rem 0.5rem; font-size: 0.8rem; }
  .head { font-size: 0.72rem; color: var(--muted); }
  .level { font-weight: 600; text-transform: uppercase; letter-spacing: 0.03em; }
  .error { border-left-color: var(--error); }
  .error .level { color: var(--error); }
  .warn { border-left-color: var(--warn); }
  .warn .level { color: var(--warn); }
  .info { border-left-color: var(--accent); }
  .info .level { color: var(--accent); }
</style>
