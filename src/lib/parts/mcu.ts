import { METAL, leg, type PartDef, type Params, type SimElement, type Solid, type View } from './types';
import { chipIcon } from './dip';
import { PAINT, paintPcb, pcbSvg, type Pcb, type PcbColors } from './pcb';
import { NANO_PCB } from './pcb-nano';
import { PICO_PCB } from './pcb-pico';
import { PICO2_PCB } from './pcb-pico2';
import { PICO2_COPPER } from './pcb-pico2-copper';
import { NUCLEO_BUSES, PICO_BUSES } from './programs';
import ARDUINO from '../arduino-examples';

// Microcontroller boards that plug into the breadboard. The engine runs their firmware (see ../mcu.ts): the Arduino
// Nano its compiled program (Intel HEX, parameter `hex`), the Raspberry Pi Pico and Pico 2 a MicroPython program (`script`).
// Both lie with the USB connector on the left and straddle the center channel: the Nano's rows are 6 pitches apart
// (rows d and h), the Picos' 7 (rows c and h). Pin ids are the engine's.

/** Engine pins of each board, in the order the part lists them. */
export const MCU_PINS: Record<string, string[]> = {
  arduino_nano: [
    'd13', '3v3', 'aref', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', '5v', 'reset2', 'gnd2', 'vin',
    'd12', 'd11', 'd10', 'd9', 'd8', 'd7', 'd6', 'd5', 'd4', 'd3', 'd2', 'gnd', 'reset', 'd0', 'd1',
  ],
  raspberry_pi_pico: [
    'gp0', 'gp1', 'gnd', 'gp2', 'gp3', 'gp4', 'gp5', 'gnd2', 'gp6', 'gp7', 'gp8', 'gp9', 'gnd3', 'gp10', 'gp11', 'gp12', 'gp13', 'gnd4', 'gp14', 'gp15',
    'vbus', 'vsys', 'gnd5', '3v3_en', '3v3', 'adc_vref', 'gp28', 'agnd', 'gp27', 'gp26', 'run', 'gp22', 'gnd6', 'gp21', 'gp20', 'gp19', 'gp18', 'gnd7', 'gp17', 'gp16',
  ],
};
// The Pico 2 has the Pico's pins.
MCU_PINS.raspberry_pi_pico2 = MCU_PINS.raspberry_pi_pico;

/** Ready-made programs: name shown in the Program window, source and (Arduino) the compiled HEX. */
export type Example = { id: string; name: string; src: string; hex?: string };
const ARDUINO_NAMES: Record<string, string> = {
  blink: 'Blink (LED on D13)', button: 'Button on D2 lights LED on D3', dimmer: 'Potentiometer on A0 dims LED on D9',
  traffic: 'Traffic lights on D2–D4', serial: 'Serial monitor echo', sos: 'SOS in Morse code (LED on D13)',
  fade: 'Fade an LED in and out (PWM on D9)', c_blink: 'Plain C: blink D13 with registers (no Arduino functions)',
  lcd: 'Character LCD: greeting and seconds', lcd_i2c: 'Character LCD, I²C: voltage on A0', oled: 'OLED display: text and a sine wave',
  spi595: 'SPI: running light with a 74HC595', onewire: '1-Wire: two DS18B20 thermometers', uart_send: 'UART: sends the voltage on A0 to another board',
  servo: 'Servo: a potentiometer sets its angle', distance: 'Distance sensor HC-SR04: an LED lights when something is near', dht: 'DHT22: temperature and humidity',
  ring: 'Ring of addressable LEDs: rainbow (Adafruit_NeoPixel)', stepper: 'Stepper motor 28BYJ-48 (Stepper)', keypad: 'Keypad and LED matrix (Keypad, LedControl)', tft_clock: 'Clock on a color display (ST7735, DS3231)',
  bmp280: 'BMP280: pressure, temperature and altitude (I²C)', motion: 'Motion sensor (PIR) lights an LED',
  bme280: 'BME280: pressure, temperature and humidity (I²C)', sh1106: 'OLED display SH1106: text and a ball (SPI)',
  ir: 'Infrared: an LED sends codes, a receiver gets them (IRremote)',
};
export const ARDUINO_EXAMPLES: Example[] = Object.entries(ARDUINO_NAMES).map(([id, name]) => ({ id, name, ...ARDUINO[id] }));

