// SPICE netlist of the circuit, from the same elements and nodes as the simulation (simulate.ts): each part's `sim()`
// elements become R, C, D, Q, M and V cards. The nodes are those of nodes.ts; cables join nodes
// (as ideal connections). The minus side of the first source is node 0 (ground).
import type { Circuit } from './circuit';
import { nodesOf } from './nodes';
import { PART } from './parts';
import type { Value } from './parts/types';
import { Joint } from './schematic/netlist';
import { OPAMP_LIB } from './parts/models';

/** The op-amp subcircuit (gain, bandwidth, slew rate, output swing) that op-amps are exported as. */
const OPCORE = OPAMP_LIB.slice(OPAMP_LIB.indexOf('.subckt OPCORE'), OPAMP_LIB.indexOf('.ends') + 5);

const SOURCES = new Set(['battery_pack', 'bench_psu', 'signal_gen']);
/** Thermal voltage (V) used to fit a diode's saturation current to its forward voltage. */
const VT = 0.02585;

/** A number in SPICE notation with engineering suffixes: 4.7k, 100n, 2.2meg. */
export function num(x: number): string {
  if (!Number.isFinite(x)) return '0';
  if (x === 0) return '0';
  const units: [number, string][] = [[1e12, 't'], [1e9, 'g'], [1e6, 'meg'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'u'], [1e-9, 'n'], [1e-12, 'p'], [1e-15, 'f']];
  const a = Math.abs(x);
  const [k, s] = units.find(([k]) => a >= k * 0.9999999) ?? units[units.length - 1];
  return `${+(x / k).toPrecision(4)}${s}`;
}
/** A saturation current etc. in plain e-notation (3 significant digits). */
const sci = (x: number) => x.toExponential(2).replace('e+', 'e');
/** SPICE names: letters, digits and underscores. */
const safe = (s: string) => s.replace(/[^A-Za-z0-9_]/g, '_');

/** Model cards by name, so parts with the same model share one card. */
class Models {
  cards = new Map<string, string>();
  add(name: string, card: string) {
    if (!this.cards.has(name)) this.cards.set(name, `.model ${name} ${card}`);
    return name;
  }
}

/** Diode model whose forward voltage at `at` amps is `vf`. */
function fitDiode(m: Models, name: string, vf: number, n: number, at: number, extra = '') {
  return m.add(name, `D(IS=${sci(at * Math.exp(-vf / (n * VT)))} N=${n}${extra})`);
}

