import { tr } from '../i18n';
import type { Box, Control, Controls, PartDef, Params, View } from './types';
import type { Stat } from '../simulate';
import { case3d, flows, jackAt, panel2d, panel3d, terminalPin, type El, type P } from './bench';

// Bench multimeter: display, function keys below it, range keys and the input terminals HI (red) and LO (black).
const [W, H, D] = [10, 5, 9];
const HI: P = [7.1, -2.1];
const LO: P = [8.8, -2.1];
/** Function keys: mode id (parameter `mode`) and the label on the key. */
const KEYS: [string, string][] = [['V', 'DC V'], ['VAC', 'AC V'], ['A', 'DC I'], ['AAC', 'AC I'], ['R', 'Ω'], ['CONT', 'CONT']];
const KEY_BOX = (k: number): Box => [0.5 + k * 0.92, -1.4, 1.32 + k * 0.92, -0.8];
const TOP_BOX = (k: number): Box => [6.4 + k * 1.05, -4.1, 7.3 + k * 1.05, -3.6];
const MODE_NAMES: Record<string, string> = { V: 'DC voltage', VAC: 'AC voltage (RMS)', A: 'DC current', AAC: 'AC current (RMS)', R: 'resistance', CONT: 'continuity' };
/** Ohms and continuity: a 1 V test source behind 10 kΩ drives the probes; the resistance follows from the voltage. */
const TEST_V = 1;
const TEST_R = 1e4;
/** Continuity beeps below this resistance. */
export const BEEP_OHMS = 50;
/** Ranges of each kind of measurement (in V, A, Ω) and the unit each is shown in. */
const RANGES: Record<'V' | 'A' | 'R', [number, string, number][]> = {
  V: [[0.2, 'mV', 1e3], [2, 'V', 1], [20, 'V', 1], [200, 'V', 1], [1000, 'V', 1]],
  A: [[0.002, 'mA', 1e3], [0.02, 'mA', 1e3], [0.2, 'mA', 1e3], [2, 'A', 1], [10, 'A', 1]],
  R: [[200, 'Ω', 1], [2e3, 'kΩ', 1e-3], [2e4, 'kΩ', 1e-3], [2e5, 'kΩ', 1e-3], [2e6, 'MΩ', 1e-6], [2e7, 'MΩ', 1e-6]],
};
const kindOf = (mode: string): 'V' | 'A' | 'R' => (mode === 'A' || mode === 'AAC' ? 'A' : mode === 'R' || mode === 'CONT' ? 'R' : 'V');
const isAC = (mode: string) => mode === 'VAC' || mode === 'AAC';

/** RMS of the alternating part of a value over the last readout window (0 without statistics). */
const acRms = (s?: Stat) => (s?.rms === undefined ? 0 : Math.sqrt(Math.max(0, s.rms ** 2 - s.avg ** 2)));

/** The measured value: voltage of the red probe against COM, the current flowing in at the red probe (DC: averaged
 *  over the readout window like a real meter; AC: the RMS of the changing part) or the resistance between the probes
 *  (Infinity: open). */
export function reading(p: Params, v: View): number {
  const mode = String(p.mode);
  const volts = (v.v.red ?? 0) - (v.v.com ?? 0);
  if (kindOf(mode) === 'R') return volts >= TEST_V * 0.9999 ? Infinity : Math.max(0, (TEST_R * volts) / (TEST_V - volts));
  const now = kindOf(mode) === 'A' ? (v.i[0] ?? 0) : volts;
  const s = kindOf(mode) === 'A' ? v.stat?.i : v.stat?.d;
  if (isAC(mode)) return acRms(s);
  return s && Math.abs(s.max - s.min) > 1e-9 ? s.avg : now;
}

/** Continuity mode and the probes nearly shorted: the meter beeps. */
export const beeping = (p: Params, v: View) => p.mode === 'CONT' && reading(p, v) < BEEP_OHMS;

/** The range a value is shown in: the chosen one (RANGE key), or the smallest that holds it (AUTO). */
function rangeOf(p: Params, x: number) {
  const list = RANGES[kindOf(String(p.mode))];
  const k = +p.range;
  if (k > 0) return list[Math.min(k, list.length) - 1];
  return list.find(([r]) => Math.abs(x) < r * 0.99995) ?? list[list.length - 1];
}

