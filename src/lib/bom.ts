// Bill of materials: everything needed to build the circuit, grouped and counted — the parts
// (with designators R1, C1, D1 … and values in the form they are bought in), the board and the wires on it, the
// instrument leads, and the instruments themselves (listed apart: tools, not parts). Pure: no DOM, so it is tested
// directly; the window is BomDialog.svelte. Exports: CSV (Excel-friendly), a plain text table and printable HTML.
import { lang, tr } from './i18n';
import { fitted, type Circuit, type PartInst, type Wire } from './circuit';
import { PART } from './parts';
import type { PartDef, Params } from './parts/types';
import { si } from './parts/format';
import { modelOf, pkgOf } from './parts/models';
import { vout78 } from './parts/dip';
import { LIKE } from './parts/discretes';
import { FAMILY, type LogicFamily } from './parts/logic';
import { code, farad, size as canSize } from './parts/passive';
import { footprintOf, offBoard, wattsOf } from './pcb/footprints';
import { toMm } from './pcb/types';
import { SERIES } from './units';

export type BomSection = 'parts' | 'wiring' | 'tools';
/** One line: `item` is the full shopping description ("Resistor 330 Ω 0.25 W 5% (E24)"); `kind` and `value` are its
 *  parts for spreadsheets. `refs` are the designators (parts only). */
export type BomLine = { section: BomSection; qty: number; refs: string[]; item: string; kind: string; value: string; pkg: string; notes: string; mpn?: string; lcsc?: string };
export type Bom = { lines: BomLine[]; designators: Record<string, string> };

export const SECTION_NAMES: Record<BomSection, string> = { parts: 'Components', wiring: 'Board and wiring', tools: 'Tools / instruments' };

/** What a part is to buy: designator prefix, kind and value, package, notes; `tool`: an instrument; `skip`: nothing
 *  real (labels, the voltage probe). `item`: the description when it is not kind + value ("BC546B NPN transistor"). */
export type Spec = { prefix: string; kind: string; value?: string; item?: string; pkg?: string; notes?: string; tool?: boolean; skip?: boolean };

const ohm = (r: number) => si(r, 'Ω');
const mant = (v: number) => Math.round(v / 10 ** (Math.floor(Math.log10(v)) - 1));
const mant3 = (v: number) => Math.round(v / 10 ** (Math.floor(Math.log10(v)) - 2));
/** The preferred-value series a resistance belongs to: E24 (5 %), E96 (1 %), or none. */
export function seriesOf(r: number): 'E24' | 'E96' | null {
  if (!(r > 0)) return null;
  if (Math.abs(+r.toPrecision(2) - r) < r * 1e-9 && SERIES.E24.includes(mant(r))) return 'E24';
  if (Math.abs(+r.toPrecision(3) - r) < r * 1e-9 && SERIES.E96.includes(mant3(r))) return 'E96';
  return null;
}
function resistor(r: number): Spec {
  const s = seriesOf(r);
  const value = `${ohm(r)} 0.25 W ${s === 'E24' ? '5% (E24)' : '1%' + (s ? ' (E96)' : '')}`;
  return { prefix: 'R', kind: 'Resistor', value, pkg: 'axial, through-hole', notes: s ? '' : 'not a standard value: use the nearest one or two in series' };
}
/** Zener voltage as in part numbers: 5.1 → "5V1", 12 → "12V". */
const zenerCode = (v: number) => String(+v.toPrecision(3)).replace('.', 'V') + (Number.isInteger(+v.toPrecision(3)) ? 'V' : '');
const LED_COLOR: Record<string, string> = { red: 'red', green: 'green', yellow: 'yellow' };

const DIGITAL = /^(74|cd4)/;

