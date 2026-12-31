// The I²C, SPI, RS-485 and CAN chips on the microcontroller boards: a program talks to them and prints what it gets.
import { beforeAll, describe, expect, it } from 'vitest';
import { bench, boot, bootBoards, hear, set, sketch } from './testbench';
import type { Params } from './parts/types';

type B = 'nano' | 'pico' | 'pico2' | 'nucleo';
const PLUS: Record<B, string> = { nano: '5v', pico: '3v3', pico2: '3v3', nucleo: '3v3' };
const I2C: Record<B, [sda: string, scl: string, bus: string]> = { nano: ['a4', 'a5', ''], pico: ['gp4', 'gp5', 'I2C(0, sda=Pin(4), scl=Pin(5))'], pico2: ['gp4', 'gp5', 'I2C(0, sda=Pin(4), scl=Pin(5))'], nucleo: ['d14', 'd15', 'I2C(1)'] };
const SPI: Record<B, [sck: string, mosi: string, miso: string, cs: string, bus: string]> = {
  nano: ['d13', 'd11', 'd12', 'd10', ''], pico: ['gp18', 'gp19', 'gp16', 'gp17', 'SPI(0, 1000000, sck=Pin(18), mosi=Pin(19), miso=Pin(16)), Pin(17, Pin.OUT, value=1)'],
  pico2: ['gp18', 'gp19', 'gp16', 'gp17', 'SPI(0, 1000000, sck=Pin(18), mosi=Pin(19), miso=Pin(16)), Pin(17, Pin.OUT, value=1)'], nucleo: ['d3', 'd4', 'd5', 'd6', "SPI(1, 1000000), Pin('D6', Pin.OUT, value=1)"],
};
const program = async (b: B, ino: string, py: string): Promise<[string, Params]> => [b, b === 'nano' ? { hex: await sketch(ino), src: ino } : { script: py, src: py }];
const wireIno = (body: string) => `#include <Wire.h>
void w(uint8_t a, const uint8_t *d, uint8_t n) { Wire.beginTransmission(a); Wire.write(d, n); Wire.endTransmission(); }
void setup() { Serial.begin(115200); Wire.begin();\n${body}\n}\nvoid loop() {}\n`;
const wirePy = (b: B, body: string) => `from machine import Pin, I2C\nimport time\ni2c = ${I2C[b][2]}\n${body}\n`;
const ALL: B[] = ['nano', 'pico', 'pico2', 'nucleo'];

beforeAll(() => bootBoards('arduino_nano', 'raspberry_pi_pico', 'raspberry_pi_pico2', 'nucleo_g0b1re'));