export const PICO_EXAMPLES: Example[] = [
  {
    id: 'blink', name: 'Blink (LED on GP15)',
    src: `# Blink: the LED on GP15 goes on and off every half second.
# Wire an LED with a 220 ohm resistor from GP15 to GND.
from machine import Pin
import time

led = Pin(15, Pin.OUT)
print("Blink started")
while True:
    led.toggle()
    time.sleep(0.5)
`,
  },
  {
    id: 'sos', name: 'SOS in Morse code (LED on GP15)',
    src: `# SOS in Morse code on the LED on GP15: three short, three long, three short flashes, then a pause.
from machine import Pin
import time

led = Pin(15, Pin.OUT)
UNIT = 0.15   # length of a dot in seconds

def flash(units):
    led.value(1)
    time.sleep(units * UNIT)
    led.value(0)
    time.sleep(UNIT)

while True:
    for name, morse in (("S", "..."), ("O", "---"), ("S", "...")):
        print(name, end="")
        for sign in morse:
            flash(1 if sign == "." else 3)
        time.sleep(2 * UNIT)
    print()
    time.sleep(4 * UNIT)
`,
  },
  {
    id: 'fade', name: 'Fade an LED in and out (PWM on GP15)',
    src: `# Fade: the LED on GP15 slowly gets brighter and darker again, with PWM.
from machine import Pin, PWM
import time

led = PWM(Pin(15))
led.freq(1000)
while True:
    for b in list(range(0, 65536, 2048)) + list(range(65535, -1, -2048)):
        led.duty_u16(b)
        time.sleep(0.02)
`,
  },
  {
    id: 'button', name: 'Button on GP14 lights LED on GP15',
    src: `# Button: while the push button on GP14 is pressed, the LED on GP15 is on.
# The button goes from GP14 to GND; the pin's pull-up keeps it high when released.
from machine import Pin
import time

button = Pin(14, Pin.IN, Pin.PULL_UP)
led = Pin(15, Pin.OUT)
was = False
while True:
    pressed = button.value() == 0
    led.value(pressed)
    if pressed != was:
        print("pressed" if pressed else "released")
        was = pressed
    time.sleep_ms(10)   # 100 looks a second are enough; the processor rests in between
`,
  },
  {
    id: 'dimmer', name: 'Potentiometer on GP26 dims LED on GP15',
    src: `# Dimmer: a potentiometer on GP26 (ADC0) sets the brightness of the LED on GP15 (PWM).
# The potentiometer's ends go to 3V3 and GND, its wiper to GP26.
from machine import Pin, ADC, PWM
import time

pot = ADC(26)
led = PWM(Pin(15))
led.freq(1000)
while True:
    value = pot.read_u16()          # 0 ... 65535
    led.duty_u16(value)
    print("GP26 =", round(value * 3.3 / 65535, 2), "V")
    time.sleep(0.2)
`,
  },
  {
    id: 'traffic', name: 'Traffic lights on GP13–GP15',
    src: `# Traffic lights: red on GP13, yellow on GP14, green on GP15, each LED with a 220 ohm resistor to GND.
from machine import Pin
import time

red, yellow, green = Pin(13, Pin.OUT), Pin(14, Pin.OUT), Pin(15, Pin.OUT)

def light(r, y, g, seconds):
    red.value(r)
    yellow.value(y)
    green.value(g)
    time.sleep(seconds)

while True:
    light(1, 0, 0, 2)    # stop
    light(1, 1, 0, 0.7)  # get ready
    light(0, 0, 1, 2)    # go
    light(0, 1, 0, 0.7)  # slow down
`,
  },
  {
    id: 'serial', name: 'Serial monitor echo',
    src: `# Serial: type a line in the serial monitor and press Send; the board answers with it in capitals.
n = 0
print("Type something and press Send.")
while True:
    text = input()
    n += 1
    print(n, ":", text.upper())
`,
  },
  {
    id: 'oled', name: 'OLED display: text and a sine wave',
    src: `# OLED display (SSD1306, 128 x 64 dots) on I2C: SDA to GP4, SCL to GP5, VCC to 3V3.
from machine import Pin, I2C
from math import sin
import ssd1306, time

i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=400000)
print("Found at:", [hex(a) for a in i2c.scan()])
oled = ssd1306.SSD1306_I2C(128, 64, i2c)   # (128, 32, i2c) for the narrow display

shift = 0
while True:
    oled.fill(0)
    oled.text("Hello, world!", 12, 2)
    oled.rect(0, 14, 128, 50, 1)
    for x in range(2, 126):
        oled.pixel(x, int(39 - 20 * sin((x + shift) * 0.1)), 1)
    oled.show()
    shift += 4
    time.sleep_ms(100)   # the processor rests between the pictures
`,
  },
  {
    id: 'lcd', name: 'Character LCD: greeting and seconds',
    src: `# Character LCD with 4 data wires: RS to GP15, E to GP14, D4-D7 to GP13, GP12, GP11, GP10.
# The display runs on 5 V (VBUS); it only listens (R/W on GND), so the 3.3 V pins are safe.
from machine import Pin
from gpio_lcd import GpioLcd
import time

lcd = GpioLcd(rs_pin=Pin(15), enable_pin=Pin(14), d4_pin=Pin(13), d5_pin=Pin(12), d6_pin=Pin(11), d7_pin=Pin(10),
              num_lines=2, num_columns=16)
lcd.custom_char(0, [0b00000, 0b01010, 0b11111, 0b11111, 0b01110, 0b00100, 0b00000, 0b00000])
lcd.move_to(1, 0)
lcd.putstr("Hello, world!" + chr(0))
start = time.ticks_ms()
while True:
    lcd.move_to(0, 1)   # first column, second row
    lcd.putstr("Time: %d s" % (time.ticks_diff(time.ticks_ms(), start) // 1000))
    time.sleep(0.1)
`,
  },
  ...PICO_BUSES,
];
/** Programs written for the NUCLEO on their own. */
const OWN = ['oled', 'lcd', ...PICO_BUSES.map((e) => e.id)];

