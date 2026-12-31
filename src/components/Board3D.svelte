<script lang="ts">
  import { tr } from '../lib/i18n';
  import { onMount, tick } from 'svelte';
  import { pinPositions, syncEnds, terminal, type Circuit, type End, type PartInst, type Pt } from '../lib/circuit';
  import { PART } from '../lib/parts';
  import { viewOf, type Result } from '../lib/simulate';
  import { PanelInput, controlTip, controlAt, controlCursor, panelPoint } from '../lib/controls';
  import type { Vec } from '../lib/parts/types';
  import type { Settings } from '../lib/settings';
  import { Scene3D } from '../lib/scene3d';
  import { addWire, wireTip, readout, pressDown, pressUp, holeTip, partTip, notesFor, sameEnd, terminalTip } from '../lib/editor';
  import type { Msg } from '../lib/messages';
  import { collides, nearestFree } from '../lib/place';
  import { boardFits, dockInstrument, moveBoard, snapBoard } from '../lib/arrange';
  import { boardsOf, type BoardPos } from '../lib/board';
  import Tip from './Tip.svelte';
  import type { Levels } from '../lib/levels';
  import { heatAlpha, heatColor, heatOf, heatSpot, pinWarnings, voltColor, voltRange } from '../lib/overlays';

  // Same props as the 2D board, so App can swap them.
  type Props = {
    circuit: Circuit;
    result: Result;
    settings: Settings;
    selected: string | null;
    snapshot: (json?: string) => void;
    onedit: (id: string, x: number, y: number) => void;
    messages: Msg[];
    /** Dark theme: dark desk and background. */
    dark?: boolean;
    /** Logic levels of the nets (logic overlay), when worked out. */
    levels?: Levels | null;
  };
  let { circuit, result, settings = $bindable(), selected = $bindable(), snapshot, onedit, messages, dark = false, levels = null }: Props = $props();

  let canvas: HTMLCanvasElement;
  let scene = $state<Scene3D>();
  let hover = $state<{ text: string; x: number; y: number; part?: string; hole?: Pt } | null>(null);
  let lit = $state<string | null>(null);
  let wireStart = $state<End | null>(null);
  /** A wire end dragged to another hole or terminal (it moves only onto places it can plug into). */
  let endDrag: { id: string; end: 'a' | 'b'; from: End; before: string } | null = null;
  let litTerm = $state<string | undefined>();
  let drag: { id: string; dx: number; dy: number; moved: boolean; before: string; x: number; y: number } | null = null;
  /** The dragged part overlaps another one: red outline, and back to its last free spot when dropped. */
  let blocked = $state(false);
  let right: { x: number; y: number } | null = null;
  /** The left button pressed on a hole or the empty desk: a click there starts or ends a wire (on a hole) or clears
   *  the selection; dragging moves the view. */
  let grab: { x: number; y: number; hole?: End; moved: boolean } | null = null;
  /** A board dragged by its edge: shown moving (with what is on it) until dropped; `ok`: the last spot
   *  where it fits (it goes there when dropped somewhere it does not fit). */
  let boardDrag: { k: number; dx: number; dy: number; from: BoardPos; ok: BoardPos } | null = null;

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
  export const cancel = () => ((wireStart = null), scene?.showGhost(null, null), cancelBoard());
  /** Esc while dragging a board: it goes back where it was. */
  function cancelBoard() {
    if (!boardDrag) return;
    boardDrag = null;
    blocked = false;
    cursor = undefined;
    scene?.endBoardDrag(boardsOf(circuit));
  }
  /** Where the mouse last was on the desk while a board was dragged, and whether the button is still down. */
  let dragPt: Pt | null = null;
  let held = false;
  /** R while a board is dragged: it is dropped at its last free spot, `turn` turns it there (false: it did not fit),
   *  and it is picked up again under the mouse, so it is never shown in two places at once. */
  export function turnDragged(turn: () => boolean): boolean {
    if (!boardDrag) return false;
    const { k } = boardDrag;
    const pt = dragPt;
    dropBoard();
    if (!turn() || !pt) return true;
    tick().then(() => {
      if (!scene || !held || boardDrag) return;
      const b = boardsOf(circuit)[k];
      if (!b) return;
      boardDrag = { k, dx: b.x - pt.x, dy: b.y - pt.y, from: { ...b }, ok: { ...b } };
      scene.beginBoardDrag(k);
      cursor = 'grabbing';
    });
    return true;
  }
  /** The view as a PNG (File → Export). */
  export const exportPng = () => scene?.png();
  /** Turns the camera to a part or a wire (problems list). */
  export const focus = (id: string) => scene?.focus(id);
  export const gridAt = (x: number, y: number): Pt | null => scene?.pick({ clientX: x, clientY: y }).point ?? null;

  onMount(() => {
    scene = new Scene3D(canvas);
    (window as unknown as { scene3d: Scene3D }).scene3d = scene; // lets browser tests find screen positions
    const ro = new ResizeObserver(([e]) => scene!.resize(e.contentRect.width, e.contentRect.height));
    ro.observe(canvas.parentElement!);
    return () => (ro.disconnect(), scene!.dispose());
  });

  /** The circuit as plain data: copied when it changes, not at every simulation update. */
  const plain = $derived($state.snapshot(circuit) as Circuit);
  $effect(() => {
    if (!scene) return;
    scene.printed = settings.resistorMarking === 'printed';
    scene.update(plain, result, selected, settings.showCurrent && settings.running, blocked);
  });
  $effect(() => scene?.setTheme(dark));
  $effect(() => scene?.setPinsOnly(!!settings.showPinsOnly));
  $effect(() => scene?.setBackdrop(settings.backdrop));
  $effect(() => scene?.setQuality(settings.quality3d));
  $effect(() => scene?.setLight(settings.lightAngle ?? 207, settings.lightHeight ?? 67, settings.lightPower ?? 1));
  /** The light window (☀ button at the bottom left of the view). */
  let lightOpen = $state(false);
  // Overlays: voltage colors (Falstad: green +, gray 0 V, red −) on the holes and the wires, floating nets light
  // gray; hot parts glow darker the hotter they are; warning rings at open pins and floating CMOS inputs.
  const logic = $derived(settings.showVoltage ? levels : null);
  const FLOAT = '#c9ced4';
  $effect(() => {
    const lv = logic;
    const range = voltRange(result);
    scene?.colorHoles(settings.highlight === 'off' ? null : lit, lv ? (strip) => {
      const n = lv.of(strip);
      const v = n?.v ?? result.v[strip];
      return n?.level === 'Z' ? FLOAT : v === undefined ? undefined : voltColor(v, range);
    } : undefined);
  });
  $effect(() => {
    if (!scene) return;
    void result; // wires rebuilt by an update get their tint again
    const colors = new Map<string, string>();
    const range = voltRange(result);
    if (logic) for (const w of circuit.wires) {
      const n = logic.of(`w:${w.id}`);
      if (n) colors.set(w.id, n.level === 'Z' ? FLOAT : voltColor(n.v, range));
    }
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
  // Wire ends on instrument terminals follow the instrument (moved, rotated, deleted).
  $effect(() => syncEnds(circuit));
  $effect(() => scene?.litTerminals([litTerm, wireStart?.on]));

  /** Wire: the first click on a hole or an instrument terminal starts it, the second one finishes it. */
  function endClick(e: End) {
    selected = null;
    if (!wireStart) return (wireStart = { x: e.x, y: e.y, ...(e.on && { on: e.on }) });
    if (!sameEnd(wireStart, e)) (snapshot(), addWire(circuit, wireStart, e));
    wireStart = null;
  }
  $effect(() => {
    if (scene) (scene.speed = settings.currentSpeed), (scene.dotSize = settings.dotSize ?? 1), scene.setLook({ glow: settings.ledGlow ?? 1, shadows: settings.shadows ?? true });
  });

  function down(e: PointerEvent) {
    if (e.button === 2) right = { x: e.clientX, y: e.clientY };
    if (e.button !== 0 || !scene) return;
    held = true;
    scene.showEndRing(null);
    const hit = scene.pick(e);
    const t = hit.terminal && terminal(circuit, hit.terminal);
    // A button acts on a click; a knob turns only with the wheel (a press on it is a press on the part).
    const c = !t ? controlOf(hit) : undefined;
    if (c && !c.ctl.knob) {
      selected = c.inst.id;
      wireStart = null;
      panel.press(c.inst, c.ctl);
      hover = { text: controlTip(c.inst, c.ctl.id), x: e.clientX, y: e.clientY, part: c.inst.id };
      canvas.setPointerCapture(e.pointerId);
    } else if (t) endClick({ ...t.pos, on: hit.terminal });
    else if (hit.part) {
      const inst = circuit.parts.find((p) => p.id === hit.part)!;
      selected = inst.id;
      wireStart = null;
      const pt = hit.point ?? { x: inst.x, y: inst.y };
      drag = { id: inst.id, dx: inst.x - pt.x, dy: inst.y - pt.y, moved: false, before: JSON.stringify(circuit), x: inst.x, y: inst.y };
      pressDown(inst);
      hover = null;
      canvas.setPointerCapture(e.pointerId);
    } else if (hit.wire) {
      selected = hit.wire;
      wireStart = null;
      // Pressed near one of its ends: that end drags to another hole or terminal.
      const w = circuit.wires.find((x) => x.id === hit.wire);
      const end = w && hit.onWire ? wireEndNear(w.id, hit.onWire) : null;
      if (w && end) {
        endDrag = { id: w.id, end: end.end, from: { ...w[end.end] }, before: JSON.stringify(circuit) };
        hover = null;
        canvas.setPointerCapture(e.pointerId);
      }
    } else if (hit.hole || hit.board === undefined) {
      grab = { x: e.clientX, y: e.clientY, hole: hit.hole && { x: hit.hole.x, y: hit.hole.y }, moved: false };
      scene.grabView(e);
      canvas.setPointerCapture(e.pointerId);
    } else if (hit.board !== undefined && hit.point) {
      const b = boardsOf(circuit)[hit.board];
      selected = `board:${hit.board}`;
      wireStart = null;
      hover = null;
      boardDrag = { k: hit.board, dx: b.x - hit.point.x, dy: b.y - hit.point.y, from: { ...b }, ok: { ...b } };
      dragPt = { ...hit.point };
      scene.beginBoardDrag(hit.board);
      cursor = 'grabbing';
      canvas.setPointerCapture(e.pointerId);
    }
  }

  function move(e: PointerEvent) {
    if (!scene) return;
    if (grab) {
      if (!grab.moved && Math.hypot(e.clientX - grab.x, e.clientY - grab.y) > 4) (grab.moved = true), (hover = null), (cursor = 'grabbing');
      if (grab.moved) return scene.dragView(e);
    }
    // The right or middle button turns or pans the camera: nothing under the mouse is looked for meanwhile.
    if (e.buttons & 6 && !endDrag && !boardDrag && !drag) return void (hover = null);
    const hit = scene.pick(e);
    if (endDrag) {
      const w = circuit.wires.find((x) => x.id === endDrag!.id);
      const t = hit.terminal && terminal(circuit, hit.terminal);
      const to: End | undefined = t ? { ...t.pos, on: hit.terminal } : hit.hole ? { x: hit.hole.x, y: hit.hole.y } : undefined;
      lit = hit.hole?.strip ?? null;
      litTerm = hit.terminal;
      if (w && to && !sameEnd(to, w[endDrag.end === 'a' ? 'b' : 'a']) && !sameEnd(to, w[endDrag.end])) w[endDrag.end] = to;
      return;
    }
    if (boardDrag) {
      if (hit.point) (dragPt = { x: hit.point.x, y: hit.point.y }), dragBoard(hit.point);
      return;
    }
    if (drag && hit.point) {
      const inst = circuit.parts.find((p) => p.id === drag!.id);
      let [x, y] = [Math.round(hit.point.x + drag.dx), Math.round(hit.point.y + drag.dy)];
      // Instruments dock behind or beside the boards and next to each other (where they fit).
      if (inst && PART[inst.type].place === 'top') {
        const at = dockInstrument(circuit, inst, { x, y });
        if (!collides(circuit, { ...inst, ...at }) || collides(circuit, { ...inst, x, y })) [x, y] = [at.x, at.y];
      }
      if (inst && (x !== inst.x || y !== inst.y)) {
        if (!drag.moved) snapshot(drag.before), pressUp(inst, true, snapshot); // undo only records real moves
        if (!drag.moved) scene.peek(inst.id); // while dragged (not on a click): see-through, its hidden legs marked
        drag.moved = true;
        inst.x = x;
        inst.y = y;
        blocked = collides(circuit, inst);
        if (!blocked) (drag.x = x), (drag.y = y);
      }
      return;
    }
    lit = hit.hole?.strip ?? null;
    litTerm = hit.terminal;
    const c = !hit.terminal && !drag ? controlOf(hit) : undefined;
    // Near an end of a wire: that end is what a press drags (marked with a ring).
    const near = hit.wire && hit.onWire ? wireEndNear(hit.wire, hit.onWire) : null;
    scene.showEndRing(near);
    cursor = c ? controlCursor(c.ctl) : near ? 'move' : hit.board !== undefined ? 'grab' : undefined;
    const text = c ? c.ctl.tip : near ? tr('Drag to move this end of the wire') : hit.board !== undefined ? tr`Breadboard ${hit.board + 1} · drag to move, click and press R to turn` : hit.terminal ? terminalTip(circuit, result, hit.terminal) : hit.part ? partTip(circuit, hit.part) : hit.wire ? wireTip(result, hit.wire) : hit.hole ? holeTip(result, hit.hole) : '';
    hover = text && !e.buttons ? { text, x: e.clientX, y: e.clientY, part: hit.part, hole: hit.part || hit.wire ? undefined : hit.hole } : null;
    scene.showGhost(wireStart, hit.point);
  }

  /** How close (pitches) to a wire's end a press grabs the end instead of selecting the wire: measured on the wire
   *  itself, height included, so only its last bit (the leg going into the hole) grabs the end. */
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

  /** Shows the dragged board where the mouse is: on the grid, snapped next to the other boards, red where it does not
   *  fit. Nothing in the circuit changes before it is dropped. */
  function dragBoard(pt: Pt) {
    const d = boardDrag!;
    const at = snapBoard(circuit, d.k, { x: pt.x + d.dx, y: pt.y + d.dy });
    const shown = scene?.draggedBoard();
    if (shown && shown.x === at.x && shown.y === at.y) return;
    blocked = !boardFits(circuit, d.k, at);
    if (!blocked) d.ok = at;
    scene?.dragBoardTo(at, blocked);
  }

  /** Drops the dragged board at its last free spot: one undo step. */
  function dropBoard() {
    const d = boardDrag!;
    boardDrag = null;
    blocked = false;
    cursor = undefined;
    if (d.ok.x !== d.from.x || d.ok.y !== d.from.y) {
      snapshot();
      moveBoard(circuit, d.k, d.ok);
    }
    scene?.endBoardDrag(boardsOf(circuit));
  }

  function up(e: PointerEvent) {
    if (e.button === 0) held = false;
    if (grab) {
      const g = grab;
      grab = null;
      scene?.releaseView();
      if (g.moved) return void (cursor = undefined);
      if (g.hole) endClick(g.hole);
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
    if (boardDrag) return dropBoard();
    const inst = drag && circuit.parts.find((p) => p.id === drag!.id);
    // Dropped on another part: to the nearest free spot, or back to the last one.
    if (inst && drag) (pressUp(inst, drag.moved, snapshot), blocked && Object.assign(inst, nearestFree(circuit, inst, 2) ?? { x: drag.x, y: drag.y }));
    drag = null;
    blocked = false;
    scene?.peek(null);
    // A right click without dragging (dragging orbits the camera) opens the part window (on a board's edge: the
    // board's window, its size).
    if (e.button === 2 && right && Math.hypot(e.clientX - right.x, e.clientY - right.y) < 5) {
      const hit = scene?.pick(e);
      const id = hit?.part ?? hit?.wire ?? (hit && !hit.hole && hit.board !== undefined ? `board:${hit.board}` : undefined);
      if (id) edit(e, id);
    }
    right = null;
  }

  function edit(e: MouseEvent, id: string) {
    selected = id;
    hover = null;
    onedit(id, e.clientX, e.clientY);
  }
</script>

<div class="wrap">
  <canvas
    bind:this={canvas}
    aria-label={tr('Breadboard 3D')}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onwheel={wheel}
    onpointerleave={() => ((hover = null), (lit = null), !boardDrag && (cursor = undefined), scene?.peek(null), scene?.showEndRing(null))}
    style:cursor={cursor}
    oncontextmenu={(e) => e.preventDefault()}
  ></canvas>
  {#if hover}
    <Tip {...hover} notes={notesFor(messages, hover.part, hover.hole)} />
  {/if}
  <div class="light">
    <button class:on={lightOpen} aria-expanded={lightOpen} title={tr('Light: where the lamp over the desk shines from')} onclick={() => (lightOpen = !lightOpen)}>{tr('☀ Light')}</button>
    {#if lightOpen}
      <div class="box" role="group" aria-label={tr('Light')}>
        <label>{tr('Direction')} <input type="range" min="0" max="359" step="1" bind:value={settings.lightAngle} aria-label={tr('Light direction')} /></label>
        <label>{tr('Height')} <input type="range" min="10" max="90" step="1" bind:value={settings.lightHeight} aria-label={tr('Light height')} /></label>
        <label>{tr('Brightness')} <input type="range" min="0.2" max="2" step="0.05" bind:value={settings.lightPower} aria-label={tr('Light brightness')} /></label>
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
  canvas { width: 100%; height: 100%; display: block; touch-action: none; }
  .light { position: absolute; left: 0.6rem; bottom: 0.6rem; display: flex; flex-direction: column-reverse; align-items: flex-start; gap: 0.3rem; font-size: 0.78rem; }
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
