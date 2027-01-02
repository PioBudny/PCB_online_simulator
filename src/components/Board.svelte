<script lang="ts">
  // The board from above (or from below): copper by layers, pads, parts, wires and instruments, the overlays, and the
  // drawing tools' previews. What the tools do is in lib/pcb/tool.svelte.ts. The 3D view lays the same picture on its board
  // (`plate`): then the parts, cables and what moves come from the 3D scene, and the view is moved there.
  import { onMount, untrack } from 'svelte';
  import { PLATE_EDGE, PLATE_PX, type Plate } from '../lib/plate';
  import { tr } from '../lib/i18n';
  import { pinched, touch, type TouchOptions } from '../lib/touch';
  import { nameOf, pinText } from '../lib/parts/names';
  import { fitted, pinPositions, syncEnds, transformOf, wireBows, wireMid, wirePath, type Circuit, type End, type PartInst, type Pt, type Wire } from '../lib/circuit';
  import { PART } from '../lib/parts';
  import { viewOf, type Result } from '../lib/simulate';
  import type { Settings } from '../lib/settings';
  import { addWire, wireTip, readout, steadyCurrent, pressDown, pressUp, partTip, notesFor, Flow, flowKeys, dotGaps, MIN_FLOW, sameEnd, terminalTip, holdable } from '../lib/editor';
  import { area, badgeSpot, badgeSvg, deskRects } from '../lib/place';
  import { burnReason, burnt, type Msg } from '../lib/messages';
  import Tip from './Tip.svelte';
  import { picture } from '../lib/image';
  import { circuitNets, netMembers, netOf } from '../lib/nets';
  import { signsOf } from '../lib/pcb/silk';
  import { hiddenPins, pinLabels, pinsOnlyHides } from '../lib/pins';
  import { LEVEL_NAMES, type Levels } from '../lib/levels';
  import { BUS_COLORS, busLines, busText, type BusLine } from '../lib/buslines';
  import { heatAlpha, heatColor, heatOf, partCurrent, pinWarnings, trackLimit, voltColor, voltRange, wireWidth } from '../lib/overlays';
  import { si } from '../lib/parts/format';
  import { useGlow } from '../lib/parts/light';
  import { PanelInput, controlTip, controlAt, controlCursor, localPoint } from '../lib/controls';
  import { copperOf, nodeName, type Copper, type Item } from '../lib/pcb/copper';
  import { art2d, bodyBox, offBoard } from '../lib/pcb/footprints';
  import { boardPath, cutRing, edgeOf } from '../lib/pcb/edge';
  import { strokePath, textLines } from '../lib/pcb/strokes';
  import { len, shown as shownIn } from '../lib/units.svelte';
  import { fillPath } from '../lib/pcb/zones';
  import { layerName } from '../lib/pcb/layers';
  import { copperThick } from '../lib/pcb/stack';
  import { ALL, BIT, LAYER_COLORS, isInner, toMm, type Layer } from '../lib/pcb/types';
  import { airwires } from '../lib/pcb/ratsnest';
  import { drc } from '../lib/pcb/drc';
  import { emc, emcText } from '../lib/pcb/emc';
  import { Maps } from '../lib/pcb/maps.svelte';
  import BoardMaps from './BoardMaps.svelte';
  import MapLegend from './MapLegend.svelte';
  import { violationText } from '../lib/pcb/drc-text';
  import { pathLength } from '../lib/pcb/geom';
  import { cornersAt, endAt, type BoardTool } from '../lib/pcb/tool.svelte';

  type Props = {
    circuit: Circuit;
    result: Result;
    settings: Settings;
    tool: BoardTool;
    selected: string | null;
    /** Saves an undo step before a change (optionally the given earlier JSON state). */
    snapshot: (json?: string) => void;
    /** Opens the window of a part, wire, track… next to the mouse. */
    onedit: (id: string, x: number, y: number) => void;
    /** A double click on a part, a wire or copper. */
    onopen: (id: string, x: number, y: number) => void;
    /** Diagnostics, shown in the hover tips. */
    messages: Msg[];
    /** Logic levels of the nets (logic overlay), when worked out. */
    levels?: Levels | null;
    /** The picture lies on the board of the 3D view. */
    plate?: Plate;
  };
  let { circuit, result, settings, tool, selected = $bindable(), snapshot, onedit, onopen, messages, levels = null, plate }: Props = $props();
  /** The circuit as plain data, and as it is shown: with what is being dragged. */
  const plain = $derived($state.snapshot(circuit) as Circuit);
  const shown = $derived(tool.draft ?? plain);
  const pcb = $derived(shown.pcb!);
  const real = $derived((plate ? settings.look3d : settings.look) === 'real');
  /** Copper of the board; of a draft without its areas (they fill again when it is dropped). */
  const copper: Copper = $derived(tool.draft ? copperOf({ ...shown, pcb: { ...pcb, zones: [] } }) : copperOf(plain));
  const areas = $derived(copperOf(plain).areas);

  // Overlays (see overlays.ts): voltage colors and logic levels, current values, heat, warnings, pin labels.
  const logic = $derived(settings.showVoltage ? levels : null);
  // Temperature and voltage-drop maps: worked out again now and then while they are shown.
  const maps = new Maps();
  /** Lines of buses (their overlay): of each pin, and of each node and cable (`w:<id>`) with one. */
  const lines = $derived(settings.showBuses ? busLines(plain) : null);
  const busAt = $derived.by(() => {
    const out = new Map<string, BusLine>();
    for (const [ref, l] of lines ?? []) { const n = copper.node.get(ref); if (n) out.set(n, l); }
    for (const w of lines ? plain.wires : []) { const l = lines!.get(w.a.on ?? '') ?? lines!.get(w.b.on ?? ''); if (l) out.set(`w:${w.id}`, l); }
    return out;
  });
  const busColor = (key: string | undefined) => { const l = key && busAt.get(key); return l ? BUS_COLORS[l.bus] : undefined; };
  $effect(() => {
    const { showTemp, showDrop, showDensity, showField, field, fieldHeight, fieldFast } = settings, below = tool.flipped, ambient = Number.isFinite(settings.ambient) ? settings.ambient : 25;
    void [maps.net, plain];
    const go = () => untrack(() => {
      if (showTemp) maps.temperature(plain, result, ambient); else maps.heat = null;
      if (showDrop) maps.voltage(plain, result); else maps.drop = null;
      if (showDensity) maps.crowding(plain, result); else maps.density = null;
      if (showField) maps.lines(plain, result, field, { height: fieldHeight, below, fast: fieldFast }); else maps.field = null;
    });
    go();
    if (!showTemp && !showDrop && !showDensity && !showField) return;
    const id = setInterval(go, 600);
    return () => clearInterval(id);
  });
  const heat = $derived(settings.showHeat && !plate ? heatOf(circuit, result) : []);
  const warnings = $derived(settings.showWarnings && levels && !plate ? pinWarnings(circuit, levels) : []);
  const range = $derived(voltRange(result));
  /** Voltage color of a node, wire (`w:<id>`) or pin's net with the voltage overlay on (none: floating, or off). */
  const vc = (key: string | undefined, v?: number) => {
    const bus = busColor(key);
    if (bus) return bus;
    if (!logic || !key) return busAt.size && !real ? '#7a828c' : undefined; // the rest steps back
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
  const nv = (node: string | undefined) => (node === undefined ? undefined : result.v[node]);
  /** Logic level of a node, wire (`w:<id>`) or pin, with the overlay on. */
  const lv = (key: string | undefined) => (key ? logic?.level(key) : undefined);

  // ---- layers ----
  const active = $derived(tool.active);
  /** Layers in the order they are drawn: the far side first, the active one on top. */
  const stack = $derived.by(() => {
    const l = [...tool.layers].filter((x) => tool.shown(x));
    if (!tool.flipped) l.reverse();
    if (real) return l.filter((x) => x === (tool.flipped ? 'B' : tool.layers[0] === 'B' ? 'B' : 'F'));
    return [...l.filter((x) => x !== active), ...l.filter((x) => x === active)];
  });
  /** The name of a bus line stands once on each piece of its copper, on the longest track that is seen. */
  const busTags = $derived.by(() => {
    const best = new Map<string, { id: string; a: Pt; b: Pt; l: BusLine; d: number }>();
    if (busAt.size) for (const t of pcb.tracks) {
      const n = copper.node.get(t.id)!, l = busAt.get(n), d = Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y);
      if (l && stack.includes(t.layer) && d > (best.get(n)?.d ?? 0)) best.set(n, { id: t.id, a: t.a, b: t.b, l, d });
    }
    return [...best.values()];
  });
  const colorOf = (l: Layer) => (real ? '#2f8f5b' : LAYER_COLORS[l]);
  const dimmed = (l: Layer) => !real && settings.otherLayers === 'dim' && l !== active;
  const holes = $derived(copper.items.filter((x) => x.hole && (!real || x.mask & BIT[tool.flipped ? 'B' : 'F'])));
  /** A blind or buried via in two halves: the colors of the first and the last layer it joins. */
  const half = (x: Item) => { const l = tool.layers.filter((q) => x.mask & BIT[q]), r = x.r - x.hole! / 2, m = x.hole! / 2 + r / 2, { x: cx, y: cy } = x.c; return { w: r, d: [`M${cx} ${cy - m}a${m} ${m} 0 0 0 0 ${2 * m}`, `M${cx} ${cy - m}a${m} ${m} 0 0 1 0 ${2 * m}`], colors: [LAYER_COLORS[l[0]], LAYER_COLORS[l.at(-1)!]] }; };
  const smd = (l: Layer) => copper.items.filter((x) => x.kind === 'pad' && !x.hole && x.mask & BIT[l]);
  const edge = $derived(edgeOf(pcb));
  const boardD = $derived(boardPath(edge));
  /** The corners of what is chosen that can be dragged: an area, a cut-out, the board. */
  /** Node → name of its declared net. */
  const netNames = $derived(new Map([...copper.nets].flatMap(([node, ids]) => { const n = pcb.nets.find((x) => ids.has(x.id)); return n ? [[node, n.name] as const] : []; })));
  const handles = $derived(tool.tool === 'select' && selected && (selected === 'board' || /^[zcr]:/.test(selected)) && !(real && selected[0] === 'z') ? { id: selected, pts: cornersAt(pcb, selected) ?? [] } : null);
  const ringPath = (l: readonly Pt[]) => `M${l.map((p) => `${p.x} ${p.y}`).join('L')}Z`;
  /** SVG outline of a pad. */
  const outlineOf = (x: Item) => (x.pts.length === 1 ? `M${x.pts[0].x} ${x.pts[0].y}h0` : `M${x.pts.map((p) => `${p.x} ${p.y}`).join('L')}${x.pts.length > 2 ? 'Z' : ''}`);

  // ---- parts ----
  const drawing = $derived(tool.tool !== 'select' && tool.tool !== 'cable' && tool.tool !== 'measure');
  const own = (inst: PartInst) => !offBoard(inst.type);
  /** On the side that is looked at. */
  const near = (inst: PartInst) => (inst.side === 'b') === tool.flipped;
  const bench = $derived(tool.flipped || plate ? [] : shown.parts.filter((p) => !own(p)));
  /** How a part is drawn: 1 = as it looks. */
  /** On the 3D board only the outlines of parts that are not shown there. */
  const drawn = $derived(!plate ? shown.parts : tool.parts === 'outline' ? shown.parts.filter(own) : []);
  const solid = (inst: PartInst) => (!near(inst) ? 0.1 : tool.parts === 'outline' ? 0 : tool.parts === 'faded' ? 0.35 : drawing ? 0.22 : 1);

  /** The view of the board and the instruments behind it. */
  function home() {
    const rs = tool.flipped ? [{ x0: 0, y0: 0, x1: circuit.pcb!.w, y1: circuit.pcb!.h }] : deskRects($state.snapshot(circuit) as Circuit);
    const [x0, y0, x1, y1] = [Math.min(...rs.map((r) => r.x0)), Math.min(...rs.map((r) => r.y0)), Math.max(...rs.map((r) => r.x1)), Math.max(...rs.map((r) => r.y1))];
    // Clear of what lies over the view (pixels): the tools on the left, the layers on the right, the bars above and below.
    const box = svg?.getBoundingClientRect(), [w, h] = [box?.width || innerWidth - 240, box?.height || innerHeight - 40], wide = w > 700;
    const [l, r, t, b] = wide ? [62, settings.layerBox ? 250 : 62, 50, 52] : [20, 20, 50, 52];
    const s = Math.max(1, Math.min((w - l - r) / (x1 - x0), (h - t - b) / (y1 - y0)));
    return { x: (x0 + x1) / 2 - (l + (w - l - r) / 2) / s, y: (y0 + y1) / 2 - (t + (h - t - b) / 2) / s, w: w / s, h: h / s };
  }
  let svg = undefined as unknown as SVGSVGElement;
  let vb = $state({ x: 0, y: 0, w: 100, h: 100 });
  /** Everything on the board is in this group (turned over when the board is seen from below). */
  let world: SVGGElement;
  let hover = $state<{ text: string; x: number; y: number; part?: string; track?: string } | null>(null);
  /** The hovered node, wire (`w:<id>`) or pin (`part.pin`): its whole net is highlighted. */
  let hoverKey = $state<string | null>(null);
  /** Nets of the circuit, recomputed only when the circuit changes. */
  const nets = $derived(circuitNets(plain));
  /** The net that is lit: the hovered one, or that of the track being drawn. */
  const litKey = $derived(tool.routing?.from.node ?? (settings.highlight === 'net' ? hoverKey : null) ?? tool.lit);
  const net = $derived(litKey === null || litKey === undefined ? null : netMembers(nets, netOf(nets, litKey)));
  const lit = (node: string | undefined) => !!net && !!node && net.nodes.has(node);
  /** Pads of the declared net of the track being drawn: where it can go. */
  const wanted = $derived(new Set(tool.routing?.net ? pcb.nets.find((n) => n.id === tool.routing!.net)?.pins : tool.from?.ref ? tool.net(tool.from.ref)?.pins : []));
  /** Net voltage at a wire, for its tip. */
  function wireVolts(w: Wire) {
    const v = w.a.on ? result.pinV[w.a.on] : undefined;
    return typeof v === 'number' ? ` · ${si(v, 'V')}` : '';
  }
  let wireStart = $state<End | null>(null);
  let cursor = $state<Pt>({ x: 0, y: 0 });
  /** A part pressed: a click on it acts (push buttons), a drag moves it. */
  let pressed: { id: string; at: Pt; cx: number; cy: number } | null = null;
  let pan: { cx: number; cy: number; x: number; y: number; scale: number; moved: boolean } | null = null;
  /** A box drawn with Shift to select several things. */
  let box = $state<{ a: Pt; b: Pt; ring?: Pt[] } | null>(null);
  /** What was selected when Shift was pressed on something, and that thing: a click without a move adds it (or takes it out). */
  let adding: { was: string[]; id: string | null } | null = null;
  /** Where the press that started a wire was: let go on another pad, it is that wire's end. */
  let wireFrom: Pt | null = null;
  /** A wire end being dragged to another pad or terminal: `to` where the mouse is (it goes back if dropped where it
   *  cannot go). */
  let endDrag = $state<{ id: string; end: 'a' | 'b'; to: End; ok: boolean } | null>(null);
  /** How close (pitches) to a wire's end a press grabs the end instead of the whole wire. */
  const END_GRAB = 0.55;
  const ENDS = ['a', 'b'] as const;

  function endDown(e: PointerEvent, w: Wire, end: 'a' | 'b') {
    if (e.button !== 0) return;
    e.stopPropagation();
    selected = w.id;
    wireStart = null;
    endDrag = { id: w.id, end, to: { ...w[end] }, ok: false };
    svg.setPointerCapture(e.pointerId);
  }
  /** Straight wires on top of each other are bent apart, so each one shows (see wireBows). */
  const bows = $derived(wireBows(shown.wires));
  const wires = $derived(tool.flipped || plate ? [] : shown.wires.map((w) => (endDrag?.id === w.id ? { ...w, [endDrag.end]: endDrag.to } : w)));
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
    if (e.button !== 0 || wireStart || tool.tool !== 'select') return;
    e.stopPropagation();
    const near = endNear(e, w);
    if (near) return endDown(e, circuit.wires.find((x) => x.id === w.id)!, near.end);
    selected = w.id;
    tool.group = [];
  }
  function dragEnd() {
    const d = endDrag!, w = plain.wires.find((x) => x.id === d.id);
    if (!w) return void (endDrag = null);
    const to = endAt(plain, cursor);
    endDrag = { ...d, to: to ?? { x: cursor.x, y: cursor.y }, ok: !!to && !sameEnd(to, w[d.end === 'a' ? 'b' : 'a']) };
  }
  function dropEnd() {
    const d = endDrag!, w = circuit.wires.find((x) => x.id === d.id);
    endDrag = null;
    // Undo records only a real move: the end soldered or plugged in somewhere else.
    if (!w || !d.ok || sameEnd(w[d.end], d.to)) return;
    snapshot();
    w[d.end] = d.to;
  }

  onMount(() => void (plate || (vb = home())));
  export function resetView() {
    vb = home();
  }
  /** Nearer (k > 1) or farther, round the middle of the view; how near it is (1: everything is in view). */
  export function zoom(k: number) {
    const w = Math.min(260, Math.max(2, vb.w / k)), f = w / vb.w;
    vb = { x: vb.x + (vb.w * (1 - f)) / 2, y: vb.y + (vb.h * (1 - f)) / 2, w, h: vb.h * f };
  }
  export const level = () => (svg ? home().w / vb.w : 1);
  /** A click on a pad of the part that was selected already: a track starts there (see `up`). */
  let chosenBefore = false;
  /** The part over a place (the view has the mouse during a press, so the event does not say). */
  const partAt = (p: Pt) => [...plain.parts].reverse().find((q) => { const a = area(q); return p.x >= a.x0 && p.x <= a.x1 && p.y >= a.y0 && p.y <= a.y1 && (offBoard(q.type) || near(q)); })?.id;
  /** A double click: the window of what lies there; while drawing it ends the track. */
  function twice(e: MouseEvent) {
    if (plate) return;
    if (tool.tool !== 'select' && !tool.once) return tool.click({ end: true });
    const p = toGrid(e), on = (e.target as Element).closest?.('[data-part], [data-wire]'), id = on?.getAttribute('data-part') ?? on?.getAttribute('data-wire') ?? partAt(p) ?? tool.under(p);
    if (!id || (e.target as Element).closest?.('[data-term]')) return;
    const inst = partOf(id);
    if (inst && controlUnder(inst, e)) return; // a button or a knob of an instrument
    cancel();
    hover = null;
    onopen(id, e.clientX, e.clientY);
  }
  export function cancel(): boolean {
    if (wireStart) return (wireStart = null), true;
    return tool.cancel();
  }
  /** Centers the view on a part, wire, track or a place (problems list), keeping the zoom. */
  export function focus(id: string, at?: Pt) {
    const inst = plain.parts.find((p) => p.id === id), w = plain.wires.find((w) => w.id === id), it = copperOf(plain).items.find((x) => `t:${x.ref}` === id || `n:${x.ref}` === id);
    const pts = at ? [at] : inst ? pinPositions(inst) : w ? [w.a, w.b] : it ? it.pts : [];
    if (!pts.length) return;
    const [x, y] = [(Math.min(...pts.map((p) => p.x)) + Math.max(...pts.map((p) => p.x))) / 2, (Math.min(...pts.map((p) => p.y)) + Math.max(...pts.map((p) => p.y))) / 2];
    // In the middle of what is free: beside a window that covers the middle.
    const r = svg.getBoundingClientRect(), k = Math.max(vb.w / r.width, vb.h / r.height), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let to = cx;
    for (const w of document.querySelectorAll('.inspector')) {
      const o = w.getBoundingClientRect();
      if (!o.width || o.left > to + 40 || o.right < to - 40 || o.top > cy + 40 || o.bottom < cy - 40) continue;
      const left = o.left - r.left, right = r.right - o.right;
      if (Math.max(left, right) > 120) to = left > right ? r.left + left / 2 : o.right + right / 2;
    }
    vb = { ...vb, x: (tool.flipped ? pcb.w - x : x) - vb.w / 2 - (to - cx) * k, y: y - vb.h / 2 };
    flash = { x, y, n: (flash?.n ?? 0) + 1 };
  }
  /** The place just brought into view: a ring closes on it. */
  let flash = $state<{ x: number; y: number; n: number } | null>(null);
  /** Parts drawn burnt (darkened, with a badge). */
  const scorched = $derived(plate ? new Set<string>() : burnt(circuit, result));
  /** A picture of the board and instruments (File → Export), without the moving current dots. */
  export const exportPicture = () => picture(svg, { background: getComputedStyle(svg.parentElement!).backgroundColor, drop: '.flow, .ghost, .dotgrid' });
  /** Board point under a screen position (dropping a part from the components panel). */
  export const gridAt = (x: number, y: number): Pt => toGrid({ clientX: x, clientY: y });

  /** For the 3D view: the picture itself, a right click on it, and the mouse going to something in front of it. */
  export const sheet = () => svg;
  export const openMenu = (e: MouseEvent) => menu(e);
  export const leave = () => ((hover = null), (hoverKey = null));
  $effect(() => plate?.lit(hoverKey ?? tool.lit));

  function toGrid(e: { clientX: number; clientY: number }): Pt {
    if (plate) { const p = plate.at(e); return p ? { x: p.x, y: p.y } : cursor; }
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(world.getScreenCTM()!.inverse());
    return { x: p.x, y: p.y };
  }

  // Buttons and knobs on the instruments' front panels.
  const panel = new PanelInput(() => snapshot(), (inst) => viewOf(result, inst));
  /** The control under the mouse: its part and cursor. */
  let overControl = $state<{ part: string; cursor: string } | null>(null);
  const controlUnder = (inst: PartInst, e: { clientX: number; clientY: number }) => controlAt(inst, localPoint(inst, toGrid(e)));
  const partOf = (id: string) => circuit.parts.find((p) => p.id === id);

  /** Mouse wheel zooms around the cursor; over a knob of an instrument it turns the knob. */
  function wheel(e: WheelEvent) {
    if (plate) return; // the camera takes it
    e.preventDefault();
    const id = (e.target as Element).closest?.('[data-part]')?.getAttribute('data-part');
    const inst = id ? partOf(id) : undefined;
    const ctl = inst && controlUnder(inst, e);
    if (inst && ctl?.knob) {
      panel.wheel(inst, ctl, e.deltaY);
      if (hover) hover = { ...hover, text: controlTip(inst, ctl.id) };
      return;
    }
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
    const w = Math.min(260, Math.max(2, vb.w * Math.exp(e.deltaY * 0.0015)));
    const k = w / vb.w;
    vb = { x: p.x - (p.x - vb.x) * k, y: p.y - (p.y - vb.y) * k, w, h: vb.h * k };
  }

  /** A finger came down: what gives its gesture up when it turns out to be a hold or a pinch (the 3D view uses it too). */
  export function hold() {
    const was = selected, group = tool.group;
    return () => {
      const inst = pressed && partOf(pressed.id);
      if (inst) pressUp(inst, true, snapshot);
      if (pan) plate?.pan('end', null);
      pan = pressed = box = endDrag = null;
      if (tool.drag && !tool.carrying) tool.drop();
      (selected = was), (tool.group = group), (hover = null);
    };
  }
  // Fingers: hold for a window (with a tool in the hand: stop), two to zoom (see lib/touch.ts). In 3D the view does it.
  const fingers: TouchOptions = {
    begin: () => hold(),
    find(e) {
      const at = e.target as Element, inst = partOf(at.closest('[data-part]')?.getAttribute('data-part') ?? ''), { clientX, clientY } = e;
      if (inst && !holdable(PART[inst.type])) return;
      return () => void at.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY, button: 2 }));
    },
    zoom(factor, from, to) {
      const m = svg.getScreenCTM()!;
      vb = pinched(vb, new DOMPoint(from.x, from.y).matrixTransform(m.inverse()), m.a, factor, from, to, 2, 260);
    },
  };
  const byFinger = (node: SVGElement) => (plate ? undefined : touch(node, fingers));

  function startPan(e: PointerEvent) {
    plate?.pan('start', e);
    pan = { cx: e.clientX, cy: e.clientY, x: vb.x, y: vb.y, scale: svg.getScreenCTM()!.a, moved: false };
    svg.setPointerCapture(e.pointerId);
  }
  /** A press on the background: a drawing tool acts there; with Select it takes a track, or moves the view. */
  function down(e: PointerEvent) {
    if (!e.isPrimary) return; // a second finger zooms
    if (plate && (e.button !== 0 || !plate.takes(e))) return;
    if (e.button === 1) return startPan(e);
    if (e.button !== 0) return;
    cursor = toGrid(e);
    if (wireStart || tool.tool === 'cable') return wireClick(e);
    if (tool.tool !== 'select' || tool.picking) {
      // The view moves by dragging with a tool in the hand too: it acts when the button is released without a move.
      tool.move(cursor, { join: e.shiftKey });
      return startPan(e);
    }
    if (e.shiftKey || tool.lasso) {
      const on = (e.target as Element).closest?.('[data-part]')?.getAttribute('data-part');
      adding = { was: tool.group.length ? [...tool.group] : selected && selected !== 'board' ? [selected] : [], id: on ?? tool.under(cursor) ?? null };
      box = { a: cursor, b: cursor, ...((e.altKey || tool.lasso) && { ring: [cursor] }) };
      svg.setPointerCapture(e.pointerId);
      return;
    }
    const id = tool.under(cursor);
    if (id && (!real || /^[sc]:/.test(id))) {
      if (e.ctrlKey || e.metaKey) return tool.selectNet(id.slice(2)), (selected = null);
      if (!tool.group.includes(id)) selected = id;
      if (/^[tsc]:/.test(id) || tool.group.includes(id)) tool.grab(id, cursor), svg.setPointerCapture(e.pointerId);
      else startPan(e);
      return;
    }
    startPan(e);
  }

  function partDown(e: PointerEvent, id: string) {
    if (e.button !== 0 || wireStart || tool.picking || (tool.tool !== 'select' && !(offBoard(partOf(id)!.type) && tool.tool !== 'cable'))) return; // the tool or the pan takes it
    if (e.shiftKey || tool.lasso) return; // a box
    e.stopPropagation();
    const inst = partOf(id)!, g = toGrid(e);
    const ctl = controlAt(inst, localPoint(inst, g));
    chosenBefore = selected === id && !tool.group.length;
    if (!tool.group.includes(id)) selected = id;
    // A button acts on a click; a knob turns only with the wheel (a press on it is a press on the part).
    if (ctl && !ctl.knob) {
      panel.press(inst, ctl);
      if (hover) hover = { ...hover, text: controlTip(inst, ctl.id) };
      svg.setPointerCapture(e.pointerId);
      return;
    }
    pressed = { id, at: g, cx: e.clientX, cy: e.clientY };
    pressDown(inst);
    svg.setPointerCapture(e.pointerId);
  }

  function move(e: PointerEvent) {
    if (plate && !plate.takes(e)) return;
    cursor = toGrid(e);
    if (endDrag) return dragEnd();
    if (box) return void (box = { ...box, b: cursor, ...(box.ring && { ring: [...box.ring, cursor] }) });
    if (pan) {
      // A few pixels of wobble is still a click.
      if (Math.hypot(e.clientX - pan.cx, e.clientY - pan.cy) > 4) pan.moved = true;
      if (!pan.moved) return;
      if (plate) return void ((hover = null), plate.pan('move', e));
      vb.x = pan.x - (e.clientX - pan.cx) / pan.scale;
      vb.y = pan.y - (e.clientY - pan.cy) / pan.scale;
      return;
    }
    if (pressed && Math.hypot(e.clientX - pressed.cx, e.clientY - pressed.cy) > 4) {
      const inst = partOf(pressed.id);
      if (inst) pressUp(inst, true, snapshot), tool.grab(pressed.id, pressed.at);
      pressed = null;
    }
    tool.mouseAt = cursor;
    if (tool.drag || tool.tool !== 'select' || tool.picking) tool.move(cursor, { join: e.shiftKey });
    if (tool.drag) return void (hover = null);
    if (tool.tool !== 'select') return toolTip(e);
    // Copper under the mouse (parts, wires and terminals have their own handlers).
    if ((e.target as Element).closest('[data-part], [data-wire], [data-term]')) return;
    copperTip(e);
  }

  /** The tip next to a track being drawn or a measurement: length, width, layer. */
  function toolTip(e: PointerEvent) {
    const r = tool.routing, plan = tool.plan;
    if (r && plan) {
      const length = plan.add.reduce((n, l) => n + pathLength([l.a, l.b]), 0);
      const g = tool.gauge, text = [len(toMm(length)), tr`${len(toMm(r.from.w))} wide`, g?.goal && tr`net ${len(g.now)} of ${len(g.goal)}`, layerName(pcb, active), r.net && pcb.nets.find((n) => n.id === r.net)?.name].filter(Boolean).join(' · ');
      return tip(e, text);
    }
    if (tool.tool === 'measure' && tool.from) {
      const [a, b] = [tool.from.p, tool.mouse.p];
      return tip(e, `${len(toMm(Math.hypot(a.x - b.x, a.y - b.y)))} (x ${shownIn(toMm(Math.abs(a.x - b.x)), 2)}, y ${shownIn(toMm(Math.abs(a.y - b.y)), 2)})`);
    }
    copperTip(e);
  }
  /** What the copper under the mouse is: pad, track, via or area, its net and voltage. */
  function copperTip(e: PointerEvent) {
    const cu = copperOf(plain);
    let best: Item | undefined;
    for (const x of cu.index.near({ x0: cursor.x, y0: cursor.y, x1: cursor.x, y1: cursor.y }, 0.05)) if (x.kind === 'pad' && x.pts.length && Math.hypot(x.c.x - cursor.x, x.c.y - cursor.y) < Math.max(x.x1 - x.x0, x.y1 - x.y0) / 2 && (!best || x.mask & BIT[active])) best = x;
    const id = best ? null : tool.under(cursor), ref = best?.ref ?? id?.slice(2);
    if (!ref) return void ((hover = null), (hoverKey = null));
    if (id && /^[sc]:/.test(id)) return (hoverKey = null), tip(e, id[0] === 's' ? tr('Text') : tr('Opening in the board'));
    const area = id?.startsWith('z:') ? cu.areas.find((a) => a.id === ref) : undefined, zone = id?.startsWith('z:') ? pcb.zones.find((z) => z.id === ref) : undefined;
    const node = area?.node ?? cu.node.get(ref), v = node ? result.v[node] : undefined;
    const track = plain.pcb!.tracks.find((t) => t.id === ref), i = track && result.trackI[ref];
    const name = best ? `${ref}${pinName(ref)}` : track ? tr`Track ${len(toMm(track.w))}` : zone ? tr('Copper area') : tr('Via');
    hoverKey = node ?? null;
    tip(e, [name, node && (tool.net(best?.ref)?.name ?? nodeName(plain, cu, node)), v !== undefined && readout(result, `v:${node}`, v, 'V'), i !== undefined && si(Math.abs(i), 'A')].filter(Boolean).join(' · '), { track: track ? ref : undefined });
  }
  function pinName(ref: string) {
    const [id, pin] = ref.split('.'), inst = plain.parts.find((p) => p.id === id), def = inst && PART[inst.type], p = def?.pins.find((q) => q.id === pin);
    return p ? ` ${pinText(def!, p.name)}` : '';
  }

  function up(e: PointerEvent) {
    if (plate && (e.type === 'pointerup' && e.button !== 0 || !plate.takes(e))) return;
    if (endDrag) return dropEnd();
    if (wireStart && wireFrom) {
      const at = Math.hypot(cursor.x - wireFrom.x, cursor.y - wireFrom.y) > 0.6 ? endAt(plain, cursor) : null;
      wireFrom = null;
      if (at && !sameEnd(wireStart, at)) return joinWire(at);
    }
    if (box) {
      const { a, b, ring } = box;
      box = null, (tool.lasso = false);
      if (adding?.id && Math.hypot(a.x - b.x, a.y - b.y) < 0.15) {
        const { was, id } = adding, list = was.includes(id) ? was.filter((x) => x !== id) : [...was, id];
        selected = list.length === 1 ? list[0] : null;
        tool.group = list.length > 1 ? list : [];
      } else tool.box(a, b, ring);
      return;
    }
    if (pan && !pan.moved) {
      if (tool.tool !== 'select' || tool.picking) tool.click({ finish: e.ctrlKey || e.metaKey, join: e.shiftKey });
      else {
        const id = tool.under(cursor);
        selected = id && (!real || /^[sc]:/.test(id)) ? id : null;
        tool.group = [];
      }
    }
    if (pan) plate?.pan('end', e);
    pan = null;
    if (pressed) {
      const inst = partOf(pressed.id);
      if (inst) pressUp(inst, false, snapshot);
      pressed = null;
      tool.group = [];
      if (chosenBefore && inst && !offBoard(inst.type) && !real) tool.startAt(cursor);
    }
    if (tool.drag && !tool.carrying) tool.drop();
  }

  /** Wires: the first click on a pad or an instrument terminal starts one, the second one finishes it. */
  function wireClick(e: PointerEvent) {
    e.stopPropagation();
    const at = endAt(plain, cursor);
    if (!at) return void (wireStart = null);
    selected = null;
    if (!wireStart) return void ((wireStart = at), (wireFrom = cursor));
    if (sameEnd(wireStart, at)) return void (wireStart = null);
    joinWire(at);
  }
  /** A track begun at a pad that goes to a terminal of an instrument: that is a wire, from the same pad. */
  function fromTrack() {
    const r = tool.routing, at = r && !r.added.size && endAt(plain, r.start);
    if (r) tool.cancel();
    if (at) wireStart = at;
  }
  function joinWire(at: End) {
    snapshot();
    addWire(circuit, wireStart!, at);
    wireStart = null;
  }

  // Cable ends follow their part (moved, rotated, deleted).
  $effect(() => { if (!plate) syncEnds(circuit); });

  function edit(e: MouseEvent, id: string) {
    e.preventDefault();
    e.stopPropagation();
    hover = null;
    if (tool.group.length > 1 && tool.group.includes(id)) return onedit('group', e.clientX, e.clientY);
    selected = id;
    onedit(id, e.clientX, e.clientY);
  }
  /** A right click on the background: what lies there, or the board. While drawing it stops the track. */
  function menu(e: MouseEvent) {
    e.preventDefault();
    if (plate && e.type === 'contextmenu') return; // the 3D view tells a click from a turn of the camera
    if (wireStart || tool.tool !== 'select' || tool.picking) return void cancel();
    const p = toGrid(e), id = tool.under(p);
    if (id) return edit(e, id);
    if (p.x >= 0 && p.y >= 0 && p.x <= pcb.w && p.y <= pcb.h) edit(e, 'board');
  }

  const tip = (e: PointerEvent, text: string, at: { part?: string; track?: string } = {}) => (hover = { text, x: e.clientX, y: e.clientY, ...at });

  // Current dots: round dots along each current path, moved every frame (see Flow).
  const layerOfTrack = $derived(new Map(plain.pcb!.tracks.map((t) => [t.id, t.layer])));
  const flows = $derived.by(() => {
    if (!settings.showCurrent || !settings.running || tool.draft || plate) return [];
    const keys = flowKeys(result.segments);
    // The result may still be that of the circuit before, with parts that are gone.
    const front = new Set(plain.parts.filter(near).map((p) => p.id));
    return result.segments.map((s, k) => ({ ...s, key: keys[k] })).filter((s) => Math.abs(s.i) > MIN_FLOW && (s.track ? stack.includes(layerOfTrack.get(s.track)!) : s.part ? front.has(s.part) && !tool.flipped : !tool.flipped));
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
        return { key: el.dataset.key!, i: +el.dataset.i!, length: lengths.get(id)!, gap: 0, el };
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

<div class="wrap" class:plate>
  <svg
    bind:this={svg}
    use:byFinger
    viewBox={plate ? `${-PLATE_EDGE} ${-PLATE_EDGE} ${pcb.w + 2 * PLATE_EDGE} ${pcb.h + 2 * PLATE_EDGE}` : `${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
    style:width={plate ? `${(pcb.w + 2 * PLATE_EDGE) * PLATE_PX}px` : undefined}
    style:height={plate ? `${(pcb.h + 2 * PLATE_EDGE) * PLATE_PX}px` : undefined}
    data-plate={plate ? '' : undefined}
    role="application"
    aria-label={tr('Board')}
    class:drawing={tool.tool !== 'select' || !!wireStart || !!tool.picking}
    onwheel={wheel}
    onpointerdowncapture={(e) => tool.carrying && e.button === 0 && (e.stopPropagation(), (tool.mouseAt = toGrid(e)), tool.move(tool.mouseAt), tool.land())}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
    onpointerleave={() => ((hover = null), (hoverKey = null))}
    ondblclick={twice}
    oncontextmenu={menu}
  >
    <defs>
      <filter id="blur" x="-1" y="-1" width="3" height="3"><feGaussianBlur stdDeviation="0.35" /></filter>
      <pattern id="lg-hatch" width="0.3" height="0.3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="0.3" height="0.3" fill="#c9ced4" /><rect width="0.12" height="0.3" fill="#5f6670" />
      </pattern>
      <pattern id="dotgrid" width={tool.grid} height={tool.grid} patternUnits="userSpaceOnUse">
        <circle cx="0" cy="0" r={Math.min(0.035, tool.grid * 0.06)} /><circle cx={tool.grid} cy="0" r={Math.min(0.035, tool.grid * 0.06)} /><circle cx="0" cy={tool.grid} r={Math.min(0.035, tool.grid * 0.06)} /><circle cx={tool.grid} cy={tool.grid} r={Math.min(0.035, tool.grid * 0.06)} />
      </pattern>
      <!-- Selection: a clear outline around the part (the grown shape minus the shape itself). -->
      <filter id="sel" x="-0.3" y="-0.3" width="1.6" height="1.6" primitiveUnits="userSpaceOnUse">
        <feMorphology in="SourceAlpha" operator="dilate" radius="0.2" result="d" />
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

    <g bind:this={world} class:flip={tool.flipped} transform={tool.flipped ? `translate(${pcb.w} 0) scale(-1 1)` : undefined}>
    {#if edge.plain}<rect class="board" class:real class:clear={plate && real} class:chosen={selected === 'board'} width={pcb.w} height={pcb.h} data-board />
    {:else}<path class="board" class:real class:clear={plate && real} class:chosen={selected === 'board'} d={boardD} fill-rule="evenodd" data-board />{/if}
    {#if !real && vb.w / tool.grid < 170}<path class="dotgrid" d={boardD} fill-rule="evenodd" fill="url(#dotgrid)" />{/if}

    <!-- Copper, one group for each layer. -->
    {#each plate && real ? [] : stack as l (l)}
      <g class="layer" data-layer={l} class:dimmed={dimmed(l)} style:--c={colorOf(l)}>
        {#if settings.zoneFill || real}
          {#each areas.filter((a) => a.layer === BIT[l]) as a}
            <path class="area" class:lit={lit(a.node)} class:stale={!!tool.draft} d={fillPath(a.fill)} style:fill={vc(a.node, result.v[a.node])} />
          {/each}
        {/if}
        {#each pcb.tracks.filter((t) => t.layer === l) as t (t.id)}
          {@const node = copper.node.get(t.id)}
          {@const load = settings.showLoad ? Math.abs(result.trackI[t.id] ?? 0) / trackLimit(toMm(t.w), isInner(l), copperThick(pcb, l)) : 0}
          <line class="track" class:lit={lit(node)} class:gone={tool.plan?.remove.includes(t.id)} x1={t.a.x} y1={t.a.y} x2={t.b.x} y2={t.b.y} stroke-width={t.w}
            style:stroke={settings.showLoad && !busColor(node) ? (load > 0.01 ? heatColor(load) : '#7a828c') : vc(node, nv(node))} data-track={t.id} data-net={netNames.get(node ?? '')} data-bus={busAt.get(node ?? '')?.bus} data-logic={lv(node)} />
        {/each}
        {#each copper.drops.filter((d) => d.layer === BIT[l]) as d}
          {@const node = copper.node.get(d.track)}
          <path class="drop" class:lit={lit(node)} d={ringPath(d.pts)} style:fill={settings.showLoad && !busColor(node) ? '#7a828c' : vc(node, nv(node))} data-drop="{d.track} {d.to}" />
        {/each}
        {#each (pcb.texts ?? []).filter((t) => t.layer === l) as t (t.id)}
          <path class="text" d={strokePath(textLines(t))} stroke-width={t.w / 2.54} data-text={t.id} />
        {/each}
        {#each smd(l) as x}
          {@const node = copper.node.get(x.ref)}
          <path class="smd" data-logic={lv(node)} class:lit={lit(node)} class:want={wanted.has(x.ref)} d={outlineOf(x)} stroke-width={2 * x.r} style:fill={vc(node, nv(node))} style:stroke={vc(node, nv(node))} data-pad={x.ref} />
        {/each}
      </g>
    {/each}

    {#if (maps.heat || maps.drop || maps.density || maps.field) && !tool.draft}<BoardMaps show="maps" {maps} circuit={plain} path={boardD} layers={stack} />{/if}

    <!-- Pads and vias with their holes: through all layers. -->
    {#each plate && real ? [] : holes as x (x.kind + x.ref + x.k)}
      {@const node = copper.node.get(x.ref)}
      <g class={x.kind} class:lit={lit(node)} class:want={wanted.has(x.ref)} class:gone={x.kind === 'via' && tool.plan?.remove.includes(x.ref)} data-pad={x.kind === 'pad' ? x.ref : undefined} data-via={x.kind === 'via' ? x.ref : undefined} data-logic={lv(node)}>
        <path class="ring" d={outlineOf(x)} stroke-width={2 * x.r} style:stroke={vc(node, nv(node))} style:fill={x.pts.length > 2 ? vc(node, nv(node)) : undefined} />
        {#if x.mask !== ALL && !real}{@const q = half(x)}{#each q.d as d, k}<path class="half" {d} stroke={q.colors[k]} stroke-width={q.w} data-span={tool.layers.filter((l) => x.mask & BIT[l]).join('')} />{/each}{/if}
        {#if x.slot}<line class="slot" x1={x.slot[0].x} y1={x.slot[0].y} x2={x.slot[1].x} y2={x.slot[1].y} stroke-width={x.hole} />{:else}<circle class="hole" cx={x.c.x} cy={x.c.y} r={x.hole! / 2} />{/if}
      </g>
    {/each}

    <!-- The white print, and what is chosen of texts and openings. -->
    {#each plate && real ? [] : (pcb.texts ?? []).filter((t) => t.layer.length > 1 && tool.sees(t.layer)) as t (t.id)}
      <path class="text print" d={strokePath(textLines(t))} stroke-width={t.w / 2.54} data-text={t.id} />
    {/each}
    {#each (pcb.texts ?? []).filter((t) => selected === `s:${t.id}` || tool.group.includes(`s:${t.id}`)) as t (t.id)}
      <path class="chosen-track" d={strokePath(textLines(t))} fill="none" stroke-width={t.w / 2.54 + 0.12} />
    {/each}
    {#each pcb.cuts ?? [] as k (k.id)}
      <path class="cut" class:chosen={selected === `c:${k.id}` || tool.group.includes(`c:${k.id}`)} d={ringPath(cutRing(k))} data-cut={k.id} />
    {/each}

    <!-- Outlines of the copper areas. -->
    {#each pcb.zones.filter((z) => tool.shown(z.layer) && !real) as z (z.id)}
      <path class="zone" class:chosen={selected === `z:${z.id}` || tool.group.includes(`z:${z.id}`)} style:stroke={LAYER_COLORS[z.layer]} d="M{z.pts.map((p) => `${p.x} ${p.y}`).join('L')}Z" data-zone={z.id} />
    {/each}

    <!-- Places with rules of their own, and the origin of the coordinates. -->
    {#if !real}
      {#each (pcb.rooms ?? []).filter((r) => !r.layer || tool.shown(r.layer)) as r (r.id)}
        <path class="zone room" class:chosen={selected === `r:${r.id}`} d={ringPath(r.pts)} data-room-of={r.id} />
        {@const p = r.pts.reduce((m, q) => (q.y < m.y - 1e-6 || (Math.abs(q.y - m.y) < 1e-6 && (q.x < m.x) !== tool.flipped) ? q : m))}
        <text class="room-name" transform="translate({p.x} {p.y - 0.2}) scale({tool.flipped ? -1 : 1} 1)">{r.name}</text>
      {/each}
      {#if pcb.origin}<path class="origin" d="M{pcb.origin.x - 0.5} {pcb.origin.y}h1m-0.5 -0.5v1" data-origin-mark /><circle class="origin" cx={pcb.origin.x} cy={pcb.origin.y} r="0.28" />{/if}
    {/if}

    <!-- What is selected: outlined over the copper. -->
    {#each pcb.tracks.filter((t) => selected === `t:${t.id}` || tool.group.includes(`t:${t.id}`)) as t (t.id)}
      <line class="chosen-track" x1={t.a.x} y1={t.a.y} x2={t.b.x} y2={t.b.y} stroke-width={t.w + 0.14} />
    {/each}
    {#each pcb.vias.filter((v) => selected === `t:${v.id}` || tool.group.includes(`t:${v.id}`)) as v (v.id)}
      <circle class="chosen-via" cx={v.x} cy={v.y} r={v.d / 2 + 0.07} />
    {/each}

    <!-- Edges to drag: the size of the board. -->
    {#if tool.tool === 'select'}
      {#each [['e', pcb.w, 0, pcb.w, pcb.h], ['s', 0, pcb.h, pcb.w, pcb.h], ['se', pcb.w - 0.3, pcb.h, pcb.w, pcb.h]] as const as [side, x1, y1, x2, y2]}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <line class="side {side}" {x1} {y1} {x2} {y2} data-side={side} onpointerdown={(e) => e.button === 0 && (e.stopPropagation(), tool.grabSide(side, toGrid(e)), svg.setPointerCapture(e.pointerId))}><title>{tr('Drag to change the size of the board')}</title></line>
      {/each}
    {/if}

    <!-- Corners to drag; the small ones between them make a new corner, a right click takes one away. -->
    {#if handles}
      {#each handles.pts as p, k}
        {@const q = handles.pts[(k + 1) % handles.pts.length]}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <rect class="corner" x={p.x - 0.22} y={p.y - 0.22} width="0.44" height="0.44" data-corner="{handles.id}.{k}" onpointerdown={(e) => e.button === 0 && (e.stopPropagation(), tool.grabCorner(handles.id, k), svg.setPointerCapture(e.pointerId))} oncontextmenu={(e) => (e.preventDefault(), e.stopPropagation(), tool.dropCorner(handles.id, k))}><title>{tr('Drag to move this corner, right click to take it away')}</title></rect>
        {#if handles.pts.length > 2}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <circle class="corner" cx={(p.x + q.x) / 2} cy={(p.y + q.y) / 2} r="0.16" data-mid="{handles.id}.{k}" onpointerdown={(e) => e.button === 0 && (e.stopPropagation(), tool.grabCorner(handles.id, k, true), svg.setPointerCapture(e.pointerId))}><title>{tr('Drag to make a corner here')}</title></circle>
        {/if}
      {/each}
    {/if}

    {#each [...drawn].sort((p, q) => +near(p) - +near(q)) as inst (inst.id)}
      {@const def = PART[inst.type]}
      {@const onb = own(inst)}
      {#if onb || !tool.flipped}
      {@const alpha = onb ? solid(inst) : 1}
      {@const b = bodyBox(inst)}
      <g
        class="part"
        class:selected={selected === inst.id || tool.group.includes(inst.id)}
        class:blocked={tool.drag?.kind === 'parts' && tool.drag.blocked && tool.drag.ids.has(inst.id)}
        class:instrument={def.place === 'top'}
        class:far={onb && !near(inst)}
        class:unfitted={!fitted(circuit, inst)}
        class:pins-only={settings.showPinsOnly && pinsOnlyHides(def)}
        class:idle={onb && (drawing || !!wireStart || tool.tool === 'cable')}
        transform={transformOf(inst)}
        role="button"
        tabindex="0"
        aria-label="{nameOf(def)} {tr(def.label(inst.p))}"
        data-part={inst.id}
        data-side={inst.side ?? 'f'}
        onpointerdown={(e) => partDown(e, inst.id)}
        onpointermove={(e) => {
          if (tool.drag || pan || box) return;
          const ctl = controlUnder(inst, e);
          overControl = ctl ? { part: inst.id, cursor: controlCursor(ctl) } : null;
          tip(e, ctl ? ctl.tip : partTip(circuit, inst.id), { part: inst.id });
        }}
        onpointerleave={() => ((hover = null), (overControl = null))}
        style:cursor={overControl?.part === inst.id ? overControl.cursor : undefined}
        oncontextmenu={(e) => { if (tool.tool === 'select' && !wireStart) edit(e, inst.id); }}
        onfocus={() => tool.tool === 'select' && !tool.group.length && (selected = inst.id)}
      >
        {#if onb}<rect class="court" class:thin={alpha === 1} x={b[0]} y={b[1]} width={b[2] - b[0]} height={b[3] - b[1]} />{/if}
        {#if !plate}<g class="body" class:burnt={scorched.has(inst.id)} style:opacity={alpha < 1 ? alpha : undefined}>{@html art2d(inst, { ...viewOf(result, inst), printed: settings.resistorMarking === 'printed', ...useGlow(settings.ledGlow ?? 1) })}</g>{/if}
        {#if onb && !fitted(circuit, inst)}<path class="gone" d="M{b[0]} {b[1]}L{b[2]} {b[3]}M{b[2]} {b[1]}L{b[0]} {b[3]}" />{/if}
      </g>
      {/if}
      <!-- Legs under the body: their labels while the part is hovered or selected. -->
      {#if (hover?.part === inst.id || selected === inst.id) && !settings.showPinLabels && near(inst)}
        {#each hiddenPins(inst) as q}
          <text class="pin-tag" x={q.x} y={q.y - 0.38}>{q.tag}</text>
        {/each}
      {/if}
      {#if onb && near(inst) && !real && !settings.showPinLabels && vb.w < 90}
        {#each signsOf(inst) as s}<text class="sign" class:plus={s.sign === '+'} x={s.x} y={s.y + 0.17} data-sign={s.sign}>{s.sign}</text>{/each}
      {/if}
      {#if onb && near(inst)}
        {@const a = area(inst)}
        <text class="ref" class:real x={(a.x0 + a.x1) / 2} y={a.y0 - 0.18}>{inst.id}</text>
      {/if}
    {/each}

    {#each wires as w (w.id)}
      {@const wl = lv(`w:${w.id}`)}
      {@const ww = settings.showWireCurrent ? wireWidth(steadyCurrent(result, `i:w:${w.id}`, result.wireI[w.id] ?? 0).size) : undefined}
      <path class="casing" class:net={net?.wires.has(w.id)} class:selected={selected === w.id} d={wirePath(w, bows.get(w.id))} style:stroke-width={ww && ww + 0.1} />
      <path
        class="wire"
        class:selected={selected === w.id}
        d={wirePath(w, bows.get(w.id))}
        stroke={busColor(`w:${w.id}`) ?? ((wl && vc(`w:${w.id}`)) || w.color)}
        data-logic={wl}
        style:stroke-width={ww}
        role="button"
        tabindex="0"
        aria-label={tr`Wire ${w.a.on ?? ''} – ${w.b.on ?? ''}`}
        data-wire={w.id}
        onpointerdown={(e) => wireDown(e, w)}
        style:cursor={nearEnd?.id === w.id ? 'move' : undefined}
        onpointermove={(e) => {
          if (tool.drag || pan || endDrag) return;
          hoverKey = `w:${w.id}`;
          hoverEnd(w.id, endNear(e, w));
          tip(e, nearEnd ? tr('Drag to move this end of the wire') : `${wireTip(result, w.id)}${wireVolts(w)}`);
        }}
        onpointerleave={() => ((hoverKey = null), (hover = null), hoverEnd(null, null))}
        oncontextmenu={(e) => edit(e, w.id)}
        onfocus={() => tool.tool === 'select' && (selected = w.id)}
      />
    {/each}

    <!-- Instrument terminals: above the wires, so more wires can start at a terminal that has one. -->
    {#each bench as inst (inst.id)}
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
          onpointerdown={(e) => e.button === 0 && ((cursor = { x: p.x, y: p.y }), fromTrack(), wireClick(e))}
        />
      {/each}
    {/each}

    <!-- Connections still to be laid. -->
    {#if settings.showMissing}
      <g class="missing" aria-hidden="true">
        {#each airwires(tool.draft ? { ...shown, pcb: { ...pcb, zones: [] } } : plain) as a}
          <line x1={a.a.x} y1={a.a.y} x2={a.b.x} y2={a.b.y} class:mine={tool.routing?.net === a.net.id} style:stroke={busColor(copper.node.get(a.net.pins[0]))} data-missing={a.net.name} />
        {/each}
      </g>
    {/if}

    <!-- What the drawing tools would put on the board. -->
    <g class="ghost" aria-hidden="true">
      {#if tool.plan}
        {#each tool.plan.moved as l}<line class="track" style:--c={colorOf(l.layer)} x1={l.a.x} y1={l.a.y} x2={l.b.x} y2={l.b.y} stroke-width={l.w} />{/each}
        {#each tool.plan.add as l}
          <line class="halo" class:bad={!tool.plan.ok} x1={l.a.x} y1={l.a.y} x2={l.b.x} y2={l.b.y} stroke-width={l.w + (2 * pcb.rules.clear) / 2.54} />
          <line class="track new" class:bad={!tool.plan.ok} style:--c={LAYER_COLORS[l.layer]} x1={l.a.x} y1={l.a.y} x2={l.b.x} y2={l.b.y} stroke-width={l.w} />
        {/each}
        {#each tool.plan.vias as v}<circle class="new-via" class:bad={!tool.plan.ok} cx={v.x} cy={v.y} r={(v.d + v.h) / 4} stroke-width={(v.d - v.h) / 2} />{/each}
        {#each tool.plan.hits as x}<path class="clash" d={outlineOf(x)} stroke-width={2 * x.r + 0.12} />{/each}
      {/if}
      {#if tool.drag && 'plan' in tool.drag && tool.drag.plan}
        {#each tool.drag.plan.hits as x}<path class="clash" d={outlineOf(x)} stroke-width={2 * x.r + 0.12} />{/each}
      {/if}
      {#if tool.tool === 'pair'}
        {#if tool.pairing}{#each [tool.pairing.now.start.p, tool.pairing.now.start.n] as p}<circle class="spot on" cx={p.x} cy={p.y} r="0.3" />{/each}
          {#if !tool.plan}{@const at = tool.pairing.now.legs.at(-1)?.pts.at(-1)}{#if at}<circle class="spot" cx={at.x} cy={at.y} r="0.2" />{/if}{/if}
        {:else}<circle class="spot" class:on={!!tool.mouse.item} cx={tool.mouse.p.x} cy={tool.mouse.p.y} r="0.2" />{/if}
      {/if}
      {#if tool.tool === 'route'}
        <circle class="spot" class:on={!!tool.mouse.item} cx={tool.mouse.p.x} cy={tool.mouse.p.y} r={tool.widthFor() / 2 + 0.05} />
      {/if}
      {#if tool.tool === 'via' && tool.corners.length}
        {@const [a, b] = [tool.corners[0], tool.mouse.p]}
        <rect class="outline" style:stroke="#d6c878" x={Math.min(a.x, b.x)} y={Math.min(a.y, b.y)} width={Math.abs(a.x - b.x)} height={Math.abs(a.y - b.y)} />
      {/if}
      {#if tool.tool === 'shape' && tool.corners.length && (tool.shape === 'rect' || tool.shape === 'slot')}
        {@const [a, b] = [tool.corners[0], tool.mouse.p]}
        {#if tool.shape === 'rect'}<rect class="outline new-cut" x={Math.min(a.x, b.x)} y={Math.min(a.y, b.y)} width={Math.abs(a.x - b.x)} height={Math.abs(a.y - b.y)} />
        {:else}<line class="new-slot" x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke-width={tool.holeSize / 2.54} />{/if}
      {:else if (tool.tool === 'zone' || tool.tool === 'shape') && tool.corners.length}
        <path class="outline" style:stroke={tool.tool === 'zone' && tool.zoneMode === 'copper' ? LAYER_COLORS[active] : '#d6c878'} d="M{[...tool.corners, tool.mouse.p].map((p) => `${p.x} ${p.y}`).join('L')}" />
        <circle class="first" cx={tool.corners[0].x} cy={tool.corners[0].y} r="0.25" />
      {:else if tool.tool === 'shape' && tool.shape === 'hole'}<circle class="outline new-cut" cx={tool.mouse.p.x} cy={tool.mouse.p.y} r={tool.holeSize / 5.08} />
      {:else if tool.tool === 'text'}<path class="text print" d={strokePath(textLines({ ...tool.mouse.p, text: tr('Text'), size: tool.textSize, rot: 0, layer: tool.textLayer }))} stroke-width={(tool.textSize * 0.14) / 2.54} />{/if}
      {#if tool.tool === 'connect' && tool.from}<line class="rubber" x1={tool.from.p.x} y1={tool.from.p.y} x2={cursor.x} y2={cursor.y} />{/if}
      {#if tool.tool === 'measure' && (tool.from || tool.measured)}
        {@const [a, b] = tool.measured ?? [tool.from!.p, tool.mouse.p]}
        <line class="ruler" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
        <circle class="ruler-end" cx={a.x} cy={a.y} r="0.12" /><circle class="ruler-end" cx={b.x} cy={b.y} r="0.12" />
        {#if tool.measured}<text class="tag" x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 0.4}>{len(toMm(Math.hypot(a.x - b.x, a.y - b.y)))}</text>{/if}
      {/if}
      {#if wireStart}<line class="rubber" x1={wireStart.x} y1={wireStart.y} x2={cursor.x} y2={cursor.y} />{/if}
      {#if box?.ring}<path class="lasso" d="M{box.ring.map((p) => `${p.x} ${p.y}`).join('L')}Z" />{:else if box}<rect class="lasso" x={Math.min(box.a.x, box.b.x)} y={Math.min(box.a.y, box.b.y)} width={Math.abs(box.a.x - box.b.x)} height={Math.abs(box.a.y - box.b.y)} />{/if}
    </g>

    <!-- Overlays drawn over parts and wires (they do not take the mouse). -->
    <g class="overlay" aria-hidden="true">
      {#each heat as hp (hp.id)}
        {@const inst = circuit.parts.find((p) => p.id === hp.id)}
        {#if inst && (offBoard(inst.type) ? !tool.flipped : near(inst))}
          {@const a = area(inst)}
          <rect class="heat" x={a.x0 - 0.15} y={a.y0 - 0.15} width={a.x1 - a.x0 + 0.3} height={a.y1 - a.y0 + 0.3} rx="0.4" fill={heatColor(hp.load)} fill-opacity={heatAlpha(hp.load) * 0.6} stroke={heatColor(hp.load)} data-heat={inst.id} />
          <text class="tag heat-tag" class:over={hp.load >= 1} x={a.x0} y={a.y1 + 0.5}>{si(hp.w, 'W')}{hp.load >= 1 ? ' !' : ''}</text>
        {/if}
      {/each}
      <!-- Lines of buses, seen through the parts that lie over them. -->
      {#each busAt.size ? pcb.tracks.filter((t) => stack.includes(t.layer)) : [] as t (t.id)}
        {@const color = busColor(copper.node.get(t.id))}
        {#if color}<line class="bus" x1={t.a.x} y1={t.a.y} x2={t.b.x} y2={t.b.y} stroke={color} stroke-width={t.w} />{/if}
      {/each}
      {#each busTags as t (t.id)}<text class="tag" x={(t.a.x + t.b.x) / 2} y={(t.a.y + t.b.y) / 2 + 0.15} style:fill={BUS_COLORS[t.l.bus]} data-bus-tag>{busText(t.l)}</text>{/each}
      {#if settings.showLoad}
        {#each pcb.tracks.filter((t) => stack.includes(t.layer)) as t (t.id)}
          {@const load = Math.abs(result.trackI[t.id] ?? 0) / trackLimit(toMm(t.w), isInner(t.layer), copperThick(pcb, t.layer))}
          {#if load > 0.05 && Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y) > 1.2}<text class="tag" class:over={load > 1} x={(t.a.x + t.b.x) / 2} y={(t.a.y + t.b.y) / 2 + 0.15} data-load={t.id}>{Math.round(load * 100)}%</text>{/if}
        {/each}
      {/if}
      {#if settings.showWireCurrent}
        <!-- The current of each track, wire and two-pin part, with an arrow the way it flows (positive: first end to second). -->
        {#each pcb.tracks.filter((t) => stack.includes(t.layer) && Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y) > 1.6) as t (t.id)}
          {@const i = result.trackI[t.id] ?? 0}
          {#if Math.abs(i) >= 1e-5}
            {@const mid = { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 }}
            <polygon class="amp-arrow" points={arrow(mid, (t.b.x - t.a.x) * i, (t.b.y - t.a.y) * i, 0.24)} />
            <text class="tag amp" x={mid.x} y={mid.y - 0.36} data-track-current={t.id}>{si(Math.abs(i), 'A')}</text>
          {/if}
        {/each}
        {#each wires as w (w.id)}
          {@const c = steadyCurrent(result, `i:w:${w.id}`, result.wireI[w.id] ?? 0)}
          {#if c.size >= 1e-5}
            {@const mid = wireMid(w, bows.get(w.id))}
            {#each c.dir ? [c.dir] : [1, -1] as d}
              <polygon class="amp-arrow" points={arrow(c.dir ? mid : { x: mid.x + ((w.b.x - w.a.x) / (Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1)) * d * 0.3, y: mid.y + ((w.b.y - w.a.y) / (Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1)) * d * 0.3 }, (w.b.x - w.a.x) * d, (w.b.y - w.a.y) * d)} />
            {/each}
            <text class="tag amp" x={mid.x} y={mid.y - 0.42} data-wire-current={w.id}>{c.text}</text>
          {/if}
        {/each}
        {#each circuit.parts.filter((p) => own(p) && near(p)) as inst (inst.id)}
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
              <title>{cp.key} ({cp.role === 'in' ? tr('input') : tr('output')}): {tr(LEVEL_NAMES[l])}</title>
              <rect x="-0.27" y="-0.27" width="0.54" height="0.54" rx="0.12" />
              <text y="0.15">{l === 'X' ? '?' : l}</text>
            </g>
          {/if}
        {/each}
      {/if}
      {#if settings.showPinLabels || settings.showPinsOnly}
        {#each shown.parts.filter((p) => (settings.showPinLabels || pinsOnlyHides(PART[p.type])) && (own(p) || (!tool.flipped && !plate))) as inst (inst.id)}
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

    {#if (maps.heat || maps.drop || maps.density) && !tool.draft}<g class="overlay"><BoardMaps show="values" {maps} circuit={plain} /></g>{/if}

    {#if flash && !plate}{#key flash.n}<circle class="flash" cx={flash.x} cy={flash.y} r="3" />{/key}{/if}

    <!-- Hints against interference. -->
    {#if (settings.showEmc || tool.emcOpen) && !tool.draft}
      {#each emc(plain) as f}
        {@const t = emcText(f)}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <g class="rule hint" transform="translate({f.at.x} {f.at.y})" data-emc={f.rule} onpointermove={(e) => (e.stopPropagation(), tip(e, `${t.text} ${t.fix}`))} onpointerleave={() => (hover = null)}>
          <circle r="0.42" /><path d="M-0.26 0.04C-0.16 -0.24 -0.08 -0.24 0 0.04S0.16 0.28 0.26 0" fill="none" />
        </g>
      {/each}
    {/if}

    <!-- Broken design rules. -->
    {#if settings.showRules && !tool.draft}
      {#each drc(plain).filter((v) => v.rule !== 'missing' || !settings.showMissing) as v}
        {@const t = violationText(plain, v)}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <g class="rule {v.severity}" transform="translate({v.at.x} {v.at.y})" data-rule={v.rule} onpointermove={(e) => (e.stopPropagation(), tip(e, `${t.text} ${t.fix}`))} onpointerleave={() => (hover = null)}>
          <circle r="0.42" /><path d="M-0.2 -0.2L0.2 0.2M0.2 -0.2L-0.2 0.2" />
        </g>
      {/each}
    {/if}

    {#each circuit.parts.filter((p) => scorched.has(p.id) && (own(p) ? near(p) : !tool.flipped)) as inst (inst.id)}
      {@const at = badgeSpot(inst)}
      <g class="badge" transform="translate({at.x} {at.y})" data-burnt={inst.id}>{@html badgeSvg(0.36)}<text class="why" x="0.5" y="0.13">{burnReason(circuit, result, inst.id)}</text></g>
    {/each}

    <!-- The ends of the selected or hovered wire: drag one to another pad or terminal. -->
    {#if tool.tool === 'select' && !wireStart}
      {#each wires.filter((w) => w.id === selected || w.id === hoverWire || w.id === endDrag?.id) as w (w.id)}
        {#each ENDS as end}
          <circle
            class="wire-end"
            class:bad={endDrag?.id === w.id && endDrag.end === end && !endDrag.ok}
            class:near={nearEnd?.id === w.id && nearEnd.end === end}
            onpointerenter={() => hoverEnd(w.id, { id: w.id, end })}
            onpointerleave={() => hoverEnd(null, null)}
            cx={w[end].x} cy={w[end].y} r="0.36"
            role="button"
            tabindex="-1"
            aria-label={tr`Wire end ${w[end].on ?? ''}`}
            data-wire-end="{w.id}.{end}"
            onpointerdown={(e) => endDown(e, w, end)}
          />
        {/each}
      {/each}
    {/if}
    </g>
  </svg>
  <svg class="dots" class:none={!!plate} bind:this={dots} viewBox="{vb.x} {vb.y} {vb.w} {vb.h}" aria-hidden="true">
    <g transform={tool.flipped ? `translate(${pcb.w} 0) scale(-1 1)` : undefined}>
    {#each flows as f (f.key)}
      {@const w = f.wire && plain.wires.find((w) => w.id === f.wire)}
      {@const d = w ? wirePath(w, bows.get(w.id)) : f.d}
      <!-- The dash pattern set on the group moves both: a dark rim under the yellow dot (cheaper than a filter). -->
      <g class="flow" class:thin={!!f.track} transform={f.transform} data-key={f.key} data-i={f.i}>
        <path class="rim" {d} />
        <path {d} />
      </g>
    {/each}
    </g>
  </svg>

  {#if settings.showTemp || settings.showDrop || settings.showDensity || settings.showField || lines}<MapLegend {maps} circuit={plain} {settings} {lines} />{/if}
  {#if hover}
    <Tip {...hover} notes={notesFor(messages, hover.part, hover.track)} />
  {/if}
</div>

<style>
  /* The chosen background (Options → Background, see backdrops.ts), set by App. */
  .wrap { position: absolute; inset: 0; background: var(--backdrop, var(--stage)); }
  svg { width: 100%; height: 100%; display: block; touch-action: none; user-select: none; }
  svg.drawing { cursor: crosshair; }
  /* On the board of the 3D view: laid there by its matrix (scene3d.ts). */
  .wrap.plate { background: none; pointer-events: none; overflow: hidden; }
  .wrap.plate > svg:first-child { position: absolute; left: 0; top: 0; transform-origin: 0 0; pointer-events: auto; overflow: visible; }
  .plate .part { pointer-events: none; }
  .plate .part.instrument { will-change: auto; } /* a layer of its own would blur all that lies on it */
  .plate :global(.legends) { pointer-events: auto; }
  .dots.none { display: none; }
  .board.real.clear { fill: transparent; stroke: none; }
  .board.real.clear.chosen { stroke: var(--accent); }
  .dots { position: absolute; inset: 0; pointer-events: none; will-change: transform; }
  /* Seen from below everything is mirrored; its texts are turned back. */
  .flip .overlay :global(text), .flip .ref, .flip .sign, .flip .pin-tag, .flip .badge text, .flip .ghost text { transform: scale(-1, 1); transform-box: fill-box; transform-origin: center; }
  /* In 3D, when the camera looks from behind: the texts are turned round, so that they are not read upside down. */
  .plate .overlay :global(text), .plate .ref, .plate .pin-tag, .plate .ghost text { transform: scale(var(--up, 1)); transform-box: fill-box; transform-origin: center; }
  .plate .flip .overlay :global(text), .plate .flip .ref, .plate .flip .pin-tag, .plate .flip .ghost text { transform: scale(calc(-1 * var(--up, 1)), var(--up, 1)); }
  .board { fill: #17211f; stroke: #d6c878; stroke-width: 0.07; }
  .board.real { fill: #17633d; stroke: #0c3f26; }
  .board.chosen { stroke: var(--accent); stroke-width: 0.2; }
  .dotgrid { pointer-events: none; }
  #dotgrid circle { fill: #7f9a94; opacity: 0.55; }
  .side { stroke: transparent; stroke-width: 0.45; cursor: ew-resize; }
  .side.s { cursor: ns-resize; }
  .side.se { cursor: nwse-resize; stroke-width: 1; stroke-linecap: round; }
  .side:hover { stroke: color-mix(in srgb, var(--accent) 60%, transparent); }
  /* Copper: --c is the layer's color. */
  .layer { pointer-events: none; }
  .layer.dimmed { opacity: 0.25; }
  .track { stroke: var(--c); stroke-linecap: round; }
  .layer .track { opacity: 0.92; }
  .drop { fill: var(--c); opacity: 0.92; pointer-events: none; }
  .drop.lit { fill: color-mix(in srgb, var(--c) 45%, #fff); opacity: 1; }
  .track.gone, .via.gone { opacity: 0.2; }
  .track.lit { stroke: color-mix(in srgb, var(--c) 45%, #fff); opacity: 1; }
  .track[data-logic='Z'] { stroke-dasharray: 0.35 0.22; }
  .area { fill: var(--c); fill-rule: evenodd; opacity: 0.42; }
  .area.lit { fill: color-mix(in srgb, var(--c) 55%, #fff); }
  .area.stale { opacity: 0.18; }
  .smd { fill: var(--c); stroke: var(--c); stroke-linejoin: round; stroke-linecap: round; }
  .smd.lit { fill: #d9f5d6; stroke: #d9f5d6; }
  .pad .ring { fill: none; stroke: #c9a13b; stroke-linecap: round; stroke-linejoin: round; }
  .pad .ring:not([d$='h0']) { fill: #c9a13b; }
  .via .ring { fill: none; stroke: #b9c0c7; stroke-linecap: round; }
  .hole { fill: #0c1212; }
  .slot { stroke: #0c1212; stroke-linecap: round; }
  .pad.lit .ring, .via.lit .ring { stroke: #7be07b; }
  .pad.lit .ring:not([d$='h0']) { fill: #7be07b; }
  .want .ring, .smd.want { stroke: #ffe14d; }
  .pad, .via { pointer-events: none; }
  .zone { fill: none; stroke-width: 0.07; stroke-dasharray: 0.35 0.2; pointer-events: none; }
  .room { stroke: #e0b84a; }
  .room-name { font-size: 0.55px; fill: #e0b84a; pointer-events: none; }
  .origin { fill: none; stroke: #e0b84a; stroke-width: 0.07; pointer-events: none; }
  .zone.chosen { stroke-width: 0.16; stroke-dasharray: none; }
  .text { fill: none; stroke: var(--c); stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
  .text.print { stroke: #eef3f0; }
  .cut { fill: transparent; stroke: #d6c878; stroke-width: 0.07; pointer-events: none; }
  .cut.chosen { stroke: var(--accent); stroke-width: 0.18; }
  .new-cut { stroke: #d6c878; }
  .new-slot { stroke: #d6c878; stroke-linecap: round; opacity: 0.6; }
  .corner { fill: #fff; stroke: var(--accent); stroke-width: 0.08; cursor: move; }
  .chosen-track { stroke: #fff; stroke-opacity: 0.75; stroke-linecap: round; pointer-events: none; mix-blend-mode: difference; }
  .chosen-via { fill: none; stroke: #fff; stroke-width: 0.1; pointer-events: none; }
  .missing { pointer-events: none; }
  .missing line { stroke: #dfe6e4; stroke-width: 0.05; opacity: 0.75; }
  .missing line.mine { stroke: #ffe14d; stroke-width: 0.09; opacity: 1; }
  .court { fill: transparent; stroke: #9fb7b0; stroke-width: 0.04; opacity: 0.7; }
  .court.thin { stroke: none; }
  .far .court { stroke-dasharray: 0.3 0.2; opacity: 0.45; }
  .ref { font: 600 0.5px sans-serif; text-anchor: middle; fill: #b9d6cf; pointer-events: none; paint-order: stroke; stroke: #0c1514; stroke-width: 0.09px; }
  .ref.real { fill: #f1f4f2; stroke: none; }
  .ghost { pointer-events: none; }
  .halo { stroke: #fff; stroke-opacity: 0.16; stroke-linecap: round; }
  .halo.bad { stroke: #ff5252; stroke-opacity: 0.3; }
  .new { opacity: 0.95; }
  .new.bad { stroke: #ff5252; stroke-dasharray: 0.25 0.2; }
  .new-via { fill: #0c1212; stroke: #dfe4e8; }
  .new-via.bad { stroke: #ff5252; }
  .clash { fill: #ff525266; stroke: #ff5252aa; stroke-linecap: round; stroke-linejoin: round; }
  .spot { fill: none; stroke: #fff; stroke-width: 0.05; opacity: 0.8; }
  .spot.on { stroke: #ffe14d; stroke-width: 0.09; }
  .outline { fill: none; stroke-width: 0.1; }
  .first { fill: none; stroke: #ffe14d; stroke-width: 0.08; }
  .rubber { stroke: #dfe6e4; stroke-width: 0.1; stroke-dasharray: 0.3 0.2; }
  .ruler { stroke: #ffe14d; stroke-width: 0.07; }
  .ruler-end { fill: #ffe14d; }
  .half { fill: none; pointer-events: none; }
  .lasso { fill: color-mix(in srgb, var(--accent) 15%, transparent); stroke: var(--accent); stroke-width: 0.06; }
  .rule { cursor: help; }
  .rule circle { fill: #ffffffe0; stroke: #e53935; stroke-width: 0.09; }
  .rule path { stroke: #e53935; stroke-width: 0.11; stroke-linecap: round; }
  .rule.hint circle, .rule.hint path { stroke: #1e88e5; }
  .rule.warning circle, .rule.warning path { stroke: #f08c00; }
  .sign { font: 700 0.62px sans-serif; text-anchor: middle; fill: #aeb9c6; pointer-events: none; paint-order: stroke; stroke: #0c1514; stroke-width: 0.1px; }
  .sign.plus { fill: #ff7b72; }
  .pin-tag { font: bold 0.42px sans-serif; text-anchor: middle; fill: #111; stroke: #fff; stroke-width: 0.12px; paint-order: stroke; pointer-events: none; }
  /* Voltage overlay (colors set on the elements, as in Falstad); a floating net is hatched and dashed light gray. */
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
  .bus { stroke-linecap: round; }
  .tag { font: bold 0.45px sans-serif; text-anchor: middle; fill: #111; stroke: #fff; stroke-width: 0.13px; paint-order: stroke; }
  .heat-tag { text-anchor: start; fill: #8a3b00; }
  .tag.over { fill: #d00; }
  .pin-tag.all { font-size: 0.34px; }
  .pin-dot { fill: #1f6feb; pointer-events: none; }
  .term { fill: transparent; stroke: transparent; stroke-width: 0.12; cursor: crosshair; }
  .term:hover, .term.start, .term.net { stroke: #3c3; }
  .part { cursor: grab; }
  /* Instruments redraw their displays many times a second: in layers of their own, the board is not repainted. */
  .part.instrument { will-change: transform; }
  .part.selected, .part:focus-visible { filter: url(#sel); }
  /* Pins only: the body all but gone (still there to be clicked and dragged), the pins and their names shown. */
  .part.pins-only > .body { opacity: 0.08 !important; }
  /* While a tool draws, parts let the mouse through. */
  .part.idle { pointer-events: none; }
  .unfitted .body { opacity: 0.25; }
  .gone { stroke: #d6336c; stroke-width: 0.12; opacity: 0.8; pointer-events: none; }
  .part.blocked { filter: url(#bad); }
  /* Burnt parts: scorched (dark, brownish) with a badge; the badge's smoke drifts a little. */
  .burnt { filter: brightness(0.5) sepia(0.7) saturate(1.3) contrast(1.1); }
  .badge { pointer-events: none; }
  .badge :global(.smoke) { animation: smoke 2.4s ease-in-out infinite alternate; }
  @keyframes smoke { from { transform: translateY(0); opacity: 0.9; } to { transform: translateY(-0.12px); opacity: 0.45; } }
  @media (prefers-reduced-motion: reduce) { .badge :global(.smoke) { animation: none; } }
  svg :focus { outline: none; }
  .flash { fill: none; stroke: var(--accent); stroke-width: 0.18; opacity: 0; pointer-events: none; transform-box: fill-box; transform-origin: center; animation: close-in 0.7s ease-out 3; }
  @keyframes close-in { from { opacity: 0; transform: scale(1.6); } 40% { opacity: 1; } to { opacity: 0.9; transform: scale(0.35); } }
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
  /* Current dots: zero-length dashes with round caps. A dark rim keeps them visible on yellow and white. */
  .flow { fill: none; stroke: #ffe14d; stroke-width: 0.2; stroke-linecap: round; stroke-dasharray: 0 1.2; }
  .flow .rim { stroke: #5a4200; stroke-width: 0.27; stroke-opacity: 0.7; }
  .flow.thin { stroke-width: 0.13; }
  .flow.thin .rim { stroke-width: 0.19; }
</style>
