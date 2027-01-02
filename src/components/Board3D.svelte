<script lang="ts">
  import { tr } from '../lib/i18n';
  import { onMount } from 'svelte';
  import { pinPositions, syncEnds, terminal, type Circuit, type End, type PartInst, type Pt } from '../lib/circuit';
  import { PART } from '../lib/parts';
  import { viewOf, type Result } from '../lib/simulate';
  import { PanelInput, controlTip, controlAt, controlCursor, panelPoint } from '../lib/controls';
  import type { Vec } from '../lib/parts/types';
  import type { Settings } from '../lib/settings';
  import { MAX_AMPS, Scene3D, type CurrentMark } from '../lib/scene3d';
  import { addWire, wireTip, readout, pressDown, pressUp, partTip, notesFor, sameEnd, terminalTip, holdable, steadyCurrent } from '../lib/editor';
  import { touch, type TouchOptions } from '../lib/touch';
  import type { Msg } from '../lib/messages';
  import { endAt, type BoardTool } from '../lib/pcb/tool.svelte';
  import { copperOf } from '../lib/pcb/copper';
  import { offBoard } from '../lib/pcb/footprints';
  import Tip from './Tip.svelte';
  import Board from './Board.svelte';
  import type { Plate } from '../lib/plate';
  import { airwires } from '../lib/pcb/ratsnest';
  import { drc } from '../lib/pcb/drc';
  import type { Levels } from '../lib/levels';
  import { BUS_COLORS, busLines } from '../lib/buslines';
  import { heatAlpha, heatColor, heatOf, heatSpot, partCurrent, pinWarnings, voltColor, voltRange } from '../lib/overlays';

  // Same props as the 2D board, so App can swap them.
  type Props = {
    circuit: Circuit;
    result: Result;
    settings: Settings;
    /** The drawing tools: moving parts goes through them, so tracks follow as in 2D. */
    tool: BoardTool;
    selected: string | null;
    snapshot: (json?: string) => void;
    onedit: (id: string, x: number, y: number) => void;
    /** A double click on a part, a wire or copper. */
    onopen: (id: string, x: number, y: number) => void;
    messages: Msg[];
    /** Dark theme: dark desk and background. */
    dark?: boolean;
    /** Logic levels of the nets (logic overlay), when worked out. */
    levels?: Levels | null;
  };
  let { circuit, result, settings = $bindable(), tool, selected = $bindable(), snapshot, onedit, onopen, messages, dark = false, levels = null }: Props = $props();

  let canvas: HTMLCanvasElement, view: HTMLDivElement, front: HTMLCanvasElement;
  /** The 2D board's picture, laid on the board: the drawing tools, the overlays and the copper by layers. */
  let sheet = $state<Board>();
  let scene = $state<Scene3D>();
  let hover = $state<{ text: string; x: number; y: number; part?: string } | null>(null);
  /** The net under the mouse (its node). */
  let lit = $state<string | null>(null);
  let wireStart = $state<End | null>(null);
  /** A cable's end dragged to another pad or terminal (it moves only onto places it can go to). */
  let endDrag: { id: string; end: 'a' | 'b'; from: End; before: string } | null = null;
  let litTerm = $state<string | undefined>();
  let drag: { id: string; from: Pt; moved: boolean } | null = null;
  /** The dragged part is over another one: red outline. */
  const blocked = $derived(tool.drag?.kind === 'parts' && tool.drag.blocked);
  let right: { x: number; y: number } | null = null;
  /** The left button pressed on the board or the empty desk: a click on a pad starts or ends a cable, elsewhere it clears
   *  the selection; dragging moves the view. */
  let grab: { x: number; y: number; pad?: End; moved: boolean } | null = null;
  /** The left button was pressed on the board: its picture takes the mouse until it is released. */
  let below = false;
  // Buttons and knobs on the instruments' front panels.
  const panel = new PanelInput(() => snapshot(), (inst) => viewOf(result, inst));
  let cursor = $state<string | undefined>();
  /** The control at a pick result, with its part. */
  function controlOf(hit: { part?: string; local?: Vec }) {
    const inst = hit.part ? circuit.parts.find((p) => p.id === hit.part) : undefined;
    // Instruments: a point of the front panel; parts on the board (DIP switch levers): the point seen from above.
    const at = hit.local && inst && (PART[inst.type].place === 'top' && !PART[inst.type].flat ? panelPoint(hit.local) : ([hit.local[0], hit.local[1]] as [number, number]));
    const ctl = inst && at ? controlAt(inst, at) : undefined;
    return inst && ctl ? { inst, ctl } : undefined;
  }
  /** The mouse wheel over a knob turns it (instead of zooming). Runs before the camera controls see the event. */
  function wheel(e: WheelEvent) {
    const c = scene && controlOf(scene.pick(e));
    if (!c?.ctl.knob) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    panel.wheel(c.inst, c.ctl, e.deltaY);
    hover = { text: controlTip(c.inst, c.ctl.id), x: e.clientX, y: e.clientY, part: c.inst.id };
  }

  export const resetView = () => scene?.resetView();
  export const zoom = (k: number) => scene?.zoom(k);
  /** A double click: the window of what lies there. */
  function twice(e: MouseEvent) {
    if (!scene || (tool.tool !== 'select' && !tool.once)) return;
    const hit = scene.pick(e), id = hit.terminal ? undefined : hit.part ?? hit.wire ?? (hit.point ? tool.under(hit.point) : undefined);
    if (!id || controlOf(hit)) return;
    cancel(), (hover = null), onopen(id, e.clientX, e.clientY);
  }
  export const cancel = (): boolean => {
    if (drag?.moved) return tool.cancel();
    if (!wireStart) return tool.cancel();
    const had = !!wireStart;
    wireStart = null;
    scene?.showGhost(null, null);
    return had;
  };
  /** The view as a PNG (File → Export). */
  export const exportPng = () => scene?.png();
  /** Turns the camera to a part or a wire (problems list). */
  export const focus = (id: string, at?: Pt) => {
    const it = id && !at ? copperOf(plain).items.find((x) => `t:${x.ref}` === id || `n:${x.ref}` === id) : undefined;
    scene?.focus(id, at ?? it?.pts[0]);
  };
  export const gridAt = (x: number, y: number): Pt | null => scene?.pick({ clientX: x, clientY: y }).point ?? null;

  onMount(() => {
    scene = new Scene3D(canvas, settings.quality3d !== 'low', view);
    scene.setPlate({ svg: () => sheet?.sheet(), front });
    // The camera went round to the other side of the board: that side is worked on.
    scene.onside = (under) => { if (under !== tool.flipped) (seen = under), tool.turnOver(); };
    (window as unknown as { scene3d: Scene3D }).scene3d = scene; // lets browser tests find screen positions
    const ro = new ResizeObserver(([e]) => scene!.resize(e.contentRect.width, e.contentRect.height));
    ro.observe(canvas.parentElement!);
    return () => (ro.disconnect(), scene!.dispose());
  });

  /** The circuit as plain data (copied when it changes, not at every simulation update), with what is being dragged where
   *  the mouse holds it. */
  const plain = $derived($state.snapshot(circuit) as Circuit);
  const shown = $derived(tool.draft ?? plain);
  // From below or from above: the same switch as in 2D.
  let seen: boolean | undefined;
  $effect(() => {
    if (scene && seen !== tool.flipped) scene.resetView((seen = tool.flipped));
  });
  $effect(() => {
    if (!scene) return;
    scene.printed = settings.resistorMarking === 'printed';
    scene.update(shown, result, selected, settings.showCurrent && settings.running, blocked);
  });
  $effect(() => scene?.setTheme(dark));
  $effect(() => scene?.setPinLabels(!!settings.showPinLabels, !!settings.showPinsOnly));
  $effect(() => scene?.setBackdrop(settings.backdrop));
  $effect(() => scene?.setQuality(settings.quality3d));
  $effect(() => scene?.setLight(settings.lightAngle ?? 207, settings.lightHeight ?? 67, settings.lightPower ?? 1));
  /** The light window (☀ button at the bottom left of the view). */
  let lightOpen = $state(false);

  // ---- the picture on the board ----
  const drawing = $derived((tool.tool !== 'select' && tool.tool !== 'cable' && tool.tool !== 'measure') || !!tool.picking);
  /** Bodies of the parts: as they look, seen through (also while something is drawn under them), or not at all. */
  const solid = $derived(tool.parts === 'outline' ? 0 : tool.parts === 'faded' || drawing ? 0.3 : 1);
  /** Something of the picture shows, so what stands in front of the board must hide it. */
  const plateOn = $derived(settings.look3d === 'layers' || solid < 1 || tool.tool !== 'select' || !!tool.drag || tool.group.length > 0 || !!selected?.match(/^([tzsc]:|board$)/)
    || settings.showPinLabels || settings.showPinsOnly || settings.showLoad || settings.showWireCurrent || settings.showTemp || settings.showDrop || settings.showDensity || settings.showField || settings.showEmc || tool.emcOpen || settings.showVoltage || settings.showBuses
    || (settings.showMissing && airwires(plain).length > 0) || (settings.showRules && drc(plain).length > 0));
  $effect(() => scene?.showPlate(plateOn, solid));
  // The picture is there a moment after the scene, and its size changes with the board.
  $effect(() => { void [sheet, shown.pcb!.w, shown.pcb!.h]; scene?.invalidate(false); });
  type Hit = ReturnType<Scene3D['pick']>;
  let last: { e: Event; hit: Hit } | null = null;
  /** What is under the mouse, looked for once for each event. */
  const pick = (e: PointerEvent | MouseEvent): Hit => (last?.e === e ? last.hit : (last = { e, hit: scene!.pick(e) }).hit);
  const plate: Plate = {
    at: (e) => scene?.at(e) ?? null,
    takes(e) {
      if (below) return true;
      if (!scene || drag || endDrag || grab || wireStart || tool.tool === 'cable' || e.buttons & 6) return false;
      if (!sheet?.sheet().contains(e.target as Node)) return false;
      const hit = pick(e), inst = hit.part ? circuit.parts.find((p) => p.id === hit.part) : undefined;
      if (hit.terminal || hit.wire) return drawing && !!hit.wire;
      return !inst || ((drawing || tool.tool === 'measure') && !offBoard(inst.type));
    },
    pan(step: 'start' | 'move' | 'end', e: PointerEvent | null) {
      if (step === 'start') scene?.grabView(e!);
      else if (step === 'move') scene?.dragView(e!);
      else scene?.releaseView();
    },
    lit: (node) => (lit = node),
  };
  // Overlays: voltage colors (Falstad: green +, gray 0 V, red −) on the copper and the cables, floating nets light
  // gray; hot parts glow darker the hotter they are; warning rings at open pins and floating CMOS inputs.
  const logic = $derived(settings.showVoltage ? levels : null);
  const FLOAT = '#c9ced4';
  const buses = $derived(settings.showBuses ? busLines(plain) : null);
  $effect(() => {
    if (!scene) return;
    const colors = new Map<string, string>(), range = voltRange(result);
    if (logic) for (const node of copperOf(plain).members.keys()) {
      const n = logic.of(node), v = n?.v ?? result.v[node];
      const color = n?.level === 'Z' ? FLOAT : v === undefined ? undefined : voltColor(v, range);
      if (color) colors.set(node, color);
    }
    for (const [ref, l] of buses ?? []) { const node = copperOf(plain).node.get(ref); if (node) colors.set(node, BUS_COLORS[l.bus]); }
    if (lit && settings.highlight !== 'off') colors.set(lit, '#8bf08b');
    scene.colorNets(colors);
  });
  $effect(() => {
    if (!scene) return;
    void result; // wires rebuilt by an update get their tint again
    const colors = new Map<string, string>();
    const range = voltRange(result);
    if (logic) for (const w of circuit.wires) {
      const n = logic!.of(`w:${w.id}`);
      if (n) colors.set(w.id, n.level === 'Z' ? FLOAT : voltColor(n.v, range));
    }
    if (buses) for (const w of circuit.wires) { const l = buses.get(w.a.on ?? '') ?? buses.get(w.b.on ?? ''); if (l) colors.set(w.id, BUS_COLORS[l.bus]); }
    scene.tintWires(colors);
  });
  $effect(() => {
    if (!scene) return;
    const list = settings.showWarnings && levels ? pinWarnings(circuit, levels) : [];
    scene.setWarnings(list.flatMap((wn) => {
      const [id, pin] = wn.key.split('.');
      const inst = circuit.parts.find((p) => p.id === id);
      const at = inst && pinPositions(inst).find((q) => q.id === pin);
      return at ? [{ x: at.x, y: at.y, color: wn.kind === 'floating' ? '#d6336c' : '#e8590c' }] : [];
    }));
  });
  $effect(() => {
    if (!scene) return;
    const list = settings.showHeat ? heatOf(circuit, result) : [];
    scene.setHeat(list.flatMap((h) => {
      const inst = circuit.parts.find((p) => p.id === h.id);
      return inst ? [{ ...heatSpot(inst), color: heatColor(h.load), alpha: heatAlpha(h.load) }] : [];
    }));
  });
  $effect(() => {
    if (!scene) return;
    const marks: (CurrentMark & { size: number })[] = [];
    if (settings.showWireCurrent) {
      for (const w of circuit.wires) {
        const now = steadyCurrent(result, `i:w:${w.id}`, result.wireI[w.id] ?? 0);
        marks.push({ wire: w.id, ...now });
      }
      for (const inst of circuit.parts) {
        const i = partCurrent(result, inst);
        if (i === undefined) continue;
        const [a, b] = pinPositions(inst);
        const { x, y, z } = heatSpot(inst);
        marks.push({ x, y, z: z + 0.2, dx: b.x - a.x, dy: b.y - a.y, ...steadyCurrent(result, `i:${inst.id}#0`, i) });
      }
    }
    // The same threshold as in 2D; in a huge circuit the largest currents.
    scene.setCurrents(marks.filter((m) => m.size >= 1e-5).sort((a, b) => b.size - a.size).slice(0, MAX_AMPS));
  });
  // Wire ends on instrument terminals follow the instrument (moved, rotated, deleted).
  $effect(() => syncEnds(circuit));
  $effect(() => scene?.litTerminals([litTerm, wireStart?.on]));

  /** The pad under the mouse on the board's side that is seen, with its hole or copper there. */
  const padAt = (hit: { board?: 'F' | 'B'; point: Pt | null }): End | undefined => {
    const at = hit.board && hit.point ? endAt(plain, hit.point, 0.45) : null;
    return at?.pad ? at : undefined;
  };
  /** Cable: the first click on a pad or an instrument terminal starts it, the second one finishes it. */
  function endClick(e: End) {
    selected = null;
    if (!wireStart) return (wireStart = { x: e.x, y: e.y, on: e.on, ...(e.pad && { pad: true as const }) });
    if (!sameEnd(wireStart, e)) (snapshot(), addWire(circuit, wireStart, e));
    wireStart = null;
  }
  $effect(() => {
    if (scene) (scene.speed = settings.currentSpeed), (scene.dotSize = settings.dotSize ?? 1), scene.setLook({ glow: settings.ledGlow ?? 1, shadows: settings.shadows ?? true });
  });

  // Fingers: hold for a window, as a right click (see lib/touch.ts); two fingers are the camera's.
  const fingers: TouchOptions = {
    begin() {
      const [was, wire, board] = [selected, wireStart, sheet?.hold()];
      return () => {
        below = false;
        if (drag) drag.moved = true;
        if (grab) grab.moved = true;
        up({ button: 0 } as PointerEvent);
        board?.();
        (selected = was), (wireStart = wire), (hover = null), (cursor = undefined);
        scene?.showGhost(null, null);
      };
    },
    find(e) {
      if (!scene) return;
      const { clientX, clientY } = e, hit = pick(e), id = drawing || tool.tool === 'measure' ? undefined : hit.part ?? hit.wire;
      const type = id && circuit.parts.find((p) => p.id === id)?.type;
      if (type && !holdable(PART[type])) return;
      const at = new MouseEvent('contextmenu', { clientX, clientY });
      if (id) return () => edit(at, id);
      if (hit.board || drawing) return () => ((wireStart = null), sheet?.openMenu(new MouseEvent('click', at)));
    },
  };

  /** A click on a pad of the part that was selected already starts a track there. */
  let chosenBefore = false;
  function down(e: PointerEvent) {
    if (!e.isPrimary) return; // a second finger zooms, it presses nothing
    if (e.button === 2) right = { x: e.clientX, y: e.clientY };
    if (e.button !== 0 || !scene) return;
    if (plate.takes(e)) return void ((below = true), (hover = null));
    scene.showEndRing(null);
    const hit = pick(e);
    const t = hit.terminal && terminal(circuit, hit.terminal);
    // A button acts on a click; a knob turns only with the wheel (a press on it is a press on the part).
    const c = !t ? controlOf(hit) : undefined;
    if (c && !c.ctl.knob) {
      selected = c.inst.id;
      wireStart = null;
      panel.press(c.inst, c.ctl);
      hover = { text: controlTip(c.inst, c.ctl.id), x: e.clientX, y: e.clientY, part: c.inst.id };
      view.setPointerCapture(e.pointerId);
    } else if (t) endClick({ ...t.pos, on: hit.terminal });
    else if (hit.part) {
      const inst = circuit.parts.find((p) => p.id === hit.part)!;
      chosenBefore = selected === inst.id;
      selected = inst.id;
      wireStart = null;
      drag = { id: inst.id, from: { x: e.clientX, y: e.clientY }, moved: false };
      if (hit.point) tool.grab(inst.id, hit.point);
      pressDown(inst);
      hover = null;
      view.setPointerCapture(e.pointerId);
    } else if (hit.wire) {
      selected = hit.wire;
      wireStart = null;
      // Pressed near one of its ends: that end drags to another pad or terminal.
      const w = circuit.wires.find((x) => x.id === hit.wire);
      const end = w && hit.onWire ? wireEndNear(w.id, hit.onWire) : null;
      if (w && end) {
        endDrag = { id: w.id, end: end.end, from: { ...w[end.end] }, before: JSON.stringify(circuit) };
        hover = null;
        view.setPointerCapture(e.pointerId);
      }
    } else {
      grab = { x: e.clientX, y: e.clientY, pad: tool.tool === 'cable' || wireStart ? padAt(hit) : undefined, moved: false };
      scene.grabView(e);
      view.setPointerCapture(e.pointerId);
    }
  }

  function move(e: PointerEvent) {
    if (!scene) return;
    if (plate.takes(e)) { hover = null; litTerm = undefined; cursor = undefined; scene.showEndRing(null); return; }
    if (!e.buttons) sheet?.leave();
    if (grab) {
      if (!grab.moved && Math.hypot(e.clientX - grab.x, e.clientY - grab.y) > 4) (grab.moved = true), (hover = null), (cursor = 'grabbing');
      if (grab.moved) return scene.dragView(e);
    }
    // The right or middle button turns or pans the camera: nothing under the mouse is looked for meanwhile.
    if (e.buttons & 6 && !endDrag && !drag) return void (hover = null);
    const hit = pick(e);
    if (endDrag) {
      const w = circuit.wires.find((x) => x.id === endDrag!.id);
      const t = hit.terminal && terminal(circuit, hit.terminal);
      const to: End | undefined = t ? { ...t.pos, on: hit.terminal } : padAt(hit);
      litTerm = hit.terminal;
      if (w && to && !sameEnd(to, w[endDrag.end === 'a' ? 'b' : 'a']) && !sameEnd(to, w[endDrag.end])) w[endDrag.end] = to;
      return;
    }
    if (drag) {
      // A click is not a drag: only a real move picks the part up.
      if (!hit.point || (!drag.moved && Math.hypot(e.clientX - drag.from.x, e.clientY - drag.from.y) < 4)) return;
      const inst = circuit.parts.find((p) => p.id === drag!.id);
      if (!drag.moved && inst) pressUp(inst, true, snapshot), scene.peek(inst.id); // see-through, its hidden legs marked
      drag.moved = true;
      tool.mouseAt = hit.point;
      tool.move(hit.point);
      return;
    }
    const pad = padAt(hit);
    lit = (pad?.on && copperOf(plain).node.get(pad.on)) || null;
    litTerm = hit.terminal;
    const c = !hit.terminal && !drag ? controlOf(hit) : undefined;
    // Near an end of a wire: that end is what a press drags (marked with a ring).
    const near = hit.wire && hit.onWire ? wireEndNear(hit.wire, hit.onWire) : null;
    scene.showEndRing(near);
    cursor = c ? controlCursor(c.ctl) : near ? 'move' : pad ? 'crosshair' : undefined;
    const text = c ? c.ctl.tip : near ? tr('Drag to move this end of the wire') : hit.terminal ? terminalTip(circuit, result, hit.terminal) : hit.part ? partTip(circuit, hit.part) : hit.wire ? wireTip(result, hit.wire) : pad?.on ? `${pad.on} · ${readout(result, `v:${lit}`, result.v[lit ?? ''] ?? 0, 'V')}` : '';
    hover = text && !e.buttons ? { text, x: e.clientX, y: e.clientY, part: hit.part } : null;
    scene.showGhost(wireStart, hit.point);
  }

  /** How close (pitches) to a wire's end a press grabs the end instead of selecting the wire: measured on the wire
   *  itself, height included, so only its last bit (the leg going into the pad) grabs the end. */
  const END_GRAB = 0.75;
  /** The end of wire `id` a press at `on` (a point on the wire, `h` above the board) would drag, if any. */
  function wireEndNear(id: string, on: Pt & { h: number }): (Pt & { end: 'a' | 'b' }) | null {
    const w = circuit.wires.find((x) => x.id === id);
    if (!w) return null;
    // The plug's tip sits a little above the board; below that counts as the tip.
    const d = (q: Pt) => Math.hypot(q.x - on.x, q.y - on.y, Math.max(0, on.h - 0.35));
    const end = d(w.a) <= d(w.b) ? 'a' : 'b';
    return d(w[end]) <= END_GRAB ? { x: w[end].x, y: w[end].y, end } : null;
  }

  function up(e: PointerEvent) {
    if (below && e.button === 0) return void (below = false);
    if (grab) {
      const g = grab;
      grab = null;
      scene?.releaseView();
      if (g.moved) return void (cursor = undefined);
      if (g.pad) endClick(g.pad);
      else (selected = null), (wireStart = null);
      return;
    }
    if (endDrag) {
      const d = endDrag;
      const w = circuit.wires.find((x) => x.id === d.id);
      // Undo records only a real move.
      if (w && !sameEnd(w[d.end], d.from)) snapshot(d.before);
      endDrag = null;
      return;
    }
    if (drag) {
      const inst = circuit.parts.find((p) => p.id === drag!.id);
      if (drag.moved) tool.drop();
      else {
        tool.drag = null;
        if (inst) pressUp(inst, false, snapshot);
        const p = chosenBefore && inst && !offBoard(inst.type) ? scene?.at(e) : null;
        if (p) tool.startAt(p);
      }
      drag = null;
    }
    scene?.peek(null);
    // A right click without dragging (dragging orbits the camera) opens the part window (on the board: the board's
    // window, its size).
    if (e.button === 2 && right && Math.hypot(e.clientX - right.x, e.clientY - right.y) < 5) {
      const hit = pick(e), id = drawing || tool.tool === 'measure' ? undefined : hit.part ?? hit.wire;
      if (id) edit(e, id);
      else if (hit.board || drawing) (wireStart = null), sheet?.openMenu(e);
    }
    right = null;
  }

  function edit(e: MouseEvent, id: string) {
    hover = null;
    if (tool.group.length > 1 && tool.group.includes(id)) return onedit('group', e.clientX, e.clientY);
    selected = id;
    onedit(id, e.clientX, e.clientY);
  }
