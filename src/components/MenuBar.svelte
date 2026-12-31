<script lang="ts">
  import { tr } from '../lib/i18n';
  import type { Snippet } from 'svelte';
  export type Item = { label: string; key?: string; action: () => void; disabled?: boolean; group?: string };
  export type Menu = { label: string; items: Item[] };

  /** `children`: status and buttons on the right end of the bar. */
  let { menus, children }: { menus: Menu[]; children?: Snippet } = $props();
  let open = $state<string | null>(null);
  /** The open group of a grouped menu (its items fly out to the side). */
  let sub = $state<string | null>(null);
  $effect(() => void (open === null && (sub = null)));

  /** Items split into runs of the same group (a menu without groups is one run). */
  function sections(items: Item[]) {
    const out: { group?: string; items: Item[] }[] = [];
    for (const it of items) {
      if (!out.length || out[out.length - 1].group !== it.group) out.push({ group: it.group, items: [] });
      out[out.length - 1].items.push(it);
    }
    return out;
  }

  /** A group's list that does not fit below its row is moved up; one taller than the window scrolls. */
  function fit(node: HTMLElement) {
    const place = () => {
      node.style.top = '-1px';
      const r = node.getBoundingClientRect();
      const over = Math.min(r.bottom - (innerHeight - 4), r.top - 4);
      if (over > 0) node.style.top = `${-1 - over}px`;
    };
    place();
    addEventListener('resize', place);
    return { destroy: () => removeEventListener('resize', place) };
  }

  function pick(item: Item) {
    open = null;
    item.action();
  }
</script>

<svelte:window onpointerdown={(e) => !(e.target as Element).closest?.('.menubar') && (open = null)} />

<nav class="menubar" aria-label={tr('Main menu')}>
  {#each menus as m}
    <div class="menu">
      <button
        class:active={open === m.label}
        aria-haspopup="menu"
        aria-expanded={open === m.label}
        onclick={() => (open = open === m.label ? null : m.label)}
        onpointerenter={() => open && (open = m.label)}>{m.label}</button
      >
      {#if open === m.label}
        {@const grouped = m.items.some((it) => it.group)}
        <div class="items" role="menu">
          {#if grouped}
            <!-- Groups fold away like Falstad's menus: each one opens to the side when the mouse is on it (or it is clicked). -->
            {#each sections(m.items) as sec}
              <div class="sub" role="none" onpointerenter={() => (sub = sec.group ?? null)}>
                <button role="menuitem" aria-haspopup="menu" aria-expanded={sub === sec.group} class:active={sub === sec.group} onclick={() => (sub = sub === sec.group ? null : (sec.group ?? null))}>
                  <span>{sec.group}</span><span class="arrow" aria-hidden="true">▸</span>
                </button>
                {#if sub === sec.group}
                  <div class="items flyout" role="menu" aria-label={sec.group} use:fit>
                    {#each sec.items as item}
                      <button role="menuitem" disabled={item.disabled} onclick={() => pick(item)}>
                        <span>{item.label}</span>{#if item.key}<kbd>{item.key}</kbd>{/if}
                      </button>
                    {/each}
                  </div>
                {/if}
              </div>
            {/each}
          {:else}
            {#each m.items as item}
              <button role="menuitem" disabled={item.disabled} onclick={() => pick(item)}>
                <span>{item.label}</span>{#if item.key}<kbd>{item.key}</kbd>{/if}
              </button>
            {/each}
          {/if}
        </div>
      {/if}
    </div>
  {/each}
  <div class="right">{@render children?.()}</div>
</nav>

<style>
  .menubar { display: flex; background: var(--bar); border-bottom: 1px solid var(--line); font-size: 0.9rem; }
  .menu { position: relative; flex: none; }
  .right { margin-left: auto; min-width: 0; display: flex; align-items: center; gap: 0.4rem; padding: 0 0.5rem; }
  button { border: none; background: none; border-radius: 0; padding: 0.35rem 0.75rem; }
  .menu > button.active, .menu > button:hover { background: var(--hover); }
  .items { position: absolute; z-index: 20; top: 100%; left: 0; min-width: 13rem; background: var(--surface); border: 1px solid var(--control-line); box-shadow: 0 4px 12px var(--shadow); display: flex; flex-direction: column; }
  .items button { display: flex; justify-content: space-between; gap: 1.5rem; text-align: left; padding: 0.35rem 0.9rem; }
  .items button:hover:not(:disabled) { background: var(--accent); color: #fff; }
  .items button:disabled { color: var(--faint); cursor: default; }
  .items { max-height: calc(100vh - 3rem); overflow-y: auto; }
  .sub { position: relative; display: flex; flex-direction: column; }
  .sub > button.active { background: var(--hover); }
  .arrow { opacity: 0.6; }
  .items:has(> .sub) { overflow: visible; max-height: none; }
  .flyout { top: -1px; left: 100%; min-width: 22rem; width: max-content; max-width: min(38rem, calc(100vw - 16rem)); max-height: calc(100vh - 8px); overflow-y: auto; }
  .flyout button { flex: none; }
  kbd { font: inherit; color: inherit; opacity: 0.6; }
</style>
