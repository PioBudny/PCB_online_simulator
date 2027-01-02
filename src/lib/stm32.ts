// An STM32G0B1RE (the chip of the NUCLEO-G0B1RE board) that runs its real firmware, MicroPython: the Cortex-M0+
// core of rp2040js with the STM32's own memory map and the peripherals that programs on the board use (clocks, flash,
// GPIO, external interrupts, SysTick, timers with PWM, ADC, the USART of the ST-LINK's serial port, the other USARTs,
// SPI and I²C as master, DMA for SPI, the real-time clock). `Stm32Board` is that chip as the Brownout engine runs a board (see mcu.ts). Registers are
// named and laid out as in ST's reference manual RM0444. Not simulated: DAC, CAN and USB (their pins stay
// inputs), deep sleep. Loaded only when a circuit has the board.
import { Simulator } from 'rp2040js';
import { ReplReader } from './mcu';
import { PeerPins, levelOf, type Peers } from './pinlines';
import { spiFrame, uartFrame, UartIn, type Lines, type UartSetup } from './serialpins';
import { I2cLink, I2cPins, type I2cBus } from './i2c';
import { region, runPlain, signed, type PlainMemory } from './thumb';

type Core = Simulator['rp2040']['core'];
// The core's class is not exported by rp2040js: it is taken from a chip made once. It uses the chip only as its
// memory bus (read/write functions), its logger and for breakpoints.
const CoreClass = new Simulator().rp2040.core.constructor as new (bus: unknown) => Core & { exceptionEntry(n: number): void; exceptionReturn(v: number): void };

/** The core with interrupts as on a real NVIC: entering a handler clears the pending bit (interrupts can be set
 *  pending by software too), and a peripheral that still asks for it when the handler ends gets it again. */
class M0Core extends CoreClass {
  constructor(private chip: { levels(): void }) {
    super(chip);
  }
  exceptionEntry(n: number) {
    if (n >= 16) this.pendingInterrupts &= ~(1 << (n - 16));
    super.exceptionEntry(n);
  }
  exceptionReturn(v: number) {
    super.exceptionReturn(v);
    this.chip.levels();
  }
}

const FLASH = 0x08000000, FLASH_SIZE = 512 * 1024, PAGE = 2048;
const RAM = 0x20000000, RAM_SIZE = 144 * 1024;
/** Peripheral registers are kept as plain words; the ones that do something are handled in `read` and `write`. */
const PERIPH = 0x40000000, PERIPH_SIZE = 0x30000;
const GPIO = 0x50000000, PORTS = 6;
const RTC = 0x2800, USART2 = 0x4400, PWR = 0x7000, ADC = 0x12400, RCC = 0x21000, EXTI = 0x21800, FLASHIF = 0x22000;
/** The engine reads the times of pin changes in cycles of 8 ns (its Pico runs at 125 MHz). */
const EVENT_NANOS = 8;

/** Interrupt numbers. */
const IRQ = { exti: (n: number) => (n < 2 ? 5 : n < 4 ? 6 : 7), adc: 12, usart2: 28 };
/** Timers: register block, interrupt (TIM1: update, compare), whether the outputs need the MOE bit, 32-bit counter. */
const TIMERS: Record<number, { at: number; irq: number; ccIrq?: number; moe?: boolean; wide?: boolean }> = {
  1: { at: 0x12c00, irq: 13, ccIrq: 14, moe: true }, 2: { at: 0, irq: 15, wide: true }, 3: { at: 0x400, irq: 16 }, 4: { at: 0x800, irq: 16 },
  6: { at: 0x1000, irq: 17 }, 7: { at: 0x1400, irq: 18 }, 14: { at: 0x2000, irq: 19 }, 15: { at: 0x14000, irq: 20, moe: true },
  16: { at: 0x14400, irq: 21, moe: true }, 17: { at: 0x14800, irq: 22, moe: true },
};
/** Timer outputs on the pins (datasheet DS13560, alternate functions): pin, AF number, timer, channel, N = inverted. */
const TIM_PINS = `A0 2 2 1,A1 2 2 2,A1 5 15 1N,A2 2 2 3,A2 5 15 1,A3 2 2 4,A3 5 15 2,A4 4 14 1,A5 2 2 1,A6 1 3 1,A6 5 16 1,A7 1 3 2,A7 2 1 1N,
A7 4 14 1,A7 5 17 1,A8 2 1 1,A9 2 1 2,A10 2 1 3,A11 2 1 4,A15 2 2 1,B0 1 3 3,B0 2 1 2N,B1 0 14 1,B1 1 3 4,B1 2 1 3N,B3 1 1 2,B3 2 2 2,B4 1 3 1,
B5 1 3 2,B6 1 1 3,B6 2 16 1N,B6 9 4 1,B7 2 17 1N,B7 9 4 2,B8 2 16 1,B8 9 4 3,B9 2 17 1,B9 9 4 4,B10 2 2 3,B11 2 2 4,B13 2 1 1N,B13 5 15 1N,B14 2 1 2N,
B14 5 15 1,B15 2 1 3N,B15 4 15 1N,B15 5 15 2,C1 2 15 1,C2 2 15 2,C4 2 2 1,C5 2 2 2,C6 1 3 1,C6 2 2 3,C7 1 3 2,C7 2 2 4,C8 1 3 3,C8 2 1 1,
C9 1 3 4,C9 2 1 2,C10 2 1 3,C11 2 1 4,C12 2 14 1,D0 2 16 1,D1 2 17 1,D2 2 1 1N,D3 2 1 2N,D4 2 1 3N,D12 2 4 1,D13 2 4 2,D14 2 4 3,D15 2 4 4,F0 2 14 1,F1 2 15 1N`
  .split(/,\s*/).map((s) => {
    const [pin, af, tim, ch] = s.split(' ');
    return { pin: ('ABCDEF'.indexOf(pin[0]) << 4) | +pin.slice(1), af: +af, tim: +tim, ch: parseInt(ch) - 1, neg: ch.endsWith('N') };
  });
/** Pin number (port * 16 + n) of an engine pin id ("pa5"). */
const pinOf = (id: string) => ('abcdef'.indexOf(id[1]) << 4) | +id.slice(2);
/** I²C controllers: register block, interrupt, and their pins with the alternate function (datasheet DS13560). */
const I2CS = [
  { at: 0x5400, irq: 23, pins: 'a9 6,a10 6,b6 6,b7 6,b8 6,b9 6' },
  { at: 0x5800, irq: 24, pins: 'a6 8,a7 8,a11 6,a12 6,b3 8,b4 8,b10 6,b11 6,b13 6,b14 6' },
  { at: 0x8800, irq: 24, pins: 'a6 9,a7 9,b3 9,b4 9,c0 6,c1 6' },
].map((d) => ({ ...d, pins: new Map(d.pins.split(',').map((s) => s.split(' ')).map(([pin, af]) => [pinOf('p' + pin), +af])) }));
/** Bits of an I²C controller's ISR. */
const I2C = { TXE: 1, TXIS: 2, RXNE: 4, NACKF: 0x10, STOPF: 0x20, TC: 0x40, TCR: 0x80, BUSY: 0x8000 };
class I2cMaster {
  link = new I2cLink();
  left = 0;
  due = Infinity;
  then = () => {};
  constructor(readonly def: (typeof I2CS)[number]) {}
}
/** "a5 0 sck,…" as [pin, alternate function, signal]. */
const signals = (s: string) => s.split(/,\s*/).map((t) => t.split(' ')).map(([pin, af, name]) => ({ pin: pinOf('p' + pin), af: +af, name }));
/** SPI controllers and USARTs: register block, interrupt, pins (datasheet DS13560). */
const SPIS = [
  { at: 0x13000, irq: 25, pins: signals('a1 0 sck,a5 0 sck,b3 0 sck,d8 1 sck,a6 0 miso,a11 0 miso,b4 0 miso,d5 1 miso,a2 0 mosi,a7 0 mosi,a12 0 mosi,b5 0 mosi,d6 1 mosi') },
  { at: 0x3800, irq: 26, pins: signals('a0 0 sck,b8 1 sck,b10 5 sck,b13 0 sck,d1 1 sck,a3 0 miso,a9 4 miso,b2 1 miso,b6 4 miso,b14 0 miso,c2 1 miso,d3 1 miso,a4 1 mosi,a10 0 mosi,b7 1 mosi,b11 0 mosi,b15 0 mosi,c3 1 mosi,d4 1 mosi') },
];
const UARTS = [
  { at: 0x13800, irq: 27, pins: signals('a9 1 tx,a10 1 rx,b6 0 tx,b7 0 rx,c4 1 tx,c5 1 rx') },
  { at: 0x4800, irq: 29, pins: signals('a5 4 tx,b0 4 rx,b2 4 tx,b8 4 tx,b9 4 rx,b10 4 tx,b11 4 rx,c4 0 tx,c5 0 rx,c10 0 tx,c11 0 rx,d8 0 tx,d9 0 rx') },
  { at: 0x4c00, irq: 29, pins: signals('a0 4 tx,a1 4 rx,c10 1 tx,c11 1 rx') },
  { at: 0x5000, irq: 29, pins: signals('b0 8 tx,b1 8 rx,b3 3 tx,b4 3 rx,c12 3 tx,d2 3 rx') },
  { at: 0x13c00, irq: 29, pins: signals('a4 3 tx,a5 3 rx,b8 8 tx,b9 8 rx,c0 4 tx,c1 4 rx') },
  { at: 0x8000, irq: 29, low: true, pins: signals('a2 6 tx,a3 6 rx,b10 1 rx,b11 1 tx,c0 1 rx,c1 1 tx') },
  { at: 0x8400, irq: 28, low: true, pins: signals('b6 10 tx,b7 10 rx,c0 3 tx,c1 3 rx,c6 3 tx,c7 3 rx') },
];
/** What an SPI controller or a USART has at the moment: bytes waiting to go out and to be read, levels it drives. */
class Serial {
  tx: number[] = [];
  rx: number[] = [];
  busy = false;
  over = false;
  level: Record<string, 0 | 1> = { sck: 0, mosi: 0, tx: 1 };
  in?: UartIn<number>;
  constructor(readonly def: { at: number; irq: number; low?: boolean; pins: { pin: number; af: number; name: string }[] }) {}
}
/** DMA controllers: register block, number of channels. */
const DMAS = [{ at: 0x20000, n: 7 }, { at: 0x20400, n: 5 }];
/** ADC channel of each analog pin. */
const ADC_PINS: Record<string, number> = {
  ...Object.fromEntries(Array.from({ length: 8 }, (_, n) => [`pa${n}`, n])),
  pb0: 8, pb1: 9, pb2: 10, pb10: 11, pb11: 15, pb12: 16, pc4: 17, pc5: 18,
};

