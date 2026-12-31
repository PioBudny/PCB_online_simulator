// OLED modules that talk SPI or I²C (Waveshare's): their controllers SSD1306, SH1106, SSD1327 (16 shades of gray) and
// SSD1351 (color), and the two ways to reach them. How the modules look: parts/oled-modules.ts.
import { Ssd1306 } from 'brownout/internals/sim/engine/i2c-devices';
import { SpiPart } from './busparts';
import type { Module, Screen } from './displays';
import type { I2cTarget } from './i2c';
import type { PinPeer } from './pinlines';

/** A display controller: bytes marked as commands or as data. */
interface Controller {
  reset(): void;
  command(v: number): void;
  data(v: number): void;
  screen(): Screen;
  /** How much of the glass is lit (0–1), for the current; −1: switched off. */
  lit(): number;
}

const ones = (bytes: Uint8Array) => {
  let n = 0;
  for (let b of bytes) for (; b; b &= b - 1) n++;
  return n / (bytes.length * 8);
};

/** The engine's SSD1306. */
class Mono1306 implements Controller {
  private chip = new Ssd1306({ address: 0x3c, height: 64 });
  private last?: ReturnType<Ssd1306['image']>;
  private count = 0;
  constructor() { this.chip.powered = true; }
  reset() { this.chip.reset(); }
  private put(control: number, v: number) { this.chip.start(), this.chip.write(control), this.chip.write(v); }
  command(v: number) { this.put(0x00, v); }
  data(v: number) { this.put(0x40, v); }
  lit = () => (this.chip.lit ? ones(this.chip.image().pixels) : -1);
  screen(): Screen {
    const m = this.chip.image();
    if (m !== this.last) (this.last = m), this.count++;
    return { kind: 'oled', id: `${this.count}`, on: m.on, w: m.width, h: m.height, dots: m.pixels, contrast: m.contrast };
  }
}

/** Commands with a fixed number of bytes after them; `take` gets the command with all of them. */
abstract class Commands implements Controller {
  private cmd = 0;
  private args: number[] = [];
  private want = 0;
  protected count = 0;
  protected on = false;
  constructor(private lengths: Record<number, number>) {}
  reset() { (this.want = 0), (this.on = false), this.count++; }
  protected begin(c: number) {
    (this.cmd = c), (this.args = []), (this.want = this.lengths[c] ?? 0);
    if (!this.want) this.take(c, []);
  }
  /** True: the byte belonged to the command before. */
  protected argument(v: number) {
    if (!this.want) return false;
    this.args.push(v);
    if (!--this.want) this.take(this.cmd, this.args);
    return true;
  }
  command(v: number) { this.argument(v) || this.begin(v); }
  abstract data(v: number): void;
  protected abstract take(c: number, a: number[]): void;
  abstract screen(): Screen;
  abstract lit(): number;
}

/** SH1106: like the SSD1306, but its memory is 132 columns wide (the glass shows columns 2–129) and is only written page by
 *  page: a program for the SSD1306 shows a shifted or broken picture. */
export class Sh1106 extends Commands {
  private ram = new Uint8Array(132 * 8);
  private col = 0;
  private page = 0;
  private line = 0;
  private offset = 0;
  private mux = 63;
  private contrast = 0x80;
  private right = false;
  private down = false;
  private all = false;
  private inverse = false;
  private pump = true;
  private dots?: Uint8Array;
  constructor() { super({ 0x81: 1, 0xa8: 1, 0xad: 1, 0xd3: 1, 0xd5: 1, 0xd9: 1, 0xda: 1, 0xdb: 1 }); }
  reset() {
    super.reset();
    (this.col = this.page = this.line = this.offset = 0), (this.mux = 63), (this.contrast = 0x80), (this.right = this.down = this.all = this.inverse = false), (this.pump = true), (this.dots = undefined);
  }
  data(v: number) {
    // (At the last column it stays.)
    if (this.col < 132) this.ram[this.page * 132 + this.col++] = v;
    this.dots = undefined;
  }
  protected take(c: number, [a]: number[]) {
    this.dots = undefined;
    if (c < 0x10) this.col = (this.col & 0xf0) | c;
    else if (c < 0x20) this.col = ((c & 15) << 4) | (this.col & 15);
    else if (c >= 0x40 && c < 0x80) this.line = c & 63;
    else if (c === 0x81) this.contrast = a;
    else if (c === 0xa0 || c === 0xa1) this.right = c === 0xa1;
    else if (c === 0xa4 || c === 0xa5) this.all = c === 0xa5;
    else if (c === 0xa6 || c === 0xa7) this.inverse = c === 0xa7;
    else if (c === 0xa8) this.mux = a & 63;
    else if (c === 0xad) this.pump = !!(a & 1);
    else if (c === 0xae || c === 0xaf) this.on = c === 0xaf;
    else if (c >= 0xb0 && c < 0xb8) this.page = c & 7;
    else if (c === 0xc0 || c === 0xc8) this.down = c === 0xc8;
    else if (c === 0xd3) this.offset = a & 63;
  }
  lit = () => (this.on && this.pump ? ones(this.picture()) : -1);
  private picture() {
    if (this.dots) return this.dots;
    const d = (this.dots = new Uint8Array(1024));
    this.count++;
    if (!this.on || !this.pump) return d;
    for (let y = 0; y <= this.mux; y++) {
      const row = ((this.down ? y : this.mux - y) + this.line + this.offset) & 63;
      for (let x = 0; x < 128; x++)
        if ((this.all || !!((this.ram[(row >> 3) * 132 + (this.right ? x + 2 : 129 - x)] >> (row & 7)) & 1)) !== this.inverse) d[y * 16 + (x >> 3)] |= 0x80 >> (x & 7);
    }
    return d;
  }
  screen(): Screen {
    const dots = this.picture();
    return { kind: 'oled', id: `${this.count}`, on: this.on && this.pump, w: 128, h: 64, dots, contrast: this.contrast };
  }
}

