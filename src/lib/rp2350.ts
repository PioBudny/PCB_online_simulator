// The Raspberry Pi Pico 2 (RP2350) as the Brownout engine runs a board (see mcu.ts). The chip itself is rp2350sim, an
// emulator in Go, built to WebAssembly (public/firmware/rp2350.wasm, made by tools/pico2/build.sh): one instance of
// the module is one board. This file loads the MicroPython image into it, passes pins, analog inputs and the USB
// serial port in both directions, and types the program at MicroPython's prompt. Loaded only when a circuit has the
// board.
import { ReplReader } from './mcu';
import { PeerPins, levelOf, type Peers } from './pinlines';
import { PATTERN } from './debug/python';
import { pl011, RpSerial } from './serialpins';
import { I2cLink, I2cPins, type I2cBus } from './i2c';

/** What the module exports (tools/pico2/board.go). */
type Chip = {
  memory: WebAssembly.Memory;
  _initialize(): void;
  create(): void;
  /** Places in the module's memory: the shared buffer, what each pin does, the pin changes of the last step. */
  buffer(): number; drives(): number; pinEvents(): number;
  /** Copies `n` bytes of the buffer to flash. */
  flash(at: number, n: number): void;
  boot(): void;
  /** Runs for a number of clock cycles; returns the number of pin changes. */
  step(cycles: number): number;
  send(n: number): void;
  receive(): number;
  level(pin: number, high: number): void;
  analog(channel: number, counts: number): void;
  /** Pins (a bit each) whose changes come at once (`Page.wire`); the peripheral a pin is given to (3 = I²C). */
  watch(mask: number): void;
  function(pin: number): number;
  /** Cycles since power-on. */
  clock(): number;
  /** Calls `Page.due` when `clock` gets there (0: never). */
  alarm(at: number): void;
  /** The serial controllers' side of `Page.spiStart` and the rest; `serialOut` puts a level on a pin at a time. */
  serialOut(pin: number, high: number, at: number): void;
  read(pin: number): number;
  spiDone(id: number, frame: number): void;
  uartDone(id: number): void;
  uartGot(id: number, value: number): void;
  uartSetup(id: number, k: number): number;
  /** The clock of SPI and UART, in Hz. */
  periph(): number;
};

/** What the module calls while it runs: a watched pin changed, and its I²C controllers' transfers. */
type Page = {
  wire(pin: number, drive: number): void;
  i2cStart(bus: number, address: number): number;
  i2cWrite(bus: number, value: number): number;
  i2cRead(bus: number): number;
  i2cStop(bus: number): void;
  due(): void;
  /** SPI and UART: a frame to send, a pin given to a controller. */
  spiStart(id: number, frame: number, cr0: number, cr1: number, half: number): void;
  uartStart(id: number, value: number): void;
  route(pin: number): void;
};
const FUNC_I2C = 3;

const CLOCK = 150e6;
const BUFFER = 65536;
const FLASH = 0x10000000, FLASH_SIZE = 4 * 1024 * 1024;
/** The engine reads the times of pin changes in cycles of 8 ns (its Pico runs at 125 MHz). */
const EVENT_CYCLE = CLOCK * 8e-9;
const CTRL = { a: 1, c: 3, d: 4 };

export type Drive = 'input' | 'input-pullup' | 'input-pulldown' | 'out-high' | 'out-low';
const DRIVES: Drive[] = ['input', 'input-pullup', 'input-pulldown', 'out-low', 'out-high'];
type PinEvent = { pin: string; level: 0 | 1 | null; cycle: number };

/** Header pins GP0–GP22 and GP26–GP28, and GP25 of the on-board LED. */
const IO = [...Array.from({ length: 23 }, (_, n) => n), 25, 26, 27, 28].map((n) => `gp${n}`);
const ANALOG = ['gp26', 'gp27', 'gp28'];
const pinOf = (id: string) => +id.slice(2);

