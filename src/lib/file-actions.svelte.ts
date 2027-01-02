// What the File menu does with the open circuit: new and opened files, saving and exporting, importing parts, the link
// to the project, autosave and version history. The page (App.svelte) gives it the project and draws its windows.
import { isLibraryName } from './library-names';
import { tick } from 'svelte';
import { bom, bomCsv } from './bom';
import { isBoardName, isSchematicName, openBoard, openProject } from './boards';
import type { Circuit, Doc } from './circuit';
import { FileError, MergeError, SAVE_FORMATS, autosave, baseName, blobOf, download, mergeDocs, readFile, saveAs, serialize } from './files';
import { tr } from './i18n';
import { PART } from './parts';
import { importFiles, isPartFileName, looksLikePartFile, removePart, type ImportReport } from './partfile';
import { deskRects } from './place';
import type { SaveFormat } from './settings';
import { fromLink, encode, packed } from './share';
import { spice } from './spice';
import { Recorder } from './versions';

/** The longest project (characters) that gets a link. */
const MAX_LINK = 300_000;

/** What the page provides. */
export type Page = {
  /** A plain copy of the open project (read in an effect, it follows every change). */
  doc(): Doc;
  /** The circuit of the view that is shown: what is exported and listed. */
  circuit(): Circuit;
  /** Puts another project in place of the open one; undo brings that back. */
  replace(d: Doc): void;
  /** Moves the view out to show everything. */
  resetView(): void;
  /** The current view as PNG (data URL) or SVG text. */
  picture(kind: 'png' | 'svg'): Promise<string | undefined>;
  /** The current view's name in the names of exported pictures. */
  viewName(): string;
  /** Opens the components panel at the imported parts. */
  /** The schematic is shown. */
  showSchematic(): void;
  showImported(): void;
  /** Opens library files (Altium's, or single ones of KiCad) in the library window. */
  openLibraries(files: File[]): void;
};

/** Files dragged onto the page; parts dragged from the panel are handled by the stage. */
export const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');

export class FileActions {
  /** Name of the circuit's file: the one last opened or saved. */
  name = $state('board');
  /** The short message in the menu bar. */
  notice = $state<{ text: string; error?: boolean } | null>(null);
  /** The link was copied a moment ago. */
  copied = $state(false);
  /** What the last import of parts brought, and whether its window is open. */
  report = $state<ImportReport | null>(null);
  reportOpen = $state(false);

  private page: Page;
  private recorder = new Recorder();
  private noticeTimer?: ReturnType<typeof setTimeout>;
  private saveTimer?: ReturnType<typeof setTimeout>;

  /** Made while the page's component starts: autosave follows the circuit as long as it lives. */
  constructor(page: Page) {
    this.page = page;
    this.recorder.begin(page.doc(), 'board');
    this.takeLinks();
    this.followChanges();
  }

  /** The project of an opened link is on the board: the address goes back to the short one. */
  private takeLinks() {
    const shorten = () => history.replaceState(null, '', location.pathname + location.search);
    if (location.hash) shorten();
    // Another link pasted into the same tab.
    $effect(() => {
      const onHash = () => {
        if (location.hash.length < 2) return;
        const d = fromLink(location.hash);
        shorten();
        if (d) this.load(d, 'board');
        else this.badLink();
      };
      addEventListener('hashchange', onHash);
      return () => removeEventListener('hashchange', onHash);
    });
  }

  /** Autosave and version history: a moment after each change, and at once when the page is closed or hidden or
   *  another circuit is opened. */
  private followChanges() {
    $effect(() => {
      this.page.doc(); // every change
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(this.saveNow, 500);
    });
    $effect(() => {
      const onHide = () => document.visibilityState === 'hidden' && this.saveNow();
      addEventListener('pagehide', this.saveNow);
      document.addEventListener('visibilitychange', onHide);
      return () => {
        removeEventListener('pagehide', this.saveNow);
        document.removeEventListener('visibilitychange', onHide);
      };
    });
  }
  private unsaved = false;
  /** Autosaves; told once when the browser does not keep it. */
  private store(d: Doc) {
    const failed = !autosave(d);
    if (failed && !this.unsaved) this.tell(tr('The browser cannot keep this project: save it to a file (Ctrl+S).'), true);
    this.unsaved = failed;
  }
  /** Autosaves a change that still waits for it. */
  saveNow = () => {
    if (this.saveTimer === undefined) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    const c = this.page.doc();
    this.store(c);
    this.recorder.record(c, this.name);
  };

