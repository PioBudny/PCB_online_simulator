<script lang="ts">
  import { tr } from '../lib/i18n';
  import { nameOf, pinText } from '../lib/parts/names';
  import type { Circuit, PartInst } from '../lib/circuit';
  import { caseName, fits, footprintOf, footprintsOf, offBoard } from '../lib/pcb/footprints';
  import type { BoardTool } from '../lib/pcb/tool.svelte';
  import GroupPane from './GroupPane.svelte';
  import BoardProps from './BoardProps.svelte';
  import { schNets } from '../lib/schematic/netlist';
  import { labelOf, partTarget } from '../lib/scopes';
  import { si } from '../lib/parts/format';
  import { PART, PARTS, VARIANTS } from '../lib/parts';
  import { FIDELITY, modelOf, pkgOf, spiceElements } from '../lib/parts/models';
  import { collides, nearestFree } from '../lib/place';
  import { choicesFor, familyOf, type Choice } from '../lib/parts/families';
  import type { Param } from '../lib/parts/types';
  import { simulated } from '../lib/partfile';
  import { pinoutNote } from '../lib/pcb/variants';
  import { viewOf, type Result } from '../lib/simulate';
  import { partCurrent, readout } from '../lib/editor';
  import { mm, snap as grid, toMm } from '../lib/pcb/types';
  import { shown, typed, unitName } from '../lib/units.svelte';
  import { formatSI, parseSI, snap, type Series } from '../lib/units';
  import { WIRE_COLORS } from '../lib/share';
  import { floating } from '../lib/windows';

  type Props = {
    circuit: Circuit;
    result: Result;
    id: string;
    /** Screen position of the mouse that opened the window. */
    x: number;
    y: number;
    /** Series of preferred values that typed resistances and capacitances snap to. */
    series: Series;
    /** The Advanced section is open (kept in the settings). */
    advanced: boolean;
    snapshot: () => void;
    close: () => void;
    /** Number of scope panes, and showing a part (`p:id`), wire (`w:id`), track (`t:id`) or net (`n:part.pin`) in one. */
    scopes?: number;
    viewInScope?: (target: string, pane?: number) => void;
    /** A pinned window stays open (clicks elsewhere do not close it); `pin` pins this one where it is. */
    pinned?: boolean;
    pin?: (x: number, y: number) => void;
    /** Opens the Program window of a microcontroller board. */
    openProgram?: (id: string) => void;
    /** The drawing tools of the board; none on the schematic. */
    tool?: BoardTool;
    /** Opens the window of footprints, or the editor of an imported part (at one of its tabs). */
    onfoot?: (id: string) => void;
    onpart?: (id: string, tab: 'symbol' | 'foot' | 'model') => void;
    /** Turns a part with two legs round in place. */
    onswap?: (id: string) => void;
    tell?: (text: string, bad?: boolean) => void;
    /** Gives the part another name; what is wrong, if it cannot have it. */
    rename?: (id: string, to: string) => string | undefined;
    /** Everything selected (window `group`), and selecting something else. */
    ids?: string[];
    choose?: (ids: string[]) => void;
  };
  let { circuit, result, id, x, y, series, advanced = $bindable(), snapshot, close, scopes = 0, viewInScope, pinned = false, pin, openProgram, tool, onfoot, onpart, onswap, tell, rename, ids = [], choose: take }: Props = $props();

  const inst = $derived(circuit.parts.find((p) => p.id === id));
  /** The window of the board, a track, a via or a copper area (BoardProps). */
  const own = $derived(!!tool && !!circuit.pcb && (id === 'board' || id === 'classes' || id === 'rules' || id === 'lengths' || id === 'emc' || id === 'tear' || /^[tzrscp]:/.test(id)));
  const wire = $derived(circuit.wires.find((w) => w.id === id));
  const def = $derived(inst && PART[inst.type]);
  /** The real part (or the generic one) this part is, and the settings it has: a generic part's own settings are
   *  shown only for the generic model. */
  const model = $derived(def && inst ? modelOf(def, inst.p) : undefined);
  const params = $derived(Object.entries(def?.params ?? {}).filter(([, spec]) => !spec.hidden && (!spec.generic || model?.id === 'generic')));
  /** What the simulation leaves out of this model: its list, and what the SPICE translation skipped. */
  const leftOut = $derived(model ? [...(model.omits ?? []), ...(model.spice ? spiceElements(model.spice).notes : [])] : []);
  /** Real parts of the same kind with the legs in another order (another part type): found by searching. */
  const family = $derived(inst ? familyOf(inst.type) : undefined);
  /** The Model list of a family member: every model of every chip of the family (another chip: another package,
   *  pinout or number of pins). Values: the model id for this type's own models, "type|model" for another type's. */
  const choices = $derived(inst && family ? choicesFor(inst.type, (t) => PART[t]) : []);
  const choiceGroups = $derived([...new Set(choices.map((c) => c.group))].map((g) => ({ g, list: choices.filter((c) => c.group === g) })));
  const choiceValue = (c: Choice) => (c.type === inst?.type ? c.model : `${c.type}|${c.model}`);
  const others = $derived(def && !family ? [...PARTS, ...VARIANTS].filter((d) => d !== def && d.models && d.symbol === def.symbol).flatMap((d) => d.models!.filter((m) => m.id !== 'generic').map((m) => m.name)) : []);
  /** Picks a model of the list: of this type, or another chip of the family (the part becomes that chip where it is;
   *  cables stay on their pins). */
  function choose(value: string) {
    if (!inst) return;
    const [type, m] = value.includes('|') ? value.split('|') : [inst.type, value];
    if (type === inst.type) return setModel(m);
    const to = PART[type];
    if (!to) return;
    const p = { ...to.defaults, ...(m && { model: m }) };
    told({ ...inst, type, p, fp: inst.fp && fits(type, inst.fp) ? inst.fp : undefined });
    if (tool) {
      // A larger chip (more pins) may not fit where the smaller one was: the nearest free spot.
      const next = { ...inst, type, p, fp: inst.fp && fits(type, inst.fp) ? inst.fp : undefined };
      return void tool.change(inst.id, collides(circuit, next) ? (nearestFree(circuit, next, 6) ?? next) : next, true);
    }
    snapshot();
    inst.type = type;
    inst.p = p;
  }
  /** Says what became of the pins, when it is not the same. */
  function told(next: PartInst) {
    const was = $state.snapshot(inst) as PartInst, used = (pin: string) => { const r = `${was.id}.${pin}`; return !!circuit.pcb?.nets.some((n) => n.pins.includes(r)) || circuit.wires.some((w) => w.a.on === r || w.b.on === r); }, note = pinoutNote(was, next, used);
    if (note) tell?.(note, true);
  }
  function mount(fp: string | undefined) {
    told({ ...($state.snapshot(inst) as PartInst), fp });
    if (!tool!.change(inst!.id, { fp })) tool!.change(inst!.id, { fp, ...nearestFree(circuit, { ...inst!, fp }, 6), id: inst!.id }, true);
  }
  function setModel(id: string) {
    if (!inst || inst.p.model === id) return;
    snapshot();
    inst.p.model = id;
  }
  /** Field with a typed value that cannot be used, and why. */
  let invalid = $state<Record<string, string>>({});
  /** The window: dragged by its title, joined with others into tabs (see windows.ts). */
  let win: HTMLElement;
  const move = $derived({ key: `part:${id}`, at: { x, y }, onjoin: () => pinned || pin?.(win.offsetLeft - 8, win.offsetTop - 8) });

  // What is typed goes into the part's value (R1: 330) and not to the page, where digits and letters are shortcuts.
  $effect(() => {
    void id;
    if (pinned || !matchMedia('(hover: hover)').matches) return;
    const field = win.querySelector<HTMLInputElement>('.params input.value');
    field?.focus({ preventScroll: true }), field?.select();
  });

  type NumParam = Extract<Param, { range: unknown }>;

  /** Takes a typed number: within the range, snapped to the chosen E series for parts that come in one. */
  function setNumber(k: string, spec: NumParam, field: HTMLInputElement) {
    if (!inst) return;
    const unit = spec.unit ?? '';
    const scale = whole(spec);
    const [min, max] = [spec.range[0] * scale, spec.range[1] * scale];
    const typed = parseSI(field.value, unit);
    if (typed === null || typed < min || typed > max) {
      invalid[k] = tr`Type a value from ${formatSI(min, unit)} to ${formatSI(max, unit)}, e.g. ${formatSI(spec.common?.[0] ?? max, unit).replace(' ', '')}`;
      return;
    }
    delete invalid[k];
    const v = spec.series ? Math.min(max, Math.max(min, snap(typed, series))) : typed;
    if (v / scale !== inst.p[k]) (snapshot(), (inst.p[k] = v / scale));
    field.value = formatSI(v, unit);
  }
  /** What a value of 1 means: the parameter a fraction is of (`of`), otherwise 1. */
  const whole = (spec: NumParam) => (spec.of ? +inst!.p[spec.of] : 1);

  /** A range of positive values over two decades or more (frequency, resistance, capacitance) gets a log slider. */
  const isLog = ({ range: [min, max] }: NumParam) => min > 0 && max / min >= 100;
  const sliderStep = (spec: NumParam) => {
    const [min, max, step] = spec.range;
    return isLog(spec) ? Math.log10(max / min) / 400 : step || (max - min) / 400;
  };
  /** A slider position as a value: a round number (or one of the chosen E series), within the range. */
  function slide(k: string, spec: NumParam, pos: number) {
    const [min, max, step] = spec.range;
    let v = isLog(spec) ? 10 ** pos : pos;
    v = spec.series && series !== 'any' ? snap(v, series) : step && !isLog(spec) ? Math.round(v / step) * step : +v.toPrecision(2);
    inst!.p[k] = +Math.min(max, Math.max(min, v)).toPrecision(12);
    delete invalid[k];
  }

  /** A net (`n:part.pin`), with its voltage. */
  const net = $derived.by(() => {
    if (!id.startsWith('n:')) return null;
    const ref = id.slice(2), v = result.pinV[ref];
    const node = circuit.sch ? schNets($state.snapshot(circuit) as Circuit, $state.snapshot(circuit.sch)).get(ref) : undefined;
    return { name: labelOf(circuit, id), v: v === undefined ? si(0, 'V') : node ? readout(result, `v:${node}`, v, 'V') : si(v, 'V') };
  });
  const feet = $derived(inst && !offBoard(inst.type) ? footprintsOf(inst.type) : []);
  /** A part's pins that a scope trace can follow on their own (legs and terminals): chips, transistors… */
  const pinPick = $derived(def && !def.scope ? def.pins : []);
  /** What View in scope shows for this window. */
  const target = $derived(inst ? partTarget(circuit, inst.id) : wire ? `w:${wire.id}` : net || id.startsWith('t:') ? id : null);

  const across = (a: string, b: string) => {
    const k = `d:${inst!.id}`;
    const now = (result.pinV[`${inst!.id}.${a}`] ?? 0) - (result.pinV[`${inst!.id}.${b}`] ?? 0);
    return readout(result, k, Math.abs(now), 'V');
  };
  /** Puts the part where typed, if there is room. */
  const place = (to: Partial<PartInst>) => { tool!.place(inst!.id, to); };