/** The blocks of a UF2 file that go to flash: [offset in flash, bytes]. */
export function flashBlocks(uf2: Uint8Array): [number, Uint8Array][] {
  const v = new DataView(uf2.buffer, uf2.byteOffset, uf2.byteLength);
  const out: [number, Uint8Array][] = [];
  for (let at = 0; at + 512 <= uf2.length; at += 512) {
    if (v.getUint32(at, true) !== 0x0a324655 || v.getUint32(at + 4, true) !== 0x9e5d5157) continue;
    const to = v.getUint32(at + 12, true) - FLASH;
    const n = v.getUint32(at + 16, true);
    // (The Pico 2's files start with a block for the end of a 16 MB flash, a workaround for a fault of early chips.)
    if (to >= 0 && to + n <= FLASH_SIZE) out.push([to, uf2.subarray(at + 32, at + 32 + n)]);
  }
  return out;
}

/** A new chip. The module was built for WASI, whose few functions it only calls while it starts. */
function newChip(module: WebAssembly.Module, page: Page): Chip {
  let chip: Chip | undefined;
  const view = () => new DataView(chip!.memory.buffer);
  const none = (count: number, size: number) => (view().setUint32(count, 0, true), view().setUint32(size, 0, true), 0);
  const wasi = {
    args_sizes_get: none, environ_sizes_get: none, args_get: () => 0, environ_get: () => 0,
    clock_time_get: (_id: number, _precision: bigint, to: number) => (view().setBigUint64(to, 0n, true), 0),
    random_get: (to: number, n: number) => (new Uint8Array(chip!.memory.buffer, to, n).fill(1), 0),
    proc_exit: (code: number) => { throw new Error(`rp2350: exit ${code}`); },
  };
  chip = new WebAssembly.Instance(module, { wasi_snapshot_preview1: wasi, env: page }).exports as unknown as Chip;
  chip._initialize();
  chip.create();
  return chip;
}

export class Rp2350Board {
  readonly ioPins: readonly string[] = IO;
  readonly analogPins: readonly string[] = ANALOG;
  private chip!: Chip;
  private buffer = 0;
  private events: PinEvent[] = [];
  private observer: ((events: PinEvent[]) => void) | null = null;
  private program: string | null = null;
  /** Where sending the program is: waiting for the prompt, for the raw REPL, sent. */
  private phase = 0;
  private heard = '';
  private reader = new ReplReader();
  private out: number[] = [];
  /** Time in clock cycles since power-on: asked for, and run so far (in whole cycles). */
  private end = 0;
  private now = 0;

  private i2c = new I2cPins();
  private links = [new I2cLink(), new I2cLink()];
  private page: Page = {
    wire: (pin, drive) => (this.i2c.drive(`gp${pin}`, DRIVES[drive] === 'out-low'), this.talk.drive(`gp${pin}`)),
    due: () => this.due(),
    spiStart: (id, frame, cr0, cr1, half) => this.serial.sendSpi(id, cr0, half * this.tick(), frame, (got) => this.chip.spiDone(id, cr1 & 1 ? frame : got)),
    uartStart: (id, value) => this.serial.sendUart(id, this.uartSetup(id), value, () => this.chip.uartDone(id)),
    route: (pin) => {
      const level = this.serial.level(pin);
      if (level !== null) this.chip.serialOut(pin, level, 0);
    },
    i2cStart: (id, address) => {
      // Pins of controller 0: GP0/1, 4/5, 8/9 …; of controller 1: GP2/3, 6/7 …
      const mine = (pin: string) => ((pinOf(pin) >> 1) & 1) === id && this.chip.function(pinOf(pin)) === FUNC_I2C;
      return +this.links[id].begin(this.i2c.buses.find((b) => mine(b.sda) && mine(b.scl))?.find, address);
    },
    i2cWrite: (id, value) => +this.links[id].write(value),
    i2cRead: (id) => this.links[id].read(),
    i2cStop: (id) => this.links[id].end(),
  };

