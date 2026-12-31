import { expect, test } from 'vitest';
import { bodyOf, boxDrawing, drawingSvg, readDrawing } from './draw';

test('a drawing written as SVG and read again is the same', () => {
  const d = boxDrawing([{ num: '1', name: 'IN', side: 'l' }, { num: '2', name: 'OUT <', side: 'r' }, { num: '3', name: 'VCC', side: 't' }, { num: '4', name: 'GND', side: 'b' }]);
  d.shapes.push({ kind: 'circle', at: { x: 1, y: 0.5 }, r: 0.5, fill: true }, { kind: 'text', at: { x: 0, y: 0 }, text: 'A & B', size: 0.6, anchor: 'middle' });
  const back = readDrawing(drawingSvg(d), Object.fromEntries(d.pins.map((p) => [p.num, p.at])), (n) => d.pins.find((p) => p.num === n)!.name);
  expect(back).toEqual(d);
  expect(d.pins.every((p) => p.at.every(Number.isInteger))).toBe(true);
  const [x0, y0, x1, y1] = bodyOf(d);
  expect(x1 - x0).toBeGreaterThanOrEqual(4);
  expect(y1 - y0).toBeGreaterThanOrEqual(3);
});
