<script lang="ts">
  import LangPicker from './components/LangPicker.svelte';
  import { beside, raise } from './lib/windows';
  import { lang, setLang, tr } from './lib/i18n';
  import Board from './components/Board.svelte';
  import Schematic from './components/Schematic.svelte';
  import { syncSchematic } from './lib/schematic/layout';
  import type { Place } from './lib/schematic/types';
  import Inspector from './components/Inspector.svelte';
  import MenuBar, { type Menu } from './components/MenuBar.svelte';
  import HelpDialog from './components/HelpDialog.svelte';
  import ImportDialog from './components/ImportDialog.svelte';
  import OfflineDialog from './components/OfflineDialog.svelte';
  import OptionsDialog from './components/OptionsDialog.svelte';
  import BoardTools from './components/BoardTools.svelte';
  import { BoardTool, TOOL_KEYS } from './lib/pcb/tool.svelte';
  import { drcMessages } from './lib/pcb/drc-text';
  import { offBoard } from './lib/pcb/footprints';
  import { mm, snap } from './lib/pcb/types';
  import PartsPanel from './components/PartsPanel.svelte';
  import type { Params } from './lib/parts/types';
  import ScopeDock from './components/ScopeDock.svelte';
  import HdlPane from './components/HdlPane.svelte';
  import ProgramPane from './components/ProgramPane.svelte';
  import Ide, { type Slots, type Tool } from './components/Ide.svelte';
  import PinStates from './components/PinStates.svelte';
  import ExportCodeDialog from './components/ExportCodeDialog.svelte';
  import { into } from './lib/into';
  import { circuitNets } from './lib/nets';
  import { nameOf } from './lib/parts/names';
  import Dock, { type Panel } from './components/Dock.svelte';
  import Problems from './components/Problems.svelte';
  import SaveDialog from './components/SaveDialog.svelte';
  import BomDialog from './components/BomDialog.svelte';
  import FabDialog from './components/FabDialog.svelte';
  import Lessons from './components/Lessons.svelte';
  import { LESSONS, loadLessons, saveLessons, type Lesson } from './lib/lessons';
  import StepDialog from './components/StepDialog.svelte';
  import LibraryDialog from './components/LibraryDialog.svelte';
  import FootprintEditor from './components/FootprintEditor.svelte';
  import PartEditor from './components/PartEditor.svelte';
  import { addFootprint, type FpFile } from './lib/pcb/ownfp';
  import { addParts } from './lib/partfile';
  import type { PartFile } from './lib/partfile/format';
  import type { LibPart } from './lib/library-part';
  import { LIB_FILES } from './lib/library-names';
  import { fits } from './lib/pcb/footprints';
  import { pinoutNote } from './lib/pcb/variants';
  import GerberDialog from './components/GerberDialog.svelte';
  import SyncDialog from './components/SyncDialog.svelte';
  import AnalysisDialog from './components/AnalysisDialog.svelte';
  import ImpedanceDialog from './components/ImpedanceDialog.svelte';
  import StackDialog from './components/StackDialog.svelte';
  import HistoryDialog from './components/HistoryDialog.svelte';
  import { open as openVersion } from './lib/versions';
  import { units } from './lib/units.svelte';
  import { MAX_PANES, MAX_TRACES, defaultSpan, exists, newPane } from './lib/scopes';
  import Start from './components/Start.svelte';
  import Palette, { type Command } from './components/Palette.svelte';
  import ZoomBox from './components/ZoomBox.svelte';
  import { type Mend } from './lib/mend';
  import { OVERLAYS } from './lib/overlays';
  import { TOOLS } from './lib/pcb/tool.svelte';
  import TopBar from './components/TopBar.svelte';
  import Navigator from './components/Navigator.svelte';
  import type { DropItem } from './components/Drop.svelte';
  import { logicLevels, planLogic } from './lib/levels';
  import { PART } from './lib/parts';
  import { Sim, emptyResult, viewOf, type Result } from './lib/simulate';
  import { beeping } from './lib/parts/multimeter';
  import { takePcb, type Clip } from './lib/clipboard';
  import { NAME, numbered, renameBoth } from './lib/rename';
  import PartsTable from './components/PartsTable.svelte';
  import { wiringHints } from './lib/hints';
  import { ercMessages, toggleNc } from './lib/schematic/erc';
  import { diagnose, type Msg } from './lib/messages';
  import { fromLink, WIRE_COLORS } from './lib/share';
  import { emptyDoc, type Circuit, type PartInst, type Doc, type Pt } from './lib/circuit';
  import { placeNew, nearestFree } from './lib/place';
  import { swapLegs } from './lib/swap';
  import { EXAMPLES, example, isExample } from './lib/examples';
  import { BOARD_FILES } from './lib/boards';
  import { restoreAutosave } from './lib/files';
  import { FileActions, hasFiles } from './lib/file-actions.svelte';
  import { si } from './lib/parts/format';
  import { backdrop } from './lib/backdrops';
  import { loadSettings, saveSettings, shownView, type Settings } from './lib/settings';
  import { tick, untrack } from 'svelte';
  import { History, buzz, click } from './lib/editor';
  import { toPng, type Picture } from './lib/image';
  import { shortcut, type Shortcuts } from './lib/shortcuts';

  /** What the first visit starts with (fetched in main.ts before the page shows). */
  let { first }: { first: Doc } = $props();
  // A project in the link wins; without one the last autosaved project comes back (also when the link is damaged); the
  // first visit gets a working example.
  const byLink = location.hash.length > 1, linked = byLink ? fromLink(location.hash) : null;
  let doc = $state<Doc>(linked ?? (restoreAutosave() ?? untrack(() => first)));
  let settings = $state(loadSettings());
  /** The board and the schematic are two circuits of their own: the one that is shown is what the page works on. */
  const shown = $derived(shownView(settings));
  const schematic = $derived(shown === 'sch');
  const circuit = $derived(schematic ? doc.sch : doc.pcb);
  let selected = $state<string | null>(null);
  let editing = $state<{ id: string; x: number; y: number } | null>(null);
  /** Property windows pinned open (they stay until closed, and can be moved). */
  let pinned = $state<{ id: string; x: number; y: number; key: number; sch: boolean }[]>([]);
  let pins = 0;
  /** Something a property window can show: a part, a wire, a net, or a piece of the board. */
  const editable = (id: string) => (id === 'group' && group.length > 1) || !!PART[circuit.parts.find((p) => p.id === id)?.type ?? ''] || circuit.wires.some((w) => w.id === id) || (/^[nt]:/.test(id) && exists(circuit, id)) || (!!circuit.pcb && (id === 'board' || id === 'classes' || id === 'lengths' || id === 'emc' || id === 'tear' || id === 'rules' || (id.startsWith('p:') && circuit.parts.some((p) => p.id === id.slice(2, id.lastIndexOf('.')))) || [...circuit.pcb.zones.map((z) => `z:${z.id}`), ...(circuit.pcb.rooms ?? []).map((r) => `r:${r.id}`), ...(circuit.pcb.texts ?? []).map((t) => `s:${t.id}`), ...(circuit.pcb.cuts ?? []).map((k) => `c:${k.id}`)].includes(id)));
  $effect.pre(() => void (units.mil = settings.units === 'mil'));
  let optionsOpen = $state(false);
  let helpOpen = $state(false);
  let offlineOpen = $state(false);
  let saveOpen = $state(false);
  let bomOpen = $state(false);
  let fabOpen = $state(false), stepOpen = $state(false);
  let gerberOpen = $state(false);
  // The libraries, and the editors of footprints and parts.
  let libOpen = $state(false), libMode = $state<'parts' | 'feet'>('parts'), libQuery = $state(''), libFor = $state(''), libFiles = $state.raw<File[]>([]);
  let fpOpen = $state(false), fpFile = $state.raw<FpFile | null>(null), partOpen = $state(false), partTab = $state<'symbol' | 'foot' | 'model'>('symbol'), partFile = $state.raw<PartFile | null>(null), partFoot = $state.raw<FpFile | null>(null), partFor = $state('');
  function openLibrary(mode: 'parts' | 'feet', query = '', id = '') { libMode = mode; libQuery = query; libFor = id; libOpen = true; }
  /** A part of the library or of the editor, put in the circuit that is shown. */
  function addLibrary(p: LibPart, name: string) {
    if ('file' in p) add(addParts([p.file])[0].type);
    else add(p.type, null, p.params, p.fp);
    libOpen = false;
    files.tell(tr`Added ${name}`);
  }
  /** The footprint chosen in the library or drawn: for the part being edited, or for a part of the board. */
  function takeFoot(f: string | FpFile) {
    if (partOpen) { if (typeof f !== 'string') partFoot = f; return; }
    const inst = circuit.parts.find((p) => p.id === libFor), fp = typeof f === 'string' ? f || undefined : addFootprint(f);
    if (!inst || (fp && !fits(inst.type, fp))) return;
    const was = $state.snapshot(inst) as PartInst, note = pinoutNote(was, { ...was, fp }, () => true);
    if (schematic) { snapshot(); if (fp) inst.fp = fp; else delete inst.fp; delete inst.pads; }
    else if (!tool.change(inst.id, { fp })) tool.change(inst.id, { fp, ...nearestFree(circuit, { ...inst, fp }, 8), id: inst.id }, true);
    if (note) files.tell(note, true);
  }
  function editPart(id: string, tab: typeof partTab) { partFile = (PART[circuit.parts.find((p) => p.id === id)?.type ?? '']?.imported?.file as PartFile) ?? null; partFor = id; partTab = tab; partOpen = true; editing = null; }
  function drawPart() { partFile = null; partFor = ''; partTab = 'symbol'; libOpen = false; partOpen = true; }
  function savePart(f: PartFile) {
    const def = addParts([f])[0], old = circuit.parts.find((p) => p.id === partFor)?.type;
    if (!old) return void add(def.type);
    // Every part of the old kind, on the board and on the schematic, becomes the new one.
    snapshot();
    for (const c of [doc.pcb, doc.sch]) for (const p of c.parts) if (p.type === old) (p.type = def.type), (p.p = { ...def.defaults }), delete p.pads;
    if (old !== def.type) files.removeType(old);
    files.tell(tr`Changed ${def.name}`);
  }
  let syncOpen = $state(false), tableOpen = $state(false);
  /** The symbols selected together on the schematic. */
  let schGroup = $state<string[]>([]);
  function pick(ids: string[]) {
    if (schematic) return board?.pick?.(ids);
    tool.group = ids.length > 1 ? ids : [];
    selected = ids.length === 1 ? ids[0] : null;
  }
  /** Parts get other names, on the board and on the schematic. */
  function rename(map: ReadonlyMap<string, string>) {
    if (!map.size) return;
    snapshot();
    const d = renameBoth(copy(), schematic ? 'sch' : 'pcb', map), to = (id: string) => map.get(id) ?? id, ids = group.map(to);
    (doc.pcb = d.pcb), (doc.sch = d.sch);
    if (selected) selected = to(selected);
    if (editing) editing = { ...editing, id: to(editing.id) };
    pinned = pinned.map((w) => (w.sch === schematic ? { ...w, id: to(w.id) } : w));
    programFor = to(programFor);
    programs = programs.map((p) => ({ ...p, id: to(p.id) }));
    if (ids.length > 1) pick(ids);
  }
  /** One part gets another name; what is wrong, when it cannot have it. */
  function renameOne(id: string, to: string): string | undefined {
    if (to === id) return;
    if (!NAME.test(to)) return tr('A name starts with a letter and has letters, digits and _ only.');
    if (circuit.parts.some((p) => p.id === to)) return tr`There is a ${to} already.`;
    rename(new Map([[id, to]]));
  }
  function numberAgain() {
    const map = numbered(plain);
    rename(map);
    files.tell(map.size ? tr`${map.size} parts have new names.` : tr('The parts are numbered in order already.'));
  }
  /** What was copied last, and where from. */
  let clip = $state.raw<Clip | null>(null);
  function clipboard(what: 'copy' | 'cut' | 'paste' | 'twice'): boolean {
    const put = (c: Clip) => {
      if (c.kind !== (schematic ? 'sch' : 'pcb')) return files.tell(c.kind === 'sch' ? tr('That was copied on the schematic: paste it there.') : tr('That was copied on the board: paste it there.'), true);
      if (schematic) board?.paste?.(c);
      else tool.paste(c, shown === '2d' ? tool.mouseAt : { x: tool.mouseAt.x + 2, y: tool.mouseAt.y + 2 }, shown === '2d');
    };
    if (what === 'paste') return clip ? (put(clip), true) : false;
    const got = schematic ? (board?.copyOut?.() ?? null) : takePcb(plain, group.length ? group : selected ? [selected] : []);
    if (!got) return false;
    if (what === 'twice') return put(got), true;
    clip = got;
    if (what === 'cut') remove();
    else files.tell(tr('Copied: Ctrl+V puts it where the mouse is.'));
    return true;
  }
  let ohmsOpen = $state(false);
  let analysisOpen = $state(false);
  let stackOpen = $state(false);
  let stackTab = $state<'stack' | 'vias'>('stack');
  let historyOpen = $state(false);
  /** The view on the stage (2D, 3D board or schematic); the schematic view also has its own keys and actions. */
  let board = $state<{ resetView(): void; pick?(ids: string[]): void; copyOut?(): Clip | null; paste?(c: Clip): void; zoom?(k: number): void; level?(): number; cancel(): boolean | void; gridAt(x: number, y: number): Pt | null; spot?(type: string, at?: Pt | null): Place | undefined; onSheet?(): string; key?(e: KeyboardEvent): boolean; focus?(id: string, at?: Pt, close?: boolean): void; rotate?(): void; remove?(): void; exportPicture?(): Picture; exportPng?(): string | undefined }>();
  const onedit = (id: string, x: number, y: number) => {
    // The layer stack has a large window of its own.
    if (id === 'stack' || id === 'vias') return (stackTab = id), (stackOpen = true), (editing = null), undefined;
    // A part whose window is pinned already: that one comes to the front (it may be a tab behind another).
    if (pinned.some((w) => w.id === id && w.sch === schematic)) return (raise(`part:${id}`), (editing = null));
    editing = { id, x, y };
  };
  $effect(() => void (tool.emcOpen = editing?.id === 'emc' || pinned.some((w) => w.id === 'emc')));
  const edits = new History();
  /** Whether there is something to redo (for the Edit menu). */
  let canRedo = $state(false), canUndo = $state(false);

  // Each of the two circuits has its own simulation. The one that is shown runs all the time: every frame moves its
  // simulated time forward by (frame time × speed); the other one waits.
  const sims = { pcb: new Sim(), sch: new Sim() };
  const sim = $derived(schematic ? sims.sch : sims.pcb);
  // A microcontroller's emulator loads after the circuit: once it is there the boards boot, and the view follows.
  for (const s of Object.values(sims)) s.onMcuReady = () => s === sim && refresh();
  /** The boards that take a program: microcontrollers and the FPGA. Two of the same kind are told apart by their names. */
  const programmable = $derived.by(() => {
    const all = circuit.parts.filter((p) => PART[p.type]?.program);
    return all.map((p) => ({ id: p.id, title: nameOf(PART[p.type]) + (all.some((q) => q !== p && q.type === p.type) ? ` · ${p.id}` : '') }));
  });
  /** Those whose program can be saved as a file (File → Export code to…): not the FPGA, which has its own. */
  const coded = $derived(programmable.filter((b) => PART[circuit.parts.find((p) => p.id === b.id)!.type].program !== 'hdl'));
  /** The Program panes, by board: they hold the text being written. */
  const panes = $state<Record<string, any>>({}); // (ProgramPane or HdlPane: only the first is exported from)
  /** The board whose code is to be exported; '' while that window is closed. */
  let exporting = $state('');
  function openExportCode() {
    for (const b of coded) programOf(b.id);
    exporting = coded.some((b) => b.id === current.id) ? current.id : coded[0].id;
  }
  /** Their Program windows: floating or docked beside the board; `open`: shown, for a docked one folded out. One not shown
   *  anywhere stays here too, so that unsent text is not lost when the big Program view closes. */
  let programs = $state<{ id: string; docked: boolean; open: boolean }[]>([]);
  /** The board chosen in the big Program view. */
  let programFor = $state('');
  const coding = $derived(settings.view === 'code' && programmable.length > 0);
  const current = $derived(programmable.find((b) => b.id === programFor) ?? programmable[0]);
  /** Whether the board or the schematic has anything to program: they are two circuits, each with its own programs. */
  const takes = (c: Circuit) => c.parts.some((p) => PART[p.type]?.program);
  /** Shows a view; the programs are those of the circuit that was shown. */
  function show(v: Settings['view']) {
    if (v === 'code') {
      if (!programmable.length) return;
      settings.codeSch = schematic;
      tool.pick('select');
    }
    settings.view = v;
  }
  // Nothing left to program: back to the board or the schematic.
  $effect.pre(() => {
    if (settings.view === 'code' && !programmable.length) settings.view = shown;
  });
  function programOf(id: string) {
    if (!programs.some((p) => p.id === id)) programs.push({ id, docked: false, open: false });
    return programs.find((p) => p.id === id)!;
  }
  $effect(() => {
    if (coding) for (const b of programmable) untrack(() => programOf(b.id));
  });
  /** Shows a board's program; also brings back a window that was minimized. In a window it opens beside the others, or
   *  as a tab of the one it was chosen in (`from`); docked it takes the place of that one. */
  async function openProgram(id: string, from?: string) {
    if (coding) return void (programFor = id);
    const [p, old] = [programOf(id), programs.find((q) => q.id === from)];
    const mate = old ?? programs.find((q) => q !== p && q.open && !q.docked && programmable.some((b) => b.id === q.id));
    const fresh = !p.open;
    if (fresh && !p.docked) p.docked = old ? old.docked : settings.programDocked;
    if (old?.docked && p.docked) old.open = false;
    p.open = true;
    await tick();
    if (fresh && !p.docked && mate && !mate.docked) beside(`program:${id}`, `program:${mate.id}`, !!old);
    raise(`program:${id}`);
  }
  const closeProgram = (id: string) => (programs = programs.filter((p) => p.id !== id));
  function dockProgram(id: string) {
    const p = programOf(id);
    settings.programDocked = p.docked = !p.docked;
    p.open = true;
  }
  /** Where the docked and the big programs are shown. A program stays one element, so that unsent text is not lost: it
   *  moves into its slot, and back when that goes. */
  const slots = $state<Record<string, HTMLElement | null>>({});
  /** The same in the big Program view (Ide.svelte): the code of each board, and the panels that the chosen one fills. */
  let codes = $state<Record<string, HTMLElement | null>>({});
  let tools = $state<Slots>({});
  let ide = $state<{ show(t: Tool): void }>();
  /** The panels docked on the right side of the board. */
  const docked: Panel[] = $derived([
    { id: 'panel', title: tr('Components'), open: settings.panel, show: tr('Show components'), hide: tr('Hide components'), toggle: () => (settings.panel = !settings.panel), body: parts },
    ...(coding ? [] : programmable).flatMap((b): Panel[] => {
      // Once one program is docked, every board has its tab.
      const p = programs.find((q) => q.id === b.id && (q.open || q.docked));
      if (p ? !p.docked : !settings.programDocked || !programs.some((q) => q.docked && programmable.some((o) => o.id === q.id))) return [];
      const one = programmable.length === 1;
      return [{ id: `program:${b.id}`, title: one ? tr('Program') : b.title, open: !!p?.open, show: one ? tr('Show program') : tr`Show program: ${b.title}`, hide: one ? tr('Hide program') : tr`Hide program: ${b.title}`, toggle: () => (p ? (p.open = !p.open) : openProgram(b.id)), body: program, wide: true }];
    }),
  ]);
  let result = $state.raw<Result>(emptyResult());
  /** A program stands at a breakpoint or a step, and the time with it. */
  let halted = $state(false);
  let failed = $state(false);
  function refresh() {
    try {
      result = sim.read();
      halted = sim.halted;
    } catch (e) {
      console.error(e);
      failed = true;
    }
  }
  function guard(f: () => void) {
    try {
      f();
      failed = false;
    } catch (e) {
      console.error(e);
      failed = true;
    }
  }
  /** The shown circuit as plain data, copied when it changes (not at every simulation update). */
  const plain = $derived($state.snapshot(circuit) as Circuit);
  /** What the simulation was last loaded with: a value being typed on a keypad does not reload it. */
  const loaded = { pcb: '', sch: '' };
  $effect(() => {
    // Without the scope panes: they do not change the circuit.
    const { scopes: _, ...now } = plain;
    const which = schematic ? 'sch' : 'pcb', key = JSON.stringify(now, (k, v) => (k === 'entry' ? undefined : v));
    if (key !== loaded[which]) (loaded[which] = key), guard(() => sim.load(now));
    refresh();
  });
  /** Simulated seconds per second when the computer cannot keep the chosen speed, measured over the last second. */
  let slowed = $state<number | null>(null);
  $effect(() => {
    let last = performance.now();
    let n = 0;
    let since = last, asked = 0;
    let raf = requestAnimationFrame(function tick(now) {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!settings.running || failed) return;
      sim.statPatience = 500;
      sim.statWindow = 0.5 * settings.speed; // readouts of changing values: over the last half second
      // The simulation gets a part of each frame, the rest is for drawing and the mouse.
      guard(() => sim.advance(dt * settings.speed, 400, Math.max(10, 600 * dt)));
      asked += dt * settings.speed;
      if (now - since > 1000) {
        const part = 1 - sim.missed / asked;
        slowed = part < 0.9 ? part * settings.speed : null;
        (since = now), (asked = sim.missed = 0);
      }
      if (++n % 2 === 0) refresh(); // 30 updates a second are enough for the screen
    });
    return () => cancelAnimationFrame(raf);
  });
  /** Run or pause; a program that stands in the debugger goes on. */
  function toggleRunning() {
    if (halted) sim.resume();
    settings.running = halted || !settings.running;
  }
  const resetSim = () => (guard(() => sim.reset()), refresh());
  // Buzzers beep while they sound; a relay clicks when it switches over.
  let relays: Record<string, number> = {};
  $effect(() => {
    const st = Object.entries(result.state);
    const sound = settings.sound && settings.running;
    // A multimeter on continuity beeps while its probes touch.
    const meters = circuit.parts.some((p) => p.type === 'multimeter' && p.p.mode === 'CONT' && beeping(p.p, viewOf(result, p)));
    buzz(sound && (meters || st.some(([, s]) => s.sounding)));
    const now = Object.fromEntries(st.filter(([, s]) => 'on' in s).map(([id, s]) => [id, s.on]));
    if (sound && Object.entries(now).some(([id, on]) => id in relays && relays[id] !== on)) click();
    relays = now;
  });
  // Logic levels of the nets: for the voltage overlay and scopes showing logic channels, worked out only while one is shown.
  const wantLogic = $derived(settings.showVoltage || settings.showWarnings || !!circuit.scopes?.some((p) => p.logic));
  const logicPlan = $derived(wantLogic ? planLogic(plain) : null);
  const levels = $derived(logicPlan ? logicLevels(logicPlan, result, settings.logicDefault) : null);
  let overlaysOpen = $state(false);

  // Diagnostics are shown in the hover tips of the parts they are about; the board's design rules are among them.
  const wiring = $derived(wiringHints(plain));
  /** The board while the schematic is shown (the tools keep pointing at a board). */
  const board0 = $derived($state.snapshot(doc.pcb) as Circuit);
  const rules = $derived(schematic ? ercMessages(plain) : drcMessages(plain));
  const messages = $derived([...diagnose(plain, result, wiring), ...rules]);
  /** A problem picked in the list: select its wire (on the board) or part and bring it into view. */
  async function showProblem(m: Msg) {
    const id = (schematic ? m.part : (m.track ? `t:${m.track}` : (m.wire ?? m.part))) ?? null;
    selected = id;
    editing = null;
    await tick();
    if (id || m.at) board?.focus?.(id ?? '', m.at);
  }

  $effect(() => saveSettings($state.snapshot(settings)));
  // The language: set before the first drawing in main.ts, then as chosen in Options.
  $effect.pre(() => void setLang(settings.lang));
  $effect.pre(() => void (document.documentElement.lang = lang()));

  // V: the board in 2D ↔ 3D; P: the schematic ↔ the board. From the schematic both go back to the board as it was
  // last shown (2D or 3D).
  $effect(() => {
    if (settings.view === '2d' || settings.view === '3d') settings.layer = settings.view;
  });
  /** Another look at the circuit: in the Program view its preview changes, and with the schematic the programs too. */
  function lookAt(v: '2d' | '3d' | 'sch') {
    if (!coding) return void (settings.view = v);
    if (!takes(v === 'sch' ? doc.sch : doc.pcb)) return;
    settings.preview = 'view';
    settings.codeSch = v === 'sch';
    if (v !== 'sch') settings.layer = v;
  }
  const toggleLayer = () => lookAt(schematic ? settings.layer : shown === '3d' ? '2d' : '3d');
  const toggleSchematic = () => lookAt(schematic ? settings.layer : 'sch');
  // The Program view shows its board from near, again when another one is chosen.
  $effect(() => {
    const id = coding && current.id;
    if (board && id && !schematic) untrack(() => board!.focus?.(id, undefined, true));
  });
  const nets = $derived(coding ? circuitNets(plain) : new Map());
  // The schematic shows how the programs set the boards' pins.
  const pinStates = $derived.by(() => {
    if (!schematic) return;
    void result;
    return new Map(programmable.flatMap((b) => Object.entries(sim.pinModes(b.id)).map(([pin, m]): [string, string] => [`${b.id}.${pin}`, m])));
  });
  $effect(() => {
    if (!schematic) return;
    // Every part has its symbol, and no symbol is left of a part that went.
    const next = syncSchematic(plain, board?.onSheet?.() ?? '');
    if (JSON.stringify(next) !== JSON.stringify(plain.sch)) doc.sch.sch = next;
  });
  // The other view shows other things: windows and selection end with a change of view.
  let shownSch: boolean | undefined;
  $effect.pre(() => {
    if (shownSch !== undefined && shownSch !== schematic) (selected = null), (editing = null), (programs = []), tool.cancel();
    shownSch = schematic;
  });

  // Theme: the colors are CSS variables switched by `data-theme` on the page (see app.css).
  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  let osDark = $state(systemDark.matches);
  $effect(() => {
    const on = (e: MediaQueryListEvent) => (osDark = e.matches);
    systemDark.addEventListener('change', on);
    return () => systemDark.removeEventListener('change', on);
  });
  const dark = $derived(settings.theme === 'dark' || (settings.theme === 'system' && osDark));
  $effect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  });
  // Background of the 2D board (the 3D view takes the setting itself).
  $effect(() => {
    document.documentElement.style.setProperty('--backdrop', backdrop(settings.backdrop).stage[dark ? 1 : 0]);
  });

  function snapshot(json?: unknown) {
    // Called as an event handler too (e.g. a slider's focus): then the argument is the event.
    edits.push(typeof json === 'string' ? json : JSON.stringify(doc));
    (canRedo = false), (canUndo = true);
  }
  function restore(d: Doc) {
    doc.pcb = d.pcb;
    doc.sch = d.sch;
    selected = null;
    editing = null;
    tool.group = [];
  }
  /** Undo / redo: the current project goes to the other stack, the one from the stack comes back. */
  function step(back: boolean) {
    const now = JSON.stringify(doc);
    const s = back ? edits.undo(now) : edits.redo(now);
    (canRedo = edits.canRedo), (canUndo = edits.canUndo);
    if (s !== undefined) restore(JSON.parse(s));
  }
  const doUndo = () => step(true);
  const doRedo = () => step(false);

  /** Adds a part at the first free spot, or with its first leg at `at` (dropped from the components panel). */
  function add(type: string, at?: { x: number; y: number } | null, params: Params = {}, fp?: string) {
    snapshot();
    const inst = placeNew(circuit, type, params, settings.smd);
    if (fp !== undefined && (inst.fp ?? '') !== fp) {
      if (fp) inst.fp = fp; else delete inst.fp;
      Object.assign(inst, nearestFree(circuit, inst, 12) ?? {});
    }
    if (schematic) {
      // Its symbol goes where it was dropped (or in the middle of the view).
      const p = board?.spot?.(type, at);
      if (p && circuit.sch) {
        circuit.sch.at[inst.id] = p;
        const on = board?.onSheet?.();
        if (on) (circuit.sch.on ??= {})[inst.id] = on;
      }
    } else if (at) {
      // Where it was dropped, or the nearest spot there where it is not in the way of another part.
      const g = offBoard(type) ? 1 : mm(settings.grid), on = (v: number) => snap(Math.round(v / g) * g);
      const there = nearestFree(circuit, { ...inst, x: on(at.x), y: on(at.y) }, 4, g);
      if (there) Object.assign(inst, { x: there.x, y: there.y });
    }
    circuit.parts.push(inst);
    const far = !!at && Math.hypot(inst.x - at.x, inst.y - at.y) > 3;
    selected = inst.id;
    if (tool.tool !== 'select') tool.pick('select'), (selected = inst.id);
    if (offBoard(type) && (!at || far) && !schematic) tick().then(() => board?.resetView()); // it stands outside the board
  }
  function drop(e: DragEvent) {
    const type = e.dataTransfer?.getData('application/x-part');
    if (!type || !PART[type]) return;
    e.preventDefault();
    // A search hit brings its model; only known parameters with allowed values are taken.
    let params: Params = {};
    try {
      const got = JSON.parse(e.dataTransfer?.getData('application/x-part-params') || '{}');
      params = Object.fromEntries(Object.entries(PART[type].params).filter(([k, spec]) => 'options' in spec && spec.options.some(([o]) => o === got?.[k])).map(([k]) => [k, got[k]]));
    } catch {}
    add(type, board?.gridAt(e.clientX, e.clientY), params);
  }
  const rotate = () => {
    if (schematic) return board?.rotate?.();
    const p = circuit.parts.find((p) => p.id === selected);
    if (p && !tool.change(p.id, { rot: (p.rot + 1) % 4 })) files.tell(tr('There is no room to turn it here.'), true);
  };
  /** Turns a part with two legs round, so that they change places. */
  function swap(id: string) {
    const before = copy();
    snapshot();
    if (!swapLegs(circuit, id)) (restore(before), files.tell(tr('Its pads lie unevenly, so it cannot be turned round in place.'), true));
    selected = id;
  }
  /** The "Fix it" button of a problem. */
  function mend(m: Mend) {
    if (m.kind !== 'nc' && m.kind !== 'set') return tool.mend(m);
    snapshot();
    if (m.kind === 'nc') return toggleNc(circuit.sch!, m.pins);
    const inst = circuit.parts.find((p) => p.id === m.part);
    if (inst) Object.assign(inst.p, m.p);
    if (m.reset) tick().then(resetSim);
  }
  /** A double click on something: a microcontroller opens its program, anything else its window. */
  const onopen = (id: string, x: number, y: number) => {
    selected = id;
    if (PART[circuit.parts.find((p) => p.id === id)?.type ?? '']?.program) return openProgram(id);
    onedit(id, x, y);
  };
  function remove() {
    if (schematic) return board?.remove?.();
    const ids = tool.group.length ? tool.group : selected && selected !== 'board' ? [selected] : [];
    tool.remove(ids);
    selected = null;
  }
  /** Next wire color for the selected wire (key C). */
  function recolor() {
    const w = circuit.wires.find((w) => w.id === selected);
    if (!w) return;
    snapshot();
    w.color = WIRE_COLORS[(WIRE_COLORS.indexOf(w.color) + 1) % WIRE_COLORS.length];
  }
  /** Shows a part, wire or net in the scopes: in pane `pane`, or in a new pane (the last one once there are
   *  MAX_PANES). */
  function viewInScope(target: string, pane?: number) {
    snapshot();
    const panes = circuit.scopes ?? [];
    const into = pane ?? (panes.length >= MAX_PANES ? panes.length - 1 : undefined);
    const p = into === undefined ? undefined : panes[into];
    if (!p) panes.push(newPane(target, defaultSpan(circuit, settings.speed)));
    else if (!p.traces.includes(target)) p.traces = [...p.traces, target].slice(-MAX_TRACES);
    circuit.scopes = panes;
    editing = null;
  }
  /** The open project as plain data. */
  const copy = () => $state.snapshot(doc) as Doc;
  // Files, the link, autosave and version history.
  const files = new FileActions({
    doc: copy,
    circuit: () => plain,
    replace: (d) => {
      snapshot();
      restore(d);
      // Another project: windows and measurements of the old one's parts would pass to parts of the same names.
      (pinned = []), (programs = []), (exporting = ''), (starting = false);
      guard(() => Object.values(sims).forEach((s) => s.reset()));
    },
    resetView: () => board?.resetView(),
    picture: pictureOf,
    viewName: () => viewName,
    openLibraries: (f) => { libFiles = f; openLibrary('parts'); },
    showSchematic: () => { settings.view = 'sch'; },
    showImported: () => {
      settings.panel = true;
      settings.closedGroups = settings.closedGroups.filter((g) => g !== 'Imported');
    },
  });
  if (byLink && !linked) files.badLink();
  /** The drawing tools of the board. */
  const tool = new BoardTool({
    circuit: () => doc.pcb,
    plain: () => (schematic ? board0 : plain),
    settings: () => settings,
    snapshot,
    select: (id) => (selected = id),
    selected: () => selected,
    tell: (text, error) => files.tell(text, error),
    replace: (c) => (doc.pcb = c),
    look: (p) => board?.focus?.('', p),
    edit: (id, at) => onedit(id, at?.x ?? innerWidth / 2, at?.y ?? innerHeight / 3),
  });
  /** What is selected in the shown view, when it is more than one thing. */
  const group = $derived(schematic ? schGroup : tool.group);
  let picker: HTMLInputElement;
  let insertPicker: HTMLInputElement;
  let partPicker: HTMLInputElement;
  let boardPicker: HTMLInputElement;

  const viewName = $derived(schematic ? 'schematic' : shown === '3d' ? '3d' : 'board');
  /** The current view (without the selection) as PNG (data URL) or SVG text. */
  async function pictureOf(kind: 'png' | 'svg'): Promise<string | undefined> {
    selected = null;
    editing = null;
    board?.cancel();
    await tick();
    if (shown === '3d') return kind === 'png' ? board?.exportPng?.() : undefined;
    const pic = board?.exportPicture?.();
    if (!pic) return;
    return kind === 'svg' ? pic.svg : toPng(pic, 2);
  }
  const menus: Menu[] = $derived([
    {
      label: tr('File'),
      items: [
        { label: tr('New (empty)'), action: () => files.load(emptyDoc(), 'board') },
        { label: tr('Open file…'), key: 'Ctrl+O', action: () => picker.click() },
        { label: tr('Insert saved project…'), action: () => insertPicker.click() },
        { label: tr('Import board or schematic (KiCad, Altium)…'), action: () => boardPicker.click() },
        { label: tr('Import part…'), action: () => partPicker.click() },
        { label: tr('Advanced search of parts…'), action: () => openLibrary('parts') },
        { label: tr('Draw a part of my own…'), action: drawPart },
        { label: tr('Save…'), key: 'Ctrl+S', action: () => (saveOpen = true) },
        { label: tr('Version history…'), action: () => (files.saveNow(), (historyOpen = true)) },
        { group: tr('Export'), label: tr('Files for production (Gerber, drill, pos)…'), action: () => (fabOpen = true), disabled: !doc.pcb.parts.length && !doc.pcb.pcb!.tracks.length },
        { group: tr('Export'), label: tr('Export a KiCad project (.zip)'), action: () => files.exportKicad(), disabled: !doc.pcb.parts.length && !doc.sch.parts.length && !doc.pcb.pcb!.tracks.length },
        { group: tr('Export'), label: tr('Export a 3D model (STEP)…'), action: () => (stepOpen = true), disabled: !doc.pcb.parts.length && !doc.pcb.pcb!.tracks.length },
        { group: tr('Export'), label: schematic ? tr('Export schematic as PNG') : viewName === '3d' ? tr('Export 3D view as PNG') : tr('Export board as PNG'), action: () => files.exportImage('png') },
        { group: tr('Export'), label: schematic ? tr('Export schematic as SVG') : viewName === '3d' ? tr('Export 3D view as SVG') : tr('Export board as SVG'), action: () => files.exportImage('svg'), disabled: viewName === '3d' },
        { group: tr('Export'), label: tr('Export SPICE netlist (.cir)'), action: () => files.exportSpice() },
        { group: tr('Export'), label: tr('Export code to…'), action: openExportCode, disabled: !coded.length },
        { label: tr('Look at Gerber files…'), action: () => (gerberOpen = true) },
        { label: tr('Bill of materials…'), action: () => (bomOpen = true) },
        { label: files.copied ? tr('Link copied!') : tr('Copy link to this project'), action: () => files.copyLink() },
      ],
    },
    {
      label: tr('Edit'),
      items: [
        { label: tr('Undo'), key: 'Ctrl+Z', action: doUndo, disabled: !canUndo },
        { label: tr('Redo'), key: 'Ctrl+Y', action: doRedo, disabled: !canRedo },
        { sep: true, label: tr('Rotate'), key: 'R', action: rotate, disabled: !circuit.parts.some((p) => p.id === selected) },
        { label: tr('To the other side of the board'), key: 'F', action: () => selected && tool.flip(selected), disabled: schematic || !circuit.parts.some((p) => p.id === selected && !offBoard(p.type)) },
        { sep: true, label: tr('Copy'), key: 'Ctrl+C', action: () => void clipboard('copy'), disabled: !selected && !group.length },
        { label: tr('Cut'), key: 'Ctrl+X', action: () => void clipboard('cut'), disabled: !selected && !group.length },
        { label: tr('Paste'), key: 'Ctrl+V', action: () => void clipboard('paste'), disabled: !clip },
        { label: tr('Duplicate'), key: 'Ctrl+D', action: () => void clipboard('twice'), disabled: !selected && !group.length },
        { sep: true, label: tr('Change all that is selected…'), key: 'Enter', action: () => onedit('group', innerWidth / 2 - 120, 90), disabled: group.length < 2 },
        { label: tr('Table of parts…'), action: () => (tableOpen = true), disabled: !circuit.parts.length },
        { label: tr('Number the parts again'), action: numberAgain, disabled: !circuit.parts.length },
        { label: tr('Delete'), key: 'Del', action: remove, disabled: !selected && !tool.group.length },
        { label: tr('Next wire color'), key: 'C', action: recolor, disabled: !circuit.wires.some((w) => w.id === selected) },
      ],
    },
    {
      label: tr('Board'),
      items: [
        { label: tr('Schematic and board: compare, carry over…'), action: () => (syncOpen = true) },
        { label: tr('Analyses: Bode, sweep, tolerances…'), action: () => (analysisOpen = true) },
        { label: tr('Lay all tracks (autorouter)'), action: () => onBoard(() => tool.autorun()), disabled: !!tool.auto },
        { label: tr('Take all tracks off'), action: () => onBoard(() => tool.unroute()), disabled: !doc.pcb.pcb!.tracks.length },
        { label: tr('Copper area over the whole board'), action: () => onBoard(() => tool.addZone()) },
        { label: tool.flipped ? tr('Look from above') : tr('Look from below'), key: 'Shift+F', action: () => onBoard(() => tool.turnOver()) },
        { label: tr('Constraints and DRC…'), action: () => onBoard(() => onedit('rules', innerWidth / 2 - 180, 90)) },
        { label: tr('Size, layers and design rules…'), action: () => onBoard(() => onedit('board', innerWidth / 2 - 120, 90)) },
        { group: tr('Advanced'), label: tr('Layer stack and vias…'), action: () => ((stackTab = 'stack'), (stackOpen = true)) },
        { group: tr('Advanced'), label: tr('Track impedance…'), action: () => (ohmsOpen = true) },
        { group: tr('Advanced'), label: tr('Track lengths…'), action: () => onBoard(() => onedit('lengths', innerWidth / 2 - 120, 90)) },
        { group: tr('Advanced'), label: tr('Teardrops…'), action: () => onBoard(() => onedit('tear', innerWidth / 2 - 120, 90)) },
        { group: tr('Advanced'), label: tr('Interference (EMC)…'), action: () => onBoard(() => onedit('emc', innerWidth / 2 - 120, 90)) },
      ],
    },
    { label: tr('Circuits'), items: EXAMPLES.filter((ex) => !schematic || ex.sch).map((ex) => ({ label: tr(ex.name), group: tr(ex.group), action: () => openExample(ex.name) })) },
    { label: tr('Lessons'), items: LESSONS.map((l, k) => ({ label: `${k + 1}. ${tr(l.title)}${lessons.finished.includes(l.id) ? ' ✓' : ''}`, id: l.id, action: () => startLesson(l) })) },
    {
      label: tr('Options'),
      items: [
        { label: tr('Options…'), action: () => (optionsOpen = true) },
        { label: settings.panel ? tr('Hide components') : tr('Show components'), action: () => (settings.panel = !settings.panel) },
        { label: schematic ? tr`Show the board (${settings.layer.toUpperCase()})` : shown === '3d' ? tr('Switch to 2D view') : tr('Switch to 3D view'), key: 'V', action: toggleLayer },
        { label: schematic ? tr('Show the board') : tr('Show the schematic'), key: 'P', action: toggleSchematic },
        { label: tr('Reset view'), action: () => board?.resetView() },
        { sep: true, label: tr('Offline version…'), action: () => (offlineOpen = true) },
      ],
    },
    { label: tr('Help'), items: [
      { label: tr('How to use…'), key: 'F1', action: () => (helpOpen = true) },
      { label: tr('Search commands…'), key: 'Ctrl+K', action: () => ((paletteFirst = ''), (paletteOpen = true)) },
      { label: tr('First steps'), action: () => ((settings.firstSteps = true), (starting = true)) },
    ] },
  ]);

  /** What is shown around the board (the Panels button). */
  const panels: DropItem[] = $derived([
    { label: tr('Nets and parts'), id: 'nav', on: settings.nav, action: () => (settings.nav = !settings.nav) },
    { label: tr('Components'), id: 'panel', on: settings.panel, action: () => (settings.panel = !settings.panel) },
    { label: tr('Layers'), id: 'layerBox', on: settings.layerBox, disabled: schematic, action: () => (settings.layerBox = !settings.layerBox) },
  ]);
  /** Brings a part (it becomes the selected one) or a pin's net into view. */
  function find(id: string) {
    if (!id.startsWith('n:')) (selected = id), (tool.group = []);
    tick().then(() => board?.focus?.(id));
  }

  /** Puts a ready circuit in place of what is shown: the board or the schematic. The other one gets the same circuit
   *  only when nothing of the visitor's own is there: it is empty, or a ready circuit that was not changed. */
  async function openExample(name: string) {
    const [view, other] = schematic ? (['sch', 'pcb'] as const) : (['pcb', 'sch'] as const), next = copy();
    try {
      next[view] = await example(name, view);
    } catch {
      return files.notLoaded();
    }
    if (!next[other].parts.length || (await isExample(next[other], other))) next[other] = await example(name, other).catch(() => emptyDoc()[other]);
    files.load(next, 'board');
    tick().then(() => board?.resetView());
  }
  // Lessons: the open one stands left of the board and checks the project (see lessons.ts).
  let lessons = $state(loadLessons());
  /** Counts the starts: the panel begins anew with each. `fabMade`: the files for production were downloaded since. */
  let lessonRun = $state(0), fabMade = $state(false);
  const lesson = $derived(LESSONS.find((l) => l.id === lessons.open));
  const lessonDoc = $derived(lesson && ($state.snapshot(doc) as Doc)), look = $derived(lessonDoc && { doc: lessonDoc, r: result, sch: schematic, made: fabMade });
  $effect(() => saveLessons($state.snapshot(lessons)));
  async function putLesson(l: Lesson, which: 'start' | 'done') {
    const next = await l[which]().catch(() => null);
    if (!next) return void files.notLoaded();
    settings.view = l.view;
    files.load(next, which === 'start' ? tr(l.title) : undefined);
    selected = editing = null, (settings.running = true), (starting = false);
    tick().then(() => board?.resetView());
    return true;
  }
  async function startLesson(l: Lesson) {
    if (!(await putLesson(l, 'start'))) return;
    (lessons.open = l.id), (fabMade = false), lessonRun++;
  }
  /** Does something on the 2D board, which is shown first. */
  function onBoard(f: () => void) {
    if (!schematic && !coding) return f();
    settings.view = settings.layer;
    tick().then(f);
  }

  // The first steps show on an empty board or schematic, and stay while the first circuit is being built.
  let starting = $state(false);
  const bare = $derived(!lesson && !circuit.parts.length && !circuit.wires.length && !circuit.pcb?.tracks.length);
  $effect(() => void (bare && settings.firstSteps && (starting = true)));
  $effect(() => void (circuit.parts.length > 8 && (starting = false)));
  const endSteps = () => ((starting = false), (settings.firstSteps = false));

  let paletteOpen = $state(false), paletteFirst = $state('');
  /** Everything Ctrl+K finds. */
  const commands = (): Command[] => [
    ...menus.flatMap((m) => m.items.map((i): Command => ({ label: i.label, where: i.group ? `${m.label} · ${i.group}` : m.label, key: i.key, disabled: i.disabled, action: i.action }))),
    ...TOOLS.map((t): Command => ({ label: tr(t.name), where: tr('Drawing tools'), key: t.key, action: () => onBoard(() => tool.pick(t.id)) })),
    ...OVERLAYS.filter((o) => o.views.includes(shown)).map((o): Command => ({ label: tr(o.name), where: tr('Overlays'), key: o.shortcut, action: () => (settings[o.key] = !settings[o.key]) })),
    ...panels.filter((p) => p.action).map((p): Command => ({ label: p.label, where: tr('Panels'), disabled: p.disabled, action: p.action! })),
  ];
  /** Nothing gives current, so the speed of the simulation says nothing. */
  const powered = $derived(circuit.parts.some((p) => PART[p.type]?.group === 'Sources' || PART[p.type]?.program || +(p.p.plugged ?? 0) > 0));

  const shortcuts: Shortcuts = {
    commands: () => ((paletteFirst = ''), (paletteOpen = true)),
    fit: () => board?.resetView(),
    help: () => ((optionsOpen = false), (helpOpen = true)),
    save: () => ((editing = null), (saveOpen = true)),
    open: () => picker.click(),
    undo: doUndo,
    redo: doRedo,
    toggleRunning,
    toggleSchematic,
    toggleLayer,
    show,
    boardKey: (e) => !coding && tool.key(e),
    nextLook: () => tool.nextLook(),
    selectAll: () => (schematic ? board?.key?.(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true })) : tool.selectAll()),
    toggleOverlay: (k) => (settings[k] = !settings[k]),
    schematic: () => schematic,
    schematicKey: (e) => board?.key?.(e),
    part: () => circuit.parts.find((p) => p.id === selected),
    viewOf: (p) => viewOf(result, p),
    snapshot,
    nudge: (dx, dy) => tool.nudge(dx, dy),
    rotate,
    recolor,
    remove: () => (remove(), (editing = null)),
    clip: clipboard,
    edit: () => (group.length > 1 ? onedit('group', innerWidth / 2 - 120, innerHeight / 4) : selected) && group.length < 2 && selected && (editing = { id: selected, x: innerWidth / 2, y: innerHeight / 3 }),
    // Esc ends one thing at a time: the track being drawn, the tool, then the selection.
    cancel: () => {
      if (editing && !schematic && tool.tool !== 'select') return void (editing = null); // its window first, the tool stays
      editing = null;
      if (tool.carrying) return tool.cancel(), doUndo();
      if (board?.cancel() !== true) selected = null;
    },
  };
