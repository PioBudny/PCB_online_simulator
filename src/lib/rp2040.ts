// The Raspberry Pi Pico (RP2040): the engine's emulator with I²C modules on its pins (see i2c.ts), both for the chip's
// two I²C controllers and for programs that move the pins themselves (SoftI2C), and with its SPI and UART controllers
// on the pins (see serialpins.ts). Loaded only when a circuit has the board.
import { RP2040Mcu } from 'brownout/mcu/rp2040';
import type { RP2040, RPI2C } from 'rp2040js';
import { PeerPins, levelOf, type Peers } from './pinlines';
import { pl011, RpSerial } from './serialpins';
import { I2cLink, I2cPins, type I2cBus } from './i2c';
import { region, runPlain, signed, type PlainMemory } from './thumb';

/** What of the engine's class is used here (its declarations hide it). */
type Inner = {
  rp2040: RP2040; pumpRepl(): void; _pinEvents: unknown[];
  sim: { clock: { nanos: number; nextAlarm: { nanos: number } | null; tick(ns: number): void; createAlarm(f: () => void): { schedule(ns: number): void } } };
};
type Uart = { lineCtrlRegister: number; intDivisor: number; fracDivisor: number; interruptStatus: number; interruptMask: number; irq: number; checkInterrupts(): void; rxFIFO: { full: boolean; empty: boolean } };
/** Bits of a UART's flag register, and its interrupt "room to send". */
const UART = { BUSY: 8, RXFE: 0x10, TXFF: 0x20, RXFF: 0x40, TXFE: 0x80, TXI: 0x20 };
const FUNC_I2C = 3;
/** One tick of the I²C controllers' clock (ns). */
const TICK = 8;
/** One cycle of the processor (ns). */
const CYCLE = 8;
const pinOf = (id: string) => +id.slice(2);

/** The programmable I/O (PIO) in the chip's time. The emulator runs it whenever the page has a moment, without its clock
 *  divider; here each state machine takes its steps when they are due, and rests while it waits. */
function pioInTime(rp2040: RP2040, clock: Inner['sim']['clock']) {
  const all = rp2040.pio.flatMap((p) => p.machines);
  for (const pio of rp2040.pio) {
    const arm = pio.machines.map((m) => {
      let due = false, running = false;
      const alarm = clock.createAlarm(() => {
        due = false;
        if (!m.enabled || m.waiting) return;
        const from = m.cycles;
        running = true;
        m.step();
        running = false;
        const { oldPinValues, oldPinDirections } = pio as unknown as Record<string, number>;
        if (pio.pinValues !== oldPinValues || pio.pinDirections !== oldPinDirections) {
          pio.checkChangedPins();
          for (const other of all) if (other !== m && other.enabled && other.waiting && other.waitType === 1) other.checkWait();
        }
        if (!m.waiting) after(m.cycles - from);
      });
      const after = (cycles: number) => {
        if (due) return;
        due = true;
        alarm.schedule((cycles * ((m.clockDivInt || 65536) + m.clockDivFrac / 256) * 1e9) / rp2040.clkSys);
      };
      const check = m.checkWait;
      m.checkWait = () => {
        const waited = m.waiting, from = m.cycles;
        check.call(m);
        if (waited && !m.waiting && !running && m.enabled) after(m.cycles - from + 1);
      };
      return () => m.enabled && !m.waiting && after(1);
    });
    const write = pio.writeUint32;
    pio.run = () => {};
    pio.writeUint32 = (offset, value) => {
      write.call(pio, offset, value);
      pio.checkChangedPins(); // (an instruction the program had a machine do at once)
      arm.forEach((f) => f());
    };
  }
}

export class PicoBoard extends RP2040Mcu {
  private i2c?: I2cPins;
  private buses: I2cBus[] = [];
  private peers: Peers = new Map();
  private talk?: PeerPins;

  setI2cBuses(buses: I2cBus[]) {
    this.buses = buses;
    this.connect();
  }
  reset() {
    super.reset(); // makes a new chip
    this.connect();
  }
  /** Modules that talk to its pins in time (see pinlines.ts). */
  setPeers(peers: Peers) {
    this.peers = peers;
    this.connect();
  }
  setInputBit(pin: string, level: 0 | 1) {
    if (!this.i2c?.has(pin) && !this.talk?.talks(pin)) super.setInputBit(pin, level);
  }

  peek(at: number, n: number) {
    const { rp2040 } = this as unknown as Inner;
    return Uint8Array.from({ length: n }, (_, k) => rp2040.readUint8(at + k));
  }
  poke(at: number, bytes: number[]) { bytes.forEach((b, k) => (this as unknown as Inner).rp2040.writeUint8(at + k, b)); }

