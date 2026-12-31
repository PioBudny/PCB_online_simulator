// Stepper motors (28BYJ-48, NEMA 17) and a gear motor with an encoder, as parts: connections and looks. How they turn is in
// ../ioparts.ts.
import { GearMotor, StepperModule } from '../ioparts';
import { real } from './analog';
import { R, drive } from './bus-chips';
import { DESK, MM, cables2d, cables3d, n2, outline, pointer, rect2d, slab, socketColumn } from './desk';
import { modelParam, withModels } from './models';
import { text } from './modules';
import type { PartDef, SimElement, Solid, View } from './types';

const angle = (v: View) => Math.round(v.state?.angle ?? 0);
/** A winding: resistance (which does not burn here) and inductance in a row. */
const winding = (a: string, b: string, ohms: number, henry: number): SimElement[] => [
  { kind: 'dc_motor', pins: [a, b], params: { windingR: ohms, windingL: henry, Ke: 0, Kt: 0, inertia: 1, friction: 1, loadTorque: 0 } },
];
const MOTOR = ['silnik', 'motor', 'moteur', 'motore', 'Schrittmotor'];
const STEPPER = [...MOTOR, 'krokowy', 'stepper', 'pas à pas', 'paso a paso', 'passo-passo'];
const ICON = "<circle cx='2' cy='0' r='1.1'/><path d='M2 0L2.8 -0.8'/><circle cx='2' cy='0' r='0.2' class='fill'/>";
const LOST = ['torque: a load that stops it', 'resonance'];