/** The NUCLEO-G0B1RE's programs: the Pico's with the pins of its Arduino header, and one for what is on the board. */
export const NUCLEO_EXAMPLES: Example[] = [
  {
    id: 'onboard', name: 'Blue button changes the blinking of LED LD4 (nothing to wire)',
    src: `# On the board itself: the green LED LD4 (D13) blinks; each press of the blue button B1 makes it faster.
from machine import Pin
import time

led = Pin("D13", Pin.OUT)
button = Pin("PC13", Pin.IN)   # low while pressed
delays = [500, 200, 80]
speed = 0

def pressed(pin):
    global speed
    speed = (speed + 1) % len(delays)
    print("speed", speed + 1)

button.irq(pressed, Pin.IRQ_FALLING)
print("Click the blue button on the board.")
while True:
    led.value(not led.value())
    time.sleep_ms(delays[speed])
`,
  },
  ...PICO_EXAMPLES.filter((e) => !OWN.includes(e.id)).map(({ id, name, src }) => {
    const to = (s: string) => s.replace(/GP26 \(ADC0\)/g, 'A0').replace(/GP26/g, 'A0').replace(/ADC\(26\)/g, 'ADC("A0")')
      .replace(/GP(1[345])/g, (_, n) => `D${+n - 6}`).replace(/Pin\((1[345])/g, (_, n) => `Pin("D${+n - 6}"`)
      .replace('led.toggle()', 'led.value(not led.value())'); // (the STM32's Pin has no toggle())
    return { id, name: to(name), src: to(src) };
  }),
  {
    id: 'oled', name: 'OLED display: text and a sine wave',
    src: PICO_EXAMPLES.find((e) => e.id === 'oled')!.src.replace('SDA to GP4, SCL to GP5', 'SDA to D14, SCL to D15').replace('I2C(0, sda=Pin(4), scl=Pin(5), freq=400000)', 'I2C(1, freq=400000)   # bus 1: SCL on D15 (PB8), SDA on D14 (PB9)'),
  },
  {
    id: 'lcd_i2c', name: 'Character LCD, I²C: voltage on A0',
    src: `# Character LCD with an I2C backpack: SDA to D14, SCL to D15, VCC to 5V.
from machine import Pin, I2C, ADC
from i2c_lcd import I2cLcd
import time

i2c = I2C(1)                       # bus 1: SCL on D15 (PB8), SDA on D14 (PB9)
lcd = I2cLcd(i2c, 0x27, 2, 16)     # address (or 0x3F), rows, columns
knob = ADC("A0")
lcd.putstr("Knob on A0:")
while True:
    volts = knob.read_u16() * 3.3 / 65535
    bar = round(volts / 3.3 * 8)
    lcd.move_to(0, 1)
    lcd.putstr("%.2f V  " % volts + chr(255) * bar + "." * (8 - bar))
    time.sleep(0.1)
`,
  },
  ...NUCLEO_BUSES,
];

const PCB_NANO = '#14589e';
const PCB_PICO = '#1f7a3e';
export const GOLD = '#d8b45a';
export const SOLDER = '#c3c6cb';
export const CHIP = '#19191b';
/** Longest program text kept in a circuit (characters). */
export const MAX_PROGRAM = 60000;

/** A pin's tip text: what the pin is, from its id. */
function nanoPin(id: string): [string, string] {
  if (/^d\d+$/.test(id)) {
    const n = +id.slice(1);
    const extra = [3, 5, 6, 9, 10, 11].includes(n) ? ', PWM (analogWrite)' : n === 0 ? ', RX (serial in)' : n === 1 ? ', TX (serial out)' : n === 13 ? ', on-board LED "L"' : '';
    return [`D${n}`, `digital pin ${n}${extra}`];
  }
  if (/^a\d$/.test(id)) return [`A${id[1]}`, +id[1] >= 6 ? 'analog input only (analogRead)' : `analog input (analogRead), also digital pin ${14 + +id[1]}${id === 'a4' ? ', I²C SDA' : id === 'a5' ? ', I²C SCL' : ''}`];
  const fixed: Record<string, [string, string]> = {
    '3v3': ['3V3', '3.3 V out (small loads only)'], aref: ['AREF', 'reference for analog inputs: leave open'], '5v': ['5V', '5 V out from USB (or 5 V in)'],
    reset: ['RST', 'low resets the board'], reset2: ['RST', 'low resets the board'], gnd: ['GND', 'ground (−)'], gnd2: ['GND', 'ground (−)'], vin: ['VIN', '7–12 V in (not needed on USB power)'],
  };
  return fixed[id];
}

function picoPin(id: string): [string, string] {
  if (/^gp\d+$/.test(id)) {
    const n = +id.slice(2);
    const extra = n >= 26 ? `, analog input ADC${n - 26}` : n === 0 ? ', UART0 TX' : n === 1 ? ', UART0 RX' : '';
    return [`GP${n}`, `digital pin ${n}, PWM${extra}`];
  }
  if (/^gnd\d*$/.test(id)) return ['GND', 'ground (−)'];
  const fixed: Record<string, [string, string]> = {
    vbus: ['VBUS', '5 V from USB'], vsys: ['VSYS', 'board supply in, 1.8–5.5 V'], '3v3_en': ['EN', 'low turns the 3.3 V regulator off: leave open'],
    '3v3': ['3V3', '3.3 V out (up to 300 mA)'], adc_vref: ['VREF', 'reference for analog inputs: leave open'], agnd: ['AGND', 'analog ground (−)'],
    run: ['RUN', 'low resets the board'],
  };
  return fixed[id];
}

/** Pins in two rows `gap` pitches apart: the first `n` along the bottom row (left to right), the rest along the
 *  top row (left to right). */
export function rows(ids: string[], n: number, gap: number, name: (id: string) => [string, string]): PartDef['pins'] {
  return ids.map((id, k) => {
    const [label, does] = name(id);
    return { id, x: k < n ? k : k - n, y: k < n ? 0 : -gap, name: `${label}`, does, tag: label };
  });
}

/** A short text drawn with the boards' small print. */
export const print = (x: number, y: number, s: string, size = 0.42, fill = '#fff') =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" text-anchor="middle" dominant-baseline="central" font-family="Arial, Helvetica, sans-serif">${s}</text>`;

export const on = (v: View, pin: string, level: number) => (v.v[pin] ?? 0) > level;

/** A part on the board: a block w × h centered at (x, y), turned by `turn`° (clockwise as seen from above), `tall`
 *  high. `ends`: metal ends (resistors, capacitors); `lamp`: an LED's color when lit, `lit`: whether it is. */
export type Body = { x: number; y: number; w: number; h: number; turn?: number; tall: number; color: string; ends?: boolean; lamp?: string; lit?: boolean };

/** The corners of a w × h rectangle centered at (x, y), turned by `deg`. */
function corners(x: number, y: number, w: number, h: number, deg = 0): [number, number][] {
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  return ([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]] as const).map(([u, v]): [number, number] => [x + u * c - v * s, y + u * s + v * c]);
}

