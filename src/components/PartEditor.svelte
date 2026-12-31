<script lang="ts">
  // The editor of the user's own parts: the symbol (pins on a grid and drawn shapes), the footprint and the simulation (none, like
  // one of the simulator's parts, or a SPICE model). What comes out is a part file (partfile/format.ts).
  import { tr } from '../lib/i18n';
  import { untrack } from 'svelte';
  import Dialog from './Dialog.svelte';
  import FootView from './FootView.svelte';
  import type { Pt } from '../lib/circuit';
  import type { KiSymbol } from '../lib/boards/kicad-lib';
  import { partFile, plainFootprint } from '../lib/library-part';
  import { bodyOf, boxDrawing, drawingSvg, pinSvg, readDrawing, shapeSvg, type DrawnPin } from '../lib/schematic/draw';
  import type { Mark } from '../lib/schematic/shapes';
  import { symbolOf } from '../lib/schematic/symbols';
  import { canBeLike, type ModelSpec, type PartFile } from '../lib/partfile/format';
  import { buildPart } from '../lib/partfile';
  import { FP_FORMAT, type FpFile } from '../lib/pcb/ownfp';
  import { MM } from '../lib/pcb/types';
  import { PARTS, PART } from '../lib/parts';
  import { nameOf } from '../lib/parts/names';

  type Props = {
    open: boolean; tab: 'symbol' | 'foot' | 'model'; /** the part changed; none: a new one */ file: PartFile | null; where: 'sch' | 'pcb'; replaces: boolean;
    onsave: (f: PartFile) => void;
    /** Opens the footprint editor or the library for this part's footprint. */
    onfoot: (f: FpFile | null) => void; onfind: () => void;
    foot: FpFile | null;
  };
  let { open = $bindable(), tab = $bindable(), file, where, replaces, onsave, onfoot, onfind, foot = $bindable() }: Props = $props();

  let name = $state(''), ref = $state('U'), about = $state(''), shapes = $state<Mark[]>([]), pins = $state<DrawnPin[]>([]), types = $state<Record<string, string>>({}), error = $state('');
  let how = $state<'none' | 'like' | 'spice'>('none'), like = $state('resistor'), likePins = $state<Record<string, string>>({}), spice = $state(''), order = $state(''), kept: ModelSpec | null = null, old: ModelSpec | null = $state(null);
  let tool = $state<'select' | 'pin' | 'line' | 'rect' | 'circle' | 'text'>('select'), chosen = $state<{ pin?: number; shape?: number } | null>(null), draft = $state<Pt[]>([]), hover = $state<Pt>({ x: 0, y: 0 });
  let svg = $state<SVGSVGElement>(), size = $state({ w: 0, h: 0 }), view = $state({ x: 0, y: 0, k: 24 }), was = false, past: string[] = [];
  const DOES: Record<string, string> = { 'supply input': 'power_in', 'supply output': 'power_out', input: 'input', output: 'output', 'input and output': 'bidirectional', 'three-state output': 'tri_state', 'open-collector output': 'open_collector', 'open-emitter output': 'open_emitter', 'not connected': 'no_connect' };
  const KINDS: [string, string][] = [['passive', 'passive'], ['input', 'input'], ['output', 'output'], ['bidirectional', 'input and output'], ['power_in', 'supply input'], ['power_out', 'supply output'], ['open_collector', 'open-collector output'], ['tri_state', 'three-state output'], ['no_connect', 'not connected']];

  /** A part left without saving (Esc, ✕) is there again when the window opens for the same one. */
  let start = '', of: PartFile | null = null, resumed = $state(false);
  const drawn = () => JSON.stringify([name, ref, about, shapes, pins, types, how, like, likePins, spice, order, foot?.pads]);
  $effect(() => {
    if (open && !was) untrack(() => { if (start && of === file && drawn() !== start) (resumed = true), (error = ''); else fresh(); });
    was = open;
  });
  function fresh() { resumed = false; of = file; begin(); start = drawn(); }
  function begin() {
    error = ''; tool = 'select'; chosen = null; draft = []; past = []; old = kept = null;
    if (!file) {
      name = tr('My part'); ref = 'U'; about = ''; types = {}; how = 'none'; likePins = {}; spice = ''; order = ''; foot = null;
      const d = boxDrawing([['1', 'IN', 'l'], ['2', 'GND', 'l'], ['3', 'EN', 'l'], ['4', 'NC', 'r'], ['5', 'OUT', 'r']].map(([num, n, side]) => ({ num, name: n, side: side as 'l' | 'r' })));
      shapes = d.shapes; pins = d.pins;
    } else {
      const f = $state.snapshot(file) as PartFile, def = buildPart(f), s = def.schematic!();
      name = f.name; ref = f.prefix ?? 'U'; about = f.description ?? '';
      const d = readDrawing(s.svg?.({}) ?? '', s.pins, (id) => { const n = f.pins.find((p) => p.id === id)?.name ?? id; return n === id ? '' : n; });
      shapes = d.shapes; pins = d.pins;
      types = Object.fromEntries(f.pins.map((p) => [p.id, DOES[p.does ?? ''] ?? 'passive']));
      if (f.pads) foot = { format: FP_FORMAT, version: 1, name: f.footprint ?? f.name, pads: f.pads.map((p) => ({ num: p.pin, x: p.x / MM, y: p.y / MM, w: p.w / MM, h: p.h / MM, shape: p.shape, ...(p.drill && { drill: p.drill / MM }), ...(p.turn && { turn: p.turn }), ...(p.far && { far: true as const }) })), body: (f.body.box ?? [-1, -1, 1, 1]).map((v) => v / MM) as FpFile['body'], height: (f.body.height ?? 0.4) / MM };
      else foot = null;
      const m = f.model;
      likePins = {}; spice = ''; order = '';
      if ('like' in m) (how = 'like'), (like = m.like), (likePins = Object.fromEntries(Object.entries(m.pins).map(([a, b]) => [b, a])));
      else if ('spice' in m) (how = 'spice'), (spice = m.spice), (order = (m.pins ?? f.pins.map((p) => p.id)).join(' '));
      else how = 'none', (old = kept = m.elements.length ? m : null);
    }
    queueMicrotask(fit);
  }
  let sized = false;
  $effect(() => { if (size.w && !sized) (sized = true), fit(); });
  function fit() { if (!size.w) return; const b = bodyOf({ shapes, pins }), xs = [b[0], b[2], ...pins.map((p) => p.at[0])], ys = [b[1], b[3], ...pins.map((p) => p.at[1])], [x0, x1, y0, y1] = [Math.min(...xs) - 1.5, Math.max(...xs) + 1.5, Math.min(...ys) - 1.5, Math.max(...ys) + 1.5]; view = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, k: Math.min(60, size.w / (x1 - x0), size.h / (y1 - y0)) }; }
  const keep = () => { past.push(JSON.stringify([shapes, pins, types])); if (past.length > 100) past.shift(); };
  const undo = () => { const p = past.pop(); if (p) ([shapes, pins, types] = JSON.parse(p)), (chosen = null); };

  // The drawing.
  const at = (e: MouseEvent, step: number): Pt => { const b = svg!.getBoundingClientRect(), x = view.x + (e.clientX - b.left - b.width / 2) / view.k, y = view.y + (e.clientY - b.top - b.height / 2) / view.k; return step ? { x: Math.round(x / step) * step, y: Math.round(y / step) * step } : { x, y }; };
  const near = (p: Pt, a: Pt, b: Pt) => { const [dx, dy] = [b.x - a.x, b.y - a.y], t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy); };
  function hit(p: Pt): typeof chosen {
    const r = Math.max(0.25, 6 / view.k);
    for (let k = pins.length - 1; k >= 0; k--) { const [x, y, dx, dy] = pins[k].at; if (near(p, { x, y }, { x: x - dx * pins[k].len, y: y - dy * pins[k].len }) < r) return { pin: k }; }
    for (let k = shapes.length - 1; k >= 0; k--) {
      const m = shapes[k];
      if (m.kind === 'line' ? (m.closed ? [...m.pts, m.pts[0]] : m.pts).some((q, i, l) => i > 0 && near(p, l[i - 1], q) < r) : m.kind === 'circle' ? Math.abs(Math.hypot(p.x - m.at.x, p.y - m.at.y) - m.r) < r : Math.abs(p.y - m.at.y + m.size * 0.35) < m.size * 0.6 && Math.abs(p.x - m.at.x) < m.text.length * m.size * 0.6) return { shape: k };
    }
    return null;
  }
  let drag: { from: Pt; what: string; moved: boolean } | { pan: Pt } | null = null;
  const nextNum = () => { const n = pins.map((p) => parseInt(p.num)).filter((x) => x > 0); return String(n.length ? Math.max(...n) + 1 : 1); };
  function down(e: PointerEvent) {
    svg!.focus(); svg!.setPointerCapture(e.pointerId);
    if (e.button) return void (drag = { pan: { x: e.clientX, y: e.clientY } });
    const p = at(e, tool === 'pin' ? 1 : 0.5);
    if (tool === 'pin') {
      // Its lead goes to the body: from the side of the drawing the click is on.
      const [x0, y0, x1, y1] = bodyOf({ shapes, pins }), out: [number, number, number, number][] = [[x0 - p.x, 0, -1, 0], [p.x - x1, 0, 1, 0], [y0 - p.y, 0, 0, -1], [p.y - y1, 0, 0, 1]], best = out.reduce((a, b) => (b[0] > a[0] ? b : a));
      keep(); pins.push({ num: nextNum(), name: '', at: [p.x, p.y, best[2], best[3]], len: best[0] > 0 ? Math.min(6, best[0]) : 2 }); chosen = { pin: pins.length - 1 }; return;
    }
    if (tool === 'text') { keep(); shapes.push({ kind: 'text', at: p, text: tr('Text'), size: 0.8, anchor: 'middle' }); chosen = { shape: shapes.length - 1 }; tool = 'select'; return; }
    if (tool === 'line') { const l = draft[draft.length - 1]; if (l && l.x === p.x && l.y === p.y) return finish(); draft = [...draft, p]; return; }
    if (tool === 'rect' || tool === 'circle') { draft = [p]; return; }
    const got = hit(at(e, 0));
    chosen = got;
    if (got) drag = { from: at(e, got.pin !== undefined ? 1 : 0.5), what: JSON.stringify(got.pin !== undefined ? pins[got.pin] : shapes[got.shape!]), moved: false };
  }
  /** Ends a line of several points; back at its start it is closed. */
  function finish() {
    const l = draft, closed = l.length > 3 && l[0].x === l[l.length - 1].x && l[0].y === l[l.length - 1].y;
    if (l.length > 1) { keep(); shapes.push({ kind: 'line', pts: closed ? l.slice(0, -1) : l, closed, fill: false }); chosen = { shape: shapes.length - 1 }; }
    draft = [];
  }
  function move(e: PointerEvent) {
    hover = at(e, tool === 'pin' ? 1 : 0.5);
    if (!drag) return;
    if ('pan' in drag) { view = { ...view, x: view.x - (e.clientX - drag.pan.x) / view.k, y: view.y - (e.clientY - drag.pan.y) / view.k }; drag.pan = { x: e.clientX, y: e.clientY }; return; }
    const p = at(e, chosen?.pin !== undefined ? 1 : 0.5), [dx, dy] = [p.x - drag.from.x, p.y - drag.from.y];
    if (!dx && !dy && !drag.moved) return;
    if (!drag.moved) keep(), (drag.moved = true);
    if (chosen?.pin !== undefined) { const o = JSON.parse(drag.what) as DrawnPin; pins[chosen.pin].at = [o.at[0] + dx, o.at[1] + dy, o.at[2], o.at[3]]; }
    else if (chosen?.shape !== undefined) { const o = JSON.parse(drag.what) as Mark; shapes[chosen.shape] = o.kind === 'line' ? { ...o, pts: o.pts.map((q) => ({ x: q.x + dx, y: q.y + dy })) } : { ...o, at: { x: o.at.x + dx, y: o.at.y + dy } }; }
  }
  function up(e: PointerEvent) {
    drag = null;
    if ((tool === 'rect' || tool === 'circle') && draft.length) {
      const a = draft[0], b = at(e, 0.5);
      draft = [];
      if (tool === 'rect' && a.x !== b.x && a.y !== b.y) { keep(); shapes.push({ kind: 'line', pts: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], closed: true, fill: false }); chosen = { shape: shapes.length - 1 }; }
      else if (tool === 'circle' && (a.x !== b.x || a.y !== b.y)) { keep(); shapes.push({ kind: 'circle', at: a, r: +Math.hypot(b.x - a.x, b.y - a.y).toFixed(2), fill: false }); chosen = { shape: shapes.length - 1 }; }
    }
  }
  function wheel(e: WheelEvent) { e.preventDefault(); const p = at(e, 0), k = Math.max(3, Math.min(150, view.k * Math.exp(-e.deltaY * 0.0015))); view = { k, x: p.x - ((p.x - view.x) * view.k) / k, y: p.y - ((p.y - view.y) * view.k) / k }; }
  $effect(() => { const el = svg; el?.addEventListener('wheel', wheel, { passive: false }); return () => el?.removeEventListener('wheel', wheel); });
  function remove() { if (!chosen) return; keep(); if (chosen.pin !== undefined) pins = pins.filter((_, k) => k !== chosen!.pin); else shapes = shapes.filter((_, k) => k !== chosen!.shape); chosen = null; }
  function turnPin() { if (chosen?.pin === undefined) return; keep(); const p = pins[chosen.pin]; p.at = [p.at[0], p.at[1], -p.at[3] || 0, p.at[2]]; }
  function key(e: KeyboardEvent) {
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (e.key === 'Delete' || e.key === 'Backspace') { if (draft.length) draft = draft.slice(0, -1); else remove(); }
    else if (ctrl && k === 'z') undo();
    else if (!ctrl && k === 'r') turnPin();
    else if (e.key === 'Enter' && draft.length) finish();
    else if (e.key === 'Escape' && (draft.length || tool !== 'select' || chosen)) (draft = []), (tool = 'select'), (chosen = null);
    else return;
    e.preventDefault(); e.stopPropagation();
  }
  const pin = $derived(chosen?.pin !== undefined ? pins[chosen.pin] : undefined), shape = $derived(chosen?.shape !== undefined ? shapes[chosen.shape] : undefined);
  function renumber(to: string) { const p = pin!, clean = to.replace(/[^A-Za-z0-9_+-]/g, '').slice(0, 16); if (!clean || pins.some((q) => q !== p && q.num === clean)) return void (error = tr`There already is a pin ${clean || '–'}.`); error = ''; keep(); types[clean] = types[p.num] ?? 'passive'; p.num = clean; }
  function tidy() { keep(); const [x0, , x1] = bodyOf({ shapes, pins }), d = boxDrawing(pins.map((p) => ({ num: p.num, name: p.name, side: p.at[2] < 0 ? 'l' : p.at[2] > 0 ? 'r' : p.at[3] < 0 ? 't' : 'b' }))); void x0, x1; shapes = d.shapes; pins = d.pins; chosen = null; fit(); }
  /** The pins as a list to write quickly: "1 VCC power" a line. */
  let listed = $state(false), text = $state('');
  const WORDS: Record<string, string> = { in: 'input', input: 'input', out: 'output', output: 'output', io: 'bidirectional', power: 'power_in', pwr: 'power_in', supply: 'power_in', nc: 'no_connect', passive: 'passive', oc: 'open_collector' };
  function openList() { text = pins.map((p) => `${p.num} ${p.name || '-'} ${(types[p.num] ?? 'passive').replace('power_in', 'power').replace('bidirectional', 'io').replace('no_connect', 'nc').replace('open_collector', 'oc').replace('input', 'in').replace('output', 'out')}`).join('\n'); listed = true; }
  function takeList() {
    const seen = new Set<string>(), l = text.split('\n').flatMap((row) => { const [n, called, kind] = row.trim().split(/[\s;,]+/), num = (n ?? '').replace(/[^A-Za-z0-9_+-]/g, '').slice(0, 16); if (!num || seen.has(num)) return []; seen.add(num); return [{ num, name: called && called !== '-' ? called.slice(0, 40) : '', type: WORDS[(kind ?? '').toLowerCase()] ?? kind ?? 'passive' }]; });
    if (!l.length) return;
    keep();
    types = Object.fromEntries(l.map((p) => [p.num, KINDS.some(([k]) => k === p.type) ? p.type : 'passive']));
    const side = (p: (typeof l)[number]) => (/^(gnd|vss|agnd|pgnd|vee)/i.test(p.name) ? 'b' : p.type === 'power_in' ? 't' : /output|open/.test(p.type) ? 'r' : p.type === 'input' ? 'l' : null), free = l.filter((p) => !side(p)), half = Math.ceil(free.length / 2);
    const d = boxDrawing(l.map((p) => ({ num: p.num, name: p.name, side: side(p) ?? (free.indexOf(p) < half ? 'l' : 'r') })));
    shapes = d.shapes; pins = d.pins; chosen = null; listed = false; fit();
  }

  // What it becomes.
  const asSymbol = (): KiSymbol => { const d = { shapes: $state.snapshot(shapes) as Mark[], pins: $state.snapshot(pins) as DrawnPin[] }; return { name: name.trim() || 'Part', ref: ref.replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 4) || 'U', value: name, description: about, words: '', footprint: '', filters: [], datasheet: '', units: 1, svg: drawingSvg(d), body: bodyOf(d), pins: d.pins.map((p) => ({ num: p.num, name: p.name, type: types[p.num] ?? 'passive', unit: 1, at: p.at, same: [] })) }; };
  const plain = $derived.by(() => (pins.length ? plainFootprint(asSymbol()) : null));
  const shown = $derived(foot ?? plain);
  const missing = $derived(shown ? pins.filter((p) => !shown.pads.some((q) => q.num === p.num)).map((p) => p.num) : []);
  const LIKES = $derived(PARTS.filter((p) => canBeLike(p)).map((p) => ({ id: p.type, name: nameOf(p) })).sort((a, b) => a.name.localeCompare(b.name)));
  const base = $derived(PART[like]);
  function chooseLike(t: string) { like = t; const ids = PART[t].pins.map((p) => p.id); likePins = Object.fromEntries(pins.map((p, k) => [p.num, ids.find((i) => i.toLowerCase() === p.name.toLowerCase()) ?? ids.find((i) => i === p.num) ?? (ids.length === pins.length ? ids[k] : '')])); }
  function make(): PartFile {
    const s = asSymbol();
    const model: ModelSpec = how === 'like' ? { like, pins: Object.fromEntries(Object.entries($state.snapshot(likePins)).filter(([num, p]) => p && pins.some((q) => q.num === num)).map(([num, p]) => [p, num])) } : how === 'spice' ? { spice, ...(order.trim() && { pins: order.trim().split(/[\s,;]+/) }) } : kept ?? { elements: [] };
    return partFile(s, $state.snapshot(foot) as FpFile | null ?? plainFootprint(s), model, file?.source ?? tr('own part'));
  }
  function save() { error = ''; if (!pins.length) return void (error = tr('The part needs a pin.')); try { onsave(make()); start = ''; open = false; } catch (e) { error = tr((e as Error).message); } }
  const works = $derived.by(() => { if (how !== 'spice' || !spice.trim()) return ''; try { const f = make(); void buildPart(f); return 'ok'; } catch (e) { return (e as Error).message; } });
