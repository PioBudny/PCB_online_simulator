// The electronics of input and output modules: keypad, rotary encoder, infrared receiver with its remote, scale (HX711),
// stepper motors, motor with an encoder, color display, addressable LEDs, LED matrix. How they look: parts/input-output.ts
// and parts/drives.ts.
import { SpiPart } from './busparts';
import type { Drive, Module, Screen, Volts } from './displays';
import type { Params } from './parts/types';
import type { PinLine, PinPeer } from './pinlines';

/** A peer that only listens to changes of its pin. */
const hear = (heard: (high: boolean, line: PinLine) => void, attach: () => void = () => {}): PinPeer => ({ talks: false, attach, drive: (level, line) => level !== null && heard(level === 1, line) });

// ---- Inputs ----

/** A keypad: a key joins the wire of its row with the one of its column. What a board does to one wire is read on the other
 *  at once (programs look at a key microseconds after they pulled its row low). */
export class KeypadModule implements Module {
  readonly peers: Record<string, PinPeer> = {};
  private now = new Map<string, { line?: PinLine; level: 0 | 1 | null; heard: boolean; up: number }>();
  /** The two pins that the pressed key joins. */
  private pair: [string, string] | null = null;
  constructor(pins: string[], private joins: (p: Params) => [string, string] | null) {
    for (const id of pins) {
      const me = { level: null as 0 | 1 | null, heard: false, up: 0, line: undefined as PinLine | undefined };
      this.now.set(id, me);
      this.peers[id] = {
        // (`up`: a pull-up has just been switched on, and a program that looks at once must not see a key.)
        get talks() { return me.heard || me.up > 0; },
        attach: (line) => ((me.line = line), (me.level = null), (me.heard = false), (me.up = 0)),
        drive: (level) => ((me.level = level), this.pass(id)),
        raised: (line) => ((me.up = 2), me.heard || line.pull(false)),
      };
    }
  }
  private other = (id: string) => (this.pair?.includes(id) ? this.pair[+(this.pair[0] === id)] : undefined);
  /** The other end of the pressed key hears what this one is driven to. */
  private pass(id: string) {
    const to = this.other(id), o = to && this.now.get(to);
    if (o) this.hear(o, this.now.get(id)!.level);
  }
  private hear(o: { line?: PinLine; heard: boolean }, level: 0 | 1 | null) {
    if (level !== null) (o.heard = true), o.line?.pull(level === 0);
    else if (o.heard) o.line?.pull(false), (o.heard = false);
  }
  set(p: Params) {
    this.now.forEach((o) => this.hear(o, null));
    this.pair = this.joins(p);
    this.pair?.forEach((id) => this.pass(id));
  }
  supply() {}
  /** (After the circuit has got to know of the pull-ups it says what the other pins read.) */
  tick() { this.now.forEach((me) => me.up && me.up--); }
}

/** Rotary encoder: turning by a detent closes its two contacts one after the other, and opens them so. */
export class EncoderModule implements Module {
  private aim = 0;
  private at: number | null = null;
  private wait = 0;
  set(p: Params) {
    this.aim = Math.round(+p.position) * 4;
    this.at ??= this.aim;
  }
  supply() {}
  tick(h: number) {
    if (this.at === null || this.at === this.aim || (this.wait -= h) > 0) return;
    this.at += Math.sign(this.aim - this.at);
    this.wait = 1.5e-3;
  }
  /** Turned to the right, CLK closes first. */
  drives(): Record<number, Drive> {
    const q = (((this.at ?? 0) % 4) + 4) % 4, low = { v: 0, r: 1 };
    return { 1: q === 1 || q === 2 ? low : null, 2: q === 2 || q === 3 ? low : null };
  }
  state = () => ({ angle: ((this.at ?? 0) * 360) / 80 });
}

