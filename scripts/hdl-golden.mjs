// Writes src/lib/hdl/cases.golden.json: the outputs that Icarus Verilog and GHDL give for the designs in cases.ts, so that
// our own compiler can be compared with them. Needs both (apt install iverilog ghdl) and Node 22.18 or
// newer, which reads the TypeScript files itself: node scripts/hdl-golden.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CASES } from '../src/lib/hdl/cases.ts';
import { stimulus } from '../src/lib/hdl/stimulus.ts';

/** Ports of the top module or entity, from its source: name, direction, width, type. */
function ports(c) {
  const out = [];
  if (c.lang === 'sv') {
    const all = [...c.src.matchAll(/module\s+top\b/g)].pop().index;
    let text = c.src.slice(all), at = text.indexOf('(', text.indexOf('#') >= 0 && text.indexOf('#') < text.indexOf('(') ? text.indexOf(')') : 0);
    text = text.slice(at + 1, text.indexOf(');', at));
    let dir = '', w = 1;
    for (let p of text.split(',')) {
      const m = /^\s*(input|output)?\s*(logic|byte_t)?\s*(signed)?\s*(\[(.+?):0\])?\s*(\w+)\s*$/s.exec(p);
      if (m[1]) (dir = m[1]), (w = m[2] === 'byte_t' ? 8 : m[5] ? (m[5] === 'W-1' ? 5 : +m[5] + 1) : 1);
      out.push({ name: m[6], dir: dir === 'input' ? 'in' : 'out', w });
    }
  } else {
    const text = /entity top is.*?port\((.*?)\);\s*end/s.exec(c.src)[1];
    for (const p of text.split(';')) {
      const [names, t] = p.split(':'), m = /(in|out)\s+(\w+)(?:\((\d+) (downto|to) (\d+)\))?/.exec(t);
      for (const n of names.split(',')) out.push({ name: n.trim(), dir: m[1], w: m[3] ? Math.abs(m[3] - m[5]) + 1 : m[2] === 'integer' ? 4 : 1, type: m[2], range: m[3] ? `(${m[3]} ${m[4]} ${m[5]})` : '' });
    }
  }
  return out;
}

const golden = {};
for (const c of CASES) try {
  const dir = mkdtempSync(join(tmpdir(), 'hdl-')), ps = ports(c), ins = ps.filter((p) => p.dir === 'in' && p.name !== 'clk'), outs = ps.filter((p) => p.dir === 'out');
  const steps = stimulus(ins, c.clocks ?? 60), hex = (v, w) => v.toString(2).padStart(w, '0');
  const run = (cmd, args) => execFileSync(cmd, args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  let text;
  if (c.lang === 'sv') {
    writeFileSync(join(dir, 'd.sv'), c.src);
    writeFileSync(join(dir, 'tb.sv'), `module tb; reg clk = 0; ${ps.filter((p) => p.name !== 'clk').map((p) => `${p.dir === 'in' ? 'reg' : 'wire'} [${p.w - 1}:0] ${p.name}${p.dir === 'in' ? ' = 0' : ''};`).join(' ')}
top dut(${ps.map((p) => `.${p.name}(${p.name})`).join(',')});
initial begin #1; ${steps.map((s) => `${ins.map((p, k) => `${p.name} = ${p.w}'b${hex(s[k], p.w)};`).join(' ')} #5 clk = 1; #5 $display("${outs.map(() => '%b').join(' ')}", ${outs.map((p) => p.name).join(',')}); clk = 0; #5;`).join('\n')} $finish; end endmodule`);
    run('iverilog', ['-g2012', '-o', 'a', 'd.sv', 'tb.sv']);
    text = run('vvp', ['a']);
  } else {
    writeFileSync(join(dir, 'd.vhd'), c.src);
    const T = (p) => (p.type === 'integer' ? 'integer range 0 to 15' : p.type + p.range);
    const show = (p) => (p.type === 'std_logic' ? `std_logic'image(${p.name})(2)` : p.type === 'integer' ? `to_string(std_logic_vector(to_unsigned(${p.name}, 4)))` : `to_string(std_logic_vector(${p.name}))`);
    writeFileSync(join(dir, 'tb.vhd'), `library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all; use std.textio.all;
entity tb is end; architecture t of tb is ${ps.map((p) => `signal ${p.name}: ${T(p)}${p.dir === 'in' ? (p.type === 'std_logic' ? " := '0'" : " := (others => '0')") : ''};`).join(' ')} begin
dut: entity work.top port map(${ps.map((p) => `${p.name} => ${p.name}`).join(', ')});
process variable l: line; begin wait for 1 ns; ${steps.map((s) => `${ins.map((p, k) => `${p.name} <= ${p.type === 'std_logic' ? `'${s[k]}'` : `"${hex(s[k], p.w)}"`};`).join(' ')} wait for 5 ns; clk <= '1'; wait for 5 ns; ${outs.map((p, k) => `write(l, ${show(p)}); ${k < outs.length - 1 ? `write(l, string'(" "));` : ''}`).join(' ')} writeline(output, l); clk <= '0'; wait for 5 ns;`).join('\n')} wait; end process; end;`);
    const std = ['--std=08', '-fsynopsys', '-frelaxed'];
    for (const f of ['d.vhd', 'tb.vhd']) run('ghdl', ['-a', ...std, f]);
    text = run('ghdl', ['--elab-run', ...std, 'tb', '--ieee-asserts=disable']);
  }
  golden[c.name] = { ins: ins.map((p) => [p.name, p.w]), outs: outs.map((p) => p.name), lines: text.trim().split('\n').filter((l) => /^[01xzXZUuW-]+( [01xzXZUuW-]+)*$/.test(l)) };
  if (golden[c.name].lines.length !== steps.length) throw new Error(text);
} catch (e) {
  console.error(`${c.name}: ${e.stdout ?? ''}${e.stderr ?? e.message}`);
  process.exitCode = 1;
}
writeFileSync(new URL('../src/lib/hdl/cases.golden.json', import.meta.url), JSON.stringify(golden, null, 0).replace(/\},"/g, '},\n"') + '\n');
