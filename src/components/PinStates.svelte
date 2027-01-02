<script lang="ts">
  // The preview of the Program view with only the states: each board's own drawing, upright, and beside it a lamp at each
  // pin that shows how the program set it, its level and voltage, and what is connected to it. All boards are one picture
  // at one scale: the wheel or two fingers zoom it, dragging moves it, a double click shows all of it again.
  import { PART } from '../lib/parts';
  import type { PartInst } from '../lib/circuit';
  import { pinPositions } from '../lib/circuit';
  import { readout } from '../lib/editor';
  import { tr } from '../lib/i18n';
  import { netMembers, netOf, type NetIndex } from '../lib/nets';
  import { nameOf } from '../lib/parts/names';
  import type { Result, Sim } from '../lib/simulate';
  import { pinched, touch, type Box, type TouchOptions } from '../lib/touch';

  let { insts, sim, result, nets }: { insts: PartInst[]; sim: Sim; result: Result; nets: NetIndex } = $props();

  /** The drawing is turned by a quarter when the board lies, so the pins are at the left and the right of it. A board
   *  with more pins than rows fit (the Nucleo) shows those that are set or connected. */
  function planOf(inst: PartInst) {
    const def = PART[inst.type];
    const modes = sim.pinModes(inst.id);
    let drawing = '';
    try {
      drawing = def.art['2d'](inst.p, { i: [], v: {}, failed: false });
    } catch {
      // A part that cannot be drawn still shows its pins.
    }
    const pins = pinPositions(inst).map((p, k) => {
      const ref = `${inst.id}.${p.id}`;
      return { id: p.id, at: def.pins[k], ref, node: sim.nodeOf(ref), others: [...netMembers(nets, netOf(nets, ref)).pins].filter((q) => !q.startsWith(`${inst.id}.`)) };
    });
    const [xs, ys] = [pins.map((p) => p.at.x), pins.map((p) => p.at.y)];
    const flat = Math.max(...xs) - Math.min(...xs) > Math.max(...ys) - Math.min(...ys);
    const turn = (p: { x: number; y: number }) => (flat ? { x: -p.y, y: p.x } : { x: p.x, y: p.y });
    const all = pins.map((p) => ({ ...p, ...turn(p.at) }));
    const [x0, x1] = [Math.min(...all.map((p) => p.x)), Math.max(...all.map((p) => p.x))];
    const [y0, y1] = [Math.min(...all.map((p) => p.y)), Math.max(...all.map((p) => p.y))];
    const used = all.length > 48 ? all.filter((p) => p.others.length || (modes[p.id] && modes[p.id] !== 'input')) : all;
    const sides = [used.filter((p) => p.x < (x0 + x1) / 2), used.filter((p) => p.x >= (x0 + x1) / 2)].map((side) => {
      side.sort((a, b) => a.y - b.y);
      // Each row level with its pin, and one below the other where pins share a height.
      let last = -Infinity;
      return side.map((p) => ({ ...p, row: (last = Math.max(p.y, last + 1.05)) }));
    });
    const bottom = Math.max(y1, ...sides.flat().map((p) => p.row));
    // The room beside the board: wider on a side where something is connected (its name is written there).
    const pad = sides.map((s) => (s.some((p) => p.others.length) ? 15.5 : 11.8));
    const box = { x: x0 - pad[0], y: y0 - 3.6, w: x1 - x0 + pad[0] + pad[1], h: bottom - y0 + 5 };
    return { inst, def, modes, drawing, flat, sides, x0, x1, box };
  }

  /** The boards side by side, and the box around them all. */
  const plans = $derived.by(() => {
    void result;
    let x = 0;
    return insts.map((inst) => {
      const plan = planOf(inst);
      const left = x;
      x += plan.box.w;
      return { ...plan, left };
    });
  });
  const all = $derived({ x: 0, y: 0, w: plans.reduce((w, p) => w + p.box.w, 0) || 1, h: Math.max(1, ...plans.map((p) => p.box.h)) });

  /** The part of the picture on the screen; null shows all of it. */
  let view = $state<Box | null>(null);
  const boards = $derived(insts.map((i) => i.id).join());
  $effect(() => {
    void boards;
    view = null;
  });
  const vb = $derived(view ?? all);

  let svg: SVGSVGElement;
  let pan: { cx: number; cy: number; from: Box; scale: number } | null = null;
  const at = (clientX: number, clientY: number) => new DOMPoint(clientX, clientY).matrixTransform(svg.getScreenCTM()!.inverse());
  const zoom = (factor: number, from: { x: number; y: number }, to: { x: number; y: number }) =>
    (view = pinched(vb, at(from.x, from.y), svg.getScreenCTM()!.a, factor, from, to, 8, all.w * 3));
  function wheel(e: WheelEvent) {
    e.preventDefault();
    const p = { x: e.clientX, y: e.clientY };
    zoom(Math.exp(e.deltaY * 0.0015), p, p);
  }
  const fingers: TouchOptions = { begin: () => () => (pan = null), zoom };
  function down(e: PointerEvent) {
    if (e.button !== 0 && e.button !== 1) return;
    e.preventDefault();
    pan = { cx: e.clientX, cy: e.clientY, from: vb, scale: svg.getScreenCTM()!.a };
    svg.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    // A double click must not pin the view: only a real drag moves it.
    if (!pan || (!view && Math.hypot(e.clientX - pan.cx, e.clientY - pan.cy) < 4)) return;
    view = { ...pan.from, x: pan.from.x - (e.clientX - pan.cx) / pan.scale, y: pan.from.y - (e.clientY - pan.cy) / pan.scale };
  }

  const high = (ref: string, mode?: string) => (mode?.startsWith('out') ? mode === 'out-high' : (result.pinV[ref] ?? 0) > 1.6);
  const NAMES: Record<string, () => string> = { 'out-high': () => 'HIGH', 'out-low': () => 'LOW', 'input-pullup': () => tr('in ↑'), 'input-pulldown': () => tr('in ↓'), input: () => tr('in') };
