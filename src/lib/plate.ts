// The 2D board's picture laid on the board of the 3D view (Board.svelte in Board3D.svelte): what the 3D view does for it,
// and how it is put in place. So every overlay and drawing tool of the 2D board works in 3D as well.
import type { Pt } from './circuit';

export type Plate = {
  /** The place of the board under the mouse (null: the board's plane is not there). */
  at(e: { clientX: number; clientY: number }): Pt | null;
  /** Whether the mouse is on the board itself, and not on a part or a cable in front of it. */
  takes(e: PointerEvent): boolean;
  pan(step: 'start' | 'move', e: PointerEvent): void;
  pan(step: 'end', e: PointerEvent | null): void;
  /** The net under the mouse. */
  lit(node: string | null): void;
};
/** Pixels of the picture per pitch (one: the whole scale is in the transform, otherwise the browser draws some of its
 *  layers coarse and stretches them), and how far it reaches over the edge of the board (pitches): the handles are there. */
export const PLATE_PX = 1, PLATE_EDGE = 0.6;
