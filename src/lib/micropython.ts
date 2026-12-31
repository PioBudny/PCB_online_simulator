// Libraries that a MicroPython program can import on the boards here, as if their files were on the board:
// drivers of the displays and sensors. Written for this simulator with the names and functions of the usual ones (ssd1306 of
// micropython-lib, and lcd_api, pico_i2c_lcd and gpio_lcd for character LCDs), so programs run unchanged on real
// boards with those files.

/** What the drivers of OLED displays on SPI share. */
const SPI_PINS = `import time
def _reset(res):
 res.init(res.OUT, value=1)
 time.sleep_ms(1)
 res(0)
 time.sleep_ms(10)
 res(1)
 time.sleep_ms(1)
def _spi(spi, dc, res, cs):
 dc.init(dc.OUT, value=0)
 if cs:
  cs.init(cs.OUT, value=1)
 if res:
  _reset(res)
 return spi, dc, cs
def _send(d, data, buf):
 d.dc(data)
 if d.cs:
  d.cs(0)
 d.spi.write(buf)
 if d.cs:
  d.cs(1)
`;
const SSD1306 = SPI_PINS + `import framebuf
class SSD1306(framebuf.FrameBuffer):
 def __init__(self, width, height, external_vcc=False):
  self.width = width
  self.height = height
  self.external_vcc = external_vcc
  self.pages = height // 8
  self.buffer = bytearray(self.pages * width)
  super().__init__(self.buffer, width, height, framebuf.MONO_VLSB)
  self.init_display()
 def init_display(self):
  for c in (0xae, 0x20, 0, 0x40, 0xa1, 0xa8, self.height - 1, 0xc8, 0xd3, 0, 0xda, 0x02 if self.width > 2 * self.height else 0x12, 0xd5, 0x80, 0xd9, 0x22 if self.external_vcc else 0xf1, 0xdb, 0x30, 0x81, 0xff, 0xa4, 0xa6, 0x8d, 0x10 if self.external_vcc else 0x14, 0xaf):
   self.write_cmd(c)
  self.fill(0)
  self.show()
 def poweroff(self):
  self.write_cmd(0xae)
 def poweron(self):
  self.write_cmd(0xaf)
 def contrast(self, contrast):
  self.write_cmd(0x81)
  self.write_cmd(contrast)
 def invert(self, invert):
  self.write_cmd(0xa6 | (invert & 1))
 def rotate(self, rotate):
  self.write_cmd(0xc0 | ((rotate & 1) << 3))
  self.write_cmd(0xa0 | (rotate & 1))
 def show(self):
  x = (128 - self.width) // 2
  for c in (0x21, x, x + self.width - 1, 0x22, 0, self.pages - 1):
   self.write_cmd(c)
  self.write_data(self.buffer)
class SSD1306_I2C(SSD1306):
 def __init__(self, width, height, i2c, addr=0x3c, external_vcc=False):
  self.i2c = i2c
  self.addr = addr
  self.temp = bytearray(2)
  super().__init__(width, height, external_vcc)
 def write_cmd(self, cmd):
  self.temp[0] = 0x80
  self.temp[1] = cmd
  self.i2c.writeto(self.addr, self.temp)
 def write_data(self, buf):
  self.i2c.writeto(self.addr, b"\\x40" + buf)
class SSD1306_SPI(SSD1306):
 def __init__(self, width, height, spi, dc, res, cs, external_vcc=False):
  self.spi, self.dc, self.cs = _spi(spi, dc, res, cs)
  super().__init__(width, height, external_vcc)
 def write_cmd(self, cmd):
  _send(self, 0, bytes((cmd,)))
 def write_data(self, buf):
  _send(self, 1, buf)
`;
/** SH1106: its memory is 132 columns wide and written page by page. */
const SH1106 = SPI_PINS + `import framebuf
class SH1106(framebuf.FrameBuffer):
 def __init__(self, width, height):
  self.width = width
  self.height = height
  self.pages = height // 8
  self.buffer = bytearray(self.pages * width)
  super().__init__(self.buffer, width, height, framebuf.MONO_VLSB)
  for c in (0xae, 0xd5, 0x80, 0xa8, height - 1, 0xd3, 0, 0x40, 0xad, 0x8b, 0xa1, 0xc8, 0xda, 0x12, 0x81, 0xff, 0xd9, 0x22, 0xdb, 0x35, 0xa4, 0xa6):
   self.write_cmd(c)
  self.show()
  self.write_cmd(0xaf)
 def poweroff(self):
  self.write_cmd(0xae)
 def poweron(self):
  self.write_cmd(0xaf)
 def sleep(self, value):
  self.write_cmd(0xae | (not value))
 def contrast(self, contrast):
  self.write_cmd(0x81)
  self.write_cmd(contrast)
 def invert(self, invert):
  self.write_cmd(0xa6 | (invert & 1))
 def show(self):
  for page in range(self.pages):
   self.write_cmd(0xb0 | page)
   self.write_cmd(0x02)
   self.write_cmd(0x10)
   self.write_data(memoryview(self.buffer)[page * self.width:(page + 1) * self.width])
class SH1106_I2C(SH1106):
 def __init__(self, width, height, i2c, res=None, addr=0x3c):
  self.i2c = i2c
  self.addr = addr
  if res:
   _reset(res)
  super().__init__(width, height)
 def write_cmd(self, cmd):
  self.i2c.writeto(self.addr, bytes((0x80, cmd)))
 def write_data(self, buf):
  self.i2c.writeto(self.addr, b"\\x40" + buf)
class SH1106_SPI(SH1106):
 def __init__(self, width, height, spi, dc, res=None, cs=None):
  self.spi, self.dc, self.cs = _spi(spi, dc, res, cs)
  super().__init__(width, height)
 def write_cmd(self, cmd):
  _send(self, 0, bytes((cmd,)))
 def write_data(self, buf):
  _send(self, 1, buf)
`;
/** SSD1327: 16 shades of gray (0-15). */
const SSD1327 = SPI_PINS + `import framebuf
class SSD1327(framebuf.FrameBuffer):
 def __init__(self, width=128, height=128):
  self.width = width
  self.height = height
  self.buffer = bytearray(width * height // 2)
  super().__init__(self.buffer, width, height, framebuf.GS4_HMSB)
  for c in (0xfd, 0x12, 0xae, 0xa1, 0, 0xa2, 0, 0xa0, 0x51, 0xa8, height - 1, 0xab, 1, 0xb1, 0x51, 0xb3, 1, 0xbc, 8, 0xbe, 7, 0xb6, 1, 0xd5, 0x62, 0x81, 0x7f, 0xa4, 0x2e):
   self.write_cmd(c)
  self.show()
  self.write_cmd(0xaf)
 def poweroff(self):
  self.write_cmd(0xae)
 def poweron(self):
  self.write_cmd(0xaf)
 def contrast(self, contrast):
  self.write_cmd(0x81)
  self.write_cmd(contrast)
 def invert(self, invert):
  self.write_cmd(0xa7 if invert else 0xa4)
 def show(self):
  for c in (0x15, 0, self.width // 2 - 1, 0x75, 0, self.height - 1):
   self.write_cmd(c)
  self.write_data(self.buffer)
class SSD1327_I2C(SSD1327):
 def __init__(self, width, height, i2c, addr=0x3d):
  self.i2c = i2c
  self.addr = addr
  super().__init__(width, height)
 def write_cmd(self, cmd):
  self.i2c.writeto(self.addr, bytes((0x80, cmd)))
 def write_data(self, buf):
  view = memoryview(buf)
  for k in range(0, len(buf), 512):
   self.i2c.writeto(self.addr, b"\\x40" + view[k:k + 512])
class SSD1327_SPI(SSD1327):
 def __init__(self, width, height, spi, dc, res, cs):
  self.spi, self.dc, self.cs = _spi(spi, dc, res, cs)
  super().__init__(width, height)
 def write_cmd(self, cmd):
  _send(self, 0, bytes((cmd,)))
 def write_data(self, buf):
  _send(self, 1, buf)
`;

