// The ready circuits of the Circuits menu.
import { emptyPcb } from './pcb/types';
import { emptySch, newPart, type Circuit, type Doc } from './circuit';

export type Example = { name: string; group?: string; pcb?: () => Circuit; sch?: () => Circuit };
export const EXAMPLES: Example[] = [];
export function starter(): Doc {
  const c: Circuit = { parts: [], wires: [], pcb: emptyPcb(20, 14) };
  const add = (type: string, x: number, y: number, p = {}) => c.parts.push(newPart(c, type, x, y, p));
  add('battery', 6, -9); add('resistor', 8, 6, { resistance: 330 }); add('led', 13, 6);
  return { pcb: c, sch: emptySch() };
}
