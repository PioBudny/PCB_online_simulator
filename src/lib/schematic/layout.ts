// Places the symbols of a schematic by itself (Tidy up, and the ready examples) and edits its wires.
//
// Layout: sources stand in the first column (plus on top), every other part goes into a column by its distance from
// the sources in the circuit graph (through any net but ground), so signals flow left to right. Measuring
// instruments (voltmeter, oscilloscope) get the last column; probes and labels stand next to the net they mark.
// Each part is turned so that ground pins point down, pins toward the sources point left and the rest right, and is
// moved up or down so its first connected pin lines up with the pin it connects to (straight wires). Every ground
// pin gets its own ground symbol; other nets are wired as a shortest tree between their pins.
import type { Circuit } from '../circuit';
import { PART } from '../parts';
import { groups, schNets, type Nets } from './netlist';
import { powerSym, dirWorld, extent, schPins, symbolOf, toWorld, type Box } from './symbols';
import type { Place, Power, SchWire, Schematic } from './types';
import { captions, wireGroups } from './route';

const SOURCES = new Set(['battery_pack', 'bench_psu', 'signal_gen']);
const GAP = 4;

/** Sources, their plus and minus pins, the ground net (minus of the main source) and the supply net (its plus, if it
 *  is a DC source). */
export function roles(c: Circuit, nets: Nets, ground?: string) {
  const sources = new Map<string, { pos: string; neg: string; dc: boolean }>();
  for (const inst of c.parts) {
    const el = PART[inst.type]?.sim(inst.p).find((e) => SOURCES.has(e.kind));
    if (el) sources.set(inst.id, { pos: el.pins[0], neg: el.pins[1], dc: el.kind !== 'signal_gen' });
  }
  const main = [...sources].find(([, s]) => s.dc) ?? [...sources][0];
  return {
    sources,
    gnd: ground ?? (main && nets.get(`${main[0]}.${main[1].neg}`)),
    supply: main?.[1].dc ? nets.get(`${main[0]}.${main[1].pos}`) : undefined,
  };
}

/** Parts that only measure or mark a net: they are placed after the circuit they look at. */
const sink = (c: Circuit, id: string) => {
  const inst = c.parts.find((p) => p.id === id)!;
  return inst.type === 'scope' || (inst.type === 'multimeter' && inst.p.mode !== 'A');
};
const attached = (c: Circuit, id: string) => !id.startsWith('$S') && schPins(c.parts.find((p) => p.id === id)!.type).length === 1;

const ORIENT: Place[] = [0, 1, 2, 3].flatMap((rot) => [false, true].map((flip) => ({ x: 0, y: 0, rot, flip })));
const grow = (b: Box, m: number): Box => [b[0] - m, b[1] - m, b[2] + m, b[3] + m];
const hit = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** Where a ground symbol goes for a pin at `p` pointing `d`. */
function gndSpot(p: { x: number; y: number }, d: { x: number; y: number }) {
  if (d.y > 0) return { x: p.x, y: p.y + 1 };
  if (d.x) return { x: p.x + d.x, y: p.y + 1 };
  return { x: p.x + 2, y: p.y };
}

/** Space a part takes at `at`, with its ground symbols. */
function reserve(c: Circuit, id: string, at: Place, nets: Nets, gnd?: string): Box {
  const inst = c.parts.find((p) => p.id === id)!;
  const sym = symbolOf(inst.type);
  const b = extent(sym, at);
  for (const t of captions(c, [{ ref: id, sym, at }])) b.splice(0, 4, Math.min(b[0], t.box[0]), Math.min(b[1], t.box[1]), Math.max(b[2], t.box[2]), Math.max(b[3], t.box[3]));
  for (const [pin, [x, y, dx, dy]] of Object.entries(sym.pins)) {
    if (gnd === undefined || nets.get(`${id}.${pin}`) !== gnd) continue;
    const g = gndSpot(toWorld(at, x, y), dirWorld(at, dx, dy));
    b[0] = Math.min(b[0], g.x - 1);
    b[2] = Math.max(b[2], g.x + 1);
    b[3] = Math.max(b[3], g.y + 1.5);
  }
  return b;
}

