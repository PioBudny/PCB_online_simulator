// An FPGA board as the Brownout engine runs a board (see mcu.ts): its program is a design in VHDL or SystemVerilog,
// compiled by hdl/ to JavaScript and run on the board's own clock. Loaded only when a circuit has the board.
import { compile, type Lang } from './hdl';
import { TINYFPGA_BX, type BoardPin } from './hdl/pins';
import type { Design } from './hdl/codegen';
import type { Sig } from './hdl/ir';
import type { Drive } from './rp2350';

/** What the engine gets as the board's program (parts/fpga.ts makes it): source, language and constraint file. */
export type FpgaProgram = { src: string; lang: Lang; pcf: string };

type PinEvent = { pin: string; level: 0 | 1 | null; cycle: number };
type Observer = (events: PinEvent[]) => void;
/** The engine reads the times of pin changes in cycles of 8 ns (its Pico runs at 125 MHz). */
const EVENT_CYCLE = 8e-9;
/** Pin changes kept per step: a pin that carries a clock of many megahertz would make too many. */
const KEEP = 4096;
/** The on-board LED's brightness follows over this time (s). */
const GLOW = 0.02;

type Pad = { id: string; sig: Sig; bit: number; input: boolean; output: boolean; pull: boolean; now: 0 | 1 | null };

export class FpgaBoard {
  readonly ioPins: readonly string[];
  readonly analogPins: readonly string[] = [];
  /** Share of the time the on-board LED is lit (0–1), over the last moments. */
  glow = 0;
  private info = TINYFPGA_BX;
  private program: FpgaProgram | null = null;
  private design: Design | null = null;
  private pads: Pad[] = [];
  private outs: Pad[] = [];
  private byId = new Map<string, Pad>();
  private levels = new Map<string, 0 | 1>();
  /** Time in half periods of the clock: asked for, and run so far. */
  private end = 0;
  private now = 0;
  private events: PinEvent[] = [];
  private later: PinEvent[] = [];
  private shown = new Map<string, 0 | 1 | null>();
  private observer: Observer | null = null;
  private lit = { on: false, since: 0, time: 0 };
  private text = '';
  private moment = 0;

  constructor() {
    this.ioPins = this.info.pins.map((p: BoardPin) => p.id);
  }

  runScript(source: string) {
    try { this.program = JSON.parse(source) as FpgaProgram; } catch { this.program = null; }
    this.end = this.now = 0;
    this.configure();
  }
  /** Loads the design into the chip: every flip-flop at its starting value. */
  private configure() {
    this.design = null;
    this.pads = this.outs = [];
    this.byId.clear();
    this.shown.clear();
    this.events = [];
    this.later = [];
    this.glow = 0;
    this.lit = { on: false, since: this.now, time: 0 };
    if (!this.program) return;
    const r = compile(this.program.src, this.program.lang, this.program.pcf, this.info);
    if (!('design' in r)) {
      this.text += r.messages.map((m) => (m.line ? `Line ${m.line}: ` : '') + m.text).join('\n') + '\n';
      return;
    }
    this.design = r.design;
    this.pads = r.placed.flatMap(({ wire, pin, pull }) => {
      const at = this.info.pins.find((p) => p.name === pin);
      return at ? [{ id: at.id, sig: wire.port.s, bit: wire.bit, input: wire.port.dir !== 'out', output: wire.port.dir !== 'in', pull, now: null }] : [];
    });
    this.outs = this.pads.filter((p) => p.output);
    for (const p of this.pads) this.byId.set(p.id, p);
    this.guard(() => {
      for (const p of this.pads) if (p.input) this.design!.input(p.sig, p.bit, this.levels.get(p.id) ?? (p.pull ? 1 : 0));
      for (const p of this.outs) this.shown.set(p.id, (p.now = this.design!.output(p.sig, p.bit)));
    });
    this.lit.on = this.byId.get('led')?.now === 1;
    if (this.design) this.design.onChange = () => this.changed();
  }
  /** A design that never settles, or loops for ever, stops the chip: its pins are released. */
  private guard(f: () => void) {
    try { f(); } catch (e) {
      this.text += (e as Error).message + '\n';
      this.design = null;
      this.byId.clear();
      this.outs = [];
      this.lit.on = false;
    }
  }
  reset() {
    this.configure();
  }

