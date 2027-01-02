<script lang="ts" module>
  import { GutterMarker } from '@codemirror/view';
  export type CodeLang = 'arduino' | 'micropython' | 'vhdl' | 'sv';
  export type Mark = { line: number; kind: 'error' | 'warning' | 'note'; text: string };

  /** A breakpoint right of the line number. */
  class Dot extends GutterMarker {
    toDOM() {
      const el = document.createElement('span');
      el.className = 'breakpoint';
      el.textContent = '●';
      return el;
    }
  }
</script>

<script lang="ts">
  // The editor of the big Program view (CodeMirror, loaded when that view is first used): line numbers, colors of the
  // language, words offered while typing, find and replace (Ctrl+F), the compiler's messages at their lines, and for the
  // debugger breakpoints right of the line numbers, the line where the program stands and values under the mouse.
  import { onMount } from 'svelte';
  import { basicSetup } from 'codemirror';
  import { completeFromList } from '@codemirror/autocomplete';
  import { cpp, cppLanguage } from '@codemirror/lang-cpp';
  import { python, pythonLanguage } from '@codemirror/lang-python';
  import { HighlightStyle, StreamLanguage, indentUnit, syntaxHighlighting } from '@codemirror/language';
  import { verilog } from '@codemirror/legacy-modes/mode/verilog';
  import { vhdl } from '@codemirror/legacy-modes/mode/vhdl';
  import { lintGutter, setDiagnostics } from '@codemirror/lint';
  import { Compartment, EditorState, Prec, RangeSet, StateEffect, StateField, type Extension } from '@codemirror/state';
  import { Decoration, EditorView, gutter, hoverTooltip, keymap, lineNumbers, type DecorationSet } from '@codemirror/view';
  import { indentWithTab, redo, selectAll, undo } from '@codemirror/commands';
  import { openSearchPanel } from '@codemirror/search';
  import { tags as t } from '@lezer/highlight';
  import { tr } from '../lib/i18n';

  type Props = { value: string; lang: CodeLang; label: string; marks: Mark[]; run: () => void; debug?: Debug };
  /** What the debugger shows in the code: see lib/debug/session.svelte.ts. */
  type Debug = { breakpoints: number[]; line: number; stopped: boolean; toggle(line: number): void; place(lines: number[]): void; until(line: number): void; valueOf(name: string): string | undefined };
  let { value = $bindable(), lang, label, marks, run, debug }: Props = $props();
  let host: HTMLDivElement;
  let view = $state.raw<EditorView>();

  const words = (type: string, list: string) => list.split(' ').map((label) => ({ label, type }));
  const ARDUINO = [
    ...words('function', 'pinMode digitalWrite digitalRead analogWrite analogRead analogReference delay delayMicroseconds millis micros map constrain random randomSeed tone noTone pulseIn shiftIn shiftOut attachInterrupt detachInterrupt digitalPinToInterrupt min max abs setup loop'),
    ...words('variable', 'Serial Serial.begin Serial.print Serial.println Serial.available Serial.read Serial.readStringUntil Serial.parseInt Serial.write Wire SPI'),
    ...words('constant', 'HIGH LOW INPUT OUTPUT INPUT_PULLUP LED_BUILTIN A0 A1 A2 A3 A4 A5 A6 A7 RISING FALLING CHANGE'),
  ];
  const MICROPYTHON = [
    ...words('namespace', 'machine time sys'),
    ...words('class', 'Pin PWM ADC I2C SPI UART Timer'),
    ...words('constant', 'Pin.IN Pin.OUT Pin.PULL_UP Pin.PULL_DOWN Pin.IRQ_RISING Pin.IRQ_FALLING'),
    ...words('function', 'time.sleep time.sleep_ms time.sleep_us time.ticks_ms time.ticks_us time.ticks_diff'),
    ...words('method', 'value on off toggle irq freq duty_u16 read_u16 readinto writeto readfrom any'),
  ];
  const LANGS: Record<CodeLang, () => Extension> = {
    arduino: () => [cpp(), cppLanguage.data.of({ autocomplete: completeFromList(ARDUINO) }), indentUnit.of('  ')],
    micropython: () => [python(), pythonLanguage.data.of({ autocomplete: completeFromList(MICROPYTHON) }), indentUnit.of('    ')],
    vhdl: () => [StreamLanguage.define(vhdl), indentUnit.of('  ')],
    sv: () => [StreamLanguage.define(verilog), indentUnit.of('  ')],
  };

  // The page's own colors (app.css), so both themes fit.
  const LOOK = EditorView.theme({
    '&': { height: '100%', color: 'var(--fg)', backgroundColor: 'var(--bg)' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { font: '0.85rem/1.45 ui-monospace, Menlo, Consolas, monospace' },
    '.cm-content': { caretColor: 'var(--fg)' },
    '.cm-cursor': { borderLeftColor: 'var(--fg)' },
    '.cm-gutters': { backgroundColor: 'var(--bar)', color: 'var(--faint)', borderRight: '1px solid var(--line)' },
    '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb, var(--accent) 10%, transparent)' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'color-mix(in srgb, var(--accent) 35%, transparent)' },
    '.cm-panels, .cm-tooltip': { backgroundColor: 'var(--surface)', color: 'var(--fg)', borderColor: 'var(--control-line)' },
    '.cm-textfield, .cm-button': { backgroundColor: 'var(--control)', backgroundImage: 'none', color: 'var(--fg)', borderColor: 'var(--control-line)' },
    '.cm-breakpoints': { width: '0.8rem', cursor: 'pointer' },
    // Narrow: only the number, the breakpoint and the fold arrow. (The arrow's letter sits low in its line.)
    '.cm-lineNumbers .cm-gutterElement': { minWidth: '1.4rem', padding: '0 1px 0 4px' },
    '.cm-foldGutter .cm-gutterElement span': { display: 'block', padding: '0 2px', transform: 'translateY(-0.2em)' },
    '.cm-breakpoints .cm-gutterElement:hover:not(:has(.breakpoint))::before': { content: '"●"', color: '#d23', opacity: 0.35 },
    '.breakpoint': { color: '#d23' },
    '.cm-stopped': { backgroundColor: 'color-mix(in srgb, #e6b800 30%, transparent)' },
    '.cm-tooltip-hover': { padding: '0.15rem 0.4rem', font: '0.8rem ui-monospace, Menlo, Consolas, monospace' },
    '.cm-foldPlaceholder': { backgroundColor: 'var(--hover)', color: 'var(--muted)', border: 'none' },
  });
  const COLORS = syntaxHighlighting(HighlightStyle.define([
    { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword], color: 'var(--code-keyword)' },
    { tag: [t.string, t.character, t.special(t.string)], color: 'var(--code-string)' },
    { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--code-number)' },
    { tag: [t.comment, t.meta, t.processingInstruction], color: 'var(--code-comment)' },
    { tag: [t.typeName, t.className, t.standard(t.name)], color: 'var(--code-type)' },
    { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--code-function)' },
  ]));
  const phrases = () => EditorState.phrases.of({
    Find: tr('Find'), Replace: tr('Replace'), next: tr('next'), previous: tr('previous'), all: tr('all'), replace: tr('replace'), 'replace all': tr('replace all'),
    'match case': tr('match case'), regexp: tr('regular expression'), 'by word': tr('whole words'), close: tr('Close'),
  });

  // The breakpoints and the line where the program stands come from outside; the breakpoints move with the text.
  const setBreakpoints = StateEffect.define<RangeSet<GutterMarker>>(), setStop = StateEffect.define<DecorationSet>();
  const dot = new Dot();
  const dots = StateField.define<RangeSet<GutterMarker>>({
    create: () => RangeSet.empty,
    update: (set, tr) => tr.effects.reduce((s, e) => (e.is(setBreakpoints) ? e.value : s), set.map(tr.changes)),
  });
  const stopLine = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update: (set, tr) => tr.effects.reduce((s, e) => (e.is(setStop) ? e.value : s), set.map(tr.changes)),
    provide: (f) => EditorView.decorations.from(f),
  });
  const linesOf = (state: EditorState) => {
    const lines: number[] = [];
    state.field(dots).between(0, state.doc.length, (at) => void lines.push(state.doc.lineAt(at).number));
    return lines;
  };
  const debugging = (): Extension => [
    dots, stopLine,
    gutter({
      class: 'cm-breakpoints',
      markers: (v) => v.state.field(dots),
      initialSpacer: () => dot,
      renderEmptyElements: true,
      domEventHandlers: { mousedown: (v, line) => (debug!.toggle(v.state.doc.lineAt(line.from).number), true) },
    }),
    keymap.of([{ key: 'F9', run: (v) => (debug!.toggle(v.state.doc.lineAt(v.state.selection.main.head).number), true) }]),
    hoverTooltip((v, at) => {
      const word = v.state.wordAt(at);
      const text = word && debug!.valueOf(v.state.sliceDoc(word.from, word.to));
      if (!text) return null;
      return { pos: word.from, end: word.to, above: true, create: () => ({ dom: Object.assign(document.createElement('div'), { textContent: `${v.state.sliceDoc(word.from, word.to)} = ${text}` }) }) };
    }),
  ];
  $effect(() => {
    if (!view || !debug) return;
    const { doc } = view.state;
    const lines = debug.breakpoints.filter((l) => l <= doc.lines);
    if (lines.join() !== linesOf(view.state).join()) view.dispatch({ effects: setBreakpoints.of(RangeSet.of(lines.map((l) => dot.range(doc.line(l).from)), true)) });
  });
  $effect(() => {
    if (!view || !debug) return;
    const { doc } = view.state;
    const at = debug.line >= 1 && debug.line <= doc.lines ? doc.line(debug.line).from : undefined;
    view.dispatch({ effects: at === undefined ? setStop.of(Decoration.none) : [setStop.of(Decoration.set(Decoration.line({ class: 'cm-stopped' }).range(at))), EditorView.scrollIntoView(at, { y: 'nearest', yMargin: 60 })] });
  });

  const language = new Compartment();
  /** The column of the error icons is there only while there are messages, so the numbers' column stays narrow. */
  const errorColumn = new Compartment();
  onMount(() => {
    const dark = new Compartment();
    const isDark = () => EditorView.darkTheme.of(document.documentElement.dataset.theme === 'dark');
    const made = new EditorView({
      parent: host,
      doc: value,
      extensions: [
        Prec.highest(keymap.of([{ key: 'Mod-Enter', run: () => (run(), true) }])), debug ? [lineNumbers(), debugging()] : [], basicSetup, keymap.of([indentWithTab]), errorColumn.of([]), LOOK, COLORS, phrases(),
        language.of(LANGS[lang]()), dark.of(isDark()), EditorView.contentAttributes.of(() => ({ 'aria-label': label })),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged) return;
          value = u.state.doc.toString();
          if (debug && debug.breakpoints.length) debug.place(linesOf(u.state));
        }),
      ],
    });
    view = made;
    const themes = new MutationObserver(() => made.dispatch({ effects: dark.reconfigure(isDark()) }));
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => (themes.disconnect(), made.destroy());
  });
  $effect(() => view?.dispatch({ effects: language.reconfigure(LANGS[lang]()) }));
  // A text from outside: an example, a file, undo.
  $effect(() => {
    if (view && value !== view.state.doc.toString()) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
  });
  $effect(() => {
    if (!view) return;
    const doc = view.state.doc;
    view.dispatch({ effects: errorColumn.reconfigure(marks.length ? lintGutter() : []) });
    view.dispatch(setDiagnostics(view.state, marks.filter((m) => m.line >= 1 && m.line <= doc.lines).map((m) => {
      const { from, to } = doc.line(m.line);
      return { from, to, severity: m.kind === 'note' ? 'info' : m.kind, message: m.text };
    })));
  });

  // Our own menu of the right button, in place of the browser's: breakpoints first, then the editing.
  let menu = $state<{ x: number; y: number; line: number; picked: boolean }>();
  let blocked = $state(false);
  function contextmenu(e: MouseEvent) {
    if (!view || (e.target as Element).closest('.cm-panels')) return;
    e.preventDefault();
    const line = view.state.doc.lineAt(view.lineBlockAtHeight(e.clientY - view.documentTop).from).number;
    const at = view.posAtCoords({ x: e.clientX, y: e.clientY });
    // A click outside the selected text moves the cursor there, as in other editors.
    const { from, to } = view.state.selection.main;
    if (at !== null && (at < from || at > to || from === to)) view.dispatch({ selection: { anchor: at } });
    blocked = false;
    menu = { x: e.clientX, y: e.clientY, line, picked: !view.state.selection.main.empty };
  }
  function act(f: (v: EditorView) => unknown) {
    menu = undefined;
    view!.focus();
    f(view!);
  }
  const picked = (v: EditorView) => v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to);
  const copy = (v: EditorView, cut = false) => navigator.clipboard.writeText(picked(v)).then(() => cut && v.dispatch(v.state.replaceSelection('')));
  async function paste() {
    try {
      const text = await navigator.clipboard.readText();
      act((v) => v.dispatch(v.state.replaceSelection(text)));
    } catch {
      blocked = true;
    }
  }
  /** The menu where it fits. */
  function place(el: HTMLElement, m: { x: number; y: number }) {
    el.showPopover();
    el.style.left = `${Math.min(m.x, innerWidth - el.offsetWidth - 4)}px`;
    el.style.top = `${Math.min(m.y, innerHeight - el.offsetHeight - 4)}px`;
    el.querySelector('button')!.focus();
  }

  /** Puts the cursor at a line and brings it into view. */
  export function goTo(line: number) {
    if (!view || line < 1 || line > view.state.doc.lines) return;
    const { from, to } = view.state.doc.line(line);
    view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
    view.focus();
  }
