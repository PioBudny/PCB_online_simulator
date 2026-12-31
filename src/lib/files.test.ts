import { beforeEach, describe, expect, it } from 'vitest';
import { FORMAT, FileError, MergeError, VERSION, autosave, baseName, mergeCircuit, parse, restoreAutosave, serialize } from './files';
import { encode, decode } from './share';
import { EXAMPLES, fixtures } from './examples';
import { syncSchematic } from './schematic/layout';
import { MAX_BOARDS, boardsOf } from './board';
import { empty } from './circuit';

describe('circuit files', () => {
  it('serialize → parse gives the same circuit, for every example', () => {
    for (const ex of EXAMPLES) {
      const c = ex.circuit();
      const text = serialize(c, ex.name);
      const file = JSON.parse(text);
      expect(file.format).toBe(FORMAT);
      expect(file.version).toBe(VERSION);
      expect(text).toContain('\n  "circuit": {'); // pretty
      expect(parse(text)).toEqual(decode('#' + encode(c)));
      expect(parse(text)).toEqual(c);
    }
  });

  it('keeps the schematic and extra boards', () => {
    const c = fixtures.led();
    c.sch = syncSchematic(c)!;
    c.boards = [{ x: 0, y: 0 }, { x: 33, y: 0 }];
    const back = parse(serialize(c));
    expect(back.sch).toEqual(c.sch);
    expect(back.boards).toEqual(c.boards);
  });

  it('reads a bare circuit object too', () => {
    const c = fixtures.led();
    expect(parse(JSON.stringify(c))).toEqual(c);
  });

  it('refuses files that are not circuits with a message', () => {
    const bad = ['', 'hello', '{', '[1,2]', 'null', '42', '{"format":"other","circuit":{"parts":[],"wires":[]}}', '{"parts":3,"wires":[]}', `{"format":"${FORMAT}","version":1}`];
    for (const text of bad) expect(() => parse(text), text).toThrow(FileError);
    expect(() => parse(JSON.stringify({ format: FORMAT, version: VERSION + 1, circuit: fixtures.led() }))).toThrow(/newer version/);
  });

  it('cleans what a file holds: unknown parts, bad values and broken wires are dropped', () => {
    const c = fixtures.led() as unknown as { parts: object[]; wires: unknown[] };
    c.parts.push({ id: 'evil', type: '__proto__', x: 1, y: 1, rot: 0, p: {} }, { id: 'r2', type: 'resistor', x: 3, y: 12, rot: 0, p: { resistance: -5 } });
    c.wires.push(null, 'x', { id: 'w9', a: { x: 999, y: 999 }, b: { x: 1, y: 1 }, color: 'url(javascript:1)' });
    const back = parse(JSON.stringify(c));
    expect(back.parts.map((p) => p.id)).toEqual(['bat', 'r', 'd', 'r2']);
    expect(back.parts[3].p.resistance).toBe(330); // the default
    expect(back.wires.map((w) => w.id)).toEqual(['bp', 'bn', 'w1', 'w2']);
  });

  it('file names', () => {
    expect(baseName('My LED.circuit.json')).toBe('My LED');
    expect(baseName('a/b:c*?.json')).toBe('a-b-c-');
    expect(baseName('   ')).toBe('circuit');
  });
});

describe('autosave', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    globalThis.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
      key: () => null,
      length: 0,
    } as Storage;
  });

  it('brings back the last circuit, not an empty one or garbage', () => {
    expect(restoreAutosave()).toBeNull();
    autosave(fixtures.led());
    expect(restoreAutosave()).toEqual(fixtures.led());
    // An emptied board comes back empty: only a browser with nothing saved starts with the example.
    autosave({ parts: [], wires: [] });
    expect(restoreAutosave()).toEqual({ parts: [], wires: [] });
    localStorage.setItem('breadboard-autosave', '{oops');
    expect(restoreAutosave()).toBeNull();
  });
});

const ex = (name: string) => EXAMPLES.find((e) => e.name.startsWith(name))!.circuit();

describe('mergeCircuit', () => {
  it('puts the inserted circuit on a new board to the right, renaming taken ids', () => {
    const base = ex('LED with resistor');
    const extra = ex('LED with resistor');
    const m = mergeCircuit(base, extra);
    expect(m.parts.length).toBe(base.parts.length * 2);
    expect(m.wires.length).toBe(base.wires.length * 2);
    expect(new Set(m.parts.map((p) => p.id)).size).toBe(m.parts.length);
    expect(new Set(m.wires.map((w) => w.id)).size).toBe(m.wires.length);
    const boards = boardsOf(m);
    expect(boards.length).toBe(2);
    expect(boards[1].x).toBeGreaterThan(boards[0].x + 30);
    expect(boards[1].y).toBe(boards[0].y);
    // Every inserted part keeps its place on its board.
    const dx = boards[1].x - boards[0].x;
    extra.parts.forEach((p, k) => expect(m.parts[base.parts.length + k].x).toBe(p.x + dx));
    // The originals are untouched.
    expect(base.parts.length).toBe(extra.parts.length);
  });

  it('follows renamed instruments with the wires on their terminals', () => {
    const base = ex('Signal generator and oscilloscope');
    const m = mergeCircuit(base, ex('Signal generator and oscilloscope'));
    const ids = new Set(m.parts.map((p) => p.id));
    for (const w of m.wires) for (const e of [w.a, w.b]) if (e.on) expect(ids.has(e.on.split('.')[0])).toBe(true);
    const added = m.wires.slice(base.wires.length).filter((w) => w.a.on || w.b.on);
    expect(added.length).toBeGreaterThan(0);
    for (const w of added) expect(base.parts.some((p) => p.id === (w.a.on ?? w.b.on)!.split('.')[0])).toBe(false);
  });

  it('into an empty circuit keeps the inserted one as it is', () => {
    const extra = ex('LED with resistor');
    const m = mergeCircuit(empty(), extra);
    expect(m.parts).toEqual(extra.parts);
    expect(m.boards).toBeUndefined();
  });

  it('refuses more boards than fit', () => {
    const base = { ...ex('LED with resistor'), boards: Array.from({ length: MAX_BOARDS }, (_, k) => ({ x: k * 33, y: 0 })) };
    expect(() => mergeCircuit(base, ex('LED with resistor'))).toThrow(MergeError);
  });
});
