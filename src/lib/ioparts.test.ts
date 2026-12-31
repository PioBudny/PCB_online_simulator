// Keypad, encoder, joystick, microphone, infrared remote, scale, motors, color display, addressable LEDs and LED matrix on the
// microcontroller boards, with the libraries for them.
import { beforeAll, describe, expect, it } from 'vitest';
import { bench, boot, bootBoards, hear, set, sketch, until } from './testbench';
import type { Params } from './parts/types';
import type { Sim } from './simulate';

type B = 'nano' | 'pico' | 'pico2' | 'nucleo';
const program = async (b: B, ino: string, py: string): Promise<[string, Params]> => [b, b === 'nano' ? { hex: await sketch(ino), src: ino } : { script: py, src: py }];
const V: Record<B, string> = { nano: 'mcu.5v', pico: 'mcu.3v3', pico2: 'mcu.3v3', nucleo: 'mcu.3v3' };
const said = (sim: Sim) => Object.values(sim.serial).join('');
/** The number after `k`, at its last place. */
const last = (sim: Sim, k: string) => +([...said(sim).matchAll(new RegExp(`${k} (-?[\\d.]+)[\\s;]`, 'g'))].at(-1)?.[1] ?? NaN);
const wait = (sim: Sim, s: number) => until(sim, () => false, sim.t + s, 0.02);
const screen = (sim: Sim, id: string) => sim.read().screens![id];
const spi = (b: B) => (b === 'nucleo' ? { bus: 'SPI(1, 4000000)', p: ['d3', 'd4', 'd6', 'd8', 'd9'], n: ["'D6'", "'D8'", "'D9'"] } : { bus: 'SPI(0, 20000000, sck=Pin(18), mosi=Pin(19))', p: ['gp18', 'gp19', 'gp17', 'gp20', 'gp21'], n: ['17', '20', '21'] });

beforeAll(() => bootBoards('arduino_nano', 'raspberry_pi_pico', 'raspberry_pi_pico2', 'nucleo_g0b1re'));

