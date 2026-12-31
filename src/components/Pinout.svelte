<script lang="ts">
  import { floating } from '../lib/windows';
  import { tr } from '../lib/i18n';
  import { nameOf, pinText } from '../lib/parts/names';
  import { PART } from '../lib/parts';
  import { choicesFor, familyOf, type Choice } from '../lib/parts/families';
  import type { Params } from '../lib/parts/types';
  import { footprintsOf, offBoard, smdOf } from '../lib/pcb/footprints';
  import { symbolOf } from '../lib/schematic/symbols';

  /** Pinout of a part type (right click in the components panel): the part as it sits on the board and its
   *  schematic symbol, each pin numbered, and a list of what every pin does. `top`: preferred top edge, `right`: distance of the right edge from the window's right (px). */
  let { type: first, top, right, close, remove, add }: { type: string; top: number; right: number; close: () => void; remove?: (type: string) => void; /** puts the chosen model in the chosen case on the board */ add?: (type: string, params: Params, fp?: string) => void } = $props();

  /** The model chosen (one of the family of the entry) and its case; the entry's own first. */
  const choices = $derived(choicesFor(first, (t) => PART[t])), start = $derived(choices.find((c) => c.type === first && c.model === (PART[first].defaults.model ?? '')) ?? choices[0]);
  let taken = $state<Choice | null>(null), fp = $state('');
  const choice = $derived(taken ?? start), type = $derived(choice.type), groups = $derived([...new Set(choices.map((c) => c.group))].map((g) => ({ g, list: choices.filter((c) => c.group === g) })));
  const feet = $derived(offBoard(type) ? [] : footprintsOf(type));
  $effect(() => { fp = feet.length ? smdOf(type, { ...PART[type].defaults, ...(choice.model && { model: choice.model }) }) ?? '' : ''; });
  const place = () => { add!(type, choice.model ? { model: choice.model } : {}, feet.length ? fp : undefined); close(); };

  const def = $derived(PART[type]);
  const sym = $derived(symbolOf(type));
  let art = $state<SVGGElement>();
  let win = $state<HTMLElement>();
  /** The board drawing's extent, measured once it is drawn. */
  let artBox = $state('-1 -4 6 6');
  $effect(() => {
    void type;
    if (!art) return;
    const b = art.getBBox();
    const m = 0.6;
    artBox = `${b.x - m} ${b.y - m} ${b.width + 2 * m} ${b.height + 2 * m}`;
  });
  const symBox = $derived.by(() => {
    const xs = [sym.body[0], sym.body[2], ...Object.values(sym.pins).map((p) => p[0])];
    const ys = [sym.body[1], sym.body[3], ...Object.values(sym.pins).map((p) => p[1])];
    const m = 0.7;
    const [x0, y0] = [Math.min(...xs) - m, Math.min(...ys) - m];
    return `${x0} ${y0} ${Math.max(...xs) + m - x0} ${Math.max(...ys) + m - y0}`;
  });
  const drawing = $derived.by(() => {
    try {
      return def.art['2d'](def.defaults, { i: [], v: {}, failed: false });
    } catch {
      return '';
    }
  });
  /** Pin numbers as shown on the drawings and in the list. */
  const pins = $derived(def.pins.map((p, k) => ({ ...p, n: k + 1 })));
  // Kept inside the window; Esc or a click elsewhere closes it.
  let y = $state(0);
  $effect(() => {
    const h = win?.offsetHeight ?? 0;
    y = Math.max(8, Math.min(top, innerHeight - h - 8));
  });
  $effect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close();
    const down = (e: PointerEvent) => win && !win.contains(e.target as Node) && close();
    addEventListener('keydown', key);
    addEventListener('pointerdown', down, true);
    return () => (removeEventListener('keydown', key), removeEventListener('pointerdown', down, true));
  });
  const r = 0.34;
</script>

