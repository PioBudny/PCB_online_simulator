import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../examples';
import { newPart, pinPositions, type Circuit } from '../circuit';
import { holeAt, key } from '../board';
import { decode, encode } from '../share';
import { simulate } from '../simulate';
import { boardNets, groups, sameNets, schNets } from './netlist';
import { connect, disconnect, layout, nearestOnWire, syncSchematic } from './layout';
import { build, partsOverParts, wiresOverParts } from './build';
import { netFlows, route, wireGroups, type Group } from './route';
import { collides, placeNew } from '../place';
import { symbolOf } from './symbols';
import { emptySchematic, type Schematic } from './types';

/** Legs and wire ends: never two in one hole. */
function holesOnce(c: Circuit) {
  const seen = new Set<string>();
  for (const p of c.parts) for (const q of pinPositions(p)) if (!q.terminal) {
    const k = key(q.x, q.y);
    if (holeAt(q.x, q.y) && seen.has(k)) return false;
    seen.add(k);
  }
  for (const w of c.wires) for (const e of [w.a, w.b]) if (!e.on) {
    const k = key(e.x, e.y);
    if (seen.has(k)) return false;
    seen.add(k);
  }
  return true;
}

describe('board → schematic', () => {
  for (const ex of EXAMPLES)
    it(`${ex.name}: the schematic has the board's nets`, () => {
      const c = ex.circuit();
      const s = layout(c);
      expect(Object.keys(s.at).sort()).toEqual(c.parts.map((p) => p.id).sort());
      expect(groups(schNets(c, s))).toEqual(groups(boardNets(c)));
      // Every wire is drawn on the grid without a straight-line fallback.
      const drawn = route(c, s);
      expect(drawn.flatMap((g) => g.branches).filter((b) => b.air)).toEqual([]);
    }, ex.heavy ? 30_000 : undefined); // the ten-board example (for speed tests) takes seconds

  it('LED circuit: battery left with plus up, LED to ground', () => {
    const c = EXAMPLES[0].circuit();
    const s = layout(c);
    expect(s.at.bat.x).toBeLessThan(s.at.r.x);
    expect(s.at.r.x).toBeLessThan(s.at.d.x);
    expect(s.power.filter((p) => p.kind === 'gnd')).toHaveLength(2);
  });
});

describe('schematic → board', () => {
  // The ten-board example is there to test speed: rebuilding it from its schematic takes too long for a unit test.
  for (const ex of EXAMPLES.filter((e) => !e.heavy))
    it(`${ex.name}: a fresh board from the schematic has the same nets`, () => {
      const c = ex.circuit();
      c.sch = layout(c);
      const b = build(c, c.sch, true);
      expect(b.ok).toBe(true);
      const board = { parts: b.parts, wires: b.wires, ...(b.boards && { boards: b.boards }) };
      expect(groups(boardNets(board))).toEqual(groups(schNets(c, c.sch)));
      expect(holesOnce(board)).toBe(true);
      // No part on another, no wire over a part.
      expect(b.parts.filter((p) => collides(board, p)).map((p) => p.id)).toEqual([]);
      expect(partsOverParts(board)).toEqual([]);
      expect(wiresOverParts(board, false)).toEqual([]);
    });

  it('incremental build keeps a matching board as it is', () => {
    const c = EXAMPLES.find((e) => e.name.startsWith('Transistor switch'))!.circuit();
    c.sch = layout(c);
    const b = build(c, c.sch);
    expect(b.ok).toBe(true);
    expect(b.parts).toEqual(c.parts);
    expect(b.wires.length).toBe(c.wires.length);
  });

  it('a hand-made schematic: battery, resistor and LED wired on the schematic light the LED', () => {
    const c: Circuit = { parts: [], wires: [] };
    for (const type of ['battery', 'resistor', 'led']) c.parts.push(placeNew(c, type));
    const [bat, r, d] = c.parts.map((p) => p.id);
    const s: Schematic = { ...emptySchematic(), at: { [bat]: { x: 0, y: 0, rot: 1 }, [r]: { x: 4, y: -2, rot: 0 }, [d]: { x: 12, y: 0, rot: 1 } } };
    s.wires.push([`${bat}.pos`, `${r}.a`], [`${r}.b`, `${d}.a`], [`${d}.k`, `${bat}.neg`]);
    c.sch = s;
    const b = build(c, s);
    expect(b.ok).toBe(true);
    const res = simulate({ parts: b.parts, wires: b.wires });
    expect(res.partI[d][0]).toBeGreaterThan(0.015);
  });

  it('removing a schematic wire disconnects it on the board', () => {
    const c = EXAMPLES[0].circuit();
    c.sch = layout(c);
    c.sch.wires = c.sch.wires.filter((w) => !w.includes('r.b'));
    const b = build(c, c.sch);
    expect(b.ok).toBe(true);
    expect(simulate({ parts: b.parts, wires: b.wires }).partI.d[0]).toBeLessThan(1e-6);
  });
});