/** Full automatic layout of a circuit with these connections. */
/** `ground`: the net that is ground, when no source on the sheet says it. */
export function layout(c: Circuit, nets: Nets = schNets(c, c.sch!), ground?: string): Schematic {
  const { sources, gnd, supply } = roles(c, nets, ground);
  const ids = c.parts.map((p) => p.id);
  const pinsOf = (id: string) => schPins(c.parts.find((p) => p.id === id)!.type).map((pin) => `${id}.${pin}`);
  const netParts = new Map<string, string[]>();
  for (const id of ids) for (const ref of pinsOf(id)) netParts.set(nets.get(ref)!, [...(netParts.get(nets.get(ref)!) ?? []), id]);

  // Columns: breadth-first from the sources through every net but ground.
  const layer = new Map<string, number>();
  const main = ids.filter((id) => !sink(c, id) && !attached(c, id));
  let queue = main.filter((id) => sources.has(id));
  queue.forEach((id) => layer.set(id, 0));
  for (;;) {
    while (queue.length) {
      const next: string[] = [];
      for (const id of queue)
        for (const ref of pinsOf(id)) {
          const net = nets.get(ref)!;
          if (net === gnd) continue;
          for (const o of netParts.get(net)!)
            if (main.includes(o) && !layer.has(o)) (layer.set(o, layer.get(id)! + 1), next.push(o));
        }
      queue = next;
    }
    const rest = main.find((id) => !layer.has(id));
    if (!rest) break;
    layer.set(rest, layer.size ? 1 : 0);
    queue = [rest];
  }
  const last = Math.max(0, ...layer.values()) + 1;
  for (const id of ids) if (sink(c, id)) layer.set(id, last);

  // Turn each part so its pins point where their nets are.
  const orient = new Map<string, Place>();
  for (const id of layer.keys()) {
    const inst = c.parts.find((p) => p.id === id)!;
    const sym = symbolOf(inst.type);
    const want = (pin: string) => {
      const net = nets.get(`${id}.${pin}`)!;
      if (net === gnd) return [0, 2];
      const src = sources.get(id);
      if (src) return pin === src.pos ? [0, -2] : [0, 0];
      const others = netParts.get(net)!.filter((o) => o !== id && layer.has(o));
      if (!others.length) return [0, 0];
      const early = Math.min(...others.map((o) => layer.get(o)!)) < layer.get(id)! || net === supply;
      return [early ? -1 : 1, net === supply ? -0.5 : 0];
    };
    let best = ORIENT[0];
    let score = -Infinity;
    for (const o of id.startsWith('$S') ? ORIENT.slice(0, 1) : ORIENT) { // the block of a sheet stands upright
      let s = -0.01 * o.rot - (o.flip ? 0.05 : 0);
      for (const [pin, [, , dx, dy]] of Object.entries(sym.pins)) {
        const d = dirWorld(o, dx, dy);
        const [wx, wy] = want(pin);
        s += d.x * wx + d.y * wy;
      }
      if (s > score + 1e-9) (score = s), (best = o);
    }
    orient.set(id, best);
  }

  // Place column by column; each part lines up with the earliest net it shares with what is already placed.
  const at: Record<string, Place> = {};
  const taken: Box[] = [];
  const placed = new Map<string, { x: number; y: number }[]>();
  const put = (id: string, p: Place) => {
    at[id] = p.flip ? p : { x: p.x, y: p.y, rot: p.rot };
    taken.push(grow(reserve(c, id, p, nets, gnd), 1));
    const sym = symbolOf(c.parts.find((q) => q.id === id)!.type);
    for (const [pin, [x, y]] of Object.entries(sym.pins)) {
      const net = nets.get(`${id}.${pin}`)!;
      placed.set(net, [...(placed.get(net) ?? []), toWorld(p, x, y)]);
    }
  };
  const free = (id: string, p: Place) => !taken.some((b) => hit(b, grow(reserve(c, id, p, nets, gnd), 1)));
  let x0 = 0;
  let bottom = 0;
  for (let L = 0; L <= last; L++) {
    const col = [...layer].filter(([, l]) => l === L).map(([id]) => id);
    if (!col.length) continue;
    const ext = (id: string) => reserve(c, id, orient.get(id)!, nets, gnd);
    const width = Math.max(...col.map((id) => ext(id)[2] - ext(id)[0]));
    const anchor = (id: string) => {
      const sym = symbolOf(c.parts.find((p) => p.id === id)!.type);
      let best: { y: number; key: number } | undefined;
      for (const [pin, [x, y]] of Object.entries(sym.pins)) {
        const net = nets.get(`${id}.${pin}`)!;
        const there = placed.get(net);
        if (net === gnd || !there) continue;
        const ly = toWorld(orient.get(id)!, x, y).y;
        const early = Math.min(...(netParts.get(net) ?? []).map((o) => layer.get(o) ?? last));
        const top = Math.min(...there.map((q) => q.y));
        const key = early * 1000 + top;
        if (!best || key < best.key) best = { y: top - ly, key };
      }
      return best;
    };
    const order = col.map((id) => ({ id, a: anchor(id) })).sort((p, q) => (p.a?.key ?? Infinity) - (q.a?.key ?? Infinity));
    for (const { id } of order) {
      const o = orient.get(id)!;
      const e = ext(id);
      const x = Math.round(x0 + (width - (e[2] - e[0])) / 2 - e[0]);
      const a = anchor(id);
      let y = a ? Math.round(a.y) : Math.round(bottom + 2 - e[1]);
      while (!free(id, { ...o, x, y })) y++;
      put(id, { ...o, x, y });
      bottom = Math.max(bottom, ...taken.map((b) => b[3]));
    }
    x0 += width + GAP;
  }

  // Probes and labels: just above the net they mark, body up.
  for (const id of ids.filter((id) => attached(c, id) && !sink(c, id))) {
    const ref = pinsOf(id)[0];
    const there = [...(placed.get(nets.get(ref)!) ?? [])].sort((a, b) => a.y - b.y || b.x - a.x)[0];
    const base = there ? { x: there.x + 1, y: there.y - 2 } : { x: Math.round(x0), y: 0 };
    spot: for (let k = 0; k < 40; k++)
      for (const dx of [0, 1, -1, 2, -2, 3]) {
        const p = { x: base.x + dx, y: base.y - k, rot: 3 };
        if (free(id, p)) {
          put(id, p);
          break spot;
        }
      }
    if (!at[id]) put(id, { x: Math.round(x0), y: Math.round(bottom + 3), rot: 3 });
  }
  return rewire(c, { at, power: [], wires: [] }, nets, ground);
}

