// Electrical nets of a circuit, for highlighting and checks: which nodes, cables and part pins are connected. The nodes
// are those of the simulation (nodes.ts); cables join them, and pins a part connects inside (symbol `merge`, e.g. the
// legs of a push button) are joined too.
import type { Circuit } from './circuit';
import { nodesOf } from './nodes';
import { PART } from './parts';
import { Joint } from './schematic/netlist';
import { symbolOf } from './schematic/symbols';

/** The net of each node, cable (`w:<id>`) and part pin (`part.pin`). Look up with `netOf`. */
export type NetIndex = Map<string, string>;

/** Net key of a node, a cable (`w:<id>`) or a pin (`part.pin`). */
export const netOf = (n: NetIndex, key: string) => n.get(key) ?? key;

export function circuitNets(c: Circuit): NetIndex {
  const nodes = nodesOf(c), j = new Joint(), out: NetIndex = new Map();
  const pins = c.parts.flatMap((inst) => PART[inst.type].pins.map((p) => `${inst.id}.${p.id}`));
  for (const w of c.wires) if (w.a.on && w.b.on) j.join(nodes.pin(w.a.on), nodes.pin(w.b.on));
  for (const inst of c.parts)
    for (const group of symbolOf(inst.type).merge ?? []) for (const p of group.slice(1)) j.join(nodes.pin(`${inst.id}.${group[0]}`), nodes.pin(`${inst.id}.${p}`));
  for (const ref of pins) {
    const node = nodes.pin(ref);
    out.set(node, j.find(node)).set(ref, j.find(node));
  }
  for (const w of c.wires) if (w.a.on) out.set(`w:${w.id}`, j.find(nodes.pin(w.a.on)));
  return out;
}

/** Everything on one net: its nodes, cables (ids) and pins (`part.pin`). */
export function netMembers(n: NetIndex, net: string) {
  const nodes = new Set<string>([net]), wires = new Set<string>(), pins = new Set<string>();
  for (const [k, v] of n) {
    if (v !== net) continue;
    if (k.startsWith('w:')) wires.add(k.slice(2));
    else if (k.startsWith('n:')) nodes.add(k);
    else pins.add(k);
  }
  return { nodes, wires, pins };
}
