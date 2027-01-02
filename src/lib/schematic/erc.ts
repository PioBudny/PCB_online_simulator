// Checks of a schematic by its drawing alone (KiCad calls them ERC): pins forgotten, supplies joined, outputs against each other,
// labels and ports that lead nowhere. What follows from the supply and the voltages is in hints.ts and messages.ts.
import type { Circuit } from '../circuit';
import { tr } from '../i18n';
import { planLogic } from '../levels';
import type { Msg } from '../messages';
import { PART } from '../parts';
import { pinText } from '../parts/names';
import { schNets, type Nets } from './netlist';
import { where } from './sheets';
import { schPins } from './symbols';
import type { Schematic } from './types';

/** Parts with pins that are left free as a rule: boards, connectors, sensors and instruments. */
const FREE = new Set(['Microcontrollers', 'FPGA', 'Connectors', 'Sensors', 'Outputs', 'Instruments']);
/** Parts of which one leg is often left: a potentiometer as a variable resistor, a switch that only switches on. */
const SPARE = new Set(['potentiometer', 'switch', 'relay', 'transformer', 'rgbled']);
/** Names of supplies, as people write them. */
const supply = (name: string) => /^([+-]?\d+(V\d*|\.\d+V)|[+-]?V(CC|DD|BAT|BUS|IN|SS|EE)\w*|[+-]\d+(\.\d+)?)$/i.test(name);

/** Pins that lead nowhere on purpose: those marked, and those a part calls not connected. */
const meant = (c: Circuit, id: string, pin: string) => !!c.sch?.nc?.includes(`${id}.${pin}`) || /^(nc|not connected)/i.test(pin) || /^(NC|not connected)/i.test(PART[c.parts.find((p) => p.id === id)?.type ?? '']?.pins.find((p) => p.id === pin)?.does ?? '');

/** Pins on the same net as each one, counted once. */
function pinsOn(c: Circuit, nets: Nets) {
  const on = new Map<string, string[]>();
  for (const p of c.parts) for (const pin of schPins(p.type)) { const r = `${p.id}.${pin}`, n = nets.get(r)!; on.set(n, [...(on.get(n) ?? []), r]); }
  return on;
}

export function ercMessages(c: Circuit): Msg[] {
  const s = c.sch, out: Msg[] = [];
  if (!s) return out;
  const nets = schNets(c, s), on = pinsOn(c, nets), wired = new Set(s.wires.flat()), name = (id: string, pin: string) => { const def = PART[c.parts.find((p) => p.id === id)!.type], text = def.pins.find((p) => p.id === pin)?.name ?? pin; return /^\d+$/.test(pin) ? pin : `"${pinText(def, text)}"`; };

  // Parts that are partly wired.
  for (const p of c.parts) {
    const def = PART[p.type], pins = schPins(p.type), used = pins.filter((q) => wired.has(`${p.id}.${q}`) || on.get(nets.get(`${p.id}.${q}`)!)!.length > 1);
    if (!used.length || used.length === pins.length || FREE.has(def.group) || SPARE.has(p.type) || def.module || def.program) continue;
    // On chips free outputs are usual; free inputs are not. (Those of the simulator's own chips are in hints.ts.)
    const left = pins.filter((q) => !used.includes(q) && !meant(c, p.id, q) && (pins.length < 5 || /^(input$|supply input)/.test(def.pins.find((r) => r.id === q)?.does ?? '')));
    if (left.length) out.push({ part: p.id, level: 'info', text: left.length > 1 ? tr`${p.id}: pins ${left.map((q) => name(p.id, q)).join(', ')} are connected to nothing.` : tr`${p.id}: pin ${name(p.id, left[0])} is connected to nothing.`, fix: tr('Wire it, or mark it as not connected on purpose: right-click the pin.'), mend: { kind: 'nc', pins: left.map((q) => `${p.id}.${q}`) } });
  }

  // Names of one net: two supplies, or a supply and ground.
  const named = new Map<string, Set<string>>();
  for (const q of s.power) { const mate = s.wires.find((w) => w.includes(`${q.id}.p`)), other = mate && (mate[0] === `${q.id}.p` ? mate[1] : mate[0]), n = other && (nets.get(other) ?? undefined); if (n && q.kind !== 'port') named.set(n, (named.get(n) ?? new Set()).add(q.kind === 'gnd' ? `gnd:${q.name}` : q.name)); }
  for (const [n, all] of named) {
    const ground = [...all].filter((x) => x.startsWith('gnd:')).map((x) => x.slice(4)), high = [...all].filter((x) => !x.startsWith('gnd:') && supply(x)), part = on.get(n)?.[0].split('.')[0];
    const [plus, minus] = [high[0], ground[0]];
    if (plus && minus) out.push({ part, level: 'error', text: tr`${plus} and ${minus} are joined: the supply is shorted.`, fix: tr('Take away the wire that joins them, or the label that does not belong there.') });
    else if (high.length > 1) out.push({ part, level: 'warn', text: tr`Two supplies are one net: ${high.join(', ')}.`, fix: tr('Take away the wire that joins them, or the label that does not belong there.') });
  }

  // Outputs against each other.
  const firm = new Map<string, string[]>();
  const drive = (r: string) => { const n = nets.get(r); if (n) firm.set(n, [...new Set([...(firm.get(n) ?? []), r])]); };
  for (const q of planLogic(c).pins) if (q.firm) drive(q.key);
  for (const p of c.parts) if (PART[p.type].imported) for (const q of PART[p.type].pins) if (/^(supply )?output$/.test(q.does ?? '')) drive(`${p.id}.${q.id}`);
  for (const l of firm.values()) if (l.length > 1) out.push({ part: l[0].split('.')[0], level: 'warn', text: tr`Outputs are joined: ${l.join(', ')}. When one is high and the other low, they fight.`, fix: tr('Leave one output on the net, or put a resistor or a diode after each.') });

  // Labels and ports that join nothing.
  for (const q of s.power) {
    const id = `${q.id}.p`, same = s.power.filter((o) => o !== q && o.kind === q.kind && o.name === q.name && (q.kind !== 'port' || where(s, o.id) === where(s, q.id))), what = q.kind === 'gnd' ? tr('Ground') : q.kind === 'port' ? tr`Port ${q.name}` : tr`Label ${q.name}`;
    const mate = s.wires.find((w) => w.includes(id)), other = mate && (mate[0] === id ? mate[1] : mate[0]), n = other && nets.get(other);
    if (!mate) out.push({ part: q.id, level: 'info', text: tr`${what} is on no wire.`, fix: tr('Draw a wire from it, or delete it.') });
    else if (q.kind === 'port') { const block = `${where(s, q.id)}.${q.name}`; if (!wired.has(block)) out.push({ part: where(s, q.id) || undefined, level: 'info', text: tr`${what} of the sheet leads nowhere: nothing is wired to it on the block.`, fix: tr('Draw a wire from it, or delete it.') }); }
    else if (q.kind === 'vcc' && !same.length && n && on.get(n)?.length === 1) out.push({ part: q.id, level: 'info', text: tr`${what} leads nowhere: there is no other one of this name.`, fix: tr('Give the other end the same name; names are told apart by capital letters.') });
  }
  return out;
}

/** Marks pins as not connected on purpose, or takes the marks off when all have one. */
export function toggleNc(s: Schematic, pins: string[]) {
  const now = new Set(s.nc ?? []), off = pins.every((p) => now.has(p));
  for (const p of pins) off ? now.delete(p) : now.add(p);
  if (now.size) s.nc = [...now]; else delete s.nc;
}