/** Bytes of an Intel HEX file, placed at their addresses in flash. */
export function flashOf(hex: string): Uint8Array {
  const flash = new Uint8Array(FLASH_SIZE).fill(0xff);
  let base = 0;
  for (const line of hex.split('\n')) {
    if (line[0] !== ':') continue;
    const at = (k: number) => parseInt(line.substr(1 + 2 * k, 2), 16);
    const n = at(0), type = at(3);
    if (type === 4) base = ((at(4) << 24) | (at(5) << 16)) >>> 0;
    if (type !== 0) continue;
    const to = base + (at(1) << 8) + at(2) - FLASH;
    for (let i = 0; i < n; i++) if (to + i >= 0 && to + i < FLASH_SIZE) flash[to + i] = at(4 + i);
  }
  return flash;
}

/** A timer: the values it counts with now (registers written later are taken over at the end of the period). */
class Timer {
  on = false;
  /** Time the counter was 0, the time of one count, the last count and the compare values. */
  t0 = 0; tick = 1; top = 0; cc = [0, 0, 0, 0];
  /** Counter value of the last event, time of the next one. */
  last = -1; due = Infinity;
  constructor(readonly def: (typeof TIMERS)[number], readonly pins: typeof TIM_PINS) {}
}

export type Drive = 'input' | 'input-pullup' | 'input-pulldown' | 'out-high' | 'out-low';

/** The chip with its memory. Time is in nanoseconds since power-on. */
export class Stm32G0 {
  now = 0;
  core!: Core;
  /** Called with a byte the firmware sent on USART2 (the board's serial port). */
  onSerial: (byte: number) => void = () => {};
  /** Called when a pin changes what it drives (pin = port * 16 + number). */
  onPin: (pin: number, drive: Drive) => void = () => {};
  /** Called after the firmware restarted the chip (machine.reset()). */
  onReset: () => void = () => {};
  /** ADC result of each channel (12 bits). */
  readonly analog = new Uint16Array(19);
  // Used by the core.
  logger = { debug() {}, info() {}, warn() {}, error() {} };
  onBreak = () => void (this.halted = true);
  /** The firmware ran into a breakpoint or an undefined instruction. */
  halted = false;

  private flash8: Uint8Array; private flash16: Uint16Array; private flash32: Uint32Array;
  private ram8 = new Uint8Array(RAM_SIZE); private ram16 = new Uint16Array(this.ram8.buffer); private ram32 = new Uint32Array(this.ram8.buffer);
  /** Memory and registers for the fast path (thumb.ts). */
  private memory: PlainMemory;
  private registers!: Int32Array;
  private reg = new Uint32Array(PERIPH_SIZE / 4);
  private gpio = new Uint32Array((PORTS * 0x400) / 4);
  /** Time of one clock cycle and of the next event of a peripheral. */
  private cycle = 62.5;
  private due = Infinity;
  private timers: Timer[] = [];
  // SysTick: control bits, reload value, time the counter was at the reload value.
  private st = { csr: 0, load: 0, t0: 0, flag: false };
  private rx: number[] = [];
  private rxDue = Infinity;
  private txDue = Infinity;
  /** Levels on the input pins from outside, and which pins are connected at all, a bit per pin of each port. */
  private outside = new Uint16Array(PORTS);
  private wired = new Uint16Array(PORTS);
  /** Pins held high by a resistor on the board when nothing else is connected. */
  readonly boardPullups = new Uint16Array(PORTS);
  private idr = new Uint16Array(PORTS);
  private drives: Drive[] = new Array(PORTS * 16).fill('input');
  private flashUnlock = 0;
  private i2cs: I2cMaster[] = [];
  private spis: Serial[] = [];
  private uarts: Serial[] = [];
  /** I²C modules on the board's pins (ids "pb8"). */
  readonly i2cPins = new I2cPins();
  private i2cLines = new Set<number>();
  private rtcSet = { at: 0, date: Date.UTC(2000, 0, 1) };

  constructor(flash: Uint8Array) {
    this.flash8 = flash.slice();
    this.flash16 = new Uint16Array(this.flash8.buffer);
    this.flash32 = new Uint32Array(this.flash8.buffer);
    this.memory = { ram: region(RAM, this.ram8), flash: region(FLASH, this.flash8), boot: region(0, this.flash8) };
    this.reset(0);
  }

  /** Power-on (`cause` 0) or a restart by software (1 << 28 in RCC_CSR). RAM and flash keep their contents. */
  private reset(cause: number) {
    this.reg.fill(0);
    this.gpio.fill(0);
    const r = this.reg;
    r[(RCC + 0x00) >> 2] = 0x500; // HSI on and ready
    r[(RCC + 0x60) >> 2] = cause || 0x0c000000;
    r[PWR >> 2] = 0x208;
    r[(FLASHIF + 0x00) >> 2] = 0x40600;
    r[(FLASHIF + 0x14) >> 2] = 0xc0000000;
    r[(FLASHIF + 0x20) >> 2] = 0xfffffeaa;
    r[(USART2 + 0x1c) >> 2] = 0xc0; // transmitter empty
    r[(RTC + 0x04) >> 2] = 0x2101;
    r[(RTC + 0x0c) >> 2] = 0x07;
    r[(RTC + 0x10) >> 2] = 0x7f00ff;
    for (let p = 0; p < PORTS; p++) this.gpio[(p * 0x400) >> 2] = p === 0 ? 0xebffffff : 0xffffffff;
    this.gpio[0x0c >> 2] = 0x24000000;
    this.timers = Object.entries(TIMERS).map(([id, def]) => new Timer(def, TIM_PINS.filter((t) => t.tim === +id)));
    this.i2cs = I2CS.map((def) => new I2cMaster(def));
    this.later = [];
    this.spis = SPIS.map((def) => new Serial(def));
    this.uarts = UARTS.map((def) => {
      const u = new Serial(def);
      r[(def.at + 0x1c) >> 2] = 0xc0;
      const cr1 = () => r[def.at >> 2];
      u.in = new UartIn(this.pinLines, () => ((cr1() & 5) === 5 ? this.uartSetup(u) : null), (v) => {
        const isr = (def.at + 0x1c) >> 2;
        if (r[isr] & 0x20) r[isr] |= 8; // overrun: the byte is lost
        else (r[(def.at + 0x24) >> 2] = v), (r[isr] |= 0x20);
        this.levels();
      });
      return u;
    });
    this.st = { csr: 0, load: 0, t0: 0, flag: false };
    this.rx = [];
    this.rxDue = this.txDue = this.due = Infinity;
    this.cycle = 62.5;
    this.flashUnlock = 0;
    this.halted = false;
    this.core = new M0Core(this);
    this.core.VTOR = FLASH;
    this.core.reset();
    this.registers = signed(this.core);
    for (let p = 0; p < PORTS; p++) this.portChanged(p);
  }

