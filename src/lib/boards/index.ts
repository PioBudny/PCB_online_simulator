// Boards from other programs: KiCad (`.kicad_pcb`) and Altium Designer (`.PcbDoc`) files opened as a project of their own.
import type { Doc } from '../circuit';
import { FileError } from '../files';
import { tr } from '../i18n';
import { clean, packed } from '../share';
import { readAltium } from './altium';
import { isCompound } from './cfb';
import { readKicad } from './kicad';
import { readSchematic } from './kicad-sch-in';
import { build } from './raw';
import { fetchFootprint } from '../library';
import { unzip } from '../zip';

export const BOARD_FILES = '.kicad_pcb,.kicad_sch,.zip,.pcbdoc,.PcbDoc';
/** Files of a schematic: its sheets, or a ZIP with them. */
export const isSchematicName = (name: string) => /\.(kicad_sch|zip)$/i.test(name);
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

/** A schematic of KiCad with all its sheets, and the board of the same project when it is there: files chosen together, or a ZIP. */
export async function openProject(files: File[]): Promise<{ doc: Doc; board?: BoardReport; schematic?: BoardReport }> {
  if (files.reduce((s, f) => s + f.size, 0) > MOST) throw new FileError('The file is too large to be a circuit.');
  const inside = (await Promise.all(files.map(async (f) => { const data = new Uint8Array(await f.arrayBuffer()); return /\.zip$/i.test(f.name) ? unzip(data) : [{ name: f.name, data }]; }))).flat().filter((f) => !/(^|\/)(\._|_autosave-)|-backups\//.test(f.name));
  const sheets = inside.filter((f) => /\.kicad_sch$/i.test(f.name)).map((f) => ({ name: f.name, text: new TextDecoder().decode(f.data) })), copper = inside.find((f) => isBoardName(f.name));
  if (!sheets.length && !copper) throw new FileError(tr('There is no KiCad schematic or board in this file.'));
  const made = copper && readBoard(copper.name, copper.data);
  if (!sheets.length) return { doc: made!.doc, board: made!.report };
  // Without the network the parts get plain rows of pads, after a while.
  const late = new Promise<never>((_, no) => setTimeout(() => no(new Error('late')), 12_000));
  late.catch(() => {});
  const { doc, report } = await readSchematic(sheets, (id) => Promise.race([fetchFootprint(id), late]));
  if (made) {
    // The board says what case a part has.
    for (const p of doc.sch.parts) if (made.doc.pcb.parts.some((q) => q.id === p.id && q.type === p.type)) delete p.fp;
    doc.pcb = made.doc.pcb;
  }
  return { doc: clean(JSON.parse(JSON.stringify(packed(doc)))), ...(made && { board: made.report }), schematic: report };
}
