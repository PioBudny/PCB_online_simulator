// Ready-made circuits with a microcontroller board and something it talks to: a shift register on SPI, thermometers on
// 1-Wire, another board on the serial port, a servo and the sensors. Each is made for the boards in the same way;
// their programs are parts/programs.ts and samples/arduino.
import type { Circuit, PartInst, Wire } from './circuit';
import { BEHIND } from './place';
import { join, jumper, ledStage, long, nano, nanoFive, nanoGround, nucleo, nucleoGround, part, pico, picoGround, wire, type Pico } from './examples-mcu';

export type Board = 'nano' | Pico | 'nucleo';
type Piece = { parts: PartInst[]; wires: Wire[] };
const wires = (...w: Wire[]): Piece => ({ parts: [], wires: w });
const mix = (...p: Piece[]): Piece => ({ parts: p.flatMap((x) => x.parts), wires: p.flatMap((x) => x.wires) });
const isPico = (b: Board): b is Pico => b === 'pico' || b === 'pico2';
const boardOf = (b: Board, program: string) => (b === 'nano' ? nano(program) : isPico(b) ? pico(program, b) : nucleo(program));

/** Columns of the pins that the circuits here use: on the top side of the Nano and the Picos. */
const TOP: Record<string, number> = { d11: 3, d10: 4, d9: 5, d3: 11, d2: 12, gp22: 12, gp19: 16, gp18: 17, gp17: 19, gp16: 20 };
/** A wire from a pin of the board to a hole. */
const from = (b: Board, id: string, pin: string, x: number, y: number, color: string): Wire => {
  if (b === 'nucleo') return jumper(id, pin, x, y, color);
  const bottom: Record<string, number> = { d13: 2, a0: 5, a4: 9, a5: 10, '3v3': 3, '5v': 13, gp4: 6, gp5: 7, gp15: 20 };
  return pin in TOP ? wire(id, TOP[pin], 3, x, y, color) : wire(id, bottom[pin], isPico(b) || pin !== 'a0' ? 14 : 13, x, y, color);
};

/** Supply on all four rails: + is 5 V from the Nano, 3.3 V from the others. `x`: a free column. */
const rails = (b: Board, x: number): Piece =>
  b === 'nano' ? mix(nanoFive, nanoGround, wires(wire('v6', x, 16, x, 0, 'red')))
    : isPico(b) ? mix(picoGround, wires(wire('p3', 5, 3, 5, 0, 'red'), wire('pg2', 18, 3, 17, 1, 'black'), wire('p4', x, 0, x, 16, 'red')))
      : mix(nucleoGround, wires(jumper('uv', '3v3', 4, 0, 'red'), wire('v6', x, 0, x, 16, 'red'), wire('g6', x - 2, 1, x - 2, 17, 'black')));

// ---- SPI: a 74HC595 with 8 LEDs in the bottom half of a long board ----
const [CHIP, FIRST] = [23, 34];
export const spi595 = (b: Board): Circuit => {
  const [mosi, sck, latch] = b === 'nano' ? ['d11', 'd13', 'd10'] : isPico(b) ? ['gp19', 'gp18', 'gp17'] : ['d4', 'd3', 'd6'];
  const colors = ['purple', 'blue', 'green', 'white', 'gray', 'brown', 'orange', 'purple'];
  // Pins 16 to 9 are over columns CHIP … CHIP + 7, QB … QH and GND (pins 1 to 8) under them.
  return long(join(
    { parts: [boardOf(b, 'spi595'), part('ic', '74hc595', CHIP, 10)], wires: [
      from(b, 'ser', mosi, CHIP + 2, 4, 'orange'), from(b, 'clk', sck, CHIP + 5, b === 'nano' ? 4 : 3, 'green'), from(b, 'lat', latch, CHIP + 4, 5, 'blue'),
      wire('cv', CHIP, 3, CHIP, 0, 'red'), wire('clr', CHIP + 6, 3, CHIP + 6, 0, 'red'), wire('oe', CHIP + 3, 3, CHIP + 3, 1, 'black'), wire('cg', CHIP + 7, 14, CHIP + 8, 17, 'black'),
    ] },
    ...Array.from({ length: 8 }, (_, k): Piece => {
      const x = FIRST + 3 * (7 - k); // the first output farthest away: the wires arch over each other, none crosses
      return {
        parts: [part(`d${k}`, 'led', x, 10, { color: k % 2 ? 'yellow' : 'red' }), part(`r${k}`, 'resistor', x + 1, 13, { resistance: 330 }, 1)],
        wires: [k ? wire(`q${k}`, CHIP + k - 1, 11 + ((k - 1) % 3), x, 11 + ((k + 1) % 3), colors[k]) : wire('q0', CHIP + 1, 5, x, 11, colors[0])],
      };
    }),
    rails(b, CHIP - 1),
  ));
};

