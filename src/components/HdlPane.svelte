<script lang="ts">
  import { untrack } from 'svelte';
  import { autoIndent } from '../lib/indent';
  import { into } from '../lib/into';
  import { floating } from '../lib/windows';
  import { tr } from '../lib/i18n';
  import { nameOf } from '../lib/parts/names';
  import ProgramButtons, { type Frame } from './ProgramButtons.svelte';
  import type { Circuit } from '../lib/circuit';
  import type { Sim } from '../lib/simulate';
  import { draftKey, draftOf, keepDraft } from '../lib/drafts';
  import { PART } from '../lib/parts';
  import { download } from '../lib/files';
  import { HDL_EXAMPLES, type HdlExample } from '../lib/hdl/examples';
  import { TINYFPGA_BX, writePcf, type Placed } from '../lib/hdl/pins';
  import type { Lang, Message } from '../lib/hdl';

  // The Program window of an FPGA board: its design in VHDL or SystemVerilog, the compiler's messages, and the table
  // of which pin each port is on. The compiler (lib/hdl) runs here in the browser and loads with the window.
  type Props = { circuit: Circuit; sim: Sim; id: string; snapshot: () => void; frame: Frame };
  let { circuit, sim, id, snapshot, frame }: Props = $props();

  const board = TINYFPGA_BX;
  const LANGS: [Lang, string][] = [['vhdl', 'VHDL'], ['sv', 'SystemVerilog']];
  const docked = $derived(frame.docked);
  const big = $derived(frame.big);
  const inst = $derived(circuit.parts.find((p) => p.id === id));
  const def = $derived(inst && PART[inst.type]);

  let draft = $state('');
  let lang = $state<Lang>('sv');
  // As in ProgramPane: follows the board's design when that changes elsewhere, unless there is text that was not sent.
  let stored: string | undefined;
  $effect(() => {
    if (!inst) return;
    const [was, now, on] = [stored, String(inst.p.src ?? ''), inst.p.lang === 'vhdl' ? 'vhdl' : 'sv'] as const, key = draftKey(circuit, inst);
    stored = now;
    untrack(() => {
      if (now !== was && (was === undefined || draft === was)) (draft = (was === undefined && draftOf(key, now)?.text) || now), (lang = on), (messages = []);
    });
  });
  $effect(() => {
    if (inst) keepDraft({ on: draftKey(circuit, inst), from: String(inst.p.src ?? ''), text: draft });
  });
  const changed = $derived(!!inst && (draft !== inst.p.src || lang !== inst.p.lang));

  let messages = $state<Message[]>([]);
  let busy = $state(false);
  let editor = $state<HTMLTextAreaElement>();
  /** The editor of the big view. */
  let code = $state<{ goTo(line: number): void }>();
  /** The pins of the design on the board (also after undo, or when the window opens). */
  let placed = $state.raw<Placed[]>([]);
  $effect(() => {
    if (!inst) return;
    const [src, on, pcf] = [String(inst.p.src ?? ''), inst.p.lang as Lang, String(inst.p.pcf ?? '')];
    let old = false;
    import('../lib/hdl').then(({ compile }) => {
      if (old) return;
      const r = compile(src, on, pcf, board);
      placed = 'placed' in r ? r.placed : [];
    });
    return () => (old = true);
  });

  /** Compiles a program and puts it on the board, unless it has errors. */
  async function load(src: string, on: Lang, pcf: string, program: string) {
    if (!inst || busy) return;
    const target = inst;
    busy = true;
    try {
      const { compile } = await import('../lib/hdl');
      const r = compile(src, on, pcf, board);
      messages = r.messages;
      if (!('pcf' in r)) return;
      snapshot();
      target.p = { ...target.p, src, lang: on, pcf: r.pcf, program };
    } finally {
      busy = false;
    }
  }
  const run = () => load(draft, lang, String(inst?.p.pcf ?? ''), HDL_EXAMPLES.find((e) => e[lang] === draft)?.id ?? 'my design');
  function useExample(ex: HdlExample) {
    draft = ex[lang];
    load(draft, lang, ex.pcf, ex.id);
  }
  /** An example is shown in the other language at once; a design of one's own stays as it is. */
  function setLang(to: Lang) {
    if (to === lang) return;
    const ex = HDL_EXAMPLES.find((e) => e[lang] === draft);
    lang = to;
    messages = [];
    if (ex) useExample(ex);
  }

  /** Puts a port on another pin; a port that is there already takes the old one. */
  function move(k: number, pin: string, pull = placed[k].pull) {
    if (!inst) return;
    const was = placed[k].pin;
    const next = placed.map((p, j) => (j === k ? { ...p, pin, pull: pull && !!pin } : pin && p.pin === pin ? { ...p, pin: was } : p));
    snapshot();
    inst.p = { ...inst.p, pcf: writePcf(next, board) };
  }
  const choices = (p: Placed) => [...(p.wire.port.dir === 'in' && p.wire.port.w === 1 ? ['CLK'] : []), ...board.pins.map((q) => q.name)];
  const ball = (pin: string) => (pin === 'CLK' ? board.clock : board.pins.find((q) => q.name === pin)?.ball);

  async function open(file: File) {
    const { guessLang } = await import('../lib/hdl');
    draft = (await file.text()).slice(0, def?.texts?.src);
    lang = /\.vhdl?$/i.test(file.name) ? 'vhdl' : /\.s?v$/i.test(file.name) ? 'sv' : guessLang(draft);
    messages = [];
  }

  // What the chip said when it stopped, and the levels of its pins, a few times a second.
  let stopped = $state('');
  let modes = $state<Record<string, string>>({});
  $effect(() => {
    const read = () => {
      stopped = sim.serial[id] ?? '';
      const m = sim.pinModes(id);
      if (JSON.stringify(m) !== JSON.stringify(modes)) modes = m;
    };
    read();
    const timer = setInterval(read, 150);
    return () => clearInterval(timer);
  });
  const level = (pin: string) => modes[board.pins.find((q) => q.name === pin)?.id ?? ''] ?? '';

  /** Puts the cursor at the start of a line of the program. */
  function goTo(line: number) {
    if (big) return code?.goTo(line);
    if (!editor || line < 1) return;
    const at = draft.split('\n').slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    editor.focus();
    editor.setSelectionRange(at, at + (draft.slice(at).indexOf('\n') + 1 || draft.length - at));
    editor.scrollTop = Math.max(0, (line - 3) * parseFloat(getComputedStyle(editor).lineHeight));
  }
  function keydown(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') return e.preventDefault(), void run();
    if (autoIndent(e, '  ')) return;
    if (e.key !== 'Tab' || e.shiftKey) return;
    // Tab indents instead of leaving the editor.
    e.preventDefault();
    const t = e.currentTarget as HTMLTextAreaElement;
    const [a, b] = [t.selectionStart, t.selectionEnd];
    draft = draft.slice(0, a) + '  ' + draft.slice(b);
    requestAnimationFrame(() => (t.selectionStart = t.selectionEnd = a + 2));
  }
