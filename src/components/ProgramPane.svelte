<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { autoIndent } from '../lib/indent';
  import { into } from '../lib/into';
  import { FORMATS, programFile, type Format } from '../lib/firmware';
  import { download } from '../lib/files';
  import { DebugSession } from '../lib/debug/session.svelte';
  import type { Command } from '../lib/debug/types';
  import DebugPane from './DebugPane.svelte';
  import ProgramBar from './ProgramBar.svelte';
  import SerialPlot from './SerialPlot.svelte';
  import { floating } from '../lib/windows';
  import { tr } from '../lib/i18n';
  import { nameOf } from '../lib/parts/names';
  import ProgramButtons, { type Frame } from './ProgramButtons.svelte';
  import type { Circuit } from '../lib/circuit';
  import type { Result, Sim } from '../lib/simulate';
  import type { NetIndex } from '../lib/nets';
  import { traceback } from '../lib/traceback';
  import PinTable from './PinTable.svelte';
  import { PART } from '../lib/parts';
  import { ARDUINO_EXAMPLES, NUCLEO_EXAMPLES, PICO_EXAMPLES, type Example } from '../lib/parts/mcu';
  import { draftKey, draftOf, keepDraft } from '../lib/drafts';
  import { compileSketch, loadFailed } from '../lib/arduino';
  import type { Diagnostic } from '../lib/arduino/compile';

  // The Program window of a microcontroller board: its program (a MicroPython editor for the Picos and the STM32, an Arduino sketch
  // compiled here in the browser for the Nano, or a .hex file from the Arduino IDE) and the serial monitor.
  type Props = { circuit: Circuit; sim: Sim; id: string; snapshot: () => void; frame: Frame; result: Result; nets: NetIndex };
  let { circuit, sim, id, snapshot, frame, result, nets }: Props = $props();

  const docked = $derived(frame.docked);
  const big = $derived(frame.big);
  const inst = $derived(circuit.parts.find((p) => p.id === id));
  const def = $derived(inst && PART[inst.type]);
  const python = $derived(def?.program === 'micropython');
  const examples = $derived<Example[]>(inst?.type === 'nucleo' ? NUCLEO_EXAMPLES : python ? PICO_EXAMPLES : ARDUINO_EXAMPLES);

  /** Text in the editor; for a MicroPython board it runs only once sent to the board (Run). */
  let draft = $state('');
  /** Blocks tab: the program as blocks (JSON, kept in the circuit as `blocks`) and the code they make. */
  let tab = $state<'blocks' | 'code'>('code');
  let blocks = $state('');
  let generated = $state('');
  /** The code was edited by hand: the first click on Blocks only warns that the blocks will replace it. */
  let warnBlocks = $state(false);
  const handEdited = $derived(tab === 'code' && draft.trim() !== '' && draft !== generated && !examples.some((e) => e.src === draft));
  /** The example picked over code edited by hand: picked once more it replaces that code. */
  let warnExample = $state<Example | null>(null);
  const source = () => String((python ? inst?.p.script : inst?.p.src) ?? '');
  // The board's program as this window last saw it. When it changes elsewhere (undo, another circuit), the editor follows
  // unless it holds text that was not sent.
  let stored: string | undefined;
  $effect(() => {
    if (!inst) return;
    const [was, now, own, key] = [stored, source(), String(inst.p.blocks ?? ''), draftKey(circuit, inst)];
    stored = now;
    untrack(() => {
      if (now === was || (was !== undefined && draft !== was)) return;
      const kept = was === undefined ? draftOf(key, now) : undefined;
      draft = kept?.text ?? now;
      if (session.state !== 'starting') session.end();
      blocks = kept ? (kept.blocks ?? '') : own;
      if (kept?.blocks) generated = draft;
      tab = blocks ? 'blocks' : 'code';
      diags = [];
      status = error = '';
    });
  });
  $effect(() => {
    if (inst) keepDraft({ on: draftKey(circuit, inst), from: source(), text: draft, ...(blocks && draft === generated && { blocks }) });
  });
  function showBlocks() {
    if (tab === 'blocks') return;
    if (handEdited && !warnBlocks) return void (warnBlocks = true);
    warnBlocks = false;
    tab = 'blocks';
  }
  function blocksChanged(json: string, code: string) {
    blocks = json;
    generated = draft = code;
  }
  const changed = $derived(!!inst && draft !== String((python ? inst.p.script : inst.p.src) ?? ''));
  let error = $state('');
  /** Compiler messages of the last compile, and what it is doing now. */
  let diags = $state<Diagnostic[]>([]);
  let status = $state('');
  let busy = $state(false);
  let editor = $state<HTMLTextAreaElement>();
  /** The editor of the big view. */
  let code = $state<{ goTo(line: number): void }>();

  /** Puts the program on the board; true when it is there. */
  async function run(): Promise<boolean> {
    if (!inst || busy) return false;
    session.end();
    const ex = examples.find((e) => e.src === draft);
    const fromBlocks = draft === generated && !!blocks;
    const program = ex?.id ?? (fromBlocks ? 'blocks' : 'my program');
    const kept = fromBlocks ? blocks : '';
    if (python) {
      snapshot();
      inst.p = { ...inst.p, script: draft, program, blocks: kept };
      return true;
    }
    const [target, src] = [inst, draft];
    busy = true;
    error = '';
    status = tr('Compiling… (the first time the compiler is downloaded, about 6 MB)');
    const r = await compileSketch(src);
    busy = false;
    if ('failed' in r) return (error = loadFailed(r.failed)), (status = ''), false;
    diags = r.diagnostics;
    if (r.hex === null) return (status = ''), false;
    status = tr`Uploaded: ${r.flash} of 32256 bytes of program memory, ${r.ram} of 2048 bytes of RAM.`;
    snapshot();
    target.p = { ...target.p, hex: r.hex, src, program, blocks: kept };
    return true;
  }

  // The debugger (only in the big view).
  const session = untrack(() => new DebugSession(sim, id, () => frame.run()));
  onDestroy(() => session.end());
  // It debugs the program as it was sent: an edit ends it, and so does leaving the big view.
  $effect(() => {
    if (session.on && (changed || !big)) untrack(() => session.end());
  });
  // (`result` is new about 30 times a second while time runs.)
  $effect(() => {
    void result;
    untrack(() => session.read());
  });
  async function debug() {
    if (!draft.trim() || session.state === 'starting') return;
    frame.show('debug');
    frame.show('vars');
    tab = 'code';
    if (changed && !(await run())) return;
    await session.start(python, draft);
  }
  function command(c: Command) {
    if (c === 'restart') debug();
    else if (c === 'stop') session.end();
    else if (c === 'pause') session.pause();
    else session.go(c);
  }
  /** The keys of VS Code's debugger, for the chosen board of the big view. */
  function debugKeys(e: KeyboardEvent) {
    if (!big || !frame.tools.debug || e.altKey || document.querySelector('dialog:modal')) return;
    const key = `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.key}`;
    const c = ({ F5: session.on ? 'run' : 'start', F6: 'pause', F10: 'over', F11: 'into', 'Shift+F11': 'out', 'Shift+F5': 'stop', 'Ctrl+Shift+F5': 'restart' } as Record<string, Command | 'start'>)[key];
    if (!c || (c !== 'start' && !session.on)) return;
    e.preventDefault();
    if (c === 'start') debug();
    else command(c);
  }

  /** The files this program can be saved as for the real board (File → Export code to…). */
  export const formats = () => (FORMATS[inst?.type ?? ''] ?? []).filter((f) => f.format !== 'ino' || draft.trim());
  /** Saves one of them, with the text in the editor; returns what went wrong. */
  export async function save(format: Format): Promise<string> {
    if (!inst) return '';
    // (A .hex file that was loaded has no text here.)
    if (format === 'hex' && !python && changed && draft.trim() && !(await run())) return error || tr('The sketch did not compile: its Program window shows why.');
    try {
      const bytes = await programFile(inst.type, format, { src: draft, hex: String(inst.p.hex ?? '') });
      download(format === 'py' ? 'main.py' : `${id}.${format}`, new Blob([bytes as BlobPart]));
      return '';
    } catch (e) {
      return tr(e instanceof Error ? e.message : String(e));
    }
  }

  function hexPicked(e: Event & { currentTarget: HTMLInputElement }) {
    const f = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (f) loadHex(f);
  }

  /** Puts the cursor at the start of a line of the sketch. */
  function goTo(line: number) {
    if (big) return code?.goTo(line);
    if (!editor || line < 1) return;
    const at = draft.split('\n').slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    editor.focus();
    editor.setSelectionRange(at, at + (draft.slice(at).indexOf('\n') + 1 || draft.length - at));
    editor.scrollTop = Math.max(0, (line - 3) * parseFloat(getComputedStyle(editor).lineHeight));
  }

  function useExample(ex: Example) {
    if (!inst) return;
    if (handEdited && changed && warnExample !== ex) return void (warnExample = ex);
    warnExample = null;
    error = '';
    diags = [];
    status = '';
    draft = ex.src;
    tab = 'code';
    blocks = generated = '';
    snapshot();
    inst.p = python ? { ...inst.p, script: ex.src, program: ex.id, blocks: '' } : { ...inst.p, hex: ex.hex!, src: ex.src, program: ex.id, blocks: '' };
  }

  /** A program compiled elsewhere (Arduino IDE: Sketch → Export Compiled Binary) as an Intel HEX file. */
  async function loadHex(file: File) {
    if (!inst) return;
    const text = await file.text();
    const lines = text.trim().split(/\r?\n/);
    if (!lines.length || !lines.every((l) => /^:[0-9a-fA-F]{10,}$/.test(l.trim())) || !/^:00000001FF/i.test(lines[lines.length - 1].trim())) {
      error = tr`${file.name} is not an Intel HEX file. In the Arduino IDE use Sketch → Export Compiled Binary and pick the .hex file without "bootloader" in its name.`;
      return;
    }
    if (text.length > (def?.texts?.hex ?? 0)) {
      error = tr`${file.name} is larger than the ATmega328P's 32 KB of program memory.`;
      return;
    }
    error = '';
    diags = [];
    snapshot();
    draft = blocks = generated = '';
    tab = 'code';
    inst.p = { ...inst.p, hex: text, src: '', blocks: '', program: file.name.replace(/\.hex$/i, '').slice(0, 40) };
  }

  // Serial monitor: what the board wrote, read from the simulation a few times a second, with the pins' states.
  let output = $state('');
  let modes = $state<Record<string, string>>({});
  let seen = -1;
  let screen = $state<HTMLPreElement>();
  let follow = true;
  $effect(() => {
    const read = () => {
      const m = sim.pinModes(id);
      if (JSON.stringify(m) !== JSON.stringify(modes)) modes = m;
      if (sim.serialCount === seen) return;
      seen = sim.serialCount;
      output = sim.serial[id] ?? '';
    };
    read();
    const timer = setInterval(read, 150);
    return () => clearInterval(timer);
  });
  $effect(() => {
    void output;
    if (screen && follow) screen.scrollTop = screen.scrollHeight;
  });
  /** What is wrong at which line: the compiler's messages, or the error that stopped the MicroPython program. */
  const marks = $derived.by<Diagnostic[]>(() => {
    if (!python) return diags;
    const stop = changed ? undefined : traceback(output);
    return stop ? [{ ...stop, line: stop.line - (session.on ? session.shift : 0), col: 0, kind: 'error' }] : [];
  });
  let line = $state('');
  function send() {
    // Arduino's Serial.readStringUntil('\n') and MicroPython's input() both end a line at Enter.
    sim.sendSerial(id, line + (python ? '\r' : '\n'));
    line = '';
  }

  /** Tab in the editor indents instead of leaving it. */
  function indent(e: KeyboardEvent) {
    if (e.key !== 'Tab' || e.shiftKey) return;
    e.preventDefault();
    const t = e.currentTarget as HTMLTextAreaElement;
    const [a, b] = [t.selectionStart, t.selectionEnd];
    draft = draft.slice(0, a) + '    ' + draft.slice(b);
    requestAnimationFrame(() => (t.selectionStart = t.selectionEnd = a + 4));
  }
  const keydown = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') (e.preventDefault(), run());
    else autoIndent(e, '    ');
  };
