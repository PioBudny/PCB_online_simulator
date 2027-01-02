// Lines of buses: names of nets, pins of chips, microcontrollers, ground, resistors in series, schematic and board alike.
import { describe, expect, it } from 'vitest';
import { busLines, busText, lineOf } from './buslines';
import { bench } from './testbench';
import { EXAMPLES } from './examples-list';
import { boardOf, schematicOf } from './testboard';

const of = (c: Parameters<typeof busLines>[0]) => Object.fromEntries([...busLines(c)].map(([ref, l]) => [ref, busText(l)]));
const name = (s: string) => { const l = lineOf(s); return l && busText(l); };

describe('lines of buses', () => {
  it('by the names of nets', () => {
    const want: Record<string, string | undefined> = {
      SDA: 'I²C SDA', I2C1_SCL: 'I²C SCL', SDA_3V3: 'I²C SDA', '/sensor/SDA2': 'I²C SDA', SPI0_MOSI: 'SPI MOSI', SCLK: 'SPI SCK', FLASH_CS: 'SPI CS', 'D+': 'USB D+', 'D−': 'USB D−',
      USB_DP: 'USB D+', USB_DM: 'USB D−', 'USB_D-': 'USB D−', USB_D_N: 'USB D−', UART0_TX: 'UART TX', RXD: 'UART RX', USART1_RX: 'UART RX', CANH: 'CAN CANH', CAN_L: 'CAN CANL', CAN_TX: 'CAN TX',
      RS485_A: 'RS-485 A', DQ: '1-Wire DQ', SDATA: undefined, GND: undefined, VSS: undefined, 'LED+': undefined, TX_P: undefined, 'TX+': undefined, USB_POWER: undefined, LED: undefined, CLK: undefined, D1: undefined,
    };
    expect(Object.fromEntries(Object.keys(want).map((k) => [k, name(k)]))).toEqual(want);
  });

  it('by the pins of the chips, through a small resistor in series, never the ground', () => {
    const got = of(bench({ U1: ['nano'], U2: ['mcp3008'], U3: ['tft'], J1: ['usbmicro'], R1: ['resistor', { resistance: 22 }], R2: ['resistor', { resistance: 1500 }], U4: ['scale'] },
      ['U1.d13 U2.13 U3.sck', 'U1.d11 U2.11 U3.sda', 'U1.d12 U2.12', 'U2.10 U1.gnd U2.9', 'J1.dp R1.a', 'R1.b U1.d2 R2.a', 'R2.b U1.5v', 'U4.sck U1.d4', 'U1.d1 U4.dt']));
    expect(got).toMatchObject({ 'U1.d13': 'SPI SCK', 'U3.sda': 'SPI MOSI', 'U2.12': 'SPI MISO', 'J1.dp': 'USB D+', 'R1.b': 'USB D+', 'U1.d2': 'USB D+' });
    for (const ref of ['U2.10', 'U1.gnd', 'R2.b', 'U4.sck', 'U1.d1']) expect(got[ref], ref).toBeUndefined();
  });

  it('microcontrollers joined with each other, transceivers, and a display that can do both', () => {
    const got = of(bench({ U1: ['nano'], U2: ['pico'], U3: ['mcp2551'], U4: ['max485'], U5: ['oled_ws', { bus: 'i2c' }] },
      ['U1.d1 U2.gp1', 'U3.7 U1.d5', 'U3.1 U1.d6', 'U4.6 U1.d7', 'U4.4 U1.d8', 'U5.din U1.a4']));
    expect(got).toMatchObject({ 'U1.d1': 'UART TX', 'U3.7': 'CAN CANH', 'U3.1': 'CAN TX', 'U4.6': 'RS-485 A', 'U4.4': 'UART TX', 'U5.din': 'I²C SDA' });
  });

  it('the ready circuits: the same on the schematic and the board, and only where there is a bus', () => {
    const found = new Set<string>();
    for (const { name } of EXAMPLES.filter((e) => e.sch)) {
      const b = busLines(boardOf(name)), s = new Map([...busLines(schematicOf(name))].filter(([ref]) => boardOf(name).parts.some((p) => p.id === ref.split('.')[0])));
      for (const [ref, l] of s) expect(b.get(ref), `${name} ${ref}`).toEqual(l);
      if (b.size) found.add(name + ': ' + [...new Set([...b.values()].map(busText))].sort().join(', '));
    }
    expect([...found]).toMatchInlineSnapshot(`
      [
        "Arduino Nano: character LCD with I²C shows a voltage: I²C SCL, I²C SDA",
        "Arduino Nano: OLED display 128×64 (I²C): I²C SCL, I²C SDA",
        "Raspberry Pi Pico: OLED display 128×64 (I²C): I²C SCL, I²C SDA",
        "Raspberry Pi Pico 2: OLED display 128×64 (I²C): I²C SCL, I²C SDA",
        "STM32 NUCLEO-G0B1RE: OLED display 128×64 (I²C): I²C SCL, I²C SDA",
        "STM32 NUCLEO-G0B1RE: character LCD with I²C shows a voltage: I²C SCL, I²C SDA",
        "Arduino Nano: two DS18B20 thermometers (1-Wire): 1-Wire DQ",
        "Arduino Nano: pressure and temperature, BMP280 (I²C): I²C SCL, I²C SDA",
        "Arduino Nano: pressure, temperature and humidity, BME280 (I²C): I²C SCL, I²C SDA",
        "Raspberry Pi Pico: two DS18B20 thermometers (1-Wire): 1-Wire DQ",
        "Raspberry Pi Pico: pressure and temperature, BMP280 (I²C): I²C SCL, I²C SDA",
        "Raspberry Pi Pico: pressure, temperature and humidity, BME280 (I²C): I²C SCL, I²C SDA",
        "Raspberry Pi Pico 2: two DS18B20 thermometers (1-Wire): 1-Wire DQ",
        "STM32 NUCLEO-G0B1RE: two DS18B20 thermometers (1-Wire): 1-Wire DQ",
        "STM32 NUCLEO-G0B1RE: pressure and temperature, BMP280 (I²C): I²C SCL, I²C SDA",
        "Arduino Nano: keypad and LED matrix: SPI CS, SPI MOSI, SPI SCK",
        "Arduino Nano: clock on a color display (DS3231, ST7735): I²C SCL, I²C SDA, SPI CS, SPI MOSI, SPI SCK",
        "Raspberry Pi Pico: color display (SPI): SPI CS, SPI MOSI, SPI SCK",
        "Arduino Nano: OLED display 1.3″, SH1106 (SPI): SPI CS, SPI MOSI, SPI SCK",
        "Raspberry Pi Pico: OLED display 1.5″, 16 grays (SPI): SPI CS, SPI MOSI, SPI SCK",
        "Raspberry Pi Pico: OLED display 1.5″, color (SPI): SPI CS, SPI MOSI, SPI SCK",
      ]
    `);
  }, 60_000);
});
