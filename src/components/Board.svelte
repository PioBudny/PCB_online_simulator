<script lang="ts">
  import { tr } from '../lib/i18n';
  import { nameOf, pinText } from '../lib/parts/names';
  import { ROW_LABELS, boardRect, colsOf, railXs, holeAt, holeName, boardsOf, turnsOf, useBoards } from '../lib/board';
  import { pinPositions, syncEnds, wireBows, wireMid, wirePath, type Circuit, type End, type PartInst, type Pt, type Wire } from '../lib/circuit';
  import { PART } from '../lib/parts';
  import { viewOf, type Result } from '../lib/simulate';
  import type { Settings } from '../lib/settings';
  import { addWire, wireTip, readout, steadyCurrent, pressDown, pressUp, holeTip, partTip, notesFor, Flow, flowKeys, dotGaps, MIN_FLOW, sameEnd, terminalTip } from '../lib/editor';
  import { badgeSpot, badgeSvg, collides, deskRects, nearestFree } from '../lib/place';
  import { boardFits, dockInstrument, moveBoard, snapBoard } from '../lib/arrange';
  import { burnReason, burnt, type Msg } from '../lib/messages';
  import Tip from './Tip.svelte';
  import { picture } from '../lib/image';
  import { circuitNets, netMembers, netOf } from '../lib/nets';
  import { hiddenPins, pinLabels, pinsOnlyHides } from '../lib/pins';
  import { LEVEL_NAMES, type Levels } from '../lib/levels';
  import { heatAlpha, heatColor, heatOf, partCurrent, pinWarnings, voltColor, voltRange, wireWidth } from '../lib/overlays';
  import { si } from '../lib/parts/format';
  import { useGlow } from '../lib/parts/light';
  import { PanelInput, controlTip, controlAt, controlCursor, localPoint } from '../lib/controls';

  type Props = {
    circuit: Circuit;
    result: Result;
    settings: Settings;
    selected: string | null;
    /** Saves an undo step before a change (optionally the given earlier JSON state). */
    snapshot: (json?: string) => void;
    /** Opens the part/wire window next to the mouse. */
    onedit: (id: string, x: number, y: number) => void;
    /** Diagnostics, shown in the hover tips. */
    messages: Msg[];
    /** Logic levels of the nets (logic overlay), when worked out. */
    levels?: Levels | null;
  };
  let { circuit, result, settings, selected = $bindable(), snapshot, onedit, messages, levels = null }: Props = $props();
  // Overlays (see overlays.ts): voltage colors and logic levels, current values, heat, warnings, pin labels.
  const logic = $derived(settings.showVoltage ? levels : null);
  const heat = $derived(settings.showHeat ? heatOf(circuit, result) : []);
  const warnings = $derived(settings.showWarnings && levels ? pinWarnings(circuit, levels) : []);
  const range = $derived(voltRange(result));
  /** Voltage color of a strip, wire (`w:<id>`) or pin's net with the voltage overlay on (none: floating, or off). */
  const vc = (key: string, v?: number) => {
    if (!logic) return undefined;
    const n = logic.of(key);
    if (n?.level === 'Z') return undefined;
    const x = n?.v ?? v;
    return x === undefined ? undefined : voltColor(x, range);
  };
  /** An arrow (a small triangle) at `at` pointing along (dx, dy). */
  const arrow = (at: Pt, dx: number, dy: number, s = 0.32) => {
    const l = Math.hypot(dx, dy) || 1;
    const [ux, uy] = [dx / l, dy / l];
    const p = (a: number, b: number) => `${(at.x + ux * a - uy * b).toFixed(3)},${(at.y + uy * a + ux * b).toFixed(3)}`;
    return `${p(s, 0)} ${p(-s * 0.6, s * 0.6)} ${p(-s * 0.6, -s * 0.6)}`;
  };
  const boxOf = (inst: PartInst) => {
    const b = PART[inst.type].box;
    return typeof b === 'function' ? b(inst.p) : b;
  };
  /** Logic level of a strip, wire (`w:<id>`) or pin, with the overlay on. */
  const lv = (key: string) => logic?.level(key);

  const boards = $derived(boardsOf(circuit));
  const holes = $derived([...useBoards(boards)]);
  /** The boards and the instruments behind them. */
  function home() {
    const rs = deskRects(circuit);
    const [x0, y0] = [Math.min(...rs.map((r) => r.x0)) - 5.4, Math.min(...boards.map((b) => boardRect(b).y0 - 13.5), ...rs.map((r) => r.y0 - 2))];
    return { x: x0, y: y0, w: Math.max(...rs.map((r) => r.x1)) + 1.4 - x0, h: Math.max(...rs.map((r) => r.y1)) + 0.5 - y0 };
  }
  let vb = $state(home());
  let svg: SVGSVGElement;
  let hover = $state<{ text: string; x: number; y: number; part?: string; hole?: Pt } | null>(null);
  let hoverStrip = $state<string | null>(null);
  /** The hovered strip, wire (`w:<id>`) or terminal (`part.pin`): its whole net is highlighted. */
  let hoverKey = $state<string | null>(null);
  /** Nets of the circuit, recomputed only when the circuit changes. */
  const nets = $derived(circuitNets(circuit));
  /** Strips, wires and pins of the hovered net. */
  const net = $derived(hoverKey === null || settings.highlight !== 'net' ? null : netMembers(nets, netOf(nets, hoverKey)));
  /** Net voltage at a wire, for its tip. */
  function wireVolts(w: Circuit['wires'][number]) {
    const node = w.a.on ?? holeAt(w.a.x, w.a.y)?.strip ?? (w.b.on || holeAt(w.b.x, w.b.y)?.strip);
    const v = node && result.v[node];
    return typeof v === 'number' ? ` · ${readout(result, `v:${node}`, v, 'V')}` : '';
  }
  let wireStart = $state<End | null>(null);
  let cursor = $state<Pt>({ x: 0, y: 0 });
  let drag: { id: string; dx: number; dy: number; moved: boolean; before: string; x: number; y: number } | null = null;
  /** The dragged part overlaps another one: it is outlined red and goes back to its last free spot when dropped. */
  let blocked = $state(false);
  let pan: { cx: number; cy: number; x: number; y: number; scale: number; moved: boolean } | null = null;
  /** A hole pressed: a click there starts or ends a wire, dragging from it moves the view (as the empty background). */
  let pressedHole: End | null = null;
  /** A board dragged by its handle or edge; `blockedBoard`: it would overlap something where the mouse is. */
  let boardDrag = $state<{ k: number; dx: number; dy: number; before: string; moved: boolean } | null>(null);
  let blockedBoard = $state(false);
  /** A wire end being dragged to another hole or terminal; `from`: where it was (it goes back there if dropped
   *  where it cannot plug in). */
  let endDrag = $state<{ id: string; end: 'a' | 'b'; from: End; before: string; moved: boolean; ok: boolean } | null>(null);
  /** How close (pitches) to a wire's end a press grabs the end instead of the whole wire. */
  const END_GRAB = 0.55;
  const ENDS = ['a', 'b'] as const;

  function endDown(e: PointerEvent, w: Wire, end: 'a' | 'b') {
    if (e.button !== 0) return;
    e.stopPropagation();
    selected = w.id;
    wireStart = null;
    endDrag = { id: w.id, end, from: { ...w[end] }, before: JSON.stringify(circuit), moved: false, ok: true };
    svg.setPointerCapture(e.pointerId);
  }
  /** Straight wires on top of each other are bent apart, so each one shows (see wireBows). */
  const bows = $derived(wireBows(circuit.wires));
  /** The wire under the mouse (its ends get handles) and the end the mouse is close enough to grab. */
  let hoverWire = $state<string | null>(null);
  let nearEnd = $state<{ id: string; end: 'a' | 'b' } | null>(null);
  /** The handles go a moment after the mouse leaves the wire: the handle under the mouse must not disappear (and take
   *  the press with it) while the mouse passes from the wire onto it. */
  let unhover: ReturnType<typeof setTimeout> | undefined;
  function hoverEnd(w: string | null, end: { id: string; end: 'a' | 'b' } | null) {
    clearTimeout(unhover);
    if (w) return void ((hoverWire = w), (nearEnd = end));
    unhover = setTimeout(() => ((hoverWire = null), (nearEnd = null)), 150);
  }
  function endNear(e: PointerEvent, w: Wire) {
    const g = toGrid(e);
    const d = (q: Pt) => Math.hypot(q.x - g.x, q.y - g.y);
    const end: 'a' | 'b' = d(w.a) <= d(w.b) ? 'a' : 'b';
    return d(w[end]) <= END_GRAB ? { id: w.id, end } : null;
  }
  function wireDown(e: PointerEvent, w: Wire) {
    e.stopPropagation();
    wireStart = null;
    const g = toGrid(e);
    const d = (q: Pt) => Math.hypot(q.x - g.x, q.y - g.y);
    const end = d(w.a) <= d(w.b) ? 'a' : 'b';
    if (d(w[end]) <= END_GRAB) return endDown(e, w, end);
    selected = w.id;
  }
  /** The hole or instrument terminal under the cursor, if a wire end can go there. */
  function endTarget(at: Pt): End | null {
    let near = 0.7, term: End | null = null;
    for (const inst of circuit.parts)
      for (const q of pinPositions(inst)) {
        const d = q.terminal ? Math.hypot(q.x - at.x, q.y - at.y) : 1;
        if (d < near) (near = d), (term = { x: q.x, y: q.y, on: `${inst.id}.${q.id}` });
      }
    if (term) return term;
    const h = holeAt(Math.round(at.x), Math.round(at.y));
    return h ? { x: h.x, y: h.y } : null;
  }
  function dragEnd() {
    const d = endDrag!;
    const w = circuit.wires.find((x) => x.id === d.id);
    if (!w) return void (endDrag = null);
    const other = w[d.end === 'a' ? 'b' : 'a'];
    const to = endTarget(cursor);
    d.ok = !!to && !sameEnd(to, other);
    const next: End = to ?? { x: cursor.x, y: cursor.y };
    if (sameEnd(next, w[d.end]) && next.x === w[d.end].x && next.y === w[d.end].y) return;
    d.moved = true;
    w[d.end] = next;
  }
  function dropEnd() {
    const d = endDrag!;
    const w = circuit.wires.find((x) => x.id === d.id);
    // Undo records only a real move: the end plugged in somewhere else.
    if (w && d.moved && (!d.ok || sameEnd(w[d.end], d.from))) w[d.end] = d.from;
    else if (w && d.moved) snapshot(d.before);
    endDrag = null;
  }

  export function resetView() {
    vb = home();
  }
  export function cancel() {
    wireStart = null;
  }
  /** Centers the view on a part or a wire (problems list), keeping the zoom. */
  export function focus(id: string) {
    const inst = circuit.parts.find((p) => p.id === id);
    const w = circuit.wires.find((w) => w.id === id);
    const pts = inst ? pinPositions(inst) : w ? [w.a, w.b] : [];
    if (!pts.length) return;
    const [x, y] = [(Math.min(...pts.map((p) => p.x)) + Math.max(...pts.map((p) => p.x))) / 2, (Math.min(...pts.map((p) => p.y)) + Math.max(...pts.map((p) => p.y))) / 2 - (inst ? 1 : 0)];
    vb = { ...vb, x: x - vb.w / 2, y: y - vb.h / 2 };
  }
  /** Parts drawn burnt (darkened, with a badge). */
  const scorched = $derived(burnt(circuit, result));
  /** Where their badges go: the top right corner of the drawing (measured once drawn), else of the body. */
  let badges = $state<Record<string, Pt>>({});
  $effect(() => {
    const at: Record<string, Pt> = {};
    for (const inst of circuit.parts.filter((p) => scorched.has(p.id))) {
      const g = svg.querySelector<SVGGraphicsElement>(`[data-part="${inst.id}"] > g`);
      const b = g?.getBBox();
      if (!b?.width) continue;
      const k = inst.rot * 90 * (Math.PI / 180);
      const corners = [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]].map(([x, y]) => ({ x: inst.x + x * Math.cos(k) - y * Math.sin(k), y: inst.y + x * Math.sin(k) + y * Math.cos(k) }));
      at[inst.id] = { x: Math.max(...corners.map((c) => c.x)), y: Math.min(...corners.map((c) => c.y)) };
    }
    if (JSON.stringify(at) !== JSON.stringify(badges)) badges = at;
  });
  /** A picture of all boards and instruments (File → Export), without the moving current dots. */
  export const exportPicture = () => picture(svg, { background: getComputedStyle(svg.parentElement!).backgroundColor, drop: '.flow, .ghost' });
  /** Board point under a screen position (dropping a part from the components panel). */
  export const gridAt = (x: number, y: number): Pt => toGrid({ clientX: x, clientY: y });

  function toGrid(e: { clientX: number; clientY: number }): Pt {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
    return { x: p.x, y: p.y };
  }

  // Buttons and knobs on the instruments' front panels.
  const panel = new PanelInput(() => snapshot(), (inst) => viewOf(result, inst));
  /** The control under the mouse: its part and cursor. */
  let overControl = $state<{ part: string; cursor: string } | null>(null);
  const controlUnder = (inst: PartInst, e: { clientX: number; clientY: number }) => controlAt(inst, localPoint(inst, toGrid(e)));

  /** Mouse wheel zooms around the cursor; over a knob of an instrument it turns the knob. */
  function wheel(e: WheelEvent) {
    e.preventDefault();
    const id = (e.target as Element).closest?.('[data-part]')?.getAttribute('data-part');
    const inst = id ? circuit.parts.find((p) => p.id === id) : undefined;
    const ctl = inst && controlUnder(inst, e);
    if (inst && ctl?.knob) {
      panel.wheel(inst, ctl, e.deltaY);
      if (hover) hover = { ...hover, text: controlTip(inst, ctl.id) };
      return;
    }
    const p = toGrid(e);
    const w = Math.min(120, Math.max(6, vb.w * Math.exp(e.deltaY * 0.0015)));
    const k = w / vb.w;
    vb = { x: p.x - (p.x - vb.x) * k, y: p.y - (p.y - vb.y) * k, w, h: vb.h * k };
  }

  /** Dragging the empty background pans the view; a plain click clears the selection. */
  function down(e: PointerEvent) {
    if (e.button !== 0 && e.button !== 1) return;
    pan = { cx: e.clientX, cy: e.clientY, x: vb.x, y: vb.y, scale: svg.getScreenCTM()!.a, moved: false };
    svg.setPointerCapture(e.pointerId);
  }

  function partDown(e: PointerEvent, id: string) {
    if (e.button !== 0) return; // the middle button pans the view
    e.stopPropagation();
    const inst = circuit.parts.find((p) => p.id === id)!;
    const g = toGrid(e);
    selected = id;
    wireStart = null;
    // A button acts on a click; a knob turns only with the wheel (a press on it is a press on the part).
    const ctl = controlAt(inst, localPoint(inst, g));
    if (ctl && !ctl.knob) {
      panel.press(inst, ctl);
      if (hover) hover = { ...hover, text: controlTip(inst, ctl.id) };
      svg.setPointerCapture(e.pointerId);
      return;
    }
    drag = { id, dx: inst.x - g.x, dy: inst.y - g.y, moved: false, before: JSON.stringify(circuit), x: inst.x, y: inst.y };
    pressDown(inst);
    svg.setPointerCapture(e.pointerId);
  }

  function boardDown(e: PointerEvent, k: number) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const g = toGrid(e);
    selected = `board:${k}`;
    wireStart = null;
    boardDrag = { k, dx: boards[k].x - g.x, dy: boards[k].y - g.y, before: JSON.stringify(circuit), moved: false };
    svg.setPointerCapture(e.pointerId);
  }

  /** A right click on a board's edge or handle: the board is selected and its window (size) opens. */
  function boardMenu(e: MouseEvent, k: number) {
    e.preventDefault();
    e.stopPropagation();
    selected = `board:${k}`;
    hover = null;
    onedit(`board:${k}`, e.clientX, e.clientY);
  }

  /** Moves the dragged board where the mouse is, if it fits there (it stays at its last free spot if not). */
  function dragBoard() {
    const d = boardDrag!;
    const at = snapBoard(circuit, d.k, { x: cursor.x + d.dx, y: cursor.y + d.dy });
    const now = boards[d.k];
    if (at.x === now.x && at.y === now.y) return void (blockedBoard = false);
    blockedBoard = !boardFits(circuit, d.k, at);
    if (blockedBoard) return;
    if (!d.moved) snapshot(d.before);
    d.moved = true;
    moveBoard(circuit, d.k, at);
  }

  function move(e: PointerEvent) {
    cursor = toGrid(e);
    if (endDrag) return dragEnd();
    if (boardDrag) return dragBoard();
    if (pan) {
      const dx = (e.clientX - pan.cx) / pan.scale;
      const dy = (e.clientY - pan.cy) / pan.scale;
      // A few pixels of wobble is still a click (on a hole: a wire).
      if (Math.hypot(e.clientX - pan.cx, e.clientY - pan.cy) > 4) pan.moved = true;
      if (!pan.moved) return;
      vb.x = pan.x - dx;
      vb.y = pan.y - dy;
      return;
    }
    if (!drag) return;
    const inst = circuit.parts.find((p) => p.id === drag!.id);
    if (!inst) return;
    let [x, y] = [Math.round(cursor.x + drag.dx), Math.round(cursor.y + drag.dy)];
    // Instruments dock behind or beside the boards and next to each other (where they fit).
    if (PART[inst.type].place === 'top') {
      const at = dockInstrument(circuit, inst, { x, y });
      if (!collides(circuit, { ...inst, ...at }) || collides(circuit, { ...inst, x, y })) [x, y] = [at.x, at.y];
    }
    if (x !== inst.x || y !== inst.y) {
      if (!drag.moved) snapshot(drag.before), pressUp(inst, true, snapshot); // undo only records real moves
      drag.moved = true;
      inst.x = x;
      inst.y = y;
      blocked = collides(circuit, inst);
      if (!blocked) (drag.x = x), (drag.y = y);
    }
  }

  function up() {
    if (endDrag) return dropEnd();
    if (pan && !pan.moved) {
      if (pressedHole) holeClick(pressedHole);
      else (selected = null), (wireStart = null);
    }
    pan = null;
    pressedHole = null;
    const inst = drag && circuit.parts.find((p) => p.id === drag!.id);
    if (inst && drag) {
      pressUp(inst, drag.moved, snapshot);
      // Dropped on another part: to the nearest free spot, or back to the last one.
      if (blocked) Object.assign(inst, nearestFree(circuit, inst, 2) ?? { x: drag.x, y: drag.y });
    }
    drag = null;
    blocked = false;
    boardDrag = null;
    blockedBoard = false;
  }

  /** Wire: the first click on a hole or an instrument terminal starts it, the second one finishes it. */
  function holeClick(h: End) {
    selected = null;
    if (!wireStart) return (wireStart = { x: h.x, y: h.y, ...(h.on && { on: h.on }) });
    if (!sameEnd(wireStart, h)) {
      snapshot();
      addWire(circuit, wireStart, h);
    }
    wireStart = null;
  }

  // Wire ends on instrument terminals follow the instrument (moved, rotated, deleted).
  $effect(() => syncEnds(circuit));

  function edit(e: MouseEvent, id: string) {
    e.preventDefault();
    e.stopPropagation();
    selected = id;
    hover = null;
    onedit(id, e.clientX, e.clientY);
  }

  const tip = (e: PointerEvent, text: string, at: { part?: string; hole?: Pt } = {}) => (hover = { text, x: e.clientX, y: e.clientY, ...at });

  // Current dots: round dots along each current path, moved every frame (see Flow).
  const flows = $derived.by(() => {
    if (!settings.showCurrent || !settings.running) return [];
    const keys = flowKeys(result.segments);
    return result.segments.map((s, k) => ({ ...s, key: keys[k] })).filter((s) => Math.abs(s.i) > MIN_FLOW);
  });
  const flow = new Flow();
  /** The dots are drawn in a layer of their own over the board, so moving them does not repaint the board. */
  let dots: SVGSVGElement;
  $effect(() => {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const lengths = new Map<string, number>();
    const shown = new WeakMap<Element, [string, string]>();
    let last = performance.now();
    let raf = requestAnimationFrame(function tick(now) {
      raf = requestAnimationFrame(tick);
      const dt = still ? 0 : Math.min(0.1, (now - last) / 1000);
      last = now;
      const els = [...dots.querySelectorAll<SVGGElement>('g.flow')];
      if (!els.length) return;
      const paths = els.map((el) => {
        const path = el.firstElementChild as SVGPathElement;
        const id = el.dataset.key! + path.getAttribute('d');
        if (!lengths.has(id)) lengths.set(id, path.getTotalLength());
        return { key: el.dataset.key!, i: +el.dataset.i!, length: lengths.get(id)!, strip: el.classList.contains('strip'), gap: 0, el };
      });
      dotGaps(paths).forEach((gap, k) => (paths[k].gap = gap));
      const phase = flow.step(paths, dt, settings.currentSpeed);
      // Set on both paths of a dot (rim and dot) and only when changed: cheaper restyling than through the group.
      for (const p of paths) {
        const dash = `0 ${p.gap.toFixed(3)}`;
        const offset = (-(phase.get(p.key) ?? 0)).toFixed(3);
        const last = shown.get(p.el);
        if (last?.[0] === dash && last[1] === offset) continue;
        shown.set(p.el, [dash, offset]);
        for (const path of p.el.children as HTMLCollectionOf<SVGPathElement>) {
          if (last?.[0] !== dash) path.style.strokeDasharray = dash;
          path.style.strokeDashoffset = offset;
        }
      }
      if (lengths.size > 2000) lengths.clear();
    });
    return () => cancelAnimationFrame(raf);
  });
