// Time-based simulation with the Brownout engine. `Sim` keeps one engine running: a changed circuit is loaded into
// it (capacitor charge is kept by part id), `advance` moves time forward and `read` turns the engine state into
// what the board shows. `simulate()` is the one-shot version used by tests.
import { SimEngine } from 'brownout';
import { runSmallSignalAc } from 'brownout/ac';
import { CHIP_KINDS, CHIP_INPUTS, CHIP_OUTPUTS } from './parts/logic';
import { MCU_PINS } from './parts/mcu';
import { NUCLEO_PINS } from './parts/nucleo';
import { FPGA_PINS } from './parts/fpga';
import type { Debugger } from './debug/types';
import { ReplReader, engineElement, isMcuKind, ready, type McuKind } from './mcu';
import { fitted, pinPositions, transformOf, type Circuit, type End, type PartInst, type Pt } from './circuit';
import { nodesOf, type Nodes } from './nodes';
import { copperOf, trackFlows, type Copper, type Piece } from './pcb/copper';
import { PART } from './parts';
import type { Trigger, View } from './parts/types';
import { DEVICE_PINS, VARIADIC } from './engine/devices';
import { moduleDrives, moduleLoads, moduleOutputs } from './engine/module';
import { nanoPeers, nanoSerial } from './nano';
import { LineBus, PinLink, type Peers, type PinPeer } from './pinlines';
import { findOn, type I2cBus, type I2cTarget } from './i2c';
import type { Module, Screen } from './displays';
import { GATE_SHOWN, SHOWN, STAGES, oscillators, type Oscillator } from './crystal';

/** A path carrying current `i` (A) from its start to its end; current dots are drawn along it.
 *  `transform` places a part's own flow path (local units) on the board. */
export type Segment = { d: string; i: number; transform?: string; wire?: string; part?: string; el?: number; track?: string };
/** Resistance of a piece of track (Ω). */
const resistance = (p: Piece) => (p.sq * Math.hypot(p.a.x - p.b.x, p.a.y - p.b.y)) / p.w;
const line = (a: Pt, b: Pt) => `M${a.x} ${a.y} L${b.x} ${b.y}`;

export type Result = {
  /** Voltage of every node (see nodes.ts). */
  v: Record<string, number>;
  /** Currents of each part's `sim()` elements, in the same order. */
  partI: Record<string, number[]>;
  /** Current flowing into every pin: `part.pin`. */
  pinI: Record<string, number>;
  /** Voltage of every pin, `part.pin`, also of pins with nothing else in their strip (0 V then). */
  pinV: Record<string, number>;
  wireI: Record<string, number>;
  /** The most current in each track of the board (A), by its id, and the voltage lost along it (V). */
  trackI: Record<string, number>;
  trackV: Record<string, number>;
  failed: Set<string>;
  segments: Segment[];
  /** Oscilloscope samples by part id: one array per channel. */
  traces: Record<string, number[][]>;
  /** Simulation time (s). */
  t: number;
  /** Spread over the last statistics window (see `Sim.statWindow`), for readouts of changing values:
   *  `v:node` node voltage, `i:part#k` / `i:w:wire` current, `d:part` voltage from a part's first pin to its second. */
  stats: Record<string, Stat>;
  /** Oscilloscope acquisition state by part id (see `Sweep.status`). */
  status?: Record<string, string>;
  /** Why parts broke (by part id): the engine's kind of failure, the value that did it and the limit. */
  why?: Record<string, { kind: string; value?: number; limit?: number; message?: string }>;
  /** Moving parts by part id: relay `on` (1 = pulled in), motor `omega` (rad/s) and rotor `angle` (rad), buzzer `sounding`. */
  state: Record<string, Record<string, number>>;
  /** What displays show, by part id. */
  screens?: Record<string, Screen>;
};
/** `rms`: root mean square (of the whole value, offset included). */
export type Stat = { min: number; max: number; avg: number; rms?: number };
export const emptyResult = (): Result => ({ v: {}, partI: {}, pinI: {}, pinV: {}, wireI: {}, trackI: {}, trackV: {}, failed: new Set(), segments: [], traces: {}, t: 0, stats: {}, state: {} });

/** What a part's drawing gets from the result. */
export const viewOf = (r: Result, inst: PartInst): View => ({
  i: r.partI[inst.id] ?? [],
  v: Object.fromEntries(PART[inst.type].pins.map((p) => [p.id, r.pinV[`${inst.id}.${p.id}`] ?? 0])),
  failed: r.failed.has(inst.id),
  trace: r.traces[inst.id],
  status: r.status?.[inst.id],
  state: r.state[inst.id],
  screen: r.screens?.[inst.id],
  stat: { d: r.stats[`d:${inst.id}`], i: r.stats[`i:${inst.id}#0`] },
});

/** Brownout pin names for the element kinds we use (imported parts may use any of them, see partfile). */
export const KIND_PINS: Record<string, string[]> = {
  resistor: ['a', 'b'],
  capacitor: ['a', 'b'],
  led: ['a', 'k'],
  diode: ['a', 'k'],
  zener_diode: ['a', 'k'],
  battery_pack: ['pos', 'neg'],
  bench_psu: ['pos', 'neg'],
  signal_gen: ['pos', 'neg'],
  bjt_npn: ['c', 'b', 'e'],
  bjt_pnp: ['c', 'b', 'e'],
  nmos: ['d', 'g', 's'],
  pmos: ['d', 'g', 's'],
  njfet: ['d', 'g', 's'],
  pjfet: ['d', 'g', 's'],
  inductor: ['a', 'b'],
  voltage_source: ['pos', 'neg'],
  current_source: ['pos', 'neg'],
  pulse_source: ['pos', 'neg'],
  switch: ['a', 'b'],
  coupled_inductor: ['a1', 'b1', 'a2', 'b2'],
  lm317: ['in', 'adj', 'out'],
  // Controlled and behavioural sources, switches (engine/devices.ts).
  ...DEVICE_PINS,
  // Integrated circuits, pins in package order (pin 1 first).
  ne555: ['1', '2', '3', '4', '5', '6', '7', '8'],
  lm358: ['1', '2', '3', '4', '5', '6', '7', '8'],
  lm393: ['1', '2', '3', '4', '5', '6', '7', '8'],
  cd4017: ['q5', 'q1', 'q0', 'q2', 'q6', 'q7', 'q3', 'gnd', 'q8', 'q4', 'q9', 'co', 'clkinh', 'clk', 'reset', 'vcc'],
  linear_reg: ['in', 'gnd', 'out'],
  tl431: ['ref', 'anode', 'cathode'],
  lm386: ['1', '2', '3', '4', '5', '6', '7', '8'],
  fuse: ['a', 'b'],
  ptc_fuse: ['a', 'b'],
  speaker: ['p1', 'p2'],
  schottky_diode: ['a', 'k'],
  thermistor: ['a', 'b'],
  buzzer: ['p1', 'p2'],
  dc_motor: ['m1', 'm2'],
  relay: ['coil_a', 'coil_b', 'com', 'no', 'nc'],
  clock_gen: ['out', 'gnd'],
  dip_switch: ['a1', 'b1', 'a2', 'b2', 'a3', 'b3', 'a4', 'b4'],
  // Logic chips (parts/logic.ts): pins as in the engine catalog.
  ...CHIP_KINDS,
  // Microcontroller boards (parts/mcu.ts).
  ...MCU_PINS,
  nucleo_g0b1re: NUCLEO_PINS,
  ...FPGA_PINS,
};
/** Chips: the engine reports one current per chip, so the current into each pin follows from Kirchhoff's law. */
const ICS = new Set(['ne555', 'lm358', 'opamp_unit', 'i2c_module', 'module_out', 'module_drive', 'lm393', 'cd4017', 'linear_reg', 'lm317', 'tl431', 'lm386', 'coupled_inductor', ...Object.keys(CHIP_KINDS), ...Object.keys(MCU_PINS), 'nucleo_g0b1re', ...Object.keys(FPGA_PINS)]);
/** Resistance of a closed relay contact in the engine (Ω). */
const CONTACT_R = 1e-3;
// A microcontroller board is powered from its USB port, so it is a source too.
const SOURCES = new Set(['battery_pack', 'bench_psu', 'signal_gen', 'voltage_source', 'clock_gen', ...Object.keys(MCU_PINS), 'nucleo_g0b1re', ...Object.keys(FPGA_PINS)]);
/** Three-pin elements whose reported current flows from drain to source (the gate draws none). */
const FETS = new Set(['nmos', 'pmos', 'njfet', 'pjfet']);
const isBjt = (kind: string) => kind.startsWith('bjt_');
const WIRE_R = 0.01;
/** Samples across an oscilloscope screen. */
export const SCOPE_N = 200;

