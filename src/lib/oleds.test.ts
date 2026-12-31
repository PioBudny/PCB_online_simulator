// Waveshare's OLED modules on the boards: each controller through its library, on SPI and I²C; the reset pin; the examples.
import { beforeAll, describe, expect, it } from 'vitest';
import { diagnose } from './messages';
import type { Params } from './parts/types';
import type { Sim } from './simulate';
import { bench, boot, bootBoards, hear, sketch, until } from './testbench';
import { on } from './testboard';

beforeAll(() => bootBoards('arduino_nano', 'raspberry_pi_pico', 'nucleo_g0b1re'));

/** Is a dot lit: the color of a dot as [r, g, b]. */
const dot = (sim: Sim, x: number, y: number) => {
  const s = sim.read().screens!.o;
  if (s.kind === 'oled') return s.on && (s.dots[(y * s.w + x) >> 3] >> (7 - (x & 7))) & 1 ? [255, 255, 255] : [0, 0, 0];
  if (s.kind !== 'tft') throw new Error('no display');
  return s.on ? [...s.rgb.subarray((y * s.w + x) * 3, (y * s.w + x) * 3 + 3)] : [0, 0, 0];
};
const ON = [255, 255, 255], OFF = [0, 0, 0];
/** A frame of 5 × 6 dots at 10, 20 and dots in the first and the last corner. */
const shape = (sim: Sim, side: number, on = ON) => {
  expect([dot(sim, 10, 20), dot(sim, 14, 25), dot(sim, 0, 0), dot(sim, 127, side - 1)]).toEqual([on, on, on, on]);
  expect([dot(sim, 9, 20), dot(sim, 15, 25), dot(sim, 10, 19), dot(sim, 14, 26), dot(sim, 1, 0), dot(sim, 126, side - 1), dot(sim, 127, 0)].every((d) => d.join() === '0,0,0')).toBe(true);
};
const settled = (sim: Sim) => until(sim, () => false, sim.t + 0.03);

const NANO_SPI = ['mcu.gnd o.gnd', 'mcu.d11 o.din', 'mcu.d13 o.clk', 'mcu.d10 o.cs', 'mcu.d8 o.dc', 'mcu.d9 o.rst'];
const NANO_I2C = ['mcu.gnd o.gnd o.dc', 'mcu.a4 o.din', 'mcu.a5 o.clk', 'mcu.3v3 o.rst', 'mcu.5v ra.a rb.a', 'mcu.a4 ra.b', 'mcu.a5 rb.b'];
const PULL: Record<string, [string, Params?]> = { ra: ['resistor', { resistance: 4700 }], rb: ['resistor', { resistance: 4700 }] };
const mono = (head: string, begin: string) => `${head}
void setup() { Serial.begin(115200); d.begin(${begin}); d.clearDisplay(); d.fillRect(10, 20, 5, 6, 1); d.drawPixel(0, 0, 1); d.drawPixel(127, 63, 1); d.display(); Serial.println("done"); }
void loop() {}`;