<div class="pinout" bind:this={win} use:floating style:top="{y}px" style:right="{right}px" role="dialog" aria-label={tr`Pinout of ${nameOf(def)}`}>
  <header>
    <h2>{familyOf(first) ? tr(familyOf(first)!.name) : nameOf(def)}{#if familyOf(first) || choices.length > 1}{' '}<small>{tr(choice.name)}</small>{/if}</h2>
    <button aria-label={tr('Close')} onclick={close}>✕</button>
  </header>
  {#if add}
    <div class="choose">
      {#if choices.length > 1}
        <label>{tr('Model')}
          <select size={Math.min(8, choices.length + (groups.length > 1 ? groups.length : 0))} data-variant value={`${choice.type}|${choice.model}`} onchange={(e) => (taken = choices.find((c) => `${c.type}|${c.model}` === e.currentTarget.value) ?? null)} ondblclick={place}>
            {#each groups as { g, list }}
              {#if groups.length > 1}<optgroup label={tr(g)}>{#each list as c}<option value={`${c.type}|${c.model}`}>{tr(c.name)}</option>{/each}</optgroup>{:else}{#each list as c}<option value={`${c.type}|${c.model}`}>{tr(c.name)}</option>{/each}{/if}
            {/each}
          </select>
        </label>
      {/if}
      {#if feet.length}
        <label>{tr('Case')}<select bind:value={fp} data-variant-foot>{#each feet as f}<option value={f.id}>{f.smd ? f.name : tr('Through hole')}</option>{/each}</select></label>
      {/if}
      <button class="put" data-variant-add onclick={place}>{tr('Place this one')}</button>
    </div>
  {/if}
  <div class="pictures">
    <figure>
      <svg viewBox={artBox} class="art" aria-hidden="true">
        <g bind:this={art}>{@html drawing}</g>
        {#each pins as p}
          <g class="mark"><circle cx={p.x} cy={p.y} {r} /><text x={p.x} y={p.y + 0.13}>{p.n}</text></g>
        {/each}
      </svg>
      <figcaption>{tr('On the board')}</figcaption>
    </figure>
    <figure>
      <svg viewBox={symBox} class="sym" aria-hidden="true">
        <g class="lines">{@html sym.svg(def.defaults)}</g>
        {#each pins.filter((p) => sym.pins[p.id]) as p}
          {@const [x, yy, dx, dy] = sym.pins[p.id]}
          <g class="mark"><circle cx={x + dx * 0.1} cy={yy + dy * 0.1} {r} /><text x={x + dx * 0.1} y={yy + dy * 0.1 + 0.13}>{p.n}</text></g>
        {/each}
      </svg>
      <figcaption>{tr('Schematic')}</figcaption>
    </figure>
  </div>
  <ol>
    {#each pins as p}
      <li><span class="n">{p.n}</span><span><b>{pinText(def, p.name)}</b>{#if p.does}<br /><small>{pinText(def, p.does)}</small>{/if}</span></li>
    {/each}
  </ol>
  {#if def.imported}
    <!-- An imported part: what it is, what its model leaves out, and taking it out of the panel. -->
    <div class="imported">
      {#if def.detail}<p>{def.detail(def.defaults)}</p>{/if}
      {#if def.imported.notes.length}<details><summary>{tr`Not simulated (${def.imported.notes.length})`}</summary><ul>{#each def.imported.notes as n}<li>{tr(n)}</li>{/each}</ul></details>{/if}
      {#if remove}<button class="remove" onclick={() => remove(first)}>{tr('Remove part type')}</button>{/if}
    </div>
  {/if}
</div>

<style>
  .pinout { position: fixed; z-index: 20; width: 22rem; max-height: calc(100vh - 16px); overflow-y: auto; background: var(--surface); border: 1px solid var(--control-line); border-radius: 8px; box-shadow: 0 8px 30px var(--shadow); padding: 0 0.8rem 0.6rem; font-size: 0.82rem; }
  header { display: flex; justify-content: space-between; align-items: center; position: sticky; top: 0; background: var(--surface); }
  h2 { font-size: 0.95rem; margin: 0.6rem 0 0.4rem; }
  h2 small { font-weight: normal; color: var(--muted); }
  header button { border: none; background: none; }
  .choose { display: grid; gap: 0.4rem; margin-bottom: 0.6rem; }
  .choose label { display: grid; gap: 0.15rem; color: var(--muted); }
  .choose select { width: 100%; }
  .choose select[size] { padding: 0.2rem; }
  .put { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  .pictures { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; }
  figure { margin: 0; background: var(--stage); border: 1px solid var(--line); border-radius: 6px; padding: 0.3rem; }
  figcaption { font-size: 0.72rem; color: var(--muted); text-align: center; }
  svg { width: 100%; height: 8rem; display: block; }
  .sym .lines { fill: none; stroke: var(--fg); stroke-width: 0.1; stroke-linecap: round; stroke-linejoin: round; }
  .sym .lines :global(.fill) { fill: var(--fg); }
  .sym .lines :global(text) { fill: var(--fg); stroke: none; font-size: 0.8px; }
  .mark circle { fill: #f2c200; stroke: #000; stroke-width: 0.05; opacity: 0.92; }
  .mark text { font-size: 0.4px; font-weight: 700; text-anchor: middle; fill: #000; }
  ol { list-style: none; padding: 0; margin: 0.5rem 0 0; display: grid; gap: 0.3rem; }
  li { display: flex; gap: 0.45rem; align-items: baseline; line-height: 1.25; }
  .n { flex: none; width: 1.2rem; height: 1.2rem; border-radius: 50%; background: #f2c200; color: #000; font-size: 0.7rem; font-weight: 700; display: inline-grid; place-items: center; }
  li small { color: var(--muted); }
  .imported { margin-top: 0.6rem; border-top: 1px solid var(--line); padding-top: 0.4rem; color: var(--muted); }
  .imported p { margin: 0 0 0.4rem; }
  .imported ul { padding-left: 1rem; margin: 0.2rem 0; font-size: 0.75rem; }
  .remove { margin-top: 0.3rem; }
</style>