/** Characters of serial output kept per board. */
const SERIAL_KEEP = 20000;
/** The parts of an emulated board used here (a Pico's USB serial port; `tapped` marks the port as read). */
type McuInternals = { cdc?: { onSerialData?: (buf: Uint8Array) => void }; send?(bytes: number[]): void; tapped?: unknown; _serialOut?: string; glow?: number; ioPins?: readonly string[]; pinDriveState?(pin: string): string;
  getStepPinEvents?(): readonly { pin: string; level: 0 | 1 | null }[];
  /** The Nano's bus on A4 and A5 (the engine's), and any pins of the other boards. */
  setI2cBus?(find: I2cBus['find'] | null): void; setI2cBuses?(buses: I2cBus[]): void; setPeers?(peers: Peers): void };

type Comp = { id: string; kind: string; pins: { id: string }[]; params: Record<string, unknown>; catalogUid?: string };

/** AC coupling: the channel's average is followed with this time constant (s) and subtracted (about 1.6 Hz). */
const AC_TAU = 0.1;

/** One oscilloscope acquisition. It waits for the trigger channel to cross the level on the chosen edge, then writes
 *  samples left to right over the screen time. Auto mode also starts after one screen time without a trigger, Normal
 *  waits (the last trace stays), Single stops after one sweep. Stop freezes the screen. */
export class Sweep {
  data: number[][];
  start = -1;
  idle = 0;
  prev = NaN;
  done = false;
  private auto = true;
  /** FORCE was pressed: the next sample starts a sweep without waiting for the trigger. */
  private forced = false;
  private dc: number[];
  private last = 0;
  /** The column being filled, and what the channels did in it. */
  private column = -1;
  private seen: { from: number; min: number; max: number }[] = [];
  /** The last sweep that got to the end: without it the screen holds pieces of two. */
  whole?: number[][];
  constructor(public window: number, channels: number, public trig: Trigger) {
    this.data = Array.from({ length: channels }, () => new Array(SCOPE_N).fill(NaN));
    this.dc = new Array(channels).fill(0);
  }
  /** New settings: a changed trigger starts a new sweep (and arms Single again); a new `force` count starts it at
   *  once. */
  set(trig: Trigger) {
    if (JSON.stringify(trig) === JSON.stringify(this.trig)) return;
    const forced = (trig.force ?? 0) !== (this.trig.force ?? 0);
    Object.assign(this, { trig, done: false, start: -1, prev: NaN, forced });
  }
  /** 'stop', 'wait' (armed, no trigger yet), 'auto' (running without a trigger) or 'trig'd'. */
  get status() {
    if (!this.trig.run || this.done) return 'stop';
    return this.start < 0 && this.trig.mode !== 'auto' ? 'wait' : this.auto ? 'auto' : "trig'd";
  }
  sample(t: number, raw: number[]) {
    const a = Math.min(1, (t - this.last) / AC_TAU);
    this.last = t;
    const v = raw.map((y, c) => (this.trig.ac[c] ? y - (this.dc[c] += (y - this.dc[c]) * a) : y));
    const { source, edge, level, mode, run } = this.trig;
    if (!run || this.done) return void (this.idle = t);
    const x = v[source] ?? 0;
    if (this.start < 0) {
      const crossed = edge === 'falling' ? this.prev > level && x <= level : this.prev < level && x >= level;
      this.prev = x;
      if (!crossed && !this.forced && (mode !== 'auto' || t - this.idle < this.window)) return;
      this.start = t;
      this.auto = !crossed && !this.forced;
      this.forced = false;
    }
    const k = Math.floor(((t - this.start) / this.window) * SCOPE_N);
    if (k >= SCOPE_N) {
      Object.assign(this, { start: -1, idle: t, prev: x, done: mode === 'single', whole: this.data.map((d) => [...d]) });
      return;
    }
    if (k !== this.column) (this.column = k), (this.seen = v.map((y) => ({ from: y, min: y, max: y })));
    v.forEach((y, c) => {
      const s = this.seen[c];
      (s.min = Math.min(s.min, y)), (s.max = Math.max(s.max, y));
      // A signal that turns within one column shows as a band, its lowest and highest values side by side: a single sample of
      // each column would draw a slow wave that is not there.
      const turned = s.max > Math.max(s.from, y) || s.min < Math.min(s.from, y);
      this.data[c][k] = !turned ? y : k % 2 ? s.max : s.min;
    });
  }
}

/** Elements whose voltages and currents have no jumps, and those that bend the signal (with a coil they can switch it). */
const CALM = new Set(['resistor', 'capacitor', 'inductor', 'coupled_inductor', 'battery_pack', 'bench_psu', 'opamp_unit', 'lm358', 'speaker']);
const BENT = new Set(['diode', 'schottky_diode', 'zener_diode', 'led', 'bjt_npn', 'bjt_pnp', 'nmos', 'pmos']);
/** Whether a circuit carries sines only. Then the steps are joined by the trapezoidal rule: the usual one (backward Euler)
 *  damps a resonance, by tens of ohms at 50 steps to a period, but does not ring where something switches. */
function smooth(comps: Comp[]): boolean {
  const coil = comps.some((x) => x.kind.endsWith('inductor')), wave = comps.filter((x) => x.kind === 'signal_gen');
  return wave.length > 0 && comps.every((x) => (x.kind === 'signal_gen' ? x.params.waveform === 'sine' || x.params.waveform === 'triangle' : CALM.has(x.kind) || (!coil && BENT.has(x.kind))));
}

/** Something that records a quantity at every time step (the scope panes, see scopes.ts). `key` names it:
 *  `v:<node>`, `i:<element>` (`part#k` or `w:wire`), `vd:<part>` voltage from a part's first pin to its second,
 *  `vw:<wire>` voltage at a wire's first end, `vp:<part.pin>` voltage at a pin, `vt:<track>` voltage of a track.
 *  Unknown keys record NaN (nothing is drawn). */
export interface Recorder {
  key: string;
  sample(t: number, x: number): void;
}
type Probe = (I: Record<string, number>, V: Record<string, number>) => number;

