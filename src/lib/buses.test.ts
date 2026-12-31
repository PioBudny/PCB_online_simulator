// The buses of the four microcontroller boards (SPI, 1-Wire, the serial port, PIO; I²C: displays.test.ts) and what
// is on them in the example circuits: a shift register, thermometers, another board, the servo and the sensors.
import { beforeAll, describe, expect, it } from 'vitest';
import { ready } from './mcu';
import type { Circuit } from './circuit';
import { crc8 } from './sensors';
import { Sim, cut, diagnose, on, readyCircuit, type Board } from './testboard';

const fs = (globalThis as unknown as { process: { getBuiltinModule(m: string): { readFileSync(p: string): Uint8Array } } }).process.getBuiltinModule('fs');
const fromDisk = async (path: string) => new Uint8Array(fs.readFileSync(`public/${path}`));
const boot = async (c: Circuit) => {
  const sim = new Sim();
  sim.load(c);
  await new Promise((r) => setTimeout(r, 0));
  return sim;
};
const until = (sim: Sim, done: () => boolean, most: number, step = 0.05) => {
  while (sim.t < most && !done()) sim.advance(step, 1e6);
};
const said = (sim: Sim) => Object.values(sim.serial).join('');
/** Runs until the board has said something like `what`. */
const hear = (sim: Sim, what: RegExp, most = 6) => {
  until(sim, () => what.test(said(sim)), most);
  expect(said(sim)).toMatch(what);
};
const set = (sim: Sim, c: Circuit, id: string, p: object) => (Object.assign(c.parts.find((x) => x.id === id)!.p, p), sim.load(c));
const lights = (sim: Sim, id: string) => (sim.read().partI[id]?.[0] ?? 0) > 0.001;
const ALL: Board[] = ['nano', 'pico', 'pico2', 'nucleo'];

