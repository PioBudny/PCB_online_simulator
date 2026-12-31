import { tr } from '../i18n';
import type { Control, Controls, PartDef, Params, Trigger, View } from './types';
import { case3d, panel2d, panel3d, stepLinear, stepList, terminalPin, type El, type P } from './bench';
import { si } from './format';

// Two-channel digital oscilloscope: large screen on the left with softkeys below it, the run/trigger keys and the
// vertical, horizontal and trigger knobs on the right, the BNC inputs and a ground terminal at the bottom right.
// The case is 20 wide: a large screen (1.2 × the first design's) and the controls 2 to the right of where they were.
const [W, H, D] = [20, 9, 8];
/** How far right the controls moved when the screen grew. */
const R = 2;
const CH1: P = [11.3 + R, -1.3];
const CH2: P = [12.9 + R, -1.3];
const GND: P = [14.9 + R, -1.3];
const COLORS = ['#ffd21f', '#3cd6ff'];
/** Screen (panel units): top left corner, size; the grid of 10 × 8 divisions of DIV inside it. The screen is drawn
 *  at the size of the first design (SW0 × SH0) and scaled up by K. */
const K = 1.2;
const [SW0, SH0] = [9.6, 6.2];
const [SX, SY, SW, SH] = [0.55, -8.62, SW0 * K, SH0 * K];
const DIV = 0.6;
const TDIV = [1e-5, 2e-5, 5e-5, 1e-4, 2e-4, 5e-4, 1e-3, 2e-3, 5e-3, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2];
const VDIV = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10];
const sweep = (list: number[], v: number) => Math.PI * (1.25 - (1.5 * Math.max(0, list.indexOf(v))) / (list.length - 1));
const COUPLING: [string, string][] = [['dc', 'DC'], ['ac', 'AC'], ['off', 'Off']];
const MODE: Record<string, string> = { auto: 'AUTO', normal: 'NORM', single: 'SNGL' };
type Box = [number, number, number, number];
/** Front panel places: vertical sections of CH1 and CH2, the horizontal section, trigger and run keys. */
const VX = [11.3 + R, 12.9 + R];
const HX = 14.9 + R;
const chKey = (c: number): Box => [VX[c] - 0.5, -5.85, VX[c] + 0.5, -5.35];
const topKey = (k: number): Box => [10.8 + R + k * 0.93, -8.5, 11.65 + R + k * 0.93, -8.05];
const RUN: Box = [14.75 + R, -8.5, 16.1 + R, -8.05];
const SINGLE: Box = [16.2 + R, -8.5, 17.55 + R, -8.05];
const MODE_KEY: Box = [16.3 + R, -5.85, 17.4 + R, -5.35];
const FORCE: Box = [16.3 + R, -5.1, 17.4 + R, -4.6];
const LEVEL: [number, number, number] = [16.85 + R, -6.65, 0.45];
const posKnob = (x: number): [number, number, number] => [x, -6.65, 0.38];
const scaleKnob = (x: number): [number, number, number] => [x, -4.3, 0.55];

/** Runs of visible trace points on a grid of w × h at (x, y), `vdiv` volts and `div` units per division; `pos` lifts
 *  the trace by that many divisions (0 V is then the middle line). */
export function traceRuns(data: number[], vdiv: number, pos: number, x: number, y: number, w: number, h: number, div: number): P[][] {
  const runs: P[][] = [];
  let run: P[] = [];
  data.forEach((v, k) => {
    if (!Number.isFinite(v)) {
      if (run.length > 1) runs.push(run);
      run = [];
      return;
    }
    const yy = y + h / 2 - (v / vdiv + pos) * div;
    run.push([Math.round((x + (k / (data.length - 1)) * w) * 1000) / 1000, Math.round(Math.min(y + h, Math.max(y, yy)) * 1000) / 1000]);
  });
  if (run.length > 1) runs.push(run);
  return runs;
}

/** Automatic measurements of one channel over the screen time `window`: peak-to-peak, average and frequency
 *  (from two or more rising, or else falling, crossings of the middle level; NaN without them, and for a signal too fast
 *  for this time per division, `dense`). */
