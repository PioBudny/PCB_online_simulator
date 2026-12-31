import { tr } from '../i18n';
import type { Control, Controls, PartDef, Params } from './types';
import { case3d, flows, jackAt, keyTip, panel2d, panel3d, stepLinear, stepNice, terminalPin, typeKey, typedValue, wave, type El, type P } from './bench';
import { si } from './format';

// Function generator: display with the waveform and settings, softkeys, waveform keys, keypad, knob and the
// output BNC with a ground terminal next to it.
const [W, H, D] = [14, 6, 9];
const OUT: P = [11.7, -1.1];
const GND: P = [13.1, -1.1];
const WAVES: [string, string][] = [['sine', 'sine'], ['square', 'square'], ['triangle', 'triangle'], ['ramp', 'ramp (sawtooth)']];
const FREQS = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
export const hz = (f: number) => si(f, 'Hz');
/** Keypad: digits, then ↵ sets the value the knob adjusts (k: in thousands, e.g. kHz). */
const KEYPAD = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '0', '.', '±', '⌫', 'k', '↵'];
const padKey = (k: number): Box => [8.9 + (k % 3) * 0.72, -5.05 + Math.floor(k / 3) * 0.66, 9.5 + (k % 3) * 0.72, -4.55 + Math.floor(k / 3) * 0.66];
const ON_OFF: [number, string][] = [[1, 'On'], [0, 'Off']];
type Box = [number, number, number, number];
/** Settings the knob can set: softkey label, name, softkey place. */
const SOFT: [string, string, string][] = [['frequency', 'Freq', 'frequency'], ['amplitude', 'Ampl', 'amplitude'], ['offset', 'Offset', 'offset'], ['phase', 'Phase', 'phase']];
const softKey = (k: number): Box => [7.5, -5.05 + k * 0.83, 8.5, -4.5 + k * 0.83];
const waveKey = (k: number): Box => [0.5 + k * 1.45, -1.45, 1.75 + k * 1.45, -0.8];
const PWR: Box = [6.4, -1.45, 7.3, -0.8];
const OUTPUT: Box = [8.9, -1.45, 10.35, -0.8];
const KNOB: [number, number, number] = [12.45, -4.0, 0.8];
/** A typed value for setting `k`, kept in its range (amplitude is typed peak to peak, like it is shown). */
function setTo(k: string, v: number): Params {
  const clamp = (lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  if (k === 'amplitude') return { amplitude: Math.min(10, Math.max(0, v / 2)) };
  if (k === 'offset') return { offset: clamp(-10, 10) };
  if (k === 'phase') return { phase: clamp(-180, 180) };
  return { frequency: clamp(0.1, 10000) };
}
const UNIT: Record<string, string> = { frequency: 'Hz', amplitude: 'Vpp', offset: 'V', phase: '°' };
const fmt = (p: Params, k: string) =>
  k === 'frequency' ? hz(+p.frequency) : k === 'amplitude' ? `${(2 * +p.amplitude).toFixed(2)} Vpp` : k === 'phase' ? `${Math.round(+(p.phase ?? 0))}°` : `${+p.offset >= 0 ? '+' : ''}${(+p.offset).toFixed(2)} V`;
/** What the knob position shows: the setting it adjusts, over its range (frequency on a log scale). */
function knobAngle(p: Params) {
  const k = String(p.knob);
  const x = k === 'amplitude' ? +p.amplitude / 10 : k === 'offset' ? (+p.offset + 10) / 20 : k === 'phase' ? (+(p.phase ?? 0) + 180) / 360 : Math.log(+p.frequency / FREQS[0]) / Math.log(FREQS[FREQS.length - 1] / FREQS[0]);
  return Math.PI * (1.25 - 1.5 * Math.min(1, Math.max(0, x)));
}

function front(p: Params): El[] {
  const kind = String(p.waveform);
  const label = (text: string, x: number, y: number, size = 0.3, anchor: 'start' | 'middle' | 'end' = 'middle'): El => ({ text, at: [x, y], size, fill: '#c8ccd0', anchor });
  const power = !!+p.power;
  const out = power && !!+p.output;
  const sel = String(p.knob);
  const entry = String(p.entry ?? '');
  // The setting the knob adjusts is marked on the display; a value being typed on the keypad shows in its place.
  const value = (k: string, shown: string, y: number, size: number, fill: string): El[] => {
    const text = entry && sel === k ? `${k === 'frequency' ? '' : shown.split(' ')[0] + ' '}${entry}_ ${UNIT[k]}` : shown;
    return [
    ...(power && sel === k ? [{ rect: [7.05 - text.length * size * 0.62 - 0.1, y - size * 0.95, 7.12, y + size * 0.25], fill: '#1d3a52', r: 0.05 } as El] : []),
    { text, at: [7.0, y], size, fill, anchor: 'end', mono: true },
  ];
  };
  return [
    { rect: [0.15, -H + 0.15, W - 0.15, -0.15], fill: '#2c2f34', r: 0.3 },
    label('FUNCTION GENERATOR', 0.6, -5.4, 0.3, 'start'),
    label('10 kHz · 1 CH', 7.3, -5.4, 0.26, 'end'),
    // Display: channel bar, the waveform, frequency, amplitude and offset (dark when the power is off).
    { rect: [0.5, -5.1, 7.3, -1.8], fill: '#121418', r: 0.15 },
    { rect: [0.65, -4.95, 7.15, -1.95], fill: power ? '#06121c' : '#0b0d10' },
    ...(power
      ? [
          { rect: [0.75, -4.85, 7.05, -4.4], fill: '#e0b300' } as El,
          { text: `CH1  ${kind[0].toUpperCase()}${kind.slice(1)}`, at: [0.9, -4.5], size: 0.32, fill: '#111', mono: true } as El,
          { text: out ? 'ON' : 'OFF', at: [6.9, -4.5], size: 0.32, fill: out ? '#0a5' : '#6b1a1a', anchor: 'end', mono: true } as El,
          { line: wave(kind, 0.95, -3.15, 2.4, 1.3), stroke: out ? '#ffd21f' : '#7a6a2a', w: 0.07, glow: out } as El,
          ...value('frequency', hz(+p.frequency), -3.55, 0.62, '#ffffff'),
          ...value('amplitude', `Ampl ${fmt(p, 'amplitude')}`, -2.85, 0.3, '#8fd3ff'),
          ...value('offset', `Offs ${fmt(p, 'offset')}`, -2.3, 0.3, '#8fd3ff'),
          ...(sel === 'phase' || +(p.phase ?? 0) ? [{ text: `Phase ${entry && sel === 'phase' ? `${entry}_°` : fmt(p, 'phase')}`, at: [3.9, -4.05], size: 0.28, fill: sel === 'phase' ? '#ffffff' : '#8fd3ff', anchor: 'end', mono: true } as El] : []),
        ]
      : []),
    // Softkeys next to the display (the one whose setting the knob adjusts is lit), waveform keys below it.
    ...['Freq', 'Ampl', 'Offset', 'Phase'].map((t, k): El => {
      const on = power && SOFT[k]?.[0] === sel;
      return { key: softKey(k), fill: on ? '#8fd3ff' : '#4a4f57', ink: on ? '#06121c' : '#e6e6e6', label: t, lit: on };
    }),
    ...WAVES.map(([w], k): El => {
      const on = power && w === kind;
      return { key: waveKey(k), fill: on ? '#ffd21f' : '#4a4f57', ink: on ? '#1a1400' : '#e6e6e6', label: w[0].toUpperCase() + w.slice(1), lit: on };
    }),
    { key: PWR, fill: '#1b1d20', label: 'PWR', ink: power ? '#3cd66a' : '#9aa3ad' },
    // Keypad, knob, output.
    ...KEYPAD.map((t, k): El => ({ key: padKey(k), fill: t === '↵' ? '#5a6270' : '#3d4148', label: t })),
    { knob: [KNOB[0], KNOB[1]], r: KNOB[2], a: knobAngle(p) },
    { key: OUTPUT, fill: out ? '#2bb34a' : '#4a4f57', label: 'Output', ink: out ? '#06200c' : '#e6e6e6', lit: out },
    label('OUT', OUT[0], -1.85, 0.28),
    label('GND', GND[0], -1.85, 0.28),
    { jack: OUT, bnc: true, color: '#e0b300' },
    { jack: GND, color: '#1a1a1a' },
  ];
}

/** Front panel: waveform keys, softkeys choosing what the knob sets, the knob, Output and PWR. */
export const controls: Controls = {
  list: (p) => [
    ...WAVES.map(([w, name], k): Control => ({ id: `wave:${w}`, box: waveKey(k), tip: tr`Waveform: ${tr(name)}` })),
    ...SOFT.map(([k, , name], j): Control => ({ id: `knob:${k}`, box: softKey(j), tip: tr`The knob sets the ${tr(name)} (now ${fmt(p, k)})` })),
    { id: 'turn', knob: KNOB, tip: tr`${tr(String(p.knob)[0].toUpperCase() + String(p.knob).slice(1))} ${fmt(p, String(p.knob))} · scroll to turn` },
    ...KEYPAD.map((t, k): Control => ({ id: `key:${t}`, box: padKey(k), tip: t === 'k' ? tr('Keypad: set the typed value in thousands (kHz)') : keyTip(t, tr('↵ to set the selected value')) })),
    { id: 'output', box: OUTPUT, tip: +p.output ? tr('Output on · click to switch it off') : tr('Output off · click to switch it on') },
    { id: 'power', box: PWR, tip: +p.power ? tr('Power on · click to switch the generator off') : tr('Power off · click to switch the generator on') },
  ],
  act(p, id, steps): Params | null {
    if (id.startsWith('key:')) {
      const k = id.slice(4);
      if (!+p.power) return null;
      if (k !== '↵' && k !== 'k') return { entry: typeKey(String(p.entry ?? ''), k) };
      const v = typedValue(String(p.entry ?? ''));
      return { entry: '', ...(v === null ? {} : setTo(String(p.knob), k === 'k' ? v * 1000 : v)) };
    }
    if (id.startsWith('wave:')) return { waveform: id.slice(5) };
    if (id.startsWith('knob:')) return { knob: id.slice(5), entry: '' };
    if (id === 'output') return { output: +p.output ? 0 : 1 };
    if (id === 'power') return { power: +p.power ? 0 : 1, entry: '' };
    if (id !== 'turn' || !steps) return null;
    const k = String(p.knob);
    // Turning the knob drops a half-typed value.
    const step = (): Params => {
      if (k === 'amplitude') return { amplitude: stepLinear(+p.amplitude, steps, 0.05, 0, 10) };
      if (k === 'offset') return { offset: stepLinear(+p.offset, steps, 0.1, -10, 10) };
      if (k === 'phase') return { phase: stepLinear(+(p.phase ?? 0), steps, 15, -180, 180) };
      return { frequency: stepNice(+p.frequency, steps, 0.1, 10000) };
    };
    return { ...step(), ...(p.entry ? { entry: '' } : {}) };
  },
  quiet: KEYPAD.filter((t) => t !== '↵' && t !== 'k').map((t) => `key:${t}`),
};

export default {
  type: 'generator',
  name: 'Signal generator',
  group: 'Sources',
  symbol: "<circle cx='2' cy='0' r='1.1'/><path d='M0 0H0.9M3.1 0H4M1.35 0C1.55 -0.9 1.8 -0.9 2 0S2.45 0.9 2.65 0'/>",
  place: 'top',
  box: [0, -H, W, 0],
  pins: [{ ...terminalPin('out', OUT, 'output (BNC)', 'orange', true), does: 'the signal, measured against ground' }, { ...terminalPin('gnd', GND, 'ground', 'black'), does: 'to the circuit’s − (ground)' }],
  params: {
    waveform: { label: 'Waveform', options: WAVES },
    frequency: { label: 'Frequency', range: [0.1, 10000, 0], unit: 'Hz', common: FREQS },
    amplitude: { label: 'Amplitude (peak)', range: [0, 10, 0.1], unit: 'V' },
    offset: { label: 'Offset', advanced: true, range: [-10, 10, 0.1], unit: 'V' },
    phase: { label: 'Phase', advanced: true, range: [-180, 180, 1], unit: '°' },
    duty: { label: 'Duty cycle (square)', advanced: true, range: [1, 99, 1], unit: '%' },
    output: { label: 'Output', options: ON_OFF },
    power: { label: 'Power', advanced: true, options: ON_OFF },
    knob: { label: 'Knob sets', hidden: true, options: SOFT.map(([k, t]) => [k, t]) },
    entry: { label: 'Keypad entry', hidden: true, options: [['', '']] },
  },
  defaults: { waveform: 'square', frequency: 1, amplitude: 2.5, offset: 2.5, phase: 0, duty: 50, output: 1, power: 1, knob: 'frequency', entry: '' },
  // Output = offset + amplitude × waveform (−1…1), behind a 50 Ω output resistance.
  // Output or power off: the output is disconnected (no element).
  sim: (p) => (!+p.output || !+p.power ? [] : [{ kind: 'signal_gen', pins: ['out', 'gnd'], params: { waveform: p.waveform, amplitude: p.amplitude, offset: p.offset, frequency: p.frequency, phaseDeg: +(p.phase ?? 0), duty: +(p.duty ?? 50) / 100, rSource: 50 } }]),
  label: (p) => `${p.waveform} ${hz(+p.frequency)}${!+p.power ? ' (off)' : !+p.output ? ' (output off)' : ''}`,
  controls,
  maxStep: (p) => 1 / (+p.frequency * 50),
  ...flows(OUT, GND, jackAt(OUT, true), jackAt(GND)),
  art: {
    '2d': (p) => `<rect x="0" y="${-H}" width="${W}" height="${H}" rx="0.4" fill="#d4d6d9" stroke="#8d9196" stroke-width="0.06"/>${panel2d(front(p))}`,
    '3d': (p) => [...case3d(W, H, D, '#c9ccd0'), ...panel3d(front(p))],
  },
} satisfies PartDef;
