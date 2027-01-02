// The drawing tools of the board: which one is in the hand, the track being drawn, what is being dragged, the active layer
// and what is shown. The 2D view (Board.svelte) tells it where the mouse is; the keys come from shortcuts.ts. Nothing is
// changed on the board while something is dragged or a track follows the mouse: the view shows `draft` and `plan`, and the
// change is made when the button is released or clicked.
import { putPcb, type Clip } from '../clipboard';
import { pinPositions, syncEnds, type Circuit, type PartInst, type Pt } from '../circuit';
import { tr } from '../i18n';
import { PART } from '../parts';
import { area, collides, nearestFree } from '../place';
import type { Settings } from '../settings';
import { placeInside, type Mend } from '../mend';
import { autoroute, layAgain } from './autoroute';
import { copperOf, covers, type Item } from './copper';
import { cornersOf, cutRing, edgeOf } from './edge';
import { offBoard } from './footprints';
import { dist, inside, toSeg } from './geom';
import { textLines } from './strokes';
import { groundOf, guard, stitch, type Stitch } from './emc';
import { goalOf, groupOf, lengthsOf, tune, type Goal } from './length';
import { pairDims, pairEnd, pairOf, pairPlan, type PairPlan, type PairState } from './pair';
import { airwires, declare, foreign, newNet, syncNets } from './ratsnest';
import type { Violation } from './drc';
import { gridOptions, viaGrid, zoneVias, type GridOptions, type GridPlace } from './viagrid';
import { apply, dragTrack, dragVia, finish, follow, itemAt, joins, loops, merge, relay, route, snapAt, splitAt, tiesOf, viaPlan, type From, type Plan, type Tie, type ViaSize } from './router';
import { ALL, BIT, classOf, layersOf, mm, nextId, roomAt, snap, spanMask, toMm, trackOn, type Cut, type Layer, type Net, type Pcb, type TextLayer } from './types';

export type ToolName = 'select' | 'route' | 'pair' | 'tune' | 'via' | 'zone' | 'text' | 'shape' | 'cable' | 'connect' | 'measure';
export const TOOLS: { id: ToolName; name: string; key: string; hint: string }[] = [
  { id: 'select', name: 'Select', key: 'S', hint: 'Select and move parts, tracks and vias; drag a box with Shift to select several' },
  { id: 'route', name: 'Track', key: 'X', hint: 'Draw a track: click a pad, click the bends, click the pad where it ends. V changes the layer with a via, / turns the bend, W changes the width, Ctrl+click finishes the connection' },
  { id: 'pair', name: 'Differential pair', key: 'D', hint: 'Draw both tracks of a pair at once: click a pad of a net named like D+ and D−, the bends, and a pad where the pair ends. V changes the layer' },
  { id: 'tune', name: 'Track length', key: 'U', hint: 'Make a track longer with meanders, until it is as long as its pair or the longest net of its class' },
  { id: 'via', name: 'Via', key: 'I', hint: 'Put a via: it joins the copper of all layers' },
  { id: 'zone', name: 'Copper area', key: 'Z', hint: 'Fill an area with copper: click its corners, then the first one again' },
  { id: 'text', name: 'Text', key: 'T', hint: 'Write on the board: in its white print or in copper' },
  { id: 'shape', name: 'Shape of the board', key: 'O', hint: 'Holes, slots, cut-outs and the outline of the board' },
  { id: 'cable', name: 'Wire', key: 'B', hint: 'A wire soldered from pad to pad, or a lead of an instrument' },
  { id: 'connect', name: 'Connection', key: 'N', hint: 'Say which pins belong together: a thin line shows what is still to be laid' },
  { id: 'measure', name: 'Measure', key: 'M', hint: 'Measure a distance' },
];
/** Ways to put parts in line. */
export const ALIGN = [['left', 'Left edges'], ['x', 'Middles, across'], ['right', 'Right edges'], ['top', 'Top edges'], ['y', 'Middles, down'], ['bottom', 'Bottom edges'], ['row', 'Same gaps, across'], ['column', 'Same gaps, down']] as const;
/** What a track being drawn does about copper in its way. */
export const ROUTE_MODES = [['push', 'Push others aside'], ['around', 'Walk around'], ['mark', 'Mark what is in the way']] as const;
/** Distances and sizes for grids of vias (mm). */
export const STEPS = [0.6, 0.8, 1, 1.27, 1.5, 2, 2.54, 3, 4, 5, 7.5, 10];
export const VIAS = [[0.45, 0.2], [0.5, 0.3], [0.6, 0.3], [0.8, 0.4], [1, 0.5], [1.2, 0.6], [1.6, 0.8]] as const;
/** What the shape tool makes. */
export const SHAPES = [['hole', 'Round hole'], ['slot', 'Slot'], ['rect', 'Rectangular cut-out'], ['cut', 'Cut-out with any corners'], ['outline', 'Outline of the board']] as const;
export type ShapeKind = (typeof SHAPES)[number][0];
export const TOOL_KEYS: Record<string, ToolName> = Object.fromEntries(TOOLS.map((t) => [t.key.toLowerCase(), t.id]));
/** Track widths W goes through (mm). */
export const WIDTHS = [0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.8, 1, 1.5, 2, 3];
export const GRIDS = [2.54, 1.27, 0.635, 0.508, 0.254];

export type Host = {
  /** The circuit of the board, to change, and a plain copy of it. */
  circuit(): Circuit;
  plain(): Circuit;
  settings(): Settings;
  snapshot(json?: string): void;
  select(id: string | null): void;
  selected(): string | null;
  tell(text: string, error?: boolean): void;
  /** Puts another circuit in place of the board's (parts, wires, copper). */
  replace(c: Circuit): void;
  /** Brings a place of the board into view. */
  look(p: Pt): void;
  /** Opens the window of something. */
  edit(id: string, at?: Pt): void;
};

type Routing = {
  from: From; start: Pt; first: boolean;
  /** The board before each click, for Backspace. */
  back: { pcb: Pcb; from: From }[];
  added: Set<string>;
  /** The declared net it belongs to. */
  net?: string;
  /** Its width is that of the class: it changes with the layer and in rooms. */
  byClass?: boolean;
};
type Drag =
  | { kind: 'parts'; ids: Set<string>; base: Circuit; ties: Tie[]; at: Pt; lead: PartInst; blocked: boolean; last: Pt }
  | { kind: 'track'; id: string; plan: Plan | null }
  | { kind: 'via'; id: string; plan: Plan | null }
  /** `id`: the area (`z:`), cut-out (`c:`) or `board`; `add`: a new corner after `k`. */
  | { kind: 'corner'; id: string; k: number; add: boolean }
  | { kind: 'thing'; id: string; at: Pt }
  | { kind: 'side'; side: 'e' | 's' | 'se'; w: number; h: number; at: Pt }
  | { kind: 'group'; base: Circuit; ids: Set<string>; ties: Tie[]; at: Pt };

const round = (x: number, g: number) => snap(Math.round(x / g) * g);

export class BoardTool {
  tool = $state<ToolName>('select');
  layer = $state<Layer>('F');
  /** Chosen width (mm); null: that of the net's class. */
  width = $state<number | null>(null);
  hidden = $state<Partial<Record<Layer, boolean>>>({});
  /** How parts are drawn: as they look, see-through, or only their outlines. */
  parts = $state<'solid' | 'faded' | 'outline'>('solid');
  /** A net (its piece of copper) that stays lit: picked in the panel of nets. */
  lit = $state<string | null>(null);
  /** The board seen from below. */
  flipped = $state(false);
  /** The window about interference is open: its places are marked, also with the overlay off. */
  emcOpen = $state(false);
  diagonal = $state(true);
  routing = $state.raw<Routing | null>(null);
  plan = $state.raw<Plan | null>(null);
  /** The circuit as it would be with what is being dragged. */
  draft = $state.raw<Circuit | null>(null);
  drag = $state.raw<Drag | null>(null);
  /** The shape tool: what it makes, the diameter of a hole or width of a slot, the radius of a cut-out's corners (mm). */
  shape = $state<ShapeKind>('hole');
  holeSize = $state(3.2);
  cutRadius = $state(1);
  /** What the text tool writes with. */
  textSize = $state(1.5);
  textLayer = $state<TextLayer>('FS');
  /** Corners of a copper area or an opening being drawn. */
  corners = $state.raw<Pt[]>([]);
  /** First pin of a connection or a wire; first point of a measurement. */
  from = $state.raw<{ ref?: string; p: Pt; terminal?: boolean } | null>(null);
  measured = $state.raw<[Pt, Pt] | null>(null);
  mouse = $state.raw<{ p: Pt; item?: Item }>({ p: { x: 0, y: 0 } });
  /** Several things selected (part ids, `t:` and `z:` ids). */
  group = $state.raw<string[]>([]);
  /** What the selection box takes. */
  only = $state({ parts: true, copper: true, areas: false, prints: true });
  /** The next drag on the board draws a line round what is selected. */
  lasso = $state(false);
  /** A copy hangs on the mouse until the next click (it is on the board already, `drag` moves it). */
  carrying = $state(false);
  /** One step of undo for many changes. */
  private quiet = false;
  private keepUndo() { if (!this.quiet) this.host.snapshot(); }
  private together(f: () => void) { this.host.snapshot(); this.quiet = true; try { f(); } finally { this.quiet = false; } }
  /** The same change for several parts. */
  changeAll(ids: string[], change: Partial<PartInst>) { if (ids.length) this.together(() => { for (const id of ids) this.change(id, change, true); }); }
  flipAll(ids: string[]) { if (ids.length) this.together(() => { for (const id of ids) this.flip(id); }); }
  /** Puts a copy on the board, its middle at `at`; it is selected, and with `carry` it follows the mouse. */
  paste(clip: Clip, at: Pt, carry = true) {
    const c = structuredClone(this.host.plain()), ids = putPcb(c, clip, at, this.grid);
    if (!ids.length) return;
    this.cancel(), (this.tool = 'select');
    this.host.snapshot();
    const live = this.host.circuit();
    (live.parts = c.parts), (live.pcb = c.pcb);
    this.host.select(null);
    this.group = ids;
    if (carry) { this.mouseAt = at; this.grab(ids[0], at); this.carrying = true; }
  }
  /** The click that puts the carried copy down. */
  land() {
    if (!this.carrying) return false;
    this.quiet = true;
    try { this.drop(); } finally { (this.quiet = false), (this.carrying = false); }
    return true;
  }
  /** A copper area waiting for a click on a pad of its net. */
  picking = $state<string | null>(null);
  /** A differential pair being drawn, and what it was before each click. */
  pairing = $state.raw<{ now: PairState; back: PairState[] } | null>(null);
  /** The length tool: how long (mm, or like the pair or class), how high the meanders are and how far apart (mm). */
  goal = $state<Goal>('auto');
  amp = $state(2);
  step2 = $state(0);
  auto = $state.raw<{ done: number; total: number; left: number } | null>(null);
  private stopAuto = false;

