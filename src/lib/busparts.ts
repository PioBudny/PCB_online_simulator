// The electronics of chips and modules on I²C, SPI, RS-485 and CAN: memory, clock, current meter, port expander, D/A and
// A/D converters, motion sensor, microSD card, line drivers. What they hear and answer on a board's pins comes at the
// board's own time (see i2c.ts and pinlines.ts); voltages are looked at and put out once a simulation step.
import type { Drive, Module, Volts } from './displays';
import type { I2cTarget } from './i2c';
import type { Params } from './parts/types';
import { LineEnd, type PinLine, type PinPeer } from './pinlines';
import { sdImage } from './sdimage';

// ---- I²C ----

/** An I²C chip: `address` 7 bits, bytes in and out. `works`: the lowest supply (V). */
abstract class I2cPart implements Module, I2cTarget {
  address = 0;
  powered = false;
  /** Seconds of simulation. */
  protected t = 0;
  /** Bytes since the last start of a write. */
  protected got = 0;
  readonly target: I2cTarget = this;
  constructor(readonly i2c: [string, string], protected works = 2.5, protected ohms = 50_000) {}
  start() { this.got = 0; }
  abstract write(value: number): boolean;
  abstract read(): number;
  stop() {}
  reset() { this.got = 0; }
  supply(v: number) {
    const on = v >= this.works;
    if (!on && this.powered) this.reset();
    this.powered = on;
  }
  tick(h: number) { this.t += h; }
  load = () => this.ohms;
}
/** Address pins, open = low. */
const addressPins = (ids: string[]) => ids.map((id) => ({ id, high: false }));

/** 24LC256: 32 KB, written in pages of 64 bytes, each of which takes 5 ms. */
export class Eeprom extends I2cPart {
  private memory = new Uint8Array(32768).fill(0xff);
  private at = 0;
  private page: [number, number][] = [];
  private busy = 0;
  private locked = false;
  readonly pins = addressPins(['7', '1', '2', '3']);
  constructor() {
    super(['5', '6'], 2.5, 1e6);
    this.address = 0x50;
    // (While it writes it does not answer.)
    Object.defineProperty(this, 'powered', { get: () => this.on && this.t >= this.busy, set: (v: boolean) => (this.on = v) });
  }
  private on = false;
  pin(id: string, high: boolean) {
    if (id === '7') this.locked = high;
    else this.address = (this.address & ~(1 << (+id - 1))) | (+high << (+id - 1));
  }
  write(v: number) {
    if (this.got++ < 2) this.at = ((this.at << 8) | v) & 0x7fff;
    else {
      if (!this.locked) this.page.push([this.at, v]);
      this.at = (this.at & ~63) | ((this.at + 1) & 63);
    }
    return true;
  }
  read() {
    const v = this.memory[this.at];
    this.at = (this.at + 1) & 0x7fff;
    return v;
  }
  stop() {
    if (this.page.length) this.busy = this.t + 5e-3;
    for (const [a, v] of this.page) this.memory[a] = v;
    this.page = [];
  }
}