const LCD_API = `import time
class LcdApi:
 def __init__(self, num_lines, num_columns):
  self.num_lines = min(num_lines, 4)
  self.num_columns = min(num_columns, 40)
  self.cursor_x = 0
  self.cursor_y = 0
  self.implied_newline = False
  self.backlight = True
  self.display_off()
  self.backlight_on()
  self.clear()
  self.hal_write_command(0x06)
  self.hide_cursor()
  self.display_on()
 def clear(self):
  self.hal_write_command(0x01)
  self.hal_sleep_us(2000)
  self.cursor_x = 0
  self.cursor_y = 0
 def show_cursor(self):
  self.hal_write_command(0x0e)
 def hide_cursor(self):
  self.hal_write_command(0x0c)
 def blink_cursor_on(self):
  self.hal_write_command(0x0f)
 def blink_cursor_off(self):
  self.hal_write_command(0x0e)
 def display_on(self):
  self.hal_write_command(0x0c)
 def display_off(self):
  self.hal_write_command(0x08)
 def backlight_on(self):
  self.backlight = True
  self.hal_backlight_on()
 def backlight_off(self):
  self.backlight = False
  self.hal_backlight_off()
 def move_to(self, cursor_x, cursor_y):
  self.cursor_x = cursor_x
  self.cursor_y = cursor_y
  addr = cursor_x & 0x3f
  if cursor_y & 1:
   addr += 0x40
  if cursor_y & 2:
   addr += self.num_columns
  self.hal_write_command(0x80 | addr)
 def putchar(self, char):
  if char == "\\n":
   if self.implied_newline:
    self.implied_newline = False
   else:
    self.cursor_x = self.num_columns
  else:
   self.hal_write_data(ord(char))
   self.cursor_x += 1
   self.implied_newline = False
  if self.cursor_x >= self.num_columns:
   self.cursor_x = 0
   self.cursor_y += 1
   self.implied_newline = char != "\\n"
  if self.cursor_y >= self.num_lines:
   self.cursor_y = 0
  if self.cursor_x == 0:
   self.move_to(self.cursor_x, self.cursor_y)
 def putstr(self, string):
  for char in string:
   self.putchar(char)
 def custom_char(self, location, charmap):
  self.hal_write_command(0x40 | ((location & 7) << 3))
  self.hal_sleep_us(40)
  for i in range(8):
   self.hal_write_data(charmap[i])
   self.hal_sleep_us(40)
  self.move_to(self.cursor_x, self.cursor_y)
 def hal_backlight_on(self):
  pass
 def hal_backlight_off(self):
  pass
 def hal_sleep_us(self, usecs):
  time.sleep_us(usecs)
`;