describe('Arduino libraries', () => {
  it.each([
    ['SSD1306, SPI pins', '0.96inch OLED', 'spi', '#include <Adafruit_SSD1306.h>\nAdafruit_SSD1306 d(128, 64, &SPI, 8, 9, 10);', 'SSD1306_SWITCHCAPVCC'],
    ['SSD1306, any pins', '0.96inch OLED', 'spi', '#include <Adafruit_SSD1306.h>\nAdafruit_SSD1306 d(128, 64, 11, 13, 8, 9, 10);', 'SSD1306_SWITCHCAPVCC'],
    ['SSD1306, I²C', '0.96inch OLED', 'i2c', '#include <Adafruit_SSD1306.h>\nAdafruit_SSD1306 d(128, 64, &Wire, -1);', 'SSD1306_SWITCHCAPVCC, 0x3C'],
    ['SH1106, SPI pins', '1.3inch OLED', 'spi', '#include <Adafruit_SH110X.h>\nAdafruit_SH1106G d(128, 64, &SPI, 8, 9, 10);', ''],
    ['SH1106, I²C', '1.3inch OLED', 'i2c', '#include <Adafruit_SH110X.h>\nAdafruit_SH1106G d(128, 64, &Wire, -1);', '0x3C, true'],
  ])('%s', async (_, model, bus, head, begin) => {
    const src = mono(head, begin), spi = bus === 'spi';
    const c = bench({ mcu: ['nano', { hex: await sketch(src), src }], o: ['oled_ws', { model, bus }], ...(spi ? {} : PULL) }, ['mcu.3v3 o.vcc', ...(spi ? NANO_SPI : NANO_I2C)]);
    const sim = await boot(c);
    hear(sim, /done/), settled(sim);
    shape(sim, 64);
  }, 60_000);

  it('SSD1351: colors, and a drawing turned by a quarter', async () => {
    const src = `#include <Adafruit_SSD1351.h>
Adafruit_SSD1351 d(128, 128, &SPI, 10, 8, 9);
void setup() { Serial.begin(115200); d.begin(); d.fillScreen(0); d.fillRect(10, 20, 5, 6, 0xF800); d.drawPixel(0, 0, 0xF800); d.drawPixel(127, 127, 0xF800); Serial.println("done"); delay(200);
  d.setRotation(1); d.drawPixel(3, 2, 0x07E0); Serial.println("turned"); }
void loop() {}`;
    const c = bench({ mcu: ['nano', { hex: await sketch(src), src }], o: ['oled_rgb'] }, ['mcu.5v o.vcc', ...NANO_SPI]);
    const sim = await boot(c);
    hear(sim, /done/), settled(sim);
    shape(sim, 128, [255, 0, 0]);
    hear(sim, /turned/), settled(sim);
    expect(dot(sim, 125, 3)).toEqual([0, 255, 0]);
    expect(diagnose(c, sim.read()).filter((m) => m.part === 'o').map((m) => m.text)).toEqual([]);
  }, 60_000);

  it('a program for the SSD1306 does not give the right picture on the SH1106', async () => {
    const src = mono('#include <Adafruit_SSD1306.h>\nAdafruit_SSD1306 d(128, 64, &SPI, 8, 9, 10);', 'SSD1306_SWITCHCAPVCC');
    const sim = await boot(bench({ mcu: ['nano', { hex: await sketch(src), src }], o: ['oled_ws', { model: '1.3inch OLED' }] }, ['mcu.3v3 o.vcc', ...NANO_SPI]));
    hear(sim, /done/), settled(sim);
    expect(dot(sim, 10, 20)).toEqual(OFF);
  }, 60_000);
});