  /** Runs until `end` (ns). */
  run(end: number) {
    for (let p = 0; p < PORTS; p++) this.sampleInputs(p);
    while (this.now < end) {
      const core = this.core; // (a reset makes a new one)
      if (core.waiting) {
        if ((core.pendingInterrupts & core.enabledInterrupts) || core.pendingSystick || core.pendingPendSV) {
          // Any pending interrupt ends the sleep, also a masked one (which then waits for the mask to go).
          core.waiting = false;
          core.interruptsUpdated = true;
        } else {
          this.now = Math.min(end, this.due);
          if (this.now >= this.due) this.events();
          continue;
        }
      }
      if (this.halted) return void (this.now = end);
      const plain = core.interruptsUpdated ? 0 : runPlain(core, this.registers, this.memory, (Math.min(end, this.due) - this.now) / this.cycle);
      this.now += (plain || core.executeInstruction() || 1) * this.cycle;
      if (this.now >= this.due) this.events();
    }
    this.wired.fill(0);
    for (const p of this.i2cLines) this.wired[p >> 4] |= 1 << (p & 15);
  }

  // ---- Memory bus of the core ----

  readUint32(a: number, size = 4): number {
    a >>>= 0;
    if (a >= RAM && a < RAM + RAM_SIZE) return this.ram32[(a - RAM) >> 2];
    if (a >= FLASH && a < FLASH + FLASH_SIZE) return this.flash32[(a - FLASH) >> 2];
    if (a < FLASH_SIZE) return this.flash32[a >> 2];
    if (a >= PERIPH && a < PERIPH + PERIPH_SIZE) return this.read(a - PERIPH, size) >>> 0;
    if (a >= GPIO && a < GPIO + PORTS * 0x400) {
      const o = a - GPIO;
      return (o & 0x3ff) === 0x10 ? this.idr[o >> 10] : this.gpio[o >> 2];
    }
    if (a >= 0xe0000000) return this.readSystem(a & 0xfff) >>> 0;
    return systemMemory(a & ~3);
  }
  readUint16(a: number): number {
    a >>>= 0;
    if (a >= FLASH && a < FLASH + FLASH_SIZE) return this.flash16[(a - FLASH) >> 1];
    if (a >= RAM && a < RAM + RAM_SIZE) return this.ram16[(a - RAM) >> 1];
    return (this.readUint32(a & ~3, 2) >>> (8 * (a & 2))) & 0xffff;
  }
  readUint8(a: number): number {
    a >>>= 0;
    if (a >= RAM && a < RAM + RAM_SIZE) return this.ram8[a - RAM];
    if (a >= FLASH && a < FLASH + FLASH_SIZE) return this.flash8[a - FLASH];
    return (this.readUint32(a & ~3, 1) >>> (8 * (a & 3))) & 0xff;
  }
  writeUint32(a: number, v: number) {
    a >>>= 0;
    v >>>= 0;
    if (a >= RAM && a < RAM + RAM_SIZE) this.ram32[(a - RAM) >> 2] = v;
    else if (a >= PERIPH && a < PERIPH + PERIPH_SIZE) this.write(a - PERIPH, v);
    else if (a >= GPIO && a < GPIO + PORTS * 0x400) this.writeGpio(a - GPIO, v);
    else if (a >= FLASH && a < FLASH + FLASH_SIZE) {
      if (this.reg[(FLASHIF + 0x14) >> 2] & 1) this.flash32[(a - FLASH) >> 2] = v;
    } else if (a >= 0xe0000000) this.writeSystem(a & 0xfff, v);
  }
  writeUint16(a: number, v: number) {
    a >>>= 0;
    if (a >= RAM && a < RAM + RAM_SIZE) this.ram16[(a - RAM) >> 1] = v;
    else this.writePart(a, 0xffff, a & 2, v);
  }
  writeUint8(a: number, v: number) {
    a >>>= 0;
    if (a >= RAM && a < RAM + RAM_SIZE) this.ram8[a - RAM] = v;
    else this.writePart(a, 0xff, a & 3, v);
  }
  /** A byte or half-word written to a register: write-only and "write 1 to clear" bits around it stay untouched. */
  private writePart(a: number, mask: number, byte: number, v: number) {
    const spi = this.spis.find((s) => s.def.at + 0x0c === a - PERIPH);
    if (spi) return this.writeSpiData(spi, v & mask, mask === 0xff ? 1 : 2);
    const word = a & ~3, shift = 8 * byte;
    const old = word >>> 0 >= PERIPH && word >>> 0 < PERIPH + PERIPH_SIZE ? this.reg[(word - PERIPH) >> 2] : word >>> 0 >= GPIO && word >>> 0 < GPIO + PORTS * 0x400 ? this.gpio[(word - GPIO) >> 2] : 0;
    this.writeUint32(word, (old & ~(mask << shift)) | ((v & mask) << shift));
  }

  // ---- Core peripherals: interrupt controller, SysTick, system control ----

  private readSystem(o: number): number {
    const { core, st } = this;
    if (o >= 0x400 && o < 0x420) {
      let v = 0;
      for (let k = 0; k < 4; k++) for (let p = 0; p < 4; p++) if (core.interruptPriorities[p] & (1 << (o - 0x400 + k))) v |= p << (8 * k + 6);
      return v;
    }
    switch (o) {
      case 0x010: {
        const v = st.csr | (st.flag ? 1 << 16 : 0);
        st.flag = false;
        return v;
      }
      case 0x014: return st.load;
      case 0x018: return st.csr & 1 ? Math.max(0, st.load - Math.floor((this.now - st.t0) / this.cycle)) : 0;
      case 0x100: case 0x180: return core.enabledInterrupts;
      case 0x200: case 0x280: return core.pendingInterrupts;
      case 0xd00: return 0x410cc601;
      case 0xd04: return (core.pendingPendSV ? 1 << 28 : 0) | (core.pendingSystick ? 1 << 26 : 0) | (core.pendingInterrupts ? 1 << 22 : 0) | (core.vectPending << 12) | core.IPSR;
      case 0xd08: return core.VTOR;
      case 0xd1c: return core.SHPR2;
      case 0xd20: return core.SHPR3;
    }
    return 0;
  }

  private writeSystem(o: number, v: number) {
    const { core, st } = this;
    if (o >= 0x400 && o < 0x420) {
      for (let k = 0; k < 4; k++) {
        const bit = 1 << (o - 0x400 + k);
        for (let p = 0; p < 4; p++) core.interruptPriorities[p] &= ~bit;
        core.interruptPriorities[(v >>> (8 * k + 6)) & 3] |= bit;
      }
    } else switch (o) {
      case 0x010:
        if (v & ~st.csr & 1) st.t0 = this.now;
        st.csr = v & 7;
        this.schedule();
        return;
      case 0x014: st.load = v & 0xffffff; return void this.schedule();
      case 0x018: (st.t0 = this.now), (st.flag = false); return void this.schedule();
      case 0x100: core.enabledInterrupts |= v; break;
      case 0x180: core.enabledInterrupts &= ~v; break;
      case 0x200: core.pendingInterrupts |= v; break;
      case 0x280: core.pendingInterrupts &= ~v; this.levels(); break;
      case 0xd04:
        if (v & (1 << 28)) core.pendingPendSV = true;
        if (v & (1 << 27)) core.pendingPendSV = false;
        if (v & (1 << 26)) core.pendingSystick = true;
        if (v & (1 << 25)) core.pendingSystick = false;
        break;
      case 0xd08: core.VTOR = v; break;
      case 0xd0c:
        if (v >>> 16 === 0x05fa && v & 4) (this.reset(1 << 28), this.onReset());
        return;
      case 0xd1c: core.SHPR2 = v; break;
      case 0xd20: core.SHPR3 = v; break;
    }
    core.interruptsUpdated = true;
  }