// The motors stand on the desk, the shaft up: middle of the body, its half size.
const BYJ = { x: 9.5, y: -8.4, r: 14 * MM, shaft: 8 * MM };
const byjPins = socketColumn(-9, [
  ['com', '+5V', 'red wire: the middle of both windings, to +5 V', 'red'],
  ['a1', 'IN1', 'blue wire: to output 1 of the driver', 'blue'], ['b1', 'IN2', 'pink wire: to output 2 of the driver', '#e58fb0'],
  ['a2', 'IN3', 'yellow wire: to output 3 of the driver', 'yellow'], ['b2', 'IN4', 'orange wire: to output 4 of the driver', 'orange'],
]);
const BYJ_WIRES = ['#d8322a', '#2f6fd0', '#e58fb0', '#e8c62a', '#f08a24'];
export const stepper28 = withModels({
  type: 'stepper28', name: 'Stepper motor, 5 wires', ref: 'step', group: 'Outputs', words: ['28BYJ-48', 'ULN2003', ...STEPPER], symbol: ICON,
  place: 'top', flat: true, printedPins: true,
  pins: byjPins,
  models: [real('28BYJ-48', 'small geared stepper: each coil end is pulled low in turn, through a ULN2003', '28 × 19 mm, 5 wires',
    () => ['a1', 'b1', 'a2', 'b2'].flatMap((q) => winding('com', q, 50, 0.012)), { aka: ['28BYJ48', '28BYJ-48 5V'], values: '5 V, 50 Ω, 2048 steps a turn, up to 15 turns a minute', omits: LOST })],
  params: {}, defaults: {},
  sim: () => [],
  label: () => '',
  // One turn of the field is 4 of the 2048 steps; faster than about 600 steps a second it stays behind.
  module: { key: () => '', make: () => new StepperModule((v) => [(v('a2') - v('a1')) / 5, (v('b2') - v('b1')) / 5], 160, (360 / 2048) * 4), supply: ['com', 'com'] },
  maxStep: () => 5e-4,
  box: [-1.9, BYJ.y - BYJ.r, BYJ.x + 21 * MM, BYJ.y + BYJ.r + 0.2],
  art: {
    '2d': (_, v) => cables2d(byjPins, BYJ.x - BYJ.r + 0.3, BYJ.y, BYJ_WIRES) +
      rect2d([BYJ.x - 21 * MM, BYJ.y - 3.5 * MM, 42 * MM, 7 * MM], '#b9bdc3', 1.3) +
      [-1, 1].map((k) => `<circle cx="${n2(BYJ.x + k * 17.5 * MM)}" cy="${BYJ.y}" r="0.8" fill="#2a2c30"/>`).join('') +
      `<circle cx="${BYJ.x}" cy="${BYJ.y}" r="${n2(BYJ.r)}" fill="#c9cdd2" stroke="#7d8186" stroke-width="0.08"/>` + text(BYJ.x, BYJ.y + 3.2, 0.8, '28BYJ-48', '#4a4e55') +
      `<circle cx="${BYJ.x}" cy="${n2(BYJ.y - BYJ.shaft)}" r="1.75" fill="#aeb3b9" stroke="#80858a" stroke-width="0.05"/>
      <path d="${outline(pointer(BYJ.x, BYJ.y - BYJ.shaft + 2, 3.4, 90 + angle(v)))}" fill="#d8b45a" stroke="#7a5b00" stroke-width="0.06"/>`,
    '3d': (_, v): Solid[] => {
      const top = DESK + 19 * MM, y = BYJ.y;
      return [
        ...cables3d(byjPins, BYJ.x - BYJ.r + 0.1, y, DESK + 1.2, BYJ_WIRES),
        { cyl: [BYJ.r, 19 * MM], at: [BYJ.x, y, DESK + 9.5 * MM], color: '#c9cdd2' },
        ...[-1, 1].map((k) => slab([BYJ.x + k * 17.5 * MM - 1.4, y - 1.4, 2.8, 2.8], top - 0.35, top, '#b9bdc3')),
        { cyl: [4.5 * MM, 0.6], at: [BYJ.x, y - BYJ.shaft + 2, top + 0.3], color: '#aeb3b9' },
        { cyl: [2.5 * MM, 9 * MM], at: [BYJ.x, y - BYJ.shaft + 2, top + 4.5 * MM], color: '#d8b45a' },
        { prism: pointer(BYJ.x, y - BYJ.shaft + 2, 3.4, 90 + angle(v)), z: [top + 2.6, top + 3], color: '#d8b45a' },
        { decal: '28BYJ-48', size: [5, 1], at: [BYJ.x, y + 2.9, top + 0.02], color: '#4a4e55' },
      ];
    },
  },
} satisfies PartDef as PartDef);

