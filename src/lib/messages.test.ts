import { describe, it, expect } from 'vitest';
import { burnt, diagnose } from './messages';
import { simulate } from './simulate';
import { EXAMPLES, fixtures, lead, part, wire } from './examples';
import { decode, encode } from './share';
import { syncEnds, terminal, type Circuit } from './circuit';
import { BEHIND } from './place';

const msgs = (c: Circuit) => diagnose(c, simulate(c)).map((m) => m.text).join('\n');

describe('diagnostics', () => {
  it('correct LED circuit: no messages', () => {
    expect(diagnose(fixtures.led(), simulate(fixtures.led()))).toEqual([]);
  });
  for (const ex of EXAMPLES)
    it(`example "${ex.name}" is correct`, () => expect(msgs(ex.circuit())).toBe(''));
  it('burnt LED', () => {
    const c = fixtures.led();
    c.wires.push(wire('w3', 3, 4, 7, 4));
    expect(msgs(c)).toMatch(/burnt out/);
    expect(diagnose(c, simulate(c)).find((m) => /burnt/.test(m.text))?.part).toBe('d'); // shown in the LED's tip
  });
  it('reversed LED', () => {
    const c = fixtures.led();
    c.parts[2] = part('d', 'led', 8, 7, {}, 2);
    expect(msgs(c)).toMatch(/reversed/);
  });
  it('both legs in one strip', () => {
    const c = fixtures.led();
    c.parts[2] = part('d', 'led', 7, 5, {}, 1);
    expect(msgs(c)).toMatch(/same strip/);
  });
  it('battery short', () => {
    const c = fixtures.led();
    c.wires.push(wire('w3', 3, 0, 3, 1));
    expect(msgs(c)).toMatch(/short circuit/);
  });
  it('two things in one hole', () => {
    const c = fixtures.led();
    c.wires.push(wire('w3', 3, 5, 3, 0));
    expect(msgs(c)).toMatch(/Hole C4 holds two things/);
    expect(diagnose(c, simulate(c))[0].part).toBe('r');
  });
  it('every message names the part or wire it is about', () => {
    const c = fixtures.led();
    c.wires.push(wire('w3', 3, 4, 7, 4)); // LED straight on the supply: burnt
    c.wires.push(wire('w4', 3, 5, 3, 0)); // a second thing in the resistor's hole
    const all = diagnose(c, simulate(c));
    expect(all.length).toBeGreaterThan(1);
    for (const m of all) expect(m.part ?? m.wire).toBeTruthy();
    expect(all.find((m) => /Hole C4/.test(m.text))).toMatchObject({ part: 'r', wire: 'w4' });
    expect(burnt(c, simulate(c))).toEqual(new Set(['d']));
  });
  it('battery short names the shorting wire', () => {
    const c = fixtures.led();
    c.wires.push(wire('w3', 3, 0, 3, 1));
    expect(diagnose(c, simulate(c)).find((m) => /short circuit/.test(m.text))).toMatchObject({ part: 'bat', wire: 'w3', level: 'error' });
  });
  it('a resistor far over its rating burns', () => {
    const c = fixtures.led();
    c.parts[1].p.resistance = 47; // 9 V across 47 Ω once the LED is bridged: about 1.7 W
    c.wires.push(wire('w3', 7, 4, 3, 1));
    const r = simulate(c);
    expect(diagnose(c, r).find((m) => m.part === 'r')).toMatchObject({ level: 'error', text: expect.stringMatching(/burning/) });
    expect(burnt(c, r).has('r')).toBe(true);
  });
  it('leg off the board', () => {
    const c = fixtures.led();
    c.parts[1] = part('r', 'resistor', 28, 5);
    expect(msgs(c)).toMatch(/not in a hole/);
  });
});

describe('terminals', () => {
  it('moving or rotating an instrument moves its wire ends; deleting it removes them', () => {
    const c = structuredClone(fixtures.filter);
    const w = c.wires.find((x) => x.a.on === 'gen.out')!;
    const before = { x: w.a.x, y: w.a.y };
    c.parts[0].x += 2;
    syncEnds(c);
    expect(w.a).toMatchObject({ x: before.x + 2, y: before.y });
    c.parts[0].rot = 1;
    syncEnds(c);
    expect(w.a).toMatchObject(terminal(c, 'gen.out')!.pos);
    c.parts = c.parts.filter((p) => p.id !== 'osc');
    syncEnds(c);
    expect(c.wires.some((x) => [x.a.on, x.b.on].some((o) => o?.startsWith('osc.')))).toBe(false);
    expect(c.wires.length).toBe(3);
  });
  it('instrument terminals are not legs: no diagnostics for them', () => {
    expect(msgs(structuredClone(fixtures.filter))).toBe('');
  });
});

describe('link', () => {
  it('save and load a circuit', () => {
    expect(decode('#' + encode(fixtures.led()))).toEqual(fixtures.led());
  });
  it('link cannot smuggle unknown values', () => {
    const c = fixtures.led();
    c.parts[2].p.color = '<script>';
    c.parts[1].p.resistance = 1e12; // out of range
    const back = decode(encode(c));
    expect(back.parts[2].p.color).toBe('red');
    expect(back.parts[1].p.resistance).toBe(330);
    c.parts[1].p.resistance = 4750; // any value in range is fine
    expect(decode(encode(c)).parts[1].p.resistance).toBe(4750);
  });
  it('link: duplicate ids and an off-board wire', () => {
    const c = fixtures.led();
    c.parts.push(part('r', 'resistor', 10, 5));
    c.wires.push(wire('r', 3, 3, 3, 2));
    const back = decode(encode(c));
    expect(back.parts.map((p) => p.id)).toEqual(['bat', 'r', 'd', 'r_2']);
    expect(back.wires.length).toBe(4);
  });
  it('link from before the battery had terminals: its leads go to the rail holes it stood in', () => {
    const old = { parts: [part('bat', 'battery', 1, 0), part('r', 'resistor', 3, 5)], wires: [wire('w1', 2, 0, 3, 3)] };
    const back = decode(encode(old));
    expect(back.parts[0]).toMatchObject({ id: 'bat', y: BEHIND });
    expect(back.wires.slice(1)).toEqual([
      { id: 'bat-pos', a: { ...terminal(back, 'bat.pos')!.pos, on: 'bat.pos' }, b: { x: 1, y: 0 }, color: 'red' },
      { id: 'bat-neg', a: { ...terminal(back, 'bat.neg')!.pos, on: 'bat.neg' }, b: { x: 1, y: 1 }, color: 'black' },
    ]);
  });
  it('link: wires on instrument terminals follow the instrument; unknown terminals are dropped', () => {
    const c = structuredClone(fixtures.filter);
    c.wires.push(lead('x1', 'gen.nope', 3, 3, 'red'), lead('x2', 'ghost.out', 4, 3, 'red'));
    const back = decode(encode(c));
    expect(back.wires.map((w) => w.id)).toEqual(c.wires.slice(0, -2).map((w) => w.id));
    expect(back).toEqual(fixtures.filter);
  });
  it('broken link gives an empty circuit', () => {
    expect(decode('#śmieci')).toEqual({ parts: [], wires: [] });
  });
});
