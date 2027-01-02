// Which simulation a symbol of KiCad's library gets: a part of the simulator itself when it is one (a resistor, BC547, 74HC595),
// else an approximate model of its family from its pins and its description (a regulator, an op-amp, a transistor), else none.
import type { KiPin, KiSymbol } from './boards/kicad-lib';
import { partNumber, valueOf } from './boards/match';
import { PART } from './parts';
import type { Params } from './parts/types';
import type { ElementSpec, ModelSpec } from './partfile/format';

export type Found =
  /** One of the simulator's parts; `pins`: which of its pins each pad number is. */
  | { how: 'own'; type: string; params: Params; pins: Record<string, string> }
  | { how: 'like'; model: ModelSpec; /** what it was taken for */ kind: string }
  /** Nothing in it to simulate: a connector, a test point, a hole. */
  | { how: 'plain' }
  | { how: 'none' };

const upper = (s: string) => s.toUpperCase().replace(/[\s_~/{}]/g, '');
/** The first voltage in a text ("5.1V", "3V3"). */
const volts = (s: string): number | null => { const m = /(?:^|[^\d.])(\d{1,3}(?:\.\d{1,3})?)\s?V(?![A-Za-z])/.exec(s) ?? /(?:^|[-_A-Z])(\d{1,2})V(\d{1,2})(?!\d)/.exec(s); return m ? +(m[2] !== undefined ? `${m[1]}.${m[2]}` : m[1]) : null; };
/** The output voltage of a regulator or converter, as its description or its number says it. */
function outVolts(s: KiSymbol): number | null {
  const d = s.description.replace(/±\s*[\d.]+\s*%/g, ''), said = /(?:fixed(?:\s+positive|\s+negative)?(?:\s+output)?(?:\s+voltage)?|output(?:\s+voltage)?|out|voltage)\s*(?:of\s*|:\s*|[-±+]\s*)?(\d{1,3}(?:\.\d{1,3})?)\s?V(?![A-Za-z])/i.exec(d) ?? /(\d{1,3}(?:\.\d{1,3})?)\s?V\s*(?:fixed|output|out\b|preset|reference|precision|voltage reference|micropower|low[- ]noise)/i.exec(d);
  if (said) return +said[1];
  const n = /[-_ ](\d{1,2}\.\d{1,3})(?!\d)/.exec(s.name) ?? /(?:^|[-_A-Za-z])(\d{1,2})V(\d{1,2})(?!\d)/.exec(s.name);
  if (n) return +(n[2] !== undefined ? `${n[1]}.${n[2]}` : n[1]);
  const all = [...d.matchAll(/(-|to |±)?(\d{1,3}(?:\.\d{1,3})?)\s?V(?![A-Za-z])/g)].filter((m) => !/input|max/i.test(d.slice(m.index + m[0].length, m.index + m[0].length + 8)) && m[1] !== 'to ');
  return all.length === 1 ? +all[0][2] : null;
}
const amps = (s: string): number | null => { const m = /([\d.]+)\s*-?\s*(m)?A\b/.exec(s); return m ? +m[1] * (m[2] ? 1e-3 : 1) : null; };
const ohms = (s: string, name: string): number | null => { const m = new RegExp(`${name}\\s*=\\s*([\\d.]+)\\s*(k|M)?\\s*(?:ohm|Ω)`, 'i').exec(s); return m ? +m[1] * (m[2] === 'M' ? 1e6 : m[2] ? 1e3 : 1) : null; };
const el = (kind: string, pins: string[], params: ElementSpec['params'] = {}): ElementSpec => ({ kind, pins, params });
/** Pins of one name are joined inside. */
const joined = (l: KiPin[]) => l.slice(1).map((p) => el('resistor', [l[0].num, p.num], { resistance: 0.001 }));

