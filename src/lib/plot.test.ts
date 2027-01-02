import { expect, it } from 'vitest';
import { curves } from './plot';

it('makes curves of the numbers that are printed, by name or by place', () => {
  expect(curves('19.9 cm\nnothing\n20.5 cm\n21')).toEqual([{ name: '1', values: [19.9, 20.5] }]);
  expect(curves('a: 1, b=-2\nb=3\n')).toEqual([{ name: 'a', values: [1, null] }, { name: 'b', values: [-2, 3] }]);
});