</script>

<svelte:window onkeydown={(e) => shortcut(e, shortcuts)} ondragover={(e) => hasFiles(e) && e.preventDefault()} ondrop={files.drop} />
<input bind:this={insertPicker} type="file" accept=".json,application/json" hidden data-insert-circuit onchange={(e) => (files.insert(e.currentTarget.files?.[0]), (e.currentTarget.value = ''))} />
<input bind:this={boardPicker} type="file" accept={BOARD_FILES} multiple hidden data-testid="import-board" onchange={(e) => (files.open(e.currentTarget.files?.[0], [...(e.currentTarget.files ?? [])]), (e.currentTarget.value = ''))} />
<input bind:this={picker} type="file" accept=".json,application/json,{BOARD_FILES}" multiple hidden onchange={(e) => (files.open(e.currentTarget.files?.[0], [...(e.currentTarget.files ?? [])]), (e.currentTarget.value = ''))} />
<input bind:this={partPicker} type="file" accept=".json,.lib,.cir,.mod,.sub,.sp,.spi,.spice,.txt,{LIB_FILES}" multiple hidden data-testid="import-part" onchange={(e) => (files.importParts([...(e.currentTarget.files ?? [])]), (e.currentTarget.value = ''))} />

{#snippet program(panel: string)}<div class="program-slot" bind:this={slots[panel.slice('program:'.length)]}></div>{/snippet}
{#snippet drawn()}
  {#if schematic}
    <Schematic bind:this={board} {circuit} {result} {settings} {levels} states={pinStates} bind:selected bind:group={schGroup} {snapshot} {onedit} {onopen} {messages} />
  {:else if shown === '3d'}
    <!-- Three.js is loaded only when the 3D view is used. -->
    {#await import('./components/Board3D.svelte') then { default: Board3D }}
      <Board3D bind:this={board} {tool} {circuit} {result} bind:settings {levels} bind:selected {snapshot} {onedit} {onopen} {messages} {dark} />
    {/await}
  {:else}
    <Board bind:this={board} {circuit} {result} {settings} {tool} {levels} bind:selected {snapshot} {onedit} {onopen} {messages} />
  {/if}
{/snippet}
{#snippet preview()}
  {@const states = settings.preview === 'states'}
  <div class="preview-bar" role="group" aria-label={tr('Preview')}>
    {#each [['2d', '2D', tr('The board from above, as it is drawn')], ['3d', '3D', tr('The board as it will look; everything can be drawn there too')], ['sch', tr('Schematic'), tr('The schematic, a circuit of its own with its own programs')]] as const as [v, name, tip] (v)}
      {@const on = !states && shown === v}
      <button aria-pressed={on} class:on title={tip} disabled={!takes(v === 'sch' ? doc.sch : doc.pcb)} onclick={() => lookAt(v)}>{name}</button>
    {/each}
    <button aria-pressed={states} class:on={states} title={tr('Only the pins of the microcontroller: how each is set, its level and voltage')} onclick={() => (settings.preview = 'states')}>{tr('States only')}</button>
  </div>
  <div class="preview" role="presentation" ondragover={(e) => e.preventDefault()}>
    {#if states}
      <PinStates insts={programmable.flatMap((b) => circuit.parts.find((p) => p.id === b.id) ?? [])} {sim} {result} {nets} />
    {:else}
      {@render drawn()}
    {/if}
  </div>
{/snippet}
{#snippet parts()}<PartsPanel bind:closed={settings.closedGroups} {add} library={(q) => openLibrary('parts', q)} remove={files.removeType} />{/snippet}

<div class="app">
  <MenuBar {menus}>
    {#if failed}<span class="failed" role="status">{tr('Cannot solve this circuit – undo (Ctrl+Z)')}</span>{/if}
    {#if files.notice}<span class="notice" class:failed={files.notice.error} role={files.notice.error ? 'alert' : 'status'}>{files.notice.text}</span>{/if}
    <Problems {messages} onpick={showProblem} onswap={swap} onmend={mend} />
    {#if settings.speedBar && powered}
      <!-- Like Falstad's side bar: simulation speed and current dot speed always at hand. -->
      <label class="slider" title={tr`Simulation speed: ${si(settings.speed, 's')} of simulated time per second`}>
        <span>{tr('Speed')}</span>
        <input type="range" min="-4" max="0" step="0.05" value={Math.log10(settings.speed)} oninput={(e) => (settings.speed = 10 ** +e.currentTarget.value)} aria-label={tr('Simulation speed')} />
        {#if slowed !== null && settings.running}
          <span class="val slowed" title={tr`The computer manages ${si(slowed, 's')} of simulated time per second. If a program runs on a board, a pause in its loop helps: time.sleep_ms(10).`}>{si(slowed, 's')}/s</span>
        {:else}
          <span class="val">{si(settings.speed, 's')}/s</span>
        {/if}
      </label>
      <label class="slider dots" title={tr('Speed of the current dots')}>
        <span>{tr('Current')}</span>
        <input type="range" min="0.2" max="4" step="0.1" bind:value={settings.currentSpeed} aria-label={tr('Current dot speed (menu bar)')} />
      </label>
    {/if}
    <span class="time" title={tr('Simulation time')}>t = {si(result.t, 's')}</span>
    <button class="sim" title={halted ? tr('A program is stopped in the debugger: let it go on') : settings.running ? tr('Pause the simulation') : tr('Run the simulation')} onclick={toggleRunning}>
      {halted ? tr('▶ Continue') : settings.running ? tr('❚❚ Pause') : tr('▶ Run')}
    </button>
    <button class="sim" title={tr('Reset the simulation (time 0, capacitors empty)')} onclick={resetSim}>{tr('↺ Reset')}</button>
    <LangPicker bind:value={settings.lang} />
  </MenuBar>
  <TopBar bind:settings {show} programs={programmable.length > 0} bind:overlaysOpen {panels} undo={doUndo} redo={doRedo} {canUndo} {canRedo} />
  <main>
    {#if lesson && look}
      {#key lessonRun}
        <Lessons {lesson} {look} {messages} finish={() => !lessons.finished.includes(lesson.id) && lessons.finished.push(lesson.id)}
          open={startLesson} solve={(l) => putLesson(l, 'done')} onpick={showProblem} close={() => (lessons.open = null)} />
      {/key}
    {/if}
    {#if settings.nav}<Navigator circuit={plain} {result} {selected} {schematic} {tool} {find} {onedit} close={() => (settings.nav = false)} />{/if}
    <div class="stage" class:coding role="presentation" ondragover={(e) => e.preventDefault()} ondrop={drop}>
      {#if coding}
        <Ide bind:this={ide} boards={programmable} bind:current={() => current?.id ?? '', (id) => (programFor = id)} bind:codes bind:tools bind:layout={settings.ide} {preview} />
      {:else}
        {@render drawn()}
        {#if !schematic}<BoardTools {tool} bind:settings circuit={plain} {selected} {onedit} flat={shown !== '3d'} />{/if}
        <ZoomBox zoom={(k) => board?.zoom?.(k)} fit={() => board?.resetView()} level={board?.level?.()} />
      {/if}
      {#if starting && !coding}
        <Start circuit={plain} {result} {schematic} {add} close={endSteps} example={() => ((paletteFirst = `${tr('Circuits')} `), (paletteOpen = true))} importBoard={() => boardPicker.click()} fromSchematic={!schematic && doc.sch.parts.length ? () => (syncOpen = true) : undefined} />
      {/if}
    </div>
    <Dock panels={docked} tabs={!coding} bind:width={settings.programWidth} />
  </main>
  {#key sim}<ScopeDock {circuit} {sim} t={result.t} {dark} {snapshot} {levels} />{/key}
</div>

{#each pinned.filter((w) => w.sch === schematic && editable(w.id)) as w (w.key)}
  <Inspector {circuit} {result} id={w.id} x={w.x} y={w.y} pinned series={settings.series} bind:advanced={settings.advanced} {snapshot} close={() => (pinned = pinned.filter((o) => o !== w))} scopes={circuit.scopes?.length ?? 0} {viewInScope} {openProgram} tool={schematic ? undefined : tool} rename={renameOne} ids={group} choose={pick} onfoot={(id) => openLibrary('feet', '', id)} onpart={editPart} onswap={swap} tell={files.tell} />
{/each}
{#each programs.filter((p) => programmable.some((b) => b.id === p.id)) as p (`${schematic} ${p.id}`)}
  {@const Pane = PART[circuit.parts.find((q) => q.id === p.id)!.type].program === 'hdl' ? HdlPane : ProgramPane}
  <div class="program-home">
    <div class="program-box" class:docked={p.docked || coding} class:away={!p.docked && !p.open} use:into={coding ? codes[p.id] : slots[p.id]}>
      <Pane bind:this={panes[p.id]} {circuit} {sim} {result} {nets} id={p.id} {snapshot}
        frame={{ docked: p.docked || !p.open, big: coding, tools: coding && p.id === current.id ? tools : {}, show: (t) => ide?.show(t), run: () => (settings.running = true), boards: programmable, pick: (id) => openProgram(id, p.id), enlarge: () => ((programFor = p.id), show('code')), dock: () => dockProgram(p.id), close: () => closeProgram(p.id) }} />
    </div>
  </div>
{/each}
{#if editing && editable(editing.id)}
  {@const e = editing}
  <Inspector {circuit} {result} {...e} series={settings.series} bind:advanced={settings.advanced} {snapshot} close={() => (editing = null)} scopes={circuit.scopes?.length ?? 0} {viewInScope} {openProgram} tool={schematic ? undefined : tool} rename={renameOne} ids={group} choose={pick} onfoot={(id) => ((editing = null), openLibrary('feet', '', id))} onpart={editPart} onswap={swap} tell={files.tell}
    pin={(x, y) => ((pinned = [...pinned, { id: e.id, x, y, key: ++pins, sch: schematic }]), (editing = null))} />
{/if}

<ExportCodeDialog bind:id={exporting} boards={coded} {panes} />
<OptionsDialog bind:open={optionsOpen} bind:settings {resetSim} />

<BomDialog bind:open={bomOpen} circuit={() => plain} name={files.name} tell={files.tell} />
<HistoryDialog bind:open={historyOpen} circuit={copy} restore={(v) => files.load(openVersion(v), v.name)} />
<LibraryDialog bind:open={libOpen} bind:files={libFiles} mode={libMode} bind:query={libQuery} where={schematic ? 'sch' : 'pcb'} inst={circuit.parts.find((p) => p.id === libFor)} onadd={addLibrary} onfoot={takeFoot} ondraw={drawPart} onedit={(f) => ((fpFile = f), (fpOpen = true))} />
<PartEditor bind:open={partOpen} bind:tab={partTab} bind:foot={partFoot} file={partFile} where={schematic ? 'sch' : 'pcb'} replaces={!!partFor} onsave={savePart} onfoot={(f) => ((fpFile = f), (fpOpen = true))} onfind={() => openLibrary('feet')} />
<FootprintEditor bind:open={fpOpen} file={fpFile} action={partOpen ? tr('Use it in the part') : tr('Use this footprint')} onsave={(f) => (takeFoot(f), partOpen || (libOpen = false))} />
<GerberDialog bind:open={gerberOpen} circuit={() => $state.snapshot(doc.pcb) as Circuit} name={files.name} />
<StepDialog bind:open={stepOpen} circuit={() => $state.snapshot(doc.pcb) as Circuit} name={files.name} />
<FabDialog bind:open={fabOpen} made={() => (fabMade = true)} table={() => onBoard(() => (tableOpen = true))} view={() => ((fabOpen = false), (gerberOpen = true))} circuit={() => $state.snapshot(doc.pcb) as Circuit} name={files.name} problems={() => onBoard(() => (settings.showRules = true))} />
<AnalysisDialog bind:open={analysisOpen} {circuit} {dark} />
<ImpedanceDialog bind:open={ohmsOpen} pcb={doc.pcb.pcb!} change={(f) => (snapshot(), f(doc.pcb.pcb!))} onstack={() => ((stackTab = 'stack'), (stackOpen = true))} />
<StackDialog bind:open={stackOpen} bind:tab={stackTab} pcb={doc.pcb.pcb!} change={(f) => (snapshot(), f(doc.pcb.pcb!))} chosen={tool.viaType} onuse={(id) => ((tool.viaType = id), tool.tool !== 'route' && tool.pick('via'), (stackOpen = false))} onohms={() => (ohmsOpen = true)} />
<PartsTable bind:open={tableOpen} {circuit} tool={schematic ? undefined : tool} series={settings.series} {snapshot} rename={renameOne} choose={pick} {numberAgain} />
<SyncDialog bind:open={syncOpen} doc={() => $state.snapshot(doc) as Doc}
  show={(part, where) => (where === 'sch' ? (settings.view = 'sch') : (settings.view = settings.layer), tick().then(() => (selected = part)))}
  put={(c, route, text) => onBoard(() => (snapshot(), (doc.pcb = c), tick().then(() => board?.resetView()), route ? tool.autorun() : files.tell(text)))}
  putBack={(c, text) => { settings.view = 'sch'; tick().then(() => (snapshot(), (doc.sch = c), files.tell(text))); }} />
<SaveDialog bind:open={saveOpen} name={files.name} bind:format={settings.saveFormat} view={schematic ? tr('schematic') : viewName === '3d' ? tr('3D view') : tr('board')} noSvg={shown === '3d'} save={(name, format) => ((settings.saveFormat = format), files.save(name, format))} />
<ImportDialog bind:open={files.reportOpen} report={files.report} />
<Palette bind:open={paletteOpen} {commands} first={paletteFirst} />
<OfflineDialog bind:open={offlineOpen} />
<HelpDialog bind:open={helpOpen} importFile={(file) => files.importParts([file])} />

<style>
  .app { height: 100vh; display: flex; flex-direction: column; }
  /* Docked but folded away: the window waits here, unseen. */
  .program-home > .program-box:is(.docked, .away) { display: none; }
  .program-slot, .program-box.docked { display: flex; flex-direction: column; flex: 1; min-height: 0; }
  main { position: relative; flex: 1; min-height: 0; display: flex; --dock-width: min(14.5rem, 70vw); --tab-width: 1.6rem; }
  /* The board's corner controls step aside from the panels' tabs. */
  .stage:not(.coding) { --tab-right: var(--tab-width); }
  /* The preview in the big Program view. */
  .preview-bar { display: flex; flex-wrap: wrap; padding: 0.35rem 0.5rem; border-bottom: 1px solid var(--line); }
  .preview-bar button { border-radius: 0; margin-left: -1px; padding: 0.2rem 0.6rem; font-size: 0.8rem; }
  .preview-bar button:first-child { border-radius: 6px 0 0 6px; margin-left: 0; }
  .preview-bar button:last-child { border-radius: 0 6px 6px 0; }
  .preview-bar button.on { background: var(--accent); color: var(--on-accent); }
  .preview-bar button:disabled { opacity: 0.45; cursor: default; }
  /* Little room there: the schematic's help line is left to its own view. */
  .preview :global(.hint) { display: none; }
  .preview { position: relative; flex: 1; min-height: 0; overflow: hidden; }
  .stage { position: relative; flex: 1; min-width: 0; overflow: hidden; }
  .failed { color: var(--error); font-size: 0.8rem; }
  .notice { font-size: 0.8rem; color: var(--muted); max-width: 40vw; min-width: 4rem; flex: 0 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .time { font-variant-numeric: tabular-nums; color: var(--muted); min-width: 5.5rem; text-align: right; }
  .slider { display: flex; align-items: center; gap: 0.3rem; font-size: 0.8rem; color: var(--muted); }
  /* Shorter in a narrow window, so that the buttons after them stay on it in every language. */
  .slider input { width: clamp(2.5rem, 30vw - 16.5rem, 6.5rem); }
  /* The sliders say what they are in their tips too. */
  @media (max-width: 1250px) { .slider span:first-child { display: none; } }
  .slider .slowed { color: var(--warn); }
  .slider .val { min-width: 4.2rem; font-variant-numeric: tabular-nums; }
  .sim { white-space: nowrap; border: none; background: none; border-radius: 4px; padding: 0.2rem 0.5rem; font-size: 0.85rem; }
  .sim:hover { background: var(--hover); }
  @media (max-width: 1000px) { .time { display: none; } }
  /* Phones: one row less in the menu bar (the dots' speed is also under Overlays); the panels lie over the board. */
  @media (max-width: 600px) {
    .slider .val, .slider.dots { display: none; }
    .sim { padding-inline: 0.2rem; }
    /* An open lesson stands under the board. */
    main:has(> :global(.lesson)) { flex-direction: column-reverse; }
  }
</style>
