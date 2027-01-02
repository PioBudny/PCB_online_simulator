<script lang="ts" module>
  /** The panels beside the code. */
  export type Tool = 'terminal' | 'vars' | 'debug' | 'plot' | 'pins' | 'preview';
  /** What the panes fill: the panels, and the row of buttons above them (`bar`). */
  export type Slots = Partial<Record<Tool | 'bar', HTMLElement>>;
</script>

<script lang="ts">
  // The big Program view: the code of each board, the terminal, the debugger, the pins and the preview of the board as
  // panels that can be dragged, resized, closed and put into tabs (dockview, loaded when the view is first used). What
  // is in them comes from elsewhere: the Program panes move their pieces into the elements made here (lib/into.ts).
  import { onMount, untrack, type Snippet } from 'svelte';
  import type { DockviewApi, IDockviewPanel, IGroupHeaderProps } from 'dockview-core';
  import { into } from '../lib/into';
  import { tr } from '../lib/i18n';

  type Props = {
    boards: { id: string; title: string }[];
    /** The board chosen last: the terminal, the debugger and the pins are its. */
    current: string;
    codes: Record<string, HTMLElement | null>;
    tools: Slots;
    layout: string;
    preview: Snippet;
  };
  let { boards, current = $bindable(), codes = $bindable(), tools = $bindable(), layout = $bindable(), preview }: Props = $props();

  const NAMES: [Tool, () => string][] = [['terminal', () => tr('Terminal')], ['vars', () => tr('Variables')], ['debug', () => tr('Debugging')], ['plot', () => tr('Plot')], ['pins', () => tr('Pins')], ['preview', () => tr('Preview')]];
  const nameOf = (t: Tool) => NAMES.find(([k]) => k === t)![1]();
  const CODE = 'code:';

  let host: HTMLDivElement;
  let api = $state.raw<DockviewApi>();
  let failed = $state(false);
  let open = $state<Partial<Record<Tool, boolean>>>({});
  let menu = $state(false);
  let narrow = false;

  /** One element for each panel, also while it is closed or moved. */
  const made = new Map<string, HTMLElement>();
  function element(id: string) {
    let el = made.get(id);
    if (!el) {
      made.set(id, (el = document.createElement('div')));
      el.className = 'ide-panel';
      if (id.startsWith(CODE)) {
        const board = id.slice(CODE.length);
        el.addEventListener('focusin', () => (current = board));
        codes[board] = el;
      } else tools[id as Tool] = el;
    }
    return el;
  }
  function tabOf() {
    const element = document.createElement('div'), name = document.createElement('span');
    element.className = 'ide-tab';
    element.append(name);
    return {
      element,
      init({ title, api }: { title: string; api: IDockviewPanel['api'] }) {
        name.textContent = title;
        api.onDidTitleChange((e) => (name.textContent = e.title));
        if (api.id.startsWith(CODE)) return;
        // (With the keyboard a panel is closed in the Layout menu.)
        const close = document.createElement('i');
        close.textContent = '×';
        close.ariaHidden = 'true';
        close.addEventListener('pointerdown', (e) => e.stopPropagation());
        close.addEventListener('click', (e) => (e.stopPropagation(), api.close()));
        element.append(close);
      },
    };
  }
  /** The button at the end of a row of tabs: this group alone in the view, and back. */
  function enlarge() {
    const element = document.createElement('button');
    let off: { dispose(): void } | undefined;
    return {
      element,
      init({ api: group, containerApi }: IGroupHeaderProps) {
        const show = () => {
          element.textContent = group.isMaximized() ? '❐' : '⤢';
          element.title = element.ariaLabel = group.isMaximized() ? tr('Back to all panels') : tr('Enlarge this panel');
        };
        element.onclick = () => (group.isMaximized() ? group.exitMaximized() : group.maximize());
        off = containerApi.onDidMaximizedGroupChange(show);
        show();
      },
      dispose: () => off?.dispose(),
    };
  }

  const codePanels = (a: DockviewApi) => a.panels.filter((p) => p.id.startsWith(CODE));
  function addCode(a: DockviewApi, b: { id: string; title: string }) {
    const mate = codePanels(a)[0];
    a.addPanel({ id: CODE + b.id, component: 'code', title: b.title, inactive: !!mate && b.id !== current, ...(mate ? { position: { referencePanel: mate } } : a.panels.length ? { position: { direction: 'left' as const } } : {}) });
  }
  function addTool(a: DockviewApi, t: Tool, position?: { referencePanel: string; direction?: 'right' | 'below' | 'within' }, more = {}) {
    const mate = (['terminal', 'debug', 'pins', 'preview'] as const).find((k) => k !== t && a.getPanel(k));
    const beside = mate ? ({ referencePanel: mate, direction: t === 'preview' || mate === 'preview' ? 'below' : 'within' } as const) : ({ direction: 'right' } as const);
    a.addPanel({ id: t, component: t, title: nameOf(t), position: position ?? beside, ...more });
  }
  /** The code left from top to bottom, the terminal top right, the board bottom right. */
  function usual(a: DockviewApi) {
    a.clear();
    const [w, h] = [host.clientWidth, host.clientHeight];
    for (const b of boards) addCode(a, b);
    const first = CODE + boards[0].id;
    addTool(a, 'terminal', { referencePanel: first, direction: narrow ? 'below' : 'right' }, narrow ? { initialHeight: h * 0.45 } : { initialWidth: w * 0.5 });
    if (narrow) addTool(a, 'preview', { referencePanel: 'terminal', direction: 'within' });
    else addTool(a, 'preview', { referencePanel: 'terminal', direction: 'below' }, { initialHeight: h * 0.5 });
    if (w >= 1200) {
      addTool(a, 'vars', { referencePanel: 'terminal', direction: 'right' }, { initialWidth: w * 0.25 });
      addTool(a, 'debug', { referencePanel: 'vars', direction: 'below' });
    } else for (const t of ['vars', 'debug'] as const) addTool(a, t, { referencePanel: 'terminal', direction: 'within' }, { inactive: true });
    addTool(a, 'plot', { referencePanel: 'terminal', direction: 'within' }, { inactive: true });
    addTool(a, 'pins', { referencePanel: 'terminal', direction: 'within' }, { inactive: true });
  }
  /** The panels of the code follow the boards of the circuit. */
  function sync(a: DockviewApi) {
    for (const b of boards) {
      const p = a.getPanel(CODE + b.id);
      if (!p) addCode(a, b);
      else if (p.title !== b.title) p.api.setTitle(b.title);
    }
    for (const p of codePanels(a)) if (!boards.some((b) => CODE + b.id === p.id)) (a.removePanel(p), made.delete(p.id), (codes[p.id.slice(CODE.length)] = null));
  }

  onMount(() => {
    let gone = false;
    (async () => {
      // (This build of it brings its style sheet along.)
      // @ts-expect-error It has no types of its own; they are those of the package.
      const m = await import('dockview-core/dist/dockview-core.min.js');
      if (gone) return;
      const { createDockview } = (m.default ?? m) as typeof import('dockview-core');
      const a = createDockview(host, {
        createComponent: ({ id }) => ({ element: element(id), init: () => {} }),
        defaultTabComponent: 'tab',
        createTabComponent: tabOf,
        createRightHeaderActionComponent: enlarge,
        defaultRenderer: 'always',
        disableFloatingGroups: true,
        announcements: false,
        theme: { name: 'page', className: 'ide-theme' },
      });
      narrow = host.clientWidth < 800;
      try {
        const kept = JSON.parse(layout);
        if (kept.narrow !== narrow || kept.v !== 2) throw 0;
        a.fromJSON(kept.panels);
        sync(a);
      } catch {
        usual(a);
      }
      const changed = () => {
        open = Object.fromEntries(NAMES.map(([t]) => [t, !!a.getPanel(t)]));
      };
      a.onDidLayoutChange(() => (changed(), (layout = JSON.stringify({ v: 2, narrow, panels: a.toJSON() }))));
      a.onDidActivePanelChange((e) => {
        if (e.panel?.id.startsWith(CODE)) current = e.panel.id.slice(CODE.length);
      });
      changed();
      api = a;
    })().catch((e) => (console.error(e), (failed = true)));
    return () => {
      gone = true;
      codes = {};
      tools = {};
      api?.dispose();
    };
  });
  $effect(() => {
    void boards;
    const a = api;
    if (a) untrack(() => sync(a));
  });
  $effect(() => {
    for (const [t, name] of NAMES) api?.getPanel(t)?.api.setTitle(name());
  });
  // Chosen elsewhere (Program… of a part): its code comes to the front.
  $effect(() => {
    const p = api?.getPanel(CODE + current);
    untrack(() => p && p.group.activePanel !== p && p.api.setActive());
  });

  function bar(el: HTMLElement) {
    tools.bar = el;
  }
  /** Brings a panel to the front, also one that was closed. */
  export function show(t: Tool) {
    if (!api) return;
    const p = api.getPanel(t);
    if (!p) addTool(api, t);
    else if (p.group.activePanel !== p) p.api.setActive();
  }
  const toggle = (t: Tool) => (open[t] ? api?.getPanel(t)?.api.close() : show(t));
