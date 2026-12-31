// Makes the ready circuits of the Circuits menu (src/lib/examples-data.json) from their parts and connections
// (circuits.json): arranges the parts, lays the tracks, pours the ground, and draws the schematic.
//   MAKE=1 npx vitest run scripts/examples/make.test.ts          all of them
//   MAKE='NE555' npx vitest run scripts/examples/make.test.ts    those with this in their name
import { test } from 'vitest';
import fs from 'node:fs';
import { designator, emptySch, syncEnds, type Circuit, type PartInst, type Wire } from '../../src/lib/circuit';
import { PART } from '../../src/lib/parts';
import type { Params } from '../../src/lib/parts/types';
import { area } from '../../src/lib/place';
import { autoplace } from '../../src/lib/pcb/autoplace';
import { autoroute } from '../../src/lib/pcb/autoroute';
import { drc } from '../../src/lib/pcb/drc';
import { footprintsOf, offBoard } from '../../src/lib/pcb/footprints';
import { emptyPcb, type Net, type Pcb } from '../../src/lib/pcb/types';
import { layout } from '../../src/lib/schematic/layout';

type Raw = { group: string; name: string; parts: [string, string, Params][]; nets: string[][]; layers?: Pcb['layers']; smd?: boolean; only?: 'pcb' };
const RED = /^(pos|out\d?|red|a\d?|vcc|vdd|5v|3v3)$/i;

/** Ids as on a board (R1, D2), parameters only where they are not the usual ones. */
function named(raw: Raw) {
  const count: Record<string, number> = {}, id = new Map<string, string>();
  const parts = raw.parts.map(([old, type, p]): PartInst => {
    const l = designator(type), n = (count[l] = (count[l] ?? 0) + 1);
    id.set(old, `${l}${n}`);
    return { id: `${l}${n}`, type, x: 0, y: 0, rot: 0, p: { ...PART[type].defaults, ...p } };
  });
  return { parts, nets: raw.nets.map((net) => net.map((r) => { const [a, b] = r.split('.'); return `${id.get(a)}.${b}`; })) };
}