describe('buses and what is on them', () => {
  beforeAll(async () => {
    for (const k of ['arduino_nano', 'raspberry_pi_pico', 'raspberry_pi_pico2', 'nucleo_g0b1re'] as const) await ready(k, fromDisk);
  });

  it.each(ALL)('%s, SPI: the 74HC595 lights one LED after another', async (b) => {
    const c = on(b, '74HC595');
    const sim = await boot(c);
    const order: number[] = [];
    until(sim, () => {
      const now = Array.from({ length: 8 }, (_, k) => k).filter((k) => lights(sim, `d${k}`));
      if (now.length === 1 && now[0] !== order.at(-1)) order.push(now[0]);
      return order.length > 9;
    }, 6, 0.02);
    expect(order.join('')).toMatch(/01234567/);
    expect(diagnose(c, sim.read()).map((m) => m.text)).toEqual([]);
  }, 60_000);

  it.each(ALL)('%s, 1-Wire: finds both thermometers and reads them', async (b) => {
    const c = on(b, 'two DS18B20');
    const sim = await boot(c);
    hear(sim, /Found: 2/);
    hear(sim, /(21\.00 C +36\.50 C|36\.50 C +21\.00 C)/, 8);
    set(sim, c, 't1', { temp: -10.5 });
    hear(sim, /-10\.50 C/, sim.t + 4);
  }, 60_000);
  it('1-Wire without the pull-up resistor: no answer, and says why', async () => {
    const c = on('nano', 'two DS18B20');
    cut(c, 'r.a'), cut(c, 'r.b');
    c.parts = c.parts.filter((p) => p.id !== 'r');
    const sim = await boot(c);
    hear(sim, /Found: 0/);
    expect(diagnose(c, sim.read()).map((m) => m.text).join()).toMatch(/pull-up/);
  }, 30_000);
  it('checksum of 1-Wire numbers', () => expect(crc8([0x02, 0x1c, 0xb8, 0x01, 0, 0, 0])).toBe(0xa2));

  it('UART: the Nano sets the brightness of the Pico’s LED', async () => {
    const c = readyCircuit('Arduino Nano and Raspberry');
    const sim = await boot(c);
    hear(sim, /got [45]\d\d/);
    set(sim, c, 'pot', { position: 0.9 });
    hear(sim, /got (9|10)\d\r?\n/, sim.t + 3);
    expect(sim.serial.nano ?? '').not.toBe('');
  }, 60_000);
  it('UART: the Pico 2 switches the NUCLEO’s LED and hears the answer', async () => {
    const c = readyCircuit('Raspberry Pi Pico 2 and STM32');
    const sim = await boot(c);
    sim.advance(1.5, 1e6);
    expect(lights(sim, 'd1')).toBe(false);
    set(sim, c, 's', { pressed: 1 });
    until(sim, () => lights(sim, 'd1'), 4);
    expect(lights(sim, 'd1')).toBe(true);
    hear(sim, /LED is on/, sim.t + 2);
  }, 60_000);

  it.each(['pico', 'pico2'] as const)('%s, PIO blinks the LED while the program counts', async (b) => {
    const sim = await boot(on(b, 'PIO'));
    const flips: number[] = [];
    let was = false;
    until(sim, () => {
      const now = lights(sim, 'd1');
      if (now !== was) flips.push(sim.t), (was = now);
      return flips.length > 4;
    }, 6, 0.01);
    // 994 instructions of 0.4 ms.
    for (let k = 2; k < 5; k++) expect(Math.abs(flips[k] - flips[k - 1] - 0.3976)).toBeLessThan(0.03);
    expect(said(sim)).toContain('the processor counts: 2');
  }, 60_000);

  it.each(ALL)('%s, servo: follows the potentiometer', async (b) => {
    const c = on(b, 'potentiometer turns a servo');
    const sim = await boot(c);
    const angle = () => sim.read().state.servo?.angle ?? -1;
    sim.advance(2.5, 1e6);
    expect(Math.abs(angle() - 90)).toBeLessThan(7);
    set(sim, c, 'pot', { position: 0.9 });
    sim.advance(0.8, 1e6);
    const high = angle();
    set(sim, c, 'pot', { position: 0.1 });
    sim.advance(0.8, 1e6);
    const ends = [high, angle()].sort((a, b) => a - b);
    expect(ends[0]).toBeLessThan(25), expect(ends[1]).toBeGreaterThan(148);
    expect(diagnose(c, sim.read()).map((m) => m.text)).toEqual([]);
  }, 60_000);

  it.each(['nano', 'pico', 'nucleo'] as const)('%s, distance sensor', async (b) => {
    const c = on(b, 'distance');
    const sim = await boot(c);
    hear(sim, /(19|20)\.\d cm/);
    expect(lights(sim, 'd1')).toBe(false);
    set(sim, c, 'dist', { distance: 8 });
    hear(sim, /\b[78]\.\d cm/, sim.t + 1.5);
    sim.advance(0.05, 1e6);
    expect(lights(sim, 'd1')).toBe(true);
    set(sim, c, 'dist', { distance: 440 });
    hear(sim, /nothing in range/, sim.t + 1.5);
    expect(diagnose(c, sim.read()).map((m) => m.text)).toEqual([]);
  }, 60_000);
  it.each(['nano', 'pico', 'nucleo'] as const)('%s, DHT22', async (b) => {
    const c = on(b, 'temperature and humidity');
    const sim = await boot(c);
    hear(sim, /21\.5 C +45 %/, 5);
    set(sim, c, 'dht', { temp: -7 });
    hear(sim, /-7\.0 C/, sim.t + 5);
  }, 60_000);
  it.each(['nano', 'pico', 'nucleo'] as const)('%s, BMP280', async (b) => {
    const c = on(b, 'pressure and');
    const sim = await boot(c);
    hear(sim, /101[23]\.\d hPa +2[01]\.\d C +-?\d+ m/, 4);
    set(sim, c, 'bmp', { pressure: 900 });
    hear(sim, /(899\.9|900\.\d) hPa +2[01]\.\d C +98\d m/, sim.t + 2);
  }, 60_000);
  it.each(['nano', 'pico'] as const)('%s, BME280', async (b) => {
    const c = on(b, 'pressure, temperature');
    const sim = await boot(c);
    hear(sim, /101[23]\.\d hPa +2[01]\.\d C +4[456] %/, 4);
    set(sim, c, 'bmp', { humidity: 82, temp: -5 });
    hear(sim, /101[23]\.\d hPa +-[45]\.\d C +8[123] %/, sim.t + 2);
  }, 60_000);
  it.each(['nano', 'pico', 'nucleo'] as const)('%s, motion sensor', async (b) => {
    const c = on(b, 'motion');
    const sim = await boot(c);
    sim.advance(1.5, 1e6);
    expect(lights(sim, 'd1')).toBe(false);
    set(sim, c, 'pir', { motion: 1 });
    sim.advance(0.3, 1e6);
    expect(lights(sim, 'd1')).toBe(true);
    set(sim, c, 'pir', { motion: 0 });
    sim.advance(0.5, 1e6);
    expect(lights(sim, 'd1')).toBe(true);
    sim.advance(b === 'pico' ? 1.7 : 2.7, 1e6);
    expect(lights(sim, 'd1')).toBe(false);
    expect(diagnose(c, sim.read()).map((m) => m.text)).toEqual([]);
  }, 60_000);
});
