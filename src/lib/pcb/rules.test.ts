// Rules of single layers, rooms, pairs and groups, and the settings of a copper area.
import { describe, expect, it } from 'vitest';
import type { Circuit } from '../circuit';
import { autoroute } from './autoroute';
import { apart, copperOf } from './copper';
import { drc } from './drc';
import { goalOf } from './length';
import { Space } from './search';
import { emptyPcb, mm, toMm, type Pcb, type Zone } from './types';
import { sizeOf } from './zones';

const part = (id: string, x: number, y: number) => ({ id, type: 'resistor', x, y, rot: 0 as const, p: { r: 1000 }, fp: 'R_0805' });
/** Two tracks side by side, `gap` mm apart, each from a resistor of its own. */
function board(gap: number, more: Partial<Pcb> = {}, layer: 'F' | 'B' = 'F'): Circuit {
  const w = mm(0.25), y = 10 + w + mm(gap), t = (id: string, at: number) => ({ id, layer, w, a: { x: 4, y: at }, b: { x: 20, y: at } });
  return { parts: [part('R1', 4, 4), part('R2', 20, 16)], wires: [], pcb: { ...emptyPcb(24, 20), tracks: [t('t1', 10), t('t2', y)], ...more } as Pcb };
}
const rules = (c: Circuit) => drc(c).map((v) => v.rule).filter((r) => r !== 'dangling' && r !== 'missing');
/** Nets whose pads the tracks end on. */
function netted(gap: number, cls: Partial<NonNullable<Pcb['classes']>[0]>, more: Partial<Pcb> = {}, names = ['A', 'B']): Circuit {
  const c = board(gap, more);
  c.pcb!.vias = [{ id: 'v1', x: 4, y: 10, d: mm(0.25), h: mm(0.1), net: 'n1' }, { id: 'v2', x: 20, y: c.pcb!.tracks[1].a.y, d: mm(0.25), h: mm(0.1), net: 'n2' }];
  c.pcb!.nets = [{ id: 'n1', name: names[0], pins: ['R1.a'], cls: 'k1' }, { id: 'n2', name: names[1], pins: ['R2.a'], cls: 'k1' }];
  c.pcb!.classes = [{ id: 'k1', name: 'Fast', track: 0.25, clear: 0.2, via: 0.6, drill: 0.3, ...cls }];
  c.pcb!.checks = { drill: 'off', ring: 'off' };
  return c;
}

describe('rules of layers and places', () => {
  it('a class keeps another distance on one layer', () => {
    expect(rules(netted(0.3, { on: { B: { clear: 0.5 } } }))).not.toContain('clearance');
    expect(rules(netted(0.3, { on: { F: { clear: 0.5 } } }))).toContain('clearance');
    expect(rules(netted(0.3, { clear: 0.5, on: { F: { clear: 0.25 } } }))).not.toContain('clearance');
  });
  it('signals may have other values on a layer, too', () => {
    const k = { id: '', name: 'signal', track: 9, clear: 9, via: 9, drill: 9, on: { F: { clear: 0.5 } } };
    expect(rules(board(0.3, { classes: [k] }))).toContain('clearance');
    expect(rules(board(0.3, { classes: [{ ...k, on: {} }] }))).not.toContain('clearance');
  });
  it('in a room its own rules hold, elsewhere not', () => {
    const room = (x0: number, x1: number, clear: number) => ({ id: 'r1', name: 'U1', clear, pts: [{ x: x0, y: 8 }, { x: x1, y: 8 }, { x: x1, y: 12 }, { x: x0, y: 12 }] });
    expect(rules(board(0.15))).toContain('clearance');
    expect(rules(board(0.15, { rooms: [room(0, 24, 0.1)] }))).not.toContain('clearance');
    expect(rules(board(0.3, { rooms: [room(0, 24, 0.4)] }))).toContain('clearance');
    expect(rules(board(0.3, { rooms: [{ ...room(0, 24, 0.4), layer: 'B' as const }] }))).not.toContain('clearance');
    const c = board(0.3, { rooms: [room(0, 10, 0.4)] }), s = new Space(c, new Set()), y = c.pcb!.tracks[1].b.y + mm(0.25 + 0.3);
    expect(s.free({ x: 12, y }, { x: 18, y }, mm(0.25), 1)).toBe(true);
    expect(s.free({ x: 5, y }, { x: 9, y }, mm(0.25), 1)).toBe(false);
  });
  it('a track on a layer its class keeps off', () => {
    expect(rules(netted(0.3, { only: ['B'] }))).toContain('layer');
    expect(rules(netted(0.3, { only: ['F'] }))).not.toContain('layer');
  });
  it('the autorouter stays on the allowed layers and takes their widths', () => {
    const c: Circuit = { parts: [part('R1', 4, 4), part('R2', 18, 12)], wires: [], pcb: { ...emptyPcb(24, 20), nets: [{ id: 'n1', name: 'A', pins: ['R1.a', 'R2.a'], cls: 'k1' }], classes: [{ id: 'k1', name: 'x', track: 0.4, clear: 0.2, via: 0.6, drill: 0.3, only: ['F'], on: { F: { track: 0.3 } } }] } };
    const g = autoroute(c);
    let s = g.next();
    while (!s.done) s = g.next();
    expect(s.value.left).toBe(0);
    expect(new Set(s.value.pcb.tracks.map((t) => `${t.layer}${toMm(t.w).toFixed(2)}`))).toEqual(new Set(['F0.30']));
  });
});

