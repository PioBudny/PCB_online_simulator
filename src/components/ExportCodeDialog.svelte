<script lang="ts">
  // File → Export code to…: pick the board, then the kind of file; its Program pane saves it.
  import Dialog from './Dialog.svelte';
  import { tr } from '../lib/i18n';
  import type ProgramPane from './ProgramPane.svelte';

  type Props = { id: string; boards: { id: string; title: string }[]; panes: Record<string, ReturnType<typeof ProgramPane> | null> };
  let { id = $bindable(), boards, panes }: Props = $props();
  let error = $state('');
  let busy = $state(false);
  $effect(() => {
    void id;
    error = '';
  });
</script>

<Dialog title={tr('Export code to…')} bind:open={() => !!id, (o) => o || (id = '')}>
  {#if id}
    <label>{tr('Device')} <select bind:value={id}>{#each boards as b (b.id)}<option value={b.id}>{b.title}</option>{/each}</select></label>
    <ul>
      {#each panes[id]?.formats() ?? [] as f (f.format)}
        <li><button disabled={busy} onclick={async () => { busy = true; error = (await panes[id]!.save(f.format)) || ''; busy = false; }}>{f.format === 'py' ? 'main.py' : `.${f.format}`}</button> <span>{tr(f.hint)}</span></li>
      {/each}
    </ul>
    {#if error}<p role="alert">{error}</p>{/if}
  {/if}
</Dialog>

<style>
  ul { margin: 0.8rem 0 0; padding: 0; list-style: none; display: grid; gap: 0.5rem; }
  li { display: flex; gap: 0.6rem; align-items: baseline; }
  button { flex: none; min-width: 5rem; }
  span { font-size: 0.82rem; color: var(--muted); }
  p { color: var(--error); }
</style>