  constructor(private host: Host) {}

  get pcb(): Pcb { return this.host.plain().pcb!; }
  /** The board without its copper areas: they fill themselves again round whatever is drawn. */
  private bare = $derived.by((): Circuit => { const c = this.host.plain(); return { ...c, pcb: { ...c.pcb!, zones: [] } }; });
  get grid() { return mm(this.host.settings().grid); }
  private viaFor(net?: Net) { const k = classOf(this.pcb, net); return { d: snap(mm(k.via)), h: snap(mm(k.drill)) }; }
  /** The kind of via in hand (`Pcb.viaTypes`); empty: through, sized by the class of the net. */
  viaType = $state('');
  get viaKind() { return this.pcb.viaTypes?.find((t) => t.id === this.viaType); }
  /** A via for the track being drawn, or for what is under the mouse. */
  private get via(): ViaSize { return this.typed ?? this.viaFor(this.routing ? this.pcb.nets.find((n) => n.id === this.routing!.net) : this.netOfNode(this.mouse.item && copperOf(this.bare).node.get(this.mouse.item.ref))); }
  private get typed(): ViaSize | undefined { const t = this.viaKind; return t && { d: snap(mm(t.d)), h: snap(mm(t.h)), ...(t.from && t.to && { from: t.from, to: t.to }) }; }
  /** Layers there are, and those that are seen. */
  get layers() { return layersOf(this.pcb); }
  shown = (l: Layer) => !this.hidden[l] && (this.host.settings().otherLayers !== 'hide' || l === this.active);
  /** The active layer: always one the board has. */
  get active(): Layer { const l = layersOf(this.pcb); return l.includes(this.layer) ? this.layer : l[0]; }
  private get mask() { return this.layers.filter(this.shown).reduce((m, l) => m | BIT[l], 0); }
  net = (ref: string | undefined): Net | undefined => (ref ? this.pcb.nets.find((n) => n.pins.includes(ref)) : undefined);
  private netOfNode(node?: string) {
    const id = node && [...(copperOf(this.bare).nets.get(node) ?? [])][0];
    return id ? this.pcb.nets.find((n) => n.id === id) : undefined;
  }
  /** Width of a new track (pitches). */
  widthFor(net?: Net, layer = this.active, p = this.mouse.p) {
    return mm(this.width ?? roomAt({ rooms: this.pcb.rooms?.filter((r) => r.track !== undefined) }, p, layer)?.track ?? trackOn(classOf(this.pcb, net), layer));
  }

  /** One track drawn without taking the tool: a click on a pad of a selected part began it, and Select comes back after it. */
  once = $state(false);
  startAt(p: Pt) {
    const at = snapAt(this.bare, p, this.mask, this.grid);
    if (at.item?.kind !== 'pad') return;
    this.pick('route');
    this.once = true;
    this.mouse = at;
    this.startRoute();
  }
  pick(tool: ToolName) {
    this.cancel();
    this.tool = tool;
    this.host.select(null);
    this.group = [];
  }
  /** The finished board in 3D hides the copper under its mask and inside: a chosen layer is shown there by its color. */
  private colored() {
    const s = this.host.settings();
    if (s.view === '3d') s.look3d = 'layers';
  }

  setLayer(l: Layer) {
    if (!this.layers.includes(l)) return;
    if (this.routing && l !== this.active) return void this.changeLayer(l);
    if (this.pairing && l !== this.active) return this.pairLayer(l);
    this.layer = l;
    if (this.hidden[l]) this.hidden[l] = false;
    this.colored();
    this.replan();
  }
  /** Looks at the board from the other side; the copper there becomes the active layer. */
  turnOver() {
    this.flipped = !this.flipped;
    if (!this.routing) this.layer = this.flipped ? 'B' : 'F';
  }
  /** The next layer down (1) or up (−1). While a track is drawn: through a via. */
  step(by: number) {
    const l = this.layers, i = l.indexOf(this.active);
    this.setLayer(l[(i + by + l.length) % l.length]);
  }
  /** Wider or thinner tracks. */
  nextWidth(by: number) {
    const now = toMm(this.routing?.from.w ?? this.widthFor()), list = [...new Set([...WIDTHS, this.pcb.rules.track, this.pcb.rules.power])].filter((w) => w >= this.pcb.rules.min - 1e-6).sort((a, b) => a - b);
    const next = by > 0 ? (list.find((w) => w > now + 1e-3) ?? list[0]) : ([...list].reverse().find((w) => w < now - 1e-3) ?? list.at(-1)!);
    this.width = next;
    if (this.routing) this.routing = { ...this.routing, from: { ...this.routing.from, w: mm(next) } };
    this.replan();
  }

  /** Esc or a right click: the track ends where it was last clicked; the next one puts the tool away. False when there was
   *  nothing to stop. */
  cancel(): boolean {
    if (this.auto) return (this.stopAuto = true);
    if (this.drag) return (this.carrying = false), (this.drag = this.draft = null), true;
    if (this.picking) return (this.picking = null), true;
    if (this.routing) return this.endRoute(), true;
    if (this.pairing) return (this.pairing = this.plan = null), true;
    if (this.corners.length) return (this.corners = []), this.gridding && (this.plan = null), true;
    if (this.from) return (this.from = null), true;
    if (this.measured) return (this.measured = null), true;
    if (this.group.length) return (this.group = []), true;
    if (this.tool !== 'select') return (this.tool = 'select'), true;
    return false;
  }

  // ---- the mouse ----

  /** The mouse moved to `p`. */
  move(p: Pt, o: { join?: boolean } = {}) {
    this.moveTo(p, o);
    if (!this.exact || this.mouse.item) return;
    // Typed in: not on the grid, but just there.
    this.mouse = { p };
    if (this.routing) this.replan(o.join);
    else if (this.tool === 'via' && this.viaMode === 'one') this.plan = viaPlan(this.bare, p, undefined, this.via);
  }
  private moveTo(p: Pt, o: { join?: boolean }) {
    if (this.drag) return this.dragTo(p);
    if (this.tool === 'route') {
      this.mouse = snapAt(this.bare, p, this.routing ? BIT[this.active] : this.mask, this.grid);
      this.replan(o.join);
    } else if (this.tool === 'pair') this.planPair(p);
    else if (this.tool === 'tune') this.planTune(p);
    else if (this.gridding) {
      this.mouse = { p: { x: round(p.x, this.grid), y: round(p.y, this.grid) } };
      const [a] = this.corners;
      this.plan = a && Math.abs(a.x - this.mouse.p.x) > 0.05 && Math.abs(a.y - this.mouse.p.y) > 0.05 ? this.planGrid({ box: [a, this.mouse.p], net: this.gridNet || undefined }).plan : null;
    } else if (this.tool === 'via') {
      this.mouse = snapAt(this.bare, p, this.mask, this.grid);
      const cu = copperOf(this.bare), at = this.mouse.item, node = at && cu.node.get(at.ref);
      this.plan = at?.kind === 'pad' ? { ...viaPlan(this.bare, this.mouse.p, node, this.via), ok: false } : viaPlan(this.bare, this.mouse.p, node, this.via);
    } else if (this.tool === 'zone' || this.tool === 'text' || this.tool === 'shape') this.mouse = { p: { x: round(p.x, this.grid), y: round(p.y, this.grid) } };
    else if (this.tool === 'measure') this.mouse = snapAt(this.bare, p, this.mask, this.grid / 2);
    else this.mouse = { p, item: itemAt(copperOf(this.bare), p, this.mask, 0.1) };
  }

  /** A click with the drawing tools at the last place of the mouse. `finish`: Ctrl held (lay the rest by itself),
   *  `end`: a double click. */
  click(o: { finish?: boolean; end?: boolean; join?: boolean } = {}) {
    this.last = this.mouse.p;
    if (this.picking) return this.pickNet();
    if (this.tool === 'route') {
      if (!this.routing) { if (!o.end) this.startRoute(); if (o.finish) this.finishRoute(); return; }
      if (o.finish) return this.finishRoute(this.mouse.item);
      this.lay(o.end, o.join);
    } else if (this.tool === 'pair') this.pairClick(o.end);
    else if (this.tool === 'tune') this.putTune();
    else if (this.gridding) o.end || this.gridClick();
    else if (this.tool === 'via') this.putVia();
    else if (this.tool === 'zone') this.corner(o.end);
    else if (this.tool === 'text') this.putText();
    else if (this.tool === 'shape') this.shapeClick(o.end);
    else if (this.tool === 'connect') this.connect();
    else if (this.tool === 'measure') {
      if (!this.from) (this.from = { p: this.mouse.p }), (this.measured = null);
      else (this.measured = [this.from.p, this.mouse.p]), (this.from = null);
    }
  }

