// SSD1351 color OLED, 128 x 128, on the SPI pins (D11, D13) or on any others. Written for this simulator with the function
// names of the Adafruit SSD1351 library. (That library names no colors: its examples define them, as here.)
#pragma once
#include "Adafruit_GFX.h"
#include <SPI.h>

class Adafruit_SSD1351 : public Adafruit_GFX {
 public:
  Adafruit_SSD1351(uint16_t w, uint16_t h, SPIClass *, int8_t cs, int8_t dc, int8_t rst = -1) : Adafruit_GFX(w, h), cs_(cs), dc_(dc), rst_(rst) {}
  Adafruit_SSD1351(uint16_t w, uint16_t h, int8_t cs, int8_t dc, int8_t mosi, int8_t sck, int8_t rst = -1) : Adafruit_GFX(w, h), cs_(cs), dc_(dc), rst_(rst), mosi_(mosi), sck_(sck) {}
  void begin(uint32_t = 8000000) {
    pinMode(cs_, OUTPUT); digitalWrite(cs_, HIGH); pinMode(dc_, OUTPUT);
    if (sck_ >= 0) { pinMode(sck_, OUTPUT); pinMode(mosi_, OUTPUT); }
    else { SPI.begin(); SPI.beginTransaction(SPISettings(8000000, MSBFIRST, SPI_MODE0)); }
    if (rst_ >= 0) { pinMode(rst_, OUTPUT); digitalWrite(rst_, HIGH); delay(1); digitalWrite(rst_, LOW); delay(1); digitalWrite(rst_, HIGH); delay(1); }
    one(0xFD, 0x12); one(0xFD, 0xB1);
    command(0xAE);
    one(0xB3, 0xF1); one(0xCA, 127); one(0xA2, 0); one(0xB5, 0); one(0xAB, 1); one(0xB1, 0x32); one(0xBE, 0x05);
    command(0xA6);
    static const uint8_t contrast[] = {0xC8, 0x80, 0xC8}, segments[] = {0xA0, 0xB5, 0x55};
    command(0xC1, contrast, 3); one(0xC7, 0x0F); command(0xB4, segments, 3); one(0xB6, 1);
    setRotation(0);
    command(0xAF);
  }
  void setRotation(uint8_t r) override {
    Adafruit_GFX::setRotation(r);
    static const uint8_t way[] = {0x74, 0x77, 0x66, 0x65};
    one(0xA0, way[r & 3]);
    one(0xA1, 0);
  }
  void invertDisplay(bool on) override { command(on ? 0xA7 : 0xA6); }
  void enableDisplay(bool on) { command(on ? 0xAF : 0xAE); }
  static uint16_t color565(uint8_t r, uint8_t g, uint8_t b) { return ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3); }
  void drawPixel(int16_t x, int16_t y, uint16_t c) override { fillRect(x, y, 1, 1, c); }
  void drawFastVLine(int16_t x, int16_t y, int16_t h, uint16_t c) override { fillRect(x, y, 1, h, c); }
  void drawFastHLine(int16_t x, int16_t y, int16_t w, uint16_t c) override { fillRect(x, y, w, 1, c); }
  void fillRect(int16_t x, int16_t y, int16_t w, int16_t h, uint16_t c) override {
    if (x < 0) { w += x; x = 0; }
    if (y < 0) { h += y; y = 0; }
    if (x + w > _width) w = _width - x;
    if (y + h > _height) h = _height - y;
    if (w <= 0 || h <= 0) return;
    setAddrWindow(x, y, w, h);
    pushColor(c, (uint32_t)w * h);
  }
  void drawRGBBitmap(int16_t x, int16_t y, const uint16_t *bitmap, int16_t w, int16_t h) {
    for (int16_t j = 0; j < h; j++) for (int16_t i = 0; i < w; i++) drawPixel(x + i, y + j, pgm_read_word(bitmap++));
  }
  void setAddrWindow(uint8_t x, uint8_t y, uint8_t w, uint8_t h) {
    const uint8_t cols[] = {x, (uint8_t)(x + w - 1)}, rows[] = {y, (uint8_t)(y + h - 1)};
    // Turned by a quarter, the display's columns are the rows of the drawing.
    command(0x15, rotation & 1 ? rows : cols, 2);
    command(0x75, rotation & 1 ? cols : rows, 2);
    command(0x5C);
  }
  void pushColor(uint16_t c, uint32_t n = 1) {
    digitalWrite(dc_, HIGH);
    digitalWrite(cs_, LOW);
    while (n--) { send(c >> 8); send(c); }
    digitalWrite(cs_, HIGH);
  }

 private:
  void one(uint8_t c, uint8_t value) { command(c, &value, 1); }
  int8_t cs_, dc_, rst_, mosi_ = -1, sck_ = -1;
  void send(uint8_t b) { if (sck_ >= 0) shiftOut(mosi_, sck_, MSBFIRST, b); else SPI.transfer(b); }
  void command(uint8_t c, const uint8_t *data = nullptr, uint8_t n = 0) {
    digitalWrite(dc_, LOW);
    digitalWrite(cs_, LOW);
    send(c);
    digitalWrite(dc_, HIGH);
    while (n--) send(*data++);
    digitalWrite(cs_, HIGH);
  }
};
