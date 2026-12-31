// Logic chips (the Digital group): what the engine offers, the catalog entries that give a chip its logic family and
// supply range, and the helpers the chip part files are built with.
//
// The engine models 74-series gates (74LS00/04/08/32/86, 74HC14), the 74HC74 flip-flop, 74HC595, 74LS47, 74LS161,
// CD4017, CD4060 and CD4511. A CMOS 4000 chip or a 74HC gate without its own model uses the gate model of the same
// function with its own pinout and a catalog entry of its family (thresholds 30 % / 70 % of the supply, 3–15 V for
// CMOS 4000, 2–6 V for 74HC). A few chips are built from several models joined inside the part ('~' pins): the NOR
// gate (OR + inverter), the CD4013 (74HC74 + inverters for its active-high SET and RESET) and the CD4026 (counter,
// decoder and gates).
import { BUNDLED_DEFAULT_PARTS, getPartLibrary, setPartLibrary } from 'brownout';
import { chipIcon, dipArt, dipPins } from './dip';
import { modelParam, withModels, type Model } from './models';
import type { PartDef, Params, SimElement } from './types';

type CatalogPart = (typeof BUNDLED_DEFAULT_PARTS)[number];
const bundled = (kind: string) => BUNDLED_DEFAULT_PARTS.find((p) => p.kind === kind)!;

/** Engine kinds of the logic chips. */
const KINDS = ['74ls00', '74ls04', '74ls08', '74ls32', '74ls86', '74hc14', '74hc74', '74hc595', '74ls47', '74ls161', 'cd4017', 'cd4060', 'cd4511'];
/** Engine pin names of each logic kind, in package order. */
export const CHIP_KINDS: Record<string, string[]> = Object.fromEntries(KINDS.map((k) => [k, bundled(k).pin_layout.map((p) => p.id)]));
/** Engine pin names of each logic kind's outputs and its ground pin (for the simulator's start-up kick). */
export const CHIP_OUTPUTS: Record<string, { out: string[]; gnd?: string }> = Object.fromEntries(
  KINDS.map((k) => {
    const layout = bundled(k).pin_layout;
    return [k, { out: layout.filter((p) => p.function === 'output').map((p) => p.id), gnd: layout.find((p) => p.function === 'gnd')?.id }];
  }),
);
/** Pins of each logic kind that are inputs (they draw no current). */
export const CHIP_INPUTS: Record<string, Set<string>> = Object.fromEntries(
  KINDS.map((k) => [k, new Set(bundled(k).pin_layout.filter((p) => ['input', 'clock', 'enable', 'reset', 'load'].includes(String(p.function))).map((p) => p.id))]),
);

// Driver chips read logic levels too, and their outputs drive loads; they come in one version, not in families.
for (const k of ['uln2003', 'uln2803', 'l293d']) {
  const layout = bundled(k).pin_layout;
  CHIP_KINDS[k] = layout.map((p) => p.id);
  CHIP_OUTPUTS[k] = { out: layout.filter((p) => p.function === 'output').map((p) => p.id), gnd: layout.find((p) => p.function === 'gnd')?.id };
  CHIP_INPUTS[k] = new Set(layout.filter((p) => ['input', 'enable'].includes(String(p.function))).map((p) => p.id));
}

