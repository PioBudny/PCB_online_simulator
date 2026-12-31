// Designs that hdl.test.ts runs and compares, clock by clock, with what Icarus Verilog and GHDL make of them
// (cases.golden.json, written by scripts/hdl-golden.mjs). Each has a clock `clk`; the other inputs get pseudorandom values,
// `rst` is 1 for the first two clocks (`rst_n`: 0).
export type Case = { name: string; lang: 'sv' | 'vhdl'; src: string; clocks?: number };

const sv = (name: string, src: string, clocks?: number): Case => ({ name, lang: 'sv', src, clocks });
const vhdl = (name: string, src: string, clocks?: number): Case => ({ name, lang: 'vhdl', src: 'library ieee;\nuse ieee.std_logic_1164.all;\nuse ieee.numeric_std.all;\n' + src, clocks });

export const CASES: Case[] = [
  sv('operators', `module top(input logic clk, input logic [7:0] a, b, input logic signed [7:0] c, d, input logic [2:0] n,
  output logic [15:0] mul, output logic [7:0] sum, dif, quo, rem, output logic [8:0] carry, output logic signed [15:0] smul,
  output logic signed [7:0] squo, srem, asr, output logic [7:0] sl, sr, output logic [11:0] flags, output logic [9:0] mix, output logic [31:0] wide);
  assign mul = a * b; assign sum = a + b; assign dif = a - b;
  assign quo = b == 0 ? 0 : a / b; assign rem = b == 0 ? 0 : a % b;
  assign carry = a + b; assign smul = c * d;
  assign squo = d == 0 ? 0 : c / d; assign srem = d == 0 ? 0 : c % d;
  assign asr = c >>> n; assign sl = a << n; assign sr = a >> n;
  assign flags = {a < b, a <= b, a > b, a >= b, a == b, a != b, c < d, c >= d, &a, |a, ^a, ~^b};
  assign mix = {2'b10, a} ^ {10{c[7]}};
  assign wide = {{16{c[7]}}, c, d} + (a - b);
endmodule`),
  sv('signs and sizes', `module top(input logic clk, input logic [3:0] a, input logic signed [3:0] s, input logic [7:0] b,
  output logic signed [7:0] x1, x2, x3, output logic [7:0] x4, x5, output logic x6, x7, output logic [7:0] x8, output logic [3:0] x9, output logic [15:0] x10);
  assign x1 = s; assign x2 = s + $signed(b); assign x3 = s + b; assign x4 = -a; assign x5 = ~a;
  assign x6 = s < -2; assign x7 = s < a; assign x8 = (a + a) >> 1; assign x9 = 4'(b >> 2) + 4'd1;
  assign x10 = 16'(s) + 16'(signed'(b)) + '1;
endmodule`),
  sv('wide', `module top(input logic clk, input logic [39:0] a, b, input logic [5:0] n, output logic [39:0] sum, x, sh, output logic [79:0] mul, output logic [4:0] f, output logic [7:0] mid, output logic signed [63:0] se);
  assign sum = a + b; assign x = (a & ~b) | (b ^ {a[7:0], a[39:8]}); assign sh = a >> n; assign mul = a * b;
  assign f = {a < b, a == b, ^a, &a, $signed(a) < $signed(b)}; assign mid = a[n +: 8]; assign se = $signed(a) >>> 3;
endmodule`),
  sv('counter with reset', `module top #(parameter int W = 5, localparam logic [W-1:0] MAX = 20) (input logic clk, rst, en, output logic [W-1:0] q, output logic tick);
  always_ff @(posedge clk or posedge rst)
    if (rst) q <= '0;
    else if (en) q <= (q == MAX) ? '0 : q + 1'b1;
  assign tick = en && q == MAX;
endmodule`, 200),
  sv('state machine', `module top(input logic clk, rst_n, input logic coin, sel, output logic [2:0] out, output logic open);
  typedef enum logic [1:0] {IDLE, PAID, GIVE = 2'd3} state_t;
  state_t state, next;
  always_ff @(posedge clk or negedge rst_n) if (!rst_n) state <= IDLE; else state <= next;
  always_comb begin
    next = state; open = 0;
    unique case (state)
      IDLE: if (coin) next = PAID;
      PAID: if (sel) next = GIVE;
      GIVE: begin open = 1; next = IDLE; end
      default: next = IDLE;
    endcase
  end
  assign out = {1'b0, state};
endmodule`, 100),
  sv('memory', `module top(input logic clk, we, input logic [3:0] wa, ra, input logic [7:0] d, output logic [7:0] q, output logic [7:0] rom, output logic [15:0] hist);
  logic [7:0] mem [0:15];
  logic [7:0] pipe [3];
  initial for (int i = 0; i < 16; i++) mem[i] = i * 7;
  always_ff @(posedge clk) begin if (we) mem[wa] <= d; q <= mem[ra]; end
  always_ff @(posedge clk) begin pipe[0] <= d; for (int i = 1; i < 3; i++) pipe[i] <= pipe[i-1]; end
  initial for (int i = 0; i < 3; i++) pipe[i] = 0;
  localparam logic [31:0] T = {8'h44, 8'h33, 8'h22, 8'h11};
  assign rom = T[ra[1:0]*8 +: 8];
  assign hist = {pipe[2], pipe[0]};
endmodule`, 200),
  sv('structure', `package p; typedef struct packed { logic [3:0] hi; logic [3:0] lo; } byte_t; function automatic logic [3:0] swap4(input logic [3:0] x); return {x[0], x[1], x[2], x[3]}; endfunction endpackage
module add #(parameter W = 4)(input [W-1:0] a, b, input ci, output [W-1:0] s, output co);
  wire [W:0] c; assign c[0] = ci; assign co = c[W];
  genvar i;
  generate for (i = 0; i < W; i = i + 1) begin : g
    assign s[i] = a[i] ^ b[i] ^ c[i];
    assign c[i+1] = (a[i] & b[i]) | (c[i] & (a[i] ^ b[i]));
  end endgenerate
endmodule
module top import p::*; (input logic clk, input logic [7:0] a, b, output logic [7:0] s, output logic co, output byte_t r, output logic [3:0] n);
  add #(.W(8)) u(.a, .b(b), .ci(1'b0), .s(s), .co);
  byte_t t; assign t = a; assign r.hi = swap4(t.lo); assign r.lo = t.hi;
  function automatic [3:0] ones(input [7:0] v); ones = 0; for (int k = 0; k < 8; k++) if (v[k]) ones = ones + 1; endfunction
  assign n = ones(b);
endmodule`),
  sv('blocking order', `module top(input logic clk, input logic [3:0] d, output logic [3:0] a, b, c, output logic [7:0] acc);
  logic [3:0] t; logic div = 0; logic [2:0] cnt = 0;
  initial begin a = 0; b = 0; c = 0; acc = 0; end
  always @(posedge clk) begin t = d ^ 4'h5; a <= t; t = t + 1; b <= t; c <= a; end
  always @(posedge clk) div <= ~div;
  always @(posedge div) cnt <= cnt + 1;
  always @(negedge clk) acc <= acc + d;
  logic [2:0] seen; assign seen = cnt;
endmodule`, 60),
  sv('casez and ranges', `module top(input logic clk, input logic [7:0] r, output logic [3:0] p, output logic [1:0] k, output logic i);
  always_comb begin
    casez (r) 8'b1???????: p = 8; 8'b01??????: p = 7; 8'b001?????: p = 6; 8'b0001????: p = 5; default: p = 0; endcase
    if (r < 10) k = 0; else if (r < 100) k = 1; else k = 2;
  end
  assign i = (r >= 10 && r <= 20) || r == 8'd77 || r >= 200;
endmodule`, 200),
  sv('packed arrays', `module top(input logic clk, input logic [1:0] i, input logic [31:0] d, output logic [7:0] b, output logic [31:0] w, output logic [3:0] n);
  logic [3:0][7:0] v; assign v = d; assign b = v[i];
  always_comb begin w = d; w[i*8 +: 8] = 8'hA5; w[31 -: 4] = d[3:0]; end
  assign n = d[{i, 2'b11} -: 4];
endmodule`),
  sv('tasks', "`define HALF 4\n" + `module top(input logic clk, input logic [7:0] a, output logic [7:0] x, y);
  task automatic split(input logic [7:0] v, output logic [3:0] h, output logic [3:0] l); h = v >> \`HALF; l = v[3:0]; endtask
  logic [3:0] h, l;
  always_comb begin split(a, h, l); x = {l, h}; y = 0; for (int i = 0; i < 8; i++) if (i != 5) y[i] = a[7 - i]; end
endmodule`),
  vhdl('vhdl operators', `entity top is port(clk: in std_logic; a, b: in unsigned(7 downto 0); c, d: in signed(7 downto 0); n: in unsigned(2 downto 0);
  sum, dif, quo, re, sl, sr: out unsigned(7 downto 0); mul: out unsigned(15 downto 0); smul: out signed(15 downto 0); squo, srem, smod, asr, ab: out signed(7 downto 0); f: out std_logic_vector(7 downto 0); ro: out unsigned(7 downto 0); re2: out signed(11 downto 0)); end;
architecture rtl of top is
  function b2s(x: boolean) return std_logic is begin if x then return '1'; else return '0'; end if; end;
begin
  sum <= a + b; dif <= a - b; mul <= a * b; smul <= c * d;
  quo <= a / b when b /= 0 else (others => '0'); re <= a mod b when b /= 0 else (others => '0');
  squo <= c / d when d /= 0 else (others => '0'); srem <= c rem d when d /= 0 else (others => '0'); smod <= c mod d when d /= 0 else (others => '0');
  sl <= shift_left(a, to_integer(n)); sr <= shift_right(a, to_integer(n)); asr <= shift_right(c, to_integer(n)); ab <= abs(c);
  ro <= rotate_left(a, 3); re2 <= resize(c, 12) - 5;
  f <= b2s(a < b) & b2s(a >= 100) & b2s(c < d) & b2s(c > -3) & b2s(a = b) & (a(0) xor b(0)) & (not a(1)) & b2s(c <= 7);
end;`),
  vhdl('vhdl counter', `entity top is generic(MAX: natural := 9); port(clk, rst, en: in std_logic; q: out std_logic_vector(3 downto 0); carry: out std_logic); end entity;
architecture rtl of top is signal cnt: integer range 0 to MAX := 0;
begin
  process(clk, rst) begin
    if rst = '1' then cnt <= 0;
    elsif rising_edge(clk) then if en = '1' then if cnt = MAX then cnt <= 0; else cnt <= cnt + 1; end if; end if; end if;
  end process;
  q <= std_logic_vector(to_unsigned(cnt, q'length)); carry <= '1' when cnt = MAX and en = '1' else '0';
end architecture;`, 100),
  vhdl('vhdl state machine', `entity top is port(clk, rst: in std_logic; go: in std_logic; o: out std_logic_vector(2 downto 0); led: out std_logic); end;
architecture rtl of top is
  type state_t is (IDLE, RUN, STOP); signal st, nx: state_t; signal t: unsigned(1 downto 0);
begin
  process(clk) begin if clk'event and clk = '1' then if rst = '1' then st <= IDLE; t <= "00"; else st <= nx; if st = RUN then t <= t + 1; else t <= (others => '0'); end if; end if; end if; end process;
  process(all) begin nx <= st; led <= '0';
    case st is when IDLE => if go = '1' then nx <= RUN; end if; when RUN => led <= '1'; if t = 3 then nx <= STOP; end if; when STOP => nx <= IDLE; end case;
  end process;
  with st select o <= "001" when IDLE, "010" when RUN, "100" when others;
end;`, 100),
  vhdl('vhdl memory', `entity top is port(clk, we: in std_logic; wa, ra: in unsigned(3 downto 0); d: in std_logic_vector(7 downto 0); q, rom: out std_logic_vector(7 downto 0); h: out std_logic_vector(15 downto 0)); end;
architecture rtl of top is
  type ram_t is array (0 to 15) of std_logic_vector(7 downto 0);
  function init return ram_t is variable r: ram_t; begin for i in ram_t'range loop r(i) := std_logic_vector(to_unsigned(i * 11, 8)); end loop; return r; end;
  signal ram: ram_t := init; constant T: ram_t := (0 => x"3F", 1 => x"06", 2 => x"5B", 3 to 5 => x"4F", others => x"00");
  type pipe_t is array (natural range <>) of std_logic_vector(7 downto 0); signal pipe: pipe_t(0 to 2) := (others => (others => '0'));
begin
  process(clk) begin if rising_edge(clk) then if we = '1' then ram(to_integer(wa)) <= d; end if; q <= ram(to_integer(ra)); pipe <= d & pipe(0 to 1); end if; end process;
  rom <= T(to_integer(ra)); h <= pipe(2) & pipe(0);
end;`, 200),
  vhdl('vhdl structure', `entity fa is port(a, b, ci: in std_logic; s, co: out std_logic); end; architecture r of fa is begin s <= a xor b xor ci; co <= (a and b) or (ci and (a xor b)); end;
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity adder is generic(W: positive := 4); port(a, b: in std_logic_vector(W-1 downto 0); s: out std_logic_vector(W-1 downto 0); co: out std_logic); end;
architecture r of adder is signal c: std_logic_vector(W downto 0); component fa is port(a, b, ci: in std_logic; s, co: out std_logic); end component;
begin c(0) <= '0'; co <= c(W); g: for i in 0 to W-1 generate u: fa port map(a(i), b(i), c(i), s(i), c(i+1)); end generate; end;
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity top is port(clk: in std_logic; a, b: in std_logic_vector(7 downto 0); s: out std_logic_vector(7 downto 0); co: out std_logic; n: out unsigned(3 downto 0); r: out std_logic_vector(7 downto 0)); end;
architecture r of top is
  type rec is record hi, lo: std_logic_vector(3 downto 0); v: std_logic; end record; signal x: rec;
  function ones(v: std_logic_vector) return unsigned is variable c: unsigned(3 downto 0) := (others => '0'); begin for i in v'range loop if v(i) = '1' then c := c + 1; end if; end loop; return c; end;
begin
  u: entity work.adder generic map(W => 8) port map(a => a, b => b, s => s, co => co);
  n <= ones(b); x.hi <= a(3 downto 0); x.lo <= a(7 downto 4); x.v <= a(0); r <= x.hi & x.lo(2 downto 0) & x.v;
end;`),
  vhdl('vhdl variables', `entity top is port(clk: in std_logic; d: in unsigned(3 downto 0); a, b: out unsigned(3 downto 0); acc: out unsigned(7 downto 0); idx: out integer range 0 to 15); end;
architecture r of top is begin
  process(clk) variable t: unsigned(3 downto 0) := "0000"; variable s: unsigned(7 downto 0) := (others => '0'); begin
    if rising_edge(clk) then b <= t; t := d xor "0101"; a <= t; t := t + 1; s := s + d; acc <= s; end if; end process;
  process(d) variable k: integer range 0 to 15; begin k := 0; for i in 3 downto 0 loop if d(i) = '1' then k := i * 2 + 1; exit; end if; end loop; idx <= k; end process;
end;`, 60),
  vhdl('vhdl slices', `entity top is port(clk: in std_logic; i: in unsigned(1 downto 0); d: in std_logic_vector(31 downto 0); b: out std_logic_vector(7 downto 0); w: out std_logic_vector(31 downto 0); c: out std_logic_vector(0 to 3)); end;
architecture r of top is begin
  process(all) variable k: integer; begin k := to_integer(i); b <= d(k * 8 + 7 downto k * 8); w <= d; w(k * 8 + 7 downto k * 8) <= x"A5"; end process;
  c <= d(3 downto 0) when d(4) = '1' else "10" & d(6 downto 5);
end;`),
  vhdl('vhdl package', `package util is
  constant BASE: natural := 5; type word_t is array (natural range <>) of unsigned(7 downto 0);
  function log2(n: positive) return natural; procedure bump(signal x: inout unsigned; by: in natural);
end package;
package body util is
  function log2(n: positive) return natural is variable r: natural := 0; variable k: natural := n - 1; begin while k > 0 loop r := r + 1; k := k / 2; end loop; return r; end function;
  procedure bump(signal x: inout unsigned; by: in natural) is begin if x > 200 then x <= (x'range => '0'); return; end if; x <= x + by; end procedure;
end package body;
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all; use work.util.all;
entity top is port(clk, rst: in std_logic; d: in unsigned(7 downto 0); q: out unsigned(7 downto 0); a: out unsigned(4 downto 0); s: out unsigned(9 downto 0); inv: out unsigned(7 downto 0)); end;
architecture r of top is
  constant AW: natural := log2(24); signal c: unsigned(7 downto 0) := (others => '0'); signal ptr: unsigned(AW - 1 downto 0) := (others => '0');
  signal w: word_t(0 to 3) := (others => x"00");
begin
  process begin wait until rising_edge(clk); if rst = '1' then c <= to_unsigned(BASE, 8); else bump(c, 7); end if; ptr <= ptr + 1; end process;
  process(clk) begin if falling_edge(clk) then w(to_integer(ptr(1 downto 0))) <= d; end if; end process;
  process(all) variable t: unsigned(9 downto 0); begin t := (others => '0'); for i in w'range loop t := t + resize(w(i), t'length); end loop; s <= t; end process;
  q <= c; a <= resize(ptr, 5); gi: if AW > 3 generate inv <= not d; else generate inv <= d; end generate;
end;`, 90),
  vhdl('vhdl arrays', `entity top is port(clk: in std_logic; r, c: in unsigned(1 downto 0); v: in unsigned(3 downto 0); q, k: out unsigned(3 downto 0); ch: out std_logic_vector(7 downto 0); row: out unsigned(15 downto 0); mx: out integer range 0 to 15); end;
architecture a of top is
  type mat_t is array (0 to 3, 0 to 3) of unsigned(3 downto 0); type line_t is array (3 downto 0) of integer range 0 to 15;
  type pt is record x, y: unsigned(3 downto 0); end record; type pts is array (0 to 3) of pt;
  signal m: mat_t := (others => (others => "0000")); signal l: line_t := (1, 2, 3, 4); signal p: pts := (others => (x => "0001", y => "0010"));
  constant MSG: string := "Hi!?"; signal i, j: integer range 0 to 3;
begin
  i <= to_integer(r); j <= to_integer(c);
  process(clk) begin if rising_edge(clk) then m(i, j) <= v; q <= m(j, i); l(i) <= to_integer(v); p(i).x <= v; k <= p(j).x + p(i).y; end if; end process;
  ch <= std_logic_vector(to_unsigned(character'pos(MSG(i + 1)), 8));
  row <= m(i, 0) & m(i, 1) & m(i, 2) & m(i, 3); mx <= l(j);
end;`, 200),
  vhdl('vhdl division and long loops', `entity top is port(clk, rst: in std_logic; n: in unsigned(6 downto 0); tick, gate: out std_logic; tot: out unsigned(11 downto 0); g: out std_logic_vector(6 downto 0); sg: out signed(8 downto 0)); end;
architecture a of top is
  signal div: natural range 0 to 6 := 0; signal clk2: std_logic := '0'; signal cnt: unsigned(3 downto 0) := "0000";
  type tab is array (0 to 127) of unsigned(11 downto 0);
  function make return tab is variable t: tab; variable s: natural := 0; begin for i in 0 to 127 loop s := (s + i * i) mod 4096; t(i) := to_unsigned(s, 12); end loop; return t; end;
  constant T: tab := make; alias low: unsigned(3 downto 0) is n(3 downto 0);
begin
  process(clk, rst) begin if rst = '1' then div <= 0; clk2 <= '0'; elsif rising_edge(clk) then if div = 6 then div <= 0; clk2 <= not clk2; else div <= div + 1; end if; end if; end process;
  process(clk2) begin if rising_edge(clk2) then cnt <= cnt + 1; end if; end process;
  tick <= clk2; gate <= '1' when cnt(1) = '1' or (low > 3 and low /= "1111") else '0'; tot <= T(to_integer(n));
  g <= std_logic_vector(n xor ('0' & n(6 downto 1))); sg <= signed(resize(n, 9)) - 64;
end;`, 150),
  { name: 'vhdl std_logic_unsigned', lang: 'vhdl', src: `library ieee; use ieee.std_logic_1164.all; use ieee.std_logic_unsigned.all;
entity top is port(clk, rst: in std_logic; a: in std_logic_vector(3 downto 0); q: out std_logic_vector(7 downto 0); z: out std_logic); end;
architecture r of top is signal c: std_logic_vector(7 downto 0); begin
  process(clk) begin if rising_edge(clk) then if rst = '1' then c <= (others => '0'); else c <= c + a + '1'; end if; end if; end process;
  q <= c; z <= '1' when c > 100 and conv_integer(a) < 7 else '0';
end;`, clocks: 80 },
];
