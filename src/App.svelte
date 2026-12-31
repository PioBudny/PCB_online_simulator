<script lang="ts">
  import LangPicker from './components/LangPicker.svelte';
  import { raise } from './lib/windows';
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
  import Lessons from './components/Lessons.svelte';
  import { LESSONS, loadLessons, saveLessons, type Lesson } from './lib/lessons';
  import PartsPanel from './components/PartsPanel.svelte';
  import type { Params } from './lib/parts/types';
  import ScopeDock from './components/ScopeDock.svelte';
  import HdlPane from './components/HdlPane.svelte';
  import ProgramPane from './components/ProgramPane.svelte';
  import Problems from './components/Problems.svelte';
  import SaveDialog from './components/SaveDialog.svelte';
  import BomDialog from './components/BomDialog.svelte';
  import HistoryDialog from './components/HistoryDialog.svelte';
  import { open as openVersion } from './lib/versions';
  import { MAX_PANES, MAX_TRACES, defaultSpan, exists, newPane } from './lib/scopes';
  import Overlays from './components/Overlays.svelte';
  import { logicLevels, planLogic } from './lib/levels';
  import { PART } from './lib/parts';
  import { Sim, emptyResult, viewOf, type Result } from './lib/simulate';
  import { beeping } from './lib/parts/multimeter';
  import { wiringHints } from './lib/hints';
  import { starter } from './lib/examples';
  import { diagnose, type Msg } from './lib/messages';
  import { decode, WIRE_COLORS } from './lib/share';
  import { empty, pinPositions, type Circuit } from './lib/circuit';
  import { placeNew, collides, nearestFree } from './lib/place';
  import { EXAMPLES } from './lib/examples';
  import { linkIsOld, restoreAutosave } from './lib/files';
  import { FileActions, hasFiles } from './lib/file-actions.svelte';
  import { si } from './lib/parts/format';
  import { backdrop } from './lib/backdrops';
  import { loadSettings, saveSettings } from './lib/settings';
  import { MAX_BOARDS, boardsOf, holeAt, useBoards } from './lib/board';
  import { newBoardSpot, resizeBoard, resizeTrouble, turnBoard, turnSpot } from './lib/arrange';
  import { tick } from 'svelte';
  import { History, buzz, click } from './lib/editor';
  import { toPng, type Picture } from './lib/image';
  import { shortcut, type Shortcuts } from './lib/shortcuts';

  // A circuit in the link wins (unless the page was left before the link followed the last change); without one the last autosaved circuit comes back; the first visit gets a working example.
  let circuit = $state<Circuit>(location.hash.length > 1 && !linkIsOld() ? decode(location.hash) : (restoreAutosave() ?? starter()));
  let settings = $state(loadSettings());
  let selected = $state<string | null>(null);
  let editing = $state<{ id: string; x: number; y: number } | null>(null);
  /** Property windows pinned open (they stay until closed, and can be moved). */
  let pinned = $state<{ id: string; x: number; y: number; key: number }[]>([]);
  let pins = 0;
  /** Something a property window can show: a part, a wire or a net. */
  const editable = (id: string) => (/^board:\d+$/.test(id) && +id.slice(6) < boardsOf(circuit).length) || !!PART[circuit.parts.find((p) => p.id === id)?.type ?? ''] || circuit.wires.some((w) => w.id === id) || (/^[nh]:/.test(id) && exists(circuit, id));
  let optionsOpen = $state(false);
  let helpOpen = $state(false);
  let offlineOpen = $state(false);
  let saveOpen = $state(false);
  let bomOpen = $state(false);
  let historyOpen = $state(false);
  type Pt = { x: number; y: number };
  /** The view on the stage (2D, 3D board or schematic); the schematic view also has its own keys and actions. */
  let board = $state<{ resetView(): void; cancel(): void; gridAt(x: number, y: number): Pt | null; spot?(type: string, at?: Pt | null): Place | undefined; key?(e: KeyboardEvent): boolean; focus?(id: string): void; rotate?(): void; turnDragged?(turn: () => boolean): boolean; remove?(): void; exportPicture?(): Picture; exportPng?(): string | undefined }>();
  const onedit = (id: string, x: number, y: number) => {
    // A part whose window is pinned already: that one comes to the front (it may be a tab behind another).
    if (pinned.some((w) => w.id === id)) return (raise(`part:${id}`), (editing = null));
    editing = { id, x, y };
  };
  const edits = new History();
  /** Whether there is something to redo (for the Edit menu). */
  let canRedo = $state(false);

  // The simulation runs all the time: every frame moves simulated time forward by (frame time × speed).
  const sim = new Sim();
  // A microcontroller's emulator loads after the circuit: once it is there the boards boot, and the view follows.
  sim.onMcuReady = () => refresh();
  /** The microcontroller board whose Program window is open. */
  let programFor = $state<string | null>(null);
  /** Also brings back a Program window that was minimized. */
  const openProgram = (id: string) => ((programFor = id), raise('program'));
  let result = $state.raw<Result>(emptyResult());
  let failed = $state(false);
  function refresh() {
    try {
      result = sim.read();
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
  /** What the simulation was last loaded with: a value being typed on a keypad does not reload it. */
  let loaded = '';
  $effect(() => {
    // Without the scope panes: they do not change the circuit.
    const snap = $state.snapshot({ parts: circuit.parts, wires: circuit.wires, boards: circuit.boards, sch: circuit.sch }) as Circuit;
    const key = JSON.stringify(snap, (k, v) => (k === 'entry' ? undefined : v));
    if (key !== loaded) (loaded = key), guard(() => sim.load(snap));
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
      sim.statWindow = 0.5 * settings.speed; // readouts of changing values: over the last half second
      // The simulation gets a part of each frame, the rest is for drawing and the mouse.
      guard(() => sim.advance(dt * settings.speed, 100, Math.max(10, 600 * dt)));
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
  const logicPlan = $derived(wantLogic ? planLogic($state.snapshot({ parts: circuit.parts, wires: circuit.wires, boards: circuit.boards }) as Circuit) : null);
  const levels = $derived(logicPlan ? logicLevels(logicPlan, result, settings.logicDefault) : null);
  let overlaysOpen = $state(false);

  // Diagnostics are shown in the hover tips of the parts they are about.
  // (The circuit is copied when it changes, not at every simulation update.)
  const plain = $derived($state.snapshot(circuit) as Circuit);
  const wiring = $derived(wiringHints(plain));
  const messages = $derived(diagnose(plain, result, wiring));
  /** A problem picked in the list: select its wire (on the board) or part and bring it into view. */
  async function showProblem(m: Msg) {
    const id = (schematic ? m.part : (m.wire ?? m.part)) ?? null;
    selected = id;
    editing = null;
    await tick();
    if (id) board?.focus?.(id);
  }

  $effect(() => saveSettings($state.snapshot(settings)));
  // The language: set before the first drawing in main.ts, then as chosen in Options.
  $effect.pre(() => void setLang(settings.lang));
  $effect.pre(() => void (document.documentElement.lang = lang()));

  // The schematic view draws the board's circuit: made when first shown, rewired when the board's connections changed.
  const schematic = $derived(settings.view === 'sch');
  // V: the breadboard in 2D ↔ 3D; P: the schematic ↔ the breadboard. From the schematic both go back to the
  // breadboard as it was last shown (2D or 3D).
  $effect(() => {
    if (settings.view !== 'sch') settings.layer = settings.view;
  });
  const toggleLayer = () => (settings.view = schematic ? settings.layer : settings.view === '3d' ? '2d' : '3d');
  const toggleSchematic = () => (settings.view = schematic ? settings.layer : 'sch');
  $effect(() => {
    if (!schematic) return;
    const next = syncSchematic($state.snapshot(circuit) as Circuit);
    if (next) circuit.sch = next;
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
  // Background of the 2D breadboard (the 3D view takes the setting itself).
  $effect(() => {
    document.documentElement.style.setProperty('--backdrop', backdrop(settings.backdrop).stage[dark ? 1 : 0]);
  });

  function snapshot(json?: unknown) {
    // Called as an event handler too (e.g. a slider's focus): then the argument is the event.
    edits.push(typeof json === 'string' ? json : JSON.stringify(circuit));
    canRedo = false;
  }
  function restore(c: Circuit) {
    circuit.parts = c.parts;
    circuit.wires = c.wires;
    circuit.boards = c.boards;
    circuit.sch = c.sch;
    circuit.scopes = c.scopes;
    selected = null;
    editing = null;
  }
  /** Undo / redo: the current circuit goes to the other stack, the one from the stack comes back. */
  function step(back: boolean) {
    const now = JSON.stringify(circuit);
    const s = back ? edits.undo(now) : edits.redo(now);
    canRedo = edits.canRedo;
    if (s !== undefined) restore(JSON.parse(s));
  }
  const doUndo = () => step(true);
  const doRedo = () => step(false);

  /** Adds a part at the first free spot, or with its first leg at `at` (dropped from the components panel). */
  function add(type: string, at?: { x: number; y: number } | null, params: Params = {}) {
    snapshot();
    const inst = placeNew(circuit, type, params);
    if (schematic) {
      // On the board it takes a free spot; its symbol goes where it was dropped (or in the middle of the view).
      const p = board?.spot?.(type, at);
      if (p && circuit.sch) circuit.sch.at[inst.id] = p;
    } else if (at) {
      // Where it was dropped, or the nearest spot there where it is not in the way of another part.
      const there = nearestFree(circuit, { ...inst, x: Math.round(at.x), y: Math.round(at.y) });
      if (there) Object.assign(inst, { x: there.x, y: there.y });
    }
    circuit.parts.push(inst);
    selected = inst.id;
    if (PART[type].flat && !at && !schematic) tick().then(() => board?.resetView()); // it lies outside the usual view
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
  /** Turns or moves the selected part, unless it would then overlap another part. */
  function shift(change: { rot?: number; x?: number; y?: number }) {
    const p = circuit.parts.find((p) => p.id === selected);
    if (!p || collides(circuit, { ...p, ...change })) return;
    snapshot();
    Object.assign(p, change);
  }
  /** The breadboard selected (by a click on its edge or handle), if any. */
  const boardSel = $derived(selected?.startsWith('board:') ? +selected.slice(6) : -1);
  const rotate = () => {
    if (schematic) return board?.rotate?.();
    if (boardSel >= 0 && boardSel < boardsOf(circuit).length) {
      // A quarter turn with everything plugged in, its top left corner staying put, if it fits turned there.
      const k = boardSel;
      const turn = () => {
        if (!turnSpot(circuit, k)) return files.tell(tr`No room to turn breadboard ${k + 1} here: drag it to free space first`, true), false;
        snapshot();
        return turnBoard(circuit, k);
      };
      // Pressed while the board is being dragged (3D): dropped, turned and picked up again.
      if (!board?.turnDragged?.(turn)) turn();
      return;
    }
    const p = circuit.parts.find((p) => p.id === selected);
    if (p) shift({ rot: (p.rot + 1) % 4 });
  };
  function remove() {
    if (schematic) return board?.remove?.();
    if (!selected) return;
    snapshot();
    circuit.parts = circuit.parts.filter((p) => p.id !== selected);
    circuit.wires = circuit.wires.filter((w) => w.id !== selected);
    selected = null;
  }
  /** Next wire color for the selected wire (key C). */
  function recolor() {
    const w = circuit.wires.find((w) => w.id === selected);
    if (!w) return;
    snapshot();
    w.color = WIRE_COLORS[(WIRE_COLORS.indexOf(w.color) + 1) % WIRE_COLORS.length];
  }
  /** Another breadboard in a free spot next to the others; the view moves out to show all boards. */
  function addBoard() {
    const at = newBoardSpot(circuit);
    if (!at) return;
    snapshot();
    circuit.boards = [...boardsOf(circuit), at];
    tick().then(() => board?.resetView());
  }
  /** Makes breadboard `k` a board of `size` points (from its window), if it can be one where it is. */
  function resize(k: number, size: number) {
    const trouble = resizeTrouble(circuit, k, size);
    if (trouble) return files.tell(trouble, true);
    snapshot();
    resizeBoard(circuit, k, size);
    tick().then(() => board?.resetView());
  }
  /** The last board, if nothing is plugged into it (a part leg or a wire end in one of its holes). */
  const lastEmpty = $derived.by(() => {
    const n = boardsOf(circuit).length - 1;
    useBoards(circuit.boards);
    const ends = [...circuit.parts.flatMap(pinPositions), ...circuit.wires.flatMap((w) => [w.a, w.b])];
    return n > 0 && !ends.some((e) => holeAt(e.x, e.y)?.board === n);
  });
  function removeBoard() {
    snapshot();
    circuit.boards = circuit.boards!.length > 2 ? circuit.boards!.slice(0, -1) : undefined;
    tick().then(() => board?.resetView());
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
  /** The open circuit as plain data. */
  const copy = () => $state.snapshot(circuit) as Circuit;
  // Files, the link, autosave and version history.
  const files = new FileActions({
    circuit: copy,
    replace: (c) => (snapshot(), restore(c)),
    resetView: () => board?.resetView(),
    picture: pictureOf,
    viewName: () => viewName,
    showImported: () => {
      settings.panel = true;
      settings.closedGroups = settings.closedGroups.filter((g) => g !== 'Imported');
    },
  });
  // Lessons: the open one stands left of the board and checks the circuit (see lessons.ts).
  let lessons = $state(loadLessons());
  /** Counts the starts: the panel begins anew with each. */
  let lessonRun = $state(0);
  /** The simulation speed from before the lessons, which set their own. */
  let ownSpeed: number | null = null;
  const lesson = $derived(LESSONS.find((l) => l.id === lessons.open));
  $effect(() => saveLessons($state.snapshot(lessons)));
  function startLesson(l: Lesson) {
    files.load(l.start(), 'circuit');
    ownSpeed ??= settings.speed;
    settings.speed = l.speed;
    settings.running = true;
    lessons.open = l.id;
    lessonRun++;
  }
  function closeLesson() {
    lessons.open = null;
    if (ownSpeed !== null) settings.speed = ownSpeed;
    ownSpeed = null;
  }
  let picker: HTMLInputElement;
  let insertPicker: HTMLInputElement;
  let partPicker: HTMLInputElement;

  const viewName = $derived(schematic ? 'schematic' : settings.view === '3d' ? '3d' : 'board');
  /** The current view (without the selection) as PNG (data URL) or SVG text. */
  async function pictureOf(kind: 'png' | 'svg'): Promise<string | undefined> {
    selected = null;
    editing = null;
    board?.cancel();
    await tick();
    if (settings.view === '3d') return kind === 'png' ? board?.exportPng?.() : undefined;
    const pic = board?.exportPicture?.();
    if (!pic) return;
    return kind === 'svg' ? pic.svg : toPng(pic, 2);
  }
  const menus: Menu[] = $derived([
    {
      label: tr('File'),
      items: [
        { label: tr('New (empty board)'), action: () => files.load(empty(), 'circuit') },
        { label: tr('Open file…'), key: 'Ctrl+O', action: () => picker.click() },
        { label: tr('Insert saved circuit…'), action: () => insertPicker.click() },
        { label: tr('Import part…'), action: () => partPicker.click() },
        { label: tr('Save…'), key: 'Ctrl+S', action: () => (saveOpen = true) },
        { label: tr('Version history…'), action: () => (files.saveNow(), (historyOpen = true)) },
        { label: schematic ? tr('Export schematic as PNG') : viewName === '3d' ? tr('Export 3D view as PNG') : tr('Export board as PNG'), action: () => files.exportImage('png') },
        { label: schematic ? tr('Export schematic as SVG') : viewName === '3d' ? tr('Export 3d as SVG') : tr('Export board as SVG'), action: () => files.exportImage('svg'), disabled: viewName === '3d' },
        { label: tr('Export SPICE netlist (.cir)'), action: () => files.exportSpice() },
        { label: tr('Bill of materials…'), action: () => (bomOpen = true) },
        { label: files.copied ? tr('Link copied!') : tr('Copy link to this circuit'), action: () => files.copyLink() },
      ],
    },
    {
      label: tr('Edit'),
      items: [
        { label: tr('Undo'), key: 'Ctrl+Z', action: doUndo },
        { label: tr('Redo'), key: 'Ctrl+Y', action: doRedo, disabled: !canRedo },
        { label: tr('Rotate'), key: 'R', action: rotate, disabled: !circuit.parts.some((p) => p.id === selected) && boardSel < 0 },
        { label: tr('Delete'), key: 'Del', action: remove, disabled: !selected },
        { label: tr('Next wire color'), key: 'C', action: recolor, disabled: !circuit.wires.some((w) => w.id === selected) },
        { label: tr('Add breadboard'), action: addBoard, disabled: boardsOf(circuit).length >= MAX_BOARDS },
        { label: tr('Remove last breadboard'), action: removeBoard, disabled: !lastEmpty },
      ],
    },
    { label: tr('Circuits'), items: EXAMPLES.map((ex) => ({ label: tr(ex.name), group: ex.group && tr(ex.group), action: () => files.load(ex.circuit(), 'circuit') })) },
    { label: tr('Lessons'), items: LESSONS.map((l, k) => ({ label: `${k + 1}. ${tr(l.title)}${lessons.finished.includes(l.id) ? ' ✓' : ''}`, action: () => startLesson(l) })) },
    {
      label: tr('Options'),
      items: [
        { label: tr('Options…'), action: () => (optionsOpen = true) },
        { label: settings.panel ? tr('Hide components') : tr('Show components'), action: () => (settings.panel = !settings.panel) },
        { label: schematic ? tr`Show the breadboard (${settings.layer.toUpperCase()})` : settings.view === '3d' ? tr('Switch to 2D view') : tr('Switch to 3D view'), key: 'V', action: toggleLayer },
        { label: schematic ? tr('Show the breadboard') : tr('Show the schematic'), key: 'P', action: toggleSchematic },
        { label: tr('Reset view'), action: () => board?.resetView() },
        { label: tr('Offline version…'), action: () => (offlineOpen = true) },
      ],
    },
    { label: tr('Help'), items: [{ label: tr('How to use…'), key: 'F1', action: () => (helpOpen = true) }] },
  ]);

  const shortcuts: Shortcuts = {
    help: () => ((optionsOpen = false), (helpOpen = true)),
    save: () => ((editing = null), (saveOpen = true)),
    open: () => picker.click(),
    undo: doUndo,
    redo: doRedo,
    toggleRunning: () => (settings.running = !settings.running),
    toggleSchematic,
    toggleLayer,
    toggleOverlay: (k) => (settings[k] = !settings[k]),
    schematic: () => schematic,
    schematicKey: (e) => board?.key?.(e),
    part: () => circuit.parts.find((p) => p.id === selected),
    viewOf: (p) => viewOf(result, p),
    snapshot,
    shift,
    rotate,
    recolor,
    remove: () => (remove(), (editing = null)),
    edit: () => selected && (editing = { id: selected, x: innerWidth / 2, y: innerHeight / 3 }),
    cancel: () => ((selected = null), (editing = null), board?.cancel()),
  };
</script>

<svelte:window onkeydown={(e) => shortcut(e, shortcuts)} ondragover={(e) => hasFiles(e) && e.preventDefault()} ondrop={files.drop} />
<input bind:this={insertPicker} type="file" accept=".json,application/json" hidden data-insert-circuit onchange={(e) => (files.insert(e.currentTarget.files?.[0]), (e.currentTarget.value = ''))} />
<input bind:this={picker} type="file" accept=".json,application/json" hidden onchange={(e) => (files.open(e.currentTarget.files?.[0]), (e.currentTarget.value = ''))} />
<input bind:this={partPicker} type="file" accept=".json,.lib,.cir,.mod,.sub,.sp,.spi,.spice,.txt" multiple hidden data-testid="import-part" onchange={(e) => (files.importParts([...(e.currentTarget.files ?? [])]), (e.currentTarget.value = ''))} />

<div class="app">
  <MenuBar {menus}>
    {#if failed}<span class="failed" role="status">{tr('Cannot solve this circuit – undo (Ctrl+Z)')}</span>{/if}
    {#if files.notice}<span class="notice" class:failed={files.notice.error} role={files.notice.error ? 'alert' : 'status'}>{files.notice.text}</span>{/if}
    <Problems {messages} onpick={showProblem} />
    {#if settings.speedBar}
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
      <label class="slider" title={tr('Speed of the current dots')}>
        <span>{tr('Current')}</span>
        <input type="range" min="0.2" max="4" step="0.1" bind:value={settings.currentSpeed} aria-label={tr('Current dot speed (menu bar)')} />
      </label>
    {/if}
    <span class="time" title={tr('Simulation time')}>t = {si(result.t, 's')}</span>
    <button class="sim" title={settings.running ? tr('Pause the simulation') : tr('Run the simulation')} onclick={() => (settings.running = !settings.running)}>
      {settings.running ? tr('❚❚ Pause') : tr('▶ Run')}
    </button>
    <button class="sim" title={tr('Reset the simulation (time 0, capacitors empty)')} onclick={resetSim}>{tr('↺ Reset')}</button>
    <LangPicker bind:value={settings.lang} />
  </MenuBar>
  <main>
    {#if lesson}
      {#key lessonRun}
        <Lessons {lesson} circuit={plain} {result} {messages} finish={() => !lessons.finished.includes(lesson.id) && lessons.finished.push(lesson.id)}
          open={startLesson} load={(c) => files.load(c)} onpick={showProblem} close={closeLesson} />
      {/key}
    {/if}
    <div class="stage" role="presentation" ondragover={(e) => e.preventDefault()} ondrop={drop}>
      <div class="views">
        <div class="group" role="tablist" aria-label={tr('View')}>
          <button role="tab" aria-selected={!schematic} class:on={!schematic} title={tr('The breadboard (P switches)')} onclick={() => (settings.view = settings.layer)}>{tr('Breadboard')}</button>
          <button role="tab" aria-selected={schematic} class:on={schematic} title={tr('The schematic (P switches)')} onclick={() => (settings.view = 'sch')}>{tr('Schematic')}</button>
        </div>
        <div class="group layers" class:dim={schematic} role="group" aria-label={tr('Breadboard layer')}>
          {#each [['2d', '2D'], ['3d', '3D']] as const as [v, label]}
            <button aria-pressed={settings.layer === v} class:on={settings.layer === v} title={tr`Breadboard in ${label} (V switches)`} onclick={() => (settings.view = v)}>{label}</button>
          {/each}
        </div>
        <Overlays bind:settings bind:open={overlaysOpen} />
      </div>
      {#if schematic}
        <Schematic bind:this={board} {circuit} {result} {settings} {levels} bind:selected {snapshot} {onedit} {messages} />
      {:else if settings.view === '3d'}
        <!-- Three.js is loaded only when the 3D view is used. -->
        {#await import('./components/Board3D.svelte') then { default: Board3D }}
          <Board3D bind:this={board} {circuit} {result} bind:settings {levels} bind:selected {snapshot} {onedit} {messages} {dark} />
        {/await}
      {:else}
        <Board bind:this={board} {circuit} {result} {settings} {levels} bind:selected {snapshot} {onedit} {messages} />
      {/if}
    </div>
    <PartsPanel bind:open={settings.panel} bind:closed={settings.closedGroups} {add} remove={files.removeType} />
  </main>
  <ScopeDock {circuit} {sim} t={result.t} {dark} {snapshot} {levels} />
</div>

{#each pinned.filter((w) => editable(w.id)) as w (w.key)}
  <Inspector {circuit} {result} id={w.id} x={w.x} y={w.y} pinned series={settings.series} bind:advanced={settings.advanced} {snapshot} close={() => (pinned = pinned.filter((o) => o !== w))} scopes={circuit.scopes?.length ?? 0} {viewInScope} {openProgram} {resize} />
{/each}
{#if programFor && circuit.parts.some((p) => p.id === programFor)}
  {@const Pane = PART[circuit.parts.find((p) => p.id === programFor)!.type].program === 'hdl' ? HdlPane : ProgramPane}
  <Pane {circuit} {sim} id={programFor} {snapshot} close={() => (programFor = null)} />
{/if}
{#if editing && editable(editing.id)}
  {@const e = editing}
  <Inspector {circuit} {result} {...e} series={settings.series} bind:advanced={settings.advanced} {snapshot} close={() => (editing = null)} scopes={circuit.scopes?.length ?? 0} {viewInScope} {openProgram} {resize}
    pin={(x, y) => ((pinned = [...pinned, { id: e.id, x, y, key: ++pins }]), (editing = null))} />
{/if}

<OptionsDialog bind:open={optionsOpen} bind:settings {resetSim} />

<BomDialog bind:open={bomOpen} circuit={copy} name={files.name} tell={files.tell} />
<HistoryDialog bind:open={historyOpen} circuit={copy} restore={(v) => files.load(openVersion(v), v.name)} />
<SaveDialog bind:open={saveOpen} name={files.name} bind:format={settings.saveFormat} view={schematic ? tr('schematic') : viewName === '3d' ? tr('3D view') : tr('breadboard')} noSvg={settings.view === '3d'} save={(name, format) => ((settings.saveFormat = format), files.save(name, format))} />
<ImportDialog bind:open={files.reportOpen} report={files.report} />
<OfflineDialog bind:open={offlineOpen} />
<HelpDialog bind:open={helpOpen} importFile={(file) => files.importParts([file])} />

<style>
  .app { height: 100vh; display: flex; flex-direction: column; }
  main { flex: 1; min-height: 0; display: flex; }
  .stage { position: relative; flex: 1; min-width: 0; overflow: hidden; }
  .views { position: absolute; z-index: 2; top: 0.5rem; left: 0.6rem; display: flex; gap: 0.4rem; }
  .group { display: flex; border: 1px solid var(--control-line); border-radius: 6px; overflow: hidden; background: var(--control); }
  .views button { border: none; border-radius: 0; padding: 0.2rem 0.7rem; font-size: 0.8rem; background: none; }
  .views button + button { border-left: 1px solid var(--control-line); }
  .views button.on { background: var(--accent); color: #fff; }
  .layers button { padding: 0.2rem 0.5rem; }
  /* In the schematic the layer buttons show which breadboard view V or P goes back to. */
  .layers.dim button.on { background: var(--hover); color: var(--fg); box-shadow: inset 0 -2px var(--accent); }
  .failed { color: var(--error); font-size: 0.8rem; }
  .notice { font-size: 0.8rem; color: var(--muted); max-width: 40vw; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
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
</style>
