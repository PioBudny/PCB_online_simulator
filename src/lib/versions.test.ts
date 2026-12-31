import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_SIZE, MAX_VERSIONS, Recorder, SPAN, dropOldest, keyOf, open, versions } from './versions';
import { autosave, restoreAutosave } from './files';
import { emptyDoc, newPart, type Doc } from './circuit';
import { decode, encode } from './share';
import { boardOf } from './testboard';

/** Room in the fake localStorage, in characters. */
let room = Infinity;
beforeEach(() => {
  room = Infinity;
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      const others = [...store].reduce((n, [o, t]) => n + (o === k ? 0 : t.length), 0);
      if (others + v.length > room) throw new Error('QuotaExceededError');
      store.set(k, v);
    },
  } as Storage;
});

/** A circuit with `n` resistors. */
function circuit(n: number): Doc {
  const c = emptyDoc();
  for (let k = 0; k < n; k++) c.pcb.parts.push(newPart(c.pcb, 'resistor', 1 + k, 5));
  return c;
}
const sizes = () => versions().map((v) => open(v).pcb.parts.length);

describe('version history', () => {
  it('keeps nothing until the circuit is changed, then also how it was opened', () => {
    const r = new Recorder();
    const led: Doc = decode(encode({ ...emptyDoc(), pcb: boardOf('LED with resistor') }));
    r.begin(led, 'lamp');
    r.record(structuredClone(led), 'lamp', 1000);
    expect(versions()).toEqual([]);
    const changed = structuredClone(led);
    changed.pcb.wires.pop();
    r.record(changed, 'lamp', 2000);
    expect(versions().map(open)).toEqual([changed, led]);
    expect(versions()[0]).toMatchObject({ name: 'lamp', time: 2000, key: keyOf(changed) });
  });

  it('brings a version up to date, and starts the next one after a while', () => {
    const r = new Recorder();
    r.begin(emptyDoc(), 'circuit');
    r.record(circuit(1), 'circuit', 1000);
    r.record(circuit(2), 'circuit', 2000);
    expect(sizes()).toEqual([2]);
    r.record(circuit(3), 'circuit', 1000 + SPAN);
    r.record(circuit(4), 'circuit', 2000 + SPAN);
    expect(sizes()).toEqual([4, 2]);
  });

  it('leaves the versions of the circuit before alone when another is opened or everything is deleted', () => {
    const r = new Recorder();
    r.begin(emptyDoc(), 'circuit');
    r.record(circuit(3), 'circuit', 1000);
    r.record(emptyDoc(), 'circuit', 1500);
    expect(sizes()).toEqual([3]);
    r.begin(emptyDoc(), 'circuit');
    r.record(circuit(1), 'circuit', 2000);
    expect(sizes()).toEqual([1, 3]);
    // Another tab adds its own.
    const other = new Recorder();
    other.begin(circuit(1), 'circuit');
    other.record(circuit(5), 'circuit', 3000);
    r.record(circuit(2), 'circuit', 4000);
    expect(sizes()).toEqual([2, 5, 3]);
  });

  it('keeps the same contents once', () => {
    const r = new Recorder();
    r.begin(emptyDoc(), 'circuit');
    r.record(circuit(2), 'circuit', 1000);
    r.begin(emptyDoc(), 'circuit');
    r.record(circuit(2), 'circuit', 2000); // New, then undo
    expect(sizes()).toEqual([2]);
  });

  it('drops the oldest versions over the limit or when the browser has no room; the autosave goes first', () => {
    const r = new Recorder();
    const add = (n: number) => (r.begin(emptyDoc(), 'circuit'), r.record(circuit(n), 'circuit', n * 1000));
    for (let n = 1; n <= MAX_VERSIONS + 2; n++) add(n % 25 ? n : 60);
    expect(versions()).toHaveLength(MAX_VERSIONS);
    expect(versions().reduce((n, v) => n + v.data.length, 0)).toBeLessThan(MAX_SIZE);
    room = JSON.stringify(versions()).length;
    add(70);
    expect(sizes()[0]).toBe(70);
    expect(versions().length).toBeLessThan(MAX_VERSIONS);
    autosave(circuit(80));
    expect(restoreAutosave()!.pcb.parts).toHaveLength(80);
    while (dropOldest());
    expect(versions()).toEqual([]);
  });

  it('ignores broken data', () => {
    localStorage.setItem('pcb-versions', '{oops');
    expect(versions()).toEqual([]);
    localStorage.setItem('pcb-versions', '[null, {"id": 1}, 5]');
    expect(versions()).toEqual([]);
  });
});