export class Sim {
  engine = new SimEngine();
  /** Recorders fed after every step; set by the scope panes. */
  recorders: Recorder[] = [];
  private recordFns = new Map<string, Probe | null>();
  t = 0;
  private c: Circuit = { parts: [], wires: [] };
  private at: Nodes = nodesOf(this.c);
  private copper?: Copper;
  private comps: Comp[] = [];
  private nodes = new Map<string, [string, string][]>(); // node -> [component, engine pin]
  private pinPos: Record<string, Pt> = {};
  private pinNode: Record<string, string> = {};
  private sweeps = new Map<string, Sweep>();
  private maxStep = 1e-3;
  private links: (PinLink | LineBus)[] = [];
  private live = false;
  /** Simulated time (s) over which `stats` are collected; the app sets it to half a second of real time. */
  statWindow = 0.05;
  /** Real time (ms) after which they are published at the latest: on a computer too slow for the chosen speed the window
   *  would take many seconds, and readouts would stay at what the circuit did before a change. */
  statPatience = Infinity;
  private accFrom = 0;
  private stats: Record<string, Stat> = {};
  private probes: [string, Probe][] = [];
  private acc = new Map<string, Stat>();
  private accT = 0;
  /** Rotor angle of every motor element (rad), kept across loads. */
  private angles = new Map<string, number>();
  /** What each microcontroller board (by part id) wrote to its serial port, the last `SERIAL_KEEP` characters, and a
   *  count that goes up with every new character (for the serial monitor to notice). */
  serial: Record<string, string> = {};
  serialCount = 0;
  /** Boards whose emulator is ready to run (see mcu.ts); a board of another kind gets no program until then. */
  private mcuReady = new Set<McuKind>();
  private mcuWaiting = new Set<McuKind>();
  /** The electronics of display modules by part id, the settings they were made for, and the board pin that drives each
   *  of their pins ([element, engine pin]). */
  private modules = new Map<string, { key: string; module: Module; supply: [string, string]; from: Map<string, [string, string]>; heard?: Set<string> }>();
  /** Crystals that a chip keeps going, and the cycles each has made since its chip started. */
  private crystals: Oscillator[] = [];
  private cycles = new Map<string, number>();
  /** Boards whose program runs in the debugger (by part id). While one of them has stopped, time stands still. */
  private debuggers = new Map<string, Debugger>();
  /** Steps since the program stopped: one more is made, so that the circuit follows what its last line did to a pin. */
  private still = 0;
  /** Puts a board's program into the debugger, or (without one) lets the board run its own again. */
  debug(partId: string, d?: Debugger) {
    // (Started again, the same program counts as a new one only after the board had another.)
    if (this.debuggers.delete(partId) && d) this.load(this.c);
    if (d) this.debuggers.set(partId, d);
    this.clearSerial(partId);
    this.load(this.c);
  }
  /** Lets the stopped programs go on. */
  resume() {
    for (const d of this.debuggers.values()) if (d.stop) d.go('run');
  }
  /** The node a pin is on, as in `Result.v` and `Result.stats`. */
  nodeOf(ref: string) {
    return this.pinNode[ref] ?? ref;
  }
  get halted() {
    for (const d of this.debuggers.values()) if (d.stop) return true;
    return false;
  }
  /** Called when a board's emulator has loaded and the circuit was loaded again (the app refreshes its view). */
  onMcuReady?: () => void;

  /** Loads a changed circuit. Element state (capacitor charge) carries over for parts with the same id. */
  load(c: Circuit) {
    this.c = c;
    this.at = nodesOf(c);
    this.copper = c.pcb && copperOf(c);
    this.comps = [];
    this.nodes = new Map();
    this.pinPos = {};
    this.pinNode = {};
    const attach = (node: string, comp: string, pin: string) => {
      if (!this.nodes.has(node)) this.nodes.set(node, []);
      this.nodes.get(node)!.push([comp, pin]);
    };
    this.maxStep = 1e-3;
    this.acc = new Map();
    this.accT = 0;
    this.probes = [];
    this.recordFns.clear();
    const sweeps = new Map<string, Sweep>();
    for (const inst of c.parts) {
      const def = PART[inst.type];
      for (const p of pinPositions(inst)) {
        this.pinPos[`${inst.id}.${p.id}`] = p;
this.pinNode[`${inst.id}.${p.id}`] = this.at.pin(`${inst.id}.${p.id}`);
      }
      (fitted(c, inst) ? def.sim(inst.p) : []).forEach((el, k) => {
        const id = `${inst.id}#${k}`;
        const names = VARIADIC.has(el.kind) ? KIND_PINS[el.kind].slice(0, el.pins.length) : KIND_PINS[el.kind];
        // A current control (`ctrl`, `c0`… of controlled sources) names another element of the part by its index.
        let params: Record<string, unknown> = Object.fromEntries(Object.entries(el.params).map(([key, v]) => [key, /^(ctrl|c\d+)$/.test(key) && typeof v === 'number' ? `${inst.id}#${v}` : v]));
        if (isMcuKind(el.kind)) params = { ...params, ...this.debuggers.get(inst.id)?.params };
        if (isMcuKind(el.kind) && !this.mcuReady.has(el.kind)) {
          // Its emulator is not loaded yet: the board stays off (no program) until it is, then the circuit loads again.
          params = { ...params, hex: '', script: '' };
          const kind = el.kind;
          if (!this.mcuWaiting.has(kind)) this.mcuWaiting.add(kind), ready(kind).then(() => {
            this.mcuReady.add(kind);
            this.load(this.c);
            this.onMcuReady?.();
          }, (e) => (this.mcuWaiting.delete(kind), console.error(e)));
        }
        this.comps.push({ id, ...engineElement(el.kind, params), pins: names.map((n) => ({ id: n })), ...(el.uid && { catalogUid: el.uid }) });
        // An element pin given as '' is not connected (the unused half of a chip); '~name', or a name that is not one
        // of the part's pins (imported parts), is a node inside the part.
        el.pins.forEach((pin, j) =>
          attach(!pin ? `${id}.${names[j]}` : pin[0] === '~' ? `${inst.id}${pin}` : (this.pinNode[`${inst.id}.${pin}`] ?? `${inst.id}:${pin}`), id, names[j]),
        );
      });
      if (def.maxStep) this.maxStep = Math.min(this.maxStep, def.maxStep(inst.p));
      if (def.scope) {
        const w = def.scope.window(inst.p);
        const old = this.sweeps.get(inst.id);
        const trig = def.scope.trigger(inst.p);
        sweeps.set(inst.id, old?.window === w ? (old.set(trig), old) : new Sweep(w, def.scope.channels.length, trig));
      }
    }
    this.sweeps = sweeps;
    for (const w of c.wires) {
      const id = `w:${w.id}`;
      this.comps.push({ id, kind: 'resistor', pins: [{ id: 'a' }, { id: 'b' }], params: { resistance: WIRE_R } });
      attach(this.endNode(w.a, `${id}.a`), id, 'a');
      attach(this.endNode(w.b, `${id}.b`), id, 'b');
    }
    this.wireCrystals(attach);
    this.makeModules();
    this.live = this.comps.some((x) => SOURCES.has(x.kind));
    if (!this.live) return (this.stats = {}), this.modules.forEach((m) => m.module.supply(0));
    const wires = [...this.nodes.values()].flatMap((list) =>
      list.slice(1).map(([comp, pin], i) => ({ from_component: list[i][0], from_pin: list[i][1], to_component: comp, to_pin: pin })),
    );
    this.engine.setIntegrationMethod(smooth(this.comps) ? 'trap' : 'be');
    this.engine.load({ components: this.comps, wires } as Parameters<SimEngine['load']>[0]);
    for (const [id, d] of this.debuggers) if (this.mcuReady.has(this.kindOf(id)!)) d.attach(this.board(`${id}#0`));
    this.engine.resetFailures(); // a fixed circuit gets a fresh LED; one still overloaded fails again at once
    this.kick(wires);
    this.wireModules();

    // What the statistics follow: node voltages, element and wire currents, voltage across two-pin parts.
    const at = (node: string) => this.nodeProbe(node);
    this.probes = [...this.nodes.keys()].map((node) => [`v:${node}`, at(node)]);
    for (const x of this.comps) this.probes.push([`i:${x.id}`, (I) => I[x.id] ?? 0]);
    for (const inst of c.parts) {
      const pins = PART[inst.type].pins;
      if (pins.length !== 2) continue;
      const [a, b] = pins.map((p) => at(this.pinNode[`${inst.id}.${p.id}`]));
      this.probes.push([`d:${inst.id}`, (I, V) => a(I, V) - b(I, V)]);
    }
  }