  // ---- drawing a track ----

  startRoute(at = this.mouse) {
    const { item } = at, cu = copperOf(this.bare);
    if (item && !(item.mask & BIT[this.active])) this.layer = this.layers.find((l) => item.mask & BIT[l] && this.shown(l)) ?? this.active;
    const node = item && cu.node.get(item.ref), net = this.netOfNode(node);
    this.routing = { from: { p: at.p, layer: this.active, w: item?.kind === 'track' && this.width === null ? 2 * item.r : this.widthFor(net), node }, start: at.p, first: true, back: [], added: new Set(), net: net?.id, byClass: item?.kind !== 'track' };
    this.plan = null;
    this.host.select(null);
  }
  private replan(join?: boolean) {
    const r = this.routing;
    if (!r) { if (this.tool === 'route') this.plan = null; return; }
    this.plan = route(this.bare, { ...r.from, layer: this.active }, this.mouse.p, this.mouse.item, { mode: this.host.settings().routeMode, diagonal: this.diagonal, via: this.via, join });
  }
  turn() {
    this.diagonal = !this.diagonal;
    this.replan();
  }
  /** Puts a plan on the board. Returns the ids of what is new. */
  private put(plan: Plan, first = false): string[] {
    if (first) this.keepUndo();
    const pcb = structuredClone(this.pcb), ids = apply(pcb, plan);
    this.host.circuit().pcb = pcb;
    return ids;
  }
  /** Where the track goes on after a click. */
  private go(r: Routing, ids: string[], p: Pt) {
    const cu = copperOf(this.bare), node = ids.length ? cu.node.get(ids.at(-1)!) : r.from.node;
    this.routing = { ...r, first: r.first && !ids.length, added: new Set([...r.added, ...ids]), from: { ...r.from, p, layer: this.active, node, ...(this.width === null && r.byClass && { w: this.widthFor(this.pcb.nets.find((n) => n.id === r.net), this.active, p) }) } };
  }
  private lay(end = false, join = false) {
    const r = this.routing!, plan = this.plan, target = this.mouse.item, mode = this.host.settings().routeMode;
    if (!plan) return;
    const cu = copperOf(this.bare), to = target && cu.node.get(target.ref);
    if (to && r.from.node && !join && mode !== 'mark' && foreign(cu, r.from.node, to)) return this.host.tell(tr('That pad belongs to another net. Hold Shift to join them all the same.'), true);
    if (!plan.ok && mode !== 'mark') return this.host.tell(this.why(plan), true);
    if (!plan.add.length) { if (end) this.endRoute(); return; }
    r.back.push({ pcb: this.pcb, from: { ...r.from, layer: this.active } });
    const ids = this.put(plan, r.first);
    this.go(r, ids, plan.end);
    if (target || end) this.endRoute();
    else this.plan = null;
  }
  /** What is in the way, in words. */
  private why(plan: Plan) {
    const x = plan.hits[0];
    if (!x) return tr('Too near the edge of the board.');
    return x.kind === 'pad' ? tr`Too near pad ${x.ref}.` : x.kind === 'via' ? tr('Too near a via.') : tr('No room beside another track.');
  }
  /** A via where the mouse is, and on from there on another layer. */
  changeLayer(to?: Layer) {
    const r = this.routing!, l = this.layers;
    // The other end of the via in hand; one that does not reach the layer gives way to a via through the whole board.
    const kind = this.typed, ends = kind?.from && kind.to ? [kind.from, kind.to] : [l[0], l.at(-1)!], span = spanMask(kind ?? {});
    const next = to ?? (!(span & BIT[this.active]) ? (this.active === l[0] ? l.at(-1)! : l[0]) : this.active === ends[0] ? ends[1] : ends[0]);
    const via = kind && span & BIT[this.active] && span & BIT[next] ? kind : this.viaFor(this.pcb.nets.find((n) => n.id === r.net));
    if (l.length < 2) return this.host.tell(tr('This board has copper on one side only.'), true);
    // On a pad or a via there is no need for another one.
    const here = itemAt(copperOf(this.bare), this.plan?.end ?? r.from.p, BIT[this.active]);
    const through = here && here.mask & BIT[next] && (!r.from.node || copperOf(this.bare).node.get(here.ref) === r.from.node);
    const plan = this.plan ?? { ...viaPlan(this.bare, r.from.p, r.from.node, via), vias: [], ok: true, hits: [] };
    if (!plan.ok) return this.host.tell(this.why(plan), true);
    const own = r.from.node, v = through ? null : viaPlan(this.bare, plan.end, own, via);
    if (v && !v.ok) return this.host.tell(tr('No room for a via here.'), true);
    r.back.push({ pcb: this.pcb, from: { ...r.from, layer: this.active } });
    const ids = this.put({ ...plan, vias: v?.vias ?? [] }, r.first);
    this.layer = next;
    this.colored();
    if (this.hidden[next]) this.hidden[next] = false;
    this.go(r, ids, plan.end);
    this.plan = null;
  }
  /** Takes the last click back. */
  undoLeg() {
    const r = this.routing, last = r?.back.pop();
    if (!r) return;
    if (!last) { this.routing = this.plan = null; return; }
    this.host.circuit().pcb = structuredClone(last.pcb);
    this.layer = last.from.layer;
    this.routing = { ...r, from: last.from };
    this.replan();
  }
  /** Lays the rest of the connection by itself. */
  finishRoute(target?: Item) {
    const r = this.routing;
    if (!r) return;
    const own = target && r.from.node && copperOf(this.bare).node.get(target.ref) === r.from.node;
    const plan = finish(this.bare, { ...r.from, layer: this.active }, own ? undefined : target, { via: this.viaFor(this.pcb.nets.find((n) => n.id === r.net)), vias: [this.viaFor(this.pcb.nets.find((n) => n.id === r.net)), ...(this.typed ? [this.typed] : [])] });
    if (!plan) return this.host.tell(target || r.net ? tr('No way found to finish this track.') : tr('Click the pad where this track should end, holding Ctrl.'), true);
    r.back.push({ pcb: this.pcb, from: r.from });
    this.go(r, this.put(plan, r.first), plan.end);
    this.endRoute();
  }
  private endRoute() {
    const r = this.routing;
    this.routing = this.plan = null;
    if (this.once) (this.once = false), (this.tool = 'select');
    if (!r?.added.size) return;
    const pcb = structuredClone(this.pcb), last = r.from.p;
    for (const p of [r.start, last]) splitAt(pcb, p, ALL);
    const c = { ...this.bare, pcb: { ...pcb, zones: [] } };
    if (this.host.settings().removeLoops) {
      const gone = new Set(loops(c, r.added));
      pcb.tracks = pcb.tracks.filter((t) => !gone.has(t.id));
      pcb.vias = pcb.vias.filter((v) => !gone.has(v.id));
    }
    merge(pcb);
    this.host.circuit().pcb = pcb;
  }

  // ---- differential pairs ----

  private planPair(p: Pt) {
    this.mouse = snapAt(this.bare, p, this.pairing ? this.mask : BIT[this.active] | this.mask, this.grid);
    const s = this.pairing?.now;
    if (!s) return void (this.plan = null);
    const end = pairEnd(this.bare, this.mouse.item, s.pair), target = end && !end.refs.some((r) => s.start.refs.includes(r)) ? end : null;
    this.plan = pairPlan(this.bare, s, this.mouse.p, target, s.legs.length && !(target && !(target.mask & BIT[s.layer])) ? [s.layer] : [s.layer, ...this.layers.filter((l) => l !== s.layer)]);
  }
  private pairClick(end = false) {
    const s = this.pairing?.now, item = this.mouse.item, plan = this.plan as PairPlan | null;
    if (!s) {
      const net = this.netOfNode(item && copperOf(this.bare).node.get(item.ref)), pair = pairOf(this.pcb, net?.id), start = pair && pairEnd(this.bare, item, pair);
      if (!net) return this.host.tell(tr('Click a pad of a net that belongs to a pair.'), true);
      if (!start) return this.host.tell(tr`Net ${net.name} has no partner: name both nets alike, with + and − or P and N at the end (as D+ and D−).`, true);
      if (!(start.mask & BIT[this.active])) this.layer = this.layers.find((l) => start.mask & BIT[l]) ?? this.active;
      this.pairing = { now: { pair: pair!, start, legs: [], layer: this.active }, back: [] };
      return;
    }
    if (!plan) return this.host.tell(tr('No room for the pair on this way.'), true);
    if (!plan.ok) return this.host.tell(this.why(plan), true);
    if (plan.done || end) return this.putPair(plan);
    this.pairing = { now: { ...s, legs: plan.legs, side: plan.side }, back: [...this.pairing!.back, s] };
    this.plan = null;
  }
  private putPair(plan: Plan) {
    this.put(plan, true);
    this.pairing = this.plan = null;
    this.keep(this.pcb);
  }
  /** On from where the mouse is on another layer, through a via for each track. */
  private pairLayer(to?: Layer) {
    const s = this.pairing!.now, plan = this.plan as PairPlan | null, l = this.layers, next = to ?? (s.layer === l[0] ? l.at(-1)! : l[0]);
    if (l.length < 2) return this.host.tell(tr('This board has copper on one side only.'), true);
    // Right after a click: from where it was.
    const here = plan ?? ((s.legs.at(-1)?.pts.length ?? 0) > 1 ? { ok: true, done: false, side: s.side, legs: s.legs, end: s.legs.at(-1)!.pts.at(-1)! } : null);
    if (!here || here.done || !here.ok) return this.host.tell(tr('No room for a via here.'), true);
    this.pairing = { now: { ...s, side: here.side, layer: next, legs: [...here.legs, { layer: next, pts: [here.end] }] }, back: [...this.pairing!.back, s] };
    this.layer = next;
    this.colored();
    this.plan = null;
  }
  get pairSize() { return pairDims(this.pcb, this.pairing?.now.pair); }
  setPair(d: { w?: number; gap?: number }) {
    this.keepUndo();
    const b = this.host.circuit().pcb!, own = this.pairing && classOf(this.pcb, this.pairing.now.pair.p), k = own?.pair && b.classes?.find((q) => q.id === own.id);
    if (k) k.pair = { ...k.pair!, ...d };
    else b.pair = { ...this.pairSize, ...d };
  }

