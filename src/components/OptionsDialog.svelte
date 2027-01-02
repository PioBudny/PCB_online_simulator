<script lang="ts">
  import { lang, LANGS, tr } from '../lib/i18n';
  import { BACKDROPS } from '../lib/backdrops';
  import { si } from '../lib/parts/format';
  import { DEFAULTS, type Settings } from '../lib/settings';
  import { SERIES_NAMES } from '../lib/units';
  import Dialog from './Dialog.svelte';

  /** Options window (Options → Options…): language, simulation, editing, appearance and view. */
  let { open = $bindable(), settings = $bindable(), resetSim }: { open: boolean; settings: Settings; resetSim: () => void } = $props();
</script>

<Dialog title={tr('Options')} bind:open>
  <div class="form options">
    <label>
      <!-- Also in English, so it is found in a language one cannot read. -->
      {lang() === 'en' ? 'Language' : `${tr('Language')} / Language`}
      <select bind:value={settings.lang}>
        {#each LANGS as [id, name]}<option value={id}>{name}</option>{/each}
      </select>
    </label>
    <fieldset>
      <legend>{tr('Simulation')}</legend>
      <label><input type="checkbox" bind:checked={settings.running} /> {tr('Run simulation')}</label>
      <label>
        {tr('Simulation speed')}
        <input type="range" min="-4" max="0" step="0.1" value={Math.log10(settings.speed)} oninput={(e) => (settings.speed = 10 ** +e.currentTarget.value)} />
        <span>{tr`${si(settings.speed, 's')} per second`}</span>
      </label>
      <label><input type="checkbox" bind:checked={settings.speedBar} /> {tr('Speed sliders in the menu bar')}</label>
      <button onclick={resetSim}>{tr('Reset simulation (time 0, capacitors empty)')}</button>
      <label><input type="checkbox" bind:checked={settings.sound} /> {tr('Sound (buzzers, relay clicks, continuity beep)')}</label>
    </fieldset>
    <fieldset>
      <legend>{tr('Board and editing')}</legend>
      <label>
        {tr('Highlight under the mouse')}
        <select bind:value={settings.highlight} title={tr('What lights up green when the mouse is over a pad, a track or a wire')}>
          <option value="net">{tr('Everything connected (net)')}</option>
          <option value="off">{tr('Nothing')}</option>
        </select>
      </label>
      <label>
        {tr('New parts')}
        <select value={settings.smd ? 'smd' : 'tht'} onchange={(e) => (settings.smd = e.currentTarget.value === 'smd')} title={tr('The case a part gets when it is added; each part can be changed in its window')}>
          <option value="smd">{tr('Surface mount (SMD)')}</option>
          <option value="tht">{tr('Through-hole (THT)')}</option>
        </select>
      </label>
      <label>
        {tr('Lengths')}
        <select bind:value={settings.units} data-units title={tr('The unit lengths on the board are shown and typed in; "10mil" or "0.25mm" can always be typed')}>
          <option value="mm">{tr('Millimetres (mm)')}</option>
          <option value="mil">{tr('Thousandths of an inch (mil)')}</option>
        </select>
      </label>
      <label>
        {tr('Component values')}
        <select bind:value={settings.series} title={tr('Typed resistances and capacitances snap to the nearest value of this series')}>
          {#each SERIES_NAMES as s}<option value={s}>{s === 'any' ? tr('Any value') : tr`${s} series`}</option>{/each}
        </select>
      </label>
      <label><input type="checkbox" bind:checked={settings.advanced} /> {tr('Show advanced settings in part windows')}</label>
    </fieldset>
    <fieldset>
      <legend>{tr('Appearance')}</legend>
      <label>
        {tr('Theme')}
        <select bind:value={settings.theme}>
          <option value="system">{tr('Same as the system')}</option>
          <option value="light">{tr('Light|theme')}</option>
          <option value="dark">{tr('Dark')}</option>
        </select>
      </label>
      <label>
        {tr('Background')}
        <select bind:value={settings.backdrop} title={tr('What the board lies on, in 2D and 3D')}>
          {#each BACKDROPS as b}<option value={b.id}>{tr(b.label)}</option>{/each}
        </select>
      </label>
      <label>
        {tr('Resistor marking')}
        <select bind:value={settings.resistorMarking}>
          <option value="bands">{tr('Color bands')}</option>
          <option value="printed">{tr('Printed value (4k7)')}</option>
        </select>
      </label>
      <label>
        {tr('Light round lit LEDs')}
        <input type="range" min="0" max="2" step="0.25" bind:value={settings.ledGlow} />
        <span>{settings.ledGlow ? `× ${settings.ledGlow}` : tr('off')}</span>
      </label>
      <label>
        {tr('Current dots size')}
        <input type="range" min="0.5" max="2" step="0.25" bind:value={settings.dotSize} />
        <span>× {settings.dotSize}</span>
      </label>
      <label>
        {tr('Current dots speed')}
        <input type="range" min="0.2" max="4" step="0.1" bind:value={settings.currentSpeed} />
        <span>× {settings.currentSpeed}</span>
      </label>
      <p class="note">{@html tr('Current flow, voltages and logic levels, heat, warnings and pin labels: the <b>Overlays</b> button next to the view switcher.')}</p>
    </fieldset>
    <fieldset>
      <legend>{tr('View')}</legend>
      <!-- Labelled with for=, not by wrapping: the option texts would join the label text. -->
      <div>
        <label for="opt-view">{tr('View')}</label>
        <select id="opt-view" bind:value={settings.view}>
          <option value="2d">{tr('Board 2D')}</option>
          <option value="3d">{tr('Board 3D')}</option>
          <option value="sch">{tr('Schematic')}</option>
          {#if settings.view === 'code'}<option value="code">{tr('Program')}</option>{/if}
        </select>
      </div>
      <label>
        {tr('3D quality')}
        <select bind:value={settings.quality3d} title={tr('Sharpness and smoothing of the 3D view: lower is faster on a slow computer')}>
          <option value="high">{tr('High')}</option>
          <option value="balanced">{tr('Balanced')}</option>
          <option value="low">{tr('Low (no shadows)')}</option>
        </select>
      </label>
      <label><input type="checkbox" bind:checked={settings.shadows} /> {tr('Shadows in 3D')}</label>
      <label><input type="checkbox" bind:checked={settings.panel} /> {tr('Components panel')}</label>
    </fieldset>
    <button onclick={() => (settings = { ...DEFAULTS, lang: settings.lang })}>{tr('Restore defaults')}</button>
  </div>
</Dialog>

<style>
  /* In a narrow window the rows wrap instead of running off its side. */
  .form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.7rem; }
  .form :global(fieldset) { min-width: 0; }
  .form select { max-width: 100%; }
  .form label { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
  .form label:has(input[type='checkbox']) { flex-wrap: nowrap; }
  .form button { justify-self: start; }
  .options fieldset { border: 1px solid var(--line); border-radius: 6px; padding: 0.5rem 0.8rem 0.7rem; display: grid; gap: 0.55rem; }
  .options legend { font-weight: 600; font-size: 0.85rem; color: var(--muted); padding: 0 0.3rem; }
  .options { max-height: 75vh; overflow-y: auto; }
  .note { margin: 0; font-size: 0.85rem; color: var(--muted); }
</style>
