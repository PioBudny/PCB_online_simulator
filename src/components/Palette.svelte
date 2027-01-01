<script lang="ts" module>
  export type Command = { label: string; where: string; key?: string; disabled?: boolean; action: () => void };
</script>

<script lang="ts">
  // Ctrl+K: every command of the menus, tools, overlays and windows in one list that is searched by typing.
  import { tr } from '../lib/i18n';
  import { tick } from 'svelte';
  import Dialog from './Dialog.svelte';
  let { open = $bindable(), commands, first = '' }: { open: boolean; commands: () => Command[]; /** What is searched for when it opens. */ first?: string } = $props();
  let query = $state(''), at = $state(0), box = $state<HTMLInputElement>();
  /** Without accents and case: "sciezka" finds "Ścieżka". */
  const plain = (s: string) => s.toLowerCase().replaceAll('ł', 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const all = $derived(open ? commands().filter((c) => !c.disabled) : []);
  const list = $derived.by(() => {
    const words = plain(query).split(/\s+/).filter(Boolean), score = (c: Command) => (plain(c.label).startsWith(words[0] ?? '') ? 0 : plain(c.label).includes(words[0] ?? '') ? 1 : 2);
    return all.filter((c) => words.every((w) => plain(`${c.label} ${c.where}`).includes(w))).sort((a, b) => score(a) - score(b)).slice(0, 60);
  });
  $effect(() => { if (open) (query = first), (at = 0), tick().then(() => box?.focus()); });
  const run = (c?: Command) => { if (c) (open = false), setTimeout(c.action); };
  function key(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      at = (at + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % Math.max(1, list.length);
      tick().then(() => document.querySelector('[data-command].on')?.scrollIntoView({ block: 'nearest' }));
    } else if (e.key === 'Enter') e.preventDefault(), run(list[at]);
  }
</script>

<Dialog title={tr('Search commands')} bind:open>
  <input bind:this={box} bind:value={query} oninput={() => (at = 0)} onkeydown={key} placeholder={tr('What do you want to do?')} aria-label={tr('What do you want to do?')} data-palette />
  <ul role="listbox" aria-label={tr('Commands')}>
    {#each list as c, k}
      <li><button role="option" aria-selected={k === at} class:on={k === at} data-command onclick={() => run(c)}><span>{c.label}</span><small>{c.where}</small>{#if c.key}<kbd>{c.key}</kbd>{/if}</button></li>
    {:else}<li class="none">{tr('Nothing like that. Parts are searched in the list on the right.')}</li>{/each}
  </ul>
</Dialog>

<style>
  input { width: 100%; box-sizing: border-box; font-size: 0.95rem; padding: 0.4rem 0.6rem; }
  ul { list-style: none; margin: 0.5rem 0 0; padding: 0; height: 21rem; overflow: auto; }
  li button { width: 100%; display: flex; align-items: baseline; gap: 0.6rem; border: none; border-radius: 5px; background: none; text-align: left; padding: 0.3rem 0.6rem; font-size: 0.85rem; }
  li button:hover { background: var(--hover); }
  li button.on { background: var(--accent); color: var(--on-accent); }
  small { opacity: 0.65; }
  kbd { margin-left: auto; font: inherit; font-size: 0.75rem; opacity: 0.7; }
  .none { padding: 0.6rem; color: var(--muted); }
</style>
