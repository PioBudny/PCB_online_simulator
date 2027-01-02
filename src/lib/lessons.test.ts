// Every lesson begins with nothing done, and its own solution does every step (a downloaded file is the visitor's).
import { expect, test } from 'vitest';
import { LESSONS, stepsDone } from './lessons';
import { simulate } from './testboard';
import type { Doc } from './circuit';

const look = (d: Doc, sch: boolean, made = false) => ({ doc: d, r: simulate(sch ? d.sch : d.pcb), sch, made });

test.each(LESSONS.map((l) => [l.id, l] as const))('%s', async (_, l) => {
  const sch = l.view === 'sch';
  expect(stepsDone(l, look(await l.start(), sch))).toBe(0);
  const end = look(await l.done(), sch);
  expect(stepsDone(l, end)).toBe(l.id === 'order' ? 2 : l.steps.length);
  expect(stepsDone(l, { ...end, made: true })).toBe(l.steps.length);
});