  /** Memory and registers for the fast path (thumb.ts), of the chip in `wired`. */
  private memory!: PlainMemory;
  private registers!: Int32Array;
  /** The engine's `step`, with stretches of plain instructions run at once: until the next alarm of the chip's clock
   *  nothing but the program itself can change anything there. */
  step(seconds: number) {
    const inner = this as unknown as Inner, { rp2040, sim: { clock } } = inner, { core } = rp2040;
    inner._pinEvents = [];
    const end = clock.nanos + seconds * 1e9;
    while (clock.nanos < end) {
      const next = clock.nextAlarm?.nanos ?? Infinity;
      if (core.waiting) {
        if (next === Infinity) break;
        const was = clock.nanos;
        clock.tick(Math.max(0, Math.min(next, end) - was));
        // (Time that is too short to count at this distance from the start.)
        if (clock.nanos <= was && next > was) break;
        continue;
      }
      const plain = core.interruptsUpdated ? 0 : runPlain(core, this.registers, this.memory, (Math.min(next, end) - clock.nanos) / CYCLE);
      clock.tick((plain || core.executeInstruction() || 1) * CYCLE);
    }
    inner.pumpRepl();
  }

  /** The chip whose SPI and UARTs are on the pins. */
  private wired?: RP2040;
  private wireSerial() {
    const { rp2040, sim } = this as unknown as Inner;
    if (this.wired === rp2040) return;
    this.wired = rp2040;
    this.memory = { ram: region(0x20000000, rp2040.sram), flash: region(0x10000000, rp2040.flash), boot: region(0, rp2040.bootrom) };
    this.registers = signed(rp2040.core);
    // An alarm that is due now would never come while the processor sleeps (the emulator's step stops at it).
    const clock = sim.clock as unknown as { linkAlarm(nanos: number, alarm: unknown): unknown }, link = clock.linkAlarm;
    clock.linkAlarm = (nanos, alarm) => link.call(clock, Math.max(1, nanos), alarm);
    pioInTime(rp2040, sim.clock);
    const tick = () => 1e9 / rp2040.clkPeri;
    const setup = (id: number) => {
      const u = rp2040.uart[id] as unknown as Uart;
      return pl011(u.lineCtrlRegister, u.intDivisor, u.fracDivisor, tick());
    };
    const serial = new RpSerial({
      now: () => sim.clock.nanos, after: (n, f) => sim.clock.createAlarm(f).schedule(Math.max(0, n)),
      func: (n) => rp2040.gpio[n].functionSelect, out: (n, level) => {
        // (As `checkForUpdates`, without working out again what the pin does: a display gets a million edges a second.)
        const pin = rp2040.gpio[n] as unknown as { ctrl: number; lastValue: number; listeners: Set<(now: number, before: number) => void>; checkForUpdates(): void };
        if (pin.ctrl & 0x3300) return pin.checkForUpdates(); // (an override)
        const before = pin.lastValue;
        if (before === level) return;
        pin.lastValue = level;
        for (const heard of pin.listeners) heard(level, before);
      }, read: (n) => rp2040.gpio[n].inputValue,
    }, (id) => (rp2040.uart[id].enabled && rp2040.uart[id].rxEnabled ? setup(id) : null), (id, v) => rp2040.uart[id].feedByte(v));
    rp2040.gpio.forEach((gpio, n) => {
      const of = (name: 'rawOutputEnable' | 'rawOutputValue' | 'inputValue') => Object.getOwnPropertyDescriptor(Object.getPrototypeOf(gpio), name)!.get!;
      const [enable, value, read, input] = [of('rawOutputEnable'), of('rawOutputValue'), of('inputValue'), gpio.setInputValue];
      Object.defineProperty(gpio, 'rawOutputEnable', { get: () => serial.level(n) !== null || enable.call(gpio) });
      Object.defineProperty(gpio, 'rawOutputValue', { get: () => (serial.level(n) ?? +value.call(gpio)) === 1 });
      // (The emulator reads a pin that the chip drives itself as its input from outside.)
      Object.defineProperty(gpio, 'inputValue', { get: () => (gpio.outputEnable ? gpio.outputValue && gpio.inputEnable : read.call(gpio)) });
      gpio.setInputValue = (high) => {
        const was = gpio.inputValue;
        input.call(gpio, high);
        if (gpio.inputValue !== was) serial.edge(n, gpio.inputValue);
      };
    });
    rp2040.spi.forEach((spi, id) => {
      const s = spi as unknown as { control0: number; control1: number; clockDivisor: number };
      spi.onTransmit = (value) =>
        serial.sendSpi(id, s.control0, ((s.clockDivisor || 2) * (1 + ((s.control0 >> 8) & 255)) * tick()) / 2, value, (got) => spi.completeTransmit(s.control1 & 1 ? value : got));
    });
    rp2040.uart.forEach((uart, id) => {
      // The emulator sends at once and always asks for more; this has the chip's queue of 32 bytes.
      const u = uart as unknown as Uart;
      const queue: number[] = [];
      let busy = false;
      const next = () => {
        busy = queue.length > 0;
        if (!busy) return;
        serial.sendUart(id, setup(id), queue.shift()!, next);
        if (queue.length <= 16) (u.interruptStatus |= UART.TXI), u.checkInterrupts();
      };
      uart.onByte = (v) => {
        if (queue.length < 32) queue.push(v);
        if (queue.length > 16) (u.interruptStatus &= ~UART.TXI), u.checkInterrupts();
        if (!busy) next();
      };
      u.checkInterrupts = () => rp2040.setInterrupt(u.irq, !!(u.interruptStatus & u.interruptMask));
      Object.defineProperty(uart, 'flags', {
        get: () => (u.rxFIFO.full ? UART.RXFF : 0) | (u.rxFIFO.empty ? UART.RXFE : 0) | (queue.length ? 0 : UART.TXFE) | (queue.length >= 32 ? UART.TXFF : 0) | (busy ? UART.BUSY : 0),
      });
    });
  }