describe('pairs and groups', () => {
  it('the two tracks of a pair may be as near as the pair says', () => {
    const pair = { w: 0.25, gap: 0.15 }, c = netted(0.15, { pair }, {}, ['D+', 'D-']), cu = copperOf(c), [a, b] = ['t1', 't2'].map((r) => cu.items.find((x) => x.ref === r)!);
    expect(toMm(apart(cu, a, b))).toBeCloseTo(0.15, 3);
    expect(rules(c)).not.toContain('clearance');
    expect(rules(netted(0.15, { pair }))).toContain('clearance');
  });
  it('a pair that runs apart', () => {
    const k = { pair: { w: 0.25, gap: 0.2 }, loose: 5 };
    expect(rules(netted(0.2, k, {}, ['D+', 'D-']))).not.toContain('loose');
    expect(rules(netted(1, k, {}, ['D+', 'D-']))).toContain('loose');
  });
  it('the impedance a class asks for', () => {
    const z = drc(netted(1, { ohms: 50 })).find((v) => v.rule === 'ohms')!;
    expect(z.value).toBeGreaterThan(100);
    expect(rules(netted(1, { ohms: Math.round(z.value!) }))).not.toContain('ohms');
  });
  it('a group of nets of equal length', () => {
    const c = netted(1, {}, { match: [{ id: 'm1', name: 'Bus', nets: ['n1', 'n2'], tol: 1 }] });
    expect(rules(c)).not.toContain('match');
    c.pcb = { ...c.pcb!, tracks: [c.pcb!.tracks[0], { ...c.pcb!.tracks[1], a: { ...c.pcb!.tracks[1].a, x: 10 } }] };
    const v = drc(c).find((q) => q.rule === 'match')!;
    expect(v.refs).toEqual(['n2', 'Bus']);
    expect(goalOf(c, 'n2', 'auto')).toMatchObject({ from: 'A' });
    c.pcb = { ...c.pcb!, match: [{ ...c.pcb!.match![0], goal: 100 }] };
    expect(drc(c).filter((q) => q.rule === 'match')).toHaveLength(2);
  });
});

describe('settings of a copper area', () => {
  const fill = (z: Partial<Zone>, more: Partial<Pcb> = {}) => {
    const c: Circuit = { parts: [part('R1', 8, 8), part('R2', 16, 8)], wires: [], pcb: { ...emptyPcb(24, 20), nets: [{ id: 'n1', name: 'GND', pins: ['R1.a', 'R2.a'] }], ...more, zones: [{ id: 'z1', layer: 'F', net: 'n1', pts: [{ x: 1, y: 1 }, { x: 23, y: 1 }, { x: 23, y: 19 }, { x: 1, y: 19 }], ...z }] } };
    const cu = copperOf(c);
    return { cu, size: cu.areas.reduce((s, a) => s + sizeOf(a.fill), 0), n: cu.areas.length };
  };
  const wall = { tracks: [{ id: 't1', layer: 'F' as const, w: mm(0.3), a: { x: 4, y: 14 }, b: { x: 20, y: 14 } }] }, usual = fill({}, wall).size;
  it('a larger gap leaves less copper, whole joins more, none least of its net', () => {
    expect(fill({ clear: 1 }, wall).size).toBeLessThan(usual - 1);
    expect(fill({ gap: 1 }, wall).size).toBeLessThan(usual - 1);
    expect(fill({ spoke: 1 }, wall).size).toBeGreaterThan(usual);
    expect(fill({ join: 'solid' }, wall).size).toBeGreaterThan(fill({ spoke: 1 }, wall).size);
    expect(fill({ join: 'none' }, wall).n).toBe(0);
  });
  it('islands stay or go', () => {
    const wall = { tracks: [{ id: 't1', layer: 'F' as const, w: mm(0.3), a: { x: 20, y: 0 }, b: { x: 20, y: 20 } }] };
    expect(fill({}, wall).n).toBe(1);
    const all = fill({ keep: 'all' }, wall);
    expect(all.n).toBe(2);
    expect(new Set(all.cu.areas.map((a) => a.node)).size).toBe(2);
    expect(fill({ keep: 5000 }, wall).n).toBe(0);
  });
  it('a room changes the gap only inside', () => {
    const room = { rooms: [{ id: 'r1', name: 'x', clear: 1.5, pts: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 20 }, { x: 0, y: 20 }] }] }, a = usual - fill({}, { ...wall, ...room }).size, b = usual - fill({ clear: 1.5 }, wall).size;
    expect(a).toBeGreaterThan(1);
    expect(a).toBeLessThan(b * 0.7);
  });
});