describe('I²C', () => {
  it.each(ALL)('%s: 24LC256 keeps what is written, and is busy while it writes', async (b) => {
    const [sda, scl] = I2C[b];
    const mcu = await program(b, wireIno(`uint8_t d[] = {0x01, 0x3E, 'a', 'b', 'c', 'd'}; w(0x51, d, 6);
      Wire.beginTransmission(0x51); Serial.print("busy "); Serial.println(Wire.endTransmission());
      delay(10); w(0x51, d, 2); Wire.requestFrom(0x51, 2); while (Wire.available()) Serial.print((char)Wire.read());
      d[1] = 0; w(0x51, d, 2); Wire.requestFrom(0x51, 2); while (Wire.available()) Serial.print((char)Wire.read()); Serial.println(" end");`),
    wirePy(b, `i2c.writeto(0x51, b'\\x01\\x3Eabcd')
try:
    i2c.writeto(0x51, b'\\x00')
    print('busy 0')
except OSError:
    print('busy 2')
time.sleep_ms(10)
print((i2c.readfrom_mem(0x51, 0x013E, 2, addrsize=16) + i2c.readfrom_mem(0x51, 0x0100, 2, addrsize=16)).decode(), 'end')`));
    const sim = await boot(bench({ mcu, u: ['eeprom'], r1: ['resistor', { resistance: 4700 }], r2: ['resistor', { resistance: 4700 }] }, [`mcu.${PLUS[b]} u.8 u.1 r1.a r2.a`, 'mcu.gnd u.4 u.7', `mcu.${sda} u.5 r1.b`, `mcu.${scl} u.6 r2.b`]));
    // The page ends after "ab": the rest goes to its start.
    expect(hear(sim, /end/)).toMatch(/busy 2\s+abcd end/);
  }, 60_000);

  it.each(['nano', 'pico'] as const)('%s: DS3231 is set and counts on; INA219, MPU-6050, MCP4725 and PCF8574 on the same bus', async (b) => {
    const [sda, scl] = I2C[b];
    const mcu = await program(b, `#include <Wire.h>
int16_t rd(uint8_t a, uint8_t r) { Wire.beginTransmission(a); Wire.write(r); Wire.endTransmission(false); Wire.requestFrom(a, (uint8_t)2); int h = Wire.read(); return h << 8 | Wire.read(); }
void wr(uint8_t a, uint8_t r, uint8_t x, int y = -1) { Wire.beginTransmission(a); Wire.write(r); Wire.write(x); if (y >= 0) Wire.write(y); Wire.endTransmission(); }
void setup() { Serial.begin(115200); Wire.begin(); wr(0x68, 0, 0x58, 0x59); wr(0x68, 2, 0x23); wr(0x69, 0x6B, 0); wr(0x60, 8, 0); wr(0x40, 5, 0x10, 0); Wire.beginTransmission(0x21); Wire.write(0xFE); Wire.endTransmission(); delay(3100);
  Serial.print("clock "); Serial.print(rd(0x68, 0), HEX); Serial.print(" temp "); Serial.print(rd(0x68, 0x11) >> 6);
  Serial.print(" mA "); Serial.print(rd(0x40, 4) / 10); Serial.print(" bus "); Serial.print((rd(0x40, 2) >> 3) * 4);
  Serial.print(" tilt "); Serial.print(rd(0x69, 0x3D)); Serial.print(" dac "); Serial.print(analogRead(A0));
  Wire.requestFrom(0x21, 1); Serial.print(" port "); Serial.print(Wire.read(), HEX); Serial.println(" end"); }
void loop() {}`, `from machine import Pin, I2C, ADC
import time, struct
i2c = I2C(0, sda=Pin(4), scl=Pin(5))
rd = lambda a, r: struct.unpack('>h', i2c.readfrom_mem(a, r, 2))[0]
i2c.writeto_mem(0x68, 0, b'\\x58\\x59\\x23')
i2c.writeto_mem(0x69, 0x6B, b'\\x00')
i2c.writeto(0x60, b'\\x08\\x00')
i2c.writeto_mem(0x40, 5, b'\\x10\\x00')
i2c.writeto(0x21, b'\\xFE')
time.sleep_ms(3100)
print('clock %X temp %d mA %d bus %d tilt %d dac %d port %X end' % (rd(0x68, 0), rd(0x68, 0x11) >> 6, rd(0x40, 4) // 10, (rd(0x40, 2) >> 3) * 4, rd(0x69, 0x3D), ADC(26).read_u16() >> 6, i2c.readfrom(0x21, 1)[0]))`);
    const c = bench({
      mcu, rtc: ['ds3231', { temp: 23.5 }], ina: ['ina219'], imu: ['mpu6050', { tiltX: 30 }], dac: ['mcp4725'], io: ['pcf8574'], load: ['resistor', { resistance: 100 }], bat: ['cells', {}], led: ['led', {}], rl: ['resistor', { resistance: 330 }],
    }, [`mcu.${PLUS[b]} rtc.vcc ina.vcc imu.vcc imu.ad0 dac.vcc io.16 io.1 led.a`, 'mcu.gnd rtc.gnd ina.gnd imu.gnd dac.gnd io.8 load.b io.12 io.9', `mcu.${sda} rtc.sda ina.sda imu.sda dac.sda io.15`, `mcu.${scl} rtc.scl ina.scl imu.scl dac.scl io.14`,
      `mcu.${PLUS[b]} ina.vin+`, 'ina.vin- load.a', `dac.out mcu.${b === 'nano' ? 'a0' : 'gp26'}`, 'led.k rl.a', 'rl.b io.4']);
    const sim = await boot(c);
    // 23:59:58 and 3 s: 00:00:01; the supply through 0.1 + 100 Ω; the sine of 30° of 16384; half of the supply; P0 low, P4 and P7 at −.
    const said = hear(sim, /end/, 5), n = (k: string) => +new RegExp(`${k} (-?\\d+)`).exec(said)![1], volts = b === 'nano' ? 5 : 3.3;
    expect(said).toMatch(/clock 10?0? temp 94 |clock 1 temp 94 |clock 100 temp 94 /);
    expect(Math.abs(n('mA') - n('bus') / 100)).toBeLessThan(1.5);
    expect(Math.abs(n('bus') - 1000 * volts)).toBeLessThan(0.07 * 1000 * volts);
    expect(Math.abs(n('tilt') - 8192)).toBeLessThan(20);
    expect(Math.abs(n('dac') - 512)).toBeLessThan(b === 'nano' ? 40 : 6);
    expect(said).toContain('port 6E end');
    expect(sim.read().partI.led[0]).toBeGreaterThan(0.002);
  }, 60_000);
});