</script>

<svelte:window onpointerdown={(e) => menu && !(e.target as Element).closest?.('.code-menu') && (menu = undefined)} onkeydown={(e) => e.key === 'Escape' && (menu = undefined)} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="editor" bind:this={host} oncontextmenu={contextmenu}></div>
{#snippet item(label: string, key: string, action: () => void, off = false)}
  <button role="menuitem" disabled={off} onclick={action}>{label}<kbd>{key}</kbd></button>
{/snippet}
{#if menu}
  {#key menu}
    <div class="code-menu" role="menu" tabindex="-1" popover="manual" use:place={menu} oncontextmenu={(e) => e.preventDefault()}>
      {#if debug}
        {@render item(debug.breakpoints.includes(menu.line) ? tr`Remove the breakpoint at line ${menu.line}` : tr`Add a breakpoint at line ${menu.line}`, 'F9', () => { const l = menu!.line; act(() => debug.toggle(l)); })}
        {@render item(tr('Run to this line'), '', () => { const l = menu!.line; act(() => debug.until(l)); }, !debug.stopped)}
        {@render item(tr('Remove all breakpoints'), '', () => act(() => debug.place([])), !debug.breakpoints.length)}
        <hr />
      {/if}
      {@render item(tr('Cut'), 'Ctrl+X', () => act((v) => copy(v, true)), !menu.picked)}
      {@render item(tr('Copy'), 'Ctrl+C', () => act(copy), !menu.picked)}
      {@render item(tr('Paste'), 'Ctrl+V', paste)}
      {@render item(tr('Select all'), 'Ctrl+A', () => act(selectAll))}
      <hr />
      {@render item(tr('Undo'), 'Ctrl+Z', () => act(undo))}
      {@render item(tr('Redo'), 'Ctrl+Y', () => act(redo))}
      {@render item(tr('Find'), 'Ctrl+F', () => { menu = undefined; openSearchPanel(view!); })}
      {#if blocked}<p>{tr('The browser does not let the page read the clipboard: press Ctrl+V.')}</p>{/if}
    </div>
  {/key}
{/if}

<style>
  .code-menu { position: fixed; inset: auto; margin: 0; min-width: 15rem; padding: 0.25rem; color: var(--fg); background: var(--surface); border: 1px solid var(--control-line); border-radius: 8px; box-shadow: 0 6px 20px var(--shadow); font-size: 0.82rem; }
  .code-menu button { display: flex; width: 100%; justify-content: space-between; gap: 1.5rem; padding: 0.25rem 0.6rem; border: none; border-radius: 4px; background: none; text-align: left; }
  .code-menu button:hover:enabled, .code-menu button:focus-visible { background: var(--hover); }
  .code-menu button:disabled { color: var(--faint); }
  .code-menu kbd { font: inherit; color: var(--muted); }
  .code-menu hr { margin: 0.25rem 0; border: none; border-top: 1px solid var(--line); }
  .code-menu p { max-width: 16rem; margin: 0.3rem 0.6rem; color: var(--error); font-size: 0.78rem; }
  .editor { flex: 3; min-height: 8rem; overflow: hidden; border: 1px solid var(--control-line); border-radius: 4px; }
</style>