const bcd = (v: number) => ((v / 10) << 4) | (v % 10);
const unbcd = (v: number) => (v >> 4) * 10 + (v & 15);
/** DS3231: the clock starts with the computer's time; SQW gives 1 Hz when the program asks for it. */
export class ClockChip extends I2cPart {
  private regs = new Uint8Array(19);
  private at = 0;
  private celsius = 21;
  /** Its time (ms, as if in UTC) at t = 0. */
  private zero: number;
  private set24 = true;
  constructor(now = Date.now(), offset = new Date().getTimezoneOffset()) {
    super(['sda', 'scl'], 2.3, 20_000);
    this.address = 0x68;
    this.zero = Math.floor(now / 1000) * 1000 - offset * 60_000;
    this.regs[14] = 0x1c;
  }
  set(p: Params) { this.celsius = +p.temp; }
  private time = () => this.zero + this.t * 1000;
  private latch() {
    const d = new Date(this.time()), h = d.getUTCHours();
    const hour = this.set24 ? bcd(h) : 0x40 | (h >= 12 ? 0x20 : 0) | bcd(h % 12 || 12);
    this.regs.set([bcd(d.getUTCSeconds()), bcd(d.getUTCMinutes()), hour, d.getUTCDay() || 7, bcd(d.getUTCDate()), bcd(d.getUTCMonth() + 1), bcd(d.getUTCFullYear() % 100)]);
    const quarter = Math.round(this.celsius * 4);
    (this.regs[17] = quarter >> 2), (this.regs[18] = (quarter & 3) << 6);
  }
  start() { super.start(), this.latch(); }
  write(v: number) {
    if (!this.got++) this.at = v % 19;
    else {
      if (this.at < 17) this.regs[this.at] = v;
      if (this.at < 7) {
        const r = this.regs;
        this.set24 = !(r[2] & 0x40);
        const hour = this.set24 ? unbcd(r[2] & 0x3f) : (unbcd(r[2] & 0x1f) % 12) + (r[2] & 0x20 ? 12 : 0);
        this.zero = Date.UTC(2000 + unbcd(r[6]), unbcd(r[5] & 0x1f) - 1, unbcd(r[4]), hour, unbcd(r[1]), unbcd(r[0] & 0x7f)) - this.t * 1000;
      }
      this.at = (this.at + 1) % 19;
    }
    return true;
  }
  read() {
    const v = this.regs[this.at];
    this.at = (this.at + 1) % 19;
    return v;
  }
  /** SQW only pulls low (its element is the third). */
  drives = (): Record<number, Drive> => ({ 2: this.powered && !(this.regs[14] & 0x1c) && this.time() % 1000 >= 500 ? { v: 0, r: 50 } : null });
}

/** INA219 with a shunt of 0.1 Ω: voltage of the load and its current. */
export class CurrentMeter extends I2cPart {
  private regs = new Uint16Array(6);
  private at = 0;
  private high = 0;
  constructor(address: number) {
    super(['sda', 'scl'], 3, 5000);
    this.address = address;
    this.reset();
  }
  reset() { super.reset(), this.regs.fill(0), (this.regs[0] = 0x399f); }
  sense(v: Volts) {
    const r = this.regs, bus = Math.max(0, Math.min(32, v('vin-'))), shunt = v('vin+') - v('vin-');
    const most = 4000 << ((r[0] >> 11) & 3), s = Math.max(-most, Math.min(most, Math.round(shunt / 1e-5)));
    r[1] = s, r[2] = (Math.round(bus / 4e-3) << 3) | 2;
    const amps = Math.trunc((s * r[5]) / 4096);
    r[4] = amps, r[3] = Math.trunc((Math.abs(amps) * (r[2] >> 3)) / 5000);
  }
  write(v: number) {
    const k = this.got++;
    if (!k) this.at = v % 6;
    else if (k & 1) this.high = v;
    else if (this.at === 0 && this.high & 0x80) this.reset();
    else if (this.at === 0 || this.at === 5) this.regs[this.at] = (this.high << 8) | v;
    return true;
  }
  private low = false;
  start() { super.start(), (this.low = false); }
  read() {
    const v = this.regs[this.at];
    this.low = !this.low;
    return this.low ? v >> 8 : v & 255;
  }
}

/** PCF8574: eight pins that are either pulled low or let go (held high by a weak current), and read back. Pins of the
 *  chip: A0–A2 = 1–3, P0–P3 = 4–7, P4–P7 = 9–12, INT = 13. Elements 1–8 drive P0–P7, 9 drives INT. */