/** Built-in parts: how each type is bought. */
const SPECS: Record<string, (p: Params, d: PartDef) => Spec> = {
  battery: () => ({ prefix: 'BT', kind: '9 V battery', value: '6LR61 (PP3)', pkg: '9 V block', notes: 'with a battery clip (see wiring)' }),
  cells: (p) => ({ prefix: 'BT', kind: 'Battery holder', value: p.cell === 'coin' ? 'CR2032' : `${p.count} × ${p.cell === 'liion' ? '18650' : 'AA'}`, pkg: 'with cells', notes: String(PART.cells?.label(p) ?? '') }),
  resistor: (p) => resistor(+p.resistance),
  capacitor: (p) => ({ prefix: 'C', kind: 'Ceramic capacitor', value: `${farad(+p.capacitance)} 50 V`, pkg: 'disc, 5.08 mm pitch', notes: `marked ${code(+p.capacitance)}` }),
  electrolytic: (p) => {
    const [d, h] = canSize(+p.capacitance).map((x) => +(x * 2.54).toFixed(1));
    return { prefix: 'C', kind: 'Electrolytic capacitor', value: `${farad(+p.capacitance)} 16 V`, pkg: `radial ${d}×${h} mm`, notes: 'polarized: longer leg +' };
  },
  led: (p) => ({ prefix: 'D', kind: 'LED', value: `5 mm ${LED_COLOR[String(p.color)] ?? p.color}`, pkg: '5 mm (T-1¾)', notes: 'needs a series resistor' }),
  irled: () => ({ prefix: 'D', kind: 'Infrared LED', value: '940 nm (TSAL6200)', pkg: '5 mm (T-1¾)', notes: 'needs a series resistor' }),
  rgbled: (p) => ({ prefix: 'D', kind: 'RGB LED', value: `5 mm common ${p.common}`, pkg: '5 mm, 4 legs', notes: 'one series resistor per color' }),
  button: () => ({ prefix: 'SW', kind: 'Tactile push button', value: '6×6 mm', pkg: 'through-hole, 4 legs' }),
  button2: () => ({ prefix: 'SW', kind: 'Push button', value: '2 legs', pkg: 'through-hole, 2 legs' }),
  switch: () => ({ prefix: 'SW', kind: 'Slide switch', value: 'SPDT', pkg: '3 legs, 2.54 mm pitch' }),
  reed: () => ({ prefix: 'SW', kind: 'Reed switch', value: 'normally open', pkg: 'glass, axial', notes: 'and a small magnet' }),
  dipswitch: () => ({ prefix: 'SW', kind: 'DIP switch', value: '4-way', pkg: 'DIP-8' }),
  potentiometer: (p) => ({ prefix: 'RV', kind: 'Trimmer potentiometer', value: `${ohm(+p.rTotal)} linear`, pkg: '3 legs, 2.54 mm pitch' }),
  ldr: () => ({ prefix: 'R', kind: 'Photoresistor (LDR)', value: 'GL5528', pkg: '5 mm', notes: 'about 1 MΩ dark, 500 Ω bright' }),
  thermistor: () => ({ prefix: 'TH', kind: 'NTC thermistor', value: '10 kΩ B3950', pkg: 'radial bead' }),
  diode: () => ({ prefix: 'D', kind: 'Small-signal diode', value: '1N4148', item: '1N4148 small-signal diode', pkg: 'DO-35' }),
  zener: (p) => ({ prefix: 'D', kind: 'Zener diode', value: `${+(+p.vz).toPrecision(3)} V 0.5 W (BZX55C${zenerCode(+p.vz)})`, pkg: 'DO-35' }),
  schottky: () => ({ prefix: 'D', kind: 'Schottky diode', value: '1N5819', item: '1N5819 Schottky diode', pkg: 'DO-41' }),
  transistor: () => ({ prefix: 'Q', kind: 'NPN transistor', value: 'BC546B', item: 'BC546B NPN transistor', pkg: 'TO-92' }),
  pnp: () => ({ prefix: 'Q', kind: 'PNP transistor', value: 'BC556B', item: 'BC556B PNP transistor', pkg: 'TO-92' }),
  mosfet: () => ({ prefix: 'Q', kind: 'N-channel MOSFET', value: 'BS170', item: 'BS170 N-channel MOSFET', pkg: 'TO-92' }),
  npn_ebc: () => ({ prefix: 'Q', kind: 'NPN transistor', value: '2N2222', pkg: 'TO-92' }),
  mosfet220: () => ({ prefix: 'Q', kind: 'N-channel power MOSFET', value: 'IRLZ44N', pkg: 'TO-220' }),
  lm317: () => ({ prefix: 'U', kind: 'Adjustable voltage regulator', value: 'LM317', item: 'LM317T adjustable regulator 1.5 A', pkg: 'TO-220', notes: 'R1 240 Ω OUT–ADJ, R2 sets the voltage' }),
  ne555: () => ({ prefix: 'U', kind: 'Timer', value: 'NE555', item: 'NE555 timer', pkg: 'DIP-8' }),
  opamp: () => ({ prefix: 'U', kind: 'Op-amp, single', value: 'TL071 / LM741 (standard pinout)', pkg: 'DIP-8' }),
  lm358: () => ({ prefix: 'U', kind: 'Op-amp, dual', value: 'LM358', item: 'LM358 dual op-amp', pkg: 'DIP-8' }),
  lm311: () => ({ prefix: 'U', kind: 'Comparator', value: 'LM311', item: 'LM311 comparator', pkg: 'DIP-8' }),
  l7805: (p) => {
    const m = String(p.model ?? 'L7805');
    return { prefix: 'U', kind: 'Voltage regulator', value: m, item: `${m} voltage regulator ${vout78(p)} V 1 A`, pkg: 'TO-220', notes: 'add 330 nF in, 100 nF out' };
  },
  seg7: (p) => ({ prefix: 'DS', kind: '7-segment LED display', value: `0.56″ red, common ${p.common}`, pkg: '10 pins', notes: 'one resistor per segment' }),
  servo: (p) => ({ prefix: 'M', kind: 'Servo', value: String(p.model), pkg: '3 wires', notes: 'jumper wires' }),
  ds18b20: (p) => ({ prefix: 'U', kind: 'Thermometer, 1-Wire', value: String(p.model), pkg: 'TO-92', notes: '4.7 kΩ resistor between the data wire and + (one for all of them)' }),
  dht: (p) => ({ prefix: 'U', kind: 'Temperature and humidity sensor', value: String(p.model), pkg: '4 pins', notes: '10 kΩ resistor between the data wire and +' }),
  dht_module: (p) => ({ prefix: 'U', kind: 'Temperature and humidity sensor', value: `${p.model} module`, item: `${p.model} temperature and humidity module`, pkg: '3 pins' }),
  hcsr04: (p) => ({ prefix: 'U', kind: 'Distance sensor, ultrasonic', value: String(p.model), pkg: '4 pins' }),
  bmp280: () => ({ prefix: 'U', kind: 'Pressure sensor, I²C', value: 'GY-BMP280', pkg: '6 pins' }),
  bme280: () => ({ prefix: 'U', kind: 'Pressure and humidity sensor, I²C', value: 'GY-BME280', pkg: '6 pins' }),
  crystal: (p) => ({ prefix: 'Y', kind: 'Quartz crystal', value: String(p.model), pkg: p.model === '32.768 kHz' ? 'cylinder 2 × 6 mm' : 'HC-49/S', notes: 'and a 10 MΩ resistor and two 22 pF capacitors' }),
  pir: (p) => ({ prefix: 'U', kind: 'Motion sensor (PIR)', value: String(p.model), pkg: '3 pins' }),
  lcd: (p) => ({ prefix: 'DS', kind: 'Character LCD', value: String(p.model), item: `${p.model} character LCD (HD44780), ${p.color === 'green' ? 'black on green' : 'white on blue'}`, pkg: '16 pins', notes: '10 kΩ potentiometer for the contrast' }),
  lcd_i2c: (p) => ({ prefix: 'DS', kind: 'Character LCD', value: `${p.model} I²C`, item: `${p.model} character LCD with I²C backpack (PCF8574), ${p.color === 'green' ? 'black on green' : 'white on blue'}`, pkg: '4 pins', notes: 'jumper wires' }),
  oled: () => ({ prefix: 'DS', kind: 'OLED display', value: 'SSD1306 128×64 I²C', item: 'SSD1306 OLED display 0.96″ 128×64, I²C', pkg: '4 pins' }),
  oled32: () => ({ prefix: 'DS', kind: 'OLED display', value: 'SSD1306 128×32 I²C', item: 'SSD1306 OLED display 0.91″ 128×32, I²C', pkg: '4 pins', notes: 'jumper wires' }),
  inductor: (p) => ({ prefix: 'L', kind: 'Inductor', value: si(+p.inductance, 'H'), pkg: 'axial, through-hole' }),
  film: (p) => ({ prefix: 'C', kind: 'Film capacitor', value: `${farad(+p.capacitance)} 63 V`, pkg: 'box, 5.08 mm pitch' }),
  rnet: (p) => ({ prefix: 'RN', kind: 'Resistor network', value: `8 × ${ohm(+p.resistance)}`, pkg: 'SIP-9' }),
  fuse: (p) => ({ prefix: 'F', kind: 'Fuse', value: si(+p.rating, 'A'), pkg: 'axial, through-hole' }),
  ptc: (p) => ({ prefix: 'F', kind: 'Resettable fuse (PTC)', value: si(+p.hold, 'A'), pkg: 'radial, 5.08 mm pitch' }),
  pmos: () => ({ prefix: 'Q', kind: 'P-channel MOSFET', value: 'BS250', pkg: 'TO-92' }),
  jfet: () => ({ prefix: 'Q', kind: 'N-channel JFET', value: '2N5457', pkg: 'TO-92' }),
  pjfet: () => ({ prefix: 'Q', kind: 'P-channel JFET', value: '2N5460', pkg: 'TO-92' }),
  supercap: (p) => ({ prefix: 'C', kind: 'Supercapacitor', value: `${p.capacitance} F 5.5 V`, pkg: 'coin, 5.08 mm pitch' }),
  varistor: (p) => ({ prefix: 'RV', kind: 'Varistor (MOV)', value: `${p.clamp} V`, pkg: 'radial, 5.08 mm pitch' }),
  transformer: (p, d) => ({ prefix: 'T', kind: 'Transformer', value: d.label(p), pkg: '4 pins' }),
  photodiode: () => ({ prefix: 'D', kind: 'Photodiode', value: 'BPW34 / SFH203', pkg: '5 mm (T-1¾)' }),
  phototransistor: () => ({ prefix: 'Q', kind: 'Phototransistor', value: 'BPW85 / L-53P3C', pkg: '5 mm (T-1¾)' }),
  solar: (p) => ({ prefix: 'BT', kind: 'Solar cell', value: String(p.panel), pkg: 'with leads' }),
  lamp: (p) => ({ prefix: 'LA', kind: 'Filament lamp', value: String(p.bulb), pkg: 'E10 with a socket' }),
  speaker: (p) => ({ prefix: 'LS', kind: 'Speaker', value: ohm(+p.resistance), pkg: '2 legs, 5.08 mm pitch' }),
  buzzer: () => ({ prefix: 'BZ', kind: 'Active buzzer', value: '5 V (3–12 V), 12 mm', pkg: '2 legs, 7.6 mm pitch' }),
  relay: () => ({ prefix: 'K', kind: 'Relay', value: '5 V coil, SPDT', pkg: 'PCB, 5 pins', notes: 'flyback diode across the coil' }),
  motor: () => ({ prefix: 'M', kind: 'DC motor', value: 'small, 3–6 V', pkg: 'with leads', notes: 'needs a transistor to drive it' }),
  clock: (p) => ({ prefix: 'G', kind: 'Clock module', value: `square wave ${si(+p.frequency, 'Hz')}, ${p.level} V`, pkg: '2 header pins', notes: 'or an NE555 astable or a function generator' }),
  // Tools: on the bench, not on the board.
  psu: (p) => ({ prefix: '', kind: 'Bench DC power supply', value: '0–30 V', tool: true, notes: `set to ${(+p.voltage).toFixed(1)} V, current limit ${si(+p.iLimit, 'A')}` }),
  generator: (p, d) => ({ prefix: '', kind: 'Function generator', value: '', tool: true, notes: `set to ${d.label(p)}` }),
  multimeter: (p, d) => ({ prefix: '', kind: 'Digital multimeter', value: '', tool: true, notes: `on ${d.label(p)}` }),
  scope: () => ({ prefix: '', kind: 'Oscilloscope', value: '2 channels', tool: true }),
  logicprobe: () => ({ prefix: '', kind: 'Logic probe', value: '', tool: true, notes: 'powered from the circuit' }),
  probe: () => ({ prefix: '', kind: 'Voltage probe', skip: true }),
  label: () => ({ prefix: '', kind: 'Label', skip: true }),
};

