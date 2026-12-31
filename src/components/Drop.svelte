<script lang="ts" module>
  /** A line of a drop-down: something to do or to choose (`on`: marked when true, a box to tick when false or true), or a heading (without `action`). */
  export type DropItem = { label: string; key?: string; on?: boolean; id?: string; hint?: string; disabled?: boolean; action?: () => void };
</script>

<script lang="ts">
  // A drop-down of the tool bar: a small arrow beside a tool (`label` missing) or a button with a name, and its list.
  import type { Snippet } from 'svelte';
  let { items, title, label, id, right = false, children }: { items: DropItem[]; title: string; label?: string; id: string; /** Opens to the left. */ right?: boolean; children?: Snippet } = $props();
  let open = $state(false), root: HTMLElement;
  /** The bar clips what does not fit in it, so the list is placed in the window. */
  let at = $state({ x: 0, y: 0 });
  function toggle() {
    const r = root.getBoundingClientRect();
    at = { x: right ? innerWidth - r.right : r.left, y: r.bottom + 3 };
    open = !open;
  }
</script>

<svelte:window onpointerdown={(e) => open && !root.contains(e.target as Node) && (open = false)} onkeydown={(e) => open && e.key === 'Escape' && (open = false)} onresize={() => (open = false)} />

<div class="drop" bind:this={root}>
  <button class:arrow={!label} class="open" aria-haspopup="menu" aria-expanded={open} aria-label={title} {title} data-menu={id} onclick={toggle}>{@render children?.()}{label ?? ''}<span aria-hidden="true">▾</span></button>
  {#if open}
    <div class="list" role="menu" aria-label={title} style:top="{at.y}px" style:left={right ? undefined : `${at.x}px`} style:right={right ? `${at.x}px` : undefined}>
      {#each items as i (i.label)}
        {#if i.action}
          <button role={i.on === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={i.on} disabled={i.disabled} title={i.hint} data-pick={i.id} onclick={() => ((open = false), i.action!())}>
            <i>{i.on ? '✓' : ''}</i><span>{i.label}</span>{#if i.key}<kbd>{i.key}</kbd>{/if}
          </button>
        {:else}<b>{i.label}</b>{/if}
      {/each}
    </div>
  {/if}
</div>

<style>
  .drop { display: flex; }
  .open { border: none; background: none; border-radius: 5px; font-size: 0.8rem; padding: 0.2rem 0.45rem; display: flex; align-items: center; gap: 0.3rem; white-space: nowrap; }
  .open.arrow { padding: 0 0.28rem; min-width: 1.15rem; justify-content: center; font-size: 0.7rem; color: var(--muted); }
  .open:hover, .open[aria-expanded='true'] { background: var(--hover); }
  .list { position: fixed; z-index: 25; min-width: 13rem; max-height: calc(100vh - 6rem); overflow-y: auto; display: grid; padding: 0.25rem 0; background: var(--surface); border: 1px solid var(--control-line); border-radius: 7px; box-shadow: 0 6px 20px var(--shadow); font-size: 0.82rem; }
  .list button { display: flex; align-items: center; gap: 0.4rem; border: none; border-radius: 0; background: none; text-align: left; padding: 0.3rem 0.8rem 0.3rem 0.5rem; font-size: 0.82rem; }
  .list button:hover:not(:disabled) { background: var(--accent); color: var(--on-accent); }
  .list button:disabled { color: var(--faint); cursor: default; }
  .list i { width: 0.9rem; font-style: normal; }
  .list b { padding: 0.35rem 0.8rem 0.1rem; font-size: 0.7rem; letter-spacing: 0.03em; color: var(--muted); }
  kbd { margin-left: auto; padding-left: 1.2rem; font: inherit; font-size: 0.75rem; opacity: 0.65; }
</style>
