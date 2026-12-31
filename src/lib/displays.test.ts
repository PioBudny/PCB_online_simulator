// The display modules with the four microcontroller boards: the example circuits, the libraries, both kinds of I²C.
import { beforeAll, describe, expect, it } from 'vitest';
import { Sim } from './simulate';
import { ready } from './mcu';
import type { Circuit } from './circuit';
import { Hd44780, LcdI2cModule } from './displays';
import { withLibraries } from './micropython';
import { nanoLcd, nanoLcdI2c, nanoOled, nucleoLcdI2c, nucleoOled, picoLcd, picoOled } from './examples-mcu';
import { useBoards } from './board';
import { diagnose } from './messages';
import { compile, type Factory, type Toolchain } from './arduino/compile';
import { packFiles } from '../../tools/arduino/compiler-files.mjs';
import { part } from './examples';

const fs = (globalThis as unknown as { process: { getBuiltinModule(m: string): { readFileSync(p: string): Uint8Array } } }).process.getBuiltinModule('fs');
const fromDisk = async (path: string) => new Uint8Array(fs.readFileSync(`public/${path}`));
const boot = async (c: Circuit) => {
  useBoards(c.boards);
  const sim = new Sim();
  sim.load(c);
  await new Promise((r) => setTimeout(r, 0));
  return sim;
};
const text = (sim: Sim, id = 'lcd') => {
  const s = sim.read().screens![id];
  if (s.kind !== 'lcd') throw new Error('not an LCD');
  return Array.from({ length: s.cells.length / 16 }, (_, r) => String.fromCharCode(...s.cells.slice(r * 16, r * 16 + 16)));
};
/** Lit dots of the OLED, and those of its rows from `a` to `b`. */
const lit = (sim: Sim, a = 0, b = 64) => {
  const s = sim.read().screens!.oled;
  if (s.kind !== 'oled') throw new Error('not an OLED');
  let n = 0;
  for (let k = (a * s.w) / 8; k < (b * s.w) / 8; k++) for (let v = s.on ? s.dots[k] : 0; v; v &= v - 1) n++;
  return n;
};
/** Runs until `done` or for `most` seconds. */
const until = (sim: Sim, done: () => boolean, most: number) => {
  while (sim.t < most && !done()) sim.advance(0.05, 1e6);
};

