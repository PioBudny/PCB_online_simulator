import { tr } from '../i18n';
import type { Control, Controls, PartDef, Params, View } from './types';
import { case3d, flows, jackAt, keyTip, panel2d, panel3d, stepLinear, terminalPin, typeKey, typedValue, type El, type P } from './bench';

// Bench power supply: color display, setting keys, adjust knob, output terminals (− black, + red) at the bottom right.
const [W, H, D] = [11, 7, 9];
const POS: P = [8.6, -1.1];
const NEG: P = [7.1, -1.1];
const MAX_V = 30;
const MAX_I = 5;
type Box = [number, number, number, number];
const setKey = (k: number): Box => [7.2, -5.95 + k * 0.62, 8.5, -5.5 + k * 0.62];
const POWER: Box = [0.6, -1.45, 1.7, -0.8];
const ON: Box = [9.4, -1.45, 10.5, -0.8];
const KNOB: [number, number, number] = [9.75, -4.55, 0.75];
/** Keypad under the knob: digits, then V or A sets the voltage or the current limit (↵: the one the knob sets). */
const KEYPAD = ['7', '8', '9', '⌫', '4', '5', '6', 'V', '1', '2', '3', 'A', '0', '.', '↵'];
const padKey = (k: number): Box => {
  const [c, r] = [k % 4, Math.floor(k / 4)];
  return [8.85 + c * 0.5, -3.6 + r * 0.47, 9.27 + c * 0.5 + (k === 14 ? 0.5 : 0), -3.2 + r * 0.47];
};
const ON_OFF: [number, string][] = [[1, 'On'], [0, 'Off']];
/** Current limit knob steps: 1 mA below 0.1 A, 10 mA below 1 A, 0.1 A above. */
const iStep = (i: number, up: boolean) => ((up ? i : i * 0.9999) < 0.1 ? 0.001 : (up ? i : i * 0.9999) < 1 ? 0.01 : 0.1);

/** Output current (A, positive when the supply delivers it) and whether the current limit holds it (CC mode). */
function state(p: Params, v: View) {
  const i = -(v.i[0] ?? 0);
  return { i, cc: i >= +p.iLimit * 0.98 };
}