/** Wires the nets between the placed symbols: a ground symbol at every ground pin, the shortest tree
 *  (by grid distance) between the pins of every other net. Keeps the placements, replaces wires and power symbols. */
export function rewire(c: Circuit, s: Schematic, nets: Nets, ground?: string): Schematic {
  const { gnd } = roles(c, nets, ground);
  const power: Power[] = [];
  const wires: SchWire[] = [];
  const pos = (ref: string) => {
    const [id, pin] = ref.split('.');
    const at = s.at[id];
    const [x, y, dx, dy] = symbolOf(c.parts.find((p) => p.id === id)!.type).pins[pin];
    return { p: toWorld(at, x, y), d: dirWorld(at, dx, dy) };
  };
  for (const net of groups(nets)) {
    const pins = net.filter((ref) => s.at[ref.split('.')[0]]);
    if (gnd !== undefined && nets.get(net[0]) === gnd) {
      for (const ref of pins) {
        const { p, d } = pos(ref);
        const id = `$${power.length + 1}`;
        power.push({ id, kind: 'gnd', name: 'GND', ...gndSpot(p, d), rot: 0 });
        wires.push([ref, `${id}.p`]);
      }
      continue;
    }
    // Prim's algorithm on grid distance.
    const done = pins.slice(0, 1);
    const left = pins.slice(1);
    while (left.length) {
      let best = [0, 0, Infinity];
      left.forEach((r, i) => {
        const a = pos(r).p;
        done.forEach((q, j) => {
          const b = pos(q).p;
          const d = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
          if (d < best[2]) best = [i, j, d];
        });
      });
      const [r] = left.splice(best[0], 1);
      wires.push([done[best[1]], r]);
      done.push(r);
    }
  }
  return { at: s.at, power, wires };
}

/** A free spot for a new symbol: the nearest one to `near`, or below what is drawn, from the left. */
export function freeSpot(c: Circuit, s: Schematic, type: string, near?: { x: number; y: number }): Place {
  const boxes = [
    ...Object.entries(s.at).flatMap(([id, at]) => {
      const inst = c.parts.find((p) => p.id === id);
      if (!inst) return [];
      const sym = symbolOf(inst.type);
      return [extent(sym, at), ...captions(c, [{ ref: id, sym, at }]).map((t) => t.box)].map((b) => grow(b, 0.5));
    }),
    ...s.power.map((p) => grow(extent(powerSym(p), p), 0.5)),
  ];
  const sym = symbolOf(type);
  // Room for the new symbol and its caption (above it, or right of a tall symbol).
  const room = (at: Place): Box => {
    const [x0, y0, x1, y1] = extent(sym, at);
    return [x0 - 1, y0 - 1.6, x1 + (y1 - y0 > x1 - x0 ? 4 : 1), y1 + 1];
  };
  const ok = (at: Place) => !boxes.some((b) => hit(b, room(at)));
  if (near) {
    const [x, y] = [Math.round(near.x), Math.round(near.y)];
    for (let r = 0; r < 60; r++)
      for (let dy = -r; dy <= r; dy++)
        for (const dx of [r - Math.abs(dy), Math.abs(dy) - r]) if (ok({ x: x + dx, y: y + dy, rot: 0 })) return { x: x + dx, y: y + dy, rot: 0 };
  }
  const x0 = boxes.length ? Math.floor(Math.min(...boxes.map((b) => b[0]))) + 1 : 0;
  const y0 = boxes.length ? Math.ceil(Math.max(...boxes.map((b) => b[3]))) + 2 : 0;
  for (let y = y0; ; y += 2) for (let x = x0; x < x0 + 40; x += 2) if (ok({ x, y, rot: 0 })) return { x, y, rot: 0 };
}

