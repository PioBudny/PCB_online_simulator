// 50 generated circuits, drawn as schematics, put on the breadboard and back (see `randomCircuit`).
import { afterAll, describe, expect, it } from 'vitest';
import { BOARD_H, BOARD_STEP, boardRect, holeAt, key, useBoards } from '../board';
import { pinPositions, type Circuit, type PartInst } from '../circuit';
import { PART } from '../parts';
import type { Params } from '../parts/types';
import { BEHIND, collides, overlap, placeNew } from '../place';
import { decode, encode } from '../share';
import { simulate } from '../simulate';
import { diagnose } from '../messages';
import { build, drawnOver, wiresOverParts } from './build';
import { connect, disconnect, freeSpot, layout } from './layout';
import { boardNets, groups, schNets } from './netlist';
import { schPins } from './symbols';
import type { Power, SchWire, Schematic } from './types';

/** Small seeded random numbers (mulberry32), so every run builds the same 50 circuits. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    pick: <T,>(xs: T[]): T => xs[Math.floor(next() * xs.length)],
    chance: (p: number) => next() < p,
  };
}

const TWO = ['resistor', 'resistor', 'resistor', 'capacitor', 'electrolytic', 'led', 'led', 'diode', 'zener', 'ldr', 'button'];
const MULTI = ['transistor', 'pnp', 'mosfet', 'potentiometer', 'switch'];

/** A random circuit as a schematic: parts (no board positions yet) and the schematic's wires and power symbols.
 *  `net` is the intended net of every schematic pin. Circuits grow with `n`: 2 to about 34 board parts, a mix of
 *  two-pin and three-pin parts, sources and instruments, chains, parallel parts, fan-out nets, ground and supply
 *  symbols and named labels. */
