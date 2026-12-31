// The files the simulator reads, with a small working example of each: shown in Help (components/FileFormats.svelte).
// file-formats.test.ts reads every example with the app's own readers, so the examples cannot go out of date.

export type FileFormat = {
  id: 'circuit' | 'part' | 'spice' | 'hex';
  title: string;
  /** File name endings the menu command takes. */
  ext: string[];
  /** What it is and how to add it. */
  what: string;
  how: string;
  /** Things to know when making such a file. */
  notes: string[];
  example: { file: string; does: string; text: string };
};

const CIRCUIT = `{
  "format": "breadboard-circuit",
  "version": 1,
  "circuit": {
    "parts": [
      { "id": "bat", "type": "battery", "x": -1, "y": -6, "rot": 0, "p": {} },
      { "id": "r", "type": "resistor", "x": 3, "y": 5, "rot": 0, "p": { "resistance": 330 } },
      { "id": "d", "type": "led", "x": 7, "y": 7, "rot": 0, "p": { "color": "green" } }
    ],
    "wires": [
      { "id": "w1", "a": { "x": 0, "y": 0, "on": "bat.pos" }, "b": { "x": 1, "y": 0 }, "color": "red" },
      { "id": "w2", "a": { "x": 0, "y": 0, "on": "bat.neg" }, "b": { "x": 1, "y": 1 }, "color": "black" },
      { "id": "w3", "a": { "x": 2, "y": 0 }, "b": { "x": 3, "y": 3 }, "color": "red" },
      { "id": "w4", "a": { "x": 8, "y": 3 }, "b": { "x": 8, "y": 1 }, "color": "black" }
    ]
  }
}
`;

const PART = `{
  "format": "breadboard-part",
  "version": 1,
  "name": "Voltage divider 1:2",
  "label": "DIV2",
  "description": "Two 10 kΩ resistors: OUT is half of IN.",
  "pins": [
    { "id": "in", "name": "IN", "does": "input voltage" },
    { "id": "out", "name": "OUT", "does": "half of the input" },
    { "id": "gnd", "name": "GND", "does": "ground" }
  ],
  "body": { "preset": "SIP-3", "color": "#234a7a", "text": "DIV2" },
  "symbol": { "preset": "box" },
  "model": {
    "elements": [
      { "kind": "resistor", "pins": ["in", "out"], "params": { "resistance": 10000 } },
      { "kind": "resistor", "pins": ["out", "gnd"], "params": { "resistance": 10000 } }
    ]
  }
}
`;

const SPICE = `* A diode and an amplifier: two parts in one file
.model DFAST D(IS=2.5n RS=0.6 N=1.75)

.param gain=10
.subckt AMP10 in out gnd
Rin  in  gnd 1meg
E1   x   gnd in gnd {gain}
Rout x   out 100
.ends
`;

// sbi DDRB,5 · sbi PORTB,5 · rjmp . : three instructions of an ATmega328P.
const HEX = `:06000000259A2D9AFFCFA6
:00000001FF
`;

export const FILE_FORMATS: FileFormat[] = [
  {
    id: 'circuit',
    title: 'Saved circuit',
    ext: ['.circuit.json', '.json'],
    what: 'A whole breadboard with its parts, wires and scopes, as File → Save writes it.',
    how: 'File → Open file… (Ctrl+O) replaces the open circuit; File → Insert saved circuit… adds it next to the open one. Dropping it on the page opens it.',
    notes: [
      'x and y count holes from the top left hole of the board; "on" joins a wire to a terminal of an instrument or battery.',
      'Imported parts used in the circuit are saved in the file.',
    ],
    example: { file: 'green-led.circuit.json', does: 'A 9 V battery, a 330 Ω resistor and a green LED.', text: CIRCUIT },
  },
  {
    id: 'part',
    title: 'Your own part',
    ext: ['.part.json', '.json'],
    what: 'One component described as data: its pins, body, schematic symbol and what it does. A JSON list […] of them holds several.',
    how: 'File → Import part…, or drop it on the page. The part appears in the Imported group.',
    notes: [
      'body: axial, radial, TO-92, TO-220, DIP-8 (any even number), SIP-3 (any number) or box.',
      'symbol: resistor, capacitor, inductor, diode, zener, schottky, led, npn, pnp, nmos, pmos or box.',
      'model: a list of elements as here, or SPICE text: { "spice": ".model …", "pins": ["a", "k"] }.',
    ],
    example: { file: 'divider.part.json', does: 'A three-pin voltage divider made of two resistors.', text: PART },
  },
  {
    id: 'spice',
    title: 'SPICE model or library',
    ext: ['.lib', '.mod', '.sub', '.cir', '.sp', '.spi', '.spice', '.txt'],
    what: 'Models from a manufacturer or from LTspice, as text. Every .subckt becomes a part, and so does every .model no .subckt uses.',
    how: 'File → Import part…, or drop it on the page (a .txt file only through the menu). If it has .include or .lib lines, select those files together with it.',
    notes: [
      'Models: D, NPN, PNP, NMOS, PMOS, NJF, PJF. In a .subckt: R, C, L, K, V, I, D, Q, M, J, X, E, F, G, H, B, S and W.',
      'After importing, a window lists what the simulation leaves out (such as capacitances of junctions) and what it cannot read.',
      'Transistor pins come out as C B E or D G S: check the real order in the datasheet.',
      'Encrypted models cannot be read. From a .cir netlist only its .model and .subckt are taken, not the circuit.',
    ],
    example: { file: 'my-parts.lib', does: 'A diode (DFAST) and a ×10 amplifier (AMP10).', text: SPICE },
  },
  {
    id: 'hex',
    title: 'Arduino Nano program',
    ext: ['.hex', '.ihx'],
    what: 'A compiled program for the ATmega328P (Intel HEX).',
    how: 'Right-click the Nano → Program… → Load .hex…. In the Arduino IDE make it with Sketch → Export Compiled Binary, and take the file without "bootloader" in its name.',
    notes: ['Source code (.ino, .c, MicroPython .py) has no file button: paste its text into the Program… window.'],
    example: { file: 'd13-on.hex', does: 'The smallest program: turns on the LED at pin D13.', text: HEX },
  },
];