  private stopListening: (() => void)[] = [];
  private connect() {
    this.wireSerial();
    const { rp2040, sim } = this as unknown as Inner;
    const pins = (this.i2c = new I2cPins());
    const low = (pin: string) => this.pinDriveState(pin) === 'out-low';
    pins.connect(this.buses, low, (pin, high) => rp2040.gpio[pinOf(pin)].setInputValue(high));
    this.stopListening.forEach((f) => f());
    this.stopListening = [...new Set(this.buses.flatMap((b) => [b.sda, b.scl]))].map((pin) => rp2040.gpio[pinOf(pin)].addListener(() => pins.drive(pin, low(pin))));
    const talk = (this.talk = new PeerPins({
      hz: 1e9, now: () => sim.clock.nanos, after: (n, f) => sim.clock.createAlarm(f).schedule(n),
      level: (pin, high) => rp2040.gpio[pinOf(pin)].setInputValue(high), driven: (pin) => levelOf(this.pinDriveState(pin)), up: (pin) => this.pinDriveState(pin) === 'input-pullup',
    }));
    talk.connect(this.peers);
    this.stopListening.push(...talk.names().map((pin) => rp2040.gpio[pinOf(pin)].addListener((s) => talk.drive(pin, s === 0 || s === 1 ? s : null))));
    rp2040.i2c.forEach((ctl: RPI2C, id: number) => {
      // An address nobody answers empties the queue of bytes to send, and the chip says so: without that the program waits
      // for it until its time is over (50 ms), and the next transfer goes wrong.
      const hard = ctl as unknown as { abort(why: number): void; setInterrupts(mask: number): void }, abort = hard.abort;
      hard.abort = (why) => (abort.call(ctl, why), hard.setInterrupts(1 << 4));
      const link = new I2cLink();
      // Pins of controller 0: GP0/1, 4/5, 8/9 …; of controller 1: GP2/3, 6/7 …
      const mine = (pin: string) => ((pinOf(pin) >> 1) & 1) === id && rp2040.gpio[pinOf(pin)].functionSelect === FUNC_I2C;
      let then = () => {};
      const alarm = sim.clock.createAlarm(() => then());
      const after = (bits: number, f: () => void) => {
        then = f;
        alarm.schedule(bits * TICK * Math.max(20, ctl.sclLowPeriod + ctl.sclHighPeriod));
      };
      ctl.onStart = () => ctl.completeStart();
      ctl.onConnect = (address) => after(9, () => ctl.completeConnect(link.begin(this.buses.find((b) => mine(b.sda) && mine(b.scl))?.find, address)));
      ctl.onWriteByte = (value) => after(9, () => ctl.completeWrite(link.write(value)));
      ctl.onReadByte = () => after(9, () => ctl.completeRead(link.read()));
      ctl.onStop = () => (link.end(), after(1, () => ctl.completeStop()));
    });
  }
}