describe('sync and link', () => {
  it('a new part on the board gets a symbol, the rest stays', () => {
    const c = EXAMPLES[0].circuit();
    c.sch = layout(c);
    const before = structuredClone(c.sch.at);
    c.parts.push(placeNew(c, 'resistor'));
    const s = syncSchematic(c)!;
    expect(s.at.r).toEqual(before.r);
    expect(s.at[c.parts[3].id]).toBeDefined();
    c.sch = s;
    expect(syncSchematic(c)).toBeUndefined();
  });

  it('a board change rewires the schematic', () => {
    const c = EXAMPLES[0].circuit();
    c.sch = layout(c);
    c.wires.pop();
    const s = syncSchematic(c)!;
    expect(sameNets(schNets(c, s), boardNets(c))).toBe(true);
  });

  it('the link keeps the schematic and drops what does not exist', () => {
    const c = EXAMPLES[0].circuit();
    c.sch = layout(c);
    const back = decode('#' + encode(c));
    expect(back.sch).toEqual(c.sch);
    const bad = structuredClone(c) as any;
    bad.sch.wires.push(['nope.a', 'r.a'], ['r.a']);
    bad.sch.power.push({ id: 'x', kind: 'gnd', x: 0, y: 0, rot: 0 }, { id: '$99', kind: 'bomb', x: 0, y: 0, rot: 0 });
    bad.sch.at.ghost = { x: 1, y: 1, rot: 0 };
    expect(decode('#' + encode(bad)).sch).toEqual(c.sch);
  });

  it('newPart ids never clash with power symbols', () => {
    expect(newPart({ parts: [], wires: [] }, 'resistor', 0, 0).id.startsWith('$')).toBe(false);
  });
});

describe('editing and drawing', () => {
  it('disconnecting the pin in the middle of a net keeps the rest of the net together', () => {
    const s = emptySchematic();
    s.wires.push(['a.1', 'b.1'], ['b.1', 'c.1'], ['b.1', 'd.1']);
    disconnect(s, 'b.1');
    const g = wireGroups(s);
    expect(g).toEqual([['a.1', 'c.1', 'd.1']]);
    expect(connect(s, 'a.1', 'd.1')).toBe(false); // already connected
  });

  it('a point on a drawn wire: the nearest grid point of the line', () => {
    const line = [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 4 }];
    expect(nearestOnWire(line, { x: 2.3, y: 0.4 })).toEqual({ x: 2, y: 0 });
    expect(nearestOnWire(line, { x: 6.2, y: 2.6 })).toEqual({ x: 6, y: 3 });
    expect(nearestOnWire(line, { x: -3, y: -1 })).toEqual({ x: 0, y: 0 });
    expect(nearestOnWire([{ x: 1, y: 1 }], { x: 5, y: 5 })).toEqual({ x: 1, y: 1 });
  });

  it('a wire from the middle of a wire joins that whole net (net from net), drawn with a junction dot', () => {
    // LED circuit: battery + → resistor → LED → battery −. A new resistor from the wire between the first
    // resistor and the LED (its branch leads to d.a) to the battery − pin.
    const c = EXAMPLES[0].circuit();
    c.sch = layout(c);
    const drawn = route(c, c.sch);
    const mid = drawn.find((g) => g.pins.includes('r.b') && g.pins.includes('d.a'))!;
    const extra = placeNew(c, 'resistor');
    c.parts.push(extra);
    c.sch.at[extra.id] = { x: c.sch.at.d.x, y: c.sch.at.d.y + 6, rot: 0 };
    const branch = mid.branches[0].pin;
    expect(connect(c.sch, branch, `${extra.id}.a`)).toBe(true);
    expect(connect(c.sch, `${extra.id}.b`, 'bat.neg')).toBe(true);
    // Both resistor pins and the LED anode are one net; the other end went to the battery's −.
    const nets = schNets(c, c.sch);
    expect(nets.get(`${extra.id}.a`)).toBe(nets.get('r.b'));
    expect(nets.get(`${extra.id}.a`)).toBe(nets.get('d.a'));
    expect(nets.get(`${extra.id}.b`)).toBe(nets.get('bat.neg'));
    // A wire from a wire to a pin of the same net changes nothing.
    expect(connect(c.sch, branch, 'r.b')).toBe(false);
    // The net now has three pins: its drawing branches off with a junction dot.
    const after = route(c, c.sch).find((g) => g.pins.includes(`${extra.id}.a`))!;
    expect(after.pins).toEqual(expect.arrayContaining(['r.b', 'd.a', `${extra.id}.a`]));
    expect(after.dots.length).toBeGreaterThan(0);
    // The breadboard follows: the new resistor is wired into the LED's node.
    const b = build(c, c.sch);
    expect(b.ok).toBe(true);
    const board = { parts: b.parts, wires: b.wires, ...(b.boards && { boards: b.boards }) };
    expect(groups(boardNets(board))).toEqual(groups(schNets(c, c.sch)));
    expect(b.parts.filter((p) => collides(board, p))).toEqual([]);
    expect(partsOverParts(board)).toEqual([]);
    expect(wiresOverParts(board, false)).toEqual([]);
  });

  /** No two nets on one grid segment in the schematic of `c`. */
  function apart(c: Circuit) {
      const s = layout(c);
      const seen = new Map<string, number>();
      route(c, s).forEach((g, gi) => {
        for (const b of g.branches)
          for (let k = 0; k + 1 < b.pts.length; k++) {
            const [p, q] = [b.pts[k], b.pts[k + 1]];
            const n = Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
            for (let t = 0; t < n; t++) {
              const a = { x: p.x + (Math.sign(q.x - p.x) * t), y: p.y + Math.sign(q.y - p.y) * t };
              const e = `${a.x},${a.y},${q.x !== p.x ? 'h' : 'v'}`;
              expect(seen.get(e) ?? gi).toBe(gi);
              seen.set(e, gi);
            }
          }
      });
  }
  it('wires of different nets never share a grid segment; a T has a junction dot', () => {
    for (const ex of EXAMPLES.filter((e) => !e.heavy)) apart(ex.circuit());
    const c = EXAMPLES.find((e) => e.name.startsWith('Transistor switch'))!.circuit(); // transistor switch: the supply feeds the resistor and the button
    expect(route(c, layout(c)).some((g) => g.dots.length > 0)).toBe(true);
  });
  it('wires of different nets never share a grid segment in the ten-board example', () => {
    for (const ex of EXAMPLES.filter((e) => e.heavy)) apart(ex.circuit());
  }, 30_000);

  it('a long chain of every kind of board part fits on a fresh breadboard', () => {
    const c: Circuit = { parts: [], wires: [] };
    for (const type of ['battery', 'resistor', 'capacitor', 'electrolytic', 'led', 'button', 'switch', 'potentiometer', 'ldr', 'diode', 'zener', 'transistor', 'pnp', 'mosfet', 'probe'])
      c.parts.push(placeNew(c, type));
    const s = layout(c);
    // Chain: the last pin of each part to the first pin of the next one.
    s.wires = [];
    const pins = c.parts.map((p) => Object.keys(symbolOf(p.type).pins).map((pin) => `${p.id}.${pin}`));
    for (let i = 0; i + 1 < pins.length; i++) s.wires.push([pins[i][pins[i].length - 1], pins[i + 1][0]]);
    s.wires.push([pins.at(-1)![0], pins[0][0]]);
    c.sch = s;
    const b = build(c, s, true);
    expect(b.ok).toBe(true);
    expect(holesOnce({ parts: b.parts, wires: b.wires })).toBe(true);
  });
});