/** DIP-n when the pins are in two rows 3 pitches apart (the chips' layout), otherwise the number of pins. */
function packageOf(d: PartDef): string {
  const ys = new Set(d.pins.map((p) => p.y));
  const dip = d.pins.length % 2 === 0 && ys.size === 2 && Math.abs(Math.max(...ys) - Math.min(...ys)) === 3;
  return dip ? `DIP-${d.pins.length}` : `${d.pins.length} pins`;
}

const PRESET_PKG: Record<string, string> = { axial: 'axial', radial: 'radial', to92: 'TO-92', to220: 'TO-220', sip: 'SIP', box: '' };
/** Designator prefix from what an imported part's model is. */
const IMPORTED_PREFIX: [RegExp, string][] = [[/^(diode|zener|led|schottky)/, 'D'], [/^(bjt|nmos|pmos|jfet|mos)/, 'Q'], [/^resistor/, 'R'], [/^capacitor/, 'C'], [/^inductor/, 'L']];

function imported(d: PartDef): Spec {
  const f = d.imported!.file as { label?: string; prefix?: string; description?: string; footprint?: string; model?: { like?: string }; body?: { preset?: string } };
  const like = f.model?.like ? specOf({ type: f.model.like, p: {} }) : undefined;
  const kinds = d.sim(d.defaults).map((e) => e.kind);
  // One device (a transistor with its series resistances counts as one) or one plain resistor, capacitor …; else U.
  const main = kinds.filter((k) => k !== 'resistor');
  const one = main.length === 1 ? main[0] : main.length === 0 && kinds.length === 1 ? kinds[0] : '';
  const prefix = f.prefix ?? like?.prefix ?? IMPORTED_PREFIX.find(([re]) => re.test(one))?.[1] ?? 'U';
  const preset = f.body?.preset ?? 'box';
  const pkg = f.footprint ?? (preset === 'dip' ? `DIP-${d.pins.length}` : PRESET_PKG[preset] || `${d.pins.length} pins`);
  const label = f.label && !d.name.includes(f.label) ? f.label : '';
  return { prefix, kind: d.name, value: label, pkg, notes: 'imported part' };
}

