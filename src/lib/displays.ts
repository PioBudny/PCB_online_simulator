// The electronics of the display modules: the HD44780 character LCD controller (alone, or behind the PCF8574 of an I²C
// backpack) and the SSD1306 OLED (the engine's). A module gets what a board sends on its I²C bus or on its pins
// (`Sim.wireModules`), and says what its screen shows (`Screen`, drawn by parts/display.ts).
import { Ssd1306 } from 'brownout/internals/sim/engine/i2c-devices';
import type { I2cTarget } from './i2c';
import type { Params } from './parts/types';
import type { LineEnd, PinPeer } from './pinlines';

/** What a screen shows. `id` changes with the picture. */
export type Screen =
  /** Character LCD: codes of the cells row by row, the program's own characters (8 rows of 5 dots each), the cell of
   *  the cursor (−1: none), whether that cell blinks; `raw`: not set up yet (the first row shows blocks). */
  | { kind: 'lcd'; id: string; on: boolean; raw: boolean; cells: number[]; own: number[]; cursor: number; line: boolean; blink: boolean; light?: number; }
  /** OLED: a bit per dot, rows of width / 8 bytes, the leftmost dot in the highest bit. */
  | { kind: 'oled'; id: string; on: boolean; w: number; h: number; dots: Uint8Array; contrast: number }
  /** Color display: red, green, blue of each dot, row by row; `light`: of its backlight (0–1). */
  | { kind: 'tft'; id: string; on: boolean; w: number; h: number; rgb: Uint8Array; light: number }
  /** LEDs in a row or rows: red, green, blue (0–255) of each. */
  | { kind: 'leds'; id: string; rgb: Uint8Array };

/** The voltage of a pin against the module's −. */
export type Volts = (pin: string) => number;
/** What an engine element `module_drive` does: `v` volts through `r` ohms, or nothing. */
export type Drive = { v: number; r: number } | null;

/** A module of a part: the electronics that the engine does not simulate. */
export interface Module {
  /** On the bus of the part's pins `sda` and `scl` (or those that `i2c` names). */
  target?: I2cTarget;
  i2c?: [sda: string, scl: string];
  /** On a line of two wires that several chips share (RS-485, CAN). */
  bus?: { pins: [string, string]; end: LineEnd };
  /** Addressable LEDs: the pin that hands the data on, and who gets it (null: nobody). */
  chain?: { from: string; to: string; next(m: Module | null): void };
  /** Pins that take levels directly, in the order to read them when they are not driven by a board (the clock last);
   *  `high`: what an open pin reads as. */
  pins?: { id: string; high: boolean }[];
  pin?(id: string, high: boolean): void;
  /** What it is on its pins that a board reaches, in the board's time (see pinlines.ts); from other sources those pins
   *  come as `pins`. */
  peers?: Record<string, PinPeer>;
  /** The voltage its wire has in the circuit (pin `data`), once a step: whether something holds it high while nobody
   *  drives it. */
  wire?(volts: number): void;
  /** The settings that may change while it runs. */
  set?(p: Params): void;
  /** Its supply voltage now. */
  supply(volts: number): void;
  /** What it draws from its supply (Ω). */
  load?(): number;
  /** Time passed (s). */
  tick?(h: number): void;
  /** The voltages on its pins, once a step. */
  sense?(v: Volts): void;
  /** What its engine elements `module_drive` do now, by their place in the part's list. */
  drives?(): Record<number, Drive>;
  /** Whether its output pin is high (engine element `module_out`, the part's second). */
  output?(): boolean;
  /** What moves in the drawing (`View.state`). */
  state?(): Record<string, number>;
  screen?(): Screen;
  /** An infrared LED: the pins of the boards that switch it, its current, and its light for the receivers. */
  emitter?: { clear(): void; tap(): PinPeer; current(amps: number): void; light(): { from: string; on: boolean; delay: number }[] };
  /** An infrared receiver: light of an LED comes or goes, `delay` seconds from now. */
  irLight?(from: string, on: boolean, delay: number): void;
}

/** Where each row of the glass starts in the controller's memory. */
const ROWS = [0x00, 0x40];
/** The lowest supply the controllers work from (V). */
const LCD_MIN = 2.7, OLED_MIN = 2.8;

/** The HD44780: instructions and data come on the falling edge of E, whole bytes or in two halves on D7–D4. */
export class Hd44780 {
  private ram = new Uint8Array(128).fill(0x20);
  private own = new Uint8Array(64);
  private at = 0;
  private toOwn = false;
  private half = -1;
  private wide = true;
  private two = false;
  private set = false;
  private step = 1;
  private follow = false;
  private on = false;
  private line = false;
  private blink = false;
  private shift = 0;
  /** Counts the changes of the picture. */
  version = 0;

  constructor(readonly cols: number, readonly rows: number) {}