</script>

<div class="wrap">
  <svg
    bind:this={svg}
    viewBox="{vb.x} {vb.y} {vb.w} {vb.h}"
    role="application"
    aria-label={tr('Breadboard')}
    onwheel={wheel}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
    onlostpointercapture={up}
    oncontextmenu={(e) => e.preventDefault()}
  >
    <defs>
      <filter id="blur" x="-1" y="-1" width="3" height="3"><feGaussianBlur stdDeviation="0.35" /></filter>
      <pattern id="lg-hatch" width="0.3" height="0.3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="0.3" height="0.3" fill="#c9ced4" /><rect width="0.12" height="0.3" fill="#5f6670" />
      </pattern>
      <!-- Selection: a clear outline around the part (the grown shape minus the shape itself). -->
      <filter id="sel" x="-0.3" y="-0.3" width="1.6" height="1.6" primitiveUnits="userSpaceOnUse">
        <feMorphology in="SourceAlpha" operator="dilate" radius="0.26" result="d" />
        <feComposite in="d" in2="SourceAlpha" operator="out" result="ring" />
        <feFlood flood-color="var(--accent)" />
        <feComposite in2="ring" operator="in" />
        <feMerge><feMergeNode in="SourceGraphic" /><feMergeNode /></feMerge>
      </filter>
      <filter id="bad" x="-0.3" y="-0.3" width="1.6" height="1.6" primitiveUnits="userSpaceOnUse">
        <feMorphology in="SourceAlpha" operator="dilate" radius="0.16" result="d" />
        <feComposite in="d" in2="SourceAlpha" operator="out" result="ring" />
        <feFlood flood-color="#e53935" />
        <feComposite in2="ring" operator="in" />
        <feMerge><feMergeNode in="SourceGraphic" /><feMergeNode /></feMerge>
      </filter>
    </defs>

    {#each boards as b, k}
      {@const w = boards.length > 1 ? 6.4 : 1.6}
      {@const cols = colsOf(b)}
      {@const rails = railXs(b)}
      {@const y0 = rails.length ? -0.9 : 2.1}
      {@const h = rails.length ? 19.8 : 13.8}
      <g transform="translate({b.x} {b.y}) rotate({turnsOf(b) * 90})">
        <rect class="board" class:blocked={blockedBoard && boardDrag?.k === k} class:chosen={selected === `board:${k}`} x="-0.9" y={y0} width={cols + 0.8} height={h} rx="0.4" />
        <rect class="channel" x="-0.9" y="8.2" width={cols + 0.8} height="0.6" />
        {#if rails.length}
          {#each [0, 16] as y}
            <line class="rail plus" x1={rails[0] - 0.5} x2={rails.at(-1)! + 0.5} y1={y - 0.6} y2={y - 0.6} />
            <line class="rail minus" x1={rails[0] - 0.5} x2={rails.at(-1)! + 0.5} y1={y + 1.6} y2={y + 1.6} />
            <text class="sign" x="-0.4" y={y + 0.3}>+</text>
            <text class="sign" x="-0.4" y={y + 1.3}>−</text>
          {/each}
        {/if}
        {#each ROW_LABELS as { r, y }}
          <text class="label" x="-0.5" y={y + 0.25}>{r}</text>
        {/each}
        {#each { length: cols } as _, x}
          {#if x % 5 === 0 || x === cols - 1}<text class="label" {x} y="8.72">{x + 1}</text>{/if}
        {/each}
        <!-- Drag the board by its edge or by the handle above its top right corner (instrument leads mostly come
             down on the left); a right click on either opens the board's window (its size). -->
        <!-- svelte-ignore a11y_no_static_element_interactions (the handle is the labeled control) -->
        <rect class="edge" x="-0.9" y={y0} width={cols + 0.8} height={h} rx="0.4" onpointerdown={(e) => boardDown(e, k)} oncontextmenu={(e) => boardMenu(e, k)} />
        <g class="handle" role="button" tabindex="-1" aria-label={tr`Move breadboard ${k + 1}`} data-board={k} transform="translate({cols - 0.1 - w} {y0 - 1.3})" onpointerdown={(e) => boardDown(e, k)} oncontextmenu={(e) => boardMenu(e, k)}>
          <title>{tr('Drag to move the breadboard · click it and press R to turn it · right-click for its size')}</title>
          <rect width={w} height="1.1" rx="0.3" />
          {#each [0, 1, 2] as i}{#each [0, 1] as j}<circle class="grip" cx={0.5 + j * 0.5} cy={0.25 + i * 0.3} r="0.08" />{/each}{/each}
          {#if boards.length > 1}<text class="label" x="1.4" y="0.75">{tr`Breadboard ${k + 1}`}</text>{/if}
        </g>
      </g>
    {/each}

    {#each holes as h (h.x + ',' + h.y)}
      <!-- Only with voltage colors on do the holes follow the simulation (thousands of them, 30 updates a second). -->
      <rect
        class="hole"
        class:lit={hoverStrip === h.strip && settings.highlight !== 'off'}
        class:net={net?.strips.has(h.strip)}
        x={h.x - 0.28} y={h.y - 0.28} width="0.56" height="0.56" rx="0.1"
        data-logic={lv(h.strip)}
        style:fill={vc(h.strip, result.v[h.strip])}
        role="button"
        tabindex="-1"
        aria-label={holeName(h)}
        data-hole="{h.x},{h.y}"
        onpointerenter={(e) => ((hoverStrip = hoverKey = h.strip), tip(e, holeTip(result, h), { hole: h }))}
        onpointerleave={() => ((hoverStrip = hoverKey = null), (hover = null))}
        onpointerdown={(e) => e.button === 0 && (pressedHole = h)}
        oncontextmenu={(e) => (e.preventDefault(), e.stopPropagation(), (hover = null), onedit(`h:${h.x},${h.y}`, e.clientX, e.clientY))}
      />
    {/each}

    {#each circuit.parts as inst (inst.id)}
      {@const def = PART[inst.type]}
      <g
        class="part"
        class:selected={selected === inst.id}
        class:blocked={blocked && selected === inst.id}
        class:instrument={def.place === 'top'}
        class:pins-only={settings.showPinsOnly && pinsOnlyHides(def)}
        transform="translate({inst.x} {inst.y}) rotate({inst.rot * 90})"
        role="button"
        tabindex="0"
        aria-label="{nameOf(def)} {tr(def.label(inst.p))}"
        data-part={inst.id}
        onpointerdown={(e) => partDown(e, inst.id)}
        onpointermove={(e) => {
          if (drag) return;
          const ctl = controlUnder(inst, e);
          overControl = ctl ? { part: inst.id, cursor: controlCursor(ctl) } : null;
          tip(e, ctl ? ctl.tip : partTip(circuit, inst.id), { part: inst.id });
        }}
        onpointerleave={() => ((hover = null), (overControl = null))}
        style:cursor={overControl?.part === inst.id ? overControl.cursor : undefined}
        oncontextmenu={(e) => edit(e, inst.id)}
        onfocus={() => (selected = inst.id)}
      >
        <g class:burnt={scorched.has(inst.id)}>{@html def.art['2d'](inst.p, { ...viewOf(result, inst), printed: settings.resistorMarking === 'printed', ...useGlow(settings.ledGlow ?? 1) })}</g>
      </g>
      {@const under = hiddenPins(inst)}
      {#each pinPositions(inst).filter((p) => !p.terminal) as p}
        {@const hid = under.some((q) => q.id === p.id)}
        <circle class="pin" class:under={hid} class:loose={!holeAt(p.x, p.y)} class:net={net?.pins.has(`${inst.id}.${p.id}`)} data-logic={lv(`${inst.id}.${p.id}`)} style:fill={hid ? undefined : vc(`${inst.id}.${p.id}`)} cx={p.x} cy={p.y} r={hid ? 0.2 : 0.16} />
      {/each}
      <!-- Legs under the body: their labels while the part is hovered or selected. -->
      {#if (hover?.part === inst.id || selected === inst.id) && !settings.showPinLabels}
        {#each under as q}
          <text class="pin-tag" x={q.x} y={q.y - 0.38}>{q.tag}</text>
        {/each}
      {/if}
    {/each}

    {#each circuit.wires as w (w.id)}
      {@const wl = lv(`w:${w.id}`)}
      {@const ww = settings.showWireCurrent ? wireWidth(steadyCurrent(result, `i:w:${w.id}`, result.wireI[w.id] ?? 0).size) : undefined}
      <path class="casing" class:net={net?.wires.has(w.id)} class:selected={selected === w.id} d={wirePath(w, bows.get(w.id))} style:stroke-width={ww && ww + 0.1} />
      <path
        class="wire"
        class:selected={selected === w.id}
        d={wirePath(w, bows.get(w.id))}
        stroke={(wl && vc(`w:${w.id}`)) || w.color}
        data-logic={wl}
        style:stroke-width={ww}
        role="button"
        tabindex="0"
        aria-label={tr`Wire ${holeName(w.a)} – ${holeName(w.b)}`}
        data-wire={w.id}
        onpointerdown={(e) => wireDown(e, w)}
        style:cursor={nearEnd?.id === w.id ? 'move' : undefined}
        onpointermove={(e) => {
          hoverKey = `w:${w.id}`;
          hoverEnd(w.id, endNear(e, w));
          tip(e, nearEnd ? 'Drag to move this end of the wire' : `${wireTip(result, w.id)}${wireVolts(w)}`);
        }}
        onpointerleave={() => ((hoverKey = null), (hover = null), hoverEnd(null, null))}
        oncontextmenu={(e) => edit(e, w.id)}
        onfocus={() => (selected = w.id)}
      />
    {/each}

    <!-- Instrument terminals: above the wires, so more wires can start at a terminal that has one. -->
    {#each circuit.parts as inst (inst.id)}
      {#each pinPositions(inst).filter((p) => p.terminal) as p}
        {@const on = `${inst.id}.${p.id}`}
        <circle
          class="term"
          class:start={wireStart?.on === on}
          class:net={net?.pins.has(on)}
          cx={p.x} cy={p.y} r="0.55"
          role="button"
          tabindex="-1"
          aria-label="{nameOf(PART[inst.type])} {pinText(PART[inst.type], p.name)}"
          data-term={on}
          onpointerenter={(e) => ((hoverKey = on), tip(e, terminalTip(circuit, result, on)))}
          onpointerleave={() => ((hoverKey = null), (hover = null))}
          onpointerdown={(e) => e.button === 0 && (e.stopPropagation(), holeClick({ x: p.x, y: p.y, on }))}
        />
      {/each}
    {/each}

    <!-- Overlays drawn over parts and wires (they do not take the mouse). -->
    <g class="overlay" aria-hidden="true">
      {#each heat as hp (hp.id)}
        {@const inst = circuit.parts.find((p) => p.id === hp.id)}
        {#if inst}
          {@const [x0, y0, x1, y1] = boxOf(inst)}
          <g transform="translate({inst.x} {inst.y}) rotate({inst.rot * 90})">
            <rect class="heat" x={x0 - 0.15} y={y0 - 0.15} width={x1 - x0 + 0.3} height={y1 - y0 + 0.3} rx="0.4" fill={heatColor(hp.load)} fill-opacity={heatAlpha(hp.load) * 0.6} stroke={heatColor(hp.load)} data-heat={inst.id} />
          </g>
          {@const pins = pinPositions(inst)}
          <text class="tag heat-tag" class:over={hp.load >= 1} x={Math.min(...pins.map((p) => p.x))} y={Math.min(...pins.map((p) => p.y)) - 0.55}>{si(hp.w, 'W')}{hp.load >= 1 ? ' !' : ''}</text>
        {/if}
      {/each}
      {#if settings.showWireCurrent}
        <!-- The current of each wire and two-pin part, with an arrow the way it flows (positive: first end to second). -->
        {#each circuit.wires as w (w.id)}
          {@const c = steadyCurrent(result, `i:w:${w.id}`, result.wireI[w.id] ?? 0)}
          {#if c.size >= 1e-5}
            {@const mid = wireMid(w, bows.get(w.id))}
            {#each c.dir ? [c.dir] : [1, -1] as d}
              <polygon class="amp-arrow" points={arrow(c.dir ? mid : { x: mid.x + ((w.b.x - w.a.x) / (Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1)) * d * 0.3, y: mid.y + ((w.b.y - w.a.y) / (Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1)) * d * 0.3 }, (w.b.x - w.a.x) * d, (w.b.y - w.a.y) * d)} />
            {/each}
            <text class="tag amp" x={mid.x} y={mid.y - 0.42} data-wire-current={w.id}>{c.text}</text>
          {/if}
        {/each}
        {#each circuit.parts as inst (inst.id)}
          {@const now = partCurrent(result, inst)}
          {@const c = now === undefined ? undefined : steadyCurrent(result, `i:${inst.id}#0`, now)}
          {#if c && c.size >= 1e-5}
            {@const [a, b] = pinPositions(inst)}
            {@const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }}
            {@const side = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? { x: 0, y: 0.75 } : { x: 0.75, y: 0 }}
            {@const len = Math.hypot(b.x - a.x, b.y - a.y) || 1}
            {#each c.dir ? [c.dir] : [1, -1] as d}
              <polygon class="amp-arrow part" points={arrow({ x: mid.x + side.x + (c.dir ? 0 : ((b.x - a.x) / len) * d * 0.3), y: mid.y + side.y + (c.dir ? 0 : ((b.y - a.y) / len) * d * 0.3) }, (b.x - a.x) * d, (b.y - a.y) * d, 0.26)} />
            {/each}
            <text class="tag amp part" x={mid.x + side.x * 1.9} y={mid.y + side.y * 1.9 + 0.15} data-part-current={inst.id}>{c.text}</text>
          {/if}
        {/each}
      {/if}
      {#each warnings as wn (wn.key)}
        {@const [id, pin] = wn.key.split('.')}
        {@const inst = circuit.parts.find((p) => p.id === id)}
        {@const at = inst && pinPositions(inst).find((q) => q.id === pin)}
        {#if at}
          <g class="warn {wn.kind}" data-warning={wn.key} transform="translate({at.x} {at.y})">
            <circle r="0.42" />
            <text y="-0.55">{wn.kind === 'floating' ? tr('float') : tr('open|pin')}</text>
          </g>
        {/if}
      {/each}
      {#if logic}
        {#each logic.plan.pins as cp (cp.key)}
          {@const [id, pin] = cp.key.split('.')}
          {@const inst = circuit.parts.find((p) => p.id === id)}
          {@const at = inst && pinPositions(inst).find((q) => q.id === pin)}
          {@const l = logic.level(cp.key)}
          {#if at && l}
            <g class="badge-lv" data-logic={l} data-pin-level={cp.key} transform="translate({at.x} {at.y})">
              <title>{cp.key} ({cp.role === 'in' ? 'input' : 'output'}): {LEVEL_NAMES[l]}</title>
              <rect x="-0.27" y="-0.27" width="0.54" height="0.54" rx="0.12" />
              <text y="0.15">{l === 'X' ? '?' : l}</text>
            </g>
          {/if}
        {/each}
      {/if}
      {#if settings.showPinLabels || settings.showPinsOnly}
        {#each circuit.parts.filter((p) => settings.showPinLabels || pinsOnlyHides(PART[p.type])) as inst (inst.id)}
          {@const flat = PART[inst.type].flat}
          {#each pinLabels(inst) as p (p.id)}
            {@const [dx, dy] = p.side}
            {#if p.terminal && flat && settings.showPinsOnly}<circle class="pin-dot" cx={p.x} cy={p.y} r="0.16" />{/if}
            {#if dx}
              <text class="pin-tag all" data-tag="{inst.id}.{p.id}" x={p.x + dx * 0.3} y={p.y + 0.12} style:text-anchor={dx > 0 ? 'start' : 'end'}>{p.tag}</text>
            {:else}
              <text class="pin-tag all" data-tag="{inst.id}.{p.id}" x={p.x} y={dy > 0 ? p.y + 0.65 : p.y - (p.terminal ? (flat ? 0.42 : 0.75) : logic ? 0.42 : 0.38)}>{p.tag}</text>
            {/if}
          {/each}
        {/each}
      {/if}
    </g>

    {#each circuit.parts.filter((p) => scorched.has(p.id)) as inst (inst.id)}
      {@const at = badges[inst.id] ?? badgeSpot(inst)}
      <g class="badge" transform="translate({at.x} {at.y})" data-burnt={inst.id}>{@html badgeSvg(0.36)}<text class="why" x="0.5" y="0.13">{burnReason(circuit, result, inst.id)}</text></g>
    {/each}

    <!-- The ends of the selected or hovered wire: drag one to another hole or terminal. -->
    {#each circuit.wires.filter((w) => w.id === selected || w.id === hoverWire || w.id === endDrag?.id) as w (w.id)}
      {#each ENDS as end}
        <circle
          class="wire-end"
          class:bad={endDrag?.id === w.id && endDrag.end === end && !endDrag.ok}
          class:near={nearEnd?.id === w.id && nearEnd.end === end}
          onpointerenter={() => hoverEnd(w.id, { id: w.id, end })}
          onpointerleave={() => hoverEnd(null, null)}
          cx={w[end].x} cy={w[end].y} r="0.42"
          role="button"
          tabindex="-1"
          aria-label={tr`Wire end ${holeName(w[end])}`}
          data-wire-end="{w.id}.{end}"
          onpointerdown={(e) => endDown(e, w, end)}
        />
      {/each}
    {/each}

    {#if wireStart}
      <line class="wire ghost" x1={wireStart.x} y1={wireStart.y} x2={cursor.x} y2={cursor.y} />
    {/if}
  </svg>
  <svg class="dots" bind:this={dots} viewBox="{vb.x} {vb.y} {vb.w} {vb.h}" aria-hidden="true">
    {#each flows as f (f.key)}
      {@const w = f.wire && circuit.wires.find((w) => w.id === f.wire)}
      {@const d = w ? wirePath(w, bows.get(w.id)) : f.d}
      <!-- The dash pattern set on the group moves both: a dark rim under the yellow dot (cheaper than a filter). -->
      <g class="flow" class:strip={!f.wire && !f.part} transform={f.transform} data-key={f.key} data-i={f.i}>
        <path class="rim" {d} />
        <path {d} />
      </g>
    {/each}
  </svg>

  {#if hover}
    <Tip {...hover} notes={notesFor(messages, hover.part, hover.hole)} />
  {/if}
</div>

<style>
  /* The chosen background (Options → Background, see backdrops.ts), set by App. */
  .wrap { position: absolute; inset: 0; background: var(--backdrop, var(--stage)); }
  svg { width: 100%; height: 100%; display: block; touch-action: none; user-select: none; }
  .dots { position: absolute; inset: 0; pointer-events: none; will-change: transform; }
  .board { fill: var(--board); stroke: var(--board-edge); stroke-width: 0.08; }
  .board.blocked { stroke: #e53935; stroke-width: 0.25; }
  .board.chosen { stroke: var(--accent); stroke-width: 0.3; }
  .edge { fill: none; stroke: transparent; stroke-width: 0.5; pointer-events: stroke; cursor: move; }
  .handle { cursor: move; }
  .handle rect { fill: var(--board); stroke: var(--board-edge); stroke-width: 0.06; }
  .handle .grip { fill: var(--board-ink); }
  .handle .label { text-anchor: start; }
  .channel { fill: var(--board-channel); }
  .rail { stroke-width: 0.12; }
  .plus { stroke: #d33; }
  .minus { stroke: #36c; }
  .sign, .label { font-size: 0.6px; fill: var(--board-ink); text-anchor: middle; }
  .hole { fill: #3a3a3a; cursor: crosshair; }
  /* The hovered net: its holes, wires, leg pins and terminals; the hovered strip itself a bit stronger. */
  .hole.net { fill: #5c5; stroke: #2a2; stroke-width: 0.07; }
  .hole.lit { fill: #3c3; stroke: #0a0; stroke-width: 0.12; }
  .pin { fill: #9a9a9a; pointer-events: none; }
  /* A leg hidden under the body: a ring that shows on dark and light bodies alike. */
  .pin.under { fill: #e9e9e9; stroke: #111; stroke-width: 0.07; }
  .pin-tag { font: bold 0.42px sans-serif; text-anchor: middle; fill: #111; stroke: #fff; stroke-width: 0.12px; paint-order: stroke; pointer-events: none; }
  .pin.net { fill: #3c3; stroke: #0a0; stroke-width: 0.06; }
  .pin.loose { fill: #e33; }
  /* Voltage overlay (colors set on the elements, as in Falstad); a floating net is hatched and dashed light gray. */
  .hole[data-logic='Z'], .pin[data-logic='Z'] { fill: url(#lg-hatch); }
  .wire[data-logic='Z'] { stroke: #a7adb5; stroke-dasharray: 0.2 0.25; }
  .overlay { pointer-events: none; }
  .badge-lv rect { stroke: #fff; stroke-width: 0.06; }
  .badge-lv text { font: bold 0.42px sans-serif; text-anchor: middle; fill: #fff; }
  .badge-lv[data-logic='H'] rect { fill: #1f9d3a; }
  .badge-lv[data-logic='L'] rect { fill: #5f6670; }
  .badge-lv[data-logic='X'] rect { fill: #e0a800; }
  .badge-lv[data-logic='X'] text { fill: #222; }
  .badge-lv[data-logic='Z'] rect { fill: #a7adb5; }
  .badge-lv[data-logic='Z'] text { fill: #333; }
  /* Current values: an amber arrow the way the current flows, and its value. */
  .amp-arrow { fill: #f59f00; stroke: #5a3d00; stroke-width: 0.05; }
  .amp { fill: #6b4500; }
  /* Warnings: an orange ring at a pin connected to nothing, a dashed pink one at a floating CMOS input. */
  .warn circle { fill: none; stroke: #e8590c; stroke-width: 0.12; }
  .warn.floating circle { stroke: #d6336c; stroke-dasharray: 0.18 0.1; }
  .warn text { font: bold 0.34px sans-serif; text-anchor: middle; fill: #c2410c; stroke: #fff; stroke-width: 0.1px; paint-order: stroke; }
  .warn.floating text { fill: #c2255c; }
  .heat { stroke-width: 0.08; filter: url(#blur); }
  .tag { font: bold 0.45px sans-serif; text-anchor: middle; fill: #111; stroke: #fff; stroke-width: 0.13px; paint-order: stroke; }
  .heat-tag { text-anchor: start; fill: #8a3b00; }
  .heat-tag.over { fill: #d00; }
  .pin-tag.all { font-size: 0.34px; }
  .pin-dot { fill: #1f6feb; pointer-events: none; }
  .term { fill: transparent; stroke: transparent; stroke-width: 0.12; cursor: crosshair; }
  .term:hover, .term.start, .term.net { stroke: #3c3; }
  .part { cursor: grab; }
  /* Instruments redraw their displays many times a second: in layers of their own, the board is not repainted. */
  .part.instrument { will-change: transform; }
  .part.selected, .part:focus-visible { filter: url(#sel); }
  /* Pins only: the body all but gone (still there to be clicked and dragged), the pins and their names shown. */
  .part.pins-only > g { opacity: 0.08; }
  .part.blocked { filter: url(#bad); }
  /* Burnt parts: scorched (dark, brownish) with a badge; the badge's smoke drifts a little. */
  .burnt { filter: brightness(0.5) sepia(0.7) saturate(1.3) contrast(1.1); }
  .badge { pointer-events: none; }
  .badge :global(.smoke) { animation: smoke 2.4s ease-in-out infinite alternate; }
  @keyframes smoke { from { transform: translateY(0); opacity: 0.9; } to { transform: translateY(-0.12px); opacity: 0.45; } }
  @media (prefers-reduced-motion: reduce) { .badge :global(.smoke) { animation: none; } }
  svg :focus { outline: none; }
  /* A thin dark edge keeps wires readable over parts and over the board. */
  .casing { fill: none; stroke: #0006; stroke-width: 0.38; stroke-linecap: round; pointer-events: none; }
  .casing.net { stroke: #3c3c; stroke-width: 0.62; }
  .wire { fill: none; stroke-width: 0.28; stroke-linecap: round; cursor: pointer; }
  /* A selected wire gets the same thin outline as a selected part: its casing in the selection color. */
  .casing.selected, .casing.net.selected { stroke: var(--accent); stroke-width: 0.85; }
  .wire-end { fill: #fff; stroke: var(--accent, #1f6feb); stroke-width: 0.12; cursor: move; }
  /* The end a press grabs now: larger and filled. */
  .wire-end.near { fill: var(--accent, #1f6feb); stroke: #fff; r: 0.5; }
  .wire-end.bad { stroke: #e03131; fill: #ffe3e3; }
  .badge .why { font-size: 0.38px; fill: #b3261e; paint-order: stroke; stroke: var(--bg, #fff); stroke-width: 0.12px; font-family: sans-serif; font-weight: 600; pointer-events: none; }
  .ghost { stroke: #888; stroke-dasharray: 0.3 0.2; pointer-events: none; }
  /* Current dots: zero-length dashes with round caps. A dark rim keeps them visible on yellow and white. */
  .flow { fill: none; stroke: #ffe14d; stroke-width: 0.2; stroke-linecap: round; stroke-dasharray: 0 1.2; }
  .flow .rim { stroke: #5a4200; stroke-width: 0.27; stroke-opacity: 0.7; }
  .flow.strip { stroke-width: 0.16; stroke-opacity: 0.85; }
  .flow.strip .rim { stroke-width: 0.22; }
</style>
