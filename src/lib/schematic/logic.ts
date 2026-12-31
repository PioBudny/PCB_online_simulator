// Schematic symbols of the logic chips (parts/logic.ts): gate chips as their gates in one package (inputs left,
// outputs right, supply pins top and bottom), the other chips as labeled boxes.
import { tag } from '../parts/dip';
import { GATES, type Gates } from '../parts/logic';
import { BOXES } from '../parts/logic-chips';
import type { Box, Sym, SymPin } from './symbols';

type Own = Omit<Sym, 'svg'> & { svg?: Sym['svg'] };
type ChipFn = (box: Box, list: [id: string, x: number, y: number, name: string][], title?: string) => Own & { svg: Sym['svg'] };

/** One gate centered at height c, body from x 1.5; returns its outline and where the output lead starts. */
function gate(kind: Gates['kind'], c: number): [string, number] {
  const [t, b] = [c - 1.1, c + 1.1];
  const and = `M1.5 ${t}H2.9A1.1 1.1 0 0 1 2.9 ${b}H1.5Z`;
  const or = `M1.3 ${t}Q3.1 ${t} 4 ${c}Q3.1 ${b} 1.3 ${b}Q1.9 ${c} 1.3 ${t}Z`;
  const not = `M1.8 ${c - 0.8}L3.6 ${c}L1.8 ${c + 0.8}Z`;
  const bubble = (x: number) => `<circle cx='${x + 0.18}' cy='${c}' r='0.18'/>`;
  switch (kind) {
    case 'and': return [`<path d='${and}'/>`, 4];
    case 'nand': return [`<path d='${and}'/>${bubble(4)}`, 4.36];
    case 'or': return [`<path d='${or}'/>`, 4];
    case 'nor': return [`<path d='${or}'/>${bubble(4)}`, 4.36];
    case 'xor': return [`<path d='${or}'/><path d='M1 ${t}Q1.6 ${c} 1 ${b}'/>`, 4];
    case 'xnor': return [`<path d='${or}'/><path d='M1 ${t}Q1.6 ${c} 1 ${b}'/>${bubble(4)}`, 4.36];
    case 'buffer': return [`<path d='${not}'/>`, 3.6];
    case 'not': return [`<path d='${not}'/>${bubble(3.6)}`, 3.96];
    case 'schmitt': return [`<path d='${not}'/>${bubble(3.6)}<path d='M2.05 ${c + 0.2}H2.45L2.55 ${c - 0.2}H2.8M2.3 ${c + 0.2}L2.4 ${c - 0.2}' style='stroke-width:0.05'/>`, 3.96];
  }
}

/** A gate chip: gate k's inputs at x = 0, its output at x = 6; VCC above, GND below the dashed package outline. */
function gateSym(g: Gates): Own {
  const one = g.gates[0].length === 2;
  // Two pitches between inputs of a 2-input gate, one with more inputs.
  const ins0 = g.gates[0].length - 1;
  const gap = ins0 === 2 ? 2 : 1;
  const tall = (ins0 - 1) * gap;
  const step = one ? 2 : tall + 1 + (tall % 2 ? 1 : 0);
  const pins: Record<string, SymPin> = {};
  let svg = '';
  g.gates.forEach((ids, k) => {
    const c = k * step + tall / 2;
    const ins = ids.slice(0, -1);
    const out = ids.at(-1)!;
    const [body, x1] = gate(g.kind, c);
    const left = one ? 1.8 : g.kind === 'and' || g.kind === 'nand' ? 1.5 : 1.55;
    svg += body;
    ins.forEach((id, j) => {
      const y = k * step + j * gap;
      pins[id] = [0, y, -1, 0];
      svg += `<path d='M0 ${y}H${left}'/>` + tag(0.4, y - 0.12, id, 'middle', 0.4);
    });
    const yo = Math.floor(c); // the output pin on the grid
    pins[out] = [6, yo, 1, 0];
    svg += (tall > 2 ? `<path d='M${left} ${k * step}V${k * step + tall}'/>` : '') + `<path d='M${x1} ${c}${yo === c ? '' : `H5V${yo}`}H6'/>` + tag(5.5, yo - 0.12, out, 'middle', 0.4) +
      (g.schmitt ? `<path d='M1.95 ${c + 0.25}H2.4L2.5 ${c - 0.25}H2.8M2.2 ${c + 0.25}L2.3 ${c - 0.25}' style='stroke-width:0.05'/>` : '') + (g.open ? tag(2.4, c + 0.2, '◇', 'middle', 0.5) : '');
  });
  const bottom = (g.gates.length - 1) * step + tall + 1;
  pins[g.vcc] = [3, -2, 0, -1];
  pins[g.gnd] = [3, bottom + 1, 0, 1];
  // Pins not connected inside: along the bottom, beside GND.
  g.nc?.forEach((id, k) => {
    const x = [1, 2, 4, 5][k];
    pins[id] = [x, bottom + 1, 0, 1];
    svg += `<path d='M${x} ${bottom}V${bottom + 1}'/>` + tag(x + 0.15, bottom + 0.75, id, 'start', 0.4);
  });
  svg +=
    `<rect x='0.8' y='-1' width='4.4' height='${bottom + 1}' rx='0.2' stroke-dasharray='0.3 0.2' style='stroke-width:0.04'/>` +
    `<path d='M3 -2V-1M3 ${bottom}V${bottom + 1}'/>` +
    tag(3.15, -1.35, g.vcc, 'start', 0.4) + tag(3.15, bottom + 0.75, g.gnd, 'start', 0.4);
  return { pins, body: [0.8, -1, 5.2, bottom], svg: () => svg };
}

