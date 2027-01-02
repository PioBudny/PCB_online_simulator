# PCB – circuit board simulator

Design a printed circuit board in the browser and watch it work while you draw it: tracks, vias and copper areas carry
real current in a live simulation. No backend and no accounts: the project stays in the browser, and a copied link holds all of it. It is the
sister of a breadboard simulator and shares its parts, its engine and its overlays; the drawing tools follow KiCad and Altium.

- **Board**: 1, 2, 4, 6 or 8 copper layers with their thickness and materials, through, blind and buried vias with own presets, teardrops, tracks with 45° bends that push others aside or go around them, vias as you change the
  layer, filled copper areas, an autorouter, automatic placement, missing connections, design rule check with a list to go through, limits for classes of nets, grids of vias.
- Any outline, holes, slots and cut-outs, own texts, pads changed by hand, net classes, differential pairs, meanders,
  impedance, maps of the board's temperature, of voltage drops and of the current density, field lines (magnetic and electric), hints against interference (EMC).
- **Files**: imports KiCad (`.kicad_pcb`) and Altium (`.PcbDoc`) boards and KiCad schematics (`.kicad_sch`, all sheets or a ZIP of the project); makes Gerber, drill, position (pos) and parts list files; exports the board, rules and schematic as a KiCad 8 project, and the board with its parts as solids (STEP).
- **Parts**: one entry for a kind (right-click: model and case); a search over KiCad's libraries (22 thousand symbols, 15 thousand footprints) and Altium
  library files (`.SchLib`, `.PcbLib`, `.IntLib`), own footprints, symbols and parts with a SPICE model.
- **Schematic**: a circuit of its own beside the board, with its own simulation; compared with the board and carried over to it; sheets under sheets, with ports.
- **3D view** of the finished board, both sides.
- **Lessons**: seven of them, from a schematic to the files for the maker; the steps tick themselves off.
- **Overlays**: voltage, current, power, logic levels, nets, load of the tracks and more.
- About 290 parts, among them an Arduino Nano, Raspberry Pi Pico and Pico 2, an STM32 Nucleo and an FPGA board that run
  real programs; 112 ready circuits.

## Commands

```bash
npm install
npm run dev        # dev server
npm test           # unit tests (Vitest)
npm run e2e        # browser tests (Playwright)
npm run check      # type check
npm run build      # static site in dist/
```

## The board

A project is `Doc = { pcb, sch }`: the board and the schematic, each a `Circuit` (`src/lib/circuit.ts`). The board's copper is in
`Circuit.pcb` (`src/lib/pcb/types.ts`): size, layers, tracks, vias, areas, nets and rules. Places are in pitches of 2.54 mm,
rules in millimeters.

- `pcb/copper.ts`: what touches what. Nets are physical: a track joins what it touches, whatever it was meant for. Also the
  current in every piece of track (from the resistance of 35 µm copper) and its heating.
- `pcb/footprints.ts`: pads, holes and surface-mount cases of every part; `pcb/topview.ts` draws a part from above.
- `pcb/search.ts` (A* on a grid, pulled straight into 45° lines), `pcb/router.ts` (what a click or a drag would do: draw, push,
  go around), `pcb/autoroute.ts` (all the missing connections, with rip-up), `pcb/autoplace.ts` (annealing).
- `pcb/zones.ts`: fills a copper area, with gaps and thermal spokes. `pcb/drc.ts`: the design rule check.
- `pcb/edge.ts`: outline, holes and cut-outs. `pcb/strokes.ts`: letters as strokes. `pcb/sync.ts`: schematic against board.
- `pcb/pair.ts`, `pcb/length.ts` (meanders), `pcb/impedance.ts` (field in a cut across the board), `pcb/emc.ts` (hints, ground vias).
- `pcb/thermal.ts` and `pcb/drop.ts`: the two maps, networks of conductances on a grid (`pcb/raster.ts`). `pcb/field.ts`: the field
  over the board (Biot–Savart; a coarse grid of potentials) and its lines. `pcb/viagrid.ts`: grids of vias.