const I2C_LCD = `import time
from lcd_api import LcdApi
class I2cLcd(LcdApi):
 def __init__(self, i2c, i2c_addr, num_lines, num_columns):
  self.i2c = i2c
  self.i2c_addr = i2c_addr
  self.i2c.writeto(self.i2c_addr, bytes([0]))
  time.sleep_ms(20)
  for wait in (5, 1, 1):
   self.nibble(0x30)
   time.sleep_ms(wait)
  self.nibble(0x20)
  time.sleep_ms(1)
  super().__init__(num_lines, num_columns)
  self.hal_write_command(0x28 if num_lines > 1 else 0x20)
 def nibble(self, b):
  self.i2c.writeto(self.i2c_addr, bytes([b | 4]))
  self.i2c.writeto(self.i2c_addr, bytes([b]))
 def hal_backlight_on(self):
  self.i2c.writeto(self.i2c_addr, bytes([8]))
 def hal_backlight_off(self):
  self.i2c.writeto(self.i2c_addr, bytes([0]))
 def hal_write_command(self, cmd):
  light = self.backlight << 3
  self.nibble(light | (cmd & 0xf0))
  self.nibble(light | ((cmd & 0x0f) << 4))
  if cmd <= 3:
   time.sleep_ms(5)
 def hal_write_data(self, data):
  light = (self.backlight << 3) | 1
  self.nibble(light | (data & 0xf0))
  self.nibble(light | ((data & 0x0f) << 4))
`;

const GPIO_LCD = `import time
from machine import Pin
from lcd_api import LcdApi
class GpioLcd(LcdApi):
 def __init__(self, rs_pin, enable_pin, d0_pin=None, d1_pin=None, d2_pin=None, d3_pin=None, d4_pin=None, d5_pin=None, d6_pin=None, d7_pin=None, rw_pin=None, backlight_pin=None, num_lines=2, num_columns=16):
  self.rs_pin = rs_pin
  self.enable_pin = enable_pin
  self.data = [p for p in (d0_pin, d1_pin, d2_pin, d3_pin, d4_pin, d5_pin, d6_pin, d7_pin) if p is not None]
  self.backlight_pin = backlight_pin
  for p in [rs_pin, enable_pin, rw_pin, backlight_pin] + self.data:
   if p is not None:
    p.init(Pin.OUT, value=0)
  time.sleep_ms(20)
  for wait in (5, 1, 1):
   self.send(0x30)
   time.sleep_ms(wait)
  wide = len(self.data) == 8
  if not wide:
   self.send(0x20)
   time.sleep_ms(1)
  super().__init__(num_lines, num_columns)
  self.hal_write_command((0x30 if wide else 0x20) | (8 if num_lines > 1 else 0))
 def send(self, b):
  n = len(self.data)
  for i in range(n):
   self.data[i].value((b >> (8 - n + i)) & 1)
  self.enable_pin.value(0)
  time.sleep_us(1)
  self.enable_pin.value(1)
  time.sleep_us(1)
  self.enable_pin.value(0)
  time.sleep_us(100)
 def byte(self, b):
  self.send(b)
  if len(self.data) == 4:
   self.send(b << 4)
 def hal_write_command(self, cmd):
  self.rs_pin.value(0)
  self.byte(cmd)
  if cmd <= 3:
   time.sleep_ms(5)
 def hal_write_data(self, data):
  self.rs_pin.value(1)
  self.byte(data)
 def hal_backlight_on(self):
  if self.backlight_pin:
   self.backlight_pin.value(1)
 def hal_backlight_off(self):
  if self.backlight_pin:
   self.backlight_pin.value(0)
`;

