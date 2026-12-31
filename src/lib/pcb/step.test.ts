// The board as a STEP file: closed solids, parts by name in their places, copper on demand.
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { toBoard, type Circuit } from '../circuit';
import { part } from '../testboard';
import { EXAMPLES, example } from '../examples';
import { PART } from '../parts';
import { offBoard } from './footprints';
import { boardStep, type StepOptions } from './step';

const MM = 2.54;
/** Entities of a file by number: name and the rest. */
const read = (text: string) => new Map([...text.matchAll(/^#(\d+)=\(?([A-Z_0-9]+)(.*);$/gm)].map((m) => [+m[1], { name: m[2], rest: m[3] }]));
const refs = (t: string) => [...t.matchAll(/#(\d+)/g)].map((m) => +m[1]);
/** What is wrong with the solids: each edge must be walked once each way, each face have a bound, no number lack its entity. */
function faults(text: string) {
  const e = read(text), out: string[] = [];
  for (const [n, x] of e) for (const r of refs(x.rest)) if (!e.has(r)) out.push(`#${n} names #${r}`);
  for (const [n, x] of e) if (x.name === 'CLOSED_SHELL') {
    const walked = new Map<number, number[]>();
    for (const f of refs(x.rest)) for (const b of refs(e.get(f)!.rest).slice(0, -1)) for (const o of refs(e.get(refs(e.get(b)!.rest)[0])!.rest)) { const q = e.get(o)!.rest, k = refs(q)[0]; walked.set(k, [...(walked.get(k) ?? []), q.includes('.T.') ? 1 : -1]); }
    if ([...walked.values()].some((w) => w.length !== 2 || w[0] + w[1])) out.push(`#${n} is not closed`);
  }
  if (/NaN|undefined|Infinity/.test(text)) out.push('no number');
  return out;
}
const write = (name: string, c: Circuit, o: StepOptions = {}) => {
  const text = boardStep(c, { title: name, date: '2026-01-01T00:00:00', ...o });
  // STEP_OUT=<folder> keeps the files, to open them in a CAD program.
  if (process.env.STEP_OUT) mkdirSync(process.env.STEP_OUT, { recursive: true }), writeFileSync(`${process.env.STEP_OUT}/${name.replace(/\W+/g, '_')}.step`, text);
  return text;
};
const names = (text: string) => [...text.matchAll(/NEXT_ASSEMBLY_USAGE_OCCURRENCE\('\d+','([^']*)'/g)].map((m) => m[1]);

test('ready boards are made of closed solids, with its parts by name', async () => {
  for (const [k, x] of EXAMPLES.entries()) {
    if (k % 4 && !process.env.STEP_OUT) continue;
    const c = await example(x.name, 'pcb'), text = write(x.name, c, { copper: true });
    expect([x.name, faults(text)]).toEqual([x.name, []]);
    expect([x.name, names(text).filter((n) => n !== 'PCB' && !n.startsWith('Copper')).sort()]).toEqual([x.name, c.parts.filter((p) => !offBoard(p.type)).map((p) => p.id).sort()]);
  }
}, 60_000);

test('every part there is becomes closed solids', () => {
  const all = Object.keys(PART).filter((t) => !offBoard(t)), c: Circuit = { parts: all.map((t, k) => (part(`P${k}`, t, (k % 20) * 40 + 20, Math.floor(k / 20) * 40 + 20))), wires: [], pcb: { w: 840, h: Math.ceil(all.length / 20) * 40 + 20, layers: 2, tracks: [], vias: [], zones: [], nets: [] } } as unknown as Circuit;
  const text = write('all parts', c);
  expect(faults(text)).toEqual([]);
  expect(names(text).length).toBeGreaterThan(all.length * 0.95);
});

test('a part on the bottom, turned, has its pads where the board has them', () => {
  for (const side of [0, 1] as const) for (const rot of [0, 1, 2, 3]) {
    const p = { ...part('R1', 'resistor', 10, 8, {}, rot), ...(side && { side: 'b' }) } as Circuit['parts'][number];
    const e = read(boardStep({ parts: [p], wires: [], pcb: { w: 20, h: 16, layers: 2, tracks: [], vias: [], zones: [], nets: [] } } as unknown as Circuit));
    const [, to] = refs([...e.values()].find((x) => x.name === 'ITEM_DEFINED_TRANSFORMATION' && new Set(refs(x.rest)).size === 2)!.rest), [o, w, u] = refs(e.get(to)!.rest).map((n) => e.get(n)!.rest.match(/-?\d+\.\d*(E-?\d+)?/g)!.map(Number));
    const v = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2]], at = toBoard(p, 1, 2);
    expect([side, rot, o[0] + (u[0] - 2 * v[0]) * MM, o[1] + (u[1] - 2 * v[1]) * MM].map((n) => Math.round(n * 100) / 100 + 0)).toEqual([side, rot, at.x * MM, -at.y * MM].map((n) => Math.round(n * 100) / 100 + 0));
  }
});