/** A part with another model than its type's first one is bought as that model; a generic one as any part of its
 *  kind with its main setting. */
function withModel(spec: Spec, d: PartDef, p: Params): Spec {
  const m = modelOf(d, p);
  if (!m || m === d.models?.[0]) return spec;
  const kind = m.kind ?? spec.kind;
  if (m.id === 'generic') return { ...spec, kind, value: `any (${d.label(p)})`, item: undefined, pkg: d.packages ? pkgOf(d, p) : spec.pkg };
  return { ...spec, kind, value: m.name, item: `${m.name} ${kind.charAt(0).toLowerCase()}${kind.slice(1)}`, pkg: m.pkg ?? spec.pkg };
}

/** How a part is bought (unknown types: their name). */
export function specOf(inst: Pick<PartInst, 'type' | 'p'>): Spec {
  const d = PART[inst.type];
  if (!d) return { prefix: 'X', kind: inst.type, notes: 'unknown part type' };
  const p = { ...d.defaults, ...inst.p };
  if (d.imported) return imported(d);
  const own = SPECS[d.type];
  if (own) return withModel(own(p, d), d, p);
  const m = modelOf(d, p);
  if (DIGITAL.test(d.type)) {
    const value = m?.name ?? d.name.split(' ')[0];
    const family = (m?.family ?? (d.type.startsWith('cd') ? 'CD' : 'HC')) as LogicFamily;
    return { prefix: 'U', kind: 'Logic IC', value, item: [value, ...d.name.split(' ').slice(1)].join(' '), pkg: packageOf(d), notes: family === 'CD' ? 'CMOS 3–15 V' : `74${family}: ${FAMILY[family].supply}` };
  }
  // The same kind of part in another package or pin order.
  const like = LIKE[d.type] && SPECS[LIKE[d.type]]?.(p, d);
  if (m) return { prefix: like ? like.prefix : PREFIX[d.type] ?? 'U', kind: m.kind ?? (like ? like.kind : d.name), value: m.name, pkg: m.pkg ?? packageOf(d) };
  const label = d.label(p);
  return { prefix: 'U', kind: d.name, value: label === d.name ? '' : label, pkg: packageOf(d) };
}

