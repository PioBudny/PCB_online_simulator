// Digital chips (CMOS 4000 and 74HC/LS series): logic gates from one table, then the counters, flip-flops,
// shift register and decoders. Helpers in logic.ts.
import { chipIcon, dipArt, dipPins } from './dip';
import { PINS4000, PINS74, PINS_HEX, chip, el, familyModels, gateChip, hex, inFamily, quad, type Gates } from './logic';
import { modelParam, withModels } from './models';
import type { PartDef } from './types';

/** A gate chip: type, gates (name and kind), pin layout and its engine model with the logic family's model id. */
const gate = (type: string, what: string, kind: Gates['kind'], hc: boolean, model: string, uid?: string) => {
  const pins = kind === 'not' || kind === 'schmitt' ? PINS_HEX : hc ? PINS74 : PINS4000;
  return gateChip({
    type, name: `${type.toUpperCase()} ${what}`, print: type.toUpperCase(), models: familyModels(type).models, supply: hc ? '2–6 V' : '3–15 V',
    gates: { kind, gates: pins, gnd: '7', vcc: '14' },
    sim: [el(model, (pins === PINS_HEX ? hex : quad)(pins, '7', '14'), uid)],
  });
};
// 74HC gates: 2–6 V, simulated with the engine's 74LS models in the 74HC family (thresholds 30 % / 70 % of the
// supply); the 74HC14 has its own Schmitt-trigger model. CD4000 gates: 3–15 V, the same models in the CMOS family.
export const ic74hc00 = gate('74hc00', 'quad NAND gate', 'nand', true, '74ls00', 'ic-74hc00');
export const ic74hc04 = gate('74hc04', 'hex inverter', 'not', true, '74ls04', 'ic-74hc04');
export const ic74hc08 = gate('74hc08', 'quad AND gate', 'and', true, '74ls08', 'ic-74hc08');
export const ic74hc14 = gate('74hc14', 'hex Schmitt-trigger inverter', 'schmitt', true, '74hc14');
export const ic74hc32 = gate('74hc32', 'quad OR gate', 'or', true, '74ls32', 'ic-74hc32');
export const ic74hc86 = gate('74hc86', 'quad XOR gate', 'xor', true, '74ls86', 'ic-74hc86');
export const cd4011 = gate('cd4011', 'quad NAND gate', 'nand', false, '74ls00', 'cmos-nand');
export const cd4069 = gate('cd4069', 'hex inverter', 'not', false, '74ls04', 'cmos-not');
export const cd4070 = gate('cd4070', 'quad XOR gate', 'xor', false, '74ls86', 'cmos-xor');
export const cd4071 = gate('cd4071', 'quad OR gate', 'or', false, '74ls32', 'cmos-or');
export const cd4081 = gate('cd4081', 'quad AND gate', 'and', false, '74ls08', 'cmos-and');

// CD4001 quad NOR gate, 3–15 V. The engine has no NOR model: each gate is an OR gate (74LS32 model) whose output
// (a node inside the chip) feeds an inverter (74LS04 model), both in the CMOS 4000 family.
const inner = ['~1', '~2', '~3', '~4'];
export const cd4001 = gateChip({
  type: 'cd4001',
  name: 'CD4001 quad NOR gate',
  print: 'CD4001',
  supply: '3–15 V',
  gates: { kind: 'nor', gates: PINS4000, gnd: '7', vcc: '14' },
  sim: [
    el('74ls32', quad(PINS4000.map(([a, b], k) => [a, b, inner[k]]), '7', '14'), 'cmos-or'),
    // Inverters 5 and 6 are not used: inputs to −, outputs inside.
    el('74ls04', hex([...PINS4000.map((g, k) => [inner[k], g[2]]), ['7', '~5'], ['7', '~6']], '7', '14'), 'cmos-not'),
  ],
});