export function randomCircuit(n: number) {
  const r = rng(1000 + n * 7919);
  const parts: PartInst[] = [];
  const net = new Map<string, string>();
  let nets = 0;
  const fresh = () => `n${++nets}`;
  const count = new Map<string, number>();
  const add = (type: string, p: Params = {}) => {
    const k = (count.get(type) ?? 0) + 1;
    count.set(type, k);
    const inst: PartInst = { id: `${type.slice(0, 3)}${k}`, type, x: 0, y: 0, rot: 0, p: { ...PART[type].defaults, ...p } };
    parts.push(inst);
    return inst;
  };
  const used: string[] = []; // nets in the order they were used (with repeats: busy nets come up more often)
  const assign = (inst: PartInst, pin: string, to: string) => (net.set(`${inst.id}.${pin}`, to), used.push(to));

  // Sources: a battery, a bench supply or a signal generator (sometimes two of them).
  const kind = r.pick(['battery', 'battery', 'psu', 'generator']);
  const src = add(kind);
  const [pos, neg] = schPins(kind);
  assign(src, pos, 'VCC');
  assign(src, neg, 'GND');
  if (n % 7 === 3) {
    const g = add(kind === 'generator' ? 'psu' : 'generator');
    const [p2, n2] = schPins(g.type);
    assign(g, p2, 'SIG');
    assign(g, n2, 'GND');
  }

  // Board parts: chains, parallel copies and fan-outs.
  const size = 2 + Math.round((n / 49) ** 1.5 * 32) + r.int(3);
  let prev = 'VCC';
  const twoPin: PartInst[] = [];
  for (let k = 0; k < size; k++) {
    const roll = r.next();
    if (roll < 0.15 && twoPin.length) {
      // Parallel to an earlier two-pin part.
      const o = r.pick(twoPin);
      const inst = add(r.pick(['resistor', 'capacitor', 'led', 'diode']));
      const [a, b] = schPins(inst.type);
      const [oa, ob] = schPins(o.type).map((pin) => net.get(`${o.id}.${pin}`)!);
      assign(inst, a, oa);
      assign(inst, b, ob);
      continue;
    }
    const type = roll < 0.7 ? r.pick(TWO) : r.pick(MULTI);
    const inst = add(type);
    const pins = schPins(type);
    const taken = new Set<string>();
    pins.forEach((pin, i) => {
      let to: string;
      if (i === 0) to = r.chance(0.6) ? prev : r.pick(used); // chain on, or fan out from a busy net
      else if (i === pins.length - 1 && r.chance(0.3)) to = 'GND';
      else if (r.chance(0.25)) to = r.pick(used);
      else to = fresh();
      for (let t = 0; taken.has(to); t++) to = t < 3 ? r.pick(used) : fresh(); // pins of one part in different nets
      taken.add(to);
      assign(inst, pin, to);
    });
    prev = net.get(`${inst.id}.${pins[pins.length - 1]}`)!;
    if (pins.length === 2) twoPin.push(inst);
  }

  // Instruments and markers on random nets.
  if (r.chance(0.4)) {
    const m = add('multimeter', { mode: 'V' });
    const a = r.pick(used);
    let b = 'GND';
    if (a === b) b = 'VCC';
    assign(m, 'red', a);
    assign(m, 'com', b);
  }
  if (r.chance(0.25)) {
    // An ammeter in series: it takes over one pin of the last part.
    const m = add('multimeter', { mode: 'A' });
    const last = parts.filter((p) => PART[p.type].place !== 'top').at(-1)!;
    const pin = schPins(last.type)[0];
    const old = net.get(`${last.id}.${pin}`)!;
    const mid = fresh();
    net.set(`${last.id}.${pin}`, mid);
    assign(m, 'red', old);
    assign(m, 'com', mid);
  }
  if (r.chance(0.3)) {
    const s = add('scope');
    assign(s, 'ch1', r.pick(used));
    assign(s, 'ch2', r.pick(used));
    assign(s, 'gnd', 'GND');
  }
  for (let k = r.int(3); k > 0; k--) assign(add(r.pick(['probe', 'label'])), 'p', r.pick(used));

  // Schematic wiring: ground pins get ground symbols (or wires), the supply named labels, other nets a chain, a
  // star or two halves joined by a named label.
  const c: Circuit = { parts, wires: [] };
  const power: Power[] = [];
  const wires: SchWire[] = [];
  const sym = (kind: Power['kind'], name: string, ref: string) => {
    const p: Power = { id: `$${power.length + 1}`, kind, name, x: power.length * 3, y: -10, rot: 0 };
    power.push(p);
    wires.push([ref, `${p.id}.p`]);
  };
  const byNet = new Map<string, string[]>();
  for (const [ref, to] of net) byNet.set(to, [...(byNet.get(to) ?? []), ref]);
  for (const [name, refs] of byNet) {
    const style = name === 'GND' ? (r.chance(0.8) ? 'gnd' : 'star') : name === 'VCC' ? r.pick(['vcc', 'chain', 'star']) : r.pick(['chain', 'chain', 'star', 'label']);
    if (style === 'gnd') for (const ref of refs) sym('gnd', 'GND', ref);
    else if (style === 'vcc') for (const ref of refs) sym('vcc', 'VCC', ref);
    else if (style === 'label' && refs.length > 1) {
      const half = Math.ceil(refs.length / 2);
      for (let i = 1; i < refs.length; i++) if (i !== half) wires.push([refs[i < half ? 0 : half], refs[i]]);
      sym('vcc', name.toUpperCase(), refs[0]);
      sym('vcc', name.toUpperCase(), refs[half]);
    } else if (style === 'star') for (let i = 1; i < refs.length; i++) wires.push([refs[0], refs[i]]);
    else for (let i = 1; i < refs.length; i++) wires.push([refs[i - 1], refs[i]]);
  }
  // Symbol positions from the automatic layout of the intended nets (they set the order parts are placed in).
  const s: Schematic = { at: layout(c, net).at, power, wires };
  return { c, s, net };
}

