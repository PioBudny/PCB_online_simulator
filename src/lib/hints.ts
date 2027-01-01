// Hints that follow from the wiring alone: why a part can not work (no supply, a circuit that is not closed, a chip
// without power, a floating input) and what to change. They are worked out once per circuit change (`wiringHints`);
// messages.ts adds the diagnostics that depend on the simulated voltages and currents.
import { oscillators } from './crystal';
import { tr } from './i18n';
import { getPartLibrary } from 'brownout';
import { pinPositions, type Circuit, type PartInst } from './circuit';
import { planLogic } from './levels';
import type { Msg } from './messages';
import { circuitNets, netOf } from './nets';
import { PART } from './parts';
import { nameOf, pinText } from './parts/names';
import { ohm } from './parts/format';
import { UID } from './parts/logic';
import type { SimElement } from './parts/types';
import { isMcuKind } from './mcu';
import { SERIES } from './units';

export type WiringHints = {
  msgs: Msg[];
  /** The resistor right next to an LED, with nothing else on their net (by LED id). */
  series: Map<string, PartInst>;
  /** Supply pins of each chip, + first (by part id). */
  supply: Map<string, [string, string]>;
  /** Sources with + and − on one net. */
  shorted: Set<string>;
  /** The highest voltage a source of the circuit is set to (0: no source). */
  top: number;
};

/** Current the suggested LED resistors are chosen for: bright enough, and under the usual 20 mA rating. */
const LED_CURRENT = 0.015;
/** An LED gets less than this through its resistor: too dim to see (A). */
const DIM = 2e-4;
/** Parts that do something visible or audible, so a circuit that is not closed is worth a note. */
const LOADS = new Set(['led', 'irled', 'rgbled', 'seg7', 'buzzer', 'speaker', 'motor', 'relay', 'lamp']);
/** Contacts: joined in the search whether open or closed now, as the circuit is right either way. */
const CONTACTS = new Set(['button', 'button2', 'switch', 'reed']);
const isSource = (e: SimElement) => /battery|psu|_gen$|_source$/.test(e.kind) || isMcuKind(e.kind);

/** The smallest E12 value that is at least `r` (give or take the 5 % tolerance). */
export function e12Above(r: number): number {
  const min = Math.max(1, r * 0.95);
  const decade = 10 ** Math.floor(Math.log10(min));
  const m = SERIES.E12.map((x) => x / SERIES.E12[0]).find((x) => x * decade >= min * 0.9999);
  return Math.round((m ?? 10) * decade * 100) / 100;
}
/** A series resistor for an LED on `volts` (forward voltage `vf`). */
export const ledResistor = (volts: number, vf = 2) => e12Above(Math.max(47, (volts - vf) / LED_CURRENT));
export const forward = (inst: PartInst) => +(PART[inst.type].sim(inst.p)[0]?.params.vf ?? 2);

/** Supply pins of a chip element: [+, −] as pin ids of the part. */
function supplyPins(e: SimElement): [string, string] | undefined {
  if (e.kind === 'linear_reg') return [e.pins[0], e.pins[1]];
  if (isMcuKind(e.kind)) return undefined; // powered from USB
  const id = e.uid ?? UID[e.kind] ?? e.kind;
  const layout = getPartLibrary().find((p) => p.uid === id)?.pin_layout ?? [];
  const pin = (f: string) => e.pins[layout.findIndex((p) => p.function === f)];
  const [plus, minus] = [pin('vcc'), pin('gnd')];
  return plus && minus && plus[0] !== '~' && minus[0] !== '~' ? [plus, minus] : undefined;
}

/** What each part joins inside: groups of pins a current can pass between. */
function groupsOf(inst: PartInst, els: SimElement[]): string[][] {
  if (CONTACTS.has(inst.type) || !els.length)
    return CONTACTS.has(inst.type) || PART[inst.type].group === 'Sources' ? [PART[inst.type].pins.map((p) => p.id)] : [];
  return els.flatMap((e) => {
    const pins = e.pins.filter(Boolean);
    return e.kind === 'relay' ? [pins.slice(0, 2), pins.slice(2)] : [pins];
  });
}