/** The keys of the small remote control, and what they send (NEC code, address 0). */
export const REMOTE: [name: string, code: number][] = [
  ['CH−', 0x45], ['CH', 0x46], ['CH+', 0x47], ['⏮', 0x44], ['⏭', 0x40], ['⏯', 0x43], ['−', 0x07], ['+', 0x15], ['EQ', 0x09],
  ['0', 0x16], ['100+', 0x19], ['200+', 0x0d], ['1', 0x0c], ['2', 0x18], ['3', 0x5e], ['4', 0x08], ['5', 0x1c], ['6', 0x5a], ['7', 0x42], ['8', 0x52], ['9', 0x4a],
];
/** Lengths of light and dark in turn (s): the first frame, and the one that repeats while the key is held. */
export const necFrame = (code: number, address = 0) => {
  const bits = [address, address ^ 255, code, code ^ 255].flatMap((b) => Array.from({ length: 8 }, (_, k) => (b >> k) & 1));
  return [9e-3, 4.5e-3, ...bits.flatMap((b) => [562e-6, b ? 1687e-6 : 562e-6]), 562e-6];
};
const NEC_AGAIN = [9e-3, 2.25e-3, 562e-6], NEC_EVERY = 0.108;
/** The carrier that a TSOP38238 passes: light that comes on 36 000 to 40 000 times a second. */
const CARRIER: [lowest: number, highest: number] = [36_000, 40_000];
/** After this long without a period of the carrier, the light counts as dark (s). */
const DARK = 200e-6;
/** Light reaches the receivers this much later, once the simulation has seen whether the LED conducts (s). */
const LAG = 8e-3;

/** One board pin that switches an infrared LED: finds the bursts of carrier on it. */
class Tap implements PinPeer {
  readonly talks = false;
  private line?: PinLine;
  /** The board's time at the start of the simulation step. */
  private from = 0;
  private high = false;
  private rise = -Infinity;
  private good = -Infinity;
  private start = 0;
  private streak = 0;
  on = false;
  /** Changes of the light in this step, in seconds from its start. */
  changes: { t: number; on: boolean }[] = [];
  attach(line: PinLine) {
    (this.line = line), (this.from = line.now()), (this.rise = this.good = -Infinity), (this.streak = 0), (this.high = false);
    this.dark((0));
  }
  drive(level: 0 | 1 | null, line: PinLine) {
    const high = level === 1;
    if (high === this.high) return;
    this.high = high;
    if (!high) return;
    const now = line.now(), f = line.hz / (now - this.rise);
    this.rise = now;
    if (this.on && now - this.good > DARK * line.hz) this.dark((this.good - this.from) / line.hz + 26e-6);
    if (!(f >= CARRIER[0] && f <= CARRIER[1])) return void (this.streak = 0);
    this.good = now;
    if (!this.streak++) this.start = now - line.hz / f;
    if (!this.on && this.streak >= 3) (this.on = true), this.changes.push({ t: (this.start - this.from) / line.hz, on: true });
  }
  private dark(t: number) {
    if (this.on) this.changes.push({ t, on: false });
    this.on = false;
  }
  /** A step is over: what changed in it. */
  step() {
    const { line } = this;
    if (line) {
      if (this.on && line.now() - this.good > DARK * line.hz) this.dark((this.good - this.from) / line.hz + 26e-6);
      this.from = line.now();
    }
    return this.changes.splice(0);
  }
}

