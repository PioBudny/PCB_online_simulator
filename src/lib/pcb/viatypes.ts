// Kinds of vias to choose from: ready ones for a number of layers, and the visitor's own, kept in the browser for all
// boards. A board holds the kinds it uses itself (`Pcb.viaTypes`).
import { cleanSpan } from './stack';
import { layersOf, nextId, type Pcb, type ViaType } from './types';

type Kind = Omit<ViaType, 'id'>;
export function readyVias(layers: number): Kind[] {
  const l = layersOf({ layers }), n = l.length;
  return [
    { name: 'Small', d: 0.5, h: 0.2 }, { name: 'Usual', d: 0.8, h: 0.4 }, { name: 'For power', d: 1.2, h: 0.6 }, { name: 'Made at home', d: 1.6, h: 0.8 },
    ...(n > 2 ? ([
      { name: 'Microvia, top', d: 0.25, h: 0.1, from: l[0], to: l[1] }, { name: 'Microvia, bottom', d: 0.25, h: 0.1, from: l[n - 2], to: l[n - 1] },
      { name: 'Blind, top', d: 0.5, h: 0.2, from: l[0], to: l[1] }, { name: 'Blind, bottom', d: 0.5, h: 0.2, from: l[n - 2], to: l[n - 1] },
      { name: 'Buried', d: 0.5, h: 0.2, from: l[1], to: l[n - 2] },
    ] as Kind[]) : []),
  ];
}

const KEY = 'pcb-vias';
/** A saved kind also knows for how many layers it was made: a buried via means nothing on another board. */
export type Saved = Kind & { layers?: number };
export function savedVias(): Saved[] {
  try {
    const l = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return (Array.isArray(l) ? l : []).filter((v) => v && typeof v.name === 'string' && v.d > v.h && v.h > 0).slice(0, 50);
  } catch {
    return [];
  }
}
const store = (l: Saved[]) => { try { localStorage.setItem(KEY, JSON.stringify(l)); } catch { /* the browser keeps nothing: they last as long as the page */ } return l; };
/** Keeps a kind for other boards; one with the same name is replaced. */
export function saveVia(b: Pcb, { id: _, auto: __, ...t }: ViaType): Saved[] {
  return store([...savedVias().filter((v) => v.name !== t.name), { ...t, ...(t.from && { layers: b.layers }) }]);
}
export const forgetVia = (name: string) => store(savedVias().filter((v) => v.name !== name));
/** Whether a kind can be made on a board. */
export const fitsBoard = (b: Pcb, v: Saved) => !v.from || (v.layers === undefined || v.layers === b.layers) && !!cleanSpan(b, v).from;
/** A kind added to a board: its id; the same one is not added twice. */
export function addVia(b: Pcb, { layers: _, ...v }: Saved): string {
  const same = b.viaTypes?.find((t) => t.name === v.name && t.d === v.d && t.h === v.h && t.from === v.from && t.to === v.to);
  if (same) return same.id;
  const id = nextId(b.viaTypes ?? [], 'y');
  b.viaTypes = [...(b.viaTypes ?? []), { ...v, id }];
  return id;
}
