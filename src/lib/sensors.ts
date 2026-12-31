// The electronics of the servo and the sensors: what they hear on their pins and answer (see pinlines.ts and i2c.ts).
import { Bmp280, bmp280Temperature } from 'brownout/internals/sim/engine/bmp280';
import { DhtSensor } from 'brownout/internals/sim/engine/dht';
import type { Params } from './parts/types';
import type { Module } from './displays';
import type { PinLine, PinPeer } from './pinlines';

/** Pulse widths of a servo's end positions (µs), as in the Arduino Servo library, and the shortest and longest
 *  that it takes for a pulse. */
const SERVO = { min: 544, max: 2400, valid: [300, 3000] };

export class ServoModule implements Module {
  angle = 90;
  private aim = 90;
  private volts = 0;
  private moving = false;
  private rose = -1;
  private t = 0;
  readonly peers: Record<string, PinPeer>;
  readonly pins = [{ id: 'sig', high: false }];
  /** `speed`: degrees a second at 4.8 V; `turns`: it goes round and round, the pulse sets how fast and which way. */
  constructor(private speed: number, private draws: { idle: number; moving: number }, private turns = false) {
    this.peers = {
      sig: {
        talks: false,
        attach: () => (this.rose = -1),
        drive: (level, line) => this.edge(level === 1, line.now() / line.hz),
      },
    };
  }
  private edge(high: boolean, t: number) {
    if (high) return void (this.rose = t);
    const us = (t - this.rose) * 1e6;
    if (this.rose >= 0 && us >= SERVO.valid[0] && us <= SERVO.valid[1] && this.volts > 4) this.aim = Math.max(0, Math.min(180, (180 * (us - SERVO.min)) / (SERVO.max - SERVO.min)));
    this.rose = -1;
  }
  /** (Not on a board's pin: as exact as the simulation's steps.) */
  private was = false;
  pin(_: string, high: boolean) {
    if (high !== this.was) this.edge((this.was = high), this.t);
  }
  supply(v: number) {
    this.volts = v;
  }
  tick(h: number) {
    this.t += h;
    // Under 4 V it does not move; above, the faster the higher the voltage.
    const reach = this.volts > 4 ? this.speed * Math.min(1.4, this.volts / 4.8) * h : 0;
    if (this.turns) {
      const part = Math.max(-1, Math.min(1, (this.aim - 90) / 45));
      this.moving = reach > 0 && Math.abs(part) > 0.05;
      if (this.moving) this.angle = (((this.angle + part * reach) % 360) + 360) % 360;
      return;
    }
    const way = this.aim - this.angle;
    this.moving = reach > 0 && Math.abs(way) > 0.5;
    this.angle += Math.abs(way) <= reach ? way : Math.sign(way) * reach;
  }
  load = () => 5 / (this.moving ? this.draws.moving : this.draws.idle);
  state = () => ({ angle: this.angle });
}

/** Ultrasonic distance sensor: a pulse of 10 µs on TRIG sends the sound, ECHO is then high as long as the sound
 *  travels there and back. */
const SOUND = { delay: 460e-6, perCm: 58.2e-6, none: 38e-3, reach: [2, 400] };
export class EchoModule implements Module {
  private cm = 20;
  private volts = 0;
  private busy = false;
  private rose = -1;
  private echo?: PinLine;
  /** Of the electrical output: seconds until it rises, seconds it stays high. */
  private wait = 0;
  private left = 0;
  private t = 0;
  private run = 0;
  readonly peers: Record<string, PinPeer>;
  readonly pins = [{ id: 'trig', high: false }];
  /** `works`: the lowest supply. */
  constructor(private works: number) {
    this.peers = {
      trig: {
        talks: false,
        attach: () => ((this.rose = -1), (this.busy = false), this.run++),
        drive: (level, line) => this.edge(level === 1, line.now() / line.hz, line),
      },
      echo: {
        talks: true,
        attach: (line) => ((this.echo = line), (this.busy = false), this.run++, line.pull(true)),
        drive: () => {},
      },
    };
  }
  set(p: Params) {
    this.cm = +p.distance;
  }
  private edge(high: boolean, t: number, line?: PinLine) {
    if (high) return void (this.rose = t);
    const long = this.rose >= 0 && t - this.rose > 8e-6;
    this.rose = -1;
    if (!long || this.busy || this.volts < this.works) return;
    const heard = this.cm >= SOUND.reach[0] && this.cm <= SOUND.reach[1];
    const lasts = heard ? this.cm * SOUND.perCm : SOUND.none;
    (this.wait = SOUND.delay), (this.left = lasts);
    if (!line) return;
    const { echo } = this, run = ++this.run;
    this.busy = true;
    const now = (f: () => void) => () => run === this.run && f();
    line.after(Math.round(SOUND.delay * line.hz), now(() => echo?.pull(false)));
    line.after(Math.round((SOUND.delay + lasts) * line.hz), now(() => ((this.busy = false), echo?.pull(true))));
  }
  private was = false;
  pin(_: string, high: boolean) {
    if (high !== this.was) this.edge((this.was = high), this.t);
  }
  supply(v: number) {
    this.volts = v;
  }
  tick(h: number) {
    this.t += h;
    if (this.wait > 0) this.wait -= h;
    else if (this.left > 0) this.left -= h;
  }
  load = () => (this.left > 0 ? 330 : 2000);
  output = () => this.volts >= this.works && this.wait <= 0 && this.left > 0;
}