/** An infrared LED: it gives light that receivers see while it conducts and a board pin switches it with the carrier. */
export class IrLedModule implements Module {
  private taps: Tap[] = [];
  private t = 0;
  private lit = -Infinity;
  private conducting = false;
  private sending = -Infinity;
  private queue: { t: number; tap: number; on: boolean }[] = [];
  private out: { from: string; on: boolean; delay: number }[] = [];
  constructor(private id: string) {}
  emitter = {
    /** (New wiring: the boards' pins are found again.) */
    clear: () => {
      this.taps.forEach((tap, k) => tap.on && this.queue.push({ t: this.t, tap: k, on: false }));
      this.taps = [];
    },
    tap: (): PinPeer => {
      const tap = new Tap();
      this.taps.push(tap);
      return tap;
    },
    /** The LED's current after a step. */
    current: (amps: number) => (this.conducting = amps > 1e-3),
    /** What the receivers get now. */
    light: () => this.out.splice(0),
  };
  supply() {}
  tick(h: number) {
    const start = this.t;
    this.t += h;
    if (this.conducting) this.lit = this.t;
    this.taps.forEach((tap, k) => tap.step().forEach((c) => this.queue.push({ t: start + c.t, tap: k, on: c.on })));
    this.queue.sort((a, b) => a.t - b.t);
    while (this.queue.length && this.queue[0].t <= this.t - LAG + 2e-3) {
      const { t, tap, on } = this.queue.shift()!;
      // (An LED that never conducts, because it is the wrong way round or not wired through, gives no light.)
      const light = on && t - this.lit < 0.3;
      if (light) this.sending = this.t;
      this.out.push({ from: `${this.id}#${tap}`, on: light, delay: Math.max(0, t + LAG - this.t) });
    }
  }
  state = () => ({ sends: +(this.t - this.sending < 0.1) });
}

/** TSOP38238: its output is low while light of 38 kHz comes in. */
export class InfraredModule implements Module {
  private volts = 0;
  private code = 0;
  private held = false;
  private t = 0;
  /** The next frame starts then, and whether it is a repeated one. */
  private next = 0;
  private again = false;
  /** Without a board on its output: the frame that is on now. */
  private frame: { from: number; parts: number[] } | null = null;
  private line?: PinLine;
  private run = 0;
  readonly peers: Record<string, PinPeer>;
  /** The infrared LEDs whose light falls on it now. */
  private leds = new Set<string>();
  private wired = 0;
  constructor() {
    const self = this;
    this.peers = { out: { get talks() { return self.volts >= 2.5; }, attach: (line) => ((this.line = line), this.run++, this.wired++, this.leds.clear()), drive: () => {} } };
  }
  /** Light of an infrared LED comes or goes, `delay` seconds from now. */
  irLight(from: string, on: boolean, delay: number) {
    const { line, wired } = this;
    const change = () => {
      if (on) this.leds.add(from);
      else this.leds.delete(from);
    };
    if (!line) return change();
    line.after(Math.round(delay * line.hz), () => {
      if (wired !== this.wired) return;
      change();
      line.pull(this.leds.size > 0 && this.volts >= 2.5);
    });
  }
  set(p: Params) {
    const held = !!+p.pressed;
    if (held && !this.held) (this.next = Math.max(this.t, this.next)), (this.again = false);
    (this.held = held), (this.code = +p.key);
  }
  supply(v: number) { this.volts = v; }
  tick(h: number) {
    this.t += h;
    if (!this.held || this.t < this.next || this.volts < 2.5) return;
    const parts = this.again ? NEC_AGAIN : necFrame(this.code);
    this.frame = { from: this.t, parts };
    (this.next = this.t + NEC_EVERY), (this.again = true);
    const { line } = this, run = ++this.run;
    if (!line) return;
    let at = 0;
    parts.forEach((s, k) => {
      line.after(Math.round(at * line.hz), () => run === this.run && line.pull(k % 2 === 0));
      at += s;
    });
    line.after(Math.round(at * line.hz), () => run === this.run && line.pull(false));
  }
  drives(): Record<number, Drive> {
    let x = this.frame ? this.t - this.frame.from : -1, k = 0;
    if (this.frame && x >= 0) for (; k < this.frame.parts.length && x >= this.frame.parts[k]; k++) x -= this.frame.parts[k];
    const light = (!!this.frame && k < this.frame.parts.length && k % 2 === 0) || this.leds.size > 0;
    return { 1: light && this.volts >= 2.5 ? { v: 0.1, r: 100 } : null };
  }
  load = () => 12_000;
  state = () => ({ sends: +(this.held && this.volts >= 2.5) });
}

