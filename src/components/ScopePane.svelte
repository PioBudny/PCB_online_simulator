<script lang="ts">
  import { untrack } from 'svelte';
  import { tr } from '../lib/i18n';
  import { uiScale } from '../lib/windows';
  // One scope pane: a canvas that plots the pane's traces over the last `span` seconds of simulated time (voltage
  // solid, current dashed, each on its own axis) or their spectrum, a legend with the latest value and the range of each
  // trace, measured values, two cursors and the pane's menu.
  import type { Circuit } from '../lib/circuit';
  import { si } from '../lib/parts/format';
  import { formatSI } from '../lib/units';
  import { BUCKETS, SCALES, SPANS, autoScale, describe, presetOf, scaleUpTo, exists, fixedScale, keysOf, labelOf, niceStep, type Recorder, type ScopePane } from '../lib/scopes';

  import { measure, phase, scopeCsv, spanFor, spectrum, type Measures } from '../lib/measure';
  import { download } from '../lib/files';

  type Props = {
    circuit: Circuit;
    pane: ScopePane;
    /** Pane number (from 0) and how many panes there are. */
    index: number;
    count: number;
    /** The recorder of a key at this pane's span. */
    rec: (key: string, span: number) => Recorder | undefined;
    /** Simulation time: a new value redraws the pane. */
    t: number;
    dark: boolean;
    /** Records the circuit for Undo before a change. */
    snapshot: () => void;
    remove: () => void;
    combine: (into: number) => void;
  };
  let { circuit, pane, index, count, rec, t, dark, snapshot, remove, combine }: Props = $props();

  const LIGHT = ['#1f6fd1', '#d4462f', '#1f8f47', '#b06f00', '#8a4fd0', '#0b8f9e'];
  const DARK = ['#62a8ff', '#ff806c', '#5fd38a', '#f0b542', '#c39bff', '#45d0de'];
  const colors = $derived(dark ? DARK : LIGHT);

  let canvas = $state<HTMLCanvasElement>();
  let w = $state(0);
  let h = $state(0);
  let menu = $state(false);

  const traces = $derived(pane.traces.filter((x) => exists(circuit, x)));
  type Line = { k: number; r: Recorder; unit: 'V' | 'A' };
  /** The recordings to draw: voltage and current of each trace, as the pane shows them. */
  function lines(): Line[] {
    const out: Line[] = [];
    traces.forEach((x, k) => {
      const keys = keysOf(x);
      const v = pane.v && rec(keys.v, pane.span);
      const i = pane.i && keys.i && rec(keys.i, pane.span);
      if (v) out.push({ k, r: v, unit: 'V' });
      if (i) out.push({ k, r: i, unit: 'A' });
    });
    return out;
  }
  /** Range of all lines of one unit. */
  function span(list: Line[], unit: 'V' | 'A'): [number, number] {
    let lo = Infinity;
    let hi = -Infinity;
    for (const l of list)
      if (l.unit === unit) {
        const [a, b] = l.r.range();
        if (a < lo) lo = a;
        if (b > hi) hi = b;
      }
    return [lo, hi];
  }
  const scaleOf = (list: Line[], unit: 'V' | 'A') => {
    const fixed = pane.scale?.[unit === 'V' ? 'v' : 'i'];
    return fixed ? fixedScale(fixed) : autoScale(...span(list, unit), unit);
  };

  /** Latest value, lowest and highest of each trace for the legend. */
  const readouts = $derived.by(() => {
    void t;
    return traces.map((x) => {
      const keys = keysOf(x);
      const v = rec(keys.v, pane.span);
      const i = keys.i ? rec(keys.i, pane.span) : undefined;
      const fmt = (r: Recorder | undefined, unit: string) => {
        if (!r || Number.isNaN(r.now)) return null;
        const [lo, hi] = r.range();
        return { now: si(r.now, unit), range: `${si(lo, unit)} … ${si(hi, unit)}` };
      };
      return { target: x, label: labelOf(circuit, x), title: describe(circuit, x), v: pane.v ? fmt(v, 'V') : null, i: pane.i ? fmt(i, 'A') : null };
    });
  });

  const nameOf = (l: Line) => `${labelOf(circuit, traces[l.k])} ${l.unit === 'V' ? 'U' : 'I'}`;
  /** Measured values, worked out a few times a second (not with every drawing). */
  let measured = $state.raw<{ l: Line; m: Measures; shift?: number }[]>([]);
  let measuredAt = 0;
  $effect(() => {
    void [t, pane.v, pane.i, pane.span, traces];
    if (!pane.m) return void ((measured = []), (measuredAt = 0));
    if (performance.now() - measuredAt < 300) return;
    measuredAt = performance.now();
    const all = lines().flatMap((l) => { const m = measure(l.r); return m ? [{ l, m }] : []; });
    measured = all.map((x, k) => ({ ...x, shift: k ? phase(x.m, all[0].m) : undefined }));
  });
  /** A time span with about three periods of the first trace that repeats, and automatic scales. */
  function auto() {
    const f = lines().map((l) => measure(l.r)?.f).find((f) => f);
    change(() => {
      if (f) pane.span = spanFor(f);
      delete pane.scale;
    });
  }

  // Cursors: places across the plot (0–1). They stay on the screen while the traces go by, as on a real scope.
  let mouse = $state<number | null>(null);
  let pins = $state.raw<number[]>([]);
  /** Where the plot lies on the canvas and what its axis covers (set by `draw`). */
  let axis = $state.raw({ L: 0, pw: 1, from: 0, to: 1, k: 1 });
  const placeOf = (e: MouseEvent) => {
    const x = ((e.clientX - canvas!.getBoundingClientRect().left) / axis.k - axis.L) / axis.pw;
    return x >= 0 && x <= 1 ? x : null;
  };
  const pin = (e: MouseEvent) => {
    const x = placeOf(e);
    if (x !== null) pins = pins.length > 1 ? [] : [...pins, x];
  };
  /** What the lines read at a place across the plot. */
  const readAt = (x: number) => {
    const at = axis.from + x * (axis.to - axis.from);
    return { at, values: lines().map((l) => {
      if (pane.fft) return { l, v: dbAt(l.r, at), text: `${dbAt(l.r, at).toFixed(1)} dB${l.unit}` };
      const c = l.r.at(at), v = c && Number.isFinite(c[0]) ? (c[0] + c[1]) / 2 : NaN;
      return { l, v, text: Number.isNaN(v) ? '–' : si(v, l.unit) };
    }) };
  };
  const reads = $derived.by(() => {
    void [t, axis, pane.fft];
    return [...pins, ...(mouse !== null && pins.length < 2 ? [mouse] : [])].map(readAt);
  });
  const axisUnit = $derived(pane.fft ? 'Hz' : 's');
  /** The spectrum's highest line at a frequency and right beside it (dB against 1 V or 1 A). */
  let spectra = new Map<Recorder, ReturnType<typeof spectrum>>();
  function dbAt(r: Recorder, f: number) {
    const s = spectra.get(r), k = s ? Math.round(f / s.df) : 0;
    return s ? 20 * Math.log10(Math.max(1e-9, ...s.amp.subarray(Math.max(0, k - 1), k + 2))) : NaN;
  }

  async function savePicture() {
    const from = canvas!, out = document.createElement('canvas'), dpr = devicePixelRatio || 1, top = 20 * dpr, css = getComputedStyle(from);
    (out.width = from.width), (out.height = from.height + top);
    const c = out.getContext('2d')!;
    c.fillStyle = css.getPropertyValue('--surface');
    c.fillRect(0, 0, out.width, out.height);
    c.drawImage(from, 0, top);
    c.font = `${11 * dpr}px system-ui, sans-serif`;
    let x = 8 * dpr;
    for (const l of lines()) {
      c.fillStyle = colors[l.k % colors.length];
      c.fillRect(x, 6 * dpr, 9 * dpr, 9 * dpr);
      c.fillStyle = css.getPropertyValue('--fg');
      c.fillText(nameOf(l), x + 13 * dpr, 14 * dpr);
      x += c.measureText(nameOf(l)).width + 26 * dpr;
    }
    const png = await new Promise<Blob | null>((done) => out.toBlob(done));
    if (png) download(`scope-${index + 1}.png`, png, 'image/png');
  }
  const saveData = () => download(`scope-${index + 1}.csv`, scopeCsv(lines().map((l) => ({ name: `${nameOf(l)} [${l.unit}]`, r: l.r }))), 'text/csv');

  /** The spectrum: dB against 1 V (1 A) over frequency, up to twelve times the basic wave or what the recording can tell. */
  function drawSpectrum(ctx: CanvasRenderingContext2D, list: Line[], cw: number, ch: number, color: (name: string) => string) {
    const [L, T, pw, ph] = [50, 6, cw - 60, ch - 24];
    if (pw < 10 || ph < 10) return;
    spectra = new Map(list.map((l) => [l.r, spectrum(l.r)]));
    let top = -60, fmax = 0;
    for (const s of spectra.values()) if (s) {
      let best = 1;
      for (let k = 1; k < s.amp.length; k++) if (s.amp[k] > s.amp[best]) best = k;
      top = Math.max(top, 20 * Math.log10(Math.max(1e-9, s.amp[best], s.amp[0])));
      fmax = Math.max(fmax, Math.min(s.amp.length, Math.max(60, best * 12)) * s.df);
    }
    const hi = Math.ceil((top + 3) / 20) * 20, lo = hi - 100;
    fmax ||= BUCKETS / 2 / pane.span;
    axis = { L, pw, from: 0, to: fmax, k: uiScale() };
    const X = (f: number) => L + (f / fmax) * pw, Y = (db: number) => T + ((hi - db) / (hi - lo)) * ph;
    ctx.lineWidth = 1;
    ctx.strokeStyle = color('--line');
    ctx.fillStyle = color('--muted');
    ctx.strokeRect(L + 0.5, T + 0.5, pw - 1, ph - 1);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const line = (x0: number, y0: number, x1: number, y1: number) => (ctx.beginPath(), ctx.moveTo(x0, y0), ctx.lineTo(x1, y1), ctx.stroke());
    for (let db = lo; db <= hi; db += ph < 90 ? 40 : 20) {
      const y = Math.round(Y(db)) + 0.5;
      line(L, y, L + pw, y);
      ctx.fillText(`${db} dB`, L - 4, Math.min(T + ph - 4, Math.max(T + 4, y)));
    }
    const step = niceStep(fmax / Math.max(2, Math.floor(pw / 90)));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let f = 0; f <= fmax * 1.0001; f += step) {
      const x = Math.round(X(f)) + 0.5;
      line(x, T, x, T + ph);
      ctx.fillText(si(f, 'Hz'), Math.min(L + pw - 16, Math.max(L + 16, x)), T + ph + 3);
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(L, T, pw, ph);
    ctx.clip();
    for (const l of list) {
      const s = spectra.get(l.r);
      if (!s) continue;
      ctx.strokeStyle = colors[l.k % colors.length];
      ctx.lineWidth = 1.6;
      ctx.setLineDash(l.unit === 'A' && pane.v ? [5, 3] : []);
      ctx.beginPath();
      for (let k = 0; k < s.amp.length && k * s.df <= fmax * 1.01; k++) {
        const y = Y(20 * Math.log10(Math.max(1e-9, s.amp[k])));
        if (k) ctx.lineTo(X(k * s.df), y); else ctx.moveTo(X(0), y);
      }
      ctx.stroke();
    }
    ctx.restore();
    drawCursors(ctx, T, ph, color);
  }
  function drawCursors(ctx: CanvasRenderingContext2D, T: number, ph: number, color: (name: string) => string) {
    ctx.strokeStyle = color('--accent');
    ctx.lineWidth = 1;
    for (const [x, pinned] of [...pins.map((x) => [x, true] as const), ...(mouse !== null && pins.length < 2 ? [[mouse, false] as const] : [])]) {
      ctx.setLineDash(pinned ? [] : [3, 3]);
      const at = Math.round(axis.L + x * axis.pw) + 0.5;
      ctx.beginPath();
      ctx.moveTo(at, T);
      ctx.lineTo(at, T + ph);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  function draw() {
    const ctx = canvas?.getContext('2d');
    if (!ctx || !canvas || w < 10 || h < 10) return;
    const dpr = devicePixelRatio || 1;
    const k = uiScale(); // drawn in 1/k of the size, then enlarged: the lettering grows with the interface
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr * k, 0, 0, dpr * k, 0, 0);
    const [cw, ch] = [w / k, h / k];
    const css = getComputedStyle(canvas);
    const color = (name: string) => css.getPropertyValue(name).trim();
    ctx.clearRect(0, 0, cw, ch);
    ctx.font = '10px system-ui, sans-serif';

    const list = lines();
    if (pane.fft) return drawSpectrum(ctx, list, cw, ch, color);
    const units = (['V', 'A'] as const).filter((u) => (u === 'V' ? pane.v : pane.i && list.some((l) => l.unit === 'A')));
    const scales = Object.fromEntries(units.map((u) => [u, scaleOf(list, u)]));
    const [L, R, T, B] = [50, units.length > 1 ? 50 : 10, 6, 18];
    const [pw, ph] = [cw - L - R, ch - T - B];
    if (pw < 10 || ph < 10) return;
    const end = Math.max(pane.span, ...list.map((l) => l.r.end));
    const start = end - pane.span;
    axis = { L, pw, from: start, to: end, k };
    const X = (tt: number) => L + ((tt - start) / pane.span) * pw;
    const Y = (u: 'V' | 'A', v: number) => {
      const s = scales[u];
      return T + ph - ((v - s.lo) / (s.hi - s.lo)) * ph;
    };

    // Grid: value lines of the first axis (zero darker), time lines on round times; labels outside.
    ctx.lineWidth = 1;
    ctx.strokeStyle = color('--line');
    ctx.strokeRect(L + 0.5, T + 0.5, pw - 1, ph - 1);
    ctx.fillStyle = color('--muted');
    units.forEach((u, side) => {
      const s = scales[u];
      ctx.textAlign = side ? 'left' : 'right';
      ctx.textBaseline = 'middle';
      for (let v = s.lo; v <= s.hi + s.step * 1e-6; v += s.step) {
        const y = Math.round(Y(u, v)) + 0.5;
        if (!side) {
          ctx.strokeStyle = Math.abs(v) < s.step * 1e-6 ? color('--faint') : color('--line');
          ctx.beginPath();
          ctx.moveTo(L, y);
          ctx.lineTo(L + pw, y);
          ctx.stroke();
        }
        ctx.fillText(si(Math.abs(v) < s.step * 1e-6 ? 0 : v, u), side ? L + pw + 4 : L - 4, Math.min(T + ph - 4, Math.max(T + 4, y)));
      }
    });
    const tstep = niceStep(pane.span / Math.max(2, Math.floor(pw / 90)));
    // With as many digits as it takes to tell the lines apart.
    const [part, unit] = end >= 1 ? [1, 's'] : end >= 1e-3 ? [1e-3, 'ms'] : [1e-6, 'µs'], digits = Math.max(0, Math.ceil(-Math.log10(tstep / part) - 1e-9));
    const timeLabel = (x: number) => `${(Math.abs(x) < tstep * 1e-6 ? 0 : x / part).toFixed(digits)} ${unit}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.strokeStyle = color('--line');
    for (let tt = Math.ceil(start / tstep - 1e-9) * tstep; tt <= end + tstep * 1e-6; tt += tstep) {
      const x = Math.round(X(tt)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, T);
      ctx.lineTo(x, T + ph);
      ctx.stroke();
      ctx.fillText(timeLabel(tt), Math.min(L + pw - 16, Math.max(L + 16, x)), T + ph + 3);
    }

    // Traces: each column from its lowest to its highest value (a fast signal draws a band).
    ctx.save();
    ctx.beginPath();
    ctx.rect(L, T, pw, ph);
    ctx.clip();
    ctx.lineJoin = 'round';
    for (const l of list) {
      if (!scales[l.unit]) continue;
      ctx.strokeStyle = colors[l.k % colors.length];
      ctx.lineWidth = 1.6;
      ctx.setLineDash(l.unit === 'A' && pane.v ? [5, 3] : []);
      ctx.beginPath();
      let pen = false, y = 0;
      l.r.each((tt, a, b) => {
        if (!Number.isFinite(a) || !Number.isFinite(b)) return void (pen = false);
        const x = X(tt);
        // The nearer end first, so that a falling line gets no teeth.
        let [ya, yb] = [Y(l.unit, a), Y(l.unit, b)];
        if (pen && Math.abs(y - yb) < Math.abs(y - ya)) [ya, yb] = [yb, ya];
        y = yb;
        if (pen) ctx.lineTo(x, ya);
        else ctx.moveTo(x, ya);
        if (yb !== ya) ctx.lineTo(x, yb);
        pen = true;
      });
      ctx.stroke();
    }
    ctx.restore();
    drawCursors(ctx, T, ph, color);
  }
  $effect(() => {
    void [t, w, h, dark, colors, pane.span, pane.v, pane.i, pane.scale, pane.fft, traces, mouse, pins];
    untrack(draw);
  });

  function change(f: () => void) {
    snapshot();
    f();
  }
  /** Auto scale off: the scales stay where they are now. */
  function setAuto(on: boolean) {
    change(() => {
      if (on) delete pane.scale;
      else {
        const list = lines();
        const v = scaleOf(list, 'V');
        const i = scaleOf(list, 'A');
        pane.scale = { v: [v.lo, v.hi], i: [i.lo, i.hi] };
      }
    });
  }
  /** One axis: automatic, or fixed up to a chosen value (from 0, or from −that value for a trace that goes below 0). */
  function setScale(unit: 'V' | 'A', value: string) {
    if (value === 'custom') return;
    change(() => {
      const ax = unit === 'V' ? 'v' : 'i';
      const s = { ...pane.scale };
      if (value === 'auto') delete s[ax];
      else s[ax] = scaleUpTo(+value, span(lines(), unit)[0]);
      if (s.v || s.i) pane.scale = s;
      else delete pane.scale;
    });
  }
  const clear = () => {
    for (const x of pane.traces) for (const key of Object.values(keysOf(x))) if (key) rec(key, pane.span)?.clear();
    draw();
  };
</script>

<svelte:window onpointerdown={(e) => menu && !(e.target as Element).closest?.('.menu, .more') && (menu = false)} />

<section class="pane" aria-label={tr`Scope ${index + 1}`}>
  <header>
    <span class="name">{tr`Scope ${index + 1}`}</span>
    <div class="legend">
      {#each readouts as r, k (r.target)}
        <span class="trace" title={r.title} style:--c={colors[k % colors.length]}>
          <i class="swatch"></i>{r.label}
          {#if r.v}<i class="line" title={tr('Voltage')}></i><b data-unit="V">{r.v.now}</b><small>{r.v.range}</small>{/if}
          {#if r.i}<i class="line dash" title={tr('Current')}></i><b data-unit="A">{r.i.now}</b><small>{r.i.range}</small>{/if}
        </span>
      {/each}
      {#if !traces.length}<span class="gone">{tr('What this scope showed was removed (Undo brings it back)')}</span>{/if}
    </div>
    <span class="span" title={tr('Time span')}>{si(pane.span, 's')}</span>
    <button class="auto" title={tr('Sets the time span to about three periods and the scales to fit')} onclick={auto}>{tr('Auto')}</button>
    <button class="more" aria-label={tr`Scope ${index + 1} menu`} aria-expanded={menu} onclick={() => (menu = !menu)}>⋯</button>
  </header>
  {#if measured.length}
    <div class="measures" aria-label={tr('Measured values')}>
      {#each measured as { l, m, shift }}
        <span style:--c={colors[l.k % colors.length]}><i class="line" class:dash={l.unit === 'A' && pane.v}></i>{nameOf(l)}
          <span title={tr('Mean value')}>⌀ <b>{si(m.mean, l.unit)}</b></span>
          <span title={tr('Effective value (RMS)')}>RMS <b>{si(m.rms, l.unit)}</b></span>
          <span title={tr('From the lowest to the highest value')}>p-p <b>{si(m.hi - m.lo, l.unit)}</b></span>
          {#if m.f}<span title={tr('Frequency')}>f <b>{si(m.f, 'Hz')}</b></span><span title={tr('Part of the period above the middle')}>{tr('duty')} <b>{Math.round(m.duty! * 100)}%</b></span>{/if}
          {#if m.thd !== undefined}<span title={tr('Harmonics 2 to 10 against the basic wave')}>THD <b>{(m.thd * 100).toFixed(1)}%</b></span>{/if}
          {#if shift !== undefined}<span title={tr('Phase against the first line (minus: later)')}>φ <b>{shift.toFixed(0)}°</b></span>{/if}
        </span>
      {/each}
    </div>
  {/if}
  <!-- The cursors only repeat what the legend, the measured values and the saved table say. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="plot" bind:clientWidth={w} bind:clientHeight={h}
    onpointermove={(e) => (mouse = e.pointerType === 'mouse' ? placeOf(e) : null)} onpointerleave={() => (mouse = null)} onclick={pin}>
    <canvas bind:this={canvas} style:width="{w}px" style:height="{h}px"></canvas>
    {#if reads.length}
      <div class="reads" class:left={(mouse ?? pins[pins.length - 1]) > 0.5} role="status">
        {#each reads as r, k}
          <div><b>{pins.length || k ? 'AB'[k] + ' ' : ''}{formatSI(r.at, axisUnit)}</b>{#each r.values as x}<span style:--c={colors[x.l.k % colors.length]}><i class="line" class:dash={x.l.unit === 'A' && pane.v}></i>{x.text}</span>{/each}</div>
        {/each}
        {#if reads.length > 1}
          <div><b>Δ {formatSI(Math.abs(reads[1].at - reads[0].at), axisUnit)}{#if !pane.fft && reads[1].at !== reads[0].at}{' '}({si(1 / Math.abs(reads[1].at - reads[0].at), 'Hz')}){/if}</b>{#each reads[1].values as x, j}<span style:--c={colors[x.l.k % colors.length]}><i class="line" class:dash={x.l.unit === 'A' && pane.v}></i>{Number.isNaN(x.v - reads[0].values[j]?.v) ? '–' : pane.fft ? `${(x.v - reads[0].values[j].v).toFixed(1)} dB` : si(x.v - reads[0].values[j].v, x.l.unit)}</span>{/each}</div>
        {/if}
      </div>
    {/if}
  </div>
  {#if menu}
    <div class="menu" role="menu" aria-label={tr`Scope ${index + 1} menu`}>
      <label>
        {tr('Time span')}
        <select value={pane.span} onchange={(e) => change(() => (pane.span = SPANS[e.currentTarget.selectedIndex]))}>
          {#each SPANS as s}<option value={s}>{si(s, 's')}</option>{/each}
        </select>
      </label>
      <label title={tr('Each trace as a digital channel: HIGH, LOW, undefined (X) or floating (Z), with the thresholds of the logic chips on its net')}>
        <input type="checkbox" onchange={() => ((menu = false), change(() => Object.assign(pane, { logic: true, v: true, i: false })))} /> {tr('Logic channels')}
      </label>
      <label><input type="checkbox" checked={pane.v} disabled={pane.v && !pane.i} onchange={(e) => change(() => (pane.v = e.currentTarget.checked))} /> {tr('Voltage')}</label>
      <label><input type="checkbox" checked={pane.i} disabled={pane.i && !pane.v} onchange={(e) => change(() => (pane.i = e.currentTarget.checked))} /> {tr('Current')} <small>{tr('(dashed)')}</small></label>
      <label><input type="checkbox" checked={!!pane.m} onchange={(e) => change(() => (e.currentTarget.checked ? (pane.m = true) : delete pane.m))} /> {tr('Measured values')}</label>
      <label title={tr('What frequencies the signal is made of')}><input type="checkbox" checked={!!pane.fft} onchange={(e) => (change(() => (e.currentTarget.checked ? (pane.fft = true) : delete pane.fft)), (pins = []))} /> {tr('Spectrum (FFT)')}</label>
      <label><input type="checkbox" checked={!pane.scale} onchange={(e) => setAuto(e.currentTarget.checked)} /> {tr('Automatic scale')}</label>
      {#each (['V', 'A'] as const).filter((u) => (u === 'V' ? pane.v : pane.i)) as u}
        {@const fixed = pane.scale?.[u === 'V' ? 'v' : 'i']}
        {@const preset = presetOf(fixed, u)}
        <label title={tr('The largest value shown (from 0, or from minus that value when the trace goes below 0)')}>
          {u === 'V' ? tr('Voltage up to') : tr('Current up to')}
          <select value={!fixed ? 'auto' : preset === undefined ? 'custom' : String(preset)} onchange={(e) => setScale(u, e.currentTarget.value)}>
            <option value="auto">{tr('Automatic')}</option>
            {#if fixed && preset === undefined}<option value="custom">{si(fixed[0], u)} … {si(fixed[1], u)}</option>{/if}
            {#each SCALES[u] as m}<option value={String(m)}>{fixed && fixed[0] < 0 ? '±' : ''}{si(m, u)}</option>{/each}
          </select>
        </label>
      {/each}
      {#if pane.traces.length > 1}
        <div class="traces">
          {#each pane.traces as x, k (x)}
            <span><i style:background={colors[k % colors.length]}></i>{labelOf(circuit, x)}
              <button aria-label={tr`Remove ${labelOf(circuit, x)} from this scope`} title={tr('Remove from this scope')} onclick={() => change(() => pane.traces.splice(k, 1))}>×</button></span>
          {/each}
        </div>
      {/if}
      {#if (circuit.scopes ?? []).filter((p) => !p.logic).length > 1}
        <label>
          {tr('Combine with')}
          <select value="" onchange={(e) => ((menu = false), combine(+e.currentTarget.value))}>
            <option value="" disabled>{tr('scope…')}</option>
            {#each Array.from({ length: count }, (_, k) => k).filter((k) => k !== index && !circuit.scopes?.[k]?.logic) as k}<option value={k}>{tr`Scope ${k + 1}`}</option>{/each}
          </select>
        </label>
      {/if}
      <small class="hint">{tr('Click the plot to leave a cursor there, twice for the difference, a third time to take them off.')}</small>
      <div class="row">
        <button onclick={() => ((menu = false), savePicture())}>{tr('Save picture')}</button>
        <button onclick={() => ((menu = false), saveData())}>{tr('Save data (CSV)')}</button>
      </div>
      <div class="row">
        <button onclick={() => ((menu = false), clear())}>{tr('Clear')}</button>
        <button onclick={() => ((menu = false), remove())}>{tr('Remove scope')}</button>
      </div>
    </div>
  {/if}
</section>

<style>
  .pane { position: relative; flex: 1; min-width: 0; container-type: inline-size; display: flex; flex-direction: column; background: var(--surface); }
  header { display: flex; align-items: flex-start; gap: 0.6rem; padding: 0.2rem 0.3rem 0.1rem 0.6rem; font-size: 0.75rem; color: var(--muted); line-height: 1.5; }
  .name { font-weight: 600; color: var(--fg); white-space: nowrap; }
  .legend { flex: 1; min-width: 0; overflow: hidden; display: flex; flex-wrap: wrap; gap: 0 0.9rem; }
  .trace { display: inline-flex; align-items: center; gap: 0.3rem; white-space: nowrap; }
  .swatch, .traces i { display: inline-block; width: 0.6rem; height: 0.6rem; border-radius: 2px; background: var(--c); }
  .line { display: inline-block; width: 0.9rem; margin-left: 0.25rem; border-top: 2px solid var(--c); }
  .dash { border-top-style: dashed; }
  .trace b { font-weight: 600; color: var(--fg); font-variant-numeric: tabular-nums; }
  .trace small { color: var(--faint); font-variant-numeric: tabular-nums; }
  /* A narrow pane leaves out the ranges (the plot shows them). */
  @container (max-width: 34rem) { .trace small { display: none; } }
  .gone { color: var(--faint); font-style: italic; }
  .span { color: var(--faint); white-space: nowrap; }
  .auto { padding: 0 0.45rem; font-size: 0.72rem; line-height: 1.5; }
  .measures { display: flex; flex-wrap: wrap; gap: 0 1.1rem; max-height: 3.4rem; overflow-y: auto; padding: 0 0.6rem 0.1rem; font-size: 0.72rem; color: var(--muted); }
  .measures > span { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 0 0.45rem; }
  .measures .line, .reads .line { margin-left: 0; }
  .measures b { font-weight: 600; color: var(--fg); font-variant-numeric: tabular-nums; }
  .reads { position: absolute; top: 0.6rem; right: 1rem; display: grid; gap: 0.1rem; padding: 0.2rem 0.45rem; font-size: 0.72rem; font-variant-numeric: tabular-nums; background: var(--surface); border: 1px solid var(--line); border-radius: 5px; opacity: 0.95; pointer-events: none; }
  .reads.left { right: auto; left: 3.8rem; }
  .reads div { display: flex; flex-wrap: wrap; gap: 0 0.7rem; }
  .reads span { display: inline-flex; align-items: center; gap: 0.25rem; }
  .more { padding: 0 0.45rem; border: none; background: none; font-size: 1rem; line-height: 1.2; }
  .more:hover, .more[aria-expanded='true'] { background: var(--hover); }
  .plot { position: relative; flex: 1; min-height: 0; overflow: hidden; }
  canvas { position: absolute; inset: 0; display: block; }
  .menu { position: absolute; z-index: 5; bottom: calc(100% + 0.15rem); right: 0.3rem; display: grid; gap: 0.4rem; min-width: 12rem; padding: 0.5rem 0.6rem; font-size: 0.8rem; background: var(--surface); border: 1px solid var(--control-line); border-radius: 8px; box-shadow: 0 6px 20px var(--shadow); }
  .menu label { display: flex; align-items: center; gap: 0.4rem; }
  .menu select { padding: 0.1rem 0.3rem; font-size: 0.8rem; margin-left: auto; }
  .menu small { color: var(--faint); }
  .traces { display: grid; gap: 0.2rem; padding: 0.3rem 0; border-block: 1px solid var(--line); }
  .traces span { display: flex; align-items: center; gap: 0.35rem; }
  .traces button { margin-left: auto; padding: 0 0.4rem; font-size: 0.8rem; }
  .hint { max-width: 14rem; line-height: 1.35; }
  .row { display: flex; gap: 0.4rem; }
  .row button { flex: 1; padding: 0.2rem 0.4rem; font-size: 0.8rem; }
</style>
