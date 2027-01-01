<script lang="ts">
  // All parts of the shown circuit as a table (Edit → Table of parts): names, models, values and cases are changed right in it. A change
  // in a ticked row goes to every ticked row it fits.
  import { tr } from '../lib/i18n';
  import Dialog from './Dialog.svelte';
  import { nameOf } from '../lib/parts/names';
  import { PART } from '../lib/parts';
  import { casesOf, mainOf, rangeText, readNumber, showNumber } from '../lib/bulk';
  import { caseName, footprintOf, footprintsOf, offBoard } from '../lib/pcb/footprints';
  import type { Circuit, PartInst } from '../lib/circuit';
  import type { BoardTool } from '../lib/pcb/tool.svelte';
  import type { Series } from '../lib/units';

  let { open = $bindable(), circuit, tool, series, snapshot, rename, choose, numberAgain }: {
    open: boolean; circuit: Circuit; tool?: BoardTool; series: Series; snapshot: () => void;
    /** Gives a part another name; what is wrong with it, if it cannot have it. */
    rename: (id: string, to: string) => string | undefined; choose: (ids: string[]) => void; numberAgain: () => void;
  } = $props();
  let query = $state(''), sort = $state<'id' | 'type' | 'value'>('id'), ticked = $state<string[]>([]), wrong = $state('');
  $effect(() => { if (open) (ticked = []), (wrong = ''); });
  const valueOf = (p: PartInst) => { const m = mainOf(p); return m ? +p.p[m[0]] : 0; };
  const natural = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
  const list = $derived.by(() => {
    if (!open) return [];
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return circuit.parts.filter((p) => PART[p.type]).filter((p) => { const m = mainOf(p), text = `${p.id} ${nameOf(PART[p.type])} ${p.p.model ?? ''} ${m ? showNumber(m[1], p, +p.p[m[0]]) : ''} ${footprintOf(p).name}`.toLowerCase(); return words.every((w) => text.includes(w)); })
      .sort((a, b) => (sort === 'type' ? natural(nameOf(PART[a.type]), nameOf(PART[b.type])) : sort === 'value' ? natural(a.type, b.type) || valueOf(a) - valueOf(b) : 0) || natural(a.id, b.id));
  });
  /** The rows a change goes to: all ticked ones when this one is ticked. */
  const rowsOf = (p: PartInst) => (ticked.includes(p.id) ? circuit.parts.filter((q) => ticked.includes(q.id)) : [p]);
  function setValue(p: PartInst, field: HTMLInputElement) {
    const [k, spec] = mainOf(p)!, v = readNumber(spec, p, field.value, series);
    if (v === null) return void ((wrong = `${p.id}: ${rangeText(spec, p)}`), (field.value = showNumber(spec, p, +p.p[k])));
    wrong = '';
    snapshot();
    for (const q of rowsOf(p)) if (q.type === p.type && mainOf(q)?.[0] === k) q.p[k] = v;
    field.value = showNumber(spec, p, v);
  }
  function setModel(p: PartInst, model: string) { snapshot(); for (const q of rowsOf(p)) if (q.type === p.type) q.p.model = model; }
  function setCase(p: PartInst, fp: string) {
    const to = rowsOf(p).filter((q) => casesOf([q]).some((f) => f.id === fp) || q === p);
    if (tool) return tool.changeAll(to.map((q) => q.id), { fp: fp || undefined });
    snapshot();
    for (const q of to) if (fp === '-') delete q.fp; else q.fp = fp;
  }
  const all = $derived(list.length > 0 && list.every((p) => ticked.includes(p.id)));
</script>