</script>

<svelte:window onpointerdown={(e) => menu && !(e.target as Element).closest?.('.layout') && (menu = false)} onkeydown={(e) => e.key === 'Escape' && (menu = false)} />

<div class="ide">
  <div class="top">
    <div class="bar-slot" use:bar></div>
    <div class="layout">
      <button aria-haspopup="true" aria-expanded={menu} title={tr('Which panels are shown. Drag their tabs to rearrange them, their edges to resize them')} onclick={() => (menu = !menu)}>{tr('Layout')} ▾</button>
      {#if menu}
        <div class="list" role="group" aria-label={tr('Layout')}>
          {#each NAMES as [t, name] (t)}<label><input type="checkbox" checked={!!open[t]} onchange={() => toggle(t)} /> {name()}</label>{/each}
          <p>{tr('Drag a tab to another place, an edge to resize.')}</p>
          <button onclick={() => (api && usual(api), (menu = false))}>{tr('Reset the layout')}</button>
        </div>
      {/if}
    </div>
  </div>
  {#if failed}<p class="failed">{tr('The editor could not be loaded (offline before it was ever opened?).')}</p>{/if}
  <div class="dock" bind:this={host}></div>
  <div class="stash"><div class="ide-board" use:into={tools.preview}>{#if open.preview}{@render preview()}{/if}</div></div>
</div>

<style>
  .ide { height: 100%; box-sizing: border-box; display: flex; flex-direction: column; background: var(--bg); }
  .top { flex: none; position: relative; z-index: 3; display: flex; align-items: center; min-height: 2.3rem; padding-right: 0.5rem; background: var(--bar); }
  .bar-slot { flex: 1; min-width: 0; }
  .dock { flex: 1; min-height: 0; box-sizing: border-box; border-top: 1px solid var(--line); }
  .stash { display: none; }
  .failed { margin: 1rem; color: var(--error); }
  .layout > button { padding: 0.2rem 0.6rem; font-size: 0.8rem; border: 1px solid var(--control-line); border-radius: 6px; background: var(--control); }
  .layout { position: relative; }
  .list { position: absolute; top: calc(100% + 0.25rem); right: 0; width: 14rem; display: grid; gap: 0.25rem; padding: 0.5rem 0.6rem; font-size: 0.82rem; background: var(--surface); border: 1px solid var(--control-line); border-radius: 8px; box-shadow: 0 6px 20px var(--shadow); }
  .list p { margin: 0.2rem 0; font-size: 0.75rem; color: var(--muted); }
  .ide-board { position: relative; display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
  .dock :global(.ide-panel) { height: 100%; display: flex; flex-direction: column; overflow: hidden; background: var(--surface); }
  /* Pieces of the Program panes (their own style is for a window). */
  .dock :global(.ide-panel > .view) { flex: 1; min-height: 0; margin: 0; display: flex; flex-direction: column; gap: 0.4rem; padding: 0.5rem; }
  .dock :global(.ide-panel > p.view) { display: block; }
  .dock :global(.ide-tab) { height: 100%; display: flex; align-items: center; gap: 0.4rem; white-space: nowrap; }
  .dock :global(.ide-tab i) { padding: 0 0.2rem; border-radius: 3px; font-style: normal; color: var(--muted); }
  .dock :global(.ide-tab i:hover) { background: var(--hover); }
  .dock :global(.dv-right-actions-container button) { height: 100%; padding: 0 0.6rem; border: none; background: none; color: var(--muted); }
  .dock :global(.ide-theme) {
    --dv-group-view-background-color: var(--surface);
    --dv-tabs-and-actions-container-background-color: var(--bar);
    --dv-tabs-and-actions-container-font-size: 0.8rem;
    --dv-tabs-and-actions-container-height: 1.9rem;
    --dv-tab-font-size: inherit;
    --dv-tab-margin: 0;
    --dv-activegroup-visiblepanel-tab-background-color: var(--surface);
    --dv-activegroup-hiddenpanel-tab-background-color: var(--bar);
    --dv-inactivegroup-visiblepanel-tab-background-color: var(--surface);
    --dv-inactivegroup-hiddenpanel-tab-background-color: var(--bar);
    --dv-activegroup-visiblepanel-tab-color: var(--fg);
    --dv-activegroup-hiddenpanel-tab-color: var(--muted);
    --dv-inactivegroup-visiblepanel-tab-color: var(--fg);
    --dv-inactivegroup-hiddenpanel-tab-color: var(--muted);
    --dv-tab-divider-color: var(--line);
    --dv-separator-border: var(--line);
    --dv-drag-over-background-color: color-mix(in srgb, var(--accent) 25%, transparent);
    --dv-drag-over-border-color: var(--accent);
    --dv-sash-color: transparent;
    --dv-active-sash-color: var(--accent);
    --dv-active-sash-transition-duration: 0.1s;
    --dv-active-sash-transition-delay: 0.3s;
    --dv-icon-hover-background-color: var(--hover);
    --dv-tabs-container-scrollbar-color: var(--control-line);
    --dv-scrollbar-background-color: var(--control-line);
    --dv-overlay-z-index: 1;
  }
  .dock :global(.dv-tab.dv-active-tab) { box-shadow: inset 0 2px var(--accent); }
</style>
