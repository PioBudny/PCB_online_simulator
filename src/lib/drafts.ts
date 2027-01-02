// Programs typed in a Program window but not yet on the board: kept in the browser, so that closing the window or reloading
// the page does not lose them. A draft belongs to the board it was started on and to the program that board had then.
import type { Circuit, PartInst } from './circuit';

const KEY = 'pcb-program-drafts', MOST = 12;
export type Draft = { on: string; from: string; text: string; blocks?: string };

const all = (): Draft[] => {
  try {
    const l = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(l) ? l.filter((d) => d && [d.on, d.from, d.text].every((s) => typeof s === 'string')) : [];
  } catch {
    return [];
  }
};
/** Whose program it is: the board and the schematic each have their own A1. */
export const draftKey = (c: Circuit, p: PartInst) => `${c.pcb ? '' : 'sch:'}${p.type}:${p.id}`;
/** The draft for a part (`on`: see `draftKey`) whose program is `from`. */
export const draftOf = (on: string, from: string): Draft | undefined => all().find((d) => d.on === on && d.from === from);
/** Keeps a draft; one that is the board's program itself is dropped. */
export function keepDraft(d: Draft) {
  const rest = all().filter((x) => x.on !== d.on || x.from !== d.from), list = d.text === d.from || !d.text.trim() ? rest : [d, ...rest].slice(0, MOST);
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {} // no room: the draft lives as long as the window
}