/** The pieces of a body: its middle and, with metal ends, the two ends (a fifth of its length each). */
function pieces(b: Body): { x: number; y: number; w: number; h: number; color: string; up: number }[] {
  if (!b.ends) return [{ ...b, color: b.lit ? b.lamp! : b.color, up: 0 }];
  const along = b.w >= b.h;
  const [len, end] = [Math.max(b.w, b.h), Math.max(b.w, b.h) * 0.2];
  const turn = ((b.turn ?? 0) * Math.PI) / 180;
  const [ux, uy] = along ? [Math.cos(turn), Math.sin(turn)] : [-Math.sin(turn), Math.cos(turn)];
  const cap = (k: number) => ({ x: b.x + ux * k * (len / 2 - end / 2), y: b.y + uy * k * (len / 2 - end / 2), w: along ? end : b.w * 1.04, h: along ? b.h * 1.04 : end, color: SOLDER, up: 0.01 });
  return [{ ...b, w: along ? len - 2 * end : b.w, h: along ? b.h : len - 2 * end, up: 0 }, cap(-1), cap(1)];
}

export const body2d = (b: Body) => pieces(b).map((q) =>
  `<path d="M${corners(q.x, q.y, q.w, q.h, b.turn).map(([x, y]) => `${+x.toFixed(3)} ${+y.toFixed(3)}`).join('L')}Z" fill="${q.color}"/>`).join('');

export const body3d = (b: Body, top: number): Solid[] => pieces(b).map((q): Solid => {
  const glow = b.lamp ? { glow: b.lit ? 1 : 0, lamp: true } : {};
  return b.turn
    ? { prism: corners(q.x, q.y, q.w, q.h, b.turn), z: [top, top + b.tall + q.up], color: q.color, ...glow }
    : { box: [q.w, q.h, b.tall + q.up], at: [q.x, q.y, top + (b.tall + q.up) / 2], color: q.color, ...glow };
});

/** Where a part of the board sits (its pads' extent): center and size. */
export function spot(pcb: Pcb, ref: string) {
  const [, x0, y0, x1, y1] = pcb.parts.find((p) => p[0] === ref)!;
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
}

/** The small resistors (black) and capacitors (tan) of a board, from where their pads are. */
export const passives = (pcb: Pcb): Body[] => pcb.parts.filter((p) => /^[CR]\d/.test(p[0])).map(([ref]) => {
  const s = spot(pcb, ref);
  const short = Math.min(s.w, s.h) * 0.95;
  const [w, h] = s.w >= s.h ? [s.w * 0.92, short] : [short, s.h * 0.92];
  return { x: s.x, y: s.y, w, h, tall: Math.min(0.4, short * 0.75), color: ref[0] === 'C' ? '#b59a6a' : '#1c1c1c', ends: true };
});

