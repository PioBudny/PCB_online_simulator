// Logic levels of the circuit's nets, for the logic overlay (2D, 3D, schematic) and the logic analyzer pane.
//
// Every net (copper, cable, pin: see nets.ts) is HIGH, LOW, undefined (between the thresholds) or floating (Z). The
// thresholds come from the logic chips on the net: their inputs first, else their outputs. LS-TTL reads below 0.8 V
// as LOW and above 2.0 V as HIGH; HC and CMOS 4000 use 30 % and 70 % of the chip's own supply. A net without a logic
// chip uses the default (Settings.logicDefault): 5 V TTL levels or 30/70 % of the highest voltage in the circuit.
//
// Floating: a net nothing drives. `planLogic` walks from everything that sets a voltage (sources, chip outputs and
// supply pins, transistors and other active parts) along what conducts (wires, closed switches, resistors, diodes,
// coils); a used net it never reaches is floating, such as a logic input with nothing but an open button on it.
import { getPartLibrary } from 'brownout';
import type { Circuit } from './circuit';
import { nodesOf } from './nodes';
import { PART } from './parts';
import { CHIP_KINDS, UID } from './parts/logic';
import { circuitNets, netOf, type NetIndex } from './nets';
import type { Result } from './simulate';
import { KIND_PINS } from './simulate';

/** H = HIGH, L = LOW, X = undefined (between the thresholds), Z = floating (nothing drives the net). */
export type Level = 'H' | 'L' | 'X' | 'Z';
/** Thresholds of nets without a logic chip: TTL (0.8 V / 2.0 V) or 30/70 % of the highest voltage in the circuit. */
export type LogicDefault = 'ttl' | 'cmos';
export type Thresholds = { vil: number; vih: number; family: string };

export const LEVEL_NAMES: Record<Level, string> = { H: 'HIGH', L: 'LOW', X: 'undefined', Z: 'floating' };

/** Pin functions of the engine catalog that read a level, and ones that set it. */
const INPUTS = new Set(['input', 'clock', 'enable', 'reset', 'load']);
const DRIVES = new Set(['output', 'open_collector', 'tri_state', 'io', 'vcc', 'gnd', 'supply_pos', 'supply_neg']);
/** Engine elements that set a voltage on all their pins. */
const SOURCES = new Set(['battery_pack', 'bench_psu', 'signal_gen', 'voltage_source', 'clock_gen']);
/** Two-pin elements that conduct (a resistor only when it is not an open contact). */
const CONDUCT = new Set(['resistor', 'inductor', 'led', 'diode', 'zener_diode', 'schottky_diode', 'thermistor', 'buzzer', 'dc_motor', 'fuse', 'ptc_fuse', 'speaker']);
/** Analog chips: they set the voltage of their pins. */
const ANALOG = new Set(['ne555', 'lm358', 'lm393', 'linear_reg', 'cd4017', 'lm386', 'tl431', 'opamp_unit', 'bsource', 'vccs', 'vswitch', 'coupled_inductor', 'thyristor']);
/** A resistor at least this large is an open switch or contact. */
const OPEN = 1e8;

/** Thresholds of a logic family at a supply voltage. */
export function familyThresholds(family: string, supply: number): Thresholds {
  if (/TTL/i.test(family)) return { vil: 0.8, vih: 2, family: /^ACT/.test(family) ? '74ACT' : /HCT/.test(family) ? '74HCT' : 'LS-TTL' };
  const s = Math.max(0, supply);
  return { vil: 0.3 * s, vih: 0.7 * s, family: /4000/.test(family) ? 'CMOS 4000' : /^AC/.test(family) ? '74AC' : /HC/.test(family) ? '74HC' : family };
}

/** Thresholds of a net without a logic chip; `top` is the highest voltage in the circuit. */
export function defaultThresholds(d: LogicDefault, top: number): Thresholds {
  return d === 'ttl' ? { vil: 0.8, vih: 2, family: 'TTL (default)' } : { vil: 0.3 * top, vih: 0.7 * top, family: 'CMOS (default)' };
}

/** The level of a voltage (a net that is driven). At 0 V supply both thresholds are 0: everything reads LOW. */
export function classify(v: number, th: { vil: number; vih: number }): 'H' | 'L' | 'X' {
  return v <= th.vil ? 'L' : v >= th.vih ? 'H' : 'X';
}

