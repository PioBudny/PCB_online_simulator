<script lang="ts">
  import { tr } from '../lib/i18n';
  import { tick, type Snippet } from 'svelte';
  export type Item = { label: string; key?: string; action: () => void; disabled?: boolean; group?: string; /** A line above it: the items after it belong together. */ sep?: boolean };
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

  /** The open menu came with the mouse sliding over from its neighbour: a click on it then keeps it. */
  let slid = false;
  let bar: HTMLElement;
  /** Arrows, Home and End go through the menus, Esc closes them and gives the focus back to the menu's name. */
  function key(e: KeyboardEvent) {
    const tops = [...bar.querySelectorAll<HTMLElement>('.menu > button')], at = document.activeElement as HTMLElement, list = at.closest('[role=menu]') ?? bar.querySelector('[role=menu]');
    const i = Math.max(0, menus.findIndex((m) => m.label === open));
    const rows = () => (list ? [...list.querySelectorAll<HTMLElement>(':scope > button:not(:disabled), :scope > .sub > button')] : []);
    const top = (d: number) => { const n = (tops.indexOf(at) >= 0 ? tops.indexOf(at) : i) + d, m = menus[(n + menus.length) % menus.length]; if (open) open = m.label; tops[(n + menus.length) % menus.length].focus(); };
    if (e.key === 'Escape' && open) {
      if (at.closest('.flyout')) { const b = at.closest('.sub')!.querySelector<HTMLElement>('button')!; sub = null; b.focus(); }
      else { tops[i].focus(); open = null; }
    } else if (!bar.contains(at) || at.closest('.right')) return;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      if (!open) open = menus[Math.max(0, tops.indexOf(at))].label;
      tick().then(() => {
        const l = rows().length ? rows() : [...bar.querySelectorAll<HTMLElement>('.items > button:not(:disabled), .items > .sub > button')], k = l.indexOf(at), n = l.length;
        (e.key === 'Home' ? l[0] : e.key === 'End' ? l[n - 1] : l[k < 0 ? (e.key === 'ArrowDown' ? 0 : n - 1) : (k + (e.key === 'ArrowDown' ? 1 : n - 1)) % n])?.focus();
      });
    } else if (e.key === 'ArrowRight' && at.matches('.sub > button')) { if (at.getAttribute('aria-expanded') !== 'true') at.click(); tick().then(() => at.parentElement!.querySelector<HTMLElement>('.flyout button')?.focus()); }
    else if (e.key === 'ArrowLeft' && at.closest('.flyout')) { const b = at.closest('.sub')!.querySelector<HTMLElement>('button')!; sub = null; b.focus(); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') top(e.key === 'ArrowRight' ? 1 : -1);
    else return;
    e.preventDefault(), e.stopPropagation();
  }

  function pick(item: Item) {
    open = null;
    item.action();
  }
</script>

<svelte:window onkeydowncapture={key} onpointerdown={(e) => !(e.target as Element).closest?.('.menubar') && (open = null)} />

<nav class="menubar" bind:this={bar} aria-label={tr('Main menu')}>
  {#each menus as m}
    <div class="menu">
      <button
        class:active={open === m.label}
        aria-haspopup="menu"
        aria-expanded={open === m.label}
        onclick={() => (open = open === m.label && !slid ? null : m.label, slid = false)}
        onpointerenter={() => open && open !== m.label && ((open = m.label), (slid = true))}>{m.label}</button
      >
      {#if open === m.label}
        {@const grouped = m.items.some((it) => it.group)}
        <div class="items" role="menu">
          {#if grouped}
            <!-- Groups fold away like Falstad's menus: each one opens to the side when the mouse is on it (or it is clicked). -->
            {#each sections(m.items) as sec}
              {#if !sec.group}
                {#each sec.items as item}
                  <button role="menuitem" disabled={item.disabled} onpointerenter={() => (sub = null)} onclick={() => pick(item)}>
                    <span>{item.label}</span>{#if item.key}<kbd>{item.key}</kbd>{/if}
                  </button>
                {/each}
              {:else}
              <div class="sub" role="none" onpointerenter={() => (sub = sec.group ?? null)}>
                <button role="menuitem" aria-haspopup="menu" aria-expanded={sub === sec.group} class:active={sub === sec.group} onclick={() => (sub = sec.group ?? null)}>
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
              {/if}
            {/each}
          {:else}
            {#each m.items as item}
              {#if item.sep}<div class="sep" role="separator"></div>{/if}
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
  .sep { flex: none; border-top: 1px solid var(--line); margin: 0.25rem 0; }
  .items { position: absolute; z-index: 20; top: 100%; left: 0; min-width: 13rem; background: var(--surface); border: 1px solid var(--control-line); box-shadow: 0 4px 12px var(--shadow); display: flex; flex-direction: column; }
  .items button { display: flex; justify-content: space-between; gap: 1.5rem; text-align: left; padding: 0.35rem 0.9rem; white-space: nowrap; }
  .items button:hover:not(:disabled) { background: var(--accent); color: var(--on-accent); }
  .items button:disabled { color: var(--faint); cursor: default; }
  .items { max-height: calc(100vh - 3rem); overflow-y: auto; }
  .sub { position: relative; display: flex; flex-direction: column; }
  .sub > button.active { background: var(--hover); }
  .arrow { opacity: 0.6; }
  .items:has(> .sub) { overflow: visible; max-height: none; }
  .flyout { top: -1px; left: 100%; min-width: 22rem; width: max-content; max-width: min(38rem, calc(100vw - 29rem)); max-height: calc(100vh - 8px); overflow-y: auto; }
  .flyout button { flex: none; white-space: normal; }
  kbd { font: inherit; color: inherit; opacity: 0.6; }
  /* Phones: the status and buttons go on rows of their own, a menu takes the whole width and its groups open downwards. */
  @media (max-width: 800px) {
    .menubar { position: relative; flex-wrap: wrap; }
    .right { flex-wrap: wrap; justify-content: flex-end; }
    .menu { position: static; }
    .menu > button { padding-inline: 0.5rem; }
    .items, .items:has(> .sub) { right: 0; min-width: 0; max-height: 70vh; overflow-y: auto; }
    .items .flyout { position: static; min-width: 0; width: auto; max-width: none; max-height: none; border: none; box-shadow: none; padding-left: 0.8rem; overflow: visible; }
    .sub, .items button { flex: none; white-space: normal; }
  }
</style>