</script>

<Dialog title={file ? tr`Change ${file.name}` : tr('Draw a part')} bind:open wide="full">
  {#if resumed}<p class="note" role="status">{tr('This is the part you had not finished.')} <button data-part-fresh onclick={fresh}>{tr('Start again')}</button></p>{/if}
  <div class="head">
    <label>{tr('Name')}<input bind:value={name} maxlength="60" data-part-name /></label>
    <label class="short">{tr('Letters')}<input bind:value={ref} maxlength="4" title={tr('The letters of its designator: U, Q, D…')} /></label>
    <label class="grow">{tr('Description')}<input bind:value={about} maxlength="200" /></label>
  </div>
  <div class="tabs" role="tablist">
    {#each [['symbol', tr('Symbol')], ['foot', tr('Footprint')], ['model', tr('Simulation')]] as [id, label]}
      <button role="tab" aria-selected={tab === id} data-part-tab={id} onclick={() => (tab = id as typeof tab)}>{label}</button>
    {/each}
  </div>
  <div class="page">
    {#if tab === 'symbol'}
      <div class="ed">
        <div class="table">
          <div class="bar">
            {#each [['select', tr('Select')], ['pin', tr('Pin')], ['line', tr('Line')], ['rect', tr('Rectangle')], ['circle', tr('Circle')], ['text', tr('Text')]] as [id, label]}
              <button aria-pressed={tool === id} data-draw={id} onclick={() => ((tool = id as typeof tool), (draft = []))}>{label}</button>
            {/each}
            <button disabled={!chosen} onclick={remove} title="Del">{tr('Delete')}</button>
            <button onclick={undo} title="Ctrl+Z">{tr('Undo')}</button>
            <button onclick={fit}>{tr('Whole')}</button>
          </div>
          <div class="canvas" bind:clientWidth={size.w} bind:clientHeight={size.h}>
            <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
            <svg bind:this={svg} tabindex="0" role="application" aria-label={tr('Symbol')} data-sym-canvas class:adding={tool !== 'select'} viewBox="{view.x - size.w / view.k / 2} {view.y - size.h / view.k / 2} {size.w / view.k || 1} {size.h / view.k || 1}"
              onpointerdown={down} onpointermove={move} onpointerup={up} ondblclick={() => tool === 'line' && finish()} oncontextmenu={(e) => e.preventDefault()} onkeydown={key}>
              <defs><pattern id="sym-grid" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M1 0H0V1" class="grid" stroke-width={1 / view.k} /></pattern></defs>
              <rect x={view.x - size.w / view.k} y={view.y - size.h / view.k} width={(2 * size.w) / view.k} height={(2 * size.h) / view.k} fill="url(#sym-grid)" stroke="none" />
              {#each shapes as m, k (k)}<g class:on={chosen?.shape === k}>{@html shapeSvg(m).replace(/ font-size="([\d.]+)"/g, " style='font-size:$1px'")}</g>{/each}
              {#each pins as p, k (k)}<g class:on={chosen?.pin === k} data-sym-pin={p.num}>{@html pinSvg(p).replace(/ font-size="([\d.]+)"/g, " style='font-size:$1px'")}<circle class="end" cx={p.at[0]} cy={p.at[1]} r="0.16" /></g>{/each}
              {#if draft.length}
                {#if tool === 'line'}<path class="draft" d="M{[...draft, hover].map((p) => `${p.x} ${p.y}`).join('L')}" />
                {:else if tool === 'rect'}<rect class="draft" x={Math.min(draft[0].x, hover.x)} y={Math.min(draft[0].y, hover.y)} width={Math.abs(hover.x - draft[0].x)} height={Math.abs(hover.y - draft[0].y)} />
                {:else}<circle class="draft" cx={draft[0].x} cy={draft[0].y} r={Math.hypot(hover.x - draft[0].x, hover.y - draft[0].y)} />{/if}
              {/if}
            </svg>
          </div>
        </div>
        <div class="side">
          {#if listed}
            <p class="note">{tr('One pin a line: number, name, kind (in, out, io, power, nc, oc). The symbol is drawn again from the list.')}</p>
            <textarea bind:value={text} rows="14" spellcheck="false" data-pin-list></textarea>
            <div class="row"><button class="main" data-pin-list-use onclick={takeList}>{tr('Draw it')}</button><button onclick={() => (listed = false)}>{tr('Cancel')}</button></div>
          {:else}
            {#if pin}
              <h3>{tr`Pin ${pin.num}`}</h3>
              <label>{tr('Number')}<input value={pin.num} data-pin-num onchange={(e) => { renumber(e.currentTarget.value); e.currentTarget.value = pin!.num; }} /></label>
              <label>{tr('Name')}<input value={pin.name} maxlength="40" data-pin-name onfocus={keep} oninput={(e) => (pin!.name = e.currentTarget.value)} /></label>
              <label>{tr('Kind')}<select value={types[pin.num] ?? 'passive'} onchange={(e) => { keep(); types[pin!.num] = e.currentTarget.value; }}>{#each KINDS as [k, n]}<option value={k}>{tr(n)}</option>{/each}</select></label>
              <label>{tr('Length')}<input type="number" min="0" max="10" step="0.5" value={pin.len} onchange={(e) => { keep(); pin!.len = Math.max(0, Math.min(10, +e.currentTarget.value || 0)); }} /></label>
              <button onclick={turnPin} title="R">{tr('Turn')}</button>
            {:else if shape}
              <h3>{shape.kind === 'text' ? tr('Text') : tr('Shape')}</h3>
              {#if shape.kind === 'text'}
                <label>{tr('Text')}<input value={shape.text} maxlength="40" oninput={(e) => shape!.kind === 'text' && (shape!.text = e.currentTarget.value)} /></label>
                <label>{tr('Height')}<input type="number" min="0.3" max="4" step="0.1" value={shape.size} onchange={(e) => shape!.kind === 'text' && (shape!.size = Math.max(0.3, Math.min(4, +e.currentTarget.value || 0.8)))} /></label>
              {:else}<label class="check"><input type="checkbox" checked={shape.fill} onchange={(e) => { keep(); (shape as { fill: boolean }).fill = e.currentTarget.checked; }} /> {tr('filled')}</label>{/if}
            {:else}
              <p class="note">{tr('The end of a pin (the dot) is where wires join. Drag pins and shapes; a line ends with Enter or a second click in the same place.')}</p>
            {/if}
            <hr />
            <button data-pin-list-open onclick={openList}>{tr('Pins as a list…')}</button>
            <button onclick={tidy}>{tr('Box with the pins in order')}</button>
          {/if}
        </div>
      </div>
    {:else if tab === 'foot'}
      <div class="ed">
        <div class="canvas">{#if shown}<div class="fill"><FootView f={shown} /></div>{/if}</div>
        <div class="side">
          <h3>{shown?.name ?? ''}</h3>
          {#if !foot}<p class="note">{tr('No footprint was chosen yet: rows of holes are used.')}</p>{/if}
          <button data-part-foot-find onclick={onfind}>{tr('Choose from the libraries…')}</button>
          <button data-part-foot-draw onclick={() => onfoot($state.snapshot(shown) as FpFile)}>{tr('Draw it…')}</button>
          {#if foot}<button onclick={() => (foot = null)}>{tr('Back to rows of holes')}</button>{/if}
          <p class="note">{tr('A pad belongs to the pin with the same number.')}</p>
          {#if missing.length}<p class="warn">{tr`Pins without a pad: ${missing.join(', ')}`}</p>{/if}
        </div>
      </div>
    {:else}
      <div class="model">
        <div class="kinds">
          <label class="check"><input type="radio" bind:group={how} value="none" /> <span><b>{old ? tr('As it is') : tr('None')}</b> {old ? tr('It keeps the approximate model it has.') : tr('It can be placed and connected, nothing in it conducts.')}</span></label>
          <label class="check"><input type="radio" bind:group={how} value="like" data-how="like" onchange={() => chooseLike(like)} /> <span><b>{tr('Like a part of the simulator')}</b> {tr('It behaves as that part, with its settings.')}</span></label>
          <label class="check"><input type="radio" bind:group={how} value="spice" data-how="spice" /> <span><b>SPICE</b> {tr('A .model or .subckt from the maker of the part.')}</span></label>
        </div>
        {#if how === 'like'}
          <label class="line">{tr('Part')}<select value={like} data-like onchange={(e) => chooseLike(e.currentTarget.value)}>{#each LIKES as l}<option value={l.id}>{l.name}</option>{/each}</select></label>
          <div class="map">{#each pins as p (p.num)}<label><b>{p.num}{p.name ? ` ${p.name}` : ''}</b><select value={likePins[p.num] ?? ''} onchange={(e) => (likePins[p.num] = e.currentTarget.value)}><option value="">{tr('nothing')}</option>{#each base.pins as q}<option value={q.id}>{q.name === q.id ? q.id : `${q.id}: ${tr(q.name)}`}</option>{/each}</select></label>{/each}</div>
        {:else if how === 'spice'}
          <textarea bind:value={spice} rows="12" spellcheck="false" data-spice placeholder=".subckt NAME in gnd out&#10;…&#10;.ends"></textarea>
          <label class="line">{tr('Pins in the order of its nodes')}<input bind:value={order} data-spice-order placeholder={pins.map((p) => p.num).join(' ')} /></label>
          {#if works === 'ok'}<p class="good">{tr('The model can be read.')}</p>{:else if works}<p class="bad">{works.split('\n').map((l) => tr(l)).join(' ')}</p>{/if}
        {/if}
      </div>
    {/if}
  </div>
  {#if error}<p class="bad" role="alert">{error}</p>{/if}
  <div class="row"><button class="main" data-part-save onclick={save}>{replaces ? tr('Save the change') : where === 'sch' ? tr('Put it on the schematic') : tr('Put it on the board')}</button></div>
</Dialog>

<style>
  .head { display: flex; gap: 0.7rem; font-size: 0.8rem; }
  label { display: flex; flex-direction: column; gap: 0.1rem; color: var(--muted); }
  .head .grow { flex: 1; }
  .head .short input { width: 4rem; }
  input:not([type='checkbox'], [type='radio']), textarea { padding: 0.25rem 0.4rem; border: 1px solid var(--control-line); border-radius: 5px; background: var(--control); color: var(--fg); font: inherit; }
  textarea { font-family: ui-monospace, monospace; font-size: 0.78rem; width: 100%; box-sizing: border-box; }
  .tabs { display: flex; gap: 0.2rem; margin: 0.6rem 0; border-bottom: 1px solid var(--line); }
  .tabs button { border: none; border-bottom: 2px solid transparent; border-radius: 0; background: none; padding: 0.2rem 0.6rem; color: var(--muted); }
  .tabs button[aria-selected='true'] { border-bottom-color: var(--accent); color: var(--fg); font-weight: 600; }
  .page { height: min(30rem, calc(100vh - 15rem)); min-height: 15rem; margin-bottom: 0.6rem; }
  .ed { display: grid; grid-template-columns: minmax(0, 1fr) 15rem; gap: 1rem; height: 100%; }
  .table { display: flex; flex-direction: column; gap: 0.4rem; min-height: 0; }
  .bar { display: flex; flex-wrap: wrap; gap: 0.3rem; font-size: 0.82rem; }
  .bar button[aria-pressed='true'] { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  .canvas { flex: 1; position: relative; min-height: 10rem; }
  .fill { position: absolute; inset: 0; }
  svg { position: absolute; inset: 0; width: 100%; height: 100%; border: 1px solid var(--line); border-radius: 6px; touch-action: none; fill: none; stroke: currentColor; stroke-width: 0.12; stroke-linecap: round; stroke-linejoin: round; user-select: none; }
  svg.adding { cursor: crosshair; }
  svg :global(text) { fill: currentColor; stroke: none; }
  svg :global(.fill) { fill: currentColor; }
  .grid { stroke: var(--line); }
  .end { fill: var(--accent); stroke: none; }
  .on { color: var(--accent); }
  .draft { stroke: var(--accent); stroke-dasharray: 0.3 0.2; }
  .side { overflow-y: auto; display: flex; flex-direction: column; gap: 0.45rem; font-size: 0.82rem; }
  .side h3 { margin: 0; font-size: 0.9rem; }
  .side hr { width: 100%; border: none; border-top: 1px solid var(--line); }
  .note { color: var(--muted); margin: 0; }
  .warn { color: var(--warn); margin: 0; }
  .bad { color: var(--error); font-size: 0.82rem; margin: 0 0 0.4rem; }
  .good { color: #2e9d5f; font-size: 0.82rem; }
  .row { display: flex; gap: 0.5rem; }
  .main { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  .model { height: 100%; overflow-y: auto; font-size: 0.85rem; display: flex; flex-direction: column; gap: 0.6rem; }
  .check { flex-direction: row; gap: 0.5rem; align-items: baseline; }
  .check b { color: var(--fg); }
  .kinds { display: flex; flex-direction: column; gap: 0.3rem; }
  .line { flex-direction: row; align-items: center; gap: 0.6rem; }
  .line select, .line input { flex: 1; }
  .map { display: grid; grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); gap: 0.25rem 1rem; }
  .map label { flex-direction: row; align-items: center; gap: 0.4rem; }
  .map b { min-width: 5rem; color: var(--fg); }
  .map select { flex: 1; min-width: 0; }
  @media (max-width: 760px) { .page { height: auto; } .ed { grid-template-columns: 1fr; height: auto; } .canvas { min-height: 18rem; } }
</style>