/** The circuit's schematic with a place for every part, and without what belonged to parts that are gone. */
export function syncSchematic(c: Circuit, on = ''): Schematic {
  const s = c.sch!, ids = new Set(c.parts.map((p) => p.id));
  const pins = new Set([...c.parts.flatMap((p) => schPins(p.type).map((pin) => `${p.id}.${pin}`)), ...s.power.map((p) => `${p.id}.p`)]), block = (r: string) => r.startsWith('$S') && !!s.sheets?.some((t) => t.id === r.split('.')[0]);
  const next: Schematic = { ...(s.sheets && { sheets: s.sheets }), ...(s.on && { on: Object.fromEntries(Object.entries(s.on).filter(([r]) => r.startsWith('$') || ids.has(r))) }), at: Object.fromEntries(Object.entries(s.at).filter(([id]) => ids.has(id))), power: s.power, wires: s.wires.filter((w) => w.every((r) => pins.has(r) || block(r))) };
  const bends = (s.bends ?? []).filter((b) => b.pts.length && next.wires.some(([p, q]) => (p === b.wire[0] && q === b.wire[1]) || (p === b.wire[1] && q === b.wire[0])));
  if (bends.length) next.bends = bends;
  // A mark goes when the pin is wired.
  const nc = (s.nc ?? []).filter((r) => pins.has(r) && !next.wires.some((w) => w.includes(r)));
  if (nc.length) next.nc = nc;
  // A new part goes on the sheet that is shown (`on`).
  for (const inst of c.parts) if (!next.at[inst.id]) {
    next.at[inst.id] = freeSpot(c, on ? { ...next, at: Object.fromEntries(Object.entries(next.at).filter(([r]) => next.on?.[r] === on)), power: next.power.filter((p) => next.on?.[p.id] === on) } : next, inst.type);
    if (on) (next.on ??= {})[inst.id] = on;
  }
  return next;
}

// Editing the schematic's connections. Each function changes the schematic in place.

type Pt = { x: number; y: number };

/** The grid point of a drawn wire (a polyline of horizontal and vertical lines) nearest to `p`: where a new wire
 *  that starts or ends on that wire joins it. */
export function nearestOnWire(pts: Pt[], p: Pt): Pt {
  let best = pts[0];
  let d = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b] = [pts[i], pts[i + 1]];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
    const q = { x: Math.round(a.x + t * dx), y: Math.round(a.y + t * dy) };
    const dq = Math.hypot(q.x - p.x, q.y - p.y);
    if (dq < d) (d = dq), (best = q);
  }
  return best ?? p;
}

/** Wires two pins together (nothing if they are already connected by wires). A wire started or ended on a drawn
 *  wire is a wire to the pin that wire leads to, so it joins that wire's whole net. */
export function connect(s: Schematic, a: string, b: string) {
  if (a === b || wireGroups(s).some((g) => g.includes(a) && g.includes(b))) return false;
  s.wires.push([a, b]);
  if (s.nc) s.nc = s.nc.filter((r) => r !== a && r !== b);
  return true;
}

/** Takes a pin out of its wire group; the other pins of the group stay connected to each other. */
export function disconnect(s: Schematic, pin: string) {
  const group = wireGroups(s).find((g) => g.includes(pin));
  if (!group) return false;
  s.wires = s.wires.filter((w) => !w.includes(pin));
  // Pins that were connected only through this one: join the pieces again.
  const pieces = wireGroups(s).filter((g) => g.some((p) => group.includes(p)));
  const alone = group.filter((p) => p !== pin && !pieces.some((g) => g.includes(p)));
  const heads = [...pieces.map((g) => g[0]), ...alone];
  for (let i = 1; i < heads.length; i++) s.wires.push([heads[0], heads[i]]);
  return true;
}

/** Adds a ground symbol or a supply label. */
export function addPower(s: Schematic, kind: Power['kind'], at: Place, name = kind === 'gnd' ? 'GND' : kind === 'vcc' ? 'VCC' : 'IN'): Power {
  let n = 1;
  while (s.power.some((p) => p.id === `$${n}`)) n++;
  const p: Power = { id: `$${n}`, kind, name, x: at.x, y: at.y, rot: 0 };
  s.power.push(p);
  return p;
}

/** Removes a symbol (part or power symbol, by id) with its wires; pins it joined stay joined. */
export function removeSymbol(s: Schematic, id: string, pins: string[]) {
  for (const pin of pins) disconnect(s, `${id}.${pin}`);
  delete s.at[id];
  s.power = s.power.filter((p) => p.id !== id);
}
