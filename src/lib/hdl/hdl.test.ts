// The compiler for VHDL and SystemVerilog: the same results as GHDL and Icarus Verilog.
import { describe, expect, it } from 'vitest';
import golden from './cases.golden.json';
import { CASES } from './cases';
import { Design } from './codegen';
import { readVerilog } from './verilog';
import { readVhdl } from './vhdl';
import { stimulus } from './stimulus';

const G = golden as unknown as Record<string, { ins: [string, number][]; outs: string[]; lines: string[] }>;

describe('designs give what GHDL and Icarus Verilog give', () => {
  it.each(CASES.map((c) => [c.name, c] as const))('%s', (name, c) => {
    const net = (c.lang === 'sv' ? readVerilog : readVhdl)(c.src), d = new Design(net, 'clk');
    const { ins, outs, lines } = G[name];
    const port = (n: string) => net.ports.find((p) => p.name === n)!;
    stimulus(ins.map(([n, w]) => ({ name: n, w })), c.clocks ?? 60).forEach((step, k) => {
      ins.forEach(([n, w], j) => { for (let b = 0; b < w; b++) d.input(port(n).s, b, Number((step[j] >> BigInt(b)) & 1n) as 0 | 1); });
      d.run(1);
      const want = lines[k].split(' ');
      outs.forEach((n, j) => {
        const got = d.value(port(n).s).toString(2).padStart(port(n).w, '0');
        // (Bits the simulators do not know yet, before the first clock has set them, are 0 on the chip.)
        expect([...got].map((b, i) => (/[01]/.test(want[j][i]) ? b : '.')).join(''), `${n} at clock ${k}`).toBe(want[j].replace(/[^01]/g, '.'));
      });
      d.run(1);
    });
  });
});