function board(raw: Raw, seed: number): { c: Circuit; cost: number } {
  let { parts, nets } = named(raw);
  const typeOf = (ref: string) => parts.find((p) => p.id === ref.split('.')[0])!.type, pinOf = (ref: string) => ref.split('.')[1];
  // The names of labels go to the nets; the labels are not parts of a board.
  const label = new Map<number, string>();
  nets.forEach((n, k) => { const l = n.find((r) => typeOf(r) === 'label'); if (l) label.set(k, String(parts.find((p) => p.id === l.split('.')[0])!.p.name ?? '')); });
  nets = nets.map((n) => n.filter((r) => typeOf(r) !== 'label' && PART[typeOf(r)].pins.some((q) => q.id === pinOf(r))));
  parts = parts.filter((p) => p.type !== 'label');
  const add = (type: string): PartInst => { const l = designator(type); let n = 1; while (parts.some((p) => p.id === `${l}${n}`)) n++; const p = { id: `${l}${n}`, type, x: 0, y: 0, rot: 0, p: { ...PART[type].defaults } }; parts.push(p); return p; };
  const wires: Wire[] = [], cable = (a: string, b: string, color: string) => wires.push({ id: `w${wires.length + 1}`, a: { x: 0, y: 0, on: a }, b: { x: 0, y: 0, on: b, pad: true }, color });
  const lead = (ref: string) => (/^(neg|com|gnd|black|bn|on)/i.test(pinOf(ref)) ? 'black' : RED.test(pinOf(ref)) ? 'red' : ['green', 'blue', 'orange', 'purple', 'gray', 'brown'][wires.length % 6]);
  // Cables of what stands beside the board: through a clamp or a header, those of instruments to test points.
  const points = new Map<number, string>();
  for (const p of [...parts].filter((q) => offBoard(q.type))) {
    const used = nets.flatMap((n, k) => n.filter((r) => r.startsWith(`${p.id}.`)).map((ref) => ({ ref, k }))).filter(({ k }) => nets[k].some((r) => !offBoard(typeOf(r)) || !r.startsWith(`${p.id}.`)));
    const order = PART[p.type].pins.map((q) => `${p.id}.${q.id}`);
    used.sort((a, b) => order.indexOf(a.ref) - order.indexOf(b.ref));
    const probes = ['multimeter', 'scope', 'generator'].includes(p.type) || used.length === 1;
    if (probes) for (const { ref, k } of used) {
      if (!points.has(k)) { const t = add('testpoint'); points.set(k, `${t.id}.p`); nets[k].push(`${t.id}.p`); }
      cable(ref, points.get(k)!, lead(ref));
    } else if (used.length) {
      const j = add(used.length === 2 ? 'screw2' : used.length === 3 ? 'screw3' : used.length <= 4 ? 'header4' : used.length <= 6 ? 'header6' : 'header8');
      if (used.length > 8) throw new Error(`${raw.name}: ${used.length} cables`);
      used.forEach(({ ref, k }, i) => (nets[k].push(`${j.id}.${i + 1}`), cable(ref, `${j.id}.${i + 1}`, lead(ref))));
    }
  }
  const supply = (n: string[]) => n.some((r) => ['battery', 'psu', 'cells'].includes(typeOf(r)));
  const own = nets.map((n) => n.filter((r) => !offBoard(typeOf(r))));
  let no = 0;
  const list: Net[] = own.flatMap((pins, k): Net[] => {
    if (pins.length < 2) return [];
    const full = nets[k], gnd = full.some((r) => /^(neg|gnd\d*|vss|com)$/i.test(pinOf(r)) && !/multimeter|relay|seg7/.test(typeOf(r))), plus = supply(full) && !gnd;
    const name = label.get(k) || (gnd ? 'GND' : plus ? 'VCC' : full.some((r) => /^(5v|vcc|vdd|vbus|3v3|vsys)$/i.test(pinOf(r))) ? 'VCC' : `N${++no}`);
    return [{ id: `n${k + 1}`, name, pins, ...((gnd || name === 'VCC') && { cls: 'power' as const }) }];
  });
  const seen = new Set<string>();
  for (const n of list) { let name = n.name, q = 2; while (seen.has(name)) name = `${n.name}${q++}`; seen.add((n.name = name)); }
  if (raw.smd) for (const p of parts) if (!offBoard(p.type) && !/^(screw|header)|testpoint/.test(p.type)) p.fp = footprintsOf(p.type).find((f) => f.smd)?.id;
  for (const p of parts) if (!p.fp) delete p.fp;
  const c: Circuit = { parts, wires, pcb: { ...emptyPcb(20, 14, raw.layers ?? 2), nets: list } };
  const g = autoplace(c, { seed, steps: 14000 + parts.length * 5000 });
  let s = g.next(); while (!s.done) s = g.next();
  c.parts = s.value.parts; (c.pcb!.w = s.value.w), (c.pcb!.h = s.value.h);
  return { c, cost: s.value.cost };
}