/** A logic chip pin: `part.pin`, whether it reads or sets its net, its chip, family and supply pins (keys as below). */
export type ChipPin = { key: string; role: 'in' | 'out'; /** an output that always drives (not three-state or open collector) */ firm?: true; chip: string; family: string; vcc?: string; gnd?: string };

/** What does not change while the circuit stays the same: nets, chip pins by net, floating nets, and for each used
 *  net where its voltage is read (`v:<sim node>` or `p:<part.pin>`). */
export type LogicPlan = {
  nets: NetIndex;
  chipPins: Map<string, ChipPin[]>;
  pins: ChipPin[];
  floating: Set<string>;
  probe: Map<string, string>;
};

/** The catalog entry of a logic element (family and pin functions). */
function entry(kind: string, uid?: string) {
  const id = uid ?? UID[kind];
  return getPartLibrary().find((p) => p.uid === id);
}

export function planLogic(c: Circuit, nets: NetIndex = circuitNets(c)): LogicPlan {
  const nodes = nodesOf(c);
  const chipPins = new Map<string, ChipPin[]>();
  const pins: ChipPin[] = [];
  const seeds = new Set<string>();
  const edges = new Map<string, Set<string>>();
  const probe = new Map<string, string>();
  const link = (a: string, b: string) => {
    if (a === b) return;
    for (const [x, y] of [[a, b], [b, a]]) (edges.get(x) ?? edges.set(x, new Set()).get(x)!).add(y);
  };
  const used = new Set<string>();
  for (const inst of c.parts) {
    // The net of an element pin: a part pin's net, a node inside the part ('~x'), or nothing ('').
    const netOfPin = (pin: string) => (!pin ? undefined : pin[0] === '~' ? `${inst.id}${pin}` : netOf(nets, `${inst.id}.${pin}`));
    for (const p of PART[inst.type].pins) {
      const key = `${inst.id}.${p.id}`;
      const net = netOf(nets, key);
      used.add(net);
      if (!probe.has(net)) {
        probe.set(net, `v:${nodes.pin(key)}`);
      }
    }
    for (const el of PART[inst.type].sim(inst.p)) {
      const ns = el.pins.map(netOfPin);
      if (el.kind in CHIP_KINDS) {
        const layout = entry(el.kind, el.uid)?.pin_layout ?? [];
        const family = String(entry(el.kind, el.uid)?.electrical_specs?.logic_family ?? '');
        const fn = (j: number) => String(layout[j]?.function ?? '');
        const sup = (f: string) => {
          const j = layout.findIndex((p) => p.function === f);
          const pin = el.pins[j];
          return !pin ? undefined : pin[0] === '~' ? `v:${inst.id}${pin}` : `p:${inst.id}.${pin}`;
        };
        const [vcc, gnd] = [sup('vcc'), sup('gnd')];
        el.pins.forEach((pin, j) => {
          const net = ns[j];
          if (!net) return;
          if (DRIVES.has(fn(j))) seeds.add(net);
          const role = INPUTS.has(fn(j)) ? 'in' : fn(j) === 'output' || fn(j) === 'tri_state' || fn(j) === 'open_collector' ? 'out' : null;
          if (!role || pin[0] === '~') return;
          const cp: ChipPin = { key: `${inst.id}.${pin}`, role, chip: inst.id, family, vcc, gnd, ...(fn(j) === 'output' && { firm: true as const }) };
          pins.push(cp);
          (chipPins.get(net) ?? chipPins.set(net, []).get(net)!).push(cp);
        });
        continue;
      }
      if (SOURCES.has(el.kind)) ns.forEach((n) => n && seeds.add(n));
      else if (el.kind === 'capacitor') continue;
      else if (CONDUCT.has(el.kind)) {
        if (el.kind === 'resistor' && +(el.params.resistance ?? 0) >= OPEN) continue;
        if (ns[0] && ns[1]) link(ns[0], ns[1]);
      } else if (el.kind === 'relay') {
        const [a, b, com, no, nc] = ns;
        if (a && b) link(a, b);
        for (const x of [no, nc]) if (com && x) link(com, x);
      } else if (KIND_PINS[el.kind] && !/^bjt_|mos$|jfet$/.test(el.kind) && !ANALOG.has(el.kind)) {
        // Some other two-pin element: assume it conducts.
        const real = ns.filter(Boolean) as string[];
        for (const x of real.slice(1)) link(real[0], x);
      } else ns.forEach((n) => n && seeds.add(n)); // transistors and analog chips set their pins
    }
  }
  for (const w of c.wires) {
    const net = netOf(nets, `w:${w.id}`);
    used.add(net);
    if (!probe.has(net)) {
      probe.set(net, w.a.on ? `p:${w.a.on}` : `v:${net}`);
    }
  }
  const reached = new Set<string>();
  const todo = [...seeds];
  while (todo.length) {
    const n = todo.pop()!;
    if (reached.has(n)) continue;
    reached.add(n);
    for (const m of edges.get(n) ?? []) if (!reached.has(m)) todo.push(m);
  }
  const floating = new Set([...used].filter((n) => !reached.has(n)));
  return { nets, chipPins, pins, floating, probe };
}