/** The library of KiCad a symbol would be in, from its letters and its words: the models are looked for by it. */
export function kindOf(s: KiSymbol): string {
  const w = `${s.name} ${s.description} ${s.words}`;
  if (/^(J|P|CN|CON|X|H|MH|TP|JP)/.test(s.ref)) return 'Connector';
  if (/^(R|C|L|RN|FB|F|Y)$/.test(s.ref)) return 'Device';
  if (/^(D|LED|Z|ZD|VD)/.test(s.ref)) return /\bLED\b/i.test(w) ? 'LED' : 'Diode';
  if (/^(Q|T|VT)$/.test(s.ref)) return /MOS|FET/i.test(w) ? 'Transistor_FET' : 'Transistor_BJT';
  if (/^K/.test(s.ref)) return 'Relay';
  if (/\bLDO\b|linear.{0,20}regulator|voltage regulator/i.test(w)) return 'Regulator_Linear';
  if (/voltage reference/i.test(w)) return 'Reference_Voltage';
  if (/comparator/i.test(w)) return 'Comparator';
  if (/op(erational)?[- ]?amp/i.test(w)) return 'Amplifier_Operational';
  if (/current[- ]sense/i.test(w)) return 'Amplifier_Current';
  if (/^(SN|CD|MC|HEF)?74/i.test(s.name)) return /74[A-Z]+[1-4]G/i.test(s.name) ? '74xGxx' : '74xx';
  if (/^(CD|HEF|MC1)4\d{3}/i.test(s.name)) return '4xxx';
  if (/opto|isolat/i.test(w)) return 'Isolator';
  return 'Other';
}

