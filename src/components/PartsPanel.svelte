<script lang="ts">
  import { tr } from '../lib/i18n';
  import { nameOf } from '../lib/parts/names';
  import { PARTS, onPartsChange } from '../lib/parts';
  import { GROUPS } from '../lib/parts/types';
  import Pinout from './Pinout.svelte';
  import { search } from '../lib/catalog';
  import { familyOf, panelName } from '../lib/parts/families';
  import type { Params } from '../lib/parts/types';

  /** Components docked on the right: click an entry to add the part, or drag it onto the board. A click on a group
   *  name folds the group away (`closed` lists the folded groups). */
  /** `remove`: takes an imported part type out of the panel (from its pinout window). */
  /** `add` gets the parameters of a search hit (its model) too. */
  let { open = $bindable(), closed = $bindable(), add, remove, library }: { open: boolean; closed: string[]; add: (type: string, at?: null, params?: Params, fp?: string) => void; remove?: (type: string) => void; /** the window of the large libraries */ library: (query: string) => void } = $props();
  /** The search: by name, by kind (Polish, or the language of the interface) or by part number. */
  let query = $state('');
  function dragHit(e: DragEvent, type: string, params: Params) {
    e.dataTransfer?.setData('application/x-part', type);
    e.dataTransfer?.setData('application/x-part-params', JSON.stringify(params));
  }
  const toggle = (g: string) => (closed = closed.includes(g) ? closed.filter((c) => c !== g) : [...closed, g]);

  /** The pinout window (right click on an entry), beside the panel. */
  let pinout = $state<{ type: string; top: number; right: number } | null>(null);
  let aside: HTMLElement;
  function showPinout(e: MouseEvent, type: string) {
    e.preventDefault();
    const at = (e.currentTarget as HTMLElement).getBoundingClientRect();
    pinout = { type, top: at.top - 40, right: innerWidth - aside.getBoundingClientRect().left + 8 };
  }

  // Imported parts come and go while the app runs.
  let version = $state(0);
  $effect(() => onPartsChange(() => version++));
  const hits = $derived((void version, search(query)));
  // One entry for each family of chips (NAND gate, Op-amp, Voltage regulator…): the rest of the family is in its
  // part window's Model list (see families.ts).
  const groups = $derived((void version, GROUPS.map((g) => ({ name: g, parts: PARTS.filter((p) => p.group === g && panelName(p) !== null) })).filter((g) => g.parts.length)));
</script>

