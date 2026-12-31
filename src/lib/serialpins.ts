// The boards' serial controllers (SPI, UART) on their pins: the emulators hand over whole bytes, here they go out bit
// by bit at the speed the program set, and come in from what the pins read at that moment. So a shift register, a wire
// from one pin to another, another board and the oscilloscope all get the real signals. Each board gives a `Lines`.

/** The board's clock (in ticks of its own) and pins. */
export type Lines<Pin> = { now(): number; after(ticks: number, then: () => void): void; out(pin: Pin, level: 0 | 1): void; read(pin: Pin): boolean };

/** `half`: ticks of half a clock period. `cpol`: the clock rests high; `cpha`: bits are read at its second edge. */
export type SpiSetup = { bits: number; half: number; cpol: boolean; cpha: boolean; lsb?: boolean };
/** Sends one frame as the master and gives `done` what came in. Pins the program did not connect are undefined. */
export function spiFrame<Pin>(l: Lines<Pin>, pins: { sck?: Pin; mosi?: Pin; miso?: Pin }, s: SpiSetup, value: number, done: (got: number) => void) {
  const { sck, mosi, miso } = pins, rest = +s.cpol as 0 | 1, active = +!s.cpol as 0 | 1;
  const t0 = l.now();
  let got = 0;
  const place = (k: number) => (s.lsb ? k : s.bits - 1 - k);
  const put = (k: number) => mosi !== undefined && l.out(mosi, ((value >> place(k)) & 1) as 0 | 1);
  // (Read before the clock moves: a shift register changes its output at that very edge.)
  const take = (k: number) => miso !== undefined && l.read(miso) && (got |= 1 << place(k));
  const clock = (level: 0 | 1) => sck !== undefined && l.out(sck, level);
  const edge = (n: number) => {
    const k = n >> 1;
    if (n === 2 * s.bits) {
      if (!s.cpha) clock(rest);
      return done(got);
    }
    if (n & 1) take(k), clock(s.cpha ? rest : active);
    else {
      if (s.cpha) clock(active);
      else if (n) clock(rest);
      put(k);
    }
    l.after(t0 + (n + 1) * s.half - l.now(), () => edge(n + 1));
  };
  clock(rest);
  edge(0);
}

/** `bit`: ticks of a bit; `parity`: none, odd (1) or even (0). */
export type UartSetup = { bit: number; bits: number; parity?: 0 | 1; stop: number };
const parityOf = (v: number, odd: number) => { let p = odd; for (; v; v &= v - 1) p ^= 1; return p as 0 | 1; };
/** Sends one character. */
export function uartFrame<Pin>(l: Lines<Pin>, pin: Pin | undefined, s: UartSetup, value: number, done: () => void) {
  const v = value & ((1 << s.bits) - 1);
  const levels = [0, ...Array.from({ length: s.bits }, (_, k) => (v >> k) & 1), ...(s.parity === undefined ? [] : [parityOf(v, s.parity)]), 1] as (0 | 1)[];
  const t0 = l.now();
  const go = (k: number) => {
    if (k === levels.length) return done();
    if (pin !== undefined) l.out(pin, levels[k]);
    l.after(t0 + (k + 1 < levels.length ? k + 1 : k + s.stop) * s.bit - l.now(), () => go(k + 1));
  };
  go(0);
}
/** The receiver of a UART: tell it every change of its pin. */
export class UartIn<Pin> {
  private busy = false;
  /** `setup` is null while the receiver is off. */
  constructor(private l: Lines<Pin>, private setup: () => UartSetup | null, private got: (value: number) => void) {}
  edge(pin: Pin, high: boolean) {
    const s = high || this.busy ? null : this.setup();
    if (!s) return;
    this.busy = true;
    const { l } = this, t0 = l.now(), all = 1 + s.bits + (s.parity === undefined ? 0 : 1);
    let v = 0;
    const sample = (k: number) => {
      const level = l.read(pin);
      if (k === 0 && level) return void (this.busy = false); // (a short spike)
      if (k === all) {
        this.busy = false;
        // Without a stop bit it is no character: a wrong speed, or the line held low.
        return void (level && this.got(v));
      }
      if (k > 0 && k <= s.bits && level) v |= 1 << (k - 1);
      l.after(t0 + (k + 1.5) * s.bit - l.now(), () => sample(k + 1));
    };
    l.after(s.bit / 2, () => sample(0));
  }
}