describe('SPI', () => {
  it.each(ALL)('%s: MCP3008 reads a voltage, MCP4921 gives one', async (b) => {
    const [sck, mosi, miso, cs, bus] = SPI[b], cs2 = { nano: 'd9', pico: 'gp20', pico2: 'gp20', nucleo: 'd7' }[b];
    const mcu = await program(b, `#include <SPI.h>
void setup() { Serial.begin(115200); pinMode(10, OUTPUT); pinMode(9, OUTPUT); digitalWrite(10, HIGH); digitalWrite(9, HIGH); SPI.begin(); }
int adc(byte ch) { SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0)); digitalWrite(10, LOW); SPI.transfer(1); int h = SPI.transfer(0x80 | ch << 4) & 3; h = h << 8 | SPI.transfer(0); digitalWrite(10, HIGH); SPI.endTransaction(); return h; }
void loop() { SPI.beginTransaction(SPISettings(4000000, MSBFIRST, SPI_MODE0)); digitalWrite(9, LOW); SPI.transfer16(0x3000 | 1024); digitalWrite(9, HIGH); SPI.endTransaction(); delay(20);
  Serial.print("ch3 "); Serial.print(adc(3)); Serial.print(" ch0 "); Serial.println(adc(0)); delay(100); }`, `from machine import Pin, SPI
import time
spi, cs = ${bus}
dac = Pin(${b === 'nucleo' ? "'D7'" : 20}, Pin.OUT, value=1)
def adc(ch):
    buf = bytearray(3)
    cs(0)
    spi.write_readinto(bytes([1, 0x80 | ch << 4, 0]), buf)
    cs(1)
    return (buf[1] & 3) << 8 | buf[2]
while True:
    dac(0)
    spi.write(bytes([0x34, 0]))
    dac(1)
    time.sleep_ms(20)
    print('ch3', adc(3), 'ch0', adc(0))
    time.sleep_ms(100)`);
    const c = bench({ mcu, adc: ['mcp3008'], dac: ['mcp4921'], pot: ['potentiometer', { position: 0.25 }] }, [
      `mcu.${PLUS[b]} adc.16 adc.15 dac.1 dac.6 pot.cw`, 'mcu.gnd adc.9 adc.14 dac.7 dac.5 pot.ccw', `mcu.${sck} adc.13 dac.3`, `mcu.${mosi} adc.11 dac.4`, `mcu.${miso} adc.12`, `mcu.${cs} adc.10`, `mcu.${cs2} dac.2`, 'pot.w adc.4', 'dac.8 adc.1']);
    const sim = await boot(c);
    const read = (m: RegExpExecArray | null) => [+m![1], +m![2]];
    const [ch3, ch0] = read(/ch3 (\d+) ch0 (\d+)\r?\n[^]*ch3/.exec(hear(sim, /(ch3 \d+ ch0 \d+\r?\n[^]*){3}/)));
    expect(Math.min(Math.abs(ch3 - 256), Math.abs(ch3 - 768))).toBeLessThan(6);
    expect(Math.abs(ch0 - 256)).toBeLessThan(4);
    set(sim, c, 'pot', { position: 0.5 });
    hear(sim, /ch3 5[01]\d /, sim.t + 2);
  }, 60_000);

  it('nano: the microSD card answers and gives its first sector', async () => {
    const src = `#include <SPI.h>
byte cmd(byte c, uint32_t a, byte crc) { SPI.transfer(0xFF); SPI.transfer(0x40 | c); for (int s = 24; s >= 0; s -= 8) SPI.transfer(a >> s); SPI.transfer(crc); byte r; for (byte k = 0; k < 9 && ((r = SPI.transfer(0xFF)) & 0x80); k++) ; return r; }
void setup() { Serial.begin(115200); pinMode(10, OUTPUT); digitalWrite(10, HIGH); SPI.begin(); for (byte k = 0; k < 10; k++) SPI.transfer(0xFF); digitalWrite(10, LOW);
  Serial.print(cmd(0, 0, 0x95)); Serial.print(' '); Serial.print(cmd(8, 0x1AA, 0x87)); for (byte k = 0; k < 4; k++) { Serial.print(' '); Serial.print(SPI.transfer(0xFF), HEX); }
  byte r; do { cmd(55, 0, 1); r = cmd(41, 0x40000000, 1); } while (r); Serial.print(" read "); Serial.print(cmd(17, 0, 1)); while (SPI.transfer(0xFF) != 0xFE) ; 
  for (int k = 0; k < 512; k++) { byte v = SPI.transfer(0xFF); if (k > 2 && k < 11) Serial.print((char)v); if (k > 509) { Serial.print(' '); Serial.print(v, HEX); } } Serial.println(" end"); }
void loop() {}`;
    const sim = await boot(bench({ mcu: ['nano', { hex: await sketch(src), src }], sd: ['microsd'] }, ['mcu.5v sd.vcc', 'mcu.gnd sd.gnd', 'mcu.d13 sd.sck', 'mcu.d11 sd.mosi', 'mcu.d12 sd.miso', 'mcu.d10 sd.cs']));
    expect(hear(sim, /end/)).toContain('1 1 0 0 1 AA read 0MSDOS5.0 55 AA end');
  }, 60_000);
});