  // ---- track lengths ----

  /** The net under the mouse, how long it is and how long it should be (mm). */
  measuredNet = $derived.by(() => {
    if (this.tool !== 'tune') return null;
    const net = this.netOfNode(this.mouse.item && copperOf(this.bare).node.get(this.mouse.item.ref));
    if (!net) return null;
    const goal = goalOf(this.bare, net.id, this.goal), now = lengthsOf(this.bare).find((n) => n.id === net.id)!;
    return { name: net.name, now: goal?.now ?? now.mm, goal };
  });
  /** While a track or a pair is drawn: how long its net is with it, and how long it should be (mm) by its group or pair;
   *  `most`: the longest its class allows. */
  gauge = $derived.by(() => {
    const id = this.routing?.net ?? this.pairing?.now.pair.p.id, net = this.pcb.nets.find((n) => n.id === id);
    if (!net) return null;
    const b = this.bare, k = classOf(this.pcb, net), group = groupOf(this.pcb, net.id), paired = !!pairOf(this.pcb, net.id);
    if (!group && !paired && k.most === undefined) return null;
    const laid = lengthsOf(b).find((n) => n.id === net.id)?.mm ?? 0, more = toMm((this.plan?.add ?? []).reduce((n, l) => n + dist(l.a, l.b), 0)) / (this.pairing ? 2 : 1);
    const goal = group || (paired && !this.pairing) ? goalOf(b, net.id, 'auto') : null;
    return { name: net.name, now: laid + more, goal: goal?.mm || undefined, from: goal?.from ?? '', tol: group?.tol ?? k.skew ?? 0, most: k.most };
  });
  private planTune(p: Pt) {
    this.mouse = { p, item: itemAt(copperOf(this.bare), p, this.mask, 0.1) };
    const n = this.measuredNet, item = this.mouse.item;
    this.plan = n?.goal && item?.kind === 'track' ? tune(this.bare, item.ref, p, mm(n.goal.mm - n.now), { amp: mm(this.amp), step: mm(this.step2) }) : null;
  }
  private putTune() {
    const n = this.measuredNet, item = this.mouse.item;
    if (item?.kind !== 'track') return this.host.tell(tr('Click a straight piece of track.'), true);
    if (!n) return this.host.tell(tr('This track belongs to no net yet.'), true);
    if (!n.goal) return this.host.tell(tr('There is no other net of its class to be as long as: enter a length.'), true);
    if (n.goal.mm - n.now < 0.005) return this.host.tell(n.goal.mm - n.now > -0.005 ? tr`${n.name} has that length already.` : tr`${n.name} is ${(n.now - n.goal.mm).toFixed(2)} mm longer than that: make the other one longer.`);
    const plan = this.plan as (Plan & { got: number }) | null;
    if (!plan) return this.host.tell(tr('No room for meanders on this piece of track.'), true);
    this.put(plan, true);
    this.plan = null;
    const left = n.goal.mm - n.now - toMm(plan.got);
    this.host.tell(left > 0.02 ? tr`${left.toFixed(2)} mm are still missing: click another piece of ${n.name}.` : tr`${n.name} is now ${(n.now + toMm(plan.got)).toFixed(2)} mm long.`, left > 0.02);
  }

  // ---- against interference ----

  /** Distance of ground vias in a row (mm). */
  stitchStep = $state(5);
  stitch(along: Stitch['along']) {
    const gnd = groundOf(this.pcb), plan = gnd && stitch(this.host.plain(), gnd, { along, step: this.stitchStep });
    if (!plan?.vias.length) return this.host.tell(tr('No room for ground vias: they need ground copper on two layers there.'), true);
    this.put(plan, true);
    this.host.tell(tr`${plan.vias.length} ground vias put on the board.`);
  }
  guard(track: string) {
    const gnd = groundOf(this.pcb), plan = gnd && guard(this.host.plain(), track, gnd, this.stitchStep);
    if (!plan?.add.length) return this.host.tell(tr('No room for guard tracks, or no ground copper to join them to.'), true);
    this.put(plan, true);
    this.host.tell(tr`Guard tracks of ${gnd!.name} with ${plan.vias.length} vias put beside it.`);
  }
  show(p: Pt) { this.host.look(p); }
  /** Goes to a finding of the design rule check and selects what it is about. */
  inspect(v: Violation) {
    this.show(v.at);
    const c = this.host.plain(), b = c.pcb!, ref = v.refs[0], part = c.parts.find((p) => p.id === ref.split('.')[0]);
    const id = [...b.tracks, ...b.vias].some((x) => x.id === ref) ? `t:${ref}` : b.texts?.some((x) => x.id === ref) ? `s:${ref}` : part?.id;
    this.host.select(id ?? null);
  }

  // ---- grids of vias ----

  /** The via tool puts one via, or a grid of them over a rectangle. */
  viaMode = $state<'one' | 'grid'>('one');
  gridStep = $state({ x: 2, y: 2, stagger: false });
  /** Size of the grid's vias (mm; null: as in the class of the net), and their net (empty: that of the copper there). */
  gridVia = $state<{ d: number; h: number } | null>(null);
  gridNet = $state('');
  private get gridding() { return this.tool === 'via' && this.viaMode === 'grid'; }
  /** The grid over what is under the mouse, and why there is none. */
  gridWhy = '';
  private planGrid(at: GridPlace, own?: Partial<GridOptions>) {
    const c = this.host.plain(), { plan, why, net } = viaGrid(c, at, { ...gridOptions(c, at, this.gridStep), ...('part' in at ? {} : this.typed && { d: toMm(this.typed.d), h: toMm(this.typed.h), from: this.typed.from, to: this.typed.to }), ...this.gridVia, ...own });
    this.gridWhy = why ?? '';
    return { plan, net };
  }
  private gridClick() {
    const [a] = this.corners, p = this.mouse.p;
    if (!a) { if (this.layers.length < 2) return this.host.tell(tr('This board has copper on one side only.'), true); return void (this.corners = [p]); }
    if (dist(a, p) < 1e-3) return;
    if (this.putGrid({ box: [a, p], net: this.gridNet || undefined })) this.corners = [], this.plan = null;
  }
  /** Lays a grid of vias; false when there is no room. */
  putGrid(at: GridPlace, own?: Partial<GridOptions>): boolean {
    const { plan, net } = this.planGrid(at, own);
    if (!plan.ok) return this.host.tell(this.gridWhy || tr('No room for vias here.'), true), false;
    this.put(plan, true);
    this.host.tell(net ? tr`Grid of ${plan.vias.length} vias of net ${net.name}.` : tr`Grid of ${plan.vias.length} vias.`);
    return true;
  }
  /** Takes the vias of a copper area off again: those that no track needs. */
  dropGrid(zone: string) {
    const gone = zoneVias(this.host.plain(), zone);
    if (gone.length) this.remove(gone.map((v) => `t:${v.id}`));
    this.host.tell(tr`${gone.length} vias taken off.`);
  }

  putVia() {
    if (this.layers.length < 2) return this.host.tell(tr('This board has copper on one side only.'), true);
    const plan = this.plan;
    if (!plan) return;
    if (this.mouse.item?.kind === 'pad') return this.host.tell(tr('A pad with a hole joins all layers already.'), true);
    if (!plan.ok) return this.host.tell(plan.hits.length ? this.why(plan) : tr('Too near the edge of the board.'), true);
    const at = this.mouse.p, cu = copperOf(this.host.plain());
    // In a copper area with nothing else there: the via belongs to the area.
    const area = !this.mouse.item && cu.areas.find((a) => covers(a.fill, at)), net = area && [...(cu.nets.get(area.node) ?? [])][0];
    this.put(net ? { ...plan, vias: plan.vias.map((v) => ({ ...v, net })) } : plan, true);
    const pcb = structuredClone(this.pcb);
    splitAt(pcb, at, ALL);
    this.host.circuit().pcb = pcb;
  }

  // ---- connections and copper areas ----