/** One net's state: level, voltage and the thresholds it was read with. */
export type NetLevel = { level: Level; v: number; th: Thresholds };

/** Levels of every used net (by net key), with lookups for nodes, cables and pins. */
export class Levels {
  constructor(public plan: LogicPlan, public byNet: Map<string, NetLevel>) {}
  /** The state of the net of a node, a cable (`w:<id>`) or a pin (`part.pin`). */
  of(key: string): NetLevel | undefined {
    return this.byNet.get(netOf(this.plan.nets, key));
  }
  level(key: string): Level | undefined {
    return this.of(key)?.level;
  }
}

/** Voltage of a probe key (see LogicPlan.probe). */
const read = (r: Result, k: string | undefined) => (!k ? 0 : k[0] === 'v' ? (r.v[k.slice(2)] ?? 0) : (r.pinV[k.slice(2)] ?? 0));

/** Thresholds of a net now: its chips' inputs, else outputs, else the default. */
export function netThresholds(plan: LogicPlan, net: string, r: Result, dflt: LogicDefault, top = topVoltage(r)): Thresholds {
  const list = plan.chipPins.get(net) ?? [];
  const cp = list.find((p) => p.role === 'in') ?? list[0];
  return cp ? familyThresholds(cp.family, read(r, cp.vcc) - read(r, cp.gnd)) : defaultThresholds(dflt, top);
}

/** The highest voltage in the circuit (at least 0). */
export function topVoltage(r: Result) {
  let top = 0;
  for (const k in r.v) if (r.v[k] > top) top = r.v[k];
  return top;
}

export function logicLevels(plan: LogicPlan, r: Result, dflt: LogicDefault): Levels {
  const top = topVoltage(r);
  const out = new Map<string, NetLevel>();
  for (const [net, k] of plan.probe) {
    const v = read(r, k);
    const th = netThresholds(plan, net, r, dflt, top);
    out.set(net, { level: plan.floating.has(net) ? 'Z' : classify(v, th), v, th });
  }
  return new Levels(plan, out);
}

/** The net a scope or logic analyzer target is on (`n:part.pin`, `t:track`, `w:wire`, `p:part` = its first pin). */
export function targetNet(plan: LogicPlan, c: Circuit, t: string): string | undefined {
  const rest = t.slice(2);
  if (t.startsWith('n:')) return netOf(plan.nets, rest);
  if (t.startsWith('w:')) return netOf(plan.nets, `w:${rest}`);
  if (t.startsWith('t:')) {
    const node = nodesOf(c).copper(rest);
    return node && netOf(plan.nets, node);
  }
  const inst = c.parts.find((p) => p.id === rest);
  const pin = inst && PART[inst.type].pins[0];
  return pin && netOf(plan.nets, `${rest}.${pin.id}`);
}

/** Colors of the levels, as the voltage colors (Falstad): HIGH green, LOW gray, undefined amber, floating light gray.
 *  The same in both themes: they are drawn on the board, not on the page. */
export const LEVEL_COLORS: Record<Level, string> = { H: '#1f9d3a', L: '#5f6670', X: '#e0a800', Z: '#a7adb5' };