/** A window of memory that data fills, row by row or column by column. `x`, `y`: first and last. */
class Window {
  x = [0, 0];
  y = [0, 127];
  down = false;
  at: [number, number] = [0, 0];
  constructor(private cols: number) { this.reset(); }
  reset() { (this.x = [0, this.cols - 1]), (this.y = [0, 127]), (this.at = [0, 0]), (this.down = false); }
  set(axis: 'x' | 'y', a: number, b: number) {
    const most = axis === 'x' ? this.cols - 1 : 127;
    this[axis] = [a & most, b & most];
    this.at[axis === 'x' ? 0 : 1] = a & most;
  }
  next() {
    const { x, y, at } = this, step = (k: 0 | 1, r: number[]) => (at[k] === r[1] ? ((at[k] = r[0]), true) : (at[k]++, false));
    if (this.down) step(1, y) && step(0, x);
    else step(0, x) && step(1, y);
  }
}
const SIDE = 128;

/** SSD1327: 128 × 128 dots of 16 shades, two in a byte. */
export class Ssd1327 extends Commands {
  private ram = new Uint8Array(SIDE * (SIDE / 2));
  private win = new Window(64);
  private map = 0;
  private line = 0;
  private offset = 0;
  private mux = 127;
  private mode = 0xa4;
  private contrast = 0x7f;
  private rgb?: Uint8Array;
  constructor() { super({ 0x15: 2, 0x75: 2, 0x81: 1, 0xa0: 1, 0xa1: 1, 0xa2: 1, 0xa8: 1, 0xab: 1, 0xb1: 1, 0xb3: 1, 0xb6: 1, 0xb8: 15, 0xbc: 1, 0xbe: 1, 0xd5: 1, 0xfd: 1, 0x26: 7, 0x27: 7 }); }
  reset() {
    super.reset();
    this.win.reset(), (this.map = this.line = this.offset = 0), (this.mux = 127), (this.mode = 0xa4), (this.contrast = 0x7f), (this.rgb = undefined);
  }
  data(v: number) {
    const [x, y] = this.win.at;
    (this.ram[y * 64 + x] = v), this.win.next(), (this.rgb = undefined);
  }
  protected take(c: number, [a, b]: number[]) {
    if (c === 0x15) this.win.set('x', a, b);
    else if (c === 0x75) this.win.set('y', a, b);
    else if (c === 0x81) this.contrast = a;
    else if (c === 0xa0) (this.map = a), (this.win.down = !!(a & 4));
    else if (c === 0xa1) this.line = a & 127;
    else if (c === 0xa2) this.offset = a & 127;
    else if (c >= 0xa4 && c <= 0xa7) this.mode = c;
    else if (c === 0xa8) this.mux = a & 127;
    else if (c === 0xae || c === 0xaf) this.on = c === 0xaf;
    else return;
    this.rgb = undefined;
  }
  private picture() {
    if (this.rgb) return this.rgb;
    const out = (this.rgb = new Uint8Array(SIDE * SIDE * 3)), { map, mode } = this;
    this.count++;
    if (!this.on) return out;
    // Bit 0 of the map: columns from the other end; bit 1: the halves of a byte swapped; bit 4: rows from the other end.
    // The glass is mounted so that a picture is upright with bits 0 and 4 set.
    for (let y = 0; y <= this.mux; y++) {
      const row = ((map & 16 ? y : this.mux - y) + this.line + this.offset) & 127;
      for (let x = 0; x < SIDE; x++) {
        const c = map & 1 ? x : 127 - x, byte = this.ram[row * 64 + (c >> 1)], high = !(c & 1) !== !!(map & 2);
        const g = mode === 0xa5 ? 15 : mode === 0xa6 ? 0 : (high ? byte >> 4 : byte & 15) ^ (mode === 0xa7 ? 15 : 0);
        out.fill(g * 17, (y * SIDE + x) * 3, (y * SIDE + x) * 3 + 3);
      }
    }
    return out;
  }
  lit = () => (this.on ? (this.picture().reduce((s, v) => s + v, 0) / (SIDE * SIDE * 765)) * (this.contrast / 255) : -1);
  screen(): Screen {
    const rgb = this.picture();
    return { kind: 'tft', id: `${this.count}`, on: this.on, w: SIDE, h: SIDE, rgb, light: this.on ? 0.4 + (0.6 * this.contrast) / 255 : 0 };
  }
}