  /** A falling edge of E with these levels on RS and D7–D0. */
  latch(rs: boolean, data: number) {
    if (!this.wide) {
      if (this.half < 0) return void (this.half = data >> 4);
      data = (this.half << 4) | (data >> 4);
      this.half = -1;
    }
    this.version++;
    if (rs) this.write(data);
    else this.instruction(data);
  }
  private write(v: number) {
    if (this.toOwn) {
      this.own[this.at & 63] = v & 31;
      this.at = (this.at + this.step) & 63;
      return;
    }
    this.ram[this.at] = v;
    this.move(this.step);
    if (this.follow) this.scroll(this.step);
  }
  private move(d: number) {
    // Two rows of 40: 00–27 and 40–67; one row of 80: 00–4F.
    const row = this.two ? this.at & 0x40 : 0, n = this.two ? 40 : 80;
    const x = (this.at & (this.two ? 0x3f : 0x7f)) + d;
    this.at = x >= 0 && x < n ? row + x : ((this.two ? row ^ 0x40 : 0) + ((x + n) % n)) & 0x7f;
  }
  private scroll(d: number) {
    const n = this.two ? 40 : 80;
    this.shift = (this.shift + d + n) % n;
  }
  private instruction(v: number) {
    if (v & 0x80) (this.at = v & 0x7f), (this.toOwn = false);
    else if (v & 0x40) (this.at = v & 0x3f), (this.toOwn = true);
    else if (v & 0x20) {
      this.wide = !!(v & 0x10);
      this.half = -1;
      this.two = !!(v & 0x08);
      this.set = true;
    } else if (v & 0x10) {
      const d = v & 0x04 ? 1 : -1;
      if (v & 0x08) this.scroll(-d);
      else this.move(d);
    } else if (v & 0x08) (this.on = !!(v & 4)), (this.line = !!(v & 2)), (this.blink = !!(v & 1));
    else if (v & 0x04) (this.step = v & 2 ? 1 : -1), (this.follow = !!(v & 1));
    else if (v) {
      if (v === 1) this.ram.fill(0x20), (this.step = 1);
      (this.at = 0), (this.toOwn = false), (this.shift = 0);
    }
  }
  screen(): Screen {
    const { cols, rows, two } = this;
    const cells: number[] = [];
    let cursor = -1;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        // Rows 3 and 4 of a 4-row glass go on where rows 1 and 2 end.
        const x = c + (r >> 1) * cols + this.shift;
        const a = two ? ROWS[r & 1] + (x % 40) : r & 1 ? -1 : x % 80;
        if (a === this.at && !this.toOwn) cursor = cells.length;
        cells.push(a < 0 ? 0x20 : this.ram[a]);
      }
    const { on, set, line, blink } = this;
    return { kind: 'lcd', id: `${this.version}`, on, raw: !set, cells, own: [...this.own], cursor: line || blink ? cursor : -1, line, blink };
  }
}

/** A character LCD wired pin by pin. */
export class LcdModule implements Module {
  // The controller's own pull-ups hold every input but E high.
  readonly pins = [...['rs', 'rw', 'd0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'].map((id) => ({ id, high: true })), { id: 'e', high: false }];
  private chip: Hd44780;
  private level: Record<string, boolean> = {};
  private powered = false;
  private resets = 0;
  constructor(private cols: number, private rows: number) {
    this.chip = new Hd44780(cols, rows);
  }
  pin(id: string, high: boolean) {
    const { level } = this;
    const fell = id === 'e' && level.e && !high;
    level[id] = high;
    // R/W high asks the display to talk: nothing is written.
    if (fell && this.powered && !level.rw) this.chip.latch(level.rs, [0, 1, 2, 3, 4, 5, 6, 7].reduce((v, k) => v | (+!!level[`d${k}`] << k), 0));
  }
  supply(v: number) {
    if (v < LCD_MIN && this.powered) (this.chip = new Hd44780(this.cols, this.rows)), this.resets++;
    this.powered = v >= LCD_MIN;
  }
  screen(): Screen {
    const s = this.chip.screen();
    return { ...s, id: `${this.resets}.${s.id}` };
  }
}

/** A character LCD with an I²C backpack: the outputs P0–P7 of its PCF8574 are RS, R/W, E, the backlight and D4–D7. */
export class LcdI2cModule implements Module, I2cTarget {
  readonly target = this;
  powered = false;
  /** All outputs are high after power-on: the backlight is lit. */
  private out = 0xff;
  private chip: Hd44780;
  private resets = 0;
  constructor(private cols: number, private rows: number, readonly address: number) {
    this.chip = new Hd44780(cols, rows);
  }
  start() {}
  stop() {}
  read = () => this.out;
  write(v: number) {
    if (this.out & 4 && !(v & 4) && !(v & 2)) this.chip.latch(!!(v & 1), v & 0xf0);
    this.out = v;
    return true;
  }
  reset() {
    this.chip = new Hd44780(this.cols, this.rows);
    this.out = 0xff;
    this.resets++;
  }
  supply(v: number) {
    if (v < LCD_MIN && this.powered) this.reset();
    this.powered = v >= LCD_MIN;
  }
  private get lit() {
    return this.powered && !!(this.out & 8);
  }
  load = () => (this.lit ? 200 : 2500);
  screen(): Screen {
    const s = this.chip.screen();
    return { ...s, light: +this.lit, id: `${this.resets}.${s.id}.${+this.lit}` } as Screen;
  }
}

export class OledModule implements Module {
  readonly target: Ssd1306;
  private last?: ReturnType<Ssd1306['image']>;
  private count = 0;
  constructor(height: 32 | 64, address: number) {
    this.target = new Ssd1306({ address, height });
  }
  supply(v: number) {
    if (v < OLED_MIN && this.target.powered) this.target.reset();
    this.target.powered = v >= OLED_MIN;
  }
  /** About 1 mA asleep, 5–20 mA lit, more with more dots. */
  load = () => {
    if (!this.target.lit) return 5000;
    const { pixels } = this.target.image();
    let n = 0;
    for (let b of pixels) for (; b; b &= b - 1) n++;
    return 5 / (0.004 + (0.016 * n) / (pixels.length * 8));
  };
  screen(): Screen {
    const m = this.target.image();
    if (m !== this.last) (this.last = m), this.count++;
    return { kind: 'oled', id: `${this.count}`, on: m.on && this.target.powered, w: m.width, h: m.height, dots: m.pixels, contrast: m.contrast };
  }
}