/** Legs and wire ends: never two in one hole. */
function holesOnce(c: Circuit) {
  useBoards(c.boards);
  const seen = new Set<string>();
  for (const k of [
    ...c.parts.flatMap((p) => pinPositions(p).filter((q) => !q.terminal).map((q) => key(q.x, q.y))),
    ...c.wires.flatMap((w) => [w.a, w.b].filter((e) => !e.on).map((e) => key(e.x, e.y))),
  ]) {
    if (seen.has(k)) return k;
    seen.add(k);
  }
  return '';
}

/** What is wrong with a board built for nets `want` (empty if nothing). */
function check(board: Circuit, want: Map<string, string>): string[] {
  const bad: string[] = [];
  useBoards(board.boards);
  if (JSON.stringify(groups(boardNets(board))) !== JSON.stringify(groups(want))) bad.push('nets differ');
  const twice = holesOnce(board);
  if (twice) bad.push(`hole ${twice} holds two things`);
  for (const p of board.parts) {
    if (collides(board, p)) bad.push(`${p.id} overlaps another part`);
    for (const o of board.parts) if (o.id > p.id && drawnOver(p, o)) bad.push(`${p.id} and ${o.id} overlap in the drawing`);
    if (PART[p.type].place === 'top') {
      if (p.y !== BEHIND) bad.push(`${p.id} is not on the desk`);
    } else if (pinPositions(p).some((q) => !holeAt(q.x, q.y))) bad.push(`${p.id} has a leg off the board`);
  }
  for (const w of board.wires) for (const e of [w.a, w.b]) if (!e.on && !holeAt(e.x, e.y)) bad.push(`wire ${w.id} ends off the board`);
  for (const [w, p] of wiresOverParts(board, false)) bad.push(`wire ${w} passes over ${p}`);
  const back = decode(encode(board));
  if (JSON.stringify(back) !== JSON.stringify(decode(encode(back))) || JSON.stringify(groups(boardNets(back))) !== JSON.stringify(groups(want)))
    bad.push('link round trip changes the circuit');
  expect(back).toEqual(board);
  try {
    // No placement complaints (two things in a hole, a leg off the board, both legs in one strip).
    for (const m of diagnose(board, simulate(board))) if (/two things|not in a hole|same strip/.test(m.text)) bad.push(m.text);
  } catch (e) {
    bad.push(`simulation throws: ${e}`);
  }
  return bad;
}

const CASES = Array.from({ length: 50 }, (_, n) => n);
const stats = { boards: [] as number[], parts: [] as number[] };
afterAll(() => void useBoards());