export function wiringHints(c: Circuit): WiringHints {
  const nets = circuitNets(c);
  const msgs: Msg[] = [];
  const out: WiringHints = { msgs, series: new Map(), supply: new Map(), shorted: new Set(), top: 0 };
  const sims = new Map(c.parts.map((p) => [p.id, PART[p.type].sim(p.p)]));
  const net = (id: string, pin: string) => (pin[0] === '~' ? `${id}${pin}` : netOf(nets, `${id}.${pin}`));
  const name = (p: PartInst) => `${nameOf(PART[p.type])} (${p.id})`;

  /** A pin as the messages call it: `pin 8 (VCC)` on a chip, `"cathode (−, shorter leg)"` elsewhere. */
  const pinName = (inst: PartInst, id: string) => {
    const full = PART[inst.type].pins.find((p) => p.id === id)?.name ?? id;
    return /^\d+$/.test(id) ? tr`pin ${id} (${full.replace(/^pin \d+: /, '').split(' (')[0]})` : `"${pinText(PART[inst.type], full)}"`;
  };

  // The circuit as a graph: nets, joined by what conducts between them.
  type Edge = { part: string; nets: string[] };
  const at = new Map<string, Edge[]>();
  const sources = new Map<string, Set<string>>(); // net → the sources on it
  let top = 0; // the highest supply voltage
  for (const inst of c.parts) {
    const els = sims.get(inst.id)!;
    for (const g of groupsOf(inst, els)) {
      const edge = { part: inst.id, nets: [...new Set(g.map((p) => net(inst.id, p)))] };
      for (const n of edge.nets) (at.get(n) ?? at.set(n, []).get(n)!).push(edge);
    }
    // (A meter's own test source does not power anything.)
    const feeds = inst.type === 'multimeter' ? [] : els.filter(isSource);
    for (const e of feeds) top = Math.max(top, isMcuKind(e.kind) ? 5 : Math.abs(+(e.params.voltage ?? e.params.amplitude ?? 0)) + Math.abs(+(e.params.offset ?? 0)));
    const pins = feeds.length ? feeds.flatMap((e) => e.pins.filter(Boolean)) : PART[inst.type].group === 'Sources' ? PART[inst.type].pins.map((p) => p.id) : [];
    for (const p of pins) (sources.get(net(inst.id, p)) ?? sources.set(net(inst.id, p), new Set()).get(net(inst.id, p))!).add(inst.id);
    if (PART[inst.type].group === 'Sources' && pins.length === 2 && net(inst.id, pins[0]) === net(inst.id, pins[1])) out.shorted.add(inst.id);
  }
  out.top = top;
  /** Every net reached from `from` without passing through the parts `without`. */
  const reach = (from: string, ...without: string[]) => {
    const seen = new Set([from]);
    for (const n of seen) for (const e of at.get(n) ?? []) if (!without.includes(e.part)) for (const m of e.nets) seen.add(m);
    return seen;
  };
  const fed = (side: Set<string>) => [...side].some((n) => sources.has(n));

  // Where a path ends: nets with a single pin on them.
  const pinsOn = new Map<string, string[]>();
  for (const inst of c.parts) for (const p of PART[inst.type].pins) if (!p.same) (pinsOn.get(net(inst.id, p.id)) ?? pinsOn.set(net(inst.id, p.id), []).get(net(inst.id, p.id))!).push(`${inst.id}.${p.id}`);
  const meters = c.parts.filter((p) => p.type === 'multimeter' && !sims.get(p.id)!.length);
  const feeders = [...new Set([...sources.values()].flatMap((s) => [...s]))];
  /** The ends of the supplies a net leads to, without going through a supply. */
  const poles = (from: string, without: string) => [...reach(from, without, ...feeders)].filter((n) => sources.has(n));
  /** Why the path from the leg on net `live` does not get back to the supply on the other side (`side`). */
  const deadEnd = (side: Set<string>, live: string, part: string): { text: string; fix: string } => {
    // A voltmeter in the way: it would lead to another end of the supply than the live leg does.
    const from = meters.length ? poles(live, part) : [];
    const meter = meters.find((m) => [['red', 'com'], ['com', 'red']].some(([p, q]) => side.has(net(m.id, p)) && poles(net(m.id, q), part).some((n) => !from.includes(n))));
    if (meter) return { text: tr` The path stops at ${name(meter)}, which lets no current through when it measures voltage.`, fix: tr('Connect the meter across the part and close the circuit with a wire, or set the meter to current (A).') };
    const ends = [...side].map((n) => pinsOn.get(n) ?? []).filter((l) => l.length === 1).map((l) => l[0].split('.'));
    const end = ends.length === 1 && c.parts.find((p) => p.id === ends[0][0]);
    if (!end) return { text: '', fix: c.pcb ? tr('Follow the tracks from that leg and add the missing connection.') : tr('Follow the wires from that leg and add the missing connection.') };
    const where = `${end.id}, ${pinName(end, ends[0][1])}`;
    return { text: tr` The path stops at ${where}: nothing else is connected there.`, fix: c.pcb ? tr`Draw a track from ${where} to the rest of the circuit.` : tr`Wire ${where} to the rest of the circuit.` };
  };

  let told = false;
  /** Said once, about the first part that needs power. */
  const noSupply = (inst: PartInst) => {
    if (!told) msgs.push({ part: inst.id, at: pinPositions(inst)[0], level: 'info', text: tr`${name(inst)} does not work: the circuit has no power supply.`, fix: tr('Add a battery or a power supply and connect its + and − to the circuit.') });
    told = true;
  };
  for (const inst of c.parts) {
    const pins = pinPositions(inst);
    const els = sims.get(inst.id)!;
    const about = { part: inst.id, at: pins[0] };
    if (LOADS.has(inst.type)) {
      const pairs = els.filter((e) => e.kind !== 'resistor').map((e) => e.pins.slice(0, 2)).filter(([a, b]) => net(inst.id, a) !== net(inst.id, b));
      const sides = pairs.map(([a, b]) => [reach(net(inst.id, a), inst.id), reach(net(inst.id, b), inst.id)]);
      const closed = sides.some(([a, b]) => a.has([...b][0]) && fed(a));
      if (pairs.length && !closed) {
        // The pair that got furthest: with one side on a supply, else any.
        const k = Math.max(0, sides.findIndex(([a, b]) => fed(a) || fed(b)));
        const [a, b] = sides[k].map(fed);
        if (!sources.size) noSupply(inst);
        else if (a && b)
          msgs.push({ ...about, level: 'info', text: tr`${name(inst)} does not work: its legs are on two supplies that are not connected to each other, so no current can return.`, fix: tr('Connect the − (GND) of both supplies with a wire.') });
        else if (!a && !b)
          msgs.push({ ...about, level: 'info', text: tr`${name(inst)} does not work: it is not connected to a power supply.`, fix: tr('Connect one side to + (through a resistor if it is an LED) and the other to −.') });
        else {
          const end = deadEnd(sides[k][a ? 1 : 0], net(inst.id, pairs[k][a ? 0 : 1]), inst.id);
          msgs.push({ ...about, level: 'info', text: tr`${name(inst)} does not work: the circuit is not closed at its leg ${pinName(inst, pairs[k][a ? 1 : 0])}.${end.text}`, fix: end.fix });
        }
      }
    }

    if (inst.type === 'led')
      for (const pin of ['a', 'k']) {
        const others = (at.get(net(inst.id, pin)) ?? []).filter((e) => e.part !== inst.id);
        const r = others.length === 1 && c.parts.find((p) => p.id === others[0].part);
        if (!r || r.type !== 'resistor') continue;
        out.series.set(inst.id, r);
        if (top && top / +r.p.resistance < DIM)
          msgs.push({ ...about, level: 'info', text: tr`${name(inst)} is too dim to see: ${r.id} (${ohm(+r.p.resistance)}) lets almost no current through.`, fix: tr`Change ${r.id} to about ${ohm(ledResistor(top, forward(inst)))}.`, mend: { kind: 'set', part: r.id, p: { resistance: ledResistor(top, forward(inst)) } } });
        break;
      }

    const supply = els.map(supplyPins).find(Boolean);
    if (supply) {
      out.supply.set(inst.id, supply);
      const ok = supply.map((p) => fed(reach(net(inst.id, p), inst.id)));
      const missing = supply.filter((_, k) => !ok[k]);
      const same = net(inst.id, supply[0]) === net(inst.id, supply[1]);
      if (!sources.size) noSupply(inst);
      else if (missing.length || same)
        msgs.push({ ...about, level: 'warn', text: tr`${name(inst)} has no power: ${same ? tr('both supply pins are on the same net') : missing.length > 1 ? tr`${pinName(inst, missing[0])} and ${pinName(inst, missing[1])} are not connected to the supply` : tr`${pinName(inst, missing[0])} is not connected to the supply`}.`, fix: tr`Connect ${pinName(inst, supply[0])} to + and ${pinName(inst, supply[1])} to −.` });
      if (missing.length || same || !sources.size) out.supply.delete(inst.id);
    }

    if (PART[inst.type].group === 'Sources' && !els.length && c.wires.some((w) => [w.a.on, w.b.on].some((o) => o?.startsWith(`${inst.id}.`))))
      msgs.push({ ...about, level: 'info', text: tr`${name(inst)}: the output is off, so the circuit gets no power from it.`, fix: tr('Switch it on with the buttons on its front panel.'), ...('power' in inst.p && { mend: { kind: 'set' as const, part: inst.id, p: { power: 1 } } }) });
  }

  // CMOS inputs that nothing drives, one message per chip (a chip without power has its own message).
  const plan = planLogic(c, nets);
  const floating = new Map<string, Set<string>>();
  const clocked = new Set(oscillators(c, (pin) => `${netOf(nets, pin)}`).map((o) => `${o.chip}.${o.input}`)); // (a crystal sets these)
  for (const p of plan.pins)
    if (p.role === 'in' && out.supply.has(p.chip) && /HC|4000|CMOS/i.test(p.family) && plan.floating.has(netOf(nets, p.key)) && !clocked.has(p.key))
      (floating.get(p.chip) ?? floating.set(p.chip, new Set()).get(p.chip)!).add(p.key.slice(p.chip.length + 1));
  for (const [id, pins] of floating) {
    const inst = c.parts.find((p) => p.id === id)!;
    const list = PART[inst.type].pins.filter((p) => pins.has(p.id)).map((p) => pinName(inst, p.id)).join(', ');
    msgs.push({ part: id, at: pinPositions(inst)[0], level: 'warn', text: pins.size > 1 ? tr`${name(inst)}: nothing sets the inputs ${list}, so the chip switches at random.` : tr`${name(inst)}: nothing sets the input ${list}, so the chip switches at random.`, fix: tr('Connect unused inputs to + or −. An input with a button also needs a 10 kΩ resistor to − (or to +, if the button goes to −).') });
  }
  return out;
}