const CMOS4000 = { logic_family: 'CMOS-4000', vcc_range: { min: 3, nominal: 5, max: 15 }, io_max: 0.0068, v_input: { v_il_max: 1.5, v_ih_min: 3.5 }, vth_tol: 0.05 };
const LS = { logic_family: 'LS-TTL', vcc_range: { min: 4.75, nominal: 5, max: 5.25 }, io_max: 0.008, v_input: { v_il_max: 0.8, v_ih_min: 2 }, vth_tol: 0.05 };
/** 74HCT: CMOS outputs, inputs that read TTL levels. */
const HCT = { logic_family: 'HCT (TTL levels)', vcc_range: { min: 4.5, nominal: 5, max: 5.5 }, io_max: 0.02, v_input: { v_il_max: 0.8, v_ih_min: 2 }, vth_tol: 0.05 };
/** 74AC and 74ACT: fast CMOS with strong outputs. */
const AC = { logic_family: 'AC (HC-CMOS)', vcc_range: { min: 2, nominal: 5, max: 6 }, io_max: 0.024, v_input: { v_il_max: 1.5, v_ih_min: 3.5 }, vth_tol: 0.05, prop_delay_ns: 6 };
const ACT = { ...AC, logic_family: 'ACT (TTL levels)', vcc_range: { min: 4.5, nominal: 5, max: 5.5 }, v_input: { v_il_max: 0.8, v_ih_min: 2 } };
const HC = { logic_family: 'HC-CMOS', vcc_range: { min: 2, nominal: 5, max: 6 }, io_max: 0.02, v_input: { v_il_max: 1.5, v_ih_min: 3.5 }, vth_tol: 0.05 };
/** Catalog entries of our own: a gate model with another family's supply range and thresholds. */
const OWN: [uid: string, kind: string, specs: object][] = [
  ['ic-74hc00', '74ls00', HC], ['ic-74hc04', '74ls04', HC], ['ic-74hc08', '74ls08', HC], ['ic-74hc32', '74ls32', HC], ['ic-74hc86', '74ls86', HC],
  ['cmos-nand', '74ls00', CMOS4000], ['cmos-not', '74ls04', CMOS4000], ['cmos-and', '74ls08', CMOS4000], ['cmos-or', '74ls32', CMOS4000],
  ['cmos-xor', '74ls86', CMOS4000], ['cmos-dff', '74hc74', CMOS4000], ['cmos-counter', '74ls161', CMOS4000],
  // The CD4026's segment outputs are weaker than a CD4511's: they light a display without resistors (about 14 mA a
  // segment at 9 V).
  ['cmos-decoder', 'cd4511', { ...CMOS4000, io_max: 0.0045 }],
];
const ours: CatalogPart[] = OWN.map(([uid, kind, specs]) => ({ ...bundled(kind), uid, electrical_specs: specs as CatalogPart['electrical_specs'] }));
setPartLibrary([...getPartLibrary().filter((p) => !ours.some((o) => o.uid === p.uid)), ...ours]);

/** Logic families a chip is made in, with the supply each needs. */
export type LogicFamily = 'HC' | 'HCT' | 'LS' | 'AC' | 'ACT' | 'CD';
export const FAMILY: Record<LogicFamily, { specs: object; supply: string; about: string }> = {
  HC: { specs: HC, supply: '2–6 V', about: 'CMOS, supply 2–6 V, inputs switch at 30 % and 70 % of it' },
  HCT: { specs: HCT, supply: '4.5–5.5 V', about: 'CMOS, supply 5 V, inputs read TTL levels (0.8 V and 2 V)' },
  LS: { specs: LS, supply: '5 V', about: 'TTL, supply 5 V, inputs read 0.8 V and 2 V' },
  AC: { specs: AC, supply: '2–6 V', about: 'fast CMOS with strong outputs, supply 2–6 V, inputs switch at 30 % and 70 % of it' },
  ACT: { specs: ACT, supply: '4.5–5.5 V', about: 'fast CMOS with strong outputs, supply 5 V, inputs read TTL levels (0.8 V and 2 V)' },
  CD: { specs: CMOS4000, supply: '3–15 V', about: 'CMOS, supply 3–15 V, slow, weak outputs' },
};
/** Pins of the chips made of data (logic-chips.ts), by engine kind: what the catalog needs to know about them. */
type LogicPin = { id: string; function: string };
/** Catalog entry of `kind` in a logic family. */
const uidIn = (kind: string, family: LogicFamily) => `${family}:${kind}`;
const entriesOf = (kind: string, base: CatalogPart, schmitt = false): CatalogPart[] =>
  (Object.keys(FAMILY) as LogicFamily[]).map((family) => {
    const specs = FAMILY[family].specs as typeof HC;
    // Schmitt inputs: thresholds at 5 V, they scale with the supply.
    const v_input = schmitt ? { ...specs.v_input, ...(family === 'LS' || family === 'HCT' || family === 'ACT' ? { v_t_plus: 1.7, v_t_minus: 0.9 } : { v_t_plus: 2.9, v_t_minus: 1.9 }) } : specs.v_input;
    return { ...base, kind, uid: uidIn(kind, family), electrical_specs: { prop_delay_ns: 20, ...specs, v_input } } as unknown as CatalogPart;
  });
