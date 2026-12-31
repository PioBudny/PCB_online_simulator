<script lang="ts">
  // The picture of a footprint, as large as there is room.
  import { footSvg, viewOf } from '../lib/pcb/fpview';
  import type { FpFile } from '../lib/pcb/ownfp';
  let { f, label = f.name }: { f: FpFile; label?: string } = $props();
</script>

<svg viewBox={viewOf(f).join(' ')} role="img" aria-label={label}>{@html footSvg(f)}</svg>

<style>
  svg { width: 100%; height: 100%; background: #1d2427; border-radius: 6px; font-family: system-ui, sans-serif; }
</style>
