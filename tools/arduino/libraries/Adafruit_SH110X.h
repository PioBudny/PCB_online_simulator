// SH1106 OLED (128 x 64) on I2C or SPI, drawn in the Nano's memory and sent by display(). Written for this simulator with the
// function names of the Adafruit SH110X library.
#pragma once
#include "MonoOled.h"

#define SH110X_BLACK 0
#define SH110X_WHITE 1
#define SH110X_INVERSE 2

class Adafruit_SH1106G : public MonoOled {
 public:
  Adafruit_SH1106G(uint16_t w, uint16_t h, TwoWire *wire = &Wire, int8_t rst = -1, uint32_t = 400000UL, uint32_t = 100000UL) : MonoOled(w, h, wire, rst) {}
  Adafruit_SH1106G(uint16_t w, uint16_t h, SPIClass *, int8_t dc, int8_t rst, int8_t cs, uint32_t = 8000000UL) : MonoOled(w, h, -1, -1, dc, rst, cs) {}
  Adafruit_SH1106G(uint16_t w, uint16_t h, int8_t mosi, int8_t sck, int8_t dc, int8_t rst, int8_t cs) : MonoOled(w, h, mosi, sck, dc, rst, cs) {}

  /** false: not enough memory. */
  bool begin(uint8_t address = 0x3C, bool reset = true) {
    if (!open(address, reset, true)) return false;
    static const uint8_t setup[] PROGMEM = {0xAE, 0xD5, 0x80, 0xA8, 0x3F, 0xD3, 0x00, 0x40, 0xAD, 0x8B, 0xA1, 0xC8, 0xDA, 0x12, 0x81, 0xFF, 0xD9, 0x1F, 0xDB, 0x40, 0x33, 0xA6, 0xA4};
    commands(setup, sizeof(setup));
    delay(100);
    command(0xAF);
    return true;
  }
  /** Page by page: the memory of the SH1106 is 132 columns wide, and the glass begins at the third. */
  void display() {
    for (uint8_t page = 0; page < HEIGHT / 8; page++) {
      command(0xB0 | page);
      command(0x10, 0x02);
      send(buffer_ + page * WIDTH, WIDTH, true);
    }
  }
  void invertDisplay(bool on) { command(on ? 0xA7 : 0xA6); }
  void setContrast(uint8_t level) { command(0x81, level); }
  void oled_command(uint8_t c) { command(c); }
};
