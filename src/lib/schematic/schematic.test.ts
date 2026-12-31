import { describe, expect, it } from 'vitest';
import raw from '../../../scripts/examples/circuits.json';
import { empty, emptySch, newPart, type Circuit } from '../circuit';
import { EXAMPLES } from '../examples';
import { decode, encode } from '../share';
import { groups, schNets } from './netlist';
import { connect, disconnect, nearestOnWire, syncSchematic } from './layout';
import { netFlows, route, wireGroups, type Group } from './route';
import { emptySchematic, type Schematic } from './types';
import { schematicOf, simulate } from '../testboard';

const LED = 'LED with resistor';
const WITH = EXAMPLES.filter((e) => e.sch).map((e) => e.name);

describe('ready schematics', () => {
  it.each(WITH)('%s: a symbol for every part, the nets of the circuit, every wire drawn', (name) => {
    const c = schematicOf(name), s = c.sch!, from = (raw as { name: string; parts: unknown[]; nets: string[][] }[]).find((e) => e.name === name)!;
    expect(Object.keys(s.at).sort()).toEqual(c.parts.map((p) => p.id).sort());
    expect(c.parts.length).toBe(from.parts.length);
    // As many nets, of the same sizes (the parts have other names there).
    const size = (l: string[][]) => l.map((n) => n.length).sort((a, b) => a - b);
    expect(size(groups(schNets(c, s)).map((n) => n.filter((p) => !p.startsWith('$'))).filter((n) => n.length > 1))).toEqual(size(from.nets.filter((n) => n.length > 1)));
    // Every wire is drawn on the grid without a straight-line fallback.
    expect(route(c, s).flatMap((g) => g.branches).filter((b) => b.air)).toEqual([]);
  });

  it('LED circuit: battery left with plus up, LED to ground', () => {
    const s = schematicOf(LED).sch!;
    expect(s.at.BT1.x).toBeLessThan(s.at.R1.x);
    expect(s.at.R1.x).toBeLessThan(s.at.D1.x);
    expect(s.power.filter((p) => p.kind === 'gnd')).toHaveLength(2);
  });

  it('works by itself: the LED lights, and goes out when a wire is taken off', () => {
    const c = schematicOf(LED);
    expect(simulate(c).partI.D1[0]).toBeGreaterThan(0.015);
    disconnect(c.sch!, 'R1.b');
    expect(Math.abs(simulate(c).partI.D1[0])).toBeLessThan(1e-6);
  });

  it('a hand-made schematic: battery, resistor and LED wired on the schematic light the LED', () => {
    const c: Circuit = emptySch();
    for (const type of ['battery', 'resistor', 'led']) c.parts.push(newPart(c, type, 0, 0));
    expect(c.parts.map((p) => p.id)).toEqual(['BT1', 'R1', 'D1']);
    const s: Schematic = { ...emptySchematic(), at: { BT1: { x: 0, y: 0, rot: 1 }, R1: { x: 4, y: -2, rot: 0 }, D1: { x: 12, y: 0, rot: 1 } } };
    connect(s, 'BT1.pos', 'R1.a'), connect(s, 'R1.b', 'D1.a'), connect(s, 'D1.k', 'BT1.neg');
    expect(simulate({ ...c, sch: s }).partI.D1[0]).toBeGreaterThan(0.015);
  });
});

describe('a new part and the link', () => {
  it('a new part gets a symbol, the rest stays', () => {
    const c = schematicOf(LED), before = structuredClone(c.sch!.at);
    c.parts.push(newPart(c, 'resistor', 0, 0));
    const s = syncSchematic(c);
    expect(s.at).toMatchObject(before);
    expect(s.at.R2).toBeDefined();
  });

  it('the link keeps the schematic and drops what does not exist', () => {
    const c = schematicOf(LED), send = (sch: Circuit) => decode('#' + encode({ pcb: empty(), sch })).sch;
    expect(send(c)).toEqual(c);
    const bad = structuredClone(c) as any;
    bad.sch.wires.push(['nope.a', 'R1.a'], ['R1.a']);
    bad.sch.power.push({ id: 'x', kind: 'gnd', x: 0, y: 0, rot: 0 }, { id: '$99', kind: 'bomb', x: 0, y: 0, rot: 0 });
    bad.sch.at.ghost = { x: 1, y: 1, rot: 0 };
    expect(send(bad).sch).toEqual(c.sch);
  });

  it('newPart ids never clash with power symbols', () => {
    expect(newPart(emptySch(), 'resistor', 0, 0).id.startsWith('$')).toBe(false);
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
    const c = schematicOf(LED), sch = c.sch!;
    const drawn = route(c, sch);
    const mid = drawn.find((g) => g.pins.includes('R1.b') && g.pins.includes('D1.a'))!;
    const extra = newPart(c, 'resistor', 0, 0);
    c.parts.push(extra);
    sch.at[extra.id] = { x: sch.at.D1.x, y: sch.at.D1.y + 6, rot: 0 };
    const branch = mid.branches[0].pin;
    expect(connect(sch, branch, `${extra.id}.a`)).toBe(true);
    expect(connect(sch, `${extra.id}.b`, 'BT1.neg')).toBe(true);
    // Both resistor pins and the LED anode are one net; the other end went to the battery's −.
    const nets = schNets(c, sch);
    expect(nets.get(`${extra.id}.a`)).toBe(nets.get('R1.b'));
    expect(nets.get(`${extra.id}.a`)).toBe(nets.get('D1.a'));
    expect(nets.get(`${extra.id}.b`)).toBe(nets.get('BT1.neg'));
    // A wire from a wire to a pin of the same net changes nothing.
    expect(connect(sch, branch, 'R1.b')).toBe(false);
    // The net now has three pins: its drawing branches off with a junction dot.
    const after = route(c, sch).find((g) => g.pins.includes(`${extra.id}.a`))!;
    expect(after.pins).toEqual(expect.arrayContaining(['R1.b', 'D1.a', `${extra.id}.a`]));
    expect(after.dots.length).toBeGreaterThan(0);
  });

  /** No two nets on one grid segment in the schematic of `c`. */
  function apart(c: Circuit) {
      const s = c.sch!;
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
  it.each(WITH)('%s: wires of different nets never share a grid segment', (name) => apart(schematicOf(name)));
  it('a T has a junction dot', () => {
    const c = schematicOf('Transistor switch (button)'); // the supply feeds the resistor and the button
    expect(route(c, c.sch!).some((g) => g.dots.length > 0)).toBe(true);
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
