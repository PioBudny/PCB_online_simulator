// Lengths shown and typed in mm or mils.
import { afterEach, expect, it } from 'vitest';
import { len, shown, typed, typedPlace, units } from './units.svelte';

afterEach(() => { units.mil = false; });
it('shows and reads mm and mils', () => {
  expect(len(0.254)).toBe('0.25 mm');
  expect(typed('10mil')).toBeCloseTo(0.254);
  expect(typed('0,3')).toBeCloseTo(0.3);
  expect(typed('0.1in')).toBeCloseTo(2.54);
  expect(typed('abc')).toBeNaN();
  units.mil = true;
  expect(shown(0.254)).toBe(10);
  expect(len(2.54)).toBe('100 mil');
  expect(typed('10')).toBeCloseTo(0.254);
  expect(typed('1 mm')).toBe(1);
});
it('reads places, also from the last one', () => {
  expect(typedPlace('10 20.5')).toEqual({ x: 10, y: 20.5, from: false });
  expect(typedPlace('@ 1,5; -2')).toEqual({ x: 1.5, y: -2, from: true });
  expect(typedPlace('100 mil 1 mm')).toEqual({ x: 2.54, y: 1, from: false });
  expect(typedPlace('5')).toBeNull();
});