/** The description of a part to buy. */
export const itemOf = (s: Spec) => s.item ?? [s.kind, s.value].filter(Boolean).join(' ');

/** The same in the language of the interface; one with no text of its own is put together from its kind and value. */
export const itemText = (l: Pick<BomLine, 'item' | 'kind' | 'value'>) => {
  const all = tr(l.item);
  return all !== l.item || lang() === 'en' ? all : [tr(l.kind), tr(l.value)].filter(Boolean).join(' ');
};

/** Letters of the parts that are not chips and have no entry in SPECS. */
const PREFIX: Record<string, string> = { scr: 'Q', scr220: 'Q', triac: 'Q', triac220: 'Q', igbt: 'Q', diac: 'D', tvs: 'D', bridge: 'D' };

/** Order of the sections in the parts list. */
const PREFIX_ORDER = ['BT', 'R', 'RN', 'RV', 'TH', 'C', 'F', 'D', 'Q', 'U', 'SW', 'DS', 'BZ', 'LS', 'LA', 'K', 'M', 'G', 'L', 'T', 'X'];
const prefixRank = (p: string) => (PREFIX_ORDER.indexOf(p) + 1 || PREFIX_ORDER.length + 1);

/**
 * Designators of the circuit's real parts (not tools): a part whose id already is one of its kind ("R1", "q2")
 * keeps it; the others are numbered by kind in board order (left to right, top to bottom), skipping
 * numbers that are taken. Stable: the same circuit always gets the same designators. On a board the names are printed
 * next to the parts, so all of them stay.
 */
