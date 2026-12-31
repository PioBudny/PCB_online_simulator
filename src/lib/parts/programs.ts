// MicroPython programs for the buses (SPI, 1-Wire, serial port, PIO), the servo and the sensors: each written once,
// with the pins it uses on the Picos and on the NUCLEO. (The Arduino ones are samples/arduino/*.ino.)
import type { Example } from './mcu';

/** `pins`: name in the program → [Pico, NUCLEO]; null: not for that board. */
type Program = { id: string; name: string; pins: Record<string, [string, string]>; src: string; only?: 0 | 1 };
const gp = (n: number, d: string): [string, string] => [`${n}`, `"${d}"`];

const PROGRAMS: Program[] = [
  {
    id: 'spi595', name: 'SPI: running light with a 74HC595',
    pins: { LATCH: gp(17, 'D6'), BUS: ['SPI(0, baudrate=1_000_000, sck=Pin(18), mosi=Pin(19), miso=Pin(16))', 'SPI(1, baudrate=1_000_000)'], WIRES: ['GP19 (MOSI) to SER, GP18 (SCK) to SRCLK, GP17 to RCLK', 'D4 (MOSI) to SER, D3 (SCK) to SRCLK, D6 to RCLK'] },
    src: `# SPI: each byte goes to a 74HC595 shift register, whose 8 outputs light the LEDs.
# {WIRES}.
from machine import Pin, SPI
import time

spi = {BUS}
latch = Pin({LATCH}, Pin.OUT, value=0)

def show(byte):
    spi.write(bytes([byte]))   # 8 bits, the highest one first
    latch.value(1)             # the outputs change now
    latch.value(0)

while True:
    for k in list(range(8)) + list(range(6, 0, -1)):
        show(1 << k)
        time.sleep(0.1)
`,
  },
  {
    id: 'onewire', name: '1-Wire: two DS18B20 thermometers',
    pins: { PIN: gp(22, 'D2'), WIRE: ['GP22', 'D2'] },
    src: `# 1-Wire: many DS18B20 thermometers on one wire ({WIRE}), each with its own number.
# The wire needs a 4.7 k resistor to 3V3.
from machine import Pin
import onewire, ds18x20, time

bus = ds18x20.DS18X20(onewire.OneWire(Pin({PIN})))
sensors = bus.scan()
print("Found:", len(sensors))
for s in sensors:
    print(s.hex())
while True:
    bus.convert_temp()
    time.sleep_ms(750)          # the sensors measure
    print("  ".join("%.2f C" % bus.read_temp(s) for s in sensors))
`,
  },
  {
    id: 'uart_led', name: 'UART: brightness of an LED from another board', only: 0,
    pins: {},
    src: `# UART: another board sends numbers from 0 to 1023, one in a line, at 9600 baud; they set the LED on GP15.
# Its TX goes to GP1 (RX), and the two boards share GND. A 5 V board needs a divider: 10 k and 20 k.
from machine import Pin, PWM, UART

uart = UART(0, 9600, tx=Pin(0), rx=Pin(1))
led = PWM(Pin(15))
led.freq(1000)
text = b""
while True:
    if not uart.any():
        continue
    text += uart.read()
    *lines, text = text.split(b"\\n")
    for line in lines:
        try:
            value = int(line)
        except ValueError:      # it began in the middle of a line
            continue
        led.duty_u16(min(65535, value * 64))
        print("got", value)
`,
  },
  {
    id: 'uart_button', name: 'UART: a button switches the LED of another board', only: 0,
    pins: {},
    src: `# UART: each press of the button on GP14 sends a word to the other board, which answers.
# TX is GP0 (to the other board's RX), RX is GP1 (from its TX); the boards share GND.
from machine import Pin, UART
import time

uart = UART(0, 115200, tx=Pin(0), rx=Pin(1))
button = Pin(14, Pin.IN, Pin.PULL_UP)
was = 1
while True:
    time.sleep_ms(20)
    now = button.value()
    if was and not now:
        uart.write("toggle\\n")
    was = now
    if uart.any():
        print(uart.read().decode(), end="")
`,
  },
  {
    id: 'uart_answer', name: 'UART: another board switches the LED, this one answers', only: 1,
    pins: {},
    src: `# UART: the word "toggle" from the other board switches the LED on D9, and this board answers.
# RX is D2 (from the other board's TX), TX is D8 (to its RX); the boards share GND.
from machine import Pin, UART

uart = UART(1, 115200)
led = Pin("D9", Pin.OUT)
while True:
    if uart.any():
        for word in uart.read().split():
            if word == b"toggle":
                led.value(not led.value())
                uart.write("LED is on\\n" if led.value() else "LED is off\\n")
                print("toggle")
`,
  },
  {
    id: 'pio', name: 'PIO: a state machine blinks the LED on GP15', only: 0,
    pins: {},
    src: `# PIO: a state machine of the chip blinks the LED on GP15 by itself; the processor is free for other work.
from machine import Pin
import rp2, time

@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)
def blink():
    wrap_target()
    set(pins, 1)
    set(x, 31)
    label("on")
    nop()               [29]
    jmp(x_dec, "on")
    set(pins, 0)
    set(x, 31)
    label("off")
    nop()               [29]
    jmp(x_dec, "off")
    wrap()

# 2500 instructions a second: on and off for about 0.4 s each.
machine_ = rp2.StateMachine(0, blink, freq=2500, set_base=Pin(15))
machine_.active(1)
n = 0
while True:
    n += 1
    print("the processor counts:", n)
    time.sleep(1)
`,
  },
  {
    id: 'servo', name: 'Servo: a potentiometer sets its angle',
    pins: { PIN: gp(16, 'D9'), SIG: ['GP16', 'D9'], ADC: ['26', '"A0"'], KNOB: ['GP26', 'A0'] },
    src: `# Servo: the potentiometer on {KNOB} sets the angle of the servo on {SIG}.
# The servo listens to pulses, 50 a second: 0.5 ms is 0 degrees, 2.4 ms is 180. It needs 5 V.
from machine import Pin, ADC, PWM
import time

pot = ADC({ADC})
servo = PWM(Pin({PIN}))
servo.freq(50)
while True:
    angle = pot.read_u16() * 180 // 65535
    servo.duty_ns(544_000 + angle * 1_856_000 // 180)
    print("angle", angle)
    time.sleep(0.1)
`,
  },
  {
    id: 'distance', name: 'Distance sensor HC-SR04P: an LED lights when something is near',
    pins: { TRIG: gp(17, 'D7'), ECHO: gp(16, 'D8'), LED: gp(15, 'D9'), T: ['GP17', 'D7'], E: ['GP16', 'D8'], L: ['GP15', 'D9'] },
    src: `# Distance: the HC-SR04P sends a sound and waits for its echo. TRIG to {T}, ECHO to {E}; 3.3 V.
# The LED on {L} lights when something is nearer than 15 cm. (Move the distance in the sensor's window.)
from machine import Pin
from hcsr04 import HCSR04
import time

sensor = HCSR04(trigger_pin={TRIG}, echo_pin={ECHO})
led = Pin({LED}, Pin.OUT)
while True:
    try:
        cm = sensor.distance_cm()
        print("%.1f cm" % cm)
        led.value(cm < 15)
    except OSError:
        print("nothing in range")
        led.value(0)
    time.sleep(0.2)
`,
  },
  {
    id: 'dht', name: 'DHT22: temperature and humidity',
    pins: { PIN: gp(22, 'D2'), WIRE: ['GP22', 'D2'] },
    src: `# DHT22 (or DHT11: change the name below): temperature and humidity on one wire, {WIRE}.
from machine import Pin
import dht, time

sensor = dht.DHT22(Pin({PIN}))
while True:
    time.sleep(2)              # it measures once in two seconds
    try:
        sensor.measure()
        print("%.1f C  %.0f %%" % (sensor.temperature(), sensor.humidity()))
    except OSError:
        print("no answer from the sensor")
`,
  },
  {
    id: 'bmp280', name: 'BMP280: pressure, temperature and altitude (I²C)',
    pins: { BUS: ['I2C(0, sda=Pin(4), scl=Pin(5))', 'I2C(1)'], WIRES: ['SDA to GP4, SCL to GP5', 'SDA to D14, SCL to D15'] },
    src: `# BMP280 on I2C: {WIRES}, VCC to 3V3.
from machine import Pin, I2C
from bmp280 import BMP280
import time

bmp = BMP280({BUS})   # address 0x76; addr=0x77 with SDO at 3V3
while True:
    hpa = bmp.pressure / 100
    altitude = 44330 * (1 - (hpa / 1013.25) ** 0.1903)
    print("%.1f hPa  %.1f C  %.0f m" % (hpa, bmp.temperature, altitude))
    time.sleep(0.5)
`,
  },
  {
    id: 'motion', name: 'Motion sensor (PIR) lights an LED',
    pins: { PIN: gp(16, 'D8'), LED: gp(15, 'D9'), P: ['GP16', 'D8'], L: ['GP15', 'D9'] },
    src: `# Motion: the output of the sensor ({P}) is high while something moves; the LED on {L} shows it.
# Click the sensor to make something move in front of it.
from machine import Pin

sensor = Pin({PIN}, Pin.IN)
led = Pin({LED}, Pin.OUT)
was = 0
while True:
    now = sensor.value()
    led.value(now)
    if now != was:
        print("motion!" if now else "quiet")
        was = now
`,
  },
  {
    id: 'neopixel', name: 'Addressable LEDs: colors run over 8×8',
    pins: { PIN: gp(16, 'D6'), P: ['GP16', 'D6'] },
    src: `# 64 addressable LEDs (WS2812B): DIN to {P}, 5V to VBUS (5 V). Each LED gets its own red, green and blue, 0 to 255.
from machine import Pin
from neopixel import NeoPixel
import time

leds = NeoPixel(Pin({PIN}), 64)

def wheel(k):                  # 0 to 191: round the circle of colors, not too bright
    k %= 192
    if k < 64:
        return (63 - k, k, 0)
    if k < 128:
        return (0, 127 - k, k - 64)
    return (k - 128, 0, 191 - k)

first = 0
while True:
    for k in range(64):
        leds[k] = wheel(first + 12 * (k % 8 + k // 8))
    leds.write()               # sends the colors to the LEDs
    first += 6
    time.sleep_ms(30)
`,
  },
  {
    id: 'tft', name: 'Color display ST7735: shapes and text (SPI)',
    pins: { SPI: ['SPI(0, 20000000, sck=Pin(18), mosi=Pin(19))', 'SPI(1, 20000000)'], CS: gp(17, 'D6'), DC: gp(20, 'D8'), RST: gp(21, 'D9'), WIRES: ['SCK to GP18, SDA to GP19, CS to GP17, A0 to GP20, RES to GP21', 'SCK to D3, SDA to D4, CS to D6, A0 to D8, RES to D9'] },
    src: `# ST7735 color display on SPI: {WIRES}, VCC and LED to 3V3.
from machine import Pin, SPI
from st7735 import ST7735, color
import time

tft = ST7735({SPI}, Pin({CS}), Pin({DC}), Pin({RST}))
WHITE, BACK = color(255, 255, 255), color(0, 0, 40)
tft.fill(BACK)
for k in range(8):             # a strip of all the colors
    tft.fill_rect(16 * k, 0, 16, 12, color(255 * (k >> 2 & 1), 255 * (k >> 1 & 1), 255 * (k & 1)))
tft.text("Hello!", 40, 24, WHITE)
tft.show()                     # sends the whole picture to the display

x, y, dx, dy = 40, 60, 3, 4
while True:
    old = y
    x, y = x + dx, y + dy
    if not 12 < x < 116:
        dx = -dx
    if not 50 < y < 146:
        dy = -dy
    top = min(old, y) - 10     # only the rows where the ball was and is are drawn and sent again: faster
    tft.fill_rect(0, top, 128, 26, BACK)
    tft.ellipse(x, y, 10, 10, color(255, 160, 0), True)
    tft.show(top, 26)
    time.sleep_ms(60)
`,
  },
  {
    id: 'bme280', name: 'BME280: pressure, temperature and humidity (I²C)',
    pins: { BUS: ['I2C(0, sda=Pin(4), scl=Pin(5))', 'I2C(1)'], WIRES: ['SDA to GP4, SCL to GP5', 'SDA to D14, SCL to D15'] },
    src: `# BME280 on I2C: {WIRES}, VCC to 3V3.
from machine import Pin, I2C
from bme280 import BME280
import time

bme = BME280(i2c={BUS})   # address 0x76; address=0x77 with SDO at 3V3
while True:
    print("%.1f hPa  %.1f C  %.0f %%" % (bme.pressure / 100, bme.temperature, bme.humidity))
    time.sleep(0.5)
`,
  },
  {
    id: 'oled_gray', name: 'OLED display SSD1327: 16 shades of gray (SPI)',
    pins: { SPI: ['SPI(0, 20000000, sck=Pin(18), mosi=Pin(19))', 'SPI(1, 20000000)'], CS: gp(17, 'D6'), DC: gp(20, 'D8'), RST: gp(21, 'D9'), WIRES: ['CLK to GP18, DIN to GP19, CS to GP17, DC to GP20, RST to GP21', 'CLK to D3, DIN to D4, CS to D6, DC to D8, RST to D9'] },
    src: `# Waveshare 1.5" OLED (SSD1327, 128 x 128 dots) on SPI: {WIRES}, VCC to 3V3.
from machine import Pin, SPI
from ssd1327 import SSD1327_SPI
import time

oled = SSD1327_SPI(128, 128, {SPI}, Pin({DC}), Pin({RST}), Pin({CS}))
step = 0
while True:
    oled.fill(0)
    oled.text("16 shades", 28, 4, 15)
    for k in range(16):        # a strip of all the shades: 0 is black, 15 the brightest
        oled.fill_rect(8 * k, 18, 8, 16, k)
    for k in range(8):         # rings that move outwards
        r = (8 * k + step) % 64
        oled.ellipse(64, 82, r * 5 // 7, r * 5 // 7, 15 - r // 5)
    oled.show()
    step += 2
    time.sleep_ms(40)
`,
  },
  {
    id: 'oled_rgb', name: 'Color OLED display SSD1351: shapes and text (SPI)',
    pins: { SPI: ['SPI(0, 20000000, sck=Pin(18), mosi=Pin(19))', 'SPI(1, 20000000)'], CS: gp(17, 'D6'), DC: gp(20, 'D8'), RST: gp(21, 'D9'), WIRES: ['CLK to GP18, DIN to GP19, CS to GP17, DC to GP20, RST to GP21', 'CLK to D3, DIN to D4, CS to D6, DC to D8, RST to D9'] },
    src: `# Waveshare 1.5" RGB OLED (SSD1351, 128 x 128 dots) on SPI: {WIRES}, VCC to 3V3.
from machine import Pin, SPI
from ssd1351 import SSD1351, color
import time

oled = SSD1351({SPI}, Pin({CS}), Pin({DC}), Pin({RST}))
oled.fill(0)
oled.text("65536 colors", 16, 4, color(255, 255, 255))
for y in range(48):            # every shade from red to blue, lighter downwards
    for x in range(128):
        oled.pixel(x, 18 + y, color(255 - 2 * x, 5 * y, 2 * x))
oled.show()                    # sends the whole picture to the display

x, dx = 20, 3
while True:
    x += dx
    if not 16 < x < 112:
        dx = -dx
    oled.fill_rect(0, 76, 128, 40, 0)
    oled.ellipse(x, 96, 14, 14, color(255, 160, 0), True)
    oled.ellipse(127 - x, 96, 10, 10, color(0, 200, 120), True)
    oled.show(76, 40)          # only these rows: faster
    time.sleep_ms(40)
`,
  },
];

const list = (board: 0 | 1): Example[] => PROGRAMS.filter((p) => p.only === undefined || p.only === board).map(({ id, name, pins, src }) =>
  ({ id, name, src: src.replace(/\{([A-Z]+)\}/g, (all, k: string) => pins[k]?.[board] ?? all) }));
export const PICO_BUSES = list(0), NUCLEO_BUSES = list(1);