export function measure(data: number[], window: number) {
  const xs = data.filter(Number.isFinite);
  if (!xs.length) return null;
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  const mid = (lo + hi) / 2;
  const hyst = (hi - lo) * 0.1;
  // Sample numbers where the signal rises through the middle and where it falls through it.
  const edges: number[][] = [[], []];
  let side = 0;
  data.forEach((v, k) => {
    const now = v > mid + hyst ? 1 : v < mid - hyst ? -1 : side;
    if (side && now !== side) edges[now > 0 ? 0 : 1].push(k);
    side = now;
  });
  const e = edges.find((list) => list.length > 1);
  const period = hi - lo > 1e-3 && e ? (e[e.length - 1] - e[0]) / (e.length - 1) : NaN, dense = period < 4;
  const freq = dense ? NaN : data.length / (period * window);
  return { dense, vpp: hi - lo, avg: xs.reduce((s, x) => s + x, 0) / xs.length, freq };
}

const on = (p: Params, c: number) => p[`cpl${c + 1}`] !== 'off';
const vdiv = (p: Params, c: number) => +p[`vdiv${c + 1}`];
const pos = (p: Params, c: number) => +p[`pos${c + 1}`];

/** The screen at (ox, oy), K times the size it is laid out in (`screenAt`). */
function screen(p: Params, v: View, ox: number, oy: number): El[] {
  const at = ([x, y]: P): P => [ox + x * K, oy + y * K];
  return screenAt(p, v, 0, 0).map((e): El => {
    if ('rect' in e) return { ...e, rect: [...at([e.rect[0], e.rect[1]]), ...at([e.rect[2], e.rect[3]])], r: e.r && e.r * K };
    if ('text' in e) return { ...e, at: at(e.at), size: e.size * K };
    if ('line' in e) return { ...e, line: e.line.map(at), w: e.w * K };
    return e;
  });
}