  /** Finds the crystals that a chip keeps going (see crystal.ts). The clock input of a CD4060 is held low, its counter is
   *  moved on by `countCycles`; a gate's input is driven by a square wave. Steps are short enough for the signals in use. */
  private wireCrystals(attach: (node: string, comp: string, pin: string) => void) {
    if (!this.c.parts.some((p) => p.type === 'crystal')) return void (this.crystals = []);
    const root = this.joined();
    this.crystals = oscillators(this.c, (pin) => root(this.pinNode[pin]));
    for (const { crystal, f, chip, counter, input, gnd } of this.crystals) {
      const id = `x:${crystal}`, [from, to] = [`${chip}.${input}`, `${chip}.${gnd}`].map((pin) => this.pinNode[pin]);
      if (counter) {
        const used = Object.keys(STAGES).filter((pin) => this.nodes.get(this.pinNode[`${chip}.${pin}`])!.length > 1).map((pin) => f / 2 ** STAGES[pin]).filter((x) => x <= SHOWN);
        if (used.length) this.maxStep = Math.min(this.maxStep, 1 / (8 * Math.max(...used)));
        this.comps.push({ id, kind: 'resistor', pins: [{ id: 'a' }, { id: 'b' }], params: { resistance: 1000 } });
        attach(from, id, 'a'), attach(to, id, 'b');
      } else if (f <= GATE_SHOWN) {
        this.maxStep = Math.min(this.maxStep, 1 / (8 * f));
        this.comps.push({ id, kind: 'module_drive', pins: [{ id: 'out' }, { id: 'ref' }], params: {} });
        attach(from, id, 'out'), attach(to, id, 'ref');
      }
    }
  }
  /** The square wave of the crystals on gates, for the step that comes. */
  private driveCrystals(h: number) {
    for (const { crystal, f, chip, counter, vcc, gnd } of this.crystals) {
      if (counter) continue;
      const n = (this.cycles.get(crystal) ?? 0) + f * h;
      this.cycles.set(crystal, n % 1);
      moduleDrives.set(`x:${crystal}`, { v: n % 1 < 0.5 ? 0 : Math.max(0, this.nodeV(`${chip}.${vcc}`) - this.nodeV(`${chip}.${gnd}`)), r: 1000 });
    }
  }
  /** The counters of the CD4060s with a crystal, after a step. */
  private countCycles(h: number) {
    const ics = (this.engine as unknown as { state: { icState: Map<string, Record<string, number>> } }).state.icState;
    for (const { crystal, f, chip, counter } of this.crystals) {
      if (!counter) continue;
      const minus = this.nodeV(`${chip}.8`), volts = this.nodeV(`${chip}.16`) - minus;
      const runs = volts > 2 && this.nodeV(`${chip}.12`) - minus < volts / 2;
      const n = runs ? ((this.cycles.get(crystal) ?? 0) + f * h) % 0x4000 : 0;
      this.cycles.set(crystal, n);
      const st = ics.get(`${chip}#0`);
      if (st) ics.set(`${chip}#0`, { ...st, count: Math.floor(n) });
    }
  }

  /** A circuit with feedback between logic gates (a latch made of two NANDs) can have no single answer at power-on:
   *  both gates balanced halfway, where the solver does not converge and everything reads 0 V. A real latch falls
   *  one way at once; here the first output of each chip is pulled to its ground through 100 Ω for a few
   *  microseconds, the latch settles, and the circuit goes on without the pull (state carried over). */
  private kick(wires: { from_component: string; from_pin: string; to_component: string; to_pin: string }[]) {
    const chips = this.comps.filter((x) => CHIP_OUTPUTS[x.kind]?.out.length && CHIP_OUTPUTS[x.kind].gnd);
    if (!chips.length) return;
    const before = this.engine.saveState();
    this.engine.step(1e-7);
    const ok = this.engine.lastConverged;
    this.engine.restoreState(before);
    if (ok) return;
    const pulls = chips.map((x) => ({ id: `kick:${x.id}`, kind: 'resistor', pins: [{ id: 'a' }, { id: 'b' }], params: { resistance: 100 } }));
    const links = chips.flatMap((x, k) => [
      { from_component: pulls[k].id, from_pin: 'a', to_component: x.id, to_pin: CHIP_OUTPUTS[x.kind].out[0] },
      { from_component: pulls[k].id, from_pin: 'b', to_component: x.id, to_pin: CHIP_OUTPUTS[x.kind].gnd! },
    ]);
    const circuit = (extra: boolean) => ({ components: extra ? [...this.comps, ...pulls] : this.comps, wires: extra ? [...wires, ...links] : wires }) as Parameters<SimEngine['load']>[0];
    this.engine.load(circuit(true));
    for (let k = 0; k < 20; k++) this.engine.step(1e-6);
    this.engine.load(circuit(false));
    this.engine.resetFailures();
  }

  /** Voltage of a node (0 V for a node with nothing in it). */
  private nodeProbe(node: string | undefined): Probe {
    const first = node === undefined ? undefined : this.nodes.get(node)?.[0];
    const n = first && this.engine.getNetIdForPin(...first);
    return (_, V) => (n === undefined || n === null ? 0 : (V[n] ?? 0));
  }

  /** What a recorder key reads (see `Recorder`), or null for a key that names nothing in this circuit. */
  private resolve(key: string): Probe | null {
    if (!this.live) return null;
    const [kind, rest] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
    if (kind === 'i') return this.comps.some((x) => x.id === rest) ? (I) => I[rest] ?? 0 : null;
    const ends = this.between(key)?.map((n) => this.nodeProbe(n));
    return !ends ? null : ends.length > 1 ? (I, V) => ends[0](I, V) - ends[1](I, V) : ends[0];
  }

  /** The node whose voltage a recorder key reads, or the two that it lies between; null if it names nothing here. */
  private between(key: string): (string | undefined)[] | null {
    const [kind, rest] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
    switch (kind) {
      case 'v':
        return this.nodes.has(rest) ? [rest] : null;
      case 'vp':
        return rest in this.pinNode ? [this.pinNode[rest]] : null;
      case 'vt': {
        const n = this.at.copper(rest);
        return n && this.nodes.has(n) ? [n] : null;
      }
      case 'vw': {
        const w = this.c.wires.find((w) => w.id === rest);
        return w ? [this.endNode(w.a, `w:${w.id}.a`)] : null;
      }
      case 'vd': {
        const inst = this.c.parts.find((p) => p.id === rest);
        const pins = inst ? PART[inst.type].pins : [];
        return pins.length < 2 ? null : pins.slice(0, 2).map((p) => this.pinNode[`${rest}.${p.id}`]);
      }
    }
    return null;
  }