  /** What modules on the pins scheduled, in cycles (see pinlines.ts), the earliest first. */
  private later: { at: number; then: () => void }[] = [];
  private peers: Peers = new Map();
  /** The time that is being served by `due`. */
  private serving = 0;
  private clock = () => this.serving || this.chip.clock();
  /** Cycles of the chip in one of the serial controllers' clock. */
  private tick = () => CLOCK / this.chip.periph();
  private uartSetup = (id: number) => pl011(this.chip.uartSetup(id, 0), this.chip.uartSetup(id, 1), this.chip.uartSetup(id, 2), this.tick());
  private serial = new RpSerial({
    now: this.clock, after: (n, then) => this.after(n, then), func: (n) => this.chip.function(n),
    out: (n, level) => this.chip.serialOut(n, level, this.serving), read: (n) => !!this.chip.read(n),
  }, (id) => ((this.chip.uartSetup(id, 3) & 0x201) === 0x201 ? this.uartSetup(id) : null), (id, v) => this.chip.uartGot(id, v));
  /** A level from outside on a pin. */
  private level(n: number, high: boolean) {
    const was = this.chip.read(n);
    this.chip.level(n, +high);
    if (this.chip.read(n) !== was) this.serial.edge(n, high);
  }
  private after(n: number, then: () => void) {
    const at = this.clock() + Math.max(0, n);
    const k = this.later.findIndex((l) => l.at > at);
    this.later.splice(k < 0 ? this.later.length : k, 0, { at, then });
    this.setAlarm();
  }
  private talk = new PeerPins({
    hz: CLOCK, now: this.clock, after: (n, then) => this.after(n, then),
    level: (pin, high) => this.level(pinOf(pin), high), driven: (pin) => levelOf(this.pinDriveState(pin)), up: (pin) => this.pinDriveState(pin) === 'input-pullup',
  });
  private setAlarm() {
    if (!this.serving) this.chip.alarm(Math.ceil(this.later[0]?.at ?? 0));
  }
  private due() {
    for (const now = this.chip.clock(); this.later.length && this.later[0].at <= now; ) {
      const l = this.later.shift()!;
      this.serving = l.at;
      l.then();
    }
    this.serving = 0;
    this.setAlarm();
  }

  constructor(private module: WebAssembly.Module, private flash: [number, Uint8Array][]) {
    this.boot();
  }

  private boot() {
    this.chip = newChip(this.module, this.page);
    this.buffer = this.chip.buffer();
    for (const [at, bytes] of this.flash) {
      this.bytes(bytes.length).set(bytes);
      this.chip.flash(at, bytes.length);
    }
    this.chip.boot();
    this.ram = undefined;
    this.later = [];
    this.setPeers(this.peers);
    this.events = [];
    this.phase = 0;
    this.heard = '';
    this.reader = new ReplReader();
  }
  setI2cBuses(buses: I2cBus[]) {
    this.watch([...buses.flatMap((b) => [b.sda, b.scl]), ...this.peers.keys()]);
    this.i2c.connect(buses, (pin) => this.pinDriveState(pin) === 'out-low', (pin, high) => this.chip.level(pinOf(pin), +high));
  }
  setPeers(peers: Peers) {
    this.peers = peers;
    this.setI2cBuses(this.i2c.buses);
    this.talk.connect(peers);
    this.setAlarm();
  }
  private watch(pins: string[]) {
    this.chip.watch(pins.reduce((m, pin) => m | (1 << pinOf(pin)), 0));
  }
  /** The first `n` bytes of the shared buffer (looked up each time: the module's memory may have grown). */
  private bytes(n: number) {
    return new Uint8Array(this.chip.memory.buffer, this.buffer, n);
  }

  private send(bytes: ArrayLike<number>) {
    const all = Uint8Array.from(bytes);
    for (let at = 0; at < all.length; at += BUFFER) {
      const some = all.subarray(at, at + BUFFER);
      this.bytes(some.length).set(some);
      this.chip.send(some.length);
    }
  }

