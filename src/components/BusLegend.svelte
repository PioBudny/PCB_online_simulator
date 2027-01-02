<script lang="ts">
  // Which buses the overlay of bus lines found, in their colors, or what to do when there are none.
  import { tr } from '../lib/i18n';
  import { BUS_COLORS, type Bus, type BusLine } from '../lib/buslines';

  let { lines }: { lines: Map<string, BusLine> } = $props();
  const found = $derived(new Set([...lines.values()].map((l) => l.bus)));
</script>

<div class="legend" role="group" aria-label={tr('Bus lines')}>
  {#each (Object.keys(BUS_COLORS) as Bus[]).filter((b) => found.has(b)) as b}<span data-bus-found={b}><i style:background={BUS_COLORS[b]}></i>{b}</span>
  {:else}{tr('No bus lines found. Name a net after its line, such as SDA, MOSI or D+, and it is marked.')}{/each}
</div>

<style>
  .legend { display: flex; flex-wrap: wrap; gap: 0.2rem 0.7rem; padding: 0.2rem 0.6rem; border: 1px solid var(--control-line); border-radius: 7px; background: var(--control); font-size: 0.76rem; }
  span { display: inline-flex; align-items: center; gap: 0.3rem; }
  i { width: 0.9rem; height: 0.6rem; border-radius: 3px; }
</style>