describe('RS-485 and CAN', () => {
  const send = `void setup() { Serial.begin(9600); pinMode(2, OUTPUT); digitalWrite(2, HIGH); }\nvoid loop() { Serial.println("ping"); delay(100); }\n`;
  const listen = (de: string) => `from machine import Pin, UART
u = UART(1, 9600, tx=Pin(8), rx=Pin(9))
${de}
while True:
    s = u.readline()
    if s: print('got', s)
`;
  it.each([[false], [true]])('a Nano sends to a Pico over two MAX485 (wires crossed: %s)', async (crossed) => {
    const py = listen('de = Pin(10, Pin.OUT, value=0)'), [a, b] = crossed ? ['7', '6'] : ['6', '7'];
    const sim = await boot(bench({ n: ['nano', { hex: await sketch(send), src: send }], p: ['pico', { script: py }], u1: ['max485'], u2: ['max485'] }, [
      'n.5v u1.8', 'p.vbus u2.8', 'n.gnd p.gnd u1.5 u2.5', 'n.d1 u1.4', 'n.d2 u1.3 u1.2', 'p.gp9 u2.1', 'p.gp10 u2.2 u2.3', 'p.gp8 u2.4', `u1.6 u2.${a}`, `u1.7 u2.${b}`]));
    if (crossed) expect(() => hear(sim, /got b'\\r'/, 0.5)).toThrow();
    else hear(sim, /got b'\\r'/, 1);
  }, 60_000);
  it('a Nano sends to a Pico over two MCP2551, and hears itself', async () => {
    const py = listen('');
    const sim = await boot(bench({ n: ['nano', { hex: await sketch(send), src: send }], p: ['pico', { script: py }], u1: ['mcp2551'], u2: ['mcp2551'], t: ['resistor', { resistance: 120 }] }, [
      'n.5v u1.3', 'p.vbus u2.3', 'n.gnd p.gnd u1.2 u2.2 u1.8 u2.8', 'n.d1 u1.1', 'p.gp9 u2.4', 'p.gp8 u2.1', 'u1.7 u2.7 t.a', 'u1.6 u2.6 t.b']));
    hear(sim, /got b'\\r'/, 1);
  }, 60_000);
});