// BMP280 on I2C, from the compensation formulas of Bosch's datasheet.
const BMP280 = `import struct, time
class BMP280:
 def __init__(self, i2c, addr=0x76, **kw):
  self.i2c = i2c
  self.addr = addr
  if self._get(0xd0, 1)[0] != 0x58:
   raise OSError('BMP280 not found')
  self.t = struct.unpack('<Hhh', self._get(0x88, 6))
  self.p = struct.unpack('<Hhhhhhhhh', self._get(0x8e, 18))
  self._put(0xf5, 0)
  self._put(0xf4, 0x57)
  time.sleep_ms(50)
 def _get(self, reg, n):
  return self.i2c.readfrom_mem(self.addr, reg, n)
 def _put(self, reg, v):
  self.i2c.writeto_mem(self.addr, reg, bytes([v]))
 def _read(self):
  b = self._get(0xf7, 6)
  t = (b[3] << 16 | b[4] << 8 | b[5]) >> 4
  a = t / 16384 - self.t[0] / 1024
  d = t / 131072 - self.t[0] / 8192
  return (b[0] << 16 | b[1] << 8 | b[2]) >> 4, a * self.t[1] + d * d * self.t[2]
 @property
 def temperature(self):
  return self._read()[1] / 5120
 @property
 def pressure(self):
  raw, fine = self._read()
  c = self.p
  a = fine / 2 - 64000
  b = a * a * c[5] / 32768 + a * c[4] * 2
  b = b / 4 + c[3] * 65536
  a = (c[2] * a * a / 524288 + c[1] * a) / 524288
  a = (1 + a / 32768) * c[0]
  if not a:
   return 0
  p = (1048576 - raw - b / 4096) * 6250 / a
  return p + (c[8] * p * p / 2147483648 + p * c[7] / 32768 + c[6]) / 16
`;
const BME280 = `import struct, time
class BME280:
 def __init__(self, mode=1, address=0x76, i2c=None, addr=None, **kw):
  self.i2c = i2c
  self.addr = addr or address
  if self._get(0xd0, 1)[0] != 0x60:
   raise OSError('BME280 not found')
  self.t = struct.unpack('<Hhh', self._get(0x88, 6))
  self.p = struct.unpack('<Hhhhhhhhh', self._get(0x8e, 18))
  a = self._get(0xe1, 7)
  s12 = lambda v: v - 4096 if v > 2047 else v
  self.h = self._get(0xa1, 1)[0], struct.unpack('<h', a[:2])[0], a[2], s12(a[3] << 4 | a[4] & 15), s12(a[5] << 4 | a[4] >> 4), struct.unpack('b', a[6:])[0]
  self._put(0xf2, 1)
  self._put(0xf5, 0)
  self._put(0xf4, 0x57)
  time.sleep_ms(50)
 def _get(self, reg, n):
  return self.i2c.readfrom_mem(self.addr, reg, n)
 def _put(self, reg, v):
  self.i2c.writeto_mem(self.addr, reg, bytes([v]))
 def _read(self):
  b = self._get(0xf7, 6)
  t = (b[3] << 16 | b[4] << 8 | b[5]) >> 4
  a = t / 16384 - self.t[0] / 1024
  d = t / 131072 - self.t[0] / 8192
  return (b[0] << 16 | b[1] << 8 | b[2]) >> 4, a * self.t[1] + d * d * self.t[2]
 @property
 def temperature(self):
  return self._read()[1] / 5120
 @property
 def pressure(self):
  raw, fine = self._read()
  c = self.p
  a = fine / 2 - 64000
  b = a * a * c[5] / 32768 + a * c[4] * 2
  b = b / 4 + c[3] * 65536
  a = (c[2] * a * a / 524288 + c[1] * a) / 524288
  a = (1 + a / 32768) * c[0]
  if not a:
   return 0
  p = (1048576 - raw - b / 4096) * 6250 / a
  return p + (c[8] * p * p / 2147483648 + p * c[7] / 32768 + c[6]) / 16
 @property
 def humidity(self):
  x = self._read()[1] - 76800
  b = self._get(0xfd, 2)
  h1, h2, h3, h4, h5, h6 = self.h
  h = ((b[0] << 8 | b[1]) - (h4 * 64 + h5 / 16384 * x)) * (h2 / 65536 * (1 + h6 / 67108864 * x * (1 + h3 / 67108864 * x)))
  return max(0, min(100, h * (1 - h1 * h / 524288)))
 def read_compensated_data(self, result=None):
  return self.temperature, self.pressure, self.humidity
 @property
 def values(self):
  return '%.2fC' % self.temperature, '%.2fhPa' % (self.pressure / 100), '%.2f%%' % self.humidity
`;