// ---- 1-Wire: two thermometers and the pull-up resistor ----
export const oneWire = (b: Board): Circuit => join(
  {
    parts: [boardOf(b, 'onewire'), part('t1', 'ds18b20', 21, 10, { temp: 21 }), part('t2', 'ds18b20', 26, 10, { temp: 36.5 }), part('r', 'resistor', 22, 12, { resistance: 4700 }, 1)],
    wires: [
      from(b, 'dq', isPico(b) ? 'gp22' : 'd2', 27, 13, 'orange'), wire('d2', 22, 11, 27, 11, 'orange'),
      ...[21, 26].flatMap((x) => [wire(`g${x}`, x, 14, x, 17, 'black'), wire(`v${x}`, x + 2, 14, x + 2, 16, 'red')]),
    ],
  },
  rails(b, 25),
);

// ---- The serial port between two boards ----
/** A Nano sends the position of a potentiometer, a Pico (27 columns to the right) sets the brightness of an LED by it. */
export const nanoToPico = (): Circuit => {
  const p = pico('uart_led', 'pico');
  return long(join(
    {
      parts: [nano('uart_send'), { ...p, x: 28 }, part('pot', 'potentiometer', 19, 10, { rTotal: 10000, position: 0.5 }), part('ra', 'resistor', 16, 3, { resistance: 10000 }), part('rb', 'resistor', 20, 5, { resistance: 20000 })],
      wires: [
        wire('wa0', 5, 13, 20, 13, 'purple'), wire('pp', 19, 14, 19, 16, 'red'), wire('pn', 21, 14, 21, 17, 'black'),
        wire('tx', 20, 6, 29, 14, 'orange'), wire('rg', 24, 4, 25, 1, 'black'),
        wire('pg1', 45, 14, 45, 17, 'black'), wire('w15', 47, 14, 50, 14, 'blue'),
      ],
    },
    ledStage('1', 50, false, 'yellow'), nanoFive, nanoGround, wires(wire('gg', 26, 1, 26, 17, 'black')),
  ));
};
/** A button on a Pico 2 switches the LED of a NUCLEO, which answers. */
export const picoToNucleo = (): Circuit => join(
  {
    parts: [pico('uart_button', 'pico2'), { ...nucleo('uart_answer') }, part('s', 'button', 21, 7)],
    wires: [
      wire('w14', 19, 14, 21, 14, 'orange'), wire('ws', 23, 3, 23, 1, 'black'), wire('pg2', 18, 3, 17, 1, 'black'),
      jumper('rx', 'd2', 1, 14, 'green'), jumper('tx', 'd8', 2, 14, 'blue'), jumper('ug', 'gnd', 22, 1, 'black'), jumper('w9', 'd9', 24, 3, 'purple'),
    ],
  },
  ledStage('1', 24, true, 'green'),
);

// ---- Servo: behind the board, or before it when the NUCLEO is there ----
export const servoKnob = (b: Board, model = 'SG90'): Circuit => {
  const at = b === 'nucleo' ? part('servo', 'servo', 4, 37, { model }) : part('servo', 'servo', 16, BEHIND, { model });
  const plug = (id: string, pin: string, x: number, y: number, color: string): Wire => ({ id, a: { x: 0, y: 0, on: `servo.${pin}` }, b: { x, y }, color });
  const pot = part('pot', 'potentiometer', 24, 7, { rTotal: 10000, position: 0.5 });
  const potGround = wire('pn', 26, 3, 26, 1, 'black');
  if (b === 'nano') return join(
    { parts: [nano('servo'), at, pot], wires: [plug('sg', 'gnd', 16, 1, 'brown'), plug('sv', 'vcc', 17, 0, 'red'), plug('ss', 'sig', 5, 3, 'orange'),
      wire('v6', 13, 14, 19, 0, 'red'), wire('pp', 24, 3, 25, 0, 'red'), potGround, wire('pw', 5, 13, 25, 6 - 2, 'purple')] },
    nanoGround,
  );
  if (isPico(b)) return join(
    { parts: [pico('servo', b), at, pot], wires: [plug('sg', 'gnd', 16, 1, 'brown'), plug('sv', 'vcc', 17, 0, 'red'), plug('ss', 'sig', 20, 3, 'orange'),
      wire('p5', 1, 3, 1, 0, 'red'), wire('pp', 24, 3, 5, 3, 'red'), wire('pw', 25, 4, 10, 4, 'purple'), potGround, wire('pg2', 18, 3, 19, 1, 'black')] },
  );
  return join({ parts: [nucleo('servo'), at, pot], wires: [
    jumper('u5', '5v', 3, 16, 'red'), jumper('ug2', 'gnd2', 2, 17, 'black'), jumper('u9', 'd9', 7, 10, 'orange'),
    plug('sg', 'gnd', 4, 17, 'brown'), plug('sv', 'vcc', 5, 16, 'red'), plug('ss', 'sig', 7, 14, 'orange'),
    jumper('up', '3v3', 24, 3, 'red'), jumper('ua', 'a0', 25, 3, 'purple'), potGround,
  ] }, nucleoGround);
};