export function modelOfSymbol(s: KiSymbol, lib: string): Found {
  const words = `${s.description} ${s.words}`, name = s.name, pins = s.pins, all = (p: KiPin) => [p.num, ...p.same];
  const named = (re: RegExp) => pins.find((p) => re.test(upper(p.name))), pin = (n: string) => pins.find((p) => all(p).includes(n));
  const own = (type: string, params: Params, map: Record<string, KiPin | undefined>): Found => (Object.values(map).every(Boolean) ? { how: 'own', type, params, pins: Object.fromEntries(Object.entries(map).flatMap(([id, p]) => all(p!).map((n) => [n, id]))) } : { how: 'none' });
  const like = (type: string, params: Params, map: Record<string, KiPin | undefined>, kind: string): Found => (Object.values(map).every(Boolean) ? { how: 'like', kind, model: { like: type, ...(Object.keys(params).length && { params }), pins: Object.fromEntries(Object.entries(map).map(([id, p]) => [id, p!.num])) } } : { how: 'none' });
  const elements = (l: ElementSpec[], kind: string): Found => ({ how: 'like', kind, model: { elements: l } });
  const wired = pins.filter((p) => p.type !== 'no_connect');

  if (/^(Connector|Mechanical|Jumper|Fiber|Auxiliary|Graphic|power)/.test(lib) || /^(TP|H|J|JP|MH|FID|LOGO)$/.test(s.ref)) {
    if (/^(SolderJumper_2|Jumper_2)/.test(name) && pins.length === 2) return own('jumper', { on: /Bridged|Open$/.test(name) ? +/Bridged/.test(name) : PART.jumper.defaults.on }, { a: pins[0], b: pins[1] });
    return { how: 'plain' };
  }
  // Plain devices, the same parts as here.
  if (lib === 'Device') {
    const [a, b] = [pin('1'), pin('2')], two = pins.length === 2;
    // Resistors, capacitors and coils of other libraries: known by their letter, with the value that is written.
    const kind = s.source && two && /^[RCL]$/.test(s.ref) ? (s.ref as 'R' | 'C' | 'L') : null, value = kind && (valueOf(s.value, kind) ?? valueOf(name, kind) ?? valueOf(s.description, kind));
    if (kind) return own({ R: 'resistor', C: 'capacitor', L: 'inductor' }[kind], value ? { [{ R: 'resistance', C: 'capacitance', L: 'inductance' }[kind]]: value } : {}, { a: pins[0], b: pins[1] });
    if (two && /^R(_US)?(_Small.*)?$/.test(name)) return own('resistor', {}, { a, b });
    if (two && /^C(_Small)?$/.test(name)) return own('capacitor', {}, { a, b });
    if (two && /^C_Polarized/.test(name)) return own('electrolytic', {}, { pos: a, neg: b });
    if (two && /^L(_|$)/.test(name)) return own('inductor', {}, { a, b });
    if (two && /^(Fuse|Polyfuse)/.test(name)) return own(/^Poly/.test(name) ? 'ptc' : 'fuse', {}, { a, b });
    if (two && /^LED(_|$)/.test(name)) return own('led', {}, { a: named(/^A$/), k: named(/^K$/) });
    if (two && /^Crystal(_Small)?$/.test(name)) return own('crystal', {}, { a, b });
    if (pins.length === 3 && /^R_Potentiometer/.test(name)) return own('potentiometer', {}, { cw: a, w: b, ccw: pin('3') });
    if (two && /^(Thermistor|R_PTC|R_NTC)/.test(name) && /NTC/.test(name + words)) return own('thermistor', {}, { a, b });
    if (two && /^(R_Photo|LDR)/.test(name)) return own('ldr', {}, { a, b });
    if (two && /^Varistor/.test(name)) return own('varistor', {}, { a, b });
    if (two && /^Lamp/.test(name)) return own('lamp', {}, { a, b });
    if (two && /^Buzzer$/.test(name)) return own('buzzer', {}, { p: named(/^\+$/) ?? a, n: named(/^-$/) ?? b });
    if (two && /^Speaker$/.test(name)) return own('speaker', {}, { a, b });
  }
  if (lib === 'Switch' && pins.length === 2 && /^SW_Push(_|$)/.test(name)) return own('button2', {}, { p1: pins[0], p2: pins[1] });
  if (lib === 'Switch' && pins.length === 2 && /^SW_SPST/.test(name)) return like('jumper', { on: 0 }, { a: pins[0], b: pins[1] }, 'switch');
  if (lib === 'Switch' && wired.length === 3 && /^SW_SPDT/.test(name)) return like('switch', {}, { l: named(/^A$/) ?? pin('1'), com: named(/^B$/) ?? pin('2'), r: named(/^C$/) ?? pin('3') }, 'switch');

  // The simulator's parts by their numbers, on the same pins: by name (c, b, e) or by number (chips; not modules, whose numbers mean something else).
  const part = /^4xxx/.test(lib) ? `CD${/\d+/.exec(name)?.[0]}` : name;
  if (/^[QDUVT]/.test(s.ref)) for (const { type, model } of [...partNumber(part), ...chip(name, lib)]) {
    const def = PART[type];
    if (!def || def.module || def.program) continue;
    const plain = def.pins.every((p, k) => p.id === String(k + 1));
    if (plain) {
      const nums = new Set(pins.flatMap(all));
      if (nums.size >= def.pins.length && nums.size <= def.pins.length + 1 && def.pins.every((p) => nums.has(p.id))) return { how: 'own', type, params: model ? { model } : {}, pins: Object.fromEntries(def.pins.map((p) => [p.id, p.id])) };
      continue;
    }
    const want: Record<string, RegExp> = { a: /^A$|^ANODE$/, k: /^K$|^CATHODE$/, c: /^C$/, b: /^B$/, e: /^E$/, d: /^D$/, g: /^G$|^GATE$/, s: /^S$/, in: /^(VI|IN|VIN|INPUT)$/, out: /^(VO|OUT|VOUT|OUTPUT)$/, gnd: /^GND$/, adj: /^ADJ$/, ref: /^REF$/, anode: /^A$/, cathode: /^K$/, t1: /^(MT1|T1|A1)$/, t2: /^(MT2|T2|A2)$/, vs: /^(VS|V\+|\+VS|VCC|VDD)$/ };
    const map = Object.fromEntries(def.pins.filter((p) => p.id !== 'nc').map((p) => [p.id, want[p.id] && named(want[p.id])]));
    if (Object.values(map).every(Boolean)) return own(type, { model }, map);
  }

  // Families by their pins.
  const every = (re: RegExp) => wired.filter((p) => re.test(upper(p.name)));
  if (/^(Diode|LED|Device|Simulation)/.test(lib) || /^(D|LED)$/.test(s.ref)) {
    const as = every(/^(A|ANODE)$/), ks = every(/^(K|CATHODE)$/), [A, K] = [as[0], ks[0]], led = /^LED/.test(lib) || /\bLED\b/.test(words);
    const v = volts(name) ?? volts(s.description), zener = /zener/i.test(words), tvs = /TVS|transient|suppress/i.test(words), kind = tvs ? 'TVS diode' : zener ? 'Zener diode' : /schottky/i.test(words) ? 'Schottky diode' : 'diode';
    const diode = (a: string, k: string) => (tvs || zener ? el('zener_diode', [a, k], { vf: 0.7, vz: v && v > 1.5 && v < 450 ? v : tvs ? 6.8 : 5.1 }) : el('diode', [a, k], /schottky/i.test(words) ? { Is: 3.2e-5, n: 1.05 } : { vf: 0.7 }));
    if (A && K && wired.length === 2) {
      if (led) return like('led', { color: ['green', 'yellow', 'red'].find((c) => new RegExp(c, 'i').test(words + name)) ?? 'red' }, { a: A, k: K }, 'LED');
      if (/photodiode/i.test(words)) return like('photodiode', {}, { a: A, k: K }, 'photodiode');
      if (zener && !v) return like('zener', {}, { a: A, k: K }, 'Zener diode');
      return elements([diode(A.num, K.num)], kind);
    }
    const [a1, a2] = [named(/^A1$/), named(/^A2$/)];
    if (tvs && a1 && a2 && wired.length === 2) return elements(/unidirectional/i.test(words) ? [diode(a2.num, a1.num)] : [diode(a1.num, 'mid'), diode(a2.num, 'mid')], kind);
    // Several diodes: one common end, a chain, or each on pins of its own.
    if (!led && wired.length === as.length + ks.length && A && K) {
      if (as.length === 1) return elements(ks.map((k) => diode(A.num, k.num)), kind);
      if (ks.length === 1) return elements(as.map((a) => diode(a.num, K.num)), kind);
      if (as.length === ks.length) return elements(as.map((a, i) => diode(a.num, (ks.find((k) => k.unit === a.unit && as.filter((q) => q.unit === a.unit).length === 1) ?? ks[i]).num)), kind);
    }
    const mid = named(/^(COMMON|COM)$/);
    if (!led && A && K && mid && wired.length === 3) return elements([diode(A.num, mid.num), diode(mid.num, K.num)], kind);
    const rgb = (['R', 'G', 'B'] as const).map((c) => named(new RegExp(`^${c}[AK]?$`))), lamp = (c: number) => ({ color: ['red', 'green', 'blue'][c], vf: [1.9, 2.9, 3][c] });
    if (led && rgb.every(Boolean) && wired.length === 4 && (A || K)) return elements(rgb.map((p, c) => el('led', A ? [A.num, p!.num] : [p!.num, K.num], lamp(c))), 'RGB LED');
    const [plus, minus] = [named(/^\+$/), named(/^-$/)], ac = pins.filter((p) => p !== plus && p !== minus);
    if (/bridge/i.test(words + lib) && plus && minus && ac.length === 2) return like('bridge', {}, { 1: ac[0], 2: ac[1], 3: minus, 4: plus }, 'bridge rectifier');
  }
  if (/^(Transistor|Device|Simulation)/.test(lib) || s.ref === 'Q') {
    /** The transistors of the case: pins named B, C, E or G, D, S, with a number when there are two. */
    const sets = (letters: string) => {
      const by = new Map<string, Record<string, KiPin[]>>(), units = new Set(wired.map((p) => p.unit)).size > 1;
      for (const p of wired) {
        const m = new RegExp(`^([${letters}])(\\d?)$`).exec(upper(p.name).replace(/^(DS|SS|PS|KS)$/, 'S'));
        if (!m) return null;
        const key = m[2] || (units ? String(p.unit) : ''), set = by.get(key) ?? by.set(key, {}).get(key)!;
        (set[m[1]] ??= []).push(p);
      }
      const l = [...by].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, v]) => v);
      return l.length && l.every((v) => [...letters].every((c) => v[c])) ? l : null;
    };
    const bjt = sets('BCE');
    if (bjt) {
      const types = [...(words + name).matchAll(/\b(NPN|PNP)\b/gi)].map((m) => m[1].toUpperCase()), beta = /darlington/i.test(words) ? 5000 : 200, [r1, r2] = [ohms(s.description, 'R1'), ohms(s.description, 'R2')], both = types.includes('NPN') && types.includes('PNP');
      if (bjt.length === 1 && /^Q_[NP]PN/.test(name) && wired.length === 3) return own(types[0] === 'PNP' ? 'pnp' : 'transistor', { model: 'generic' }, { c: bjt[0].C[0], b: bjt[0].B[0], e: bjt[0].E[0] });
      const out = bjt.flatMap((q, k) => {
        const pnp = both ? (k ? types.find((x) => x !== types[0]) : types[0]) === 'PNP' : types[0] === 'PNP', base = r1 ? `b${k}` : q.B[0].num;
        return [el(pnp ? 'bjt_pnp' : 'bjt_npn', [q.C[0].num, base, q.E[0].num], { Is: 1e-14, betaF: beta, betaR: 2, nF: 1, nR: 1, earlyVoltage: 100 }), ...(r1 ? [el('resistor', [q.B[0].num, base], { resistance: r1 })] : []), ...(r1 && r2 ? [el('resistor', [base, q.E[0].num], { resistance: r2 })] : []), ...[q.B, q.C, q.E].flatMap(joined)];
      });
      return elements(out, bjt.length > 1 ? 'pair of transistors' : beta > 200 ? `Darlington ${types[0] ?? 'NPN'}` : `${types[0] ?? 'NPN'} transistor`);
    }
    const fet = sets('GDS');
    if (fet) {
      const p = /\bP[- ]?(MOS|Ch)|PMOS|P-CH/i.test(words + name), n = /\bN[- ]?(MOS|Ch)|NMOS|N-CH/i.test(words + name), one = fet[0];
      if (/JFET/i.test(words)) return fet.length === 1 && wired.length === 3 ? like(p ? 'pjfet' : 'jfet', {}, { d: one.D[0], g: one.G[0], s: one.S[0] }, 'JFET') : { how: 'none' };
      if (fet.length === 1 && /^Q_[NP]MOS/.test(name) && wired.length === 3) return own(p ? 'pmos' : 'mosfet', { model: 'generic' }, { d: one.D[0], g: one.G[0], s: one.S[0] });
      // The transconductance from the resistance when on (at 10 V, or 4.5 V for logic levels).
      const r = /([\d.]+)\s*(m)?\s*(?:Ohm|Ω)/i.exec(s.description), on = r ? +r[1] * (r[2] ? 1e-3 : 1) : 0, logic = /logic|(?<!\d)-?[123]\dV Vds/i.test(words), vto = logic ? 1.2 : 2.8;
      const k = on > 1e-4 && on < 50 ? Math.min(400, Math.max(0.01, 1 / (on * ((logic ? 4.5 : 10) - vto)))) : 1;
      return elements(fet.flatMap((q, i) => { const down = p && n ? i === 1 : p, [d, g, z] = [q.D[0].num, q.G[0].num, q.S[0].num]; return [el(down ? 'pmos' : 'nmos', [d, g, z], { vto, k: +k.toPrecision(3), lambda: 0.01 }), el('diode', down ? [d, z] : [z, d], { vf: 0.7 }), ...[q.D, q.G, q.S].flatMap(joined)]; }), fet.length > 1 ? 'pair of MOSFETs' : p ? 'P-channel MOSFET' : 'N-channel MOSFET');
    }
    const [g, c, e] = [every(/^G$/), every(/^C$/), every(/^E$/)];
    if (g.length === 1 && c.length === 1 && e.length === 1 && wired.length === 3) return like('igbt', {}, { g: g[0], c: c[0], e: e[0] }, 'IGBT');
  }
  if (/^Triac/.test(lib)) {
    const [g, a, k, t1, t2] = [every(/^G$/)[0], every(/^A$/)[0], every(/^K$/)[0], every(/^(A1|MT1|T1)$/)[0], every(/^(A2|MT2|T2)$/)[0]];
    if (g && t1 && t2 && wired.length === 3) return like('triac220', {}, { t1, t2, g }, 'triac');
    if (g && a && k && wired.length === 3) return like('scr220', {}, { a, k, g }, 'thyristor');
  }
  const gnds = every(/^(GND|VSS|V-|GND1|AGND|PGND|ADJ\/GND|GNDF|GNDS|SGND|COM|COMMON)$/), ins = every(/^(I|VI|IN|VIN|INPUT|\+VIN|VIN\+|VS|VCC|VDD|V\+|VIN1)$/), outs = every(/^(O|Q|VO|OUT|VOUT|OUTPUT|OUTF|OUTS|\+VOUT|VOUT\+|VREF|REF)$/), gnd = gnds[0], vin = ins[0], vout = outs[0];
  const A = named(/^(A|ANODE)$/), K = named(/^(K|CATHODE)$/), rest = [gnds, ins, outs].flatMap(joined);
  if (/^(Regulator_Linear|Reference_Voltage)/.test(lib)) {
    const refs = /^Ref/.test(lib), minus = /negative/i.test(words) || /^[A-Z]*79/.test(name), v = outVolts(s), adj = named(/^(ADJ|ADJUST|SENSE\/ADJ|ADJ\/GND)$/), iLimit = Math.min(20, Math.max(0.005, amps(s.description) ?? (refs ? 0.02 : 1))), ldo = /low[- ]?drop|LDO/i.test(words) || refs, foot = gnd ?? (/fixed/i.test(words) ? adj : undefined);
    if (/dual|triple|positive\/negative/i.test(words)) return { how: 'none' };
    if (vin && vout && foot && v && v < 100 && !(/adjustable/i.test(words) && !/fixed/i.test(words))) {
      if (minus) return elements([el('bsource', [vout.num, vin.num, foot.num, vin.num], { mode: 'v', expr: `min(max(v(x0,x1)-${v}, ${ldo ? 0.4 : 1.5}), max(v(x0,x1), 0))` }), ...rest], 'negative voltage regulator');
      return elements([el('linear_reg', [vin.num, foot.num, vout.num], { vout: v, vdropout: ldo ? 0.3 : 1.7, iLimit }), ...rest], refs ? 'voltage reference' : 'voltage regulator');
    }
    if (vin && vout && adj && !gnd && !minus) return elements([el('lm317', [vin.num, adj.num, vout.num], { vref: 1.25, vdropout: ldo ? 1.1 : 2, iLimit }), ...rest], 'adjustable regulator');
    if (A && K && v && wired.every((p) => p === A || p === K || p.type === 'input')) return elements([el('zener_diode', [A.num, K.num], { vf: 0.7, vz: v })], 'shunt reference');
    const ref = named(/^REF$/);
    if (A && K && ref && wired.length === 3 && /TL43\d|LMV?43\d|programmable|adjustable/i.test(words + name)) return like('tl431', {}, { ref, anode: A, cathode: K }, 'shunt regulator');
  }
  // Ready converter modules: the output from the energy at the input, with a limit of the current.
  if (/^(Converter_DCDC|Regulator_Switching)/.test(lib)) {
    const v = outVolts(s), low = every(/^(-VIN|VIN-|GND)$/), high = every(/^(\+VIN|VIN\+|VIN|IN|VI)$/), oh = every(/^(\+VOUT|VOUT\+|VOUT|OUT|VO)$/), ol = every(/^(-VOUT|VOUT-|0V)$/), com = every(/^(COM|COMMON|0V)$/), bare = /module|converter module|LM78xx|78xx|industrial converter|step-down regulator|DC\/DC[- ]regulator/i.test(words) || /Isolated/.test(lib);
    if (bare && v && v < 200 && low[0] && high[0] && oh[0] && (ol[0] || !/Isolated/.test(lib))) {
      const two = !!com[0] && !!ol[0] && com[0] !== ol[0], start = /(\d{1,3}(?:\.\d+)?)\s*V?\s*(?:-|to|…)\s*\d{1,3}(?:\.\d+)?\s*V\s*(?:DC\s*)?(?:input)?/i.exec(s.description), from = start ? +start[1] * 0.9 : 3, back = (ol[0] ?? low[0]).num;
      const side = (plus: string, minus: string, node: string): ElementSpec[] => [el('bsource', [node, minus, high[0].num, low[0].num], { mode: 'v', expr: `${v}*min(1, max(0, (v(x0,x1)-${from})*4))` }), el('resistor', [node, plus], { resistance: 0.05 }), el('bsource', [high[0].num, low[0].num, node, plus, high[0].num, low[0].num], { mode: 'i', expr: `max(0, v(x0,x1))/0.05*${v}/0.85/max(v(x2,x3), ${from})` })];
      return elements([...(two ? [...side(oh[0].num, com[0].num, 'p'), ...side(com[0].num, back, 'n')] : side(oh[0].num, back, 'p')), ...[low, high, oh, ol, com].flatMap(joined)], 'DC/DC converter (average values)');
    }
  }
  if (lib === 'Relay') {
    const by = (n: string) => pin(n), v = volts(s.description) ?? volts(name), coil = v && v <= 60 ? v : 5, [a1, a2] = [by('A1'), by('A2')];
    const poles = ['1', '2', '3', '4'].flatMap((n) => { const c = by(`${n}1`) ?? (by(`${n}4`) && by(`${n}3`)); return c && (by(`${n}2`) || by(`${n}4`)) ? [{ c, nc: by(`${n}2`), no: by(`${n}4`) }] : []; });
    if (a1 && a2 && poles.length && !/latching|bistable/i.test(words)) return elements(poles.map((q) => el('relay', [a1.num, a2.num, q.c.num, q.no?.num ?? '', q.nc?.num ?? ''], { coilR: Math.round((coil * coil) / 0.36) * poles.length, coilL: 0.03 * poles.length, vPull: +(coil * 0.75).toFixed(2), vDrop: +(coil * 0.1).toFixed(2) })), `relay, ${coil} V coil`);
  }
  if (/^(Isolator|Device)/.test(lib) && /opto|photo/i.test(words) && /transistor|optocoupler/i.test(words) && !/logic|gate|triac|trigger|speed|digital|dual|quad/i.test(words)) {
    const nums = pins.flatMap(all);
    if (nums.length === 4 && wired.length === 4) return like('pc817', {}, { 1: pin('1'), 2: pin('2'), 3: pin('3'), 4: pin('4') }, 'optocoupler');
    if (nums.length === 6 && wired.length >= 5) return like('opto6', {}, { 1: pin('1'), 2: pin('2'), 4: pin('4'), 5: pin('5'), ...(wired.length === 6 && { 6: pin('6') }) }, 'optocoupler');
  }
  if (lib === 'Timer' && /555/.test(name) && named(/^(TRIG|TR|TRIGGER)$/) && pins.flatMap(all).length === 8) return like('ne555', {}, Object.fromEntries(['1', '2', '3', '4', '5', '6', '7', '8'].map((n) => [n, pin(n)])), 'timer 555');
  if (/^Amplifier_(Current|Instrumentation|Difference)/.test(lib)) {
    const g = /(?:gain|G)\s*=?\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*V\/V/i.exec(s.description), [p, m, o, vp, low] = [named(/^(\+|IN\+|\+IN)$/), named(/^(-|IN-|-IN)$/), wired.find((q) => q.type === 'output'), named(/^(V\+|VS|VCC|VDD|\+VS|VS\+)$/), named(/^(GND|V-|VSS|-VS)$/)], refs = every(/^REF\d?$/), k = g ? +(g[1] ?? g[2]) : 0;
    if (k && p && m && o && vp && low) return elements([el('bsource', ['o', low.num, p.num, m.num, vp.num, low.num, refs[0]?.num ?? low.num, refs[1]?.num ?? refs[0]?.num ?? low.num], { mode: 'v', expr: `min(max(${k}*v(x0,x1)+(v(x4,x3)+v(x5,x3))/2, 0.01), max(v(x2,x3)-0.05, 0.01))` }), el('resistor', ['o', o.num], { resistance: 10 }), el('resistor', [vp.num, low.num], { resistance: 20000 })], 'current-sense amplifier');
  }
  if (lib === 'Sensor_Current') {
    const k = /([\d.]+)\s*mV\/A/.exec(s.description), [ip, im, o, vp, low] = [every(/^IP\+$/), every(/^IP-$/), named(/^(VIOUT|VOUT)$/), named(/^VCC$/), named(/^GND$/)];
    if (k && ip[0] && im[0] && o && vp && low) return elements([el('resistor', [ip[0].num, im[0].num], { resistance: 0.001 }), el('bsource', ['o', low.num, ip[0].num, im[0].num, vp.num, low.num], { mode: 'v', expr: `min(max(v(x2,x3)*${/unidirectional/i.test(words) ? 0.1 : 0.5}+v(x0,x1)*${+k[1]}, 0), max(v(x2,x3), 0))` }), el('resistor', ['o', o.num], { resistance: 10 }), el('resistor', [vp.num, low.num], { resistance: 500 }), ...[ip, im].flatMap(joined)], 'current sensor');
  }
  const amp = opamps(s);
  if (amp && /^(Amplifier_Operational|Amplifier_Buffer|Amplifier_Audio|Comparator)/.test(lib)) {
    const kind = lib === 'Comparator' && !/push[- ]?pull|CMOS output|TTL output/i.test(words) ? 'lm393' : 'lm358', out: ElementSpec[] = [];
    for (let k = 0; k < amp.units.length; k += 2) { const [a, b] = [amp.units[k], amp.units[k + 1]]; out.push(el(kind, [a.out, a.minus, a.plus, amp.low, b?.plus ?? '', b?.minus ?? '', b?.out ?? '', amp.high])); }
    return elements(out, lib === 'Comparator' ? 'comparator' : 'operational amplifier');
  }
  const gate = logic(s, lib);
  if (gate) return like(gate.type, {}, gate.pins, 'logic gate');
  return { how: 'none' };
}