const PORT = ['4', '5', '6', '7', '9', '10', '11', '12'];
export class PortExpander extends I2cPart {
  private out = 0xff;
  private now = 0xff;
  private seen = 0xff;
  readonly pins = addressPins(['1', '2', '3']);
  constructor(private base: number) {
    super(['15', '14'], 2.5, 1e5);
    this.address = base;
  }
  reset() { super.reset(), (this.out = 0xff); }
  pin(id: string, high: boolean) { this.address = (this.address & ~(1 << (+id - 1))) | (+high << (+id - 1)); }
  private volts = 5;
  supply(v: number) { super.supply(v), (this.volts = v); }
  sense(v: Volts) { this.now = PORT.reduce((n, id, k) => n | (+(v(id) > this.volts / 2) << k), 0); }
  write(v: number) { return (this.out = v), true; }
  read() { return (this.seen = this.now & this.out); }
  drives(): Record<number, Drive> {
    const up = { v: this.volts, r: 40_000 };
    return Object.fromEntries([...PORT.map((_, k) => [k + 1, !this.powered ? null : (this.out >> k) & 1 ? up : { v: 0, r: 40 }]), [9, this.powered && (this.now & this.out) !== this.seen ? { v: 0, r: 60 } : null]]);
  }
}

/** MCP4725: a voltage of 0 … supply in 4096 steps; what is stored in its EEPROM comes back with the supply. */
export class DacI2c extends I2cPart {
  private value = 0x800;
  private kept = 0x800;
  private off = false;
  private bytes: number[] = [];
  private volts = 0;
  readonly pins = addressPins(['a0']);
  constructor() { super(['sda', 'scl'], 2.7, 20_000), (this.address = 0x60); }
  pin(_: string, high: boolean) { this.address = 0x60 | +high; }
  supply(v: number) { super.supply(v), (this.volts = v); }
  reset() { super.reset(), (this.value = this.kept), (this.off = false); }
  start() { super.start(), (this.bytes = []), (this.out = -1); }
  write(v: number) {
    const b = this.bytes;
    b.push(v);
    if (!(b[0] & 0xc0)) {
      if (b.length === 2) (this.value = ((b[0] & 15) << 8) | b[1]), (this.off = !!(b[0] & 0x30)), (this.bytes = []);
    } else if (b.length === 3) {
      (this.value = (b[1] << 4) | (b[2] >> 4)), (this.off = !!(b[0] & 6));
      if ((b[0] & 0xe0) === 0x60) this.kept = this.value;
      this.bytes = [];
    }
    return true;
  }
  private out = -1;
  read() { return [0xc0, this.value >> 4, (this.value & 15) << 4, this.kept >> 8, this.kept & 255][(this.out = (this.out + 1) % 5)]; }
  drives = (): Record<number, Drive> => ({ 1: !this.powered ? null : this.off ? { v: 0, r: 1000 } : { v: (this.volts * this.value) / 4096, r: 1 } });
}

/** MPU-6050 lying flat, or tilted as set: gravity on three axes, and the turning while the setting changes. */
export class MotionChip extends I2cPart {
  private regs = new Uint8Array(128);
  private at = 0;
  private aim: [number, number] = [0, 0];
  private tilt: [number, number] = [0, 0];
  private rate = [0, 0, 0];
  readonly pins = addressPins(['ad0']);
  constructor() { super(['sda', 'scl'], 2.8, 1300), this.reset(); }
  pin(_: string, high: boolean) { this.address = 0x68 | +high; }
  set(p: Params) { this.aim = [+p.tiltX, +p.tiltY]; }
  reset() { super.reset(), this.regs.fill(0), (this.regs[0x6b] = 0x40), (this.regs[0x75] = 0x68), (this.address ||= 0x68); }
  tick(h: number) {
    super.tick(h);
    if (h <= 0) return;
    // A turn takes about a tenth of a second.
    this.tilt = this.tilt.map((a, k) => {
      const next = a + (this.aim[k] - a) * Math.min(1, h / 0.1);
      this.rate[k] = (next - a) / h;
      return next;
    }) as [number, number];
  }
  private measure() {
    if (this.regs[0x6b] & 0x40) return;
    const [x, y] = this.tilt.map((a) => (a * Math.PI) / 180), r = this.regs;
    // (Turned about the X axis: Y goes up; about the Y axis: X goes down.)
    const g = [-Math.sin(y), Math.sin(x) * Math.cos(y), Math.cos(x) * Math.cos(y)];
    const put = (k: number, v: number) => ((v = Math.max(-32768, Math.min(32767, Math.round(v)))), (r[k] = (v >> 8) & 255), (r[k + 1] = v & 255));
    g.forEach((v, k) => put(0x3b + 2 * k, (v * 16384) / (1 << ((r[0x1c] >> 3) & 3))));
    put(0x41, (25 - 36.53) * 340);
    this.rate.forEach((v, k) => put(0x43 + 2 * k, (v * 131) / (1 << ((r[0x1b] >> 3) & 3))));
    r[0x3a] = 1;
  }
  start() { super.start(), this.measure(); }
  write(v: number) {
    if (!this.got++) this.at = v & 127;
    else {
      if (this.at === 0x6b && v & 0x80) this.reset();
      else if (this.at !== 0x75 && (this.at < 0x3a || this.at > 0x48)) this.regs[this.at] = v;
      this.at = (this.at + 1) & 127;
    }
    return true;
  }
  read() {
    const v = this.regs[this.at];
    this.at = (this.at + 1) & 127;
    return v;
  }
}

