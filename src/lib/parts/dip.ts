
import { to220, TO220_BOX } from './semis';
import { OPAMP_LIB, OPAMP_MODELS, modelParam, modelOf, opampUnit, srText, withModels, type Model } from './models';
import { OPAMP_OMITS, opamps } from './opamp-models';
import { METAL, leg, type PartDef, type Params, type Solid } from './types';

// DIP (dual in-line) package, seen from above with the notch on the left: pin 1 at the bottom left, the pins counted
// counter-clockwise (1 … n/2 left to right along the bottom row, the rest right to left along the top row). The rows
// are 3 pitches (7.62 mm) apart, so the chip straddles the board's center channel: pin 1 in row f, the top row in row e.

/** Pins named in order from pin 1, with what each one does; ids are the pin numbers. */
export const dipPins = (names: string[], does: string[]): PartDef['pins'] =>
  names.map((name, k) => {
    const half = names.length / 2;
    return { id: String(k + 1), x: k < half ? k : names.length - 1 - k, y: k < half ? 0 : -3, name: `pin ${k + 1}: ${name}`, does: does[k] };
  });

/** Black epoxy body with the pin-1 notch and dimple and the type printed on top; flat legs into the holes. */
export function dipArt(n: number, text: string): PartDef['art'] {
  const x0 = -0.55;
  const x1 = n / 2 - 0.45;
  const cols = Array.from({ length: n / 2 }, (_, k) => k);
  const size = Math.min(0.85, (1.6 * (x1 - x0)) / text.length, (x1 - x0 - 0.5) / (0.62 * text.length));
  // Outline from above, the notch a half circle cut into the left end.
  const notch = Array.from({ length: 13 }, (_, k): [number, number] => {
    const a = -Math.PI / 2 + (k * Math.PI) / 12;
    return [x0 + 0.35 * Math.cos(a), -1.5 + 0.35 * Math.sin(a)];
  });
  return {
    '2d': () => `
    ${cols.map((x) => `<rect x="${x - 0.22}" y="-0.4" width="0.44" height="0.45" fill="#b9bcc1"/><rect x="${x - 0.22}" y="-3.05" width="0.44" height="0.45" fill="#b9bcc1"/>`).join('')}
    <path d="M${x0} -2.7 H${x1} V-0.3 H${x0} V-1.15 A0.35 0.35 0 0 0 ${x0} -1.85 Z" fill="#1d1d1f" stroke="#000" stroke-width="0.05"/>
    <path d="M${x0 + 0.1} -2.6 H${x1 - 0.1}" stroke="#fff" stroke-width="0.06" opacity="0.18"/>
    <circle cx="0" cy="-0.75" r="0.17" fill="#3a3a3d"/>
    <text x="${(x0 + x1) / 2 + 0.15}" y="${-1.5 + size * 0.35}" font-size="${size}" fill="#d5d5d5" text-anchor="middle" font-family="ui-monospace, Menlo, Consolas, monospace" font-weight="bold">${text}</text>`,
    // DIP: 3.3 mm thick body 0.6 mm above the board; each leg leaves the body's side, bends down and narrows into its hole.
    '3d': () => [
      ...cols.flatMap((x) =>
        ([[0, -0.3], [-3, -2.7]] as const).flatMap(([y, edge]): Solid[] => [
          leg(x, y, 0.4),
          { box: [0.55, Math.abs(edge - y) + 0.06, 0.1], at: [x, (y + edge) / 2, 0.85], color: METAL },
          { box: [0.55, 0.1, 0.5], at: [x, y, 0.62], color: METAL },
        ]),
      ),
      { prism: [[x0, -2.7], ...notch, [x0, -0.3], [x1, -0.3], [x1, -2.7]], z: [0.25, 1.55], color: '#1b1b1d' },
      { cyl: [0.17, 0.04], at: [0, -0.75, 1.55], color: '#3a3a3d' },
      { decal: text, size: [x1 - x0 - 0.6, 1.1], at: [(x0 + x1) / 2 + 0.15, -1.5, 1.56], color: '#d0d0d0' },
    ],
  };
}