  private connect() {
    const item = this.mouse.item;
    if (item?.kind !== 'pad') { this.from = null; return; }
    if (!this.from) return void (this.from = { ref: item.ref, p: item.c });
    if (this.from.ref !== item.ref) {
      const c = structuredClone(this.host.plain());
      if (declare(c, this.from.ref!, item.ref)) { this.keepUndo(); this.host.circuit().pcb!.nets = c.pcb!.nets; this.host.circuit().pcb!.zones = c.pcb!.zones; }
    }
    this.from = null;
  }
  /** The declared net of a pin; one is made from its piece of copper when it has none. */
  netFor(c: Circuit, ref: string): Net {
    const cu = copperOf({ ...c, pcb: { ...c.pcb!, zones: [] } });
    return c.pcb!.nets.find((n) => n.pins.includes(ref)) ?? newNet(c, (cu.members.get(cu.node.get(ref)!) ?? []).filter((x) => x.kind === 'pad' && !cu.want.has(x.ref)).map((x) => x.ref).filter((r, i, l) => l.indexOf(r) === i));
  }
  private corner(end = false) {
    const p = this.mouse.p, first = this.corners[0];
    if (this.corners.length > 2 && (end || dist(first, p) < this.grid * 0.75)) return this.closeZone();
    if (!end && !(this.corners.length && dist(this.corners.at(-1)!, p) < 1e-3)) this.corners = [...this.corners, p];
  }
  closeZone() {
    if (this.corners.length < 3) return;
    const pts = this.corners;
    this.corners = [];
    if (this.tool === 'zone' && this.zoneMode === 'room') return this.addRoom(pts);
    if (this.tool === 'shape') return this.shape === 'outline' ? this.setOutline(pts) : this.addCut(pts, mm(this.cutRadius));
    this.addZone(pts);
  }
  /** The copper area tool draws an area of copper, or a room: a place with rules of its own. */
  zoneMode = $state<'copper' | 'room'>('copper');
  addRoom(pts: Pt[]) {
    this.keepUndo();
    const b = this.host.circuit().pcb!, id = nextId(b.rooms ?? [], 'r'), clear = +Math.max(0.1, this.pcb.rules.clear * 0.75).toFixed(3);
    b.rooms = [...(b.rooms ?? []), { id, name: tr`Area ${id.slice(1)}`, pts, clear }];
    this.tool = 'select';
    this.host.select(`r:${id}`);
    this.host.edit(`r:${id}`);
  }
  /** A room round the selected parts, half a millimetre wider than they are. */
  roomRound(ids: string[]) {
    const boxes = this.host.plain().parts.filter((p) => ids.includes(p.id) && !offBoard(p.type)).map(area), e = mm(0.5);
    if (!boxes.length) return;
    const [x0, y0, x1, y1] = [Math.min(...boxes.map((r) => r.x0)) - e, Math.min(...boxes.map((r) => r.y0)) - e, Math.max(...boxes.map((r) => r.x1)) + e, Math.max(...boxes.map((r) => r.y1)) + e].map(snap);
    this.addRoom([{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]);
  }
  /** Where coordinates are counted from, and the last place clicked or typed. */
  get origin(): Pt { return this.pcb.origin ?? { x: 0, y: 0 }; }
  setOrigin(p?: Pt) {
    this.keepUndo();
    if (p && (p.x || p.y)) this.host.circuit().pcb!.origin = { x: snap(p.x), y: snap(p.y) };
    else delete this.host.circuit().pcb!.origin;
  }
  last = $state.raw<Pt>({ x: 0, y: 0 });
  /** A place typed in (pitches from the corner of the board): the tool in hand clicks there; a selected thing goes there. */
  goTo(p: Pt) {
    this.last = p;
    if (this.tool !== 'select') {
      this.exact = p;
      try { this.move(p); this.click(); } finally { this.exact = null; }
      this.host.look(p);
      return;
    }
    const id = this.group[0] ?? this.host.selected(), part = this.host.plain().parts.find((q) => q.id === id && !offBoard(q.type));
    if (part && this.group.length < 2) this.place(part.id, { x: snap(p.x), y: snap(p.y) });
    else this.host.look(p);
  }
  private exact: Pt | null = null;
  /** Set by the key that opens the field for a typed place. */
  typePlace = $state(false);
  tellPlace() { this.host.tell(tr('Type two numbers, such as 12.7 20, or @ 5 0 from the last place.'), true); }
  tellLast() { this.host.tell(tr('One layer has to stay.'), true); }
  tellWidth() { this.host.tell(tr('No width gives that impedance on every layer of this board.'), true); }
  openWindow(id: string, at?: Pt) { this.host.edit(id, at); }

  // ---- texts, openings, the outline ----

  private putText() {
    const layer = (['FS', 'BS', ...this.layers] as TextLayer[]).includes(this.textLayer) ? this.textLayer : 'FS', id = nextId(this.pcb.texts ?? [], 's');
    this.keepUndo();
    const b = this.host.circuit().pcb!;
    b.texts = [...(b.texts ?? []), { id, ...this.mouse.p, text: tr('Text'), size: this.textSize, w: Math.max(0.15, +(this.textSize * 0.14).toFixed(2)), rot: 0, layer }];
    this.tool = 'select';
    this.host.select(`s:${id}`);
    this.host.edit(`s:${id}`);
  }
  private shapeClick(end = false) {
    const p = this.mouse.p, r = snap(mm(this.holeSize / 2)), first = this.corners[0];
    if (this.shape === 'cut' || this.shape === 'outline') return this.corner(end);
    if (end) return;
    if (this.shape === 'hole') return this.addCut([p], r);
    if (!first) return void (this.corners = [p]);
    if (dist(first, p) < 1e-3) return;
    this.corners = [];
    if (this.shape === 'slot') return this.addCut([first, p], r);
    if (Math.abs(first.x - p.x) > 1e-3 && Math.abs(first.y - p.y) > 1e-3) this.addCut([first, { x: p.x, y: first.y }, p, { x: first.x, y: p.y }], mm(this.cutRadius));
  }
  addCut(pts: Pt[], r: number) {
    this.keepUndo();
    const b = this.host.circuit().pcb!, id = nextId(b.cuts ?? [], 'c');
    b.cuts = [...(b.cuts ?? []), { id, pts, r: snap(r) }];
  }
  /** Mounting holes for M3 screws in the corners of the board. */
  addCornerHoles() {
    const { w, h } = this.pcb, e = snap(mm(4)), r = snap(mm(1.6)), rim = edgeOf(this.pcb);
    const at = [{ x: e, y: e }, { x: w - e, y: e }, { x: e, y: h - e }, { x: w - e, y: h - e }].map((p) => ({ x: snap(p.x), y: snap(p.y) }));
    const free = at.filter((p) => rim.room({ pts: [p], r }) > mm(0.8));
    if (!free.length) return this.host.tell(tr('There is no room there.'), true);
    this.keepUndo();
    const b = this.host.circuit().pcb!, cuts: Cut[] = [...(b.cuts ?? [])];
    for (const p of free) cuts.push({ id: nextId(cuts, 'c'), pts: [p], r });
    b.cuts = cuts;
  }
  /** A new outline: the board becomes the box round it. */
  setOutline(pts: Pt[]) {
    const x0 = Math.min(...pts.map((p) => p.x)), y0 = Math.min(...pts.map((p) => p.y));
    this.keepUndo();
    const c = moveBoard(structuredClone(this.host.plain()), -x0, -y0), b = c.pcb!;
    b.shape = pts.map((p) => ({ x: snap(p.x - x0), y: snap(p.y - y0) }));
    fitShape(b);
    delete b.round;
    this.host.replace(c);
    this.tool = 'select';
    this.host.select('board');
  }

  /** A copper area over the whole board, or with these corners. */
  addZone(pts?: Pt[]) {
    const b = this.pcb, id = nextId(b.zones, 'z');
    // Ground is what copper areas are mostly for; else the net with the most pins.
    const net = b.nets.find((n) => /^(gnd|masse|masa|0 ?v)/i.test(n.name)) ?? [...b.nets].sort((p, q) => q.pins.length - p.pins.length)[0];
    this.keepUndo();
    const z = { id, layer: this.active, pts: pts ?? [{ x: 0, y: 0 }, { x: b.w, y: 0 }, { x: b.w, y: b.h }, { x: 0, y: b.h }], net: net?.id ?? '' };
    this.host.circuit().pcb!.zones.push(z);
    this.tool = 'select';
    this.host.select(`z:${id}`);
    if (!net) (this.picking = id), this.host.tell(tr('Click a pad of the net this copper area belongs to.'));
    else this.host.edit(`z:${id}`);
  }
  private pickNet() {
    const item = this.mouse.item, zone = this.picking;
    this.picking = null;
    if (item?.kind !== 'pad') return;
    this.keepUndo();
    const c = structuredClone(this.host.plain()), net = this.netFor(c, item.ref), z = c.pcb!.zones.find((q) => q.id === zone);
    if (z) z.net = net.id;
    this.host.circuit().pcb = c.pcb;
  }

  // ---- selecting and dragging ----

  /** The track, via or copper area under the mouse (`t:` or `z:` id), on the visible layers. */
  under(p: Pt): string | undefined {
    const cu = copperOf(this.host.plain()), act = BIT[this.active];
    const at = (mask: number) => { let best: Item | undefined; for (const x of cu.index.near({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }, 0.08)) if (x.kind !== 'pad' && x.mask & mask && (x.kind === 'via' ? dist(p, x.c) <= x.r + 0.05 : toSeg(p, x.pts[0], x.pts[1]).d <= x.r + 0.08) && (!best || (x.kind === 'via' && best.kind !== 'via'))) best = x; return best; };
    const x = at(act) ?? at(this.mask);
    if (x) return `t:${x.ref}`;
    for (const t of [...(this.pcb.texts ?? [])].reverse()) if (this.sees(t.layer) && textLines(t).some((l) => l.some((a, k) => toSeg(p, a, l[Math.min(l.length - 1, k + 1)]).d < Math.max(0.2, mm(t.w))))) return `s:${t.id}`;
    for (const k of [...(this.pcb.cuts ?? [])].reverse()) if (inside(p, cutRing(k))) return `c:${k.id}`;
    const near = (pts: Pt[]) => pts.some((a, k) => toSeg(p, a, pts[(k + 1) % pts.length]).d < 0.25);
    for (const r of [...(this.pcb.rooms ?? [])].reverse()) if (near(r.pts)) return `r:${r.id}`;
    // An area only near its outline or where it is filled.
    for (const z of [...this.pcb.zones].reverse()) if (this.shown(z.layer) && near(z.pts)) return `z:${z.id}`;
    const f = cu.areas.find((a) => a.layer & this.mask && inside(p, a.fill.outer) && !a.fill.holes.some((h) => inside(p, h)));
    return f && `z:${f.id}`;
  }

  /** A text is on a side that is looked at, or in copper that is shown. */
  sees = (l: TextLayer) => (l.length > 1 ? (l === 'BS') === this.flipped : this.shown(l as Layer));

  grab(id: string, p: Pt) {
    const base = this.host.plain();
    if (this.group.includes(id)) {
      const ids = new Set(this.group), parts = new Set(base.parts.filter((q) => ids.has(q.id)).map((q) => q.id));
      this.drag = { kind: 'group', base, ids, ties: this.tiesFor(base, parts, ids), at: p };
      return;
    }
    this.group = [];
    const part = base.parts.find((q) => q.id === id);
    if (part) this.drag = { kind: 'parts', ids: new Set([id]), base, ties: this.tiesFor(base, new Set([id])), at: p, lead: part, blocked: false, last: { x: part.x, y: part.y } };
    else if (/^[sc]:/.test(id)) this.drag = { kind: 'thing', id, at: p };
    else if (id.startsWith('t:')) this.drag = id[2] === 'v' ? { kind: 'via', id: id.slice(2), plan: null } : { kind: 'track', id: id.slice(2), plan: null };
  }
  private tiesFor(c: Circuit, parts: ReadonlySet<string>, moved?: ReadonlySet<string>) {
    if (!this.host.settings().dragTracks || !parts.size) return [];
    return tiesOf(c, parts).filter((t) => !moved?.has(`t:${t.id}`));
  }
  grabCorner(id: string, k: number, add = false) { this.drag = { kind: 'corner', id, k, add }; }
  /** Takes a corner away; three are left at least. */
  dropCorner(id: string, k: number) {
    const pts = cornersAt(this.pcb, id);
    if (!pts || pts.length < 4) return;
    this.keepUndo();
    this.host.circuit().pcb = withCorners(this.pcb, id, pts.filter((_, i) => i !== k));
  }
  grabSide(side: 'e' | 's' | 'se', p: Pt) { this.drag = { kind: 'side', side, w: this.pcb.w, h: this.pcb.h, at: p }; }

  /** The circuit with parts changed, their tracks and cables following. */
  private moved(base: Circuit, parts: PartInst[], ties: Tie[], careful: boolean) {
    const now: Circuit = { ...base, parts, wires: structuredClone(base.wires) };
    if (ties.length) { const f = follow(base, now, ties, careful); now.pcb = { ...base.pcb!, tracks: f.tracks, vias: f.vias }; if (f.lost) this.host.tell(tr('A track found no way to the pad where it is now and was taken off.'), true); }
    syncEnds(now);
    return now;
  }
  private dragTo(p: Pt) {
    const d = this.drag!, g = this.grid;
    if (d.kind === 'parts') {
      const step = offBoard(d.lead.type) ? 1 : g;
      let [x, y] = [round(d.lead.x + p.x - d.at.x, step), round(d.lead.y + p.y - d.at.y, step)];
      const lead = { ...d.lead, x, y };
      if (offBoard(d.lead.type)) ({ x, y } = this.dock(d.base, lead));
      if (x === d.last.x && y === d.last.y && this.draft) return;
      if (x === d.lead.x && y === d.lead.y && !this.draft) return;
      const parts = d.base.parts.map((q) => (q.id === d.lead.id ? { ...q, x, y } : q));
      this.drag = { ...d, last: { x, y }, blocked: collides(d.base, { ...d.lead, x, y }) };
      this.draft = this.moved(d.base, parts, d.ties, false);
    } else if (d.kind === 'group') {
      const [dx, dy] = [round(p.x - d.at.x, g), round(p.y - d.at.y, g)];
      if (!dx && !dy && !this.draft) return;
      this.draft = this.shiftGroup(d.base, d.ids, d.ties, dx, dy, false);
    } else if (d.kind === 'track' || d.kind === 'via') {
      const c = this.bare, mode = this.host.settings().routeMode;
      const plan = d.kind === 'via' ? dragVia(c, d.id, { x: round(p.x, g), y: round(p.y, g) }) : dragTrack(c, d.id, this.nearGrid(d.id, p), mode);
      if (!plan) return;
      const pcb = { ...this.pcb, tracks: [...this.pcb.tracks], vias: [...this.pcb.vias] };
      apply(pcb, plan);
      this.drag = { ...d, plan };
      this.draft = { ...this.host.plain(), pcb };
    } else if (d.kind === 'corner') {
      const at = { x: round(p.x, g), y: round(p.y, g) };
      const old = cornersAt(this.pcb, d.id) ?? [], pts = d.add ? [...old.slice(0, d.k + 1), at, ...old.slice(d.k + 1)] : old.map((q, k) => (k === d.k ? at : q));
      if (d.id === 'board' && (at.x < 0 || at.y < 0 || at.x > 200 || at.y > 200)) return;
      this.draft = { ...this.host.plain(), pcb: withCorners(this.pcb, d.id, pts) };
    } else if (d.kind === 'thing') {
      const [dx, dy] = [round(p.x - d.at.x, g), round(p.y - d.at.y, g)];
      if (dx || dy || this.draft) this.draft = this.shiftGroup(this.host.plain(), new Set([d.id]), [], dx, dy, false);
    } else {
      const lim = (x: number) => Math.min(200, Math.max(4, round(x, g)));
      this.draft = { ...this.host.plain(), pcb: resized(this.pcb, d.side === 's' ? d.w : lim(d.w + p.x - d.at.x), d.side === 'e' ? d.h : lim(d.h + p.y - d.at.y)) };
    }
  }
  /** The mouse moved so that a dragged track lands on the grid. */
  private nearGrid(id: string, p: Pt): Pt {
    const t = this.pcb.tracks.find((q) => q.id === id)!, g = this.grid;
    if (Math.abs(t.a.y - t.b.y) < 1e-3) return { x: p.x, y: round(p.y, g) };
    if (Math.abs(t.a.x - t.b.x) < 1e-3) return { x: round(p.x, g), y: p.y };
    // At 45°: x + y or x − y on the grid.
    const s = Math.sign((t.b.x - t.a.x) * (t.b.y - t.a.y)), k = p.y - s * p.x;
    return { x: p.x, y: p.y + round(k, g) - k };
  }
  /** Instruments dock behind the board and next to each other (within a pitch and a half). */
  private dock(c: Circuit, inst: PartInst): Pt {
    const a = area(inst), all = c.parts.filter((o) => o.id !== inst.id && offBoard(o.type)).map(area), near = (v: number, l: number[]) => l.map((t) => t - v).filter((d) => Math.abs(d) <= 1.5).sort((p, q) => Math.abs(p) - Math.abs(q))[0] ?? 0;
    const dy = near(a.y1, [-3, ...all.map((o) => o.y1)]) || near(a.y1, all.map((o) => o.y0)), dx = near(a.x0, all.map((o) => o.x1)) || near(a.x1, all.map((o) => o.x0)) || near(a.x0, all.map((o) => o.x0));
    const at = { x: Math.round(inst.x + dx), y: Math.round(inst.y + dy) };
    return collides(c, { ...inst, ...at }) && !collides(c, inst) ? { x: inst.x, y: inst.y } : at;
  }
  private shiftGroup(base: Circuit, ids: ReadonlySet<string>, ties: Tie[], dx: number, dy: number, careful: boolean): Circuit {
    const mv = (p: Pt) => ({ x: snap(p.x + dx), y: snap(p.y + dy) }), b = base.pcb!;
    const parts = base.parts.map((q) => (ids.has(q.id) ? { ...q, ...mv(q) } : q));
    const pcb: Pcb = {
      ...b,
      tracks: b.tracks.map((t) => (ids.has(`t:${t.id}`) ? { ...t, a: mv(t.a), b: mv(t.b) } : t)),
      vias: b.vias.map((v) => (ids.has(`t:${v.id}`) ? { ...v, ...mv(v) } : v)),
      zones: b.zones.map((z) => (ids.has(`z:${z.id}`) ? { ...z, pts: z.pts.map(mv) } : z)),
      ...(b.texts && { texts: b.texts.map((t) => (ids.has(`s:${t.id}`) ? { ...t, ...mv(t) } : t)) }),
      ...(b.cuts && { cuts: b.cuts.map((k) => (ids.has(`c:${k.id}`) ? { ...k, pts: k.pts.map(mv) } : k)) }),
    };
    return this.moved({ ...base, pcb }, parts, ties, careful);
  }
  /** The button is released: what was dragged stays there, if it can. */
  drop() {
    const d = this.drag, draft = this.draft;
    this.drag = this.draft = null;
    if (!d || !draft) return false;
    const c = this.host.circuit();
    if (d.kind === 'parts') {
      let at: Pt | undefined = d.last;
      if (d.blocked) at = nearestFree(d.base, { ...d.lead, ...d.last }, 2, offBoard(d.lead.type) ? 1 : this.grid);
      if (!at) return this.host.tell(tr('There is no room there.'), true), true;
      const now = this.moved(d.base, d.base.parts.map((q) => (q.id === d.lead.id ? { ...q, x: at.x, y: at.y } : q)), d.ties, true);
      this.keepUndo();
      const inst = c.parts.find((q) => q.id === d.lead.id)!;
      (inst.x = at.x), (inst.y = at.y);
      if (d.ties.length) this.keep(now.pcb!);
    } else if (d.kind === 'group') {
      const p = this.mouseAt, now = this.shiftGroup(d.base, d.ids, d.ties, round(p.x - d.at.x, this.grid), round(p.y - d.at.y, this.grid), true);
      this.keepUndo();
      for (const inst of c.parts) { const q = now.parts.find((x) => x.id === inst.id)!; (inst.x = q.x), (inst.y = q.y); }
      this.keep(now.pcb!);
    } else if (d.kind === 'track' || d.kind === 'via') {
      if (!d.plan) return false;
      if (!d.plan.ok && this.host.settings().routeMode !== 'mark') return this.host.tell(this.why(d.plan), true), true;
      const ids = this.put(d.plan, true);
      const pcb = structuredClone(this.pcb);
      merge(pcb);
      this.keep(pcb);
      const kept = ids.find((id) => (d.kind === 'via' ? pcb.vias : pcb.tracks).some((x) => x.id === id));
      this.host.select(kept ? `t:${kept}` : null);
    } else {
      this.keepUndo();
      this.host.circuit().pcb = structuredClone(draft.pcb!);
    }
    return true;
  }
  /** Last raw mouse position while dragging a group. */
  mouseAt = $state.raw<Pt>({ x: 0, y: 0 });
  private keep(pcb: Pcb) {
    const b = structuredClone(pcb);
    merge(b);
    this.host.circuit().pcb = b;
  }

  /** Puts the selected parts in line with each other by their outlines, or spreads them evenly between the outer two. */
  align(how: 'left' | 'right' | 'top' | 'bottom' | 'x' | 'y' | 'row' | 'column') {
    const base = this.host.plain(), sel = base.parts.filter((p) => this.group.includes(p.id) && !offBoard(p.type)).map((p) => ({ p, a: area(p) }));
    const row = how === 'row', spread = row || how === 'column';
    if (sel.length < (spread ? 3 : 2)) return this.host.tell(spread ? tr('Select three parts or more: with Shift and a drag, or Shift+click.') : tr('Select two parts or more: with Shift and a drag, or Shift+click.'), true);
    const min = (k: 'x0' | 'y0') => Math.min(...sel.map((s) => s.a[k])), max = (k: 'x1' | 'y1') => Math.max(...sel.map((s) => s.a[k]));
    const mid = (s: (typeof sel)[number], across: boolean) => (across ? (s.a.x0 + s.a.x1) / 2 : (s.a.y0 + s.a.y1) / 2);
    const to = new Map<string, Pt>();
    if (spread) {
      sel.sort((s, t) => mid(s, row) - mid(t, row));
      // The same gap between all the outlines; when they do not fit, the same distance between their middles.
      const size = (s: (typeof sel)[number]) => (row ? s.a.x1 - s.a.x0 : s.a.y1 - s.a.y0), n = sel.length - 1;
      const first = sel[0], last = sel[n], gap = ((row ? last.a.x1 - first.a.x0 : last.a.y1 - first.a.y0) - sel.reduce((l, s) => l + size(s), 0)) / n;
      let at = row ? first.a.x0 : first.a.y0;
      sel.forEach((s, k) => {
        const d = gap > 0 ? at - (row ? s.a.x0 : s.a.y0) : mid(first, row) + ((mid(last, row) - mid(first, row)) * k) / n - mid(s, row);
        at += size(s) + gap;
        to.set(s.p.id, { x: row ? d : 0, y: row ? 0 : d });
      });
    } else for (const s of sel) to.set(s.p.id, {
      x: how === 'left' ? min('x0') - s.a.x0 : how === 'right' ? max('x1') - s.a.x1 : how === 'x' ? (min('x0') + max('x1')) / 2 - mid(s, true) : 0,
      y: how === 'top' ? min('y0') - s.a.y0 : how === 'bottom' ? max('y1') - s.a.y1 : how === 'y' ? (min('y0') + max('y1')) / 2 - mid(s, false) : 0,
    });
    const parts = base.parts.map((p) => { const d = to.get(p.id); return d ? { ...p, x: snap(p.x + d.x), y: snap(p.y + d.y) } : p; });
    const after = { ...base, parts };
    if (parts.some((p) => to.has(p.id) && collides(after, p))) return this.host.tell(tr('They would lie on each other: move them apart first.'), true);
    const now = this.moved(base, parts, this.tiesFor(base, new Set(to.keys())), true), c = this.host.circuit();
    this.keepUndo();
    for (const inst of c.parts) { const q = parts.find((x) => x.id === inst.id)!; (inst.x = q.x), (inst.y = q.y); }
    this.keep(now.pcb!);
  }
  /** Turns, mirrors to the other side or otherwise changes a part; its tracks follow. False when it would not fit. */
  change(id: string, change: Partial<PartInst>, force = false): boolean {
    const base = this.host.plain(), inst = base.parts.find((p) => p.id === id);
    if (!inst) return false;
    const next = $state.snapshot({ ...inst, ...change }) as PartInst;
    if ('fp' in change && change.fp !== inst.fp && !change.pads) delete next.pads; // other pads now
    if (!next.pads || !Object.keys(next.pads).length) delete next.pads;
    if (change.side === undefined && 'side' in change) delete next.side;
    if (!next.fp) delete next.fp;
    if (!force && collides(base, next)) return false;
    const ties = this.tiesFor(base, new Set([id])), parts = base.parts.map((p) => (p.id === id ? next : p));
    let now = this.moved(base, parts, ties, true);
    // Turned onto its own tracks: their ways are laid anew. What would still join pads that were apart is not done.
    if ('rot' in change && joins(base, now)) {
      const bare: Circuit = { ...base, parts, wires: structuredClone(base.wires) }, f = relay(base, bare, ties);
      now = { ...bare, pcb: { ...base.pcb!, tracks: f.tracks, vias: f.vias } };
      syncEnds(now);
      if (joins(base, now)) { if (!force) return false; }
      else if (f.lost) this.host.tell(tr('A track found no way to the pad where it is now and was taken off.'), true);
    }
    this.keepUndo();
    const c = this.host.circuit(), k = c.parts.findIndex((p) => p.id === id);
    c.parts[k] = structuredClone(next);
    this.keep(now.pcb!);
    if (next.type !== inst.type && c.pcb) {
      // Pins the new part does not have leave their nets.
      const has = new Set(PART[next.type].pins.map((p) => `${id}.${p.id}`));
      for (const n of c.pcb.nets) if (n.pins.some((p) => p.startsWith(`${id}.`) && !has.has(p))) n.pins = n.pins.filter((p) => !p.startsWith(`${id}.`) || has.has(p));
    }
    return true;
  }
  /** The same, told when there is no room. */
  place(id: string, to: Partial<PartInst>) { if (!this.change(id, to)) this.host.tell(tr('There is no room there.'), true); }
  flip(id: string) {
    const p = this.host.plain().parts.find((q) => q.id === id);
    if (!p || offBoard(p.type)) return;
    // Mirrored left to right about the middle of its pads, as KiCad does: the pads stay where they are, as far as they can.
    const next: PartInst = { ...p, side: p.side ? undefined : 'b', rot: (4 - p.rot) % 4 };
    const mid = (q: PartInst) => { const l = pinPositions(q); return { x: (Math.min(...l.map((a) => a.x)) + Math.max(...l.map((a) => a.x))) / 2, y: (Math.min(...l.map((a) => a.y)) + Math.max(...l.map((a) => a.y))) / 2 }; };
    const [a, b] = [mid(p), mid(next)];
    if (!this.change(id, { side: next.side, rot: next.rot, x: snap(p.x + a.x - b.x), y: snap(p.y + a.y - b.y) })) this.host.tell(tr('There is no room for it on the other side.'), true);
  }

  /** Moves what is selected by grid steps (the arrow keys). */
  nudge(dx: number, dy: number) {
    const id = this.group[0] ?? this.host.selected(), part = this.host.plain().parts.find((p) => p.id === id);
    if (!id || this.drag || /^[zr]:/.test(id) && !this.group.length) return;
    const g = part && offBoard(part.type) ? 1 : this.grid;
    // Tracks move from their middle, vias from where they are.
    const t = this.pcb.tracks.find((q) => `t:${q.id}` === id), v = this.pcb.vias.find((q) => `t:${q.id}` === id);
    const at = this.group.length ? { x: 0, y: 0 } : t ? { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 } : v ?? { x: 0, y: 0 };
    this.grab(id, at);
    this.mouseAt = { x: at.x + dx * g, y: at.y + dy * g };
    this.move(this.mouseAt);
    const d = this.drag as Drag | null;
    if (d?.kind === 'parts' && d.blocked) (this.drag = null), (this.draft = null), this.host.tell(tr('There is no room there.'), true);
    else this.drop();
  }

  /** The keys of the board; true when it took the key. */
  key(e: KeyboardEvent): boolean {
    const k = e.key.toLowerCase(), sel = this.group[0] ?? this.host.selected();
    if (k === 'pageup' || k === '-') this.step(-1);
    else if (k === 'pagedown' || k === '+') this.step(1);
    else if (this.routing && k === 'v') this.changeLayer();
    else if (this.pairing && k === 'v') this.pairLayer();
    else if (this.tool === 'route' && k === '/') this.turn();
    else if (this.routing && k === 'backspace') this.undoLeg();
    else if (this.pairing && k === 'backspace') {
      const { back } = this.pairing, now = back.at(-1);
      this.pairing = now ? { now, back: back.slice(0, -1) } : null;
      if (now) this.layer = now.layer;
      this.plan = null;
    }
    else if (this.routing && k === 'enter') this.finishRoute(this.mouse.item);
    else if (k === '=') this.typePlace = true;
    else if (k === 'w') this.nextWidth(e.shiftKey ? -1 : 1);
    else if (k === 'r' && e.shiftKey) { const s = this.host.settings(), all = ['push', 'around', 'mark'] as const; s.routeMode = all[(all.indexOf(s.routeMode) + 1) % 3]; this.replan(); }
    else if (k === 'f' && e.shiftKey) this.turnOver();
    else if (k === 'z' && e.shiftKey) this.parts = this.parts === 'outline' ? 'solid' : 'outline'; // as in Altium
    else if (k === 'f' && sel) this.flip(sel);
    else if (k === 'g') { const s = this.host.settings(), n = GRIDS.length; s.grid = GRIDS[(GRIDS.indexOf(s.grid) + (e.shiftKey ? n - 1 : 1)) % n]; }
    else if (!e.shiftKey && TOOL_KEYS[k]) this.pick(TOOL_KEYS[k]);
    else return false;
    e.preventDefault();
    return true;
  }
  /** Ctrl+H: the other layers as they are, dimmed, hidden. */
  nextLook() {
    const s = this.host.settings(), all = ['normal', 'dim', 'hide'] as const;
    s.otherLayers = all[(all.indexOf(s.otherLayers) + 1) % 3];
  }

  /** Everything whose middle is in a box. */
  box(a: Pt, b: Pt, ring?: Pt[]) {
    const [x0, x1, y0, y1] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)], c = this.host.plain();
    const has = (p: Pt) => (ring ? inside(p, ring) : p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1);
    const on = this.only;
    this.group = [
      ...c.parts.filter((p) => { if (!on.parts || offBoard(p.type)) return false; const r = area(p); return has({ x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 }); }).map((p) => p.id),
      ...c.pcb!.tracks.filter((t) => on.copper && this.shown(t.layer) && has(t.a) && has(t.b)).map((t) => `t:${t.id}`),
      ...(on.copper ? c.pcb!.vias.filter(has) : []).map((v) => `t:${v.id}`),
      ...(c.pcb!.texts ?? []).filter((t) => on.prints && has(t) && this.sees(t.layer)).map((t) => `s:${t.id}`),
      ...(c.pcb!.cuts ?? []).filter((k) => on.prints && k.pts.every(has)).map((k) => `c:${k.id}`),
      ...c.pcb!.zones.filter((z) => on.areas && this.shown(z.layer) && z.pts.every(has)).map((z) => `z:${z.id}`),
    ];
    this.host.select(null);
  }
  /** The whole net of a track gets selected (its tracks and vias). */
  selectAll() {
    this.box({ x: -1e3, y: -1e3 }, { x: 1e3, y: 1e3 });
  }
  selectNet(id: string) {
    const cu = copperOf(this.bare), node = cu.node.get(id);
    if (node) this.group = cu.members.get(node)!.filter((x) => x.kind !== 'pad').map((x) => `t:${x.ref}`);
  }

  /** Takes parts, tracks, vias, areas and cables off. */
  remove(ids: string[]) {
    if (!ids.length) return;
    this.keepUndo();
    const c = this.host.circuit(), gone = new Set(ids), b = structuredClone(this.pcb);
    const parts = c.parts.filter((p) => !gone.has(p.id));
    if (parts.length !== c.parts.length) c.parts = parts;
    if (c.wires.some((w) => gone.has(w.id))) c.wires = c.wires.filter((w) => !gone.has(w.id));
    b.tracks = b.tracks.filter((t) => !gone.has(`t:${t.id}`));
    b.vias = b.vias.filter((v) => !gone.has(`t:${v.id}`));
    b.zones = b.zones.filter((z) => !gone.has(`z:${z.id}`));
    if (b.rooms) b.rooms = b.rooms.filter((r) => !gone.has(`r:${r.id}`));
    if (!b.rooms?.length) delete b.rooms;
    if (b.texts) b.texts = b.texts.filter((t) => !gone.has(`s:${t.id}`));
    if (b.cuts) b.cuts = b.cuts.filter((k) => !gone.has(`c:${k.id}`));
    if (!b.texts?.length) delete b.texts;
    if (!b.cuts?.length) delete b.cuts;
    const now = { ...this.host.plain(), pcb: b }, pins = new Set(now.parts.flatMap((p) => PART[p.type].pins.map((q) => `${p.id}.${q.id}`)));
    syncNets(now, (r) => pins.has(r));
    merge(b);
    c.pcb = b;
    syncEnds(c);
    this.group = [];
  }
  /** The "Fix it" button of a finding on the board. */
  mend(m: Mend) {
    if (m.kind === 'route') return void this.autorun();
    if (m.kind === 'erase') return this.remove([m.id]);
    if (m.kind === 'inside' || m.kind === 'aside') {
      const c = this.host.plain(), now = c.parts.find((p) => p.id === m.part), to = now && (m.kind === 'inside' ? placeInside(c, now) : nearestFree(c, now, 15));
      if (!to || !this.change(m.part, { x: to.x, y: to.y })) this.host.tell(tr('There is no free place for it: make the board larger.'), true);
      return;
    }
    if (m.kind === 'again') {
      const next = layAgain(this.host.plain(), m.ids);
      if (!next) return this.host.tell(tr('No better way was found: make room for it, or lay it by hand.'), true);
      this.keepUndo();
      return void (this.host.circuit().pcb = next);
    }
    if (m.kind !== 'width' && m.kind !== 'via') return;
    this.keepUndo();
    const b = this.host.circuit().pcb!;
    if (m.kind === 'width') { const t = b.tracks.find((x) => x.id === m.track); if (t) t.w = mm(m.w); }
    else { const v = b.vias.find((x) => x.id === m.via); if (v) (v.d = mm(m.d)), (v.h = mm(m.h)); }
  }
  /** All tracks and vias, or those of some nets. */
  unroute() {
    const b = this.pcb;
    this.remove([...b.tracks, ...b.vias].map((x) => `t:${x.id}`));
  }

  // ---- the autorouter ----

  async autorun(nets?: ReadonlySet<string>) {
    if (this.auto) return;
    const c = structuredClone(this.host.plain()), total = airwires(c).filter((a) => !nets || nets.has(a.net.id)).length;
    if (!total) return this.host.tell(c.pcb!.nets.length ? tr('Everything is connected already.') : tr('There are no connections to lay yet: say which pins belong together with the Connection tool (N).'), !c.pcb!.nets.length);
    this.stopAuto = false;
    this.auto = { done: 0, total, left: total };
    const g = autoroute(c, { nets }), key = JSON.stringify([c.pcb, c.parts]);
    try {
      for (;;) {
        const t0 = performance.now();
        let s = g.next();
        while (!s.done && performance.now() - t0 < 25) s = g.next();
        if (s.done) {
          if (JSON.stringify([this.host.plain().pcb, this.host.plain().parts]) !== key) return this.host.tell(tr('The board was changed while tracks were being laid: nothing was put on it.'), true);
          this.keepUndo();
          this.host.circuit().pcb = s.value.pcb;
          return this.host.tell(s.value.left ? tr`${s.value.laid} of ${total} connections laid, ${s.value.left} found no way.` : tr`All ${total} connections laid.`, !!s.value.left);
        }
        this.auto = s.value;
        await new Promise((r) => setTimeout(r));
        if (this.stopAuto) return this.host.tell(tr('Stopped: the board is as it was.'));
      }
    } finally {
      this.auto = null;
    }
  }
}