</script>

{#if inst && def}
  <section class="program" use:floating={{ key: `program:${id}`, docked: docked || big }} class:docked={docked || big} class:big aria-label={tr`Program of ${inst.id}`}>
    <header>
      <h2>{nameOf(def)} <small>{inst.id}</small></h2>
      <div class="tabs" role="group" aria-label={tr('Language of the design')}>
        {#each LANGS as [l, name]}<button class:on={lang === l} aria-pressed={lang === l} onclick={() => setLang(l)}>{name}</button>{/each}
      </div>
      <select aria-label={tr('Load an example')} value="" onchange={(e) => { const ex = HDL_EXAMPLES[+e.currentTarget.value]; e.currentTarget.value = ''; if (ex) useExample(ex); }}>
        <option value="" disabled>{tr('Examples…')}</option>
        {#each HDL_EXAMPLES as ex, k}<option value={k}>{tr(ex.name)}</option>{/each}
      </select>
      <ProgramButtons {frame} {id} />
    </header>

    {#if big}
      {#await import('./CodeEditor.svelte') then m}
        <m.default bind:this={code} bind:value={draft} lang={lang} label={lang === 'vhdl' ? tr('VHDL design') : tr('SystemVerilog design')} marks={messages} {run} />
      {:catch}
        <p class="error">{tr('The editor could not be loaded (offline before it was ever opened?).')}</p>
      {/await}
    {:else}
    <textarea class="code" spellcheck="false" autocomplete="off" aria-label={lang === 'vhdl' ? tr('VHDL design') : tr('SystemVerilog design')} bind:this={editor} bind:value={draft} onkeydown={keydown}></textarea>
    {/if}
    <div class="bar">
      <button class="primary" onclick={run} disabled={busy || !draft.trim()} title={tr('Compile the design and load it into the FPGA (Ctrl+Enter)')}>{busy ? tr('Compiling…') : tr('▶ Compile and load')}</button>
      <label class="file">{tr('Open file…')}<input type="file" accept=".vhd,.vhdl,.v,.sv,.txt" onchange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) open(f); }} /></label>
      <button onclick={() => download(`${inst.id}.${lang === 'vhdl' ? 'vhd' : 'sv'}`, draft, 'text/plain')}>{tr('Save file')}</button>
      <span class="note">{messages.some((m) => m.kind === 'error') ? tr('Not loaded: the design has errors.') : changed ? tr('Changed: not on the board yet.') : tr`Running: ${inst.p.program}.`}</span>
    </div>
    {#if messages.length}
      <ul class="diags" aria-label={tr('Compiler messages')}>
        {#each messages as m}<li class={m.kind}><button onclick={() => goTo(m.line)} disabled={!m.line}>{m.line ? tr`Line ${m.line}: ` : ''}{m.kind === 'error' ? '' : tr(m.kind) + ': '}{m.text}</button></li>{/each}
      </ul>
    {/if}
    {#if stopped}<p class="error" role="alert">{tr('The chip stopped:')} {stopped}</p>{/if}

    <div class="view-home"><div class="view" use:into={frame.tools.pins}>
    <div class="pins-head"><b>{tr('Pins')}</b> <span class="note">{tr`${board.chip}, clock ${board.hz / 1e6} MHz`}</span>
      <button disabled={!placed.length} title={tr('Save the pins as a constraint file for the real tools (nextpnr, apio)')} onclick={() => download(`${inst.id}.pcf`, writePcf(placed, board), 'text/plain')}>{tr('Save .pcf')}</button></div>
    <div class="pins">
      <table aria-label={tr('Pins')}>
        <tbody>
          {#each placed as p, k (p.wire.name)}
            <tr>
              <td class="port">{p.wire.name}</td>
              <td class="dir">{p.wire.port.dir === 'in' ? tr('input') : p.wire.port.dir === 'out' ? tr('output') : tr('two-way')}</td>
              <td>
                <select aria-label={tr`Pin of ${p.wire.name}`} value={p.pin} onchange={(e) => move(k, e.currentTarget.value)}>
                  <option value="">{tr('not connected')}</option>
                  {#each choices(p) as c}<option value={c}>{c === 'CLK' ? tr`clock ${board.hz / 1e6} MHz` : c === 'LED' ? tr('on-board LED') : c.replace('PIN_', tr('pin') + ' ')} ({ball(c)})</option>{/each}
                </select>
              </td>
              <td>
                {#if p.wire.port.dir !== 'out' && p.pin && p.pin !== 'CLK'}
                  <label title={tr('A weak resistor in the chip holds the pin high while nothing drives it (a button to GND needs it)')}><input type="checkbox" checked={p.pull} onchange={(e) => move(k, p.pin, e.currentTarget.checked)} /> {tr('pull-up')}</label>
                {:else if level(p.pin).startsWith('out')}<span class={level(p.pin)}>{level(p.pin) === 'out-high' ? 'HIGH' : 'LOW'}</span>{/if}
              </td>
            </tr>
          {:else}<tr><td class="note">{tr('The ports of the design appear here once it compiles.')}</td></tr>{/each}
        </tbody>
      </table>
    </div>
    </div></div>
    {#if big}
      <div class="view-home"><p class="view note" use:into={frame.tools.terminal}>{tr('An FPGA has no terminal: nothing in it prints text. What its pins do is in the Pins and Preview panels.')}</p></div>
      <div class="view-home"><p class="view note" use:into={frame.tools.debug}>{tr('There are no steps in an FPGA: its design is a circuit, and all of it works at once. Look at its pins, or at the logic analyzer.')}</p></div>
    {/if}
  </section>
{/if}

<style>
  .program { position: fixed; z-index: 14; right: 0.8rem; bottom: 0.8rem; width: min(38rem, calc(100vw - 1.6rem)); height: min(38rem, calc(100vh - 6rem)); display: flex; flex-direction: column; gap: 0.4rem; box-sizing: border-box; padding: 0.5rem 0.7rem 0.7rem; background: var(--surface); border: 1px solid var(--control-line); border-radius: 8px; box-shadow: 0 6px 20px var(--shadow); font-size: 0.9rem; }
  /* In the panel at a side: no frame of its own, the rows wrap rather than being cut. */
  .program.docked { position: static; flex: 1; min-height: 0; width: auto; height: auto; overflow: auto; border: none; border-radius: 0; box-shadow: none; }
  .program.big { overflow: hidden; }
  /* Pieces that the big view shows in its panels. */
  .view-home, .view { display: contents; }
  .big .view-home { display: none; }
  .docked header, .docked .bar, .docked .pins-head { flex-wrap: wrap; }
  .docked header h2 { flex-basis: 8rem; }
  header { display: flex; align-items: center; gap: 0.4rem; margin: -0.5rem -0.7rem 0; padding: 0.35rem 0.4rem 0.3rem 0.7rem; border-bottom: 1px solid var(--line); }
  h2 { flex: 1; min-width: 0; margin: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 0.95rem; }
  small { color: var(--faint); font-weight: normal; }
  header select { width: 8rem; padding: 0.15rem 0.3rem; font-size: 0.85rem; }
  .tabs { display: flex; }
  .tabs button { padding: 0.1rem 0.6rem; font-size: 0.82rem; border-radius: 0; }
  .tabs button:first-child { border-radius: 4px 0 0 4px; }
  .tabs button:last-child { border-radius: 0 4px 4px 0; margin-left: -1px; }
  .tabs .on { background: var(--accent, #2a6fdb); color: var(--on-accent); }
  .code { flex: 3; min-height: 7rem; resize: none; padding: 0.4rem; font: 0.82rem/1.35 ui-monospace, Menlo, Consolas, monospace; tab-size: 4; white-space: pre; color: var(--fg); background: var(--bg, transparent); border: 1px solid var(--control-line); border-radius: 4px; }
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
  .primary { padding: 0.25rem 0.7rem; font-weight: 600; white-space: nowrap; }
  .note { font-size: 0.78rem; color: var(--muted); }
  .file { position: relative; padding: 0.2rem 0.6rem; border: 1px solid var(--control-line); border-radius: 4px; white-space: nowrap; cursor: pointer; }
  .file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
  .diags { max-height: 6rem; overflow: auto; margin: 0; padding: 0; list-style: none; font: 0.78rem/1.3 ui-monospace, Menlo, Consolas, monospace; }
  .diags button { display: block; width: 100%; padding: 0.1rem 0.3rem; border: none; background: none; text-align: left; font: inherit; color: var(--error); cursor: pointer; }
  .diags .warning button, .diags .note button { color: var(--muted); }
  .diags button:disabled { cursor: default; }
  .error { margin: 0; font-size: 0.8rem; color: var(--error); }
  .pins-head { display: flex; align-items: center; gap: 0.5rem; font-size: 0.85rem; }
  .pins-head button { margin-left: auto; padding: 0 0.5rem; font-size: 0.8rem; }
  .pins { flex: 1.4; min-height: 5rem; overflow: auto; border: 1px solid var(--line); border-radius: 4px; }
  table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
  td { padding: 0.1rem 0.4rem; border-bottom: 1px solid var(--line); white-space: nowrap; }
  .port { font-family: ui-monospace, Menlo, Consolas, monospace; }
  .dir { color: var(--muted); }
  td select { padding: 0.05rem 0.2rem; font-size: 0.8rem; }
  .out-high, .out-low { padding: 0.05rem 0.3rem; border-radius: 3px; font: 0.72rem/1.2 ui-monospace, Menlo, Consolas, monospace; color: #fff; }
  .out-high { background: #c0392b; }
  .out-low { background: #34495e; }
</style>