/** Components-panel icon of a chip: a box with the type and leads on both sides. */
export const chipIcon = (text: string) =>
  `<rect x='0.8' y='-1.1' width='2.4' height='2.2' rx='0.12'/><path d='M0.8 -0.4A0.3 0.3 0 0 1 0.8 0.2M0.2 -0.6H0.8M0.2 0.6H0.8M3.2 -0.6H3.8M3.2 0.6H3.8'/><text x='2.05' y='0.25' text-anchor='middle' style='font-size:${Math.min(0.75, 3.2 / text.length)}px'>${text}</text>`;

/** Small pin-number and pin-name text for schematic symbols. */
export const tag = (x: number, y: number, text: string, anchor: 'start' | 'middle' | 'end' = 'start', size = 0.5) =>
  `<text x='${x}' y='${y}' text-anchor='${anchor}' style='font-size:${size}px'>${text}</text>`;

const timerModels: Model[] = [
  { id: 'NE555', name: 'NE555', aka: ['LM555', 'SA555', 'NE555P'], fidelity: 'datasheet', pkg: 'DIP-8', about: 'the classic 555, supply 4.5–16 V' },
  ...['TLC555', 'LMC555', 'ICM7555'].map((id): Model => ({ id, name: id, fidelity: 'datasheet', pkg: 'DIP-8', about: 'CMOS version of the 555, supply from 2 V',
    sim: () => [{ kind: 'ne555', pins: ['1', '2', '3', '4', '5', '6', '7', '8'], params: {}, uid: 'cmos-555' }] })),
];
export const ne555 = withModels({
  type: 'ne555',
  name: 'NE555 timer',
  group: 'Integrated circuits',
  box: [-0.6, -3.05, 3.6, 0.05],
  symbol: chipIcon('555'),
  // Astable: R1 from + to DIS (7), R2 from DIS to THR (6) joined with TRIG (2), C from there to −:
  // f ≈ 1.44 / ((R1 + 2·R2)·C). RESET (4) must be tied to + for the timer to run.
  pins: dipPins(['GND (−)', 'TRIG (trigger, starts a pulse below ⅓ Vcc)', 'OUT (output)', 'RESET (tie to +)', 'CV (control voltage, ⅔ Vcc)', 'THR (threshold, ends a pulse above ⅔ Vcc)', 'DIS (discharge)', 'VCC (+, 4.5–16 V)'], [
    'to −', 'a pulse starts when it falls below ⅓ of VCC', 'high (near VCC) during a pulse, low otherwise', 'low stops the timer: tie to +',
    'sets the thresholds; usually 10 nF to − or open', 'the pulse ends when it rises above ⅔ of VCC', 'shorted to − between pulses: empties the timing capacitor', 'to +',
  ]),
  models: timerModels,
  params: { model: modelParam(timerModels) },
  defaults: { model: 'NE555' },
  sim: () => [{ kind: 'ne555', pins: ['1', '2', '3', '4', '5', '6', '7', '8'], params: {} }],
  label: () => 'NE555',
  art: {
    '2d': (p, v) => dipArt(8, String(p.model ?? 'NE555'))['2d'](p, v),
    '3d': (p, v) => dipArt(8, String(p.model ?? 'NE555'))['3d'](p, v),
  },
} satisfies PartDef);

export const lm311 = {
  type: 'lm311',
  name: 'LM311 comparator',
  group: 'Integrated circuits',
  box: [-0.6, -3.05, 3.6, 0.05],
  symbol: "<path d='M1 -1.3V1.3L3.2 0ZM0 -0.65H1M0 0.65H1M3.2 0H4M1.25 -0.65H1.65M1.45 -0.85V-0.45M1.25 0.65H1.65M1.85 0.35H2.2V-0.35H2.55'/>",
  // Open-collector output (7): it pulls down to GND when IN+ < IN− and lets go otherwise, so it needs a pull-up
  // resistor or a load (an LED with its resistor) to +. In single-supply use pins 1 and 4 both go to −.
  // Simulated as one half of an LM393 comparator; the balance/strobe pins 5 and 6 stay unconnected.
  pins: dipPins(['GND (output emitter, to −)', 'IN+ (non-inverting)', 'IN− (inverting)', 'V− (to −)', 'BALANCE (leave open)', 'BAL/STROBE (leave open)', 'OUT (open collector)', 'V+ (+, 5–30 V)'], [
    'emitter of the output transistor: to −', 'output lets go when IN+ is above IN−', 'output pulls low when IN− is above IN+', 'negative supply: to −',
    'offset trim: leave open', 'offset trim / strobe: leave open', 'pulls low or lets go: needs a pull-up resistor or a load to +', 'to +',
  ]),
  params: {},
  defaults: {},
  sim: () => [{ kind: 'lm393', pins: ['7', '3', '2', '4', '', '', '', '8'], params: {} }],
  label: () => 'LM311',
  art: dipArt(8, 'LM311'),
} satisfies PartDef;