/** The screen: status bar, grid with the traces and markers, measurements on the right, channel settings below. */
function screenAt(p: Params, v: View, ox: number, oy: number): El[] {
  const t = (text: string, x: number, y: number, fill: string, size = 0.28, anchor: 'start' | 'middle' | 'end' = 'start'): El => ({ text, at: [ox + x, oy + y], size, fill, anchor, mono: true });
  const [gx, gy, gw, gh] = [ox + 0.15, oy + 0.6, 10 * DIV, 8 * DIV];
  const status = v.status ?? (+p.run ? 'wait' : 'stop');
  const window = 10 * +p.tdiv;
  const src = +p.trigSource;
  const lvlY = gy + gh / 2 - (+p.trigLevel / vdiv(p, src) + pos(p, src)) * DIV;
  const grid: El[] = [
    ...Array.from({ length: 11 }, (_, k): El => ({ line: [[gx + k * DIV, gy], [gx + k * DIV, gy + gh]], stroke: k === 5 ? '#5d646c' : '#30353b', w: 0.025 })),
    ...Array.from({ length: 9 }, (_, k): El => ({ line: [[gx, gy + k * DIV], [gx + gw, gy + k * DIV]], stroke: k === 4 ? '#5d646c' : '#30353b', w: 0.025 })),
  ];
  const chans = [0, 1].filter((c) => on(p, c));
  return [
    { rect: [ox, oy, ox + SW0, oy + SH0], fill: '#020304' },
    // Status bar: run state, time base, trigger.
    { rect: [ox + 0.15, oy + 0.1, ox + 1.35, oy + 0.48], fill: status === 'stop' ? '#d33' : status === 'wait' ? '#e08a00' : '#2bb34a', r: 0.06 },
    t(status.toUpperCase(), 0.75, 0.39, '#fff', 0.26, 'middle'),
    t(`H ${si(+p.tdiv, 's')}`, 1.55, 0.39, '#e6e6e6'),
    t(`T ${MODE[String(p.trigMode)]} CH${src + 1} ${p.trigEdge === 'falling' ? '↘' : '↗'} ${si(+p.trigLevel, 'V')}`, SW0 - 0.15, 0.39, COLORS[src], 0.28, 'end'),
    ...grid,
    ...chans.flatMap((c) => traceRuns(v.trace?.[c] ?? [], vdiv(p, c), pos(p, c), gx, gy, gw, gh, DIV).map((run): El => ({ line: run, stroke: COLORS[c], w: 0.05, glow: true }))),
    // Ground markers of the channels on the left, trigger level on the right.
    ...chans.map((c): El => {
      const y = Math.min(gy + gh, Math.max(gy, gy + gh / 2 - pos(p, c) * DIV));
      return { line: [[gx - 0.13, y - 0.1], [gx, y], [gx - 0.13, y + 0.1]], stroke: COLORS[c], w: 0.06 };
    }),
    { line: [[gx + gw + 0.13, Math.min(gy + gh, Math.max(gy, lvlY)) - 0.1], [gx + gw, Math.min(gy + gh, Math.max(gy, lvlY))], [gx + gw + 0.13, Math.min(gy + gh, Math.max(gy, lvlY)) + 0.1]], stroke: COLORS[src], w: 0.06 },
    // Measurements of each channel.
    ...chans.flatMap((c, k) => {
      const m = measure(v.trace?.[c] ?? [], window);
      const y = 1.0 + k * 2.3;
      const f = m && Number.isFinite(m.freq) ? si(m.freq, 'Hz') : '––';
      return [
        t(`CH${c + 1}`, 7.0, y, COLORS[c], 0.32),
        t(`Vpp  ${m ? si(m.vpp, 'V') : '––'}`, 7.0, y + 0.5, '#e6e6e6'),
        t(`Avg  ${m ? si(m.avg, 'V') : '––'}`, 7.0, y + 0.95, '#e6e6e6'),
        t(`Freq ${f}`, 7.0, y + 1.4, '#e6e6e6'),
      ];
    }),
    // Channel settings.
    ...[0, 1].flatMap((c): El[] => [
      { rect: [ox + 0.15 + c * 3.1, oy + SH0 - 0.55, ox + 3.05 + c * 3.1, oy + SH0 - 0.12], fill: on(p, c) ? COLORS[c] : '#30353b', r: 0.06 },
      t(on(p, c) ? `CH${c + 1} ${si(vdiv(p, c), 'V')} ${String(p[`cpl${c + 1}`]).toUpperCase()}` : `CH${c + 1} off`, 0.25 + c * 3.1, SH0 - 0.22, '#111', 0.27),
    ]),
  ];
}

