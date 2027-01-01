// What the nets of a board are called in the files made from it: the declared names, and for other copper that joins pads
// names such as KiCad would give.
import type { Circuit } from '../circuit';
import { copperOf } from './copper';

export function netNames(c: Circuit) {
  const cu = copperOf(c), b = c.pcb!, declared = new Map(b.nets.flatMap((n) => n.pins.map((p) => [p, n.name] as const)));
  const byId = new Map(b.nets.map((n) => [n.id, n.name])), nodes = new Map<string, string>();
  for (const [node, members] of cu.members) {
    const pads = members.filter((x) => x.kind === 'pad').map((x) => x.ref), id = [...(cu.nets.get(node) ?? [])][0];
    const name = (id && byId.get(id)) ?? (new Set(pads).size > 1 ? `Net-(${pads[0].replace('.', '-')})` : '');
    if (name) nodes.set(node, name);
  }
  const at = (node: string) => nodes.get(node) ?? '';
  /** The net of a pad (`part.pin`), a track or a via; '' on none. */
  const of = (ref: string) => declared.get(ref) ?? at(cu.node.get(ref) ?? '');
  const names = [...new Set(['', ...b.nets.map((n) => n.name), ...nodes.values()])];
  return { of, at, names, number: (name: string) => names.indexOf(name) };
}
