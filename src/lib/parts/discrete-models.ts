// Real diodes, transistors and JFETs as data: typical values from datasheets in the simulator's own models. The part
// types that use them are in semis.ts (the usual pin orders) and discretes.ts (the other pin orders and packages).
import type { Model } from './models';
import type { SimElement } from './types';

/** What the simulator leaves out of every discrete semiconductor. */
export const DISCRETE = ['junction capacitance and switching times', 'temperature effects', 'reverse breakdown'];
export const BJT_OMITS = [...DISCRETE, 'charge storage (Gummel-Poon): the speed of switching'];
export const MOS_OMITS = ['gate and junction capacitances (switching speed)', 'body diode', 'temperature effects', 'breakdown'];

// --- Diodes ---

type Row = [id: string, volts: number, amps: number, aka?: string[]];
const amp = (a: number) => (a < 1 ? `${Math.round(a * 1000)} mA` : `${a} A`);

/** Silicon rectifiers and Schottky diodes in DO-41, small diodes in DO-35. */
export const DIODES: Model[] = [
  ...([['1N4001', 50, 1], ['1N4002', 100, 1], ['1N4003', 200, 1], ['1N4004', 400, 1], ['1N4005', 600, 1], ['1N4006', 800, 1],
    ['UF4001', 50, 1, ['fast', 'ultrafast']], ['UF4004', 400, 1, ['fast', 'ultrafast']], ['FR107', 1000, 1, ['fast']], ['UF4007', 1000, 1, ['fast', 'ultrafast']]] as Row[]).map(([id, v, a, aka]): Model => ({
    id, name: id, kind: 'Rectifier diode', aka, fidelity: 'datasheet', pkg: 'DO-41', max: { amps: a },
    about: `rectifier diode, ${v} V ${amp(a)}`, values: 'about 0.9 V at 1 A', omits: DISCRETE,
    sim: (): SimElement[] => [{ kind: 'diode', pins: ['a', '~r'], params: { Is: 7e-9, n: 1.8 } }, { kind: 'resistor', pins: ['~r', 'k'], params: { resistance: 0.04 } }],
  })),
  ...([['1N5817', 20, 1, 0.25], ['1N5818', 30, 1, 0.28], ['BAT42', 30, 0.2, 0.3], ['BAT43', 30, 0.2, 0.28], ['BAT85', 30, 0.2, 0.3], ['1N5711', 70, 0.015, 0.4]] as [string, number, number, number][]).map(([id, v, a, vf]): Model => ({
    id, name: id, kind: 'Schottky diode', fidelity: 'datasheet', pkg: a < 1 ? 'DO-35' : 'DO-41', max: { amps: a },
    about: `Schottky diode, ${v} V ${amp(a)}`, values: `forward drop ${vf} V`, omits: DISCRETE,
    sim: () => [{ kind: 'schottky_diode', pins: ['a', 'k'], params: { vf } }],
  })),
  {
    id: '1N4448', name: '1N4448', fidelity: 'datasheet', pkg: 'DO-35', about: 'small-signal switching diode, 100 V 200 mA', values: 'forward drop 0.7 V', omits: DISCRETE, max: { amps: 0.2 },
    sim: () => [{ kind: 'diode', pins: ['a', 'k'], params: { vf: 0.7 } }],
  },
  {
    id: '1N914', name: '1N914', fidelity: 'datasheet', pkg: 'DO-35', about: 'small-signal switching diode, 100 V 200 mA', values: 'forward drop 0.7 V', omits: DISCRETE, max: { amps: 0.2 },
    sim: () => [{ kind: 'diode', pins: ['a', 'k'], params: { vf: 0.7 } }],
  },
  {
    id: '1N34A', name: '1N34A', aka: ['1N60', 'OA90', 'AA143'], kind: 'Germanium diode', fidelity: 'datasheet', pkg: 'DO-35',
    about: 'germanium diode, for radio detectors', values: 'forward drop 0.3 V', omits: DISCRETE, max: { amps: 0.05 },
    sim: () => [{ kind: 'diode', pins: ['a', 'k'], params: { vf: 0.3 } }],
  },
];

