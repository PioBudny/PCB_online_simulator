// The lines of known buses (I²C, SPI, USB, UART, CAN, RS-485, 1-Wire) in a circuit, for the overlay that marks them. They
// are told by the names of nets and labels, then by the pins of the chips on them. A pin of a microcontroller can be many
// things, so it counts only when a pin of another part says the same.
import type { Circuit, PartInst } from './circuit';
import { PART } from './parts';
import type { PartDef } from './parts/types';
import { boardNets, namesOf } from './pcb/sync';
import { pinTag } from './pins';

export type Bus = 'I²C' | 'SPI' | 'USB' | 'UART' | 'CAN' | 'RS-485' | '1-Wire';
/** One line of a bus, such as SDA of I²C. */
export type BusLine = { bus: Bus; line: string };
export const BUS_COLORS: Record<Bus, string> = { 'I²C': '#f08c00', SPI: '#ae3ec9', USB: '#0ca678', UART: '#339af0', CAN: '#f03e8c', 'RS-485': '#74b816', '1-Wire': '#a0693a' };
export const busText = (l: BusLine) => `${l.bus} ${l.line}`;

/** A word of a name, with a number behind it or none: SDA in I2C1_SDA, SDA2 and SDA_3V3, not in SDATA. */
const word = (w: string) => new RegExp(`(^|[^A-Z0-9])(${w})\\d?($|[^A-Z0-9+\\-])`);
const LINES: [RegExp, Bus, string][] = [
  [word('CAN_?H'), 'CAN', 'CANH'], [word('CAN_?L'), 'CAN', 'CANL'], [word('CAN\\d?_?TXD?'), 'CAN', 'TX'], [word('CAN\\d?_?RXD?'), 'CAN', 'RX'],
  [/RS-?485[ _-]?A\b/, 'RS-485', 'A'], [/RS-?485[ _-]?B\b/, 'RS-485', 'B'],
  [/(^|[^A-Z0-9])D\d?\+|USB\d?[ _-]?(D[ _-]?)?(P|\+)\d?($|[^A-Z0-9])/, 'USB', 'D+'], [/(^|[^A-Z0-9])D\d?-($|[^A-Z0-9])|USB\d?[ _-]?(D[ _-]?)?(M|N|-)\d?($|[^A-Z0-9])/, 'USB', 'D−'],
  [word('SDA'), 'I²C', 'SDA'], [word('SCL'), 'I²C', 'SCL'],
  [word('MOSI|COPI'), 'SPI', 'MOSI'], [word('MISO|CIPO'), 'SPI', 'MISO'], [word('SCK|SCLK|SPI\\d?_?CLK'), 'SPI', 'SCK'], [word('N?CS|NSS|SPI\\d?_?SS'), 'SPI', 'CS'],
  [/(^|[^A-Z0-9])(U?S?ART\d?_?)?TXD?\d?($|[^A-Z0-9+\-_]|_(?![PN]($|\d)))/, 'UART', 'TX'], [/(^|[^A-Z0-9])(U?S?ART\d?_?)?RXD?\d?($|[^A-Z0-9+\-_]|_(?![PN]($|\d)))/, 'UART', 'RX'],
  [word('OWIRE|ONEWIRE|1-?WIRE|DQ'), '1-Wire', 'DQ'],
];
const plain = (s: string) => s.toUpperCase().replace(/−/g, '-').replace(/²/g, '2');
/** The line that a name stands for. */
export function lineOf(name: string): BusLine | undefined {
  const s = plain(name), hit = LINES.find(([r]) => r.test(s));
  return hit && { bus: hit[1], line: hit[2] };
}

/** What a pin of a chip with an SPI clock, data and chip select is called there. */
const SPI: [RegExp, string][] = [[/^(SCK|SCLK|CLK|SPC)$/, 'SCK'], [/^(DIN|SDI|DI|SI|SDA|MOSI|COPI)$/, 'MOSI'], [/^(DOUT|SDO|DO|SO|MISO|CIPO)$/, 'MISO'], [/^(N?CS|CSN|CSB|NSS|SS)$/, 'CS']];
/** Pins named after a port (PB6, GPIO20, IO21), also with what else they can do. */
const PORT = /(^|[/_])(P[A-K]\d+|GP(IO)?\d+|IO\d+|P\d+[._]\d+|R[A-G]\d)($|[/_])/;

/** Pins that bring the supply. */
const SUPPLY = /^([+\-−]?\d+(\.\d+)?V|[AD]?V(CC|DD|SS|EE|BAT|IN|BUS|SYS|REF)|[ADP]?GND)/i;

