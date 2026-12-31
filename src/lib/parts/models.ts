// Models of a part type: one type (Diode, NPN transistor, op-amp…) comes as a generic part with settings and as
// real parts (1N4148, BC547, TL072…). The model is the part's `model` parameter, the package its `pkg` parameter;
// circuits saved before models existed have neither and get the first model, which behaves as the part did then.
//
// Built-in models are our own: SPICE cards with typical datasheet values, and simplified op-amp macromodels made of
// controlled sources (see opamp.lib below). No manufacturer's model file is copied here (their licences do not
// allow it); those can be imported by the user (File → Import part).
import type { Param, Params, PartDef, SimElement } from './types';
import { translate } from '../partfile/spice';
import type { OpampParams } from '../engine/opamp';

/** How close a model is to the real part. */
export type Fidelity = 'ideal' | 'datasheet' | 'vendor' | 'macro';
export const FIDELITY: Record<Fidelity, { label: string; tip: string }> = {
  ideal: { label: 'Ideal', tip: 'A generic part with settings you choose: how a typical part of this kind behaves, not one real part.' },
  datasheet: { label: 'From datasheet', tip: 'Typical values from the part\'s datasheet in the simulator\'s own model.' },
  vendor: { label: 'Manufacturer model', tip: 'The manufacturer\'s SPICE model, run with what the simulator supports.' },
  macro: { label: 'Macromodel (simplified)', tip: 'A simplified model of the chip\'s behaviour: gain, bandwidth, slew rate and output limits, not its transistors.' },
};

export type Model = {
  /** Value of the `model` parameter; 'generic' is the part with editable settings. */
  id: string;
  /** As shown: the part number ("1N4148") or "Generic". */
  name: string;
  /** Other names it is searched by (versions, makers' prefixes). */
  aka?: string[];
  fidelity: Fidelity;
  /** What it is, in a few words (search results, the part window). */
  about: string;
  /** The package it comes in (fixed for a real part; a generic part takes the `pkg` parameter). */
  pkg?: string;
  /** Logic chips: the logic family (see logic.ts). */
  family?: string;
  /** The most it takes: collector, drain or forward current (A) and power (W) without a heatsink. */
  max?: { amps?: number; watts?: number };
  /** What the simulation leaves out for this model. */
  omits?: string[];
  /** What it is in a parts list, when not the type's own kind ("Rectifier diode"). */
  kind?: string;
  /** Key values as shown in the part window (read only). */
  values?: string;
  /** Engine elements, or a SPICE model (`spice`, `use`, the part's pins in the order of its nodes, ground pin). */
  sim?: (p: Params) => SimElement[];
  spice?: { text: string; use: string; pins: string[]; ground?: string };
};

/** Pinout families: models that fit a part type are listed in its part window; others of the same kind are found
 *  by searching (they are another part type because their legs are in another order). */
export const modelParam = (models: Model[]): Param => ({ label: 'Model', hidden: true, options: models.map((m) => [m.id, m.name]) });
export const pkgParam = (pkgs: string[]): Param => ({ label: 'Package', hidden: true, options: pkgs.map((p) => [p, p]) });

/** The part's model (the first one when it has none set). */
export function modelOf(def: Pick<PartDef, 'models'>, p: Params): Model | undefined {
  return def.models?.find((m) => m.id === p.model) ?? def.models?.[0];
}
/** The package a part is drawn in: the model's own, else the one chosen, else the first one the type offers. */
export function pkgOf(def: Pick<PartDef, 'models' | 'packages'>, p: Params): string {
  return modelOf(def, p)?.pkg ?? (def.packages?.includes(String(p.pkg)) ? String(p.pkg) : def.packages?.[0] ?? '');
}

const cache = new Map<string, { elements: SimElement[]; notes: string[] }>();
/** The engine elements of a SPICE model (translated once). */
export function spiceElements(s: NonNullable<Model['spice']>) {
  const key = `${s.use}|${s.pins.join()}|${s.text}`;
  let t = cache.get(key);
  if (!t) cache.set(key, (t = translate(s.text, s.pins, s.use, {}, { ground: s.ground })));
  return t;
}

/** A part type with models: its `sim` runs the chosen model (generic: the type's own `sim`), its `label` names it. */
export function withModels<T extends PartDef>(def: T): T {
  if (!def.models?.length) return def;
  const own = def.sim;
  const label = def.label;
  def.sim = (p) => {
    const m = modelOf(def, p)!;
    if (m.sim) return m.sim(p);
    // Fresh copies: the engine may keep state in an element's parameters.
    if (m.spice) return spiceElements(m.spice).elements.map((e) => ({ kind: e.kind, pins: [...e.pins], params: { ...e.params } }));
    return own(p);
  };
  def.label = (p) => (modelOf(def, p)!.id === 'generic' ? label(p) : modelOf(def, p)!.name);
  return def;
}