/** 3 A diodes in DO-201: rectifiers and Schottky diodes. */
export const DIODES_3A: Model[] = [
  ...([['1N5400', 50], ['1N5401', 100], ['1N5402', 200], ['1N5404', 400], ['1N5406', 600], ['1N5407', 800], ['1N5408', 1000]] as [string, number][]).map(([id, v]): Model => ({
    id, name: id, kind: 'Rectifier diode', fidelity: 'datasheet', pkg: 'DO-201', max: { amps: 3, watts: 3 }, about: `rectifier diode, ${v} V 3 A`, values: 'about 1 V at 3 A', omits: DISCRETE,
    sim: (): SimElement[] => [{ kind: 'diode', pins: ['a', '~r'], params: { Is: 2e-8, n: 1.8 } }, { kind: 'resistor', pins: ['~r', 'k'], params: { resistance: 0.02 } }],
  })),
  ...([['1N5820', 20, 3, 0.24], ['1N5821', 30, 3, 0.26], ['1N5822', 40, 3, 0.28], ['SB560', 60, 5, 0.35]] as [string, number, number, number][]).map(([id, v, a, vf]): Model => ({
    id, name: id, kind: 'Schottky diode', fidelity: 'datasheet', pkg: 'DO-201', max: { amps: a, watts: 3 }, about: `Schottky diode, ${v} V ${a} A`, values: `forward drop ${vf} V`, omits: DISCRETE,
    sim: () => [{ kind: 'schottky_diode', pins: ['a', 'k'], params: { vf } }],
  })),
];

/** A Zener diode's type number for its voltage: 5.1 → 5V1, 12 → 12. */
const volts = (v: number) => (Number.isInteger(v) && v >= 10 ? String(v) : v.toFixed(1).replace('.', 'V'));
const zener = (id: string, v: number, watts: number, aka: string[] = []): Model => ({
  id, name: id, aka, fidelity: 'datasheet', pkg: watts < 1 ? 'DO-35' : 'DO-41', about: `Zener diode ${v} V, ${watts} W`, omits: ['temperature effects'], max: { watts },
  sim: () => [{ kind: 'zener_diode', pins: ['a', 'k'], params: { vf: 0.7, vz: v } }],
});
export const ZENERS_HALF_WATT = [2.4, 2.7, 3, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1, 10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33].map((v) =>
  zener(`BZX55C${volts(v)}`, v, 0.5, [`BZX79C${volts(v)}`]));
/** 1N5221B (2.4 V) to 1N5267B (75 V), in the order of their numbers. */
export const ZENERS_1N52 = [
  2.4, 2.5, 2.7, 2.8, 3, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6, 6.2, 6.8, 7.5, 8.2, 8.7, 9.1, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 24, 25, 27, 28, 30, 33, 36, 39, 43, 47, 51, 56, 60, 62, 68, 75,
].map((v, k) => zener(`1N${5221 + k}B`, v, 0.5, [`1N${5221 + k}`]));
/** 1N4728A (3.3 V) to 1N4764A (100 V), in the order of their numbers. */
export const ZENERS_ONE_WATT = [3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1, 10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91, 100].map((v, k) =>
  zener(`1N${4728 + k}A`, v, 1, [`1N${4728 + k}`, `BZX85C${volts(v)}`]));

// --- Bipolar transistors ---

type Bjt = [id: string, volts: number, amps: number, beta: number, o?: { aka?: string[]; va?: number; darlington?: boolean; bleed?: boolean }];
const watts: Record<string, number> = { 'TO-92': 0.625, 'TO-126': 1.25, 'TO-220': 2 };