</script>

<svelte:window onkeydown={debugKeys} />
{#if inst && def}
  <section class="program" use:floating={{ key: `program:${id}`, docked: docked || big }} class:docked={docked || big} class:big class:wide={tab === 'blocks'} aria-label={tr`Program of ${inst.id}`}>
    <header>
      <h2>{nameOf(def)} <small>{inst.id}</small></h2>
      <div class="tabs" role="group" aria-label={tr('Program as')}>
        <button class:on={tab === 'blocks'} aria-pressed={tab === 'blocks'} onclick={showBlocks}>{tr('Blocks')}</button>
        <button class:on={tab === 'code'} aria-pressed={tab === 'code'} onclick={() => ((tab = 'code'), (warnBlocks = false))}>{tr('Code')}</button>
      </div>
      {#if !big}
      <select aria-label={tr('Load an example')} value="" onchange={(e) => { const ex = examples[+e.currentTarget.value]; e.currentTarget.value = ''; if (ex) useExample(ex); }}>
        <option value="" disabled>{tr('Examples…')}</option>
        {#each examples as ex, k}<option value={k}>{tr(ex.name)}</option>{/each}
      </select>
      {/if}
      <ProgramButtons {frame} {id} />
    </header>

    {#if warnBlocks}<p class="error" role="alert">{tr('The code was edited by hand. The blocks will replace it with their own code: click Blocks again to go on.')}</p>{/if}
    {#if warnExample}<p class="error" role="alert">{tr`Your code is not on the board yet. Pick “${tr(warnExample.name)}” once more to replace it.`}</p>{/if}
    {#if tab === 'blocks'}
      {#await import('./BlocksEditor.svelte')}
        <p class="note">{tr('Loading blocks…')}</p>
      {:then m}
        <m.default lang={inst.type === 'nucleo' ? 'stm32' : python ? 'micropython' : 'arduino'} json={blocks} change={blocksChanged} />
      {:catch}
        <p class="error">{tr('The blocks editor could not be loaded (offline before it was ever opened?).')}</p>
      {/await}
    {:else}
    {#if big}
      {#await import('./CodeEditor.svelte') then m}
        <m.default bind:this={code} bind:value={draft} lang={python ? 'micropython' : 'arduino'} label={python ? tr('MicroPython program') : tr('Arduino sketch')} marks={marks} {run}
          debug={{ breakpoints: session.breakpoints, line: session.line, stopped: session.state === 'stopped', toggle: (l) => session.toggle(l), place: (l) => session.place(l), until: (l) => session.until(l), valueOf: (name) => session.valueOf(name) }} />
      {:catch}
        <p class="error">{tr('The editor could not be loaded (offline before it was ever opened?).')}</p>
      {/await}
    {:else}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <textarea class="code" spellcheck="false" autocomplete="off" aria-label={python ? tr('MicroPython program') : tr('Arduino sketch')} bind:this={editor} bind:value={draft}
      placeholder={python ? '' : tr`// Program loaded from ${inst.p.program}.hex (no source). Write a sketch here to replace it.`} onkeydown={(e) => (indent(e), keydown(e))}></textarea>
    {/if}
    {#if blocks && draft !== generated}<p class="note">{tr('Edited by hand: the blocks no longer match this code.')}</p>{/if}
    {/if}
    <div class="bar">
      {#if !big}
        {#if python}
          <button class="primary" onclick={run} disabled={!changed} title={tr('Send the program to the board and start it (Ctrl+Enter)')}>{tr('▶ Run on the board')}</button>
        {:else}
          <button class="primary" onclick={run} disabled={busy || !draft.trim()} title={tr('Compile the sketch and upload it to the board (Ctrl+Enter)')}>{busy ? tr('Compiling…') : tr('▶ Compile and upload')}</button>
          <label class="file">{tr('Load .hex…')}<input type="file" accept=".hex,.ihx" onchange={hexPicked} /></label>
        {/if}
      {/if}
      {#if python}
        <span class="note">{changed ? tr('Changed: not on the board yet.') : tr`Running: ${inst.p.program ?? tr('program')}.`} {tr`MicroPython, as on a real ${inst.type === 'nucleo' ? 'NUCLEO-G0B1RE' : inst.type === 'pico2' ? 'Pico 2' : 'Pico'}.`}</span>
      {:else}<span class="note">{status || (changed ? tr('Changed: not on the board yet.') : tr`Running: ${inst.p.program}.`)}</span>{/if}
    </div>
    {#if !python}<details class="about note"><summary>{tr('Language and libraries')}</summary>{tr('C++ as in the Arduino IDE, or plain C with its own main(); libraries: Servo, Wire, SPI, LiquidCrystal, LiquidCrystal_I2C, Adafruit_GFX, Adafruit_SSD1306, Adafruit_SH110X, Adafruit_SSD1351, Adafruit_ST7735, OneWire, DallasTemperature, DHT, Adafruit_BMP280, Adafruit_BME280, Adafruit_INA219, RTClib, SD, Keypad, Stepper, Adafruit_NeoPixel, LedControl, HX711, IRremote.')}</details>{/if}
    {#if marks.length}
      <ul class="diags" aria-label={tr('Compiler messages')}>
        {#each marks as d}<li class={d.kind}><button onclick={() => goTo(d.line)} disabled={!d.line}>{d.line ? tr`Line ${d.line}: ` : ''}{d.kind === 'error' ? '' : tr(d.kind) + ': '}{tr(d.text)}</button></li>{/each}
      </ul>
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}

    {#if big}
      <div class="view-home"><div class="view" use:into={frame.tools.pins}><PinTable {inst} {sim} {modes} {result} {nets} /></div></div>
      <div class="view-home"><div class="view" use:into={frame.tools.debug}><DebugPane part="stack" {session} code={draft.split('\n')} able={!!draft.trim()} {goTo} /></div></div>
      <div class="view-home"><div class="view" use:into={frame.tools.vars}><DebugPane part="vars" {session} code={[]} able={!!draft.trim()} {goTo} /></div></div>
      <div class="view-home"><div class="view" use:into={frame.tools.plot}><SerialPlot text={output} /></div></div>
      <div class="view-home"><div class="bar-home" use:into={frame.tools.bar}>
        {#if frame.tools.bar}
          <ProgramBar {session} {python} {busy} {changed} able={!!draft.trim()} {run} {debug} {command} {examples} example={useExample} hex={hexPicked} />
        {/if}
      </div></div>
    {:else if Object.keys(modes).length}
      <div class="pins" aria-label={tr('Pins')}>
        {#each Object.entries(modes).filter(([pin, m]) => (m.startsWith('out') || m === 'input-pullup') && pin !== 'nrst') as [pin, m]}
          <span class={m} title={m.startsWith('out') ? tr('output') : tr('input with pull-up')}>{pin.toUpperCase()} {m === 'out-high' ? 'HIGH' : m === 'out-low' ? 'LOW' : tr('in ↑')}</span>
        {:else}<span class="none">{tr('No pin set up by the program yet.')}</span>{/each}
      </div>
    {/if}
    <div class="view-home"><div class="view" use:into={frame.tools.terminal}>
    <div class="serial-head"><b>{tr('Serial monitor')}</b><button onclick={() => sim.clearSerial(id)}>{tr('Clear')}</button></div>
    <pre class="serial" bind:this={screen} onscroll={(e) => { const s = e.currentTarget; follow = s.scrollTop + s.clientHeight >= s.scrollHeight - 4; }}>{output}</pre>
    <form class="send" onsubmit={(e) => (e.preventDefault(), send())}>
      <input aria-label={tr('Text to send to the board')} placeholder={tr('Text to send')} bind:value={line} />
      <button type="submit">{tr('Send')}</button>
    </form>
    </div></div>
  </section>
{/if}

<style>
  .program { position: fixed; z-index: 14; right: 0.8rem; bottom: 0.8rem; width: min(34rem, calc(100vw - 1.6rem)); height: min(36rem, calc(100vh - 6rem)); display: flex; flex-direction: column; gap: 0.4rem; box-sizing: border-box; padding: 0.5rem 0.7rem 0.7rem; background: var(--surface); border: 1px solid var(--control-line); border-radius: 8px; box-shadow: 0 6px 20px var(--shadow); font-size: 0.9rem; }
  /* In the panel at a side: no frame of its own, the rows wrap rather than being cut. */
  .program.docked { position: static; flex: 1; min-height: 0; width: auto; height: auto; overflow: auto; border: none; border-radius: 0; box-shadow: none; }
  .program.big { overflow: hidden; }
  .docked header, .docked .bar, .docked .pins-head { flex-wrap: wrap; }
  .docked header h2 { flex-basis: 8rem; }
  header { display: flex; align-items: center; gap: 0.4rem; margin: -0.5rem -0.7rem 0; padding: 0.35rem 0.4rem 0.3rem 0.7rem; border-bottom: 1px solid var(--line); }
  h2 { flex: 1; min-width: 0; margin: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 0.95rem; }
  small { color: var(--faint); font-weight: normal; }
  header select { width: 8rem; padding: 0.15rem 0.3rem; font-size: 0.85rem; }
  .program.wide:not(.docked) { width: min(56rem, calc(100vw - 1.6rem)); height: min(44rem, calc(100vh - 6rem)); }
  .tabs { display: flex; }
  .tabs button { padding: 0.1rem 0.6rem; font-size: 0.82rem; border-radius: 0; }
  .tabs button:first-child { border-radius: 4px 0 0 4px; }
  .tabs button:last-child { border-radius: 0 4px 4px 0; margin-left: -1px; }
  .tabs .on { background: var(--accent, #2a6fdb); color: var(--on-accent); }
  .code { flex: 3; min-height: 6rem; resize: none; padding: 0.4rem; font: 0.82rem/1.35 ui-monospace, Menlo, Consolas, monospace; tab-size: 4; white-space: pre; color: var(--fg); background: var(--bg, transparent); border: 1px solid var(--control-line); border-radius: 4px; }
  .diags { max-height: 6rem; overflow: auto; margin: 0; padding: 0; list-style: none; font: 0.78rem/1.3 ui-monospace, Menlo, Consolas, monospace; }
  .diags button { display: block; width: 100%; padding: 0.1rem 0.3rem; border: none; background: none; text-align: left; font: inherit; color: var(--error); cursor: pointer; }
  .diags .warning button, .diags .note button { color: var(--muted); }
  .diags button:disabled { cursor: default; }
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem 0.6rem; }
  .primary { padding: 0.25rem 0.7rem; font-weight: 600; white-space: nowrap; }
  .note { font-size: 0.78rem; color: var(--muted); }
  .about summary { cursor: pointer; }
  .file { position: relative; padding: 0.25rem 0.7rem; border: 1px solid var(--control-line); border-radius: 4px; font-weight: 600; white-space: nowrap; cursor: pointer; }
  .file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
  .error { margin: 0; font-size: 0.8rem; color: var(--error); }
  .pins { display: flex; flex-wrap: wrap; gap: 0.25rem; font: 0.72rem/1.2 ui-monospace, Menlo, Consolas, monospace; }
  .pins span { padding: 0.05rem 0.3rem; border-radius: 3px; border: 1px solid var(--control-line); color: var(--muted); }
  .pins .out-high { background: #c0392b; border-color: #c0392b; color: #fff; }
  .pins .out-low { background: #34495e; border-color: #34495e; color: #fff; }
  .pins .none { border: none; }
  /* The serial monitor is a row of the window; the big view shows it, the pins and the debugger in its panels. */
  .view-home, .view { display: contents; }
  .big .view-home { display: none; }
  .serial-head { display: flex; align-items: center; justify-content: space-between; font-size: 0.85rem; }
  .serial-head button { padding: 0 0.5rem; font-size: 0.8rem; }
  .serial { flex: 2; min-height: 4rem; margin: 0; overflow: auto; padding: 0.4rem; font: 0.8rem/1.3 ui-monospace, Menlo, Consolas, monospace; white-space: pre-wrap; color: #d7f5d0; background: #101410; border-radius: 4px; }
  .send { display: flex; gap: 0.4rem; }
  .send input { flex: 1; min-width: 0; padding: 0.2rem 0.4rem; }
</style>
