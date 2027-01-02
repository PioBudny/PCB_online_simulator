import { lang, tr } from './i18n';
import type { Mend } from './mend';
import { pinPositions, type Circuit, type PartInst, type Pt } from './circuit';
import { e12Above, forward, ledResistor, wiringHints, type WiringHints } from './hints';
import { LIKE } from './parts/discretes';
import { modelOf } from './parts/models';
import { PART } from './parts';
import { lowestSupply } from './parts/sensor';
import { nameOf, pinText } from './parts/names';
import { ohm, si } from './parts/format';
import { circuitNets } from './nets';
import { wattsOf } from './pcb/footprints';
import type { Result } from './simulate';
import { GATE_SHOWN, SHOWN, STAGES, hertz, oscillators } from './crystal';

/** A diagnostic: what happened and why (`text`), and what to change (`fix`). `part` is the part it is about (shown in its hover tip),
 *  `wire` the cable, `track` the track, via or area it is about, `at` the spot on the board. */
export type Msg = { track?: string; rule?: string; level: 'error' | 'warn' | 'info'; text: string; fix?: string; part?: string; wire?: string; at?: Pt; /** Turning this part round (`swapLegs`) puts it right. */ swap?: string; /** What one click does about it (mend.ts). */ mend?: Mend };

/** A resistor with this many times its rated power burns: it is drawn scorched (the simulation keeps its resistance). */
const BURNS = 4;
const power = (c: Circuit, r: Result, id: string) => {
  const inst = c.parts.find((p) => p.id === id);
  const i = r.partI[id]?.[0] ?? 0;
  return inst?.type === 'resistor' ? i * i * +inst.p.resistance : 0;
};

/** Parts drawn burnt in every view: the ones the simulation broke (LEDs) and resistors far over their rating. */
export function burnt(c: Circuit, r: Result): Set<string> {
  const out = new Set(r.failed);
  for (const inst of c.parts) if (inst.type === 'resistor' && power(c, r, inst.id) > BURNS * wattsOf(inst)) out.add(inst.id);
  return out;
}

/** A short reason why a part is drawn burnt (shown next to its mark), or '' if it is not. */
export function burnReason(c: Circuit, r: Result, id: string): string {
  const watts = power(c, r, id);
  const rated = wattsOf(c.parts.find((p) => p.id === id) ?? {});
  if (watts > BURNS * rated) return `${si(watts, 'W')} > ${si(rated, 'W')}`;
  const f = r.why?.[id];
  if (!r.failed.has(id)) return '';
  if (!f) return tr('overloaded');
  const n = (x: number | undefined, unit: string) => (x === undefined ? '' : si(Math.abs(x), unit));
  if (f.kind === 'led_failed') return f.value !== undefined ? `${n(f.value, 'A')} > ${n(f.limit, 'A') || tr('its limit')}` : tr('too much current');
  if (f.kind === 'supply_overvoltage') return f.value !== undefined ? tr`supply ${n(f.value, 'V')} > ${n(f.limit, 'V') || tr('its maximum')}` : tr('supply too high');
  if (f.kind === 'resistor_overload') return f.value !== undefined ? `${n(f.value, 'W')} > ${n(f.limit, 'W')}` : tr('overloaded');
  if (f.kind === 'fuse_tripped') return tr('fuse blown');
  return f.message ? tr(f.message) : tr('overloaded');
}

const TWO_LEGS = new Set(['resistor', 'led', 'irled', 'diode', 'zener', 'ldr', 'capacitor', 'film', 'inductor', 'fuse', 'ptc', 'speaker', 'electrolytic', 'schottky', 'thermistor', 'buzzer', 'motor', 'reed', 'button2', 'diode3a', 'zener1w', 'tvs', 'diac', 'varistor', 'photodiode', 'phototransistor', 'solar', 'lamp', 'supercap']);
/** Diodes that can catch a coil's voltage spike. */
const DIODES = new Set(['diode', 'schottky', 'zener', 'zener1w', 'diode3a', 'tvs']);
const SWITCHES = new Set(['transistor', 'pnp', 'mosfet', 'pmos']);
/** The basic type a part type is another package or pin order of. */
const kin = (type: string) => (PART[type]?.imported ? type : LIKE[type] ?? type);
/** Bipolar transistors (with a pin `b`). */
const isBipolar = (type: string) => kin(type) === 'transistor' || kin(type) === 'pnp';
/** The resistance that keeps a resistor under its rated power at the voltage it has now. */
const cooler = (inst: PartInst, i: number) => e12Above((i * +inst.p.resistance) ** 2 / wattsOf(inst));
const amps = (i: number) => si(Math.abs(i), 'A');