/** A chip of the 74 or 4000 series of a family the simulator does not list, as one it does (SN74AHCT244 as 74HC244). */
function chip(name: string, lib: string): { type: string; model: string }[] {
  const m = /^74xx/.test(lib) ? /74([A-Z]*)(\d{2,4})(?!\d)/.exec(name) : /^4xxx/.test(lib) ? /()(\d{4,5})/.exec(name) : null;
  if (!m || (/^74xx/.test(lib) && /^(CBT|CB|LVX|G)/.test(m[1]))) return [];
  const type = (/^4/.test(lib) ? ['cd', '74hc'] : ['74hc', '74ls', 'cd']).map((p) => `${p}${m[2]}`).find((t) => PART[t]);
  return type ? [{ type, model: String(PART[type].defaults.model ?? '') }] : [];
}

/** The amplifiers of a chip: in every unit an input +, an input − and an output; the supply pins are common. */
function opamps(s: KiSymbol) {
  const by = new Map<number, KiPin[]>();
  for (const p of s.pins) by.set(p.unit, [...(by.get(p.unit) ?? []), p]);
  const high = s.pins.find((p) => /^(V\+|VCC\+?|VDD|VS\+|\+VS|V\+V?|VS|VCC|VDDA|\+V)$/.test(upper(p.name))), low = s.pins.find((p) => /^(V-|VEE|VSS|VS-|-VS|VCC-|GND|-V)$/.test(upper(p.name)));
  const units = [...by.values()].flatMap((l) => {
    const plus = l.find((p) => /^(\+|IN\+|\+IN|NONINV)$/.test(upper(p.name)) && p.type === 'input'), minus = l.find((p) => /^(-|IN-|-IN|INV)$/.test(upper(p.name)) && p.type === 'input'), outs = l.filter((p) => /^(output|open_collector|tri_state)$/.test(p.type));
    return plus && minus && outs.length === 1 ? [{ plus: plus.num, minus: minus.num, out: outs[0].num }] : [];
  });
  return high && low && units.length ? { units, high: high.num, low: low.num } : null;
}