// ---- Sensors ----
/** The distance sensor stands at the right end, an LED lights when something is near. */
export const distance = (b: Board): Circuit => {
  const x = isPico(b) ? 30 : 21;
  const sensor = part('dist', 'hcsr04', x, 14, { model: b === 'nano' ? 'HC-SR04' : 'HC-SR04P' });
  const [trig, echo] = b === 'nano' ? ['d9', 'd10'] : isPico(b) ? ['gp17', 'gp16'] : ['d7', 'd8'];
  const signals = wires(from(b, 'st', trig, x + 1, 10, 'orange'), from(b, 'se', echo, x + 2, 10, 'green'));
  if (b === 'nano') return join(
    { parts: [nano('distance'), sensor], wires: [wire('v5', 13, 14, x, 12, 'red'), wire('sg', 15, 14, x + 3, 12, 'black'), wire('ng1', 13, 3, 13, 1, 'black'), wire('w3', 11, 3, 17, 3, 'blue')] },
    signals, ledStage('1', 17, true, 'red'),
  );
  if (isPico(b)) return long(join(
    { parts: [pico('distance', b), sensor], wires: [wire('v3', 5, 3, x, 11, 'red'), wire('sg', 18, 14, x + 3, 11, 'black'), wire('pg2', 18, 3, 17, 1, 'black'), wire('w15', 20, 13, 23, 4, 'blue')] },
    signals, ledStage('1', 23, true, 'red'),
  ));
  return join(
    { parts: [nucleo('distance'), sensor], wires: [jumper('v3', '3v3', x, 11, 'red'), jumper('sg', 'gnd2', x + 3, 11, 'black'), jumper('w9', 'd9', 8, 3, 'blue')] },
    signals, ledStage('1', 8, true, 'red'), nucleoGround,
  );
};
export const humidity = (b: Board): Circuit => join(
  { parts: [boardOf(b, 'dht'), part('dht', 'dht_module', 25, 12, { model: 'DHT22', temp: 21.5, humidity: 45 })], wires: [
    from(b, 'dq', isPico(b) ? 'gp22' : 'd2', 26, 10, 'orange'), wire('dv', 25, 10, 25, 0, 'red'), wire('dg', 27, 10, 28, 1, 'black'),
  ] },
  rails(b, 22),
);
export const pressure = (b: Board, type: 'bmp280' | 'bme280' = 'bmp280'): Circuit => {
  const x = 23, sensor = part('bmp', type, x, 14);
  const [sda, scl, ground] = b === 'nano' ? ['a4', 'a5', wire('sg', 15, 14, x + 1, 11, 'black')] : isPico(b) ? ['gp4', 'gp5', wire('sg', 18, 14, x + 1, 11, 'black')] : ['d14', 'd15', jumper('sg', 'gnd', x + 1, 11, 'black')];
  const plus = isPico(b) ? wire('v3', 5, 3, x, 10, 'red') : from(b, 'v3', '3v3', x, 10, 'red');
  return join({ parts: [boardOf(b, type), sensor], wires: [plus, ground, from(b, 'sc', scl, x + 2, 12, 'green'), from(b, 'sd', sda, x + 3, 12, 'blue')] });
};
export const motion = (b: Board): Circuit => {
  const x = 24;
  if (b === 'nano') return join(
    { parts: [nano('motion'), part('pir', 'pir', x, 14)], wires: [wire('v5', 13, 14, x, 12, 'red'), wire('sg', 15, 14, x + 2, 12, 'black'), from(b, 'so', 'd2', x + 1, 11, 'orange'), wire('ng1', 13, 3, 13, 1, 'black'), wire('w3', 11, 3, 17, 3, 'blue')] },
    ledStage('1', 17, true, 'red'),
  );
  if (isPico(b)) return join(
    { parts: [pico('motion', b), part('pir', 'pir', x, 14, { model: 'AM312' })], wires: [wire('v3', 5, 3, x, 12, 'red'), wire('sg', 18, 14, x + 2, 12, 'black'), from(b, 'so', 'gp16', x + 1, 11, 'orange'), wire('pg2', 18, 3, 17, 1, 'black'), wire('w15', 20, 13, 22, 4, 'blue')] },
    ledStage('1', 22, true, 'red'),
  );
  return join(
    { parts: [nucleo('motion'), part('pir', 'pir', x, 14)], wires: [jumper('v5', '5v', x, 12, 'red'), jumper('sg', 'gnd2', x + 2, 12, 'black'), jumper('so', 'd8', x + 1, 11, 'orange'), jumper('w9', 'd9', 8, 3, 'blue')] },
    ledStage('1', 8, true, 'red'), nucleoGround,
  );
};