function front(p: Params, v: View): El[] {
  const { i, cc } = state(p, v);
  const power = !!+p.power;
  const on = power && !!+p.output;
  const out = on ? Math.max(0, i) : 0;
  // With the output off the display shows the settings.
  const volts = on && cc ? (v.v.pos ?? 0) - (v.v.neg ?? 0) : +p.voltage;
  const amps = on ? out : +p.iLimit;
  const iSet = p.adjust === 'iLimit';
  // A value being typed on the keypad shows in place of the setting the knob adjusts.
  const entry = String(p.entry ?? '');
  const label = (text: string, x: number, y: number, size = 0.3, anchor: 'start' | 'middle' | 'end' = 'middle'): El => ({ text, at: [x, y], size, fill: '#c8ccd0', anchor });
  const mark = (y: number): El[] => [{ rect: [0.75, y - 0.85, 6.45, y + 0.2], fill: '#1d2a36', r: 0.08 }];
  return [
    { rect: [0.15, -H + 0.15, W - 0.15, -0.15], fill: '#2c2f34', r: 0.3 },
    label('DC POWER SUPPLY', 0.6, -6.3, 0.32, 'start'),
    label('0–30 V  0–3 A', W - 0.6, -6.3, 0.28, 'end'),
    // Display: channel bar with CV/CC (OFF), output voltage and current, the settings below; dark without power.
    { rect: [0.5, -6.0, 6.7, -2.3], fill: '#121418', r: 0.15 },
    { rect: [0.65, -5.85, 6.55, -2.45], fill: power ? '#05070a' : '#0b0d10' },
    ...(power
      ? [
          { rect: [0.75, -5.75, 6.45, -5.25], fill: '#e0b300' } as El,
          { text: 'CH1', at: [0.9, -5.37], size: 0.36, fill: '#111', mono: true } as El,
          { text: !on ? 'OFF' : cc ? 'CC' : 'CV', at: [6.3, -5.37], size: 0.36, fill: on && cc ? '#b00' : '#111', anchor: 'end', mono: true } as El,
          // The setting the knob adjusts has a lighter background.
          ...mark(iSet ? -3.0 : -4.15),
          { text: entry && !iSet ? `${entry}_` : volts.toFixed(3), at: [5.75, -4.15], size: 1.0, fill: on ? '#ffd21f' : '#9a8526', anchor: 'end', mono: true } as El,
          { text: 'V', at: [5.95, -4.15], size: 0.5, fill: '#ffd21f', mono: true } as El,
          { text: entry && iSet ? `${entry}_` : amps.toFixed(3), at: [5.75, -3.0], size: 1.0, fill: on ? '#3cc8ff' : '#2a7a96', anchor: 'end', mono: true } as El,
          { text: 'A', at: [5.95, -3.0], size: 0.5, fill: '#3cc8ff', mono: true } as El,
          { text: `Set ${(+p.voltage).toFixed(2)}V ${(+p.iLimit).toFixed(3)}A`, at: [0.9, -2.6], size: 0.26, fill: '#9aa3ad', mono: true } as El,
          { text: `${(out * volts).toFixed(2)} W`, at: [6.35, -2.6], size: 0.26, fill: '#9aa3ad', anchor: 'end', mono: true } as El,
        ]
      : []),
    // Setting keys (the one the knob follows is lit) and the adjust knob.
    ...['V-SET', 'I-SET', 'OVP', 'MENU'].map((t, k): El => {
      const lit = power && k === (iSet ? 1 : 0);
      return { key: setKey(k), fill: lit ? '#8fd3ff' : '#4a4f57', ink: lit ? '#06121c' : '#e6e6e6', label: t, lit };
    }),
    { knob: [KNOB[0], KNOB[1]], r: KNOB[2], a: Math.PI * (1.25 - 1.5 * (iSet ? Math.log(+p.iLimit / 0.001) / Math.log(MAX_I / 0.001) : +p.voltage / MAX_V)) },
    label('ADJUST', 9.75, -5.6, 0.26),
    ...KEYPAD.map((t, k): El => ({ key: padKey(k), fill: k > 13 || t === 'V' || t === 'A' ? '#5a6270' : '#3d4148', label: t })),
    // Bottom row: power switch, output terminals, output on key.
    { key: POWER, fill: '#1b1d20', label: 'POWER', ink: power ? '#3cd66a' : '#9aa3ad' },
    label('−', NEG[0], -1.8, 0.45),
    label('+', POS[0], -1.8, 0.45),
    { jack: NEG, color: '#1a1a1a' },
    { jack: POS, color: '#c81e1e' },
    { key: ON, fill: on ? '#2bb34a' : '#4a4f57', label: 'ON', ink: on ? '#06200c' : '#e6e6e6', lit: on },
  ];
}

