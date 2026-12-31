// Runs a list of engine elements on its own, without a board: for tests that compare imported SPICE models with
// reference results (ngspice), and for checks of a model before it is used. Element pins are node names; node '0'
// is the reference all voltages are given against.
import { SimEngine } from 'brownout';
import type { SimElement } from '../parts/types';
import { KIND_PINS } from '../simulate';
import { VARIADIC } from './devices';

export type Run = { v: (node: string) => number; i: (k: number) => number; t: number };

/** Builds the engine circuit: element k gets id `e#k`; params that name another element (`ctrl`, `c0`…) by its
 *  index point at it. */
function build(elements: SimElement[]) {
  const comps = elements.map((el, k) => {
    const names = VARIADIC.has(el.kind) ? KIND_PINS[el.kind].slice(0, el.pins.length) : KIND_PINS[el.kind];
    if (!names) throw new Error(`unknown element kind ${el.kind}`);
    const params = Object.fromEntries(Object.entries(el.params).map(([key, v]) => [key, /^(ctrl|c\d+)$/.test(key) && typeof v === 'number' ? `e#${v}` : v]));
    return { id: `e#${k}`, kind: el.kind, pins: names.map((id) => ({ id })), params, ...(el.uid && { catalogUid: el.uid }) };
  });
  const at = new Map<string, [string, string][]>();
  elements.forEach((el, k) =>
    el.pins.forEach((node, j) => {
      if (!node) return;
      if (!at.has(node)) at.set(node, []);
      at.get(node)!.push([`e#${k}`, comps[k].pins[j].id]);
    }),
  );
  // Node 0 is tied to the reference with a 0 V source so it is the ground the engine solves against.
  comps.push({ id: 'gnd', kind: 'voltage_source', pins: [{ id: 'pos' }, { id: 'neg' }], params: { voltage: 0 } });
  if (!at.has('0')) at.set('0', []);
  at.get('0')!.push(['gnd', 'pos']);
  const wires = [...at.values()].flatMap((list) => list.slice(1).map(([c, p], i) => ({ from_component: list[i][0], from_pin: list[i][1], to_component: c, to_pin: p })));
  return { comps, at, wires };
}

/** Steps the circuit for `time` seconds (steps of `h`) and returns the voltages and element currents at the end. */
export function run(elements: SimElement[], time = 1e-3, h = 1e-6): Run {
  const { comps, at, wires } = build(elements);
  const engine = new SimEngine();
  engine.load({ components: comps, wires } as Parameters<SimEngine['load']>[0]);
  let t = 0;
  while (t < time - h / 2) (engine.step(h), (t += h));
  if (time === 0) engine.step(1e-9);
  return result(engine, at, t);
}

/** Records node voltages over a run: `nodes` sampled after every step (`ok`: the step's solve converged). */
export function trace(elements: SimElement[], nodes: string[], time: number, h: number) {
  const { comps, at, wires } = build(elements);
  const engine = new SimEngine();
  engine.load({ components: comps, wires } as Parameters<SimEngine['load']>[0]);
  const out: { t: number; v: number[]; ok: boolean }[] = [];
  let t = 0;
  while (t < time - h / 2) {
    engine.step(h);
    t += h;
    const r = result(engine, at, t);
    out.push({ t, v: nodes.map(r.v), ok: engine.lastConverged });
  }
  return out;
}

function result(engine: SimEngine, at: Map<string, [string, string][]>, t: number): Run {
  const V = (node: string) => {
    const first = at.get(node)?.[0];
    if (!first) throw new Error(`no node ${node}`);
    return engine.netV[engine.getNetIdForPin(first[0], first[1])!] ?? 0;
  };
  const I = engine.getElementI() as Record<string, number>;
  const ref = V('0');
  return { v: (n) => V(n) - ref, i: (k) => I[`e#${k}`] ?? 0, t };
}