  /** Sets or clears a peripheral's interrupt line. */
  private irq(n: number, on: boolean) {
    const { core } = this;
    if (on) (core.pendingInterrupts |= 1 << n), (core.interruptsUpdated = true);
    else core.pendingInterrupts &= ~(1 << n);
  }
  /** Interrupt lines of all the peripherals from their flags. */
  levels() {
    const r = this.reg;
    const pending = (r[(EXTI + 0x0c) >> 2] | r[(EXTI + 0x10) >> 2]) & r[(EXTI + 0x80) >> 2];
    this.irq(5, !!(pending & 0x3)), this.irq(6, !!(pending & 0xc)), this.irq(7, !!(pending & 0xfff0));
    this.irq(IRQ.adc, !!(r[ADC >> 2] & r[(ADC + 4) >> 2]));
    const lines = new Map<number, boolean>();
    lines.set(IRQ.usart2, !!(r[(USART2 + 0x1c) >> 2] & r[USART2 >> 2] & 0xf0));
    const raise = (irq: number, on: boolean) => lines.set(irq, on || !!lines.get(irq));
    for (const { def } of this.uarts) {
      const isr = r[(def.at + 0x1c) >> 2], cr = r[def.at >> 2];
      raise(def.irq, !!(isr & cr & 0xf0) || !!(cr & 0x20 && isr & 8));
    }
    for (const s of this.spis) raise(s.def.irq, !!(this.spiStatus(s) & (r[(s.def.at + 4) >> 2] >> 6) & 3));
    // DMA: interrupts of channel 1, of 2 and 3, of the rest.
    for (const { at, n } of DMAS)
      for (let k = 0; k < n; k++) raise(at === DMAS[0].at && k < 3 ? (k ? 10 : 9) : 11, !!((r[at >> 2] >> (4 * k)) & r[(at + 8 + 20 * k) >> 2] & 0xe));
    for (const { def } of this.i2cs) {
      const cr = r[def.at >> 2], isr = r[(def.at + 0x18) >> 2];
      const on = isr & ((cr & 0x36) | (cr & 0x40 ? I2C.TC | I2C.TCR : 0));
      lines.set(def.irq, !!on || !!lines.get(def.irq));
    }
    for (const { def } of this.timers) {
      const on = r[(def.at + 0x10) >> 2] & r[(def.at + 0x0c) >> 2] & 0x1f;
      const [up, cc] = def.ccIrq ? [on & 1, on & ~1] : [on, 0];
      lines.set(def.irq, !!up || !!lines.get(def.irq));
      if (def.ccIrq) lines.set(def.ccIrq, !!cc);
    }
    for (const [n, on] of lines) this.irq(n, on);
  }

  // ---- Peripheral registers ----

  private read(o: number, size = 4): number {
    const r = this.reg;
    const spi = this.spis.find((s) => s.def.at === (o & ~0x3ff));
    if (spi && (o & 0x3ff) === 0x08) return this.spiStatus(spi);
    if (spi && (o & 0x3ff) === 0x0c) {
      let v = 0;
      for (let k = 0; k < Math.min(size, 2); k++) v |= (spi.rx.shift() ?? 0) << (8 * k);
      this.dma(spi);
      this.levels();
      return v;
    }
    const uart = this.uarts.find((u) => u.def.at === (o & ~0x3ff));
    if (uart && (o & 0x3ff) === 0x24) {
      r[(uart.def.at + 0x1c) >> 2] &= ~0x20;
      this.levels();
      return r[o >> 2];
    }
    if (o === USART2 + 0x24) {
      const v = r[o >> 2];
      r[(USART2 + 0x1c) >> 2] &= ~0x20;
      this.irq(IRQ.usart2, !!(r[(USART2 + 0x1c) >> 2] & r[USART2 >> 2] & 0xf0));
      return v;
    }
    if (o === ADC + 0x40) {
      r[ADC >> 2] &= ~0x4;
      return r[o >> 2];
    }
    if ((o & ~0xf) === RTC) this.readClock();
    if ((o & 0x3ff) === 0x24) {
      const t = this.timers.find((t) => t.def.at === o - 0x24);
      if (t?.on) return Math.min(t.top, Math.floor((this.now - t.t0) / t.tick));
    }
    const i2c = (o & 0x3ff) === 0x24 && this.i2cs.find((c) => c.def.at === o - 0x24);
    if (i2c && r[(o - 0x0c) >> 2] & I2C.RXNE) {
      r[(o - 0x0c) >> 2] &= ~I2C.RXNE;
      if (i2c.left > 0) this.i2cReceive(i2c);
      this.levels();
    }
    if (o === 0x15800) return 0x467; // DBG_IDCODE: STM32G0B1
    return r[o >> 2];
  }

  private write(o: number, v: number) {
    const r = this.reg, i = o >> 2;
    const block = o & ~0x3ff, at = o & 0x3ff;
    if (block === RCC) {
      if (at === 0x00) v = (v & ~0x02820400) | ((v & 0x100) << 2) | ((v & 0x10000) << 1) | ((v & 0x400000) << 1) | ((v & 0x1000000) << 1);
      if (at === 0x08) v = (v & ~0x38) | ((v & 7) << 3);
      if (at === 0x5c) v = (v & ~2) | ((v & 1) << 1);
      if (at === 0x60) v = (v & 0x800000 ? 0 : (r[i] & 0xfe000000) | (v & 0x1ffffff)) & ~2 | ((v & 1) << 1);
      r[i] = v;
      if (at <= 0x0c) this.clocks();
    } else if (block === FLASHIF) {
      const CR = (FLASHIF + 0x14) >> 2;
      if (at === 0x08) {
        this.flashUnlock = v === 0x45670123 ? 1 : v === 0xcdef89ab && this.flashUnlock === 1 ? (r[CR] &= 0x7fffffff, 0) : 0;
      } else if (at === 0x0c) {
        if (v === 0x4c5d6e7f) r[CR] &= 0xbfffffff;
      } else if (at === 0x10) r[i] &= ~v;
      else if (at === 0x14) {
        if (r[CR] & 0x80000000) return;
        r[i] = v & ~0x10000;
        if (v & 0x10000) {
          if (v & 2) {
            const page = ((v >> 3) & 127) + (v & (1 << 13) ? 128 : 0);
            this.flash8.fill(0xff, page * PAGE, (page + 1) * PAGE);
          }
          if (v & 4) this.flash8.fill(0xff, 0, FLASH_SIZE / 2);
          if (v & 0x8000) this.flash8.fill(0xff, FLASH_SIZE / 2);
        }
      } else r[i] = v;
    } else if (block === USART2) {
      if (at === 0x1c || at === 0x24) return;
      if (at === 0x20) r[(USART2 + 0x1c) >> 2] &= ~(v & 0x1b5f);
      else if (at === 0x28) {
        r[(USART2 + 0x1c) >> 2] &= ~0xc0;
        this.onSerial(v & 0xff);
        this.txDue = this.now + this.byteTime();
        this.schedule();
      } else r[i] = v;
      if (at === 0x00) {
        const ISR = (USART2 + 0x1c) >> 2;
        r[ISR] = (r[ISR] & ~0x600000) | (v & 1 ? ((v & 8) << 18) | ((v & 4) << 20) : 0);
        this.receive();
      }
      this.levels();
    } else if (block === ADC) {
      const ISR = ADC >> 2;
      if (at === 0x00) r[ISR] &= ~v;
      else if (at === 0x08) {
        if (v & 0x80000000) v = (v & ~0x80000000) | 0, (r[ISR] |= 0x800); // calibration takes no time
        if (v & 2) v &= ~3; // disabled
        if (v & 1) r[ISR] |= 1; // ready
        if (v & 0x10) v &= ~0x14;
        if (v & 4) {
          // One conversion of the lowest selected channel, done at once.
          const sel = r[(ADC + 0x28) >> 2];
          const ch = sel ? 31 - Math.clz32(sel & -sel) : 0;
          const cfgr = r[(ADC + 0x0c) >> 2], res = 2 * ((cfgr >> 3) & 3);
          r[(ADC + 0x40) >> 2] = cfgr & (1 << 21) ? this.analog[(sel & 15)] >> res : (this.analog[ch] ?? 0) >> res;
          r[ISR] |= 0xe;
          v &= ~4;
        }
        r[i] = v;
      } else if (at !== 0x40) {
        r[i] = v;
        if (at === 0x28 || at === 0x0c) r[ISR] |= 1 << 13; // channel configuration taken
      }
      this.levels();
    } else if (block === EXTI) {
      if (at === 0x0c || at === 0x10) r[i] &= ~v;
      else r[i] = v;
      if (at === 0x08) r[(EXTI + 0x0c) >> 2] |= v;
      this.levels();
    } else if (block === RTC) {
      if (at === 0x0c) {
        const was = r[i];
        // INIT stops the clock to set it (INITF); the other flags say "ready".
        r[i] = (v & 0x80 ? 0xc0 : 0) | (r[(RTC + 0x18) >> 2] & 0x400 ? 3 : 7) | 0x20 | 0x10;
        if (was & 0x80 && !(v & 0x80)) this.setClock();
      } else r[i] = v;
    } else {
      const t = this.timers.find((t) => t.def.at === block);
      const c = this.i2cs.find((c) => c.def.at === block);
      const spi = this.spis.find((s) => s.def.at === block), uart = this.uarts.find((u) => u.def.at === block);
      if (spi) this.writeSpi(spi, at, v);
      else if (uart) this.writeUart(uart, at, v);
      else if (DMAS.some((d) => d.at === block)) this.writeDma(block, at, v);
      else if (c) this.writeI2c(c, at, v);
      else if (t) this.writeTimer(t, at, v);
      else r[i] = v;
    }
  }