// Our own model cards: typical values read off datasheets (forward voltage at a few currents, current gain, early
// voltage, threshold and on-resistance), rounded. Not the manufacturers' models.
export const DIODE_CARDS = `
.model D1N4007 D(IS=7n N=1.8 RS=0.04 CJO=15p)
`;
export const BJT_CARDS = `
.model BC547B NPN(IS=1.8e-14 BF=290 BR=8 NF=1 VAF=63 RB=50 RC=1 CJE=11p CJC=4p TF=0.4n)
.model BC557B PNP(IS=2e-14 BF=250 BR=6 NF=1 VAF=45 RB=50 RC=1 CJE=13p CJC=6p TF=0.5n)
.model Q2N2222A NPN(IS=1.4e-14 BF=200 BR=6 NF=1 VAF=74 RB=10 RC=0.3 CJE=22p CJC=7p TF=0.4n)
.model Q2N3904 NPN(IS=6.7e-15 BF=300 BR=0.7 NF=1 VAF=74 RB=10 RC=1 CJE=4.5p CJC=3.6p TF=0.3n)
`;
export const MOS_CARDS = `
.model IRLZ44N NMOS(LEVEL=1 VTO=1.8 KP=60 LAMBDA=0.01 RD=0.012 RS=0.008 CGSO=2n CGDO=0.4n)
`;

// Op-amp values for the engine's op-amp element (engine/opamp.ts), typical figures from the datasheets: open-loop
// gain, gain-bandwidth, slew rate (V/s), input resistance, output resistance, how close the output gets to V+ / V−
// (at ±15 V, 10 kΩ load), supply current per amplifier, output short-circuit current.
const TL07X = { aol: 200e3, gbw: 3e6, sr: 13e6, rin: 1e12, rout: 50, vhi: 1.5, vlo: 1.5, iq: 1.4e-3, isrc: 0.04, isnk: 0.04 };
const NE553X = { aol: 100e3, gbw: 10e6, sr: 9e6, rin: 300e3, rout: 0.3, vhi: 2, vlo: 2, iq: 4e-3, isrc: 0.038, isnk: 0.038 };
export const OPAMP_MODELS: Record<string, OpampParams> = { TL071: TL07X, TL072: TL07X, NE5534: NE553X, NE5532: NE553X };
/** One op-amp of a model on the given pins (in+, in−, V+, V−, out). */
export const opampUnit = (model: string, pins: string[]): SimElement => ({ kind: 'opamp_unit', pins, params: { ...OPAMP_MODELS[model] } });
/** Slew rate as shown ("13 V/µs"). */
export const srText = (vPerS: number) => `${+(vPerS / 1e6).toPrecision(2)} V/µs`;

// Op-amp macromodel (our own, simplified), for SPICE export and for checks against ngspice. Pins: in+ in− V+ V− out.
// The simulator itself runs the op-amp element above (or the engine's LM358), not this subcircuit.
//   - input resistance RIN between the inputs;
//   - gain stage: a transconductance into R‖C that gives the open-loop gain AOL and the gain-bandwidth GBW; the
//     current is limited to SR·C, which gives the slew rate SR (V/s);
//   - the gain stage is kept within the supply (no wind-up when the output is at a rail);
//   - output: follows the gain stage, between V− + VLO and V+ − VHI, through ROUT;
//   - supply current IQ from V+ to V−.
// Not modelled: input bias and offset, common-mode limits, output current limit, noise, phase reversal.
export const OPAMP_LIB = `
.subckt OPCORE inp inn vcc vee out params: aol=100k gbw=1meg sr=0.5meg rin=1meg rout=50 vhi=1.5 vlo=1.5 iq=0.5m
Rin inp inn {rin}
Iq vcc vee {iq}
Rm1 vcc mid 1meg
Rm2 mid vee 1meg
.param rg=1meg
.param cg={aol/(2*3.14159265358979*gbw*rg)}
B1g mid n1 I={max(-sr*cg, min(sr*cg, aol/rg*v(inp,inn)))}
R1 n1 mid {rg}
C1 n1 mid {cg}
B2 n1 mid I={1m*(uramp(v(n1,mid)-v(vcc,vee)) - uramp(-v(n1,mid)-v(vcc,vee)))}
B1 o2 vee V={max(min(v(n1,vee), v(vcc,vee)-vhi), vlo)}
Ro o2 out {rout}
.ends
* LM358: 100 dB, 0.7 MHz, 0.3 V/us, output down to the negative rail, 1.5 V below the positive one.
.subckt LM358 inp inn vcc vee out
X1 inp inn vcc vee out OPCORE aol=100k gbw=0.7meg sr=0.3meg rin=2meg rout=60 vhi=1.5 vlo=0.01 iq=0.35m
.ends
* TL072 (JFET input): 106 dB, 3 MHz, 13 V/us, swings to 1.5 V of each rail.
.subckt TL072 inp inn vcc vee out
X1 inp inn vcc vee out OPCORE aol=200k gbw=3meg sr=13meg rin=1e12 rout=50 vhi=1.5 vlo=1.5 iq=1.4m
.ends
* NE5532 (low noise): 100 dB, 10 MHz, 9 V/us, swings to about 2 V of each rail.
.subckt NE5532 inp inn vcc vee out
X1 inp inn vcc vee out OPCORE aol=100k gbw=10meg sr=9meg rin=300k rout=0.3 vhi=2 vlo=2 iq=4m
.ends
* Dual op-amps in DIP-8: OUT A, IN- A, IN+ A, V-, IN+ B, IN- B, OUT B, V+.
.subckt DUAL_TL072 1 2 3 4 5 6 7 8
XA 3 2 8 4 1 TL072
XB 5 6 8 4 7 TL072
.ends
.subckt DUAL_NE5532 1 2 3 4 5 6 7 8
XA 3 2 8 4 1 NE5532
XB 5 6 8 4 7 NE5532
.ends
`;