  /** Where the changes go while the chip runs, and the half period at which this run of it started. */
  private into: PinEvent[] = [];
  private from = 0;
  private changed() {
    const at = this.from + this.design!.time;
    let fresh: PinEvent[] | null = null;
    for (const p of this.outs) {
      const v = this.design!.output(p.sig, p.bit);
      if (v === p.now) continue;
      p.now = v;
      if (p.id === 'led') {
        if (this.lit.on) this.lit.time += at - this.lit.since;
        this.lit.on = v === 1;
        this.lit.since = at;
      }
      if (this.into.length >= KEEP && !this.observer) continue;
      (fresh ??= []).push({ pin: p.id, level: v, cycle: at / (2 * this.info.hz) / EVENT_CYCLE });
    }
    if (!fresh) return;
    this.into.push(...fresh);
    this.observer?.(fresh);
  }
  /** Runs `n` half periods, its pin changes into `into`. */
  private run(n: number, into: PinEvent[]) {
    this.into = into;
    if (this.design && n > 0) {
      this.from = this.now - this.design.time;
      this.guard(() => this.design!.run(n));
    }
    this.now += n;
    if (into.length < KEEP) return;
    // Some changes were left out: the last ones bring the pins to where they are.
    const last = new Map(into.map((e) => [e.pin, e.level]));
    for (const p of this.outs) if (last.has(p.id) && last.get(p.id) !== p.now) into.push({ pin: p.id, level: p.now, cycle: this.now / (2 * this.info.hz) / EVENT_CYCLE });
  }

  // The engine looks at the pins once a step (up to 1 ms). A pin that changes faster than that (PWM, a multiplexed
  // display) would always be caught at the same places of its period, and seem to stand still or blink. So when one
  // does, the pins are shown as they are at a moment of the step that differs each time; the rest of the step's changes come with the
  // next one. On average each is then high for the right share of the time, and pins that belong together stay so.
  step(seconds: number) {
    this.end += seconds * 2 * this.info.hz;
    const n = Math.max(0, Math.floor(this.end - this.now));
    const start = this.now;
    const before = this.later;
    this.later = [];
    if (this.observer && before.length) this.observer(before);
    this.moment = (this.moment + 0.6180339887498949) % 1; // golden ratio: spreads evenly, in step with no period
    const first = this.observer ? n : Math.floor(n * this.moment);
    const [a, b]: PinEvent[][] = [[], []];
    this.run(first, a);
    const seen = new Map(this.outs.map((p) => [p.id, p.now]));
    this.run(n - first, b);
    const often = new Set<string>();
    const fast = !this.observer && [...a, ...b].some((e) => often.has(e.pin) || (often.add(e.pin), false));
    this.events = before.concat(a, fast ? [] : b);
    if (fast) this.later = b;
    this.shown = !this.design ? new Map() : fast ? seen : new Map(this.outs.map((p) => [p.id, p.now]));
    if (n) {
      if (this.lit.on) this.lit.time += this.now - this.lit.since;
      this.lit.since = this.now;
      const k = Math.exp(-(n / (2 * this.info.hz)) / GLOW);
      this.glow = this.glow * k + (this.lit.time / (this.now - start)) * (1 - k);
      this.lit.time = 0;
    }
  }
  pinDriveState(id: string): Drive {
    const p = this.byId.get(id);
    if (!p) return 'input';
    const v = p.output ? this.shown.get(id) : null;
    return v === 1 ? 'out-high' : v === 0 ? 'out-low' : p.pull ? 'input-pullup' : 'input';
  }
  setInputBit(id: string, level: 0 | 1) {
    this.levels.set(id, level);
    const p = this.byId.get(id);
    if (!p?.input || !this.design) return;
    this.from = this.now - this.design.time;
    // (Between steps: a change of an output that follows at once belongs to the next step.)
    if (!this.observer) this.into = this.later;
    this.guard(() => this.design!.input(p.sig, p.bit, level));
  }
  setAnalogVolts() {}
  getStepPinEvents() { return this.events; }
  clearStepPinEvents() { this.events = []; }
  setStepWriteObserver(observer: Observer | null) { this.observer = observer; }
  /** Its error messages, shown in the Program window (the board has no serial port of its own). */
  drainSerialOutput() {
    const out = [...new TextEncoder().encode(this.text)];
    this.text = '';
    return out;
  }
  writeSerialInput() {}
}