// ---- SPI ----

/** A chip on SPI: bits come in while CS is low, at the rising edge of the clock, and go out after the falling one (modes 0
 *  and 3). `ids`: its pins. */
export abstract class SpiPart implements Module {
  protected on = false;
  protected volts = 0;
  private cs = true;
  private clk = false;
  private data = false;
  /** What MISO says: null lets it go. */
  private says: 0 | 1 | null = null;
  private line?: PinLine;
  readonly peers: Record<string, PinPeer>;
  readonly pins: { id: string; high: boolean }[];
  /** `more`: other pins that it listens to; `works`: the lowest supply (V); `ohms`: what it draws. */
  constructor(private ids: { cs: string; sck: string; mosi: string; miso?: string }, protected works: number, protected ohms: number, more: string[] = []) {
    const hear = (id: string): PinPeer => ({ talks: false, attach: () => {}, drive: (level) => level !== null && this.pin(id, level === 1) });
    const { cs, sck, mosi, miso } = ids, self = this;
    this.peers = {
      ...Object.fromEntries([...more, cs, mosi, sck].map((id) => [id, hear(id)])),
      ...(miso && { [miso]: { get talks() { return self.says !== null; }, attach: (line: PinLine) => ((this.line = line), this.tell()), drive: () => {} } }),
    };
    this.pins = [...more.map((id) => ({ id, high: false })), { id: cs, high: true }, { id: mosi, high: false }, { id: sck, high: false }];
  }
  /** CS went low; CS went high; a bit came in (`time`: of the board, s); the next bit to go out. */
  protected abstract begin(): void;
  protected end() {}
  protected abstract bit(high: boolean): void;
  protected abstract next(): 0 | 1 | null;
  private tell() { this.line?.pull(this.says === 0); }
  pin(id: string, high: boolean) {
    const { cs, sck, mosi } = this.ids;
    if (id === mosi) this.data = high;
    else if (id === cs) {
      if (high === this.cs) return;
      this.cs = high;
      if (high) this.end(), (this.says = null);
      else this.begin(), (this.says = this.on ? this.next() : null);
      this.tell();
    } else if (id === sck) {
      if (high === this.clk) return;
      this.clk = high;
      if (this.cs || !this.on) return;
      if (high) this.bit(this.data);
      else (this.says = this.next()), this.tell();
    }
  }
  supply(v: number) { (this.volts = v), (this.on = v >= this.works); }
  load = () => this.ohms;
  protected miso = (): Drive => (this.says === null ? null : { v: this.says * this.volts, r: 100 });
  drives(): Record<number, Drive> { return { 1: this.miso() }; }
}

