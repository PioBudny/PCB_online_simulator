<script lang="ts">
  import { tr } from '../lib/i18n';
  import { OVERLAYS } from '../lib/overlays';
  import Dialog from './Dialog.svelte';
  import FileFormats from './FileFormats.svelte';

  /** Help window (Help → How to use…, F1): what the page can do, by topic. `importFile` imports an example part file. */
  let { open = $bindable(), importFile }: { open: boolean; importFile: (file: File) => void } = $props();
</script>

<Dialog title={tr('How to use')} bind:open>
  <!-- Grouped by topic; each group folds open on a click. The first one is open. -->
  <div class="help">
    <details open>
      <summary>{tr('Getting started')}</summary>
      <ul>
        <li>{@html tr('<b>Add a part:</b> click it in the Components panel on the right (it lands in the first free spot) or drag it onto the board. Right-click a part in the panel for its pinout.')}</li>
        <li>{@html tr('<b>Connect:</b> with the Track tool (X) click a pad, click where the track bends, then click the pad where it ends. The circuit runs all the time: a track works the moment it touches the pad.')}</li>
        <li>{@html tr('<b>Move:</b> drag a part, or select it and use the arrow keys; its tracks follow. A part cannot be dropped on another one: it goes to the nearest free spot.')}</li>
        <li>{@html tr('<b>Edit a part:</b> right-click it. Values take SI prefixes, e.g. <code>4k7</code>, <code>100n</code>, <code>2u2</code>, <code>1M</code>; less used settings are under Advanced.')}</li>
        <li>{@html tr('<b>Turn, turn over, delete:</b> select and press R, F (the other side of the board) or Del.')}</li>
        <li>{@html tr('<b>Buttons and switches:</b> hold the mouse on a push button; click a slide switch or a lever of a DIP switch (also in 3D and in the schematic).')}</li>
        <li>{@html tr('<b>Circuits menu:</b> ready-made boards to start from, in groups; point at a group to open it. In the schematic it lists the circuits that have a drawn schematic.')}</li>
        <li>{@html tr('<b>Lessons</b> lead step by step from a schematic through the board and its rules to the files for the maker. The steps tick themselves off; a hint and a solution are at hand.')}</li>
        <li>{@html tr('<b>Board and schematic</b> are two circuits of one project, each running on its own. Board → Schematic and board shows how they differ and carries the parts, values and connections of the schematic over to the board.')}</li>
        <li>{@html tr('<b>Check of the schematic:</b> the problems button also says which pins were forgotten, which supplies or outputs are joined, and which labels lead nowhere. ✕ Not connected marks the pins that stay free on purpose. What you change on the board can be carried back: Board → Schematic and board → The board is right.')}</li>
      </ul>
    </details>
    <details>
      <summary>{tr('Tracks, vias and layers')}</summary>
      <ul>
        <li>{@html tr('<b>Drawing:</b> the track runs at 45° and keeps its distance from other copper. The / key turns the bend the other way, Backspace takes the last bend back, Esc stops. A double click leaves the track where it is.')}</li>
        <li>{@html tr('<b>Obstacles:</b> Shift+R changes what happens at foreign copper: push the other tracks and vias aside, walk around, or go straight on and mark what is in the way. The ringed pads are where the track should end.')}</li>
        <li>{@html tr('<b>Layers:</b> V while drawing puts a via and goes on, on the other layer. PgUp and PgDn (or − and +) step through the layers. Ctrl+H draws the other layers normally, dimmed or not at all.')}</li>
        <li>{@html tr('<b>Width:</b> W and Shift+W step through the widths; supply and ground nets start wider. The window of a track (right-click) shows its current and how much it can carry at 10 °C of heating (IPC-2221).')}</li>
        <li>{@html tr('<b>Changing a track:</b> drag a piece of it and its neighbors stretch along, at the same angles. A new way between two places already joined takes the old one off. Right-click a track or a via for its width, size and layer.')}</li>
        <li>{@html tr('<b>Vias</b> (I) join all layers; on a track they split it. <b>Copper areas</b> (Z): click the corners, then the first one again; the area joins its net, usually ground, and keeps clear of everything else.')}</li>
        <li>{@html tr('<b>Connections</b> (N) say which pins belong together, before there is any copper: thin lines show what is still to be laid. Click a pin, then another one. A track does not end on a pad of another net, unless you hold Shift to join the two.')}</li>
        <li>{@html tr('<b>Autorouter:</b> Board → Lay all tracks draws every missing connection, with vias where it needs them. Tracks you drew stay. Undo takes the result back.')}</li>
        <li>{@html tr('<b>Design rules (DRC):</b> Board → Constraints and DRC… has the least widths, holes and distances (also those of real board makers), lists what breaks them, and goes to the place at a click. A finding can be accepted, and each check can count as an error, as a warning or not at all. The number of layers and the size are in Board → Size, layers and design rules….')}</li>
      </ul>
    </details>
    <details>
      <summary>{tr('Fast signals, heat and interference')}</summary>
      <ul>
        <li>{@html tr('<b>Net classes</b> (Board → Constraints and DRC…) give groups of nets their own width, distance and vias, and limits: the longest net, the most vias, how much a pair may differ. Two classes can keep a distance of their own, for example high voltage from signals.')}</li>
        <li>{@html tr('<b>Differential pairs</b> (D): two nets named like D+ and D−, or D_P and D_N, are drawn together, at an even distance. <b>Track length</b> (U): click a straight piece of track and meanders make up what it lacks; Board → Track lengths… lists every net and how much it lacks.')}</li>
        <li>{@html tr('<b>Layer stack:</b> Board → Layer stack and vias… sets up to 8 copper layers with their names and thickness, and the material between them. The second tab holds kinds of vias: through, blind, buried and microvias. The star keeps one in this browser for other boards.')}</li>
        <li>{@html tr('<b>Teardrops:</b> Board → Teardrops… widens every track where it meets a pad or a via, so a hole drilled a little off does not cut it. They keep their distance from other nets and go into the production files.')}</li>
        <li>{@html tr('<b>Impedance:</b> Board → Track impedance… works out the impedance of a track or a pair from the build of the board, finds the width for 50 Ω or 100 Ω, and puts it into the rules of a class.')}</li>
        <li>{@html tr('<b>Maps</b> in the Overlays list: board temperature (H) from the heat of the parts and tracks, the voltage lost along one net (J), and how closely the current flows in the copper (Y). They are estimates for still air and direct current.')}</li>
        <li>{@html tr('<b>Field lines</b> (Q) show the magnetic field of the currents in the copper, or the electric field between its voltages, at a chosen height over the board. “Fast signals” lets the return current flow right under each track, where a copper area lies there. It is an estimate of the near field: coils, cables and radiation are not in it.')}</li>
        <li>{@html tr('<b>Grids of vias:</b> with the via tool (I) choose “Grid of vias”, a distance and two corners. The window of a copper area fills the whole area, and that of a pad puts small vias into it, which lead the heat of a chip to the other side. A grid laid again takes the place of the old one.')}</li>
        <li>{@html tr('<b>Interference (EMC):</b> the overlay (E) marks tracks without ground copper under them, layer changes without a ground via near, chips without a capacitor and more; Board → Interference (EMC)… lists them, puts ground vias along the edge and over the areas, and says what each hint means.')}</li>
      </ul>
    </details>
    <details>
      <summary>{tr('Board, parts and instruments')}</summary>
      <ul>
        <li>{@html tr('<b>Size:</b> drag the right or bottom edge of the board, or its corner. The shape tool (O) draws any outline, round corners, holes, slots and cut-outs. Parts can also stand on the bottom side: press F.')}</li>
        <li>{@html tr('<b>Text</b> (T): letters in the white print or in copper, on either side; click the board and type. Right-click a text for its size and layer.')}</li>
        <li>{@html tr('<b>Footprints:</b> new parts are surface mounted where they come so; many can be changed to another case (0402, 0805, SO-8, SOT-23, through-hole…) in the window of the part. <b>Pads</b> in the same window changes the size, shape, hole and place of its pads.')}</li>
        <li>{@html tr('<b>Wires</b> (B) run over the board from pad to pad, or to the terminals of the instruments that stand beside it.')}</li>
        <li>{@html tr('<b>Windows:</b> drag one by its title; it sticks to the screen edges and to other windows. Drop a part window or the Program window on the title of another to keep them as tabs in one window; drag a tab away to take it out.')}</li>
        <li>{@html tr('<b>Instruments</b> (power supply, signal generator, multimeter, oscilloscope) and batteries stand beside the board. Click a terminal, then a pad, to wire them.')}</li>
        <li>{@html tr('<b>Batteries:</b> the 9 V battery, or the battery holder for 1–4 cells (AA, NiMH, 18650, CR2032), chosen in its window.')}</li>
        <li>{@html tr('<b>Multimeter:</b> its keys choose V, V~, A, A~, Ω or continuity (beeps below about 50 Ω); RANGE steps the range, AUTO goes back to auto ranging, HOLD freezes the reading; OL means over the range. AC readings are true RMS. For current, put it in series.')}</li>
        <li>{@html tr('<b>Signal generator:</b> waveform, frequency, amplitude, offset and phase with the softkeys, the knob or the keypad; the duty cycle of a square wave in its window (right-click).')}</li>
        <li>{@html tr('<b>Front panels work:</b> click a button (waveform, Output, ON, RUN/STOP, AUTOSET…). Turn a knob with the mouse wheel over it (up turns it clockwise); potentiometers turn the same way by their rotor. The power supply and the generator have keypads: type a value (also on your keyboard while the instrument is selected), then V, A, k or ↵.')}</li>
        <li>{@html tr('<b>Property windows:</b> right-click a part, a track, a wire or the board. Drag a window by its title; the pin keeps it open while you work.')}</li>
        <li>{@html tr('<b>Phone or tablet:</b> touch and hold a part, a track or a wire to open its window (a push button is pressed instead). Pinch with two fingers to zoom and move the view.')}</li>
      </ul>
    </details>
    <details>
      <summary>{tr('Microcontrollers')}</summary>
      <ul>
        <li>{@html tr("<b>Arduino Nano, Raspberry Pi Pico and Pico 2</b> (Microcontrollers group) are soldered to the board like any module and run real firmware: the Nano an ATmega328P program, the Picos MicroPython (the Pico 2 on its RP2350 chip, with the same pins in the same places). They are powered from their USB port (5 V and 3.3 V on their pins); join their GND to the circuit's ground.")}</li>
        <li>{@html tr('<b>STM32 NUCLEO-G0B1RE</b> lies beside the board: draw wires from its sockets to the pads. It runs MicroPython; pins are named as printed on it, Pin("D9") or Pin("A0"), or by the chip, Pin("PC7"). Its blue button B1 (PC13) and green LED LD4 (D13) work: click the button, the black one resets the board. Analog inputs are A0–A3; use SoftI2C and SoftSPI, the hardware I2C and SPI are not simulated.')}</li>
        <li>{@html tr("<b>Program:</b> right-click the board → Program…. The Examples list has blink, SOS in Morse code, fading with PWM, a button, a potentiometer dimmer, traffic lights and a serial echo; the Circuits menu's Microcontrollers group has ready-wired boards for them. On the Picos and the STM32 edit the MicroPython program and press Run on the board; on the Nano write an Arduino sketch (C++) or plain C for the ATmega328P (avr-libc, registers, your own main(), see the plain C example) and press Compile and upload (Ctrl+Enter for both). The compiler runs in the browser: it downloads once (about 6 MB) and then works offline too; errors are listed under the editor, click one to go to its line. Libraries: Servo, Wire, SPI, LiquidCrystal, LiquidCrystal_I2C, Adafruit_GFX, Adafruit_SSD1306, Adafruit_SH110X, Adafruit_SSD1351, Adafruit_ST7735, OneWire, DallasTemperature, DHT, Adafruit_BMP280, Adafruit_BME280, Adafruit_INA219, RTClib, SD, Keypad, Stepper, Adafruit_NeoPixel, LedControl, HX711, IRremote. A .hex file exported from the Arduino IDE also loads.")}</li>
        <li>{@html tr('<b>Blocks:</b> the Blocks tab of the same window builds the program from blocks (pins, PWM, servo, wait, print, if, loops, math, variables): "on start" runs once, "forever" again and again. The Code tab shows the C++ or MicroPython they make; editing that code by hand leaves the blocks behind.')}</li>
        <li>{@html tr('<b>Big Program view:</b> the Program button in the tool bar (key 4, or ⤢ in the title of the Program window) shows a large editor with line numbers, colored code, suggested words, search (Ctrl+F) and errors marked at their lines, and beside it the board live, in 2D or 3D, or the schematic. With several microcontrollers each has a tab. The board and the schematic are separate circuits with their own programs: the preview chooses which one you program, and Board → Schematic and board carries a program over.')}</li>
        <li>{@html tr('<b>Panels of the Program view:</b> the code, the terminal, the debugger, the plot of printed numbers, the pins and the preview are panels: drag a tab to move one, an edge to resize it, press ⤢ to enlarge it, × to close it. Layout brings closed ones back. States only, in the preview, shows just the pins of the microcontroller.')}</li>
        <li>{@html tr('<b>Debugger:</b> in the Program view press F5 to run a program step by step. Click right of a line number to set a breakpoint; F10 goes to the next line, F11 into a function, Shift+F11 out of it. While the program stands, the whole simulation waits, and you see its variables, the call stack and (on the Nano) the registers. It works for Arduino sketches and MicroPython; an FPGA has no steps.')}</li>
        <li>{@html tr('<b>Files for a real board:</b> File → Export code to… gives a .hex for the Arduino Nano, a .uf2 for the Picos and a .bin or .hex for the NUCLEO; the last two hold MicroPython together with your program. For an FPGA save the design and its pins (.pcf) and build them with apio or nextpnr.')}</li>
        <li>{@html tr("<b>Pins</b> above the serial monitor show how the program set each pin (HIGH, LOW, input with pull-up). The on-board LED of the Pico and the Pico 2 is GP25.")}</li>
        <li>{@html tr('<b>Serial monitor</b> (in the same window) shows what the program prints and its errors; type a line and press Send to give it input. Reset in the menu bar restarts every board.')}</li>
      </ul>
    </details>
    <details>
      <summary>{tr('FPGA: VHDL and SystemVerilog')}</summary>
      <ul>
        <li>{@html tr('<b>TinyFPGA BX</b> (FPGA group) is soldered to the board like any module and is powered from its USB port. Its chip, a Lattice iCE40LP8K, has no program: a design in VHDL or SystemVerilog says which circuit it becomes, and it runs on the 16 MHz clock of the board. The Circuits menu has ready-wired examples.')}</li>
        <li>{@html tr('<b>Design:</b> right-click the board → Program…. Choose the language, write one or more modules (the top one is the one no other uses) and press Compile and load (Ctrl+Enter). The compiler runs in the browser, also offline; its messages are listed under the editor, click one to go to its line.')}</li>
        <li>{@html tr('<b>Pins:</b> the table under the editor says which pin each port is on. Ports named clk, led or pin_7 find their pins by themselves, the others get the next free ones; pick another in the list. Turn on the pull-up for a button wired to GND. Save .pcf writes the same pins as a file for the real tools.')}</li>
        <li>{@html tr('<b>What it covers:</b> the part of both languages that can be put into a chip. Test benches, delays (#10, wait for) and vendor blocks such as PLLs are not there, and gate delays and the size of the design are not checked.')}</li>
      </ul>
    </details>
    <details>
      <summary>{tr('Views: 2D, 3D and schematic')}</summary>
      <ul>
        <li>{@html tr('<b>V</b> or Alt+3 switches the board between 2D and 3D, <b>P</b> between the board and the schematic (or the buttons in the top left corner). Shift+F looks at the board from below.')}</li>
        <li>{@html tr('<b>Tool bar:</b> the arrow beside a tool opens its kinds and what goes with it: ways past obstacles, grids of vias, shapes, layers of a text, lining parts up. <b>Panels</b> on the right opens the list of nets and parts, the layers, the components and the windows for rules, layer stack and production files. In the list a click finds a part or lights a net, a double click opens its window.')}</li>
        <li>{@html tr('<b>Zoom:</b> mouse wheel. <b>Pan:</b> drag the empty background or the middle mouse button. Shift and a drag select everything in a box.')}</li>
        <li>{@html tr('<b>3D:</b> drag with the right mouse button to orbit; a right click without dragging edits a part. A part turns see-through while you drag it, so the legs under it show.')}</li>
        <li>{@html tr('<b>Drawing in 3D:</b> every tool, layer and overlay of the 2D board works on the board in 3D too: tracks, vias, copper areas, texts, holes. While you draw, the parts are see-through. “By layers” colors the copper, “3D models” (Shift+Z) hides the parts, and turning the view under the board changes to its other side.')}</li>
        <li>{@html tr('<b>Schematic:</b> a circuit of its own, with live values. Drag symbols; drag a box on empty space with the left button to select several (Shift or Ctrl+click adds one), then drag, R, F, the arrows or Del act on all of them; the right button drags the view; click a pin and another pin (or a wire) to connect; select a wire and press Del to disconnect; R rotates, F mirrors. Tidy up places the symbols again so that the drawing is easy to read.')}</li>
      </ul>
    </details>
    <details>
      <summary>{tr('Overlays: current, voltage, heat, rule errors')}</summary>
      <p class="note">{tr("The Overlays button next to the view switcher switches them on and off; the colors follow Falstad's CircuitJS.")}</p>
      <ul>
        {#each OVERLAYS as o}<li><b>{o.shortcut} {tr(o.name)}:</b> {tr(o.hint)}.</li>{/each}
      </ul>
    </details>
    <details>
      <summary>{tr('Simulation and scopes')}</summary>
      <ul>
        <li>{@html tr('<b>Simulation:</b> time, Pause/Run (Space) and Reset are on the right of the menu bar, with sliders for the simulation speed and the speed of the current dots. Readouts of changing values show their average over the last half second.')}</li>
        <li>{@html tr('<b>Problems:</b> the ⚠ counter in the menu bar lists errors, warnings and notes (a missing resistor, a circuit that is not closed, a chip without power, a floating input, a short circuit…): what is wrong and how to fix it; click one to select the part it is about.')}</li>
        <li>{@html tr('<b>Burnt parts:</b> an LED with too much current, or a resistor far over its rating, burns out: it gets a smoke mark with the reason. Once the circuit is fixed, the part works again.')}</li>
        <li>{@html tr('<b>Scopes:</b> right-click a part, a track or a wire and choose View in scope: a pane at the bottom plots its voltage (solid) and current (dashed). For a chip, pick one of its pins. The ⋯ menu of a pane sets the time span, the scale, combines panes and removes them; drag the bar above the panes to resize them.')}</li>
        <li>{@html tr('<b>Measuring:</b> the ⋯ menu of a pane also shows measured values (mean, RMS, frequency, phase, distortion) and the spectrum (FFT), and saves a picture or the data. Auto fits the time span to the signal. Click the plot to leave a cursor there, a second time for another one and the difference between them.')}</li>
        <li>{@html tr('<b>Analyses</b> (Board menu): the frequency response (Bode), a signal from power-on or a settled value, once, for several values of a part, or with random tolerances (Monte Carlo).')}</li>
        <li>{@html tr("<b>Logic channels:</b> in a scope's ⋯ menu, Logic channels shows each trace as a digital channel (1, 0, undefined X, floating Z), with the thresholds of the chips on its net. Move the mouse over it to read every channel at that moment.")}</li>
      </ul>
    </details>
    <details>
      <summary>{tr('Files, sharing and your own parts')}</summary>
      <ul>
        <li>{@html tr('<b>Share:</b> File → Copy link. The link holds the whole project.')}</li>
        <li>{@html tr('<b>Offline:</b> after one visit with internet the page works without it. Options → Offline version… installs it as an app with its own window and icon.')}</li>
        <li>{@html tr('<b>Save:</b> the project stays in the browser for next time. File → Save (Ctrl+S) writes a <code>.pcb.json</code> file, a PNG or SVG picture, a SPICE netlist or the bill of materials; File → Open file (Ctrl+O) or dropping a file on the page loads it.')}</li>
        <li>{@html tr('<b>Version history:</b> File → Version history… lists older versions of the projects you changed in this browser: one every few minutes and one whenever you open another project. Open one to go back to it.')}</li>
        <li>{@html tr('<b>Insert a saved project:</b> File → Insert saved project… adds a <code>.pcb.json</code> file to the open one, to the right, with its tracks and instruments. Undo takes it out again.')}</li>
        <li>{@html tr('<b>Boards from KiCad and Altium:</b> File → Import board or schematic (KiCad, Altium)… opens a <code>.kicad_pcb</code> or a binary <code>.PcbDoc</code> file with its outline, up to eight copper layers, areas, texts and parts. Parts the simulator knows by their value or number work; the others have only their pads. A window lists what was left out.')}</li>
        <li>{@html tr('<b>Schematics from KiCad:</b> the same window opens <code>.kicad_sch</code> files. Choose all sheets of the project at once, or a ZIP of it; with the <code>.kicad_pcb</code> file among them the board comes too. Parts keep their values and places, and the wires are drawn again. Sources of KiCad’s simulator become power supplies and generators.')}</li>
        <li>{@html tr('<b>Having it made:</b> File → Files for production… makes the Gerber, drill and position files and a parts list in one ZIP, ready for a board maker.')}</li>
        <li>{@html tr('<b>Checking the files:</b> File → Look at Gerber files… reads the production files back and draws them layer by layer, also files and ZIPs of other programs.')}</li>
        <li>{@html tr('<b>Sheets:</b> on the schematic, <i>Selection to a sheet</i> moves the selected symbols to a sheet of their own; what stays is a block with a pin for each net that crosses. Double-click opens it, right-click names it, adds ports or unpacks it. Grounds and supply labels are the same net on every sheet.')}</li>
        <li>{@html tr('<b>3D model:</b> File → Export a 3D model (STEP) makes the board with its parts as solids for mechanical programs such as FreeCAD or Fusion.')}</li>
        <li>{@html tr('<b>On to KiCad:</b> File → Export a KiCad project makes a ZIP with the board, its rules (those of classes, layers and rooms too), the schematic and a library of the symbols and footprints KiCad does not have, for KiCad 8 or newer.')}</li>
        <li>{@html tr('<b>Bill of materials:</b> File → Bill of materials… lists every part to buy, the board, wires and instruments, as CSV, text or print.')}</li>
        <li>{@html tr('<b>Finding parts:</b> type in the search box at the top of the components panel: a kind (diode, transistor, amplifier) or a part number (1N4148, BC547, TL072). Right-click a part for its window: <b>Model</b> picks the real part (or Generic, with its own settings), the badge says how close the model is, and <i>Not simulated</i> lists what it leaves out.')}</li>
        <li>{@html tr('<b>Models and cases:</b> the panel has one entry for a kind of part. A click places a general one; right-click it to choose the model and the case first. The window of a placed part (right-click) changes both later, and says when the pins are different.')}</li>
        <li>{@html tr('<b>Advanced search:</b> the button under the search box looks through KiCad\'s libraries (it needs the internet) or Altium library files from your disk (<code>.SchLib</code>, <code>.PcbLib</code>, <code>.IntLib</code>). A badge says if a part is simulated, approximate or only drawn; a SPICE model can be added to those without one.')}</li>
        <li>{@html tr('<b>Footprints and symbols of your own:</b> Case → Another footprint… in the window of a part, or File → Draw a part of my own… for a symbol, its pads and its model.')}</li>
        <li>{@html tr('<b>Your own parts:</b> File → Import part… reads a <code>.part.json</code> file or a SPICE library (<code>.model</code>, <code>.subckt</code>, with <code>.param</code>, expressions, E/F/G/H/B sources and switches); select the files it includes together with it. The parts appear in the Imported group. See <i>Files you can add</i> below for examples.')}</li>
      </ul>
    </details>
    <details>
      <summary>{tr('Files you can add, with examples')}</summary>
      <FileFormats onimport={(file) => ((open = false), importFile(file))} />
    </details>
    <details>
      <summary>{tr('Options')}</summary>
      <ul>
        <li>{@html tr('<b>Simulation:</b> run or pause, speed, speed sliders in the menu bar, sound (buzzers, relay clicks, continuity beep).')}</li>
        <li>{@html tr('<b>Board and editing:</b> what lights up under the mouse (the whole net or nothing), the series typed values snap to (E12, E24…), advanced settings in part windows.')}</li>
        <li>{@html tr('<b>Appearance:</b> theme, background (plain, ESD mat, wooden desk, workshop cutting mat, graph paper; in 2D and 3D), resistor color bands or printed values, glow round lit LEDs, size and speed of the current dots.')}</li>
        <li>{@html tr('<b>View:</b> 2D, 3D or schematic, 3D quality (lower is faster on a slow computer), shadows, the components panel. Restore defaults puts everything back.')}</li>
      </ul>
    </details>
    <details>
      <summary>{tr('Keyboard shortcuts')}</summary>
      <dl class="keys">
        <dt>S X D U I Z T O B N M</dt><dd>{tr('tools: select, track, pair, track length, via, copper area, text, shape, wire, connection, measure')}</dd>
        <dt>V / W</dt><dd>{tr('while drawing: via and the other layer / next width (Shift+W: previous)')}</dd>
        <dt>/</dt><dd>{tr('while drawing: turn the bend')}</dd>
        <dt>{tr('Enter')}</dt><dd>{tr('while drawing: finish the connection; otherwise edit the selected part')}</dd>
        <dt>Shift+R</dt><dd>{tr('at foreign copper: push, walk around, mark')}</dd>
        <dt>PgUp / PgDn, − / +</dt><dd>{tr('layer above / below')}</dd>
        <dt>Ctrl+H</dt><dd>{tr('other layers: normal, dimmed, hidden')}</dd>
        <dt>{tr('R / F / Del / C')}</dt><dd>{tr('rotate / other side (mirror in the schematic) / delete / wire color')}</dd>
        <dt>G</dt><dd>{tr('next grid')}</dd>
        <dt>Shift+Z</dt><dd>{tr('3D models of the parts on or off (in 2D: their outlines)')}</dd>
        <dt>Shift+F</dt><dd>{tr('look at the board from below')}</dd>
        <dt>Shift+Alt</dt><dd>{tr('and a drag: a lasso round what is selected (a plain Shift: a box)')}</dd>
        <dt>{tr('Arrows')}</dt><dd>{tr('move the selected parts')}</dd>
        <dt>{tr('Ctrl+A')}</dt><dd>{tr('select everything')}</dd>
        <dt>0–9 . V A k ↵</dt><dd>{tr('keypad of the selected power supply or generator')}</dd>
        <dt>{tr('Esc')}</dt><dd>{tr('cancel, deselect')}</dd>
        <dt>{tr('Ctrl+Z / Ctrl+Y')}</dt><dd>{tr('undo / redo (also Ctrl+Shift+Z)')}</dd>
        <dt>{tr('Ctrl+S / Ctrl+O')}</dt><dd>{tr('save / open')}</dd>
        <dt>1 / 2 / 3 / 4</dt><dd>{tr('schematic / board in 2D / board in 3D / programs')}</dd>
        <dt>V / P</dt><dd>{tr('2D ↔ 3D / board ↔ schematic')}</dd>
        <dt>{tr('Space')}</dt><dd>{tr('pause / run')}</dd>
        <dt>Shift+1–9, 0; H, J, E, Q, L</dt><dd>{tr('overlays (L = voltage and logic levels)')}</dd>
        <dt>F5 / F9 / F10 / F11</dt><dd>{tr('debugger: start or continue / breakpoint / next line / into a function')}</dd>
        <dt>Ctrl+K / Home</dt><dd>{tr('search all commands / everything in view')}</dd>
        <dt>F1</dt><dd>{tr('this help')}</dd>
      </dl>
    </details>
  </div>
</Dialog>

<style>
  .help { display: grid; gap: 0.3rem; line-height: 1.45; font-size: 0.9rem; max-width: 46rem; }
  .help details { border: 1px solid var(--line); border-radius: 6px; padding: 0.3rem 0.7rem; }
  .help summary { cursor: pointer; font-weight: 600; padding: 0.15rem 0; }
  .help ul { padding-left: 1.1rem; margin: 0.3rem 0 0.4rem; }
  .help .note { margin: 0.3rem 0 0; }
  .keys { display: grid; grid-template-columns: max-content 1fr; gap: 0.2rem 0.9rem; margin: 0.4rem 0; }
  .keys dt { font-family: ui-monospace, monospace; font-size: 0.82rem; }
  .keys dd { margin: 0; color: var(--muted); }
  .note { margin: 0; font-size: 0.85rem; color: var(--muted); }
</style>
