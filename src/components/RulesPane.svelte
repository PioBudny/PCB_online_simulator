<script lang="ts">
  // The window of constraints and of the design rule check: what breaks the rules (go there, accept it), how much each check
  // counts, the rules of the board, and the classes of nets with their limits and distances.
  import type { Snippet } from 'svelte';
  import { tr } from '../lib/i18n';
  import type { Circuit } from '../lib/circuit';
  import { findings, nameOfFinding, type Violation } from '../lib/pcb/drc';
  import { violationText } from '../lib/pcb/drc-text';
  import { CHECKS, PRESETS, RULE_FIELDS, RULE_LIST, classesOf, type Between, type NetClass, type Pcb, type Rule, type Weight } from '../lib/pcb/types';
  import type { BoardTool } from '../lib/pcb/tool.svelte';

  type Props = {
    circuit: Circuit; plain: Circuit; start: 'errors' | 'classes'; tool: BoardTool; snapshot: () => void;
    title: Snippet<[text: string, small?: string]>; num: Snippet<[label: string, now: number, lo: number, hi: number, set: (mm: number) => void]>; classField: Snippet<[Pcb['nets'][0]]>;
  };
  let { circuit, plain, start, tool, snapshot, title, num, classField }: Props = $props();
  const TABS = $derived([['errors', tr('Findings')], ['rules', tr('Rules')], ['classes', tr('Net classes')]] as const);
  // svelte-ignore state_referenced_locally
  let tab = $state<'errors' | 'rules' | 'classes'>(start);
  const pcb = $derived(circuit.pcb!);
  const found = $derived(findings(plain));
  const groups = $derived(RULE_LIST.flatMap((rule) => { const list = found.list.filter((v) => v.rule === rule); return list.length ? [{ rule, list, error: list[0].severity === 'error' }] : []; }).sort((a, b) => +b.error - +a.error));
  const MOST = 40;
  let open = $state<Partial<Record<Rule, boolean>>>({});
  const weightOf = (rule: Rule): Weight => pcb.checks?.[rule] ?? CHECKS[rule][0];
  function weigh(rule: Rule, w: Weight) {
    snapshot();
    const all = { ...($state.snapshot(pcb.checks) ?? {}), [rule]: w };
    if (w === CHECKS[rule][0]) delete all[rule];
    if (Object.keys(all).length) pcb.checks = all; else delete pcb.checks;
  }
  function accept(list: Violation[], on: boolean) {
    snapshot();
    const names = new Set(list.map(nameOfFinding)), all = (pcb.waived ?? []).filter((w) => !names.has(w));
    if (on) all.push(...names);
    if (all.length) pcb.waived = all; else delete pcb.waived;
  }

  const preset = $derived(PRESETS.find((p) => JSON.stringify(p.rules) === JSON.stringify($state.snapshot(pcb.rules)))?.id ?? '');

  /** Changes a class of nets; the power class keeps its width in the design rules. */
  function setClass(c: NetClass, change: Partial<NetClass>) {
    snapshot();
    if (c.id === 'power' && change.track) return void (pcb.rules.power = change.track);
    const own = $state.snapshot(pcb.classes ?? []) as NetClass[], clean = (k: NetClass) => Object.fromEntries(Object.entries(k).filter(([, v]) => v !== undefined)) as NetClass;
    pcb.classes = own.some((o) => o.id === c.id) ? own.map((o) => (o.id === c.id ? clean({ ...o, ...change }) : o)) : [...own, clean({ ...c, ...change })];
  }
  function addClass() {
    snapshot();
    let n = 1;
    while (pcb.classes?.some((c) => c.id === `k${n}`)) n++;
    const { track, clear, via, drill } = pcb.rules;
    pcb.classes = [...(pcb.classes ?? []), { id: `k${n}`, name: tr`Class ${n}`, track, clear, via, drill }];
  }
  function dropClass(c: NetClass) {
    snapshot();
    pcb.classes = pcb.classes!.filter((o) => o.id !== c.id);
    if (!pcb.classes.length) delete pcb.classes;
    if (ready(c)) return;
    for (const n of pcb.nets) if (n.cls === c.id) delete n.cls;
    setPairs((pcb.between ?? []).filter((k) => k.a !== c.id && k.b !== c.id));
  }
  /** One of the classes every board has. */
  const ready = (c: NetClass) => /^(|power|hv)$/.test(c.id);
  const className = (c?: NetClass) => (c ? (ready(c) ? tr(c.name) : c.name) : '');
  const classes = $derived(classesOf(pcb));

  function setPairs(l: Between[]) { if (l.length) pcb.between = l.map((k) => ({ a: k.a, b: k.b, clear: k.clear })); else delete pcb.between; }
  let pair = $state<[string, string]>(['', 'power']);
  const same = (k: Between, a: string, b: string) => (k.a === a && k.b === b) || (k.a === b && k.b === a);
  function addPair() {
    const [a, b] = pair, known = pcb.between ?? [];
    if (known.some((k) => same(k, a, b))) return;
    snapshot();
    const of = (id: string) => classes.find((c) => c.id === id)?.clear ?? pcb.rules.clear;
    setPairs([...known, { a, b, clear: +(2 * Math.max(of(a), of(b))).toFixed(3) }]);
  }
