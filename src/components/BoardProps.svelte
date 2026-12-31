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
  import { LAYER_NAMES, PRESETS, PRINT_NAMES, RULE_FIELDS, TEXT_LAYERS, classesOf, layersOf, mm, snap, toMm, type Layer, type NetClass, type PadEdit, type Pcb, type TextLayer } from '../lib/pcb/types';
  import { footprintOf } from '../lib/pcb/footprints';
  import { padShape } from '../lib/pcb/copper';
  import { outline } from '../lib/pcb/geom';
  import { resized } from '../lib/pcb/tool.svelte';
  import { goalOf, lengthsOf } from '../lib/pcb/length';
  import { pairsOf } from '../lib/pcb/pair';
  import { emc, emcText, groundOf } from '../lib/pcb/emc';
  import { collidingLayers, setLayers } from '../lib/pcb/layers';
  import type { BoardTool } from '../lib/pcb/tool.svelte';

  type Props = { circuit: Circuit; result: Result; id: string; tool: BoardTool; snapshot: () => void; title: Snippet<[text: string, small?: string]>; close: () => void };
  let { circuit, result, id, tool, snapshot, title, close }: Props = $props();
  const pcb = $derived(circuit.pcb!);
  const plain = $derived($state.snapshot(circuit) as Circuit);
  const what = $derived(id.slice(2));
  const track = $derived(id.startsWith('t:') ? pcb.tracks.find((t) => t.id === what) : undefined);
  const via = $derived(id.startsWith('t:') ? pcb.vias.find((v) => v.id === what) : undefined);
  const zone = $derived(id.startsWith('z:') ? pcb.zones.find((z) => z.id === what) : undefined);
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
  const layerName = (l: TextLayer) => tr(l === 'FS' || l === 'BS' ? PRINT_NAMES[l] : LAYER_NAMES[l]);
  /** Changes a class of nets; the power class keeps its width in the design rules. */
  function setClass(c: NetClass, change: Partial<NetClass>) {
    snapshot();
    if (c.id === 'power' && change.track) return void (pcb.rules.power = change.track);
    const own = $state.snapshot(pcb.classes ?? []) as NetClass[];
    pcb.classes = own.some((o) => o.id === c.id) ? own.map((o) => (o.id === c.id ? { ...o, ...change } : o)) : [...own, { ...c, ...change }];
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
    if (c.id !== 'hv' && c.id !== 'power') for (const n of pcb.nets) if (n.cls === c.id) delete n.cls;
  }
  /** One of the classes every board has. */
  const ready = (c: NetClass) => /^(|power|hv)$/.test(c.id);
  const className = (c: NetClass) => (ready(c) ? tr(c.name) : c.name);
  const layers = $derived(layersOf(pcb));
  const len = $derived(track ? toMm(Math.hypot(track.a.x - track.b.x, track.a.y - track.b.y)) : 0);
  const amps = $derived(Math.abs(result.trackI[what] ?? 0));
  const limit = $derived(track ? trackLimit(toMm(track.w), track.layer === '1' || track.layer === '2') : 1);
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
  /** A number field in mm: takes what is typed when it is within the range. */
  function take(e: Event & { currentTarget: HTMLInputElement }, now: number, lo: number, hi: number, set: (mm: number) => void) {
    const v = parseFloat(e.currentTarget.value.replace(',', '.'));
    if (!(v >= lo && v <= hi)) return void (e.currentTarget.value = String(now));
    if (Math.abs(v - now) > 1e-6) snapshot(), set(v);
  }
  const r2 = (x: number) => +x.toFixed(3);
  function changeLayers(n: Pcb['layers']) {
    const c = setLayers($state.snapshot(pcb) as Pcb, n);
    snapshot();
    circuit.pcb = c;
  }
  const gnd = $derived(groundOf(pcb));
  const hints = $derived(id === 'emc' ? emc(plain) : []);
  /** Nets with tracks, pairs first, and how much each is off what it should be as long as. */
  const lengths = $derived.by(() => {
    if (id !== 'lengths') return [];
    const c = $state.snapshot(circuit) as Circuit, pairs = new Set(pairsOf(c.pcb!).flatMap((q) => [q.p.id, q.n.id]));
    return lengthsOf(c).filter((n) => n.tracks).map((n) => { const g = goalOf(c, n.id, 'auto'); return { ...n, off: g ? n.mm - g.mm : undefined, pair: pairs.has(n.id) }; })
      .sort((p, q) => +q.pair - +p.pair || (p.name < q.name ? -1 : 1));
  });
  const lost = $derived(([1, 2, 4] as const).map((n) => collidingLayers(pcb, n)));
