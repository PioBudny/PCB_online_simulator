<script lang="ts">
  import { tr } from '../lib/i18n';
  import type { Msg } from '../lib/messages';

  /** Hover tip of the 2D and 3D boards: one line of values, then the diagnostics of the thing under the mouse. */
  let { text, x, y, notes = [] }: { text: string; x: number; y: number; notes?: Msg[] } = $props();
</script>

<div class="tip" role="tooltip" style:left="{x + 14}px" style:top="{y + 14}px">
  {text}
  {#each notes as m}<p class={m.level}>{m.text}{#if m.fix}<br /><b>{tr('Fix:')}</b> {m.fix}{/if}</p>{/each}
</div>

<style>
  .tip { position: fixed; z-index: 10; pointer-events: none; max-width: 22rem; background: var(--tip); color: #fff; font-size: 0.8rem; padding: 0.2rem 0.45rem; border-radius: 4px; }
  p { margin: 0.3rem 0 0.1rem; padding-left: 0.4rem; border-left: 3px solid; }
  .error { border-color: #ff6b5e; }
  .warn { border-color: #ffb340; }
  .info { border-color: #7fb2ff; }
</style>