/** Header pins seen from above: the tip of each pin in a blob of solder. */
export const pins2d = (pins: PartDef['pins']) =>
  pins.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="0.27" fill="${SOLDER}"/><rect x="${p.x - 0.11}" y="${p.y - 0.11}" width="0.22" height="0.22" fill="#9a9ca0"/>`).join('');

/** 3D: the board stands on its header pins (black plastic under it, pins up through it, soldered on its top). */
export function headers3d(pins: PartDef['pins'], pcb: number, top: number): Solid[] {
  const ys = [...new Set(pins.map((p) => p.y))];
  const xs = pins.map((p) => p.x);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  return [
    ...pins.map((p) => leg(p.x, p.y, pcb + 0.45)),
    ...ys.map((y): Solid => ({ box: [x1 - x0 + 1, 0.95, 0.95], at: [(x0 + x1) / 2, y, 0.5], color: '#151515' })),
    ...pins.map((p): Solid => ({ lathe: [[0.3, 0], [0.26, 0.08], [0.14, 0.16], [0.08, 0.2]], at: [p.x, p.y, top], axis: 'z', color: SOLDER })),
  ];
}

/** 3D: the board itself, its top painted from the design files (`paint`: its painter in PAINT). */
export function board3d(pcb: Pcb, paint: string, color: string, z: number, thick: number): Solid {
  const [x0, y0, x1, y1] = pcb.outline;
  return { box: [x1 - x0, y1 - y0, thick], at: [(x0 + x1) / 2, (y0 + y1) / 2, z + thick / 2], color, paint };
}

/** 3D: a USB socket (metal shell, dark mouth at its outer end x0) lying along x from x0 to x1. */
export function usb(x0: number, x1: number, cy: number, width: number, height: number, top: number): Solid[] {
  const len = x1 - x0;
  return [
    { box: [len, width, height], at: [x0 + len / 2, cy, top + height / 2], round: 0.12, color: METAL },
    { box: [0.08, width * 0.78, height * 0.5], at: [x0 - 0.02, cy, top + height * 0.52], color: '#202226' },
    { box: [0.1, width * 0.45, height * 0.14], at: [x0 + 0.02, cy, top + height * 0.5], color: '#e9e4d6' },
  ];
}

/** 2D: a USB socket seen from above (metal shell, the mouth at x0). */
export const usb2d = (x0: number, x1: number, cy: number, width: number) =>
  `<rect x="${x0}" y="${cy - width / 2}" width="${x1 - x0}" height="${width}" rx="0.12" fill="#c4c8ce" stroke="#7d8187" stroke-width="0.05"/>` +
  `<rect x="${x0}" y="${cy - width * 0.36}" width="0.2" height="${width * 0.72}" fill="#2a2c30"/>`;

// The Nano, from Arduino's design files (pcb-nano.ts). Its parts on top: the ATmega328P turned 45°, the 16 MHz
// resonator, the reset button, four LEDs, the mini USB socket and the ICSP header.
const nanoPins = rows(MCU_PINS.arduino_nano, 15, 6, nanoPin);
const NANO_COLORS: PcbColors = { mask: PCB_NANO, copper: '#2a6fbf', pad: GOLD, drill: '#0b1a2c', silk: '#f2f2ee' };
PAINT.set('nano', (g) => paintPcb(g, NANO_PCB, NANO_COLORS));
const NANO_LEDS: [string, string, string][] = [['TX', '#ff9a2e', '#e3d6b0'], ['RX', '#ff9a2e', '#e3d6b0'], ['PWR', '#3dff6a', '#cde6d0'], ['L', '#ffb000', '#e3d6b0']];
const ICSP = NANO_PCB.holes.filter(([x, y]) => x > 13.5 && y < -1 && y > -5);

function nanoBodies(v: View): Body[] {
  const ic = spot(NANO_PCB, 'IC3');
  const y1 = spot(NANO_PCB, 'Y1');
  const sw = spot(NANO_PCB, 'SW1');
  const lit: Record<string, boolean> = { PWR: on(v, '5v', 4), L: on(v, 'd13', 2.5) };
  return [
    { x: ic.x, y: ic.y, w: 1.97, h: 1.97, turn: 45, tall: 0.35, color: CHIP },
    { x: y1.x, y: y1.y, w: 1.26, h: 0.5, turn: 45, tall: 0.3, color: '#c9bfa6' },
    { x: sw.x, y: sw.y, w: 0.85, h: 1.25, tall: 0.3, color: '#d9dadc' },
    ...NANO_LEDS.map(([ref, lamp, off]): Body => ({ ...spot(NANO_PCB, ref), w: 0.79, h: 0.49, tall: 0.2, color: off, lamp, lit: !!lit[ref] })),
  ];
}

export const nano = {
  type: 'nano',
  name: 'Arduino Nano',
  ref: 'nano',
  words: ['arduino', 'atmega328p', 'microcontroller', 'mikrokontroler', 'programowanie', 'mcu'],
  group: 'Microcontrollers',
  symbol: chipIcon('Nano'),
  pins: nanoPins,
  params: {},
  defaults: { hex: ARDUINO_EXAMPLES[0].hex!, src: ARDUINO_EXAMPLES[0].src, program: 'blink' },
  texts: { hex: 3 * 32768 + 4096, src: MAX_PROGRAM, program: 40, blocks: MAX_PROGRAM },
  program: 'arduino',
  // Powered from its USB port (5 V); the pins drive like the ATmega328P's (about 50 Ω to the 5 V or GND rail).
  // Its 3.3 V comes from the USB chip, which gives 50 mA.
  sim: (p): SimElement[] => [{ kind: 'arduino_nano', pins: MCU_PINS.arduino_nano, params: { hex: String(p.hex ?? ''), vcc: 5, usb_power: 1 } }, { kind: 'bench_psu', pins: ['3v3', 'gnd'], params: { voltage: 3.3, iLimit: 0.05 } }],
  label: (p) => `Arduino Nano${p.program ? ` · ${p.program}` : ''}`,
  detail: () => 'Right-click → Program… to write a sketch or build it from blocks, and to open the serial monitor.',
  box: [-2.1, -6.6, 15.6, 0.6],
  printedPins: true,
  art: {
    '2d': (_p: Params, v: View) => {
      const sw = spot(NANO_PCB, 'SW1');
      return pcbSvg(NANO_PCB, NANO_COLORS) + nanoBodies(v).map(body2d).join('') +
        `<circle cx="${sw.x}" cy="${sw.y}" r="0.3" fill="#f4f4f2" stroke="#9a9a9a" stroke-width="0.04"/>` +
        usb2d(-2.0, 1.6, -3.0, 3.05) +
        `<rect x="13.48" y="-4.48" width="1.96" height="2.96" fill="#141414"/>` +
        ICSP.map(([x, y]) => `<rect x="${x - 0.12}" y="${y - 0.12}" width="0.24" height="0.24" fill="${GOLD}"/>`).join('') +
        pins2d(nanoPins);
    },
    '3d': (_p: Params, v: View) => {
      const z = 1.0;
      const top = z + 0.63;
      const sw = spot(NANO_PCB, 'SW1');
      const ic = spot(NANO_PCB, 'IC3');
      return [
        ...headers3d(nanoPins, z, top),
        board3d(NANO_PCB, 'nano', PCB_NANO, z, 0.63),
        ...nanoBodies(v).flatMap((b) => body3d(b, top)),
        { cyl: [0.3, 0.2], at: [sw.x, sw.y, top + 0.4], axis: 'z', color: '#f4f4f2' },
        { cyl: [0.12, 0.02], at: [ic.x, ic.y - 0.85, top + 0.36], axis: 'z', color: '#2c2c30' },
        ...usb(-2.0, 1.6, -3.0, 3.05, 1.55, top),
        // ICSP header: 2 × 3 gold pins on a black base.
        { box: [1.96, 2.96, 0.5], at: [14.46, -3.0, top + 0.25], color: '#141414' },
        ...ICSP.map(([x, y]): Solid => ({ box: [0.22, 0.22, 1.6], at: [x, y, top + 0.8], color: GOLD })),
      ];
    },
  },
} satisfies PartDef;

// The Pico, from Raspberry Pi's board file (pcb-pico.ts). Its parts on top: the RP2040, the flash chip, the 12 MHz
// crystal, the buck-boost converter and its inductor, BOOTSEL, the LED on GP25 and the micro USB socket. The real
// board has its pin names on the back only: here they are printed next to the pins.
/** 5 V from the USB port on VBUS (its fuse: 0.5 A), and behind the board's Schottky diode on VSYS. */
const PICO_USB: SimElement[] = [
  { kind: 'bench_psu', pins: ['vbus', 'gnd'], params: { voltage: 5, iLimit: 0.5 } },
  { kind: 'schottky_diode', pins: ['vbus', 'vsys'], params: { vf: 0.3 } },
];
const picoPins = rows(MCU_PINS.raspberry_pi_pico, 20, 7, picoPin);
const PICO_COLORS: PcbColors = { mask: PCB_PICO, copper: '#2b8c4b', pad: GOLD, drill: '#0c1f12', silk: '#f2f2ee' };
/** The board data with what it lacks: the header pads and holes, the mounting holes, the board's name and the pin
 *  names (the silkscreen's own pin numbers 1, 2 and 39 left out). */
const PICO_BOARD: Pcb = {
  ...PICO_PCB,
  pads: [...PICO_PCB.pads, ...picoPins.map((p) => [p.x, p.y ? -7.16 : 0.16, 0.63, 0.95, 0, 0])],
  holes: [
    ...picoPins.map((p) => [p.x, p.y, 0.3, 0.2, 0]),
    ...[0.248, 18.75].flatMap((x) => [-1.256, -5.744].map((y) => [x, y, 0.5, 0.41, 0])),
  ],
  texts: [
    ...PICO_PCB.texts.filter(([s]) => !/^\d+$/.test(s)),
    ['Raspberry Pi Pico', 16.1, -4.25, 0.3, 0, 'middle'], ['©2020', 16.1, -3.6, 0.24, 0, 'middle'],
    ...picoPins.map((p): Pcb['texts'][number] => [p.tag ?? '', p.x, p.y ? -6.4 : -0.36, 0.24, 0, 'middle']),
  ],
};
PAINT.set('pico', (g) => paintPcb(g, PICO_BOARD, PICO_COLORS));

function picoBodies(v: View): Body[] {
  const at = (ref: string, w: number, h: number, tall: number, color: string): Body => ({ ...spot(PICO_PCB, ref), w, h, tall, color });
  return [
    at('U1', 2.76, 2.76, 0.35, CHIP), // RP2040, 7 × 7 mm
    at('U3', 1.18, 0.79, 0.22, CHIP), // flash
    at('U2', 0.8, 1.0, 0.3, CHIP), // buck-boost converter
    at('L1', 1.05, 0.86, 0.45, '#3a3a3c'),
    at('X1', 0.95, 1.28, 0.3, METAL),
    at('Q1', 0.8, 0.45, 0.3, CHIP),
    at('D1', 1.1, 0.45, 0.35, CHIP),
    at('SW1', 1.4, 1.1, 0.55, '#ececea'),
    { ...at('D2', 0.32, 0.63, 0.2, '#e8efe2'), lamp: '#7dff7d', lit: !!v.state?.led },
    ...passives(PICO_PCB),
  ];
}

export const pico = {
  type: 'pico',
  name: 'Raspberry Pi Pico',
  ref: 'pico',
  words: ['raspberry', 'rp2040', 'micropython', 'python', 'microcontroller', 'mikrokontroler', 'programowanie', 'mcu'],
  group: 'Microcontrollers',
  symbol: chipIcon('Pico'),
  pins: picoPins,
  params: {},
  defaults: { script: PICO_EXAMPLES[0].src, program: 'blink' },
  texts: { script: MAX_PROGRAM, program: 40, blocks: MAX_PROGRAM },
  program: 'micropython',
  // Powered from its USB port; the pins drive 3.3 V. MicroPython runs the program in `script`.
  sim: (p) => [{ kind: 'raspberry_pi_pico', pins: MCU_PINS.raspberry_pi_pico, params: { script: String(p.script ?? ''), vcc: 3.3, usb_power: 1 } }, ...PICO_USB],
  label: (p) => `Raspberry Pi Pico${p.program ? ` · ${p.program}` : ''}`,
  detail: () => 'Right-click → Program… to write its MicroPython program or build it from blocks, and to open the serial monitor.',
  box: [-1.1, -7.65, 19.55, 0.65],
  printedPins: true,
  art: {
    '2d': (_p: Params, v: View) => {
      const u1 = spot(PICO_PCB, 'U1');
      const sw = spot(PICO_PCB, 'SW1');
      return pcbSvg(PICO_BOARD, PICO_COLORS) + picoBodies(v).map(body2d).join('') +
        print(u1.x, u1.y - 0.35, 'Raspberry Pi', 0.3, '#9a9a9a') + print(u1.x, u1.y + 0.25, 'RP2040', 0.45, '#c9c9c9') +
        `<circle cx="${sw.x}" cy="${sw.y}" r="0.34" fill="#fafaf7" stroke="#bbb" stroke-width="0.04"/>` +
        usb2d(-1.05, 0.95, -3.5, 3.0) + pins2d(picoPins);
    },
    '3d': (_p: Params, v: View) => {
      const z = 1.0;
      const top = z + 0.4;
      const u1 = spot(PICO_PCB, 'U1');
      const sw = spot(PICO_PCB, 'SW1');
      return [
        ...headers3d(picoPins, z, top),
        board3d(PICO_BOARD, 'pico', PCB_PICO, z, 0.4),
        ...picoBodies(v).flatMap((b) => body3d(b, top)),
        { decal: 'RP2040', size: [1.9, 0.5], at: [u1.x, u1.y + 0.3, top + 0.355], color: '#c9c9c9' },
        { decal: 'Raspberry Pi', size: [2.0, 0.34], at: [u1.x, u1.y - 0.4, top + 0.355], color: '#a9a9a9' },
        { cyl: [0.34, 0.25], at: [sw.x, sw.y, top + 0.67], axis: 'z', color: '#f7f7f4' },
        ...usb(-1.05, 0.95, -3.5, 3.0, 1.05, top),
      ];
    },
  },
} satisfies PartDef;

// The Pico 2, from Raspberry Pi's 3D model (pcb-pico2.ts): the same outline and pins as the Pico, other parts and
// silkscreen. Its copper is pcb-pico2-copper.ts. The pin names are again ours.
const pico2Pins = rows(MCU_PINS.raspberry_pi_pico2, 20, 7, picoPin);
const PICO2_BOARD: Pcb = {
  ...PICO2_PCB,
  ...PICO2_COPPER,
  texts: pico2Pins.map((p): Pcb['texts'][number] => [p.tag ?? '', p.x, p.y ? -6.4 : -0.42, 0.24, 0, 'middle']),
};
PAINT.set('pico2', (g) => paintPcb(g, PICO2_BOARD, PICO_COLORS));

/** Its parts' colors by their names in the model; the size and height of each come from the model. */
const PICO2_COLORS: Record<string, string> = {
  rpi_rp2350a: CHIP, winbond_w25q32rvxhjq: CHIP, 'richtek_rt6150b-33gqw': CHIP, 'generic_sot50p160x80-3': CHIP, 'generic_sodfl3517x100': CHIP,
  'bourns_srn2512-2r2mh': '#3a3a3c', 'abracon_aota-b201610s3r3-101-t': '#3a3a3c', 'generic_xtalcc320x250x80-4': METAL, 'toneparts_tp-1221u-k9k5325': '#ececea',
};
const pico2Tall = (ref: string) => PICO2_PCB.parts.find((p) => p[0] === ref)![5] as number;
const PICO2_BUTTON = 'toneparts_tp-1221u-k9k5325';
/** Resistors and capacitors. The turned ones (0603 metric) stand at 45°. */
const PICO2_PASSIVES = PICO2_PCB.parts.filter((p) => /^[CR]\d/.test(p[0])).map((p): Body => {
  const s = spot(PICO2_PCB, p[0]);
  return { ...s, ...(p[6] ? { w: 0.236, h: 0.118, turn: -45 } : {}), tall: p[5] as number, color: p[0][0] === 'C' ? '#b59a6a' : '#1c1c1c', ends: true };
});

function pico2Bodies(v: View): Body[] {
  return [
    ...Object.entries(PICO2_COLORS).map(([ref, color]): Body => ({ ...spot(PICO2_PCB, ref), tall: pico2Tall(ref) * (ref === PICO2_BUTTON ? 0.75 : 1), color })),
    { ...spot(PICO2_PCB, 'avago_qsme-c194'), tall: pico2Tall('avago_qsme-c194'), color: '#e8efe2', lamp: '#7dff7d', lit: !!v.state?.led },
    ...PICO2_PASSIVES,
  ];
}

export const pico2 = {
  type: 'pico2',
  name: 'Raspberry Pi Pico 2',
  ref: 'pico',
  words: ['raspberry', 'rp2350', 'micropython', 'python', 'microcontroller', 'mikrokontroler', 'programowanie', 'mcu'],
  group: 'Microcontrollers',
  symbol: chipIcon('Pico 2'),
  pins: pico2Pins,
  params: {},
  defaults: { script: PICO_EXAMPLES[0].src, program: 'blink' },
  texts: { script: MAX_PROGRAM, program: 40, blocks: MAX_PROGRAM },
  program: 'micropython',
  // Powered from its USB port; the pins drive 3.3 V. MicroPython runs the program in `script`.
  sim: (p) => [{ kind: 'raspberry_pi_pico2', pins: MCU_PINS.raspberry_pi_pico2, params: { script: String(p.script ?? ''), vcc: 3.3, usb_power: 1 } }, ...PICO_USB],
  label: (p) => `Raspberry Pi Pico 2${p.program ? ` · ${p.program}` : ''}`,
  detail: () => 'Right-click → Program… to write its MicroPython program or build it from blocks, and to open the serial monitor.',
  box: [-1.1, -7.65, 19.55, 0.65],
  printedPins: true,
  art: {
    '2d': (_p: Params, v: View) => {
      const u = spot(PICO2_PCB, 'rpi_rp2350a');
      const sw = spot(PICO2_PCB, PICO2_BUTTON);
      return pcbSvg(PICO2_BOARD, PICO_COLORS) + pico2Bodies(v).map(body2d).join('') +
        print(u.x, u.y - 0.35, 'Raspberry Pi', 0.3, '#9a9a9a') + print(u.x, u.y + 0.25, 'RP2350', 0.45, '#c9c9c9') +
        `<rect x="${sw.x - 0.59}" y="${sw.y - 0.44}" width="1.18" height="0.88" rx="0.3" fill="#fafaf7" stroke="#bbb" stroke-width="0.04"/>` +
        usb2d(-1.05, 1.34, -3.5, 3.15) + pins2d(pico2Pins);
    },
    '3d': (_p: Params, v: View) => {
      const z = 1.0;
      const top = z + 0.4;
      const u = spot(PICO2_PCB, 'rpi_rp2350a');
      const sw = spot(PICO2_PCB, PICO2_BUTTON);
      const lid = top + pico2Tall('rpi_rp2350a') + 0.005;
      return [
        ...headers3d(pico2Pins, z, top),
        board3d(PICO2_BOARD, 'pico2', PCB_PICO, z, 0.4),
        ...pico2Bodies(v).flatMap((b) => body3d(b, top)),
        { decal: 'RP2350', size: [1.9, 0.5], at: [u.x, u.y + 0.3, lid], color: '#c9c9c9' },
        { decal: 'Raspberry Pi', size: [2.0, 0.34], at: [u.x, u.y - 0.4, lid], color: '#a9a9a9' },
        { box: [1.18, 0.88, 0.3], at: [sw.x, sw.y, top + 0.86], round: 0.14, color: '#f7f7f4' },
        ...usb(-1.05, 1.34, -3.5, 3.15, 1.07, top),
      ];
    },
  },
} satisfies PartDef;
