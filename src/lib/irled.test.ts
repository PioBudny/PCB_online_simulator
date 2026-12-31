// An infrared LED sends to a receiver: only light with a carrier of 38 kHz, from an LED that conducts.
import { beforeAll, describe, expect, it } from 'vitest';
import { bench, boot, bootBoards, hear, sketch, until } from './testbench';
import type { Params } from './parts/types';
import { nanoInfrared } from './examples-mcu';
import type { Sim } from './simulate';

beforeAll(() => bootBoards('arduino_nano', 'raspberry_pi_pico'));

const said = (sim: Sim) => Object.values(sim.serial).join('');
const wait = (sim: Sim, s: number) => until(sim, () => false, sim.t + s, 0.02);
const nano = async (send: string): Promise<[string, Params]> => {
  const src = `#include <IRremote.hpp>
void setup() { Serial.begin(115200); IrReceiver.begin(2); IrSender.begin(3); delay(100); Serial.println("go"); ${send} }
void loop() { if (IrReceiver.decode()) { Serial.print("ir "); Serial.print(IrReceiver.decodedIRData.command); Serial.println(IrReceiver.decodedIRData.flags ? "r" : ";"); IrReceiver.resume(); } }`;
  return ['nano', { hex: await sketch(src), src }];
};
const direct = ['mcu.d3 r.a', 'r.b led.a', 'led.k mcu.gnd'];
const run = async (send: string, wires = direct) => {
  const c = bench({ mcu: await nano(send), ir: ['infrared'], r: ['resistor', { resistance: 220 }], rb: ['resistor', { resistance: 1000 }], q: ['transistor'], led: ['irled'] }, ['mcu.5v ir.vcc', 'mcu.gnd ir.gnd', 'mcu.d2 ir.out', ...wires]);
  const sim = await boot(c);
  hear(sim, /go/);
  wait(sim, 0.4);
  return said(sim);
};

describe('infrared LED', () => {
  it('sends a NEC frame and its repeat to the receiver', async () => {
    expect((await run('IrSender.sendNEC(0, 90, 1);')).match(/ir \d+[r;]/g)).toEqual(['ir 90;', 'ir 90r']);
  }, 60_000);

  it('sends through a transistor', async () => {
    expect(await run('IrSender.sendNEC(0, 7, 0);', ['mcu.d3 rb.a', 'rb.b q.b', 'q.e mcu.gnd', 'mcu.5v r.a', 'r.b led.a', 'led.k q.c'])).toContain('ir 7;');
  }, 60_000);

  it('a program with tone() of 38 kHz is received, one of 1 kHz or a steady light is not', async () => {
    const light = (f: string) => `${f}; delay(30); noTone(3); digitalWrite(3, LOW);`;
    const level = async (on: string) => {
      const src = `void setup() { Serial.begin(115200); pinMode(3, OUTPUT); delay(100); Serial.println("go"); ${light(on)} }
void loop() { static int was = 1; int now = digitalRead(2); if (now != was) { was = now; Serial.print("out "); Serial.println(now); } }`;
      const c = bench({ mcu: ['nano', { hex: await sketch(src), src }], ir: ['infrared'], r: ['resistor', { resistance: 220 }], led: ['irled'] }, ['mcu.5v ir.vcc', 'mcu.gnd ir.gnd', 'mcu.d2 ir.out', ...direct]);
      const sim = await boot(c);
      hear(sim, /go/);
      wait(sim, 0.2);
      return said(sim).match(/out \d/g);
    };
    expect(await level('tone(3, 38000)')).toEqual(['out 0', 'out 1']);
    expect(await level('tone(3, 1000)')).toBeNull();
    expect(await level('digitalWrite(3, HIGH)')).toBeNull();
  }, 90_000);

  it('gives no light the wrong way round, or with another carrier', async () => {
    expect(await run('IrSender.sendNEC(0, 90, 0);', ['mcu.d3 r.a', 'r.b led.k', 'led.a mcu.gnd'])).not.toContain('ir ');
    expect(await run('IrSender.enableIROut(56); for (int k = 0; k < 20; k++) { IrSender.mark(2000); IrSender.space(2000); }')).not.toContain('ir ');
  }, 60_000);

  it('the example prints the codes it gets back', async () => {
    const sim = await boot(nanoInfrared());
    wait(sim, 2.3);
    expect(said(sim).match(/Command=0x\w+/g)).toEqual(['Command=0xC', 'Command=0x18']);
  }, 60_000);

  it('pico: sends with PWM', async () => {
    const script = `from machine import Pin
from nec import NEC
from nectx import NECTX
import time
NEC(Pin(14, Pin.IN), lambda c, a, r: print('ir', c, ';'))
tx = NECTX(Pin(15))
time.sleep_ms(100)
print('go')
tx.send(90)
`;
    const c = bench({ mcu: ['pico', { script, src: script }], ir: ['infrared'], r: ['resistor', { resistance: 100 }], led: ['irled'] }, ['mcu.3v3 ir.vcc', 'mcu.gnd ir.gnd', 'mcu.gp14 ir.out', 'mcu.gp15 r.a', 'r.b led.a', 'led.k mcu.gnd']);
    const sim = await boot(c);
    hear(sim, /go/);
    wait(sim, 0.4);
    expect(said(sim)).toContain('ir 90 ;');
  }, 90_000);
});