</script>

<div class="wrap">
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="view"
    bind:this={view}
    use:touch={fingers}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
    onwheel={wheel}
    ondblclick={twice}
    onpointerleave={() => (sheet?.leave(), (hover = null), (lit = null), (cursor = undefined), scene?.peek(null), scene?.showEndRing(null))}
    style:cursor={cursor}
    oncontextmenu={(e) => e.preventDefault()}
  >
    <canvas bind:this={canvas} aria-label={tr('Board in 3D')}></canvas>
    <Board bind:this={sheet} {plate} {circuit} {result} {settings} {tool} {levels} bind:selected {snapshot} {onedit} {onopen} {messages} />
    <canvas class="front" bind:this={front} aria-hidden="true"></canvas>
  </div>
  {#if hover}
    <Tip {...hover} notes={notesFor(messages, hover.part)} />
  {/if}
  <div class="light">
    <button class:on={lightOpen} aria-expanded={lightOpen} title={tr('Light: where the lamp over the desk shines from')} onclick={() => (lightOpen = !lightOpen)}>{tr('☀ Light')}</button>
    {#if lightOpen}
      <div class="box" role="group" aria-label={tr('Light')}>
        <label>{tr('Direction')} <input type="range" min="0" max="359" step="1" bind:value={settings.lightAngle} aria-label={tr('Light direction')} /></label>
        <label>{tr('Height')} <input type="range" min="10" max="90" step="1" bind:value={settings.lightHeight} aria-label={tr('Light height')} /></label>
        <label>{tr('Brightness')} <input type="range" min="0" max="2" step="0.05" bind:value={settings.lightPower} aria-label={tr('Light brightness')} /></label>
        <div class="mode" role="radiogroup" aria-label={tr('Light or dark mode')}>
          <span>{tr('Mode')}</span>
          {#each [['light', '☀ ' + tr('Light|theme')], ['dark', '☾ ' + tr('Dark')], ['system', tr('System')]] as [v, label] (v)}
            <button role="radio" aria-checked={settings.theme === v} class:on={settings.theme === v} onclick={() => (settings.theme = v as typeof settings.theme)}>{label}</button>
          {/each}
        </div>
        <button onclick={() => Object.assign(settings, { lightAngle: 207, lightHeight: 67, lightPower: 1 })}>{tr('Default')}</button>
      </div>
    {/if}
  </div>
</div>

<style>
  .wrap { position: absolute; inset: 0; }
  .view { position: absolute; inset: 0; touch-action: none; user-select: none; }
  canvas { width: 100%; height: 100%; display: block; }
  .front { position: absolute; inset: 0; pointer-events: none; }
  .light { position: absolute; z-index: 1; right: calc(0.6rem + var(--tab-right, 0px)); top: 0.6rem; display: flex; flex-direction: column; align-items: flex-end; gap: 0.3rem; font-size: 0.78rem; }
  .light > button { padding: 0.2rem 0.55rem; border-radius: 5px; border: 1px solid var(--line); background: var(--bar); color: var(--fg); opacity: 0.85; }
  .light > button.on, .light > button:hover { opacity: 1; border-color: var(--accent); }
  .box { display: grid; gap: 0.3rem; padding: 0.5rem 0.6rem; border: 1px solid var(--line); border-radius: 6px; background: var(--bar); color: var(--fg); box-shadow: 0 4px 16px var(--shadow); }
  .box label { display: grid; grid-template-columns: 5.5rem 9rem; align-items: center; }
  .box > button { justify-self: end; font-size: 0.75rem; }
  .box input[type='range'] { accent-color: var(--accent); }
  .mode { display: flex; align-items: center; gap: 0.25rem; }
  .mode span { width: 5.5rem; }
  .mode button { font-size: 0.75rem; padding: 0.1rem 0.45rem; }
  .mode button.on { border-color: var(--accent); color: var(--accent); }
</style>
