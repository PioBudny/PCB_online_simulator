<script lang="ts">
  // The Analyses window: what to work out (frequency response, signal over time, settled value), how often (once, for several
  // values of a part, with tolerances), the curves and a table of the passes.
  import { tr } from '../lib/i18n';
  import type { Circuit } from '../lib/circuit';
  import { analyse, inputs, knobs, spreadOf, valuesOf, type Ask, type Repeat, type Run } from '../lib/analysis';
  import { PART } from '../lib/parts';
  import { pinText } from '../lib/parts/names';
  import { SPANS, describe, exists, keysOf, labelOf, type Target } from '../lib/scopes';
  import { si } from '../lib/parts/format';
  import { formatSI, parseSI } from '../lib/units';
  import { download } from '../lib/files';
  import Dialog from './Dialog.svelte';
  import Plot, { type Curve } from './Plot.svelte';

  let { open = $bindable(), circuit, dark }: { open: boolean; circuit: Circuit; dark: boolean } = $props();
  let show = $state<Ask['show']>('ac'), kind = $state<Repeat['kind']>('once'), source = $state(''), target = $state<Target>(''), current = $state(false);
  let from = $state(10), to = $state(1e6), span = $state(0.01);
  let knob = $state(''), low = $state(1000), high = $state(10000), steps = $state(5), log = $state(false);
  let count = $state(50), tol = $state({ r: 5, c: 10, l: 10 });

  const sources = $derived(open ? inputs(circuit) : []);
  const swept = $derived(open ? knobs(circuit) : []);
  const id = (k: { part: string; key: string }) => `${k.part} ${k.key}`;
  const now = $derived(swept.find((k) => id(k) === knob));
  /** What can be measured: what the scopes show, parts with two legs, pins of the others. */
  const targets = $derived.by((): [string, Target[]][] => {
    if (!open) return [];
    const two = circuit.parts.filter((p) => PART[p.type].pins.length === 2), more = circuit.parts.filter((p) => PART[p.type].pins.length !== 2);
    return [
      [tr('In the scopes'), [...new Set((circuit.scopes ?? []).flatMap((p) => p.traces).filter((t) => exists(circuit, t)))]] as [string, Target[]],
      [tr('Voltage across a part'), two.map((p) => `p:${p.id}`)] as [string, Target[]],
      [tr('Voltage at a pin'), more.flatMap((p) => PART[p.type].pins.map((pin) => `n:${p.id}.${pin.id}`))] as [string, Target[]],
    ].filter((g) => g[1].length) as [string, Target[]][];
  });
  const pinName = (t: Target) => {
    const [part, pin] = t.slice(2).split('.'), def = PART[circuit.parts.find((p) => p.id === part)?.type ?? ''], p = def?.pins.find((p) => p.id === pin);
    return t[0] === 'n' && p ? `${part} ${pin}${p.name === pin ? '' : ` (${pinText(def, p.name)})`}` : labelOf(circuit, t);
  };
  // What was chosen stays as long as the circuit has it.
  $effect(() => {
    if (!open) return;
    const list = targets.flatMap((g) => g[1]);
    if (!sources.includes(source)) source = sources[0] ?? '';
    if (!list.includes(target)) target = list.find((t) => t.startsWith('p:C')) ?? list.at(-1) ?? '';
    if (!now && swept.length) choose(id(swept.find((k) => /^[RC]/.test(k.part)) ?? swept[0]));
  });
  $effect(() => { if (show === 'level' && kind !== 'sweep') kind = 'sweep'; });
  $effect(() => { if (!open) stop(); });
  function choose(next: string) {
    knob = next;
    const k = swept.find((k) => id(k) === next), v = k && +circuit.parts.find((p) => p.id === k.part)!.p[k.key];
    if (!k || !v) return void ((low = k?.lo ?? 0), (high = k?.hi ?? 1));
    (low = Math.max(k.lo, +(v / 2).toPrecision(6))), (high = Math.min(k.hi, +(v * 2).toPrecision(6)));
  }
  const canCurrent = $derived(show !== 'ac' && !!target && !!keysOf(target).i);
  const yUnit = $derived(current && canCurrent ? 'A' : 'V');

  let runs = $state.raw<Run[]>([]), asked = $state.raw<Ask | null>(null), busy = $state(false), wrong = $state(''), mark = $state<number | null>(null), turn = 0;
  const unit = $derived(asked?.show !== 'ac' && asked?.current ? 'A' : 'V');
  let sweptUnit = $state('');
  const total = $derived(!asked ? 0 : asked.repeat.kind === 'once' ? 1 : asked.repeat.kind === 'sweep' ? valuesOf(asked.repeat).length : asked.repeat.runs);
  const stop = () => void (turn++, (busy = false));
  async function run() {
    const mine = ++turn;
    const repeat: Repeat = kind === 'once' ? { kind } : kind === 'random' ? { kind, runs: count, ...tol } : { kind, part: now!.part, key: now!.key, from: low, to: high, steps, log };
    const ask: Ask = show === 'ac' ? { show, source, target, from, to, repeat } : { show, target, current: current && canCurrent, span, repeat };
    (asked = ask), (runs = []), (wrong = ''), (busy = true), (mark = null), (sweptUnit = now?.unit ?? '');
    try {
      for await (const r of analyse($state.snapshot(circuit) as Circuit, ask)) {
        if (mine !== turn) return;
        runs = [...runs, r];
      }
    } catch (e) {
      if (mine !== turn) return;
      const text = String((e as Error).message);
      wrong = /MCU/.test(text) ? tr('A board that runs a program has no frequency response. Take it out of the circuit, or look at the signal over time.')
        : /converge/.test(text) ? tr('The circuit finds no steady state to start from.')
        : /constant-current|disabled/.test(text) ? tr('This source is at its current limit or off.')
        : tr('This cannot be worked out here: is the source joined to the circuit, and the measured place to its ground?');
    }
    if (mine === turn) busy = false;
  }

  // One curve: the first color of the scopes. Swept values: one hue from pale to deep. Tolerances: grey, the values as written on top.
  const ACCENT = $derived(dark ? '#62a8ff' : '#1f6fd1'), GREY = $derived(dark ? '#7d8794' : '#9aa4b0');
  const mix = (a: number[], b: number[], q: number) => `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * q)).join(' ')})`;
  const colorOf = (k: number) => asked?.repeat.kind === 'sweep' ? mix(dark ? [47, 90, 145] : [134, 182, 239], dark ? [205, 226, 251] : [13, 54, 107], k / Math.max(1, total - 1)) : asked?.repeat.kind === 'random' && k ? GREY : ACCENT;
  const passName = (r: Run, k: number) => (r.value !== undefined ? formatSI(r.value, sweptUnit) : asked?.repeat.kind === 'random' ? (k ? tr`Pass ${k + 1}` : tr('Values as written')) : '');
  const curvesOf = (y: (r: Run) => number[]): { list: Curve[]; of: number[] } => {
    const list = runs.map((r, k) => ({ name: passName(r, k), color: colorOf(k), x: r.x, y: y(r), bold: asked?.repeat.kind === 'random' && !k }));
    const of = list.map((_, k) => k);
    return asked?.repeat.kind === 'random' ? { list: [...list.slice(1), ...list.slice(0, 1)], of: [...of.slice(1), 0] } : { list, of };
  };
  const main = $derived(curvesOf((r) => r.y)), turned = $derived(curvesOf((r) => r.phase ?? []));
  const level = $derived<Curve[]>([{ name: '', color: ACCENT, x: runs.map((r) => r.x[0]), y: runs.map((r) => r.y[0]) }]);
  const shownAt = (of: number[]) => (mark === null ? null : of.indexOf(mark));

  const FACTS = $derived<[string, string, string][]>(asked?.show === 'ac' ? [['peak', tr('Highest gain'), 'dB'], ['low', tr('−3 dB from'), 'Hz'], ['high', tr('−3 dB up to'), 'Hz']]
    : asked?.show === 'time' ? [['mean', tr('Mean'), unit], ['rms', 'RMS', unit], ['lo', tr('Lowest'), unit], ['hi', tr('Highest'), unit], ['f', tr('Frequency'), 'Hz']]
    : [['mean', tr('Settled value'), unit]]);
  const fact = (v: number | undefined, u: string) => (v === undefined || !Number.isFinite(v) ? '–' : u === 'dB' ? `${v.toFixed(2)} dB` : si(v, u));

  function save() {
    const cell = (s: string) => `"${s.replace(/"/g, '""')}"`, a = asked!;
    const rows: (string | number)[][] = a.show === 'level' ? [[cell(knob), cell(`${labelOf(circuit, a.target)} [${unit}]`)], ...runs.map((r) => [r.x[0], r.y[0]])]
      : [[cell('pass'), cell(a.show === 'ac' ? 'f [Hz]' : 't [s]'), cell(a.show === 'ac' ? 'gain [dB]' : `${labelOf(circuit, a.target)} [${unit}]`), ...(a.show === 'ac' ? [cell('phase [deg]')] : [])],
        ...runs.flatMap((r, k) => r.x.map((x, j) => [cell(passName(r, k) || '1'), x, r.y[j], ...(r.phase ? [r.phase[j]] : [])]))];
    download('analysis.csv', rows.map((r) => r.map((v) => (typeof v === 'number' ? +v.toPrecision(7) : v)).join(',')).join('\n') + '\n', 'text/csv');
  }
  const typed = (e: Event, u: string, lo: number, hi: number, set: (v: number) => void, old: number) => {
    const el = e.currentTarget as HTMLInputElement, v = parseSI(el.value, u);
    if (v !== null && v >= lo && v <= hi) set(v);
    else el.value = formatSI(old, u);
  };
  const ready = $derived(!!target && (show !== 'ac' || (!!source && to > from)) && (kind !== 'sweep' || (!!now && high !== low)));
