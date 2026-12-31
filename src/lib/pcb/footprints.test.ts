// Surface-mount cases: their pads belong to pins, do not touch each other, and the part's body is where they are.
import { describe, expect, it } from 'vitest';
import { PARTS, PART } from '../parts';
import { emptySch, newPart } from '../circuit';
import { mm, emptyPcb } from './types';
import { bodyBox, footprintsOf, offBoard, smdOf } from './footprints';
import { placeNew } from '../place';

const list = PARTS.filter((d) => !offBoard(d.type));
describe('footprints', () => {
  it('every pin has a pad, and pads of different pins keep 0.15 mm apart', () => {
    for (const d of list) for (const f of footprintsOf(d.type).slice(1)) {
      const name = `${d.type} ${f.id}`;
      expect(new Set(f.pads.map((p) => p.pin)), name).toEqual(new Set(d.pins.map((p) => p.id)));
      f.pads.forEach((a, i) => f.pads.slice(0, i).forEach((b) => {
        if (a.pin === b.pin) return;
        const gap = Math.max(Math.abs(a.x - b.x) - (a.w + b.w) / 2, Math.abs(a.y - b.y) - (a.h + b.h) / 2);
        expect(gap, `${name}: ${a.pin}–${b.pin}`).toBeGreaterThanOrEqual(mm(0.15));
      }));
    }
  });
  it('the box of a case holds its body and pads, and little more', () => {
    for (const d of list) for (const f of footprintsOf(d.type).slice(1)) {
      const b = bodyBox({ id: 'X1', type: d.type, x: 0, y: 0, rot: 0, p: { ...d.defaults }, fp: f.id });
      b.forEach((v, k) => expect(Math.abs(v - f.box[k]), `${d.type} ${f.id} ${b} | ${f.box}`).toBeLessThan(0.35));
    }
  });
  it('most basic parts and chips come surface-mount; connectors and modules do not', () => {
    for (const t of ['resistor', 'capacitor', 'electrolytic', 'led', 'diode', 'transistor', 'ne555', 'button', 'potentiometer', 'crystal']) expect(smdOf(t, PART[t].defaults), t).toBeTruthy();
    for (const t of ['screw2', 'header4', 'nano', 'lcd', 'relay']) expect(smdOf(t, PART[t].defaults), t).toBeUndefined();
    expect(smdOf('resistor', { resistance: 330 })).toBe('1206');
    expect(smdOf('resistor', { resistance: 10e3 })).toBe('0805');
    expect(smdOf('electrolytic', { capacitance: 1e-3 })).toBe('CAN-10');
  });
  it('a new part takes its surface-mount case when asked; on a one-sided board it goes where the copper is', () => {
    const c = { ...emptySch(), sch: undefined, pcb: emptyPcb() };
    expect(placeNew(c, 'resistor', {}, true).fp).toBe('1206');
    expect(placeNew(c, 'resistor').fp).toBeUndefined();
    expect(placeNew({ ...c, pcb: emptyPcb(20, 20, 1) }, 'resistor', {}, true).side).toBe('b');
    expect(newPart(c, 'resistor', 0, 0).fp).toBeUndefined();
  });
});
