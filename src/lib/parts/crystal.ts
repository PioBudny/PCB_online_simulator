// Quartz crystal: a watch crystal in a small cylinder, faster ones in a flat can (HC-49/S). What it does: ../crystal.ts.
import { hertz } from '../crystal';
import { si } from './format';
import { modelParam, withModels, type Model } from './models';
import { METAL, leg, type Params, type PartDef } from './types';

const OMITS = ['the vibration itself: the chip gets a finished clock', 'the time it needs to start', 'its error (about 2 seconds a day)'];
const can = (id: string, about: string): Model => ({ id, name: id, aka: [id.replace(' ', '')], fidelity: 'ideal', pkg: 'HC-49/S', about, values: '18–20 pF, ±30 ppm', omits: OMITS });
const MODELS: Model[] = [
  { id: '32.768 kHz', name: '32.768 kHz', aka: ['32768 Hz', '32.768kHz', 'DT-26'], fidelity: 'ideal', pkg: 'cylinder 2 × 6 mm', about: 'watch crystal: 2 to the power of 15 cycles a second', values: '12.5 pF, ±20 ppm', omits: OMITS },
  can('4 MHz', 'for microcontrollers'), can('4.194304 MHz', 'for clocks: 2 to the power of 22 cycles a second'), can('8 MHz', 'for microcontrollers'), can('16 MHz', 'for microcontrollers, as on the Arduino'),
];
const isWatch = (p: Params) => hertz(p) < 1e5;
const mark = (p: Params) => String(p.model).replace(' MHz', '').replace('4.194304', '4.194');
const either = 'to the oscillator pins of a chip (CD4060: 10 and 11), or across an inverter; either way round';

export const crystal = withModels({
  type: 'crystal',
  name: 'Quartz crystal',
  words: ['kwarc', 'rezonator', 'zegar', 'oscylator', 'quartz', 'xtal', 'clock', 'oscillator', 'Quarz', 'Schwingquarz', 'cuarzo', 'cristal', 'quarzo'],
  group: 'Basic parts',
  ref: 'x',
  symbol: "<path d='M0 0H1.3M1.3 -0.9V0.9M2.7 -0.9V0.9M2.7 0H4'/><rect x='1.65' y='-1.1' width='0.7' height='2.2'/>",
  pins: [{ id: 'a', x: 0, y: 0, name: 'leg 1', does: either }, { id: 'b', x: 2, y: 0, name: 'leg 2', does: either }],
  models: MODELS,
  params: { model: modelParam(MODELS) },
  defaults: { model: '32.768 kHz' },
  sim: () => [{ kind: 'resistor', pins: ['a', 'b'], params: { resistance: 1e9 } }],
  label: (p) => si(hertz(p), 'Hz'),
  box: (p) => (isWatch(p) ? [0.2, -0.5, 1.8, 0.5] : [-1.1, -0.95, 3.1, 0.95]),
  art: {
    '2d': (p) => isWatch(p)
      ? `<path d="M0 0H0.7M1.3 0H2" stroke="#a8a8a8" stroke-width="0.13" stroke-linecap="round"/><circle cx="1" cy="0" r="0.42" fill="#c9ccd1" stroke="#7d8186" stroke-width="0.05"/><circle cx="1" cy="0" r="0.27" fill="#e2e4e7"/>`
      : `<rect x="-1.05" y="-0.9" width="4.1" height="1.8" rx="0.9" fill="#b4b8be" stroke="#7d8186" stroke-width="0.05"/><rect x="-0.85" y="-0.7" width="3.7" height="1.4" rx="0.7" fill="#d3d6da" stroke="#a5a9af" stroke-width="0.03"/>
        <text x="1" y="0.24" font-size="0.7" fill="#3a3d42" text-anchor="middle" font-family="sans-serif">${mark(p)}</text>`,
    '3d': (p) => isWatch(p)
      ? [leg(0, 0, 0.35, [0.85, 0, 0.75]), leg(2, 0, 0.35, [1.15, 0, 0.75]), { lathe: [[0, 0], [0.4, 0], [0.4, 2.2], [0.33, 2.36], [0, 2.36]], at: [1, 0, 0.7], color: METAL }]
      : [
        leg(0, 0, 0.3), leg(2, 0, 0.3),
        { box: [4.1, 1.8, 0.16], at: [1, 0, 0.32], round: 0.07, color: '#a9adb3' },
        { box: [3.75, 1.45, 1.2], at: [1, 0, 0.95], round: 0.3, color: METAL },
        { decal: mark(p), size: [2, 0.7], at: [1, 0, 1.56], color: '#3a3d42' },
      ],
  },
} satisfies PartDef as PartDef);