  /** Small-signal answer (gain in dB and phase in degrees at each frequency) of the voltage a recorder key reads to
   *  1 V at the source element `source`, linear round the operating point. It leaves the circuit at that point, so it is asked
   *  of a `Sim` of its own. Throws when the circuit has no such answer (a board that runs a program, no operating point). */
  response(source: string, key: string, frequenciesHz: number[]): { db: number[]; phase: number[] } {
    const ids = this.between(key)?.map((n) => {
      const first = n === undefined ? undefined : this.nodes.get(n)?.[0];
      return first && this.engine.getNetIdForPin(...first);
    });
    if (!this.live || !ids || ids.some((x) => x === undefined || x === null)) throw new Error('nothing to measure');
    const out = runSmallSignalAc(this.engine, { inputId: source, outputNetIds: ids as string[], frequenciesHz }).outputs;
    const db: number[] = [], phase: number[] = [];
    frequenciesHz.forEach((_, k) => {
      const re = out[0].re[k] - (out[1]?.re[k] ?? 0), im = out[0].im[k] - (out[1]?.im[k] ?? 0);
      db.push(20 * Math.log10(Math.max(1e-15, Math.hypot(re, im))));
      // Without jumps of a whole turn from one frequency to the next.
      const p = (Math.atan2(im, re) * 180) / Math.PI, old = phase[k - 1] ?? p;
      phase.push(p + 360 * Math.round((old - p) / 360));
    });
    return { db, phase };
  }

  /** Adds the state after a step of `h` seconds to the statistics; a full window replaces the published ones. */
  private collect(h: number) {
    const I = this.engine.getElementI();
    const V = this.engine.netV;
    for (const [k, f] of this.probes) {
      const x = f(I, V);
      const s = this.acc.get(k);
      if (s) (s.min = Math.min(s.min, x)), (s.max = Math.max(s.max, x)), (s.avg += x * h), (s.rms! += x * x * h);
      else this.acc.set(k, { min: x, max: x, avg: x * h, rms: x * x * h });
    }
    for (const r of this.recorders) {
      let f = this.recordFns.get(r.key);
      if (f === undefined) this.recordFns.set(r.key, (f = this.resolve(r.key)));
      r.sample(this.t, f ? f(I, V) : NaN);
    }
    if (!this.accT) this.accFrom = performance.now();
    this.accT += h;
    if (this.accT < this.statWindow && performance.now() - this.accFrom < this.statPatience) return;
    for (const s of this.acc.values()) (s.avg /= this.accT), (s.rms = Math.sqrt(s.rms! / this.accT));
    this.stats = Object.fromEntries(this.acc);
    this.acc = new Map();
    this.accT = 0;
  }

  /** Simulated time that did not fit into the budgets of `advance` so far, in seconds. */
  missed = 0;
  /** Moves simulation time forward by `dt` seconds in steps no longer than the circuit needs (at most `maxSteps`).
   *  What takes the computer longer than `budget` ms (a board whose program never rests, a large FPGA design) is cut
   *  short: time then passes more slowly and the page stays usable. */
  advance(dt: number, maxSteps = 100, budget = Infinity) {
    if (!this.live) return;
    if (!this.halted) this.still = 0;
    else if (this.still > 1) return;
    const until = performance.now() + budget;
    const n = Math.min(maxSteps, Math.max(1, Math.ceil(dt / this.maxStep - 1e-9)));
    const h = Math.min(dt / n, this.maxStep);
    this.missed += Math.max(0, dt - n * h);
    for (let k = 0; k < n; k++) {
      if (k > 0 && performance.now() >= until) {
        this.missed += (n - k) * h;
        break;
      }
      if (this.crystals.length) this.driveCrystals(h);
      this.engine.step(h);
      this.t += h;
      if (this.crystals.length) this.countCycles(h);
      if (this.modules.size) this.runModules(h);
      for (const link of this.links) link.pass();
      this.collect(h);
      for (const x of this.comps)
        if (x.kind === 'dc_motor') this.angles.set(x.id, ((this.angles.get(x.id) ?? 0) + (this.engine.getMotorState(x.id)?.omega ?? 0) * h) % (2 * Math.PI));
      for (const [id, sweep] of this.sweeps) {
        const def = PART[this.c.parts.find((p) => p.id === id)!.type];
        sweep.sample(this.t, def.scope!.channels.map(([a, b]) => this.nodeV(`${id}.${a}`) - this.nodeV(`${id}.${b}`)));
      }
      if (this.debuggers.size) {
        this.readSerial();
        for (const d of this.debuggers.values()) d.poll();
        if (this.halted && ++this.still > 1) break;
      }
    }
    this.readSerial();
  }

  /** The modules of the circuit's parts; one whose settings stay keeps what it shows. */
  private makeModules() {
    const old = this.modules;
    this.modules = new Map();
    for (const { id, type, p, out } of this.c.parts) {
      const def = PART[type].module;
      if (!def || out?.includes(this.c.pcb?.variant ?? '')) continue;
      const key = `${type} ${def.key(p)}`, was = old.get(id);
      const module = was?.key === key ? was.module : def.make(p, id);
      // (The voltages come with the first step, in which the boards already run: until then it has its supply.)
      if (module !== was?.module) module.supply(5);
      module.set?.(p);
      this.modules.set(id, { key, module, supply: def.supply, from: new Map() });
    }
  }

  /** Wires join nodes (in the engine they are small resistors): the function gives one of the joined nodes for all. */
  private joined() {
    const joint = new Map<string, string>();
    const root = (n: string): string => (joint.has(n) ? root(joint.get(n)!) : n);
    for (const w of this.c.wires) {
      const [a, b] = [root(this.endNode(w.a, `w:${w.id}.a`)), root(this.endNode(w.b, `w:${w.id}.b`))];
      if (a !== b) joint.set(a, b);
    }
    return root;
  }
  /** The pins of the microcontroller boards (`fpga`: of the FPGA boards too) on each joined node: [element, engine pin]. */
  private boardPins(root: (n: string) => string, fpga = false) {
    const out = new Map<string, [string, string][]>();
    const ids = new Set(this.comps.filter((x) => x.kind in MCU_PINS || (fpga && x.kind in FPGA_PINS)).map((x) => x.id));
    for (const [node, list] of this.nodes)
      for (const [comp, pin] of list) if (ids.has(comp) && this.board(comp)?.ioPins?.includes(pin)) out.set(root(node), [...(out.get(root(node)) ?? []), [comp, pin]]);
    return out;
  }
  /** Clocked chips (74HC595, counters, flip-flops) get every change of a board's pin within a step, not only the level at
   *  its end: the engine finds the pins on a chip's own node, and here also through wires, and on every board. */
  private replayThroughWires() {
    const engine = this.engine as unknown as { _pinNode(comp: string, pin: string): number; _buildArduinoPinDrivers(all?: boolean): Map<number, { compId: string; pin: string }>; _mcuEventDrivers: unknown };
    engine._buildArduinoPinDrivers = () => {
      const root = this.joined(), drivers = this.boardPins(root, true), map = new Map<number, { compId: string; pin: string }>();
      for (const [node, list] of this.nodes) {
        const from = drivers.get(root(node))?.at(-1), n = engine._pinNode(...list[0]);
        if (from && n >= 0) map.set(n, { compId: from[0], pin: from[1] });
      }
      return map;
    };
    engine._mcuEventDrivers = null;
  }