  /** What the board writes: the prompts that the program is sent at, then the program's own output. */
  private hear(text: string) {
    for (const c of this.reader.push(text)) this.out.push(c.charCodeAt(0));
    if (this.phase === 2 || this.program === null) return;
    this.heard = (this.heard + text).slice(-256);
    if (this.phase === 0 && this.heard.endsWith('>>> ')) {
      this.phase = 1;
      this.send([CTRL.c, CTRL.a]);
    } else if (this.phase === 1 && this.heard.endsWith('raw REPL; CTRL-B to exit\r\n>')) {
      this.phase = 2;
      this.send([...new TextEncoder().encode(this.program), CTRL.d]);
    }
  }

  runScript(source: string) {
    this.program = source;
    if (this.phase) this.boot();
  }
  reset() {
    this.boot();
  }

  /** The chip's memory lies somewhere in the module's: found once by the pattern that the debugger's helper leaves at a
   *  known address (see debug/python.ts). */
  private ram?: number;
  private inModule(at: number) {
    const all = new Uint8Array(this.chip.memory.buffer);
    if (this.ram === undefined)
      for (let k = all.indexOf(PATTERN[0]); k >= 0; k = all.indexOf(PATTERN[0], k + 1))
        if (PATTERN.every((b, j) => all[k + j] === b)) {
          this.ram = k - at;
          break;
        }
    return this.ram === undefined ? null : all.subarray(this.ram + at);
  }
  peek(at: number, n: number) { return this.inModule(at)?.slice(0, n) ?? new Uint8Array(n); }
  poke(at: number, bytes: number[]) { this.inModule(at)?.set(bytes); }

  step(seconds: number) {
    this.events = [];
    this.end += seconds * CLOCK;
    const cycles = Math.floor(this.end - this.now);
    if (cycles <= 0) return;
    const from = this.now;
    this.now += cycles;
    const n = this.chip.step(cycles);
    if (n) {
      const at = new Uint32Array(this.chip.memory.buffer, this.chip.pinEvents(), 2 * n);
      for (let k = 0; k < n; k++) {
        const pin = at[2 * k] & 0xff, drive = DRIVES[at[2 * k] >> 8];
        const e: PinEvent = { pin: `gp${pin}`, level: drive === 'out-high' ? 1 : drive === 'out-low' ? 0 : null, cycle: (from + at[2 * k + 1]) / EVENT_CYCLE };
        if (!IO.includes(e.pin)) continue;
        this.events.push(e);
      }
      for (const e of this.events) this.observer?.([e]);
    }
    const heard = this.chip.receive();
    if (heard) this.hear(String.fromCharCode(...this.bytes(heard)));
  }
  pinDriveState(id: string): Drive {
    return IO.includes(id) ? DRIVES[new Uint8Array(this.chip.memory.buffer, this.chip.drives(), 30)[pinOf(id)]] : 'input';
  }
  setInputBit(id: string, level: 0 | 1) {
    if (IO.includes(id) && !this.i2c.has(id) && !this.talk.talks(id)) this.level(pinOf(id), level === 1);
  }
  setAnalogVolts(id: string, volts: number, vcc = 3.3) {
    if (ANALOG.includes(id)) this.chip.analog(pinOf(id) - 26, Math.round(4095 * (vcc > 0 ? Math.max(0, Math.min(1, volts / vcc)) : 0)));
  }
  getStepPinEvents() {
    return this.events;
  }
  clearStepPinEvents() {
    this.events = [];
  }
  setStepWriteObserver(observer: Rp2350Board['observer']) {
    this.observer = observer;
  }
  drainSerialOutput() {
    const out = this.out;
    this.out = [];
    return out;
  }
  writeSerialInput(bytes: ArrayLike<number>) {
    this.send(bytes);
  }
}