// Two D flip-flops, 2–6 V (the engine's 74HC74 model). Each rising clock edge copies D to Q; /PRE and /CLR are active low and act at once.
export const ic74hc74 = chip({
  type: '74hc74',
  models: familyModels('74hc74').models,
  name: '74HC74 dual D flip-flop',
  print: '74HC74',
  names: [
    '/1CLR (clear 1, active low)',
    '1D (data 1)',
    '1CLK (clock 1)',
    '/1PRE (preset 1, active low)',
    '1Q (output 1)',
    '/1Q (inverted output 1)',
    'GND (−)',
    '/2Q (inverted output 2)',
    '2Q (output 2)',
    '/2PRE (preset 2, active low)',
    '2CLK (clock 2)',
    '2D (data 2)',
    '/2CLR (clear 2, active low)',
    'VCC (+, 2–6 V)',
  ],
  does: [
    'low clears 1Q to low: tie to + (open counts as high)',
    'the level stored at the next rising clock edge (join to /1Q to toggle)',
    'rising edge copies 1D to 1Q',
    'low sets 1Q high: tie to + (open counts as high)',
    'takes the level of 1D at each rising clock edge',
    'always the opposite of 1Q',
    'to −',
    'always the opposite of 2Q',
    'takes the level of 2D at each rising clock edge',
    'low sets 2Q high: tie to + (open counts as high)',
    'rising edge copies 2D to 2Q',
    'the level stored at the next rising clock edge (join to /2Q to toggle)',
    'low clears 2Q to low: tie to + (open counts as high)',
    'to +',
  ],
  sim: [el('74hc74', Array.from({ length: 14 }, (_, k) => String(k + 1)))],
});

// 8-bit shift register with output latches, 2–6 V (the engine's 74HC595 model). SER is shifted in on each rising SRCLK edge; a rising RCLK edge copies the 8 bits to QA–QH.
export const ic74hc595 = chip({
  type: '74hc595',
  models: familyModels('74hc595', { only: ['HC', 'HCT'] }).models,
  name: '74HC595 shift register',
  print: '74HC595',
  names: [
    'QB (output 1)',
    'QC (output 2)',
    'QD (output 3)',
    'QE (output 4)',
    'QF (output 5)',
    'QG (output 6)',
    'QH (output 7)',
    'GND (−)',
    "QH' (serial out)",
    '/SRCLR (clear, active low)',
    'SRCLK (shift clock)',
    'RCLK (latch clock)',
    '/OE (output enable, active low)',
    'SER (serial data in)',
    'QA (output 0)',
    'VCC (+, 2–6 V)',
  ],
  does: [
    'latched bit 1',
    'latched bit 2',
    'latched bit 3',
    'latched bit 4',
    'latched bit 5',
    'latched bit 6',
    'latched bit 7 (the first bit shifted in, after 8 clocks)',
    'to −',
    'last bit of the shift register: to SER of the next 595',
    'low empties the shift register: tie to +',
    'rising edge shifts SER in, every bit one place on',
    'rising edge copies the shift register to the outputs',
    'low turns the outputs on: tie to −',
    'the bit shifted in at the next SRCLK edge',
    'latched bit 0 (the last bit shifted in)',
    'to +',
  ],
  sim: [el('74hc595', Array.from({ length: 16 }, (_, k) => String(k + 1)))],
});

// Synchronous 4-bit binary counter, 5 V TTL (the engine's 74LS161 model): counts 0–15 on rising CLK edges while ENP and ENT are high.
export const ic74ls161 = chip({
  type: '74ls161',
  models: familyModels('74ls161').models,
  name: '74LS161 4-bit binary counter',
  print: '74LS161',
  names: [
    '/CLR (clear, active low)',
    'CLK (clock)',
    'A (load input, 1)',
    'B (load input, 2)',
    'C (load input, 4)',
    'D (load input, 8)',
    'ENP (count enable)',
    'GND (−)',
    '/LOAD (load, active low)',
    'ENT (count enable, carry in)',
    'QD (output, 8)',
    'QC (output, 4)',
    'QB (output, 2)',
    'QA (output, 1)',
    'RCO (ripple carry out)',
    'VCC (+, 5 V)',
  ],
  does: [
    'low returns the count to 0 at once: tie to +',
    'rising edge counts one up (or loads A–D)',
    'loaded into QA when /LOAD is low',
    'loaded into QB when /LOAD is low',
    'loaded into QC when /LOAD is low',
    'loaded into QD when /LOAD is low',
    'high lets it count: tie to +',
    'to −',
    'low loads A–D at the next clock edge: tie to +',
    'high lets it count: tie to +',
    'bit worth 8 of the count',
    'bit worth 4 of the count',
    'bit worth 2 of the count',
    'bit worth 1 of the count',
    'high at count 15: enables the next counter',
    'to + (4.75–5.25 V)',
  ],
  sim: [el('74ls161', Array.from({ length: 16 }, (_, k) => String(k + 1)))],
});