  /** Finds the board pins on the nets of the modules' pins, and puts the modules on the boards' I²C buses. */
  private wireModules() {
    const boards = this.comps.filter((x) => x.kind in MCU_PINS);
    if (boards.length || this.comps.some((x) => x.kind in FPGA_PINS)) this.replayThroughWires();
    if (!boards.length && !this.modules.size) return;
    const root = this.joined(), drivers = this.boardPins(root);
    const ids = new Set(boards.map((x) => x.id));
    const on = (id: string, pin: string) => drivers.get(root(this.pinNode[`${id}.${pin}`])) ?? [];
    // A resistor may be in the way of a signal (a voltage divider, a protection resistor), not of a supply.
    const resistors = this.c.parts.filter((x) => x.type === 'resistor').map((x) => [root(this.pinNode[`${x.id}.a`]), root(this.pinNode[`${x.id}.b`])]);
    const near = (id: string, pin: string) => {
      const here = on(id, pin), net = root(this.pinNode[`${id}.${pin}`]);
      return here.length ? here : resistors.flatMap(([a, b]) => (a === net ? (drivers.get(b) ?? []) : b === net ? (drivers.get(a) ?? []) : []));
    };
    const peers = new Map<string, Map<string, PinPeer[]>>();
    const buses = new Map<string, Map<string, { sda: string; scl: string; targets: I2cTarget[] }>>();
    for (const [id, m] of this.modules) {
      const heard = new Set<string>();
      for (const [pin, peer] of Object.entries(m.module.peers ?? {}))
        for (const [comp, at] of near(id, pin)) {
          const list = peers.get(comp) ?? new Map<string, PinPeer[]>();
          peers.set(comp, list);
          list.set(at, [...(list.get(at) ?? []), peer]);
          heard.add(pin);
        }
      m.heard = heard;
      for (const { id: pin, high } of m.module.pins ?? []) {
        if (heard.has(pin)) continue;
        const from = on(id, pin)[0];
        if (from) m.from.set(pin, from);
        // (On + of the module's supply: high from the start, before the first voltages are known.)
        m.module.pin!(pin, from ? this.driven(from, high) : high || root(this.pinNode[`${id}.${pin}`]) === root(this.pinNode[`${id}.${m.supply[0]}`]));
      }
      if (!m.module.target) continue;
      const [data, clock] = m.module.i2c ?? ['sda', 'scl'];
      for (const [comp, sda] of on(id, data))
        for (const [other, scl] of on(id, clock)) {
          if (other !== comp) continue;
          const list = buses.get(comp) ?? new Map();
          buses.set(comp, list);
          const bus = list.get(sda + scl) ?? { sda, scl, targets: [] };
          bus.targets.push(m.module.target);
          list.set(sda + scl, bus);
        }
    }
    // Board pins joined to each other (straight, or through a resistor with nothing else behind it) pass their levels on
    // at the time they change: a serial line from one board to another, or a wire between two pins of the same board.
    const inI2c = (comp: string, pin: string) => [...(buses.get(comp)?.values() ?? [])].some((b) => b.sda === pin || b.scl === pin);
    const plain = (x: PartInst) => x.type === 'resistor' || !!PART[x.type].scope || ids.has(`${x.id}#0`);
    const busy = new Set(this.c.parts.filter((x) => !plain(x)).flatMap((x) => PART[x.type].pins.map((q) => root(this.pinNode[`${x.id}.${q.id}`]))));
    this.links = [];
    const add = (comp: string, pin: string, peer: PinPeer) => {
      const list = peers.get(comp) ?? new Map<string, PinPeer[]>();
      peers.set(comp, list);
      list.set(pin, [...(list.get(pin) ?? []), peer]);
    };
    const join = (a: [string, string], b: [string, string]) => {
      if (inI2c(...a) || inI2c(...b)) return;
      const link = new PinLink(a[0] === b[0]);
      this.links.push(link);
      add(...a, link.ends[0]), add(...b, link.ends[1]);
    };
    // Infrared LEDs listen to the pins that switch them: straight, through a resistor, or through a transistor.
    for (const [id, { module }] of this.modules) {
      if (!module.emitter) continue;
      module.emitter.clear();
      const found = new Map<string, [string, string]>();
      const take = (list: [string, string][]) => list.forEach((p) => found.set(p.join(), p));
      const rails = new Set(this.comps.filter((x) => SOURCES.has(x.kind)).flatMap((x) => [...this.nodes].filter(([, l]) => l.some(([c, p]) => c === x.id && !this.board(x.id)?.ioPins?.includes(p))).map(([n]) => root(n))));
      const nets = new Set<string>();
      for (const pin of ['a', 'k']) {
        take(near(id, pin));
        const net = root(this.pinNode[`${id}.${pin}`]);
        for (const n of [net, ...resistors.flatMap(([a, b]) => (a === net ? [b] : b === net ? [a] : []))]) if (!rails.has(n)) nets.add(n);
      }
      for (const x of this.c.parts) {
        const pins = PART[x.type].pins.map((q) => q.id);
        const [control, ...ends] = ['b', 'c', 'e'].every((q) => pins.includes(q)) ? ['b', 'c', 'e'] : ['g', 'd', 's'].every((q) => pins.includes(q)) ? ['g', 'd', 's'] : [];
        if (control && ends.some((q) => nets.has(root(this.pinNode[`${x.id}.${q}`])))) take(near(x.id, control));
      }
      for (const [comp, pin] of found.values()) add(comp, pin, module.emitter.tap());
    }
    // Chips on the same pair of wires hear each other; a pair with its wires crossed hears the opposite.
    const pairs = new Map<string, LineBus>();
    for (const [id, m] of this.modules) {
      const { bus, peers: on } = m.module;
      if (!bus) continue;
      const [a, b] = bus.pins.map((pin) => root(this.pinNode[`${id}.${pin}`])), key = [a, b].sort().join(' ');
      const pair = pairs.get(key) ?? new LineBus();
      pairs.set(key, pair);
      const board = Object.keys(on ?? {}).flatMap((pin) => near(id, pin))[0]?.[0] ?? '';
      pair.add(bus.end, board, a > b);
    }
    this.links.push(...pairs.values());
    for (const [id, m] of this.modules) {
      const { chain } = m.module;
      if (!chain) continue;
      const net = root(this.pinNode[`${id}.${chain.from}`]);
      const next = [...this.modules].find(([other, x]) => other !== id && x.module.chain && root(this.pinNode[`${other}.${x.module.chain.to}`]) === net);
      chain.next(next?.[1].module ?? null);
    }
    for (const list of drivers.values()) for (let i = 0; i < list.length; i++) for (let k = 0; k < i; k++) join(list[i], list[k]);
    for (const [a, b] of resistors) if (a !== b && !busy.has(a) && !busy.has(b)) for (const p of drivers.get(a) ?? []) for (const q of drivers.get(b) ?? []) join(p, q);
    for (const { id } of boards) {
      const board = this.board(id);
      const list = [...(buses.get(id)?.values() ?? [])].map(({ sda, scl, targets }) => ({ sda, scl, find: findOn(targets) }));
      board?.setI2cBuses?.(list);
      const talk = peers.get(id) ?? new Map();
      if (board?.setPeers) board.setPeers(talk);
      else if (board && 'setPinTargets' in board) nanoSerial(board), nanoPeers(board, talk);
      board?.setI2cBus?.(list.find((b) => b.sda === 'a4' && b.scl === 'a5')?.find ?? null);
    }
  }
  /** The level a board pin puts on a module's pin (`open`: what that reads as while the board pin is an input). */
  private driven([comp, pin]: [string, string], open: boolean) {
    const d = this.board(comp)?.pinDriveState?.(pin);
    return d === 'out-high' || (d !== 'out-low' && open);
  }

