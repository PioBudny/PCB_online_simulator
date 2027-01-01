import { beforeEach, describe, expect, it } from 'vitest';
import { FORMAT, FileError, MAX_SIDE, MergeError, VERSION, autosave, baseName, mergeBoard, mergeDocs, mergeSchematic, parse, readFile, restoreAutosave, serialize } from './files';
import { encode, decode } from './share';
import { EXAMPLES } from './examples';
import { empty, emptyDoc, emptySch, type Doc } from './circuit';
import { groups, schNets } from './schematic/netlist';
import { classOf } from './pcb/types';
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

  it('a board as large as the import takes opens again from its file', async () => {
    const d = emptyDoc(), b = d.pcb.pcb!;
    (b.w = 200), (b.h = 200);
    for (let n = 0; n < 20_000; n++) { const x = 1 + (n % 190) + 0.1234, y = 1 + Math.floor(n / 190) + 0.5678; b.tracks.push({ id: `t${n + 1}`, layer: 'F', w: 0.0984, a: { x, y }, b: { x: x + 0.5, y } }); }
    for (let n = 0; n < 5000; n++) b.vias.push({ id: `v${n + 1}`, x: 1.1234 + (n % 190), y: 120.5678 + Math.floor(n / 190), d: 0.315, h: 0.1575 });
    const back = (await readFile(new Blob([serialize(d)]))).pcb.pcb!;
    expect([back.tracks.length, back.vias.length]).toEqual([20_000, 5000]);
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

  it('classes of the same id stay apart, with the distances between them', () => {
    const base = boardOf(LED), extra = boardOf(LED), k = { track: 2, via: 0.8, drill: 0.4 };
    base.pcb!.classes = [{ ...k, id: 'k1', name: 'Thin', clear: 0.15 }];
    extra.pcb!.classes = [{ ...k, id: 'k1', name: 'Mains', clear: 6 }, { ...k, id: 'hv', name: 'high voltage', clear: 1 }];
    extra.pcb!.between = [{ a: 'k1', b: '', clear: 8 }];
    base.pcb!.nets[0].cls = extra.pcb!.nets[0].cls = 'k1';
    const m = mergeBoard(base, extra).pcb!, n = base.pcb!.nets.length;
    expect([classOf(m, m.nets[0]).clear, classOf(m, m.nets[n]).clear]).toEqual([0.15, 6]);
    expect(m.between).toEqual([{ a: m.nets[n].cls, b: '', clear: 8 }]);
    // The open board's high voltage is not loosened by the other one's.
    expect(classOf(m, { id: '', name: '', pins: [], cls: 'hv' }).clear).toBe(2.5);
    // The same project once more brings no new classes.
    expect(mergeBoard({ ...base, pcb: m }, extra).pcb!.classes).toHaveLength(m.classes!.length);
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
