// Unit tests of circuit.ts: how straight wires that lie on top of each other are bent apart in 2D.
import { describe, expect, it } from 'vitest';
import { WIRE_BOW, wireBows, wireMid, wirePath, type Wire } from './circuit';

const wire = (id: string, ax: number, ay: number, bx: number, by: number): Wire => ({ id, a: { x: ax, y: ay, on: 'a.a', pad: true }, b: { x: bx, y: by, on: 'b.a', pad: true }, color: 'red' });

describe('wireBows', () => {
  it('leaves wires that do not share a stretch of line straight', () => {
    const bows = wireBows([wire('a', 0, 0, 5, 0), wire('b', 5, 0, 9, 0), wire('c', 0, 1, 9, 1), wire('d', 2, -3, 2, 3)]);
    expect(bows.size).toBe(0);
  });

  it('bends the shorter of two overlapping wires and keeps the longest straight', () => {
    const bows = wireBows([wire('short', 0, 0, 4, 0), wire('long', 0, 0, 15, 0)]);
    expect(bows.has('long')).toBe(false);
    expect(bows.get('short')).toBe(WIRE_BOW);
  });

  it('puts a third wire on the other side and the bend does not depend on which end is first', () => {
    const bows = wireBows([wire('a', 0, 0, 10, 0), wire('b', 8, 0, 2, 0), wire('c', 1, 0, 9, 0)]);
    expect(bows.get('c')).toBe(WIRE_BOW);
    expect(bows.get('b')).toBe(-WIRE_BOW);
    const mid = wireMid(wire('b', 8, 0, 2, 0), bows.get('b'));
    const flipped = wireMid(wire('b', 2, 0, 8, 0), bows.get('b'));
    expect(mid).toEqual(flipped);
  });

  it('ignores wires to instrument terminals', () => {
    const w = wire('t', 0, 0, 10, 0);
    w.a = { x: 0, y: 0, on: 'psu.pos' };
    expect(wireBows([w, wire('h', 0, 0, 10, 0)]).size).toBe(0);
  });
});

describe('wirePath', () => {
  it('draws a bent wire as a curve through its bent middle', () => {
    expect(wirePath(wire('w', 0, 0, 4, 0))).toBe('M0 0 L4 0');
    expect(wirePath(wire('w', 0, 0, 4, 0), 0.5)).toBe('M0 0 Q2 1 4 0');
  });
});
