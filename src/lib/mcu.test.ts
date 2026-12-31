import { describe, it, expect, beforeAll } from 'vitest';
import { Sim } from './simulate';
import { PART } from './parts';
import { ARDUINO_EXAMPLES, PICO_EXAMPLES } from './parts/mcu';
import { diagnose } from './messages';
import { ReplReader, NUCLEO_FIRMWARE, PICO2_CHIP, PICO2_FIRMWARE, PICO_FIRMWARE, ready } from './mcu';
import { part } from './examples';
import { pinPositions, type Circuit } from './circuit';
import { holeAt } from './board';
import { clean } from './share';
import { BEHIND } from './place';
import { symbolOf } from './schematic/symbols';

// Node's file system, without Node's type definitions (the project has none).
const fs = (globalThis as unknown as { process: { getBuiltinModule(m: string): { readFileSync(p: string): Uint8Array } } }).process.getBuiltinModule('fs');
const fromDisk = async (path: string) => new Uint8Array(fs.readFileSync(`public/${path}`));

/** Runs the simulation until the boards' emulators are loaded (the circuit loads again then). */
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

/** Voltage of a board pin at times `ts` (s). */
function sample(sim: Sim, pin: string, ts: number[]) {
  return ts.map((t) => {
    sim.advance(t - sim.t, 100_000);
    return sim.read().pinV[pin];
  });
}