// The dual op-amp: found by searching (the panel offers the single one).
// Generic, LM358 and LM321 run on the engine's own LM358 (gain, bandwidth, slew rate, output swing and current
// limit); TL07x and NE553x on the op-amp element with their datasheet values (engine/opamp.ts). The `spice` field is
// the same op-amp as a SPICE subcircuit, kept for the SPICE export and checks against ngspice.
const dual = (use: string) => ({ text: OPAMP_LIB, use, pins: ['1', '2', '3', '4', '5', '6', '7', '8'] });
/** Both halves of a dual op-amp in DIP-8 (OUT A, IN− A, IN+ A, V−, IN+ B, IN− B, OUT B, V+). */
const dualSim = (model: string) => () => [opampUnit(model, ['3', '2', '8', '4', '1']), opampUnit(model, ['5', '6', '8', '4', '7'])];
const tl = OPAMP_MODELS.TL072;
const ne = OPAMP_MODELS.NE5532;
const dualModels: Model[] = [
  { id: 'LM358', name: 'LM358', aka: ['LM2904', 'LM358N'], fidelity: 'datasheet', pkg: 'DIP-8', about: 'dual op-amp, single supply 3–32 V, output down to 0 V', values: 'the simulator\'s own LM358: 1 MHz, 0.3 V/µs', omits: OPAMP_OMITS },
  { id: 'TL072', name: 'TL072', fidelity: 'datasheet', pkg: 'DIP-8', about: 'dual JFET-input op-amp, fast, ±18 V', values: `gain 106 dB, 3 MHz, ${srText(tl.sr)}, 1.5 V from each rail`, omits: OPAMP_OMITS, kind: 'Op-amp, dual', sim: dualSim('TL072'), spice: dual('dual_tl072') },
  { id: 'NE5532', name: 'NE5532', aka: ['SA5532'], fidelity: 'datasheet', pkg: 'DIP-8', about: 'dual low-noise op-amp for audio, ±20 V', values: `gain 100 dB, 10 MHz, ${srText(ne.sr)}, 2 V from each rail`, omits: OPAMP_OMITS, kind: 'Op-amp, dual', sim: dualSim('NE5532'), spice: dual('dual_ne5532') },
  ...opamps(['TL082', 'TL062', 'LF353', 'LM1458', 'RC4558', 'LM833', 'OPA2134', 'LM4562', 'MCP602', 'MCP6002', 'MCP6022', 'LMV358', 'OPA2340', 'LMC6482', 'TLC2272', 'TLV2372'], 'DIP-8', [['3', '2', '8', '4', '1'], ['5', '6', '8', '4', '7']], 'Op-amp, dual'),
];
export const lm358 = withModels({
  type: 'lm358',
  name: 'Op-amp (dual)',
  words: ['wzmacniacz', 'operacyjny', 'podwójny', 'opamp', 'amplifier', 'dual'],
  group: 'Integrated circuits',
  box: [-0.6, -3.05, 3.6, 0.05],
  symbol: "<path d='M1 -1.3V1.3L3.2 0ZM0 -0.65H1M0 0.65H1M3.2 0H4M1.25 -0.65H1.65M1.45 -0.85V-0.45M1.25 0.65H1.65'/>",
  // Two op-amps (A: pins 1–3, B: pins 5–7) on one supply (8 = +, 4 = −). The output swings from about 0 V to
  // 1.5 V below the supply. As a comparator the output is high when IN+ > IN−; with feedback R2 from OUT to IN− and
  // R1 from IN− to ground it amplifies IN+ by 1 + R2/R1.
  pins: dipPins(['OUT A', 'IN− A (inverting)', 'IN+ A (non-inverting)', 'GND (−)', 'IN+ B (non-inverting)', 'IN− B (inverting)', 'OUT B', 'VCC (+, 3–32 V)'], [
    'output of op-amp A', 'op-amp A: output goes down when this goes up', 'op-amp A: output goes up when this goes up', 'to −',
    'op-amp B: output goes up when this goes up', 'op-amp B: output goes down when this goes up', 'output of op-amp B', 'to +',
  ]),
  models: dualModels,
  params: { model: modelParam(dualModels) },
  defaults: { model: 'LM358' },
  sim: () => [{ kind: 'lm358', pins: ['1', '2', '3', '4', '5', '6', '7', '8'], params: {} }],
  label: () => 'LM358',
  art: {
    '2d': (p, v) => dipArt(8, String(p.model ?? 'LM358'))['2d'](p, v),
    '3d': (p, v) => dipArt(8, String(p.model ?? 'LM358'))['3d'](p, v),
  },
} satisfies PartDef);