/** SSD1351: 128 × 128 dots of 65 536 colors. (What follows a command comes as data.) */
export class Ssd1351 extends Commands {
  private ram = new Uint16Array(SIDE * SIDE);
  private win = new Window(SIDE);
  private map = 0x40;
  private line = 0;
  private offset = 0;
  private mux = 127;
  private mode = 0xa6;
  private master = 15;
  private writes = false;
  private high = -1;
  private rgb?: Uint8Array;
  constructor() { super({ 0x15: 2, 0x75: 2, 0x96: 5, 0xa0: 1, 0xa1: 1, 0xa2: 1, 0xab: 1, 0xb1: 1, 0xb2: 3, 0xb3: 1, 0xb4: 3, 0xb5: 1, 0xb6: 1, 0xb8: 63, 0xbb: 1, 0xbe: 1, 0xc1: 3, 0xc7: 1, 0xca: 1, 0xfd: 1 }); }
  reset() {
    super.reset();
    this.win.reset(), (this.map = 0x40), (this.line = this.offset = 0), (this.mux = 127), (this.mode = 0xa6), (this.master = 15), (this.writes = false), (this.high = -1), (this.rgb = undefined);
  }
  command(v: number) { (this.writes = v === 0x5c), (this.high = -1), this.begin(v); }
  data(v: number) {
    if (!this.writes) return void this.argument(v);
    if (this.high < 0) return void (this.high = v);
    const [x, y] = this.win.at;
    (this.ram[y * SIDE + x] = (this.high << 8) | v), (this.high = -1), this.win.next(), (this.rgb = undefined);
  }
  protected take(c: number, [a, b]: number[]) {
    if (c === 0x15) this.win.set('x', a, b);
    else if (c === 0x75) this.win.set('y', a, b);
    else if (c === 0xa0) (this.map = a), (this.win.down = !!(a & 1));
    else if (c === 0xa1) this.line = a & 127;
    else if (c === 0xa2) this.offset = a & 127;
    else if (c >= 0xa4 && c <= 0xa7) this.mode = c;
    else if (c === 0xc7) this.master = a & 15;
    else if (c === 0xca) this.mux = a & 127;
    else if (c === 0xae || c === 0xaf) this.on = c === 0xaf;
    else return;
    this.rgb = undefined;
  }
  private picture() {
    if (this.rgb) return this.rgb;
    const out = (this.rgb = new Uint8Array(SIDE * SIDE * 3)), { map, mode } = this;
    this.count++;
    if (!this.on || mode === 0xa4) return out;
    // Bit 1 of the map: columns from the other end; bit 2 clear: red and blue swapped; bit 4: rows from the other end.
    // The glass is mounted so that a picture is upright with bit 4 set.
    for (let y = 0; y <= this.mux; y++) {
      const row = ((map & 16 ? y : this.mux - y) + this.line + this.offset) & 127;
      for (let x = 0; x < SIDE; x++) {
        const v = mode === 0xa5 ? 0xffff : this.ram[row * SIDE + (map & 2 ? 127 - x : x)] ^ (mode === 0xa7 ? 0xffff : 0);
        const [r, g, b] = [v >> 11, (v >> 5) & 63, v & 31], at = (y * SIDE + x) * 3;
        out[at + (map & 4 ? 0 : 2)] = (r << 3) | (r >> 2);
        out[at + 1] = (g << 2) | (g >> 4);
        out[at + (map & 4 ? 2 : 0)] = (b << 3) | (b >> 2);
      }
    }
    return out;
  }
  lit = () => (this.on ? (this.picture().reduce((s, v) => s + v, 0) / (SIDE * SIDE * 765)) * ((this.master + 1) / 16) : -1);
  screen(): Screen {
    const rgb = this.picture();
    return { kind: 'tft', id: `${this.count}`, on: this.on, w: SIDE, h: SIDE, rgb, light: this.on ? 0.4 + (0.6 * (this.master + 1)) / 16 : 0 };
  }
}

