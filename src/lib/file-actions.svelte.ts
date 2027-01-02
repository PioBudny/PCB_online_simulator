// What the File menu does with the open circuit: new and opened files, saving and exporting, importing parts, the link
// in the address, autosave and version history. The page (App.svelte) gives it the circuit and draws its windows.
import { isLibraryName } from './library-names';
import { tick } from 'svelte';
import { bom, bomCsv } from './bom';
import { isBoardName, openBoard } from './boards';
import type { Circuit, Doc } from './circuit';
import { FileError, MergeError, SAVE_FORMATS, autosave, baseName, blobOf, download, markOldLink, mergeDocs, readFile, saveAs, serialize } from './files';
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

  /** The project does not fit in a link. */
  private large = false;
  private page: Page;
  private recorder = new Recorder();
  private noticeTimer?: ReturnType<typeof setTimeout>;
  private linkTimer?: ReturnType<typeof setTimeout>;
  private saveTimer?: ReturnType<typeof setTimeout>;

  /** Made while the page's component starts: the link and autosave follow the circuit as long as it lives. */
  constructor(page: Page) {
    this.page = page;
    this.recorder.begin(page.doc(), 'board');
    this.followLink();
    this.followChanges();
  }

  private followLink() {
    // The link is updated with a delay because browsers limit how often the address may change.
    $effect(() => {
      this.page.doc(); // every change
      clearTimeout(this.linkTimer);
      this.linkTimer = setTimeout(this.link, 300);
    });
    // Another link pasted into the same tab.
    $effect(() => {
      const onHash = (e: HashChangeEvent) => {
        const d = fromLink(location.hash);
        if (d) return this.load(d, 'board');
        history.replaceState(null, '', e.oldURL);
        this.badLink();
      };
      addEventListener('hashchange', onHash);
      return () => removeEventListener('hashchange', onHash);
    });
  }

  /** Writes the project into the address. */
  private link = () => {
    const d = this.page.doc();
    // A board this large (an imported one, usually) makes a link no browser takes: there is none then.
    this.large = JSON.stringify(packed(d)).length > MAX_LINK;
    const hash = this.large ? '' : '#' + encode(d);
    try {
      if (location.hash !== hash) history.replaceState(null, '', hash || location.pathname + location.search);
    } catch {}
  };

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
      const onLeave = () => {
        this.saveNow();
        // Only a page whose link lags behind: another tab may have saved something newer meanwhile.
        if (this.linkLags()) this.keep();
      };
      addEventListener('pagehide', onLeave);
      document.addEventListener('visibilitychange', onHide);
      return () => {
        removeEventListener('pagehide', onLeave);
        document.removeEventListener('visibilitychange', onHide);
      };
    });
  }
  /** Loaded again now, the page would open the link, which follows changes later than the autosave. */
  private linkLags = () => location.hash.length > 1 && location.hash !== '#' + encode(this.page.doc());
  private unsaved = false;
  /** Autosaves; told once when the browser does not keep it. */
  private store(d: Doc) {
    const failed = !autosave(d);
    if (failed && !this.unsaved) this.tell(tr('The browser cannot keep this project: save it to a file (Ctrl+S).'), true);
    this.unsaved = failed;
  }
  /** Autosaves at once, and notes when the link is older. */
  private keep() {
    this.store(this.page.doc());
    if (this.linkLags()) markOldLink();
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
    this.keep();
    if (name !== undefined) {
      this.name = name;
      this.recorder.begin(this.page.doc(), name);
    }
    // Another board or other things beside it: the view moves to show them all.
    if (desk() !== before) tick().then(() => this.page.resetView());
  }

  async copyLink() {
    this.link();
    if (this.large) return this.tell(tr('This board is too large for a link: save it as a file.'), true);
    try {
      await navigator.clipboard.writeText(location.href);
      this.copied = true;
      this.tell(tr('Link copied.'));
      setTimeout(() => (this.copied = false), 1500);
    } catch {
      prompt(tr('Copy this link:'), location.href);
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

  async open(file?: File | null) {
    if (!file) return;
    if (isBoardName(file.name)) return this.openBoard(file);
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
  async openBoard(file: File) {
    this.tell(tr`Reading ${file.name}…`);
    // The message is drawn before the work starts: a large board takes some seconds.
    await new Promise((r) => setTimeout(r, 30));
    try {
      const { doc, report } = await openBoard(file);
      this.load(doc, baseName(file.name.replace(/\.(kicad_pcb|pcbdoc)$/i, '')));
      tick().then(() => this.page.resetView());
      this.report = { parts: [], notes: [], errors: [], board: report };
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
    if (isBoardName(file.name)) return this.openBoard(file);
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
    else this.open(files[0]);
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
    const [{ kicadPcb, kicadProject }, { kicadSheets }, { zip }] = got;
    const file = name.replace(/[\\/:*?"<>|]/g, '_');
    const files = [{ name: `${file}/${file}.kicad_pro`, data: kicadProject(pcb, file) }, { name: `${file}/${file}.kicad_pcb`, data: kicadPcb(pcb, name) }, ...(sch.parts.length ? kicadSheets(sch, file, pcb).map((f) => ({ ...f, name: `${file}/${f.name}` })) : [])];
    download(`${file}-kicad.zip`, new Blob([zip(files)], { type: 'application/zip' }), 'application/zip');
  }
  exportSpice() {
    download(`${this.name}.cir`, spice(this.page.circuit(), this.name), 'text/plain');
  }
}