</script>

{#snippet value(label: string, v: number, u: string, lo: number, hi: number, set: (v: number) => void, key: string)}
  <label>{label} <input type="text" value={formatSI(v, u)} data-an={key} onchange={(e) => typed(e, u, lo, hi, set, v)} /></label>
{/snippet}

<Dialog title={tr('Analyses')} bind:open wide>
  {#if !circuit.parts.length || !targets.length}
    <p>{tr('There is nothing to analyse yet: add parts first.')}</p>
  {:else}
    <div class="grid">
      <label>{tr('Work out')} <select bind:value={show} data-an="show">
        <option value="ac">{tr('Frequency response (Bode)')}</option><option value="time">{tr('Signal over time')}</option><option value="level">{tr('Settled value against a part’s value')}</option>
      </select></label>
      <label>{tr('Repeat')} <select bind:value={kind} data-an="kind">
        <option value="once" disabled={show === 'level'}>{tr('Once')}</option><option value="sweep" disabled={!swept.length}>{tr('For several values of a part')}</option><option value="random" disabled={show === 'level'}>{tr('With tolerances (Monte Carlo)')}</option>
      </select></label>
      {#if show === 'ac'}<label>{tr('Input')} <select bind:value={source} data-an="source">{#each sources as s}<option>{s}</option>{/each}</select></label>{/if}
      <label title={target && describe(circuit, target)}>{show === 'ac' ? tr('Output') : tr('Measure')} <select bind:value={target} data-an="target">
        {#each targets as [name, list]}<optgroup label={name}>{#each list as t}<option value={t}>{pinName(t)}</option>{/each}</optgroup>{/each}
      </select></label>
      {#if show === 'ac'}
        {@render value(tr('From'), from, 'Hz', 0.01, 1e9, (v) => (from = v), 'from')}
        {@render value(tr('To'), to, 'Hz', 0.1, 1e10, (v) => (to = v), 'to')}
      {:else}
        <label>{tr('From power-on for')} <select bind:value={span} data-an="span">{#each SPANS.filter((s) => s <= 10) as s}<option value={s}>{si(s, 's')}</option>{/each}</select></label>
        <label class="check"><input type="checkbox" bind:checked={current} disabled={!canCurrent} /> {tr('Current, not voltage')}</label>
      {/if}
    </div>
    {#if kind === 'sweep'}
      <div class="grid more">
        <label>{tr('Value')} <select value={knob} data-an="knob" onchange={(e) => choose(e.currentTarget.value)}>{#each swept as k (id(k))}<option value={id(k)}>{k.part}: {tr(k.label)}</option>{/each}</select></label>
        <label>{tr('Steps')} <input type="number" min="2" max="200" bind:value={steps} data-an="steps" /></label>
        {#if now}
          {@render value(tr('From'), low, now.unit, now.lo, now.hi, (v) => (low = v), 'low')}
          {@render value(tr('To'), high, now.unit, now.lo, now.hi, (v) => (high = v), 'high')}
        {/if}
        <label class="check"><input type="checkbox" bind:checked={log} /> {tr('Steps of equal ratio')}</label>
      </div>
    {:else if kind === 'random'}
      <div class="grid more">
        <label>{tr('Passes')} <input type="number" min="2" max="1000" bind:value={count} data-an="count" /></label>
        <label>{tr('Resistors')} <span>± <input type="number" min="0" max="50" step="any" bind:value={tol.r} /> %</span></label>
        <label>{tr('Capacitors')} <span>± <input type="number" min="0" max="80" step="any" bind:value={tol.c} /> %</span></label>
        <label>{tr('Coils')} <span>± <input type="number" min="0" max="50" step="any" bind:value={tol.l} /> %</span></label>
        <p class="note wide">{tr('Each pass draws every value anew, equally likely anywhere within its tolerance.')}</p>
      </div>
    {/if}
    <div class="row">
      {#if busy}<button onclick={stop}>{tr('Stop')}</button><span class="note" role="status">{runs.length} / {total}</span>
      {:else}<button class="primary" disabled={!ready} onclick={run} data-an="run">{tr('Work it out')}</button>{/if}
      {#if runs.length && !busy}<button onclick={save}>{tr('Save data (CSV)')}</button>{/if}
      {#if show === 'ac' && !sources.length}<span class="warn">{tr('A frequency response needs a source: add a signal generator.')}</span>{/if}
    </div>
    {#if wrong}<p class="warn" role="alert">{wrong}</p>{/if}
    {#if runs.length && asked}
      {#if asked.show === 'ac'}
        <Plot title={tr('Gain')} curves={main.list} log xUnit="Hz" yUnit="dB" mark={shownAt(main.of)} pick={(k) => (mark = k === null ? null : main.of[k])} />
        <Plot title={tr('Phase')} curves={turned.list} log xUnit="Hz" yUnit="°" mark={shownAt(turned.of)} pick={(k) => (mark = k === null ? null : turned.of[k])} />
      {:else if asked.show === 'time'}
        <Plot title={labelOf(circuit, asked.target)} curves={main.list} xUnit="s" yUnit={unit} mark={shownAt(main.of)} pick={(k) => (mark = k === null ? null : main.of[k])} />
      {:else if runs.length > 1}
        <Plot title={labelOf(circuit, asked.target)} curves={level} log={asked.repeat.kind === 'sweep' && asked.repeat.log} xUnit={sweptUnit} yUnit={unit} />
      {/if}
      <div class="table">
        <table>
          <thead><tr><th></th>{#each FACTS as [k, name] (k)}<th>{name}</th>{/each}</tr></thead>
          <tbody>
            {#if asked.repeat.kind === 'random'}
              <tr><th>{tr('Values as written')}</th>{#each FACTS as [k, , u] (k)}<td>{fact(runs[0].facts[k], u)}</td>{/each}</tr>
              {#each [['lo', tr('Lowest')], ['mean', tr('Mean')], ['hi', tr('Highest')], ['dev', tr('Standard deviation')]] as const as [s, name] (s)}
                <tr><th>{name}</th>{#each FACTS as [k, , u] (k)}<td>{fact(spreadOf(runs, k)?.[s], u)}</td>{/each}</tr>
              {/each}
            {:else}
              {#each runs as r, k}
                <tr class:mark={mark === k} onpointerenter={() => (mark = k)} onpointerleave={() => (mark = null)}><th><i style:background={asked.show === 'level' ? ACCENT : colorOf(k)}></i> {passName(r, k)}</th>{#each FACTS as [f, , u] (f)}<td data-fact={f}>{fact(r.facts[f], u)}</td>{/each}</tr>
              {/each}
            {/if}
          </tbody>
        </table>
      </div>
    {:else if !busy && !wrong}
      <p class="note">{show === 'ac' ? tr('How much of a small signal at the input comes out, and how much later, at each frequency. Chips are taken as they are at rest; logic and switching converters do not take part.') : tr('Starts from power-on with empty capacitors, beside the running simulation.')}</p>
    {/if}
  {/if}
</Dialog>

<style>
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0.35rem 1.2rem; font-size: 0.86rem; }
  .more { margin-top: 0.5rem; padding-top: 0.5rem; border-top: 1px solid var(--line); }
  .wide { grid-column: 1 / -1; }
  label { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; min-width: 0; }
  label select { max-width: 15rem; min-width: 0; }
  .check { justify-content: flex-start; }
  input[type='text'] { width: 6rem; }
  input[type='number'] { width: 4.5rem; }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.8rem; margin: 0.7rem 0 0.3rem; font-size: 0.86rem; }
  .note { margin: 0.2rem 0; color: var(--muted); font-size: 0.82rem; }
  .warn { color: var(--warn); font-size: 0.86rem; }
  .primary { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
  .table { max-height: 14rem; overflow: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 0.82rem; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.15rem 0.5rem; text-align: right; border-bottom: 1px solid var(--line); font-weight: 400; }
  thead th { color: var(--muted); }
  tbody th { text-align: left; white-space: nowrap; }
  i { display: inline-block; width: 0.6rem; height: 0.6rem; border-radius: 2px; }
  .mark { background: var(--hover); }
  @media (max-width: 600px) { .grid { grid-template-columns: 1fr; } }
</style>