setPartLibrary([...getPartLibrary(), ...KINDS.flatMap((k) => entriesOf(k, bundled(k), k === '74hc14'))]);
/** Adds a chip made of data to the engine catalog and the tables above. */
export function addLogicKind(kind: string, name: string, pins: LogicPin[], schmitt: boolean) {
  const base = { ...bundled('74ls00'), name, pin_layout: pins } as unknown as CatalogPart;
  const uids = entriesOf(kind, base, schmitt);
  setPartLibrary([...getPartLibrary().filter((p) => p.kind !== kind), ...uids]);
  CHIP_KINDS[kind] = pins.map((p) => p.id);
  CHIP_OUTPUTS[kind] = { out: pins.filter((p) => p.function === 'output').map((p) => p.id), gnd: pins.find((p) => p.function === 'gnd')?.id };
  CHIP_INPUTS[kind] = new Set(pins.filter((p) => p.function === 'input').map((p) => p.id));
}

/** Chips also made as 74AC and 74ACT, by their number, and other numbers of the same chip. */
const FAST: Record<string, LogicFamily[]> = {
  ...Object.fromEntries(['00', '02', '04', '08', '14', '32', '74', '86', '138', '244', '245', '373', '374', '541', '573', '574'].map((n) => [n, ['AC', 'ACT'] as LogicFamily[]])),
  157: ['AC'], 161: ['AC'], 163: ['AC'],
};
const TWINS: Record<string, [LogicFamily, string][]> = { '74hc04': [['HC', '74HCU04']], cd4070: [['CD', 'CD4030']] };

/** The models of a chip: the same function in the logic families it is made in, the type's own first. A CMOS 4000
 *  chip may have a 74HC version (`hc`); a 74 one comes as HC, HCT and LS unless `only` lists fewer. */
export function familyModels(type: string, o: { hc?: string; only?: string[] } = {}): { supply: string; models: Model[] } {
  const [, own, digits] = /^(74hct|74hc|74ls|cd)(.+)$/.exec(type)!;
  const first = (own === 'cd' ? 'CD' : own.slice(2).toUpperCase()) as LogicFamily;
  const list: [LogicFamily, string][] =
    first === 'CD' ? [['CD', type.toUpperCase()], ...(o.hc ? [['HC', o.hc] as [LogicFamily, string]] : [])]
    : (['HC', 'HCT', 'LS'] as LogicFamily[]).filter((f) => f === first || (o.only ?? ['HC', 'HCT', 'LS']).includes(f)).sort((a, b) => +(b === first) - +(a === first)).concat(FAST[digits] ?? []).map((f) => [f, `74${f}${digits}`]);
  list.push(...(TWINS[type] ?? []));
  return {
    supply: FAMILY[first].supply,
    models: list.map(([f, id]) => ({ id, name: id, aka: f === 'CD' ? [id.replace('CD', 'HEF'), `${id}B`] : [`SN${id}`, digits.length < 4 ? `74${digits}` : id], fidelity: 'datasheet', pkg: '', about: FAMILY[f].about, family: f })),
  };
}
/** The elements of a chip in the logic family of its chosen model (the first model keeps the elements as given). */
export function inFamily(sim: SimElement[], models: Model[], p: Params): SimElement[] {
  const m = models.find((x) => x.id === p.model) ?? models[0];
  const own = m === models[0];
  return sim.map((e) => ({ ...e, params: { ...e.params }, uid: own && e.uid ? e.uid : uidIn(e.kind, m.family as LogicFamily) }));
}

/** The catalog entry of a kind's own model (several entries share a kind now, so each element names its entry). */
export const UID: Record<string, string> = Object.fromEntries(KINDS.map((k) => [k, bundled(k).uid]));

/** An engine element of `kind` with its pins (part pin ids, '~name' inside the part) in the engine's order. */
export const el = (kind: string, pins: string[], uid = UID[kind]): SimElement => ({ kind, pins, params: {}, uid });

/** Quad 2-input gate pins in the engine's order (1A 1B 1Y 2A 2B 2Y GND 3Y 3A 3B 4Y 4A 4B VCC) for a chip whose gates
 *  are [A, B, Y] pin ids, with its supply pins. */
