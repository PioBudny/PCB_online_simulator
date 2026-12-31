// What becomes of the connections of a part when it gets another model, chip or footprint: which of its pins are gone, and whether
// the same pin is now on a pad with another number.
import type { PartInst } from '../circuit';
import { tr } from '../i18n';
import { PART } from '../parts';
import { footprintOf, numbered, offBoard } from './footprints';

const padMap = (p: PartInst) => { const f = footprintOf(p), n = numbered(PART[p.type], f); return new Map(f.pads.map((q, k) => [n[k], q.pin])); };
export function pinoutChange(before: PartInst, after: PartInst): { gone: string[]; other: boolean } {
  if (offBoard(before.type) || offBoard(after.type)) return { gone: [], other: false };
  const ids = new Set(PART[after.type].pins.map((p) => p.id)), gone = PART[before.type].pins.map((p) => p.id).filter((id) => !ids.has(id)), a = padMap(before), b = padMap(after);
  return { gone, other: a.size !== b.size || [...a].some(([n, pin]) => b.has(n) && b.get(n) !== pin) };
}
/** A sentence about it, null when nothing changed for the connections. */
export function pinoutNote(before: PartInst, after: PartInst, used: (pin: string) => boolean): string | null {
  const { gone, other } = pinoutChange(before, after), lost = gone.filter(used);
  if (lost.length) return tr`${after.id} has other pins now. These connections have to be made again: ${lost.join(', ')}.`;
  return other ? tr`The pins of ${after.id} are in another order now: check its tracks.` : null;
}