const NEMA = { x: 11, y: -8.5, a: 42.3 * MM };
const nemaPins = socketColumn(-9, [
  ['a1', 'A1', 'black wire: one end of winding A', 'black'], ['a2', 'A2', 'green wire: the other end of winding A', 'green'],
  ['b1', 'B1', 'red wire: one end of winding B', 'red'], ['b2', 'B2', 'blue wire: the other end of winding B', 'blue'],
]);
const NEMA_WIRES = ['#26272a', '#2e9a4a', '#d8322a', '#2f6fd0'];
export const stepper17 = withModels({
  type: 'stepper17', name: 'Stepper motor, 4 wires', ref: 'step', group: 'Outputs', words: ['NEMA17', 'NEMA 17', 'L293D', 'A4988', 'bipolar', ...STEPPER], symbol: ICON,
  place: 'top', flat: true, printedPins: true,
  pins: nemaPins,
  models: [real('17HS13-0404S1', 'NEMA 17 stepper for 12 V: two windings, driven both ways by an H bridge (L293D)', '42 × 42 × 34 mm, 4 wires',
    () => [...winding('a1', 'a2', 30, 0.037), ...winding('b1', 'b2', 30, 0.037)], { aka: ['NEMA 17', 'NEMA17', '42BYGH'], values: '12 V, 0.4 A, 30 Ω, 200 steps a turn', omits: LOST })],
  params: {}, defaults: {},
  sim: () => [],
  label: () => '',
  module: { key: () => '', make: () => new StepperModule((v) => [(v('a1') - v('a2')) / 12, (v('b1') - v('b2')) / 12], 400, 7.2), supply: ['a1', 'a1'] },
  maxStep: () => 5e-4,
  box: [-1.6, NEMA.y - NEMA.a / 2, NEMA.x + NEMA.a / 2, NEMA.y + NEMA.a / 2],
  art: {
    '2d': (_, v) => {
      const { x, y, a } = NEMA;
      return cables2d(nemaPins, x - a / 2 + 0.2, y, NEMA_WIRES) + rect2d([x - a / 2, y - a / 2, a, a], '#2b2d31', 1.4) + rect2d([x - a / 2 + 0.5, y - a / 2 + 0.5, a - 1, a - 1], '#b9bdc3', 1.2) +
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([i, j]) => `<circle cx="${n2(x + i * 15.5 * MM)}" cy="${n2(y + j * 15.5 * MM)}" r="0.6" fill="#2a2c30"/>`).join('') +
        `<circle cx="${x}" cy="${y}" r="${n2(11 * MM)}" fill="#cfd2d6" stroke="#80858a" stroke-width="0.06"/>` + text(x, y + 7.1, 0.8, 'NEMA 17', '#4a4e55') +
        `<path d="${outline(pointer(x, y, 5.6, 90 - angle(v)))}" fill="#d8b45a" stroke="#7a5b00" stroke-width="0.06"/><circle cx="${x}" cy="${y}" r="1" fill="#8a8f96"/>`;
    },
    '3d': (_, v): Solid[] => {
      const { x, y, a } = NEMA, top = DESK + 34 * MM, at: [number, number, number, number] = [x - a / 2, y - a / 2, a, a];
      return [
        ...cables3d(nemaPins, x - a / 2 + 0.1, y, DESK + 1.4, NEMA_WIRES),
        slab(at, DESK, DESK + 3.2, '#b9bdc3', 0.3), slab(at, DESK + 3.2, top - 3.2, '#2b2d31', 0.3), slab(at, top - 3.2, top, '#b9bdc3', 0.3),
        { cyl: [11 * MM, 0.8], at: [x, y, top + 0.4], color: '#cfd2d6' },
        { cyl: [2.5 * MM, 22 * MM], at: [x, y, top + 11 * MM], color: '#8a8f96' },
        { prism: pointer(x, y, 5.6, 90 - angle(v)), z: [top + 5.6, top + 6.2], color: '#d8b45a' },
        { decal: 'NEMA 17', size: [4.4, 1], at: [x, y + 6.8, top + 0.02], color: '#4a4e55' },
      ];
    },
  },
} satisfies PartDef as PartDef);

