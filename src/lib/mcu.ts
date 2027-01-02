// Microcontroller boards: the emulators behind them and their serial ports.
//
// The Brownout engine runs the boards' firmware itself (`arduino_nano`: ATmega328P in avr8js, `raspberry_pi_pico`:
// RP2040 in rp2040js running MicroPython). Both emulators are optional peers of the engine that it never imports, so
// they are loaded here, only once a circuit has a board: avr8js is small, the RP2040 needs its module and the
// MicroPython firmware image (public/firmware). Until they are ready a board stays inert; `ready()` resolves once
// they are, and the simulation is then loaded again so the boards boot.
//
// The STM32 board (`nucleo_g0b1re`, stm32.ts) and the Pico 2 (`raspberry_pi_pico2`, rp2350.ts) are ours: the engine
// does not know them. To the engine they are more 3.3 V boards of the Pico's kind, whose pins are the ones the board
// itself lists (the same goes for the FPGA board, `tinyfpga_bx`, fpga.ts); `McuBoard` picks the emulator by the mark at the start of the program (see `engineElement`).
import { setAvr8Module, setMcuFirmware, setRp2040Module } from 'brownout/mcu';
import type { I2cBus } from './i2c';
import type { Peers } from './pinlines';
import { withLibraries } from './micropython';
import type { PicoBoard } from './rp2040';
import type { FpgaBoard } from './fpga';
import type { Rp2350Board } from './rp2350';
import type { Stm32Board } from './stm32';

/** Engine element kinds of the boards and how each is programmed. */
export const MCU_KINDS = { arduino_nano: 'arduino', raspberry_pi_pico: 'micropython', raspberry_pi_pico2: 'micropython', nucleo_g0b1re: 'micropython', tinyfpga_bx: 'hdl' } as const;
export type McuKind = keyof typeof MCU_KINDS;
export const isMcuKind = (kind: string): kind is McuKind => kind in MCU_KINDS;

/** MicroPython for the Raspberry Pi Pico (RP2040), v1.29.0 from micropython.org (MIT licence). */
export const PICO_FIRMWARE = 'firmware/micropython-rpi-pico-v1.29.0.uf2';

/** MicroPython for the Raspberry Pi Pico 2 (RP2350), v1.29.0 from micropython.org (MIT licence), and the emulator of
 *  its chip (rp2350sim, Apache-2.0, built by tools/pico2). */
export const PICO2_FIRMWARE = 'firmware/micropython-rpi-pico2-v1.29.0.uf2';
export const PICO2_CHIP = 'firmware/rp2350.wasm';

/** MicroPython for the NUCLEO-G0B1RE (STM32G0B1RE), v1.29.0 from micropython.org (MIT licence). */
export const NUCLEO_FIRMWARE = 'firmware/micropython-nucleo-g0b1re-v1.29.0.hex';
/** I/O pins of the NUCLEO-G0B1RE that the engine drives and reads: all on its headers but the ones its
 *  crystals and debugger use (PC14, PC15, PF0, PF1, PA13, PA14), and the reset pin. */
export const NUCLEO_IO = [
  ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15].map((n) => `pa${n}`), ...Array.from({ length: 16 }, (_, n) => `pb${n}`),
  ...Array.from({ length: 14 }, (_, n) => `pc${n}`), ...[0, 1, 2, 3, 4, 5, 6, 8, 9].map((n) => `pd${n}`), 'nrst',
];

/** Marks at the start of the program that tell our boards from the engine's own Pico. */
const MARKS: Record<string, string> = { nucleo_g0b1re: '#!stm32\n', raspberry_pi_pico2: '#!rp2350\n', tinyfpga_bx: '#!fpga\n' };
/** Kind and parameters the engine gets for a board element. */
export function engineElement(kind: string, params: Record<string, unknown>): { kind: string; params: Record<string, unknown> } {
  if (!(kind in MARKS)) return { kind, params };
  return { kind: 'raspberry_pi_pico', params: { ...params, script: params.script === '' ? '' : MARKS[kind] + params.script } };
}

