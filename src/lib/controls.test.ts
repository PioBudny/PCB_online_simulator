import { describe, it, expect } from 'vitest';
import { PanelInput, controlAt, keypadKey, localPoint, operate, panelPoint } from './controls';
import { DESK, stepLinear, stepList, stepNice } from './parts/bench';
import { autoset } from './parts/scope';
import { Sweep, simulate } from './simulate';
import { fixtures, part } from './examples';
import { decode, encode } from './share';
import type { PartInst } from './circuit';
import type { View } from './parts/types';

const none: View = { i: [], v: {}, failed: false };
/** Clicks (or turns by `steps`) the control at panel point (x, y) of a part; returns its id. */
function press(inst: PartInst, x: number, y: number, steps = 0, v = none) {
  const c = controlAt(inst, [x, y]);
  if (c) operate(inst, c.id, steps, v);
  return c?.id;
}

describe('knob steps', () => {
  it('linear steps stay on the grid and in range', () => {
    expect(stepLinear(5, 3, 0.1, 0, 30)).toBe(5.3);
    expect(stepLinear(0.2, -5, 0.1, 0, 30)).toBe(0);
    expect(stepLinear(29.95, 2, 0.1, 0, 30)).toBe(30);
  });
  it('list steps go to the neighbors of the nearest value', () => {
    expect(stepList([1, 2, 5, 10], 2, 1)).toBe(5);
    expect(stepList([1, 2, 5, 10], 2.1, -1)).toBe(1);
    expect(stepList([1, 2, 5, 10], 10, 3)).toBe(10);
  });
  it('round log steps: 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8', () => {
    expect(stepNice(1000, 1, 0.1, 10000)).toBe(1200);
    expect(stepNice(1000, -1, 0.1, 10000)).toBe(800);
    expect(stepNice(1100, 1, 0.1, 10000)).toBe(1200);
    expect(stepNice(1100, -1, 0.1, 10000)).toBe(1000);
    expect(stepNice(100, 10, 0.1, 10000)).toBe(1000);
    expect(stepNice(10000, 1, 0.1, 10000)).toBe(10000);
    expect(stepNice(0.1, -1, 0.1, 10000)).toBe(0.1);
  });
});

describe('finding controls', () => {
  it('maps board and 3D points to panel points', () => {
    const inst = part('g', 'generator', 10, -20, {}, 1);
    // Rotated a quarter turn: the panel point (2, -1) lies at board (10 + 1, -20 + 2).
    expect(localPoint(inst, { x: 11, y: -18 })).toEqual([2, -1]);
    expect(panelPoint([3, 0.2, DESK + 4])).toEqual([3, -4]);
    expect(panelPoint([3, -2, DESK + 4])).toBeUndefined(); // the top or the back of the case
  });
  it('finds buttons by their box and knobs by their circle; other places have none', () => {
    const gen = part('g', 'generator', 0, 0);
    expect(controlAt(gen, [2, -1.1])?.id).toBe('wave:square');
    expect(controlAt(gen, [12.45, -4.0])?.id).toBe('turn');
    expect(controlAt(gen, [13.1, -3.3])?.id).toBe('turn'); // near the edge of the knob
    expect(controlAt(gen, [3, -3])).toBeUndefined(); // the display
    expect(controlAt(part('r', 'resistor', 0, 0), [0, 0])).toBeUndefined();
  });
});

describe('signal generator panel', () => {
  it('waveform keys, softkeys choosing what the knob sets, the knob', () => {
    const gen = part('g', 'generator', 0, 0, { waveform: 'sine', frequency: 1000 });
    expect(press(gen, 4, -1.1)).toBe('wave:triangle');
    expect(gen.p.waveform).toBe('triangle');
    press(gen, 12.45, -4, 1);
    expect(gen.p.frequency).toBe(1200);
    expect(press(gen, 8, -4.0)).toBe('knob:amplitude'); // the Ampl softkey
    press(gen, 12.45, -4, -2);
    expect(gen.p.amplitude).toBe(2.4);
    expect(gen.p.frequency).toBe(1200);
    press(gen, 8, -3.1); // Offset
    press(gen, 12.45, -4, 5);
    expect(gen.p.offset).toBe(3);
  });
  it('Output and PWR disconnect the output', () => {
    const c = structuredClone(fixtures.filter);
    const gen = c.parts.find((p) => p.id === 'gen')!;
    const at = (t: number) => simulate(c, t).pinV['osc.ch1'];
    expect(Math.max(at(0.002), at(0.007))).toBeGreaterThan(4.5); // square wave 0…5 V
    expect(press(gen, 9.5, -1.1)).toBe('output');
    expect(gen.p.output).toBe(0);
    expect(simulate(c, 0.007).pinV['osc.ch1']).toBeCloseTo(0, 6);
    press(gen, 9.5, -1.1);
    expect(press(gen, 6.8, -1.1)).toBe('power');
    expect(gen.p.power).toBe(0);
    expect(simulate(c, 0.007).pinV['osc.ch1']).toBeCloseTo(0, 6);
  });
});

