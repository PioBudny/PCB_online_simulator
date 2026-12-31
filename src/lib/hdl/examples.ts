// Ready-made designs of the FPGA board's Program window, each in VHDL and in SystemVerilog, with the pins its
// circuit in the Circuits menu is wired for (examples-fpga.ts).
export type HdlExample = { id: string; name: string; vhdl: string; sv: string; pcf: string };

/** Lines of a constraint file: `led=B3 btn=B8+` (+: with the pull-up). */
const pins = (list: string) => list.split(' ').map((x) => { const [n, at] = x.split('='); return `set_io ${at.endsWith('+') ? '-pullup yes ' : ''}${n} ${at.replace('+', '')}\n`; }).join('');
const LIBS = 'library ieee;\nuse ieee.std_logic_1164.all;\nuse ieee.numeric_std.all;\n';

export const HDL_EXAMPLES: HdlExample[] = [
  {
    id: 'blink', name: 'Blink (on-board LED and an LED on pin 13)', pcf: pins('clk=B2 led=B3 pin_13=H2'),
    vhdl: `-- Blink: the board's LED and the LED on pin 13 take turns.
-- The board's clock ticks 16 million times a second; a counter divides it down.
${LIBS}
entity blink is
  port (
    clk    : in  std_logic;   -- 16 MHz oscillator
    led    : out std_logic;   -- LED on the board
    pin_13 : out std_logic
  );
end entity;

architecture rtl of blink is
  constant HALF_SECOND : natural := 8_000_000;
  signal count : natural range 0 to HALF_SECOND - 1 := 0;
  signal lit   : std_logic := '0';
begin
  process (clk)
  begin
    if rising_edge(clk) then
      if count = HALF_SECOND - 1 then
        count <= 0;
        lit   <= not lit;
      else
        count <= count + 1;
      end if;
    end if;
  end process;

  led    <= lit;
  pin_13 <= not lit;
end architecture;
`,
    sv: `// Blink: the board's LED and the LED on pin 13 take turns.
// The board's clock ticks 16 million times a second; a counter divides it down.
module blink (
  input  logic clk,      // 16 MHz oscillator
  output logic led,      // LED on the board
  output logic pin_13
);
  localparam int HALF_SECOND = 8_000_000;
  logic [$clog2(HALF_SECOND)-1:0] count = 0;
  logic lit = 0;

  always_ff @(posedge clk) begin
    if (count == HALF_SECOND - 1) begin
      count <= 0;
      lit   <= ~lit;
    end else begin
      count <= count + 1;
    end
  end

  assign led    = lit;
  assign pin_13 = ~lit;
endmodule
`,
  },
  {
    id: 'counter', name: 'Binary counter on four LEDs (pins 12–15)', pcf: pins('clk=B2 leds[3]=H9 leds[2]=D9 leds[1]=H2 leds[0]=J1'),
    vhdl: `-- A 4-bit binary counter: the LEDs show 0 to 15, four numbers a second.
${LIBS}
entity counter is
  port (
    clk  : in  std_logic;
    leds : out std_logic_vector(3 downto 0)
  );
end entity;

architecture rtl of counter is
  -- 26 bits: the top four change every 2**22 clocks, about a quarter of a second.
  signal count : unsigned(25 downto 0) := (others => '0');
begin
  process (clk)
  begin
    if rising_edge(clk) then
      count <= count + 1;
    end if;
  end process;

  leds <= std_logic_vector(count(25 downto 22));
end architecture;
`,
    sv: `// A 4-bit binary counter: the LEDs show 0 to 15, four numbers a second.
module counter (
  input  logic       clk,
  output logic [3:0] leds
);
  // 26 bits: the top four change every 2**22 clocks, about a quarter of a second.
  logic [25:0] count = 0;

  always_ff @(posedge clk) count <= count + 1;

  assign leds = count[25:22];
endmodule
`,
  },
  {
    id: 'button', name: 'Button switches an LED on and off (pins 15 and 14)', pcf: pins('clk=B2 btn_n=D9+ lamp=H9'),
    vhdl: `-- Each press of the button switches the LED over.
-- The button joins its pin to GND, and the chip's pull-up holds the pin high until then.
-- The contacts bounce for a few milliseconds, so a new level counts only after 5 ms.
${LIBS}
entity toggle is
  port (
    clk   : in  std_logic;
    btn_n : in  std_logic;   -- low while pressed
    lamp  : out std_logic
  );
end entity;

architecture rtl of toggle is
  constant STABLE : natural := 80_000;          -- 5 ms at 16 MHz
  signal sync    : std_logic_vector(1 downto 0) := "11";
  signal timer   : natural range 0 to STABLE := 0;
  signal pressed : std_logic := '0';
  signal lit     : std_logic := '0';
begin
  process (clk)
  begin
    if rising_edge(clk) then
      sync <= sync(0) & btn_n;                  -- into the clock's domain
      if (not sync(1)) = pressed then
        timer <= 0;
      elsif timer = STABLE then
        pressed <= not sync(1);
        if sync(1) = '0' then
          lit <= not lit;
        end if;
      else
        timer <= timer + 1;
      end if;
    end if;
  end process;

  lamp <= lit;
end architecture;
`,
    sv: `// Each press of the button switches the LED over.
// The button joins its pin to GND, and the chip's pull-up holds the pin high until then.
// The contacts bounce for a few milliseconds, so a new level counts only after 5 ms.
module toggle (
  input  logic clk,
  input  logic btn_n,    // low while pressed
  output logic lamp
);
  localparam int STABLE = 80_000;               // 5 ms at 16 MHz
  logic [1:0]  sync    = 2'b11;
  logic [16:0] timer   = 0;
  logic        pressed = 0;
  logic        lit     = 0;

  always_ff @(posedge clk) begin
    sync <= {sync[0], btn_n};                   // into the clock's domain
    if (~sync[1] == pressed)
      timer <= 0;
    else if (timer == STABLE) begin
      pressed <= ~sync[1];
      if (!sync[1]) lit <= ~lit;
    end else
      timer <= timer + 1;
  end

  assign lamp = lit;
endmodule
`,
  },
  {
    id: 'pwm', name: 'Fade an LED in and out (PWM on pin 13)', pcf: pins('clk=B2 pwm=H2'),
    vhdl: `-- A breathing LED: the pin is switched 62 500 times a second, and the part of
-- each period it is high (the duty) goes up and down.
${LIBS}
entity breathe is
  port (
    clk : in  std_logic;
    pwm : out std_logic
  );
end entity;

architecture rtl of breathe is
  signal phase : unsigned(7 downto 0)  := (others => '0');   -- place in the PWM period
  signal ramp  : unsigned(24 downto 0) := (others => '0');   -- a triangle, about 2 s long
  signal duty  : unsigned(7 downto 0);
begin
  process (clk)
  begin
    if rising_edge(clk) then
      phase <= phase + 1;
      ramp  <= ramp + 1;
    end if;
  end process;

  duty <= ramp(23 downto 16) when ramp(24) = '0' else not ramp(23 downto 16);
  pwm  <= '1' when phase < duty else '0';
end architecture;
`,
    sv: `// A breathing LED: the pin is switched 62 500 times a second, and the part of
// each period it is high (the duty) goes up and down.
module breathe (
  input  logic clk,
  output logic pwm
);
  logic [7:0]  phase = 0;   // place in the PWM period
  logic [24:0] ramp  = 0;   // a triangle, about 2 s long
  logic [7:0]  duty;

  always_ff @(posedge clk) begin
    phase <= phase + 1;
    ramp  <= ramp + 1;
  end

  always_comb duty = ramp[24] ? ~ramp[23:16] : ramp[23:16];
  assign pwm = phase < duty;
endmodule
`,
  },
  {
    id: 'traffic', name: 'Traffic lights: a state machine (pins 13–15)', pcf: pins('clk=B2 red=H9 yellow=D9 green=H2'),
    vhdl: `-- Traffic lights: a state machine with one state for each picture of the lights.
${LIBS}
entity traffic is
  port (
    clk                : in  std_logic;
    red, yellow, green : out std_logic
  );
end entity;

architecture rtl of traffic is
  constant HALF_SECOND : natural := 8_000_000;
  type state_t is (STOP, GET_READY, GO, SLOW_DOWN);
  signal state : state_t := STOP;
  signal clocks : natural range 0 to HALF_SECOND - 1 := 0;
  signal halves : natural range 0 to 7 := 0;            -- half seconds in this state
begin
  process (clk)
    variable last : natural range 0 to 7;
  begin
    if rising_edge(clk) then
      if clocks < HALF_SECOND - 1 then
        clocks <= clocks + 1;
      else
        clocks <= 0;
        halves <= halves + 1;
        case state is
          when STOP | GO => last := 3;                    -- 2 s
          when others    => last := 1;                    -- 1 s
        end case;
        if halves = last then
          halves <= 0;
          case state is
            when STOP      => state <= GET_READY;
            when GET_READY => state <= GO;
            when GO        => state <= SLOW_DOWN;
            when SLOW_DOWN => state <= STOP;
          end case;
        end if;
      end if;
    end if;
  end process;

  red    <= '1' when state = STOP or state = GET_READY else '0';
  yellow <= '1' when state = GET_READY or state = SLOW_DOWN else '0';
  green  <= '1' when state = GO else '0';
end architecture;
`,
    sv: `// Traffic lights: a state machine with one state for each picture of the lights.
module traffic (
  input  logic clk,
  output logic red, yellow, green
);
  localparam int HALF_SECOND = 8_000_000;
  typedef enum logic [1:0] {STOP, GET_READY, GO, SLOW_DOWN} state_t;
  state_t      state  = STOP;
  logic [22:0] clocks = 0;
  logic [2:0]  halves = 0;                 // half seconds in this state
  logic [2:0]  last;

  always_comb
    case (state)
      STOP, GO: last = 3;                  // 2 s
      default:  last = 1;                  // 1 s
    endcase

  always_ff @(posedge clk)
    if (clocks < HALF_SECOND - 1)
      clocks <= clocks + 1;
    else begin
      clocks <= 0;
      if (halves == last) begin
        halves <= 0;
        case (state)
          STOP:      state <= GET_READY;
          GET_READY: state <= GO;
          GO:        state <= SLOW_DOWN;
          SLOW_DOWN: state <= STOP;
        endcase
      end else
        halves <= halves + 1;
    end

  assign red    = state == STOP || state == GET_READY;
  assign yellow = state == GET_READY || state == SLOW_DOWN;
  assign green  = state == GO;
endmodule
`,
  },
  {
    id: 'seg7', name: 'Counter on a 7-segment display (pins 11–17)',
    pcf: pins('clk=B2 seg[0]=D8 seg[1]=C9 seg[2]=H1 seg[3]=J1 seg[4]=H2 seg[5]=D9 seg[6]=H9'),
    vhdl: `-- Counts 0 to 9 on a 7-segment display with a common cathode.
-- seg(0) is segment a, seg(6) is segment g; a 1 lights the segment.
${LIBS}
entity digit is
  port (
    clk : in  std_logic;
    seg : out std_logic_vector(6 downto 0)
  );
end entity;

architecture rtl of digit is
  constant HALF_SECOND : natural := 8_000_000;
  signal clocks : natural range 0 to HALF_SECOND - 1 := 0;
  signal digit  : natural range 0 to 9 := 0;
  type table_t is array (0 to 9) of std_logic_vector(6 downto 0);
  constant SHAPES : table_t := (
    "0111111", "0000110", "1011011", "1001111", "1100110",
    "1101101", "1111101", "0000111", "1111111", "1101111"
  );
begin
  process (clk)
  begin
    if rising_edge(clk) then
      if clocks < HALF_SECOND - 1 then
        clocks <= clocks + 1;
      else
        clocks <= 0;
        digit  <= (digit + 1) mod 10;
      end if;
    end if;
  end process;

  seg <= SHAPES(digit);
end architecture;
`,
    sv: `// Counts 0 to 9 on a 7-segment display with a common cathode.
// seg[0] is segment a, seg[6] is segment g; a 1 lights the segment.
module digit (
  input  logic       clk,
  output logic [6:0] seg
);
  localparam int HALF_SECOND = 8_000_000;
  logic [22:0] clocks = 0;
  logic [3:0]  value  = 0;

  always_ff @(posedge clk)
    if (clocks < HALF_SECOND - 1)
      clocks <= clocks + 1;
    else begin
      clocks <= 0;
      value  <= value == 9 ? 0 : value + 1;
    end

  always_comb
    case (value)
      0: seg = 7'b0111111;
      1: seg = 7'b0000110;
      2: seg = 7'b1011011;
      3: seg = 7'b1001111;
      4: seg = 7'b1100110;
      5: seg = 7'b1101101;
      6: seg = 7'b1111101;
      7: seg = 7'b0000111;
      8: seg = 7'b1111111;
      9: seg = 7'b1101111;
      default: seg = 7'b0000000;
    endcase
endmodule
`,
  },
];
