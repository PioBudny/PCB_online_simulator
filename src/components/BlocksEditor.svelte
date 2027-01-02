<script lang="ts">
  import { tr } from '../lib/i18n';
  import { onMount } from 'svelte';
  import { uiScale } from '../lib/windows';
  import { Blockly, toolbox, generate, starter, useBoard, useLanguage, type Lang } from '../lib/blocks';

  // The Blocks tab of the Program window: a Blockly workspace. Every change gives the program as JSON (kept in the
  // circuit) and as code for the board (../lib/blocks.ts).
  type Props = { lang: Lang; json: string; change: (json: string, code: string) => void };
  let { lang, json, change }: Props = $props();
  let host: HTMLDivElement;

  // Blockly's colors for the page's light and dark themes: without them the toolbox labels take the page's text color
  // (white in the dark theme) on Blockly's own light gray.
  const LIGHT = Blockly.Theme.defineTheme('plytka-light', {
    name: 'plytka-light',
    base: Blockly.Themes.Classic,
    componentStyles: { workspaceBackgroundColour: '#ffffff', toolboxBackgroundColour: '#ececec', toolboxForegroundColour: '#222222', flyoutBackgroundColour: '#dddddd', flyoutForegroundColour: '#222222', flyoutOpacity: 0.9, scrollbarColour: '#b8b8b8' },
  });
  const DARK = Blockly.Theme.defineTheme('plytka-dark', {
    name: 'plytka-dark',
    base: Blockly.Themes.Classic,
    componentStyles: { workspaceBackgroundColour: '#1e1f22', toolboxBackgroundColour: '#2b2d31', toolboxForegroundColour: '#e6e6e6', flyoutBackgroundColour: '#33363b', flyoutForegroundColour: '#e6e6e6', flyoutOpacity: 0.95, scrollbarColour: '#5a5e66', insertionMarkerColour: '#ffffff', cursorColour: '#d0d0d0' },
  });
  const themeNow = () => (document.documentElement.dataset.theme === 'dark' ? DARK : LIGHT);

  onMount(() => {
    useLanguage();
    useBoard(lang);
    const ws = Blockly.inject(host, { toolbox: toolbox(), trashcan: true, sounds: false, media: new URL('blockly/', document.baseURI).href, // served by the site (vite.config.ts), not Blockly's server
      zoom: { controls: true, wheel: true, startScale: 0.85 * uiScale() }, move: { scrollbars: true, drag: true, wheel: false }, renderer: 'thrasos', theme: themeNow() });
    // The page's theme can change while the window is open (Options, the Light box of the 3D view).
    const themes = new MutationObserver(() => ws.setTheme(themeNow()));
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    try {
      Blockly.serialization.workspaces.load(json ? JSON.parse(json) : starter(lang), ws);
    } catch {
      Blockly.serialization.workspaces.load(starter(lang), ws);
    }
    const emit = () => change(JSON.stringify(Blockly.serialization.workspaces.save(ws)), generate(ws, lang));
    ws.addChangeListener((e) => {
      if (!e.isUiEvent && e.type !== Blockly.Events.FINISHED_LOADING) emit();
    });
    emit();
    const resize = new ResizeObserver(() => Blockly.svgResize(ws));
    resize.observe(host);
    return () => (resize.disconnect(), themes.disconnect(), ws.dispose());
  });
</script>

<div class="blocks" bind:this={host} aria-label={tr('Blocks program')}></div>

<style>
  .blocks { flex: 5; min-height: 12rem; border: 1px solid var(--control-line); border-radius: 4px; overflow: hidden; }
</style>