describe('inputs', () => {
  it.each(['nano', 'pico', 'nucleo'] as const)('%s: reads the keys of a keypad', async (b) => {
    const pin = b === 'nano' ? [9, 8, 7, 6, 5, 4, 3, 2].map((n) => `d${n}`) : b === 'pico' ? [2, 3, 4, 5, 6, 7, 8, 9].map((n) => `gp${n}`) : [2, 3, 4, 5, 6, 7, 8, 9].map((n) => `d${n}`);
    const mcu = await program(b, `#include <Keypad.h>
char keys[4][4] = {{'1','2','3','A'},{'4','5','6','B'},{'7','8','9','C'},{'*','0','#','D'}};
byte rows[] = {9, 8, 7, 6}, cols[] = {5, 4, 3, 2};
Keypad pad = Keypad(makeKeymap(keys), rows, cols, 4, 4);
void setup() { Serial.begin(115200); Serial.println("go"); }
void loop() { char k = pad.getKey(); if (k) { Serial.print("key "); Serial.println(k); } }`, `from machine import Pin
import time
names = [${pin.map((p) => (b === 'pico' ? p.slice(2) : `'${p.toUpperCase()}'`)).join(', ')}]
rows = [Pin(n, Pin.OUT, value=1) for n in names[:4]]
cols = [Pin(n, Pin.IN, Pin.PULL_UP) for n in names[4:]]
print('go')
old = None
while True:
    now = None
    for r in range(4):
        rows[r](0)
        for c in range(4):
            if not cols[c]():
                now = '123A456B789C*0#D'[4 * r + c]
        rows[r](1)
    if now and now != old:
        print('key', now)
    old = now
    time.sleep_ms(10)`);
    const c = bench({ mcu, k: ['keypad'] }, ['r1', 'r2', 'r3', 'r4', 'c1', 'c2', 'c3', 'c4'].map((q, k) => `mcu.${pin[k]} k.${q}`));
    const sim = await boot(c);
    hear(sim, /go/);
    for (const key of ['1', '6', '#', 'D']) {
      set(sim, c, 'k', { key }), wait(sim, 0.08), set(sim, c, 'k', { key: '' }), wait(sim, 0.08);
    }
    expect(said(sim).match(/key ./g)).toEqual(['key 1', 'key 6', 'key #', 'key D']);
  }, 60_000);

  it('nano: counts the clicks of an encoder with an interrupt, reads its button, a joystick and a microphone', async () => {
    const mcu = await program('nano', `volatile int n = 0;
void turn() { n += digitalRead(3) ? 1 : -1; }
void setup() { Serial.begin(115200); pinMode(4, INPUT_PULLUP); pinMode(5, INPUT_PULLUP); attachInterrupt(0, turn, FALLING); }
void loop() { int hi = 0, lo = 1023; for (int k = 0; k < 200; k++) { int v = analogRead(A2); hi = max(hi, v); lo = min(lo, v); }
  Serial.print("n "); Serial.print(n); Serial.print(" sw "); Serial.print(digitalRead(4)); Serial.print(" x "); Serial.print(analogRead(A0)); Serial.print(" y "); Serial.print(analogRead(A1)); Serial.print(" swing "); Serial.print(hi - lo); Serial.println(";"); delay(20); }`, '');
    const c = bench({ mcu, e: ['encoder'], j: ['joystick'], m: ['microphone', { loudness: 0, frequency: 440 }] }, ['mcu.5v e.vcc j.vcc m.vcc', 'mcu.gnd e.gnd j.gnd m.gnd', 'mcu.d2 e.clk', 'mcu.d3 e.dt', 'mcu.d4 e.sw', 'mcu.a0 j.x', 'mcu.a1 j.y', 'mcu.a2 m.out', 'mcu.d5 j.sw']);
    const sim = await boot(c);
    wait(sim, 0.4);
    expect([last(sim, 'n'), last(sim, 'sw')]).toEqual([0, 1]);
    expect(Math.abs(last(sim, 'x') - 512)).toBeLessThan(40);
    expect(last(sim, 'swing')).toBeLessThan(4);
    set(sim, c, 'e', { position: 7, pressed: 1 }), set(sim, c, 'j', { x: 100, y: -50 }), set(sim, c, 'm', { loudness: 0.5 }), wait(sim, 0.35);
    expect([last(sim, 'n'), last(sim, 'sw')]).toEqual([7, 0]);
    expect(last(sim, 'x')).toBeGreaterThan(960);
    expect(Math.abs(last(sim, 'y') - 256)).toBeLessThan(25);
    expect(Math.abs(last(sim, 'swing') - 505)).toBeLessThan(40);
    set(sim, c, 'e', { position: 4, pressed: 0 }), wait(sim, 0.3);
    expect(last(sim, 'n')).toBe(4);
  }, 60_000);

  it.each(['nano', 'pico', 'pico2', 'nucleo'] as const)('%s: gets the keys of the remote and weighs', async (b) => {
    const [out, dt, sck] = b === 'nano' ? ['d2', 'd3', 'd4'] : b === 'nucleo' ? ['d2', 'd3', 'd4'] : ['gp15', 'gp14', 'gp13'], q = (p: string) => (b === 'nucleo' ? `'${p.toUpperCase()}'` : p.slice(2));
    const mcu = await program(b, `#include <IRremote.hpp>
#include <HX711.h>
HX711 scale;
void setup() { Serial.begin(115200); IrReceiver.begin(2, ENABLE_LED_FEEDBACK); scale.begin(3, 4); scale.tare(2); Serial.println("go"); }
void loop() { if (IrReceiver.decode()) { Serial.print("ir "); Serial.print(IrReceiver.decodedIRData.command); Serial.println(IrReceiver.decodedIRData.flags ? "r" : ";"); IrReceiver.resume(); }
  if (millis() > 1700 && scale.is_ready()) { Serial.print("raw "); Serial.print((long)scale.get_value(1)); Serial.println(";"); } }`, `from machine import Pin
import time
from nec import NEC
from hx711 import HX711
NEC(Pin(${q(out)}, Pin.IN), lambda c, a, r: print('ir', c, ';'))
s = HX711(Pin(${q(dt)}), Pin(${q(sck)}))
s.tare(2)
print('go')
time.sleep(0.6)
while True:
    print('raw', int(s.get_value(1)), ';')
    time.sleep_ms(20)`);
    const c = bench({ mcu, ir: ['infrared'], w: ['scale'] }, [`${V[b]} ir.vcc w.vcc`, 'mcu.gnd ir.gnd w.gnd', `mcu.${out} ir.out`, `mcu.${dt} w.dt`, `mcu.${sck} w.sck`]);
    const sim = await boot(c);
    hear(sim, /go/);
    set(sim, c, 'w', { weight: 1000 }), set(sim, c, 'ir', { key: 0x5a, pressed: 1 }), wait(sim, 0.2), set(sim, c, 'ir', { pressed: 0 }), wait(sim, 1.2);
    expect(said(sim)).toMatch(/ir 90 ?;/);
    // 0.2 mV/V × 128 × 2²³ / 0.5.
    expect(Math.abs(last(sim, 'raw') - 429_497)).toBeLessThan(2000);
  }, 60_000);
});