/** MCP3008: start bit, single or difference, channel; then an empty bit and the 10 bits of the voltage. */
export class AdcSpi extends SpiPart {
  private seen = 0;
  private word = 0;
  private out: (0 | 1 | null)[] = [];
  private v: number[] = [];
  private ref = 5;
  constructor() { super({ cs: '10', sck: '13', mosi: '11', miso: '12' }, 2.7, 10_000); }
  sense(v: Volts) {
    // (Against AGND.)
    this.v = Array.from({ length: 8 }, (_, k) => v(String(k + 1)) - v('14'));
    this.ref = v('15') - v('14');
  }
  protected begin() { (this.seen = 0), (this.word = 0), (this.out = []); }
  protected bit(high: boolean) {
    if (!this.seen && !high) return;
    if (++this.seen > 5) return;
    this.word = (this.word << 1) | +high;
    if (this.seen < 5) return;
    const single = this.word & 8, ch = this.word & 7, u = single ? this.v[ch] : this.v[ch] - this.v[ch ^ 1];
    const n = Math.max(0, Math.min(1023, Math.floor((1024 * (u ?? 0)) / Math.max(0.25, this.ref))));
    const bits = Array.from({ length: 10 }, (_, k) => ((n >> (9 - k)) & 1) as 0 | 1);
    this.out = [null, 0, ...bits, ...bits.slice(0, 9).reverse()];
  }
  protected next = () => (this.seen < 5 ? null : (this.out.shift() ?? 0));
}

/** MCP4921: 4 bits of settings and 12 of the value; the output changes when CS goes high and LDAC is low. */
export class DacSpi extends SpiPart {
  private bits: number[] = [];
  private kept = 0;
  private now = 0;
  private hold = false;
  private vref = 0;
  constructor() { super({ cs: '2', sck: '3', mosi: '4' }, 2.7, 15_000, ['5']); }
  sense(v: Volts) { this.vref = v('6'); }
  protected begin() { this.bits = []; }
  protected bit(high: boolean) { this.bits.push(+high); }
  protected next = () => null;
  protected end() {
    if (this.bits.length < 16) return;
    const word = this.bits.slice(0, 16).reduce((n, b) => (n << 1) | b, 0);
    if (word & 0x8000) return; // (that is for the second converter of the MCP4922)
    this.kept = word;
    if (!this.hold) this.now = word;
  }
  pin(id: string, high: boolean) {
    if (id !== '5') return super.pin(id, high);
    this.hold = high;
    if (!high) this.now = this.kept;
  }
  drives(): Record<number, Drive> {
    if (!this.on || !(this.now & 0x1000)) return { 1: this.on ? { v: 0, r: 500_000 } : null };
    return { 1: { v: Math.min(this.volts - 0.01, (Math.max(0, this.vref) * (this.now & 0xfff) * (this.now & 0x2000 ? 1 : 2)) / 4096), r: 1 } };
  }
}