/** Symbols of the logic chips by part type; `chip` draws a labeled box (see symbols.ts). */
export function logicSymbols(chip: ChipFn): Record<string, Own> {
  const out: Record<string, Own> = Object.fromEntries(Object.entries(GATES).map(([type, g]) => [type, gateSym(g)]));
  const right = (ids: string[], names: string[], y0: number, x = 6) => ids.map((id, k): [string, number, number, string] => [id, x, y0 + k, names[k]]);
  const left = (ids: string[], names: string[], y0: number) => right(ids, names, y0, 0);
  // Chips made of data: inputs on the left, outputs on the right, in the order they are listed.
  for (const [type, b] of Object.entries(BOXES)) {
    const h = Math.max(b.left.length, b.right.length);
    const side = (list: [string, string][], x: number) => list.map(([id, name], k): [string, number, number, string] => [id, x, k, name]);
    out[type] = chip([0.8, -1, 6.2, h], [[b.vcc, 3, -2, 'V+'], [b.gnd, 3, h + 1, 'V−'], ...side(b.left, 0), ...side(b.right, 7)], b.title);
  }
  Object.assign(out, {
    '74hc74': chip([0.8, -1, 5.2, 9], [
      ['14', 3, -2, 'VCC'], ['7', 3, 10, 'GND'],
      ...left(['2', '3', '4', '1'], ['1D', '1CLK', '/1PRE', '/1CLR'], 0), ...right(['5', '6'], ['1Q', '/1Q'], 0),
      ...left(['12', '11', '10', '13'], ['2D', '2CLK', '/2PRE', '/2CLR'], 5), ...right(['9', '8'], ['2Q', '/2Q'], 5),
    ], '74'),
    cd4013: chip([0.8, -1, 5.2, 9], [
      ['14', 3, -2, 'VDD'], ['7', 3, 10, 'VSS'],
      ...left(['5', '3', '6', '4'], ['D1', 'CLK1', 'S1', 'R1'], 0), ...right(['1', '2'], ['Q1', '/Q1'], 0),
      ...left(['9', '11', '8', '10'], ['D2', 'CLK2', 'S2', 'R2'], 5), ...right(['13', '12'], ['Q2', '/Q2'], 5),
    ], '4013'),
    '74hc595': chip([0.8, -1, 5.2, 8], [
      ['16', 3, -2, 'VCC'], ['8', 3, 9, 'GND'],
      ...left(['14', '11', '12', '10', '13'], ['SER', 'SRCLK', 'RCLK', '/CLR', '/OE'], 0),
      ...right(['15', '1', '2', '3', '4', '5', '6', '7', '9'], ['QA', 'QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH', "QH'"], -1),
    ], '595'),
    '74ls161': chip([0.8, -1, 5.2, 8], [
      ['16', 3, -2, 'VCC'], ['8', 3, 9, 'GND'],
      ...left(['2', '1', '9', '7', '10', '3', '4', '5', '6'], ['CLK', '/CLR', '/LD', 'ENP', 'ENT', 'A', 'B', 'C', 'D'], -1),
      ...right(['14', '13', '12', '11', '15'], ['QA', 'QB', 'QC', 'QD', 'RCO'], 0),
    ], '161'),
    '74ls47': chip([0.8, -1, 5.2, 7], [
      ['16', 3, -2, 'VCC'], ['8', 3, 8, 'GND'],
      ...left(['7', '1', '2', '6', '3', '4', '5'], ['A', 'B', 'C', 'D', '/LT', '/BI', '/RBI'], 0),
      ...right(['13', '12', '11', '10', '9', '15', '14'], ['a', 'b', 'c', 'd', 'e', 'f', 'g'], 0),
    ], '47'),
    cd4511: chip([0.8, -1, 5.2, 7], [
      ['16', 3, -2, 'VDD'], ['8', 3, 8, 'VSS'],
      ...left(['7', '1', '2', '6', '3', '4', '5'], ['A', 'B', 'C', 'D', '/LT', '/BL', 'LE'], 0),
      ...right(['13', '12', '11', '10', '9', '15', '14'], ['a', 'b', 'c', 'd', 'e', 'f', 'g'], 0),
    ], '4511'),
    cd4026: chip([0.8, -1, 5.2, 9], [
      ['16', 3, -2, 'VDD'], ['8', 3, 10, 'VSS'],
      ...(['1', '2', '15', '3', '4'] as const).map((id, k): [string, number, number, string] => [id, 0, 2 * k, ['CLK', 'INH', 'RST', 'DEI', 'DEO'][k]]),
      ...right(['7', '6', '11', '10', '12', '13', '9', '14', '5'], ['g', 'f', 'e', 'a', 'b', 'c', 'd', 'c*', 'CO'], 0),
    ], '4026'),
    cd4060: chip([0.8, -1, 5.2, 9], [
      ['16', 3, -2, 'VDD'], ['8', 3, 10, 'VSS'],
      ...left(['11', '10', '9', '12'], ['CLK', 'RTC', 'CTC', 'RST'], 0),
      ...right(['7', '5', '4', '6', '14', '13', '15', '1', '2', '3'], ['Q4', 'Q5', 'Q6', 'Q7', 'Q8', 'Q9', 'Q10', 'Q12', 'Q13', 'Q14'], -1),
    ], '4060'),
  });
  return out;
}
