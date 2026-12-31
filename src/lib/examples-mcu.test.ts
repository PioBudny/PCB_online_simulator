// The microcontroller circuits of the Circuits menu light their LEDs with the programs they come with. (No parts
// overlapping: place.test.ts; no diagnostics: messages.test.ts.)
import { describe, it, expect, beforeAll } from 'vitest';
import { Sim } from './simulate';
import { ready } from './mcu';
import type { Circuit } from './circuit';
import { holeAt, useBoards } from './board';
import { MCU_EXAMPLES, nanoBlink, nanoButton, nanoTraffic, nucleoButton, nucleoDimmer, nucleoOnboard, nucleoTraffic, picoBlink, picoButton, picoDimmer } from './examples-mcu';

const fs = (globalThis as unknown as { process: { getBuiltinModule(m: string): { readFileSync(p: string): Uint8Array } } }).process.getBuiltinModule('fs');
const fromDisk = async (path: string) => new Uint8Array(fs.readFileSync(`public/${path}`));

async function boot(c: Circuit) {
  const sim = new Sim();
  sim.load(c);
  await ready('arduino_nano');
  await ready('raspberry_pi_pico', fromDisk);
  await ready('raspberry_pi_pico2', fromDisk);
  await ready('nucleo_g0b1re', fromDisk);
  await new Promise((r) => setTimeout(r, 0));
  return sim;
}
/** Which LEDs carry current at times `ts` (s). */
async function lit(c: Circuit, ids: string[], ts: number[]) {
  const sim = await boot(c);
  return ts.map((t) => {
    sim.advance(t - sim.t, 100_000);
    const r = sim.read();
    return ids.map((id) => (r.partI[id]?.[0] ?? 0) > 0.002);
  });
}

describe('microcontroller circuits', () => {
  beforeAll(async () => {
    await ready('raspberry_pi_pico', fromDisk);
    await ready('raspberry_pi_pico2', fromDisk);
    await ready('nucleo_g0b1re', fromDisk);
  });

  it('each one loads', () => {
    for (const ex of MCU_EXAMPLES) expect(ex.circuit().parts.length).toBeGreaterThan(0);
  });

  it('Nano blink and the plain C program: the LED goes on and off', async () => {
    for (const c of [nanoBlink(), nanoBlink('c_blink')]) {
      const seen = (await lit(c, ['d1'], [0.25, 0.75, 1.25, 1.75])).map(([d]) => d);
      expect(seen.some(Boolean) && seen.some((d) => !d)).toBe(true);
    }
  });

  it('Nano traffic lights: red first, green later', async () => {
    const [start, later] = await lit(nanoTraffic(), ['dr', 'dy', 'dg'], [0.5, 4]);
    expect(start).toEqual([true, false, false]);
    expect(later[2] || later[1]).toBe(true);
  });

  it('Nano button: the LED is on only while the button is pressed', async () => {
    const c = nanoButton();
    const off = (await lit(c, ['d1'], [0.3]))[0][0];
    c.parts.find((p) => p.id === 's')!.p.pressed = 1;
    const on = (await lit(c, ['d1'], [0.3]))[0][0];
    expect([off, on]).toEqual([false, true]);
  });

  it.each(['pico', 'pico2'] as const)('%s blink, button and potentiometer', async (type) => {
    const seen = (await lit(picoBlink('blink', type), ['d1'], [0.3, 0.55, 0.8, 1.05])).map(([d]) => d);
    expect(seen.some(Boolean) && seen.some((d) => !d)).toBe(true);
    const c = picoButton(type);
    c.parts.find((p) => p.id === 's')!.p.pressed = 1;
    expect((await lit(c, ['d1'], [0.6]))[0][0]).toBe(true);
    const sim = await boot(picoDimmer(type));
    sim.advance(1, 100_000);
    expect(sim.serial.pico).toMatch(/GP26 = 1\.6\d? V/);
  }, 30_000);

  it("NUCLEO: the blue button makes its LED blink faster", async () => {
    const c = nucleoOnboard();
    const sim = await boot(c);
    const flips = (from: number) => {
      let n = 0, was = -1;
      for (let t = from; t < from + 1; t += 0.02) {
        sim.advance(t - sim.t, 100_000);
        const led = sim.read().state.nucleo!.led as number;
        if (was >= 0 && led !== was) n++;
        was = led;
      }
      return n;
    };
    const slow = flips(0.4);
    for (const b1 of [1, 0, 1, 0]) {
      c.parts[0].p.b1 = b1;
      sim.load(c);
      sim.advance(0.1, 100_000);
    }
    expect(sim.serial.nucleo).toContain('speed 3');
    expect(flips(sim.t + 0.6)).toBeGreaterThan(slow + 4);
  }, 30_000);

  it('NUCLEO button, potentiometer and traffic lights', async () => {
    const b = nucleoButton();
    const off = (await lit(b, ['d1'], [0.6]))[0][0];
    b.parts.find((p) => p.id === 's')!.p.pressed = 1;
    expect([off, (await lit(b, ['d1'], [0.6]))[0][0]]).toEqual([false, true]);

    const sim = await boot(nucleoDimmer());
    sim.advance(1, 100_000);
    expect(sim.serial.nucleo).toMatch(/A0 = 1\.6\d? V/);

    const [start, later] = await lit(nucleoTraffic(), ['dr', 'dy', 'dg'], [0.6, 3]);
    expect(start).toEqual([true, false, false]);
    expect(later[2]).toBe(true);
  }, 30_000);

  it('every wire end is in a hole or on a terminal', () => {
    for (const ex of MCU_EXAMPLES) {
      const c = ex.circuit();
      useBoards(c.boards);
      for (const w of c.wires) for (const e of [w.a, w.b]) expect(e.on || holeAt(e.x, e.y), `${ex.name}: ${w.id}`).toBeTruthy();
    }
  });
});
