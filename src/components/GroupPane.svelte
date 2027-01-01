<script lang="ts">
  // The window of several selected things: what is among them (a tick taken out leaves the selection), and their settings changed for all of
  // them at once.
  import { tr } from '../lib/i18n';
  import { nameOf } from '../lib/parts/names';
  import { PART } from '../lib/parts';
  import { casesOf, isNumber, rangeText, readNumber, settingsOf, showNumber } from '../lib/bulk';
  import type { Circuit, PartInst } from '../lib/circuit';
  import type { BoardTool } from '../lib/pcb/tool.svelte';
  import { footprintOf } from '../lib/pcb/footprints';
  import { mm, toMm } from '../lib/pcb/types';
  import type { Series } from '../lib/units';

  let { circuit, ids, choose, tool, series, snapshot }: { circuit: Circuit; ids: string[]; choose: (ids: string[]) => void; tool?: BoardTool; series: Series; snapshot: () => void } = $props();
  const parts = $derived(circuit.parts.filter((p) => ids.includes(p.id)));
  const types = $derived([...new Set(parts.map((p) => p.type))]);
  const of = (head: RegExp) => ids.filter((id) => head.test(id));
  const KINDS: [string, RegExp][] = [['Tracks', /^t:t/], ['Vias', /^t:v/], ['Copper areas', /^z:/], ['Texts', /^s:/], ['Openings', /^c:/], ['Grounds, labels and ports', /^\$\d/], ['Sheets', /^\$S/]];
  const rows = $derived([...types.map((t) => ({ key: t, name: nameOf(PART[t]), ids: parts.filter((p) => p.type === t).map((p) => p.id) })), ...KINDS.map(([name, head]) => ({ key: name, name: tr(name), ids: of(head) })).filter((r) => r.ids.length)]);
  /** What was in the selection when the window opened: a row that is taken out can come back. */
  let all = $state.raw<{ key: string; name: string; ids: string[] }[]>([]);
  $effect.pre(() => { const gone = all.filter((r) => !rows.some((q) => q.key === r.key)); const fresh = rows.filter((q) => !all.some((r) => r.key === q.key)); if (fresh.length) all = [...(rows.length > fresh.length || gone.length ? all : []), ...fresh]; });
  const put = (row: { ids: string[] }, on: boolean) => choose(on ? [...new Set([...ids, ...row.ids])] : ids.filter((id) => !row.ids.includes(id)));

  const same = <T,>(l: T[]) => (l.every((v) => v === l[0]) ? l[0] : undefined);
  let bad = $state<Record<string, string>>({});
  function set(list: PartInst[], key: string, value: unknown) {
    if (list.every((p) => p.p[key] === value)) return;
    snapshot();
    for (const p of list) p.p[key] = value as never;
  }
  const cases = $derived(casesOf(parts));
  const tracks = $derived(circuit.pcb?.tracks.filter((t) => ids.includes(`t:${t.id}`)) ?? []), vias = $derived(circuit.pcb?.vias.filter((v) => ids.includes(`t:${v.id}`)) ?? []);
  function size(key: 'w' | 'd' | 'h', list: { w?: number; d?: number; h?: number }[], field: HTMLInputElement) {
    const v = parseFloat(field.value.replace(',', '.'));
    if (!(v >= 0.05 && v <= 20)) return void (field.value = '');
    snapshot();
    for (const x of list) x[key] = mm(v);
  }
  const mms = (l: number[]) => { const v = same(l); return v === undefined ? '' : String(+toMm(v).toFixed(3)); };
</script>

