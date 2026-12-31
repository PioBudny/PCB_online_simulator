// The other pin orders and packages of the transistors in semis.ts, and the parts next to them: P-channel MOSFETs,
// JFETs and 1 W Zener diodes. One part type per pin order and package, its real parts in discrete-models.ts.
import { JFETS, MOS_OMITS, NMOS, NPN, PMOS, PNP, ZENERS_ONE_WATT } from './discrete-models';
import { modelParam, withModels, type Model } from './models';
import { TO126_BOX, TO220_BOX, do41, marking, mosfet, npnEbc, pnp, printed, to126, to220, zener } from './semis';
import type { Param, PartDef } from './types';

/** `base` with its pins in another order (`order`: pin ids from left to right), its own models and package. */
function variant(base: PartDef, type: string, name: string, order: string[], models: Model[], pkg = 'TO-92'): PartDef {
  const body = pkg === 'TO-220' ? to220 : pkg === 'TO-126' ? to126 : undefined;
  const label = (p: Record<string, number | string>) => String(p.model ?? models[0].id);
  return withModels<PartDef>({
    type, name,
    words: base.words,
    group: base.group,
    ref: base.ref ?? base.type,
    box: pkg === 'TO-220' ? TO220_BOX : pkg === 'TO-126' ? TO126_BOX : [-0.1, -2.25, 2.1, -0.55],
    symbol: base.symbol,
    pins: order.map((id, x) => ({ ...base.pins.find((p) => p.id === id)!, x })),
    models,
    params: { model: modelParam(models) },
    defaults: { model: models[0].id },
    sim: () => [],
    label: () => '',
    art: body ? { '2d': (p, v) => body(label(p))['2d'](p, v), '3d': (p, v) => body(label(p))['3d'](p, v) } : printed(marking(models, '')),
  });
}

const words = (def: PartDef, ...more: string[]): PartDef => ({ ...def, words: [...(def.words ?? []), ...more] });
const power = ['mocy', 'power', 'Darlington'];
export const npnEcb = variant(npnEbc, 'npn_ecb', 'NPN transistor (E C B)', ['e', 'c', 'b'], NPN.ecb);
export const npn126 = words(variant(npnEbc, 'npn_126', 'Power NPN transistor (TO-126)', ['e', 'c', 'b'], NPN.to126, 'TO-126'), ...power);
export const npn220 = words(variant(npnEbc, 'npn_220', 'Power NPN transistor (TO-220)', ['b', 'c', 'e'], NPN.to220, 'TO-220'), ...power);
export const pnpEbc = variant(pnp, 'pnp_ebc', 'PNP transistor (E B C)', ['e', 'b', 'c'], PNP.ebc);
export const pnpEcb = variant(pnp, 'pnp_ecb', 'PNP transistor (E C B)', ['e', 'c', 'b'], PNP.ecb);
export const pnp126 = words(variant(pnp, 'pnp_126', 'Power PNP transistor (TO-126)', ['e', 'c', 'b'], PNP.to126, 'TO-126'), ...power);
export const pnp220 = words(variant(pnp, 'pnp_220', 'Power PNP transistor (TO-220)', ['b', 'c', 'e'], PNP.to220, 'TO-220'), ...power);
export const mosfetSgd = variant(mosfet, 'mosfet_sgd', 'MOSFET (N-channel, S G D)', ['s', 'g', 'd'], NMOS.sgd);

const FET_CIRCLE = "<circle cx='2.2' cy='0' r='1.25'/>";
const pmosModels: Model[] = [
  ...PMOS.dgs,
  { id: 'generic', name: 'Generic', fidelity: 'ideal', about: 'a P-channel MOSFET with the threshold you set', omits: MOS_OMITS },
];
const threshold = { label: 'Threshold voltage', range: [0.5, 5, 0.1], unit: 'V', common: [2.1], generic: true } satisfies Param;
export const pmos = withModels({
  type: 'pmos',
  name: 'MOSFET (P-channel)',
  words: ['tranzystor', 'polowy', 'mosfet', 'FET', 'pmos'],
  group: 'Semiconductors',
  ref: 'mosfet',
  box: [-0.1, -2.25, 2.1, -0.55],
  symbol: `${FET_CIRCLE}<path d='M0 0.5H1.5V-0.6M1.8 -0.7V-0.3M1.8 -0.15V0.15M1.8 0.3V0.7M1.8 -0.5H2.6V-1.5M1.8 0.5H2.6V1.5M1.8 0H2.6V0.5M2.4 -0.2L2.6 0L2.4 0.2'/>`,
  pins: [
    { id: 'd', x: 0, y: 0, name: 'drain (D)', does: 'to the load (toward −)' },
    { id: 'g', x: 1, y: 0, name: 'gate (G)', does: 'control: on when pulled below the source (no current)' },
    { id: 's', x: 2, y: 0, name: 'source (S, toward +)', does: 'to +' },
  ],
  models: pmosModels,
  params: { model: modelParam(pmosModels), vto: threshold, k: { label: 'Transconductance k', range: [0.001, 10, 0], unit: 'A/V²', advanced: true, generic: true } },
  defaults: { model: 'BS250', vto: 2.1, k: 0.1 },
  // The threshold is given as its size: the channel opens when the gate is that much below the source.
  sim: (p) => [{ kind: 'pmos', pins: ['d', 'g', 's'], params: { vto: +p.vto, k: +p.k, lambda: 0.02 } }],
  label: (p) => `PMOS ${p.vto} V`,
  art: printed(marking(pmosModels, 'PMOS')),
} satisfies PartDef);
export const pmosSgd = variant(pmos, 'pmos_sgd', 'MOSFET (P-channel, S G D)', ['s', 'g', 'd'], PMOS.sgd);
export const pmos220 = words({
  ...variant(pmos, 'pmos220', 'Power MOSFET (P-channel, TO-220)', ['g', 'd', 's'], PMOS.to220, 'TO-220'),
}, 'mocy', 'power');