export const quad = (gates: string[][], gnd: string, vcc: string) => [...gates[0], ...gates[1], gnd, gates[2][2], gates[2][0], gates[2][1], gates[3][2], gates[3][0], gates[3][1], vcc];
/** Hex inverter pins in the engine's order (1A 1Y 2A 2Y 3A 3Y GND 4Y 4A 5Y 5A 6Y 6A VCC). */
export const hex = (gates: string[][], gnd: string, vcc: string) => [...gates[0], ...gates[1], ...gates[2], gnd, gates[3][1], gates[3][0], gates[4][1], gates[4][0], gates[5][1], gates[5][0], vcc];

/** Gates of a gate chip for its schematic symbol: inputs and output (pin ids) of each, and the supply pins. */
export type Gates = { kind: 'nand' | 'nor' | 'and' | 'or' | 'xor' | 'xnor' | 'not' | 'schmitt' | 'buffer'; gates: string[][]; vcc: string; gnd: string; /** open-collector outputs */ open?: boolean; /** Schmitt inputs */ schmitt?: boolean; /** pins not connected inside */ nc?: string[] };
/** Schematic layout of every gate chip, by part type. */
export const GATES: Record<string, Gates> = {};

/** Pinout of the quad 2-input gates of the 74 series (74HC00/08/32/86) and of CMOS 4000 (CD4001/4011/4071/4081). */
export const PINS74 = [['1', '2', '3'], ['4', '5', '6'], ['9', '10', '8'], ['12', '13', '11']];
export const PINS4000 = [['1', '2', '3'], ['5', '6', '4'], ['8', '9', '10'], ['12', '13', '11']];
/** Hex inverters (74HC04, 74HC14, CD4069): [A, Y] of each. */
export const PINS_HEX = [['1', '2'], ['3', '4'], ['5', '6'], ['9', '8'], ['11', '10'], ['13', '12']];

const GATE_DOES: Record<Gates['kind'], string> = {
  nand: 'low only when both inputs are high', nor: 'high only when both inputs are low', and: 'high only when both inputs are high',
  or: 'high when either input is high', xor: 'high when the inputs differ', xnor: 'high when the inputs are the same', buffer: 'the same as its input', not: 'the opposite of its input', schmitt: 'the opposite of its input (Schmitt trigger: clean edges from slow inputs)',
};

/** The same for gates with more than two inputs. */
const GATE_DOES_N: Partial<Record<Gates['kind'], string>> = {
  nand: 'low only when all inputs are high', nor: 'high only when all inputs are low', and: 'high only when all inputs are high', or: 'high when any input is high',
};

/** Pin names and what they do for a gate chip: "1A (gate 1 input)", … and the supply pins. */
export function gatePins(g: Gates, supply: string, n = 14) {
  const names: string[] = [];
  const does: string[] = [];
  g.gates.forEach((gate, k) => {
    gate.forEach((id, j) => {
      const out = j === gate.length - 1;
      const letter = out ? 'Y' : 'ABCDEFGH'[j];
      const what = (gate.length > 3 && GATE_DOES_N[g.kind]) || GATE_DOES[g.kind];
      names[+id - 1] = `${k + 1}${letter} (gate ${k + 1} ${out ? 'output' : 'input'})`;
      does[+id - 1] = out ? g.open ? `gate ${k + 1} output, open collector (needs a pull-up resistor): ${what}` : `gate ${k + 1} output: ${what}` : `gate ${k + 1} input${g.gates[0].length > 2 ? ` ${letter}` : ''} (tie to − or + when unused)`;
    });
  });
  for (let k = 0; k < n; k++) (names[k] ??= 'NC'), (does[k] ??= 'not connected inside');
  const cmos = supply.startsWith('3');
  names[+g.gnd - 1] = cmos ? 'VSS (−)' : 'GND (−)';
  does[+g.gnd - 1] = 'to −';
  names[+g.vcc - 1] = `${cmos ? 'VDD' : 'VCC'} (+, ${supply})`;
  does[+g.vcc - 1] = 'to +';
  return { names, does };
}