  /** Clock frequency from the RCC registers (HSI 16 MHz, HSE 8 MHz from the ST-LINK, or the PLL). */
  private clocks() {
    const pll = this.reg[(RCC + 0x0c) >> 2], sw = this.reg[(RCC + 0x08) >> 2] & 7;
    const hsi = 16e6 / (1 << ((this.reg[RCC >> 2] >> 11) & 7));
    const hz = sw === 2 ? (((pll & 3) === 3 ? 8e6 : 16e6) / (((pll >> 4) & 7) + 1)) * ((pll >> 8) & 127) / ((pll >>> 29) + 1) : sw === 1 ? 8e6 : sw === 0 ? hsi : 32e3;
    const cycle = 1e9 / (hz || 16e6);
    if (cycle === this.cycle) return;
    this.st.t0 = this.now - ((this.now - this.st.t0) / this.cycle) * cycle;
    this.cycle = cycle;
    this.schedule();
  }

  // ---- I²C (master) ----

  /** Does `then` after so many bits at the speed that TIMINGR sets (from the 16 MHz clock). */
  private i2cAfter(c: I2cMaster, bits: number, then: () => void) {
    const t = this.reg[(c.def.at + 0x10) >> 2];
    c.due = this.now + bits * ((t >>> 28) + 1) * ((t & 0xff) + ((t >> 8) & 0xff) + 2) * 62.5;
    c.then = then;
    this.schedule();
  }
  private writeI2c(c: I2cMaster, at: number, v: number) {
    const r = this.reg, i = (c.def.at + at) >> 2, isr = (c.def.at + 0x18) >> 2, cr2 = (c.def.at + 4) >> 2;
    if (at === 0x18) return;
    if (at === 0x1c) r[isr] &= ~(v & 0x3f38);
    else if (at === 0x28) {
      r[isr] &= ~(I2C.TXIS | I2C.TXE);
      if (c.left > 0) this.i2cAfter(c, 9, () => {
        if (!c.link.write(v & 0xff)) return this.i2cStop(c, I2C.NACKF);
        if (--c.left) r[isr] |= I2C.TXIS | I2C.TXE;
        else this.i2cDone(c);
      });
    } else r[i] = v;
    if (at === 0x00 && !(v & 1)) {
      // Off: the flags go back to their reset values.
      c.link.end();
      (c.due = Infinity), (c.left = 0), (r[isr] = I2C.TXE), (r[cr2] &= ~0x6000);
    }
    if (at === 0x04 && r[c.def.at >> 2] & 1) {
      const n = (v >>> 16) & 0xff;
      if (v & 0x2000) {
        r[isr] = (r[isr] & ~(I2C.TC | I2C.TCR | I2C.TXIS)) | I2C.BUSY;
        this.i2cAfter(c, 10, () => {
          r[cr2] &= ~0x2000;
          const { gpio } = this;
          const mine = (id: string) => {
            const p = pinOf(id), b = ((p >> 4) * 0x400) >> 2, n = p & 15;
            return c.def.pins.has(p) && ((gpio[b] >>> (2 * n)) & 3) === 2 && ((gpio[b + (n < 8 ? 8 : 9)] >>> (4 * (n & 7))) & 15) === c.def.pins.get(p);
          };
          if (!c.link.begin(this.i2cPins.buses.find((b) => mine(b.sda) && mine(b.scl))?.find, (v >> 1) & 0x7f)) return this.i2cStop(c, I2C.NACKF);
          this.i2cGo(c, n);
        });
      } else if (v & 0x4000) this.i2cAfter(c, 1, () => this.i2cStop(c));
      else if (r[isr] & I2C.TCR && n) (r[isr] &= ~I2C.TCR), this.i2cGo(c, n);
    }
    this.levels();
  }
  /** The next `n` bytes of a transfer. */
  private i2cGo(c: I2cMaster, n: number) {
    c.left = n;
    if (!n) this.i2cDone(c);
    else if (this.reg[(c.def.at + 4) >> 2] & 0x400) this.i2cReceive(c);
    else this.reg[(c.def.at + 0x18) >> 2] |= I2C.TXIS | I2C.TXE;
  }
  private i2cReceive(c: I2cMaster) {
    this.i2cAfter(c, 9, () => {
      this.reg[(c.def.at + 0x24) >> 2] = c.link.read();
      this.reg[(c.def.at + 0x18) >> 2] |= I2C.RXNE;
      if (!--c.left) this.i2cDone(c);
    });
  }
  private i2cDone(c: I2cMaster) {
    const v = this.reg[(c.def.at + 4) >> 2];
    if (v & 0x1000000) this.reg[(c.def.at + 0x18) >> 2] |= I2C.TCR;
    else if (v & 0x2000000) this.i2cStop(c);
    else this.reg[(c.def.at + 0x18) >> 2] |= I2C.TC;
  }
  private i2cStop(c: I2cMaster, flag = 0) {
    c.link.end();
    c.left = 0;
    const isr = (c.def.at + 0x18) >> 2;
    this.reg[isr] = (this.reg[isr] & ~(I2C.BUSY | I2C.TC | I2C.TCR | I2C.TXIS)) | I2C.STOPF | I2C.TXE | flag;
    this.reg[(c.def.at + 4) >> 2] &= ~0x6000;
  }

  // ---- SPI (master) and the USARTs of the pins ----

  /** Pins as the serial controllers use them. */
  private pinLines: Lines<number> = {
    now: () => this.now, after: (n, then) => (this.later.push({ due: this.now + Math.max(0, n), then }), this.schedule()),
    out: (pin) => this.pinChanged(pin >> 4, pin & 15), read: (pin) => !!(this.idr[pin >> 4] & (1 << (pin & 15))),
  };
  /** Whether a pin is given to alternate function `af`. */
  private given(pin: number, af: number) {
    const g = this.gpio, b = ((pin >> 4) * 0x400) >> 2, n = pin & 15;
    return ((g[b] >>> (2 * n)) & 3) === 2 && ((g[b + (n < 8 ? 8 : 9)] >>> (4 * (n & 7))) & 15) === af;
  }
  /** The lines of a controller, by the names of its signals. */
  private linesOf(s: Serial): Lines<string> {
    const pins = (name: string) => s.def.pins.filter((p) => p.name === name && this.given(p.pin, p.af)).map((p) => p.pin);
    return {
      ...this.pinLines,
      out: (name, level) => ((s.level[name] = level), pins(name).forEach((p) => this.pinLines.out(p, level))),
      read: (name) => pins(name).some((p) => this.pinLines.read(p)),
    };
  }
  private spiStatus(s: Serial): number {
    const cr2 = this.reg[(s.def.at + 4) >> 2];
    const level = (n: number) => (n ? (n >= 4 ? 3 : n >= 2 ? 2 : 1) : 0);
    return +(s.rx.length >= (cr2 & 0x1000 ? 1 : 2)) | (s.tx.length <= 2 ? 2 : 0) | (s.over ? 0x40 : 0) | (s.busy ? 0x80 : 0) | (level(s.rx.length) << 9) | (level(s.tx.length) << 11);
  }
  private writeSpi(s: Serial, at: number, v: number) {
    if (at === 0x0c) return this.writeSpiData(s, v & 0xffff, 2);
    if (at === 0x08) return;
    this.reg[(s.def.at + at) >> 2] = v;
    if (at === 0x00 && !(v & 0x40)) (s.tx = []), (s.over = false);
    if (at === 0x00) this.linesOf(s).out('sck', v & 2 ? 1 : 0);
    this.sendSpi(s);
    this.levels();
  }
  private writeSpiData(s: Serial, v: number, bytes: number) {
    for (let k = 0; k < bytes; k++) if (s.tx.length < 4) s.tx.push((v >> (8 * k)) & 0xff);
    this.sendSpi(s);
    this.levels();
  }
  private sendSpi(s: Serial) {
    this.dma(s);
    const cr1 = this.reg[s.def.at >> 2], bits = ((this.reg[(s.def.at + 4) >> 2] >> 8) & 15) + 1, bytes = bits > 8 ? 2 : 1;
    if (s.busy || (cr1 & 0x44) !== 0x44 || s.tx.length < bytes) return;
    s.busy = true;
    const value = s.tx.shift()! | (bytes > 1 ? s.tx.shift()! << 8 : 0);
    const setup = { bits, half: this.cycle * (1 << ((cr1 >> 3) & 7)), cpol: !!(cr1 & 2), cpha: !!(cr1 & 1), lsb: !!(cr1 & 0x80) };
    spiFrame(this.linesOf(s), { sck: 'sck', mosi: 'mosi', miso: 'miso' }, setup, value, (got) => {
      s.busy = false;
      if (s.rx.length + bytes > 4) s.over = true;
      else for (let k = 0; k < bytes; k++) s.rx.push((got >> (8 * k)) & 0xff);
      this.sendSpi(s);
      this.levels();
    });
    this.dma(s);
  }