/** The highest voltage between two nodes of the circuit now. */
const span = (r: Result) => Math.max(0, ...Object.values(r.v)) - Math.min(0, ...Object.values(r.v));
/** The same as a change: the resistor in series gets the value. */
function ledMend(led: PartInst, volts: number, series?: PartInst, reset = false): { mend?: Mend } {
  const vf = forward(led), r = ledResistor(Math.max(volts, vf), vf);
  return series && +series.p.resistance < r ? { mend: { kind: 'set', part: series.id, p: { resistance: r }, reset } } : {};
}
/** What to do about an LED with too much current: the resistor to change, or the one to add. */
function ledFix(led: PartInst, volts: number, series?: PartInst) {
  const vf = forward(led);
  const v = Math.max(volts, vf);
  const add = ledResistor(v, vf);
  const why = `(${si(v, 'V')} − ${si(vf, 'V')}) / 15 mA ≈ ${ohm(add)}`;
  return series && +series.p.resistance < add ? tr`Change ${series.id} from ${ohm(+series.p.resistance)} to ${ohm(add)}: ${why}.` : tr`Put a ${ohm(add)} resistor in series with the LED: ${why}.`;
}

/** Everything wrong with the circuit now. `wiring`: what follows from the wiring alone (see hints.ts); pass it in
 *  where the same circuit is diagnosed again and again. */