  /** What happened on the modules' pins in the last step. */
  private runModules(h: number) {
    for (const [id, { module }] of this.modules) module.emitter?.current((this.engine.getElementI() as Record<string, number>)[`${id}#0`] ?? 0);
    for (const [id, { module, supply: [plus, minus], from, heard }] of this.modules) {
      const minusV = this.nodeV(`${id}.${minus}`);
      module.supply(this.nodeV(`${id}.${plus}`) - minusV);
      module.sense?.((pin) => this.nodeV(`${id}.${pin}`) - minusV);
      module.wire?.(this.nodeV(`${id}.data`) - minusV);
      module.tick?.(h);
      if (module.output) moduleOutputs.set(`${id}#1`, module.output());
      for (const [k, d] of Object.entries(module.drives?.() ?? {})) moduleDrives.set(`${id}#${k}`, d);
      if (module.load) moduleLoads.set(`${id}#0`, module.load());
      if (!module.pins) continue;
      const open = new Map(module.pins.map((p) => [p.id, p.high]));
      // Pins on something else than a board: their voltage, once a step (2.2 V is a high level).
      const rest = module.pins.filter((p) => !from.has(p.id) && !heard?.has(p.id));
      const last = rest.filter((p) => p.id === module.pins!.at(-1)!.id);
      const sample = (p: { id: string }) => module.pin!(p.id, this.nodeV(`${id}.${p.id}`) - minusV > 2.2);
      rest.filter((p) => !last.includes(p)).forEach(sample);
      for (const comp of new Set([...from.values()].map(([c]) => c))) {
        const pins = new Map<string, string[]>();
        for (const [pin, [c, engine]] of from) if (c === comp) pins.set(engine, [...(pins.get(engine) ?? []), pin]);
        for (const e of this.board(comp)?.getStepPinEvents?.() ?? []) for (const pin of pins.get(e.pin) ?? []) module.pin!(pin, e.level === null ? open.get(pin)! : !!e.level);
      }
      last.forEach(sample);
    }
    for (const { module } of this.modules.values())
      for (const { from, on, delay } of module.emitter?.light() ?? []) for (const other of this.modules.values()) other.module.irLight?.(from, on, delay);
  }

  private kindOf(partId: string): McuKind | undefined {
    const el = this.c.parts.find((p) => p.id === partId);
    const kind = el && PART[el.type].sim(el.p)[0]?.kind;
    return kind && isMcuKind(kind) ? kind : undefined;
  }
  /** The emulated board of an MCU element (engine internals: the engine keeps every board in `state.arduinos`). */
  private board(comp: string): McuInternals | undefined {
    return (this.engine as unknown as { state: { arduinos: Map<string, McuInternals> } }).state.arduinos.get(comp);
  }

  /** Collects what the boards wrote to their serial ports since the last step. */
  private readSerial() {
    const add = (comp: string, text: string) => {
      if (!text) return;
      const id = comp.split('#')[0];
      text = this.debuggers.get(id)?.heard?.(text) ?? text;
      this.serial[id] = ((this.serial[id] ?? '') + text).slice(-SERIAL_KEEP);
      this.serialCount += text.length;
    };
    for (const [comp, text] of Object.entries(this.engine.drainSerialOutput())) add(comp, text);
    // MicroPython talks over USB (the REPL); the engine does not collect it, so it is read from the USB port here.
    for (const x of this.comps) {
      if (x.kind !== 'raspberry_pi_pico') continue;
      const mcu = this.board(x.id);
      if (!mcu?.cdc || mcu.cdc.onSerialData === mcu.tapped) continue;
      const reader = new ReplReader();
      // What it sent before (the engine keeps it to find the REPL prompts) counts too.
      add(x.id, reader.push(mcu._serialOut ?? ''));
      const engineOwn = mcu.cdc.onSerialData!;
      mcu.tapped = mcu.cdc.onSerialData = (buf) => (engineOwn(buf), add(x.id, reader.push(String.fromCharCode(...buf))));
    }
  }

  /** How the program set each I/O pin of a board: 'out-high', 'out-low', 'input', 'input-pullup' or 'input-pulldown'. */
  pinModes(partId: string): Record<string, string> {
    const mcu = this.board(`${partId}#0`);
    return Object.fromEntries((mcu?.ioPins ?? []).map((p) => [p, mcu!.pinDriveState?.(p) ?? 'input']));
  }

  /** Types text into a board's serial port (the serial monitor's Send). */
  sendSerial(partId: string, text: string) {
    const comp = `${partId}#0`;
    const x = this.comps.find((c) => c.id === comp);
    if (!x || !isMcuKind(x.kind)) return;
    // (Boards of the Pico's kind: the Pico, the Pico 2 and the STM32.)
    if (x.kind === 'raspberry_pi_pico') this.board(comp)?.send?.([...text].map((ch) => ch.charCodeAt(0) & 0xff));
    else this.engine.writeSerialInput(comp, text);
  }

  /** Empties a board's serial monitor. */
  clearSerial(partId: string) {
    delete this.serial[partId];
    this.serialCount++;
  }

  /** Starts again from time 0 with empty capacitors. */
  reset() {
    this.engine = new SimEngine();
    this.serial = {};
    this.serialCount++;
    this.t = 0;
    this.stats = {};
    this.sweeps.clear();
    this.angles.clear();
    this.modules.clear();
    this.cycles.clear();
    this.load(this.c);
  }

  /** The node of a cable's end. */
  private endNode(e: End, fallback: string) {
    return e.on ? (this.pinNode[e.on] ?? fallback) : fallback;
  }

  private nodeV(pin: string) {
    const list = this.nodes.get(this.pinNode[pin]);
    if (!list) return 0;
    return this.engine.netV[this.engine.getNetIdForPin(list[0][0], list[0][1])!] ?? 0;
  }

