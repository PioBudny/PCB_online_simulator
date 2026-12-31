<script lang="ts">
  import { lang, tr } from '../lib/i18n';
  import { nameOf } from '../lib/parts/names';
  import Dialog from './Dialog.svelte';
  import type { Doc } from '../lib/circuit';
  import { LAYER_COLORS } from '../lib/pcb/types';
  import { PART } from '../lib/parts';
  import { area, boardRect } from '../lib/place';
  import { keyOf, peek, versions, type Version } from '../lib/versions';

  /** Version history window (File → Version history…): older versions of the circuits made in this browser, each with
   *  a small drawing. `circuit` is read when the window opens, `restore` opens a version. */
  let { open = $bindable(), circuit, restore }: { open: boolean; circuit: () => Doc; restore: (v: Version) => void } = $props();

  const now = $derived(open ? keyOf(circuit()) : '');
  const list = $derived(open ? versions().flatMap((v) => describe(v) ?? []) : []);

  /** What the row of a version shows, or nothing when it cannot be read. */
  function describe(v: Version) {
    const d = peek(v);
    if (!d) return;
    const c = d.pcb;
    const parts = c.parts.filter((p) => PART[p.type]);
    const boards = [boardRect(c)];
    const areas = parts.map(area);
    const all = [...boards, ...areas];
    const x = Math.min(...all.map((r) => r.x0)) - 1;
    const y = Math.min(...all.map((r) => r.y0)) - 1;
    const box = [x, y, Math.max(...all.map((r) => r.x1)) + 1 - x, Math.max(...all.map((r) => r.y1)) + 1 - y].join(' ');
    const kinds = new Map<string, number>();
    for (const p of parts.length ? parts : d.sch.parts.filter((q) => PART[q.type])) kinds.set(nameOf(PART[p.type]), (kinds.get(nameOf(PART[p.type])) ?? 0) + 1);
    const text = [...kinds].map(([name, n]) => (n > 1 ? `${n} × ${name}` : name)).join(', ') || tr('An empty board');
    return { v, boards, areas, wires: c.wires, tracks: c.pcb?.tracks ?? [], box, text };
  }
  const when = (t: number) => new Date(t).toLocaleString(lang() === 'en' ? [] : lang(), { dateStyle: 'medium', timeStyle: 'short' });
</script>

<Dialog title={tr('Version history')} bind:open>
  <p class="note">{tr('Projects you change are kept in this browser automatically. Opening an older version can be undone (Ctrl+Z).')}</p>
  {#if !list.length}
    <p class="note">{tr('There are no versions yet: they appear here once you change something.')}</p>
  {/if}
  <ul>
    {#each list as { v, boards, areas, wires, tracks, box, text } (v.id)}
      <li>
        <svg viewBox={box} aria-hidden="true">
          {#each boards as r}<rect class="board" x={r.x0} y={r.y0} width={r.x1 - r.x0} height={r.y1 - r.y0} rx="0.6" />{/each}
          {#each tracks as t}<line class="track" x1={t.a.x} y1={t.a.y} x2={t.b.x} y2={t.b.y} stroke={LAYER_COLORS[t.layer]} />{/each}
          {#each areas as r}<rect class="part" x={r.x0} y={r.y0} width={r.x1 - r.x0} height={r.y1 - r.y0} rx="0.3" />{/each}
          {#each wires as w}<line x1={w.a.x} y1={w.a.y} x2={w.b.x} y2={w.b.y} stroke={w.color} />{/each}
        </svg>
        <div class="text">
          <b>{when(v.time)}</b>{#if v.name !== 'board'}<span class="name">{v.name}</span>{/if}
          <small title={text}>{text}</small>
        </div>
        {#if v.key === now}
          <span class="now">{tr('Open now')}</span>
        {:else}
          <button aria-label={tr`Open the version of ${when(v.time)}`} onclick={() => ((open = false), restore(v))}>{tr('Open')}</button>
        {/if}
      </li>
    {/each}
  </ul>
</Dialog>

<style>
  .note { margin: 0 0 0.6rem; color: var(--muted); font-size: 0.9rem; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; align-items: center; gap: 0.8rem; padding: 0.5rem 0; border-top: 1px solid var(--line); }
  svg { flex: none; width: 7rem; height: 4.5rem; }
  .board { fill: #17211f; stroke: #d6c878; stroke-width: 0.2; }
  .part { fill: #8fa3a088; }
  line { stroke-width: 0.6; stroke-linecap: round; }
  .track { stroke-width: 0.4; }
  .text { flex: 1; min-width: 0; font-size: 0.9rem; }
  .name { margin-left: 0.5rem; }
  small { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; color: var(--muted); }
  .now { color: var(--muted); font-size: 0.85rem; }
</style>
