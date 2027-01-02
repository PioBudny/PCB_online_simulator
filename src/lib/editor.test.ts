import { describe, expect, it } from 'vitest';
import { DOT_GAP, History, MAX_FLOW_DOTS, dotGaps } from './editor';

describe('current dot spacing', () => {
  it('about DOT_GAP apart, a whole number of gaps in each path', () => {
    const [wire, short] = dotGaps([{ length: 10 }, { length: 0.5 }]);
    expect(wire).toBeCloseTo(10 / Math.round(10 / DOT_GAP));
    expect(short).toBeCloseTo(0.5);
  });
  it('a big circuit gets wider spacing, so there are at most about MAX_FLOW_DOTS dots', () => {
    const paths = Array.from({ length: 50 }, () => ({ length: 60 }));
    const gaps = dotGaps(paths);
    const dots = paths.reduce((n, p, k) => n + p.length / gaps[k], 0);
    expect(dots).toBeLessThanOrEqual(MAX_FLOW_DOTS * 1.2);
    expect(dots).toBeGreaterThan(MAX_FLOW_DOTS * 0.8);
  });
});

describe('History', () => {
  it('undoes and redoes in order', () => {
    const h = new History();
    h.push('a'); // a -> b
    h.push('b'); // b -> c
    expect(h.canRedo).toBe(false);
    expect(h.undo('c')).toBe('b');
    expect(h.undo('b')).toBe('a');
    expect(h.undo('a')).toBeUndefined();
    expect(h.canUndo).toBe(false);
    expect(h.redo('a')).toBe('b');
    expect(h.redo('b')).toBe('c');
    expect(h.redo('c')).toBeUndefined();
    expect(h.undo('c')).toBe('b');
  });

  it('a new edit after undo clears the redo stack', () => {
    const h = new History();
    h.push('a');
    h.push('b');
    expect(h.undo('c')).toBe('b');
    expect(h.canRedo).toBe(true);
    h.push('b');
    expect(h.canRedo).toBe(false);
    expect(h.redo('x')).toBeUndefined();
    expect(h.undo('d')).toBe('b');
    expect(h.undo('b')).toBe('a');
  });

  it('keeps at most `limit` undo steps', () => {
    const h = new History(3);
    for (const s of ['1', '2', '3', '4', '5']) h.push(s);
    expect([h.undo('6'), h.undo('5'), h.undo('4'), h.undo('3')]).toEqual(['5', '4', '3', undefined]);
    expect([h.redo('3'), h.redo('4'), h.redo('5'), h.redo('6')]).toEqual(['4', '5', '6', undefined]);
  });

  it('keeps fewer steps of a large circuit, but always the last one', () => {
    const h = new History(50, 5);
    for (const s of ['aa', 'bb', 'cc', 'dddddddd']) h.push(s);
    expect([h.undo('e'), h.undo('d')]).toEqual(['dddddddd', undefined]);
    for (const s of ['aa', 'bb', 'cc']) h.push(s);
    expect([h.undo('e'), h.undo('d'), h.undo('c')]).toEqual(['cc', 'bb', undefined]);
  });
});
