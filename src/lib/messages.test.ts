import { describe, it, expect } from 'vitest';
import { burnt } from './messages';
import { decode, encode } from './share';
import { emptyDoc, emptySch, syncEnds, terminal, type Circuit, type Doc } from './circuit';
import { READY, diagnose, fixtures, joined, part, sent, simulate, wire } from './testboard';

const msgs = (c: Circuit) => diagnose(c, simulate(c)).map((m) => m.text).join('\n');

describe('diagnostics', () => {
  it('correct LED circuit: no messages', () => {
    expect(diagnose(fixtures.led(), simulate(fixtures.led()))).toEqual([]);
  });
  for (const ex of READY)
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
    expect(msgs(c)).toMatch(/on the same net/);
  });
  it('battery short', () => {
    const c = fixtures.led();
    c.wires.push(wire('w3', 3, 0, 3, 1));
    expect(msgs(c)).toMatch(/short circuit/);
  });
  it('every message names the part or wire it is about', () => {
    const c = fixtures.led();
    c.wires.push(wire('w3', 3, 4, 7, 4)); // LED straight on the supply: burnt
    c.parts.push(part('z', 'buzzer', 20, 5)); // on nothing
    const all = diagnose(c, simulate(c));
    expect(all.length).toBeGreaterThan(1);
    for (const m of all) expect(m.part ?? m.wire).toBeTruthy();
    expect(all.some((m) => m.part === 'z')).toBe(true);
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
});

describe('terminals', () => {
  it('moving or rotating an instrument moves its wire ends; deleting it removes them', () => {
    const c = structuredClone(fixtures.filter());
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
    expect(c.wires.length).toBeGreaterThan(0);
  });
  it('instrument terminals are not legs: no diagnostics for them', () => {
    expect(msgs(structuredClone(fixtures.filter()))).toBe('');
  });
});

describe('link', () => {
  const doc = (pcb: Circuit): Doc => ({ pcb, sch: emptySch() });
  it('save and load a circuit', () => {
    const d = decode(encode(doc(joined(fixtures.led()))));
    expect(d.pcb.parts.map((p) => [p.id, p.x, p.p])).toEqual(joined(fixtures.led()).parts.map((p) => [p.id, p.x, p.p]));
    expect(decode('#' + encode(d))).toEqual(d);
  });
  it('link cannot smuggle unknown values', () => {
    const c = joined(fixtures.led());
    c.parts[2].p.color = '<script>';
    c.parts[1].p.resistance = 1e12; // out of range
    const back = sent(c);
    expect(back.parts[2].p.color).toBe('red');
    expect(back.parts[1].p.resistance).toBe(330);
    c.parts[1].p.resistance = 4750; // any value in range is fine
    expect(sent(c).parts[1].p.resistance).toBe(4750);
  });
  it('link: duplicate ids', () => {
    const c = joined(fixtures.led());
    c.parts.push(part('r', 'resistor', 90, 5));
    expect(sent(c).parts.map((p) => p.id).filter((id) => /^r/.test(id))).toEqual(['r', 'r_2']);
  });
  it('link: cables follow the instrument; those of unknown terminals are dropped', () => {
    const c = fixtures.filter(), ids = c.wires.map((w) => w.id);
    c.wires.push({ ...c.wires[0], id: 'x1', a: { x: 0, y: 0, on: 'gen.nope' } }, { ...c.wires[0], id: 'x2', a: { x: 0, y: 0, on: 'ghost.out' } });
    expect(sent(c).wires.map((w) => w.id)).toEqual(ids);
  });
  it('broken link gives an empty project', () => {
    expect(decode('#śmieci')).toEqual(emptyDoc());
  });
});