/** Two transistors, the first one's emitter into the second one's base; power types have resistors that turn it off. */
export function darlington(kind: string, beta: number, is: number, bleed: boolean): SimElement[] {
  const each = { Is: is, betaF: Math.round(Math.sqrt(beta)), betaR: 1, nF: 1, nR: 1, earlyVoltage: 100 };
  const [a, k] = kind === 'bjt_npn' ? ['e', 'c'] : ['c', 'e'];
  return [
    { kind, pins: ['c', '~b', 'e'], params: { ...each } },
    { kind, pins: ['c', 'b', '~b'], params: { ...each, Is: is / 10 } },
    ...(bleed ? [
      { kind: 'resistor', pins: ['b', '~b'], params: { resistance: 8000 } },
      { kind: 'resistor', pins: ['~b', 'e'], params: { resistance: 120 } },
      { kind: 'diode', pins: [a, k], params: { vf: 0.8 } },
    ] : []),
  ];
}
const bjts = (kind: 'NPN' | 'PNP', pkg: string, list: Bjt[]) => list.map(([id, v, a, beta, o = {}]): Model => {
  const engine = kind === 'NPN' ? 'bjt_npn' : 'bjt_pnp';
  const is = pkg === 'TO-220' ? 1e-12 : pkg === 'TO-126' ? 1e-13 : 2e-14;
  return {
    id, name: id, aka: o.aka, fidelity: 'datasheet', pkg, max: { amps: a, watts: watts[pkg] },
    about: `${kind}${o.darlington ? ' Darlington' : ''} transistor, ${v} V ${amp(a)}`, values: `β = ${beta}${o.darlington ? '' : `, VA = ${o.va ?? 80} V`}`, omits: BJT_OMITS,
    sim: () => (o.darlington ? darlington(engine, beta, is, !!o.bleed) : [{ kind: engine, pins: ['c', 'b', 'e'], params: { Is: is, betaF: beta, betaR: 2, nF: 1, nR: 1, earlyVoltage: o.va ?? 80 } }]),
  };
});

