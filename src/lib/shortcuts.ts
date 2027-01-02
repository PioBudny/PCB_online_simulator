// Keyboard shortcuts of the page (the list in Help → Keyboard shortcuts): which key does what, and when keys are left
// alone (a window is open, a text field has the focus). The page (App.svelte) provides the actions.
import type { PartInst } from './circuit';
import { keypadKey, operate } from './controls';
import { OVERLAY_KEYS, type OverlayKey } from './overlays';
import { PART } from './parts';
import type { View } from './parts/types';

export type Shortcuts = {
  help(): void;
  /** Ctrl+K: the list of all commands. */
  commands(): void;
  /** Home: everything in view. */
  fit(): void;
  /** Opens the Save window. */
  save(): void;
  /** Asks for a file to open. */
  open(): void;
  undo(): void;
  redo(): void;
  toggleRunning(): void;
  toggleSchematic(): void;
  toggleLayer(): void;
  /** 1, 2, 3, 4: the schematic, the board, the board in 3D, the programs. */
  show(view: 'sch' | '2d' | '3d' | 'code'): void;
  /** A key of the board's drawing tools; true when it took it. */
  boardKey(e: KeyboardEvent): boolean;
  /** Ctrl+H: how the other copper layers are drawn. */
  nextLook(): void;
  selectAll(): void;
  /** Ctrl+C, X, V, D: what is selected copied, cut, put in again, copied at once. False when there is nothing to do. */
  clip(what: 'copy' | 'cut' | 'paste' | 'twice'): boolean;
  toggleOverlay(key: OverlayKey): void;
  /** The schematic view is shown. */
  schematic(): boolean;
  /** A key of the schematic view's own; true when it took it. */
  schematicKey(e: KeyboardEvent): boolean | undefined;
  /** The selected part, if a part is selected. */
  part(): PartInst | undefined;
  /** What a part shows now. */
  viewOf(p: PartInst): View;
  /** Keeps the circuit as it is for undo. */
  snapshot(): void;
  /** Moves what is selected by grid steps. */
  nudge(dx: number, dy: number): void;
  rotate(): void;
  recolor(): void;
  remove(): void;
  /** Opens the window of what is selected. */
  edit(): void;
  /** Drops the selection and what is being drawn. */
  cancel(): void;
};

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** Something one types into: keys there edit its text. */
const isField = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable);

/** The keypad of a selected power supply or generator: typing a value on the computer's keyboard. Only on the board
 *  views and with the instrument on; true when the key was one of its keys. */
function keypad(e: KeyboardEvent, a: Shortcuts): boolean {
  const part = a.part();
  const pad = part && !a.schematic() && +part.p.power ? keypadKey(part, e.key) : undefined;
  if (!part || !pad) return false;
  e.preventDefault();
  const p = { ...part.p };
  if (!operate({ ...part, p }, pad, 0, a.viewOf(part))) return true;
  if (!PART[part.type].controls?.quiet?.includes(pad)) a.snapshot();
  Object.assign(part.p, p);
  return true;
}

/** Does what the pressed key stands for. */
export function shortcut(e: KeyboardEvent, a: Shortcuts) {
  if (e.key === 'F1') return e.preventDefault(), a.help();
  const key = e.key.toLowerCase();
  const ctrl = e.ctrlKey || e.metaKey;
  // Ctrl+S never saves the web page itself, also while a window is open.
  if (ctrl && !e.shiftKey && key === 's') e.preventDefault();
  // Any window open (Dialog.svelte): the other keys are not for the circuit under it.
  if (document.querySelector('dialog:modal')) return;
  if (ctrl && !e.shiftKey && key === 's') return a.save();
  if (ctrl && !e.shiftKey && key === 'o') return e.preventDefault(), a.open();
  if (ctrl && !e.shiftKey && key === 'k') return e.preventDefault(), a.commands();
  if (isField(e.target)) return;
  if (ctrl && (key === 'y' || (e.shiftKey && key === 'z'))) return e.preventDefault(), a.redo();
  if (ctrl && key === 'z') return e.preventDefault(), a.undo();
  if (ctrl && key === 'h') return e.preventDefault(), a.nextLook();
  if (ctrl && key === 'a') return e.preventDefault(), a.selectAll();
  const clip = ({ c: 'copy', x: 'cut', v: 'paste', d: 'twice' } as const)[key];
  // Text that is marked on the page is copied as text.
  if (ctrl && !e.shiftKey && !e.altKey && clip && !(clip === 'copy' && String(getSelection() ?? ''))) { if (a.clip(clip) || clip === 'twice') e.preventDefault(); return; }
  if (e.altKey && key === '3') return e.preventDefault(), a.toggleLayer();
  if (ctrl || e.altKey) return; // leave browser shortcuts (Ctrl+R etc.) alone
  if (keypad(e, a)) return;
  if (key === ' ') return e.preventDefault(), a.toggleRunning(); // also when a button has the focus
  if (key === 'p') return a.toggleSchematic();
  // Shift and a digit gives another sign on every keyboard, so the place of the key counts.
  const digit = /^Digit(\d)$/.exec(e.code)?.[1], overlay = OVERLAY_KEYS[e.shiftKey && digit ? `shift+${digit}` : key];
  if (overlay) return a.toggleOverlay(overlay);
  if (key === '1' || key === '2' || key === '3' || key === '4') return a.show(({ 1: 'sch', 2: '2d', 3: '3d', 4: 'code' } as const)[key]);
  if (a.schematic() && a.schematicKey(e)) return;
  if (!a.schematic() && a.boardKey(e)) return;
  if (key === 'v') return a.toggleLayer();
  if (e.key === 'Home') return e.preventDefault(), a.fit();
  const arrow = ARROWS[e.key];
  if (arrow) {
    e.preventDefault();
    a.nudge(...arrow);
  } else if (key === 'r') a.rotate();
  else if (key === 'c') a.recolor();
  else if (e.key === 'Delete' || e.key === 'Backspace') a.remove();
  else if (e.key === 'Enter') a.edit();
  else if (e.key === 'Escape') a.cancel();
}