describe('current along schematic wires', () => {
  // A net drawn as a T: pin a at (0,0), pin b at (4,0), branch c from (2,3) up to the junction at (2,0).
  const g: Group = {
    pins: ['a.1', 'b.1', 'c.1'],
    branches: [
      { pin: 'b.1', pts: [{ x: 4, y: 0 }, { x: 0, y: 0 }] },
      { pin: 'c.1', pts: [{ x: 2, y: 3 }, { x: 2, y: 0 }] },
    ],
    dots: [{ x: 2, y: 0 }],
  };
  const at: Record<string, { x: number; y: number }> = { 'a.1': { x: 0, y: 0 }, 'b.1': { x: 4, y: 0 }, 'c.1': { x: 2, y: 3 } };

  it('splits at the junction: each stretch carries what flows in beyond it', () => {
    // 3 mA comes out of a (−3 mA into a), 1 mA goes into b and 2 mA into c.
    const into: Record<string, number> = { 'a.1': -3e-3, 'b.1': 1e-3, 'c.1': 2e-3 };
    const flows = netFlows(g, (r) => at[r], (r) => into[r]);
    expect(flows).toHaveLength(3);
    // Along each stretch in the direction of its points: positive = that way.
    const along = (from: string, to: string) => {
      const f = flows.find((f) => `${f.pts[0].x},${f.pts[0].y}` === from && `${f.pts.at(-1)!.x},${f.pts.at(-1)!.y}` === to);
      const r = flows.find((f) => `${f.pts[0].x},${f.pts[0].y}` === to && `${f.pts.at(-1)!.x},${f.pts.at(-1)!.y}` === from);
      return f ? f.i : -r!.i;
    };
    expect(along('0,0', '2,0')).toBeCloseTo(3e-3);
    expect(along('2,0', '4,0')).toBeCloseTo(1e-3);
    expect(along('2,0', '2,3')).toBeCloseTo(2e-3);
  });

  it('a power symbol takes what is left', () => {
    const gnd: Group = { pins: ['a.1', '$gnd1'], branches: [{ pin: 'a.1', pts: [{ x: 0, y: 0 }, { x: 0, y: 2 }] }], dots: [] };
    const flows = netFlows(gnd, (r) => (r === 'a.1' ? { x: 0, y: 0 } : { x: 0, y: 2 }), () => -5e-3);
    expect(flows).toEqual([{ key: '0,0>0,2', pts: [{ x: 0, y: 0 }, { x: 0, y: 2 }], i: expect.closeTo(5e-3) }]);
  });
});