function front(p: Params, v: View): El[] {
  const label = (text: string, x: number, y: number, size = 0.26): El => ({ text, at: [x, y], size, fill: '#c8ccd0', anchor: 'middle' });
  const run = !!+p.run;
  const lvl = Math.max(-1, Math.min(1, +p.trigLevel / 10));
  const knobs = (x: number, top: number, scale: number, label2: string): El[] => [
    label('POSITION', x, -7.3, 0.22),
    { knob: [x, -6.65], r: 0.38, a: Math.PI / 2 - top },
    { knob: [x, -4.3], r: 0.55, a: scale },
    label(label2, x, -3.45, 0.22),
  ];
  return [
    { rect: [0.15, -H + 0.15, W - 0.15, -0.15], fill: '#2c2f34', r: 0.3 },
    { rect: [SX - 0.15, SY - 0.15, SX + SW + 0.15, SY + SH + 0.15], fill: '#121418', r: 0.15 },
    ...screen(p, v, SX, SY),
    // Power key and name under the screen (no softkeys: the screen took their place).
    { key: [0.6, -0.95, 1.5, -0.45], fill: '#1b1d20', label: 'PWR', ink: '#9aa3ad' },
    { text: 'DIGITAL OSCILLOSCOPE  ·  2 CH', at: [1.9, -0.56], size: 0.28, fill: '#c8ccd0' },
    // Menu and run keys.
    ...['MEASURE', 'ACQUIRE', 'DISPLAY', 'AUTOSET'].map((t, k): El => ({ key: topKey(k), fill: '#4a4f57', label: t })),
    { key: RUN, fill: run ? '#2bb34a' : '#d33', label: 'RUN/STOP', ink: '#fff', lit: true },
    { key: SINGLE, fill: p.trigMode === 'single' ? '#e08a00' : '#4a4f57', label: 'SINGLE', lit: p.trigMode === 'single' },
    // Vertical, horizontal and trigger sections.
    label('VERTICAL', 12.1 + R, -7.7, 0.26),
    label('HORIZONTAL', 14.9 + R, -7.7, 0.26),
    label('TRIGGER', 16.85 + R, -7.7, 0.26),
    { line: [[13.9 + R, -7.9], [13.9 + R, -2.9]], stroke: '#4a4f57', w: 0.03 },
    { line: [[15.9 + R, -7.9], [15.9 + R, -2.9]], stroke: '#4a4f57', w: 0.03 },
    ...[0, 1].flatMap((c): El[] => [
      ...knobs(VX[c], pos(p, c) * 0.35, sweep(VDIV, vdiv(p, c)), 'SCALE'),
      { key: chKey(c), fill: on(p, c) ? COLORS[c] : '#4a4f57', ink: on(p, c) ? '#111' : '#e6e6e6', label: `CH${c + 1}`, lit: on(p, c) },
    ]),
    ...knobs(HX, 0, sweep(TDIV, +p.tdiv), 'SCALE'),
    { key: [14.4 + R, -5.85, 15.4 + R, -5.35], fill: '#4a4f57', label: 'MENU' },
    label('LEVEL', 16.85 + R, -7.3, 0.22),
    { knob: [LEVEL[0], LEVEL[1]], r: LEVEL[2], a: Math.PI / 2 - lvl * 2.2 },
    { key: MODE_KEY, fill: '#4a4f57', label: MODE[String(p.trigMode)] },
    { key: FORCE, fill: '#4a4f57', label: 'FORCE' },
    // Inputs.
    label('CH1', CH1[0], -2.2, 0.28),
    label('CH2', CH2[0], -2.2, 0.28),
    label('GND', GND[0], -2.2, 0.28),
    { jack: CH1, bnc: true, color: COLORS[0] },
    { jack: CH2, bnc: true, color: COLORS[1] },
    { jack: GND, color: '#1a1a1a' },
  ];
}

/** AUTOSET: from what is on the screen now, a volts/division that fits each channel's swing into about six
 *  divisions with the trace centered (a steady voltage: in about three divisions, position 0), a time/division that
 *  shows about three periods of the first channel with a frequency, and an Auto trigger on the middle of the first
 *  channel's swing. Channels that are off stay off; with none on, both are switched on. */
export function autoset(p: Params, traces: number[][] = []): Params {
  const out: Params = { run: 1, trigMode: 'auto' };
  const chans = [0, 1].filter((c) => on(p, c));
  const use = chans.length ? chans : [0, 1];
  let src = -1;
  let freq = NaN, dense = false;
  for (const c of use) {
    if (!on(p, c)) out[`cpl${c + 1}`] = 'dc';
    const m = measure(traces[c] ?? [], 10 * +p.tdiv);
    if (!m) continue;
    const swing = m.vpp > 0.02 * Math.max(Math.abs(m.avg), 0.05);
    const d = VDIV.find((x) => (swing ? m.vpp / x <= 6 : Math.abs(m.avg) / x <= 3)) ?? VDIV[VDIV.length - 1];
    out[`vdiv${c + 1}`] = d;
    const mid = swing ? m.avg : 0;
    out[`pos${c + 1}`] = Math.max(-4, Math.min(4, Math.round((-mid / d) * 10) / 10)) || 0;
    if (swing && src < 0) {
      src = c;
      (freq = m.freq), (dense = m.dense);
      const xs = (traces[c] ?? []).filter(Number.isFinite);
      out.trigSource = c;
      out.trigLevel = Math.round(((Math.min(...xs) + Math.max(...xs)) / 2) * 1000) / 1000;
    }
  }
  if (Number.isFinite(freq) && freq > 0) out.tdiv = TDIV.find((t) => 10 * t >= 3 / freq) ?? TDIV[TDIV.length - 1];
  // Too fast to measure: a shorter time, for the next press to measure.
  else if (dense) out.tdiv = [...TDIV].reverse().find((t) => t <= +p.tdiv / 40) ?? TDIV[0];
  return out;
}

