// Quartz crystals: exact clocks of the CD4060 and of a gate, and what the messages say.
import { describe, expect, it } from 'vitest';
import type { Circuit } from './circuit';
import { diagnose } from './messages';
import type { Params } from './parts/types';
import type { Sim } from './simulate';
import { bench, boot, set } from './testbench';
import { readyCircuit } from './testboard';

/** Rising edges of a pin during `s` seconds, and the time between the first and the last. */
const edges = (sim: Sim, pin: string, s: number, step: number) => {
  let was = true, n = 0, first = 0, last = 0;
  for (const end = sim.t + s; sim.t < end - step / 2; ) {
    sim.advance(step, 1e6);
    const high = sim.read().pinV[pin] > 2.5;
    if (high && !was) n++ ? (last = sim.t) : (first = sim.t);
    was = high;
  }
  return { n, period: (last - first) / (n - 1) };
};
const texts = (c: Circuit, sim: Sim) => diagnose(c, sim.read()).filter((m) => m.part === 'x').map((m) => m.text);
const counter = (p: Params, out: string, more: string[] = []) => bench({ v: ['psu', { voltage: 5 }], u: ['cd4060'], x: ['crystal', p], r: ['resistor', { resistance: 10e3 }] }, ['v.pos u.16', `v.neg u.8${more.length ? '' : ' u.12'} r.b`, 'u.10 x.a', 'u.11 x.b', `u.${out} r.a`, ...more]);

describe('crystal with a CD4060', () => {
  it('example: Q14 is exactly 2 Hz, without messages', async () => {
    const c = readyCircuit('Watch crystal blinks'), sim = await boot(c);
    const { n, period } = edges(sim, 'u.3', 2.2, 0.005);
    expect(n).toBeGreaterThanOrEqual(4);
    expect(Math.abs(period - 0.5)).toBeLessThan(0.004);
    expect(diagnose(c, sim.read()).map((m) => m.text)).toEqual([]);
  }, 60_000);
  it('example: one count a second', async () => {
    const c = readyCircuit('Seconds counted'), sim = await boot(c);
    const { n, period } = edges(sim, 'ff.1', 4.2, 0.01);
    expect(n).toBeGreaterThanOrEqual(3);
    expect(Math.abs(period - 1)).toBeLessThan(0.02);
    expect(sim.read().failed.size).toBe(0);
    expect(diagnose(c, sim.read()).map((m) => m.text)).toEqual([]);
  }, 60_000);
  it('Q4 of the watch crystal is 2048 Hz', async () => {
    const c = counter({ model: '32.768 kHz' }, '7'), sim = await boot(c);
    const { period } = edges(sim, 'u.7', 0.02, 2e-5);
    expect(Math.abs(period * 2048 - 1)).toBeLessThan(0.01);
    expect(texts(c, sim).join()).toContain('does not start without a resistor');
    expect(diagnose(c, sim.read()).filter((m) => m.part === 'u' && m.text.includes('nothing sets'))).toEqual([]);
  }, 60_000);
  it('reset high: no clock', async () => {
    const c = counter({ model: '32.768 kHz' }, '7', ['v.pos u.12']), sim = await boot(c);
    expect(edges(sim, 'u.7', 0.01, 5e-5).n).toBe(0);
  });
  it('4.194304 MHz: Q14 is 256 Hz, but Q4 is too fast', async () => {
    const slow = counter({ model: '4.194304 MHz' }, '3'), sim = await boot(slow);
    expect(Math.abs(edges(sim, 'u.3', 0.05, 1e-4).period * 256 - 1)).toBeLessThan(0.01);
    const fast = counter({ model: '4.194304 MHz' }, '7');
    expect(texts(fast, await boot(fast)).join()).toContain('pin 7 of the CD4060 changes too fast');
  }, 60_000);
  it('its clock goes on when something else is changed', async () => {
    const c = readyCircuit('Watch crystal blinks'), sim = await boot(c);
    sim.advance(0.4, 1e6);
    set(sim, c, 'r', { resistance: 2000 });
    const { period } = edges(sim, 'u.3', 1.4, 0.005);
    expect(Math.abs(period - 0.5)).toBeLessThan(0.006);
  }, 60_000);
});

describe('crystal elsewhere', () => {
  const gate = (model: string) => bench({ v: ['psu', { voltage: 5 }], u: ['74hc04'], x: ['crystal', { model }] }, ['v.pos u.14', 'v.neg u.7 u.5 u.9 u.11 u.13', 'u.1 x.a', 'u.2 x.b u.3']);
  it('across an inverter it gives a square wave; a fast one only a message', async () => {
    const c = gate('32.768 kHz'), sim = await boot(c);
    expect(Math.abs(edges(sim, 'u.4', 0.0004, 3e-6).period * 32768 - 1)).toBeLessThan(0.05);
    const fast = gate('16 MHz');
    expect(texts(fast, await boot(fast)).join()).toContain('too fast to be shown');
  }, 60_000);
  it('alone it does nothing, and the messages say what it needs', async () => {
    const c = bench({ x: ['crystal'] }, []);
    expect(texts(c, await boot(c)).join()).toContain('no chip keeps it vibrating');
  });
});