/** The op-amp macromodels on the single op-amp's pins: in+ in− V+ V− out. */
const macro = (use: string) => ({ text: OPAMP_LIB, use, pins: ['3', '2', '7', '4', '6'] });
/** The engine's LM358 on the single pinout: OUT A, IN− A, IN+ A, GND, then the unused B half, VCC. */
const asLm358 = (params: Record<string, number> = {}) => [{ kind: 'lm358', pins: ['6', '2', '3', '4', '', '', '', '7'], params }];
/** LM321: the single LM358 (TI datasheet: 1 MHz, 0.4 V/µs). */
const LM321 = { gbw: 1e6, slewRate: 0.4e6 };
const opampModels: Model[] = [
  { id: 'generic', name: 'Generic', fidelity: 'ideal', about: 'a typical single-supply op-amp (like one half of an LM358)', values: '1 MHz, 0.3 V/µs', omits: OPAMP_OMITS },
  { id: 'LM321', name: 'LM321', aka: ['LM358'], fidelity: 'datasheet', pkg: 'DIP-8', about: 'single version of the LM358: single supply, output down to 0 V', values: `gain 100 dB, 1 MHz, ${srText(LM321.slewRate)}`, omits: OPAMP_OMITS, sim: () => asLm358(LM321), spice: macro('lm358') },
  { id: 'TL071', name: 'TL071', aka: ['TL072'], fidelity: 'datasheet', pkg: 'DIP-8', about: 'single version of the TL072: JFET inputs, fast', values: `gain 106 dB, 3 MHz, ${srText(tl.sr)}, 1.5 V from each rail`, omits: OPAMP_OMITS, sim: () => [opampUnit('TL071', ['3', '2', '7', '4', '6'])], spice: macro('tl072') },
  { id: 'NE5534', name: 'NE5534', aka: ['NE5532'], fidelity: 'datasheet', pkg: 'DIP-8', about: 'single version of the NE5532: low noise, audio', values: `gain 100 dB, 10 MHz, ${srText(ne.sr)}, 2 V from each rail`, omits: OPAMP_OMITS, sim: () => [opampUnit('NE5534', ['3', '2', '7', '4', '6'])], spice: macro('ne5532') },
  ...opamps(['LM741', 'TL081', 'TL061', 'LF351', 'LF356', 'OP07', 'OP27', 'CA3140', 'LM318', 'OPA134', 'CA3130', 'MCP601'], 'DIP-8', [['3', '2', '7', '4', '6']]),
];
export const opamp = withModels({
  type: 'opamp',
  name: 'Op-amp (single)',
  words: ['wzmacniacz', 'operacyjny', 'wzmacniacz operacyjny', 'opamp', 'amplifier', 'komparator'],
  group: 'Integrated circuits',
  box: [-0.6, -3.05, 3.6, 0.05],
  symbol: "<path d='M1 -1.3V1.3L3.2 0ZM0 -0.65H1M0 0.65H1M3.2 0H4M1.25 -0.65H1.65M1.45 -0.85V-0.45M1.25 0.65H1.65'/>",
  // One op-amp in the standard single pinout (as LM741, TL071, LM321 in DIP-8). Generic: one half of an LM358,
  // single supply, the output swings from about 0 V to 1.5 V below V+. As a comparator the output is high when
  // IN+ > IN−; with feedback R2 from OUT to IN− and R1 from IN− to ground it amplifies IN+ by 1 + R2/R1.
  pins: dipPins(
    ['OFFSET N1 (leave open)', 'IN− (inverting)', 'IN+ (non-inverting)', 'V− (−)', 'OFFSET N2 (leave open)', 'OUT (output)', 'V+ (+, 3–32 V)', 'NC (not connected)'],
    ['offset trim: leave open', 'output goes down when this goes up', 'output goes up when this goes up', 'negative supply: to −', 'offset trim: leave open', 'the amplified difference, 0 V to V+ − 1.5 V', 'to +', 'not connected inside'],
  ),
  models: opampModels,
  params: { model: modelParam(opampModels) },
  defaults: { model: 'generic' },
  sim: () => asLm358(),
  label: () => 'op-amp',
  art: {
    '2d': (p, v) => dipArt(8, p.model && p.model !== 'generic' ? String(p.model) : 'OP AMP')['2d'](p, v),
    '3d': (p, v) => dipArt(8, p.model && p.model !== 'generic' ? String(p.model) : 'OP AMP')['3d'](p, v),
  },
} satisfies PartDef);

