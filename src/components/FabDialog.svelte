<script lang="ts">
  // The window with the files for a board maker (File → Files for production): what each one is, what the rule check says,
  // and the download of all of them as one ZIP or one by one.
  import { tr } from '../lib/i18n';
  import Dialog from './Dialog.svelte';
  import type { Circuit } from '../lib/circuit';
  import { download } from '../lib/files';
  import { drc } from '../lib/pcb/drc';
  import { fabFiles, type FabFile } from '../lib/pcb/fab';
  import { orderOf } from '../lib/pcb/order';
  import { refList } from '../lib/bom';
  import { zip } from '../lib/zip';

  let { open = $bindable(), made, circuit, name, problems, table, view }: { open: boolean; /** The files were downloaded. */ made: () => void; circuit: () => Circuit; name: string; problems: () => void; table: () => void; view: () => void } = $props();
  const files = $derived<FabFile[]>(open ? fabFiles(circuit(), name) : []);
  const found = $derived(open ? drc(circuit()) : []);
  const errors = $derived(found.filter((v) => v.severity === 'error').length);
  const missing = $derived(found.filter((v) => v.rule === 'missing').length);
  const order = $derived(open ? orderOf(circuit()) : null);
  const all = () => (download(`${name}-gerber.zip`, new Blob([zip(files.filter((f) => !f.extra))], { type: 'application/zip' })), made());
  /** What a file holds; the layers of blind holes are named in it. */
  const what = (text: string) => { const m = /^Plated holes, layers (\d+) to (\d+)$/.exec(text); return m ? tr`Plated holes, layers ${m[1]} to ${m[2]}` : tr(text); };
</script>

{#snippet list(some: FabFile[])}
  <ul>
    {#each some as f (f.name)}
      <li><span>{what(f.what)}</span> <button title={tr('Download this file')} data-fab={f.name} onclick={() => download(f.name, f.data, f.name.endsWith('.pdf') ? 'application/pdf' : f.name.endsWith('.html') ? 'text/html' : 'text/plain')}>{f.name}</button></li>
    {/each}
  </ul>
{/snippet}

<Dialog title={tr('Files for production')} bind:open>
  <p>{tr('Gerber, drill and position files, as makers such as JLCPCB or PCBWay take them. Upload the ZIP there as it is.')}</p>
  {#if errors || missing}
    <p class="warn" role="alert">
      {#if errors}{tr`The design rule check finds ${errors} errors.`}{/if}
      {#if missing}{tr`${missing} connections are not laid yet.`}{/if}
      <button onclick={() => ((open = false), problems())}>{tr('Show them')}</button>
    </p>
  {:else}<p class="fine">{tr('The design rule check finds no errors.')}</p>{/if}
  {@render list(files.filter((f) => !f.extra))}
  <div class="buttons"><button data-fab-view onclick={view}>{tr('Look at them…')}</button> <button class="primary" data-fab-all onclick={all}>{tr('Download all (ZIP)')}</button></div>
  {#if order}
    <h3>{tr('What to choose when ordering')}</h3>
    <dl data-order>
      <dt>{tr('Size')}</dt><dd>{order.w} × {order.h} mm</dd>
      <dt>{tr('Layers')}</dt><dd>{order.layers}</dd>
      <dt>{tr('Thickness')}</dt><dd>{order.thick} mm</dd>
      <dt>{tr('Copper')}</dt><dd>{order.copper} µm{#if order.inner} ({tr`inside ${order.inner} µm`}){/if}</dd>
      <dt>{tr('Solder mask')}</dt><dd>{tr(order.mask)}</dd>
      <dt>{tr('Finish of the pads')}</dt><dd>{tr(order.finish)}</dd>
      {#if order.track}<dt>{tr('Narrowest track')}</dt><dd>{order.track} mm</dd>{/if}
      {#if order.hole}<dt>{tr('Smallest hole')}</dt><dd>{order.hole} mm</dd>{/if}
      <dt>{tr('Parts to put on')}</dt><dd>{tr`${order.smd} on the surface, ${order.tht} through holes, ${order.kinds} kinds`}{#if order.sides > 1}, {tr('on both sides')}{/if}</dd>
    </dl>
    {#if order.stale.length}<p class="warn" data-stale>{tr`These parts changed after they got their numbers, so the numbers may be wrong: ${refList(order.stale)}`}</p>{/if}
    {#if order.bare.length && order.smd + order.tht}<p class="fine">{tr`${order.bare.length} parts have no LCSC number. JLCPCB needs one for each part it puts on.`} <button onclick={() => ((open = false), table())}>{tr('Table of parts…')}</button></p>{/if}
  {/if}
  <h3>{tr('Besides')}</h3>
  <p class="fine">{tr('Not in the ZIP: take them when the maker asks for them, or for putting the parts on by hand.')}</p>
  {@render list(files.filter((f) => f.extra))}
</Dialog>

<style>
  p { font-size: 0.9rem; }
  .warn { color: var(--error); }
  h3 { font-size: 0.9rem; margin: 0 0 0.2rem; }
  .fine { color: var(--muted); }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 0.15rem 1rem; margin: 0 0 0.6rem; font-size: 0.86rem; }
  dt { color: var(--muted); } dd { margin: 0; }
  ul { list-style: none; margin: 0 0 0.8rem; padding: 0; display: grid; gap: 0.1rem; font-size: 0.86rem; }
  li { display: flex; justify-content: space-between; gap: 0.6rem; padding: 0.1rem 0; border-bottom: 1px solid var(--line); }
  li button { border: none; background: none; color: var(--accent); font-size: 0.8rem; padding: 0; text-align: right; overflow-wrap: anywhere; }
  .buttons { display: flex; gap: 0.5rem; justify-content: flex-end; margin-bottom: 0.8rem; }
  .primary { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
</style>