- `pcb/fab.ts`: Gerber X2, Excellon drill, position and parts list files, in one ZIP (`zip.ts`).
- `pcb/tool.svelte.ts`: the tools in hand; `components/Board.svelte` draws the board and tells the tool where the mouse is.
- `pcb/paint.ts`: the board as it is made (mask, gold, print), for the 3D view (`scene3d.ts`).

Instruments, batteries and other things that stand beside the board are joined to its pads with wires.

## Boards from other programs

`src/lib/boards/`: `kicad.ts` reads KiCad 5 to 10, `altium.ts` binary Altium files (a compound file, `cfb.ts`). Both make a
`RawBoard` in millimeters (`raw.ts`), which `build()` turns into a project. `match.ts` finds the simulator's part from the
designator, value and footprint; a part it does not know becomes a part of its own with pads only. The rules are loosened to
what the board has. `samples/boards/` has a small board to try.

## Libraries of parts

`src/lib/library.ts` searches the lists in `public/kicad/` (made by `scripts/kicad/index.test.ts` from a copy of KiCad's libraries)
and reads a chosen symbol or footprint from KiCad's server on GitLab. `boards/kicad-lib.ts` and `boards/altium-lib.ts` read the files,
`library-models.ts` finds a model for a symbol: a part of the simulator, an approximate one of its family, or none. The symbols and
footprints are the KiCad project's (CC BY-SA 4.0 with an exception for designs made with them).

## The schematic

`src/lib/schematic/`: `symbols.ts` (drawings and pins), `netlist.ts`, `layout.ts` (places the symbols of a circuit), `route.ts`
(draws each group of pins as a tree of straight lines that avoids symbols, pins and other nets). Only the places of the symbols
and pairs of joined pins are stored, not how a wire is drawn.

## The ready circuits

`scripts/examples/circuits.json` holds their parts and connections. `MAKE='NE555' npx vitest run
scripts/examples/make.test.ts` arranges the parts, lays the tracks, pours the ground and draws the schematic of those with
this in their name (`MAKE=1`: all), and writes them to `src/lib/examples-data.json`.

## Languages
The interface is in English, German, Spanish, French, Italian and Polish (Options → Language; the first visit follows
the browser). The English text in the source is the key: `tr('Undo')` (`src/lib/i18n.ts`) looks it up in
`src/lib/lang/<language>.ts`, which is loaded when the language is chosen. A text without a line there shows in English;
`i18n.test.ts` fails when a text of the interface has none in any language. The screens of the instruments and the
example programs stay in English.

A new language: a file in `src/lib/lang/` with the same texts as `pl.ts`, and its line in `LANGS` and `LOAD`
(`src/lib/i18n.ts`), in `MESSAGES` (`src/lib/blocks.ts`, Blockly's own texts) and in `i18n.test.ts`.

## Adding a part

1. Create a file in `src/lib/parts/` (see `resistor.ts`) with pins (in 2.54 mm pitches), parameters, `sim()` returning engine
   elements, `art['2d']` (SVG) and `art['3d']` (simple solids). Optional `flow`/`flow3d` give the path of the current dots and
   `press` makes a click hold or toggle a parameter.
2. Add it to the list in `src/lib/parts/index.ts`, and its letters (R, C, U…) to `LETTERS` in `src/lib/circuit.ts`.
3. The size of its holes and its surface-mount cases are in `src/lib/pcb/footprints.ts`.
4. If it uses a new engine element kind, add its pin names to `KIND_PINS` in `simulate.ts`.

## Microcontrollers

The Arduino Nano (`parts/mcu.ts`, engine kind `arduino_nano`) and the Raspberry Pi Pico (`raspberry_pi_pico`) run real
firmware inside the Brownout engine: the Nano's ATmega328P in avr8js, the Pico's RP2040 in rp2040js with MicroPython.
The Raspberry Pi Pico 2 (`pico2` in `parts/mcu.ts`, `raspberry_pi_pico2`) runs the official MicroPython build for its
RP2350 in rp2350sim, a Go emulator compiled to WebAssembly (`public/firmware/rp2350.wasm`, made by `tools/pico2/build.sh`;
`lib/rp2350.ts` puts it in the engine). It runs one Arm core with floating point. GPIO, PWM, ADC and the USB serial port
are tried with MicroPython here; the timing of instructions is approximate, and a program that computes without a pause
runs slower than the real chip.
The STM32 NUCLEO-G0B1RE (`parts/nucleo.ts`, `nucleo_g0b1re`) runs the official MicroPython build in our own emulator
(`lib/stm32.ts`): the Cortex-M0+ core of rp2040js with the STM32G0's peripherals written for it (GPIO, EXTI, timers and
PWM, ADC on A0–A3, the USARTs, SPI and I2C1–I2C3 as master, RTC, flash).
Their pins are circuit elements like any other (each output a 50 Ω driver from the board's own supply rails), so the
program and the circuit around it are simulated together. avr8js and rp2040js are optional peers of the engine; `lib/mcu.ts`
loads them (and the MicroPython image, `public/firmware/`, MIT licence, from micropython.org) only when a circuit has a
board, and the circuit is loaded again once they are there. The program is a part setting (`hex` for the Nano,
`script` for the others, `PartDef.texts`), so it is saved with the circuit and its link.

The TinyFPGA BX (`parts/fpga.ts`, Lattice iCE40LP8K) is programmed in VHDL or SystemVerilog. Our own compiler (`src/lib/hdl`)
reads the synthesizable part of both languages, turns it into one representation (`ir.ts`) and that into JavaScript
(`codegen.ts`), which `src/lib/fpga.ts` runs on the board's 16 MHz clock. Nothing is mapped to the chip's cells: gate
delays, timing and the size of a design are not checked, and there are no vendor blocks (PLL, block RAM primitives;
memories written as arrays work). Its results are compared with Icarus Verilog and GHDL: `node scripts/hdl-golden.mjs`
(needs both installed) writes what they give for the designs of `cases.ts` to `cases.golden.json`. The board's pins, size
and the places of its parts are from its KiCad files (github.com/tinyfpga/TinyFPGA-BX, CERN OHL 1.2), without the tracks.

- **Program window** (`components/ProgramPane.svelte`, right-click a board → Program…): examples, the MicroPython
  editor with Run, loading a `.hex` file for the Nano, and the serial monitor (`Sim.serial`, `Sim.sendSerial`). The
  Pico's serial port is its USB REPL: `ReplReader` keeps only what the program prints.
  Every board of the circuit has its own window: they can be open at once, be tabs of one window or be docked to a side.
- **Big Program view** (the Program button beside 3D, key 4): the same program in a CodeMirror editor
  (`components/CodeEditor.svelte`) with errors at their lines. The code, the terminal, the debugger, the pins and the
  preview of the board are panels to drag, resize and close (`components/Ide.svelte`, dockview).
  The board and the schematic are separate circuits, each with its programs: the preview chooses which one is programmed.
- **Debugger** (`lib/debug/`): breakpoints, steps, variables and the call stack. The Nano's sketch is compiled again with
  debug information (`dwarf.ts` reads it) and the engine stops at its addresses (`avr.ts`). A MicroPython program gets
  calls between its lines that wait for the page through a piece of memory (`python.ts`), so its timing is a little
  slower in the debugger. An FPGA design has no steps.
- **Files for a real board** (`lib/firmware.ts`): `.hex` for the Nano, MicroPython with the program in its file system as
  `.uf2` for the Picos and `.bin` or `.hex` for the Nucleo. Tested in the emulators, not on real boards.
- The Nucleo's serial port is USART2 through its ST-LINK, the same REPL.
- **Arduino examples** are sketches in `samples/arduino/`, compiled with the page's own compiler into
  `src/lib/arduino-examples.ts`: `node tools/arduino/build-examples.mjs [names]` (Node 22.18 or newer).
- **Displays** (`parts/display.ts`; their controllers in `lib/displays.ts`): character LCDs (HD44780) wired pin by pin
  or with an I²C backpack (PCF8574), SSD1306 OLEDs, and Waveshare's OLED modules on SPI or I²C (`parts/oled-modules.ts`, controllers SSD1306, SH1106,
  SSD1327 and SSD1351 in `lib/oleds.ts`). The simulation finds which board pins reach a module's pins
  (`Sim.wireModules`); I²C bytes go straight between the board and the module (`lib/i2c.ts`: the chips' I²C
  controllers and SoftI2C; on the Nano only A4 and A5 with Wire), not through the circuit's voltages.
- **SPI and UART** (`lib/serialpins.ts`): the boards' controllers send and read their bytes bit by bit on the pins, so a
  shift register, another board and the oscilloscope get the real signals. A clocked chip gets every edge of a board's
  pins also when they are faster than a simulation step (`Sim.replayThroughWires`).
- **Servo and sensors** (`parts/sensor.ts`; their electronics in `lib/sensors.ts`): DS18B20 (1-Wire), DHT11 / DHT22,
  HC-SR04, BMP280 and BME280 (I²C), PIR motion sensors. They hear a pin's changes and answer to the clock cycle
  (`lib/pinlines.ts`, on the Nano `lib/nano.ts`). `buses.test.ts` checks every bus on the boards
  that have it.
- **Quartz crystals** (`parts/crystal.ts`, `lib/crystal.ts`): the vibration is not simulated. A crystal at pins 10 and 11 of a
  CD4060 moves its counter on by the exact number of cycles in each step; across an inverter it gives a square wave
  (up to 100 kHz).
- **I²C, SPI, RS-485 and CAN chips** (`parts/bus-chips.ts`; their electronics in `lib/busparts.ts`): 24LC256, DS3231,
  PCF8574, INA219, MPU-6050, MCP4725, MCP3008, MCP4921, MAX485, MCP2551 and a microSD card (a FAT16 image made by
  `lib/sdimage.ts`). RS-485 and CAN lines are circuit nodes that the chips drive (`module_drive`).
- **Keys, motors, displays, LEDs** (`parts/input-output.ts`, `parts/drives.ts`, their shared drawing `parts/desk.ts`;
  electronics in `lib/ioparts.ts`): keypads, joystick, encoder, microphone, infrared receiver with a remote, scale
  (HX711), stepper motors, a gear motor with an encoder, ST7735, WS2812B, MAX7219.
- **Libraries for programs**: Arduino headers in `tools/arduino/libraries/` (LiquidCrystal, LiquidCrystal_I2C,
  Adafruit_GFX, Adafruit_SSD1306, Adafruit_SH110X, Adafruit_SSD1351, Adafruit_ST7735, OneWire, DallasTemperature, DHT, Adafruit_BMP280, Adafruit_BME280, Adafruit_INA219,
  RTClib, SD, Keypad, Stepper, Adafruit_NeoPixel, LedControl, HX711, IRremote) and MicroPython modules in
  `lib/micropython.ts` (ssd1306, sh1106, ssd1327, ssd1351, bme280, lcd_api, i2c_lcd, pico_i2c_lcd, gpio_lcd, bmp280, hcsr04, ds18x20, ds3231, sdcard,
  st7735, max7219, hx711, nec, neopixel): written for this simulator with the functions of the usual libraries.

## Importing parts

Users can add their own components without changing the code: **File → Import part…** (or dropping the file on the
page) reads a part file (`*.part.json`, one part or a JSON list of them) or a SPICE library (`*.lib`, `*.mod`,
`*.cir`, `*.sub`, `*.sp`). Imported parts appear in the **Imported** group of the components panel and are kept in
the browser (`localStorage`, key `pcb-parts`); right-click one for its pinout and **Remove part type**
(parts already on the board stay until the page is reloaded). A project that uses imported parts carries their part
files in its saved file and its link (`doc.lib`), so it opens on any computer. They work like built-in parts in
2D, 3D, the schematic, the simulation, collisions, the pinout window and the SPICE export. Code:
`src/lib/partfile/` (`format.ts` the format and its checks, `presets.ts` bodies and symbols, `spice.ts` the SPICE
reader, `svg.ts` the SVG sanitizer, `index.ts` the library, embedding and import); samples in `samples/parts/`.

### Part file format

```jsonc
{
  "format": "breadboard-part", "version": 1,       // optional, checked when given
  "name": "Bridge pressure sensor",                 // shown in the panel (required)
  "id": "bridge-sensor",                            // optional: start of part ids (default from the label)
  "label": "BRIDGE",                                // optional: printed on the body, shown in tips
  "group": "Imported",                              // optional: or another panel group (Semiconductors, …)
  "description": "…",                               // optional: shown in the pinout window
  "pins": [                                         // 1–40 pins, in package order
    { "id": "vcc", "name": "pin 1: VCC (+)", "does": "to + (3–12 V)", "tag": "+" }
  ],
  "body": { "preset": "SIP-4", "color": "#3b5b2a", "text": "BRIDGE" },
  "symbol": { "preset": "box", "pins": ["vcc", "outp", "outn", "gnd"] },
  "model": { "elements": [ { "kind": "resistor", "pins": ["vcc", "top"], "params": { "resistance": 10 } } ] }
}
```

- **pins**: `id` (1–16 letters, digits, `_ + -`), `name`, `does` (what it is for), `tag` (short label shown where
  the body hides the leg). `x`, `y` are grid positions (0.1″ pitches) relative to the first pin; leave them out
  for every preset except `box`, which takes them from the file.
- **body** — 2D drawing, 3D model and collision box from a preset: `axial` (2 pins, `span` 3–10 pitches, `length`,
  `diameter`, `band`: the pin whose end gets a band), `radial` (2 pins 1 pitch apart, `diameter`, `height`),
  `TO-92` and `TO-220` (3 pins in a row), `DIP-N` (pins counted counter-clockwise from the bottom left, rows 3
  pitches apart), `SIP-N` (a row, `height`), `box` (around the pins, or `box`
  [x0, y0, x1, y1]; `height` in 3D). All take `color` / `ink` (`#rgb` or `#rrggbb`) and `text`. An inline `svg`
  replaces the 2D drawing (with `box` as its area); the 3D model still comes from the preset.
- **symbol** — a preset: `resistor`, `capacitor`, `inductor`, `diode`, `zener`, `schottky`, `led` (pins in the order
  a, k), `npn`, `pnp` (c, b, e), `nmos`, `pmos` (d, g, s), or `box` (every pin); `pins` lists the part's pin ids in
  that order (default: pins whose ids are the role names, else the file's order). Or your own drawing:
  `{ "svg": "…", "at": { "<pin>": [x, y, dx, dy] }, "body": [x0, y0, x1, y1] }` with each pin's end on the grid and
  the direction its lead points. Default: the symbol of a SPICE model's device, else `box`.
- **model** — either a list of engine elements between the part's pins and nodes inside the part (any name that
  is not a pin id), `""` for a pin left unconnected:

  | kind | pins | params |
  | --- | --- | --- |
  | `resistor`, `capacitor`, `inductor` | a b | `resistance`; `capacitance`, `esr`, `leakageResistance`; `inductance`, `dcr` |
  | `diode`, `schottky_diode` | a k | `Is`, `n` (or `vf`, `iRated`) |
  | `zener_diode` | a k | `vz`, `vf`, `n`, `iRated`, `iz_knee` |
  | `led` | a k | `color`, `vf`, `iRated` |
  | `bjt_npn`, `bjt_pnp` | c b e | `Is`, `betaF`, `betaR`, `nF`, `nR`, `earlyVoltage` |
  | `nmos`, `pmos` | d g s | `vto` (PMOS: its magnitude), `k` = KP·W/(2L), `lambda` |
  | `njfet`, `pjfet` | d g s | `vto`, `idss`, `lambda` |
  | `voltage_source` | pos neg | `voltage` (DC) |
  | `thermistor` | a b | `rNominal`, `beta`, `tempC` |
  | chips: `ne555`, `lm358`, `lm393`, `cd4017`, `linear_reg`, … (every kind in `KIND_PINS` in `simulate.ts`) | in package order | as Brownout takes them |

  or SPICE text: `{ "spice": ".model 1N5819 D(IS=3.1E-5 RS=0.051 N=1.373 BV=40)", "pins": ["a", "k"] }` —
  `pins` are the part's pins in the order of the SPICE nodes (D: a k; Q: c b e; M and J: d g s; `.subckt`: its
  ports), `use` picks a model or subcircuit by name when the text has several, `w` / `l` set a MOSFET's size.