/** HX711 with a load cell of 5 kg (1 mV/V): ten times a second a number of 24 bits, one bit at each pulse of SCK. */
export class ScaleModule implements Module {
  private grams = 0;
  private shown = 0;
  private volts = 0;
  private t = 0;
  private ready = 0.4;
  private left = 0;
  private word = 0;
  private gain = 128;
  private clk = false;
  private low = false;
  private line?: PinLine;
  readonly pins = [{ id: 'sck', high: false }];
  readonly peers: Record<string, PinPeer>;
  constructor() {
    const self = this;
    this.peers = {
      sck: hear((high) => this.pin('sck', high)),
      dt: { get talks() { return self.volts >= 2.6; }, attach: (line) => ((this.line = line), this.say()), drive: () => {} },
    };
  }
  set(p: Params) { this.grams = +p.weight; }
  supply(v: number) {
    if (this.volts < 2.6 && v >= 2.6) this.ready = this.t + 0.4;
    this.volts = v;
  }
  private say() { this.line?.pull(this.low); }
  tick(h: number) {
    this.t += h;
    // (It takes a moment for the weight to settle.)
    this.shown += (this.grams - this.shown) * Math.min(1, h / 0.05);
    if (this.t < this.ready || (this.left > 0 && this.left < 24)) return;
    this.ready = this.t + 0.1;
    // Full scale is ±0.5 V / gain at a supply of 1 V; the cell gives 1 mV/V at 5 kg. (Its zero is a bit off, as every real one's.)
    this.word = this.gain === 32 ? 0 : Math.max(-0x800000, Math.min(0x7fffff, Math.round((((this.shown / 5000) * 1e-3 + 2e-5) * this.gain * 2 ** 23) / 0.5)));
    (this.left = 24), (this.low = this.volts >= 2.6), this.say();
  }
  private pulses = 0;
  pin(_: string, high: boolean) {
    if (high === this.clk) return;
    this.clk = high;
    if (!high || this.volts < 2.6) return;
    if (this.left > 0) {
      this.left--;
      this.low = !((this.word >> this.left) & 1);
      this.pulses = 24;
    } else {
      // The 25th to 27th pulse choose what is measured next.
      this.low = false;
      this.gain = [128, 32, 64][Math.min(2, Math.max(0, ++this.pulses - 25))];
    }
    this.say();
  }
  load = () => 3000;
  drives = (): Record<number, Drive> => ({ 1: this.volts < 2.6 ? null : { v: this.low ? 0 : this.volts, r: 100 } });
}

/** A microphone with its amplifier (MAX4466): half of the supply, and on it the wave of a steady tone, `loud` 0–1. */
export class MicrophoneModule implements Module {
  private volts = 0;
  private hz = 440;
  private loud = 0;
  private turn = 0;
  set(p: Params) { (this.hz = +p.frequency), (this.loud = +p.loudness); }
  supply(v: number) { this.volts = v; }
  tick(h: number) { this.turn = (this.turn + this.hz * h) % 1; }
  load = () => 200_000;
  drives = (): Record<number, Drive> => ({ 1: this.volts < 2.4 ? null : { v: this.volts * (0.5 + 0.49 * this.loud * Math.sin(2 * Math.PI * this.turn)), r: 200 } });
}

// ---- Motors ----

/** A stepper motor's rotor follows the field of its two coils (`field`: what each gives, 1 at the rated current), as fast as
 *  `rate` (turns of the field a second); a field that runs away leaves it behind. `turn`: degrees of the shaft for a turn of
 *  the field (4 full steps). */
export class StepperModule implements Module {
  private angle = 0;
  constructor(private field: (v: Volts) => [number, number], private rate: number, private turn: number) {}
  private aim: number | null = null;
  supply() {}
  sense(v: Volts) {
    const [a, b] = this.field(v);
    this.aim = Math.hypot(a, b) > 0.35 ? Math.atan2(b, a) / (2 * Math.PI) : null;
  }
  tick(h: number) {
    if (this.aim === null) return;
    const way = ((((this.aim - this.angle) % 1) + 1.5) % 1) - 0.5, reach = this.rate * h;
    // Exactly opposite it does not know which way to go.
    if (Math.abs(way) < 0.499) this.angle += Math.max(-reach, Math.min(reach, way));
  }
  state = () => ({ angle: this.angle * this.turn });
}

