<script lang="ts">
  // The property window's contents for what the board is made of: the board itself, a track, a via, a copper area, and the
  // name and class of a net.
  import type { Snippet } from 'svelte';
  import { tr } from '../lib/i18n';
  import type { Circuit } from '../lib/circuit';
  import type { Result } from '../lib/simulate';
  import { si } from '../lib/parts/format';
  import { trackLimit } from '../lib/overlays';
  import { MAX_SIDE } from '../lib/files';
  import { copperOf } from '../lib/pcb/copper';
  import { PRESETS, TEXT_LAYERS, classOf, classesOf, isInner, layersOf, mm, nextId, snap, toMm, type Layer, type NetClass, type PadEdit, type Pcb, type Room, type TextLayer, type Zone } from '../lib/pcb/types';
  import { footprintOf } from '../lib/pcb/footprints';
  import { padShape } from '../lib/pcb/copper';
  import { outline } from '../lib/pcb/geom';
  import { resized } from '../lib/pcb/tool.svelte';
  import { goalOf, groupOf, lengthsOf } from '../lib/pcb/length';
  import { pairsOf } from '../lib/pcb/pair';
  import { emc, emcText, groundOf } from '../lib/pcb/emc';
  import { cleanSpan, copperThick, KIND_NAMES, kindOf } from '../lib/pcb/stack';
  import { collidingLayers, layerName as nameOf, setLayers } from '../lib/pcb/layers';
  import { TEAR, TEAR_FIELDS } from '../lib/pcb/teardrop';
  import { gridOptions, zoneVias } from '../lib/pcb/viagrid';
  import { len, shown, typed, unitName } from '../lib/units.svelte';
  import RulesPane from './RulesPane.svelte';
  import type { BoardTool } from '../lib/pcb/tool.svelte';

  type Props = { circuit: Circuit; result: Result; id: string; tool: BoardTool; snapshot: () => void; title: Snippet<[text: string, small?: string]>; close: () => void };
  let { circuit, result, id, tool, snapshot, title, close }: Props = $props();
  const pcb = $derived(circuit.pcb!);
  const plain = $derived($state.snapshot(circuit) as Circuit);
  const what = $derived(id.slice(2));
  const track = $derived(id.startsWith('t:') ? pcb.tracks.find((t) => t.id === what) : undefined);
  const via = $derived(id.startsWith('t:') ? pcb.vias.find((v) => v.id === what) : undefined);
  const zone = $derived(id.startsWith('z:') ? pcb.zones.find((z) => z.id === what) : undefined);
  const room = $derived(id.startsWith('r:') ? pcb.rooms?.find((r) => r.id === what) : undefined);
  /** Sets values of a thing; those left out go back to the usual. */
  function put<T extends object>(x: T, change: Partial<T>) { for (const [k, v] of Object.entries(change)) if (v === undefined) delete x[k as keyof T]; else x[k as keyof T] = v as T[keyof T]; }
  const zoneSet = (change: Partial<Zone>) => put(zone!, change), roomSet = (change: Partial<Room>) => put(room!, change);
  const text = $derived(id.startsWith('s:') ? pcb.texts?.find((t) => t.id === what) : undefined);
  const cut = $derived(id.startsWith('c:') ? pcb.cuts?.find((k) => k.id === what) : undefined);
  // The pads of a part (`p:<part>.<number>`), the chosen one first.
  const padOf = $derived(id.startsWith('p:') ? { part: circuit.parts.find((p) => p.id === what.slice(0, what.lastIndexOf('.'))), first: +what.slice(what.lastIndexOf('.') + 1) } : undefined);
  let picked = $state<number | null>(null);
  const pads = $derived(padOf?.part ? footprintOf($state.snapshot(padOf.part) as typeof padOf.part).pads : []);
  const k = $derived(Math.min(picked ?? padOf?.first ?? 0, pads.length - 1));
  const pad = $derived(pads[k]);
  const plainPads = $derived(padOf?.part ? footprintOf({ type: padOf.part.type, fp: padOf.part.fp }).pads : []);
  let everyPad = $state(false);
  /** Vias in the pad: their distance and hole (mm; null: what suits the board). */
  let heatStep = $state<number | null>(null), heatHole = $state<number | null>(null);
  const padGrid = $derived(gridOptions(plain, { part: padOf?.part?.id ?? '', pad: k }, tool.gridStep));
  /** Changes the chosen pad, or all of the part (size, shape and hole, not the place). */
  function editPads(change: PadEdit) {
    const part = padOf!.part!, next: Record<number, PadEdit> = structuredClone($state.snapshot(part.pads) ?? {}) as Record<number, PadEdit>;
    const all = everyPad && !('x' in change || 'y' in change);
    pads.forEach((_, i) => { if (i === k || all) next[i] = { ...next[i], ...change }; });
    tool.change(part.id, { pads: next }, true);
  }
  function resetPads() { tool.change(padOf!.part!.id, { pads: undefined }, true); }
  /** The pads seen from the part's own side, for the little picture. */
  const picture = $derived.by(() => {
    if (!padOf?.part) return null;
    const at = { ...padOf.part, x: 0, y: 0, rot: 0, side: undefined }, rings = pads.map((p) => outline(padShape(at, p)));
    const xs = rings.flat().map((p) => p.x), ys = rings.flat().map((p) => p.y), m = 0.25;
    return { rings, box: `${Math.min(...xs) - m} ${Math.min(...ys) - m} ${Math.max(...xs) - Math.min(...xs) + 2 * m} ${Math.max(...ys) - Math.min(...ys) + 2 * m}` };
  });
  const layerName = (l: TextLayer) => nameOf(pcb, l);
  /** One of the classes every board has. */
  const ready = (c: NetClass) => /^(|power|hv)$/.test(c.id);
  const className = (c: NetClass) => (ready(c) ? tr(c.name) : c.name);
  const layers = $derived(layersOf(pcb));
  const long = $derived(track ? toMm(Math.hypot(track.a.x - track.b.x, track.a.y - track.b.y)) : 0);
  const amps = $derived(Math.abs(result.trackI[what] ?? 0));
  const limit = $derived(track ? trackLimit(toMm(track.w), isInner(track.layer), copperThick(pcb, track.layer)) : 1);
  /** The declared net of the thing the window is about. */
  const net = $derived.by(() => {
    if (id.startsWith('n:')) return pcb.nets.find((n) => n.pins.includes(what));
    if (zone) return pcb.nets.find((n) => n.id === zone.net);
    if (!track && !via) return;
    const cu = copperOf(plain), own = [...(cu.nets.get(cu.node.get(what) ?? '') ?? [])][0];
    return pcb.nets.find((n) => n.id === own);
  });
  const volts = $derived(track || via ? result.v[copperOf(plain).node.get(what) ?? ''] : undefined);

  const preset = $derived(PRESETS.find((p) => JSON.stringify(p.rules) === JSON.stringify($state.snapshot(pcb.rules)))?.id ?? '');
  /** A number field in mm: takes what is typed when it is within the range. `plainly`: it changes no circuit. */
  function take(e: Event & { currentTarget: HTMLInputElement }, now: number, lo: number, hi: number, set: (mm: number) => void, plainly = false, unit = 'mm') {
    const v = unit === 'mm' ? typed(e.currentTarget.value) : parseFloat(e.currentTarget.value.replace(',', '.'));
    if (!(v >= lo - 1e-9 && v <= hi + 1e-9)) return void (e.currentTarget.value = String(unit === 'mm' ? shown(now) : now));
    if (Math.abs(v - now) > 1e-6) plainly || snapshot(), set(v);
  }
  const r2 = (x: number) => +x.toFixed(3);
  function changeLayers(n: Pcb['layers']) {
    const c = setLayers($state.snapshot(pcb) as Pcb, n);
    snapshot();
    circuit.pcb = c;
  }
  /** Which layers a via joins; the same layer twice, or upside down, stays as it was. */
  function span(from: Layer, to: Layer) {
    if (layers.indexOf(from) >= layers.indexOf(to)) return;
    snapshot();
    delete via!.from;
    delete via!.to;
    Object.assign(via!, cleanSpan(pcb, { from, to }));
  }
  const gnd = $derived(groundOf(pcb));
  const hints = $derived(id === 'emc' ? emc(plain) : []);
  /** Nets with tracks, pairs first, and how much each is off what it should be as long as. */
  const lengths = $derived.by(() => {
    if (id !== 'lengths') return [];
    const c = $state.snapshot(circuit) as Circuit, pairs = new Set(pairsOf(c.pcb!).flatMap((q) => [q.p.id, q.n.id]));
    return lengthsOf(c).filter((n) => n.tracks).map((n) => { const g = goalOf(c, n.id, 'auto'); return { ...n, off: g && (pairs.has(n.id) || groupOf(c.pcb!, n.id)) ? (g.now ?? n.mm) - g.mm : undefined, pair: pairs.has(n.id), group: groupOf(c.pcb!, n.id) }; })
      .sort((p, q) => +q.pair - +p.pair || (p.group?.id ?? '~').localeCompare(q.group?.id ?? '~') || (p.name < q.name ? -1 : 1));
  });
  let ticked = $state<string[]>([]);
  /** The chosen nets in one group; they leave the groups they were in. */
  function addGroup() {
    snapshot();
    const rest = (pcb.match ?? []).map((g) => ({ ...g, nets: g.nets.filter((n) => !ticked.includes(n)) })).filter((g) => g.nets.length > 1), id = nextId(rest, 'm');
    pcb.match = [...rest, { id, name: tr`Group ${id.slice(1)}`, nets: ticked, tol: 1 }];
    ticked = [];
  }
  const lost = $derived(([1, 2, 4, 6, 8] as const).map((n) => collidingLayers(pcb, n)));