describe('MicroPython libraries', () => {
  const SPI = { pico: ['SPI(0, 20000000, sck=Pin(18), mosi=Pin(19))', 'Pin(20), Pin(21), Pin(17)', 'Pin(17), Pin(20), Pin(21)'], nucleo: ['SPI(1, 20000000)', "Pin('D8'), Pin('D9'), Pin('D6')", "Pin('D6'), Pin('D8'), Pin('D9')"] };
  const wires = { pico: ['gp19', 'gp18', 'gp17', 'gp20', 'gp21'], nucleo: ['d4', 'd3', 'd6', 'd8', 'd9'] };
  const kinds: [name: string, part: string, p: Params, make: (b: 'pico' | 'nucleo') => string, side: number, color: string][] = [
    ['SSD1306 SPI', 'oled_ws', { model: '0.96inch OLED' }, (b) => `from ssd1306 import SSD1306_SPI\nd = SSD1306_SPI(128, 64, ${SPI[b][0]}, ${SPI[b][1]})`, 64, '1'],
    ['SH1106 SPI', 'oled_ws', { model: '1.3inch OLED' }, (b) => `from sh1106 import SH1106_SPI\nd = SH1106_SPI(128, 64, ${SPI[b][0]}, ${SPI[b][1]})`, 64, '1'],
    ['SSD1327 SPI', 'oled_gray', {}, (b) => `from ssd1327 import SSD1327_SPI\nd = SSD1327_SPI(128, 128, ${SPI[b][0]}, ${SPI[b][1]})`, 128, '15'],
    ['SSD1351 SPI', 'oled_rgb', {}, (b) => `from ssd1351 import SSD1351\nd = SSD1351(${SPI[b][0]}, ${SPI[b][2]})`, 128, '0xffff'],
    ['SH1106 I²C', 'oled_ws', { model: '1.3inch OLED', bus: 'i2c' }, () => 'from sh1106 import SH1106_I2C\nd = SH1106_I2C(128, 64, I2C(0, sda=Pin(4), scl=Pin(5), freq=400000))', 64, '1'],
    ['SSD1327 I²C', 'oled_gray', { bus: 'i2c' }, () => 'from ssd1327 import SSD1327_I2C\nd = SSD1327_I2C(128, 128, I2C(0, sda=Pin(4), scl=Pin(5), freq=400000))', 128, '15'],
  ];
  const draw = async (b: 'pico' | 'nucleo', [name, type, p, make, side, color]: (typeof kinds)[number]) => {
    const src = `from machine import Pin, SPI, I2C\n${make(b)}\nd.fill(0)\nd.fill_rect(10, 20, 5, 6, ${color})\nd.pixel(0, 0, ${color})\nd.pixel(127, ${side - 1}, ${color})\nd.show()\nprint('done')`;
    const w = wires[b], i2c = name.endsWith('I²C');
    const c = bench({ mcu: [b, { script: src, src }], o: [type, p], ...(i2c ? PULL : {}) }, ['mcu.gnd o.gnd', 'mcu.3v3 o.vcc', ...(i2c ? ['mcu.3v3 o.rst ra.a rb.a', 'mcu.gp4 o.din ra.b', 'mcu.gp5 o.clk rb.b'] : ['din', 'clk', 'cs', 'dc', 'rst'].map((q, k) => `mcu.${w[k]} o.${q}`))]);
    const sim = await boot(c);
    hear(sim, /done/, 8), settled(sim);
    shape(sim, side);
    return { sim, c };
  };
  it.each(kinds)('pico, %s', async (...kind) => void (await draw('pico', kind)), 60_000);
  it.each([kinds[1], kinds[2]])('nucleo, %s', async (...kind) => void (await draw('nucleo', kind)), 60_000);
});

describe('the modules', () => {
  it('an open reset pin keeps the display dark, and the messages say so', async () => {
    const c = bench({ v: ['psu', { voltage: 3.3 }], o: ['oled_ws'], g: ['oled_gray'] }, ['v.pos o.vcc g.vcc g.rst', 'v.neg o.gnd g.gnd']);
    const sim = await boot(c);
    sim.advance(0.05, 1e6);
    const said = diagnose(c, sim.read()).filter((m) => m.text.includes('reset pin'));
    expect(said.map((m) => m.part)).toEqual(['o']);
  });
  it('the 0.96″ one is for 3.3 V', async () => {
    const c = bench({ v: ['psu', { voltage: 5 }], o: ['oled_ws'], t: ['oled_ws', { model: '1.3inch OLED' }] }, ['v.pos o.vcc o.rst t.vcc t.rst', 'v.neg o.gnd t.gnd']);
    const sim = await boot(c);
    sim.advance(0.05, 1e6);
    expect(diagnose(c, sim.read()).filter((m) => m.text.includes('its maker gives')).map((m) => m.part)).toEqual(['o']);
  });
  it.each([['Nano, 1.3″', () => on('nano', 'OLED display 1.3')], ['Pico, gray', () => on('pico', 'OLED display 1.5″, 16')], ['Pico, color', () => on('pico', 'OLED display 1.5″, color')]] as const)('example: %s', async (_, make) => {
    const c = make(), sim = await boot(c);
    sim.advance(1.5, 1e6);
    const s = sim.read().screens!.oled;
    if (s.kind !== 'oled' && s.kind !== 'tft') throw new Error('no display');
    expect(s.on).toBe(true);
    expect((s.kind === 'oled' ? s.dots : s.rgb).filter(Boolean).length).toBeGreaterThan(100);
    expect(diagnose(c, sim.read()).map((m) => m.text)).toEqual([]);
  }, 60_000);
});