/** Whether something holds a wire high while nobody drives it: without a pull-up resistor a sensor that only pulls its
 *  wire low is not heard (the board reads what the circuit has there). */
class PulledUp {
  high = true;
  private quiet = 0;
  /** Once a step: the voltage in the circuit, and whether the board leaves the wire alone. (After a few such steps the
   *  circuit shows what the wire rests at.) */
  look(volts: number, free: boolean) {
    this.quiet = free ? this.quiet + 1 : 0;
    if (this.quiet >= 3) this.high = volts > 2.2;
  }
}

/** Temperature and humidity on one wire (the engine's DHT11 and DHT22). */
export class DhtModule implements Module {
  private chip: DhtSensor;
  private pull = new PulledUp();
  private free = true;
  readonly peers: Record<string, PinPeer>;
  constructor(variant: 11 | 22) {
    const chip = (this.chip = new DhtSensor({ variant })), { pull } = this;
    this.peers = {
      data: {
        get talks() { return pull.high; },
        attach: () => ((this.free = true), chip.boardReset()),
        drive: (level, line) => ((this.free = level === null), chip.boardDrive(level, line)),
      },
    };
  }
  wire(v: number) {
    this.pull.look(v, this.free);
  }
  state = () => ({ pulled: +this.pull.high });
  set(p: Params) {
    this.chip.setAmbient(+p.humidity, +p.temp);
  }
  supply(v: number) {
    const on = v > 2.9;
    if (!on && this.chip.powered) this.chip.reset();
    this.chip.powered = on;
  }
  tick(h: number) {
    this.chip.poweredFor += this.chip.powered ? h : 0;
  }
  load = () => 5000;
}

/** Pressure and temperature on I²C (the engine's BMP280). */
export class PressureModule implements Module {
  readonly target: Bmp280;
  private t = 0;
  /** Its SDO pin sets the address: 0x76 at − (or open), 0x77 at +. */
  readonly pins = [{ id: 'sdo', high: false }];
  constructor() {
    this.target = new Bmp280({ address: 0x76 });
    // The time of the simulation: exact to a step (the Nano's emulator puts its own clock here).
    this.target.clock = () => this.t;
  }
  pin(_: string, high: boolean) {
    (this.target as { address: number }).address = high ? 0x77 : 0x76;
  }
  set(p: Params) {
    this.target.setAmbient(+p.temp, +p.pressure * 100);
  }
  supply(v: number) {
    if (v < 1.8 && this.target.powered) this.target.reset();
    this.target.powered = v >= 1.8;
  }
  tick(h: number) {
    this.t += h;
  }
  load = () => 10_000;
}

/** Humidity calibration of the BME280 (H1–H6), as real parts carry similar ones. */
const DAMP = [75, 370, 0, 313, 50, 30];
/** Bosch's compensation formula: % of humidity from the raw reading. */
export function bme280Humidity(adc: number, tFine: number) {
  const [h1, h2, h3, h4, h5, h6] = DAMP, x = tFine - 76800;
  const h = (adc - (h4 * 64 + (h5 / 16384) * x)) * ((h2 / 65536) * (1 + (h6 / 67108864) * x * (1 + (h3 / 67108864) * x)));
  return Math.max(0, Math.min(100, h * (1 - (h1 * h) / 524288)));
}
/** The BME280: the BMP280 with another number (0x60) and a humidity sensor beside it. */
export class ClimateModule extends PressureModule {
  private humidity = 45;
  constructor() {
    super();
    // (The engine's chip has all but the humidity: its registers are put in here.)
    const chip = this.target as unknown as { adcT: number; convert(): void; reset(): void; readRegister(r: number): number; writeRegister(r: number, v: number): void };
    const { convert, reset, readRegister, writeRegister } = chip;
    const [h1, h2, h3, h4, h5, h6] = DAMP, NONE = 0x8000;
    const fixed: Record<number, number> = { 0xd0: 0x60, 0xa1: h1, 0xe1: h2 & 255, 0xe2: h2 >> 8, 0xe3: h3, 0xe4: h4 >> 4, 0xe5: (h4 & 15) | ((h5 & 15) << 4), 0xe6: h5 >> 4, 0xe7: h6 };
    // What the program asked for counts from the next write of ctrl_meas on (datasheet 5.4.3).
    let asked = 0, used = 0, raw = NONE;
    chip.convert = () => {
      convert.call(chip);
      if (!(used & 7)) return void (raw = NONE);
      const fine = bmp280Temperature(chip.adcT).tFine;
      let lo = 0, hi = 0xffff;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (bme280Humidity(mid, fine) < this.humidity) lo = mid + 1;
        else hi = mid;
      }
      raw = lo;
    };
    chip.reset = () => (reset.call(chip), (asked = used = 0), (raw = NONE));
    chip.readRegister = (r) => fixed[r] ?? (r === 0xf2 ? asked : r === 0xfd ? raw >> 8 : r === 0xfe ? raw & 255 : readRegister.call(chip, r));
    chip.writeRegister = (r, v) => {
      if (r === 0xf2) asked = v & 7;
      if (r === 0xf4) used = asked;
      writeRegister.call(chip, r, v);
    };
  }
  set(p: Params) {
    super.set(p);
    this.humidity = +p.humidity;
  }
}

