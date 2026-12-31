import { expect, test } from 'vitest';
import { EXAMPLES, example, isExample } from './examples';
import { decode, encode } from './share';

test('a ready circuit is known again, also after it went through a link; a changed one is not', async () => {
  const pcb = await example(EXAMPLES[0].name, 'pcb'), sch = await example(EXAMPLES[0].name, 'sch');
  const back = decode(encode({ pcb, sch }));
  expect(await isExample(pcb, 'pcb')).toBe(true);
  expect(await isExample(back.pcb, 'pcb')).toBe(true);
  expect(await isExample(back.sch, 'sch')).toBe(true);
  back.pcb.parts[1].x++;
  expect(await isExample(back.pcb, 'pcb')).toBe(false);
});

test('every ready circuit of the list has a board, and a schematic where the list says so', async () => {
  for (const e of EXAMPLES) {
    expect((await example(e.name, 'pcb')).parts.length, e.name).toBeGreaterThan(0);
    if (e.sch) expect((await example(e.name, 'sch')).parts.length, e.name).toBeGreaterThan(0);
  }
});