describe('motors', () => {
  it('nano: turns a 28BYJ-48 through a ULN2003 and a NEMA 17 through an L293D by the steps asked for', async () => {
    const mcu = await program('nano', `#include <Stepper.h>
Stepper small(2048, 8, 10, 9, 11), large(200, 4, 5, 6, 7);
void setup() { Serial.begin(115200); small.setSpeed(15); large.setSpeed(60); small.step(256); large.step(50); Serial.println("done"); delay(200); small.step(-128); large.step(-100); Serial.println("back"); }
void loop() {}`, '');
    const c = bench({ mcu, d: ['uln2003'], s: ['stepper28'], h: ['l293d'], m: ['stepper17'], v: ['psu', { voltage: 12 }] }, ['mcu.5v s.com d.9 h.16 h.1 h.9', 'mcu.gnd d.8 h.4 h.5 h.12 h.13 v.neg', 'v.pos h.8', 'mcu.d8 d.1', 'mcu.d9 d.2', 'mcu.d10 d.3', 'mcu.d11 d.4', 'd.16 s.a1', 'd.15 s.b1', 'd.14 s.a2', 'd.13 s.b2', 'mcu.d4 h.2', 'mcu.d5 h.7', 'mcu.d6 h.10', 'mcu.d7 h.15', 'h.3 m.a1', 'h.6 m.a2', 'h.11 m.b1', 'h.14 m.b2']);
    const sim = await boot(c), angle = (id: string) => sim.read().state[id].angle;
    hear(sim, /done/), wait(sim, 0.05);
    const [a, b] = [angle('s'), angle('m')];
    expect(Math.abs(Math.abs(a) - 45)).toBeLessThan(0.6), expect(Math.abs(Math.abs(b) - 90)).toBeLessThan(4);
    hear(sim, /back/), wait(sim, 0.05);
    expect(Math.abs(Math.abs(angle('s') - a) - 22.5)).toBeLessThan(0.6), expect(Math.abs(Math.abs(angle('m') - b) - 180)).toBeLessThan(4);
  }, 90_000);

  it('nano: counts the pulses of a gear motor, up and down', async () => {
    const mcu = await program('nano', `volatile long n = 0;
void a() { n += digitalRead(3) ? 1 : -1; }
void setup() { Serial.begin(115200); attachInterrupt(0, a, RISING); }
void loop() { Serial.print("n "); Serial.print(n); Serial.println(";"); delay(50); }`, '');
    const c = bench({ mcu, g: ['gearmotor'], v: ['psu', { voltage: 12 }] }, ['mcu.5v g.vcc', 'mcu.gnd g.gnd v.neg g.m2', 'v.pos g.m1', 'mcu.d2 g.a', 'mcu.d3 g.b']);
    const sim = await boot(c);
    wait(sim, 0.8);
    const n = last(sim, 'n'), { angle, rpm } = sim.read().state.g;
    expect(Math.abs(rpm - 127)).toBeLessThan(6);
    expect(Math.abs(Math.abs(n) - (Math.abs(angle) / 360) * 374)).toBeLessThan(50);
    set(sim, c, 'v', { voltage: 0 }), wait(sim, 1.2);
    expect(Math.abs(sim.read().state.g.rpm)).toBeLessThan(3);
  }, 60_000);
});

