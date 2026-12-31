// SSD1306 OLED on I2C or SPI, drawn in the Nano's memory and sent by display(). Written for this simulator with the function
// names of the Adafruit SSD1306 library (128 x 64 and 128 x 32).
#pragma once
#include "MonoOled.h"

#define SSD1306_BLACK 0
#define SSD1306_WHITE 1
#define SSD1306_INVERSE 2
#ifndef NO_ADAFRUIT_SSD1306_COLOR_COMPATIBILITY
#define BLACK SSD1306_BLACK
#define WHITE SSD1306_WHITE
#define INVERSE SSD1306_INVERSE
#endif
#define SSD1306_EXTERNALVCC 0x01
#define SSD1306_SWITCHCAPVCC 0x02
#define SSD1306_SETCONTRAST 0x81
#define SSD1306_NORMALDISPLAY 0xA6
#define SSD1306_INVERTDISPLAY 0xA7
#define SSD1306_DISPLAYOFF 0xAE
#define SSD1306_DISPLAYON 0xAF

class Adafruit_SSD1306 : public MonoOled {
 public:
  Adafruit_SSD1306(uint8_t w, uint8_t h, TwoWire *wire = &Wire, int8_t rst = -1, uint32_t = 400000UL, uint32_t = 100000UL) : MonoOled(w, h, wire, rst) {}
  Adafruit_SSD1306(uint8_t w, uint8_t h, SPIClass *, int8_t dc, int8_t rst, int8_t cs, uint32_t = 8000000UL) : MonoOled(w, h, -1, -1, dc, rst, cs) {}
  Adafruit_SSD1306(uint8_t w, uint8_t h, int8_t mosi, int8_t sck, int8_t dc, int8_t rst, int8_t cs) : MonoOled(w, h, mosi, sck, dc, rst, cs) {}

  /** false: not enough memory. As in the real library, it does not tell whether a display answers. */
  bool begin(uint8_t = SSD1306_SWITCHCAPVCC, uint8_t address = 0, bool reset = true, bool start = true) {
    if (!open(address ? address : HEIGHT == 32 ? 0x3C : 0x3D, reset, start)) return false;
    static const uint8_t setup[] PROGMEM = {0xAE, 0xD5, 0x80, 0xD3, 0x00, 0x40, 0x8D, 0x14, 0x20, 0x00, 0xA1, 0xC8, 0xD9, 0xF1, 0xDB, 0x40, 0xA4, 0xA6, 0x2E, 0xAF};
    commands(setup, sizeof(setup));
    command(0xA8, HEIGHT - 1);
    command(0xDA, HEIGHT == 32 ? 0x02 : 0x12);
    command(0x81, HEIGHT == 32 ? 0x8F : 0xCF);
    return true;
  }
  void display() {
    command(0x22); command(0, 0xFF);
    command(0x21); command(0, WIDTH - 1);
    send(buffer_, size(), true);
  }
  void invertDisplay(bool on) { command(on ? 0xA7 : 0xA6); }
  void dim(bool on) { command(0x81, on ? 0 : HEIGHT == 32 ? 0x8F : 0xCF); }
  void ssd1306_command(uint8_t c) { command(c); }
};