</script>

{#snippet pinList(d: NonNullable<typeof def>)}
  <ul>
    {#each d.pins as p}<li>{pinText(d, p.name)}</li>{/each}
  </ul>
{/snippet}

{#snippet param(k: string, spec: Param)}
  {#if 'options' in spec}
    <label class="field">
      {tr(spec.label)}
      <select value={inst!.p[k]} onchange={(e) => { snapshot(); inst!.p[k] = spec.options[e.currentTarget.selectedIndex][0]; }}>
        {#each spec.options as [v, text]}<option value={v}>{tr(text)}</option>{/each}
      </select>
    </label>
  {:else}
    <label class="field number">
      {tr(spec.label)}
      <span class="row">
        {#if spec.unit}
          <input type="text" class="value" value={formatSI(+inst!.p[k] * whole(spec), spec.unit)} aria-invalid={!!invalid[k]} spellcheck="false" autocomplete="off"
            onchange={(e) => setNumber(k, spec, e.currentTarget)} oninput={() => delete invalid[k]} />
        {/if}
        <input type="range" min={isLog(spec) ? Math.log10(spec.range[0]) : spec.range[0]} max={isLog(spec) ? Math.log10(spec.range[1]) : spec.range[1]}
          step={sliderStep(spec)} value={isLog(spec) ? Math.log10(+inst!.p[k]) : inst!.p[k]} aria-label={tr(spec.label)}
          onfocus={snapshot} oninput={(e) => slide(k, spec, +e.currentTarget.value)} />
        {#if !spec.unit}<span class="num">{spec.range[1] > 1 ? +inst!.p[k] : `${Math.round(+inst!.p[k] * 100)}%`}</span>{/if}
      </span>
      {#if invalid[k]}<span class="error">{invalid[k]}</span>{/if}
    </label>
  {/if}
{/snippet}

{#snippet scope()}
  {#if viewInScope && target && !def?.scope}
    <div class="scope">
      <button onclick={() => viewInScope(target)} title={tr('Plot its voltage and current over time in a new scope pane at the bottom')}>{tr('View in scope')}</button>
      {#if scopes}
        <select aria-label={tr('Add to scope')} value="" onchange={(e) => viewInScope(target, +e.currentTarget.value)}>
          <option value="" disabled>{tr('Add to scope…')}</option>
          {#each Array.from({ length: scopes }, (_, k) => k) as k}<option value={k}>{tr`Scope ${k + 1}`}</option>{/each}
        </select>
      {/if}
    </div>
  {/if}
  {#if viewInScope && inst && pinPick.length > 2}
    <div class="scope">
      <select class="wide-select" aria-label={tr('Scope a pin')} value="" onchange={(e) => viewInScope(`n:${inst.id}.${e.currentTarget.value}`)}>
        <option value="" disabled>{tr('Scope one pin…')}</option>
        {#each pinPick as p}<option value={p.id}>{pinText(def!, p.name)}</option>{/each}
      </select>
    </div>
  {/if}
{/snippet}

<svelte:window onkeydown={(e) => e.key === 'Escape' && !pinned && win?.contains(e.target as Node) && e.target instanceof HTMLInputElement && close()} onpointerdown={(e) => !pinned && !(e.target as Element).closest?.('.floating') && close()} />

{#snippet title(text: string, small?: string)}
  <!-- The title bar moves the window; the pin keeps it open, × closes it. -->
  <header>
    <h2>{text} {#if small}<small>{small}</small>{/if}</h2>
    <button class="icon" class:on={pinned} aria-pressed={pinned} title={pinned ? tr('Pinned: stays open · click to unpin') : tr('Pin: keep this window open')}
      onclick={() => (pinned ? close() : pin?.(win.offsetLeft - 8, win.offsetTop - 8))}>📌</button>
    <button class="icon" data-min title={tr('Minimize')} aria-label={tr('Minimize')}>−</button>
    <button class="icon" title={tr('Close')} aria-label={tr('Close')} onclick={close}>×</button>
  </header>
{/snippet}

<section class="inspector" class:wide={def?.panel || (own && ['rules', 'classes', 'lengths'].includes(id))} class:pinned aria-label={tr('Properties')} bind:this={win} use:floating={move}
>
  {#if inst && def}
    {@render title(nameOf(def), inst.id)}
    {#if rename}
      <label class="named">{tr('Name')} <input value={inst.id} data-name spellcheck="false" autocomplete="off" maxlength="16" title={tr('The designator: also on the other of the two, board or schematic')}
        onchange={(e) => { const no = rename(inst!.id, e.currentTarget.value.trim()); if (no) (e.currentTarget.value = inst!.id), tell?.(no, true); }} /></label>
    {/if}
    {#if def.panel}
      <svg class="panel" viewBox="0 0 100 70" role="img" aria-label={tr`${nameOf(def)} display`}>{@html def.panel(inst.p, viewOf(result, inst))}</svg>
    {/if}
    {#if family}
      <div class="model">
        <label class="field">
          {tr('Model')}
          <select value={choiceValue(choices.find((c) => c.type === inst.type && (c.model === (model?.id ?? '') || !c.model)) ?? choices[0])} onchange={(e) => choose(e.currentTarget.value)}>
            {#each choiceGroups as { g, list }}
              <optgroup label={tr(g)}>{#each list as c}<option value={choiceValue(c)}>{tr(c.name)}</option>{/each}</optgroup>
            {/each}
          </select>
        </label>
        {#if inst.fp}<!-- its case is chosen below -->{:else if model && (def.packages || model.pkg)}
          <label class="field">
            {tr('Package')}
            {#if model.pkg || !def.packages}
              <output title={tr('A real part comes in its own package')}>{pkgOf(def, inst.p)}</output>
            {:else}
              <select value={pkgOf(def, inst.p)} onchange={(e) => { snapshot(); inst!.p.pkg = e.currentTarget.value; }}>
                {#each def.packages as pk}<option value={pk}>{pk}</option>{/each}
              </select>
            {/if}
          </label>
        {:else}
          <label class="field">{tr('Package')} <output title={tr('The package of this chip')}>{`DIP-${def.pins.length}`}</output></label>
        {/if}
        {#if model}
          <p class="about">
            <span class="badge {model.fidelity}" title={tr(FIDELITY[model.fidelity].tip)}>{tr(FIDELITY[model.fidelity].label)}</span>
            {tr(model.about)}{#if model.values}<br /><span class="values">{tr(model.values)}</span>{/if}
          </p>
          {#if leftOut.length}
            <details class="omits"><summary>{tr`Not simulated (${leftOut.length})`}</summary><ul>{#each leftOut as o}<li>{tr(o)}</li>{/each}</ul></details>
          {/if}
        {:else}
          <p class="about">{nameOf(def)}</p>
        {/if}
      </div>
    {:else if def.models && model}
      <div class="model">
        <label class="field">
          {tr('Model')}
          <select value={model.id} onchange={(e) => setModel(e.currentTarget.value)}>
            {#each def.models as m}<option value={m.id}>{tr(m.name)}</option>{/each}
          </select>
        </label>
        {#if !inst.fp && (def.packages || model.pkg)}
          <label class="field">
            {tr('Package')}
            {#if model.pkg || !def.packages}
              <output title={tr('A real part comes in its own package')}>{pkgOf(def, inst.p)}</output>
            {:else}
              <select value={pkgOf(def, inst.p)} onchange={(e) => { snapshot(); inst!.p.pkg = e.currentTarget.value; }}>
                {#each def.packages as pk}<option value={pk}>{pk}</option>{/each}
              </select>
            {/if}
          </label>
        {/if}
        <p class="about">
          <span class="badge {model.fidelity}" title={tr(FIDELITY[model.fidelity].tip)}>{tr(FIDELITY[model.fidelity].label)}</span>
          {tr(model.about)}{#if model.values}<br /><span class="values">{tr(model.values)}</span>{/if}
        </p>
        {#if leftOut.length}
          <details class="omits"><summary>{tr`Not simulated (${leftOut.length})`}</summary><ul>{#each leftOut as o}<li>{tr(o)}</li>{/each}</ul></details>
        {/if}
        {#if others.length}<p class="others">{tr`Same kind, legs in another order: ${others.join(', ')} (search the components).`}</p>{/if}
      </div>
    {/if}
    {#if def.imported}
      <div class="model">
        <p class="about">
          <span class="badge vendor" title={tr(FIDELITY.vendor.tip)}>{'spice' in ((def.imported.file as { model?: object })?.model ?? {}) ? tr(FIDELITY.vendor.label) : simulated(def) ? tr('approximate') : tr('no simulation')}</span>
          {(def.imported.file as { description?: string }).description ?? tr('imported part')}
        </p>
        {#if (def.imported.file as { source?: string }).source}<p class="about">{(def.imported.file as { source?: string }).source}</p>{/if}
        {#if onpart && (def.imported.file as { pads?: unknown }).pads}
          <p class="about"><button class="more" data-part-model onclick={() => onpart(inst.id, 'model')}><span aria-hidden="true">›</span> {simulated(def) ? tr('Simulation model…') : tr('Give it a simulation model…')}</button>
          <button class="more" data-part-edit onclick={() => onpart(inst.id, 'symbol')}><span aria-hidden="true">›</span> {tr('Change its symbol and pads…')}</button></p>
        {/if}
        {#if def.imported.notes.length}
          <details class="omits"><summary>{tr`Not simulated (${def.imported.notes.length})`}</summary><ul>{#each def.imported.notes as o}<li>{tr(o)}</li>{/each}</ul></details>
        {/if}
      </div>
    {/if}
    <div class="params">
      {#each params.filter(([, spec]) => !spec.advanced) as [k, spec]}{@render param(k, spec)}{/each}
    </div>
    {#if def.program && openProgram}
      <button class="program" onclick={() => (openProgram(inst.id), close())} title={tr('Edit or load its program and open the serial monitor')}>{tr('Program…')}</button>
    {:else if def.detail}<p class="detail">{def.detail(inst.p)}</p>{/if}
    {#if params.some(([, spec]) => spec.advanced)}
      <button class="more" aria-expanded={advanced} onclick={() => (advanced = !advanced)}><span aria-hidden="true">›</span> {tr('Advanced')}</button>
      {#if advanced}
        <div class="params">
          {#each params.filter(([, spec]) => spec.advanced) as [k, spec]}{@render param(k, spec)}{/each}
        </div>
      {/if}
    {/if}
    {#if tool && feet.length}
      <div class="params" style:grid-template-columns="1.45fr 1fr">
        <label class="field">{tr('Case')}
          <select value={footprintOf(inst).id} data-footprint onchange={(e) => { const v = e.currentTarget.value; if (v === '…') { e.currentTarget.value = footprintOf(inst!).id; onfoot?.(inst!.id); } else mount(v || undefined); }}>
            {#each feet as f}<option value={f.id}>{tr(caseName(f))}</option>{/each}
            {#if inst.fp?.startsWith('own-')}<option value={inst.fp}>{footprintOf(inst).name}</option>{/if}
            {#if onfoot}<option value="…">{tr('Another footprint…')}</option>{/if}
          </select>
        </label>
        <label class="field">{tr('Side')}
          <select value={inst.side ?? 'f'} onchange={(e) => { if ((inst!.side ?? 'f') !== e.currentTarget.value) tool!.flip(inst!.id); e.currentTarget.value = inst!.side ?? 'f'; }}>
            <option value="f">{tr('Top')}</option><option value="b">{tr('Bottom')}</option>
          </select>
        </label>
      </div>
      <div class="params" style:grid-template-columns="1fr 1fr 1fr">
        {#each ['x', 'y'] as const as a}
          <label class="field" title={tr('Counted from the origin: the top left corner of the board, or where you put it')}>{a.toUpperCase()} ({unitName()})
            <input type="text" inputmode="decimal" data-part-at={a} value={shown(toMm(inst[a] - tool.origin[a]))} spellcheck="false" autocomplete="off" onchange={(e) => {
              const v = typed(e.currentTarget.value);
              if (Math.abs(v) < 2000) place({ [a]: grid(mm(v) + tool!.origin[a]) });
              e.currentTarget.value = String(shown(toMm(inst![a] - tool!.origin[a])));
            }} />
          </label>
        {/each}
        <label class="field">{tr('Turned')}
          <select value={inst.rot} data-part-turn onchange={(e) => { place({ rot: +e.currentTarget.value as 0 }); e.currentTarget.value = String(inst!.rot); }}>
            {#each [0, 1, 2, 3] as r}<option value={r}>{r * 90}°</option>{/each}
          </select>
        </label>
      </div>
      <button class="more" data-edit-pads onclick={() => tool!.openWindow(`p:${inst!.id}.0`, { x, y })}><span aria-hidden="true">›</span> {inst.pads ? tr('Pads (changed)…') : tr('Pads…')}</button>
    {/if}
    {#if !tool && feet.some((f) => f.id)}
      <div class="params" style:grid-template-columns="1fr">
        <label class="field">{tr('Case')}
          <select value={inst.fp ?? '-'} data-sch-case title={tr('The case it gets when the schematic is carried over to the board')} onchange={(e) => { const v = e.currentTarget.value; if (v === '…') { e.currentTarget.value = inst!.fp ?? '-'; return onfoot?.(inst!.id); } snapshot(); if (v === '-') delete inst!.fp; else inst!.fp = v; }}>
            <option value="-">{tr('as on the board')}</option>
            {#each feet.filter((f) => f.id) as f}<option value={f.id}>{tr(caseName(f))}</option>{/each}
            {#if inst.fp && !feet.some((f) => f.id === inst!.fp)}<option value={inst.fp}>{footprintOf(inst).name}</option>{/if}
            {#if onfoot}<option value="…">{tr('Another footprint…')}</option>{/if}
          </select>
        </label>
      </div>
    {/if}
    {#if onswap && def.pins.length === 2}<button class="more" data-swap-legs title={tr('The part turns round where it stands, so each leg meets what the other one met')} onclick={() => onswap(inst!.id)}><span aria-hidden="true">⇄</span> {tr('Swap its legs')}</button>{/if}
    <p class="readout">
      {#if def.pins.length === 2}
        <span>{tr('Voltage across')}</span><b>{across(def.pins[0].id, def.pins[1].id)}</b>
        <span>{tr('Current through')}</span><b>{partCurrent(result, inst.id)}</b>
      {:else}
        <span>{tr('Current')}</span><b>{partCurrent(result, inst.id)}</b>
      {/if}
    </p>
    <!-- The long lists of chips and boards fold away: they would push the rest of the window off the screen. -->
    {#if def.pins.length > 8}
      <details class="pins"><summary>{tr('Pins')} ({def.pins.length})</summary>{@render pinList(def)}</details>
    {:else}
      {@render pinList(def)}
    {/if}
    {@render scope()}
  {:else if wire}
    {@render title(tr('Wire'))}
    <p>{wire.a.on} → {wire.b.on}</p>
    <p class="readout"><span>{tr('Current')}</span><b>{readout(result, `i:w:${wire.id}`, Math.abs(result.wireI[wire.id] ?? 0), 'A')}</b></p>
    <div class="colors" role="radiogroup" aria-label={tr('Wire color')}>
      {#each WIRE_COLORS as c}
        <button role="radio" aria-checked={wire.color === c} aria-label={tr(c)} title={tr(c)} style:background={c}
          onclick={() => wire.color !== c && (snapshot(), (wire.color = c))}></button>
      {/each}
    </div>
    {@render scope()}
  {:else if id === 'group'}
    {@render title(tr`${ids.length} selected`)}
    <GroupPane {circuit} {ids} choose={(l) => take?.(l)} {tool} {series} {snapshot} />
  {:else if own}
    <BoardProps {circuit} {result} {id} tool={tool!} {snapshot} {title} {close} />
    {#if id.startsWith('t:')}{@render scope()}{/if}
  {:else if net}
    {@render title(net.name)}
    <p class="readout"><span>{tr('Voltage')}</span><b>{net.v}</b></p>
    {#if tool}<BoardProps {circuit} {result} {id} {tool} {snapshot} {title} {close} />{/if}
    {@render scope()}
  {/if}
</section>

<style>
  .inspector { box-sizing: border-box; position: fixed; z-index: 15; width: 15rem; background: var(--surface); border: 1px solid var(--control-line); border-radius: 8px; box-shadow: 0 6px 20px var(--shadow); padding: 0.5rem 0.7rem; font-size: 0.9rem; }
  .wide { width: 22rem; }
  /* The table of classes and layers. */
  .inspector:has(:global([data-layer-rules])) { width: min(50rem, 94vw); }
  .panel { display: block; width: 100%; margin-bottom: 0.5rem; border-radius: 4px; }
  header { display: flex; align-items: center; gap: 0.25rem; margin: -0.5rem -0.7rem 0.5rem; padding: 0.35rem 0.4rem 0.3rem 0.7rem; border-bottom: 1px solid var(--line); }
  h2 { flex: 1; font-size: 0.95rem; margin: 0; }
  .icon { padding: 0 0.3rem; border: none; background: none; font-size: 0.85rem; line-height: 1.3; color: var(--muted); filter: grayscale(1); opacity: 0.6; }
  .icon:hover, .icon.on { opacity: 1; filter: none; }
  .named { display: flex; align-items: center; gap: 0.4rem; margin-bottom: 0.4rem; font-size: 0.8rem; color: var(--muted); }
  .named input { width: 6rem; padding: 0.1rem 0.3rem; font-size: 0.85rem; color: var(--fg); }
  .pinned { border-color: var(--accent); }
  small { color: var(--faint); font-weight: normal; }
  .detail { margin: 0 0 0.4rem; font-size: 0.85rem; font-variant-numeric: tabular-nums; }
  .num { font-size: 0.8rem; color: var(--muted); min-width: 2.2rem; text-align: right; }
  .model { display: grid; grid-template-columns: 1fr 1fr; gap: 0.35rem 0.5rem; margin-bottom: 0.4rem; padding-bottom: 0.4rem; border-bottom: 1px solid var(--line); }
  .model > :not(.field) { grid-column: 1 / -1; }
  .about { margin: 0; font-size: 0.8rem; }
  .values { color: var(--muted); font-variant-numeric: tabular-nums; }
  .badge { display: inline-block; margin-right: 0.3rem; padding: 0 0.35rem; border-radius: 3px; font-size: 0.7rem; font-weight: 600; background: var(--hover); color: var(--fg); cursor: help; }
  .badge.ideal { background: #8884; }
  .badge.datasheet { background: #2a7de14a; }
  .badge.vendor { background: #2ea0434a; }
  .badge.macro { background: #d08a1a4a; }
  .omits { font-size: 0.78rem; color: var(--muted); }
  .omits summary { cursor: pointer; }
  .omits ul { margin: 0.2rem 0 0; }
  .others { margin: 0; font-size: 0.75rem; color: var(--muted); }
  .params { display: grid; grid-template-columns: 1fr 1fr; gap: 0.35rem 0.5rem; margin-bottom: 0.4rem; }
  .field { display: flex; flex-direction: column; gap: 0.1rem; min-width: 0; font-size: 0.8rem; color: var(--muted); }
  .field select { min-width: 0; padding: 0.15rem 0.3rem; font-size: 0.85rem; color: var(--fg); }
  .field output { padding: 0.15rem 0; font-size: 0.85rem; color: var(--fg); }
  .number { grid-column: 1 / -1; }
  /* A wide window (meter, oscilloscope) has room for two numbers side by side: slider under the field. */
  .wide .number { grid-column: auto; }
  .wide .number .row { flex-wrap: wrap; }
  .wide .number .value { flex: 1; }
  .row { display: flex; align-items: center; gap: 0.4rem; }
  .row input[type='range'] { flex: 1 1 5rem; min-width: 0; margin: 0; }
  .value { width: 5.5rem; padding: 0.1rem 0.3rem; font-size: 0.85rem; color: var(--fg); }
  .value[aria-invalid='true'] { border-color: var(--error); outline-color: var(--error); }
  .error { font-size: 0.75rem; color: var(--error); }
  .more { display: flex; align-items: center; gap: 0.35rem; width: 100%; margin: 0.1rem 0 0.4rem; padding: 0.15rem 0; border: none; border-top: 1px solid var(--line); border-radius: 0; background: none; font-size: 0.8rem; font-weight: 600; color: var(--muted); }
  .more span { display: inline-block; transition: transform 0.15s; }
  .more[aria-expanded='true'] span { transform: rotate(90deg); }
  p { margin: 0.4rem 0; }
  .readout { display: grid; grid-template-columns: auto 1fr; gap: 0.15rem 0.6rem; }
  .readout > b { white-space: nowrap; }
  .readout > span { color: var(--muted); }
  .pins summary { cursor: pointer; font-size: 0.8rem; color: var(--muted); margin-bottom: 0.4rem; }
  .pins ul { columns: 2; }
  ul { margin: 0.25rem 0 0.5rem; padding-left: 1.1rem; font-size: 0.8rem; color: var(--muted); }
  .scope { display: flex; gap: 0.4rem; margin: 0.4rem 0 0.2rem; }
  .scope button { flex: 1; padding: 0.2rem 0.5rem; font-size: 0.85rem; }
  .scope select { min-width: 0; padding: 0.2rem 0.3rem; font-size: 0.85rem; }
  .scope .wide-select { flex: 1; }
  .program { width: 100%; margin: 0 0 0.4rem; padding: 0.25rem 0.5rem; font-weight: 600; }
  .colors { display: flex; flex-wrap: wrap; gap: 0.35rem; margin: 0.4rem 0 0.2rem; }
  .colors button { width: 1.5rem; height: 1.5rem; padding: 0; border: 1px solid #0004; border-radius: 50%; }
  .colors button[aria-checked='true'] { outline: 2px solid #1e64c8; outline-offset: 2px; }
</style>