// BCD to 7-segment decoder/driver, 5 V TTL (the engine's 74LS47 model). Open-collector outputs pull a segment low: use a common-anode display with a resistor per segment.
export const ic74ls47 = chip({
  type: '74ls47',
  models: familyModels('74ls47', { only: ['LS'] }).models,
  name: '74LS47 BCD to 7-segment decoder',
  print: '74LS47',
  names: [
    'B (input, 2)',
    'C (input, 4)',
    '/LT (lamp test)',
    '/BI/RBO (blanking)',
    '/RBI (ripple blanking in)',
    'D (input, 8)',
    'A (input, 1)',
    'GND (−)',
    'e (segment e)',
    'd (segment d)',
    'c (segment c)',
    'b (segment b)',
    'a (segment a)',
    'g (segment g)',
    'f (segment f)',
    'VCC (+, 5 V)',
  ],
  does: [
    'bit worth 2 of the number shown',
    'bit worth 4 of the number shown',
    'low lights all segments: tie to + (open counts as high)',
    'low blanks the display: leave open or tie to +',
    'low blanks a 0: leave open or tie to +',
    'bit worth 8 of the number shown',
    'bit worth 1 of the number shown',
    'to −',
    'pulls segment e (lower left) low to light it',
    'pulls segment d (bottom) low to light it',
    'pulls segment c (lower right) low to light it',
    'pulls segment b (upper right) low to light it',
    'pulls segment a (top) low to light it',
    'pulls segment g (middle) low to light it',
    'pulls segment f (upper left) low to light it',
    'to + (4.75–5.25 V)',
  ],
  sim: [el('74ls47', Array.from({ length: 16 }, (_, k) => String(k + 1)))],
});

// CD4013 dual D flip-flop, 3–15 V. Simulated with the engine's 74HC74 model in the CMOS 4000 family; the 4013's SET
// and RESET are active high, so each goes through an inverter (74LS04 model) to the model's active-low /PRE and /CLR.
export const cd4013 = chip({
  type: 'cd4013',
  name: 'CD4013 dual D flip-flop',
  print: 'CD4013',
  names: [
    'Q1 (output 1)', '/Q1 (inverted output 1)', 'CLK1 (clock 1)', 'R1 (reset 1)', 'D1 (data 1)', 'S1 (set 1)', 'VSS (−)',
    'S2 (set 2)', 'D2 (data 2)', 'R2 (reset 2)', 'CLK2 (clock 2)', '/Q2 (inverted output 2)', 'Q2 (output 2)', 'VDD (+, 3–15 V)',
  ],
  does: [
    'takes the level of D1 at each rising edge of CLK1', 'always the opposite of Q1', 'rising edge stores D1', 'high clears Q1 to low: tie to − when unused',
    'the level stored at the next clock edge (join to /Q1 to toggle)', 'high sets Q1 high: tie to − when unused', 'to −',
    'high sets Q2 high: tie to − when unused', 'the level stored at the next clock edge (join to /Q2 to toggle)', 'high clears Q2 to low: tie to − when unused',
    'rising edge stores D2', 'always the opposite of Q2', 'takes the level of D2 at each rising edge of CLK2', 'to +',
  ],
  sim: [
    // 74HC74 order: /CLR1 D1 CLK1 /PRE1 Q1 /Q1 GND /Q2 Q2 /PRE2 CLK2 D2 /CLR2 VCC.
    el('74hc74', ['~r1', '5', '3', '~s1', '1', '2', '7', '12', '13', '~s2', '11', '9', '~r2', '14'], 'cmos-dff'),
    el('74ls04', hex([['4', '~r1'], ['6', '~s1'], ['8', '~s2'], ['10', '~r2'], ['7', '~5'], ['7', '~6']], '7', '14'), 'cmos-not'),
  ],
});