/** For the Circuits menu, by board. */
export const BUS_EXAMPLES: Record<Board, { name: string; circuit: () => Circuit }[]> = {
  nano: [
    { name: 'Arduino Nano: 74HC595 and 8 LEDs (SPI)', circuit: () => spi595('nano') },
    { name: 'Arduino Nano: two DS18B20 thermometers (1-Wire)', circuit: () => oneWire('nano') },
    { name: 'Arduino Nano and Raspberry Pi Pico: one dims the LED of the other (UART)', circuit: nanoToPico },
    { name: 'Arduino Nano: potentiometer turns a servo (D9)', circuit: () => servoKnob('nano') },
    { name: 'Arduino Nano: distance sensor HC-SR04 (D9, D10)', circuit: () => distance('nano') },
    { name: 'Arduino Nano: temperature and humidity, DHT22 (D2)', circuit: () => humidity('nano') },
    { name: 'Arduino Nano: pressure and temperature, BMP280 (I²C)', circuit: () => pressure('nano') },
    { name: 'Arduino Nano: pressure, temperature and humidity, BME280 (I²C)', circuit: () => pressure('nano', 'bme280') },
    { name: 'Arduino Nano: motion sensor lights an LED (D2, D3)', circuit: () => motion('nano') },
  ],
  pico: [
    { name: 'Raspberry Pi Pico: 74HC595 and 8 LEDs (SPI)', circuit: () => spi595('pico') },
    { name: 'Raspberry Pi Pico: two DS18B20 thermometers (1-Wire)', circuit: () => oneWire('pico') },
    { name: 'Raspberry Pi Pico: potentiometer turns a servo (GP16 PWM)', circuit: () => servoKnob('pico') },
    { name: 'Raspberry Pi Pico: distance sensor HC-SR04P (GP17, GP16)', circuit: () => distance('pico') },
    { name: 'Raspberry Pi Pico: temperature and humidity, DHT22 (GP22)', circuit: () => humidity('pico') },
    { name: 'Raspberry Pi Pico: pressure and temperature, BMP280 (I²C)', circuit: () => pressure('pico') },
    { name: 'Raspberry Pi Pico: pressure, temperature and humidity, BME280 (I²C)', circuit: () => pressure('pico', 'bme280') },
    { name: 'Raspberry Pi Pico: motion sensor lights an LED (GP16, GP15)', circuit: () => motion('pico') },
  ],
  pico2: [
    { name: 'Raspberry Pi Pico 2: 74HC595 and 8 LEDs (SPI)', circuit: () => spi595('pico2') },
    { name: 'Raspberry Pi Pico 2: two DS18B20 thermometers (1-Wire)', circuit: () => oneWire('pico2') },
    { name: 'Raspberry Pi Pico 2 and STM32 NUCLEO-G0B1RE: a button switches the LED of the other board (UART)', circuit: picoToNucleo },
    { name: 'Raspberry Pi Pico 2: potentiometer turns a servo (GP16 PWM)', circuit: () => servoKnob('pico2', 'MG996R') },
  ],
  nucleo: [
    { name: 'STM32 NUCLEO-G0B1RE: 74HC595 and 8 LEDs (SPI)', circuit: () => spi595('nucleo') },
    { name: 'STM32 NUCLEO-G0B1RE: two DS18B20 thermometers (1-Wire)', circuit: () => oneWire('nucleo') },
    { name: 'STM32 NUCLEO-G0B1RE: potentiometer turns a servo (D9 PWM)', circuit: () => servoKnob('nucleo') },
    { name: 'STM32 NUCLEO-G0B1RE: distance sensor HC-SR04P (D7, D8)', circuit: () => distance('nucleo') },
    { name: 'STM32 NUCLEO-G0B1RE: temperature and humidity, DHT22 (D2)', circuit: () => humidity('nucleo') },
    { name: 'STM32 NUCLEO-G0B1RE: pressure and temperature, BMP280 (I²C)', circuit: () => pressure('nucleo') },
    { name: 'STM32 NUCLEO-G0B1RE: motion sensor lights an LED (D8, D9)', circuit: () => motion('nucleo') },
  ],
};