</script>

{#snippet limit(label: string, now: number | undefined, hi: number, unit: string, set: (v: number | undefined) => void, whole = false)}
  <label class="field">{label}
    <span><input type="text" inputmode="decimal" placeholder="–" value={now ?? ''} spellcheck="false" autocomplete="off" onchange={(e) => {
      const t = e.currentTarget.value.trim(), v = parseFloat(t.replace(',', '.'));
      if (!t) return set(undefined);
      if (v >= 0 && v <= hi) set(whole ? Math.round(v) : +v.toFixed(3)); else e.currentTarget.value = String(now ?? '');
    }} /> {unit}</span>
  </label>
{/snippet}
{#snippet row(v: Violation, on: boolean)}
  {@const t = violationText(plain, v)}
  <li class:waived={!on}>
    <button class="go" data-finding={v.rule} title={t.fix} onclick={() => tool.inspect(v)}>{t.text}</button>
    <button class="x" title={on ? tr('Accept: leave this one out') : tr('Count it again')} aria-label={on ? tr('Accept: leave this one out') : tr('Count it again')} onclick={() => accept([v], on)}>{on ? '✓' : '↺'}</button>
  </li>
{/snippet}

{@render title(tr('Constraints and DRC'))}
<div class="tabs" role="tablist">
  {#each TABS as [id, name]}<button role="tab" aria-selected={tab === id} data-rules-tab={id} onclick={() => (tab = id)}>{name}{#if id === 'errors' && found.list.length}{' '}<b>{found.list.length}</b>{/if}</button>{/each}
</div>

<div class="body">
{#if tab === 'errors'}
  {#each groups as g (g.rule)}
    <section data-group={g.rule}>
      <header class:error={g.error}>
        <b>{tr(CHECKS[g.rule][1])}</b> <span>{g.list.length}</span>
        {#if g.list.length > 1}<button class="x" onclick={() => accept(g.list, true)}>{tr('Accept all')}</button>{/if}
      </header>
      <ul>
        {#each g.list.slice(0, open[g.rule] ? undefined : MOST) as v}{@render row(v, true)}{/each}
        {#if g.list.length > MOST && !open[g.rule]}<li><button class="go" onclick={() => (open[g.rule] = true)}>{tr`${g.list.length - MOST} more…`}</button></li>{/if}
      </ul>
    </section>
  {:else}<p class="note" role="status">{tr('The board keeps all its rules.')}</p>{/each}
  {#if found.waived.length}
    <section data-group="waived">
      <header><b>{tr('Accepted')}</b> <span>{found.waived.length}</span><button class="x" onclick={() => accept(found.waived, false)}>{tr('Count all again')}</button></header>
      <ul>{#each found.waived as v}{@render row(v, false)}{/each}</ul>
    </section>
  {/if}
{:else if tab === 'rules'}
  <label class="field">{tr('Design rules')}
    <select value={preset} onchange={(e) => { const p = PRESETS.find((q) => q.id === e.currentTarget.value); if (p) snapshot(), (pcb.rules = { ...p.rules }); }}>
      {#if !preset}<option value="">{tr('Own')}</option>{/if}
      {#each PRESETS as p}<option value={p.id}>{tr(p.name)}</option>{/each}
    </select>
  </label>
  <div class="grid">{#each RULE_FIELDS as [k, label, lo, hi] (k)}{@render num(tr(label), pcb.rules[k], lo, hi, (v) => (pcb.rules[k] = v))}{/each}</div>
  <h4>{tr('How much each check counts')}</h4>
  <div class="checks">
    {#each RULE_LIST as rule}
      <span class:off={weightOf(rule) === 'off'}>{tr(CHECKS[rule][1])}</span>
      <select value={weightOf(rule)} data-check={rule} aria-label={tr(CHECKS[rule][1])} onchange={(e) => weigh(rule, e.currentTarget.value as Weight)}>
        <option value="error">{tr('error')}</option><option value="warning">{tr('warning')}</option><option value="off">{tr('off')}</option>
      </select>
    {/each}
  </div>
{:else}
  {#each classes as c (c.id)}
    <fieldset class="class" data-class={c.id}>
      <legend>
        {#if ready(c)}{className(c)}
        {:else}<input type="text" value={c.name} maxlength="24" aria-label={tr('Name of the class')} onchange={(e) => { const v = e.currentTarget.value.trim(); if (v) setClass(c, { name: v }); else e.currentTarget.value = c.name; }} />{/if}
        {#if pcb.classes?.some((o) => o.id === c.id)}<button class="x" title={ready(c) ? tr('As it was') : tr('Delete')} aria-label={ready(c) ? tr('As it was') : tr('Delete')} onclick={() => dropClass(c)}>{ready(c) ? '↺' : '×'}</button>{/if}
      </legend>
      {#if c.id}
        <div class="grid four">
          {@render num(tr('Track'), c.track, pcb.rules.min, 20, (v) => setClass(c, { track: v }))}
          {@render num(tr('Clearance'), c.clear, 0.05, 20, (v) => setClass(c, { clear: v }))}
          {@render num(tr('Via'), c.via, c.drill + 0.05, 10, (v) => setClass(c, { via: v }))}
          {@render num(tr('Hole'), c.drill, 0.1, c.via - 0.05, (v) => setClass(c, { drill: v }))}
        </div>
        <div class="grid four limits">
          {@render limit(tr('Thinnest'), c.min, 20, 'mm', (v) => setClass(c, { min: v }))}
          {@render limit(tr('Longest net'), c.most, 5000, 'mm', (v) => setClass(c, { most: v }))}
          {@render limit(tr('Most vias'), c.vias, 1000, '', (v) => setClass(c, { vias: v }), true)}
          {@render limit(tr('Pair differs'), c.skew, 100, 'mm', (v) => setClass(c, { skew: v }))}
        </div>
      {:else}<p class="note">{tr('As in the design rules of the board')}</p>{/if}
    </fieldset>
  {/each}
  <div class="acts"><button data-add-class onclick={addClass}>{tr('New class')}</button></div>
  <h4>{tr('Distance between classes')}</h4>
  {#each pcb.between ?? [] as k, i (`${k.a}|${k.b}`)}
    <div class="between" data-between={`${k.a}|${k.b}`}>
      <span>{className(classes.find((c) => c.id === k.a))} – {className(classes.find((c) => c.id === k.b))}</span>
      {@render num('', k.clear, 0.05, 20, (v) => (pcb.between![i].clear = v))}
      <button class="x" title={tr('Delete')} aria-label={tr('Delete')} onclick={() => (snapshot(), setPairs(pcb.between!.filter((_, j) => j !== i)))}>×</button>
    </div>
  {/each}
  <div class="between">
    <span>{#each [0, 1] as j}<select bind:value={pair[j]} aria-label={j ? tr('Second class') : tr('First class')}>{#each classes as c}<option value={c.id}>{className(c)}</option>{/each}</select>{/each}</span>
    <button data-add-between disabled={(pcb.between ?? []).some((k) => same(k, pair[0], pair[1]))} onclick={addPair}>{tr('Add')}</button>
  </div>
  {#if pcb.nets.length}
    <h4>{tr('Classes of the nets')}</h4>
    <div class="nets">{#each pcb.nets as n (n.id)}<span title={n.pins.join(', ')}>{n.name}</span>{@render classField(n)}{/each}</div>
  {/if}
{/if}
</div>

<style>
  .tabs { display: flex; gap: 0.2rem; margin-bottom: 0.45rem; border-bottom: 1px solid var(--line); }
  .tabs button { border: none; border-bottom: 2px solid transparent; border-radius: 0; background: none; padding: 0.2rem 0.45rem; font-size: 0.82rem; color: var(--muted); }
  .tabs button[aria-selected='true'] { border-bottom-color: var(--accent); color: var(--fg); font-weight: 600; }
  .body { max-height: min(60vh, 32rem); overflow: auto; }
  section { margin-bottom: 0.5rem; }
  header { display: flex; align-items: center; gap: 0.4rem; font-size: 0.82rem; border-left: 3px solid var(--warn); padding-left: 0.4rem; }
  header.error { border-left-color: var(--error); }
  header span { color: var(--muted); }
  header .x { margin-left: auto; }
  ul { list-style: none; margin: 0.15rem 0 0; padding: 0; font-size: 0.8rem; }
  li { display: flex; align-items: center; border-bottom: 1px solid var(--line); }
  .go { flex: 1; border: none; background: none; text-align: left; padding: 0.2rem 0.1rem; font-size: 0.8rem; }
  .go:hover { background: var(--hover); }
  .waived .go { color: var(--muted); }
  .x { padding: 0 0.35rem; line-height: 1.3; font-size: 0.78rem; }
  .note { margin: 0.2rem 0 0.4rem; font-size: 0.8rem; color: var(--muted); }
  h4 { margin: 0.5rem 0 0.25rem; font-size: 0.82rem; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.35rem 0.5rem; margin: 0.3rem 0 0.4rem; align-items: end; }
  .four { grid-template-columns: repeat(4, 1fr); }
  .field, .grid :global(.field) { display: flex; flex-direction: column; gap: 0.1rem; min-width: 0; font-size: 0.76rem; color: var(--muted); }
  .field input, .field select { box-sizing: border-box; width: 100%; min-width: 0; padding: 0.15rem 0.3rem; font-size: 0.85rem; color: var(--fg); }
  .field span { display: flex; align-items: center; gap: 0.25rem; }
  .checks, .nets { display: grid; grid-template-columns: 1fr auto; gap: 0.2rem 0.5rem; align-items: center; font-size: 0.8rem; }
  .checks select, .nets :global(select) { font-size: 0.78rem; min-width: 0; }
  .nets { grid-template-columns: 1fr 1fr 1fr 1fr; }
  .nets span { overflow: hidden; text-overflow: ellipsis; }
  .off { color: var(--muted); }
  .class { margin: 0 0 0.4rem; padding: 0.1rem 0.45rem 0; border: 1px solid var(--control-line); border-radius: 6px; }
  .class legend { display: flex; gap: 0.3rem; font-size: 0.8rem; font-weight: 600; }
  .class legend input { width: 8rem; font-size: 0.8rem; }
  .between { display: flex; align-items: center; gap: 0.4rem; font-size: 0.8rem; margin-bottom: 0.25rem; }
  .between > span { flex: 1; display: flex; gap: 0.3rem; min-width: 0; }
  .between select { flex: 1; min-width: 0; font-size: 0.78rem; }
  .between :global(.field) { width: 5.5rem; }
  .acts button { font-size: 0.8rem; padding: 0.2rem 0.5rem; }
</style>