const FUNC = { spi: 1, uart: 2, uartAux: 11 };
/** What pin `n` is to its controller, e.g. "0sck" or "1tx", when function `f` is chosen for it. */
const signalOf = (f: number, n: number): string => {
  if (f === FUNC.spi) return ((n >> 3) & 1) + ['miso', 'cs', 'sck', 'mosi'][n & 3];
  const at = f === FUNC.uart ? n & 3 : f === FUNC.uartAux ? (n & 3) - 2 : -1;
  return at === 0 || at === 1 ? (((n + 4) >> 3) & 1) + (at ? 'rx' : 'tx') : '';
};
/** The same worked out once (a display gets a million edges a second), and the pins that can have each signal. */
const SIGNALS = Array.from({ length: 32 }, (_, f) => Array.from({ length: 48 }, (_, n) => signalOf(f, n)));
const PLACES = new Map<string, number[]>();
for (const f of Object.values(FUNC)) for (let n = 0; n < 30; n++) {
  const at = SIGNALS[f][n];
  if (at) PLACES.set(at, [...new Set([...(PLACES.get(at) ?? []), n])]);
}
/** SPI and UART of the Pico's and the Pico 2's chip: both have two of each, on the same pins. */
export class RpSerial {
  /** What the controllers put on their signals (CS is not used: high). */
  private levels = new Map<string, 0 | 1>([0, 1].flatMap((id): [string, 0 | 1][] => [[id + 'sck', 0], [id + 'mosi', 0], [id + 'cs', 1], [id + 'tx', 1]]));
  private l: Lines<string>;
  private rx: UartIn<number>[];
  /** `func`: the peripheral a pin is given to; `setup` and `got`: of the UART receivers. */
  constructor(private h: Lines<number> & { func(pin: number): number }, setup: (id: number) => UartSetup | null, got: (id: number, value: number) => void) {
    // The signals of a controller by name, on whichever pins the program gave it.
    this.l = {
      now: h.now, after: h.after,
      out: (signal, level) => {
        const was = this.levels.get(signal);
        this.levels.set(signal, level);
        if (was !== level) for (const n of PLACES.get(signal)!) if (this.signal(n) === signal) h.out(n, level);
      },
      read: (signal) => { for (const n of PLACES.get(signal)!) if (this.signal(n) === signal) return h.read(n); return false; },
    };
    this.rx = [0, 1].map((id) => new UartIn(h, () => setup(id), (v) => got(id, v)));
  }
  private signal = (n: number): string => SIGNALS[this.h.func(n)]?.[n] ?? '';
  /** The level a controller puts on a pin, null when none does. */
  level(n: number): 0 | 1 | null {
    const s = this.signal(n);
    return s ? (this.levels.get(s) ?? null) : null;
  }
  /** Sends a frame of an SPI controller, set up as its register SSPCR0 says. */
  sendSpi(id: number, cr0: number, half: number, value: number, done: (got: number) => void) {
    const s = { bits: (cr0 & 15) + 1, half, cpol: !!(cr0 & 0x40), cpha: !!(cr0 & 0x80) };
    spiFrame(this.l, { sck: id + 'sck', mosi: id + 'mosi', miso: id + 'miso' }, s, value, done);
  }
  sendUart(id: number, s: UartSetup, value: number, done: () => void) {
    uartFrame(this.l, id + 'tx', s, value, done);
  }
  /** The level a pin reads changed. */
  edge(n: number, high: boolean) {
    const s = this.signal(n);
    if (s.endsWith('rx')) this.rx[+s[0]].edge(n, high);
  }
}
/** A UART's speed and format from its registers UARTLCR_H and the two of the divider, in periods of its clock. */
export function pl011(lcr: number, whole: number, part: number, tick: number): UartSetup {
  return { bit: (whole + part / 64) * 16 * tick, bits: 5 + ((lcr >> 5) & 3), stop: lcr & 8 ? 2 : 1, parity: lcr & 2 ? (lcr & 4 ? 0 : 1) : undefined };
}