/** Motion sensor (HC-SR501): its output is high for the set time after the last movement. */
export class MotionModule implements Module {
  private left = 0;
  private moves = false;
  private hold = 3;
  private volts = 0;
  /** `fixed`: how long its output stays high, if that can't be set. */
  constructor(private works: number, private fixed = 0) {}
  set(p: Params) {
    (this.moves = !!+p.motion), (this.hold = this.fixed || +p.hold);
  }
  supply(v: number) {
    this.volts = v;
  }
  tick(h: number) {
    this.left = this.volts < this.works ? 0 : this.moves ? this.hold : Math.max(0, this.left - h);
  }
  load = () => 50_000;
  output = () => this.left > 0;
}

/** Dallas/Maxim's checksum of 1-Wire bytes. */
export function crc8(bytes: number[]) {
  let c = 0;
  for (const b of bytes) for (let k = 0, v = b; k < 8; k++, v >>= 1) c = (c ^ v) & 1 ? (c >> 1) ^ 0x8c : c >> 1;
  return c;
}
/** Times of a 1-Wire device (s): the shortest reset pulse, when and how long it answers "here", how long it holds a 0
 *  that it sends, the longest low that still is a 1; and the longest conversion, at 12 bits. */
const WIRE = { reset: 300e-6, wait: 30e-6, here: 120e-6, zero: 30e-6, one: 20e-6, convert: 0.75 };

/** Thermometer on a 1-Wire bus (DS18B20 and its relatives): each has its own 64-bit number, so many share one wire,
 *  which needs a pull-up resistor. */
export class OneWireThermometer implements Module {
  private celsius = 25;
  private volts = 0;
  private ready = false;
  private pull = new PulledUp();
  private level: 0 | 1 | null = null;
  private fell = -1;
  private line?: PinLine;
  private run = 0;
  readonly rom: number[];
  /** Temperature register, alarm bytes, configuration. */
  private memory = [0x50, 0x05, 0x4b, 0x46, 0x7f];
  private kept = [0x4b, 0x46, 0x7f];
  private busyTo = 0;
  // What comes next on the bus.
  private phase: 'off' | 'rom' | 'match' | 'search' | 'command' | 'write' | 'send' | 'busy' = 'off';
  private bits: number[] = [];
  private out: number[] = [];
  private step = 0;
  readonly peers: Record<string, PinPeer>;

  /** `id`: gives it its own number; `family`: its first byte. */
  constructor(id: string, private family = 0x28) {
    let h = 0x811c9dc5;
    const serial = [...'sensor'].map((x) => {
      for (const c of id + x) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
      return (h >>> 8) & 255;
    });
    serial[5] = 0; // (as most real ones)
    this.rom = [this.family, ...serial];
    this.rom.push(crc8(this.rom));
    const { pull } = this;
    this.peers = {
      data: {
        get talks() { return pull.high; },
        attach: (line) => ((this.line = line), this.run++, (this.level = null), (this.fell = -1), (this.phase = 'off')),
        drive: (level, line) => this.drive(level, line),
      },
    };
  }
  set(p: Params) {
    this.celsius = +p.temp;
  }
  supply(v: number) {
    const on = v >= 2.8;
    if (on && !this.ready) (this.memory = [0x50, 0x05, ...this.kept]), (this.phase = 'off');
    (this.volts = v), (this.ready = on);
  }
  wire(v: number) {
    this.pull.look(v, this.level === null);
  }
  state = () => ({ pulled: +this.pull.high });
  load = () => (this.busyTo > 0 && this.line && this.now() < this.busyTo ? this.volts / 1e-3 || 5000 : 1e6);
  private now = () => this.line!.now() / this.line!.hz;

