import { beforeEach, describe, expect, it } from 'vitest';
import { FORMAT, FileError, MAX_SIDE, MergeError, VERSION, autosave, baseName, mergeBoard, mergeDocs, mergeSchematic, parse, restoreAutosave, serialize } from './files';
import { encode, decode } from './share';
import { EXAMPLES } from './examples';
import { empty, emptyDoc, emptySch, type Doc } from './circuit';
import { groups, schNets } from './schematic/netlist';
import { boardOf, schematicOf } from './testboard';

const LED = 'LED with resistor', SCOPE = 'Signal generator and oscilloscope (RC filter)';
const doc = (name = LED): Doc => ({ pcb: boardOf(name), sch: schematicOf(name) });

describe('project files', () => {
  it('serialize → parse gives the same project, for every example', () => {
    for (const ex of EXAMPLES) {
      const d: Doc = { pcb: boardOf(ex.name), sch: ex.sch ? schematicOf(ex.name) : emptySch() };
      const text = serialize(d, ex.name);
      const file = JSON.parse(text);
      expect(file.format).toBe(FORMAT);
      expect(file.version).toBe(VERSION);
      expect(parse(text)).toEqual(decode('#' + encode(d)));
      expect(parse(text), ex.name).toEqual(d);
    }
  });

  it('reads a bare project object too', () => {
    expect(parse(JSON.stringify(doc()))).toEqual(doc());
  });

  it('refuses files that are not projects with a message', () => {
    const bad = ['', 'hello', '{', '[1,2]', 'null', '42', '{"format":"other","doc":{}}', `{"format":"${FORMAT}","version":1}`];
    for (const text of bad) expect(() => parse(text), text).toThrow(FileError);
    expect(() => parse(JSON.stringify({ format: FORMAT, version: VERSION + 1, doc: doc() }))).toThrow(/newer version/);
  });

  it('cleans what a file holds: unknown parts, bad values, broken cables and tracks are dropped', () => {
    const d = doc() as any, before = doc();
    d.pcb.parts.splice(9, 0, { id: 'evil', type: '__proto__', x: 1, y: 1, rot: 0, p: {} }, { id: 'R2', type: 'resistor', x: 3, y: 12, rot: 0, p: { resistance: -5 } });
    d.pcb.wires.push(null, 'x', { id: 'w9', a: { x: 999, y: 999 }, b: { x: 1, y: 1 }, color: 'url(javascript:1)' });
    d.pcb.pcb.tracks.push(null, { id: 't98', layer: 'Z', w: 1, a: { x: 0, y: 0 }, b: { x: 1, y: 1 } }, { id: 't99', layer: 'B', w: 'x', a: { x: 0 }, b: {} });
    const back = parse(JSON.stringify(d)).pcb;
    expect(back.parts.map((p) => p.id)).toEqual(['BT1', 'R1', 'D1', 'J1', 'R2']);
    expect(back.parts[4].p.resistance).toBe(330); // the default
    expect(back.wires).toEqual(before.pcb.wires);
    expect(back.pcb!.tracks).toEqual(before.pcb.pcb!.tracks);
  });

  it('file names', () => {
    expect(baseName('My LED.pcb.json')).toBe('My LED');
    expect(baseName('a/b:c*?.json')).toBe('a-b-c-');
    expect(baseName('   ')).toBe('board');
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

  it('brings back the last project, not garbage', () => {
    expect(restoreAutosave()).toBeNull();
    autosave(doc());
    expect(restoreAutosave()).toEqual(doc());
    // An emptied project comes back empty: only a browser with nothing saved starts with the example.
    autosave(emptyDoc());
    expect(restoreAutosave()).toEqual(emptyDoc());
    localStorage.setItem('pcb-autosave', '{oops');
    expect(restoreAutosave()).toBeNull();
  });
});

describe('inserting a project into the open one', () => {
  it('puts the board on the right of the open one, renaming what has the same name', () => {
    const base = boardOf(LED), extra = boardOf(LED), m = mergeBoard(base, extra);
    expect(m.parts.length).toBe(base.parts.length * 2);
    for (const list of [m.parts, m.wires, m.pcb!.tracks, m.pcb!.nets, m.pcb!.zones]) expect(new Set(list.map((p) => p.id)).size).toBe(list.length);
    expect(new Set(m.pcb!.nets.map((n) => n.name)).size).toBe(m.pcb!.nets.length);
    expect(m.pcb!.w).toBe(base.pcb!.w + extra.pcb!.w);
    // Every inserted part keeps its place on its half of the board, and its net its pins.
    extra.parts.forEach((p, k) => expect(m.parts[base.parts.length + k].x).toBe(p.x + base.pcb!.w));
    expect(m.pcb!.nets.at(-1)!.pins).toEqual(['D2.a', 'R2.b']);
    // The originals are untouched.
    expect(base).toEqual(boardOf(LED));
  });

  it('follows renamed instruments with the cables on their terminals', () => {
    const base = boardOf(SCOPE), m = mergeBoard(base, boardOf(SCOPE)), ids = new Set(m.parts.map((p) => p.id));
    for (const w of m.wires) for (const e of [w.a, w.b]) expect(ids.has(e.on!.split('.')[0])).toBe(true);
    const added = m.wires.slice(base.wires.length);
    expect(added.length).toBeGreaterThan(0);
    for (const w of added) expect(base.parts.some((p) => p.id === w.a.on!.split('.')[0])).toBe(false);
  });

  it('the schematic goes beside the open one with its own nets', () => {
    const base = schematicOf(LED), m = mergeSchematic(base, schematicOf(LED));
    expect(m.parts.length).toBe(6);
    const nets = groups(schNets(m, m.sch!));
    expect(nets).toContainEqual(['D1.a', 'R1.b']);
    expect(nets).toContainEqual(['D2.a', 'R2.b']);
  });

  it('into an empty project keeps the inserted one as it is', () => {
    expect(mergeDocs(emptyDoc(), doc())).toEqual(doc());
  });

  it('refuses a board wider than fits', () => {
    const base = boardOf(LED);
    base.pcb!.w = MAX_SIDE - 2;
    expect(() => mergeBoard(base, boardOf(LED))).toThrow(MergeError);
    expect(mergeBoard(base, empty())).toBe(base);
  });
});
