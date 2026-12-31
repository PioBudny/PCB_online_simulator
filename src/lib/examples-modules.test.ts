// The ready-made circuits with the newer modules, run for a moment.
import { beforeAll, describe, expect, it } from 'vitest';
import { holeAt } from './board';
import { MODULE_EXAMPLES, buck, keypadMatrix, picoMatrix, picoTft, ring, stepperMotor, tftClock } from './examples-modules';
import { boot, bootBoards, set, until } from './testbench';

beforeAll(() => bootBoards('arduino_nano', 'raspberry_pi_pico', 'raspberry_pi_pico2'));

describe('examples with modules', () => {
  it('every wire end is in a hole or on a terminal', async () => {
    for (const ex of [...MODULE_EXAMPLES.map((e) => e.circuit()), buck()]) {
      await boot(ex);
      for (const w of ex.wires) for (const e of [w.a, w.b]) expect(e.on || holeAt(e.x, e.y), w.id).toBeTruthy();
    }
  }, 30_000);
  it('LM2596: 5 V from 12 V, and the LED is lit', async () => {
    const sim = await boot(buck());
    until(sim, () => false, 0.1);
    const v = sim.read().pinV;
    expect(Math.abs(v['mv.red'] - v['mv.com'] - 5)).toBeLessThan(0.2);
  }, 30_000);
  it.each([['Nano', ring, 16], ['Pico', picoMatrix, 64]] as const)('%s: every addressable LED shines in its color', async (_, make, n) => {
    const sim = await boot((make as () => ReturnType<typeof ring>)());
    until(sim, () => false, 0.6);
    const s = sim.read().screens!.leds;
    if (s.kind !== 'leds') throw new Error();
    const lit = Array.from({ length: n }, (_, k) => [...s.rgb.subarray(3 * k, 3 * k + 3)].join());
    expect(lit.filter((c) => c !== '0,0,0')).toHaveLength(n);
    expect(new Set(lit).size).toBeGreaterThan(8);
  }, 30_000);
  it('the stepper motor turns, the pressed key comes up on the matrix', async () => {
    const sim = await boot(stepperMotor());
    until(sim, () => false, 1);
    expect(Math.abs(sim.read().state.step.angle)).toBeGreaterThan(60);
    const c = keypadMatrix(), pad = await boot(c);
    const dots = () => { const s = pad.read().screens!.matrix; return s.kind === 'leds' ? s.rgb.filter(Boolean).length : 0; };
    until(pad, () => false, 0.2), set(pad, c, 'keys', { key: '1' }), until(pad, () => false, 0.4);
    expect(pad.serial.nano.trim()).toBe('1');
    expect(dots()).toBeGreaterThan(0);
  }, 30_000);
  it.each([['Nano', tftClock], ['Pico', picoTft]] as const)('%s: a picture on the color display', async (_, make) => {
    const sim = await boot((make as typeof tftClock)());
    until(sim, () => false, 1.5);
    const s = sim.read().screens!.tft;
    if (s.kind !== 'tft') throw new Error();
    expect(s.on && s.light > 0.7).toBe(true);
    expect(new Set(Array.from({ length: 128 * 160 }, (_, k) => s.rgb.subarray(3 * k, 3 * k + 3).join())).size).toBeGreaterThan(2);
  }, 30_000);
});