</script>

{#snippet num(label: string, now: number, lo: number, hi: number, set: (mm: number) => void)}
  <label class="field">{label}
    <span><input type="text" inputmode="decimal" value={r2(now)} spellcheck="false" autocomplete="off" onchange={(e) => take(e, r2(now), lo, hi, set)} /> mm</span>
  </label>
{/snippet}
{#snippet padNum(label: string, now: number, lo: number, hi: number, set: (pitches: number) => void)}
  <label class="field">{label}
    <span><input type="text" inputmode="decimal" value={r2(toMm(now))} spellcheck="false" autocomplete="off" onchange={(e) => { const v = parseFloat(e.currentTarget.value.replace(',', '.')); if (v >= lo && v <= hi) set(snap(mm(v))); else e.currentTarget.value = String(r2(toMm(now))); }} /> mm</span>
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
  {@render title(tr('Board'), `${r2(toMm(pcb.w))} × ${r2(toMm(pcb.h))} mm`)}
  <div class="grid">
    {@render num(tr('Width'), toMm(pcb.w), 10, toMm(MAX_SIDE), (v) => (circuit.pcb = resized($state.snapshot(pcb) as Pcb, snap(mm(v)), pcb.h)))}
    {@render num(tr('Height'), toMm(pcb.h), 10, toMm(MAX_SIDE), (v) => (circuit.pcb = resized($state.snapshot(pcb) as Pcb, pcb.w, snap(mm(v)))))}
    {@render num(tr('Rounded corners'), toMm(pcb.round ?? 0), 0, 100, (v) => { if (v) pcb.round = snap(mm(v)); else delete pcb.round; })}
    <label class="field wide">{tr('Copper layers')}
      <select value={pcb.layers} data-board-layers onchange={(e) => changeLayers(+e.currentTarget.value as Pcb['layers'])}>
        {#each [1, 2, 4] as const as n, k}<option value={n}>{n === 1 ? tr('1 (bottom only)') : n === 2 ? tr('2 (top and bottom)') : tr('4 (two inside)')}{lost[k] ? tr` – takes ${lost[k]} tracks off` : ''}</option>{/each}
      </select>
    </label>
    <label class="field wide">{tr('Design rules')}
      <select value={preset} onchange={(e) => { const p = PRESETS.find((q) => q.id === e.currentTarget.value); if (p) snapshot(), (pcb.rules = { ...p.rules }); }}>
        {#if !preset}<option value="">{tr('Own')}</option>{/if}
        {#each PRESETS as p}<option value={p.id}>{tr(p.name)}</option>{/each}
      </select>
    </label>
    {#each RULE_FIELDS as [k, label, lo, hi] (k)}{@render num(tr(label), pcb.rules[k], lo, hi, (v) => (pcb.rules[k] = v))}{/each}
  </div>
  <div class="acts">
    <button onclick={() => tool.addCornerHoles()} title={tr('Holes of 3.2 mm for M3 screws, 4 mm from the edges')}>{tr('Holes in the corners')}</button>
    {#if pcb.shape}<button onclick={() => (snapshot(), delete pcb.shape)}>{tr('Plain rectangle again')}</button>{/if}
    <button data-classes onclick={() => tool.openWindow('classes')}>{tr('Net classes…')}</button>
  </div>
  <p class="pins">{tr`${pcb.tracks.length} tracks, ${pcb.vias.length} vias, ${pcb.zones.length} copper areas, ${pcb.nets.length} nets`}</p>
{:else if id === 'classes'}
  {@render title(tr('Net classes'))}
  {#each classesOf(pcb) as c (c.id)}
    <fieldset class="class" data-class={c.id}>
      <legend>
        {#if ready(c)}{className(c)}
        {:else}<input type="text" value={c.name} maxlength="24" aria-label={tr('Name of the class')} onchange={(e) => { const v = e.currentTarget.value.trim(); if (v) setClass(c, { name: v }); else e.currentTarget.value = c.name; }} />{/if}
        {#if pcb.classes?.some((o) => o.id === c.id)}<button class="x" title={ready(c) ? tr('As it was') : tr('Delete')} aria-label={ready(c) ? tr('As it was') : tr('Delete')} onclick={() => dropClass(c)}>{ready(c) ? '↺' : '×'}</button>{/if}
      </legend>
      {#if c.id}
        <div class="grid">
          {@render num(tr('Track'), c.track, pcb.rules.min, 20, (v) => setClass(c, { track: v }))}
          {@render num(tr('Clearance'), c.clear, 0.05, 20, (v) => setClass(c, { clear: v }))}
          {@render num(tr('Via'), c.via, c.drill + 0.05, 10, (v) => setClass(c, { via: v }))}
          {@render num(tr('Hole'), c.drill, 0.1, c.via - 0.05, (v) => setClass(c, { drill: v }))}
        </div>
      {:else}<p class="pins">{tr('As in the design rules of the board')}</p>{/if}
    </fieldset>
  {/each}
  <div class="acts"><button data-add-class onclick={addClass}>{tr('New class')}</button></div>
  {#if pcb.nets.length}
    <div class="nets">{#each pcb.nets as n (n.id)}<span title={n.pins.join(', ')}>{n.name}</span>{@render classField(n)}{/each}</div>
  {/if}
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
      <thead><tr><th>{tr('Net')}</th><th>{tr('Length')}</th><th>{tr('Vias')}</th><th>{tr('Difference')}</th></tr></thead>
      <tbody>
        {#each lengths as n (n.id)}
          <tr data-length-of={n.name}><td>{n.name}</td><td>{n.mm.toFixed(2)} mm</td><td>{n.vias || ''}</td><td class:off={Math.abs(n.off ?? 0) > 1}>{n.off === undefined ? '' : `${n.off > 0 ? '+' : n.off < 0 ? '−' : ''}${Math.abs(n.off).toFixed(2)} mm`}</td></tr>
        {/each}
      </tbody>
    </table>
    <p class="pins">{tr('The difference is that to the other net of the pair, or to the longest net of the class.')}</p>
  {:else}<p class="pins">{tr('No net has tracks yet.')}</p>{/if}
{:else if text}
  {@render title(tr('Text'), layerName(text.layer))}
  <label class="field wide">{tr('Text')}
    <textarea rows="2" maxlength="200" spellcheck="false" data-board-text onkeydown={(e) => e.key === 'Escape' && e.currentTarget.blur()} value={text.text} onfocus={() => snapshot()} oninput={(e) => (text!.text = e.currentTarget.value)}></textarea>
  </label>
  <div class="grid">
    {@render num(tr('Height of capitals'), text.size, 0.5, 50, (v) => (text!.size = v))}
    {@render num(tr('Line thickness'), text.w, 0.08, 10, (v) => (text!.w = v))}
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
  <div class="acts">
    {#if padOf.part.pads}<button data-pads-reset onclick={resetPads}>{tr('As they were')}</button>{/if}
    <button onclick={() => tool.openWindow(padOf!.part!.id)}>{tr`Window of ${padOf.part.id}`}</button>
  </div>
{:else if track}
  {@render title(tr('Track'), tr(LAYER_NAMES[track.layer]))}
  <div class="grid">
    {@render num(tr('Width'), toMm(track.w), pcb.rules.min, 20, (v) => (track!.w = snap(mm(v))))}
    <label class="field">{tr('Layer')}
      <select value={track.layer} onchange={(e) => { snapshot(); track!.layer = e.currentTarget.value as Layer; }}>
        {#each layers as l}<option value={l}>{tr(LAYER_NAMES[l])}</option>{/each}
      </select>
    </label>
  </div>
  <p class="readout">
    <span>{tr('Length')}</span><b>{len.toFixed(2)} mm</b>
    <span>{tr('Voltage')}</span><b>{si(volts ?? 0, 'V')}</b>
    <span>{tr('Current')}</span><b>{si(amps, 'A')}</b>
    <span title={tr('The current that warms this track by 10 °C (IPC-2221, 35 µm copper)')}>{tr('Can carry')}</span><b class:over={amps > limit}>{si(limit, 'A')}</b>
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
  {@render title(tr('Via'))}
  <div class="grid">
    {@render num(tr('Diameter'), toMm(via.d), toMm(via.h) + 0.05, 10, (v) => (via!.d = snap(mm(v))))}
    {@render num(tr('Hole'), toMm(via.h), 0.1, toMm(via.d) - 0.05, (v) => (via!.h = snap(mm(v))))}
  </div>
  <p class="readout"><span>{tr('Voltage')}</span><b>{si(volts ?? 0, 'V')}</b></p>
  {@render netFields()}
{:else if zone}
  {@render title(tr('Copper area'), tr(LAYER_NAMES[zone.layer]))}
  <div class="grid">
    <label class="field">{tr('Net')}
      <select value={zone.net} data-zone-net onchange={(e) => { snapshot(); zone!.net = e.currentTarget.value; }}>
        {#if !net}<option value={zone.net}>{tr('none')}</option>{/if}
        {#each pcb.nets as n}<option value={n.id}>{n.name}</option>{/each}
      </select>
    </label>
    <label class="field">{tr('Layer')}
      <select value={zone.layer} onchange={(e) => { snapshot(); zone!.layer = e.currentTarget.value as Layer; }}>
        {#each layers as l}<option value={l}>{tr(LAYER_NAMES[l])}</option>{/each}
      </select>
    </label>
    <label class="field wide" title={tr('Where areas of two nets overlap, the one with the higher number gets the place')}>{tr('Priority')}
      <input type="number" min="0" max="99" value={zone.top ?? 0} onchange={(e) => { snapshot(); zone!.top = Math.max(0, Math.min(99, Math.round(+e.currentTarget.value) || 0)); }} />
    </label>
  </div>
  <div class="acts">
    <button onclick={() => { tool.picking = zone!.id; close(); }}>{tr('Pick the net on the board')}</button>
    <button onclick={() => (tool.remove([id]), close())}>{tr('Delete')}</button>
  </div>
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
  .class { margin: 0 0 0.4rem; padding: 0.1rem 0.45rem 0; border: 1px solid var(--control-line); border-radius: 6px; }
  .class legend { display: flex; gap: 0.3rem; font-size: 0.8rem; font-weight: 600; }
  .class legend input { width: 8rem; font-size: 0.8rem; }
  .x { padding: 0 0.35rem; line-height: 1.2; }
  .lengths { width: 100%; border-collapse: collapse; font-size: 0.8rem; font-variant-numeric: tabular-nums; }
  .lengths th { font-weight: 500; text-align: left; color: var(--muted); }
  .lengths td, .lengths th { padding: 0.12rem 0.3rem; border-bottom: 1px solid var(--line); }
  .lengths .off { color: var(--warn); }
  .hints { list-style: none; margin: 0 0 0.4rem; padding: 0; max-height: 13rem; overflow: auto; font-size: 0.8rem; }
  .hints button { border: none; border-bottom: 1px solid var(--line); background: none; width: 100%; text-align: left; padding: 0.2rem 0.1rem; font-size: 0.8rem; }
  .hints button:hover { background: var(--hover); }
  .nets { display: grid; grid-template-columns: 1fr 1fr; gap: 0.2rem 0.5rem; align-items: center; max-height: 12rem; overflow: auto; font-size: 0.8rem; }
  .nets span { overflow: hidden; text-overflow: ellipsis; }
  .nets select { font-size: 0.78rem; min-width: 0; }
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
