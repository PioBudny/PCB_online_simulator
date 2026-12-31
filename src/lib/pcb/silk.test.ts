import { describe, expect, it } from 'vitest';
import type { PartInst } from '../circuit';
import { PART } from '../parts';
import { area } from '../place';
import { standardTurn } from './footprints';
import { marksOf } from './silk';

const at = (type: string, fp: string | undefined, rot = 0, side?: 'b'): PartInst => ({ id: 'X1', type, x: 20, y: 20, rot, p: { ...PART[type].defaults }, ...(fp && { fp }), ...(side && { side }) });

describe('how a part is turned', () => {
  // As the pads lie in KiCad's own footprints: pin 1 at the top left of a chip, the cathode of a diode at the left.
  it('counts from the case in KiCad’s library', () => {
    expect(standardTurn(at('resistor', '0805'))).toBe(0);
    expect(standardTurn(at('resistor', '0805', 1))).toBe(270);
    expect(standardTurn(at('led', '0603'))).toBe(180);
    expect(standardTurn(at('ne555', 'SOIC'))).toBe(90);
    expect(standardTurn(at('ne555', 'SOIC', 1))).toBe(0);
    expect(standardTurn(at('transistor', 'SOT-23', 0, 'b'))).toBe(90);
    expect(standardTurn(at('ne555', undefined))).toBe(0);
  });
});
describe('marks on the print', () => {
  it('a diode has a bar at its cathode and a plus at its anode', () => {
    for (const fp of [undefined, '0603']) for (const rot of [0, 1, 2, 3]) {
      const p = at('led', fp, rot), marks = marksOf(p);
      expect(marks.length).toBe(4);
      const a = area(p);
      for (const l of marks) expect(l.every((q) => q.x > a.x0 && q.x < a.x1 && q.y > a.y0 && q.y < a.y1)).toBe(false);
    }
    expect(marksOf(at('electrolytic', undefined)).length).toBe(2);
  });
  it('a chip has one at pin 1, a resistor none', () => {
    expect(marksOf(at('ne555', 'SOIC')).length).toBe(1);
    expect(marksOf(at('resistor', '0805'))).toEqual([]);
    expect(marksOf(at('button', undefined))).toEqual([]);
  });
});