const dar = { darlington: true };
const pow = { darlington: true, bleed: true };
/** By pin order, seen from the flat (printed) side. */
export const NPN = {
  cbe: bjts('NPN', 'TO-92', [['BC548', 30, 0.1, 290, { aka: ['BC548B'] }], ['BC549', 30, 0.1, 450, { aka: ['BC549C'] }], ['BC550', 45, 0.1, 450, { aka: ['BC550C'] }], ['BC337', 45, 0.8, 250, { aka: ['BC337-25', 'BC337-40'] }], ['BC338', 25, 0.8, 250], ['BC517', 30, 0.5, 30000, dar]]),
  ebc: bjts('NPN', 'TO-92', [['2N4401', 40, 0.6, 200], ['2N5551', 160, 0.6, 150, { va: 100 }], ['2N5088', 30, 0.05, 400], ['2N5089', 25, 0.05, 600], ['MPSA06', 80, 0.5, 150], ['S8050', 25, 0.5, 200, { aka: ['SS8050'] }], ['S9013', 25, 0.5, 150], ['S9014', 45, 0.1, 300], ['S9018', 15, 0.05, 100], ['MPSA42', 300, 0.5, 80, { va: 150 }], ['MPSA13', 30, 0.5, 10000, dar], ['MPSA14', 30, 0.5, 20000, dar]]),
  ecb: bjts('NPN', 'TO-92', [['2SC1815', 50, 0.15, 200, { aka: ['C1815'] }], ['2SC945', 50, 0.1, 200, { aka: ['C945'] }], ['BC639', 80, 1, 100]]),
  to126: bjts('NPN', 'TO-126', [['BD135', 45, 1.5, 100], ['BD137', 60, 1.5, 100], ['BD139', 80, 1.5, 100], ['BD437', 45, 4, 85], ['BD679', 80, 4, 2000, { ...pow, aka: ['BD679A'] }]]),
  to220: bjts('NPN', 'TO-220', [['TIP31C', 100, 3, 50, { aka: ['TIP31'] }], ['TIP41C', 100, 6, 40, { aka: ['TIP41'] }], ['BD241C', 100, 3, 50], ['TIP29C', 100, 1, 50], ['MJE3055T', 60, 10, 50], ['MJE13005', 400, 4, 20, { aka: ['13005'] }], ['D44H11', 80, 10, 100], ['MJE13007', 400, 8, 20, { aka: ['13007'] }], ['TIP120', 60, 5, 2000, pow], ['TIP121', 80, 5, 2000, pow], ['TIP122', 100, 5, 2000, pow]]),
};
export const PNP = {
  cbe: bjts('PNP', 'TO-92', [['BC558', 30, 0.1, 250, { aka: ['BC558B'] }], ['BC559', 30, 0.1, 400, { aka: ['BC559C'] }], ['BC560', 45, 0.1, 400, { aka: ['BC560C'] }], ['BC327', 45, 0.8, 250, { aka: ['BC327-25', 'BC327-40'] }], ['BC328', 25, 0.8, 250], ['BC516', 30, 0.5, 30000, dar]]),
  ebc: bjts('PNP', 'TO-92', [['2N3906', 40, 0.2, 200], ['2N2907', 60, 0.6, 200, { aka: ['PN2907', 'PN2907A', '2N2907A'] }], ['2N4403', 40, 0.6, 200], ['2N5401', 150, 0.6, 120, { va: 100 }], ['2N5087', 50, 0.05, 400], ['MPSA56', 80, 0.5, 150], ['S8550', 25, 0.5, 200, { aka: ['SS8550'] }], ['S9012', 25, 0.5, 150], ['S9015', 45, 0.1, 300], ['MPSA92', 300, 0.5, 80, { va: 150 }]]),
  ecb: bjts('PNP', 'TO-92', [['2SA1015', 50, 0.15, 200, { aka: ['A1015'] }], ['2SA733', 50, 0.1, 200, { aka: ['A733'] }], ['BC640', 80, 1, 100]]),
  to126: bjts('PNP', 'TO-126', [['BD136', 45, 1.5, 100], ['BD138', 60, 1.5, 100], ['BD140', 80, 1.5, 100], ['BD438', 45, 4, 85], ['BD680', 80, 4, 2000, { ...pow, aka: ['BD680A'] }]]),
  to220: bjts('PNP', 'TO-220', [['TIP32C', 100, 3, 50, { aka: ['TIP32'] }], ['TIP42C', 100, 6, 40, { aka: ['TIP42'] }], ['BD242C', 100, 3, 50], ['TIP30C', 100, 1, 50], ['MJE2955T', 60, 10, 50], ['D45H11', 80, 10, 100], ['TIP125', 60, 5, 2000, pow], ['TIP126', 80, 5, 2000, pow], ['TIP127', 100, 5, 2000, pow]]),
};

// --- Field-effect transistors ---