export function diagnose(c: Circuit, r: Result, wiring: WiringHints = wiringHints(c)): Msg[] {
  const out: Msg[] = [...wiring.msgs];
  let nets: ReturnType<typeof circuitNets> | undefined;
  for (const inst of c.parts) {
    const def = PART[inst.type];
    const pins = pinPositions(inst);
    const name = `${nameOf(def)} (${inst.id})`;
    if (TWO_LEGS.has(inst.type)) {
      const [a, b] = def.pins.map((p) => (nets ??= circuitNets(c)).get(`${inst.id}.${p.id}`));
      if (a === b) out.push({ part: inst.id, level: 'warn', at: pins[0], text: tr`${name}: both of its legs are on the same net, so current bypasses the part.`, fix: tr('Take one of them off that net.') });
    }

    const i = r.partI[inst.id]?.[0] ?? 0;
    const v = (pin: string) => r.pinV[`${inst.id}.${pin}`] ?? 0;
    if (inst.type === 'irled' && r.failed.has(inst.id))
      out.push({ part: inst.id, level: 'error', at: pins[0], text: tr`${name} burnt out from too much current (${burnReason(c, r, inst.id)}; rated 100 mA).`, fix: `${ledFix(inst, wiring.top || span(r), wiring.series.get(inst.id))} ${tr('Then Reset the simulation.')}`, ...ledMend(inst, wiring.top || span(r), wiring.series.get(inst.id), true) });
    else if (inst.type === 'led') {
      if (r.failed.has(inst.id))
        out.push({ part: inst.id, level: 'error', at: pins[0], text: tr`${name} burnt out from too much current (${burnReason(c, r, inst.id)}; rated 20 mA).`, fix: `${ledFix(inst, wiring.top || span(r), wiring.series.get(inst.id))} ${tr('Then Reset the simulation.')}`, ...ledMend(inst, wiring.top || span(r), wiring.series.get(inst.id), true) });
      else if (i > 0.03)
        out.push({ part: inst.id, level: 'warn', at: pins[0], text: tr`${name}: ${amps(i)} flows, but the LED is rated for about 20 mA.`, fix: ledFix(inst, wiring.top || span(r), wiring.series.get(inst.id)), ...ledMend(inst, wiring.top || span(r), wiring.series.get(inst.id), false) });
      else if (v('k') - v('a') > 1)
        out.push({ part: inst.id, level: 'info', at: pins[0], text: tr`${name} is reversed and does not light.`, fix: tr('Its plus leg (anode) must be on the side of the battery’s plus. Use “Swap its legs” here or in its window (right-click); turning it with R takes its tracks along.'), swap: inst.id });
    }
    if ((inst.type === 'rgbled' || inst.type === 'seg7') && r.failed.has(inst.id))
      out.push({ part: inst.id, level: 'error', at: pins[0], text: tr`${name} burnt out: one of its LEDs got too much current (${burnReason(c, r, inst.id)}).`, fix: tr('Give every color or segment its own resistor (330 Ω–1 kΩ), then Reset the simulation.') });
    else if (inst.type !== 'led' && inst.type !== 'irled' && r.failed.has(inst.id)) {
      const f = r.why?.[inst.id];
      const what = f?.kind === 'supply_overvoltage' ? tr('its supply voltage is above its maximum') : f?.kind === 'fuse_tripped' ? tr('its fuse blew') : tr('it was overloaded');
      out.push({ part: inst.id, level: 'error', at: pins[0], text: tr`${name} is broken: ${what} (${burnReason(c, r, inst.id)}).${f?.message && lang() === 'en' ? ` ${f.message}` : ''}`, fix: f?.kind === 'supply_overvoltage' ? tr`Use a lower supply voltage${f.limit ? tr` (at most ${si(f.limit, 'V')})` : ''} or a regulator, then Reset the simulation.` : tr('Fix the cause, then Reset the simulation.') });
    }
    if (inst.type === 'relay') {
      // A transistor switching the coil needs a diode across it, or the coil's spike at switch-off can kill it.
      const n = (nets ??= circuitNets(c));
      const coil = [n.get(`${inst.id}.a`), n.get(`${inst.id}.b`)];
      const switched = (net?: string) => c.parts.some((o) => SWITCHES.has(kin(o.type)) && PART[o.type].pins.some((q) => n.get(`${o.id}.${q.id}`) === net));
      const across = (o: { id: string }) => [n.get(`${o.id}.a`), n.get(`${o.id}.k`)].sort().join() === [...coil].sort().join();
      if (coil[0] !== coil[1] && coil.some(switched) && !c.parts.some((o) => DIODES.has(o.type) && across(o)))
        out.push({ part: inst.id, level: 'warn', at: pins[0], text: tr`${name}: no diode across the coil. When the transistor switches the coil off, the coil's current makes a voltage spike of tens of volts that can destroy the transistor.`, fix: tr('Put a 1N4148 across the coil, cathode (band) to the + side.') });
    }
    if (inst.type === 'buzzer' && v('n') - v('p') > 1)
      out.push({ part: inst.id, level: 'info', at: pins[0], text: tr`${name} is reversed and stays silent.`, fix: tr("Its + leg (the longer one, marked + on top) must face the battery's plus.") });
    if (wiring.shorted.has(inst.id) || ((inst.type === 'battery' || inst.type === 'cells') && Math.abs(i) > 1)) {
      // The board wire that carries the most current is the likely culprit (the battery's own leads carry it all).
      const hot = c.wires.filter((w) => w.a.pad && w.b.pad).reduce<string | undefined>((best, w) => (Math.abs(r.wireI[w.id] ?? 0) > Math.abs(best ? (r.wireI[best] ?? 0) : inst.type === 'battery' ? 0.5 : 0.01) ? w.id : best), undefined);
      out.push({ part: inst.id, ...(hot && { wire: hot }), level: 'error', at: pins[0], text: tr`${inst.type === 'battery' ? tr('Battery') : name} short circuit! ${amps(i)} flows straight from + to − around the parts.`, fix: hot ? tr('Remove the wire that carries the most current (picking this in the ⚠ list selects it).') : tr('Look for a wire or a place in the copper that joins + and −.') });
    } else if (inst.type === 'psu' && +inst.p.iLimit && Math.abs(i) >= 0.98 * +inst.p.iLimit)
      out.push({ part: inst.id, level: 'warn', at: pins[0], text: tr`${name} is at its current limit (${amps(+inst.p.iLimit)}), so its voltage dropped to ${si(v('pos') - v('neg'), 'V')}.`, fix: tr('Look for a part that takes too much current (a missing resistor, a short), or raise the limit.') });
    if (inst.type === 'electrolytic' && v('neg') - v('pos') > 1)
      out.push({ part: inst.id, level: 'warn', at: pins[0], text: tr`${name} is reversed: ${si(v('neg') - v('pos'), 'V')} the wrong way round. A real one heats up and can burst.`, fix: tr('Turn it round: the leg on the side with the stripe goes to −.'), swap: inst.id });
    const supply = wiring.supply.get(inst.id);
    if (supply && v(supply[1]) - v(supply[0]) > 0.5)
      out.push({ part: inst.id, level: 'error', at: pins[0], text: tr`${name}: + and − of its supply are swapped. A real chip would be destroyed.`, fix: tr('Swap the two supply wires.') });
    if (inst.type === 'pico' || inst.type === 'pico2' || inst.type === 'tinyfpga') {
      // The RP2350's digital pins stand 5.5 V (datasheet 14.9.1), its analog ones (GP26–GP28) only its supply.
      const limit = (id: string) => (inst.type === 'pico2' && !/^gp2[678]$/.test(id) ? 5.5 : 3.7);
      // (The pull-ups inside a character LCD are weak: a pin on nothing else but its inputs is safe.)
      const others = (id: string) => {
        const net = nets!.get(`${inst.id}.${id}`);
        return c.parts.flatMap((o) => (o.id === inst.id ? [] : PART[o.type].pins.filter((p) => nets!.get(`${o.id}.${p.id}`) === net).map((p) => `${o.type}.${p.id}`)));
      };
      const weak = (id: string) => c.parts.some((o) => o.type === 'lcd') && (nets ??= circuitNets(c)) && others(id).every((p) => /^lcd\.(rs|rw|e|d\d)$/.test(p));
      const high = def.pins.filter((p) => /^(gp|pin_)\d+$/.test(p.id) && v(p.id) > limit(p.id) && !weak(p.id));
      if (high.length)
        out.push({ part: inst.id, level: 'error', at: pins[0], text: tr`${name}: ${si(v(high[0].id), 'V')} on ${high.map((p) => p.id.toUpperCase()).join(', ')}, but ${limit(high[0].id) > 5 ? tr('its digital pins take at most 5.5 V') : inst.type === 'pico2' ? tr('its analog pins take at most 3.3 V') : tr('its pins take at most 3.3 V')}. A real board would be damaged.`, fix: tr('Power that part of the circuit from the 3V3 pin, or lower the voltage with a divider (10 kΩ and 20 kΩ).') });
    }
    if (inst.type === 'lcd' && v('vdd') - v('vss') > 2.7) {
      if (v('rw') - v('vss') > 2)
        out.push({ part: inst.id, level: 'warn', at: pins[4], text: tr`${name}: R/W is high, so the display ignores what the program writes.`, fix: tr('Connect R/W to −.') });
      if (v('vdd') - v('vo') < 3)
        out.push({ part: inst.id, level: 'info', at: pins[2], text: tr`${name}: the contrast is too low to see the characters (${si(v('vo') - v('vss'), 'V')} on V0).`, fix: tr('Turn the contrast potentiometer until V0 has about 0.5 V, or connect V0 to − through a 1 kΩ resistor.') });
    }
    const least = def.module?.least?.(inst.p) ?? lowestSupply(inst.type, inst.p);
    if (least !== undefined) {
      const [plus, minus] = def.module!.supply, supply = v(plus) - v(minus);
      if (supply > 0.5 && supply < least)
        out.push({ part: inst.id, level: 'warn', at: pins[0], text: tr`${name}: it needs at least ${si(least, 'V')} and has ${si(supply, 'V')}, so it does not work.`, fix: tr('Connect its + pin to a higher voltage (5 V: the 5V pin of the Nano and the NUCLEO, VBUS of the Pico).') });
      if ((inst.type === 'bmp280' || inst.type === 'bme280') && supply > 3.7)
        out.push({ part: inst.id, level: 'error', at: pins[0], text: tr`${name}: its supply is ${si(supply, 'V')}, but it takes at most 3.6 V. A real sensor would be damaged.`, fix: tr('Connect VCC to the 3V3 pin of the board.') });
      if (inst.type === 'oled_ws' && inst.p.model === '0.96inch OLED' && supply > 3.7)
        out.push({ part: inst.id, level: 'warn', at: pins[0], text: tr`${name}: its supply is ${si(supply, 'V')}, but its maker gives 3.3 V.`, fix: tr('Connect VCC to the 3V3 pin of the board.') });
      // (Not when a board has the pin: its program may be about to let it go.)
      const byBoard = () => {
        const net = (nets ??= circuitNets(c)).get(`${inst.id}.rst`);
        return c.parts.some((o) => /^(nano|pico2?|nucleo|tinyfpga)$/.test(o.type) && PART[o.type].pins.some((p) => nets!.get(`${o.id}.${p.id}`) === net));
      };
      if (supply >= least && r.state[inst.id]?.held && !byBoard())
        out.push({ part: inst.id, level: 'info', at: pinPositions(inst).find((p) => p.id === 'rst'), text: tr`${name}: its reset pin is low, so it stays dark.`, fix: tr('Connect the reset pin to the pin of the board that the program uses for it, or to +.') });
      if (supply >= least && r.state[inst.id]?.pulled === 0)
        out.push({ part: inst.id, level: 'warn', at: pins[1], text: tr`${name}: its data wire has no pull-up resistor, so the board hears nothing.`, fix: tr('Put a 4.7 kΩ resistor between the data wire and +.') });
    }
    if (inst.type === 'crystal') {
      const net = (nets ??= circuitNets(c)), f = si(hertz(inst.p), 'Hz');
      const osc = oscillators(c, (pin) => net.get(pin)).find((o) => o.crystal === inst.id);
      const fast = osc?.counter ? Object.keys(STAGES).filter((pin) => osc.f / 2 ** STAGES[pin] > SHOWN && [...net].some(([q, n]) => n === net.get(`${osc.chip}.${pin}`) && !q.startsWith('n:') && q !== `${osc.chip}.${pin}`)) : [];
      if (!osc)
        out.push({ part: inst.id, level: 'info', at: pins[0], text: tr`${name} does nothing yet: no chip keeps it vibrating.`, fix: tr('Connect its legs to pins 10 and 11 of a CD4060, or to the input and the output of an inverter (CD4069, 74HC04). Microcontroller boards have their own crystal.') });
      else if (!osc.counter && osc.f > GATE_SHOWN)
        out.push({ part: inst.id, level: 'warn', at: pins[0], text: tr`${name}: ${f} on a gate is too fast to be shown here, so the gate gets no clock.`, fix: tr('Take the 32.768 kHz crystal, or a CD4060, which divides the clock.') });
      else if (fast.length)
        out.push({ part: inst.id, level: 'warn', at: pins[0], text: tr`${name}: pin ${fast.join(', ')} of the CD4060 changes too fast to be shown here.`, fix: tr('Take an output that divides more, such as Q14 (pin 3).') });
      else if (!osc.across)
        out.push({ part: inst.id, level: 'info', at: pins[0], text: tr`${name} works here, but a real one does not start without a resistor beside it.`, fix: tr('Put a 10 MΩ resistor across its legs, and a 22 pF capacitor from each leg to −.') });
    }
    const max = modelOf(def, inst.p)?.max?.amps;
    // The base takes a tenth of the collector current, 50 mA at least.
    if (isBipolar(inst.type) && Math.abs(r.pinI[`${inst.id}.b`] ?? 0) > Math.max(0.05, (max ?? 0) / 10))
      out.push({ part: inst.id, level: 'warn', at: pins[0], text: tr`${name}: ${amps(r.pinI[`${inst.id}.b`])} flows into its base, which can destroy it.`, fix: tr('Put a resistor of 1 kΩ to 10 kΩ in series with the base.') });
    const watts = power(c, r, inst.id);
    const rated = wattsOf(inst);
    if (watts > BURNS * rated)
      out.push({ part: inst.id, level: 'error', at: pins[0], text: tr`${name} is burning: ${si(watts, 'W')}, rated ${si(rated, 'W')}.`, fix: tr`Use at least ${ohm(cooler(inst, i))}.`, mend: { kind: 'set', part: inst.id, p: { resistance: cooler(inst, i) }, reset: true } });
    else if (watts > rated)
      out.push({ part: inst.id, level: 'warn', at: pins[0], text: tr`${name} is overheating: ${si(watts, 'W')}, rated ${si(rated, 'W')}.`, fix: tr`Use at least ${ohm(cooler(inst, i))}.`, mend: { kind: 'set', part: inst.id, p: { resistance: cooler(inst, i) } } });
    const limit = max ?? 0.1;
    if (isBipolar(inst.type) && Math.abs(i) > limit)
      out.push({ part: inst.id, level: 'warn', at: pins[0], text: tr`${name}: collector current ${amps(i)} exceeds the transistor's ${amps(limit)} limit.`, fix: tr('Use a larger load resistance, or a stronger transistor (2N2222, a MOSFET).') });
  }
  return out;
}
