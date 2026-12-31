// ST7735 color display, 128 x 160, on the SPI pins (D11, D13) or on any others. Written for this simulator with the function
// names of the Adafruit ST7735 library.
#pragma once
#include "Adafruit_GFX.h"
#include <SPI.h>

#define INITR_GREENTAB 0x00
#define INITR_REDTAB 0x01
#define INITR_BLACKTAB 0x02
#define INITR_18GREENTAB INITR_GREENTAB
#define INITR_18REDTAB INITR_REDTAB
#define INITR_18BLACKTAB INITR_BLACKTAB
#define ST77XX_BLACK 0x0000
#define ST77XX_WHITE 0xFFFF
#define ST77XX_RED 0xF800
#define ST77XX_GREEN 0x07E0
#define ST77XX_BLUE 0x001F
#define ST77XX_CYAN 0x07FF
#define ST77XX_MAGENTA 0xF81F
#define ST77XX_YELLOW 0xFFE0
#define ST77XX_ORANGE 0xFC00
#define ST7735_BLACK ST77XX_BLACK
#define ST7735_WHITE ST77XX_WHITE
#define ST7735_RED ST77XX_RED
#define ST7735_GREEN ST77XX_GREEN
#define ST7735_BLUE ST77XX_BLUE
#define ST7735_CYAN ST77XX_CYAN
#define ST7735_MAGENTA ST77XX_MAGENTA
#define ST7735_YELLOW ST77XX_YELLOW
#define ST7735_ORANGE ST77XX_ORANGE

class Adafruit_ST7735 : public Adafruit_GFX {
 public:
  Adafruit_ST7735(int8_t cs, int8_t dc, int8_t rst) : Adafruit_GFX(128, 160), cs_(cs), dc_(dc), rst_(rst) {}
  Adafruit_ST7735(int8_t cs, int8_t dc, int8_t mosi, int8_t sck, int8_t rst) : Adafruit_GFX(128, 160), cs_(cs), dc_(dc), rst_(rst), mosi_(mosi), sck_(sck) {}
  void initR(uint8_t = INITR_GREENTAB) {
    pinMode(cs_, OUTPUT); digitalWrite(cs_, HIGH); pinMode(dc_, OUTPUT);
    if (sck_ >= 0) { pinMode(sck_, OUTPUT); pinMode(mosi_, OUTPUT); }
    else { SPI.begin(); SPI.beginTransaction(SPISettings(8000000, MSBFIRST, SPI_MODE0)); }
    if (rst_ >= 0) { pinMode(rst_, OUTPUT); digitalWrite(rst_, HIGH); delay(1); digitalWrite(rst_, LOW); delay(1); digitalWrite(rst_, HIGH); }
    delay(10);
    command(0x01); delay(150);
    command(0x11); delay(120);
    const uint8_t color = 5;
    command(0x3A, &color, 1);
    setRotation(0);
    command(0x29); delay(20);
  }
  void initB() { initR(); }
  void setRotation(uint8_t r) override {
    Adafruit_GFX::setRotation(r);
    static const uint8_t way[] = {0xC0, 0xA0, 0x00, 0x60};
    command(0x36, &way[r & 3], 1);
  }
  void invertDisplay(bool on) override { command(on ? 0x21 : 0x20); }
  void enableDisplay(bool on) { command(on ? 0x29 : 0x28); }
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
    const uint8_t cols[] = {0, x, 0, (uint8_t)(x + w - 1)}, rows[] = {0, y, 0, (uint8_t)(y + h - 1)};
    command(0x2A, cols, 4);
    command(0x2B, rows, 4);
    command(0x2C);
  }
  void pushColor(uint16_t c, uint32_t n = 1) {
    digitalWrite(dc_, HIGH);
    digitalWrite(cs_, LOW);
    while (n--) { send(c >> 8); send(c); }
    digitalWrite(cs_, HIGH);
  }

 private:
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