const GEAR = { x: 9, y: -6.5, r: 12.5 * MM };
const gearPins = socketColumn(-9, [
  ['m1', 'M1', 'motor: + to turn one way', 'red'], ['gnd', 'GND', 'ground (−) of the encoder', 'black'],
  ['a', 'C1', 'encoder channel A: 11 pulses for each turn of the motor', 'yellow'], ['b', 'C2', 'encoder channel B: a quarter of a pulse after A, or before it the other way round', 'green'],
  ['vcc', 'VCC', 'to + of the encoder (3.3–5 V)', 'blue'], ['m2', 'M2', 'motor: + to turn the other way', 'white'],
]);
const GEAR_WIRES = ['#d8322a', '#26272a', '#e8c62a', '#2e9a4a', '#2f6fd0', '#e9eaec'];
/** Turns of the motor for one of the wheel, by model; the motor itself: ohms, volts at a turn a second, friction (A). */
const GEARS: Record<string, number> = { 'JGA25-370 130 rpm': 34, 'JGA25-370 45 rpm': 98 };
export const gearmotor = withModels({
  type: 'gearmotor', name: 'Motor with encoder', ref: 'motor', group: 'Outputs', words: ['JGA25', 'encoder', 'enkoder', 'Hall', 'przekładnia', 'gear', 'DC', ...MOTOR.slice(0, 4), 'Getriebemotor'], symbol: ICON + "<path d='M0.9 1.2H1.4V0.9H1.9V1.2H2.4V0.9H2.9'/>",
  place: 'top', flat: true, printedPins: true,
  pins: gearPins,
  models: Object.entries(GEARS).map(([id, gear]) => real(id, `12 V gear motor (1:${gear}) that tells how far it turned: two Hall sensors`, '25 mm across, 6 wires',
    () => [{ kind: 'i2c_module', pins: ['vcc', 'gnd', '', ''], params: { pullup: 10_000 } }, drive('m1', 'm2'), drive('a', 'gnd'), drive('b', 'gnd'), R('vcc', 'gnd', 1e7), R('m2', 'gnd', 1e8)],
    { aka: ['JGA25-370', 'GA25-370', '25GA370'], values: `12 V, 0.12 A free, 2 A stopped, ${11 * gear} pulses a turn`, omits: ['a load on the shaft', 'winding inductance'] })),
  params: {}, defaults: {},
  sim: () => [],
  label: () => '',
  module: { key: (p) => String(p.model), make: (p) => new GearMotor(GEARS[String(p.model)] ?? 34, 6, 0.158, 0.12), supply: ['vcc', 'gnd'] },
  // The channels change up to 3000 times a second.
  maxStep: () => 1e-4,
  box: [-1.9, GEAR.y - GEAR.r, GEAR.x + GEAR.r, GEAR.y + GEAR.r],
  art: {
    '2d': (p, v) => {
      const { x, y, r } = GEAR;
      return cables2d(gearPins, x - r + 0.2, y, GEAR_WIRES) + `<circle cx="${x}" cy="${y}" r="${n2(r)}" fill="#b9bdc3" stroke="#7d8186" stroke-width="0.08"/>` +
        [[-1, 0], [1, 0]].map(([i]) => `<circle cx="${n2(x + i * 8.5 * MM)}" cy="${y}" r="0.55" fill="#2a2c30"/>`).join('') +
        `<circle cx="${x}" cy="${n2(y - 4 * MM)}" r="1.4" fill="#cfd2d6" stroke="#80858a" stroke-width="0.05"/>` + text(x, y + 3.4, 0.7, `1:${GEARS[String(p.model)] ?? 34}`, '#4a4e55') +
        `<path d="${outline(pointer(x, y - 4 * MM, 3.1, 90 - angle(v)))}" fill="#d8b45a" stroke="#7a5b00" stroke-width="0.06"/>`;
    },
    '3d': (_, v): Solid[] => {
      const { x, y, r } = GEAR, top = DESK + 56 * MM;
      return [
        ...cables3d(gearPins, x - r + 0.4, y, DESK + 0.9, GEAR_WIRES),
        { cyl: [r - 0.2, 10 * MM], at: [x, y, DESK + 5 * MM], color: '#1c1c1e' },
        { cyl: [r - 0.25, 26 * MM], at: [x, y, DESK + 23 * MM], color: '#c9cdd2' },
        { cyl: [r, 20 * MM], at: [x, y, DESK + 46 * MM], color: '#b9bdc3' },
        { cyl: [2 * MM, 10 * MM], at: [x, y - 4 * MM, top + 5 * MM], color: '#8a8f96' },
        { prism: pointer(x, y - 4 * MM, 3.1, 90 - angle(v)), z: [top + 2.4, top + 2.9], color: '#d8b45a' },
      ];
    },
  },
} satisfies PartDef as PartDef);
for (const def of [stepper28, stepper17, gearmotor]) def.params = { model: modelParam(def.models!), ...def.params };

export const DRIVE_PANEL: PartDef[] = [stepper28, stepper17, gearmotor];