const CHIPS = { SSD1306: Mono1306, SH1106: Sh1106, SSD1327: Ssd1327, SSD1351: Ssd1351 };
export type OledChip = keyof typeof CHIPS;
/** The lowest supply the modules work from (V). */
export const OLED_LEAST = 2.8;
/** About 1 mA asleep; lit, more with more dots (`most`: all of them, A). */
const ohms = (lit: number, most: number) => 3.3 / (lit < 0 ? 0.001 : 0.004 + most * lit);
const dark = (s: Screen): Screen => ({ ...s, on: false, id: `${s.id}-` }) as Screen;

/** On SPI with four wires: D/C tells commands from data. */
export class OledSpi extends SpiPart {
  private chip: Controller;
  private dc = false;
  /** RES is low: it does nothing. (An open one counts as low, see the messages.) */
  private held = true;
  private byte = 0;
  private n = 0;
  constructor(chip: OledChip, private most: number) {
    super({ cs: 'cs', sck: 'clk', mosi: 'din' }, OLED_LEAST, 0, ['dc', 'rst']);
    this.chip = new CHIPS[chip]();
  }
  pin(id: string, high: boolean) {
    if (id === 'dc') this.dc = high;
    else if (id === 'rst') {
      if (!high && !this.held) this.chip.reset();
      this.held = !high;
    } else super.pin(id, high);
  }
  supply(v: number) {
    if (this.on && v < this.works) this.chip.reset();
    super.supply(v);
  }
  protected begin() { this.n = this.byte = 0; }
  protected next = () => null;
  protected bit(high: boolean) {
    this.byte = ((this.byte << 1) | +high) & 255;
    if (++this.n < 8) return;
    this.n = 0;
    if (this.held) return;
    if (this.dc) this.chip.data(this.byte);
    else this.chip.command(this.byte);
  }
  load = () => ohms(this.on ? this.chip.lit() : -1, this.most);
  drives = () => ({});
  state = () => ({ held: +this.held });
  screen = () => (this.on ? this.chip.screen() : dark(this.chip.screen()));
}

/** On I²C: DIN is the data wire, CLK the clock. */
export class OledI2c implements Module, I2cTarget {
  readonly target = this;
  readonly i2c: [string, string] = ['din', 'clk'];
  readonly pins: { id: string; high: boolean }[];
  readonly peers: Record<string, PinPeer>;
  address: number;
  private chip: Controller;
  private on = false;
  private held = true;
  private control = -1;
  /** `fixed`: the address, or 0 when D/C sets it (0x3C low, 0x3D high). */
  constructor(chip: OledChip, private most: number, fixed: number) {
    this.chip = new CHIPS[chip]();
    this.address = fixed || 0x3c;
    this.pins = ['rst', ...(fixed ? [] : ['dc'])].map((id) => ({ id, high: false }));
    // (The reset comes in the board's time, as the bytes do.)
    this.peers = Object.fromEntries(this.pins.map(({ id }) => [id, { talks: false, attach: () => {}, drive: (level: 0 | 1 | null) => level !== null && this.pin(id, level === 1) } satisfies PinPeer]));
  }
  get powered() { return this.on && !this.held; }
  pin(id: string, high: boolean) {
    if (id === 'dc') this.address = high ? 0x3d : 0x3c;
    else {
      if (!high && !this.held) this.chip.reset();
      this.held = !high;
    }
  }
  start() { this.control = -1; }
  stop() {}
  reset() { this.chip.reset(); }
  /** A control byte says what follows: one byte (bit 7) or all until the end, data (bit 6) or commands. */
  write(v: number) {
    if (this.control < 0) this.control = v;
    else {
      if (this.control & 0x40) this.chip.data(v);
      else this.chip.command(v);
      if (this.control & 0x80) this.control = -1;
    }
    return true;
  }
  read = () => 0;
  supply(v: number) {
    if (this.on && v < OLED_LEAST) this.chip.reset();
    this.on = v >= OLED_LEAST;
  }
  load = () => ohms(this.on ? this.chip.lit() : -1, this.most);
  state = () => ({ held: +this.held });
  screen = () => (this.on ? this.chip.screen() : dark(this.chip.screen()));
}
