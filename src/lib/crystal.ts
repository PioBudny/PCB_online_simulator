// Quartz crystals, simplified: the vibrations are not simulated (a 16 MHz crystal would need hundreds of millions of steps
// a second). What matters is found from the wiring: a crystal at the oscillator pins of a CD4060 moves its counter on by
// the right number of cycles in each step, and one across an inverter gives it a square wave.
import type { Circuit, PartInst } from './circuit';
import { GATES } from './parts/logic';

/** Frequency of each model (Hz). */
export const CRYSTALS: Record<string, number> = { '32.768 kHz': 32768, '4 MHz': 4e6, '4.194304 MHz': 4194304, '8 MHz': 8e6, '16 MHz': 16e6 };
export const hertz = (p: { model?: unknown }) => CRYSTALS[String(p.model)] ?? 32768;

/** Outputs of the CD4060: pin → the clock is divided by 2 to this power. */
export const STAGES: Record<string, number> = { 7: 4, 5: 5, 4: 6, 6: 7, 14: 8, 13: 9, 15: 10, 1: 12, 2: 13, 3: 14 };
/** The fastest square wave that is shown (Hz) on an output of the CD4060, and on a gate. */
export const SHOWN = 10_000, GATE_SHOWN = 100_000;

/** `chip`: what keeps the crystal going; `input`: the pin of it that the clock comes to; a gate's supply pins; `across`: a
 *  resistor joins the gate's input and output, as a real oscillator needs. */
export type Oscillator = { crystal: string; f: number; chip: string; counter: boolean; input: string; vcc: string; gnd: string; across: boolean };

/** The oscillators of a circuit; `net` names the net of a pin ("u.11"). Between the chip's output and the crystal a resistor
 *  may stand. */
export function oscillators(c: Circuit, net: (pin: string) => string | undefined): Oscillator[] {
  const crystals = c.parts.filter((p) => p.type === 'crystal');
  if (!crystals.length) return [];
  const pairs = c.parts.filter((p) => p.type === 'resistor').map((r) => [net(`${r.id}.a`), net(`${r.id}.b`)]);
  const joined = (a?: string, b?: string) => pairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  const amps = c.parts.flatMap((u): { u: PartInst; counter: boolean; inputs: string[]; out: string; vcc: string; gnd: string }[] => {
    if (u.type === 'cd4060') return [{ u, counter: true, inputs: ['11'], out: '10', vcc: '16', gnd: '8' }];
    const g = GATES[u.type];
    if (!g || g.schmitt || g.open || !['not', 'nand', 'nor'].includes(g.kind)) return [];
    return g.gates.map((pins) => ({ u, counter: false, inputs: pins.slice(0, -1), out: pins.at(-1)!, vcc: g.vcc, gnd: g.gnd }));
  });
  return crystals.flatMap((x): Oscillator[] => {
    const [a, b] = [net(`${x.id}.a`), net(`${x.id}.b`)];
    if (a === undefined || b === undefined || a === b) return [];
    for (const { u, counter, inputs, out, vcc, gnd } of amps) for (const input of inputs) for (const [p, q] of [[a, b], [b, a]]) {
      const from = net(`${u.id}.${out}`), to = net(`${u.id}.${input}`);
      if (to === p && from !== p && (from === q || joined(from, q))) return [{ crystal: x.id, f: hertz(x.p), chip: u.id, counter, input, vcc, gnd, across: joined(p, q) || joined(p, from) }];
    }
    return [];
  });
}
