// The nodes of a circuit: which node of the simulation every pin is on. On a board the copper joins pins (tracks, vias,
// filled areas: pcb/copper.ts), on a schematic its wires and power symbols. Cables are not part of a node: the simulation
// has them as very small resistances between two nodes. A node is named after its first pin: `n:R1.a`.
import type { Circuit } from './circuit';
import { PART } from './parts';
import { copperOf } from './pcb/copper';
import { schNets } from './schematic/netlist';

export type Nodes = {
  /** Node of a pin, `part.pin`. */
  pin(ref: string): string;
  /** Node of a track or via (by id), if there is one. */
  copper(id: string): string | undefined;
  /** How many other things are on the node: pads, tracks, wires. */
  size(node: string): number;
};

export function nodesOf(c: Circuit): Nodes {
  // A terminal that is the same copper as another one (`same`) is on that one's node.
  const base = (ref: string) => {
    const [id, pin] = ref.split('.'), inst = c.parts.find((p) => p.id === id);
    const same = inst && PART[inst.type].pins.find((p) => p.id === pin)?.same;
    return same ? `${id}.${same}` : ref;
  };
  const same = new Map<string, string>();
  for (const inst of c.parts) for (const p of PART[inst.type].pins) if (p.same) same.set(`${inst.id}.${p.id}`, base(`${inst.id}.${p.id}`));
  if (c.pcb) {
    const cu = copperOf(c);
    return {
      pin: (ref) => cu.node.get(ref) ?? `n:${same.get(ref) ?? ref}`,
      copper: (id) => cu.node.get(id),
      size: (node) => cu.members.get(node)?.length ?? 0,
    };
  }
  const nets = c.sch ? schNets(c, c.sch) : new Map<string, string>();
  const name = new Map<string, string>(), count = new Map<string, number>();
  for (const [ref, net] of nets) {
    if (!name.has(net)) name.set(net, `n:${ref}`);
    count.set(name.get(net)!, (count.get(name.get(net)!) ?? 0) + 1);
  }
  return {
    pin: (ref) => name.get(nets.get(ref) ?? '') ?? name.get(nets.get(same.get(ref) ?? '') ?? '') ?? `n:${same.get(ref) ?? ref}`,
    copper: () => undefined,
    size: (node) => count.get(node) ?? 0,
  };
}