type Mos = [id: string, volts: number, amps: number, vto: number, /** on-resistance (Ω) at this gate voltage */ rds: number, at: number, aka?: string[]];
/** The square-law factor that gives the on-resistance `rds` at `at` volts on the gate. */
export const kOf = (vto: number, rds: number, at: number) => +(1 / (2 * rds * (at - vto))).toPrecision(3);
const ohms = (r: number) => (r < 1 ? `${+(r * 1000).toPrecision(3)} mΩ` : `${r} Ω`);
const mosfets = (kind: 'nmos' | 'pmos', pkg: string, list: Mos[]) => list.map(([id, v, a, vto, rds, at, aka]): Model => ({
  id, name: id, aka, fidelity: 'datasheet', pkg, max: { amps: a, watts: watts[pkg] },
  about: `${kind === 'nmos' ? 'N' : 'P'}-channel MOSFET, ${v} V ${amp(a)}`, values: `threshold ${vto} V, on-resistance about ${ohms(rds)}`, omits: MOS_OMITS,
  sim: () => [{ kind, pins: ['d', 'g', 's'], params: { vto, k: kOf(vto, rds, at), lambda: 0.01 } }],
}));
export const NMOS = {
  dgs: mosfets('nmos', 'TO-92', [['BS107', 200, 0.25, 1.8, 14, 5], ['ZVN2106A', 60, 0.45, 1.8, 2, 10], ['ZVN2110A', 100, 0.32, 1.8, 4, 10]]),
  sgd: mosfets('nmos', 'TO-92', [['2N7000', 60, 0.2, 2.1, 2.5, 10], ['VN10KN3', 60, 0.31, 1.8, 5, 10, ['VN10KM', 'VN10LP']]]),
  to220: mosfets('nmos', 'TO-220', [
    ['IRFZ44N', 55, 49, 3, 0.0175, 10, ['IRFZ44']], ['IRF3205', 55, 110, 3, 0.008, 10], ['IRF510', 100, 5.6, 3, 0.54, 10], ['STP55NF06', 60, 50, 3, 0.015, 10], ['FQP30N06L', 60, 32, 1.8, 0.035, 5, ['30N06L']], ['IRL520N', 100, 10, 1.5, 0.22, 5],
    ['IRF520N', 100, 9.7, 3, 0.2, 10, ['IRF520']], ['IRF530N', 100, 17, 3, 0.09, 10, ['IRF530']],
    ['IRF540N', 100, 33, 3, 0.044, 10, ['IRF540']], ['IRL540N', 100, 36, 1.5, 0.053, 5, ['IRL540']], ['IRLB8721', 30, 62, 1.8, 0.0087, 10], ['IRF630', 200, 9, 3, 0.4, 10], ['IRF640N', 200, 18, 3, 0.15, 10, ['IRF640']], ['IRF740', 400, 10, 3, 0.55, 10], ['IRF840', 500, 8, 3, 0.85, 10],
  ]),
};
export const PMOS = {
  dgs: mosfets('pmos', 'TO-92', [['BS250', 45, 0.23, 2.3, 9, 10, ['BS250P']], ['ZVP2106A', 60, 0.28, 2.3, 5, 10]]),
  sgd: mosfets('pmos', 'TO-92', [['TP0610L', 60, 0.18, 1.9, 6, 10], ['VP2106', 60, 0.25, 2.3, 8, 10]]),
  to220: mosfets('pmos', 'TO-220', [['IRF9540N', 100, 23, 3, 0.117, 10, ['IRF9540']], ['IRF9530', 100, 12, 3, 0.3, 10, ['IRF9530N']], ['FQP27P06', 60, 27, 3, 0.07, 10], ['IRF9520', 100, 6.8, 3, 0.6, 10], ['IRF9Z34N', 55, 19, 3, 0.1, 10, ['IRF9Z34']], ['IRF4905', 55, 74, 3, 0.02, 10]]),
};

/** JFETs: idss (A) flows with the gate at the source, none below the pinch-off voltage. */
const jfets = (kind: 'njfet' | 'pjfet', list: [id: string, volts: number, vp: number, idss: number, aka?: string[]][]) => list.map(([id, v, vp, idss, aka]): Model => ({
  id, name: id, aka, fidelity: 'datasheet', pkg: 'TO-92', max: { amps: 0.05, watts: 0.35 },
  about: `${kind === 'njfet' ? 'N' : 'P'}-channel JFET, ${v} V`, values: `IDSS = ${+(idss * 1000).toPrecision(2)} mA, VP = ${vp} V`, omits: MOS_OMITS,
  sim: () => [{ kind, pins: ['d', 'g', 's'], params: { vto: -Math.abs(vp), idss, lambda: 0.005 } }],
}));
export const JFETS = {
  dsg: jfets('njfet', [['2N5457', 25, -1.8, 3e-3], ['2N5458', 25, -2.5, 6e-3], ['J201', 40, -0.8, 0.6e-3], ['J112', 35, -3, 30e-3], ['J113', 35, -1.5, 15e-3], ['MPF102', 25, -3, 8e-3]]),
  dgs: jfets('njfet', [['2N3819', 25, -3, 10e-3]]),
  gsd: jfets('njfet', [['BF245A', 30, -1.5, 4e-3], ['BF245B', 30, -2.5, 10e-3], ['BF245C', 30, -4, 18e-3]]),
  p: jfets('pjfet', [['2N5460', 40, 2, 3e-3], ['2N5461', 40, 3, 5e-3]]),
};
