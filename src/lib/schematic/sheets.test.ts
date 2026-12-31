// Schematics of several sheets: moving symbols to a sheet and back keeps every net, also through links and inserting.
import { expect, test } from 'vitest';
import { EXAMPLES, example } from '../examples';
import { mergeSchematic } from '../files';
import { cleanSchematic } from '../share';
import type { Circuit } from '../circuit';
import { groups, schNets } from './netlist';
import { route, symbols } from './route';
import { addSheet, collapse, portsOf, removeSheet, renamePort, sheetOf, tidySheet, tree, unpack, where } from './sheets';

const all = EXAMPLES.filter((e) => e.sch), nets = (c: Circuit) => JSON.stringify(groups(schNets(c, c.sch!)));
const load = async (k: number) => example(all[k].name, 'sch');

test('parts of every ready schematic go to a sheet and to one under it, are tidied and come back with the same nets', async () => {
  let ports = 0;
  for (let k = 0; k < all.length; k++) {
    const c = await load(k), before = nets(c), ids = c.parts.map((p) => p.id);
    if (ids.length < 3) continue;
    const a = collapse(c, '', ids.slice(ids.length >> 1), 'Half'), one: Circuit = { ...c, sch: a.sch };
    expect(nets(one), all[k].name).toBe(before);
    const inside = ids.filter((id) => where(a.sch, id) === a.id), b = collapse(one, a.id, inside.slice(0, 1), 'Deep'), two: Circuit = { ...c, sch: b.sch };
    expect(nets(two), all[k].name).toBe(before);
    expect(tree(b.sch).map((t) => t.depth)).toEqual([1, 2]);
    ports += portsOf(b.sch, a.id).l.length + portsOf(b.sch, a.id).r.length;
    // All that is saved comes back.
    expect(cleanSchematic(JSON.parse(JSON.stringify(b.sch)), c.parts)).toEqual(JSON.parse(JSON.stringify(b.sch)));
    // Tidied sheet by sheet.
    let t: Circuit = two;
    for (const on of ['', a.id, b.id]) t = { ...t, sch: tidySheet(t, on) };
    expect(nets(t), `${all[k].name} tidied`).toBe(before);
    for (const on of ['', a.id, b.id]) { const v = sheetOf(t, on); for (const q of symbols(v, v.sch!)) expect(Number.isInteger(q.at.x) && Number.isInteger(q.at.y), `${all[k].name} ${on} ${JSON.stringify(q)}`).toBe(true); expect(route(v, v.sch!).length + symbols(v, v.sch!).length).toBeGreaterThan(0); }
    // Inserted beside itself: the nets twice.
    const twice = mergeSchematic(two, two);
    expect(groups(schNets(twice, twice.sch!)).length, all[k].name).toBeLessThanOrEqual(groups(schNets(c, c.sch!)).length * 2);
    expect(twice.sch!.sheets).toHaveLength(4);
    const back: Circuit = { ...c, sch: unpack({ ...c, sch: unpack(two, b.id) }, a.id) };
    expect(nets(back), all[k].name).toBe(before);
    expect(back.sch!.sheets).toBeUndefined();
  }
  expect(ports).toBeGreaterThan(20);
}, 60000);

test('a port is renamed with its pin on the block, and a sheet is removed with what is in it', async () => {
  const c = await load(0), ids = c.parts.map((p) => p.id), { sch, id } = collapse(c, '', ids.slice(1), 'Rest'), before = nets({ ...c, sch });
  const port = sch.power.find((p) => p.kind === 'port');
  if (port) { renamePort(sch, port.id, 'my net'); expect(port.name).toBe('my_net'); expect(nets({ ...c, sch })).toBe(before); }
  const inner = addSheet(sch, id, { x: 0, y: 0 }, 'Inner');
  expect(removeSheet(sch, id).sort()).toEqual(ids.slice(1).sort());
  expect([sch.sheets, sch.on, sch.at[ids[0]] && 1, inner.name]).toEqual([undefined, undefined, 1, 'Inner']);
});