  /** Shows a short message in the menu bar. */
  tell = (text: string, error = false) => {
    this.notice = { text, error };
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => (this.notice = null), error ? 6000 : 2500);
  };

  /** A part of the page did not come (no internet, or an old page after a new version). */
  notLoaded() { this.tell(tr('This could not be loaded. Check the internet connection, or reload the page.'), true); }
  badLink() { this.tell(tr('This link is damaged or incomplete, so it was not opened. Ask for it again or for the project file.'), true); }

  /** Opens another circuit named `name`, or (without a name) a changed version of the open one. Undo brings back what was there. */
  load(c: Doc, name?: string) {
    const desk = () => JSON.stringify(deskRects(this.page.doc().pcb));
    const before = desk();
    this.saveNow();
    this.page.replace(c);
    // Not left to the closing of the page: a browser may start the next one before this one gets to it.
    this.store(this.page.doc());
    if (name !== undefined) {
      this.name = name;
      this.recorder.begin(this.page.doc(), name);
    }
    // Another board or other things beside it: the view moves to show them all.
    if (desk() !== before) tick().then(() => this.page.resetView());
  }

  async copyLink() {
    const d = this.page.doc();
    // A board this large (an imported one, usually) makes a link no browser takes.
    if (JSON.stringify(packed(d)).length > MAX_LINK) return this.tell(tr('This board is too large for a link: save it as a file.'), true);
    const link = new URL('#' + encode(d), location.href).href;
    try {
      await navigator.clipboard.writeText(link);
      this.copied = true;
      this.tell(tr('Link copied.'));
      setTimeout(() => (this.copied = false), 1500);
    } catch {
      prompt(tr('Copy this link:'), link);
    }
  }

  /** Save window answered: the file in the chosen format, in the browser's Save as window where there is one. */
  async save(name: string, format: SaveFormat) {
    this.name = name;
    const kind = SAVE_FORMATS[format];
    const make = async (): Promise<string | Blob> => {
      if (format === 'circuit') return serialize(this.page.doc(), name);
      if (format === 'cir') return spice(this.page.circuit(), name);
      if (format === 'bom') return bomCsv(bom(this.page.circuit()));
      const pic = await this.page.picture(format);
      if (!pic) throw new Error('no picture');
      return pic;
    };
    try {
      const saved = await saveAs(name + kind.ext, kind, make);
      if (saved) this.tell(tr`Saved ${saved}`);
    } catch (e) {
      console.error(e);
      this.tell(format === 'png' || format === 'svg' ? tr('The picture could not be made.') : tr('The file could not be saved.'), true);
    }
  }

  async open(file?: File | null, all: File[] = file ? [file] : []) {
    if (!file) return;
    const kicad = all.filter((f) => isBoardName(f.name) || isSchematicName(f.name));
    if (kicad.some((f) => isSchematicName(f.name))) return this.openBoard(kicad);
    if (isBoardName(file.name)) return this.openBoard([file]);
    if (isLibraryName(file.name)) return this.page.openLibraries([file]);
    // A part file or a SPICE library opened like a circuit is imported instead.
    if (isPartFileName(file.name) || (file.size < 1e6 && looksLikePartFile(await file.text()))) return this.importParts([file]);
    try {
      this.load(await readFile(file), baseName(file.name));
      tick().then(() => this.page.resetView());
      this.tell(tr`Opened ${file.name}`);
    } catch (e) {
      this.tell(e instanceof FileError ? `${file.name}: ${tr(e.message)}` : tr`Cannot open ${file.name}.`, true);
      if (!(e instanceof FileError)) console.error(e);
    }
  }

  /** Opens a board of KiCad or Altium and tells what became of it. */
  async openBoard(files: File[]) {
    const file = files[0];
    this.tell(tr`Reading ${file.name}…`);
    // The message is drawn before the work starts: a large board takes some seconds.
    await new Promise((r) => setTimeout(r, 30));
    try {
      const { doc, board, schematic } = files.some((f) => isSchematicName(f.name)) ? await openProject(files) : await openBoard(file).then((r) => ({ doc: r.doc, board: r.report, schematic: undefined }));
      this.load(doc, baseName((schematic ?? board)!.name.replace(/^.*\//, '').replace(/\.(kicad_pcb|kicad_sch|pcbdoc)$/i, '')));
      if (schematic && !board) this.page.showSchematic();
      tick().then(() => this.page.resetView());
      this.report = { parts: [], notes: [], errors: [], board, schematic };
      this.reportOpen = true;
      this.notice = null;
    } catch (e) {
      this.tell(e instanceof Error && e.message ? `${file.name}: ${tr(e.message)}` : tr`Cannot open ${file.name}.`, true);
      if (!(e instanceof FileError)) console.error(e);
    }
  }

  /** Adds a saved project to the open one, to the right (undo takes it out again). */
  async insert(file?: File | null) {
    if (!file) return;
    if (isBoardName(file.name)) return this.openBoard([file]);
    try {
      const extra = await readFile(file);
      this.load(mergeDocs(this.page.doc(), extra));
      tick().then(() => this.page.resetView());
      this.tell(tr`Inserted ${file.name}`);
    } catch (e) {
      const known = e instanceof FileError || e instanceof MergeError;
      this.tell(known ? `${file.name}: ${tr((e as Error).message)}` : tr`Cannot insert ${file.name}.`, true);
      if (!known) console.error(e);
    }
  }

  /** Files dropped on the page. */
  drop = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const files = [...e.dataTransfer!.files];
    // Dropped SPICE netlists (.cir) are read for their models too (File → Open file says it is not a circuit).
    const libs = files.filter((f) => isLibraryName(f.name));
    if (libs.length) return this.page.openLibraries(libs);
    const parts = files.filter((f) => isPartFileName(f.name) || /\.cir$/i.test(f.name));
    if (parts.length) this.importParts(parts);
    else this.open(files[0], files);
  };

  /** Imported parts (File → Import part…, or dropping part files / SPICE libraries on the page). */
  async importParts(files: File[]) {
    const libs = files.filter((f) => isLibraryName(f.name));
    if (libs.length) this.page.openLibraries(libs);
    files = files.filter((f) => !libs.includes(f));
    if (!files.length) return;
    const report = (this.report = await importFiles(files));
    if (report.parts.length) this.page.showImported();
    if (report.notes.length || report.errors.length) this.reportOpen = true;
    else this.tell(tr`Imported ${report.parts.join(', ')}`);
  }
  removeType = (type: string) => {
    const name = PART[type]?.name ?? type;
    removePart(type);
    this.tell(tr`Removed ${name} from the components (parts already on the board stay)`);
  };

  /** Exports the current view as PNG or SVG. */
  async exportImage(kind: 'png' | 'svg') {
    try {
      const pic = await this.page.picture(kind);
      const view = this.page.viewName();
      if (pic) download(`${this.name === view ? view : `${this.name}-${view}`}.${kind}`, await blobOf(pic, SAVE_FORMATS[kind].type));
    } catch (e) {
      console.error(e);
      this.tell(tr('The picture could not be made.'), true);
    }
  }
  /** The board, its rules and the schematic as a KiCad project in one ZIP. */
  async exportKicad() {
    const { pcb, sch } = this.page.doc(), name = this.name, got = await Promise.all([import('./boards/kicad-out'), import('./boards/kicad-sch'), import('./zip')]).catch(() => null);
    if (!got) return this.notLoaded();
    const [{ kicadFootprints, kicadPcb, kicadProject, kicadRules }, { kicadSheets, kicadSymbols }, { zip }] = got, book: Parameters<typeof kicadSymbols>[0] = { lib: new Map(), known: new Map() };
    const file = name.replace(/[\\/:*?"<>|]/g, '_');
    const files = [{ name: `${file}/${file}.kicad_pro`, data: kicadProject(pcb, file) }, { name: `${file}/${file}.kicad_pcb`, data: kicadPcb(pcb, name) }, ...(sch.parts.length ? kicadSheets(sch, file, pcb, book).map((f) => ({ ...f, name: `${file}/${f.name}` })) : [])];
    const rules = kicadRules(pcb), feet = kicadFootprints(pcb, sch), table = (kind: string, uri: string) => ({ name: `${file}/${kind}-lib-table`, data: `(${kind}_lib_table\n  (version 7)\n  (lib (name "PCB_simulator")(type "KiCad")(uri "\${KIPRJMOD}/${uri}")(options "")(descr ""))\n)\n` });
    if (rules) files.push({ name: `${file}/${file}.kicad_dru`, data: rules });
    if (feet.length) files.push(...feet.map((f) => ({ ...f, name: `${file}/PCB_simulator.pretty/${f.name}` })), table('fp', 'PCB_simulator.pretty'));
    if (book.lib.size) files.push({ name: `${file}/PCB_simulator.kicad_sym`, data: kicadSymbols(book) }, table('sym', 'PCB_simulator.kicad_sym'));
    download(`${file}-kicad.zip`, new Blob([zip(files)], { type: 'application/zip' }), 'application/zip');
  }
  exportSpice() {
    download(`${this.name}.cir`, spice(this.page.circuit(), this.name), 'text/plain');
  }
}