const models4017 = familyModels('cd4017', { hc: '74HC4017' }).models.map((m) => ({ ...m, pkg: 'DIP-16' }));
export const cd4017 = withModels({
  type: 'cd4017',
  name: 'CD4017 decade counter',
  group: 'Digital',
  box: [-0.6, -3.05, 7.6, 0.05],
  symbol: chipIcon('4017'),
  // Each rising edge on CLK (14) moves the high output one step on, Q0 → Q1 → … → Q9 → Q0. RESET (15) high returns
  // to Q0, CLK INH (13) high stops counting: tie both to − to count. CO (12) is high for Q0–Q4.
  pins: dipPins(['Q5', 'Q1', 'Q0', 'Q2', 'Q6', 'Q7', 'Q3', 'VSS (−)', 'Q8', 'Q4', 'Q9', 'CO (carry out)', 'CLK INH (clock inhibit, tie to −)', 'CLK (clock)', 'RESET (tie to −)', 'VDD (+, 3–15 V)'],
    ['high on count 5', 'high on count 1', 'high on count 0 (after reset)', 'high on count 2', 'high on count 6', 'high on count 7', 'high on count 3', 'to −', 'high on count 8', 'high on count 4', 'high on count 9', 'high on counts 0–4, low on 5–9', 'high stops counting: tie to −', 'counts one step on each rising edge', 'high returns to 0: tie to −', 'to +']),
  models: models4017,
  params: { model: modelParam(models4017) },
  defaults: { model: 'CD4017' },
  sim: (p) => inFamily([el('cd4017', Array.from({ length: 16 }, (_, k) => String(k + 1)))], models4017, p),
  label: () => 'CD4017',
  art: { '2d': (p, v) => dipArt(16, String(p.model ?? 'CD4017'))['2d'](p, v), '3d': (p, v) => dipArt(16, String(p.model ?? 'CD4017'))['3d'](p, v) },
} satisfies PartDef);

// CD4026 decade counter with a 7-segment decoder, 3–15 V: each rising edge on CLOCK counts 0 … 9 and the outputs
// a–g light a common-cathode display directly. The engine has no CD4026 model; inside the part it is a 4-bit counter
// (74LS161 model in the CMOS 4000 family) that loads 0 after 9, a CD4511 decoder for the segments (a second one for
// the ungated c output) and gates for the carry out, RESET, CLOCK INHIBIT and DISPLAY ENABLE.
const Q = ['~qa', '~qb', '~qc', '~qd'];
export const cd4026 = chip({
  type: 'cd4026',
  name: 'CD4026 counter with 7-segment decoder',
  print: 'CD4026',
  names: [
    'CLK (clock)', 'INH (clock inhibit, tie to −)', 'DEI (display enable in, tie to +)', 'DEO (display enable out)', 'CO (carry out)',
    'f (segment f)', 'g (segment g)', 'VSS (−)', 'd (segment d)', 'a (segment a)', 'e (segment e)', 'b (segment b)', 'c (segment c)',
    'c ungated (segment c, not blanked)', 'RESET (tie to −)', 'VDD (+, 3–15 V)',
  ],
  does: [
    'counts one up on each rising edge', 'high stops counting: tie to −', 'low blanks the display: tie to +', 'follows DEI (to the next counter)',
    'low on counts 5–9, rises at 9 → 0: clock of the next counter', 'upper left bar', 'middle bar', 'to −', 'bottom bar', 'top bar',
    'lower left bar', 'upper right bar', 'lower right bar', 'lower right bar, also while DEI is low', 'high returns to 0: tie to −', 'to +',
  ],
  sim: [
    // 74LS161 order: /CLR CLK A B C D ENP GND /LOAD ENT QD QC QB QA RCO VCC. A–D are 0: it loads 0 after 9.
    el('74ls161', ['~clr', '1', '8', '8', '8', '8', '~en', '8', '~ld', '~en', Q[3], Q[2], Q[1], Q[0], '~rco', '16'], 'cmos-counter'),
    // CD4511 order: B C /LT /BL LE D A GND e d c b a g f VDD.
    el('cd4511', [Q[1], Q[2], '16', '3', '8', Q[3], Q[0], '8', '11', '9', '13', '12', '10', '7', '6', '16'], 'cmos-decoder'),
    el('cd4511', [Q[1], Q[2], '16', '16', '8', Q[3], Q[0], '8', '~ue', '~ud', '14', '~ub', '~ua', '~ug', '~uf', '16'], 'cmos-decoder'),
    // Count ≥ 5 = QD + QC·(QA + QB); the 9 that makes it load 0 = QA·QD.
    el('74ls08', quad([[Q[2], '~ab', '~cab'], [Q[0], Q[3], '~nine'], ['8', '8', '~a3'], ['8', '8', '~a4']], '8', '16'), 'cmos-and'),
    el('74ls32', quad([[Q[0], Q[1], '~ab'], [Q[3], '~cab', '~five'], ['8', '8', '~o3'], ['8', '8', '~o4']], '8', '16'), 'cmos-or'),
    el('74ls04', hex([['~five', '5'], ['~nine', '~ld'], ['15', '~clr'], ['2', '~en'], ['3', '~dei'], ['~dei', '4']], '8', '16'), 'cmos-not'),
  ],
});

