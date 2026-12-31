import { expect, test } from 'vitest';
import { emptyPcb } from './pcb/types';
import type { Circuit } from './circuit';
import { area, boardRect, nearestFree } from './place';

test('a part that has to make room stays on the board', () => {
  const c: Circuit = { parts: [{ id: 'R1', type: 'resistor', x: 3, y: 1, rot: 0, p: { r: 1000 }, fp: 'R_0805' }, { id: 'R2', type: 'resistor', x: 3, y: 2.2, rot: 0, p: { r: 1000 }, fp: 'R_0805' }], wires: [], pcb: emptyPcb(12, 12) } as Circuit;
  const at = nearestFree(c, { ...c.parts[0], y: 1.9 }, 6)!, b = area(at), board = boardRect(c);
  expect(b.y0).toBeGreaterThanOrEqual(board.y0);
  expect(b.x0).toBeGreaterThanOrEqual(board.x0);
});