const crc16 = (data: Uint8Array) => {
  let c = 0;
  for (const b of data) for (let k = 7; k >= 0; k--) c = ((c << 1) ^ ((((b >> k) ^ (c >> 15)) & 1) * 0x1021)) & 0xffff;
  return c;
};
/** A microSD card (SDHC, 32 MB of it formatted as FAT16) in SPI mode: commands of 6 bytes, blocks of 512. */
export class SdCard extends SpiPart {
  readonly sectors = sdImage();
  private byte = 0;
  private n = 0;
  private cmd: number[] = [];
  private out: number[] = [];
  private outBits = 0;
  private idle = true;
  private app = false;
  private tries = 0;
  /** Blocks that are read one after another; where a block goes that comes in. */
  private reading = -1;
  private writing = -1;
  private many = false;
  private block: number[] | null = null;
  constructor() { super({ cs: 'cs', sck: 'sck', mosi: 'mosi', miso: 'miso' }, 3, 200); }
  supply(v: number) {
    super.supply(v);
    if (!this.on) (this.idle = true), (this.tries = 0), (this.reading = this.writing = -1);
  }
  protected begin() { (this.n = 0), (this.byte = 0), (this.outBits = 0), (this.cmd = []), (this.out = []); }
  protected end() { (this.reading = -1), (this.block = null); }
  protected next(): 0 | 1 {
    // (An empty line is high.)
    const v = this.out[0] ?? 0xff, bit = ((v >> (7 - this.outBits)) & 1) as 0 | 1;
    if (++this.outBits === 8) (this.outBits = 0), this.out.shift();
    return bit;
  }
  protected bit(high: boolean) {
    this.byte = ((this.byte << 1) | +high) & 255;
    if (++this.n < 8) return;
    this.n = 0;
    this.take(this.byte);
  }
  private send(b: Uint8Array) {
    const c = crc16(b);
    this.out.push(0xff, 0xfe, ...b, c >> 8, c & 255);
  }
  private sector = (k: number) => this.sectors.get(k) ?? new Uint8Array(512);
  private take(v: number) {
    if (this.writing >= 0) {
      if (this.block) {
        this.block.push(v);
        if (this.block.length < 514) return;
        this.sectors.set(this.writing, Uint8Array.from(this.block.slice(0, 512)));
        this.block = null;
        this.out = [0x05, 0x00, 0x00, 0xff];
        this.writing = this.many ? this.writing + 1 : -1;
      } else if (v === (this.many ? 0xfc : 0xfe)) this.block = [];
      else if (v === 0xfd && this.many) (this.writing = -1), (this.out = [0xff, 0x00, 0xff]);
      return;
    }
    if (this.cmd.length || (v & 0xc0) === 0x40) {
      this.cmd.push(v);
      if (this.cmd.length < 6) return;
      const [c, a, b, d, e] = this.cmd;
      this.cmd = [];
      this.command(c & 63, ((a << 24) | (b << 16) | (d << 8) | e) >>> 0);
    } else if (this.reading >= 0 && this.out.length < 2) this.send(this.sector(++this.reading));
  }
  private command(c: number, arg: number) {
    const app = this.app, r1 = (more = 0) => (this.out = [0xff, +this.idle | more]);
    this.app = false;
    this.reading = -1;
    if (c === 0) (this.idle = true), (this.tries = 0), r1();
    else if (c === 8) r1(), this.out.push(0, 0, 1, arg & 255);
    else if (c === 55) (this.app = true), r1();
    else if ((c === 41 && app) || c === 1) (this.idle = ++this.tries < 2), r1();
    else if (c === 58) r1(), this.out.push(this.idle ? 0 : 0xc0, 0xff, 0x80, 0);
    else if (this.idle) r1(4);
    else if (c === 9) r1(), this.send(Uint8Array.from([0x40, 0x0e, 0, 0x32, 0x5b, 0x59, 0, 0, 0, 0x3f, 0x7f, 0x80, 0x0a, 0x40, 0, 1]));
    else if (c === 10) r1(), this.send(Uint8Array.from([3, 0x53, 0x44, 0x53, 0x49, 0x4d, 0x20, 0x20, 0x10, 0, 0, 0, 1, 1, 0x6a, 1]));
    else if (c === 13) r1(), this.out.push(0);
    else if (c === 17 || c === 18) r1(), this.send(this.sector(arg)), (this.reading = c === 18 ? arg : -1);
    else if (c === 24 || c === 25) r1(), (this.writing = arg), (this.many = c === 25);
    else if (c === 12) this.out = [0xff, 0xff, 0];
    else if (c === 16 || c === 59 || c === 23 || c === 32 || c === 33 || c === 38) r1();
    else r1(4);
  }
}

// ---- Line drivers ----

/** MAX485: DI goes out on A and B while DE is high; RO says what is on them while RE is low. Pins of the chip: RO 1, RE 2,
 *  DE 3, DI 4, A 6, B 7. Elements 1–3 drive RO, A and B. */