export function spice(c: Circuit, title = 'Circuit'): string {
  const nodes = nodesOf(c);
  // Nodes as in the simulation; wires join them.
  const j = new Joint();
  const pinNode: Record<string, string> = {};
  for (const inst of c.parts)
    for (const p of PART[inst.type].pins) pinNode[`${inst.id}.${p.id}`] = nodes.pin(`${inst.id}.${p.id}`);
  for (const w of c.wires) if (w.a.on && w.b.on) j.join(nodes.pin(w.a.on), nodes.pin(w.b.on));

  type El = { inst: (typeof c.parts)[number]; k: number; kind: string; pins: string[]; params: Record<string, Value> };
  const els: El[] = c.parts.flatMap((inst) => PART[inst.type].sim(inst.p).map((el, k) => ({ inst, k, ...el })));

  // Node names: ground is 0, the others N1, N2, … in order of first use (with their first pin in a comment).
  const first = els.find((e) => SOURCES.has(e.kind));
  const ground = first && j.find(pinNode[`${first.inst.id}.${first.pins[1]}`]);
  const names = new Map<string, string>();
  const node = (pin: string) => {
    const root = j.find(pinNode[pin] ?? pin);
    if (root === ground) return '0';
    if (!names.has(root)) names.set(root, `N${names.size + 1}`);
    return names.get(root)!;
  };

  const models = new Models();
  const lines: string[] = [];
  let opamps = false;
  /** One op-amp as the OPCORE subcircuit: X… in+ in− V+ V− out OPCORE (values in SI units). */
  const opamp = (name: string, pins: string[], v: Record<string, number>) => {
    opamps = true;
    lines.push(`X${name} ${pins.join(' ')} OPCORE ${Object.entries(v).map(([k, x]) => `${k}=${num(x)}`).join(' ')}`);
  };
  /** The SPICE name of element k of a part (controlled sources name the source whose current they read). */
  const nameOf = (inst: El['inst'], k: number) => {
    const list = PART[inst.type].sim(inst.p);
    const kind = list[k]?.kind ?? '';
    const letter = ({ vcvs: 'E', ccvs: 'H', bsource: 'B', voltage_source: 'V', signal_gen: 'V', pulse_source: 'V' } as Record<string, string>)[kind] ?? 'X';
    return `${letter}${safe(inst.id)}${list.length > 1 ? `_${k + 1}` : ''}`;
  };
  for (const el of els) {
    const { inst } = el;
    const n = (k: number) => node(`${inst.id}.${el.pins[k]}`);
    const multi = PART[inst.type].sim(inst.p).length > 1;
    const id = safe(inst.id) + (multi ? `_${el.k + 1}` : '');
    const ref = (key: string) => nameOf(inst, +el.params[key]);
    const p = el.params;
    const what = `${PART[inst.type].name} ${inst.id}`;
    switch (el.kind) {
      case 'resistor':
        lines.push(`R${id} ${n(0)} ${n(1)} ${num(+p.resistance)}`);
        break;
      case 'capacitor':
        lines.push(`C${id} ${n(0)} ${n(1)} ${num(+p.capacitance)}`);
        break;
      case 'led': {
        const color = safe(String(p.color ?? 'red'));
        lines.push(`D${id} ${n(0)} ${n(1)} ${fitDiode(models, `LED_${color}`, +p.vf || 1.8, 2, 0.02, ' RS=2')}`);
        break;
      }
      case 'diode':
      case 'schottky_diode':
        // A diode with its own saturation current (imported parts) gets its own model card.
        if (p.Is !== undefined) {
          const card = `D(IS=${sci(+p.Is)} N=${num(+p.n || 1)})`;
          lines.push(`D${id} ${n(0)} ${n(1)} ${models.add(`D_${safe(PART[inst.type].label(inst.p) || inst.type)}`, card)}`);
        } else if (el.kind === 'schottky_diode') lines.push(`D${id} ${n(0)} ${n(1)} ${fitDiode(models, 'DSCHOTTKY', +p.vf || 0.3, 1, 0.1)}`);
        else lines.push(`D${id} ${n(0)} ${n(1)} ${models.add('D1N4148', 'D(IS=2.52n N=1.752 RS=0.568 BV=100 IBV=100u)')}`);
        break;
      case 'inductor':
        lines.push(`L${id} ${n(0)} ${n(1)} ${num(+p.inductance)}`);
        break;
      case 'voltage_source':
        lines.push(`V${id} ${n(0)} ${n(1)} DC ${num(+p.voltage)}`);
        break;
      case 'njfet':
      case 'pjfet': {
        const [vto, idss] = [+p.vto || -2, +p.idss || 1e-3];
        const type = el.kind === 'njfet' ? 'NJF' : 'PJF';
        const label = safe(PART[inst.type].label(inst.p) || type);
        lines.push(`J${id} ${n(0)} ${n(1)} ${n(2)} ${models.add(label, `${type}(VTO=${num(vto)} BETA=${sci(idss / (vto * vto))} LAMBDA=${num(+p.lambda || 0)})`)}`);
        break;
      }
      case 'zener_diode': {
        const vz = +p.vz || 5.1;
        const [vf, nz, at] = [+p.vf || 0.7, +p.n || 1, +p.iRated || 0.01];
        const name = `DZ${String(+vz.toFixed(2)).replace('.', 'V')}${p.n || p.iRated ? `_${safe(inst.type)}` : ''}`;
        lines.push(`D${id} ${n(0)} ${n(1)} ${fitDiode(models, name, vf, nz, at, ` BV=${num(vz)} IBV=${num(+p.iz_knee || 5e-3)}`)}`);
        break;
      }
      case 'bjt_npn':
      case 'bjt_pnp': {
        const type = el.kind === 'bjt_npn' ? 'NPN' : 'PNP';
        const label = PART[inst.type].label(inst.p) || type;
        const card = `${type}(IS=${sci(+p.Is || 1e-14)} BF=${num(+p.betaF || 100)} BR=${num(+p.betaR || 1)} NF=${num(+p.nF || 1)} NR=${num(+p.nR || 1)}${+p.earlyVoltage ? ` VAF=${num(+p.earlyVoltage)}` : ''})`;
        lines.push(`Q${id} ${n(0)} ${n(1)} ${n(2)} ${models.add(safe(label), card)}`);
        break;
      }
      case 'nmos':
      case 'pmos': {
        // The engine's k is (KP / 2)·(W / L); W = L here. Its PMOS threshold is a positive magnitude.
        const type = el.kind === 'nmos' ? 'NMOS' : 'PMOS';
        const label = safe(PART[inst.type].label(inst.p) || type);
        const vto = el.kind === 'nmos' ? +p.vto : -p.vto;
        lines.push(`M${id} ${n(0)} ${n(1)} ${n(2)} ${n(2)} ${models.add(label, `${type}(LEVEL=1 VTO=${num(vto)} KP=${num(2 * +p.k)} LAMBDA=${num(+p.lambda || 0)})`)} W=100u L=100u`);
        break;
      }
      case 'battery_pack':
      case 'bench_psu': {
        // A battery has an internal resistance: the source drives an inner node, the resistor leads to the + pin.
        const r = el.kind === 'battery_pack' ? +p.rInternal || 0 : 0;
        const inner = r > 0 ? `${id}_int` : n(0);
        lines.push(`* ${what}${el.kind === 'bench_psu' ? ` (current limit ${num(+p.iLimit)}A not modelled)` : ''}`);
        lines.push(`V${id} ${inner} ${n(1)} DC ${num(+p.voltage)}`);
        if (r > 0) lines.push(`R${id}_int ${n(0)} ${inner} ${num(r)}`);
        break;
      }
      case 'signal_gen': {
        const [amp, ofs, f] = [+p.amplitude, +p.offset, Math.max(1e-6, +p.frequency)];
        const T = 1 / f;
        const [lo, hi] = [ofs - amp, ofs + amp];
        const wave =
          p.waveform === 'sine' ? `SIN(${num(ofs)} ${num(amp)} ${num(f)})`
          : p.waveform === 'triangle' ? `PULSE(${num(lo)} ${num(hi)} 0 ${num(T / 2)} ${num(T / 2)} 0 ${num(T)})`
          : p.waveform === 'ramp' ? `PULSE(${num(lo)} ${num(hi)} 0 ${num(T * 0.999)} ${num(T * 0.001)} 0 ${num(T)})`
          : `PULSE(${num(lo)} ${num(hi)} 0 ${num(T * 1e-4)} ${num(T * 1e-4)} ${num(T / 2)} ${num(T)})`;
        // An instrument has a 50 Ω output; a source inside a part (rSource 0) is ideal.
        const rs = p.rSource === undefined ? 50 : +p.rSource;
        const inner = rs > 0 ? `${id}_int` : n(0);
        lines.push(`* ${what}: ${p.waveform}${rs > 0 ? `, ${num(rs)} ohm output` : ''}`);
        lines.push(`V${id} ${inner} ${n(1)} ${wave}`);
        if (rs > 0) lines.push(`R${id}_out ${n(0)} ${inner} ${num(rs)}`);
        break;
      }
      case 'pulse_source':
        lines.push(`V${id} ${n(0)} ${n(1)} PULSE(${['v1', 'v2', 'td', 'tr', 'tf', 'pw', 'per'].map((k) => num(+p[k] || 0)).join(' ')})`);
        break;
      case 'current_source':
        // The engine's source drives its current out of `pos`; SPICE's flows from n+ through the source to n-.
        lines.push(`I${id} ${n(1)} ${n(0)} DC ${num(+p.current)}`);
        break;
      case 'vcvs':
        lines.push(`E${id} ${n(0)} ${n(1)} ${n(2)} ${n(3)} ${+p.gain}`);
        break;
      case 'vccs':
        lines.push(`G${id} ${n(0)} ${n(1)} ${n(2)} ${n(3)} ${+p.gm}`);
        break;
      case 'cccs':
        lines.push(`F${id} ${n(0)} ${n(1)} ${ref('ctrl')} ${+p.gain}`);
        break;
      case 'ccvs':
        lines.push(`H${id} ${n(0)} ${n(1)} ${ref('ctrl')} ${+p.r}`);
        break;
      case 'bsource': {
        // The formula reads the element's own pins x0, x1… and the currents c0, c1…: written with the node names.
        const expr = String(p.expr)
          .replace(/\bv\(([^)]*)\)/g, (_, list: string) => `v(${list.split(',').map((x) => n(2 + +x.trim().slice(1))).join(',')})`)
          .replace(/\bi\((c\d+)\)/g, (_, c: string) => `i(${ref(c)})`);
        lines.push(`B${id} ${n(0)} ${n(1)} ${p.mode === 'v' ? 'V' : 'I'}={${expr}}`);
        break;
      }
      case 'vswitch':
      case 'cswitch': {
        const v = el.kind === 'vswitch';
        const card = `${v ? 'SW(VT' : 'CSW(IT'}=${num(+p.vt)} ${v ? 'VH' : 'IH'}=${num(+p.vh)} RON=${num(+p.ron)} ROFF=${num(+p.roff)})`;
        const name = models.add(`${v ? 'SW' : 'CSW'}_${safe(inst.type)}_${id}`, card);
        lines.push(v ? `S${id} ${n(0)} ${n(1)} ${n(2)} ${n(3)} ${name}` : `W${id} ${n(0)} ${n(1)} ${ref('ctrl')} ${name}`);
        break;
      }
      case 'opamp_unit':
        lines.push(`* ${what}: op-amp (output current limit ${num(+p.isrc)}A not modelled)`);
        opamp(id, [0, 1, 2, 3, 4].map(n), Object.fromEntries(['aol', 'gbw', 'sr', 'rin', 'rout', 'vhi', 'vlo', 'iq'].map((k) => [k, +p[k]])));
        break;
      case 'lm358': {
        // The engine's LM358 (both halves; a half with no output pin is not used): its gain, bandwidth and slew rate,
        // output from 0.02 V above V− to 1.5 V below V+.
        lines.push(`* ${what}: LM358-type op-amp (output current limit not modelled)`);
        const v = { aol: +p.openLoopGain || 1e5, gbw: +p.gbw || 1e6, sr: +p.slewRate || 0.3e6, rin: 1e12, rout: +p.outputResistance || 50, vhi: 1.5, vlo: 0.02, iq: 0.35e-3 };
        if (el.pins[0]) opamp(`${id}_A`, [2, 1, 7, 3, 0].map(n), v);
        if (el.pins[6]) opamp(`${id}_B`, [4, 5, 7, 3, 6].map(n), v);
        break;
      }
      case 'coupled_inductor':
        lines.push(`L${id}a ${n(0)} ${n(1)} ${num(+p.l1)}`, `L${id}b ${n(2)} ${n(3)} ${num(+p.l2)}`, `K${id} L${id}a L${id}b ${+p.k}`);
        break;
      default:
        lines.push(`* ${what}: ${el.kind} has no SPICE equivalent here and is left out`);
    }
  }

  // Analysis: the operating point, and a transient over a few periods of the slowest signal generator.
  const gens = els.filter((e) => e.kind === 'signal_gen').map((e) => Math.max(1e-6, +e.params.frequency));
  const caps = els.filter((e) => e.kind === 'capacitor').length > 0;
  const analysis = ['.op'];
  if (gens.length) {
    const T = 1 / Math.min(...gens);
    analysis.push(`.tran ${num(T / 200)} ${num(5 * T)}`);
  } else if (caps) analysis.push('.tran 1m 2');

  // What each node connects: the part pins in it.
  const pinsAt = new Map<string, string[]>();
  for (const el of els)
    for (const pin of el.pins) {
      const ref = `${el.inst.id}.${pin}`;
      const list = pinsAt.get(node(ref)) ?? [];
      if (!list.includes(ref)) pinsAt.set(node(ref), [...list, ref]);
    }
  const legend = [...pinsAt].sort(([a], [b]) => (a === '0' ? -1 : b === '0' ? 1 : +a.slice(1) - +b.slice(1))).map(([name, pins]) => `*   ${name}: ${pins.join(' ')}`);
  const out = [
    `* ${title.replace(/[\r\n]+/g, ' ')}`,
    '* Exported from the PCB simulator. Wires are ideal connections; node 0 is the minus side of the first source.',
    ...(ground ? [] : ['* No source in the circuit: there is no ground (node 0).']),
    ...(legend.length ? ['* Nodes (part pins in each):', ...legend] : []),
    '',
    ...lines,
    '',
    ...models.cards.values(),
    ...(models.cards.size ? [''] : []),
    ...(opamps ? [OPCORE, ''] : []),
    ...analysis,
    '.end',
    '',
  ];
  return out.join('\n');
}
