<script lang="ts">
  import { tr } from '../lib/i18n';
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
        <li>{@html tr('<b>Wire:</b> click a hole, then another hole. Esc cancels. Hover a hole to light up everything connected to it (columns of 5 holes are connected; each rail along its length).')}</li>
        <li>{@html tr('<b>Move:</b> drag a part, or select it and use the arrow keys. Parts cannot overlap: one outlined red goes to the nearest free spot when dropped.')}</li>
        <li>{@html tr('<b>Edit a part:</b> right-click it. Values take SI prefixes, e.g. <code>4k7</code>, <code>100n</code>, <code>2u2</code>, <code>1M</code>; less used settings are under Advanced.')}</li>
        <li>{@html tr('<b>Rotate / delete / wire color:</b> select and press R / Del / C (or right-click a wire for its colors).')}</li>
        <li>{@html tr('<b>Buttons and switches:</b> hold the mouse on a push button; click a slide switch or a lever of a DIP switch (also in 3D and in the schematic).')}</li>
        <li>{@html tr('<b>Net labels</b> (IN, OUT, VCC, GND…): every label with the same name joins its holes, as if wired together.')}</li>
        <li>{@html tr('<b>Circuits menu:</b> ready-made circuits to start from, in groups (Basics, Transistors, Filters and power, Analog ICs, Digital, More breadboards); point at a group to open it.')}</li>
      </ul>
    </details>
    <details>
      <summary>{tr('Breadboards and instruments')}</summary>
      <ul>
        <li>{@html tr("<b>More room:</b> Edit → Add breadboard puts another board next to the others (up to 12). Drag a board by its edge (the cursor turns into a hand) to move it with everything plugged in. Click its edge and press R to turn it a quarter turn: its top left corner stays put, so it needs free room below or to the right. Edit → Remove last breadboard removes an empty one. Right-click a board's edge or handle to pick its size: mini (170 points, no rails), half (400) or full (830).")}</li>
        <li>{@html tr('<b>Turn a board:</b> click its edge (or the handle above it) and press R: it turns a quarter turn with everything plugged into it (next to where it was if it does not fit there).')}</li>
        <li>{@html tr('<b>Windows:</b> drag one by its title; it sticks to the screen edges and to other windows. Drop a part window or the Program window on the title of another to keep them as tabs in one window; drag a tab away to take it out.')}</li>
        <li>{@html tr('<b>Move the view:</b> drag the empty desk or the holes (a click on a hole still starts a wire); the wheel zooms. In 3D the right button turns the camera.')}</li>
        <li>{@html tr('<b>Across boards:</b> wire a hole of one board to a hole of another like any other wire; link the rails of the boards to share the supply and ground. Circuits → More breadboards has examples.')}</li>
        <li>{@html tr('<b>Instruments</b> (power supply, signal generator, multimeter, oscilloscope) stand behind or beside the boards, and on top of each other: drop one on another to stack them. Click a terminal, then a hole or another terminal, to wire them.')}</li>
        <li>{@html tr('<b>Batteries:</b> the 9 V battery, or the battery holder for 1–4 cells (AA, NiMH, 18650, CR2032), chosen in its window.')}</li>
        <li>{@html tr('<b>Multimeter:</b> its keys choose V, V~, A, A~, Ω or continuity (beeps below about 50 Ω); RANGE steps the range, AUTO goes back to auto ranging, HOLD freezes the reading; OL means over the range. AC readings are true RMS. For current, put it in series.')}</li>
        <li>{@html tr('<b>Signal generator:</b> waveform, frequency, amplitude, offset and phase with the softkeys, the knob or the keypad; the duty cycle of a square wave in its window (right-click).')}</li>
        <li>{@html tr('<b>Front panels work:</b> click a button (waveform, Output, ON, RUN/STOP, AUTOSET…). Turn a knob with the mouse wheel over it (up turns it clockwise); potentiometers turn the same way by their rotor. The power supply and the generator have keypads: type a value (also on your keyboard while the instrument is selected), then V, A, k or ↵.')}</li>
        <li>{@html tr('<b>Property windows:</b> right-click a part, wire or hole. Drag a window by its title; the pin keeps it open while you work.')}</li>
      </ul>
    </details>
    <details>
      <summary>{tr('Microcontrollers')}</summary>
      <ul>
        <li>{@html tr("<b>Arduino Nano, Raspberry Pi Pico and Pico 2</b> (Microcontrollers group) plug into the board across the center channel and run real firmware: the Nano an ATmega328P program, the Picos MicroPython (the Pico 2 on its RP2350 chip, with the same pins in the same places). They are powered from their USB port (5 V and 3.3 V on their pins); join their GND to the circuit's ground.")}</li>
        <li>{@html tr('<b>STM32 NUCLEO-G0B1RE</b> lies on the desk behind the board: draw wires from its sockets to the holes. It runs MicroPython; pins are named as printed on it, Pin("D9") or Pin("A0"), or by the chip, Pin("PC7"). Its blue button B1 (PC13) and green LED LD4 (D13) work: click the button, the black one resets the board. Analog inputs are A0–A3; use SoftI2C and SoftSPI, the hardware I2C and SPI are not simulated.')}</li>
        <li>{@html tr("<b>Program:</b> right-click the board → Program…. The Examples list has blink, SOS in Morse code, fading with PWM, a button, a potentiometer dimmer, traffic lights and a serial echo; the Circuits menu's Microcontrollers group has ready-wired boards for them. On the Picos and the STM32 edit the MicroPython program and press Run on the board; on the Nano write an Arduino sketch (C++) or plain C for the ATmega328P (avr-libc, registers, your own main(), see the plain C example) and press Compile and upload (Ctrl+Enter for both). The compiler runs in the browser: it downloads once (about 6 MB) and then works offline too; errors are listed under the editor, click one to go to its line. Libraries: Servo, Wire, SPI, LiquidCrystal, LiquidCrystal_I2C, Adafruit_GFX, Adafruit_SSD1306, Adafruit_SH110X, Adafruit_SSD1351, Adafruit_ST7735, OneWire, DallasTemperature, DHT, Adafruit_BMP280, Adafruit_BME280, Adafruit_INA219, RTClib, SD, Keypad, Stepper, Adafruit_NeoPixel, LedControl, HX711, IRremote. A .hex file exported from the Arduino IDE also loads.")}</li>
        <li>{@html tr('<b>Blocks:</b> the Blocks tab of the same window builds the program from blocks (pins, PWM, servo, wait, print, if, loops, math, variables): "on start" runs once, "forever" again and again. The Code tab shows the C++ or MicroPython they make; editing that code by hand leaves the blocks behind.')}</li>
        <li>{@html tr("<b>Pins</b> above the serial monitor show how the program set each pin (HIGH, LOW, input with pull-up). The on-board LED of the Pico and the Pico 2 is GP25.")}</li>
        <li>{@html tr('<b>Serial monitor</b> (in the same window) shows what the program prints and its errors; type a line and press Send to give it input. Reset in the menu bar restarts every board.')}</li>
      </ul>
    </details>
    <details>
      <summary>{tr('FPGA: VHDL and SystemVerilog')}</summary>
      <ul>
        <li>{@html tr('<b>TinyFPGA BX</b> (FPGA group) plugs into the board across the center channel and is powered from its USB port. Its chip, a Lattice iCE40LP8K, has no program: a design in VHDL or SystemVerilog says which circuit it becomes, and it runs on the 16 MHz clock of the board. The Circuits menu has ready-wired examples.')}</li>
        <li>{@html tr('<b>Design:</b> right-click the board → Program…. Choose the language, write one or more modules (the top one is the one no other uses) and press Compile and load (Ctrl+Enter). The compiler runs in the browser, also offline; its messages are listed under the editor, click one to go to its line.')}</li>
        <li>{@html tr('<b>Pins:</b> the table under the editor says which pin each port is on. Ports named clk, led or pin_7 find their pins by themselves, the others get the next free ones; pick another in the list. Turn on the pull-up for a button wired to GND. Save .pcf writes the same pins as a file for the real tools.')}</li>
        <li>{@html tr('<b>What it covers:</b> the part of both languages that can be put into a chip. Test benches, delays (#10, wait for) and vendor blocks such as PLLs are not there, and gate delays and the size of the design are not checked.')}</li>
      </ul>
    </details>
    <details>
      <summary>{tr('Views: 2D, 3D and schematic')}</summary>
      <ul>
        <li>{@html tr('<b>V</b> switches the breadboard between 2D and 3D, <b>P</b> between the breadboard and the schematic (or the buttons in the top left corner).')}</li>
        <li>{@html tr('<b>Zoom:</b> mouse wheel. <b>Pan:</b> drag the empty background (2D) or the middle mouse button.')}</li>
        <li>{@html tr('<b>3D:</b> drag with the right mouse button to orbit; a right click without dragging edits a part. A part turns see-through while you drag it, so the legs under it show.')}</li>
        <li>{@html tr('<b>Schematic:</b> the same parts and live values. Drag symbols; drag a box on empty space with the left button to select several (Shift or Ctrl+click adds one), then drag, R, F, the arrows or Del act on all of them; the right button drags the view; click a pin and another pin (or a wire) to connect; select a wire and press Del to disconnect; R rotates, F mirrors. The breadboard follows every change. Tidy up redraws the schematic, Rebuild breadboard places everything again.')}</li>
      </ul>
    </details>
    <details>
      <summary>{tr('Overlays: current, voltage, heat, warnings')}</summary>
      <p class="note">{tr("The Overlays button next to the view switcher switches them on and off; the colors follow Falstad's CircuitJS.")}</p>
      <ul>
        <li>{@html tr('<b>1 Current flow:</b> yellow dots move the way the current flows (+ to −), faster for a larger current (2D, 3D and schematic).')}</li>
        <li>{@html tr('<b>2 Voltage and logic levels</b> (also L): nets colored green for positive, gray at 0 V, red for negative, brighter the higher. Logic chip pins get H / L badges; a floating net is dashed light gray. The thresholds follow the chips on the net (LS-TTL 0.8 V / 2.0 V, 74HC and CMOS 4000 30 % / 70 % of their supply).')}</li>
        <li>{@html tr('<b>3 Current values:</b> the current of every wire and two-pin part, with an arrow the way it flows; wires as thick as their current.')}</li>
        <li>{@html tr('<b>4 Heat:</b> parts colored by the power they turn into heat: the more, the darker (pale yellow, orange, red, dark red at the rating), with the power in watts.')}</li>
        <li>{@html tr('<b>5 Warnings:</b> an orange ring at a pin connected to nothing, a dashed pink ring at a CMOS input left floating.')}</li>
        <li>{@html tr('<b>6 Pin labels:</b> the name of every pin.')}</li>
      </ul>
    </details>
    <details>
      <summary>{tr('Simulation and scopes')}</summary>
      <ul>
        <li>{@html tr('<b>Simulation:</b> time, Pause/Run (Space) and Reset are on the right of the menu bar, with sliders for the simulation speed and the speed of the current dots. Readouts of changing values show their average over the last half second.')}</li>
        <li>{@html tr('<b>Problems:</b> the ⚠ counter in the menu bar lists errors, warnings and notes (a missing resistor, a circuit that is not closed, a chip without power, a floating input, a short circuit…): what is wrong and how to fix it; click one to select the part it is about.')}</li>
        <li>{@html tr('<b>Burnt parts:</b> an LED with too much current, or a resistor far over its rating, burns out: it gets a smoke mark with the reason. Once the circuit is fixed, the part works again.')}</li>
        <li>{@html tr('<b>Scopes:</b> right-click a part, a wire or a hole and choose View in scope: a pane at the bottom plots its voltage (solid) and current (dashed). For a chip, pick one of its pins. The ⋯ menu of a pane sets the time span, the scale, combines panes and removes them; drag the bar above the panes to resize them.')}</li>
        <li>{@html tr("<b>Logic channels:</b> in a scope's ⋯ menu, Logic channels shows each trace as a digital channel (1, 0, undefined X, floating Z), with the thresholds of the chips on its net. Move the mouse over it to read every channel at that moment.")}</li>
      </ul>
    </details>
    <details>
      <summary>{tr('Files, sharing and your own parts')}</summary>
      <ul>
        <li>{@html tr('<b>Share:</b> the whole circuit is in the page address. File → Copy link.')}</li>
        <li>{@html tr('<b>Offline:</b> after one visit with internet the page works without it. Options → Offline version… installs it as an app with its own window and icon.')}</li>
        <li>{@html tr('<b>Save:</b> the circuit stays in the browser for next time. File → Save (Ctrl+S) writes a <code>.circuit.json</code> file, a PNG or SVG picture, a SPICE netlist or the bill of materials; File → Open file (Ctrl+O) or dropping a file on the page loads it.')}</li>
        <li>{@html tr('<b>Version history:</b> File → Version history… lists older versions of the circuits you changed in this browser: one every few minutes and one whenever you open another circuit. Open one to go back to it.')}</li>
        <li>{@html tr('<b>Insert a saved circuit:</b> File → Insert saved circuit… adds a <code>.circuit.json</code> file to the open circuit, on its own breadboards to the right, with its instruments. Undo takes it out again.')}</li>
        <li>{@html tr('<b>Bill of materials:</b> File → Bill of materials… lists every part to buy, the boards, wires and instruments, as CSV, text or print.')}</li>
        <li>{@html tr('<b>Finding parts:</b> type in the search box at the top of the components panel: a kind (diode, tranzystor, wzmacniacz) or a part number (1N4148, BC547, TL072). Right-click a part for its window: <b>Model</b> picks the real part (or Generic, with its own settings), the badge says how close the model is, and <i>Not simulated</i> lists what it leaves out.')}</li>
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
        <li>{@html tr('<b>Board and editing:</b> what lights up under the mouse (the whole net, the strip of holes or nothing), the series typed values snap to (E12, E24…), advanced settings in part windows.')}</li>
        <li>{@html tr('<b>Appearance:</b> theme, background (plain, ESD mat, wooden desk, workshop cutting mat, graph paper; in 2D and 3D), resistor color bands or printed values, glow round lit LEDs, size and speed of the current dots.')}</li>
        <li>{@html tr('<b>View:</b> 2D, 3D or schematic, 3D quality (lower is faster on a slow computer), shadows, the components panel. Restore defaults puts everything back.')}</li>
      </ul>
    </details>
    <details>
      <summary>{tr('Keyboard shortcuts')}</summary>
      <dl class="keys">
        <dt>{tr('R / Del / C')}</dt><dd>{tr('rotate / delete / wire color')}</dd>
        <dt>F</dt><dd>{tr('mirror a symbol (schematic)')}</dd>
        <dt>0–9 . V A k ↵</dt><dd>{tr('keypad of the selected power supply or generator')}</dd>
        <dt>{tr('Arrows')}</dt><dd>{tr('move the selected part')}</dd>
        <dt>{tr('Enter')}</dt><dd>{tr('edit the selected part')}</dd>
        <dt>{tr('Esc')}</dt><dd>{tr('cancel, deselect')}</dd>
        <dt>{tr('Ctrl+Z / Ctrl+Y')}</dt><dd>{tr('undo / redo (also Ctrl+Shift+Z)')}</dd>
        <dt>{tr('Ctrl+S / Ctrl+O')}</dt><dd>{tr('save / open')}</dd>
        <dt>V / P</dt><dd>{tr('2D ↔ 3D / breadboard ↔ schematic')}</dd>
        <dt>{tr('Space')}</dt><dd>{tr('pause / run')}</dd>
        <dt>1–6, L</dt><dd>{tr('overlays (L = voltage and logic levels)')}</dd>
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