/** Front panel: channel keys and knobs, time base, trigger, run keys and AUTOSET. */
export const controls: Controls = {
  list: (p) => [
    ...[0, 1].flatMap((c): Control[] => [
      { id: `ch${c + 1}`, box: chKey(c), tip: tr`CH${c + 1} ${on(p, c) ? tr('on · click to switch it off') : tr('off · click to switch it on')}` },
      { id: `pos${c + 1}`, knob: posKnob(VX[c]), tip: tr`CH${c + 1} position ${pos(p, c).toFixed(1)} div · scroll to turn` },
      { id: `vdiv${c + 1}`, knob: scaleKnob(VX[c]), tip: tr`CH${c + 1} scale ${si(vdiv(p, c), 'V')}/div · scroll to turn` },
    ]),
    { id: 'tdiv', knob: scaleKnob(HX), tip: tr`Time scale ${si(+p.tdiv, 's')}/div · scroll to turn` },
    { id: 'level', knob: LEVEL, tip: tr`Trigger level ${si(+p.trigLevel, 'V')} · scroll to turn` },
    { id: 'mode', box: MODE_KEY, tip: tr`Trigger mode ${MODE[String(p.trigMode)]} · click for the next one (Auto, Normal, Single)` },
    { id: 'force', box: FORCE, tip: tr('Force a trigger: start a sweep now') },
    { id: 'run', box: RUN, tip: +p.run ? tr('Running · click to stop (freeze the screen)') : tr('Stopped · click to run') },
    { id: 'single', box: SINGLE, tip: tr('Single: one sweep at the next trigger, then stop') },
    { id: 'autoset', box: topKey(3), tip: tr('AUTOSET: scale, position and trigger set to fit the signals') },
  ],
  act(p, id, steps, v): Params | null {
    const c = +id.slice(-1) - 1;
    if (id === 'ch1' || id === 'ch2') return { [`cpl${c + 1}`]: on(p, c) ? 'off' : 'dc' };
    if (id === 'run') return { run: +p.run ? 0 : 1 };
    if (id === 'single') return { trigMode: 'single', run: 1, arm: (+p.arm + 1) % 1e6 };
    if (id === 'force') return { force: (+p.force + 1) % 1e6, run: 1 };
    if (id === 'mode') return { trigMode: p.trigMode === 'auto' ? 'normal' : p.trigMode === 'normal' ? 'single' : 'auto', arm: (+p.arm + 1) % 1e6 };
    if (id === 'autoset') return autoset(p, v.trace);
    if (!steps) return null;
    // Clockwise: finer scale (fewer volts or less time per division), trace or level up.
    if (id === 'pos1' || id === 'pos2') return { [id]: stepLinear(pos(p, c), steps, 0.1, -4, 4) };
    if (id === 'vdiv1' || id === 'vdiv2') return { [id]: stepList(VDIV, vdiv(p, c), -steps) };
    if (id === 'tdiv') return { tdiv: stepList(TDIV, +p.tdiv, -steps) };
    if (id === 'level') return { trigLevel: stepLinear(+p.trigLevel, steps, vdiv(p, +p.trigSource) / 10, -20, 20) };
    return null;
  },
  quiet: ['force'],
};

