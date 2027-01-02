<script lang="ts">
  import { tr } from '../lib/i18n';
  import { pinched, touch, type TouchOptions } from '../lib/touch';
  import { nameOf } from '../lib/parts/names';
  import type { Circuit } from '../lib/circuit';
  import { PART } from '../lib/parts';
  import { viewOf, type Result } from '../lib/simulate';
  import { burnt, type Msg } from '../lib/messages';
  import { badgeSvg } from '../lib/place';
  import { Flow, MIN_FLOW, dotGaps, notesFor, partTip, pressDown, pressUp, readout, steadyCurrent, holdable } from '../lib/editor';
  import { captions, flowPath, netFlows, pinMap, route, symbols, type Pt, type WireFlow } from '../lib/schematic/route';
  import { extent, symbolOf, toLocal, transformOf, upright, type Box } from '../lib/schematic/symbols';
  import { operate } from '../lib/controls';
  import { putSch, takeSch, type Clip } from '../lib/clipboard';
  import { toggleNc } from '../lib/schematic/erc';
  import { addPower, connect, disconnect, freeSpot, nearestOnWire, removeSymbol } from '../lib/schematic/layout';
  import { addPort, addSheet, collapse, dropLoose, netsWith, portName, removeSheet, renamePort, sheetOf, tidySheet, tree, under, unpack, where } from '../lib/schematic/sheets';
  import { schNets } from '../lib/schematic/netlist';
  import type { Place, Schematic } from '../lib/schematic/types';
  import Tip from './Tip.svelte';
  import { inBar } from './TopBar.svelte';
  import { picture } from '../lib/image';
  import type { Settings } from '../lib/settings';
  import { LEVEL_NAMES, type Levels } from '../lib/levels';
  import { BUS_COLORS, busLines, busText } from '../lib/buslines';
  import BusLegend from './BusLegend.svelte';
  import { heatColor, heatOf, partCurrent, pinWarnings, voltColor, voltRange } from '../lib/overlays';
  import { pinTag } from '../lib/pins';
  import { si } from '../lib/parts/format';

  type Props = {
    circuit: Circuit;
    result: Result;
    selected: string | null;
    snapshot: (json?: string) => void;
    onedit: (id: string, x: number, y: number) => void;
    /** A double click on a part, a wire or copper. */
    onopen: (id: string, x: number, y: number) => void;
    messages: Msg[];
    /** Overlays (current flow and values, voltage and logic levels, heat, warnings, pin labels) and the logic levels
     *  of the nets. */
    settings?: Settings;
    levels?: Levels | null;
    /** The symbols selected together (two or more). */
    group?: string[];
  };
  let { circuit, result, selected = $bindable(), snapshot, onedit, onopen, messages, settings, levels = null, group = $bindable([]) }: Props = $props();
  const logic = $derived(settings?.showVoltage ? levels : null);
  /** Logic level of a drawn net (by its first part pin). */
  const netLevel = (g: { pins: string[] }) => {
    const ref = pinOf(g);
    return ref ? logic?.level(ref) : undefined;
  };
  const range = $derived(voltRange(result));
  /** Voltage color of a drawn net (Falstad: green +, gray 0 V, red −); none when floating or the overlay is off. */
  const netColor = (g: { pins: string[] }) => {
    const bus = busOf(g);
    if (bus) return BUS_COLORS[bus.bus];
    const ref = pinOf(g);
    const n = ref ? logic?.of(ref) : undefined;
    return n && n.level !== 'Z' ? voltColor(n.v, range) : undefined;
  };
  const warnings = $derived(settings?.showWarnings && levels ? pinWarnings(circuit, levels) : []);
  const heat = $derived(settings?.showHeat ? new Map(heatOf(circuit, result).map((h) => [h.id, h])) : null);

  let svg: SVGSVGElement;
  let vb = $state({ x: -4, y: -8, w: 40, h: 30 });
  let hover = $state<{ text: string; x: number; y: number; part?: string } | null>(null);
  /** Pin a new wire starts at (for a wire started on a wire: a pin of that wire's net, and the point it starts
   *  from); the branch (by the pin it leads to) that is selected; the net under the mouse. */
  let wireStart = $state<string | null>(null);
  let wireFrom = $state<Pt | null>(null);
  let branch = $state<string | null>(null);
  let litNet = $state<number | null>(null);
  let cursor = $state<Pt>({ x: 0, y: 0 });
  let status = $state('');
  /** A symbol dragged by the left button, with the other selected symbols (`group`: their places when it started). */
  let drag: { id: string; dx: number; dy: number; before: string; moved: boolean; group: { at: Pt; x: number; y: number }[] } | null = null;
  /** The view dragged by the right (or middle) button. */
  let pan: { cx: number; cy: number; x: number; y: number; scale: number; moved: boolean; tap?: boolean } | null = null;
  /** After a right-button drag: the context menu that follows the release is not a right click. */
  let panned = false;
  /** A selection box drawn with the left button on empty space; `add`: Shift or Ctrl held (adds to the selection). */
  let box = $state<{ a: Pt; b: Pt; add: boolean } | null>(null);
  /** More than one symbol selected (by the box or Shift+click); `selected` is one of them. */
  let multi = $state<string[]>([]);
  // Something else chose another part (the parts list, Esc): the group selection ends.
  $effect(() => {
    if (multi.length && (!selected || !multi.includes(selected))) multi = [];
  });
  $effect(() => void (group = multi));
  export const pick = (ids: string[]) => choose(ids);
  /** The symbols the keys and tools act on. */
  const chosen = (): string[] => (multi.length ? [...multi] : selected ? [selected] : []);
  /** Selects `ids` (one, several or none). */
  function choose(ids: string[]) {
    ids = [...new Set(ids)];
    multi = ids.length > 1 ? ids : [];
    selected = ids[0] ?? null;
  }

  /** The tool that marks pins as not connected is in hand. */
  let marking = $state(false);
  /** Corners set while a wire is drawn. */
  let way = $state<Pt[]>([]);
  /** New symbols that hang on the mouse until the next click: a label or ground (`label`: it joins what it is put on), or copies.
   *  `items`: what moves, with its place at the start; `before`: the circuit without them, for Esc. */
  let carry = $state.raw<{ ids: string[]; label: boolean; before: string; from: Pt; items: { at: Pt; x: number; y: number }[] } | null>(null);
  /** A press on a wire, which bends it once the mouse moves; the corner that is moved. */
  let pull: { pin: string; at: Pt } | null = null, bending: { i: number; k: number; kept?: boolean } | null = null;

  const plain = <T,>(x: T): T => $state.snapshot(x) as T;
  /** Lines of buses (their overlay) by pin, and that of a drawn net. */
  const buses = $derived(settings?.showBuses ? busLines(plain(circuit)) : null);
  const busOf = (g: { pins: string[] }) => (buses ? buses.get(pinOf(g) ?? '') : undefined);
  const sch = $derived(circuit.sch);
  /** The sheet that is shown ('': the first one), as a circuit of its own; the list of all. */
  let on = $state('');
  $effect(() => { if (on && !sch?.sheets?.some((t) => t.id === on)) on = ''; });
  export const onSheet = () => on;
  const view = $derived(sch ? sheetOf(plain(circuit), sch.sheets?.some((t) => t.id === on) ? on : '') : plain(circuit)), pages = $derived(sch ? tree(plain(sch)) : []);
  function enter(id: string) { if (id === on) return; choose([]), cancel(), (hover = null), (menu = null), (on = id); requestAnimationFrame(resetView); }
  const syms = $derived(view.sch ? symbols(view, view.sch) : []);
  const pins = $derived(pinMap(syms));
  // A label that still hangs on the mouse is in no wire's way.
  const routed = $derived(carry?.label && view.sch ? { ...view, sch: { ...view.sch, power: view.sch.power.filter((p) => !carry!.ids.includes(p.id)) } } : view);
  const drawn = $derived(routed.sch ? route(routed, routed.sch) : []);
  const texts = $derived(captions(view, syms));
  const netOfPin = $derived(new Map(drawn.flatMap((g, i) => g.pins.map((p) => [p, i] as const))));

  // Current flow: dots along the wires (each stretch carries what the pins beyond it take, see flow.ts) and straight
  // through two-pin parts from pin to pin, moved every frame like on the board.
  const flows = $derived.by((): WireFlow[] => {
    if (!settings?.showCurrent || !settings.running) return [];
    const at = (ref: string) => pins.get(ref)?.p;
    // Into a block flows what the parts in it take from that net.
    const inside = new Map<string, Set<string>>();
    const into = (ref: string) => {
      const [id] = ref.split('.');
      if (!id.startsWith('$S')) return result.pinI[ref] ?? 0;
      const all = inside.get(id) ?? inside.set(id, under(view0!, id)).get(id)!, net = netKey(ref);
      return [...nets].reduce((sum, [r, n]) => (n === net && all.has(where(view0!, r.split('.')[0])) ? sum + (result.pinI[r] ?? 0) : sum), 0);
    }, view0 = sch && plain(sch);
    const wires = drawn.flatMap((g, gi) => netFlows(g, at, into, `n${gi}:`));
    const parts = circuit.parts.flatMap((inst): WireFlow[] => {
      const i = partCurrent(result, inst);
      const def = PART[inst.type];
      const [a, b] = def.pins.map((p) => at(`${inst.id}.${p.id}`));
      return i === undefined || !a || !b ? [] : [{ key: `p:${inst.id}`, pts: [a, b], i }];
    });
    return [...wires, ...parts].filter((f) => Math.abs(f.i) > MIN_FLOW);
  });
  const flow = new Flow();
  let dots: SVGGElement;
  $effect(() => {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let last = performance.now();
    let raf = requestAnimationFrame(function tick(now) {
      raf = requestAnimationFrame(tick);
      const dt = still ? 0 : Math.min(0.1, (now - last) / 1000);
      last = now;
      const els = [...(dots?.querySelectorAll<SVGGElement>('g.flow') ?? [])];
      if (!els.length) return;
      const paths = els.map((el) => ({ key: el.dataset.key!, i: +el.dataset.i!, length: +el.dataset.len!, gap: 0, el }));
      dotGaps(paths, 200).forEach((gap, k) => (paths[k].gap = gap * 1.4));
      const phase = flow.step(paths, dt, settings?.currentSpeed ?? 1);
      for (const p of paths)
        for (const path of p.el.children as HTMLCollectionOf<SVGPathElement>) {
          path.style.strokeDasharray = `0 ${p.gap.toFixed(3)}`;
          path.style.strokeDashoffset = (-(phase.get(p.key) ?? 0)).toFixed(3);
        }
    });
    return () => cancelAnimationFrame(raf);
  });
  const lengthOf = (pts: Pt[]) => pts.slice(1).reduce((n, p, k) => n + Math.hypot(p.x - pts[k].x, p.y - pts[k].y), 0);
  /** An arrow (a small triangle) at `at` pointing along (dx, dy). */
  const arrow = (at: Pt, dx: number, dy: number, s = 0.3) => {
    const l = Math.hypot(dx, dy) || 1;
    const [ux, uy] = [dx / l, dy / l];
    const q = (a: number, b: number) => `${(at.x + ux * a - uy * b).toFixed(3)},${(at.y + uy * a + ux * b).toFixed(3)}`;
    return `${q(s, 0)} ${q(-s * 0.6, s * 0.6)} ${q(-s * 0.6, -s * 0.6)}`;
  };

  function bbox(): Box {
    const boxes = [...syms.map((s) => extent(s.sym, s.at)), ...texts.map((t) => t.box)];
    if (!boxes.length) return [-4, -4, 20, 12];
    return [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
  }
  /** Fits the whole schematic into the view. */
  export const resetView = () => { vb = home(); };
  function home() {
    const [x0, y0, x1, y1] = bbox();
    const r = svg?.getBoundingClientRect();
    const aspect = r && r.height ? r.width / r.height : 1.5;
    let w = Math.max(36, x1 - x0 + 8);
    let h = Math.max(20, y1 - y0 + 8);
    if (w / h < aspect) w = h * aspect;
    else h = w / aspect;
    return { x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - h / 2, w, h };
  }
  /** Nearer (k > 1) or farther, round the middle of the view; how near it is (1: everything is in view). */
  export function zoom(k: number) {
    const w = Math.min(200, Math.max(8, vb.w / k)), f = w / vb.w;
    vb = { x: vb.x + (vb.w * (1 - f)) / 2, y: vb.y + (vb.h * (1 - f)) / 2, w, h: vb.h * f };
  }
  export const level = () => (svg ? home().w / vb.w : 1);
  /** A double click: into a block, to the window of a part, or to the name of a label. */
  function twice(e: MouseEvent) {
    const p = toGrid(e), corner = handles.find((h) => Math.abs(h.p.x - p.x) < 0.4 && Math.abs(h.p.y - p.y) < 0.4);
    if (corner) return straighten(corner.i, corner.k);
    const hit = inBox({ a: p, b: p })[0];
    if (!hit || wireStart) return;
    if (hit.startsWith('$S')) enter(hit);
    else if (hit.startsWith('$')) rename(e, hit);
    else if (!symbolOf(circuit.parts.find((q) => q.id === hit)!.type).controls) (hover = null), onopen(hit, e.clientX, e.clientY);
  }
  export function cancel() {
    marking = false;
    wireStart = null;
    wireFrom = null;
    branch = null;
    way = [];
    if (carry) { const c = JSON.parse(carry.before) as Circuit; carry = null; (circuit.parts = c.parts), (circuit.sch = c.sch); choose([]); }
  }
  /** Centers the view on a part's symbol (problems list), keeping the zoom. */
  export function focus(id: string) {
    if (sch && (id[0] === '$' || circuit.parts.some((p) => p.id === id))) on = where(sch, id);
    const s = syms.find((s) => s.ref === id);
    if (!s) return;
    const [x0, y0, x1, y1] = extent(s.sym, s.at);
    vb = { ...vb, x: (x0 + x1) / 2 - vb.w / 2, y: (y0 + y1) / 2 - vb.h / 2 };
  }
  /** Burnt parts: their symbols in the error color, with a badge. */
  const scorched = $derived(burnt(circuit, result));
  /** A picture of the whole schematic (File → Export). */
  export const exportPicture = () => picture(svg, { background: getComputedStyle(svg.parentElement!).backgroundColor, drop: '.flow, .ghost, .hit', scale: 30 });
  const toGrid = (e: { clientX: number; clientY: number }): Pt => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
    return { x: p.x, y: p.y };
  };
  export const gridAt = (x: number, y: number): Pt => toGrid({ clientX: x, clientY: y });
  /** A free place for a new symbol: near `at` (dropped there), or near the middle of the view. */
  export const spot = (type: string, at?: Pt | null): Place | undefined =>
    view.sch && freeSpot(view, view.sch, type, at ?? { x: vb.x + vb.w / 2 - 2, y: vb.y + vb.h / 2 });

  let fitted = false;
  $effect(() => {
    if (!fitted && syms.length) (resetView(), (fitted = true));
  });

  /** A change of connections, kept for undo. */
  function change(f: (s: Schematic) => boolean | void) {
    if (!circuit.sch) return;
    const before = JSON.stringify($state.snapshot(circuit.sch));
    const copy = plain(circuit.sch);
    if (f(copy) === false || JSON.stringify(copy) === before) return;
    snapshot();
    circuit.sch = copy;
  }

  function wheel(e: WheelEvent) {
    e.preventDefault();
    const p = toGrid(e);
    const w = Math.min(200, Math.max(8, vb.w * Math.exp(e.deltaY * 0.0015)));
    const k = w / vb.w;
    vb = { x: p.x - (p.x - vb.x) * k, y: p.y - (p.y - vb.y) * k, w, h: vb.h * k };
  }
  // Fingers: hold for a window, two to zoom (see lib/touch.ts).
  const fingers: TouchOptions = {
    begin() {
      const was = { selected, multi, wireStart, wireFrom, branch };
      return () => {
        if (pan) pan.moved = true;
        if (drag) drag.moved = true;
        box = null;
        up();
        ({ selected, multi, wireStart, wireFrom, branch } = was);
        (panned = false), (hover = null);
      };
    },
    zoom(factor, from, to) {
      vb = pinched(vb, toGrid({ clientX: from.x, clientY: from.y }), svg.getScreenCTM()!.a, factor, from, to, 8, 200);
    },
  };

  /** Left button: a selection box (a click on empty space clears the selection); right or middle: moves the view. A
   *  finger on empty space moves the view too (a tap clears the selection). */
  function down(e: PointerEvent) {
    menu = null;
    panned = false;
    if (e.pointerType === 'touch') {
      pan = { cx: e.clientX, cy: e.clientY, x: vb.x, y: vb.y, scale: svg.getScreenCTM()!.a, moved: false, tap: true };
      return void svg.setPointerCapture(e.pointerId);
    }
    if (e.button === 0) {
      const p = toGrid(e);
      box = { a: p, b: p, add: e.shiftKey || e.ctrlKey || e.metaKey };
    } else if (e.button === 1 || e.button === 2) {
      pan = { cx: e.clientX, cy: e.clientY, x: vb.x, y: vb.y, scale: svg.getScreenCTM()!.a, moved: false };
      // Captured only once it moves: a captured pointer's right click would reach the view, not the symbol under it.
      if (e.button === 2) return;
    } else return;
    svg.setPointerCapture(e.pointerId);
  }
  /** The symbols the selection box touches. */
  function inBox(b: { a: Pt; b: Pt }) {
    const [x0, x1] = [Math.min(b.a.x, b.b.x), Math.max(b.a.x, b.b.x)];
    const [y0, y1] = [Math.min(b.a.y, b.b.y), Math.max(b.a.y, b.b.y)];
    return syms.filter((s) => {
      const [a, c, d, e] = extent(s.sym, s.at);
      return a <= x1 && d >= x0 && c <= y1 && e >= y0;
    }).map((s) => s.ref);
  }
  const placeOf = (id: string): Place | undefined => circuit.sch?.at[id] ?? circuit.sch?.power.find((p) => p.id === id) ?? circuit.sch?.sheets?.find((p) => p.id === id);
  /** Corners of the wires between these symbols: they move along. */
  const cornersOf = (ids: string[]) => (circuit.sch?.bends ?? []).filter((b) => b.wire.every((r) => ids.includes(r.split('.')[0]))).flatMap((b) => b.pts);
  /** The symbols hang on the mouse now, `at` being where it was when they were put there. */
  function hold(ids: string[], at: Pt, before: string, label = false) {
    choose(ids);
    const items = [...ids.map((id) => placeOf(id)).filter((p): p is Place => !!p), ...cornersOf(ids)];
    carry = { ids, label, before, from: at, items: items.map((p) => ({ at: p, x: p.x, y: p.y })) };
  }
  function carryTo(p: Pt) {
    const [dx, dy] = [Math.round(p.x - carry!.from.x), Math.round(p.y - carry!.from.y)];
    for (const g of carry!.items) if (g.at.x !== g.x + dx || g.at.y !== g.y + dy) (g.at.x = g.x + dx), (g.at.y = g.y + dy);
  }
  /** The click that puts them down. A label put on a pin or a wire is joined to it, and asks for its name. */
  function land(e: PointerEvent) {
    e.stopPropagation(), e.preventDefault();
    carryTo((cursor = toGrid(e)));
    const { ids: [id], label } = carry!, sym = label ? circuit.sch!.power.find((p) => p.id === id) : undefined, p = sym && pins.get(`${id}.p`)?.p;
    if (p) {
      const on = (a: Pt, b: Pt) => (a.x === b.x ? p.x === a.x && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y) : a.y === b.y && p.y === a.y && p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x));
      const to = [...pins].find(([r, q]) => r !== `${id}.p` && q.p.x === p.x && q.p.y === p.y)?.[0] ?? drawn.flatMap((g) => g.branches).find((b) => b.pts.some((q, k) => k > 0 && on(b.pts[k - 1], q)))?.pin;
      if (to) { const s = plain(circuit.sch!); connect(s, to, `${id}.p`); circuit.sch = s; }
    }
    carry = null;
    if (sym && sym.kind !== 'gnd') rename(e, id);
  }
  /** Where something new goes at first: under the mouse, or in the middle of the view. */
  const here = (): Pt => { const p = cursor.x > vb.x && cursor.x < vb.x + vb.w && cursor.y > vb.y && cursor.y < vb.y + vb.h && moved ? cursor : { x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 }; return { x: Math.round(p.x), y: Math.round(p.y) }; };
  let moved = false;
  /** What is selected, to be copied; null when there is nothing. */
  export const copyOut = (): Clip | null => takeSch(plain(circuit), chosen());
  /** Puts a copy in; it follows the mouse until a click. */
  export function paste(clip: Clip) {
    cancel();
    const before = JSON.stringify($state.snapshot(circuit)), c = plain(circuit), at = here(), ids = putSch(c, clip, at, on);
    if (!ids.length) return;
    snapshot();
    (circuit.parts = c.parts), (circuit.sch = c.sch);
    hold(ids, at, before);
  }

  function symDown(e: PointerEvent, id: string) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const at = placeOf(id);
    if (!at) return;
    const g = toGrid(e);
    branch = null;
    // Shift or Ctrl+click adds the symbol to the selection or takes it out.
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      const now = chosen();
      return choose(now.includes(id) ? now.filter((x) => x !== id) : [...now, id]);
    }
    // A press on one of several selected symbols drags them all.
    const group = multi.includes(id) ? multi : [id];
    if (multi.includes(id)) selected = id;
    else choose([id]);
    // A switch of a DIP switch flips when its lever is clicked.
    const part = circuit.parts.find((p) => p.id === id);
    const local = toLocal(at, g.x, g.y);
    const ctl = part && symbolOf(part.type).controls?.find(({ box: [x0, y0, x1, y1] }) => local.x >= x0 && local.x <= x1 && local.y >= y0 && local.y <= y1);
    if (part && ctl) {
      const p = { ...part.p };
      if (operate({ ...part, p }, ctl.id, 0, viewOf(result, part))) (snapshot(), Object.assign(part.p, p));
      return;
    }
    const places: Pt[] = [...group.map((r) => placeOf(r)).filter((p): p is Place => !!p), ...cornersOf(group)];
    drag = { id, dx: at.x - g.x, dy: at.y - g.y, before: JSON.stringify(circuit), moved: false, group: places.map((p) => ({ at: p, x: p.x, y: p.y })) };
    const inst = circuit.parts.find((p) => p.id === id);
    if (inst) pressDown(inst); // push button held, as on the board
    svg.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    cursor = toGrid(e);
    moved = true;
    if (carry && !pan) return carryTo(cursor);
    if (pull && Math.hypot(cursor.x - pull.at.x, cursor.y - pull.at.y) > 0.6) bendAt(pull.pin, pull.at), svg.setPointerCapture(e.pointerId);
    if (bending) {
      const p = circuit.sch?.bends?.[bending.i]?.pts[bending.k], x = Math.round(cursor.x), y = Math.round(cursor.y);
      if (p && (p.x !== x || p.y !== y)) { if (!bending.kept) snapshot(), (bending.kept = true); (p.x = x), (p.y = y); }
      return;
    }
    if (pan) {
      const dx = (e.clientX - pan.cx) / pan.scale;
      const dy = (e.clientY - pan.cy) / pan.scale;
      if (!pan.moved && Math.abs(dx) + Math.abs(dy) > 0.2) (pan.moved = true), svg.setPointerCapture(e.pointerId);
      vb.x = pan.x - dx;
      vb.y = pan.y - dy;
      return;
    }
    if (box) return void (box.b = cursor);
    if (!drag) return;
    const at = placeOf(drag.id);
    const x = Math.round(cursor.x + drag.dx);
    const y = Math.round(cursor.y + drag.dy);
    if (at && (x !== at.x || y !== at.y)) {
      const inst = circuit.parts.find((p) => p.id === drag!.id);
      if (!drag.moved) (snapshot(drag.before), inst && pressUp(inst, true, snapshot));
      drag.moved = true;
      const lead = drag.group.find((g) => g.at === at);
      const [dx, dy] = lead ? [x - lead.x, y - lead.y] : [x - at.x, y - at.y];
      for (const g of drag.group) (g.at.x = g.x + dx), (g.at.y = g.y + dy);
      if (!lead) (at.x = x), (at.y = y);
    }
  }
  /** A wire gets a corner where it is pulled: in the wire that leads to this pin. */
  function bendAt(pin: string, at: Pt) {
    pull = null;
    const s = circuit.sch!, mine = s.wires.filter((w) => w.includes(pin) && w.every((r) => pins.has(r))), has = (w: [string, string]) => s.bends?.findIndex((b) => b.wire.includes(w[0]) && b.wire.includes(w[1])) ?? -1;
    const w = mine.find((w) => has(w) < 0) ?? mine[0];
    if (!w) return;
    const keep = branch;
    cancel(), (branch = keep);
    snapshot();
    const p = { x: Math.round(at.x), y: Math.round(at.y) }, list = plain(s.bends ?? []), i = has(w);
    if (i < 0) list.push({ wire: [w[0] === pin ? w[1] : w[0], pin], pts: [p] }), (bending = { i: list.length - 1, k: 0, kept: true });
    else {
      // Between the two corners where it makes the least way round.
      const b = list[i], line = [pins.get(b.wire[0])!.p, ...b.pts, pins.get(b.wire[1])!.p], d = (a: Pt, c: Pt) => Math.abs(a.x - c.x) + Math.abs(a.y - c.y);
      const more = line.slice(1).map((q, k) => d(line[k], p) + d(p, q) - d(line[k], q)), k = more.indexOf(Math.min(...more));
      b.pts.splice(k, 0, p), (bending = { i, k, kept: true });
    }
    s.bends = list;
  }
  function straighten(i: number, k: number) {
    const keep = branch;
    change((s) => { const b = s.bends?.[i]; if (!b) return false; b.pts.splice(k, 1); if (!b.pts.length) s.bends!.splice(i, 1); });
    cancel(), (branch = keep);
  }
  /** The corners of the net whose wire is selected. */
  const handles = $derived.by(() => {
    const g = branch && drawn.find((g) => g.branches.some((b) => b.pin === branch));
    return g ? (circuit.sch?.bends ?? []).flatMap((b, i) => (g.pins.includes(b.wire[0]) ? b.pts.map((p, k) => ({ i, k, p })) : [])) : [];
  });
  /** A line with right angles through the corners. */
  const angled = (line: Pt[]) => line.flatMap((p, k) => (k ? [{ x: p.x, y: line[k - 1].y }, p] : [p]));

  function up() {
    pull = bending = null;
    if (pan?.moved) panned = true;
    else if (pan?.tap) (choose([]), cancel());
    pan = null;
    if (box) {
      const b = box;
      box = null;
      const click = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) < 0.3;
      // An empty place while a wire is drawn from a pin: a corner of it.
      if (click && !b.add && wireStart && (!branch || way.length)) way = [...way, { x: Math.round(b.b.x), y: Math.round(b.b.y) }];
      else if (click && !b.add) (choose([]), cancel());
      else if (!click) (cancel(), choose(b.add ? [...chosen(), ...inBox(b)] : inBox(b)));
    }
    const inst = drag && circuit.parts.find((p) => p.id === drag!.id);
    if (inst && drag) pressUp(inst, drag.moved, snapshot);
    drag = null;
  }

  /** A pin click starts a wire or finishes it. */
  /** The mark of a pin that is not connected on purpose: on or off. */
  function mark(ref: string) {
    if (ref[0] === '$' || netOfPin.has(ref)) return void (status = tr('This pin is wired: the mark is for pins that lead nowhere.'));
    status = '';
    change((s) => toggleNc(s, [ref]));
  }
  function pinClick(ref: string, end?: Pt) {
    selected = null;
    if (marking) return mark(ref);
    if (!wireStart) return (branch = null), (wireStart = ref);
    const a = wireStart, pts = way.length ? [...(wireFrom ? [wireFrom] : []), ...way, ...(end ? [end] : [])].map((p) => ({ x: p.x, y: p.y })) : [];
    cancel();
    change((s) => {
      if (!connect(s, a, ref)) return false;
      if (pts.length) (s.bends ??= []).push({ wire: [a, ref], pts });
    });
  }
  /** A click on a wire selects it (Del deletes it) and starts a new wire from that point of its net; while
   *  drawing, it finishes the new wire there (joining that wire's net). */
  function wireClick(e: PointerEvent, pin: string, pts: Pt[]) {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (wireStart && (pin !== branch || way.length)) return pinClick(pin, nearestOnWire(pts, toGrid(e)));
    pull = { pin, at: toGrid(e) };
    selected = null;
    wireStart = pin;
    wireFrom = nearestOnWire(pts, toGrid(e));
    branch = pin;
  }

  export function rotate() {
    const all = chosen().filter((id) => !id.startsWith('$S')).map((id) => placeOf(id)).filter((p): p is Place => !!p); // a block stands upright
    if (!all.length) return;
    snapshot();
    for (const at of all) at.rot = (at.rot + 1) % 4;
  }
  function mirror() {
    const all = chosen().map((id) => circuit.sch?.at[id]).filter((p): p is Place => !!p);
    if (!all.length) return;
    snapshot();
    for (const at of all)
      if (at.flip) delete at.flip;
      else at.flip = true;
  }
  /** Deletes the selected wire branch, power symbol or part. */
  export function remove() {
    const s = circuit.sch;
    if (!s) return;
    if (branch) {
      const pin = branch;
      cancel();
      return change((s) => disconnect(s, pin));
    }
    const ids = chosen().filter((id) => s.power.some((p) => p.id === id) || s.sheets?.some((p) => p.id === id) || circuit.parts.some((p) => p.id === id));
    choose([]);
    if (!ids.length) return;
    change((s) => {
      for (const id of ids) {
        if (s.sheets?.some((t) => t.id === id)) {
          // A block goes with everything on its sheet.
          const gone = new Set(removeSheet(s, id));
          circuit.parts = circuit.parts.filter((p) => !gone.has(p.id));
          continue;
        }
        const power = s.power.find((p) => p.id === id);
        const inst = circuit.parts.find((p) => p.id === id);
        removeSymbol(s, id, power ? ['p'] : Object.keys(symbolOf(inst!.type).pins));
        delete s.on?.[id];
        if (inst) circuit.parts = circuit.parts.filter((p) => p.id !== id);
      }
      dropLoose(s);
    });
  }
  function addSymbol(kind: 'gnd' | 'vcc' | 'port') {
    if (!circuit.sch) return;
    cancel();
    const before = JSON.stringify($state.snapshot(circuit)), at = { ...here(), rot: 0 };
    snapshot();
    if (kind === 'port') {
      const names = circuit.sch.power.filter((p) => p.kind === 'port' && where(circuit.sch!, p.id) === on).map((p) => p.name);
      let n = 1;
      while (names.includes(`P${n}`)) n++;
      return hold([addPort(circuit.sch, on, at, `P${n}`).id], at, before, true);
    }
    const { id } = addPower(circuit.sch, kind, at);
    if (on) (circuit.sch.on ??= {})[id] = on;
    hold([id], at, before, true);
  }
  function tidy() {
    snapshot();
    const s = tidySheet(plain(circuit), on), here = (b: { wire: string[] }) => where(s, b.wire[0].split('.')[0]) === on;
    if (s.bends) s.bends = s.bends.filter((b) => !here(b));
    circuit.sch = s;
    resetView();
  }
  /** The selected symbols on a sheet of their own, or an empty sheet. */
  function newSheet() {
    if (!circuit.sch) return;
    const refs = chosen().filter((r) => syms.some((s) => s.ref === r)), name = tr`Sheet ${(circuit.sch.sheets?.length ?? 0) + 2}`;
    snapshot();
    if (refs.length) {
      const made = collapse(plain(circuit), on, refs, name);
      circuit.sch = made.sch;
      choose([made.id]);
    } else {
      const at = freeSpot(view, view.sch!, 'nano', { x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 });
      choose([addSheet(circuit.sch, on, at, name).id]);
    }
  }
  /** What is typed goes into this field at once, over what it says. */
  const typing = (el: HTMLInputElement) => { el.focus(); el.select(); };
  /** The small window of a block, a port or a supply label. */
  let menu = $state<{ id: string; x: number; y: number; name: string; pin: string } | null>(null);
  function rename(e: MouseEvent, id: string) {
    e.preventDefault();
    e.stopPropagation();
    const p = circuit.sch?.power.find((q) => q.id === id), t = circuit.sch?.sheets?.find((q) => q.id === id);
    if (!t && (!p || p.kind === 'gnd')) return;
    choose([id]), (hover = null);
    const r = svg.getBoundingClientRect();
    menu = { id, x: Math.min(e.clientX - r.x, r.width - 260), y: Math.min(e.clientY - r.y, r.height - 200), name: (t ?? p)!.name, pin: '' };
  }
  function named() {
    if (!menu) return;
    const { id, name } = menu;
    menu = null;
    change((s) => {
      const p = s.power.find((q) => q.id === id), t = s.sheets?.find((q) => q.id === id);
      if (t) t.name = name.trim().slice(0, 40) || t.name;
      else if (p?.kind === 'port') renamePort(s, id, name);
      else if (p) p.name = name.replace(/[^\w+\-.]/g, '').slice(0, 16) || p.name;
    });
  }
  /** A new port on the sheet of the block whose window is open. */
  function addPin() {
    const id = menu?.id, name = portName(menu?.pin ?? '');
    if (!id || !name || !circuit.sch) return;
    change((s) => {
      const there = s.power.filter((p) => p.kind === 'port' && where(s, p.id) === id);
      if (there.some((p) => p.name === name)) return false;
      const all = sheetOf({ ...plain(circuit), sch: s }, id), xs = symbols(all, all.sch!).map((q) => extent(q.sym, q.at));
      addPort(s, id, { x: there.length ? Math.min(...there.map((p) => p.x)) : Math.floor(Math.min(4, ...xs.map((b) => b[0]))) - 4, y: there.length ? Math.max(...there.map((p) => p.y)) + 2 : 0, rot: 0 }, name);
    });
    menu!.pin = '';
  }
  function takeOut() {
    const id = menu?.id;
    menu = null;
    if (!id) return;
    snapshot();
    circuit.sch = unpack(plain(circuit), id);
    choose([]);
  }

  /** Keys of the schematic view; true if the key was used. */
  export function key(e: KeyboardEvent) {
    const k = e.key.toLowerCase();
    const all: Pt[] = [...chosen().map((id) => placeOf(id)).filter((p): p is Place => !!p), ...cornersOf(chosen())];
    const arrow = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
    if (arrow && all.length) {
      e.preventDefault();
      snapshot();
      for (const at of all) (at.x += arrow[0]), (at.y += arrow[1]);
    } else if (k === 'a' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      choose(syms.map((s) => s.ref));
    } else if (k === 'r') rotate();
    else if (k === 'f') mirror();
    else if (k === 'delete' || k === 'backspace') remove();
    else return false;
    return true;
  }

  /** Right click on a wire: the window of its net (its voltage, View in scope). */
  function netEdit(e: MouseEvent, gi: number) {
    e.preventDefault();
    e.stopPropagation();
    if (panned) return;
    const ref = pinOf(drawn[gi]);
    if (ref) (hover = null), onedit(`n:${ref}`, e.clientX, e.clientY);
  }

  function netTip(e: PointerEvent, gi: number) {
    litNet = gi;
    const ref = pinOf(drawn[gi]);
    let text = tr('Net (not connected to a part)');
    if (ref) {
      const v = result.pinV[ref];
      text = tr`Net · ${v === undefined ? tr('no voltage') : readout(result, `v:${nets.get(ref)}`, v, 'V')}`;
    }
    hover = { text, x: e.clientX, y: e.clientY };
  }
  const nets = $derived(sch ? schNets(plain(circuit), plain(sch)) : new Map<string, string>());
  /** The net of any pin, also of a block or a port; a pin of a part on a drawn net, on another sheet when there is none here. */
  const netKey = $derived(netsWith(plain(circuit), nets));
  const pinOf = (g: { pins: string[] }) => {
    const here = g.pins.find((p) => !p.startsWith('$'));
    if (here || !sch?.sheets?.length || !g.pins.length) return here;
    const net = netKey(g.pins[0]);
    return [...nets].find(([, n]) => n === net)?.[0];
  };
  /** The longest straight stretch of a drawn net. */
  const longest = (g: { branches: { pts: Pt[] }[] }) => {
    let best: [Pt, Pt] | undefined, most = 0;
    for (const b of g.branches) b.pts.slice(1).forEach((q, k) => { const p = b.pts[k], d = Math.hypot(q.x - p.x, q.y - p.y); if (d > most) (most = d), (best = [p, q]); });
    return best;
  };
  const pts = (list: Pt[]) => list.map((p) => `${p.x},${p.y}`).join(' ');
  const lit = (id: string) => {
    const inst = circuit.parts.find((p) => p.id === id);
    return inst?.type === 'led' && (result.partI[id]?.[0] ?? 0) > 1e-3 ? String(inst.p.color) : null;
  };
