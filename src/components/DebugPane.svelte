<script lang="ts">
  // The debugger's two panels of the big Program view, for the chosen board's program: Variables, and Debugging (the
  // call stack, the breakpoints and the registers). The buttons for steps are in the bar above the panels.
  import { tr } from '../lib/i18n';
  import type { DebugSession } from '../lib/debug/session.svelte';
  import type { Value } from '../lib/debug/types';

  /** `code`: the lines of the program, shown at the breakpoints; `able`: there is a program to debug. */
  type Props = { part: 'vars' | 'stack'; session: DebugSession; code: string[]; able: boolean; goTo: (line: number) => void };
  let { part, session, code, able, goTo }: Props = $props();
  const stopped = $derived(session.state === 'stopped');
  const shown = $derived(session.stop?.stack[session.frame]);
</script>

{#snippet values(list: Value[], frame: number | '' | '%')}
  {#each list as v (v.name)}
    <tr class:changed={session.changed(v.name, frame)}>
      <td class="name" title={v.type}>{v.name}</td>
      <td class="value" title={v.value ?? ''}>{v.value ?? tr('not available')}</td>
    </tr>
  {/each}
{/snippet}

{#if part === 'stack' && session.error}<p class="error" role="alert">{session.error}</p>{/if}
<div class="lists">
  {#if part === 'vars'}
    {#if !stopped}<p class="hint">{tr('They are shown when the program stops.')}</p>
    {:else}
      <table aria-label={tr('Variables')}><tbody>
        {#if shown?.locals.length}
          <tr><th colspan="2">{shown.name}</th></tr>
          {@render values(shown.locals, session.frame)}
        {/if}
        {#if session.stop!.globals.length}
          <tr><th colspan="2">{tr('Global')}</th></tr>
          {@render values(session.stop!.globals, '')}
        {/if}
      </tbody></table>
      {#if !shown?.locals.length && !session.stop!.globals.length}<p class="hint">{tr('None yet.')}</p>{/if}
    {/if}
  {:else}
    {#if !session.on}
      <p class="hint">{able ? tr('Right-click a line of the code, or click right of its number, to set a breakpoint (F9). Without one the program stops at its first line.') : tr('There is no source of this program here, so it cannot be debugged.')}</p>
    {:else if stopped}
      <details open><summary>{tr('Call stack')}</summary>
        <ol aria-label={tr('Call stack')}>
          {#each session.stop!.stack as f, k}
            <li><button class:on={k === session.frame} disabled={!f.line} onclick={() => ((session.frame = k), goTo(f.line))}>{f.name} <small>{f.line ? tr`line ${f.line}` : tr('library')}</small></button></li>
          {/each}
        </ol>
      </details>
    {/if}
    {#if session.breakpoints.length}
      <details open><summary>{tr('Breakpoints')}</summary>
        <ul aria-label={tr('Breakpoints')}>
          {#each session.breakpoints as line (line)}
            <li class:idle={session.muted || session.idle(line)} title={session.idle(line) ? tr('There is no code here to stop at') : undefined}><button onclick={() => goTo(line)}><i></i>{line} <code>{code[line - 1]?.trim()}</code></button><button class="x" aria-label={tr`Remove the breakpoint at line ${line}`} onclick={() => session.toggle(line)}>×</button></li>
          {/each}
        </ul>
      </details>
    {/if}
    {#if session.stop?.registers}
      <details><summary>{tr('Registers')}</summary><table aria-label={tr('Registers')}><tbody>{@render values(session.stop.registers, '%')}</tbody></table></details>
    {/if}
  {/if}
</div>

<style>
  .error { margin: 0; font-size: 0.8rem; color: var(--error); }
  .hint { margin: 0.3rem 0; font-size: 0.8rem; color: var(--muted); }
  .lists { flex: 1; min-height: 0; overflow: auto; }
  summary { padding: 0.15rem 0; font-size: 0.8rem; font-weight: 600; cursor: pointer; }
  details + details { border-top: 1px solid var(--line); }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; font: 0.78rem/1.4 ui-monospace, Menlo, Consolas, monospace; }
  th { padding: 0.1rem 0.3rem; text-align: left; font: 0.72rem sans-serif; color: var(--muted); }
  td { padding: 0 0.3rem 0 0.8rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .name { width: 40%; color: var(--code-type); }
  .changed .value { background: color-mix(in srgb, var(--warn) 25%, transparent); }
  ol, ul { margin: 0 0 0.2rem; padding: 0; list-style: none; }
  li { display: flex; }
  li button { flex: 1; min-width: 0; padding: 0.1rem 0.8rem; overflow: hidden; border: none; border-radius: 3px; background: none; text-align: left; text-overflow: ellipsis; white-space: nowrap; font: 0.78rem/1.4 ui-monospace, Menlo, Consolas, monospace; }
  li button:hover:enabled, li button.on { background: var(--hover); }
  li .x { flex: none; padding: 0 0.5rem; color: var(--muted); }
  li i { display: inline-block; width: 0.55rem; height: 0.55rem; margin-right: 0.4rem; border-radius: 50%; background: #d23; }
  li.idle i { background: none; outline: 1px solid var(--faint); }
  small, code { color: var(--muted); }
</style>
