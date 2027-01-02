<script lang="ts">
  import { lang, LANGS, tr, type Lang } from '../lib/i18n';

  // The language, shown as its flag: a click shows the other flags. (Windows draws no flags from emoji.)
  let { value = $bindable() }: { value: Lang } = $props();
  let open = $state(false);
  let root: HTMLElement;

  /** Stripes of equal width, down the flag or across it. */
  const bars = (colors: string[], across = false) =>
    colors.map((c, i) => (across ? `<rect y="${i * 4}" width="18" height="4" fill="${c}"/>` : `<rect x="${i * 6}" width="6" height="12" fill="${c}"/>`)).join('');
  const FLAGS: Record<Lang, string> = {
    en: '<rect width="18" height="12" fill="#012169"/><path d="M0 0L18 12M18 0L0 12" stroke="#fff" stroke-width="2.4"/><path d="M0 0L18 12M18 0L0 12" stroke="#c8102e" stroke-width="1"/><path d="M9 0V12M0 6H18" stroke="#fff" stroke-width="4"/><path d="M9 0V12M0 6H18" stroke="#c8102e" stroke-width="2.4"/>',
    de: bars(['#000', '#d00', '#ffce00'], true),
    es: '<rect width="18" height="12" fill="#aa151b"/><rect y="3" width="18" height="6" fill="#f1bf00"/>',
    fr: bars(['#002654', '#fff', '#ce1126']),
    it: bars(['#008c45', '#f4f5f0', '#cd212a']),
    pl: '<rect width="18" height="6" fill="#fff"/><rect y="6" width="18" height="6" fill="#dc143c"/>',
  };
  const name = (l: Lang) => LANGS.find(([id]) => id === l)![1];
</script>

<svelte:window onpointerdown={(e) => open && !root.contains(e.target as Node) && (open = false)} onkeydown={(e) => open && e.key === 'Escape' && (open = false)} />

{#snippet flag(l: Lang)}
  <svg viewBox="0 0 18 12" width="24" height="16" aria-hidden="true">{@html FLAGS[l]}</svg>
{/snippet}

<div class="langs" bind:this={root}>
  <button aria-label={tr('Language')} aria-haspopup="true" aria-expanded={open} title={`${lang() === 'en' ? 'Language' : `${tr('Language')} / Language`}: ${name(value)}`} onclick={() => (open = !open)}>
    {@render flag(value)}
  </button>
  {#if open}
    <div class="list" role="group" aria-label={tr('Language')}>
      {#each LANGS.filter(([l]) => l !== value) as [l, label] (l)}
        <button aria-label={label} title={label} lang={l} onclick={() => ((value = l), (open = false))}>{@render flag(l)}</button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .langs { position: relative; display: flex; }
  button { display: flex; border: none; background: none; border-radius: 4px; padding: 0.25rem 0.3rem; cursor: pointer; }
  button:hover { background: var(--hover); }
  svg { display: block; border-radius: 2px; box-shadow: 0 0 0 1px var(--control-line); }
  .list { position: absolute; z-index: 20; top: calc(100% + 2px); right: 0; display: flex; flex-direction: column; gap: 2px; padding: 0.25rem; background: var(--surface); border: 1px solid var(--control-line); border-radius: 6px; box-shadow: 0 6px 18px var(--shadow); }
</style>