describe('power supply panel', () => {
  it('V-SET and I-SET choose what the knob sets', () => {
    const psu = part('p', 'psu', 0, 0, { voltage: 5, iLimit: 0.5 });
    press(psu, 9.75, -4.55, 3);
    expect(psu.p.voltage).toBe(5.3);
    expect(press(psu, 7.8, -5.0)).toBe('adjust:iLimit');
    press(psu, 9.75, -4.55, 2);
    expect(psu.p.iLimit).toBe(0.52);
    press(psu, 9.75, -4.55, -60);
    expect(psu.p.iLimit).toBeCloseTo(0.082, 6); // 42 steps of 10 mA down to 0.1 A, then 18 of 1 mA
    expect(psu.p.voltage).toBe(5.3);
    press(psu, 7.8, -5.7); // V-SET
    press(psu, 9.75, -4.55, -100);
    expect(psu.p.voltage).toBe(0);
  });
  it('ON switches the output off and on, POWER the whole supply', () => {
    const c = structuredClone(fixtures.meters);
    const psu = c.parts.find((p) => p.id === 'psu')!;
    const led = () => Math.abs(simulate(c).partI.d?.[0] ?? 0); // no source on: nothing is simulated
    expect(led()).toBeGreaterThan(0.005);
    expect(press(psu, 10, -1.1)).toBe('output');
    expect(led()).toBeLessThan(1e-9);
    press(psu, 10, -1.1);
    expect(press(psu, 1.1, -1.1)).toBe('power');
    expect(led()).toBeLessThan(1e-9);
    press(psu, 1.1, -1.1);
    expect(led()).toBeGreaterThan(0.005);
  });
});

describe('oscilloscope panel', () => {
  // The controls are 2 to the right of where they were before the screen grew (R in scope.ts).
  it('channel keys, scale and position knobs, time base, trigger level', () => {
    const osc = part('o', 'scope', 0, 0, { vdiv1: 2, tdiv: 0.002, trigLevel: 1 });
    expect(press(osc, 14.9, -5.6)).toBe('ch2');
    expect(osc.p.cpl2).toBe('off');
    press(osc, 14.9, -5.6);
    expect(osc.p.cpl2).toBe('dc');
    press(osc, 13.3, -4.3, 1); // clockwise: finer
    expect(osc.p.vdiv1).toBe(1);
    press(osc, 13.3, -4.3, -2);
    expect(osc.p.vdiv1).toBe(5);
    press(osc, 16.9, -4.3, -1);
    expect(osc.p.tdiv).toBe(0.005);
    press(osc, 13.3, -6.65, 4);
    expect(osc.p.pos1).toBe(0.4);
    press(osc, 18.85, -6.65, 2); // 1/10 division of CH1 (5 V/div) a step: 0.5 V
    expect(osc.p.trigLevel).toBe(2);
  });
  it('RUN/STOP, SINGLE, trigger mode and FORCE', () => {
    const osc = part('o', 'scope', 0, 0);
    expect(press(osc, 17.4, -8.3)).toBe('run');
    expect(osc.p.run).toBe(0);
    expect(press(osc, 18.9, -8.3)).toBe('single');
    expect(osc.p).toMatchObject({ run: 1, trigMode: 'single', arm: 1 });
    expect(press(osc, 18.85, -5.6)).toBe('mode');
    expect(osc.p.trigMode).toBe('auto');
    expect(press(osc, 18.85, -4.85)).toBe('force');
    expect(osc.p.force).toBe(1);
  });
  it('AUTOSET fits a sine wave: scale, position, time base and trigger', () => {
    // 2 Vpp around 2.5 V at 100 Hz over 10 × 20 ms: 20 periods.
    const sine = Array.from({ length: 200 }, (_, k) => 2.5 + Math.sin(2 * Math.PI * 20 * (k / 200)));
    const flat = new Array(200).fill(9);
    const p = { ...part('o', 'scope', 0, 0, { tdiv: 0.02 }).p };
    const out = autoset(p, [sine, flat]);
    expect(out).toMatchObject({ vdiv1: 0.5, pos1: -4, tdiv: 0.005, trigSource: 0, run: 1, trigMode: 'auto', vdiv2: 5, pos2: 0 });
    expect(out.trigLevel as number).toBeCloseTo(2.5, 1);
    // The AUTOSET key does the same with the traces on the screen.
    const osc = part('o', 'scope', 0, 0, { tdiv: 0.02 });
    expect(press(osc, 16, -8.3, 0, { ...none, trace: [sine, flat] })).toBe('autoset');
    expect(osc.p.vdiv1).toBe(0.5);
  });
  it('FORCE starts a sweep that Normal mode would wait for', () => {
    const trig = { source: 0, edge: 'rising' as const, level: 100, mode: 'normal' as const, run: true, ac: [false], force: 0 };
    const s = new Sweep(0.01, 1, trig);
    for (let k = 0; k < 50; k++) s.sample(k * 1e-3, [1]);
    expect(s.status).toBe('wait');
    s.set({ ...trig, force: 1 });
    s.sample(0.051, [1]);
    expect(s.start).toBeCloseTo(0.051);
    expect(s.data[0].some(Number.isFinite)).toBe(true);
  });
});