describe('displays', () => {
  it.each(['nano', 'pico', 'nucleo'] as const)('%s: draws on the color display and the LED matrix', async (b) => {
    const s = spi(b);
    const mcu = await program(b, `#include <Adafruit_ST7735.h>
#include <LedControl.h>
Adafruit_ST7735 tft(10, 8, 9);
LedControl m(5, 6, 7, 4);
void setup() { Serial.begin(115200); tft.initR(INITR_BLACKTAB); tft.fillScreen(ST77XX_BLUE); tft.fillRect(10, 20, 5, 6, ST77XX_RED); tft.setRotation(1); tft.drawPixel(3, 2, ST77XX_GREEN);
  for (int k = 0; k < 4; k++) { m.shutdown(k, false); m.setIntensity(k, 8); } m.setLed(0, 0, 7, true); m.setRow(3, 7, 0x81); Serial.println("done"); }
void loop() {}`, `from machine import Pin, SPI
from st7735 import ST7735, color
from max7219 import Matrix8x8
spi = ${s.bus}
t = ST7735(spi, Pin(${s.n[0]}), Pin(${s.n[1]}), None)
t.fill(color(0, 0, 255))
t.fill_rect(10, 20, 5, 6, color(255, 0, 0))
t.pixel(125, 3, color(0, 255, 0))
t.show()
m = Matrix8x8(spi, Pin(${s.n[2]}), 4)
m.brightness(8)
m.fill(0)
m.pixel(31, 0, 1)
m.pixel(0, 7, 1)
m.pixel(7, 7, 1)
m.show()
print('done')`);
    const c = bench({ mcu, t: ['tft'], m: ['matrix', { model: 'MAX7219 32×8' }] }, [`${V[b]} t.vcc t.led m.vcc`, 'mcu.gnd t.gnd m.gnd', ...(b === 'nano' ? ['mcu.d13 t.sck', 'mcu.d11 t.sda', 'mcu.d10 t.cs', 'mcu.d8 t.dc', 'mcu.d9 t.rst', 'mcu.d5 m.din', 'mcu.d6 m.clk', 'mcu.d7 m.cs'] : [`mcu.${s.p[0]} t.sck m.clk`, `mcu.${s.p[1]} t.sda m.din`, `mcu.${s.p[2]} t.cs`, `mcu.${s.p[3]} t.dc`, `mcu.${s.p[4]} m.cs`])]);
    const sim = await boot(c);
    hear(sim, /done/, 8), wait(sim, 0.05);
    const t = screen(sim, 't'), m = screen(sim, 'm');
    if (t.kind !== 'tft' || m.kind !== 'leds') throw new Error('no picture');
    const dot = (x: number, y: number) => [...t.rgb.subarray((y * 128 + x) * 3, (y * 128 + x) * 3 + 3)];
    expect([t.on, t.light > 0.8]).toEqual([true, true]);
    expect([dot(9, 20), dot(10, 20), dot(14, 25), dot(15, 25), dot(127, 159), dot(125, 3)]).toEqual([[0, 0, 255], [255, 0, 0], [255, 0, 0], [0, 0, 255], [0, 0, 255], [0, 255, 0]]);
    expect(Array.from({ length: 256 }, (_, k) => k).filter((k) => m.rgb[3 * k])).toEqual([31, 7 * 32, 7 * 32 + 7]);
  }, 60_000);

  it.each(['nano', 'pico', 'pico2', 'nucleo'] as const)('%s: sets addressable LEDs one by one, also those behind the first strip', async (b) => {
    const din = b === 'nano' || b === 'nucleo' ? 'd6' : 'gp15';
    const mcu = await program(b, `#include <Adafruit_NeoPixel.h>
Adafruit_NeoPixel leds(24, 6, NEO_GRB + NEO_KHZ800);
void setup() { Serial.begin(115200); leds.begin(); leds.setPixelColor(0, 255, 0, 0); leds.setPixelColor(7, leds.Color(1, 2, 3)); leds.setPixelColor(8, 0, 0, 200); leds.setPixelColor(23, 0, 90, 0); leds.show(); Serial.println("done"); }
void loop() {}`, `from machine import Pin
from neopixel import NeoPixel
import time
n = NeoPixel(Pin(${b === 'nucleo' ? "'D6'" : '15'}), 24)
n[0] = (255, 0, 0)
n[7] = (1, 2, 3)
n[8] = (0, 0, 200)
n[23] = (0, 90, 0)
n.write()
print('done')`);
    const c = bench({ mcu, a: ['neopixel'], z: ['neopixel', { model: 'WS2812B ring ×16' }], v: ['psu', { voltage: 5 }] }, ['v.pos a.vcc z.vcc', 'mcu.gnd v.neg a.gnd z.gnd', `mcu.${din} a.din`, 'a.dout z.din']);
    const sim = await boot(c);
    hear(sim, /done/), wait(sim, 0.05);
    const at = (id: string, k: number) => { const s = screen(sim, id); return s.kind === 'leds' ? [...s.rgb.subarray(3 * k, 3 * k + 3)] : []; };
    expect([at('a', 0), at('a', 1), at('a', 7), at('z', 0), at('z', 15)]).toEqual([[255, 0, 0], [0, 0, 0], [1, 2, 3], [0, 0, 200], [0, 90, 0]]);
  }, 60_000);
});

