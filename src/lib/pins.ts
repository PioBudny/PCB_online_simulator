// Legs hidden under a part's body (a buzzer, a 7-segment display, a chip): where they go into the board, and a short
// label for each. Both views mark them: a ring at the hole, the labels while the part is hovered.
import { pinPositions, type PartInst } from './circuit';
import { PART } from './parts';
import type { PartDef } from './parts/types';
import { bodies } from './place';

type Pin = PartDef['pins'][number];
/** Plus and minus pins by id or name: their sign, shorter and easier to read than a word. */
const SIGNS: Record<string, string> = { plus: '+', pos: '+', positive: '+', minus: '−', neg: '−', negative: '−' };

/** A pin's short label: its `tag`, a letter in its name ("collector (C)"), a chip pin's function ("pin 1: GND (−)"),
 *  else its name up to the first parenthesis (short ones only) or its id. */
export function pinTag(pin: Pin) {
  if (pin.tag) return pin.tag;
  const chip = pin.name.match(/^pin \d+: ([^(]+)/);
  if (chip) {
    const t = chip[1].trim();
    return t.length <= 7 ? t : t.split(/[ /]/)[0];
  }
  const leg = pin.name.match(/^leg (\d+)$/);
  if (leg) return leg[1];
  const letter = pin.name.match(/\(([A-Z]{1,3})[,)]/);
  if (letter) return letter[1];
  const head = pin.name.split(' (')[0].trim();
  if (head.length <= 5) return head;
  return SIGNS[pin.id] ?? SIGNS[head.toLowerCase()] ?? pin.id;
}

/** Does the pins only overlay hide the part's body? Not those of instruments and sources, whose front panels stand
 *  behind the board; boards that lie on the desk (a NUCLEO, a servo) are hidden like the parts on the breadboard. */
export const pinsOnlyHides = (def?: PartDef) => !!def && (def.place !== 'top' || !!def.flat);

/** A pin's label and the side of the pin it goes to: [0, -1] above it, [1, 0] right of it. */
export type PinLabel = { id: string; x: number; y: number; tag: string; side: [dx: number, dy: number]; terminal: boolean };
/** The labels of all the part's pins (absolute positions). Above the pin, except on a board that lies on the desk:
 *  its pins stand in columns, often double ones, so there each label goes to the side with the most room. */
export function pinLabels(inst: PartInst): PinLabel[] {
  const def = PART[inst.type];
  const at = pinPositions(inst);
  /** Distance from `p` to the next pin on the side [dx, dy]. */
  const room = (p: { x: number; y: number }, dx: number, dy: number) =>
    Math.min(...at.map((q) => {
      const [along, aside] = dx ? [(q.x - p.x) * dx, q.y - p.y] : [(q.y - p.y) * dy, q.x - p.x];
      return along > 0.1 && Math.abs(aside) < 0.7 ? along : Infinity;
    }));
  return at.flatMap((p): PinLabel[] => {
    const pin = def.pins.find((q) => q.id === p.id);
    if (!pin) return [];
    let side: PinLabel['side'] = [0, -1];
    if (p.terminal && def.flat) {
      const [up, down, left, right] = [room(p, 0, -1), room(p, 0, 1), room(p, -1, 0), room(p, 1, 0)];
      // A corner of a double column has neighbors both ways: the columns run along y unless the board is turned.
      if (inst.rot % 2 ? Math.min(left, right) > 1.1 : Math.min(up, down) <= 1.1) side = right >= left ? [1, 0] : [-1, 0];
      else if (down > up) side = [0, 1];
    }
    return [{ id: p.id, x: p.x, y: p.y, tag: pinTag(pin), side, terminal: !!p.terminal }];
  });
}

export type HiddenPin = { id: string; x: number; y: number; tag: string };
const cache = new Map<string, HiddenPin[]>();

/** The part's legs that its body covers when seen from above (absolute board positions). */
export function hiddenPins(inst: PartInst): HiddenPin[] {
  const id = JSON.stringify([inst.type, inst.x, inst.y, inst.rot, inst.p]);
  let out = cache.get(id);
  if (out) return out;
  // Pins next to their printed names (a microcontroller board's header) are not hidden.
  if (PART[inst.type].printedPins) return [];
  const boxes = bodies(inst).filter((b) => b.z1 > 0.3 && b.z0 > -1);
  out = pinPositions(inst)
    .filter((p) => !p.terminal && boxes.some((b) => p.x > b.x0 - 0.05 && p.x < b.x1 + 0.05 && p.y > b.y0 - 0.05 && p.y < b.y1 + 0.05))
    .map((p) => ({ id: p.id, x: p.x, y: p.y, tag: pinTag(p) }));
  if (cache.size > 500) cache.clear();
  cache.set(id, out);
  return out;
}