/** Components-panel icon of a logic gate with the chip's number under it. */
export function gateIcon(kind: Gates['kind'], text: string) {
  const one = kind === 'not' || kind === 'schmitt' || kind === 'buffer';
  const ins = one ? "<path d='M0 -0.3H1.3'/>" : "<path d='M0 -0.75H1.35M0 0.15H1.35'/>";
  const y = -0.3;
  const body: Record<string, string> = {
    and: `<path d='M1.3 -1.2H2.2A0.9 0.9 0 0 1 2.2 0.6H1.3Z'/>`,
    nand: `<path d='M1.3 -1.2H2.2A0.9 0.9 0 0 1 2.2 0.6H1.3Z'/>`,
    or: `<path d='M1.15 -1.2Q2.4 -1.2 3.1 -0.3Q2.4 0.6 1.15 0.6Q1.6 -0.3 1.15 -1.2Z'/>`,
    nor: `<path d='M1.15 -1.2Q2.4 -1.2 3.1 -0.3Q2.4 0.6 1.15 0.6Q1.6 -0.3 1.15 -1.2Z'/>`,
    xor: `<path d='M1.3 -1.2Q2.5 -1.2 3.1 -0.3Q2.5 0.6 1.3 0.6Q1.75 -0.3 1.3 -1.2Z'/><path d='M1.0 -1.2Q1.45 -0.3 1.0 0.6'/>`,
    xnor: `<path d='M1.3 -1.2Q2.5 -1.2 3.1 -0.3Q2.5 0.6 1.3 0.6Q1.75 -0.3 1.3 -1.2Z'/><path d='M1.0 -1.2Q1.45 -0.3 1.0 0.6'/>`,
    not: `<path d='M1.3 -1.1L2.9 -0.3L1.3 0.5Z'/>`,
    buffer: `<path d='M1.3 -1.1L2.9 -0.3L1.3 0.5Z'/>`,
    schmitt: `<path d='M1.3 -1.1L2.9 -0.3L1.3 0.5Z'/><path d='M1.55 -0.1H1.95L2.05 -0.5H2.25M1.75 -0.1L1.85 -0.5H2.25' style='stroke-width:0.05'/>`,
  };
  const bubble = ['nand', 'nor', 'xnor', 'not', 'schmitt'].includes(kind);
  const out = bubble ? "<circle cx='3.22' cy='-0.3' r='0.16'/><path d='M3.38 -0.3H4'/>" : "<path d='M3.1 -0.3H4'/>";
  return `${ins}${body[kind]}${out}<text x='2.1' y='${y + 1.65}' text-anchor='middle' style='font-size:0.62px'>${text}</text>`;
}

/** A logic chip in a DIP package (Digital group). */
export function chip(d: {
  type: string; name: string; print: string; names: string[]; does: string[]; sim: SimElement[]; icon?: string; label?: string;
  /** The logic families it comes in (default: those of `familyModels`; none for `[]`). */
  models?: Model[];
}): PartDef {
  const n = d.names.length;
  const models = (d.models ?? []).map((m) => ({ ...m, pkg: `DIP-${n}` }));
  const text = (p: Params) => String(p.model ?? d.print);
  return withModels<PartDef>({
    type: d.type,
    name: d.name,
    group: 'Digital',
    box: [-0.6, -3.05, n / 2 - 0.4, 0.05],
    symbol: d.icon ?? chipIcon(d.print.replace(/^CD|^74(HC|LS)/, '')),
    pins: dipPins(d.names, d.does),
    ...(models.length ? { models } : {}),
    params: models.length ? { model: modelParam(models) } : {},
    defaults: models.length ? { model: models[0].id } : {},
    sim: (p) => (models.length ? inFamily(d.sim, models, p) : d.sim),
    label: () => d.label ?? d.print,
    art: models.length ? { '2d': (p, v) => dipArt(n, text(p))['2d'](p, v), '3d': (p, v) => dipArt(n, text(p))['3d'](p, v) } : dipArt(n, d.print),
  });
}

/** A quad 2-input or hex inverter gate chip. */
export function gateChip(d: { type: string; name: string; print: string; gates: Gates; supply: string; sim: SimElement[]; models?: Model[]; n?: number }): PartDef {
  GATES[d.type] = d.gates;
  const { names, does } = gatePins(d.gates, d.supply, d.n);
  return chip({ ...d, names, does, icon: gateIcon(d.gates.kind, d.print.replace(/^CD|^74(HC|LS)/, '')) });
}