/** A gear motor for 12 V with two Hall sensors on its shaft: 11 pulses a turn of the motor, `gear` turns of it for one of
 *  the wheel. Element 1 is its coil: the voltage it makes when it turns, behind its resistance. */
export class GearMotor implements Module {
  private turns = 0;
  /** Turns a second of the motor. */
  private speed = 0;
  private volts = 0;
  private u = 0;
  constructor(private gear: number, private ohms: number, private perTurn: number, private drag: number) {}
  supply(v: number) { this.volts = v; }
  sense(v: Volts) { this.u = v('m1') - v('m2'); }
  tick(h: number) {
    // Back EMF per turn a second; the current beyond what friction takes speeds it up (time constant about 60 ms).
    const i = (this.u - this.speed * this.perTurn) / this.ohms, push = Math.abs(this.speed) > 0.5 ? i - Math.sign(this.speed) * this.drag : Math.abs(i) > this.drag ? i - Math.sign(i) * this.drag : -this.speed * 10;
    this.speed += ((push * this.ohms) / this.perTurn) * Math.min(1, h / 0.06);
    this.turns += this.speed * h;
  }
  load = () => 800;
  drives(): Record<number, Drive> {
    const q = ((((this.turns * 11) % 1) + 1) % 1) * 4, on = this.volts >= 3, out = (high: boolean): Drive => (on ? { v: high ? this.volts : 0, r: 200 } : null);
    return { 1: { v: this.speed * this.perTurn, r: this.ohms }, 2: out(q < 2), 3: out(q >= 1 && q < 3) };
  }
  state = () => ({ angle: (this.turns / this.gear) * 360, rpm: (this.speed / this.gear) * 60 });
}

// ---- Outputs ----

