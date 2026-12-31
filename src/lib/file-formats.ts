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
  "format": "pcb-project",
  "version": 1,
  "doc": {
    "pcb": {
      "parts": [
        {"id": "BT1", "type": "battery", "x": -5, "y": -3, "rot": 0, "p": {}},
        {"id": "R1", "type": "resistor", "x": 8, "y": 3, "rot": 1, "p": {}},
        {"id": "D1", "type": "led", "x": 6, "y": 7, "rot": 2, "p": {}},
        {"id": "J1", "type": "screw2", "x": 5, "y": 3, "rot": 2, "p": {}}
      ],
      "wires": [
        {"id": "w1", "a": {"x": -1.8, "y": -4.2, "on": "BT1.pos"}, "b": {"x": 5, "y": 3, "on": "J1.1", "pad": true}, "color": "red"},
        {"id": "w2", "a": {"x": -3.8, "y": -4.2, "on": "BT1.neg"}, "b": {"x": 3, "y": 3, "on": "J1.2", "pad": true}, "color": "black"}
      ],
      "pcb": {
        "w": 10,
        "h": 10,
        "layers": 1,
        "tracks": [
          {"id": "t1", "layer": "B", "w": 0.0984, "a": {"x": 6, "y": 7}, "b": {"x": 8, "y": 7}},
          {"id": "t2", "layer": "B", "w": 0.1969, "a": {"x": 8, "y": 3}, "b": {"x": 5, "y": 3}},
          {"id": "t3", "layer": "B", "w": 0.1969, "a": {"x": 5, "y": 7}, "b": {"x": 3, "y": 5}},
          {"id": "t4", "layer": "B", "w": 0.1969, "a": {"x": 3, "y": 5}, "b": {"x": 3, "y": 3}}
        ],
        "vias": [],
        "zones": [
          {"id": "z1", "layer": "B", "net": "n1", "pts": [{"x": 0, "y": 0}, {"x": 10, "y": 0}, {"x": 10, "y": 10}, {"x": 0, "y": 10}]}
        ],
        "nets": [
          {"id": "n1", "name": "GND", "pins": ["D1.k", "J1.2"], "cls": "power"},
          {"id": "n2", "name": "VCC", "pins": ["R1.a", "J1.1"], "cls": "power"},
          {"id": "n3", "name": "N1", "pins": ["D1.a", "R1.b"]}
        ],
        "rules": {"track": 0.25, "power": 0.5, "min": 0.2, "clear": 0.2, "via": 0.8, "drill": 0.4, "ring": 0.15, "edge": 0.5, "holes": 0.25}
      }
    },
    "sch": {
      "parts": [
        {"id": "BT1", "type": "battery", "x": 0, "y": 0, "rot": 0, "p": {}},
        {"id": "R1", "type": "resistor", "x": 0, "y": 0, "rot": 0, "p": {}},
        {"id": "D1", "type": "led", "x": 0, "y": 0, "rot": 0, "p": {}}
      ],
      "wires": [],
      "sch": {
        "at": {"BT1": {"x": 1, "y": 2, "rot": 1}, "R1": {"x": 8, "y": 2, "rot": 0}, "D1": {"x": 17, "y": 2, "rot": 1}},
        "power": [
          {"id": "$1", "kind": "gnd", "name": "GND", "x": 1, "y": 7, "rot": 0},
          {"id": "$2", "kind": "gnd", "name": "GND", "x": 17, "y": 7, "rot": 0}
        ],
        "wires": [
          ["BT1.neg", "$1.p"],
          ["D1.k", "$2.p"],
          ["BT1.pos", "R1.a"],
          ["D1.a", "R1.b"]
        ]
      }
    }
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
    title: 'Saved project',
    ext: ['.pcb.json', '.json'],
    what: 'The board with its parts, tracks, copper areas and cables, and the schematic, as File → Save writes them.',
    how: 'File → Open file… (Ctrl+O) replaces the open project; File → Insert saved project… adds it next to the open one. Dropping it on the page opens it.',
    notes: [
      'x, y and the sizes of copper are in steps of 2.54 mm from the top left corner of the board, the rules in millimetres; "on" joins the end of a cable to a pad or a terminal ("R1.a").',
      'Imported parts used in the project are saved in the file.',
    ],
    example: { file: 'led.pcb.json', does: 'A 9 V battery, a 330 Ω resistor and an LED, as a board and as a schematic.', text: CIRCUIT },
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
