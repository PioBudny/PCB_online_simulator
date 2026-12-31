// Netlist of the schematic: which pins ("part.pin") are connected, by its wires and power symbols.
import type { Circuit } from '../circuit';
import { PART } from '../parts';
import { schPins, symbolOf } from './symbols';
import type { Schematic } from './types';

/** Union–find over string keys. */
export class Joint {
  private up = new Map<string, string>();
  find(a: string): string {
    let r = a;
    while (this.up.has(r) && this.up.get(r) !== r) r = this.up.get(r)!;
    this.up.set(a, r);
    return r;
  }
  join(a: string, b: string) {
    const [x, y] = [this.find(a), this.find(b)];
    if (x !== y) this.up.set(y, x);
  }
}

/** Net of every schematic pin: pin ref → a key shared by all pins of the same net. */
export type Nets = Map<string, string>;

/** Netlist of the schematic: wires, and power symbols of the same kind and name. Pins of parts without a symbol
 *  on the schematic are left out. */
export function schNets(c: Circuit, s: Schematic): Nets {
  const j = new Joint();
  for (const [a, b] of s.wires) j.join(a, b);
  // A port and the pin of its name on the block of its sheet are one net, on that sheet alone.
  for (const p of s.power) j.join(`${p.id}.p`, p.kind === 'port' ? `${s.on?.[p.id] ?? ''}.${p.name}` : `power:${p.kind}:${p.name}`);
  // Pins a part joins inside (the legs of a push button).
  for (const inst of c.parts) for (const group of symbolOf(inst.type).merge ?? []) for (const p of group.slice(1)) j.join(`${inst.id}.${group[0]}`, `${inst.id}.${p}`);
  const out: Nets = new Map();
  for (const inst of c.parts) if (PART[inst.type] || inst.type[0] === '#') for (const pin of schPins(inst.type)) out.set(`${inst.id}.${pin}`, j.find(`${inst.id}.${pin}`));
  return out;
}

/** The nets as sorted lists of pins (each list sorted), for comparing two netlists. */
export function groups(n: Nets): string[][] {
  const by = new Map<string, string[]>();
  for (const [pin, net] of n) by.set(net, [...(by.get(net) ?? []), pin]);
  return [...by.values()].map((g) => g.sort()).sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

/** Same partition of pins into nets. */
export const sameNets = (a: Nets, b: Nets) => JSON.stringify(groups(a)) === JSON.stringify(groups(b));