</script>

{#snippet num(label: string, now: number, lo: number, hi: number, set: (mm: number) => void, plainly = false, unit = 'mm')}
  <label class="field">{label}
    <span><input type="text" inputmode="decimal" value={unit === 'mm' ? shown(now) : r2(now)} spellcheck="false" autocomplete="off" onchange={(e) => take(e, now, lo, hi, set, plainly, unit)} /> {unit === 'mm' ? unitName() : unit}</span>
  </label>
{/snippet}
{#snippet padNum(label: string, now: number, lo: number, hi: number, set: (pitches: number) => void)}
  <label class="field">{label}
    <span><input type="text" inputmode="decimal" value={shown(toMm(now))} spellcheck="false" autocomplete="off" onchange={(e) => { const v = typed(e.currentTarget.value); if (v >= lo && v <= hi) set(snap(mm(v))); else e.currentTarget.value = String(shown(toMm(now))); }} /> {unitName()}</span>
  </label>
{/snippet}
{#snippet place(p: { x: number; y: number }, set: (p: { x: number; y: number }) => void, name = '')}
  {#each ['x', 'y'] as const as a}
    <label class="field" title={tr('Counted from the origin: the top left corner of the board, or where you put it')}>{name ? `${name} ` : ''}{a.toUpperCase()}
      <span><input type="text" inputmode="decimal" data-place={a} value={shown(toMm(p[a] - tool.origin[a]))} spellcheck="false" autocomplete="off" onchange={(e) => { const v = typed(e.currentTarget.value); if (Math.abs(v) < 2000) snapshot(), set({ x: p.x, y: p.y, [a]: snap(mm(v) + tool.origin[a]) }); else e.currentTarget.value = String(shown(toMm(p[a] - tool.origin[a]))); }} /> {unitName()}</span>
    </label>
  {/each}
{/snippet}
{#snippet own(label: string, now: number | undefined, usual: number, lo: number, hi: number, set: (mm: number | undefined) => void, hint = '')}
  <label class="field" title={hint}>{label}
    <span><input type="text" inputmode="decimal" placeholder={String(shown(usual))} value={now === undefined ? '' : shown(now)} spellcheck="false" autocomplete="off" onchange={(e) => {
      const t = e.currentTarget.value.trim(), v = typed(t);
      if (!t) return snapshot(), set(undefined);
      if (v >= lo && v <= hi) snapshot(), set(+v.toFixed(4)); else e.currentTarget.value = now === undefined ? '' : String(shown(now));
    }} /> {unitName()}</span>
  </label>
{/snippet}
{#snippet classField(n: Pcb['nets'][0])}
  <select value={n.cls ?? ''} data-net-class={n.name} aria-label={tr`Class of net ${n.name}`} title={tr('What the tracks of the net are like: width, distance to other nets, vias')} onchange={(e) => { snapshot(); if (e.currentTarget.value) n.cls = e.currentTarget.value; else delete n.cls; }}>
    {#each classesOf(pcb) as c (c.id)}<option value={c.id}>{className(c)}</option>{/each}
  </select>
{/snippet}
{#snippet netFields()}
  {#if net}
    <div class="grid">
      <label class="field">{tr('Net')}
        <input type="text" value={net.name} maxlength="16" spellcheck="false" aria-label={tr('Name of the net')} onchange={(e) => { const v = e.currentTarget.value.trim(); if (v && !pcb.nets.some((n) => n !== net && n.name === v)) snapshot(), (net!.name = v); else e.currentTarget.value = net!.name; }} />
      </label>
      <label class="field">{tr('Class')}
        {@render classField(net)}
      </label>
    </div>
    <p class="pins">{net.pins.join(', ')}</p>
  {/if}
{/snippet}

{#if id === 'board'}
  {@render title(tr('Board'), `${shown(toMm(pcb.w))} × ${len(toMm(pcb.h), 3)}`)}
  <div class="grid">
    {@render num(tr('Width'), toMm(pcb.w), 10, toMm(MAX_SIDE), (v) => (circuit.pcb = resized($state.snapshot(pcb) as Pcb, snap(mm(v)), pcb.h)))}
    {@render num(tr('Height'), toMm(pcb.h), 10, toMm(MAX_SIDE), (v) => (circuit.pcb = resized($state.snapshot(pcb) as Pcb, pcb.w, snap(mm(v)))))}
    {@render num(tr('Rounded corners'), toMm(pcb.round ?? 0), 0, 100, (v) => { if (v) pcb.round = snap(mm(v)); else delete pcb.round; })}
    <label class="field wide">{tr('Copper layers')}
      <select value={pcb.layers} data-board-layers onchange={(e) => changeLayers(+e.currentTarget.value as Pcb['layers'])}>
        {#each [1, 2, 4, 6, 8] as const as n, k}<option value={n}>{n === 1 ? tr('1 (bottom only)') : n === 2 ? tr('2 (top and bottom)') : tr`${n} (${n - 2} inside)`}{lost[k] ? tr` – takes ${lost[k]} tracks off` : ''}</option>{/each}
      </select>
    </label>
    <label class="field wide">{tr('Design rules')}
      <select value={preset} onchange={(e) => { const p = PRESETS.find((q) => q.id === e.currentTarget.value); if (p) snapshot(), (pcb.rules = { ...p.rules }); }}>
        {#if !preset}<option value="">{tr('Own')}</option>{/if}
        {#each PRESETS as p}<option value={p.id}>{tr(p.name)}</option>{/each}
      </select>
    </label>
  </div>
  <div class="grid"><span class="field">{tr('Origin of coordinates')}<b data-origin>{shown(toMm(tool.origin.x))}, {len(toMm(tool.origin.y), 3)}</b></span>
    <div class="acts">{#if pcb.origin}<button onclick={() => tool.setOrigin()}>{tr('Top left corner again')}</button>{/if}</div></div>
  <div class="acts">
    <button onclick={() => tool.addCornerHoles()} title={tr('Holes of 3.2 mm for M3 screws, 4 mm from the edges')}>{tr('Holes in the corners')}</button>
    {#if pcb.shape}<button onclick={() => (snapshot(), delete pcb.shape)}>{tr('Plain rectangle again')}</button>{/if}
    <button data-tear-open onclick={() => tool.openWindow('tear')}>{tr('Teardrops…')}</button>
    <button data-stack-open onclick={() => tool.openWindow('stack')}>{tr('Layer stack and vias…')}</button>
    <button data-rules onclick={() => tool.openWindow('rules')}>{tr('Constraints and DRC…')}</button>
    <button data-classes onclick={() => tool.openWindow('classes')}>{tr('Net classes…')}</button>
  </div>
  <p class="pins">{tr`${pcb.tracks.length} tracks, ${pcb.vias.length} vias, ${pcb.zones.length} copper areas, ${pcb.nets.length} nets`}</p>
{:else if id === 'rules' || id === 'classes'}
  <RulesPane {circuit} {plain} start={id === 'classes' ? 'classes' : 'errors'} {tool} {snapshot} {title} {num} {classField} />
{:else if id === 'tear'}
  {@render title(tr('Teardrops'), pcb.tear ? tr`${copperOf(plain).drops.length} on the board` : undefined)}
  <label class="check"><input type="checkbox" data-tear checked={!!pcb.tear} onchange={(e) => { snapshot(); if (e.currentTarget.checked) pcb.tear = { ...TEAR }; else delete pcb.tear; }} /> {tr('Widen tracks where they meet pads and vias')}</label>
  {#if pcb.tear}
    <div class="grid">
      {#each TEAR_FIELDS as [k, name, lo, hi, unit]}{@render num(tr(name), pcb.tear[k], lo, hi, (v) => (pcb.tear![k] = v), false, unit)}{/each}
    </div>
    {#each [['pads', 'On pads'], ['vias', 'On vias'], ['joins', 'Where a track gets wider'], ['curved', 'Bent sides']] as const as [k, name]}
      <label class="check"><input type="checkbox" data-tear-on={k} checked={pcb.tear[k]} onchange={(e) => (snapshot(), (pcb.tear![k] = e.currentTarget.checked))} /> {tr(name)}</label>
    {/each}
  {/if}
  <p class="pins">{tr('More copper where a drill may miss the middle of a pad. They follow the tracks by themselves and keep their distance from other nets.')}</p>
{:else if id === 'emc'}
  {@render title(tr('Interference (EMC)'))}
  {#if gnd}
    <div class="grid">
      <label class="field">{tr('Ground')}<input type="text" value={gnd.name} readonly /></label>
      {@render num(tr('Via every'), tool.stitchStep, 1, 50, (v) => (tool.stitchStep = v))}
    </div>
    <div class="acts">
      <button data-stitch="edge" onclick={() => tool.stitch('edge')}>{tr('Ground vias along the edge')}</button>
      <button data-stitch="board" onclick={() => tool.stitch('board')}>{tr('Ground vias over the board')}</button>
    </div>
    <p class="pins">{tr('They join the ground copper of two layers, so both layers need a copper area of ground. In the window of a track there are guard tracks and vias along it.')}</p>
  {:else}<p class="pins">{tr('No net is called GND: give the ground net that name.')}</p>{/if}
  {#if hints.length}
    <ul class="hints">
      {#each hints as f}{@const t = emcText(f)}<li><button data-emc-hint={f.rule} title={t.fix} onclick={() => tool.show(f.at)}>{t.text}</button></li>{/each}
    </ul>
  {:else}<p class="pins" role="status">{tr('Nothing stands out.')}</p>{/if}
{:else if id === 'lengths'}
  {@render title(tr('Track lengths'))}
  {#if lengths.length}
    <table class="lengths">
      <thead><tr><th></th><th>{tr('Net')}</th><th>{tr('Length')}</th><th>{tr('Vias')}</th><th>{tr('Difference')}</th></tr></thead>
      <tbody>
        {#each lengths as n (n.id)}
          <tr data-length-of={n.name}><td><input type="checkbox" checked={ticked.includes(n.id)} aria-label={tr`Choose ${n.name}`} onchange={() => (ticked = ticked.includes(n.id) ? ticked.filter((t) => t !== n.id) : [...ticked, n.id])} /></td><td>{n.name}{#if n.group}<small>{n.group.name}</small>{/if}</td><td>{len(n.run?.mm ?? n.mm)}{#if n.run}<small>{n.run.from} – {n.run.to}</small>{/if}</td><td>{n.vias || ''}</td><td class:off={Math.abs(n.off ?? 0) > (n.group?.tol ?? 1)}>{n.off === undefined ? '' : `${n.off > 0 ? '+' : n.off < 0 ? '−' : ''}${len(Math.abs(n.off))}`}</td></tr>
        {/each}
      </tbody>
    </table>
    <div class="acts"><button data-group-nets disabled={ticked.length < 2} title={tr('Nets that have to arrive together, such as those of a bus')} onclick={addGroup}>{tr('Make the chosen nets a group of equal length')}</button></div>
    {#each pcb.match ?? [] as g, i (g.id)}
      <fieldset class="match" data-match={g.id}>
        <legend><input type="text" value={g.name} maxlength="24" aria-label={tr('Name of the group')} onchange={(e) => { const v = e.currentTarget.value.trim(); if (v) snapshot(), (g.name = v); else e.currentTarget.value = g.name; }} />
          <button title={tr('Delete')} aria-label={tr('Delete')} onclick={() => { snapshot(); pcb.match = pcb.match!.filter((_, j) => j !== i); if (!pcb.match.length) delete pcb.match; }}>×</button></legend>
        <div class="grid">
          {@render num(tr('May differ by'), g.tol, 0, 1000, (v) => (g.tol = v))}
          {@render own(tr('Length'), g.goal, Math.max(0, ...lengths.filter((n) => g.nets.includes(n.id)).map((n) => n.mm)), 0.1, 10000, (v) => { if (v === undefined) delete g.goal; else g.goal = v; }, tr('Empty: as long as the longest of them'))}
        </div>
        <p class="pins">{g.nets.map((id) => pcb.nets.find((n) => n.id === id)?.name).filter(Boolean).join(', ')}</p>
      </fieldset>
    {/each}
    <p class="pins">{tr('The difference is that to the other net of the pair, or to the longest net of the group. Make a track longer with the tool Track length (U).')}</p>
  {:else}<p class="pins">{tr('No net has tracks yet.')}</p>{/if}
{:else if text}
  {@render title(tr('Text'), layerName(text.layer))}
  <label class="field wide">{tr('Text')}
    <textarea rows="2" maxlength="200" spellcheck="false" data-board-text onkeydown={(e) => e.key === 'Escape' && e.currentTarget.blur()} value={text.text} onfocus={() => snapshot()} oninput={(e) => (text!.text = e.currentTarget.value)}></textarea>
  </label>
  <div class="grid">
    {@render num(tr('Height of capitals'), text.size, 0.5, 50, (v) => (text!.size = v))}
    {@render num(tr('Line thickness'), text.w, 0.08, 10, (v) => (text!.w = v))}
    {@render place(text, (p) => Object.assign(text!, p))}
    <label class="field">{tr('Turned')}
      <span><input type="number" min="0" max="359" step="15" value={text.rot} onchange={(e) => { snapshot(); text!.rot = ((Math.round(+e.currentTarget.value || 0) % 360) + 360) % 360; }} /> °</span>
    </label>
    <label class="field">{tr('Layer')}
      <select value={text.layer} onchange={(e) => { snapshot(); text!.layer = e.currentTarget.value as TextLayer; }}>
        {#each TEXT_LAYERS(pcb) as l}<option value={l}>{layerName(l)}</option>{/each}
      </select>
    </label>
  </div>
  <div class="acts"><button onclick={() => (tool.remove([id]), close())}>{tr('Delete')}</button></div>
{:else if cut}
  {@render title(cut.pts.length === 1 ? tr('Round hole') : cut.pts.length === 2 ? tr('Slot') : tr('Cut-out'))}
  <div class="grid">
    {#if cut.pts.length > 2}{@render num(tr('Rounded corners'), toMm(cut.r), 0, 100, (v) => (cut!.r = snap(mm(v))))}
    {:else}{@render num(cut.pts.length === 1 ? tr('Diameter') : tr('Width'), toMm(2 * cut.r), 0.3, 200, (v) => (cut!.r = snap(mm(v / 2))))}{/if}
    {#if cut.pts.length === 1}{@render place(cut.pts[0], (p) => (cut!.pts = [p]))}{/if}
  </div>
  <p class="pins">{tr('No copper inside: a plated hole is a via or a pad.')}</p>
  <div class="acts"><button onclick={() => (tool.remove([id]), close())}>{tr('Delete')}</button></div>
{:else if padOf?.part && pad && picture}
  {@render title(tr`Pads of ${padOf.part.id}`, footprintOf(padOf.part).id || 'THT')}
  <svg class="pads" viewBox={picture.box} role="group" aria-label={tr('Pads')}>
    {#each picture.rings as ring, i}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <path d="M{ring.map((p) => `${p.x} ${p.y}`).join('L')}Z" class:on={i === k} class:changed={!!padOf.part.pads?.[i]} data-pad-number={i} onclick={() => (picked = i)}><title>{pads[i].pin}</title></path>
      {#if pads[i].drill}<circle cx={pads[i].x} cy={pads[i].y} r={pads[i].drill! / 2} />{/if}
    {/each}
  </svg>
  <div class="grid">
    <label class="field">{tr('Pad')}
      <select value={k} onchange={(e) => (picked = +e.currentTarget.value)}>{#each pads as p, i}<option value={i}>{i + 1} ({p.pin})</option>{/each}</select>
    </label>
    <label class="field">{tr('Shape')}
      <select value={pad.shape} data-pad-shape onchange={(e) => editPads({ shape: e.currentTarget.value as PadEdit['shape'] })}>
        <option value="rect">{tr('rectangle')}</option><option value="oval">{tr('oval')}</option><option value="round">{tr('round')}</option>
      </select>
    </label>
    {@render padNum(tr('Width'), pad.w, 0.1, 50, (v) => editPads(pad.shape === 'round' ? { w: v, h: v } : { w: v }))}
    {@render padNum(tr('Height'), pad.h, 0.1, 50, (v) => editPads(pad.shape === 'round' ? { w: v, h: v } : { h: v }))}
    {@render padNum(tr('Hole (0: none)'), pad.drill ?? 0, 0, 20, (v) => editPads({ drill: v }))}
    <label class="field" title={tr('How a copper area of its net meets the pad')}>{tr('In a copper area')}
      <select value={pad.join ?? ''} onchange={(e) => editPads({ join: (e.currentTarget.value || undefined) as PadEdit['join'] })}>
        <option value="">{tr('thin spokes')}</option><option value="solid">{tr('full copper')}</option><option value="none">{tr('not joined')}</option>
      </select>
    </label>
    {@render padNum('X', pad.x, -250, 250, (v) => editPads({ x: v }))}
    {@render padNum('Y', pad.y, -250, 250, (v) => editPads({ y: v }))}
  </div>
  <label class="check"><input type="checkbox" bind:checked={everyPad} /> {tr('Change all pads of the part (not their places)')}</label>
  {#if pad.drill && Math.min(pad.w, pad.h) - pad.drill < 2 * mm(pcb.rules.ring)}<p class="over">{tr('The copper round the hole is thinner than the design rules allow.')}</p>{/if}
  {#if !pad.drill && pcb.layers > 1}
    <div class="grid">
      {@render num(tr('Vias every'), heatStep ?? padGrid.x, 0.3, 10, (v) => (heatStep = v), true)}
      {@render num(tr('Hole'), heatHole ?? padGrid.h, 0.1, 2, (v) => (heatHole = v), true)}
    </div>
    <div class="acts"><button data-pad-grid title={tr('Vias inside the pad lead its heat to copper on the other side')} onclick={() => { const h = heatHole ?? padGrid.h, step = heatStep ?? padGrid.x; tool.putGrid({ part: padOf!.part!.id, pad: k }, { h, d: h + padGrid.d - padGrid.h, x: step, y: step }); }}>{tr('Vias in the pad')}</button></div>
  {/if}
  <div class="acts">
    {#if padOf.part.pads}<button data-pads-reset onclick={resetPads}>{tr('As they were')}</button>{/if}
    <button onclick={() => tool.openWindow(padOf!.part!.id)}>{tr`Window of ${padOf.part.id}`}</button>
  </div>
{:else if track}
  {@render title(tr('Track'), layerName(track.layer))}
  <div class="grid">
    {@render num(tr('Width'), toMm(track.w), pcb.rules.min, 20, (v) => (track!.w = snap(mm(v))))}
    <label class="field">{tr('Layer')}
      <select value={track.layer} onchange={(e) => { snapshot(); track!.layer = e.currentTarget.value as Layer; }}>
        {#each layers as l}<option value={l}>{layerName(l)}</option>{/each}
      </select>
    </label>
  </div>
  <details><summary>{tr('Exact ends')}</summary>
    <div class="grid">{@render place(track.a, (p) => (track!.a = p), '1')}{@render place(track.b, (p) => (track!.b = p), '2')}</div>
  </details>
  <p class="readout">
    <span>{tr('Length')}</span><b>{len(long)}</b>
    <span>{tr('Voltage')}</span><b>{si(volts ?? 0, 'V')}</b>
    <span>{tr('Current')}</span><b>{si(amps, 'A')}</b>
    <span title={tr('The current that warms this track by 10 °C (IPC-2221)')}>{tr('Can carry')}</span><b class:over={amps > limit}>{si(limit, 'A')}</b>
  </p>
  {@render netFields()}
  <div class="acts">
    <button onclick={() => (tool.selectNet(what), close())}>{tr('Select the whole net')}</button>
    <button onclick={() => { snapshot(); const own = new Set(copperOf(plain).members.get(copperOf(plain).node.get(what)!)?.map((x) => x.ref)); for (const t of pcb.tracks) if (own.has(t.id)) t.w = track!.w; }}>{tr('This width for the whole net')}</button>
    {#if gnd && net !== gnd && pcb.layers > 1}
      <button data-guard title={tr('Tracks of ground on both sides, with vias to the ground copper of another layer')} onclick={() => (tool.guard(what), close())}>{tr('Guard tracks of ground')}</button>
      <button data-fence title={tr('Rows of vias on both sides that join the ground copper of the layers')} onclick={() => (tool.stitch({ track: what }), close())}>{tr('Ground vias along it')}</button>
    {/if}
  </div>
{:else if via}
  {@render title(tr('Via'), tr(KIND_NAMES[kindOf(pcb, { ...via, hole: toMm(via.h) })]))}
  <div class="grid">
    {@render num(tr('Diameter'), toMm(via.d), toMm(via.h) + 0.05, 10, (v) => (via!.d = snap(mm(v))))}
    {@render num(tr('Hole'), toMm(via.h), 0.1, toMm(via.d) - 0.05, (v) => (via!.h = snap(mm(v))))}
    {@render place(via, (p) => Object.assign(via!, p))}
    {#if pcb.layers > 2}
      <label class="field">{tr('From')}
        <select value={via.from ?? 'F'} data-via-span="from" onchange={(e) => span(e.currentTarget.value as Layer, via!.to ?? 'B')}>{#each layers.slice(0, -1) as l}<option value={l}>{layerName(l)}</option>{/each}</select></label>
      <label class="field">{tr('To')}
        <select value={via.to ?? 'B'} data-via-span="to" onchange={(e) => span(via!.from ?? 'F', e.currentTarget.value as Layer)}>{#each layers.slice(1) as l}<option value={l}>{layerName(l)}</option>{/each}</select></label>
    {/if}
    {#if pcb.viaTypes?.length}
      <label class="field wide">{tr('Like')}
        <select value="" data-via-like onchange={(e) => { const t = pcb.viaTypes!.find((q) => q.id === e.currentTarget.value); if (t) { snapshot(); via!.d = snap(mm(t.d)); via!.h = snap(mm(t.h)); delete via!.from; delete via!.to; Object.assign(via!, cleanSpan(pcb, t)); } }}>
          <option value="">…</option>{#each pcb.viaTypes as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
        </select></label>
    {/if}
  </div>
  <p class="readout"><span>{tr('Voltage')}</span><b>{si(volts ?? 0, 'V')}</b></p>
  {@render netFields()}
{:else if zone}
  {@render title(tr('Copper area'), layerName(zone.layer))}
  <div class="grid">
    <label class="field">{tr('Net')}
      <select value={zone.net} data-zone-net onchange={(e) => { snapshot(); zone!.net = e.currentTarget.value; }}>
        {#if !net}<option value={zone.net}>{tr('none')}</option>{/if}
        {#each pcb.nets as n}<option value={n.id}>{n.name}</option>{/each}
      </select>
    </label>
    <label class="field">{tr('Layer')}
      <select value={zone.layer} onchange={(e) => { snapshot(); zone!.layer = e.currentTarget.value as Layer; }}>
        {#each layers as l}<option value={l}>{layerName(l)}</option>{/each}
      </select>
    </label>
    <label class="field wide" title={tr('Where areas of two nets overlap, the one with the higher number gets the place')}>{tr('Priority')}
      <input type="number" min="0" max="99" value={zone.top ?? 0} onchange={(e) => { snapshot(); zone!.top = Math.max(0, Math.min(99, Math.round(+e.currentTarget.value) || 0)); }} />
    </label>
    {@render own(tr('Clearance'), zone.clear, Math.max(classOf(pcb, net).clear, 0.2), 0.05, 20, (v) => zoneSet({ clear: v }), tr('Distance to copper of other nets; empty: as the classes say'))}
    {@render own(tr('Thinnest copper'), zone.min, pcb.rules.min, pcb.rules.min, 10, (v) => zoneSet({ min: v }), tr('Necks thinner than this are left out'))}
    <label class="field wide">{tr('Pads of its net')}
      <select value={zone.join ?? ''} data-zone-join onchange={(e) => { snapshot(); zoneSet({ join: (e.currentTarget.value || undefined) as Zone['join'] }); }}>
        <option value="">{tr('thin spokes')}</option><option value="solid">{tr('full copper')}</option><option value="none">{tr('not joined')}</option>
      </select>
    </label>
    {#if !zone.join}
      {@render own(tr('Gap round pads'), zone.gap, 0.4, 0.05, 10, (v) => zoneSet({ gap: v }), tr('Keeps the heat of the iron at the pad'))}
      {@render own(tr('Width of spokes'), zone.spoke, 0.5, pcb.rules.min, 10, (v) => zoneSet({ spoke: v }))}
    {/if}
    <label class="field" title={tr('Pieces of the area that are cut off from the rest')}>{tr('Islands')}
      <select value={typeof zone.keep === 'number' ? 'size' : zone.keep ?? ''} data-zone-islands onchange={(e) => { const v = e.currentTarget.value; snapshot(); zoneSet({ keep: v === 'all' ? 'all' : v ? 10 : undefined }); }}>
        <option value="">{tr('those joined to the net')}</option><option value="all">{tr('all stay')}</option><option value="size">{tr('joined and large enough')}</option>
      </select>
    </label>
    {#if typeof zone.keep === 'number'}{@render num(tr('Smallest island'), zone.keep, 0.1, 1e4, (v) => (zone!.keep = v), false, 'mm²')}{/if}
  </div>
  {#if pcb.layers > 1}
    <div class="grid">
      {@render num(tr('Vias every'), tool.gridStep.x, 0.4, 50, (v) => (tool.gridStep.x = v), true)}
      {@render num(tr('Rows every'), tool.gridStep.y, 0.4, 50, (v) => (tool.gridStep.y = v), true)}
    </div>
    <label class="check"><input type="checkbox" bind:checked={tool.gridStep.stagger} /> {tr('Staggered')}</label>
    <div class="acts">
      <button data-zone-grid title={tr('A grid of vias of its net inside the area; one laid again takes the place of the old one')} onclick={() => tool.putGrid({ zone: zone!.id })}>{tr('Fill with vias')}</button>
      {#if zoneVias(plain, zone.id).length}<button data-zone-grid-off onclick={() => tool.dropGrid(zone!.id)}>{tr`Take ${zoneVias(plain, zone.id).length} vias off`}</button>{/if}
    </div>
  {/if}
  <div class="acts">
    <button onclick={() => { tool.picking = zone!.id; close(); }}>{tr('Pick the net on the board')}</button>
    <button onclick={() => (tool.remove([id]), close())}>{tr('Delete')}</button>
  </div>
{:else if room}
  {@render title(tr('Area with its own rules'), room.layer ? layerName(room.layer) : tr('all layers'))}
  <div class="grid">
    <label class="field">{tr('Name')}<input type="text" value={room.name} maxlength="24" spellcheck="false" onchange={(e) => { const v = e.currentTarget.value.trim(); if (v) snapshot(), (room!.name = v); else e.currentTarget.value = room!.name; }} /></label>
    <label class="field">{tr('Layer')}
      <select value={room.layer ?? ''} data-room-layer onchange={(e) => { snapshot(); const v = e.currentTarget.value as Layer | ''; if (v) room!.layer = v; else delete room!.layer; }}>
        <option value="">{tr('all layers')}</option>{#each layers as l}<option value={l}>{layerName(l)}</option>{/each}
      </select>
    </label>
    {@render own(tr('Clearance'), room.clear, pcb.rules.clear, 0.05, 20, (v) => roomSet({ clear: v }))}
    {@render own(tr('Track'), room.track, pcb.rules.track, 0.05, 20, (v) => roomSet({ track: v }), tr('Width of new tracks here, and the thinnest allowed'))}
  </div>
  <p class="pins">{tr('Inside, these values hold instead of those of the board and the classes, for example under a chip with fine legs. Distances between two classes still hold. An empty field: as elsewhere.')}</p>
  <div class="acts"><button onclick={() => (tool.remove([id]), close())}>{tr('Delete')}</button></div>
{:else}
  {@render netFields()}
  <div class="acts">
    {#if net}
      <button onclick={() => (tool.autorun(new Set([net!.id])), close())}>{tr('Lay this net')}</button>
      <button title={tr('The copper stays; only the note of what belongs together goes')} onclick={() => { snapshot(); pcb.nets = pcb.nets.filter((n) => n !== net); close(); }}>{tr('Forget the connection')}</button>
    {/if}
  </div>
{/if}

<style>
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0.35rem 0.5rem; margin-bottom: 0.4rem; }
  .field { display: flex; flex-direction: column; gap: 0.1rem; min-width: 0; font-size: 0.8rem; color: var(--muted); }
  .wide { grid-column: 1 / -1; }
  .field input, .field select { box-sizing: border-box; width: 100%; min-width: 0; padding: 0.15rem 0.3rem; font-size: 0.85rem; color: var(--fg); }
  .field span { display: flex; align-items: center; gap: 0.25rem; }
  .readout { display: grid; grid-template-columns: auto 1fr; gap: 0.15rem 0.6rem; margin: 0.4rem 0; }
  .readout > span { color: var(--muted); }
  .over { color: var(--error); }
  .pins { margin: 0 0 0.4rem; font-size: 0.78rem; color: var(--muted); overflow-wrap: anywhere; max-height: 6rem; overflow: auto; }
  .lengths { width: 100%; border-collapse: collapse; font-size: 0.8rem; font-variant-numeric: tabular-nums; }
  .lengths th { font-weight: 500; text-align: left; color: var(--muted); }
  .lengths td, .lengths th { padding: 0.12rem 0.3rem; border-bottom: 1px solid var(--line); }
  .lengths small { display: block; color: var(--muted); }
  .lengths .off { color: var(--warn); }
  .match { margin: 0 0 0.4rem; padding: 0.1rem 0.45rem 0; border: 1px solid var(--control-line); border-radius: 6px; }
  .match legend { display: flex; gap: 0.3rem; }
  .match legend input { width: 8rem; font-size: 0.8rem; }
  .match legend button { padding: 0 0.35rem; }
  details { font-size: 0.8rem; margin-bottom: 0.3rem; }
  summary { cursor: pointer; color: var(--muted); }
  .hints { list-style: none; margin: 0 0 0.4rem; padding: 0; max-height: 13rem; overflow: auto; font-size: 0.8rem; }
  .hints button { border: none; border-bottom: 1px solid var(--line); background: none; width: 100%; text-align: left; padding: 0.2rem 0.1rem; font-size: 0.8rem; }
  .hints button:hover { background: var(--hover); }
  textarea { box-sizing: border-box; width: 100%; font: inherit; font-size: 0.85rem; resize: vertical; margin-bottom: 0.3rem; }
  .pads { display: block; width: 100%; height: 7rem; margin: 0.2rem 0 0.4rem; border-radius: 6px; background: #17211f; }
  .pads path { fill: #b98a2c; cursor: pointer; }
  .pads path.changed { fill: #7cb342; }
  .pads path.on { fill: #ffe14d; }
  .pads circle { fill: #0c1212; pointer-events: none; }
  .check { display: flex; gap: 0.35rem; align-items: flex-start; font-size: 0.78rem; color: var(--muted); margin-bottom: 0.3rem; }
  .acts { display: flex; flex-wrap: wrap; gap: 0.3rem; margin: 0.4rem 0 0.1rem; }
  .acts button { flex: 1 1 auto; font-size: 0.8rem; padding: 0.2rem 0.5rem; }
</style>