export default {
  type: 'scope',
  name: 'Oscilloscope',
  group: 'Instruments',
  symbol: "<rect x='0.5' y='-1.2' width='3' height='2.4' rx='0.25'/><path d='M0.8 0.1C1.2 -1 1.6 -1 2 0.1S2.8 1.1 3.2 0.1'/>",
  place: 'top',
  box: [0, -H, W, 0],
  pins: [
    { ...terminalPin('ch1', CH1, 'CH1 input (BNC)', 'orange', true), does: 'voltage shown as trace 1 (against ground)' },
    { ...terminalPin('ch2', CH2, 'CH2 input (BNC)', 'blue', true), does: 'voltage shown as trace 2 (against ground)' },
    { ...terminalPin('gnd', GND, 'ground', 'black'), does: 'to the circuit’s − (ground)' },
  ],
  params: {
    tdiv: { label: 'Time / division', options: TDIV.map((t) => [t, `${si(t, 's')}/div`]) },
    vdiv1: { label: 'CH1 volts / division', options: VDIV.map((d) => [d, `${si(d, 'V')}/div`]) },
    vdiv2: { label: 'CH2 volts / division', options: VDIV.map((d) => [d, `${si(d, 'V')}/div`]) },
    run: { label: 'Run / Stop', options: [[1, 'Run'], [0, 'Stop']] },
    trigMode: { label: 'Trigger mode', advanced: true, options: [['auto', 'Auto'], ['normal', 'Normal'], ['single', 'Single (Stop, then Run to re-arm)']] },
    trigSource: { label: 'Trigger source', advanced: true, options: [[0, 'CH1'], [1, 'CH2']] },
    trigEdge: { label: 'Trigger edge', advanced: true, options: [['rising', 'Rising ↗'], ['falling', 'Falling ↘']] },
    trigLevel: { label: 'Trigger level', advanced: true, range: [-20, 20, 0.1], unit: 'V' },
    ...Object.fromEntries([1, 2].flatMap((c) => [
      [`cpl${c}`, { label: `CH${c} input`, advanced: true, options: COUPLING }],
      [`pos${c}`, { label: `CH${c} position`, advanced: true, range: [-4, 4, 0.1], unit: 'div' }],
    ])),
    // Counters of the SINGLE (and trigger mode) and FORCE keys: a new value starts a sweep.
    arm: { label: 'Re-arm', hidden: true, range: [0, 1e6, 1] },
    force: { label: 'Force trigger', hidden: true, range: [0, 1e6, 1] },
  },
  defaults: { tdiv: 0.1, run: 1, trigMode: 'auto', trigSource: 0, trigEdge: 'rising', trigLevel: 1, cpl1: 'dc', vdiv1: 2, pos1: 0, cpl2: 'dc', vdiv2: 2, pos2: 0, arm: 0, force: 0 },
  // Measures only (ideal probes): records CH1 and CH2 against the ground terminal.
  sim: () => [],
  label: (p) => `${si(+p.tdiv, 's')}/div`,
  scope: {
    channels: [['ch1', 'gnd'], ['ch2', 'gnd']],
    window: (p) => 10 * +p.tdiv,
    trigger: (p): Trigger => ({
      source: +p.trigSource, edge: p.trigEdge === 'falling' ? 'falling' : 'rising', level: +p.trigLevel,
      mode: p.trigMode === 'normal' ? 'normal' : p.trigMode === 'single' ? 'single' : 'auto', run: !!+p.run,
      ac: [p.cpl1 === 'ac', p.cpl2 === 'ac'], arm: +p.arm || 0, force: +p.force || 0,
    }),
  },
  maxStep: (p) => +p.tdiv / 20,
  controls,
  art: {
    '2d': (p, v) => `<rect x="0" y="${-H}" width="${W}" height="${H}" rx="0.4" fill="#d4d6d9" stroke="#8d9196" stroke-width="0.06"/>${panel2d(front(p, v))}`,
    '3d': (p, v) => [...case3d(W, H, D, '#c9ccd0'), ...panel3d(front(p, v))],
  },
  // The scope's window: the screen, large.
  panel: (p, v) => `<g transform="scale(${100 / SW})">${panel2d(screen(p, v, 0, 0))}</g>`,
} satisfies PartDef;
