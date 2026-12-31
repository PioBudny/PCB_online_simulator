// Working front panels of the bench instruments: finding the button or knob under the mouse (2D and 3D), and using
// it. A button acts on a click; a knob turns with the mouse wheel over it (a press on a knob is a press on the part).
import { rotate, type PartInst, type Pt } from './circuit';
import { PART } from './parts';
import { DESK } from './parts/bench';
import type { Control, Vec, View } from './parts/types';

/** Point of the board (2D) in a part's own units. */
export function localPoint(inst: PartInst, at: Pt): [number, number] {
  const q = rotate(at.x - inst.x, at.y - inst.y, 4 - inst.rot);
  return [q.x, q.y];
}

/** Panel point of a point on an instrument in 3D (part-local x, y, height), if it is on or in front of the front
 *  face (y = 0) and not on the case behind it. */
export function panelPoint([x, y, z]: Vec): [number, number] | undefined {
  return y > -0.05 ? [x, DESK - z] : undefined;
}

/** The control at panel point (x, y), if any. Knobs are a little easier to hit than they look. */
export function controlAt(inst: PartInst, [x, y]: [number, number]): Control | undefined {
  const list = PART[inst.type]?.controls?.list(inst.p) ?? [];
  return list.find((c) =>
    c.box ? x >= c.box[0] && x <= c.box[2] && y >= c.box[1] && y <= c.box[3] : !!c.knob && Math.hypot(x - c.knob[0], y - c.knob[1]) <= c.knob[2] * 1.2,
  );
}

/** Uses control `id` of a part (`steps` knob steps, 0 = a button press); true if a setting changed. */
export function operate(inst: PartInst, id: string, steps: number, v: View): boolean {
  const change = PART[inst.type]?.controls?.act(inst.p, id, steps, v);
  if (!change) return false;
  const diff = Object.entries(change).filter(([k, x]) => inst.p[k] !== x);
  for (const [k, x] of diff) inst.p[k] = x;
  return diff.length > 0;
}

/** Mouse handling of front panels, shared by the 2D and 3D boards. One undo step for each button press and each
 *  knob turn (wheel steps less than a second apart). */
export class PanelInput {
  private wheeled = { key: '', t: 0 };
  constructor(private snapshot: () => void, private view: (inst: PartInst) => View) {}

  private use(inst: PartInst, id: string, steps: number, save: boolean) {
    const quiet = PART[inst.type].controls?.quiet?.includes(id);
    const before = save && !quiet ? JSON.stringify(inst.p) : '';
    const p = { ...inst.p };
    if (!operate({ ...inst, p }, id, steps, this.view(inst))) return false;
    if (before) this.snapshot();
    Object.assign(inst.p, p);
    return true;
  }

  /** A click on button `c` of a part. */
  press(inst: PartInst, c: Control) {
    if (c.knob) return;
    this.use(inst, c.id, 0, true);
    const release = PART[inst.type].controls?.release;
    if (!release) return;
    // Held down as long as the mouse is, and at least long enough for a program to notice.
    const t = performance.now();
    addEventListener('pointerup', () => setTimeout(() => Object.assign(inst.p, release(inst.p, c.id)), Math.max(0, 120 - (performance.now() - t))), { once: true });
  }
  /** Mouse wheel over a knob: one step per notch, up = clockwise. */
  wheel(inst: PartInst, c: Control, deltaY: number) {
    const key = `${inst.id}.${c.id}`;
    const now = performance.now();
    const fresh = key !== this.wheeled.key || now - this.wheeled.t > 1000;
    this.wheeled = { key, t: now };
    this.use(inst, c.id, deltaY < 0 ? 1 : -1, fresh);
  }
}

/** Tip of control `id` of a part as it is now. */
export const controlTip = (inst: PartInst, id: string) => PART[inst.type]?.controls?.list(inst.p).find((c) => c.id === id)?.tip ?? '';

/** Cursor over a control. */
export const controlCursor = (c: Control) => (c.knob ? 'grab' : 'pointer');

/** The keypad key of an instrument that a key of the computer's keyboard stands for: digits and the decimal point
 *  always, the others (Backspace ⌫, Enter ↵, V, A, k, − for ±) only while a value is being typed. ± (−) starts a value too. */
export function keypadKey(inst: PartInst, key: string): string | undefined {
  const k = ({ Backspace: '⌫', Enter: '↵', '-': '±', ',': '.', v: 'V', V: 'V', a: 'A', A: 'A', K: 'k' } as Record<string, string>)[key] ?? key;
  if (!/^[\d.±]$/.test(k) && !inst.p.entry) return undefined;
  const id = `key:${k}`;
  return PART[inst.type]?.controls?.list(inst.p).some((c) => c.id === id) ? id : undefined;
}