// The 78xx fixed regulators: the same chip for each output voltage (L7805 = 5 V, L7812 = 12 V…), same pinout and
// package; each needs about 2 V more at its input than it gives out.
const REG78 = [5, 6, 8, 9, 10, 12, 15, 18, 24];
const OMITS78 = ['ripple rejection', 'line and load regulation errors', 'thermal shutdown'];
const reg78Models: Model[] = REG78.map((v) => {
  const n = String(v).padStart(2, '0');
  return {
    id: `L78${n}`, name: `L78${n}`, aka: [`LM78${n}`, `78${n}`, `MC78${n}`], fidelity: 'datasheet', pkg: 'TO-220',
    about: `fixed ${v} V regulator, 1 A`, values: `${v} V out, 2 V dropout, 1 A limit`, omits: OMITS78,
    sim: () => [{ kind: 'linear_reg', pins: ['in', 'gnd', 'out'], params: { vout: v, vdropout: 2, iLimit: 1 } }],
  };
});
// Low-dropout regulators with the pins of the 78xx.
const ldo = (id: string, v: number, amps: number, drop: number, aka: string[]): Model => ({
  id, name: id, aka, fidelity: 'datasheet', pkg: 'TO-220', about: `fixed ${v} V regulator, ${amps} A`, values: `${v} V out, ${drop} V dropout, ${amps} A limit`, omits: OMITS78, max: { amps },
  sim: () => [{ kind: 'linear_reg', pins: ['in', 'gnd', 'out'], params: { vout: v, vdropout: drop, iLimit: amps } }],
});
reg78Models.push(ldo('LM2940-5', 5, 1, 0.5, ['LM2940CT-5']), ldo('LM2940-12', 12, 1, 0.5, ['LM2940CT-12']), ldo('L4940V5', 5, 1.5, 0.5, []));
/** The output voltage of a regulator's model. */
export const vout78 = (p: Params) => Number(modelOf({ models: reg78Models }, p)?.sim?.(p)[0].params.vout ?? 5);
export const l7805 = withModels({
  type: 'l7805',
  name: '78xx voltage regulator',
  group: 'Integrated circuits',
  symbol: "<rect x='1' y='-0.9' width='2' height='1.4'/><path d='M0 -0.2H1M3 -0.2H4M2 0.5V1.3'/><text x='2' y='0.05' text-anchor='middle' style='font-size:0.6px'>78xx</text>",
  // Seen from the front (printed side): IN, GND, OUT. It needs 2 V more at IN than it gives out (7 V for the 7805);
  // the volts it drops turn into heat. A 100 nF capacitor at the input and at the output keeps it stable on a real board.
  pins: [
    { id: 'in', x: 0, y: 0, name: 'IN (input, up to 35 V)', does: 'unregulated input, at least 2 V above the output' },
    { id: 'gnd', x: 1, y: 0, name: 'GND (−, tab)', does: 'common ground (−)' },
    { id: 'out', x: 2, y: 0, name: 'OUT (output)', does: 'regulated output (5 V for the 7805, 12 V for the 7812…)' },
  ],
  sim: (p) => [{ kind: 'linear_reg', pins: ['in', 'gnd', 'out'], params: { vout: vout78(p), vdropout: 2, iLimit: 1 } }],
  label: (p) => String(p.model ?? 'L7805'),
  detail: (p) => `${vout78(p)} V out`,
  box: TO220_BOX,
  models: reg78Models,
  params: { model: modelParam(reg78Models) },
  defaults: { model: 'L7805' },
  art: {
    '2d': (p, v) => to220(String(p.model ?? 'L7805'), 'CV')['2d'](p, v),
    '3d': (p, v) => to220(String(p.model ?? 'L7805'), 'CV')['3d'](p, v),
  },
} satisfies PartDef);