  /** Moves what an SPI controller asks for: a channel is found by the data register it points at. */
  private dma(s: Serial) {
    const r = this.reg, dr = PERIPH + s.def.at + 0x0c;
    for (const { at, n } of DMAS)
      for (let k = 0; k < n; k++) {
        const c = (at + 8 + 20 * k) >> 2;
        const out = !!(r[c] & 0x10), wide = (r[c] >> 8) & 3 ? 2 : 1;
        while (r[c] & 1 && r[c + 1] && r[c + 2] === dr && r[(s.def.at + 4) >> 2] & (out ? 2 : 1) && (out ? s.tx.length <= 2 : s.rx.length >= wide)) {
          const total = this.dmaTotal.get(c) ?? r[c + 1];
          const mem = r[c + 3] + (r[c] & 0x80 ? (total - r[c + 1]) * wide : 0);
          if (out) for (let b = 0; b < wide; b++) s.tx.push(this.readUint8(mem + b));
          else for (let b = 0; b < wide; b++) this.writeUint8(mem + b, s.rx.shift()!);
          r[c + 1]--;
          if (!r[c + 1]) {
            r[at >> 2] |= 3 << (4 * k); // transfer complete
            if (r[c] & 0x20) r[c + 1] = total;
          } else if (r[c + 1] === total >> 1) r[at >> 2] |= 5 << (4 * k); // half
        }
      }
  }
  /** Number of transfers each channel was started with. */
  private dmaTotal = new Map<number, number>();
  private writeDma(block: number, at: number, v: number) {
    const r = this.reg, i = (block + at) >> 2;
    if (at === 0) return;
    if (at === 4) {
      for (let k = 0; k < 8; k++) if ((v >> (4 * k)) & 1) v |= 15 << (4 * k);
      r[block >> 2] &= ~v;
    } else {
      const starts = (at - 8) % 20 === 0 && v & 1 && !(r[i] & 1);
      r[i] = v;
      if (starts) this.dmaTotal.set(i, r[i + 1]);
      for (const s of this.spis) this.sendSpi(s);
    }
    this.levels();
  }

  private uartSetup(u: Serial): UartSetup {
    const cr1 = this.reg[u.def.at >> 2], brr = this.reg[(u.def.at + 0x0c) >> 2];
    const div = u.def.low ? brr / 256 : cr1 & 0x8000 ? ((brr & 0xfff0) | ((brr & 7) << 1)) / 2 : brr;
    const parity = cr1 & 0x400 ? (cr1 & 0x200 ? 1 : 0) : undefined;
    const word = cr1 & 0x10000000 ? 7 : cr1 & 0x1000 ? 9 : 8; // (with the parity bit)
    return { bit: (div || 1e4) * this.cycle, bits: word - (parity === undefined ? 0 : 1), parity, stop: this.reg[(u.def.at + 4) >> 2] & 0x2000 ? 2 : 1 };
  }
  private writeUart(u: Serial, at: number, v: number) {
    const r = this.reg, isr = (u.def.at + 0x1c) >> 2;
    if (at === 0x1c || at === 0x24) return;
    if (at === 0x20) r[isr] &= ~(v & 0x1b5f);
    else if (at === 0x18) v & 8 && (r[isr] &= ~0x20);
    else if (at === 0x28) (u.tx = [v & 0x1ff]), (r[isr] &= ~0xc0);
    else r[(u.def.at + at) >> 2] = v;
    if (at === 0x00) {
      r[isr] = (r[isr] & ~0x600000) | (v & 1 ? ((v & 8) << 18) | ((v & 4) << 20) : 0);
      for (const p of u.def.pins) this.pinChanged(p.pin >> 4, p.pin & 15);
    }
    this.sendUart(u);
    this.levels();
  }
  private sendUart(u: Serial) {
    if (u.busy || !u.tx.length || (this.reg[u.def.at >> 2] & 9) !== 9) return;
    u.busy = true;
    const isr = (u.def.at + 0x1c) >> 2;
    this.reg[isr] |= 0x80;
    uartFrame(this.linesOf(u), 'tx', this.uartSetup(u), u.tx.shift()!, () => {
      u.busy = false;
      if (!u.tx.length) this.reg[isr] |= 0x40;
      this.sendUart(u);
      this.levels();
    });
  }

  // ---- GPIO and external interrupts ----

  private writeGpio(o: number, v: number) {
    const g = this.gpio, port = o >> 10, base = (port * 0x400) >> 2;
    const odr = base + 5;
    switch (o & 0x3ff) {
      case 0x10: return;
      case 0x18: g[odr] = ((g[odr] & ~(v >>> 16)) | v) & 0xffff; break;
      case 0x28: g[odr] &= ~v; break;
      case 0x14: g[odr] = v & 0xffff; break;
      default: g[o >> 2] = v;
    }
    this.portChanged(port);
  }

  /** What a pin does: a level it drives, or an input with or without a pull resistor. */
  private driveOf(port: number, n: number): Drive {
    const g = this.gpio, b = (port * 0x400) >> 2;
    const mode = (g[b] >>> (2 * n)) & 3;
    if (mode === 3) return 'input';
    let level: boolean | null = null;
    if (mode === 1) level = !!(g[b + 5] & (1 << n));
    if (mode === 2) {
      const af = (g[b + (n < 8 ? 8 : 9)] >>> (4 * (n & 7))) & 15;
      const pin = (port << 4) | n;
      if (pin === 2 && af === 1) level = true; // USART2 TX, idle
      for (const t of this.timers) for (const p of t.pins) if (p.pin === pin && p.af === af) level = this.timerLevel(t, p.ch, p.neg);
      for (const s of [...this.spis, ...this.uarts]) for (const p of s.def.pins) if (p.pin === pin && p.af === af && p.name in s.level && this.reg[s.def.at >> 2] & (p.name === 'tx' ? 1 : 0x40)) level = !!s.level[p.name];
    }
    if (level === false) return 'out-low';
    if (level && !(g[b + 1] & (1 << n))) return 'out-high';
    const pull = (g[b + 3] >>> (2 * n)) & 3;
    return pull === 1 ? 'input-pullup' : pull === 2 ? 'input-pulldown' : 'input';
  }

  private pinChanged(port: number, n: number, time = this.now) {
    const k = (port << 4) | n, d = this.driveOf(port, n);
    if (d === this.drives[k]) return;
    this.drives[k] = d;
    const t = this.now;
    this.now = time;
    this.onPin(k, d);
    this.now = t;
  }
  private portChanged(port: number) {
    for (let n = 0; n < 16; n++) this.pinChanged(port, n);
    this.sampleInputs(port);
  }

  driveState = (pin: number): Drive => this.drives[pin];
  /** Level on a pin from outside, valid for the next `run`; pins without one read as their pull resistor says. */
  setInput(pin: number, high: boolean) {
    const p = pin >> 4, bit = 1 << (pin & 15);
    this.wired[p] |= bit;
    if (high) this.outside[p] |= bit;
    else this.outside[p] &= ~bit;
  }