</script>

<div class="wrap">
  <svg
    bind:this={svg}
    use:touch={fingers}
    viewBox="{vb.x} {vb.y} {vb.w} {vb.h}"
    role="application"
    aria-label={tr('Schematic')}
    onwheel={wheel}
    onpointerdowncapture={(e) => carry && e.button === 0 && land(e)}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
    onlostpointercapture={up}
    ondblclick={twice}
    oncontextmenu={(e) => e.preventDefault()}
  >
    <defs>
      <pattern id="sch-grid" width="1" height="1" patternUnits="userSpaceOnUse"><circle cx="0" cy="0" r="0.05" class="dot" /></pattern>
    </defs>
    <rect x={vb.x - 1} y={vb.y - 1} width={vb.w + 2} height={vb.h + 2} fill="url(#sch-grid)" pointer-events="none" />

    {#each drawn as g, gi}
      {@const gl = netLevel(g)}
      {#each g.branches as b (b.pin)}
        <polyline class="hit" data-hold points={pts(b.pts)} role="button" tabindex="-1" aria-label={tr`Wire to ${b.pin}`} onpointerdown={(e) => wireClick(e, b.pin, b.pts)} onpointermove={(e) => netTip(e, gi)} onpointerleave={() => ((hover = null), (litNet = null))} oncontextmenu={(e) => netEdit(e, gi)} />
        <polyline class="wire" class:air={b.air} class:lit={litNet === gi} class:selected={branch === b.pin} points={pts(b.pts)} class:bus={!!busOf(g)} data-branch={b.pin} data-bus={busOf(g)?.bus} data-logic={gl} style:stroke={litNet === gi || branch === b.pin ? undefined : netColor(g)} />
      {/each}
      {#each g.dots as d}<circle class="junction" cx={d.x} cy={d.y} r="0.2" style:fill={netColor(g)} />{/each}
    {/each}

    {#each syms as s (s.ref)}
      {@const inst = circuit.parts.find((p) => p.id === s.ref)}
      {@const power = circuit.sch?.power.find((p) => p.id === s.ref)}
      {@const block = circuit.sch?.sheets?.find((t) => t.id === s.ref)}
      {@const box = extent(s.sym, s.at)}
      {@const glow = lit(s.ref)}
      {#if glow}<circle class="glow" cx={(box[0] + box[2]) / 2} cy={(box[1] + box[3]) / 2} r="1.6" fill={glow} />{/if}
      {@const hot = heat?.get(s.ref)}
      {#if hot}
        <rect class="heat" x={box[0] - 0.3} y={box[1] - 0.3} width={box[2] - box[0] + 0.6} height={box[3] - box[1] + 0.6} rx="0.6" fill={heatColor(hot.load)} data-heat={s.ref} />
        <text class="caption heat-tag" class:over={hot.load >= 1} x={box[2] + 0.2} y={box[3] + 0.6}>{si(hot.w, 'W')}</text>
      {/if}
      <g
        class="sym"
        class:selected={selected === s.ref || multi.includes(s.ref)}
        class:burnt={scorched.has(s.ref)}
        transform={transformOf(s.at)}
        style:--upright={upright(s.at)}
        role="button"
        tabindex="0"
        aria-label={inst ? `${nameOf(PART[inst.type])} ${s.ref}` : block ? tr`Sheet ${block.name}` : power?.kind === 'gnd' ? tr('Ground') : power?.kind === 'port' ? tr`Port ${power.name}` : tr`Supply label ${power?.name}`}
        data-sym={s.ref}
        data-hold={inst && !holdable(PART[inst.type]) ? undefined : ''}
        onpointerdown={(e) => symDown(e, s.ref)}
        onpointermove={(e) => inst && !drag && (hover = { text: partTip(circuit, s.ref), x: e.clientX, y: e.clientY, part: s.ref })}
        onpointerleave={() => (hover = null)}
        oncontextmenu={(e) => (panned ? (e.preventDefault(), e.stopPropagation()) : inst ? (e.preventDefault(), e.stopPropagation(), multi.includes(s.ref) || choose([s.ref]), (hover = null), onedit(multi.length ? 'group' : s.ref, e.clientX, e.clientY)) : rename(e, s.ref))}
        onfocus={() => !multi.includes(s.ref) && (selected = s.ref)}
      >
        {#if block}<title>{tr('Double-click opens the sheet, right-click: name and ports')}</title>{/if}
        <rect class="pad" x={s.sym.body[0]} y={s.sym.body[1]} width={s.sym.body[2] - s.sym.body[0]} height={s.sym.body[3] - s.sym.body[1]} />
        {@html s.sym.svg(inst?.p ?? {})}
      </g>
      {#if s.sym.center && inst}
        <text class="center" x={(box[0] + box[2]) / 2} y={(box[1] + box[3]) / 2 + 0.3}>{s.sym.center(inst.p)}</text>
      {/if}
      {#if scorched.has(s.ref)}<g class="badge" transform="translate({box[2]} {box[1]})" data-burnt={s.ref}>{@html badgeSvg(0.4)}</g>{/if}
      {#if power?.kind === 'vcc'}<text class="center" x={power.x} y={power.y - 1.05}>{power.name}</text>{/if}
    {/each}
    {#each texts as t (t.ref)}<text class="caption" x={t.x} y={t.y} text-anchor={t.anchor}>{t.text}</text>{/each}

    {#each [...pins] as [ref, { p }] (ref)}
      <circle
        class="pin"
        class:start={wireStart === ref}
        class:open={!netOfPin.has(ref)}
        class:lit={litNet !== null && netOfPin.get(ref) === litNet}
        cx={p.x} cy={p.y} r="0.32"
        role="button"
        tabindex="-1"
        aria-label={tr`Pin ${ref}`}
        data-pin={ref}
        onpointerenter={(e) => netOfPin.has(ref) && netTip(e, netOfPin.get(ref)!)}
        onpointerleave={() => ((hover = null), (litNet = null))}
        onpointerdown={(e) => e.button === 0 && (e.stopPropagation(), pinClick(ref))}
        oncontextmenu={(e) => { if (ref[0] === '$' || netOfPin.has(ref) || panned) return; e.preventDefault(), e.stopPropagation(), mark(ref); }}
      />
    {/each}
    {#each sch?.nc ?? [] as ref (ref)}
      {@const at = pins.get(ref)?.p}
      {#if at && !netOfPin.has(ref)}<path class="nc" d="M{at.x - 0.35} {at.y - 0.35}l0.7 0.7m0 -0.7l-0.7 0.7" data-nc={ref} />{/if}
    {/each}

    <g class="overlay" aria-hidden="true">
      {#if logic}
        {#each logic.plan.pins as cp (cp.key)}
          {@const at = pins.get(cp.key)}
          {@const l = logic.level(cp.key)}
          {#if at && l}
            <g class="badge-lv" data-logic={l} data-pin-level={cp.key} transform="translate({at.p.x + at.d.x * 0.55} {at.p.y + at.d.y * 0.55 - (at.d.x ? 0.45 : 0)})">
              <title>{cp.key}: {tr(LEVEL_NAMES[l])}</title>
              <rect x="-0.3" y="-0.3" width="0.6" height="0.6" rx="0.14" />
              <text y="0.17">{l === 'X' ? '?' : l}</text>
            </g>
          {/if}
        {/each}
      {/if}
      {#each buses ? drawn : [] as g}
        {@const l = busOf(g)}
        {@const s = l && longest(g)}
        {#if l && s}<text class="bus-tag" x={(s[0].x + s[1].x) / 2} y={(s[0].y + s[1].y) / 2 - 0.2} style:fill={BUS_COLORS[l.bus]} data-bus-tag>{busText(l)}</text>{/if}
      {/each}
      {#if settings?.showPinLabels}
        <!-- Beside the wire, never on it: above a horizontal lead, to the right of a vertical one, on a halo. -->
        {#each [...pins] as [ref, { p, d }] (ref)}
          {@const [id, pin] = ref.split('.')}
          {@const inst = circuit.parts.find((q) => q.id === id)}
          {@const pd = inst && PART[inst.type].pins.find((q) => q.id === pin)}
          {#if pd}
            {#if d.x}
              <text class="pin-label" x={p.x + d.x * 0.35} y={p.y - 0.28} text-anchor={d.x > 0 ? 'start' : 'end'}>{pinTag(pd)}</text>
            {:else}
              <text class="pin-label" x={p.x + 0.3} y={p.y + d.y * 0.55 + (d.y > 0 ? 0.3 : 0)} text-anchor="start">{pinTag(pd)}</text>
            {/if}
          {/if}
        {/each}
      {/if}
      {#if settings?.showWireCurrent}
        {#each circuit.parts as inst (inst.id)}
          {@const now = partCurrent(result, inst)}
          {@const c = now === undefined ? undefined : steadyCurrent(result, `i:${inst.id}#0`, now)}
          {@const s = syms.find((q) => q.ref === inst.id)}
          {@const ends = PART[inst.type].pins.map((q) => pins.get(`${inst.id}.${q.id}`)?.p)}
          {#if s && c && c.size >= 1e-5 && ends[0] && ends[1]}
            {@const [a, b] = ends as Pt[]}
            {@const box = extent(s.sym, s.at)}
            {@const flat = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y)}
            <!-- Under a horizontal part, left of a vertical one (its caption is on the right). -->
            {@const at = flat ? { x: (a.x + b.x) / 2, y: box[3] + 0.45 } : { x: box[0] - 0.45, y: (a.y + b.y) / 2 }}
            {@const len = Math.hypot(b.x - a.x, b.y - a.y) || 1}
            {#each c.dir ? [c.dir] : [1, -1] as d}
              <polygon class="amp-arrow" points={arrow(c.dir ? at : { x: at.x + ((b.x - a.x) / len) * d * 0.3, y: at.y + ((b.y - a.y) / len) * d * 0.3 }, (b.x - a.x) * d, (b.y - a.y) * d)} />
            {/each}
            <text class="amp" x={flat ? at.x : at.x - 0.45} y={flat ? at.y + 0.8 : at.y + 0.25} text-anchor={flat ? 'middle' : 'end'} data-part-current={inst.id}>{c.text}</text>
          {/if}
        {/each}
      {/if}
      {#each warnings as wn (wn.key)}
        {@const at = pins.get(wn.key)}
        {#if at}
          <g class="warn {wn.kind}" data-warning={wn.key} transform="translate({at.p.x} {at.p.y})">
            <circle r="0.45" /><title>{wn.text}</title>
          </g>
        {/if}
      {/each}
    </g>

    <g class="dots" bind:this={dots} aria-hidden="true">
      {#each flows as f (f.key)}
        <g class="flow" data-key={f.key} data-i={f.i} data-len={lengthOf(f.pts)}><path class="rim" d={flowPath(f)} /><path d={flowPath(f)} /></g>
      {/each}
    </g>

    {#if wireStart && (wireFrom || pins.get(wireStart))}
      {@const a = wireFrom ?? pins.get(wireStart)!.p}
      {#if wireFrom}<circle class="junction start" cx={a.x} cy={a.y} r="0.25" />{/if}
      <polyline class="wire ghost" points={pts(angled([a, ...way, cursor]))} />
      {#each way as p}<circle class="junction start" cx={p.x} cy={p.y} r="0.18" />{/each}
    {/if}
    {#each handles as h (`${h.i}.${h.k}`)}
      <rect class="bend ghost" x={h.p.x - 0.28} y={h.p.y - 0.28} width="0.56" height="0.56" role="button" tabindex="-1" aria-label={tr('Corner of the wire')} data-bend="{h.i}.{h.k}"
        onpointerdown={(e) => { if (e.button !== 0) return; e.stopPropagation(); const keep = branch; cancel(), (branch = keep); bending = { i: h.i, k: h.k }; svg.setPointerCapture(e.pointerId); }}><title>{tr('Drag to move the corner, double-click to take it away')}</title></rect>
    {/each}
    {#if box}
      <rect class="marquee ghost" x={Math.min(box.a.x, box.b.x)} y={Math.min(box.a.y, box.b.y)} width={Math.abs(box.b.x - box.a.x)} height={Math.abs(box.b.y - box.a.y)} />
    {/if}
  </svg>

  {#if buses}<div class="found"><BusLegend lines={buses} /></div>{/if}
  {#if pages.length}
    <div class="pages" role="tablist" aria-label={tr('Sheets')}>
      <button role="tab" aria-selected={on === ''} data-sheet="" onclick={() => enter('')}>{tr('Main sheet')}</button>
      {#each pages as { sheet: t, depth } (t.id)}<button role="tab" aria-selected={on === t.id} data-sheet={t.id} onclick={() => enter(t.id)}>{'›'.repeat(depth)} {t.name}</button>{/each}
    </div>
  {/if}
  {#if menu}
    {@const block = circuit.sch?.sheets?.some((t) => t.id === menu!.id)}
    <div class="menu" role="dialog" aria-label={block ? tr('Sheet') : tr('Name')} style:left="{menu.x}px" style:top="{menu.y}px">
      <form onsubmit={(e) => (e.preventDefault(), named())}>
        <label>{tr('Name')} <input bind:value={menu.name} maxlength={block ? 40 : 16} use:typing data-sheet-name onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Escape') menu = null; }} /></label>
        <button>{tr('OK')}</button>
      </form>
      {#if block}
        <form onsubmit={(e) => (e.preventDefault(), addPin())}>
          <label>{tr('New port')} <input bind:value={menu.pin} maxlength="16" data-sheet-port onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Escape') menu = null; }} /></label>
          <button>{tr('Add')}</button>
        </form>
        <div class="row"><button data-sheet-open onclick={() => enter(menu!.id)}>{tr('Open the sheet')}</button><button data-sheet-unpack onclick={takeOut} title={tr('Puts what is on the sheet back here and takes the block away')}>{tr('Unpack')}</button></div>
      {:else}<p>{circuit.sch?.power.find((p) => p.id === menu!.id)?.kind === 'port' ? tr('A port is a pin of this sheet\'s block. Its name is the pin\'s name.') : tr('Net name (labels with the same name are connected)')}</p>{/if}
    </div>
  {/if}

  <div class="tools" role="toolbar" aria-label={tr('Schematic tools')} use:inBar>
    <button onclick={() => addSymbol('gnd')} title={tr('Add a ground symbol (all grounds are one net)')}>{tr('⏚ Ground')}</button>
    <button onclick={() => addSymbol('vcc')} title={tr('Add a supply label (labels with the same name are one net; right-click to rename)')}>{tr('↑ Label')}</button>
    <button onclick={newSheet} data-new-sheet title={tr('Moves the selected symbols to a sheet of their own, with ports for the nets that cross; without a selection it adds an empty sheet')}>{chosen().length ? tr('Selection to a sheet') : tr('+ Sheet')}</button>
    <button class:on={marking} aria-pressed={marking} data-mark-nc onclick={() => { const was = marking; cancel(), (marking = !was); }} title={tr('Marks pins that are not connected on purpose, so that the check says nothing about them (or right-click a pin)')}>{tr('✕ Not connected')}</button>
    {#if on}<button onclick={() => addSymbol('port')} data-new-port title={tr('Add a port: a pin of the block that stands for this sheet')}>{tr('+ Port')}</button>{/if}
    <button onclick={tidy} title={tr('Place the symbols again so that the drawing is easy to read')}>{tr('Tidy up')}</button>
  </div>
  <p class="hint">
    {#if status}<span class="error">{status}</span>
    {:else if carry}{carry.label ? tr('Click where it goes: on a pin or a wire it is joined at once · Esc: not at all') : tr('Click: put it down · Esc: not at all')}
    {:else if marking}{tr('Click the pins that stay free on purpose; a second click takes the mark off · Esc: done')}
    {:else if wireStart}{branch ? tr('Click another pin or a wire to connect · drag the wire to bend it · Esc cancels') : tr('Click another pin or a wire to connect · an empty place: a corner · Esc cancels')}{branch ? tr(' · Del deletes the selected wire') : ''}
    {:else if multi.length}{tr`${multi.length} selected · drag one to move them all · arrows move · R rotate · F mirror · Ctrl+C copy · Enter: change them all · Del delete`}
    {:else}{tr('Click a pin or a wire, then another pin or wire to connect · drag on empty space to select several (Shift adds) · right button drags the view · R rotate · F mirror · Del delete')} · {tr('a double click opens the window of a part')}{/if}
  </p>

  {#if hover}
    <Tip {...hover} notes={notesFor(messages, hover.part)} />
  {/if}
</div>

<style>
  .wrap { position: absolute; inset: 0; background: var(--stage); --ink: var(--fg); --wire: #2f7d3b; --sel: var(--accent); }
  :global([data-theme='dark']) .wrap { --wire: #74c47f; }
  svg { width: 100%; height: 100%; display: block; touch-action: none; user-select: none; }
  .dot { fill: var(--line); }
  .sym { color: var(--ink); fill: none; stroke: currentColor; stroke-width: 0.12; stroke-linecap: round; stroke-linejoin: round; cursor: grab; }
  .sym :global(.fill) { fill: currentColor; }
  .sym :global(text) { fill: currentColor; stroke: none; font-size: 0.8px; transform: var(--upright); transform-box: fill-box; transform-origin: center; }
  .sym.burnt { color: var(--error); }
  .sym.selected, .sym:focus-visible { color: var(--sel); }
  .badge { pointer-events: none; --burnt-ring: var(--stage); }
  .pad { fill: transparent; stroke: none; }
  svg :focus { outline: none; }
  .glow { opacity: 0.45; filter: blur(0.3px); pointer-events: none; }
  .wire { fill: none; stroke: var(--wire); stroke-width: 0.12; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
  /* The hovered net: its wires and pins. */
  .wire.lit { stroke: #2b2; stroke-width: 0.2; }
  .pin.lit { stroke: #2b2; fill: #3c35; }
  .wire.selected { stroke: var(--sel); stroke-width: 0.22; }
  .marquee { fill: color-mix(in srgb, var(--sel) 12%, transparent); stroke: var(--sel); stroke-width: 0.06; stroke-dasharray: 0.3 0.2; pointer-events: none; }
  .wire.air { stroke-dasharray: 0.3 0.25; }
  /* Voltage overlay: colors set on the wires (Falstad); a floating net dashed light gray. */
  .wire[data-logic] { stroke-width: 0.18; }
  .wire.bus { stroke-width: 0.24; }
  .bus-tag { font: bold 0.42px sans-serif; text-anchor: middle; stroke: var(--stage); stroke-width: 0.14px; paint-order: stroke; pointer-events: none; }
  .found { position: absolute; z-index: 1; top: 2.6rem; left: 3.7rem; max-width: calc(100% - 6.5rem); }
  .wire[data-logic='Z'] { stroke: #a7adb5; stroke-dasharray: 0.15 0.2; }
  .overlay { pointer-events: none; }
  .badge-lv rect { stroke: var(--stage); stroke-width: 0.06; }
  .badge-lv text { font: bold 0.45px sans-serif; text-anchor: middle; fill: #fff; }
  .badge-lv[data-logic='H'] rect { fill: #1f9d3a; }
  .badge-lv[data-logic='L'] rect { fill: #5f6670; }
  .badge-lv[data-logic='X'] rect { fill: #e0a800; }
  .badge-lv[data-logic='X'] text { fill: #222; }
  .badge-lv[data-logic='Z'] rect { fill: #a7adb5; }
  .badge-lv[data-logic='Z'] text { fill: #333; }
  /* Current dots (Falstad's yellow) with a dark rim; current values with an arrow the way the current flows. */
  .dots { pointer-events: none; }
  .flow path { fill: none; stroke: #ffd43b; stroke-width: 0.26; stroke-linecap: round; stroke-dasharray: 0 1.6; }
  .flow .rim { stroke: #5a4200; stroke-width: 0.36; stroke-opacity: 0.75; }
  .amp-arrow { fill: #f59f00; stroke: #5a3d00; stroke-width: 0.05; }
  .amp { font: bold 0.55px sans-serif; fill: #b06a00; stroke: var(--stage); stroke-width: 0.14px; paint-order: stroke; }
  .warn circle { fill: none; stroke: #e8590c; stroke-width: 0.12; }
  .warn.floating circle { stroke: #d6336c; stroke-dasharray: 0.18 0.1; }
  .heat { opacity: 0.35; filter: blur(0.25px); pointer-events: none; }
  .heat-tag { font-weight: 600; fill: #b35300; }
  .heat-tag.over { fill: var(--error); }
  /* Pin labels: small, beside the lead, on a halo of the background so a wire never runs through them. */
  .pin-label { font-size: 0.36px; fill: var(--muted); stroke: var(--stage); stroke-width: 0.12px; paint-order: stroke; }
  .wire.ghost { stroke: var(--faint); stroke-dasharray: 0.3 0.2; }
  .hit { fill: none; stroke: transparent; stroke-width: 0.7; cursor: pointer; }
  .junction { fill: var(--wire); pointer-events: none; }
  .junction.start { fill: #3c3; }
  .bend { fill: var(--sel); stroke: var(--stage); stroke-width: 0.08; cursor: move; }
  .pin { fill: transparent; stroke: transparent; stroke-width: 0.08; cursor: crosshair; }
  .pin.open { stroke: var(--faint); r: 0.14; }
  .pin:hover, .pin.start { stroke: #3c3; fill: #3c33; r: 0.32; }
  .nc { fill: none; stroke: #2f6fd6; stroke-width: 0.13; stroke-linecap: round; pointer-events: none; }
  .tools .on { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  .center { font-size: 0.75px; font-weight: 600; text-anchor: middle; fill: var(--ink); pointer-events: none; }
  .caption { font-size: 0.7px; fill: var(--muted); pointer-events: none; }
  .tools { display: flex; gap: 0.35rem; }
  .tools button { font-size: 0.8rem; padding: 0.2rem 0.55rem; }
  .sym :global(.sheet) { fill: color-mix(in srgb, var(--accent) 7%, var(--stage)); }
  /* (beside the zoom buttons) */
  .pages { position: absolute; left: 3.7rem; top: 0.5rem; max-width: calc(100% - 6.5rem); display: flex; flex-wrap: wrap; gap: 0.2rem; }
  .pages button { font-size: 0.78rem; padding: 0.2rem 0.6rem; }
  .pages [aria-selected='true'] { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  .menu { position: absolute; z-index: 3; width: 15.5rem; padding: 0.6rem; display: grid; gap: 0.5rem; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 6px 24px #0003; font-size: 0.8rem; }
  .menu form { display: flex; gap: 0.35rem; align-items: end; }
  .menu label { flex: 1; min-width: 0; display: grid; gap: 0.15rem; color: var(--muted); }
  .menu input { width: 100%; min-width: 0; box-sizing: border-box; }
  .menu p { margin: 0; color: var(--muted); }
  .menu .row { display: flex; gap: 0.35rem; }
  .menu button { font-size: 0.8rem; }
  .hint { position: absolute; left: 0.7rem; bottom: 0.4rem; margin: 0; font-size: 0.78rem; color: var(--muted); pointer-events: none; }
  @media (hover: none) { .hint { display: none; } }
  .error { color: var(--error); }
</style>