const OMITS317 = ['ADJ pin current (50 µA)', 'ripple rejection', 'thermal shutdown'];
const adjustable = (id: string, amps: number): Model => ({
  id, name: id, aka: [`${id}T`], fidelity: 'datasheet', pkg: 'TO-220', about: `adjustable regulator 1.25–32 V, ${amps} A`, values: `1.25 V reference, 2 V dropout, ${amps} A limit`, omits: OMITS317, max: { amps },
  sim: () => [{ kind: 'lm317', pins: ['in', 'adj', 'out'], params: { vref: 1.25, vdropout: 2, iLimit: amps } }],
});
export const lm317 = withModels({
  type: 'lm317',
  name: 'LM317 adjustable regulator',
  words: ['stabilizator', 'regulowany', 'regulator', 'zasilacz', 'LDO'],
  group: 'Integrated circuits',
  ref: 'u',
  symbol: "<rect x='1' y='-0.9' width='2' height='1.4'/><path d='M0 -0.2H1M3 -0.2H4M2 0.5V1.3'/><text x='2' y='0.05' text-anchor='middle' style='font-size:0.55px'>317</text>",
  // Seen from the front: ADJ, OUT, IN. It keeps 1.25 V between OUT and ADJ: R1 (240 Ω) from OUT to ADJ and R2 from
  // ADJ to − give Vout = 1.25 V · (1 + R2/R1). It needs about 2 V more at IN than it gives out.
  pins: [
    { id: 'adj', x: 0, y: 0, name: 'ADJ (adjust)', does: 'between R1 (to OUT) and R2 (to −): sets the output' },
    { id: 'out', x: 1, y: 0, name: 'OUT (output, tab)', does: '1.25 V above ADJ' },
    { id: 'in', x: 2, y: 0, name: 'IN (input, up to 40 V)', does: 'unregulated input, at least 2 V above the output' },
  ],
  models: [{ id: 'LM317', name: 'LM317', aka: ['LM317T'], fidelity: 'datasheet', pkg: 'TO-220', about: 'adjustable regulator 1.25–37 V, 1.5 A', values: '1.25 V reference, 2 V dropout, 1.5 A limit', omits: OMITS317 }, adjustable('LM350', 3), adjustable('LM338', 5)],
  params: { model: { label: 'Model', hidden: true, options: [['LM317', 'LM317'], ['LM350', 'LM350'], ['LM338', 'LM338']] } },
  defaults: { model: 'LM317' },
  sim: () => [{ kind: 'lm317', pins: ['in', 'adj', 'out'], params: { vref: 1.25, vdropout: 2, iLimit: 1.5 } }],
  label: () => 'LM317',
  box: TO220_BOX,
  art: {
    '2d': (p, v) => to220(String(p.model ?? 'LM317'), 'T')['2d'](p, v),
    '3d': (p, v) => to220(String(p.model ?? 'LM317'), 'T')['3d'](p, v),
  },
} satisfies PartDef);