  private hold(from: number, lasts: number) {
    const { line } = this, run = ++this.run;
    if (!line) return;
    const now = (low: boolean) => () => run === this.run && line.pull(low);
    if (from) line.after(Math.round(from * line.hz), now(true));
    else now(true)();
    line.after(Math.round((from + lasts) * line.hz), now(false));
  }
  private drive(level: 0 | 1 | null, line: PinLine) {
    const was = this.level === 0, low = level === 0;
    this.level = level;
    if (was === low) return;
    const t = line.now() / line.hz;
    if (low) {
      this.fell = t;
      if (this.ready) this.slot(t);
      return;
    }
    const lasted = t - this.fell;
    if (this.fell < 0 || !this.ready) return;
    if (lasted >= WIRE.reset) {
      (this.phase = 'rom'), (this.bits = []), (this.out = []);
      this.hold(WIRE.wait, WIRE.here);
    } else this.take(lasted <= WIRE.one ? 1 : 0);
  }
  /** The wire falls: if it is the sensor's turn, it sends a bit. */
  private slot(t: number) {
    let bit = 1;
    if (this.phase === 'send') bit = this.out.length ? this.out[0] : 1;
    else if (this.phase === 'busy') bit = +(t >= this.busyTo);
    else if (this.phase === 'search' && this.step < 2) bit = this.romBit(this.bits.length) ^ this.step;
    if (!bit) this.hold(0, WIRE.zero);
  }
  private romBit = (k: number) => (this.rom[k >> 3] >> (k & 7)) & 1;
  private bytes = () => {
    const out: number[] = [];
    this.bits.forEach((b, k) => (out[k >> 3] = (out[k >> 3] ?? 0) | (b << (k & 7))));
    return out;
  };
  /** A slot is over: the bit that the board wrote (or read). */
  private take(bit: number) {
    switch (this.phase) {
      case 'send':
        this.out.shift();
        return;
      case 'search':
        if (this.step < 2) return void this.step++;
        this.step = 0;
        if (bit !== this.romBit(this.bits.length)) this.phase = 'off';
        else if (this.bits.push(bit) === 64) (this.phase = 'command'), (this.bits = []);
        return;
      case 'match':
        if (bit !== this.romBit(this.bits.length)) this.phase = 'off';
        else if (this.bits.push(bit) === 64) (this.phase = 'command'), (this.bits = []);
        return;
      case 'rom':
      case 'command':
        if (this.bits.push(bit) < 8) return;
        this[this.phase === 'rom' ? 'address' : 'command'](this.bytes()[0]);
        return;
      case 'write':
        if (this.bits.push(bit) % 8) return;
        this.memory.splice(2, this.bits.length / 8, ...this.bytes());
        this.memory[4] = (this.memory[4] & 0x60) | 0x1f;
        if (this.bits.length === 24) this.phase = 'off';
    }
  }
  private send(bytes: number[]) {
    this.phase = 'send';
    this.out = bytes.flatMap((b) => Array.from({ length: 8 }, (_, k) => (b >> k) & 1));
  }
  private hot() {
    const t = this.memory[1] > 127 ? this.memory[1] - 256 : this.memory[1];
    const s = (v: number) => (v > 127 ? v - 256 : v);
    return t >= s(this.memory[2]) || t <= s(this.memory[3]);
  }
  private address(command: number) {
    this.bits = [];
    this.step = 0;
    if (command === 0xcc) this.phase = 'command';
    else if (command === 0x55) this.phase = 'match';
    else if (command === 0xf0 || (command === 0xec && this.hot())) this.phase = 'search';
    else if (command === 0x33) this.send(this.rom);
    else this.phase = 'off';
  }
  private command(command: number) {
    this.bits = [];
    const m = this.memory;
    if (command === 0x44) {
      // Reading takes 94 ms at 9 bits, 750 ms at 12.
      const drop = 3 - ((m[4] >> 5) & 3), lasts = WIRE.convert / 2 ** drop, run = this.line!;
      const raw = (Math.round(Math.max(-55, Math.min(125, this.celsius)) * 16) >> drop) << drop;
      this.phase = 'busy';
      this.busyTo = this.now() + lasts;
      run.after(Math.round(lasts * run.hz), () => ((m[0] = raw & 255), (m[1] = (raw >> 8) & 255)));
    } else if (command === 0xbe) {
      const nine = [...m, 0xff, 0x0c, 0x10];
      this.send([...nine, crc8(nine)]);
    } else if (command === 0x4e) this.phase = 'write';
    else if (command === 0x48) (this.kept = m.slice(2)), (this.phase = 'off');
    else if (command === 0xb8) m.splice(2, 3, ...this.kept), (this.phase = 'off');
    else if (command === 0xb4) this.send([0xff]); // has its own supply
    else this.phase = 'off';
  }
}