<ul class="kinds" aria-label={tr('In the selection')}>
  {#each all as r (r.key)}
    <li><label><input type="checkbox" checked={r.ids.some((id) => ids.includes(id))} data-kind={r.key} onchange={(e) => put(r, e.currentTarget.checked)} /> {r.name} <b>{r.ids.length}</b></label></li>
  {/each}
</ul>

{#each types as t (t)}
  {@const list = parts.filter((p) => p.type === t)}
  {@const first = list[0]}
  {@const fields = settingsOf(first).filter(([k]) => list.every((p) => settingsOf(p).some(([q]) => q === k)))}
  {#if fields.length}
    <section>
      <h3>{nameOf(PART[t])} ({list.length})</h3>
      <div class="fields">
        {#each fields as [k, spec] (k)}
          {@const now = same(list.map((p) => p.p[k]))}
          <label>{tr(spec.label)}
            {#if isNumber(spec)}
              <input value={now === undefined ? '' : showNumber(spec, first, +now)} placeholder={tr('different')} data-all="{t}.{k}" aria-invalid={!!bad[`${t}.${k}`]} spellcheck="false" autocomplete="off"
                onchange={(e) => { const v = readNumber(spec, first, e.currentTarget.value, series); if (v === null) return void (bad[`${t}.${k}`] = rangeText(spec, first)); delete bad[`${t}.${k}`]; set(list, k, v); e.currentTarget.value = showNumber(spec, first, v); }} />
              {#if bad[`${t}.${k}`]}<span class="error">{bad[`${t}.${k}`]}</span>{/if}
            {:else}
              <select value={now ?? '?'} data-all="{t}.{k}" onchange={(e) => set(list, k, spec.options.find(([v]) => String(v) === e.currentTarget.value)![0])}>
                {#if now === undefined}<option value="?" disabled>{tr('different')}</option>{/if}
                {#each spec.options as [v, text]}<option value={v}>{tr(text)}</option>{/each}
              </select>
            {/if}
          </label>
        {/each}
      </div>
    </section>
  {/if}
{/each}

{#if cases.length || (tool && parts.length)}
  <section>
    <h3>{tr`All ${parts.length} parts`}</h3>
    <div class="fields">
      {#if cases.length}
        {@const now = same(parts.map((p) => (tool ? footprintOf(p).id : (p.fp ?? '-'))))}
        <label>{tr('Case')}
          <select value={now ?? '?'} data-all-case onchange={(e) => { const v = e.currentTarget.value; if (tool) tool.changeAll(parts.map((p) => p.id), { fp: v || undefined }); else { snapshot(); for (const p of parts) if (v === '-') delete p.fp; else p.fp = v; } }}>
            {#if now === undefined}<option value="?" disabled>{tr('different')}</option>{/if}
            {#if !tool}<option value="-">{tr('as on the board')}</option>{/if}
            {#each cases.filter((f) => tool || f.id) as f (f.id)}<option value={f.id}>{f.name}</option>{/each}
          </select></label>
      {/if}
      {#if tool}
        {@const now = same(parts.map((p) => p.side ?? 'f'))}
        <label>{tr('Side')}
          <select value={now ?? '?'} data-all-side onchange={(e) => { const v = e.currentTarget.value; tool.flipAll(parts.filter((p) => (p.side ?? 'f') !== v).map((p) => p.id)); }}>
            {#if now === undefined}<option value="?" disabled>{tr('different')}</option>{/if}
            <option value="f">{tr('Top')}</option><option value="b">{tr('Bottom')}</option>
          </select></label>
      {/if}
    </div>
  </section>
{/if}
{#if tracks.length}
  <section><h3>{tr('Tracks')} ({tracks.length})</h3>
    <div class="fields"><label>{tr('Width')} (mm) <input value={mms(tracks.map((t) => t.w))} placeholder={tr('different')} data-all-track onchange={(e) => size('w', tracks, e.currentTarget)} /></label></div></section>
{/if}
{#if vias.length}
  <section><h3>{tr('Vias')} ({vias.length})</h3>
    <div class="fields">
      <label>{tr('Diameter')} (mm) <input value={mms(vias.map((v) => v.d))} placeholder={tr('different')} data-all-via onchange={(e) => size('d', vias, e.currentTarget)} /></label>
      <label>{tr('Hole')} (mm) <input value={mms(vias.map((v) => v.h))} placeholder={tr('different')} onchange={(e) => size('h', vias, e.currentTarget)} /></label>
    </div></section>
{/if}

<style>
  .kinds { list-style: none; margin: 0 0 0.4rem; padding: 0; font-size: 0.85rem; max-height: 9rem; overflow-y: auto; }
  .kinds label { display: flex; align-items: center; gap: 0.35rem; }
  .kinds b { margin-left: auto; font-weight: 500; color: var(--muted); font-variant-numeric: tabular-nums; }
  section { border-top: 1px solid var(--line); padding-top: 0.3rem; margin-top: 0.3rem; }
  h3 { font-size: 0.82rem; margin: 0 0 0.2rem; }
  .fields { display: grid; grid-template-columns: 1fr 1fr; gap: 0.35rem 0.5rem; margin-bottom: 0.3rem; }
  .fields label { display: flex; flex-direction: column; gap: 0.1rem; min-width: 0; font-size: 0.8rem; color: var(--muted); }
  .fields input, .fields select { min-width: 0; width: 100%; box-sizing: border-box; padding: 0.15rem 0.3rem; font-size: 0.85rem; color: var(--fg); }
  .error { color: var(--error); font-size: 0.75rem; }
</style>