<aside class="panel" class:open aria-label={tr('Components')} bind:this={aside}>
  <button class="handle" aria-expanded={open} title={open ? tr('Hide components') : tr('Show components')} onclick={() => (open = !open)}>
    <span>{open ? '›' : '‹'}</span> {tr('Components')}
  </button>
  <div class="body" inert={!open}>
    <input class="search" type="search" placeholder={tr('Search')} aria-label={tr('Search components')} bind:value={query}
      onkeydown={(e) => {
        if (e.key === 'Enter' && hits[0]) add(hits[0].type, null, hits[0].params);
        if (e.key === 'Escape') query = '';
      }} />
    <button class="library" data-library onclick={() => library(query)} title={tr('KiCad\'s libraries (22 thousand symbols), Altium libraries from your disk, or a part of your own')}>{tr('Advanced search…')}</button>
    {#if query.trim()}
      <ul class="hits" aria-label={tr('Search results')}>
        {#each hits as h (h.title)}
          <li>
            <button class="hit" title={tr`Add ${h.title} (or drag it onto the board)`} draggable="true" ondragstart={(e) => dragHit(e, h.type, h.params)} onclick={() => add(h.type, null, h.params)}>
              <svg viewBox="-0.2 -1.5 4.4 3" aria-hidden="true">{@html h.def.symbol}</svg>
              <span><b>{h.title}</b>{#if h.about}<small>{h.about}</small>{/if}</span>
            </button>
          </li>
        {:else}
          <li class="none">{tr('Nothing found. Try a kind (diode, transistor) or a part number; the advanced search looks through the libraries of KiCad and Altium.')}</li>
        {/each}
      </ul>
    {/if}
    {#each groups as g}
      <h3 hidden={!!query.trim()}><button aria-expanded={!closed.includes(g.name)} onclick={() => toggle(g.name)}><span aria-hidden="true">›</span> {tr(g.name)}</button></h3>
      <div class="grid" hidden={closed.includes(g.name) || !!query.trim()}>
        {#each g.parts as def}
          <button
            class="entry"
            title={tr`Add ${nameOf(def)}${familyOf(def.type) ? tr(' (other chips of the kind: Model in its window)') : ''} (or drag it onto the board). Right-click: models, cases and pinout${def.imported ? tr(', remove') : ''}`}
            draggable="true"
            ondragstart={(e) => e.dataTransfer?.setData('application/x-part', def.type)}
            onclick={() => add(def.type)}
            oncontextmenu={(e) => showPinout(e, def.type)}
          >
            <svg viewBox="-0.2 -1.5 4.4 3" aria-hidden="true">{@html def.symbol}</svg>
            <span>{def.imported ? def.name : tr(panelName(def)!)}</span>
          </button>
        {/each}
      </div>
    {/each}
  </div>
</aside>
{#if pinout}
  <Pinout {...pinout} add={(type, params, fp) => add(type, null, params, fp)} close={() => (pinout = null)} remove={remove && ((type) => (remove(type), (pinout = null)))} />
{/if}

<style>
  .panel { display: flex; background: var(--bar); border-left: 1px solid var(--line); font-size: 0.8rem; }
  .handle { writing-mode: vertical-rl; border: none; border-radius: 0; background: none; padding: 0.6rem 0.2rem; color: var(--muted); display: flex; align-items: center; gap: 0.4rem; }
  .handle span { writing-mode: horizontal-tb; font-size: 1.1rem; line-height: 1; }
  .handle:hover { background: var(--hover); }
  .body { width: 0; padding-bottom: 0.6rem; overflow-x: hidden; overflow-y: auto; transition: width 0.2s ease; }
  .open .body { width: 14rem; border-left: 1px solid var(--line); }
  h3 { margin: 0.4rem 0.3rem 0.2rem; }
  h3[hidden] { display: none; }
  .search { width: calc(100% - 1rem); margin: 0.5rem 0.5rem 0.2rem; padding: 0.3rem 0.45rem; border: 1px solid var(--line); border-radius: 5px; background: var(--surface); color: var(--fg); font: inherit; }
  .library { display: block; width: calc(100% - 1rem); margin: 0.2rem 0.5rem 0.3rem; font-size: 0.78rem; }
  .hits { list-style: none; margin: 0.2rem 0; padding: 0 0.5rem; width: 13rem; }
  .hit { display: flex; align-items: center; gap: 0.4rem; width: 100%; margin-bottom: 0.25rem; padding: 0.3rem 0.35rem; border-color: var(--line); border-radius: 5px; color: var(--fg); text-align: left; font-size: 0.75rem; cursor: grab; }
  .hit:hover { border-color: var(--accent); background: var(--surface); }
  .hit svg { flex: none; width: 2.4rem; height: 1.65rem; }
  .hit span { display: flex; flex-direction: column; min-width: 0; }
  .hit small { color: var(--muted); font-size: 0.68rem; line-height: 1.2; }
  .none { color: var(--muted); font-size: 0.75rem; padding: 0.3rem 0.2rem; }
  h3 button { display: flex; align-items: center; gap: 0.35rem; width: 100%; padding: 0.2rem 0.3rem; border: none; border-radius: 4px; background: none; font-size: 0.72rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--faint); white-space: nowrap; }
  h3 button:hover { background: var(--hover); color: var(--fg); }
  h3 span { display: inline-block; font-size: 0.9rem; line-height: 1; transition: transform 0.15s; }
  h3 [aria-expanded='true'] span { transform: rotate(90deg); }
  .grid[hidden] { display: none; }
  .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.3rem; padding: 0 0.5rem; width: 13rem; }
  .entry { display: flex; flex-direction: column; align-items: center; gap: 0.15rem; padding: 0.35rem 0.2rem; border-color: var(--line); border-radius: 5px; color: var(--fg); font-size: 0.75rem; line-height: 1.15; overflow-wrap: anywhere; hyphens: auto; cursor: grab; }
  .entry:hover { border-color: var(--accent); background: var(--surface); color: var(--accent); }
  svg { width: 3.6rem; height: 2.45rem; fill: none; stroke: currentColor; stroke-width: 0.12; stroke-linecap: round; stroke-linejoin: round; overflow: visible; }
  svg :global(text) { fill: currentColor; stroke: none; font-size: 0.8px; }
  @media (prefers-reduced-motion: reduce) {
    .body { transition: none; }
  }
</style>