export function designators(c: Circuit): Record<string, string> {
  const parts = c.parts.map((inst) => ({ inst, spec: specOf(inst) })).filter(({ spec }) => !spec.tool && !spec.skip);
  const out: Record<string, string> = {};
  const taken = new Set<string>();
  for (const { inst, spec } of parts) {
    const m = /^([A-Za-z]+)(\d+)$/.exec(inst.id);
    const ref = m && c.pcb ? inst.id : m && m[1].toUpperCase() === spec.prefix && +m[2] > 0 ? `${spec.prefix}${+m[2]}` : null;
    if (ref && !taken.has(ref)) (out[inst.id] = ref), taken.add(ref);
  }
  const rest = parts
    .filter(({ inst }) => !out[inst.id])
    .sort((a, b) => a.inst.x - b.inst.x || a.inst.y - b.inst.y || (a.inst.id < b.inst.id ? -1 : 1));
  for (const { inst, spec } of rest) {
    let n = 1;
    while (taken.has(`${spec.prefix}${n}`)) n++;
    out[inst.id] = `${spec.prefix}${n}`;
    taken.add(out[inst.id]);
  }
  return out;
}

/** Natural order of designators: R2 before R10. */
const byRef = (a: string, b: string) => {
  const [, pa, na] = /^(\D*)(\d*)$/.exec(a)!;
  const [, pb, nb] = /^(\D*)(\d*)$/.exec(b)!;
  return pa === pb ? +na - +nb : pa < pb ? -1 : 1;
};

/** Wire lengths: the straight distance between its pads. */
export const LENGTHS: [maxMm: number, name: string][] = [[20, 'short (< 2 cm)'], [50, 'medium (2–5 cm)'], [Infinity, 'long (> 5 cm)']];
export const wireLength = (w: Wire) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) * 2.54;
const lengthName = (mm: number) => LENGTHS.find(([max]) => mm < max)![1];

/** A lead from an instrument's terminal: what it is. */
function leadOf(c: Circuit, on: string, color: string): { item: string; key: string } | null {
  const [id, pin] = on.split('.');
  const inst = c.parts.find((p) => p.id === id);
  const d = inst && PART[inst.type];
  if (!d) return null;
  if (d.type === 'battery') return null; // the battery clip's own leads
  const name = d.pins.find((p) => p.id === pin)?.name ?? '';
  if (d.type === 'scope' && /BNC/.test(name)) return { item: 'Oscilloscope probe (BNC, with ground clip)', key: 'scope-probe' };
  if (/BNC/.test(name)) return { item: 'BNC to crocodile clip lead', key: 'bnc' };
  return { item: `Test lead, ${color} (4 mm banana to crocodile clip)`, key: `lead-${color}` };
}

/** What the usual small parts are called in a surface-mount case. */
const SMD_NAMES: [string, string][] = [
  ['BC546', 'BC846'], ['BC547', 'BC847'], ['BC548', 'BC848'], ['BC556', 'BC856'], ['BC557', 'BC857'], ['BC558', 'BC858'], ['2N2222', 'MMBT2222'], ['2N2907', 'MMBT2907'], ['2N3904', 'MMBT3904'], ['2N3906', 'MMBT3906'],
  ['BS170', '2N7002'], ['2N7000', '2N7002'], ['BS250', 'BSS84'], ['1N4148', '1N4148W'], ['1N5819', '1N5819HW'], ['2N5457', 'MMBF5457'],
];
/** The surface-mount version of a part: its case, and what is said of its legs or its power left out. */
function surfaceMount(s: Spec, inst: PartInst) {
  s.pkg = footprintOf(inst).name;
  const plain = (x?: string) => x?.replace('0.25 W', `${wattsOf(inst)} W`).replace(/^5 mm /, '').replace('6×6 mm', 'SMD').replace(' (TSAL6200)', '').replace(/ \(B[A-Z]+\d.*\)$/, '');
  s.value = plain(s.value);
  for (const [legs, smd] of SMD_NAMES) for (const k of ['value', 'item'] as const) s[k] = s[k]?.replace(new RegExp(`\\b${legs}(?=[A-C]?\\b)`), smd);
  if (s.notes === 'polarized: longer leg +') s.notes = 'polarized: the black mark is −';
}

/** How a part of a circuit is bought, in the case it has on the board. */
export function specOn(inst: PartInst): Spec {
  const s = specOf(inst);
  if (inst.fp && !offBoard(inst.type)) surfaceMount(s, inst);
  return s;
}

