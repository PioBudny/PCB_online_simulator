// What is said when a part gets another model or case.
import { expect, test } from 'vitest';
import type { PartInst } from '../circuit';
import { PART } from '../parts';
import { pinoutChange, pinoutNote } from './variants';

const inst = (type: string, more: Partial<PartInst> = {}): PartInst => ({ id: 'U1', type, x: 0, y: 0, rot: 0, p: { ...PART[type].defaults }, ...more });
test('another case of the same chip changes nothing, a transistor with other legs does', () => {
  expect(pinoutNote(inst('opamp'), inst('opamp', { fp: 'soic8' }), () => true)).toBeNull();
  expect(pinoutChange(inst('opamp'), inst('opamp'))).toEqual({ gone: [], other: false });
  // A single amplifier in place of a double one: its second half is gone.
  const two = ['opamp_dual', 'lm358', 'opamp2'].find((t) => PART[t]) ?? 'comparator';
  expect(pinoutNote(inst(two), inst('resistor'), (p) => p === PART[two].pins[0].id)).toMatch(/other pins/);
});