### SPICE support

Translated into the elements above (the same mapping as Brownout's own SPICE reader,
`node_modules/brownout/docs/spice-subset.md`):

- `.model … D`: `IS`, `N`; `RS` becomes a resistor in series; `BV` makes it a Zener with the same forward curve
  (`IBV` its knee current).
- `.model … NPN / PNP`: `IS`, `BF`, `BR`, `NF`, `NR`, `VAF`; `RB`, `RC`, `RE` become series resistors.
- `.model … NMOS / PMOS`: `VTO`, `KP` (with `W`, `L`), `LAMBDA`, level 1 only; `RD`, `RS` in series. The body is
  tied to the source.
- `.model … NJF / PJF`: `VTO`, `BETA`, `LAMBDA`; `RD`, `RS` in series.
- `.subckt` with `R`, `C`, `L`, `K` (coupled inductors), `V` (DC, `SIN`, `PULSE`), `I` (DC), `D`, `Q`, `M`, `J`,
  `X` (nested subcircuits, with parameters), the controlled sources `E`, `G` (voltage-controlled) and `F`, `H`
  (current-controlled, also as `POLY(1)`; `E` and `G` also with `VALUE={…}` and `TABLE`), behavioural sources `B`
  (`V={…}` or `I={…}` of `V(n)`, `V(a,b)` and `I(vsource)`) and switches `S` (`.model SW`, LTspice `VSWITCH`) and
  `W` (`.model CSW`, `ISWITCH`); `+` continuation lines, `*` `;` `$` comments, engineering suffixes (`4k7` is not
  SPICE: write `4.7k`).