/** Display text like a 4-digit meter: "4.987" V, "21.37" mA, "OL" above the range; HOLD keeps the text it had. */
export function display(p: Params, v: View): [string, string] {
  if (p.hold) {
    const [num, unit] = String(p.hold).split('|');
    return [num, unit ?? ''];
  }
  const x = reading(p, v);
  const [r, unit, k] = rangeOf(p, x);
  if (!Number.isFinite(x) || Math.abs(x) >= r * 0.99995) return ['OL', unit];
  const digits = Math.max(0, 3 - Math.floor(Math.log10(r * k * 1.0001)));
  const s = (x * k).toFixed(digits);
  return [/^-0\.?0*$/.test(s) ? s.slice(1) : s, unit];
}

function front(p: Params, v: View): El[] {
  const [num, unit] = display(p, v);
  const mode = String(p.mode);
  const label = (text: string, x: number, y: number, size = 0.3, anchor: 'start' | 'middle' | 'end' = 'middle'): El => ({ text, at: [x, y], size, fill: '#c8ccd0', anchor });
  const top = KEYS.find(([m]) => m === mode)?.[1] ?? 'DC V';
  return [
    { rect: [0.15, -H + 0.15, W - 0.15, -0.15], fill: '#2c2f34', r: 0.3 },
    label('DIGITAL MULTIMETER', 0.6, -4.4, 0.3, 'start'),
    // Display: function and range on top, the reading in large digits.
    { rect: [0.5, -4.1, 6.0, -1.75], fill: '#121418', r: 0.15 },
    { rect: [0.65, -3.95, 5.85, -1.9], fill: '#05070a' },
    { text: top + (beeping(p, v) ? '  )))' : ''), at: [0.85, -3.5], size: 0.3, fill: '#9aa3ad', mono: true },
    { text: (p.hold ? 'HOLD ' : '') + (+p.range ? 'MAN' : 'AUTO'), at: [5.65, -3.5], size: 0.3, fill: p.hold ? '#ffd21f' : '#9aa3ad', anchor: 'end', mono: true },
    { text: num, at: [4.9, -2.2], size: 1.1, fill: '#e8f6ff', anchor: 'end', mono: true },
    { text: unit, at: [5.0, -2.2], size: 0.55, fill: '#e8f6ff', mono: true },
    // Function keys (the lit one is the chosen mode), range keys.
    ...KEYS.map(([m, t], k): El => ({ key: KEY_BOX(k), fill: m === mode ? '#e0b300' : '#4a4f57', ink: m === mode ? '#1a1400' : '#e6e6e6', label: t, lit: m === mode })),
    ...['RANGE', 'AUTO', 'HOLD'].map((t, k): El => {
      const on = (t === 'HOLD' && !!p.hold) || (t === 'RANGE' && +p.range > 0) || (t === 'AUTO' && !+p.range);
      return { key: TOP_BOX(k), fill: on ? '#6b7380' : '#4a4f57', label: t, lit: on && t === 'HOLD' };
    }),
    label('HI', HI[0], -2.85, 0.3),
    label('LO', LO[0], -2.85, 0.3),
    label('V Ω A', HI[0], -1.2, 0.24),
    label('COM', LO[0], -1.2, 0.24),
    { jack: HI, color: '#c81e1e' },
    { jack: LO, color: '#1a1a1a' },
  ];
}

/** Front panel: the function keys choose what it measures, RANGE steps through fixed ranges, AUTO goes back to
 *  autoranging, HOLD freezes the display. */
export const controls: Controls = {
  list: (p) => [
    ...KEYS.map(([m, t], k): Control => ({ id: `mode:${m}`, box: KEY_BOX(k), tip: tr`${t}: measure ${tr(MODE_NAMES[m])}` })),
    { id: 'range', box: TOP_BOX(0), tip: tr('RANGE: a fixed range (click again for the next one)') },
    { id: 'auto', box: TOP_BOX(1), tip: tr('AUTO: the meter picks the range') },
    { id: 'hold', box: TOP_BOX(2), tip: p.hold ? tr('HOLD on · click to let the display follow again') : tr('HOLD: freeze the display') },
  ],
  act(p, id, _steps, v): Params | null {
    if (id.startsWith('mode:')) return { mode: id.slice(5), range: 0, hold: '' };
    if (id === 'auto') return { range: 0 };
    if (id === 'range') {
      const n = RANGES[kindOf(String(p.mode))].length;
      // From AUTO: the range it shows now; then the next one, round again from the smallest.
      const now = +p.range || RANGES[kindOf(String(p.mode))].indexOf(rangeOf(p, reading(p, v))) + 1;
      return { range: +p.range ? (now % n) + 1 : now };
    }
    if (id === 'hold') return { hold: p.hold ? '' : display(p, v).join('|') };
    return null;
  },
};