/** Front panel: V-SET / I-SET choose what the knob adjusts, the knob, ON (output) and POWER. */
export const controls: Controls = {
  list: (p) => [
    { id: 'adjust:voltage', box: setKey(0), tip: tr`The knob sets the voltage (now ${(+p.voltage).toFixed(2)} V)` },
    { id: 'adjust:iLimit', box: setKey(1), tip: tr`The knob sets the current limit (now ${(+p.iLimit).toFixed(3)} A)` },
    { id: 'turn', knob: KNOB, tip: tr`${p.adjust === 'iLimit' ? tr`Current limit ${(+p.iLimit).toFixed(3)} A` : tr`Voltage ${(+p.voltage).toFixed(2)} V`} · scroll to turn` },
    ...KEYPAD.map((t, k): Control => ({ id: `key:${t}`, box: padKey(k), tip: t === 'V' ? tr('Keypad: set the typed value as the voltage') : t === 'A' ? tr('Keypad: set the typed value as the current limit') : keyTip(t, tr('V, A or ↵')) })),
    { id: 'output', box: ON, tip: +p.output ? tr('Output on · click to switch it off') : tr('Output off · click to switch it on') },
    { id: 'power', box: POWER, tip: +p.power ? tr('Power on · click to switch the supply off') : tr('Power off · click to switch the supply on') },
  ] satisfies Control[],
  act(p, id, steps): Params | null {
    if (id.startsWith('key:')) {
      const k = id.slice(4);
      if (!+p.power) return null;
      if (!['V', 'A', '↵'].includes(k)) return { entry: typeKey(String(p.entry ?? ''), k) };
      const v = typedValue(String(p.entry ?? ''));
      const to = k === '↵' ? String(p.adjust) : k === 'A' ? 'iLimit' : 'voltage';
      if (v === null) return { entry: '' };
      return to === 'iLimit' ? { entry: '', iLimit: Math.min(MAX_I, Math.max(0.001, v)) } : { entry: '', voltage: Math.min(MAX_V, Math.max(0, v)) };
    }
    if (id.startsWith('adjust:')) return { adjust: id.slice(7), entry: '' };
    if (id === 'output') return { output: +p.output ? 0 : 1 };
    if (id === 'power') return { power: +p.power ? 0 : 1, entry: '' };
    if (id !== 'turn' || !steps) return null;
    // Turning the knob drops a half-typed value.
    const clear: Params = p.entry ? { entry: '' } : {};
    if (p.adjust !== 'iLimit') return { voltage: stepLinear(+p.voltage, steps, 0.1, 0, MAX_V), ...clear };
    // One step at a time: the step size depends on the value.
    let i = +p.iLimit;
    for (let k = 0; k < Math.abs(steps); k++) i = stepLinear(i, Math.sign(steps), iStep(i, steps > 0), 0.001, MAX_I);
    return { iLimit: i, ...clear };
  },
  quiet: KEYPAD.filter((t) => !['V', 'A', '↵'].includes(t)).map((t) => `key:${t}`),
};

export default {
  type: 'psu',
  name: 'DC power supply',
  group: 'Sources',
  symbol: "<circle cx='2' cy='0' r='1.1'/><path d='M0 0H0.9M3.1 0H4M1.5 -0.35H2.1M1.8 -0.65V-0.05M1.9 0.45H2.5'/>",
  place: 'top',
  box: [0, -H, W, 0],
  pins: [
    { ...terminalPin('pos', POS, 'plus (+, red terminal)', 'red'), does: 'the set voltage: to the + rail' },
    { ...terminalPin('neg', NEG, 'minus (−, black terminal)', 'black'), does: '0 V: to the − rail (ground)' },
  ],
  params: {
    voltage: { label: 'Voltage', range: [0, MAX_V, 0.1], unit: 'V' },
    iLimit: { label: 'Current limit', advanced: true, range: [0.001, MAX_I, 0], unit: 'A', common: [0.05, 0.1, 0.5, 1, 3] },
    output: { label: 'Output', options: ON_OFF },
    power: { label: 'Power', advanced: true, options: ON_OFF },
    adjust: { label: 'Knob sets', hidden: true, options: [['voltage', 'Voltage'], ['iLimit', 'Current limit']] },
    entry: { label: 'Keypad entry', hidden: true, options: [['', '']] },
  },
  defaults: { voltage: 5, iLimit: 0.5, output: 1, power: 1, adjust: 'voltage', entry: '' },
  // Adjustable lab supply: holds the set voltage until the load draws the current limit, then holds that current.
  // Output or power off: the terminals are disconnected (no element).
  sim: (p) => (!+p.output || !+p.power ? [] : [{ kind: 'bench_psu', pins: ['pos', 'neg'], params: { voltage: p.voltage, iLimit: p.iLimit } }]),
  label: (p) => `${(+p.voltage).toFixed(1)} V${!+p.power ? ' (off)' : !+p.output ? ' (output off)' : ''}`,
  controls,
  ...flows(POS, NEG, jackAt(POS), jackAt(NEG)),
  art: {
    '2d': (p, v) => `<rect x="0" y="${-H}" width="${W}" height="${H}" rx="0.4" fill="#d4d6d9" stroke="#8d9196" stroke-width="0.06"/>${panel2d(front(p, v))}`,
    '3d': (p, v) => [...case3d(W, H, D, '#c9ccd0'), ...panel3d(front(p, v))],
  },
} satisfies PartDef;
