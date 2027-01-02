<script lang="ts">
  // The open lesson, left of the board: its steps, ticked off as the project does what they ask for (see lessons.ts), a hint
  // for the current one and what the diagnostics say is wrong. Made anew for each go at a lesson.
  import { untrack } from 'svelte';
  import { tr } from '../lib/i18n';
  import { LESSONS, stepsDone, type Lesson, type Look } from '../lib/lessons';
  import type { Msg } from '../lib/messages';

  type Props = { lesson: Lesson; look: Look; messages: Msg[]; finish: () => void; open: (l: Lesson) => void; solve: (l: Lesson) => void; onpick: (m: Msg) => void; close: () => void };
  let { lesson, look, messages, finish, open, solve, onpick, close }: Props = $props();

  const n = $derived(LESSONS.indexOf(lesson));
  const next = $derived(LESSONS[n + 1]);
  let done = $state(0);
  let finished = $state(false);
  let hint = $state(false);
  // The simulation gives a new result many times a second: looking now and then is enough, and at once after a change.
  let seen: unknown, last = 0;
  $effect(() => {
    if (look.doc === seen && performance.now() - last < 200) return;
    (seen = look.doc), (last = performance.now());
    const now = stepsDone(lesson, look);
    untrack(() => {
      if (finished) return;
      if (now !== done) (done = now), (hint = false);
      if (now === lesson.steps.length) (finished = true), finish();
    });
  });

  const ORDER = { error: 0, warn: 1, info: 2 };
  const problem = $derived(finished ? undefined : messages.filter((m) => m.level !== 'info').sort((a, b) => ORDER[a.level] - ORDER[b.level])[0]);
</script>

<aside class="lesson" aria-label={tr('Lesson')}>
  <header>
    <small>{tr`Lesson ${n + 1} of ${LESSONS.length}`}</small>
    <button class="close" aria-label={tr('Close the lesson')} title={tr('Close the lesson')} onclick={close}>×</button>
  </header>
  <h2>{tr(lesson.title)}</h2>
  <p>{tr(lesson.goal)}</p>
  <ol>
    {#each lesson.steps as step, k (k)}
      <li class:done={k < done} class:now={k === done} aria-current={k === done ? 'step' : undefined}>
        <span class="mark" aria-hidden="true">{k < done ? '✓' : k + 1}</span>
        <div>
          {tr(step.text)}{#if k < done}<span class="hidden">{tr('(done)')}</span>{/if}
          {#if k === done}
            <button class="link" aria-expanded={hint} onclick={() => (hint = !hint)}>{hint ? tr('Hide the hint') : tr('Show a hint')}</button>
            {#if hint}<p class="hint">{tr(step.hint)}</p>{/if}
          {/if}
        </div>
      </li>
    {/each}
  </ol>
  <div role="status">
    {#if finished}
      <p class="learned"><b>{tr('Done!')}</b> {tr(lesson.learned)}</p>
    {/if}
  </div>
  {#if problem}
    <button class="problem {problem.level}" onclick={() => onpick(problem)}>
      <span>{problem.text}</span>
      {#if problem.fix}<span><b>{tr('Fix:')}</b> {problem.fix}</span>{/if}
    </button>
  {/if}
  <footer>
    {#if finished && next}<button class="next" onclick={() => open(next)}>{tr`Next: ${tr(next.title)}`}</button>{/if}
    <button onclick={() => open(lesson)}>{tr('Start again')}</button>
    {#if !finished}<button title={tr('Puts a finished project in place of yours (Ctrl+Z brings yours back)')} data-solve onclick={() => solve(lesson)}>{tr('Show a solution')}</button>{/if}
  </footer>
</aside>

<style>
  .lesson { flex: none; box-sizing: border-box; width: min(19rem, 42vw); overflow: auto; padding: 0.7rem 0.9rem 1rem; background: var(--bar); border-right: 1px solid var(--line); font-size: 0.88rem; line-height: 1.4; }
  header { display: flex; align-items: center; justify-content: space-between; color: var(--muted); }
  .close { border: none; background: none; padding: 0 0.4rem; font-size: 1.2rem; line-height: 1.4; }
  h2 { margin: 0.1rem 0 0.4rem; font-size: 1.1rem; line-height: 1.25; }
  p { margin: 0 0 0.6rem; }
  ol { list-style: none; margin: 0.8rem 0; padding: 0; }
  li { display: flex; gap: 0.55rem; padding: 0.45rem 0; color: var(--muted); }
  li.now { color: var(--fg); }
  .mark { flex: none; width: 1.35rem; height: 1.35rem; border-radius: 50%; box-sizing: border-box; border: 1px solid var(--control-line); font-size: 0.75rem; line-height: 1.25rem; text-align: center; }
  .now .mark { border-color: var(--accent); color: var(--accent); font-weight: 600; }
  .done .mark { border-color: var(--accent); background: var(--accent); color: var(--on-accent); }
  .hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .link { display: block; margin-top: 0.25rem; padding: 0; border: none; background: none; color: var(--accent); font-size: 0.82rem; }
  .link:hover { text-decoration: underline; }
  .hint { margin: 0.3rem 0 0; padding: 0.4rem 0.55rem; background: var(--surface); border-radius: 6px; }
  .problem { display: flex; flex-direction: column; gap: 0.2rem; width: 100%; margin-bottom: 0.8rem; padding: 0.45rem 0.6rem; text-align: left; background: var(--surface); font-size: 0.82rem; line-height: 1.35; }
  .problem.error { border-color: var(--error); }
  .problem.warn { border-color: var(--warn); }
  footer { display: flex; flex-wrap: wrap; gap: 0.4rem; }
  footer button { font-size: 0.82rem; }
  .next { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  @media (max-width: 600px) { .lesson { width: auto; max-height: 40%; border-right: none; border-top: 1px solid var(--line); } }
  .next:hover { background: var(--accent); filter: brightness(1.1); }
</style>
