<script lang="ts">
  // The window of KiCad's libraries: `parts` finds a part by its symbol and puts it on the board or the schematic, with one of
  // the footprints it is meant for and, where one is known, a simulation; `feet` changes the footprint of a part: one of its
  // usual cases, one drawn by the user, or one from the libraries, with a table of which pad is which pin.
  import { tr } from '../lib/i18n';
  import Dialog from './Dialog.svelte';
  import FootView from './FootView.svelte';
  import type { PartInst } from '../lib/circuit';
  import type { KiSymbol } from '../lib/boards/kicad-lib';
  import { feetFor, fetchFootprint, fetchSymbol, find, footList, symbolList, KICAD_TAG, type LibFoot, type LibSymbol } from '../lib/library';
  import { closeLibrary, LIB_FILES, openLibraries, ownLibraries, type OwnLib } from '../lib/library-files';
  import { kindOf } from '../lib/library-models';
  import { libraryPart, plainFootprint, type LibPart } from '../lib/library-part';
  import { PART } from '../lib/parts';
  import { nameOf } from '../lib/parts/names';
  import { caseName, footprintsOf, footprintOf, pinNumbers } from '../lib/pcb/footprints';
  import { dropFootprint, footprintFile, libraryFootprints, onFootprintsChange, FP_FORMAT, type FpFile } from '../lib/pcb/ownfp';
  import { numbered } from '../lib/pcb/footprints';
  import { MM } from '../lib/pcb/types';

  type Props = {
    open: boolean; mode: 'parts' | 'feet'; query?: string; where: 'sch' | 'pcb'; inst?: PartInst;
    /** Puts the part in the circuit shown. */
    onadd: (p: LibPart, name: string) => void;
    /** The footprint chosen for `inst`: an id of its usual cases, or a file. */
    onfoot: (f: string | FpFile) => void;
    onedit: (f: FpFile | null) => void;
    ondraw: () => void;
    /** Library files dropped on the page: opened at once. */
    files?: File[];
  };
  let { open = $bindable(), mode, query = $bindable(''), where, inst, onadd, onfoot, onedit, ondraw, files = $bindable([]) }: Props = $props();

  let symbols = $state.raw<LibSymbol[] | null>(null), feet = $state.raw<LibFoot[] | null>(null), failed = $state(''), only = $state(false), most = $state(80);
  /** Where to look: KiCad's libraries, or files the user opened (Altium's, or single ones of KiCad). */
  let from = $state<'kicad' | 'files'>('kicad'), libs = $state.raw<OwnLib[]>([]), opening = $state(false), picker = $state<HTMLInputElement>();
  const mySymbols = $derived(libs.flatMap((l) => l.symbols)), myFeet = $derived(libs.flatMap((l) => l.feet));
  const symbolsHere = $derived(from === 'files' ? mySymbols : symbols), feetHere = $derived(from === 'files' ? myFeet : feet);
  $effect(() => { if (open) ownLibraries().then((l) => (libs = l)); });
  async function openFiles(files: File[]) {
    if (!files.length) return;
    opening = true; failed = '';
    const r = await openLibraries(files);
    opening = false; libs = r.libs; from = 'files';
    if (r.bad.length) failed = tr`Cannot be read as a library: ${r.bad.join(', ')}`;
  }
  $effect(() => { if (open && files.length) { const f = files; files = []; openFiles(f); } });
  $effect(() => {
    if (!open) return;
    failed = '';
    const no = () => (failed = tr('The list of the library cannot be read. Check the connection to the internet.'));
    footList().then((l) => (feet = l), no);
    if (mode === 'parts') symbolList().then((l) => (symbols = l), no);
  });
  // The search runs a moment after the last key: the list is long.
  let asked = $state('');
  $effect(() => { const q = query; const t = setTimeout(() => ((asked = q), (most = 80)), 120); return () => clearTimeout(t); });
  /** An opened library is shown whole until something is searched. */
  const list = <T extends { name: string; key: string; sim?: string }>(l: T[]) => (from === 'files' && !asked.trim() ? { hits: l.slice(0, most), all: l.length } : find(l, asked, most));
  const found = $derived(mode === 'parts' ? list(only ? (symbolsHere ?? []).filter((s) => s.sim !== 'n') : symbolsHere ?? []) : { hits: [], all: 0 });
  const foundFeet = $derived(mode === 'feet' ? list<LibFoot>(feetHere ?? []) : { hits: [], all: 0 });

  // The part looked at.
  let at = $state.raw<LibSymbol | null>(null), sym = $state.raw<KiSymbol | null>(null), foot = $state.raw<FpFile | null>(null), footId = $state(''), busy = $state(false);
  const mine2 = (id: string) => myFeet.find((f) => `${f.lib}:${f.name}` === id)?.file;
  /** Footprints of the opened libraries: those with the name the symbol gives first. */
  const ownFeet = (s: KiSymbol) => { const n = s.footprint.toLowerCase(), l = myFeet.map((f) => `${f.lib}:${f.name}`), is = (id: string) => !!n && id.toLowerCase().endsWith(`:${n}`); return [...l.filter(is), ...l.filter((id) => !is(id)).slice(0, 200)]; };
  const choices = $derived(!sym ? [] : at && 'read' in at ? ownFeet(sym) : feet ? feetFor(sym, feet) : []);
  let turn = 0;
  const lost = () => (failed = tr('It cannot be read from KiCad\'s server. Check the connection to the internet and try again.'));
  async function look(s: LibSymbol) {
    const me = ++turn;
    at = s; sym = null; foot = null; footId = ''; failed = ''; busy = true;
    if ('read' in s) {
      sym = s.read as KiSymbol; busy = false;
      const named = myFeet.find((f) => f.name.toLowerCase() === s.footprint.toLowerCase());
      if (named) await wear(`${named.lib}:${named.name}`, me);
      return;
    }
    try {
      const got = await fetchSymbol(s.lib, s.name), list = await footList();
      if (me !== turn) return;
      sym = got;
      const first = feetFor(got, list)[0];
      if (first) await wear(first, me);
    } catch { if (me === turn) lost(); } finally { if (me === turn) busy = false; }
  }
  async function wear(id: string, me = ++turn) {
    footId = id; foot = null;
    if (!id) return;
    busy = true;
    try { const f = mine2(id) ?? (await fetchFootprint(id)); if (me === turn) foot = f; } catch { if (me === turn) lost(); } finally { if (me === turn) busy = false; }
  }
  const made = $derived.by(() => { if (!sym || !at || (footId && !foot)) return null; try { return libraryPart(sym, 'read' in at ? kindOf(sym) : at.lib, foot ?? undefined, true); } catch (e) { console.warn(e); return null; } });
  const BADGE: Record<LibSymbol['sim'], [string, string]> = {
    o: ['simulated', 'This is one of the simulator\'s own parts, with its full model.'],
    l: ['approximate', 'An approximate model of its family, made from its pins and its description.'],
    p: ['', ''],
    n: ['no simulation', 'It can be placed and connected, but nothing in it is simulated. A model can be given to it later.'],
  };
  const view = (s: KiSymbol) => {
    const on = s.pins.filter((p) => !p.off), x0 = Math.min(s.body[0], ...on.map((p) => p.at[0])) - 0.6, y0 = Math.min(s.body[1], ...on.map((p) => p.at[1])) - 0.6, x1 = Math.max(s.body[2], ...on.map((p) => p.at[0])) + 0.6, y1 = Math.max(s.body[3], ...on.map((p) => p.at[1])) + 0.6;
    return `${x0} ${y0} ${x1 - x0} ${y1 - y0}`;
  };
  function add() { if (made && at && sym) onadd(libraryPart(sym, 'read' in at ? kindOf(sym) : at.lib, foot ?? undefined).part, at.name); }

  // Changing a footprint.
  type Choice = { key: string; name: string; id?: string; file?: FpFile; lib?: string; mine?: boolean };
  let picked = $state.raw<Choice | null>(null), map = $state<Record<string, string>>({}), version = $state(0);
  $effect(() => onFootprintsChange(() => version++));
  const def = $derived(inst ? PART[inst.type] : undefined);
  /** One of the usual cases as a file, to be drawn or changed. */
  function asFile(f: ReturnType<typeof footprintsOf>[number]): FpFile {
    const num = numbered(def!, f), r = (x: number) => +(x / MM).toFixed(4);
    return { format: FP_FORMAT, version: 1, name: `${f.smd || f.named ? f.name : 'Through-hole'} ${def!.name}`.slice(0, 80), pads: f.pads.map((p, k) => ({ num: num[k], x: r(p.x), y: r(p.y), w: r(p.w), h: r(p.h), shape: p.shape, ...(p.drill && { drill: r(p.drill) }), ...(p.turn && { turn: p.turn }), ...(p.far && { far: true as const }) })), body: f.box.map(r) as FpFile['body'], height: 1.5, pins: Object.fromEntries(f.pads.map((p, k) => [num[k], p.pin])) };
  }
  const usual = $derived(inst ? footprintsOf(inst.type).map((f): Choice => ({ key: `u:${f.id}`, name: tr(caseName(f)), id: f.id, file: asFile(f) })) : []);
  const mine = $derived((void version, libraryFootprints().map((f): Choice => ({ key: `m:${f.id}`, name: f.file.name, file: f.file, mine: true }))));
  const now = $derived(inst ? footprintOf(inst).id : '');
  $effect(() => { if (open && mode === 'feet' && inst) { const own = footprintFile(inst.fp); pick(own ? { key: `m:${inst.fp}`, name: own.name, file: own, mine: mine.some((m) => m.key === `m:${inst!.fp}`) } : usual.find((u) => u.id === now) ?? usual[0]); } });
  function pick(c: Choice) {
    picked = c; failed = '';
    if (!c.file) return;
    const guess = pinNumbers(inst!.type, c.file.pads.every((p) => !p.drill)), ids = def!.pins.map((p) => p.id);
    map = Object.fromEntries([...new Set(c.file.pads.map((p) => p.num))].filter(Boolean).map((n) => [n, c.file!.pins?.[n] ?? guess.get(n) ?? ids.find((i) => i.toLowerCase() === n.toLowerCase()) ?? '']).map(([n, p]) => [n, ids.includes(p) ? p : '']));
  }
  async function pickFoot(f: LibFoot) {
    const key = `k:${f.lib}:${f.name}`, me = ++turn;
    picked = { key, name: f.name, lib: f.lib }; failed = ''; busy = true;
    try { const file = 'file' in f ? (f.file as FpFile) : await fetchFootprint(`${f.lib}:${f.name}`); if (me === turn) pick({ key, name: f.name, lib: f.lib, file }); } catch { if (me === turn) lost(); } finally { if (me === turn) busy = false; }
  }
  const nums = $derived(Object.keys(map).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })));
  const without = $derived(def ? def.pins.filter((p) => !Object.values(map).includes(p.id)) : []);
  const withPins = $derived(picked?.file ? { ...picked.file, pins: Object.fromEntries(Object.entries($state.snapshot(map)).filter(([, p]) => p)) } : null);
  function use() { if (!picked) return; onfoot(picked.id !== undefined ? picked.id : withPins!); open = false; }