const HCSR04 = `import time, machine
class HCSR04:
 def __init__(self, trigger_pin, echo_pin, echo_timeout_us=30000):
  self.echo_timeout_us = echo_timeout_us
  self.trigger = machine.Pin(trigger_pin, machine.Pin.OUT, value=0)
  self.echo = machine.Pin(echo_pin, machine.Pin.IN)
 def _send_pulse_and_wait(self):
  self.trigger.value(0)
  time.sleep_us(5)
  self.trigger.value(1)
  time.sleep_us(10)
  self.trigger.value(0)
  t = machine.time_pulse_us(self.echo, 1, self.echo_timeout_us)
  if t < 0:
   raise OSError('Out of range')
  return t
 def distance_mm(self):
  return self._send_pulse_and_wait() * 100 // 582
 def distance_cm(self):
  return self._send_pulse_and_wait() / 2 / 29.1
`;

// (Built into the Picos' MicroPython, not into the NUCLEO's.)
const DS18X20 = `class DS18X20:
 def __init__(self, onewire):
  self.ow = onewire
  self.buf = bytearray(9)
 def scan(self):
  return [rom for rom in self.ow.scan() if rom[0] in (0x10, 0x22, 0x28)]
 def convert_temp(self):
  self.ow.reset(True)
  self.ow.writebyte(self.ow.SKIP_ROM)
  self.ow.writebyte(0x44)
 def read_scratch(self, rom):
  self.ow.reset(True)
  self.ow.select_rom(rom)
  self.ow.writebyte(0xbe)
  self.ow.readinto(self.buf)
  if self.ow.crc8(self.buf):
   raise Exception('CRC error')
  return self.buf
 def write_scratch(self, rom, buf):
  self.ow.reset(True)
  self.ow.select_rom(rom)
  self.ow.writebyte(0x4e)
  self.ow.write(buf)
 def read_temp(self, rom):
  b = self.read_scratch(rom)
  t = b[1] << 8 | b[0]
  if t & 0x8000:
   t -= 65536
  return t / 16
`;