export class Rs485 implements Module {
  private volts = 0;
  private di = true;
  private de = false;
  private re = true;
  private hears: 0 | 1 = 1;
  readonly peers: Record<string, PinPeer>;
  readonly pins = [{ id: '3', high: false }, { id: '2', high: false }, { id: '4', high: true }];
  readonly bus: { pins: [string, string]; end: LineEnd };
  constructor() {
    const self = this, hear = (id: string): PinPeer => ({ talks: false, attach: (l) => this.end.attach(l), drive: (level, l) => level !== null && this.pin(id, level === 1, l) });
    this.bus = { pins: ['6', '7'], end: this.end };
    this.peers = { '2': hear('2'), '3': hear('3'), '4': hear('4'), '1': { get talks() { return self.on() && !self.re; }, attach: (l) => (this.end.attach(l), (this.out = l), this.tell()), drive: () => {} } };
  }
  private out?: PinLine;
  private readonly end = new LineEnd((level) => ((this.hears = level), this.tell()));
  private on = () => this.volts > 4;
  private tell() { this.out?.pull(this.hears === 0); }
  pin(id: string, high: boolean, line?: PinLine) {
    if (id === '4') this.di = high;
    else if (id === '3') this.de = high;
    else (this.re = high), this.tell();
    this.end.send(this.on() && this.de ? (+this.di as 0 | 1) : null, line);
  }
  supply(v: number) {
    const was = this.on();
    this.volts = v;
    if (was !== this.on()) this.end.send(this.on() && this.de ? (+this.di as 0 | 1) : null), this.tell();
  }
  load = () => (this.on() && this.de ? 5000 : 15_000);
  drives(): Record<number, Drive> {
    const on = this.on(), high = { v: 3.5, r: 25 }, low = { v: 0.9, r: 25 };
    return { 1: on && !this.re ? { v: this.hears * this.volts, r: 50 } : null, 2: on && this.de ? (this.di ? high : low) : null, 3: on && this.de ? (this.di ? low : high) : null };
  }
}

/** MCP2551: TXD low pulls CANH up and CANL down ("dominant"), and that wins over every other chip on the bus. Pins: TXD 1,
 *  RXD 4, CANL 6, CANH 7, RS 8 (high: it only listens). Elements 1–3 drive RXD, CANH and CANL. */
export class CanDriver implements Module {
  private volts = 0;
  private tx = true;
  private quiet = false;
  private hears: 0 | 1 = 1;
  private out?: PinLine;
  private readonly end = new LineEnd((level) => ((this.hears = level), this.tell()));
  readonly peers: Record<string, PinPeer>;
  readonly pins = [{ id: '8', high: false }, { id: '1', high: true }];
  readonly bus: { pins: [string, string]; end: LineEnd };
  constructor() {
    const self = this, hear = (id: string): PinPeer => ({ talks: false, attach: (l) => this.end.attach(l), drive: (level, l) => level !== null && this.pin(id, level === 1, l) });
    this.bus = { pins: ['7', '6'], end: this.end };
    this.peers = { '8': hear('8'), '1': hear('1'), '4': { get talks() { return self.on(); }, attach: (l) => (this.end.attach(l), (this.out = l), this.tell()), drive: () => {} } };
  }
  private on = () => this.volts > 4;
  private tell() { this.out?.pull(this.hears === 0); }
  private dominant = () => this.on() && !this.quiet && !this.tx;
  pin(id: string, high: boolean, line?: PinLine) {
    if (id === '1') this.tx = high;
    else this.quiet = high;
    this.end.send(this.dominant() ? 0 : null, line);
  }
  supply(v: number) {
    const was = this.on();
    this.volts = v;
    if (was !== this.on()) this.end.send(this.dominant() ? 0 : null), this.tell();
  }
  load = () => (this.dominant() ? 100 : 700);
  drives(): Record<number, Drive> {
    const on = this.on(), d = this.dominant(), rest = { v: 2.5, r: 20_000 };
    return { 1: on ? { v: this.hears * this.volts, r: 50 } : null, 2: d ? { v: 3.5, r: 20 } : on ? rest : null, 3: d ? { v: 1.5, r: 20 } : on ? rest : null };
  }
}