</script>

<svg
  bind:this={svg}
  use:touch={fingers}
  class="states"
  role="presentation"
  viewBox="{vb.x} {vb.y} {vb.w} {vb.h}"
  onwheel={wheel}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={() => (pan = null)}
  onpointercancel={() => (pan = null)}
  ondblclick={() => (view = null)}
>
  {#each plans as plan (plan.inst.id)}
    <g role="group" aria-label={tr('States of the pins')} transform="translate({plan.left - plan.box.x} {-plan.box.y})">
        <g transform={plan.flat ? 'rotate(90)' : undefined}>{@html plan.drawing}</g>
        <text class="title" x={(plan.x0 + plan.x1) / 2} y={plan.box.y + 0.9}>{nameOf(plan.def)} · {plan.inst.id}</text>
        {#each plan.sides as side, k}
          {@const d = k ? 1 : -1}
          {@const edge = k ? plan.x1 : plan.x0}
          <g role="list">
            {#each side as p (p.id)}
              {@const m = plan.modes[p.id]}
              {@const v = result.pinV[p.ref] ?? 0}
              {@const on = high(p.ref, m)}
              {@const out = m?.startsWith('out')}
              {@const used = out || m === 'input-pullup' || p.others.length > 0}
              <g role="listitem" class:used class={m ?? 'none'} class:on>
                <path class="lead" d="M{p.x} {p.y}L{edge + d * 0.9} {p.row}H{edge + d * 1.4}" />
                <circle class="ring" cx={p.x} cy={p.y} r="0.42" />
                {#if on}<circle class="halo" cx={edge + d * 1.9} cy={p.row} r="0.75" />{/if}
                <circle class="lamp" cx={edge + d * 1.9} cy={p.row} r="0.42" />
                <text class="pin" x={edge + d * 2.7} y={p.row + 0.22} text-anchor={k ? 'start' : 'end'}>{p.id.toUpperCase()}</text>
                <!-- The voltage as a bar: full at 5 V. -->
                <rect class="track" x={k ? edge + 5.4 : edge - 8.4} y={p.row - 0.36} width="3" height="0.72" rx="0.2" />
                <rect class="bar" x={k ? edge + 5.4 : edge - 5.4 - 3 * Math.min(1, Math.max(0, v / 5))} y={p.row - 0.36} width={3 * Math.min(1, Math.max(0, v / 5))} height="0.72" rx="0.2" />
                <text class="volt" x={edge + d * 6.9} y={p.row + 0.19}>{readout(result, `v:${p.node}`, v, 'V')}</text>
                <text class="mode" x={edge + d * 8.7} y={p.row + 0.2} text-anchor={k ? 'start' : 'end'}>{m ? `${out ? '▶ ' : '◀ '}${(NAMES[m] ?? NAMES.input)()}` : ''}</text>
                <text class="to" x={edge + d * 11.3} y={p.row + 0.2} text-anchor={k ? 'start' : 'end'}>{p.others[0] ?? ''}{p.others.length > 1 ? ` +${p.others.length - 1}` : ''}<title>{p.others.join(', ')}</title></text>
              </g>
            {/each}
          </g>
        {/each}
    </g>
  {/each}
</svg>

<style>
  .states { display: block; width: 100%; height: 100%; background: var(--stage); touch-action: none; cursor: grab; user-select: none; font: 0.62px ui-monospace, Menlo, Consolas, monospace; fill: var(--fg); }
  .states:active { cursor: grabbing; }
  .title { text-anchor: middle; font-weight: 700; font-size: 0.75px; }
  [role='listitem'] { --c: #8a929e; opacity: 0.45; }
  [role='listitem'].used { opacity: 1; }
  .input, .input-pullup, .input-pulldown { --c: #22a7c9; }
  .out-low { --c: #3b6fd4; }
  .out-high { --c: #ef3b2d; }
  .input.on, .input-pullup.on, .input-pulldown.on { --c: #2fbf5b; }
  .lead { fill: none; stroke: var(--c); stroke-width: 0.1; }
  .ring { fill: none; stroke: var(--c); stroke-width: 0.18; }
  .lamp { fill: var(--c); stroke: #0006; stroke-width: 0.06; }
  .halo { fill: var(--c); opacity: 0.35; }
  .none .lamp, .input:not(.on) .lamp { fill: var(--bg); stroke: var(--c); stroke-width: 0.14; }
  .pin { font-weight: 700; }
  .track { fill: var(--line); }
  .bar { fill: var(--c); }
  .volt { text-anchor: middle; font-size: 0.5px; fill: var(--fg); paint-order: stroke; stroke: var(--stage); stroke-width: 0.18; }
  .mode { fill: var(--c); font-weight: 700; }
  .to { fill: var(--muted); }
</style>