describe('50 generated circuits: schematic → breadboard → schematic → breadboard', () => {
  it('the generator makes varied circuits', () => {
    const all = CASES.map((n) => randomCircuit(n));
    const types = new Set(all.flatMap(({ c }) => c.parts.map((p) => p.type)));
    for (const t of ['battery', 'psu', 'generator', 'multimeter', 'scope', 'probe', 'label', 'transistor', 'pnp', 'mosfet', 'potentiometer', 'switch', 'button'])
      expect(types, t).toContain(t);
    const sizes = all.map(({ c }) => c.parts.length);
    expect(Math.max(...sizes)).toBeGreaterThan(30);
    // Some nets join 4 or more pins.
    expect(all.filter(({ net }) => groups(net).some((g) => g.length >= 4)).length).toBeGreaterThan(25);
  });

  for (const n of CASES)
    it(`circuit ${n}`, () => {
      const { c, s, net } = randomCircuit(n);
      // The schematic has the intended nets.
      expect(groups(schNets(c, s))).toEqual(groups(net));

      // Schematic → a fresh breadboard.
      c.sch = s;
      const b = build(c, s, true);
      const board: Circuit = { parts: b.parts, wires: b.wires, ...(b.boards && { boards: b.boards }) };
      expect(check(board, net)).toEqual([]);
      expect(b.ok).toBe(true);
      stats.boards.push(b.boards?.length ?? 1);
      stats.parts.push(c.parts.length);

      // Board → schematic: the automatic schematic has the board's nets.
      const s2 = layout(board);
      expect(groups(schNets(board, s2))).toEqual(groups(net));

      // … and back to a fresh board, and an incremental build that keeps the board as it is.
      const again = { ...board, sch: s2 };
      const b2 = build(again, s2, true);
      const board2: Circuit = { parts: b2.parts, wires: b2.wires, ...(b2.boards && { boards: b2.boards }) };
      expect(check(board2, net)).toEqual([]);
      const b3 = build(again, s2);
      expect(b3.ok).toBe(true);
      expect(b3.parts).toEqual(board.parts);
      expect(b3.wires.length).toBe(board.wires.length);

      // Editing the schematic: the breadboard follows incrementally, without parts on parts or wires over them.
      const r = rng(77 + n);
      const live: Circuit = { ...board, parts: [...board.parts], sch: JSON.parse(JSON.stringify(s)) };
      const sch = live.sch!;
      const step = (what: string) => {
        const b4 = build(live, sch);
        Object.assign(live, { parts: b4.parts, wires: b4.wires });
        if (b4.boards) live.boards = b4.boards;
        else delete live.boards;
        expect(check({ parts: live.parts, wires: live.wires, ...(live.boards && { boards: live.boards }) }, schNets(live, sch)), what).toEqual([]);
        expect(b4.ok, what).toBe(true);
      };
      // A new resistor between two pins of different nets (as added in the schematic view: a free spot on the board).
      const pinsNow = () => live.parts.filter((p) => PART[p.type].place !== 'top').flatMap((p) => schPins(p.type).map((q) => `${p.id}.${q}`));
      const nets = schNets(live, sch);
      const a = r.pick(pinsNow());
      const others = pinsNow().filter((q) => nets.get(q) !== nets.get(a));
      const inst = placeNew(live, 'resistor');
      live.parts.push(inst);
      sch.at[inst.id] = freeSpot(live, sch, 'resistor');
      connect(sch, `${inst.id}.a`, a);
      if (others.length) connect(sch, `${inst.id}.b`, r.pick(others));
      step('a resistor added');
      // A pin taken out of its net.
      const wired = sch.wires.flat().filter((q) => !q.startsWith('$'));
      disconnect(sch, r.pick(wired));
      step('a pin disconnected');
    });

  it('the biggest circuits spill over onto a second breadboard', () => {
    expect(stats.parts).toHaveLength(50);
    expect(stats.boards.filter((n) => n > 1).length).toBeGreaterThan(0);
    expect(Math.max(...stats.boards)).toBeLessThanOrEqual(3);
  });
});

describe('boards the builder adds', () => {
  it('go next to the boards the user placed (newBoardSpot), never on them', () => {
    const { c, s, net } = randomCircuit(46);
    // The user moved the board away from the origin; the circuit needs two.
    c.boards = [{ x: -20, y: 40 }];
    c.sch = s;
    const b = build(c, s, true);
    const boards = b.boards ?? [];
    expect(boards[0]).toEqual(c.boards[0]);
    expect(boards.length).toBeGreaterThan(1);
    for (let i = 0; i < boards.length; i++)
      for (let k = i + 1; k < boards.length; k++) expect(overlap(boardRect(boards[i]), boardRect(boards[k]), 0), `${i} ${k}`).toBe(false);
    // Each added board touches one of the others (a block next to a block).
    for (const nb of boards.slice(1)) expect(boards.some((o) => o !== nb && Math.abs(o.x - nb.x) + Math.abs(o.y - nb.y) <= Math.max(BOARD_STEP, BOARD_H))).toBe(true);
    expect(check({ parts: b.parts, wires: b.wires, boards }, net)).toEqual([]);
  });
});
