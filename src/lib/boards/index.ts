// Boards from other programs: KiCad (`.kicad_pcb`) and Altium Designer (`.PcbDoc`) files opened as a project of their own.
import type { Doc } from '../circuit';
import { FileError } from '../files';
import { tr } from '../i18n';
import { clean, packed } from '../share';
import { readAltium } from './altium';
import { isCompound } from './cfb';
import { readKicad } from './kicad';
import { build } from './raw';

export const BOARD_FILES = '.kicad_pcb,.pcbdoc,.PcbDoc';
export const isBoardName = (name: string) => /\.(kicad_pcb|pcbdoc)$/i.test(name);
/** Board files are larger than ours: they hold the filled areas, drawings and 3D models too. */
const MOST = 80_000_000;

/** What came with a board: how many parts there are and how many of them the simulator knows, and what was left out or changed. */
export type BoardReport = { name: string; parts: number; known: number; own: string[]; notes: string[] };

export function readBoard(name: string, bytes: Uint8Array): { doc: Doc; report: BoardReport } {
  const altium = isCompound(bytes);
  if (!altium && /\.pcbdoc$/i.test(name)) throw new FileError(/^\s*\|?RECORD=|^PCB FILE/i.test(new TextDecoder('latin1').decode(bytes.subarray(0, 200))) ? tr('This Altium board is saved as text (ASCII). Save it as "PCB Binary Files" and open it again.') : tr('This is not an Altium board, or the file is damaged.'));
  const made = build(altium ? readAltium(bytes) : readKicad(new TextDecoder().decode(bytes)));
  // Through the same checks as any file from outside.
  const doc = clean(JSON.parse(JSON.stringify(packed(made.doc))));
  return { doc, report: { name, parts: made.parts, known: made.known, own: doc.pcb.parts.filter((p) => p.type.startsWith('imp-')).map((p) => p.id), notes: made.notes } };
}
export async function openBoard(file: File) {
  if (file.size > MOST) throw new FileError('The file is too large to be a circuit.');
  return readBoard(file.name, new Uint8Array(await file.arrayBuffer()));
}
