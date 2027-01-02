// Fingers on a view (2D board, schematic, 3D board, parts panel): touch and hold opens what a right click opens (iPhone
// sends no context menu of its own), two fingers zoom and move the view, a finger's wobble does not drag.

export type Pt = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };

export interface TouchOptions {
  /** A finger is down, before the view handles it. The result gives the gesture up (it turns out to be a hold or a
   *  pinch): whatever follows the finger is let go, nothing counts as a click. */
  begin?(): () => void;
  /** What holding the finger here would open, if anything. Left out: the context menu of the closest `data-hold`. */
  find?(e: PointerEvent): (() => void) | undefined;
  /** Two fingers: the view is `factor` times as wide, and the point under `from` moves to `to` (screen pixels). Left
   *  out: the view handles two fingers itself. */
  zoom?(factor: number, from: Pt, to: Pt): void;
}

export const HOLD_MS = 500;
/** How far (screen pixels) a finger may wobble and still be a tap or a hold. */
export const SLOP = 8;

/** The view box after a pinch. `at`: the point of the drawing under the fingers' old middle; `scale`: screen pixels
 *  per unit of the drawing now; the width stays between `min` and `max`. */
export function pinched(vb: Box, at: Pt, scale: number, factor: number, from: Pt, to: Pt, min: number, max: number): Box {
  const w = Math.min(max, Math.max(min, vb.w * factor));
  const k = w / vb.w;
  const s = scale / k;
  return { x: at.x - (at.x - vb.x) * k - (to.x - from.x) / s, y: at.y - (at.y - vb.y) * k - (to.y - from.y) / s, w, h: vb.h * k };
}

/** Opens the context menu of what was touched (marked `data-hold`), as a right click does. */
function contextMenuOf(e: PointerEvent) {
  const el = (e.target as Element).closest?.('[data-hold]');
  const { clientX, clientY } = e;
  return el ? () => void el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY, button: 2 })) : undefined;
}

/** Svelte action. Listens in the capture phase, so it can keep events from the view's own handlers. */
export function touch(node: HTMLElement | SVGElement, options: TouchOptions = {}) {
  const fingers = new Map<number, Pt & { x0: number; y0: number }>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The hold still waited for: when its finger came down and what it opens. */
  let waiting: { since: number; open: () => void } | undefined;
  let abandon: (() => void) | undefined;
  let moved = false;
  /** 'held': the hold opened something; 'pinch': a second finger came. Either lasts until all fingers are up. */
  let mode: '' | 'held' | 'pinch' = '';
  let noClick = false;

  node.style.setProperty('-webkit-touch-callout', 'none');
  node.style.setProperty('-webkit-user-select', 'none');

  const stop = () => (clearTimeout(timer), (waiting = undefined));
  const hold = () => {
    const open = waiting?.open;
    if (!open) return;
    stop();
    (mode = 'held'), (noClick = true), giveUp(), open();
  };
  const giveUp = () => (abandon?.(), (abandon = undefined));
  const two = () => {
    const [a, b] = [...fingers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
  };

  function down(e: PointerEvent) {
    noClick = false;
    if (e.pointerType === 'mouse') return;
    if (e.isPrimary) (fingers.clear(), (mode = ''), (moved = false));
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
    stop();
    if (fingers.size === 1) {
      abandon = options.begin?.();
      const open = (options.find ?? contextMenuOf)(e);
      if (open) (waiting = { since: e.timeStamp, open }), (timer = setTimeout(hold, HOLD_MS));
    } else {
      if (mode !== 'held') (giveUp(), (mode = 'pinch'));
      if (options.zoom) e.stopPropagation();
    }
  }

  function move(e: PointerEvent) {
    const f = fingers.get(e.pointerId);
    if (!f) return;
    const before = mode === 'pinch' && fingers.size > 1 ? two() : null;
    (f.x = e.clientX), (f.y = e.clientY);
    if (mode === 'held') return e.stopPropagation();
    if (mode === 'pinch') {
      if (!options.zoom) return;
      e.stopPropagation();
      if (!before) return;
      const now = two();
      if (before.d > 0 && now.d > 0) options.zoom(before.d / now.d, before, now);
      return;
    }
    if (!moved && Math.hypot(f.x - f.x0, f.y - f.y0) <= SLOP) return e.stopPropagation();
    moved = true;
    stop();
  }

  function up(e: PointerEvent) {
    if (!fingers.has(e.pointerId)) return;
    // A busy page (a slow 3D frame) can bring the release before the timer: the finger was held all the same.
    if (e.type === 'pointerup' && waiting && e.timeStamp - waiting.since >= HOLD_MS) hold();
    fingers.delete(e.pointerId);
    stop();
    // The view's gesture was given up already: in a view that zooms itself (3D) the camera still needs the release.
    if (mode && options.zoom) e.stopPropagation();
  }

  /** A context menu the browser makes of a touch (Android): the hold above does that job, on every phone alike. */
  function menu(e: Event) {
    if (!e.isTrusted || !fingers.size) return;
    e.preventDefault();
    e.stopPropagation();
  }
  function click(e: Event) {
    if (!noClick) return;
    noClick = false;
    e.preventDefault();
    e.stopPropagation();
  }

  const on: [string, (e: never) => void][] = [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', up], ['contextmenu', menu], ['click', click]];
  for (const [type, f] of on) node.addEventListener(type, f as EventListener, true);
  return {
    update: (next: TouchOptions) => void (options = next),
    destroy() {
      stop();
      for (const [type, f] of on) node.removeEventListener(type, f as EventListener, true);
    },
  };
}