  /** Level on a line of an I²C bus: read by the program at once. */
  private setLine(pin: number, high: boolean) {
    this.i2cLines.add(pin);
    this.setInput(pin, high);
    this.sampleInputs(pin >> 4);
  }

  /** What modules on the pins scheduled (see pinlines.ts). */
  private later: { due: number; then: () => void }[] = [];
  readonly peers = new PeerPins({
    hz: 1e9, now: () => this.now, after: (n, then) => (this.later.push({ due: this.now + n, then }), this.schedule()),
    level: (id, high) => this.setLine(pinOf(id), high), driven: (id) => levelOf(this.drives[pinOf(id)]), up: (id) => this.drives[pinOf(id)] === 'input-pullup',
  });
  /** Modules on the pins, on I²C or in time. */
  setModules(buses: I2cBus[], peers: Peers) {
    this.i2cLines.clear();
    this.peers.connect(peers);
    this.i2cPins.connect(buses, (id) => this.drives[pinOf(id)] === 'out-low', (id, high) => this.setLine(pinOf(id), high));
  }

  private sampleInputs(port: number) {
    let v = 0;
    const analog = this.gpio[(port * 0x400) >> 2];
    for (let n = 0; n < 16; n++) {
      if (((analog >>> (2 * n)) & 3) === 3) continue;
      const d = this.drives[(port << 4) | n];
      if (d === 'out-high' || (d !== 'out-low' && (this.wired[port] & (1 << n) ? this.outside[port] & (1 << n) : d === 'input-pullup' || (d === 'input' && this.boardPullups[port] & (1 << n))))) v |= 1 << n;
    }
    const changed = v ^ this.idr[port];
    if (!changed) return;
    this.idr[port] = v;
    for (const u of this.uarts) for (const p of u.def.pins) if (p.name === 'rx' && p.pin >> 4 === port && changed & (1 << (p.pin & 15)) && this.given(p.pin, p.af)) u.in!.edge(p.pin, !!(v & (1 << (p.pin & 15))));
    const r = this.reg;
    let hit = false;
    for (let n = 0; n < 16; n++) {
      if (!(changed & (1 << n)) || ((r[(EXTI + 0x60 + (n & ~3)) >> 2] >>> (8 * (n & 3))) & 0xff) !== port) continue;
      const up = !!(v & (1 << n));
      if (r[(EXTI + (up ? 0 : 4)) >> 2] & (1 << n)) (r[(EXTI + (up ? 0x0c : 0x10)) >> 2] |= 1 << n), (hit = true);
    }
    if (hit) this.levels();
  }

  // ---- Timers (counting up; PWM and compare outputs) ----

  private writeTimer(t: Timer, at: number, v: number) {
    const r = this.reg, i = (t.def.at + at) >> 2;
    const cr1 = t.def.at >> 2;
    if (!t.def.wide && (at === 0x24 || at === 0x2c || (at >= 0x34 && at <= 0x40))) v &= 0xffff;
    if (at === 0x10) r[i] &= v;
    else if (at === 0x14) {
      if (v & 1) {
        t.t0 = this.now;
        this.reload(t);
        r[cr1 + 4] |= 1;
      }
    } else {
      r[i] = v;
      if (at === 0x00) {
        if (v & 1 && !t.on) {
          // The counter goes on from its value.
          this.reload(t);
          t.t0 = this.now - r[cr1 + 9] * t.tick;
          t.last = r[cr1 + 9];
        } else if (!(v & 1) && t.on) r[cr1 + 9] = Math.min(t.top, Math.floor((this.now - t.t0) / t.tick));
        t.on = !!(v & 1);
      }
      if (at === 0x24) (t.t0 = this.now - v * t.tick), (t.last = v);
      if (at === 0x2c && !(r[cr1] & 0x80)) t.top = v;
      if (at >= 0x34 && at <= 0x40) {
        const ch = (at - 0x34) >> 2;
        // Without preload a compare value counts at once.
        if (!(r[cr1 + 6 + (ch >> 1)] & (ch & 1 ? 0x800 : 0x8))) t.cc[ch] = v;
      }
    }
    if (t.on) t.last = Math.floor((this.now - t.t0) / t.tick);
    this.timerDue(t);
    this.schedule();
    this.timerPins(t);
    this.levels();
  }
  /** Takes over the prescaler, period and compare registers (start of a period). */
  private reload(t: Timer) {
    const r = t.def.at >> 2;
    t.tick = this.cycle * ((this.reg[r + 10] & 0xffff) + 1);
    t.top = this.reg[r + 11];
    for (let k = 0; k < 4; k++) t.cc[k] = this.reg[r + 13 + k];
    t.last = -1;
  }
  /** Time of the timer's next event: a compare match or the end of the period. */
  private timerDue(t: Timer) {
    t.due = Infinity;
    if (!t.on || !t.top) return;
    let next = t.top + 1;
    for (let k = 0; k < 4; k++) if (t.cc[k] > t.last && t.cc[k] < next) next = t.cc[k];
    t.due = t.t0 + next * t.tick;
  }
  private timerEvent(t: Timer) {
    const time = t.due, r = t.def.at >> 2;
    const count = Math.round((time - t.t0) / t.tick);
    if (count > t.top) {
      t.t0 = time;
      this.reload(t);
      if (!(this.reg[r] & 2)) this.reg[r + 4] |= 1;
      if (this.reg[r] & 8) (t.on = false), (this.reg[r] &= ~1), (this.reg[r + 9] = 0); // one pulse
      t.last = 0;
    } else t.last = count;
    for (let k = 0; k < 4; k++) if (t.cc[k] === t.last) this.reg[r + 4] |= 2 << k;
    this.timerDue(t);
    this.timerPins(t, time);
  }
  private timerPins(t: Timer, time?: number) {
    for (const { pin } of t.pins) if (((this.gpio[((pin >> 4) * 0x400) >> 2] >>> (2 * (pin & 15))) & 3) === 2) this.pinChanged(pin >> 4, pin & 15, time);
  }
  /** Level of a timer output, null when it is off. */
  private timerLevel(t: Timer, ch: number, neg: boolean): boolean | null {
    const r = t.def.at >> 2, ccer = this.reg[r + 8] >>> (4 * ch);
    if (!(ccer & (neg ? 4 : 1)) || (t.def.moe && !(this.reg[r + 17] & 0x8000))) return null;
    const mode = (this.reg[r + 6 + (ch >> 1)] >>> (ch & 1 ? 12 : 4)) & 7;
    const below = Math.max(0, t.last) < t.cc[ch];
    const on = mode === 6 ? below : mode === 7 ? !below : mode === 5 || (mode === 1 && !below);
    // The complementary output is the inverse when both are on; alone it follows the channel. Bit 1/3: polarity.
    return (neg && ccer & 1 ? !on : on) !== !!(ccer & (neg ? 8 : 2));
  }

  // ---- Serial port (USART2, wired to the ST-LINK) ----

  /** Time of one byte (10 bits) at the baud rate set. */
  private byteTime() {
    return 10 * (this.reg[(USART2 + 0x0c) >> 2] || 556) * this.cycle;
  }
  /** Bytes sent to the board; each waits until the firmware has read the one before. */
  send(bytes: ArrayLike<number>) {
    for (let k = 0; k < bytes.length; k++) this.rx.push(bytes[k] & 0xff);
    this.receive();
  }
  private receive() {
    if (this.rx.length && this.rxDue === Infinity && (this.reg[USART2 >> 2] & 5) === 5) (this.rxDue = this.now + this.byteTime()), this.schedule();
  }

  // ---- Real-time clock ----

  private setClock() {
    const [tr, dr] = [this.reg[RTC >> 2], this.reg[(RTC + 4) >> 2]];
    const bcd = (v: number, tens: number) => ((v >> 4) & tens) * 10 + (v & 15);
    this.rtcSet = { at: this.now, date: Date.UTC(2000 + bcd(dr >> 16, 15), bcd(dr >> 8, 1) - 1, bcd(dr, 3), bcd(tr >> 16, 3), bcd(tr >> 8, 7), bcd(tr, 7)) };
  }
  private readClock() {
    if (this.reg[(RTC + 0x0c) >> 2] & 0x80) return;
    const ms = (this.now - this.rtcSet.at) / 1e6;
    const d = new Date(this.rtcSet.date + ms);
    const bcd = (v: number) => (Math.floor(v / 10) << 4) | v % 10;
    this.reg[RTC >> 2] = (bcd(d.getUTCHours()) << 16) | (bcd(d.getUTCMinutes()) << 8) | bcd(d.getUTCSeconds());
    this.reg[(RTC + 4) >> 2] = (bcd(d.getUTCFullYear() - 2000) << 16) | ((d.getUTCDay() || 7) << 13) | (bcd(d.getUTCMonth() + 1) << 8) | bcd(d.getUTCDate());
    const pre = this.reg[(RTC + 0x10) >> 2] & 0x7fff;
    this.reg[(RTC + 8) >> 2] = Math.floor((1 - (ms % 1000) / 1000) * pre);
  }