function finish(c: Circuit) {
  const g = autoroute(c, { polish: true });
  let s = g.next(); while (!s.done) s = g.next();
  c.pcb = s.value.pcb;
  // The ground fills what is free: at the back, and on a board with four layers in the first inner one.
  const b = c.pcb!, gnd = b.nets.find((n) => n.name === 'GND');
  if (gnd) b.zones = (b.layers === 4 ? ['1', 'B'] as const : ['B'] as const).map((layer, k) => ({ id: `z${k + 1}`, layer, net: gnd.id, pts: [{ x: 0, y: 0 }, { x: b.w, y: 0 }, { x: b.w, y: b.h }, { x: 0, y: b.h }] }));
  // Short ids.
  b.tracks.forEach((t, k) => (t.id = `t${k + 1}`)); b.vias.forEach((v, k) => (v.id = `v${k + 1}`));
  // Behind the board, side by side, its middle in their middle.
  const off = c.parts.filter((p) => offBoard(p.type)), wide = off.reduce((n, p) => { const a = area(p); return n + a.x1 - a.x0 + 1.5; }, -1.5);
  let x = Math.round(b.w / 2 - wide / 2);
  for (const p of off) { const a = area(p); (p.x = Math.ceil(x - (a.x0 - p.x))), (p.y = Math.floor(-3 - (a.y1 - p.y))); x = area(p).x1 + 1.5; }
  syncEnds(c);
  return s.value.left;
}
/** Only what differs from the usual parameters is kept. */
const lean = (c: Circuit) => ({ ...c, parts: c.parts.map((p) => ({ ...p, p: Object.fromEntries(Object.entries(p.p).filter(([k, v]) => PART[p.type].defaults[k] !== v)) })) });

test.runIf(process.env.MAKE)('make', { timeout: 3_600_000 }, () => {
  const file = 'src/lib/examples-data.json', want = process.env.MAKE!;
  const all = JSON.parse(fs.readFileSync('scripts/examples/circuits.json', 'utf8')) as Raw[];
  const old = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  const report: string[] = [];
  const out = all.map((raw) => {
    const was = old.find((e: { name: string }) => e.name === raw.name);
    if (want !== '1' && !raw.name.includes(want)) return was;
    const t0 = Date.now(), tries = Array.from({ length: raw.parts.length > 60 ? 1 : 8 }, (_, k) => board(raw, k + 1)).sort((a, b) => a.cost - b.cost);
    let best: Circuit | undefined, left = 99, bad = 0;
    for (const { c } of tries.slice(0, 4)) {
      const l = finish(c), errs = l ? 99 : drc(c).filter((v) => v.severity === 'error').length;
      if (l + errs < left + bad) (best = c), (left = l), (bad = errs);
      if (!l && !errs) break;
    }
    const { parts, nets } = named(raw), sch: Circuit = { ...emptySch(), parts };
    const map = new Map(nets.flatMap((n) => n.map((r) => [r, n[0]] as const)));
    for (const p of parts) for (const q of PART[p.type].pins) if (!map.has(`${p.id}.${q.id}`)) map.set(`${p.id}.${q.id}`, `${p.id}.${q.id}`);
    sch.sch = layout(sch, map);
    report.push(`${left ? 'LEFT ' + left : bad ? 'DRC ' + bad + ' ' + drc(best!).filter((v) => v.severity === 'error').map((v) => v.rule + ':' + v.refs).slice(0, 3) : 'ok'} ${raw.name} ${best!.pcb!.w}x${best!.pcb!.h} ${best!.pcb!.tracks.length}t ${best!.pcb!.vias.length}v ${Date.now() - t0}ms`);
    fs.writeFileSync('/tmp/make.txt', report.join('\n'));
    return { group: raw.group, name: raw.name, pcb: lean(best!), ...(raw.only !== 'pcb' && { sch: lean(sch) }) };
  });
  fs.writeFileSync(file, `[\n${out.filter(Boolean).map((e) => JSON.stringify(e)).join(',\n')}\n]\n`);
  const rows = out.filter(Boolean).map((e) => `  { name: ${JSON.stringify(e.name)}, group: ${JSON.stringify(e.group)}${e.sch ? ', sch: true' : ''} },`);
  fs.writeFileSync('src/lib/examples-list.ts', `// The names of the ready circuits (made by scripts/examples/make.test.ts); \`sch\`: there is a schematic of it too.\nexport type Example = { name: string; group: string; sch?: true };\nexport const EXAMPLES: Example[] = [\n${rows.join('\n')}\n];\n`);
});