const SDCARD = `import time
class SDCard:
 def __init__(self, spi, cs, baudrate=1320000):
  self.spi = spi
  self.cs = cs
  cs.init(cs.OUT, value=1)
  spi.write(b'\\xff' * 16)
  for _ in range(5):
   if self.cmd(0, 0, 0x95) == 1:
    break
  else:
   raise OSError('no SD card')
  self.cmd(8, 0x1aa, 0x87, 4)
  for _ in range(100):
   self.cmd(55, 0)
   if self.cmd(41, 0x40000000) == 0:
    break
   time.sleep_ms(10)
  else:
   raise OSError('timeout waiting for SD card')
  self.big = self.cmd(58, 0, 0xff, 4)[0] & 0x40
  self.cmd(9, 0, 0xff, 0, False)
  csd = bytearray(16)
  self.block(csd)
  if csd[0] & 0xc0 == 0x40:
   self.sectors = ((csd[8] << 8 | csd[9]) + 1) * 1024
  else:
   c = (csd[6] & 3) << 10 | csd[7] << 2 | csd[8] >> 6
   m = (csd[9] & 3) << 1 | csd[10] >> 7
   self.sectors = (c + 1) * 2 ** (m + 2) * 2 ** (csd[5] & 15) // 512
 def cmd(self, c, arg, crc=0xff, more=0, end=True):
  self.cs(1)
  self.spi.write(b'\\xff')
  self.cs(0)
  self.spi.write(bytes((0xff, 0x40 | c, arg >> 24 & 255, arg >> 16 & 255, arg >> 8 & 255, arg & 255, crc)))
  for _ in range(100):
   r = self.spi.read(1, 0xff)[0]
   if not r & 0x80:
    break
  if more:
   r = self.spi.read(more, 0xff)
  if end:
   self.cs(1)
   self.spi.write(b'\\xff')
  return r
 def block(self, buf):
  for _ in range(10000):
   if self.spi.read(1, 0xff)[0] == 0xfe:
    break
  self.spi.readinto(buf, 0xff)
  self.spi.read(2, 0xff)
  self.cs(1)
  self.spi.write(b'\\xff')
 def readblocks(self, n, buf):
  m = memoryview(buf)
  for k in range(0, len(buf), 512):
   if self.cmd(17, n if self.big else n * 512, 0xff, 0, False):
    raise OSError(5)
   self.block(m[k:k + 512])
   n += 1
 def writeblocks(self, n, buf):
  m = memoryview(buf)
  for k in range(0, len(buf), 512):
   if self.cmd(24, n if self.big else n * 512, 0xff, 0, False):
    raise OSError(5)
   self.spi.write(b'\\xfe')
   self.spi.write(m[k:k + 512])
   self.spi.write(b'\\xff\\xff')
   if self.spi.read(1, 0xff)[0] & 31 != 5:
    raise OSError(5)
   while self.spi.read(1, 0xff)[0] != 0xff:
    pass
   self.cs(1)
   self.spi.write(b'\\xff')
   n += 1
 def ioctl(self, op, arg):
  if op == 4:
   return self.sectors
  if op == 5:
   return 512
  return 0
`;
const ST7735 = `import framebuf, time
def color(r, g, b):
 c = (r & 0xf8) << 8 | (g & 0xfc) << 3 | b >> 3
 return (c & 255) << 8 | c >> 8
class ST7735(framebuf.FrameBuffer):
 def __init__(self, spi, cs, dc, rst=None, width=128, height=160, rotation=0):
  if rotation & 1:
   width, height = height, width
  self.spi, self.cs, self.dc = spi, cs, dc
  self.width, self.height = width, height
  self.buffer = bytearray(width * height * 2)
  super().__init__(self.buffer, width, height, framebuf.RGB565)
  cs.init(cs.OUT, value=1)
  dc.init(dc.OUT, value=0)
  if rst:
   rst.init(rst.OUT, value=1)
   rst(0)
   time.sleep_ms(1)
   rst(1)
   time.sleep_ms(10)
  self.cmd(0x01)
  time.sleep_ms(150)
  self.cmd(0x11)
  time.sleep_ms(120)
  self.cmd(0x3a, b'\\x05')
  self.cmd(0x36, bytes((b'\\xc0\\xa0\\x00\\x60'[rotation & 3],)))
  self.cmd(0x29)
 def cmd(self, c, data=None):
  self.cs(0)
  self.dc(0)
  self.spi.write(bytes((c,)))
  self.dc(1)
  if data:
   self.spi.write(data)
  self.cs(1)
 def show(self, top=0, rows=None):
  top = max(0, top)
  end = min(self.height, top + rows) if rows else self.height
  self.cmd(0x2a, bytes((0, 0, 0, self.width - 1)))
  self.cmd(0x2b, bytes((0, top, 0, end - 1)))
  self.cmd(0x2c, memoryview(self.buffer)[top * self.width * 2:end * self.width * 2])
`;
const SSD1351 = `import framebuf, time
def color(r, g, b):
 c = (r & 0xf8) << 8 | (g & 0xfc) << 3 | b >> 3
 return (c & 255) << 8 | c >> 8
class SSD1351(framebuf.FrameBuffer):
 def __init__(self, spi, cs, dc, rst=None, width=128, height=128, rotation=0):
  if rotation & 1:
   width, height = height, width
  self.spi, self.cs, self.dc = spi, cs, dc
  self.width, self.height = width, height
  self.buffer = bytearray(width * height * 2)
  super().__init__(self.buffer, width, height, framebuf.RGB565)
  cs.init(cs.OUT, value=1)
  dc.init(dc.OUT, value=0)
  if rst:
   rst.init(rst.OUT, value=1)
   rst(0)
   time.sleep_ms(1)
   rst(1)
   time.sleep_ms(10)
  self.turned = rotation & 1
  for c in (b'\\xfd\\x12', b'\\xfd\\xb1', b'\\xae', b'\\xb3\\xf1', b'\\xca\\x7f', b'\\xa1\\x00', b'\\xa2\\x00', b'\\xb5\\x00', b'\\xab\\x01', b'\\xb1\\x32', b'\\xbe\\x05', b'\\xa6', b'\\xc1\\xc8\\x80\\xc8', b'\\xc7\\x0f', b'\\xb4\\xa0\\xb5\\x55', b'\\xb6\\x01'):
   self.cmd(c[0], c[1:])
  self.cmd(0xa0, bytes((b'\\x74\\x77\\x66\\x65'[rotation & 3],)))
  self.cmd(0xaf)
 def cmd(self, c, data=None):
  self.cs(0)
  self.dc(0)
  self.spi.write(bytes((c,)))
  self.dc(1)
  if data:
   self.spi.write(data)
  self.cs(1)
 def show(self, top=0, rows=None):
  top = max(0, top)
  end = min(self.height, top + rows) if rows else self.height
  cols, rows = bytes((0, self.width - 1)), bytes((top, end - 1))
  self.cmd(0x15, rows if self.turned else cols)
  self.cmd(0x75, cols if self.turned else rows)
  self.cmd(0x5c, memoryview(self.buffer)[top * self.width * 2:end * self.width * 2])
`;
const MAX7219 = `import framebuf
class Matrix8x8(framebuf.FrameBuffer):
 def __init__(self, spi, cs, num):
  self.spi, self.cs, self.num = spi, cs, num
  cs.init(cs.OUT, value=1)
  self.buffer = bytearray(8 * num)
  super().__init__(self.buffer, 8 * num, 8, framebuf.MONO_HLSB)
  for c, d in ((12, 0), (15, 0), (11, 7), (9, 0), (12, 1)):
   self.cmd(c, d)
 def cmd(self, c, d):
  self.cs(0)
  self.spi.write(bytes((c, d)) * self.num)
  self.cs(1)
 def brightness(self, v):
  self.cmd(10, v)
 def show(self):
  for y in range(8):
   self.cs(0)
   for m in range(self.num):
    self.spi.write(bytes((y + 1, self.buffer[y * self.num + m])))
   self.cs(1)
`;
const HX711 = `from machine import Pin, disable_irq, enable_irq
import time
class HX711:
 def __init__(self, d_out, pd_sck, gain=128):
  self.dt = d_out if isinstance(d_out, Pin) else Pin(d_out, Pin.IN)
  self.sck = pd_sck if isinstance(pd_sck, Pin) else Pin(pd_sck, Pin.OUT)
  self.dt.init(Pin.IN)
  self.sck.init(Pin.OUT, value=0)
  self.pulses = {128: 25, 32: 26, 64: 27}[gain]
  self.offset = 0
  self.scale = 1
 def is_ready(self):
  return self.dt() == 0
 def read(self):
  while self.dt():
   time.sleep_ms(1)
  v = 0
  irq = disable_irq()
  for k in range(self.pulses):
   self.sck(1)
   if k < 24:
    v = v << 1 | self.dt()
   self.sck(0)
  enable_irq(irq)
  return v - (1 << 24) if v & 0x800000 else v
 def read_average(self, times=3):
  return sum(self.read() for _ in range(times)) / times
 def tare(self, times=5):
  self.offset = self.read_average(times)
 def set_scale(self, scale):
  self.scale = scale
 def get_value(self, times=3):
  return self.read_average(times) - self.offset
 def get_units(self, times=3):
  return self.get_value(times) / self.scale
`;
const DS3231 = `class DS3231:
 def __init__(self, i2c, addr=0x68):
  self.i2c, self.addr = i2c, addr
 def datetime(self, t=None):
  bcd = lambda v: v // 10 * 16 + v % 10
  if t:
   y, mo, d, wd, h, m, s = t[:7]
   self.i2c.writeto_mem(self.addr, 0, bytes((bcd(s), bcd(m), bcd(h), wd + 1, bcd(d), bcd(mo), bcd(y % 100))))
   self.i2c.writeto_mem(self.addr, 15, b'\\x00')
   return
  s, m, h, wd, d, mo, y = [(v >> 4) * 10 + (v & 15) for v in self.i2c.readfrom_mem(self.addr, 0, 7)]
  return (2000 + y, mo, d, wd - 1, h, m, s, 0)
 def temperature(self):
  a, b = self.i2c.readfrom_mem(self.addr, 17, 2)
  return (a - 256 if a > 127 else a) + (b >> 6) / 4
`;
const NEOPIXEL = `from machine import bitstream
import sys
class NeoPixel:
 ORDER = (1, 0, 2, 3)
 def __init__(self, pin, n, bpp=3, timing=1):
  self.pin, self.n, self.bpp = pin, n, bpp
  self.buf = bytearray(n * bpp)
  self.pin.init(pin.OUT)
  self.timing = ((400, 850, 800, 450) if timing else (800, 1700, 1600, 900)) if isinstance(timing, int) else timing
  if sys.platform == 'pyboard':
   self.timing = tuple(t * 3 // 2 for t in self.timing)
 def __len__(self):
  return self.n
 def __setitem__(self, i, v):
  for k in range(self.bpp):
   self.buf[i * self.bpp + self.ORDER[k]] = v[k]
 def __getitem__(self, i):
  return tuple(self.buf[i * self.bpp + self.ORDER[k]] for k in range(self.bpp))
 def fill(self, v):
  for i in range(self.n):
   self[i] = v
 def write(self):
  bitstream(self.pin, 0, self.timing, self.buf)
`;
const NEC = `from machine import Pin
import time
class NEC:
 def __init__(self, pin, callback=None):
  self.callback = callback
  self.t = time.ticks_us()
  self.low = self.n = self.word = 0
  self.code = None
  pin.irq(self.edge, Pin.IRQ_FALLING | Pin.IRQ_RISING)
  self.pin = pin
 def edge(self, pin):
  t = time.ticks_us()
  d = time.ticks_diff(t, self.t)
  self.t = t
  if pin():
   self.low = d
   if self.n == 33:
    self.n = 0
    w = self.word
    self.code = w >> 16 & 255
    if self.callback:
     self.callback(self.code, w & 255, 0)
   elif self.n == 40:
    self.n = 0
    if self.callback:
     self.callback(-1, self.word & 255, 1)
   return
  if self.low > 7000:
   self.n = 1 if d > 3500 else 40
   if d > 3500:
    self.word = 0
  elif 1 <= self.n <= 32:
   if d > 1100:
    self.word |= 1 << self.n - 1
   self.n += 1
`;

