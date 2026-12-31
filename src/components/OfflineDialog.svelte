<script lang="ts">
  import { tr } from '../lib/i18n';
  import { install, offline } from '../lib/offline.svelte';
  import Dialog from './Dialog.svelte';

  /** Offline window (Options → Offline version…): whether the page is kept in the browser, and how to install it as an app. */
  let { open = $bindable() }: { open: boolean } = $props();
</script>

<Dialog title={tr('Offline version')} bind:open>
  <div class="form offline">
    {#if offline.installed}
      <p>{tr('This is the installed app: it works without internet.')}</p>
    {:else if offline.ready}
      <p>{tr('✓ The whole page is kept in this browser: it opens and simulates without internet, at the same address.')}</p>
    {:else}
      <p>{tr('The page is being kept in this browser for use without internet; it is ready after the first visit with internet.')}</p>
    {/if}
    {#if !offline.installed}
      <p>{tr('Install it as an app to get a window of its own and an icon in the start menu, on the desktop or on the home screen.')}</p>
      {#if offline.installable}
        <button onclick={() => install()}>{tr('Install as an app')}</button>
      {:else}
        <ul class="note">
          <li>{@html tr('<b>Chrome, Edge:</b> the install icon at the right end of the address bar, or the browser menu → Install.')}</li>
          <li>{@html tr('<b>Safari on iPhone and iPad:</b> Share → Add to Home Screen. <b>Safari on Mac:</b> File → Add to Dock.')}</li>
          <li>{@html tr('<b>Firefox:</b> cannot install apps, but keeps the page for use offline all the same.')}</li>
        </ul>
      {/if}
    {/if}
    <p class="note">{tr('Circuits are saved in the address, autosaved in the browser and saved to files with File → Save, also offline. A new version is picked up the next time the page is opened with internet.')}</p>
  </div>
</Dialog>

<style>
  .form { display: grid; gap: 0.7rem; }
  .form button { justify-self: start; }
  .offline p { margin: 0; }
  .offline ul { padding-left: 1.1rem; display: grid; gap: 0.3rem; }
  .note { margin: 0; font-size: 0.85rem; color: var(--muted); }
</style>