/** What a part is, as `Buy.of` keeps it. */
export const boughtAs = (inst: PartInst) => { const s = specOn(inst); return `${itemOf(s)}${s.pkg ? `, ${s.pkg}` : ''}`.slice(0, 160); };
/** Gives a part its numbers ('' takes one away); the other parts just like it that have none get them too. Returns the names of all changed. */
export function setBuy(c: Circuit, ids: string[], set: { mpn?: string; lcsc?: string }): string[] {
  const kinds = new Set(c.parts.filter((p) => ids.includes(p.id)).map(boughtAs)), key = 'lcsc' in set ? 'lcsc' : 'mpn', to = c.parts.filter((p) => ids.includes(p.id) || (!p.buy?.[key] && kinds.has(boughtAs(p))));
  for (const p of to) {
    const { mpn, lcsc } = { ...p.buy, ...set };
    if (mpn || lcsc) p.buy = { ...(mpn && { mpn }), ...(lcsc && { lcsc }), of: boughtAs(p) }; else delete p.buy;
  }
  return to.map((p) => p.id);
}

/** The bill of materials of a circuit. */
export function bom(c: Circuit): Bom {
  const refs = designators(c);
  const groups = new Map<string, { line: BomLine; sort: number }>();
  const add = (key: string, line: Omit<BomLine, 'qty' | 'refs'>, ref?: string, sort = 0) => {
    let l = groups.get(key);
    if (!l) groups.set(key, (l = { line: { ...line, qty: 0, refs: [] }, sort }));
    l.line.qty++;
    if (ref) l.line.refs.push(ref);
  };

  // Parts and tools.
  for (const inst of c.parts) {
    const s = specOn(inst);
    if (s.skip || !fitted(c, inst)) continue;
    const item = itemOf(s), { mpn, lcsc } = inst.buy ?? {};
    const section: BomSection = s.tool ? 'tools' : 'parts';
    add(`${section}|${item}|${s.pkg ?? ''}|${s.notes ?? ''}|${mpn ?? ''}|${lcsc ?? ''}`, { ...(mpn && { mpn }), ...(lcsc && { lcsc }), section, item, kind: s.kind, value: s.value ?? '', pkg: s.pkg ?? '', notes: s.notes ?? '' }, refs[inst.id], prefixRank(s.prefix));
    if (inst.type === 'battery') add('wiring|clip', { section: 'wiring', item: '9 V battery clip with leads', kind: 'Battery clip', value: '9 V', pkg: '', notes: 'tinned ends soldered to the board' }, undefined, 3);
  }

  // The board, wires soldered to it (by color and length), instrument leads.
  const b = c.pcb;
  if (b) {
    const size = `${+toMm(b.w).toFixed(1)} × ${+toMm(b.h).toFixed(1)} mm`;
    const kind = b.layers === 1 ? 'single-sided' : b.layers === 2 ? 'double-sided' : '4 layers';
    add('wiring|board', { section: 'wiring', item: `Printed circuit board ${size}, ${kind}`, kind: 'Printed circuit board', value: size, pkg: 'FR-4 1.6 mm, 35 µm copper', notes: kind }, undefined, 0);
  }
  for (const w of c.wires) {
    const on = !w.a.pad ? w.a.on : !w.b.pad ? w.b.on : undefined;
    if (on) {
      const l = leadOf(c, on, w.color);
      if (l) add(`wiring|${l.key}`, { section: 'wiring', item: l.item, kind: 'Lead', value: '', pkg: '', notes: '' }, undefined, 4);
      continue;
    }
    const mm = wireLength(w);
    const k = LENGTHS.findIndex(([max]) => mm < max);
    const len = lengthName(mm);
    add(`wiring|wire|${w.color}|${k}`, { section: 'wiring', item: `Wire, ${w.color}, ${len}`, kind: 'Wire', value: `${w.color}, ${len}`, pkg: '0.25 mm² insulated (24 AWG)', notes: '' }, undefined, 1 + k / 10);
  }

  // Parts by kind of designator, then by their first designator; the rest by kind, then by name.
  const all = [...groups.values()];
  all.forEach((g) => g.line.refs.sort(byRef));
  const lines = (['parts', 'wiring', 'tools'] as BomSection[]).flatMap((section) =>
    all
      .filter((g) => g.line.section === section)
      .sort((a, b) => a.sort - b.sort || (a.line.refs[0] && b.line.refs[0] ? byRef(a.line.refs[0], b.line.refs[0]) : 0) || (a.line.item < b.line.item ? -1 : a.line.item > b.line.item ? 1 : 0))
      .map((g) => g.line),
  );
  return { lines, designators: refs };
}

/** Designators in short form: runs of three or more as a range (R1–R4, R7). */
export function refList(refs: string[]) {
  const out: string[] = [];
  for (let i = 0; i < refs.length; ) {
    const [, p, n] = /^(\D*)(\d+)$/.exec(refs[i]) ?? [];
    let j = i;
    while (p !== undefined && j + 1 < refs.length && refs[j + 1] === `${p}${+n + (j + 1 - i)}`) j++;
    out.push(j - i >= 2 ? `${refs[i]}–${refs[j]}` : refs.slice(i, j + 1).join(', '));
    i = j + 1;
  }
  return out.join(', ');
}