describe('HD44780', () => {
  it('takes 4-bit and 8-bit writes, its own characters, and shows its blocks until it is set up', () => {
    const m = new Hd44780(16, 2);
    expect(m.screen()).toMatchObject({ raw: true });
    for (const v of [0x38, 0x0e, 0x06, 0x01]) m.latch(false, v);
    for (const c of 'Hi') m.latch(true, c.charCodeAt(0));
    expect(m.screen()).toMatchObject({ raw: false, on: true, line: true, cursor: 2 });
    m.latch(false, 0xc3); // row 2, column 3
    m.latch(true, 0x41);
    m.latch(false, 0x48); // its own character 1
    for (let k = 0; k < 8; k++) m.latch(true, k);
    const s = m.screen();
    if (s.kind !== 'lcd') throw new Error();
    expect([s.cells[0], s.cells[16 + 3]]).toEqual([0x48, 0x41]);
    expect(s.own.slice(8, 16)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    m.latch(false, 0x20); // 4 bits from here on
    m.latch(false, 0x80), m.latch(false, 0x00);
    m.latch(true, 0x40), m.latch(true, 0x20);
    expect((m.screen() as typeof s).cells[0]).toBe(0x42);
  });
  it('rows 3 and 4 of a 20 × 4 glass go on where rows 1 and 2 end', () => {
    const m = new Hd44780(20, 4);
    for (const v of [0x38, 0x0c, 0x80 + 20]) m.latch(false, v);
    m.latch(true, 0x33);
    expect((m.screen() as { cells: number[] }).cells[40]).toBe(0x33);
  });
  it('loses its text with its supply', () => {
    const m = new LcdI2cModule(16, 2, 0x27);
    m.supply(5);
    for (const v of [0x34, 0x30]) m.write(v);
    expect(m.screen()).toMatchObject({ raw: false });
    m.supply(0);
    expect(m.screen()).toMatchObject({ raw: true, light: 0 });
  });
});

it('a library is put in on the line that imports it', () => {
  const src = 'import time\nimport ssd1306\nfrom i2c_lcd import I2cLcd\nprint(1)\n';
  const out = withLibraries(src).split('\n');
  expect(out.length).toBe(src.split('\n').length);
  expect([out[0], out[3]]).toEqual(['import time', 'print(1)']);
  expect(out[1]).toMatch(/^exec\(.*;import ssd1306$/);
  expect(withLibraries('import time\n')).toBe('import time\n');
});

describe('displays on the boards', () => {
  beforeAll(async () => {
    for (const k of ['arduino_nano', 'raspberry_pi_pico', 'raspberry_pi_pico2', 'nucleo_g0b1re'] as const) await ready(k, fromDisk);
  });

  it('Nano, LCD wired pin by pin: text, its own character, the time goes on; dark without its supply', async () => {
    const c = nanoLcd();
    const sim = await boot(c);
    until(sim, () => false, 1.6);
    expect(text(sim)[0]).toBe(' Hello, world!\0 ');
    expect(text(sim)[1]).toMatch(/^Time: 1 s/);
    const r = sim.read();
    expect(r.partI.lcd[2]).toBeGreaterThan(0.005); // the backlight
    const glass = r.pinV['lcd.vdd'] - r.pinV['lcd.vo'];
    expect(glass).toBeGreaterThan(4), expect(glass).toBeLessThan(4.5);
    c.wires = c.wires.filter((w) => w.id !== 'lv');
    sim.load(c);
    sim.advance(0.1, 1e6);
    expect(sim.read().partI.lcd[2] ?? 0).toBeLessThan(0.001);
  });
  it('says why an LCD stays empty: R/W open, no contrast', async () => {
    const c = nanoLcd();
    c.wires = c.wires.filter((w) => w.id !== 'lw' && w.id !== 'lc');
    const sim = await boot(c);
    sim.advance(0.2, 1e6);
    const said = diagnose(c, sim.read()).map((m) => m.text).join('\n');
    expect(said).toMatch(/R\/W is high/);
    expect(said).toMatch(/contrast is too low/);
    expect(sim.read().screens!.lcd).toMatchObject({ raw: true });
  });
  it('Nano, narrow OLED: shapes and turned text of the Adafruit libraries', async () => {
    const dir = 'node_modules/@horang-corp/avr-gcc-wasm/tools/';
    const tc: Toolchain = {
      files: new Map(packFiles()),
      tool: async (name) => ({ factory: (await import(/* @vite-ignore */ `../../${dir}${name}.mjs`)).default as Factory, wasm: await WebAssembly.compile(fs.readFileSync(dir + name + '.wasm') as BufferSource) }),
    };
    const src = `#include <Adafruit_SSD1306.h>
Adafruit_SSD1306 d(128, 32, &Wire, -1);
void setup() {
  d.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  d.fillRect(0, 0, 10, 4, WHITE);
  d.fillCircle(40, 16, 5, WHITE); d.drawCircle(60, 16, 5, WHITE); d.drawRoundRect(70, 4, 20, 12, 3, WHITE); d.fillRoundRect(92, 4, 10, 10, 3, WHITE);
  d.fillTriangle(104, 4, 104, 12, 112, 12, WHITE); d.drawTriangle(114, 4, 114, 12, 122, 12, WHITE); d.drawLine(0, 31, 127, 31, WHITE);
  d.setRotation(2); d.setTextColor(WHITE); d.setCursor(0, 8); d.print(F("Hi")); d.println(3.5);
  int16_t x, y; uint16_t w, h; d.getTextBounds("Hi", 0, 0, &x, &y, &w, &h); if (w == 12 && h == 8) d.drawPixel(0, 0, WHITE);
  d.display();
}
void loop() {}
`;
    const r = await compile(src, tc);
    if (r.hex === null) throw new Error(JSON.stringify(r.diagnostics));
    const c = nanoOled();
    c.parts = [part('nano', 'nano', 2, 12, { hex: r.hex, src }), part('oled', 'oled32', 5, 34)];
    const old = c.wires.filter((w) => w.id.startsWith('ng') || w.id === 'v5');
    const to = (id: string, pin: string, x: number, y: number) => ({ id, a: { x: 0, y: 0, on: `oled.${pin}` }, b: { x, y }, color: 'green' });
    c.wires = [...old, to('a', 'gnd', 1, 17), to('b', 'vcc', 2, 16), to('c', 'sda', 9, 14), to('d', 'scl', 10, 14)];
    const sim = await boot(c);
    until(sim, () => false, 1.5);
    const s = sim.read().screens!.oled;
    if (s.kind !== 'oled') throw new Error();
    const at = (x: number, y: number) => (s.dots[y * 16 + (x >> 3)] >> (7 - (x & 7))) & 1;
    const row = (y: number, a: number, b: number) => Array.from({ length: b - a }, (_, k) => at(a + k, y)).join('');
    expect(s).toMatchObject({ on: true, w: 128, h: 32 });
    expect([row(0, 0, 12), row(3, 0, 12), row(4, 0, 12)]).toEqual(['111111111100', '111111111100', '000000000000']);
    expect([row(16, 34, 47), row(16, 54, 67)]).toEqual(['0111111111110', '0100000000010']);
    expect(row(4, 70, 90)).toBe('00111111111111111100');
    expect([row(12, 104, 113), row(8, 104, 113)]).toEqual(['111111111', '111110000']);
    expect([at(5, 31), at(127, 31)]).toEqual([1, 1]);
    // The letter H turned upside down: its two sides at the right edge.
    expect(row(20, 121, 128)).toBe('0011111');
    expect(row(18, 121, 128)).toBe('0010001');
  }, 30_000);
  it('Nano, LCD with I²C: shows the voltage of the potentiometer, and nothing at another address', async () => {
    const sim = await boot(nanoLcdI2c());
    until(sim, () => false, 0.6);
    expect(text(sim)[0]).toBe('Knob on A0:     ');
    expect(text(sim)[1]).toMatch(/^2\.\d\d V  \xff{3,4}\.{4,5}/);
    const c = nanoLcdI2c();
    c.parts.find((p) => p.id === 'lcd')!.p.address = 0x3f;
    const other = await boot(c);
    until(other, () => false, 0.6);
    expect(other.read().screens!.lcd).toMatchObject({ raw: true });
  });
  it('Nano, OLED', async () => {
    const sim = await boot(nanoOled());
    until(sim, () => lit(sim, 20) > 200, 1.5);
    expect(lit(sim, 0, 16)).toBeGreaterThan(100);
    expect(lit(sim, 20)).toBeGreaterThan(150);
  });
  it.each([['Pico', () => picoOled()], ['Pico 2', () => picoOled('pico2')], ['NUCLEO', nucleoOled]] as const)('%s, OLED on the chip’s I²C', async (_, c) => {
    const sim = await boot(c());
    until(sim, () => lit(sim, 20) > 150, 4);
    expect(Object.values(sim.serial).join('')).toContain("['0x3c']");
    expect(lit(sim, 0, 12)).toBeGreaterThan(100);
    expect(lit(sim, 20)).toBeGreaterThan(150);
  }, 60_000);
  it.each([['Pico', () => picoOled(), 'sda=Pin(4), scl=Pin(5)'], ['Pico 2', () => picoOled('pico2'), 'sda=Pin(4), scl=Pin(5)'], ['NUCLEO', nucleoOled, 'sda=Pin("D14"), scl=Pin("D15")']] as const)('%s, OLED on pins the program moves (SoftI2C)', async (_, make, pins) => {
    const c = make();
    const board = c.parts[0].p;
    board.script = `from machine import Pin, SoftI2C\nimport ssd1306\ni2c = SoftI2C(${pins})\nprint(i2c.scan())\nd = ssd1306.SSD1306_I2C(128, 64, i2c)\nd.fill_rect(0, 0, 10, 10, 1)\nd.show()\nprint("done")\n`;
    const sim = await boot(c);
    until(sim, () => lit(sim) === 100, 5);
    expect(Object.values(sim.serial).join('')).toContain('[60]');
    expect(lit(sim)).toBe(100);
  }, 60_000);
  it('Pico, LCD wired pin by pin', async () => {
    const sim = await boot(picoLcd());
    until(sim, () => /Time/.test(text(sim)[1]), 4);
    expect(Object.values(sim.serial).join('')).toBe('');
    expect(text(sim)[0]).toBe(' Hello, world!\0 ');
    expect(text(sim)[1]).toMatch(/^Time: \d s/);
    expect(sim.read().pinV['pico.vsys']).toBeGreaterThan(4.5); // VBUS through the board's diode
  }, 60_000);
  it('NUCLEO, LCD with I²C', async () => {
    const sim = await boot(nucleoLcdI2c());
    until(sim, () => /V/.test(text(sim)[1]), 4);
    expect(text(sim)[0]).toBe('Knob on A0:     ');
    expect(text(sim)[1]).toMatch(/^1\.[67]\d V/);
  }, 60_000);
});