</script>

<Dialog title={mode === 'parts' ? tr('Search the libraries') : tr`Footprint of ${inst?.id ?? ''}`} bind:open wide="full">
  <div class="lib">
    <div class="list">
      <!-- svelte-ignore a11y_autofocus -->
      <input type="search" autofocus bind:value={query} data-lib-search aria-label={mode === 'parts' ? tr('Search the libraries') : tr('Search footprints')} placeholder={mode === 'parts' ? tr('Part number, kind or words, e.g. TPS5430 or usb hub') : tr('Case, e.g. SOT-23-5 or QFN 0.5mm')} />
      <div class="from" role="radiogroup" aria-label={tr('Where to look')}>
        <button role="radio" aria-checked={from === 'kicad'} data-from="kicad" onclick={() => (from = 'kicad')}>KiCad</button>
        <button role="radio" aria-checked={from === 'files'} data-from="files" onclick={() => (from = 'files')}>{tr('Altium and own files')}</button>
      </div>
      {#if from === 'files'}
        <div class="libs">
          <button data-open-libs disabled={opening} onclick={() => picker?.click()}>{opening ? tr('Reading…') : tr('Open libraries…')}</button>
          <input type="file" multiple accept={LIB_FILES} hidden bind:this={picker} onchange={(e) => { const f = [...(e.currentTarget.files ?? [])]; e.currentTarget.value = ''; openFiles(f); }} />
          {#each libs as l (l.name)}<span>{l.name}<button aria-label={tr`Close ${l.name}`} onclick={async () => (libs = await closeLibrary(l.name))}>✕</button></span>{/each}
        </div>
      {/if}
      {#if mode === 'parts'}
        <label class="check"><input type="checkbox" bind:checked={only} /> {tr('only parts that work in the simulation')}</label>
      {/if}
      <div class="hits" role="listbox" aria-label={tr('Search results')}>
        {#if mode === 'parts'}
          {#each found.hits as h (h.lib + h.name)}
            <button role="option" aria-selected={at === h} onclick={() => look(h)} ondblclick={() => made && add()}>
              <span><b>{h.name}</b> <i class={h.sim}>{h.sim === 'p' ? '' : tr(BADGE[h.sim][0])}</i></span><small>{h.about || h.lib}</small>
            </button>
          {:else}
            <p class="note">{from === 'files' && !libs.length ? tr('Open .SchLib, .PcbLib or .IntLib files of Altium, or .kicad_sym and .kicad_mod files. They stay in this browser.') : !symbolsHere ? (failed || tr('Reading the list…')) : asked.trim() ? tr('Nothing found. Try fewer words, or draw the part yourself.') : tr`${symbolsHere.length} symbols of KiCad's official libraries. Write what you look for.`}</p>
          {/each}
          {#if found.all > found.hits.length}<button class="more" onclick={() => (most += 200)}>{tr`${found.all - found.hits.length} more…`}</button>{/if}
        {:else}
          {#if !asked.trim() && from === 'kicad'}
            <h3>{tr('Usual cases of this part')}</h3>
            {#each usual as u (u.key)}<button role="option" aria-selected={picked?.key === u.key} onclick={() => pick(u)}><span><b>{u.name}</b>{#if now === u.id} <i class="o">{tr('now')}</i>{/if}</span></button>{/each}
            {#if mine.length}
              <h3>{tr('My footprints')}</h3>
              {#each mine as m (m.key)}<button role="option" aria-selected={picked?.key === m.key} onclick={() => pick(m)}><span><b>{m.name}</b>{#if m.key === `m:${now}`} <i class="o">{tr('now')}</i>{/if}</span><small>{tr`${m.file!.pads.length} pads`}</small></button>{/each}
            {/if}
            <p class="note">{feet ? tr`Write a name to search ${feet.length} footprints of KiCad's official libraries.` : failed || tr('Reading the list…')}</p>
          {:else}
            {#each foundFeet.hits as f (f.lib + f.name)}<button role="option" aria-selected={picked?.key === `k:${f.lib}:${f.name}`} onclick={() => pickFoot(f)}><span><b>{f.name}</b></span><small>{f.lib}</small></button>{:else}<p class="note">{from === 'files' && !libs.length ? tr('Open .SchLib, .PcbLib or .IntLib files of Altium, or .kicad_sym and .kicad_mod files. They stay in this browser.') : feet ? tr('Nothing found. Try fewer words, or draw the footprint yourself.') : tr('Reading the list…')}</p>{/each}
            {#if foundFeet.all > foundFeet.hits.length}<button class="more" onclick={() => (most += 200)}>{tr`${foundFeet.all - foundFeet.hits.length} more…`}</button>{/if}
          {/if}
        {/if}
      </div>
      {#if failed && !at && !picked?.key.startsWith('k:')}<p class="bad" role="alert">{failed}</p>{/if}
      {#if from === 'kicad'}<p class="source">{tr`KiCad libraries ${KICAD_TAG}, CC BY-SA 4.0`}</p>{/if}
    </div>

    <div class="look">
      {#if mode === 'parts'}
        {#if at}
          <h3 class="name">{at.name} <small>{at.lib}</small></h3>
          <p class="about">{at.about}</p>
          <div class="pics">
            <div class="pic paper">{#if sym}<svg class="sym" viewBox={view(sym)} role="img" aria-label={tr('Symbol')}>{@html sym.svg.replace(/ font-size="([\d.]+)"/g, " style='font-size:$1px'")}</svg>{/if}</div>
            <div class="pic">{#if foot || (sym && !footId)}<FootView f={foot ?? plainFootprint(sym!)} />{/if}</div>
          </div>
          {#if sym}
            <label class="foot">{tr('Footprint')}
              <select value={footId} data-lib-foot onchange={(e) => wear(e.currentTarget.value)}>
                {#each choices as c}<option value={c}>{c.replace(/^.*:/, '')}</option>{/each}
                <option value="">{tr('plain rows of holes')}</option>
              </select>
            </label>
          {/if}
          {#if made}
            <p class="sim" data-lib-sim={at.sim}>
              {#if at.sim !== 'p'}<i class={at.sim}>{tr(BADGE[at.sim][0])}</i> {tr(BADGE[at.sim][1])}{#if at.sim === 'l' && made.kind} {tr`Taken for: ${tr(made.kind)}.`}{:else if at.sim === 'o' && 'type' in made.part}{' '}<b>{nameOf(PART[made.part.type])}</b>{/if}
              {:else}{tr('There is nothing in it to simulate: only its pads count.')}{/if}
            </p>
            {#if sym?.datasheet.startsWith('http')}<p><a href={sym.datasheet} target="_blank" rel="noreferrer">{tr('Datasheet')}</a></p>{/if}
          {:else if busy}<p class="note">{tr('Reading it from KiCad\'s server…')}</p>{/if}
          {#if failed}<p class="bad" role="alert">{failed}</p>{/if}
          <div class="row"><button class="main" data-lib-add disabled={!made || busy} onclick={add}>{where === 'sch' ? tr('Put it on the schematic') : tr('Put it on the board')}</button></div>
        {:else}
          <div class="empty">
            <p>{tr('Symbols, footprints and descriptions come from the libraries of the KiCad project. A part found here is kept among your components and goes with your files.')}</p>
            <button onclick={ondraw} data-draw-part>{tr('Draw a part of my own…')}</button>
          </div>
        {/if}
      {:else if picked}
        <h3 class="name">{picked.name} {#if picked.lib}<small>{picked.lib}</small>{/if}</h3>
        <div class="pics one"><div class="pic">{#if picked.file}<FootView f={picked.file} />{/if}</div></div>
        {#if failed}<p class="bad" role="alert">{failed}</p>{/if}
        {#if picked.file && picked.id === undefined}
          <h3>{tr('Which pad is which pin')}</h3>
          <div class="map">
            {#each nums.slice(0, 160) as n (n)}
              <label><b>{n}</b><select value={map[n]} onchange={(e) => (map[n] = e.currentTarget.value)} data-pad-pin={n}><option value="">{tr('not connected')}</option>{#each def!.pins as p}<option value={p.id}>{p.name === p.id ? p.id : `${p.id}: ${tr(p.name)}`}</option>{/each}</select></label>
            {/each}
          </div>
          {#if without.length}<p class="warn">{tr`Pins without a pad: ${without.map((p) => p.id).join(', ')}`}</p>{/if}
        {/if}
        <div class="row">
          <button class="main" data-use-foot disabled={!picked.file || busy} onclick={use}>{tr('Use this footprint')}</button>
          <button data-edit-foot disabled={!withPins || busy} onclick={() => onedit(withPins)}>{tr('Change it in the editor…')}</button>
          <button data-new-foot onclick={() => onedit(null)}>{tr('Draw a new one…')}</button>
          {#if picked.mine}<button onclick={() => { dropFootprint(picked!.key.slice(2)); pick(usual[0]); }}>{tr('Take it off my list')}</button>{/if}
        </div>
      {/if}
    </div>
  </div>
</Dialog>

<style>
  .lib { display: grid; grid-template-columns: minmax(15rem, 1fr) minmax(0, 1.5fr); gap: 1rem; height: min(38rem, calc(100vh - 8rem)); }
  .list { display: flex; flex-direction: column; gap: 0.4rem; min-height: 0; }
  input[type='search'] { padding: 0.4rem 0.6rem; border: 1px solid var(--control-line); border-radius: 6px; background: var(--control); }
  .check { font-size: 0.8rem; display: flex; gap: 0.35rem; align-items: center; }
  .from { display: grid; grid-template-columns: 1fr 1.6fr; }
  .from button { border-radius: 0; font-size: 0.82rem; }
  .from button:first-child { border-radius: 6px 0 0 6px; }
  .from button:last-child { border-radius: 0 6px 6px 0; border-left: none; }
  .from [aria-checked='true'] { background: var(--accent); color: var(--on-accent); }
  .libs { display: flex; flex-wrap: wrap; gap: 0.3rem; font-size: 0.78rem; align-items: center; }
  .libs span { border: 1px solid var(--line); border-radius: 1rem; padding: 0 0.1rem 0 0.5rem; }
  .libs span button { border: none; background: none; padding: 0.1rem 0.35rem; }
  .hits { flex: 1; min-height: 0; overflow-y: auto; border: 1px solid var(--line); border-radius: 6px; padding: 0.25rem; }
  .hits > button { display: block; width: 100%; text-align: left; border: none; background: none; border-radius: 5px; padding: 0.3rem 0.45rem; font-size: 0.84rem; }
  .hits > button:hover { background: var(--hover); }
  .hits > button[aria-selected='true'] { background: color-mix(in srgb, var(--accent) 18%, transparent); }
  .hits small { display: block; color: var(--muted); font-size: 0.74rem; line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hits b { overflow-wrap: anywhere; }
  .hits .more { text-align: center; color: var(--accent); }
  h3 { font-size: 0.82rem; margin: 0.5rem 0.4rem 0.2rem; color: var(--muted); font-weight: 600; }
  .name { font-size: 1rem; color: var(--fg); margin: 0; overflow-wrap: anywhere; }
  .name small { font-weight: 400; color: var(--muted); font-size: 0.8rem; }
  i { font-style: normal; font-size: 0.7rem; padding: 0.05rem 0.4rem; border-radius: 1rem; white-space: nowrap; }
  i:empty { display: none; }
  i.o { background: #2e7d4f; color: #fff; }
  i.l { background: #2b6cb0; color: #fff; }
  i.n { border: 1px solid var(--control-line); color: var(--muted); }
  .note, .source { color: var(--muted); font-size: 0.8rem; margin: 0.4rem; }
  .source { font-size: 0.72rem; margin: 0; }
  .look { min-width: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 0.5rem; }
  .look p { margin: 0; font-size: 0.85rem; }
  .pics { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; flex: 1; min-height: 11rem; }
  .pics.one { grid-template-columns: 1fr; }
  .pic { min-height: 0; min-width: 0; position: relative; }
  .pic > :global(svg) { position: absolute; inset: 0; }
  .sym { width: 100%; height: 100%; border: 1px solid var(--line); border-radius: 6px; fill: none; stroke: currentColor; stroke-width: 0.1; stroke-linecap: round; stroke-linejoin: round; }
  .sym :global(text) { fill: currentColor; stroke: none; }
  .sym :global(.fill) { fill: currentColor; }
  .foot { display: flex; align-items: center; gap: 0.5rem; font-size: 0.85rem; }
  .foot select { flex: 1; min-width: 0; }
  .row { display: flex; flex-wrap: wrap; gap: 0.5rem; }
  .main { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  .main:disabled { opacity: 0.5; }
  .bad { color: var(--error); }
  .warn { color: var(--warn); }
  .map { display: grid; grid-template-columns: repeat(auto-fill, minmax(10.5rem, 1fr)); gap: 0.25rem 0.8rem; max-height: 10rem; overflow-y: auto; font-size: 0.82rem; }
  .map label { display: flex; align-items: center; gap: 0.4rem; }
  .map b { min-width: 2rem; text-align: right; }
  .map select { flex: 1; min-width: 0; padding: 0.15rem 0.3rem; }
  .empty { margin: auto; max-width: 24rem; text-align: center; color: var(--muted); display: flex; flex-direction: column; gap: 0.8rem; align-items: center; }
  @media (max-width: 760px) { .lib { grid-template-columns: 1fr; height: auto; } .hits { max-height: 16rem; } }
</style>