describe('microcontroller boards', () => {
  beforeAll(async () => {
    await ready('raspberry_pi_pico', fromDisk);
    await ready('raspberry_pi_pico2', fromDisk);
    await ready('nucleo_g0b1re', fromDisk);
  });

  it('the plug-in boards sit across the center channel with every pin in a hole', () => {
    for (const [type, at] of [['nano', part('n', 'nano', 2, 12)], ['pico', part('p', 'pico', 2, 12)], ['pico2', part('p', 'pico2', 2, 12)]] as const) {
      for (const p of pinPositions(at)) expect(holeAt(p.x, p.y), `${type}.${p.id}`).toBeDefined();
      const strips = pinPositions(at).map((p) => holeAt(p.x, p.y)!.strip);
      expect(new Set(strips).size).toBe(strips.length);
    }
  });

  it('Arduino Nano runs Blink: D13 goes high and low, and the serial monitor shows its greeting', async () => {
    const sim = await boot({ parts: [part('n', 'nano', 2, 12)], wires: [] });
    const v = sample(sim, 'n.d13', [0.25, 0.75, 1.25, 1.75]);
    expect(v.filter((x) => x > 4).length).toBe(2);
    expect(v.filter((x) => x < 0.5).length).toBe(2);
    expect(sim.serial.n).toContain('Blink started');
    expect(sim.pinModes('n').d13).toMatch(/^out-(high|low)$/);
  });

  it("the Pico's on-board LED (GP25) shows what the program sets", async () => {
    const sim = await boot({ parts: [part('p', 'pico', 2, 12, { script: 'from machine import Pin\nPin(25, Pin.OUT).value(1)\n' })], wires: [] });
    sim.advance(1.5, 100_000);
    expect(sim.read().state.p?.led).toBe(1);
  });

  it('5 V on a pin: too much for the Pico and for the analog pins of the Pico 2, not for its digital ones', async () => {
    const on = async (type: string, x: number, y: number) => {
      // From a 5 V supply, its minus on the board's GND; an empty program leaves the pins inputs.
      const c: Circuit = {
        parts: [part('p', type, 1, 12, { script: 'pass\n' }), part('u', 'psu', -12, BEHIND, { voltage: 5 })],
        wires: [
          { id: 'w', a: { x: 0, y: 0, on: 'u.pos' }, b: { x, y }, color: 'red' },
          { id: 'g', a: { x: 0, y: 0, on: 'u.neg' }, b: { x: 3, y: 3 }, color: 'black' },
        ],
      };
      const sim = await boot(c);
      sim.advance(0.1, 100_000);
      return diagnose(c, sim.read()).map((m) => m.text).join();
    };
    expect(await on('pico', 20, 14)).toContain('GP15, but its pins take at most 3.3 V');
    expect(await on('pico2', 20, 14)).toBe('');
    expect(await on('pico2', 10, 3)).toContain('GP26, but its analog pins take at most 3.3 V');
  });

  it('a new program (traffic lights) restarts the Nano with it', async () => {
    const c: Circuit = { parts: [part('n', 'nano', 2, 12)], wires: [] };
    const sim = await boot(c);
    sim.advance(0.3, 100_000);
    c.parts[0].p = { ...c.parts[0].p, hex: ARDUINO_EXAMPLES.find((e) => e.id === 'traffic')!.hex! };
    sim.load(c);
    sim.advance(0.5, 100_000);
    expect(sim.read().pinV['n.d2']).toBeGreaterThan(4);
    expect(sim.read().pinV['n.d4']).toBeLessThan(0.5);
  });

  it('Raspberry Pi Pico runs a MicroPython program: GP15 blinks and print() reaches the serial monitor', async () => {
    const sim = await boot({ parts: [part('p', 'pico', 2, 12)], wires: [] });
    const v = sample(sim, 'p.gp15', [0.3, 0.55, 0.8, 1.05, 1.3, 1.55]);
    expect(v.some((x) => x > 3)).toBe(true);
    expect(v.some((x) => x < 0.3)).toBe(true);
    expect(sim.serial.p).toBe('Blink started\r\n');
  });

  it('a Python error shows in the serial monitor', async () => {
    const sim = await boot({ parts: [part('p', 'pico', 2, 12, { script: 'print(1/0)\n' })], wires: [] });
    sim.advance(1, 100_000);
    expect(sim.serial.p).toContain('ZeroDivisionError');
  });

  it('typed serial input reaches the program (Pico echo example)', async () => {
    const sim = await boot({ parts: [part('p', 'pico', 2, 12, { script: PICO_EXAMPLES.find((e) => e.id === 'serial')!.src })], wires: [] });
    sim.advance(0.5, 100_000);
    sim.sendSerial('p', 'abc\r');
    sim.advance(0.5, 100_000);
    expect(sim.serial.p).toContain('1 : ABC');
  });

  const pico2 = (script: string): Circuit => ({ parts: [part('p', 'pico2', 2, 12, { script })], wires: [] });

  it('Pico 2: runs on an RP2350 with its on-board LED, floating-point numbers, serial input and errors', async () => {
    const sim = await boot(pico2(`import sys, math
from machine import Pin
Pin(25, Pin.OUT).value(1)
print(sys.implementation._machine)
print(1.5 * 3, 1.0, -0.5, 1 / 3, 2 ** 0.5, math.sin(1), round(2.675, 2), int(1e6), 7.5 // 2, float('1e-5'), 123456.0)
print(input().upper())
print(1/0)
`));
    sim.advance(0.6, 100_000);
    expect(sim.read().state.p?.led).toBe(1);
    sim.sendSerial('p', 'abc\r');
    sim.advance(0.3, 100_000);
    expect(sim.serial.p).toContain('Raspberry Pi Pico2 with RP2350');
    expect(sim.serial.p).toContain('4.5 1.0 -0.5 0.33333334 1.4142135 0.841471 2.68 1000000 3.0 1e-05 123456.0');
    expect(sim.serial.p).toMatch(/ABC[\s\S]*ZeroDivisionError/);
  });

  it('Pico 2: PWM has the set frequency and duty, also after a change, and time passes at the right speed', async () => {
    const sim = await boot(pico2('from machine import Pin, PWM\nimport time\np = PWM(Pin(15), freq=100, duty_u16=16384)\ntime.sleep(0.5)\np.duty_u16(49152)\nt = time.ticks_ms()\ntime.sleep(0.25)\nprint(time.ticks_diff(time.ticks_ms(), t))\n'));
    const duty = (from: number) => {
      const high = sample(sim, 'p.gp15', Array.from({ length: 200 }, (_, k) => from + (k + 1) * 0.0005)).map((x) => x > 1.65);
      expect(high.filter((h, k) => k && h && !high[k - 1]).length).toBeGreaterThanOrEqual(9);
      return high.filter(Boolean).length / high.length;
    };
    sim.advance(0.3, 100_000);
    expect(duty(sim.t)).toBeCloseTo(0.25, 1);
    sim.advance(0.5, 100_000);
    expect(duty(sim.t)).toBeCloseTo(0.75, 1);
    expect(sim.serial.p).toMatch(/^25[01]\r\n/);
  });

  it('Pico 2: a long program arrives whole, and a new one restarts the board', async () => {
    const c = pico2(`${'# a comment that makes the program long\n'.repeat(200)}print("end")\n`);
    const sim = await boot(c);
    sim.advance(1, 100_000);
    expect(sim.serial.p).toBe('end\r\n');
    c.parts[0].p = { script: 'print("next")\n' };
    sim.load(c);
    sim.advance(0.6, 100_000);
    expect(sim.serial.p).toContain('next');
  });

  const nucleo = (script: string, p = {}): Circuit => ({ parts: [part('n', 'nucleo', 2, -6, { script, ...p })], wires: [] });

  it('NUCLEO-G0B1RE: PWM has the set frequency and duty, print() and errors reach the serial monitor', async () => {
    const sim = await boot(nucleo('from machine import Pin, PWM\nPWM(Pin("D9"), freq=100, duty_u16=16384)\nprint("on")\nprint(1/0)\n'));
    sim.advance(0.6, 100_000);
    const t0 = sim.t;
    const v = sample(sim, 'n.d9', Array.from({ length: 200 }, (_, k) => t0 + (k + 1) * 0.0005));
    const high = v.map((x) => x > 1.65);
    expect(high.filter(Boolean).length / high.length).toBeCloseTo(0.25, 1);
    expect(high.filter((h, k) => k && h && !high[k - 1]).length).toBeGreaterThanOrEqual(9);
    expect(sim.serial.n).toMatch(/^on\r\n[\s\S]*ZeroDivisionError/);
  });

  it('NUCLEO-G0B1RE: serial input, its supply pins, and the reset button', async () => {
    const c = nucleo('print("start")\nwhile True:\n    print(input().upper())\n');
    const sim = await boot(c);
    sim.advance(0.6, 100_000);
    sim.sendSerial('n', 'abc\r');
    sim.advance(0.3, 100_000);
    expect(sim.serial.n).toContain('ABC');
    const { pinV } = sim.read();
    expect([pinV['n.3v3'], pinV['n.ioref'], pinV['n.5v'], pinV['n.gnd3']].map((x) => +x.toFixed(1))).toEqual([3.3, 3.3, 5, 0]);
    c.parts[0].p.b2 = 1;
    sim.load(c);
    sim.advance(0.1, 100_000);
    expect(sim.read().pinV['n.nrst']).toBeLessThan(0.5);
  });

  it('programs survive a link round trip', () => {
    const c = clean(JSON.parse(JSON.stringify({ parts: [part('n', 'nano', 2, 12, { hex: ':00000001FF\n', src: 'x', program: 'mine' })], wires: [] })));
    expect(c.parts[0].p).toMatchObject({ hex: ':00000001FF\n', src: 'x', program: 'mine' });
  });

  it('every pin has a place on the schematic symbol', () => {
    for (const type of ['nano', 'pico', 'pico2', 'nucleo']) {
      const sym = symbolOf(type);
      const shown = new Set([...Object.keys(sym.pins), ...(sym.merge ?? []).flat()]);
      for (const p of PART[type].pins) expect(shown.has(p.id), `${type}.${p.id}`).toBe(true);
    }
  });

  it('ReplReader keeps only the program output', () => {
    const r = new ReplReader();
    expect(r.push('MicroPython v1\r\n>>> \r\nraw REPL; CTRL-B to exit\r\n>')).toBe('');
    expect(r.push('OKhello\r\n')).toBe('hello\r\n');
    expect(r.push('\x04Traceback\x04>')).toBe('Traceback');
  });

  it('the firmware file is in place', async () => {
    for (const f of [PICO_FIRMWARE, PICO2_FIRMWARE, PICO2_CHIP, NUCLEO_FIRMWARE]) expect((await fromDisk(f)).length).toBeGreaterThan(100_000);
  });

  it('a program that never rests does not take more than its part of a frame: time passes more slowly', async () => {
    const sim = await boot({ parts: [part('p', 'pico2', 2, 12, { script: 'print("on")\nwhile True:\n    pass\n' })], wires: [] });
    sim.advance(0.6, 100_000);
    expect(sim.serial.p).toBe('on\r\n');
    const t = sim.t;
    sim.missed = 0;
    sim.advance(1, 1000, 1);
    expect(sim.t - t).toBeLessThan(0.5);
    expect(sim.t - t + sim.missed).toBeCloseTo(1);
  });
});