// 14-stage binary ripple counter with its own oscillator, 3–15 V (the engine's CD4060 model). R from RTC (10) and C from CTC (9) to CLK (11) set f ≈ 1 / (2.3·R·C); each output Qn divides it by 2ⁿ.
export const cd4060 = chip({
  type: 'cd4060',
  models: familyModels('cd4060', { hc: '74HC4060' }).models,
  name: 'CD4060 14-stage counter and oscillator',
  print: 'CD4060',
  names: [
    'Q12 (÷4096)',
    'Q13 (÷8192)',
    'Q14 (÷16384)',
    'Q6 (÷64)',
    'Q5 (÷32)',
    'Q7 (÷128)',
    'Q4 (÷16)',
    'VSS (−)',
    'CTC (oscillator capacitor)',
    'RTC (oscillator resistor)',
    'CLK (clock in / oscillator)',
    'RESET (tie to −)',
    'Q9 (÷512)',
    'Q8 (÷256)',
    'Q10 (÷1024)',
    'VDD (+, 3–15 V)',
  ],
  does: [
    'clock ÷ 4096',
    'clock ÷ 8192',
    'clock ÷ 16384',
    'clock ÷ 64',
    'clock ÷ 32',
    'clock ÷ 128',
    'clock ÷ 16',
    'to −',
    'oscillator: the capacitor to CLK (11)',
    'oscillator: the resistor to CLK (11)',
    "counts on each falling edge; the oscillator's R and C meet here",
    'high stops and clears the counter: tie to −',
    'clock ÷ 512',
    'clock ÷ 256',
    'clock ÷ 1024',
    'to +',
  ],
  sim: [el('cd4060', Array.from({ length: 16 }, (_, k) => String(k + 1)))],
});

// BCD to 7-segment latch/decoder/driver, 3–15 V (the engine's CD4511 model). Outputs drive a common-cathode display high (one resistor per segment); 10–15 blank it.
export const cd4511 = chip({
  type: 'cd4511',
  models: familyModels('cd4511', { hc: '74HC4511' }).models,
  name: 'CD4511 BCD to 7-segment decoder',
  print: 'CD4511',
  names: [
    'B (input, 2)',
    'C (input, 4)',
    '/LT (lamp test, tie to +)',
    '/BL (blanking, tie to +)',
    'LE (latch enable, tie to −)',
    'D (input, 8)',
    'A (input, 1)',
    'VSS (−)',
    'e (segment e)',
    'd (segment d)',
    'c (segment c)',
    'b (segment b)',
    'a (segment a)',
    'g (segment g)',
    'f (segment f)',
    'VDD (+, 3–15 V)',
  ],
  does: [
    'bit worth 2 of the number shown',
    'bit worth 4 of the number shown',
    'low lights all segments: tie to +',
    'low blanks the display: tie to +',
    'high holds the number shown: tie to −',
    'bit worth 8 of the number shown',
    'bit worth 1 of the number shown',
    'to −',
    'high lights segment e (lower left)',
    'high lights segment d (bottom)',
    'high lights segment c (lower right)',
    'high lights segment b (upper right)',
    'high lights segment a (top)',
    'high lights segment g (middle)',
    'high lights segment f (upper left)',
    'to +',
  ],
  sim: [el('cd4511', Array.from({ length: 16 }, (_, k) => String(k + 1)))],
});
