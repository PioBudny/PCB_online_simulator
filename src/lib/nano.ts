// The Arduino Nano: what the engine's emulator lacks. Its SPI and serial port (USART) work on whole bytes inside the
// chip; here they reach the pins (see serialpins.ts). And modules that talk to a pin in time (see pinlines.ts).
import { levelOf, type Peers, type PinLine } from './pinlines';
import { spiFrame, uartFrame, UartIn, type Lines, type UartSetup } from './serialpins';

type Hook = (value: number, old: number, address: number, mask: number) => boolean | void;
type Cpu = { cycles: number; data: Uint8Array; writeHooks: Hook[]; addClockEvent(f: () => void, cycles: number): unknown };
type Port = { pinValue: number; pinState(bit: number): number; setPin(bit: number, value: boolean): void };
/** What of the engine's class is used here (its declarations hide it). */
type Nano = {
  cpu: Cpu; portB: Port; portD: Port;
  spi: { onByte(value: number): void; completeTransfer(value: number): void; clockDivider: number; dataOrder: string };
  usart: { onByteTransmit: ((v: number) => void) | null; cyclesPerChar: number; bitsPerChar: number; stopBits: number; parityEnabled: boolean; parityOdd: boolean };
  usart328: { arrive(value: number): void };
  _attachCommsPeripherals(): void;
  _capturePort(letter: string, port: Port): void;
  _lineFor(pin: string, target: object): PinLine;
  _circuitLevel: Map<string, 0 | 1>;
  setPinTargets(targets: Map<string, object> | null): void;
  setInputBit(pin: string, level: 0 | 1): void;
  pinDriveState(pin: string): string;
  serialPins?: boolean;
};

export function nanoPeers(b: object, peers: Peers) {
  const board = b as Nano;
  const targets = new Map<string, object>();
  const talks = (pin: string) => !!peers.get(pin)?.some((p) => p.talks);
  const lines = new Map<string, PinLine[]>();
  for (const [pin, list] of peers) {
    /** The modules that pull the pin low now. */
    const lows = new Set<number>();
    const target = {
      boardDrive: (level: 0 | 1 | null) => list.forEach((p, k) => p.drive(level, lines.get(pin)![k])),
      boardReset: () => (lows.clear(), list.forEach((p, k) => p.attach(lines.get(pin)![k]))),
    };
    targets.set(pin, target);
    const line = board._lineFor(pin, target);
    lines.set(pin, list.map((_, k) => ({
      ...line,
      pull: (low) => {
        if (low) lows.add(k);
        else lows.delete(k);
        // (From the moment a module talks, the level that the circuit had there no longer counts.)
        if (talks(pin)) board._circuitLevel.set(pin, 1);
        line.pull(lows.size > 0);
      },
    })));
  }
  // A module's own level counts on its pin, not the circuit's.
  const own = Object.getPrototypeOf(board).setInputBit as Nano['setInputBit'];
  board.setInputBit = (pin, level) => own.call(board, pin, talks(pin) ? 1 : level);
  board.setPinTargets(targets.size ? targets : null); // (calls boardReset of each)
  // Pull-ups that the program switches on, for the modules that ask.
  const asking = [...peers].filter(([, list]) => list.some((p) => p.raised)), up = new Set<string>();
  const capture = Object.getPrototypeOf(board)._capturePort as Nano['_capturePort'];
  board._capturePort = (letter, port) => {
    capture.call(board, letter, port);
    for (const [pin, list] of asking) {
      if (board.pinDriveState(pin) !== 'input-pullup') up.delete(pin);
      else if (!up.has(pin)) up.add(pin), list.forEach((p, k) => p.raised?.(lines.get(pin)![k]));
    }
  };
  for (const [pin, list] of peers) {
    const d = levelOf(board.pinDriveState(pin));
    if (d !== null) list.forEach((p, k) => p.drive(d, lines.get(pin)![k]));
  }
}

const SPCR = 0x4c, UCSRB = 0xc1;
/** Port B: SCK (D13), MISO (D12), MOSI (D11); port D: RX (D0), TX (D1). */
const PINS = { sck: 5, miso: 4, mosi: 3, rx: 0, tx: 1 };
export function nanoSerial(b: object) {
  const board = b as Nano;
  if (board.serialPins) return;
  board.serialPins = true;
  const attach = () => {
    const { cpu, portB, portD, spi, usart, usart328 } = board;
    const level = { sck: 0, mosi: 0, tx: 1 };
    const spiOn = () => !!(cpu.data[SPCR] & 0x40) && !!(cpu.data[SPCR] & 0x10), txOn = () => !!(cpu.data[UCSRB] & 8);
    const [stateB, stateD, setD] = [portB.pinState, portD.pinState, portD.setPin];
    // (0 and 1 are the emulator's "low" and "high" of an output, 2 and 3 inputs.)
    portB.pinState = (bit) => {
      const s = stateB.call(portB, bit);
      return spiOn() && s < 2 && (bit === PINS.sck || bit === PINS.mosi) ? (bit === PINS.sck ? level.sck : level.mosi) : s;
    };
    portD.pinState = (bit) => (bit === PINS.tx && txOn() ? level.tx : stateD.call(portD, bit));
    // A controller that is switched on takes its pins at once.
    const taking = (reg: number, letter: string, port: Port) => {
      const hook = cpu.writeHooks[reg];
      cpu.writeHooks[reg] = (value, old, address, mask) => {
        if (!hook(value, old, address, mask)) cpu.data[reg] = value;
        if (reg === SPCR) level.sck = value & 8 ? 1 : 0;
        board._capturePort(letter, port);
        return true;
      };
    };
    taking(SPCR, 'B', portB);
    taking(UCSRB, 'D', portD);
    const lines: Lines<keyof typeof PINS> = {
      now: () => cpu.cycles, after: (n, f) => cpu.addClockEvent(f, Math.round(n)),
      out: (pin, v) => {
        level[pin as keyof typeof level] = v;
        if (pin === 'tx') board._capturePort('D', portD);
        else board._capturePort('B', portB);
      },
      read: (pin) => !!((pin === 'rx' ? portD : portB).pinValue & (1 << PINS[pin])),
    };
    spi.onByte = (value) => {
      const c = cpu.data[SPCR];
      spiFrame(lines, { sck: 'sck', mosi: 'mosi', miso: 'miso' }, { bits: 8, half: spi.clockDivider / 2, cpol: !!(c & 8), cpha: !!(c & 4), lsb: spi.dataOrder === 'lsbFirst' }, value, (got) => spi.completeTransfer(got));
    };
    const setup = (): UartSetup => {
      const parity = usart.parityEnabled ? (usart.parityOdd ? 1 : 0) : undefined;
      const { bitsPerChar: bits, stopBits: stop } = usart;
      return { bits, stop, parity, bit: usart.cyclesPerChar / (1 + bits + stop + +usart.parityEnabled) };
    };
    const send = usart.onByteTransmit;
    usart.onByteTransmit = (v) => (send?.(v), uartFrame(lines, 'tx', setup(), v, () => {}));
    const rx = new UartIn(lines, () => (cpu.data[UCSRB] & 0x10 ? setup() : null), (v) => usart328.arrive(v));
    portD.setPin = (bit, value) => {
      const was = lines.read('rx');
      setD.call(portD, bit, value);
      if (bit === PINS.rx && value !== was) rx.edge('rx', value);
    };
  };
  const make = board._attachCommsPeripherals;
  board._attachCommsPeripherals = () => (make.call(board), attach());
  attach();
}