/** Total count of a section. */
export const total = (b: Bom, section: BomSection) => b.lines.filter((l) => l.section === section).reduce((s, l) => s + l.qty, 0);

// Exports.

/** A CSV field: quoted when it holds a comma, quote, semicolon or line break; text a spreadsheet would read as a
 *  formula gets a leading apostrophe. */
export function csvField(v: string | number) {
  let s = String(v);
  if (/^[=+@\t\r]/.test(s) || /^-[^\d\s]/.test(s)) s = `'${s}`;
  return /[",;\n\r]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const HEAD = ['Section', 'Qty', 'Designators', 'Description', 'Type', 'Value', 'Package', 'Notes', 'Part number', 'LCSC'];
/** CSV with a byte order mark and CRLF line ends, so Excel opens it as UTF-8 (Ω, µ). */
export function bomCsv(b: Bom) {
  const rows = [HEAD.map((h) => tr(h)), ...b.lines.map((l) => [tr(SECTION_NAMES[l.section]), l.qty, l.refs.join(' '), itemText(l), tr(l.kind), tr(l.value), tr(l.pkg), tr(l.notes), l.mpn ?? '', l.lcsc ?? ''])];
  return '\uFEFF' + rows.map((r) => r.map(csvField).join(',')).join('\r\n') + '\r\n';
}

/** A plain text table (monospace columns) for the clipboard. */
export function bomText(b: Bom, title = tr('Bill of materials')) {
  const out = [title, ''];
  for (const section of ['parts', 'wiring', 'tools'] as BomSection[]) {
    const lines = b.lines.filter((l) => l.section === section);
    if (!lines.length) continue;
    const rows = [['Qty', 'Designators', 'Description', 'Package', 'Notes'].map((h) => tr(h)), ...lines.map((l) => [String(l.qty), refList(l.refs), itemText(l), tr(l.pkg), tr(l.notes)])];
    const w = rows[0].map((_, k) => Math.max(...rows.map((r) => [...r[k]].length)));
    out.push(`${tr(SECTION_NAMES[section])}:`);
    for (const r of rows) out.push(r.map((cell, k) => (k === 0 ? cell.padStart(w[k]) : cell.padEnd(w[k]))).join('  ').trimEnd());
    out.push('');
  }
  return out.join('\n');
}

const esc = (s: string | number) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);

/** A printable HTML page of the list (its own print CSS: black on white, rows kept whole, header on every page). */
export function bomHtml(b: Bom, title: string) {
  const sections = (['parts', 'wiring', 'tools'] as BomSection[])
    .map((section) => {
      const lines = b.lines.filter((l) => l.section === section);
      if (!lines.length) return '';
      return `<h2>${esc(tr(SECTION_NAMES[section]))}</h2><table><thead><tr><th>✓</th>${['Qty', 'Designators', 'Description', 'Package', 'Notes'].map((h) => `<th>${esc(tr(h))}</th>`).join('')}</tr></thead><tbody>${lines
        .map((l) => `<tr><td class="box">☐</td><td class="n">${l.qty}</td><td>${esc(refList(l.refs))}</td><td>${esc(itemText(l))}</td><td>${esc(tr(l.pkg))}</td><td>${esc(tr(l.notes))}</td></tr>`)
        .join('')}</tbody></table>`;
    })
    .join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
body { font: 10.5pt system-ui, sans-serif; color: #000; background: #fff; margin: 1.5cm; }
h1 { font-size: 15pt; margin: 0 0 0.2em; } h2 { font-size: 11.5pt; margin: 1.2em 0 0.3em; } p { margin: 0; color: #444; }
table { border-collapse: collapse; width: 100%; } th, td { border-bottom: 1px solid #bbb; padding: 3px 6px; text-align: left; vertical-align: top; }
th { border-bottom: 1.5px solid #000; font-weight: 600; } td.n { text-align: right; } td.box { width: 1em; }
thead { display: table-header-group; } tr { break-inside: avoid; }
@page { margin: 1.2cm; } @media print { body { margin: 0; } }
</style></head><body><h1>${esc(title)}</h1><p>${tr`${total(b, 'parts')} components in ${b.lines.filter((l) => l.section === 'parts').length} kinds`}</p>${sections || `<p>${tr('The board is empty.')}</p>`}</body></html>`;
}