// Sends the NEC code with an infrared LED: PWM of 38 kHz, switched on and off.
const NEC_TX = `from machine import Pin, PWM
import time
class NECTX:
 def __init__(self, pin, freq=38000):
  self.pwm = PWM(pin)
  self.pwm.freq(freq)
  self.pwm.duty_u16(0)
 def mark(self, us, pause):
  self.pwm.duty_u16(21845)
  self.wait(us)
  self.pwm.duty_u16(0)
  self.wait(pause)
 def wait(self, us):
  # (A loop rather than sleep_us, so that a receiver's interrupt on the same board runs in the meantime.)
  end = time.ticks_add(time.ticks_us(), us)
  while time.ticks_diff(end, time.ticks_us()) > 0:
   pass
 def send(self, code, address=0, repeats=0):
  a = address if address > 255 else address | (address ^ 255) << 8
  w = a | (code | (code ^ 255) << 8) << 16
  t = time.ticks_ms()
  self.mark(9000, 4500)
  for k in range(32):
   self.mark(560, 1690 if w >> k & 1 else 560)
  self.mark(560, 0)
  for r in range(repeats):
   time.sleep_ms(108 - time.ticks_diff(time.ticks_ms(), t))
   t = time.ticks_ms()
   self.mark(9000, 2250)
   self.mark(560, 0)
`;