- `.param`, `.func`, expressions in braces (`{2*rload}`, functions `sqrt`, `exp`, `min`, `max`, `limit`, `table`,
  `if`, `uramp`, …; read by a parser of our own, never `eval`), subcircuit parameters (`.subckt X a b params: k=1`,
  `X1 a b X k=2`) and `.include` / `.lib file section` of other files imported together with it (the included text
  is copied into the part, so it works without them).
- Node `0` inside a subcircuit is the part's `ground` pin (`"ground": "gnd"` in the part file's model; a library
  that uses node 0 gets the port named like `gnd`, `vss`, `vee` or `v-`).

E, F, G, H, B, S and W are elements of our own added to the engine through its device registry
(`src/lib/engine/devices.ts`): each stamps the matrix for the transient solve (formulas with their exact
derivatives, from automatic differentiation in `partfile/expr.ts`) and for the AC analysis. Formulas with corners
(`min`, `max`, `limit`, `abs`) are rounded over a few microvolts and damped between Newton iterations. Switches change
smoothly over their hysteresis width (the hysteresis itself is not modelled). `src/lib/partfile/spice-ext.test.ts`
checks them against ngspice.

Not supported, and reported when importing: junction capacitances, transit times, temperature and noise
parameters and transistor breakdown (ignored, listed per model in the import window and the pinout); `PWL`, `EXP`,
`SFFM` sources, `LAPLACE` / `FREQ` sources, `POLY` of more than one control, transmission lines and XSPICE (refused
with the line number). A SPICE library makes one part per `.subckt` (SIP body, box symbol) and one per `.model` that
no subcircuit uses (diodes axial; transistors TO-92 with pins C B E / D G S — check the real part's pinout).

## Part models and the components search

A kind of part (Diode, NPN transistor, Op-amp…) can be a generic part with settings or one of several real parts
(`models` in its definition, `src/lib/parts/models.ts`): the part window has a **Model** section (the model, its
package, a badge saying how close it is: *Ideal*, *From datasheet*, *Manufacturer model*, *Macromodel
(simplified)*, and what the simulation leaves out), and the generic model's own settings under it. The model is the
part's `model` parameter and the package its `pkg` parameter; a circuit without them gets the first
model. Real parts with their legs in another order are another part type of the same
kind (`VARIANTS` in `parts/index.ts`: NPN in E B C order, power MOSFET in TO-220, the dual op-amp).

Built-in models are in `src/lib/parts/discrete-models.ts` (diodes, Zeners, transistors, MOSFETs, JFETs),
`opamp-models.ts`, `analog.ts` (regulators, references, comparators, drivers, optocouplers, temperature sensors), `power.ts` (thyristors, triacs, IGBT, bridge, surge
protection, transformer; what latches runs on `engine/thyristor.ts`), `analog-more.ts` (instrumentation amplifier,
multiplier, Hall, current and light sensors, lamp, solar cell) and
`logic-chips.ts` (74HC, 74HCT, 74LS and CD4000 logic). They are our
own: SPICE cards with typical datasheet values, and op-amps with their datasheet gain, bandwidth, slew rate, output
swing (each rail on its own), supply current and output current limit. LM358 and LM321 run on the engine's own LM358;
TL07x and NE553x on our op-amp element (`opamp_unit`, `src/lib/engine/opamp.ts`), which limits the output change once
per time step, from the last accepted step, so Newton's method sees a linear element at any step size. The same op-amps
as a SPICE subcircuit (`OPAMP_LIB`, `OPCORE` with a slew-rate limit) are what the SPICE export writes and what the
tests compare with ngspice. Manufacturers' model files are not included, as their licences do not allow it; import
them with File → Import part.

The search box at the top of the components panel (`src/lib/catalog.ts`) finds parts by name, by words of their kind
in Polish or the language of the interface ("dioda", "wzmacniacz", "Widerstand") and by part number ("1N4148", "bc 547", "TL072"); a hit adds the part
with that model.

### Safety

Part files are data: nothing in them is run. Every field is checked against the format and copied into a new
object; text loses markup characters; numbers are range checked; element kinds and parameter names are
whitelisted. Inline SVG is parsed and written out again with only `g`, `path`, `rect`, `circle`, `ellipse`, `line`,
`polyline`, `polygon`, `text`, `tspan` and plain presentation attributes whose values are numbers, colors or path
data: no scripts, event handlers, `style`, links (`href`), `url(…)`, images, `foreignObject` or entities.
A part's type is `imp-<id>-<hash of the file>`, so two different files never share a type.

## How it computes

The [Brownout](https://github.com/devkapa/brownout) engine (MIT, version pinned in `package.json`) solves the circuit with nodal
analysis and Newton iteration. Copper that touches is one node; the current in each track is computed here from the resistances
of its pieces. The heating of a track is estimated with the formula of IPC-2221. High-frequency effects of the copper (impedance,
crosstalk) are not simulated.

## Hosting

The site is static: `npm run build` writes it to `dist/`, for any static host (Cloudflare Pages, GitHub Pages…).

## Licenses

Code: MIT (`LICENSE`). Part drawings are our own, except the microcontroller boards, drawn from their makers'
files (`scripts/pcb`):
- Arduino Nano (`src/lib/parts/pcb-nano.ts`): from Arduino's Nano V3.3 Eagle files, © Arduino,
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). That data file is under the same licence.
- Raspberry Pi Pico (`src/lib/parts/pcb-pico.ts`): from Raspberry Pi's published board file (rev 3), made available
  openly with no limitations.
- Raspberry Pi Pico 2 (`src/lib/parts/pcb-pico2.ts`): from Raspberry Pi's 3D model of the board, MIT licence,
  © Raspberry Pi Ltd. Its copper (`pcb-pico2-copper.ts`): from the Pico 2 C of
  [project piCo](https://github.com/sabogalc/project-piCo), routed over photos of the board, WTFPL.
- TinyFPGA BX copper (`src/lib/parts/pcb-tinyfpga.ts`): from the [board's design files](https://github.com/tinyfpga/TinyFPGA-BX),
  CERN Open Hardware Licence v1.2. That data file is under the same licence.
- STM32 NUCLEO-G0B1RE (`src/lib/parts/pcb-nucleo.ts`): from the board drawings in ST's user manual UM2324, © ST. The ST
  and STM32 names and logos are trademarks of STMicroelectronics, shown only because they are printed on the real board;
  this project is not affiliated with ST. Its tracks (`pcb-nucleo-tracks.ts`) are our own: the connections follow ST's
  schematic, their ways do not follow the real board. The tracks of the small modules are our own as well.

Dependencies: Svelte (MIT), Brownout (MIT), lz-string (MIT), Three.js (MIT), Clipper (clipper-lib, Boost Software License), Blockly (Apache-2.0),
avr8js and rp2040js (MIT), CodeMirror (MIT), dockview (MIT). The Pico 2's emulator (`public/firmware/rp2350.wasm`) comes
from rp2350sim (Apache-2.0); the licences are beside it.