type OwnBoard = Stm32Board | Rp2350Board | FpgaBoard;
/** Emulators by the engine's Pico kind, set once loaded. */
const makers: Record<string, (() => PicoBoard | OwnBoard) | undefined> = {};
/** A MicroPython board for the engine: which one it is shows when it gets its program. Until then it does nothing. */
class McuBoard {
  private mcu?: PicoBoard | OwnBoard;
  runScript(source: string) {
    const own = Object.keys(MARKS).find((kind) => source.startsWith(MARKS[kind]));
    this.mcu = makers[own ?? 'raspberry_pi_pico']?.();
    const text = own ? source.slice(MARKS[own].length) : source;
    this.mcu?.runScript(own === 'tinyfpga_bx' ? text : withLibraries(text));
    this.setI2cBuses(this.buses);
    this.setPeers(this.peers);
  }
  private buses: I2cBus[] = [];
  private peers: Peers = new Map();
  setPeers(peers: Peers) {
    this.peers = peers;
    if (this.mcu && 'setPeers' in this.mcu) this.mcu.setPeers(peers);
  }
  /** Modules on the board's pins (simulate.ts); the FPGA board has none. */
  setI2cBuses(buses: I2cBus[]) {
    this.buses = buses;
    if (this.mcu && 'setI2cBuses' in this.mcu) this.mcu.setI2cBuses(buses);
  }
  get ioPins(): readonly string[] { return this.mcu?.ioPins ?? []; }
  get analogPins(): readonly string[] { return this.mcu?.analogPins ?? []; }
  /** The Pico's USB serial port (simulate.ts listens to it); our boards' serial ports go through the engine. */
  get cdc() { return (this.mcu as { cdc?: unknown } | undefined)?.cdc; }
  /** How brightly the FPGA board's LED is lit (0–1). */
  get glow() { return (this.mcu as { glow?: number } | undefined)?.glow; }
  get _serialOut() { return (this.mcu as { _serialOut?: string } | undefined)?._serialOut; }
  send(bytes: number[]) {
    if (!this.mcu) return;
    if ('send' in this.mcu) (this.mcu as unknown as { send(b: number[]): void }).send(bytes);
    else (this.mcu as OwnBoard).writeSerialInput(bytes);
  }
  /** Memory of the board's chip, for the debugger (debug/python.ts). */
  peek(at: number, n: number) { return this.mcu && 'peek' in this.mcu ? this.mcu.peek(at, n) : new Uint8Array(n); }
  poke(at: number, bytes: number[]) { if (this.mcu && 'poke' in this.mcu) this.mcu.poke(at, bytes); }
  step(seconds: number) { this.mcu?.step(seconds); }
  reset() { this.mcu?.reset(); }
  pinDriveState(pin: string) { return this.mcu?.pinDriveState(pin) ?? 'input'; }
  setInputBit(pin: string, level: 0 | 1) { this.mcu?.setInputBit(pin, level); }
  setAnalogVolts(pin: string, volts: number, vcc?: number) { this.mcu?.setAnalogVolts(pin, volts, vcc); }
  getStepPinEvents() { return this.mcu?.getStepPinEvents() ?? []; }
  clearStepPinEvents() { this.mcu?.clearStepPinEvents(); }
  setStepWriteObserver(o: Parameters<PicoBoard['setStepWriteObserver']>[0]) { this.mcu?.setStepWriteObserver(o as never); }
  drainSerialOutput() { return this.mcu && 'drainSerialOutput' in this.mcu ? Uint8Array.from((this.mcu as OwnBoard).drainSerialOutput()) : new Uint8Array(); }
}
/** Lets the engine build its Pico-kind boards (it asks for a firmware image too, which the makers have themselves). */
function register() {
  setMcuFirmware('raspberry_pi_pico', new Uint8Array(0));
  setRp2040Module(McuBoard as unknown as Parameters<typeof setRp2040Module>[0]);
}

const loading = new Map<McuKind, Promise<void>>();

/** Loads what boards of `kind` need to run; resolves at once when that is already done. `fetchFile` reads a file
 *  served with the page (a function so that tests can read it from disk). */
export function ready(kind: McuKind, fetchFile: (path: string) => Promise<Uint8Array> = pageFile): Promise<void> {
  let p = loading.get(kind);
  if (!p) {
    if (kind === 'arduino_nano') p = import('avr8js').then((m) => setAvr8Module(m));
    else if (kind === 'raspberry_pi_pico')
      p = Promise.all([import('./rp2040'), fetchFile(PICO_FIRMWARE)]).then(([m, uf2]) => {
        makers.raspberry_pi_pico = () => new m.PicoBoard(uf2);
        register();
      });
    else if (kind === 'raspberry_pi_pico2')
      p = Promise.all([import('./rp2350'), fetchFile(PICO2_FIRMWARE), fetchFile(PICO2_CHIP).then((b) => WebAssembly.compile(b as BufferSource))]).then(([m, uf2, chip]) => {
        const flash = m.flashBlocks(uf2);
        makers.raspberry_pi_pico2 = () => new m.Rp2350Board(chip, flash);
        register();
      });
    else if (kind === 'tinyfpga_bx')
      p = import('./fpga').then((m) => {
        makers.tinyfpga_bx = () => new m.FpgaBoard();
        register();
      });
    else
      p = Promise.all([import('./stm32'), fetchFile(NUCLEO_FIRMWARE)]).then(([m, hex]) => {
        const flash = m.flashOf(new TextDecoder().decode(hex));
        makers.nucleo_g0b1re = () => new m.Stm32Board(flash, NUCLEO_IO);
        register();
      });
    // A failed load (offline without the file) can be tried again later.
    p.catch(() => loading.delete(kind));
    loading.set(kind, p);
  }
  return p;
}

/** A file served with the page. */
export async function pageFile(path: string): Promise<Uint8Array> {
  const res = await fetch(new URL(path, document.baseURI));
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** What a MicroPython board writes to its USB serial port is the REPL: the firmware's banner, the raw-REPL prompts
 *  the engine uses to send the program, then the program's output (`print`) and its error, if any. `ReplReader`
 *  keeps only what the program prints and the error that stopped it. */
export class ReplReader {
  private buf = '';
  private started = false;
  private ended = false;
  /** Takes text the board sent; returns the part of it that is the program's own output. */
  push(text: string): string {
    if (!this.started) {
      this.buf += text;
      // Raw REPL: the program is accepted with "OK", then its output follows.
      const at = this.buf.indexOf('raw REPL; CTRL-B to exit\r\n>OK');
      if (at < 0) {
        if (this.buf.length > 4096) this.buf = this.buf.slice(-2048);
        return '';
      }
      this.started = true;
      text = this.buf.slice(at + 'raw REPL; CTRL-B to exit\r\n>OK'.length);
      this.buf = '';
    }
    // End of output (Ctrl-D), end of the error text (Ctrl-D) and the next prompt (">") are not shown (the prompt may
    // come in the next piece of text).
    if (this.ended && text) text = '\x04' + text;
    this.ended = text.endsWith('\x04');
    return text.replace(/\x04>?/g, '');
  }
}