/** Modules by the names they are imported by. */
export const LIBRARIES: Record<string, string> = { ssd1306: SSD1306, sh1106: SH1106, ssd1327: SSD1327, ssd1351: SSD1351, bme280: BME280, bme280_float: BME280, lcd_api: LCD_API, pico_i2c_lcd: I2C_LCD, i2c_lcd: I2C_LCD, machine_i2c_lcd: I2C_LCD, gpio_lcd: GPIO_LCD, bmp280: BMP280, hcsr04: HCSR04, ds18x20: DS18X20,
  sdcard: SDCARD, st7735: ST7735, max7219: MAX7219, hx711: HX711, ds3231: DS3231, nec: NEC, nectx: NEC_TX, neopixel: NEOPIXEL };

/** The program with the libraries it imports: the `import` line first makes the module, on the same line, so that line
 *  numbers in error messages stay right. */
export function withLibraries(src: string): string {
  const quoted = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
  // `import x` finds whatever sys.modules has under that name: here a class that holds what the library defines.
  const load = (name: string) => `import sys\nif ${quoted(name)} not in sys.modules:\n d={'__name__':${quoted(name)}}\n exec(${quoted(LIBRARIES[name])},d)\n sys.modules[${quoted(name)}]=type(${quoted(name)},(),d)\n`;
  const made = new Set<string>();
  const need = (name: string): string => {
    if (made.has(name)) return '';
    made.add(name);
    const others = [...LIBRARIES[name].matchAll(/^from (\w+) import/gm)].map((m) => m[1]).filter((n) => Object.hasOwn(LIBRARIES, n));
    return others.map(need).join('') + `exec(${quoted(load(name))},{});`;
  };
  return src.replace(/^([ \t]*)((from|import)[ \t]+([^\n]*))$/gm, (_line, indent: string, rest: string, how: string, what: string) => {
    const names = (how === 'from' ? [what] : what.replace(/#.*/, '').split(',')).map((x) => /^\s*(\w*)/.exec(x)![1]);
    return indent + names.filter((n) => Object.hasOwn(LIBRARIES, n)).map(need).join('') + rest;
  });
}