  // ---- Events ----

  private schedule() {
    const { st } = this;
    let due = Math.min(this.rxDue, this.txDue);
    if (st.csr & 1 && st.load) due = Math.min(due, st.t0 + (st.load + 1) * this.cycle);
    for (const t of [...this.timers, ...this.i2cs, ...this.later]) if (t.due < due) due = t.due;
    this.due = due;
  }
  /** Everything that is due by now. */
  private events() {
    const { st } = this, r = this.reg;
    let flags = false;
    if (st.csr & 1 && st.load) {
      const period = (st.load + 1) * this.cycle;
      if (this.now >= st.t0 + period) {
        st.t0 += Math.floor((this.now - st.t0) / period) * period;
        st.flag = true;
        if (st.csr & 2) (this.core.pendingSystick = true), (this.core.interruptsUpdated = true);
      }
    }
    if (this.now >= this.txDue) {
      r[(USART2 + 0x1c) >> 2] |= 0xc0;
      this.txDue = Infinity;
      flags = true;
    }
    if (this.now >= this.rxDue) {
      if (r[(USART2 + 0x1c) >> 2] & 0x20) this.rxDue = this.now + 1000;
      else {
        r[(USART2 + 0x24) >> 2] = this.rx.shift()!;
        r[(USART2 + 0x1c) >> 2] |= 0x20;
        this.rxDue = Infinity;
        this.receive();
        flags = true;
      }
    }
    for (const t of this.timers) while (t.due <= this.now) this.timerEvent(t), (flags = true);
    // Each at its own time, also the ones they schedule.
    for (const now = this.now; ; ) {
      const l = this.later.reduce<{ due: number; then: () => void } | null>((a, b) => (b.due <= now && (!a || b.due < a.due) ? b : a), null);
      if (!l) break;
      this.later.splice(this.later.indexOf(l), 1);
      this.now = l.due;
      l.then();
      this.now = now;
    }
    for (const c of this.i2cs)
      if (c.due <= this.now) {
        c.due = Infinity;
        c.then();
        flags = true;
      }
    this.schedule();
    if (flags) this.levels();
  }
}

/** ST's system memory: unique id, flash size, and the factory calibration of the temperature sensor and reference. */
function systemMemory(a: number): number {
  switch (a >>> 0) {
    case 0x1fff7590: return 0x00240031;
    case 0x1fff7594: return 0x5253500c;
    case 0x1fff7598: return 0x20373358;
    case 0x1fff75e0: return 0xffff0000 | (FLASH_SIZE >> 10);
    case 0x1fff75a8: return (1654 << 16) | 1037;
    case 0x1fff75c8: return (1379 << 16) | 0xffff;
  }
  return 0xffffffff;
}

const CTRL = { a: 1, c: 3, d: 4 };

/** The board as the engine runs it (its MicrocontrollerCore contract): `ids` are its I/O pins ("pa0" …) and "nrst".
 *  MicroPython gets the program over the serial port, in its raw REPL, as Thonny and mpremote send it. */
export class Stm32Board {
  readonly ioPins: readonly string[];
  readonly analogPins: readonly string[];
  private chip!: Stm32G0;
  private pins: Map<string, number>;
  private names: Map<number, string>;
  private events: { pin: string; level: 0 | 1 | null; cycle: number }[] = [];
  private observer: ((events: { pin: string; level: 0 | 1 | null; cycle: number }[]) => void) | null = null;
  private program: string | null = null;
  /** Where sending the program is: waiting for the prompt, for the raw REPL, sent. */
  private phase = 0;
  private heard = '';
  private reader = new ReplReader();
  private out: number[] = [];
  private end = 0;
  private held = false;

  constructor(private flash: Uint8Array, ids: readonly string[]) {
    this.ioPins = ids;
    this.pins = new Map(ids.filter((id) => id !== 'nrst').map((id) => [id, pinOf(id)]));
    this.names = new Map([...this.pins].map(([id, n]) => [n, id]));
    this.analogPins = ids.filter((id) => id in ADC_PINS);
    this.boot();
  }

  private buses?: I2cBus[];
  private peers?: Peers;
  setI2cBuses(buses: I2cBus[]) {
    this.buses = buses;
    this.chip.setModules(buses, this.peers ?? new Map());
  }
  setPeers(peers: Peers) {
    this.peers = peers;
    this.chip.setModules(this.buses ?? [], peers);
  }

  private boot() {
    const now = this.chip?.now ?? 0;
    this.chip = new Stm32G0(this.flash);
    this.chip.now = now;
    this.chip.boardPullups[2] = 1 << 13; // the user button B1 (pressed: low)
    // Room temperature, the internal reference (1.212 V) and VBAT / 3 at 3.3 V.
    this.chip.analog.set([928, 1504, 1365], 12);
    this.chip.onSerial = (b) => this.hear(String.fromCharCode(b));
    this.chip.onPin = (n, d) => {
      const pin = this.names.get(n);
      if (!pin) return;
      this.chip.i2cPins.drive(pin, d === 'out-low');
      this.chip.peers.drive(pin);
      const e = { pin, level: d === 'out-high' ? (1 as const) : d === 'out-low' ? (0 as const) : null, cycle: this.chip.now / EVENT_NANOS };
      this.events.push(e);
      this.observer?.([e]);
    };
    this.chip.onReset = () => this.restart();
    this.chip.setModules(this.buses ?? [], this.peers ?? new Map());
    this.restart();
  }
  private restart() {
    this.phase = 0;
    this.heard = '';
    this.reader = new ReplReader();
  }

  /** What the board writes: the prompts that the program is sent at, then the program's own output. */
  private hear(ch: string) {
    for (const c of this.reader.push(ch)) this.out.push(c.charCodeAt(0));
    if (this.phase === 2 || this.program === null) return;
    this.heard = (this.heard + ch).slice(-64);
    if (this.phase === 0 && this.heard.endsWith('>>> ')) {
      this.phase = 1;
      this.chip.send([CTRL.c, CTRL.a]);
    } else if (this.phase === 1 && this.heard.endsWith('raw REPL; CTRL-B to exit\r\n>')) {
      this.phase = 2;
      this.chip.send([...new TextEncoder().encode(this.program), CTRL.d]);
    }
  }

  runScript(source: string) {
    this.program = source;
    this.reset();
  }
  reset() {
    this.boot();
  }

  peek(at: number, n: number) { return Uint8Array.from({ length: n }, (_, k) => this.chip.readUint8(at + k)); }
  poke(at: number, bytes: number[]) { bytes.forEach((b, k) => this.chip.writeUint8(at + k, b)); }
  step(seconds: number) {
    this.events = [];
    this.end += seconds * 1e9;
    if (this.held) this.chip.now = this.end;
    else this.chip.run(this.end);
  }
  pinDriveState(id: string): Drive {
    if (id === 'nrst') return 'input-pullup';
    const n = this.pins.get(id);
    return n === undefined || this.held ? 'input' : this.chip.driveState(n);
  }
  setInputBit(id: string, level: 0 | 1) {
    if (id === 'nrst') {
      // Low holds the chip in reset; it starts anew once the pin is let go.
      if (this.held && level) this.boot();
      this.held = !level;
      return;
    }
    const n = this.pins.get(id);
    if (n !== undefined && !this.chip.i2cPins.has(id) && !this.chip.peers.talks(id)) this.chip.setInput(n, level === 1);
  }
  setAnalogVolts(id: string, volts: number, vcc = 3.3) {
    if (id in ADC_PINS) this.chip.analog[ADC_PINS[id]] = Math.round(4095 * (vcc > 0 ? Math.max(0, Math.min(1, volts / vcc)) : 0));
  }
  getStepPinEvents() {
    return this.events;
  }
  clearStepPinEvents() {
    this.events = [];
  }
  setStepWriteObserver(observer: Stm32Board['observer']) {
    this.observer = observer;
  }
  drainSerialOutput() {
    const out = this.out;
    this.out = [];
    return out;
  }
  writeSerialInput(bytes: ArrayLike<number>) {
    this.chip.send(bytes);
  }
}
