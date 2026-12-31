// Real op-amps as data: typical datasheet values for the engine's op-amp element (engine/opamp.ts). The part types are
// in dip.ts (single and dual) and analog.ts (quad).
import { srText, type Model } from './models';
import type { OpampParams } from '../engine/opamp';
import type { SimElement } from './types';

/** What the simulation leaves out of every op-amp. */
export const OPAMP_OMITS = ['input bias and offset', 'input common-mode limits', 'noise'];

/** gain (dB), bandwidth (MHz), slew rate (V/µs), input resistance (Ω), distance from V+ and V− (V), supply current per
 *  amplifier (mA), output current limit (mA). */
type Row = [id: string, about: string, db: number, mhz: number, sr: number, rin: number, vhi: number, vlo: number, iq: number, imax: number, aka?: string[]];
const RRIO = 'op-amp with an output close to both rails, supply up to 16 V';
const [GENERAL, JFET, JFET_LOW, AUDIO, PRECISE, FAST, CMOS] = [
  'general-purpose op-amp, ±18 V', 'op-amp with JFET inputs, ±18 V', 'low-power op-amp with JFET inputs, ±18 V', 'low-noise op-amp for audio, ±18 V',
  'precision op-amp, ±18 V', 'fast op-amp, ±18 V', 'CMOS op-amp, supply up to 6 V, output close to both rails',
];
const ROWS: Row[] = [
  // Single.
  ['LM741', GENERAL, 106, 1, 0.5, 2e6, 1, 1, 1.7, 25, ['UA741', 'µA741', '741']],
  ['TL081', JFET, 106, 3, 13, 1e12, 1.5, 1.5, 1.4, 40],
  ['TL061', JFET_LOW, 76, 1, 3.5, 1e12, 1.5, 1.5, 0.2, 15],
  ['LF351', JFET, 100, 4, 13, 1e12, 1.5, 1.5, 1.8, 25],
  ['LF356', JFET, 106, 5, 12, 1e12, 2, 2, 5, 25],
  ['OP07', PRECISE, 114, 0.6, 0.3, 50e6, 2, 2, 2.5, 25],
  ['OP27', PRECISE, 125, 8, 2.8, 6e6, 1.5, 1.5, 3, 30],
  ['CA3140', 'op-amp with MOSFET inputs, output down to V−', 100, 4.5, 9, 1.5e12, 2, 0.1, 4, 20],
  ['LM318', FAST, 106, 15, 70, 3e6, 2, 2, 5, 21],
  ['MCP601', CMOS, 115, 2.8, 2.3, 1e13, 0.02, 0.02, 0.23, 22],
  ['OPA134', AUDIO, 120, 8, 20, 1e13, 1.5, 1.5, 4, 40],
  ['CA3130', 'CMOS op-amp, supply 5–16 V, output close to both rails', 110, 15, 10, 1.5e12, 0.05, 0.05, 2, 20],
  // Dual.
  ['LMC6482', RRIO, 130, 1.5, 1.3, 1e13, 0.02, 0.02, 0.5, 20],
  ['LMV358', CMOS, 100, 1, 1, 1e9, 0.03, 0.06, 0.1, 40],
  ['MCP6022', CMOS, 110, 10, 7, 1e13, 0.02, 0.02, 1, 30],
  ['OPA2340', CMOS, 124, 5.5, 6, 1e13, 0.005, 0.005, 0.75, 50],
  ['TLC2272', RRIO, 104, 2.2, 3.6, 1e12, 0.02, 0.02, 1.1, 15],
  ['TLV2372', RRIO, 110, 3, 2.4, 1e12, 0.05, 0.05, 0.55, 90],
  ['TL082', JFET, 106, 3, 13, 1e12, 1.5, 1.5, 1.4, 40],
  ['TL062', JFET_LOW, 76, 1, 3.5, 1e12, 1.5, 1.5, 0.2, 15],
  ['LF353', JFET, 100, 4, 13, 1e12, 1.5, 1.5, 1.8, 25],
  ['LM1458', GENERAL, 104, 1, 0.5, 1e6, 1, 1, 1.5, 20, ['MC1458']],
  ['RC4558', GENERAL, 110, 3, 1.7, 5e6, 1, 1, 1.3, 25, ['JRC4558', 'NJM4558']],
  ['LM833', AUDIO, 110, 15, 7, 175e3, 1.5, 1.5, 2.5, 35],
  ['OPA2134', AUDIO, 120, 8, 20, 1e13, 1.5, 1.5, 4, 40],
  ['LM4562', AUDIO, 140, 55, 20, 30e3, 1, 1, 5, 40, ['LME49720']],
  ['MCP602', CMOS, 115, 2.8, 2.3, 1e13, 0.02, 0.02, 0.23, 22],
  ['MCP6002', CMOS, 112, 1, 0.6, 1e13, 0.025, 0.025, 0.1, 23],
  // Quad.
  ['TL074', JFET, 106, 3, 13, 1e12, 1.5, 1.5, 1.4, 40],
  ['TL084', JFET, 106, 3, 13, 1e12, 1.5, 1.5, 1.4, 40],
  ['TL064', JFET_LOW, 76, 1, 3.5, 1e12, 1.5, 1.5, 0.2, 15],
  ['LM348', GENERAL, 104, 1, 0.5, 2.5e6, 1, 1, 0.6, 25],
  ['LMC6484', RRIO, 130, 1.5, 1.3, 1e13, 0.02, 0.02, 0.5, 20],
  ['LMV324', CMOS, 100, 1, 1, 1e9, 0.03, 0.06, 0.1, 40],
  ['TLC2274', RRIO, 104, 2.2, 3.6, 1e12, 0.02, 0.02, 1.1, 15],
  ['LM837', AUDIO, 110, 25, 10, 175e3, 1.5, 1.5, 2.5, 40],
  ['MCP604', CMOS, 115, 2.8, 2.3, 1e13, 0.02, 0.02, 0.23, 22],
  ['MCP6004', CMOS, 112, 1, 0.6, 1e13, 0.025, 0.025, 0.1, 23],
];

/** The models `ids` of a type whose amplifiers are on the pins `units` (in+, in−, V+, V−, out of each). */
export const opamps = (ids: string[], pkg: string, units: string[][], kind?: string): Model[] =>
  ids.map((id) => {
    const [, about, db, mhz, sr, rin, vhi, vlo, iq, imax, aka] = ROWS.find((r) => r[0] === id)!;
    const params: OpampParams = { aol: Math.round(10 ** (db / 20)), gbw: mhz * 1e6, sr: sr * 1e6, rin, rout: 50, vhi, vlo, iq: iq / 1e3, isrc: imax / 1e3, isnk: imax / 1e3 };
    return {
      id, name: id, aka, fidelity: 'datasheet', pkg, about, omits: OPAMP_OMITS, kind,
      values: `gain ${db} dB, ${mhz} MHz, ${srText(params.sr)}`,
      sim: () => units.map((pins): SimElement => ({ kind: 'opamp_unit', pins, params: { ...params } })),
    };
  });