export default {
  type: 'multimeter',
  name: 'Multimeter',
  group: 'Instruments',
  symbol: "<circle cx='2' cy='0' r='1.2'/><path d='M0 0H0.8M3.2 0H4M1.25 0.25A0.85 0.85 0 0 1 2.75 0.25M2 0.6L2.45 -0.5'/>",
  place: 'top',
  box: [0, -H, W, 0],
  pins: [
    { ...terminalPin('red', HI, 'HI input (red, V and A)', 'red'), does: 'V: the point measured; A: where the current comes in' },
    { ...terminalPin('com', LO, 'LO input (black, COM)', 'black'), does: 'V: the reference (−); A: where the current goes out' },
  ],
  params: {
    mode: {
      label: 'Measure',
      options: [['V', 'DC voltage (V⎓, across a part)'], ['VAC', 'AC voltage (V~, RMS)'], ['A', 'DC current (A⎓, in series)'], ['AAC', 'AC current (A~, RMS, in series)'], ['R', 'Resistance (Ω, circuit unpowered)'], ['CONT', 'Continuity (beeps below 50 Ω)']],
    },
    range: { label: 'Range', hidden: true, options: [[0, 'auto'], [1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5'], [6, '6']] },
    hold: { label: 'Hold', hidden: true, options: [['', 'off']] },
  },
  defaults: { mode: 'V', range: 0, hold: '' },
  controls,
  // A voltmeter draws (almost) no current; an ammeter is a 0.05 Ω shunt the current has to flow through; an ohmmeter
  // drives a small test current through what is between its probes.
  sim: (p) =>
    kindOf(String(p.mode)) === 'A'
      ? [{ kind: 'resistor', pins: ['red', 'com'], params: { resistance: 0.05 } }]
      : kindOf(String(p.mode)) === 'R'
        ? [{ kind: 'battery_pack', pins: ['red', 'com'], params: { voltage: TEST_V, rInternal: TEST_R, capacityAh: 1e9, charge: 1 } }]
        : [],
  label: (p) => MODE_NAMES[String(p.mode)] ?? 'DC voltage',
  ...flows(HI, LO, jackAt(HI), jackAt(LO)),
  art: {
    '2d': (p, v) => `<rect x="0" y="${-H}" width="${W}" height="${H}" rx="0.4" fill="#d4d6d9" stroke="#8d9196" stroke-width="0.06"/>${panel2d(front(p, v))}`,
    '3d': (p, v) => [...case3d(W, H, D, '#c9ccd0'), ...panel3d(front(p, v))],
  },
  // The meter's window: large display.
  panel: (p, v) => {
    const [num, unit] = display(p, v);
    return `
    <rect x="2" y="2" width="96" height="66" rx="5" fill="#2c2f34"/>
    <rect x="7" y="7" width="86" height="44" rx="3" fill="#05070a" stroke="#121418" stroke-width="1.5"/>
    <text x="12" y="16" font-size="5" fill="#9aa3ad" font-family="sans-serif">${tr(MODE_NAMES[String(p.mode)] ?? '').toUpperCase()}${beeping(p, v) ? '  )))' : ''}</text>
    <text x="88" y="16" font-size="4.4" fill="#9aa3ad" text-anchor="end" font-family="sans-serif">${p.hold ? 'HOLD ' : ''}${+p.range ? 'MAN' : 'AUTO'}</text>
    <text x="76" y="40" font-size="17" fill="#e8f6ff" text-anchor="end" font-family="ui-monospace, monospace" font-weight="bold">${num}</text>
    <text x="78" y="40" font-size="7" fill="#e8f6ff" font-family="sans-serif">${unit}</text>
    <text x="50" y="61" font-size="4.2" fill="#c8ccd0" text-anchor="middle" font-family="sans-serif">${kindOf(String(p.mode)) === 'A' ? tr('current flowing in at HI and out at LO') : kindOf(String(p.mode)) === 'R' ? tr('resistance between HI and LO (power off the circuit)') : tr('HI (red) minus LO (black)')}</text>`;
  },
} satisfies PartDef;