/** The corners of an area (`z:`), a cut-out (`c:`) or the board. */
export const cornersAt = (b: Pcb, id: string): Pt[] | undefined => (id === 'board' ? cornersOf(b) : id[0] === 'z' ? b.zones.find((z) => z.id === id.slice(2))?.pts : id[0] === 'r' ? b.rooms?.find((z) => z.id === id.slice(2))?.pts : b.cuts?.find((k) => k.id === id.slice(2))?.pts);
function withCorners(b: Pcb, id: string, pts: Pt[]): Pcb {
  if (id === 'board') { const n = { ...b, shape: pts }; fitShape(n); return n; }
  if (id[0] === 'r') return { ...b, rooms: b.rooms?.map((z) => (z.id === id.slice(2) ? { ...z, pts } : z)) };
  if (id[0] === 'z') return { ...b, zones: b.zones.map((z) => (z.id === id.slice(2) ? { ...z, pts } : z)) };
  return { ...b, cuts: b.cuts?.map((k) => (k.id === id.slice(2) ? { ...k, pts } : k)) };
}
/** The box follows the outline; an outline that is the whole box again is a plain board. */
function fitShape(b: Pcb) {
  const s = b.shape!;
  b.w = Math.max(...s.map((p) => p.x));
  b.h = Math.max(...s.map((p) => p.y));
  if (s.length === 4 && s.every((p) => (p.x === 0 || p.x === b.w) && (p.y === 0 || p.y === b.h)) && new Set(s.map((p) => `${p.x},${p.y}`)).size === 4) delete b.shape;
}
/** Another size: an outline of its own is stretched with it. */
export function resized(b: Pcb, w: number, h: number): Pcb {
  return { ...b, w, h, ...(b.shape && { shape: b.shape.map((p) => ({ x: snap((p.x * w) / b.w), y: snap((p.y * h) / b.h) })) }) };
}
/** Everything that lies on the board moved (`c` is changed); what stands beside it stays. */
export function moveBoard(c: Circuit, dx: number, dy: number): Circuit {
  if (!dx && !dy) return c;
  const b = c.pcb!, mv = <T extends Pt>(p: T): T => ({ ...p, x: snap(p.x + dx), y: snap(p.y + dy) });
  c.parts = c.parts.map((p) => (offBoard(p.type) ? p : mv(p)));
  b.tracks = b.tracks.map((t) => ({ ...t, a: mv(t.a), b: mv(t.b) }));
  b.vias = b.vias.map(mv);
  b.zones = b.zones.map((z) => ({ ...z, pts: z.pts.map(mv) }));
  if (b.texts) b.texts = b.texts.map(mv);
  if (b.cuts) b.cuts = b.cuts.map((k) => ({ ...k, pts: k.pts.map(mv) }));
  if (b.rooms) b.rooms = b.rooms.map((r) => ({ ...r, pts: r.pts.map(mv) }));
  if (b.origin) b.origin = mv(b.origin);
  if (b.shape) b.shape = b.shape.map(mv);
  syncEnds(c);
  return c;
}

/** Pads and terminals a cable can start or end at, the nearest to a point. */
export function endAt(c: Circuit, p: Pt, reach = 0.7): { x: number; y: number; on: string; pad?: true } | null {
  let best: { d: number; e: { x: number; y: number; on: string; pad?: true } } | undefined;
  for (const inst of c.parts) for (const q of pinPositions(inst)) {
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < (best?.d ?? reach)) best = { d, e: { x: q.x, y: q.y, on: `${inst.id}.${q.id}`, ...(!q.terminal && { pad: true as const }) } };
  }
  return best?.e ?? null;
}
