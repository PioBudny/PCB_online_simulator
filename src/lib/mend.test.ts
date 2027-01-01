// The "Fix it" buttons of problems: what they would change puts the problem right.
import { describe, expect, it } from 'vitest';
import { emptyDoc, type Circuit, type PartInst } from './circuit';
import { diagnose, fixtures, joined, simulate } from './testboard';
import { drcMessages } from './pcb/drc-text';
import { placeInside } from './mend';
import { area } from './place';
import { mm } from './pcb/types';

const part = (id: string, type: string, x: number, y: number, p = {}): PartInst => ({ id, type, x, y, rot: 0, p });
const board = (...parts: PartInst[]): Circuit => ({ ...emptyDoc().pcb, parts });

describe('problems put right with one click', () => {
  it('an LED with too small a resistor: the resistor gets the value', () => {
    const c = joined(fixtures.led()), r = c.parts.find((p) => p.type === 'resistor')!, led = c.parts.find((p) => p.type === 'led')!;
    r.p.resistance = 47;
    const m = diagnose(c, simulate(c)).find((x) => x.part === led.id && x.mend)?.mend;
    expect(m).toMatchObject({ kind: 'set', part: r.id });
    if (m?.kind !== 'set') return;
    Object.assign(r.p, m.p);
    expect(diagnose(c, simulate(c)).filter((x) => x.part === led.id)).toEqual([]);
  });

  it('a thin track, a small via and a part over the edge', () => {
    const c = board(part('R1', 'resistor', -2, 5));
    const r = c.pcb!.rules;
    c.pcb!.tracks.push({ id: 't1', layer: 'F', a: { x: 10, y: 10 }, b: { x: 14, y: 10 }, w: mm(r.min / 2) });
    c.pcb!.vias.push({ id: 'v1', x: 14, y: 10, d: mm(0.3), h: mm(0.1) } as never);
    const all = () => drcMessages(JSON.parse(JSON.stringify(c)) as Circuit);
    const of = (rule: string) => all().find((m) => m.rule === rule)?.mend;
    const w = of('width'), v = of('drill');
    expect(w).toMatchObject({ kind: 'width', track: 't1' });
    expect(v).toMatchObject({ kind: 'via', via: 'v1' });
    if (w?.kind === 'width') c.pcb!.tracks[0].w = mm(w.w);
    if (v?.kind === 'via') Object.assign(c.pcb!.vias[0], { d: mm(v.d), h: mm(v.h) });
    expect(of('outside')).toEqual({ kind: 'inside', part: 'R1' });
    c.parts[0] = placeInside(c, c.parts[0])!;
    expect(area(c.parts[0]).x0).toBeGreaterThan(0);
    for (const rule of ['width', 'drill', 'ring', 'outside']) expect(of(rule), rule).toBeUndefined();
  });
});