export const jfet = withModels({
  type: 'jfet',
  name: 'JFET (N-channel, D S G)',
  words: ['tranzystor', 'polowy', 'złączowy', 'JFET', 'FET'],
  group: 'Semiconductors',
  ref: 'jfet',
  box: [-0.1, -2.25, 2.1, -0.55],
  symbol: `${FET_CIRCLE}<path d='M0 0.4H1.8M1.8 -0.8V0.8M1.8 -0.5H2.6V-1.5M1.8 0.5H2.6V1.5M1.5 0.2L1.8 0.4L1.5 0.6'/>`,
  pins: [
    { id: 'd', x: 0, y: 0, name: 'drain (D)', does: 'to the load (toward +)' },
    { id: 's', x: 1, y: 0, name: 'source (S)', does: 'toward −, often through a resistor' },
    { id: 'g', x: 2, y: 0, name: 'gate (G)', does: 'control: conducts at 0 V, less when the gate is below the source' },
  ],
  models: JFETS.dsg,
  params: { model: modelParam(JFETS.dsg) },
  defaults: { model: '2N5457' },
  sim: () => [],
  label: () => '',
  art: printed(marking(JFETS.dsg, '')),
} satisfies PartDef);
export const jfetDgs = variant(jfet, 'jfet_dgs', 'JFET (N-channel, D G S)', ['d', 'g', 's'], JFETS.dgs);
export const jfetGsd = variant(jfet, 'jfet_gsd', 'JFET (N-channel, G S D)', ['g', 's', 'd'], JFETS.gsd);
const pjfetBase: PartDef = {
  ...jfet,
  symbol: `${FET_CIRCLE}<path d='M0 0.4H1.8M1.8 -0.8V0.8M1.8 -0.5H2.6V-1.5M1.8 0.5H2.6V1.5M1.7 0.2L1.4 0.4L1.7 0.6'/>`,
  pins: [
    { id: 'd', x: 0, y: 0, name: 'drain (D)', does: 'to the load (toward −)' },
    { id: 's', x: 1, y: 0, name: 'source (S)', does: 'toward +, often through a resistor' },
    { id: 'g', x: 2, y: 0, name: 'gate (G)', does: 'control: conducts at 0 V, less when the gate is above the source' },
  ],
};
export const pjfet = variant(pjfetBase, 'pjfet', 'JFET (P-channel, D S G)', ['d', 's', 'g'], JFETS.p);

export const zener1w = withModels({
  ...zener,
  type: 'zener1w',
  name: 'Zener diode (1 W)',
  ref: 'zener',
  box: [0.95, -0.55, 3.05, 0.55],
  models: ZENERS_ONE_WATT,
  params: { model: modelParam(ZENERS_ONE_WATT) },
  defaults: { model: '1N4733A' },
  art: do41,
} satisfies PartDef);

/** Transistors offered in the panel, and those reached through their family's Model list. */
export const DISCRETE_PANEL: PartDef[] = [pmos, jfet];
export const DISCRETE_VARIANTS: PartDef[] = [npnEcb, npn126, npn220, pnpEbc, pnpEcb, pnp126, pnp220, mosfetSgd, pmosSgd, pmos220, jfetDgs, jfetGsd, pjfet, zener1w];

/** Part types that work like each basic one (schematic symbols, warnings). */
export const LIKE: Record<string, string> = {
  npn_ebc: 'transistor', npn_ecb: 'transistor', npn_126: 'transistor', npn_220: 'transistor',
  pnp_ebc: 'pnp', pnp_ecb: 'pnp', pnp_126: 'pnp', pnp_220: 'pnp',
  mosfet220: 'mosfet', mosfet_sgd: 'mosfet', pmos_sgd: 'pmos', pmos220: 'pmos',
  jfet_dgs: 'jfet', jfet_gsd: 'jfet', zener1w: 'zener',
  reg78l: 'l7805', reg1117: 'l7805', regldo: 'l7805', reg79: 'l7805', reg79l: 'l7805', lm317l: 'lm317', film: 'capacitor',
  scr220: 'scr', triac220: 'triac', diode3a: 'diode', supercap: 'electrolytic',
};