/** ST7735: 128 × 160 dots, 65 536 colors, on SPI; DC tells commands from data. */
export class ColorDisplay extends SpiPart {
  private rgb = new Uint8Array(128 * 160 * 3);
  private dc = false;
  private reset = false;
  private byte = 0;
  private n = 0;
  private cmd = 0;
  private args: number[] = [];
  private win = [0, 127, 0, 159];
  private at = [0, 0];
  private mad = 0;
  private wide = false;
  private inverse = false;
  private shows = false;
  private asleep = true;
  private light = 0;
  private count = 0;
  constructor() {
    super({ cs: 'cs', sck: 'sck', mosi: 'sda' }, 2.8, 2000, ['dc', 'rst']);
    // What it holds at power on is chance.
    for (let k = 0; k < this.rgb.length; k += 3) this.rgb.fill((Math.imul(k, 2654435761) >>> 24) & 0xf8, k, k + 3);
  }
  sense(v: Volts) { this.light = Math.max(0, Math.min(1, (v('led') - 2.4) / 0.6)); }
  pin(id: string, high: boolean) {
    if (id === 'dc') this.dc = high;
    else if (id === 'rst') {
      if (!high && this.reset) this.start();
      this.reset = high;
    } else super.pin(id, high);
  }
  private start() { (this.asleep = true), (this.shows = false), (this.mad = 0), (this.wide = false), (this.inverse = false), (this.win = [0, 127, 0, 159]), this.count++; }
  protected begin() { (this.n = 0), (this.byte = 0); }
  protected next = () => null;
  protected bit(high: boolean) {
    this.byte = ((this.byte << 1) | +high) & 255;
    if (++this.n < 8) return;
    this.n = 0;
    if (this.dc) this.take(this.byte);
    else this.command(this.byte);
  }
  private command(c: number) {
    (this.cmd = c), (this.args = []);
    if (c === 0x01) this.start();
    else if (c === 0x10) this.asleep = true;
    else if (c === 0x11) this.asleep = false;
    else if (c === 0x20 || c === 0x21) this.inverse = c === 0x21;
    else if (c === 0x28 || c === 0x29) this.shows = c === 0x29;
    else if (c === 0x2c) this.at = [this.win[0], this.win[2]];
    else return;
    this.count++;
  }
  private take(v: number) {
    const { args, cmd } = this;
    args.push(v);
    if (cmd === 0x2c) {
      if (args.length < (this.wide ? 3 : 2)) return;
      const [a, b, c] = args;
      this.args = [];
      if (this.wide) this.dot(a & 0xfc, b & 0xfc, c & 0xfc);
      else this.dot((a & 0xf8) | (a >> 5), ((a & 7) << 5) | ((b >> 3) & 0x1c) | ((a >> 1) & 3), ((b & 31) << 3) | ((b & 31) >> 2));
    } else if ((cmd === 0x2a || cmd === 0x2b) && args.length === 4) {
      const k = cmd === 0x2a ? 0 : 2;
      (this.win[k] = (args[0] << 8) | args[1]), (this.win[k + 1] = (args[2] << 8) | args[3]);
    } else if (cmd === 0x36) this.mad = v;
    else if (cmd === 0x3a) this.wide = (v & 7) === 6;
  }
  private dot(r: number, g: number, b: number) {
    let [x, y] = this.at;
    const [x0, x1, y0, y1] = this.win;
    this.at = x >= x1 ? [x0, y >= y1 ? y0 : y + 1] : [x + 1, y];
    // Bits of 0x36: rows and columns swapped, columns and rows counted from the other end, the order of the colors.
    // The glass is mounted so that a picture is upright, with the pins at its top, when both mirror bits are set.
    if (this.mad & 0x20) [x, y] = [y, x];
    if (!(this.mad & 0x40)) x = 127 - x;
    if (!(this.mad & 0x80)) y = 159 - y;
    if (this.mad & 0x08) [r, b] = [b, r];
    if (x < 0 || x > 127 || y < 0 || y > 159) return;
    this.rgb.set([r, g, b], (y * 128 + x) * 3);
    this.count++;
  }
  private kept?: { id: string; rgb: Uint8Array };
  screen(): Screen {
    const id = `${this.count} ${+this.inverse}`;
    // (A copy: the picture that is drawn must not change with the next bytes.)
    if (this.kept?.id !== id) this.kept = { id, rgb: this.inverse ? this.rgb.map((v) => 255 - v) : this.rgb.slice() };
    return { kind: 'tft', id, on: this.on && this.shows && !this.asleep, w: 128, h: 160, rgb: this.kept.rgb, light: this.on ? this.light : 0 };
  }
}

/** WS2812B: each LED takes the first 24 bits (green, red, blue) and hands on the rest; a bit is a long or a short pulse. */
export class AddressableLeds implements Module {
  private rgb: Uint8Array;
  private bits = 0;
  private word = 0;
  private filled = 0;
  private buffer: Uint8Array;
  private rose = 0;
  private fell = 0;
  private fresh = false;
  private volts = 0;
  private count = 0;
  private after: AddressableLeds | null = null;
  readonly peers: Record<string, PinPeer>;
  readonly chain = { from: 'dout', to: 'din', next: (m: Module | null) => void (this.after = m instanceof AddressableLeds && m !== this ? m : null) };
  constructor(private n: number) {
    (this.rgb = new Uint8Array(3 * n)), (this.buffer = new Uint8Array(3 * n));
    this.peers = { din: { talks: false, attach: () => ((this.rose = this.fell = 0), (this.bits = this.filled = 0)), drive: (level, line) => level !== null && this.edge(level === 1, line.now() / line.hz) } };
  }
  private edge(high: boolean, t: number) {
    if (high) {
      // A rest of more than 50 µs starts from the first LED again.
      if (t - this.fell > 50e-6) this.show(), (this.filled = this.bits = 0);
      this.rose = t;
    } else {
      const s = t - this.rose;
      this.fell = t;
      if (s < 1e-5) this.bit(s > 0.55e-6 ? 1 : 0);
    }
    this.fresh = true;
  }
  private bit(b: number) {
    if (this.filled >= this.n) return this.after?.passed(b);
    this.word = ((this.word << 1) | b) & 0xffffff;
    if (++this.bits < 24) return;
    this.bits = 0;
    this.buffer.set([(this.word >> 8) & 255, this.word >> 16, this.word & 255], 3 * this.filled++);
  }
  /** From the LEDs before it. */
  passed(b: number) { (this.fresh = true), this.bit(b); }
  private show() {
    if (this.volts < 3) return;
    if (this.buffer.some((v, k) => v !== this.rgb[k])) (this.rgb = this.buffer.slice()), this.count++;
    this.after?.latch();
  }
  latch() { this.show(), (this.filled = this.bits = 0); }
  supply(v: number) {
    if (v < 3 && this.volts >= 3) this.buffer.fill(0), this.rgb.fill(0), this.count++;
    this.volts = v;
  }
  /** (After a step in which nothing came the data is in.) */
  tick() {
    if (!this.fresh && this.filled) this.show(), (this.filled = this.bits = 0);
    this.fresh = false;
  }
  /** 1 mA each, and 12 mA for each color that is fully on. */
  load = () => this.volts / Math.max(1e-6, this.n * 1e-3 + this.rgb.reduce((a, b) => a + b, 0) * (0.012 / 255)) || 5000;
  screen = (): Screen => ({ kind: 'leds', id: `${this.count}`, rgb: this.rgb });
}