describe('libraries for the bus chips', () => {
  it.each(['nano', 'pico', 'nucleo'] as const)('%s: reads and writes files on the card, reads the clock', async (b) => {
    const pin = b === 'nano' ? ['d13', 'd11', 'd12', 'd10', 'a4', 'a5'] : b === 'nucleo' ? ['d3', 'd4', 'd5', 'd6', 'd14', 'd15'] : ['gp18', 'gp19', 'gp16', 'gp17', 'gp4', 'gp5'];
    const mcu = await program(b, `#include <SD.h>
#include <RTClib.h>
RTC_DS3231 rtc;
void setup() { Serial.begin(115200); rtc.begin(); rtc.adjust(DateTime(2028, 2, 29, 23, 59, 58)); Serial.println(rtc.now().timestamp()); Serial.println(rtc.now().dayOfTheWeek());
  Serial.println(SD.begin(10) ? "card" : "no card"); File f = SD.open("hello.txt"); while (f.available()) Serial.write(f.read()); f.close();
  f = SD.open("log.txt", FILE_WRITE); for (int k = 0; k < 200; k++) { f.print("line "); f.println(k); } f.close();
  f = SD.open("log.txt", FILE_WRITE); f.println("last"); f.close(); f = SD.open("LOG.TXT"); Serial.print("size "); Serial.print(f.size()); f.seek(f.size() - 11); while (f.available()) Serial.print((char)f.read()); f.close();
  SD.remove("log.txt"); Serial.print(SD.exists("log.txt")); Serial.println(" end"); }
void loop() {}`, `from machine import Pin, SPI, I2C
import os, sdcard
from ds3231 import DS3231
rtc = DS3231(${b === 'pico' ? 'I2C(0, sda=Pin(4), scl=Pin(5))' : 'I2C(1)'})
rtc.datetime((2028, 2, 29, 1, 23, 59, 58, 0))
t = rtc.datetime()
print('%d-%02d-%02dT%02d:%02d:%02d' % (t[0], t[1], t[2], t[4], t[5], t[6]))
sd = sdcard.SDCard(${b === 'pico' ? 'SPI(0, 4000000, sck=Pin(18), mosi=Pin(19), miso=Pin(16)), Pin(17)' : "SPI(1, 4000000), Pin('D6')"})
os.mount(sd, '/sd')
print('card', open('/sd/hello.txt').read())
with open('/sd/log.txt', 'w') as f:
    for k in range(200):
        f.write('line %d\\r\\n' % k)
with open('/sd/log.txt', 'a') as f:
    f.write('last\\r\\n')
s = open('/sd/log.txt').read()
print('size', len(s), s[-11:])
os.remove('/sd/log.txt')
print(int('log.txt' in os.listdir('/sd')), 'end')`);
    const c = bench({ mcu, sd: ['microsd'], rtc: ['ds3231'] }, [`mcu.${b === 'nano' ? '5v' : '3v3'} sd.vcc rtc.vcc`, 'mcu.gnd sd.gnd rtc.gnd', `mcu.${pin[0]} sd.sck`, `mcu.${pin[1]} sd.mosi`, `mcu.${pin[2]} sd.miso`, `mcu.${pin[3]} sd.cs`, `mcu.${pin[4]} rtc.sda`, `mcu.${pin[5]} rtc.scl`]);
    const out = hear(await boot(c), /[01] end/, 15);
    expect(out).toContain('2028-02-29T23:59:5');
    if (b === 'nano') expect(out).toContain('\n2\r');
    expect(out).toMatch(/card[\s\S]*\w[\s\S]*size 1896[\s\S]*199\s+last\s+0 end/);
  }, 90_000);
});