  /** The current state of the circuit: voltages, currents and the paths of the current dots. */
  read(): Result {
    const res = emptyResult();
    res.t = this.t;
    res.stats = this.stats;
    for (const [id, s] of this.sweeps) res.traces[id] = ((s.start >= 0 && s.window <= this.statWindow && s.whole) || s.data).map((d) => [...d]);
    res.status = Object.fromEntries([...this.sweeps].map(([id, s]) => [id, s.status]));
    const c = this.c;
    if (this.modules.size) {
      res.screens = Object.fromEntries([...this.modules].flatMap(([id, m]) => (m.module.screen ? [[id, m.module.screen()]] : [])));
      for (const [id, m] of this.modules) if (m.module.state) res.state[id] = m.module.state();
    }
    if (!this.live) {
      for (const k in this.pinPos) res.pinV[k] = 0;
      return res;
    }
    const { engine, comps, nodes, pinPos } = this;
    const I = engine.getElementI() as Record<string, number>;
    const V = (comp: string, pin: string) => engine.netV[engine.getNetIdForPin(comp, pin)!] ?? 0;
    // A logic output pulled away from its level by its load (output_sag) is a warning, not a broken part.
    for (const f of Object.values(engine.getFailures() as Record<string, { componentId: string; kind?: string; value?: number; limit?: number; message?: string }>))
      if (f.kind !== 'output_sag') {
        const id = f.componentId.split('#')[0];
        res.failed.add(id);
        (res.why ??= {})[id] ??= { kind: f.kind ?? '', value: f.value, limit: f.limit, message: f.message };
      }
    for (const [node, list] of nodes) res.v[node] = V(...list[0]);
    for (const k in pinPos) res.pinV[k] = res.v[this.pinNode[k]] ?? 0;

    // Transistor base current from Kirchhoff's law: whatever flows into the base node from other elements.
    // The engine only reports collector current. Several bases in one node share it in proportion to Ic;
    // an emitter feeding another base (Darlington) is resolved in a later pass.
    const kinds = Object.fromEntries(comps.map((x) => [x.id, x.kind]));
    const relays = comps.some((x) => x.kind === 'relay') ? engine.saveState().relays : undefined;
    /** Current into each engine pin of an element that is not a bipolar transistor, and the paths it takes [from, to, i]. */
    const flows = (comp: string): { into: Record<string, number>; paths: [string, string, number][] } => {
      const i = I[comp] ?? 0;
      const kind = kinds[comp];
      if (FETS.has(kind)) return { into: { d: i, g: 0, s: -i }, paths: [['d', 's', i]] };
      if (kind === 'relay') {
        // The engine reports the coil current; the closed contact's comes from the voltage across it.
        const side = relays?.get(comp)?.energized ? 'no' : 'nc';
        const ic = (V(comp, 'com') - V(comp, side)) / CONTACT_R;
        return { into: { coil_a: i, coil_b: -i, com: ic, no: 0, nc: 0, [side]: -ic }, paths: [['coil_a', 'coil_b', i], ['com', side, ic]] };
      }
      const [a, b] = KIND_PINS[kind];
      return { into: { [a]: i, [b]: -i }, paths: [[a, b, i]] };
    };
    const ibOf: Record<string, number> = {};
    const known = (comp: string, pin: string): number | undefined => {
      const i = I[comp] ?? 0;
      if (CHIP_INPUTS[kinds[comp]]?.has(pin)) return 0; // a logic input draws no current
      if (ICS.has(kinds[comp])) return undefined;
      if (!isBjt(kinds[comp])) return flows(comp).into[pin];
      if (pin === 'c') return i;
      if (!(comp in ibOf)) return undefined;
      return pin === 'b' ? ibOf[comp] : -i - ibOf[comp];
    };
    const bjtBase = new Map(comps.filter((x) => isBjt(x.kind)).map((x) => [x.id, [...nodes].find(([, l]) => l.some(([c, p]) => c === x.id && p === 'b'))![0]]));
    for (let pass = 0; pass < bjtBase.size; pass++)
      for (const [id, node] of bjtBase) {
        if (id in ibOf) continue;
        const list = nodes.get(node)!;
        const bases = list.filter(([c, p]) => isBjt(kinds[c]) && p === 'b').map(([c]) => c);
        if (list.some(([c, p]) => known(c, p) === undefined && !(p === 'b' && isBjt(kinds[c])))) continue;
        const total = -list.reduce((s, [c, p]) => s + (known(c, p) ?? 0), 0);
        const icSum = bases.reduce((s, c) => s + Math.abs(I[c] ?? 0), 0);
        for (const c of bases) ibOf[c] = icSum > 1e-12 ? (total * Math.abs(I[c] ?? 0)) / icSum : total / bases.length;
      }

    // Chip pins: what the other elements of a node do not carry flows into the chip (shared if a chip has several
    // pins in one node).
    const icPinI = new Map<string, number>();
    for (const list of nodes.values()) {
      const ics = list.filter(([c, p]) => ICS.has(kinds[c]) && !CHIP_INPUTS[kinds[c]]?.has(p));
      const rest = list.reduce((s, [c, p]) => s + (known(c, p) ?? 0), 0);
      for (const [c, p] of ics) icPinI.set(`${c}.${p}`, -rest / ics.length);
    }

    // Currents into part pins (summed over the part's engine elements).
    // Nodes inside a part (imported parts) have no pin: no pin current and no current dots there.
    const addPin = (key: string, i: number) => key in pinPos && (res.pinI[key] = (res.pinI[key] ?? 0) + i);
    for (const inst of c.parts) {
      const els = fitted(c, inst) ? PART[inst.type].sim(inst.p) : [];
      res.partI[inst.id] = els.map((el, k) => {
        const id = `${inst.id}#${k}`;
        const at = (pin: string) => pinPos[`${inst.id}.${pin}`];
        const flow = PART[inst.type].flow?.[k];
        const seg = (a: string, b: string, i: number) =>
          (flow || (at(a) && at(b))) && res.segments.push(flow ? { d: flow, i, part: inst.id, el: k, transform: transformOf(inst) } : { d: line(at(a), at(b)), i, part: inst.id });
        // The on-board LED of the Pico and the Pico 2 (GP25) is not on a header pin: the board's emulator says how the program set it.
        if (el.kind === 'raspberry_pi_pico' || el.kind === 'raspberry_pi_pico2') res.state[inst.id] = { ...res.state[inst.id], led: this.board(id)?.pinDriveState?.('gp25') === 'out-high' ? 1 : 0 };
        // The NUCLEO's green LED (LD4) is on PA5 = D13.
        if (el.kind === 'nucleo_g0b1re') res.state[inst.id] = { ...res.state[inst.id], led: this.board(id)?.pinDriveState?.('pa5') === 'out-high' ? 1 : 0 };
        if (el.kind in FPGA_PINS) res.state[inst.id] = { ...res.state[inst.id], led: this.board(id)?.glow ?? 0 };
        if (ICS.has(el.kind)) {
          el.pins.forEach((pin, j) => pin && pin[0] !== '~' && addPin(`${inst.id}.${pin}`, icPinI.get(`${id}.${KIND_PINS[el.kind][j]}`) ?? 0));
          return I[id] ?? 0;
        }
        if (isBjt(el.kind)) {
          const [c_, b, e] = el.pins;
          const ic = I[id] ?? 0;
          const ib = ibOf[id] ?? 0;
          addPin(`${inst.id}.${c_}`, ic);
          addPin(`${inst.id}.${b}`, ib);
          addPin(`${inst.id}.${e}`, -ic - ib);
          seg(c_, e, ic);
          seg(b, e, ib);
          return ic;
        }
        // Engine pin names to the part's pins.
        const names = KIND_PINS[el.kind];
        const mine = (n: string) => el.pins[names.indexOf(n)];
        const { into, paths } = flows(id);
        names.forEach((n, j) => addPin(`${inst.id}.${el.pins[j]}`, into[n]));
        for (const [a, b, i] of paths) seg(mine(a), mine(b), i);
        const st: Record<string, number> | undefined =
          el.kind === 'relay' ? { on: relays?.get(id)?.energized ? 1 : 0 }
          : el.kind === 'dc_motor' ? { omega: engine.getMotorState(id)?.omega ?? 0, angle: this.angles.get(id) ?? 0 }
          : el.kind === 'buzzer' ? { sounding: engine.getIcState(id)?.sounding && (I[id] ?? 0) > 0 ? 1 : 0 } // silent when reversed
          : el.kind === 'speaker' ? { sounding: engine.getIcState(id)?.sounding ? 1 : 0 }
          : undefined;
        if (st && !this.modules.has(inst.id)) res.state[inst.id] = { ...res.state[inst.id], ...st };
        return I[id] ?? 0;
      });
    }

    // Cables, and the copper: what flows out of the parts' pins and the cables at each pad runs through the tracks.
    const into: Record<string, number> = {};
    for (const k in res.pinI) into[k] = -res.pinI[k];
    for (const w of c.wires) {
      const i = I[`w:${w.id}`] ?? 0;
      res.wireI[w.id] = i;
      if (w.a.on) into[w.a.on] = (into[w.a.on] ?? 0) - i;
      if (w.b.on) into[w.b.on] = (into[w.b.on] ?? 0) + i;
      res.segments.push({ d: line(w.a, w.b), i, wire: w.id });
    }
    if (this.copper)
      for (const f of trackFlows(this.copper, into)) {
        if (Math.abs(f.i) >= Math.abs(res.trackI[f.track] ?? 0)) res.trackI[f.track] = f.i;
        res.trackV[f.track] = (res.trackV[f.track] ?? 0) + Math.abs(f.i) * resistance(f);
        if (f.i) res.segments.push({ d: line(f.a, f.b), i: f.i, track: f.track });
      }
    return res;
  }
}

/** The circuit after `time` seconds from power-on (steady state for circuits without slow parts). */
export function simulate(c: Circuit, time = 0.01): Result {
  const sim = new Sim();
  sim.load(c);
  sim.advance(time, 10_000);
  return sim.read();
}