describe('panel input', () => {
  it('one undo step for wheel steps close together and for each button press; a press on a knob does nothing', () => {
    let saved = 0;
    const input = new PanelInput(() => saved++, () => none);
    const psu = part('p', 'psu', 0, 0, { voltage: 5 });
    const knob = controlAt(psu, [9.75, -4.55])!;
    input.press(psu, knob); // knobs turn only with the wheel
    expect(psu.p.voltage).toBe(5);
    expect(saved).toBe(0);
    input.wheel(psu, knob, -100);
    input.wheel(psu, knob, -100);
    expect(psu.p.voltage).toBe(5.2);
    expect(saved).toBe(1);
    input.wheel(psu, knob, 100);
    expect(psu.p.voltage).toBeCloseTo(5.1);
    input.press(psu, controlAt(psu, [10, -1.1])!);
    expect(psu.p.output).toBe(0);
    expect(saved).toBe(2);
    // FORCE changes no setting worth undoing.
    const osc = part('o', 'scope', 0, 0);
    input.press(osc, controlAt(osc, [16.85, -4.85])!);
    expect(saved).toBe(2);
  });
});

describe('links', () => {
  it('keep the panel settings; older links get the defaults', () => {
    const c = structuredClone(fixtures.filter);
    Object.assign(c.parts[0].p, { output: 0, knob: 'offset' });
    expect(decode(encode(c)).parts[0].p).toMatchObject({ output: 0, power: 1, knob: 'offset' });
    const old = structuredClone(fixtures.filter);
    for (const p of old.parts) for (const k of ['output', 'power', 'knob', 'arm', 'force']) delete p.p[k];
    expect(decode(encode(old)).parts[0].p).toMatchObject({ output: 1, power: 1, knob: 'frequency' });
    expect(decode(encode(old)).parts[1].p).toMatchObject({ arm: 0, force: 0 });
  });
});

describe('keypads and the potentiometer rotor', () => {
  const type = (inst: PartInst, keys: string[]) => keys.forEach((k) => operate(inst, `key:${k}`, 0, none));
  it('the power supply takes a typed voltage (V) and current limit (A), ↵ sets what the knob adjusts', () => {
    const psu = part('s', 'psu', 0, 0);
    type(psu, ['1', '2', '.', '5', 'V']);
    expect(psu.p.voltage).toBe(12.5);
    type(psu, ['0', '.', '2', 'A']);
    expect(psu.p.iLimit).toBe(0.2);
    type(psu, ['9', '9', '↵']);
    expect(psu.p.voltage).toBe(30);
    type(psu, ['3', '⌫', '4', '↵']);
    expect([psu.p.voltage, psu.p.entry]).toEqual([4, '']);
  });
  it('the generator sets the selected setting; k means thousands', () => {
    const gen = part('g', 'generator', 0, 0);
    type(gen, ['2', '.', '5', 'k']);
    expect(gen.p.frequency).toBe(2500);
    operate(gen, 'knob:amplitude', 0, none);
    type(gen, ['4', '↵']);
    expect(gen.p.amplitude).toBe(2); // typed peak to peak
  });
  it('keys of the computer keyboard stand for keypad keys; Enter and Backspace only while typing', () => {
    const psu = part('s', 'psu', 0, 0);
    expect(keypadKey(psu, '7')).toBe('key:7');
    expect(keypadKey(psu, 'Enter')).toBeUndefined();
    operate(psu, 'key:7', 0, none);
    expect(keypadKey(psu, 'Enter')).toBe('key:↵');
    expect(keypadKey(psu, 'v')).toBe('key:V');
    expect(keypadKey(part('r', 'resistor', 0, 0), '7')).toBeUndefined();
  });
  it('the potentiometer turns by its rotor', () => {
    const pot = part('p', 'potentiometer', 0, 0);
    expect(press(pot, 1, -1.5, 4)).toBe('turn');
    expect(pot.p.position).toBe(0.6);
  });
});
