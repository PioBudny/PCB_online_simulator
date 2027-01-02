// What the "Fix it" button of a problem does: a change small and sure enough to be made with one click.
import { ohm } from './parts/format';
import { tr } from './i18n';
import type { Circuit, PartInst } from './circuit';
import { area, nearestFree } from './place';
import { snap } from './pcb/types';

export type Mend =
  /** Parameters of a part. `reset`: something burnt, so the simulation starts anew. */
  | { kind: 'set'; part: string; p: PartInst['p']; reset?: boolean }
  /** The autorouter lays what is missing. */
  | { kind: 'route' }
  /** A track gets this width, a via this diameter and hole (mm). */
  | { kind: 'width'; track: string; w: number }
  | { kind: 'via'; via: string; d: number; h: number }
  /** Something of the board that serves nothing goes (a selection id). */
  | { kind: 'erase'; id: string }
  /** These tracks and vias are laid anew by the autorouter. */
  | { kind: 'again'; ids: string[] }
  /** A part outside the board comes onto it. */
  | { kind: 'inside'; part: string }
  /** A part on another one goes to the nearest free place. */
  | { kind: 'aside'; part: string }
  /** Pins of the schematic are marked as not connected on purpose. */
  | { kind: 'nc'; pins: string[] };

/** The words on the button. */
export function mendText(m: Mend): string {
  switch (m.kind) {
    case 'set': return 'resistance' in m.p ? tr`Set ${m.part} to ${ohm(+m.p.resistance)}` : 'power' in m.p ? tr('Switch it on') : tr('Fix it');
    case 'route': return tr('Lay all tracks');
    case 'width': return tr`Make it ${+m.w.toFixed(3)} mm wide`;
    case 'via': return tr`Make it ${+m.d.toFixed(3)} mm with a hole of ${+m.h.toFixed(3)} mm`;
    case 'again': return tr('Lay it again');
    case 'erase': return tr('Take it off');
    case 'inside': return tr('Put it on the board');
    case 'nc': return tr('Mark as not connected');
    case 'aside': return tr`Move ${m.part} aside`;
  }
}

/** A place on the board for a part that stands over its edge, as near as there is one. */
export function placeInside(c: Circuit, inst: PartInst): PartInst | undefined {
  const b = c.pcb!, a = area(inst), edge = 0.4, into = (lo: number, hi: number, most: number) => (lo < edge ? edge - lo : hi > most - edge ? most - edge - hi : 0);
  const from = { ...inst, x: snap(inst.x + into(a.x0, a.x1, b.w)), y: snap(inst.y + into(a.y0, a.y1, b.h)) };
  return nearestFree(c, from, Math.min(20, Math.max(b.w, b.h)));
}