/** MAX7219 with 8 × 8 LEDs, `n` of them in a row: 16 bits for each, taken over when CS goes high. */
export class MatrixDriver extends SpiPart {
  private shift: number[] = [];
  private regs: Uint8Array[];
  private rgb: Uint8Array;
  private count = 0;
  private stale = true;
  constructor(private n: number, private color: [number, number, number]) {
    super({ cs: 'cs', sck: 'clk', mosi: 'din' }, 3, 1000);
    (this.regs = Array.from({ length: n }, () => new Uint8Array(16))), (this.rgb = new Uint8Array(192 * n));
  }
  supply(v: number) {
    const was = this.on;
    super.supply(v);
    if (was && !this.on) this.regs.forEach((r) => r.fill(0));
    if (was !== this.on) this.stale = true;
  }
  protected begin() {}
  protected next = () => null;
  protected bit(high: boolean) {
    this.shift.push(+high);
    if (this.shift.length > 16 * this.n) this.shift.shift();
  }
  protected end() {
    // The first module (where the wires come in) holds the bits that came last.
    for (let m = 0; m < this.n; m++) {
      const word = this.shift.slice(this.shift.length - 16 * (m + 1), this.shift.length - 16 * m).reduce((v, b) => (v << 1) | b, 0);
      if (this.shift.length >= 16 * (m + 1)) this.regs[m][(word >> 8) & 15] = word & 255;
    }
    this.stale = true;
  }
  load = () => {
    const lit = this.regs.reduce((a, r) => a + (this.on && r[12] & 1 ? (r[15] & 1 ? 64 : [...r.slice(1, 9)].reduce((n, v) => n + (v.toString(2).match(/1/g)?.length ?? 0), 0)) * ((r[10] & 15) + 1) : 0), 0);
    return 5 / (0.002 + lit * 3e-4);
  };
  /** The first module is on the right, as on the boards of four; the highest bit of a row on the left. */
  screen(): Screen {
    if (this.stale) {
      this.stale = false;
      this.count++;
      const w = 8 * this.n, next = new Uint8Array(192 * this.n);
      this.regs.forEach((r, m) => {
        if (!this.on || (!(r[12] & 1) && !(r[15] & 1))) return;
        const bright = r[15] & 1 ? 1 : 0.35 + (0.65 * (r[10] & 15)) / 15;
        for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++)
          if (r[15] & 1 || (y <= (r[11] & 7) && (r[y + 1] >> (7 - x)) & 1)) next.set(this.color.map((c) => c * bright), 3 * (y * w + 8 * (this.n - 1 - m) + x));
      });
      this.rgb = next;
    }
    return { kind: 'leds', id: `${this.count}`, rgb: this.rgb };
  }
}
