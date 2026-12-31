// What the compiler says about faulty programs, and language features that Icarus Verilog 12 does not have (so
// cases.ts, which compares with it, has none of them).
import { describe, expect, it } from 'vitest';
import { compile, guessLang } from '.';
import { TINYFPGA_BX } from './pins';

const all = (src: string) => compile(src, guessLang(src), '', TINYFPGA_BX);
const says = (src: string) => all(src).messages.map((m) => `${m.kind} ${m.line}: ${m.text}`).join('\n');
/** The value of output `q` with inputs set (whole numbers) and `clocks` clocks run. */
function out(src: string, ins: Record<string, number> = {}, clocks = 0) {
  const r = all(src);
  if (!('design' in r)) throw new Error(says(src));
  for (const [n, v] of Object.entries(ins)) { const p = r.ports.find((p) => p.name === n)!; for (let b = 0; b < p.w; b++) r.design.input(p.s, b, ((v >> b) & 1) as 0 | 1); }
  r.design.run(2 * clocks);
  return Number(r.design.value(r.ports.find((p) => p.name === 'q')!.s));
}
const VHDL = (ports: string, decl: string, body: string, use = 'use ieee.numeric_std.all;') =>
  `library ieee;\nuse ieee.std_logic_1164.all;\n${use}\nentity t is port (${ports}); end;\narchitecture a of t is ${decl}\nbegin\n${body}\nend;\n`;

describe('messages', () => {
  it.each([
    ['a name that is not declared', 'module t(output q);\n  assign q = foo;\nendmodule', /error 2: .*foo/],
    ['a missing semicolon', 'module t(input a, output q);\n  assign q = a\nendmodule', /error [23]: /],
    ['two drivers', 'module t(input a, b, output q);\n  assign q = a;\n  assign q = b;\nendmodule', /error \d+: .*q/],
    ['a latch', 'module t(input e, d, output logic q);\n  always_comb\n    if (e) q = d;\nendmodule', /warning \d+: "q" keeps its value.*latch/],
    ['a delay', 'module t(output logic q);\n  always #10 q = ~q;\nendmodule', /error 2: /],
    ['VHDL: a name that is not declared', VHDL('q : out std_logic', '', 'q <= foo;'), /error 7: .*foo/],
    ['VHDL: arithmetic on std_logic_vector', VHDL('a : in std_logic_vector(3 downto 0); q : out std_logic_vector(3 downto 0)', '', 'q <= a + 1;'), /error 7: .*unsigned/],
    ['VHDL: widths that differ', VHDL('a : in std_logic_vector(3 downto 0); q : out std_logic_vector(4 downto 0)', '', 'q <= a;'), /error 7: .*4.*5|error 7: .*5.*4/],
    ['VHDL: a case that leaves values out', VHDL('a : in std_logic_vector(1 downto 0); q : out std_logic', '', 'process (a) begin case a is when "00" => q <= \'1\'; when "01" => q <= \'0\'; end case; end process;'), /error 7: .*others/],
    ['VHDL: two drivers', VHDL('a, b : in std_logic; q : out std_logic', '', 'q <= a;\nq <= b;'), /error \d+: .*q/],
    ['nothing to compile', '// only a comment\n', /error /],
  ])('%s', (_n, src, want) => expect(says(src)).toMatch(want));
  it('a loop of gates is found when the design loads', () => {
    expect(says('module t(input a, output q); wire x; assign x = ~(x & 1\'b1); assign q = x ^ a; endmodule')).toMatch(/does not settle/);
  });
});

describe('SystemVerilog beyond Icarus Verilog', () => {
  it('inside, break, continue, tables in parameters', () => {
    expect([0, 3, 5, 9].map((a) => out('module t(input [3:0] a, output q); assign q = a inside {3, [5:7]}; endmodule', { a }))).toEqual([0, 1, 1, 0]);
    const loop = `module t(input [7:0] a, output logic [3:0] q);
      always_comb begin q = 0; for (int i = 0; i < 8; i++) begin if (!a[i]) continue; if (i > 5) break; q = q + 1; end end endmodule`;
    expect([0b11111111, 0b00100001, 0b11000000].map((a) => out(loop, { a }))).toEqual([6, 2, 0]);
    expect([0, 1, 2, 3].map((a) => out("module t(input [1:0] a, output [7:0] q); localparam logic [7:0] T [4] = '{8'd7, 8'd1, 8'd200, 8'd9}; assign q = T[a]; endmodule", { a }))).toEqual([7, 1, 200, 9]);
  });
  it('a struct, an enum and a packed array together', () => {
    const src = `module t(input clk, output logic [7:0] q);
      typedef enum logic [1:0] {A, B, C} st_t;
      typedef struct packed { st_t s; logic [5:0] n; } reg_t;
      reg_t r = '{s: A, n: 0};
      always_ff @(posedge clk) begin r.n <= r.n + 1; case (r.s) A: r.s <= B; B: r.s <= C; default: r.s <= A; endcase end
      assign q = r;
    endmodule`;
    expect([0, 1, 2, 3, 4].map((n) => out(src, {}, n))).toEqual([0, 0x41, 0x82, 0x03, 0x44]);
  });
});