/** Lines that the pins of a part stand for; `sure`: they can be nothing else. */
function pinLines(def: PartDef, inst: PartInst): { pin: string; l: BusLine; sure: boolean }[] {
  const many = def.group === 'Microcontrollers' || def.group === 'FPGA';
  // "pin 11: DIN", "DO(IO1)", "~{CS}": the words alone.
  const names = def.pins.map((p) => { const n = plain(p.name).replace(/^PIN \d+: /, '').replace(/~?\{([^}]*)\}/g, '$1').split(/[( ]/)[0].replace(/^[/~]/, ''); return n && n !== 'PIN' ? n : plain(pinTag(p)); });
  const has = (r: RegExp) => names.some((n) => r.test(n));
  const i2c = inst.p.bus === 'i2c', spi = !many && !i2c && has(SPI[0][0]) && has(SPI[3][0]) && (has(SPI[1][0]) || has(SPI[2][0]));
  const can = has(/^CAN_?[HL]$/), rs485 = has(/^A$/) && has(/^B$/) && has(/^(RO|R)$/) && has(/^(DI|D)$/), usb = has(/^DP\d?$/) && has(/^(DM|DN)\d?$/);
  return def.pins.flatMap((p, k) => {
    const n = names[k], sure = !many && !PORT.test(n), out = (bus: Bus, line: string, yes = sure) => [{ pin: p.id, l: { bus, line }, sure: yes }];
    if (spi) { const m = SPI.find(([r]) => r.test(n)); if (m) return out('SPI', m[1]); }
    if (i2c) return n === 'DIN' ? out('I²C', 'SDA') : n === 'CLK' ? out('I²C', 'SCL') : [];
    if (can && /^[TR]XD?$/.test(n)) return out('CAN', n.slice(0, 2));
    if (rs485) { const m = ({ A: ['RS-485', 'A'], B: ['RS-485', 'B'], RO: ['UART', 'RX'], R: ['UART', 'RX'], DI: ['UART', 'TX'], D: ['UART', 'TX'] } as Record<string, [Bus, string]>)[n]; if (m) return out(...m); }
    if (usb && /^D[PMN]\d?$/.test(n)) return out('USB', n[1] === 'P' ? 'D+' : 'D−');
    // The clock or the chip select alone says little: a scale's chip has an SCK too.
    const l = lineOf(n) ?? (many ? lineOf((p.does ?? '').replace(/.*\b(SDA|SCL|TX|RX)\b.*/, '$1')) : undefined);
    return l ? out(l.bus, l.line, sure && !(l.bus === 'SPI' && /SCK|CS/.test(l.line) && !has(SPI[1][0]) && !has(SPI[2][0]))) : [];
  });
}

/** The bus line that each pin (`part.pin`) lies on; pins on none are left out. */
export function busLines(c: Circuit): Map<string, BusLine> {
  const out = new Map<string, BusLine>(), pins = new Map<string, string[]>(), power = new Set<string>(), found = new Map<string, BusLine>(), maybe = new Map<string, { part: string; l: BusLine }[]>();
  let net: (ref: string) => string;
  const named: [string, string, boolean][] = [];
  if (c.sch) {
    const { nets, names } = namesOf(c);
    net = (ref) => nets.get(ref) ?? ref;
    for (const [n, { name, cls }] of names) named.push([n, name, cls === 'power']);
  } else {
    net = boardNets(c);
    for (const n of c.pcb?.nets ?? []) if (n.pins.length) named.push([net(n.pins[0]), n.name, n.cls === 'power']);
  }
  const parts = c.parts.filter((p) => PART[p.type]);
  for (const inst of parts) for (const p of PART[inst.type].pins) {
    const ref = `${inst.id}.${p.id}`, n = net(ref);
    (pins.get(n) ?? pins.set(n, []).get(n)!).push(ref);
    // A chip select tied to ground makes no bus of the ground.
    if (SUPPLY.test(pinTag(p)) || PART[inst.type].group === 'Sources') power.add(n);
  }
  for (const [n, , supply] of named) if (supply) power.add(n);
  const set = (n: string, l: BusLine | undefined) => { if (l && !found.has(n) && !power.has(n)) found.set(n, l); };
  // "Net-(U1-PB3/MOSI)" is only a pin's name, as KiCad calls a net without one.
  for (const [n, name] of named) if (!name.startsWith('Net-(')) set(n, lineOf(name));
  for (const inst of parts) for (const { pin, l, sure } of pinLines(PART[inst.type], inst)) {
    const n = net(`${inst.id}.${pin}`);
    if ((pins.get(n)?.length ?? 0) < 2) continue; // joined to nothing
    if (sure) set(n, l); else (maybe.get(n) ?? maybe.set(n, []).get(n)!).push({ part: inst.id, l });
  }
  for (const [n, list] of maybe) if (list.some((a) => list.some((b) => a.part !== b.part && a.l.bus === b.l.bus))) set(n, list[0].l);
  // Through the small resistors in series with a line (22 Ω of USB, 33 Ω of SPI).
  for (const inst of parts) if (inst.type === 'resistor' && +inst.p.resistance <= 100) {
    const [a, b] = PART[inst.type].pins.map((p) => net(`${inst.id}.${p.id}`));
    set(a, found.get(b)), set(b, found.get(a));
  }
  for (const [n, l] of found) for (const ref of pins.get(n) ?? []) out.set(ref, l);
  return out;
}