<Dialog title={tr('Table of parts')} bind:open wide>
  <div class="bar">
    <input type="search" bind:value={query} placeholder={tr('Find in the table…')} aria-label={tr('Find in the table…')} data-table-find />
    <span class="n">{tr`${list.length} parts`}{ticked.length ? ` · ${tr`${ticked.length} ticked`}` : ''}</span>
    <button onclick={() => ((open = false), choose(ticked))} disabled={!ticked.length} data-table-show>{tr('Select them on the drawing')}</button>
    <button onclick={numberAgain} title={tr('Names from 1 for each kind, from the top left to the bottom right; the board and the schematic change together')} data-table-number>{tr('Number again')}</button>
  </div>
  {#if wrong}<p class="error" role="alert">{wrong}</p>{/if}
  <div class="scroll">
    <table>
      <thead><tr>
        <th><input type="checkbox" checked={all} aria-label={tr('Tick all')} onchange={(e) => (ticked = e.currentTarget.checked ? list.map((p) => p.id) : [])} /></th>
        <th><button onclick={() => (sort = 'id')} aria-pressed={sort === 'id'}>{tr('Name')}</button></th>
        <th><button onclick={() => (sort = 'type')} aria-pressed={sort === 'type'}>{tr('Part')}</button></th>
        <th>{tr('Model')}</th>
        <th><button onclick={() => (sort = 'value')} aria-pressed={sort === 'value'}>{tr('Value')}</button></th>
        <th>{tr('Case')}</th>{#if tool}<th>{tr('Side')}</th>{/if}
      </tr></thead>
      <tbody>
        {#each list as p (p.id)}
          {@const def = PART[p.type]}{@const m = mainOf(p)}{@const feet = offBoard(p.type) ? [] : footprintsOf(p.type)}
          <tr class:on={ticked.includes(p.id)} data-row={p.id}>
            <td><input type="checkbox" checked={ticked.includes(p.id)} aria-label={tr`Tick ${p.id}`} onchange={(e) => (ticked = e.currentTarget.checked ? [...ticked, p.id] : ticked.filter((x) => x !== p.id))} /></td>
            <td><input class="name" value={p.id} aria-label={tr`Name of ${p.id}`} spellcheck="false" onchange={(e) => { const was = p.id, to = e.currentTarget.value.trim(), no = rename(was, to); wrong = no ?? ''; if (no) e.currentTarget.value = was; else ticked = ticked.map((x) => (x === was ? to : x)); }} /></td>
            <td>{nameOf(def)}</td>
            <td>{#if def.models && def.models.length > 1}<select value={String(p.p.model ?? '')} aria-label={tr`Model of ${p.id}`} onchange={(e) => setModel(p, e.currentTarget.value)}>{#each def.models as x}<option value={x.id}>{tr(x.name)}</option>{/each}</select>{/if}</td>
            <td>{#if m}<input class="value" value={showNumber(m[1], p, +p.p[m[0]])} title={tr(m[1].label)} aria-label={tr`Value of ${p.id}`} spellcheck="false" onchange={(e) => setValue(p, e.currentTarget)} />{/if}</td>
            <td>{#if feet.length}<select value={tool ? footprintOf(p).id : (p.fp ?? '-')} aria-label={tr`Case of ${p.id}`} onchange={(e) => setCase(p, e.currentTarget.value)}>
              {#if !tool}<option value="-">{tr('as on the board')}</option>{/if}
              {#each feet.filter((f) => tool || f.id) as f}<option value={f.id}>{tr(caseName(f))}</option>{/each}
              {#if p.fp && !feet.some((f) => f.id === p.fp)}<option value={p.fp}>{footprintOf(p).name}</option>{/if}
            </select>{/if}</td>
            {#if tool}<td>{offBoard(p.type) ? tr('beside') : p.side ? tr('Bottom') : tr('Top')}</td>{/if}
          </tr>
        {/each}
      </tbody>
    </table>
    {#if !list.length}<p class="note">{circuit.parts.length ? tr('Nothing found.') : tr('There are no parts yet.')}</p>{/if}
  </div>
  <p class="note">{tr('A change in a ticked row goes to all ticked rows of the same kind (a case: to all that come in it).')}</p>
</Dialog>

<style>
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-bottom: 0.5rem; }
  .bar input { flex: 1; min-width: 9rem; }
  .n { color: var(--muted); font-size: 0.82rem; font-variant-numeric: tabular-nums; }
  .scroll { max-height: 26rem; overflow: auto; border: 1px solid var(--line); border-radius: 6px; }
  table { border-collapse: collapse; width: 100%; font-size: 0.84rem; }
  th { position: sticky; top: 0; z-index: 1; background: var(--surface); text-align: left; padding: 0.3rem 0.4rem; border-bottom: 1px solid var(--line); font-weight: 600; }
  th button { border: none; background: none; padding: 0; font: inherit; }
  th button[aria-pressed='true']::after { content: ' ▾'; }
  td { padding: 0.12rem 0.4rem; border-bottom: 1px solid var(--line); }
  tr.on td { background: color-mix(in srgb, var(--accent) 12%, transparent); }
  td input:not([type]), td select { box-sizing: border-box; width: 100%; max-width: 11rem; padding: 0.1rem 0.25rem; font-size: 0.84rem; }
  td input.name:not([type]) { width: 4.5rem; }
  td input.value:not([type]) { width: 6rem; }
  td select { min-width: 8rem; }
  .error { color: var(--error); font-size: 0.84rem; margin: 0 0 0.4rem; }
  .note { color: var(--muted); font-size: 0.82rem; }
</style>