/** Gates of the chips with four or six of them: inputs, then the output. */
const PAIRS = [['1', '2', '3'], ['4', '5', '6'], ['9', '10', '8'], ['12', '13', '11']], NORS = [['2', '3', '1'], ['5', '6', '4'], ['8', '9', '10'], ['11', '12', '13']], INVERTERS = [['1', '2'], ['3', '4'], ['5', '6'], ['9', '8']];
/** Small cases with one, two or three gates (74LVC1G04, 74LVC2G08): those of the chip with more of them. */
function logic(s: KiSymbol, lib: string): { type: string; pins: Record<string, KiPin | undefined> } | null {
  const m = /^74xGxx/.test(lib) ? /^(?:SN)?74[A-Z]*([1-4])GU?(\d+)/.exec(s.name) : null, vcc = s.pins.find((p) => /^VCC$/.test(upper(p.name))), gnd = s.pins.find((p) => /^GND$/.test(upper(p.name)));
  if (!m || !vcc || !gnd) return null;
  const type = { '04': '74hc04', '14': '74hc14', '05': '74ls05', '06': '74ls05', '07': '74ls07', '00': '74hc00', '02': '74hc02', '08': '74hc08', '32': '74hc32', '86': '74hc86', '132': '74hc132', '125': '74hc125', '126': '74hc126' }[m[2]], table = /^(04|14|05|06|07)$/.test(m[2]) ? INVERTERS : m[2] === '02' ? NORS : m[2] === '125' || m[2] === '126' ? [['1', '2', '3'], ['4', '5', '6'], ['10', '9', '8'], ['13', '12', '11']] : PAIRS;
  if (!type) return null;
  const map: Record<string, KiPin | undefined> = { 7: gnd, 14: vcc }, units = [...new Set(s.pins.map((p) => p.unit))].map((u) => s.pins.filter((p) => p.unit === u && p !== vcc && p !== gnd)).filter((l) => l.some((p) => p.type !== 'no_connect'));
  if (units.length > 4 || units.length !== +m[1]) return null;
  for (const [k, l] of units.entries()) {
    const ins = l.filter((p) => p.type === 'input').sort((a, b) => +a.num - +b.num), out = l.find((p) => /^(output|open_collector|tri_state)$/.test(p.type));
    if (!out || ins.length !== table[k].length - 1) return null;
    ins.forEach((p, i) => (map[table[k][i]] = p));
    map[table[k][table[k].length - 1]] = out;
  }
  return { type, pins: map };
}
