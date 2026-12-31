// What the libraries of black and white OLED displays share: the picture in the Nano's memory and the way to the display,
// I2C, the SPI pins (D11, D13) or any others. Written for this simulator.
#pragma once
#include "Adafruit_GFX.h"
#include <SPI.h>
#include <Wire.h>
#include <stdlib.h>
#include <string.h>

class MonoOled : public Adafruit_GFX {
 public:
  ~MonoOled() { free(buffer_); }
  void clearDisplay() { memset(buffer_, 0, size()); }
  void drawPixel(int16_t x, int16_t y, uint16_t color) {
    if (!turn(x, y)) return;
    uint8_t &cell = buffer_[x + (y / 8) * WIDTH], bit = 1 << (y & 7);
    if (color == 1) cell |= bit;
    else if (color == 0) cell &= ~bit;
    else if (color == 2) cell ^= bit;
  }
  bool getPixel(int16_t x, int16_t y) { return turn(x, y) && (buffer_[x + (y / 8) * WIDTH] >> (y & 7)) & 1; }
  uint8_t *getBuffer() { return buffer_; }

 protected:
  TwoWire *wire_ = nullptr;
  int8_t dc_ = -1, rst_, cs_ = -1, mosi_ = -1, sck_ = -1;
  uint8_t *buffer_ = nullptr, address_ = 0x3C;
  MonoOled(uint8_t w, uint8_t h, TwoWire *wire, int8_t rst) : Adafruit_GFX(w, h), wire_(wire), rst_(rst) {}
  MonoOled(uint8_t w, uint8_t h, int8_t mosi, int8_t sck, int8_t dc, int8_t rst, int8_t cs) : Adafruit_GFX(w, h), dc_(dc), rst_(rst), cs_(cs), mosi_(mosi), sck_(sck) {}
  uint16_t size() { return WIDTH * ((HEIGHT + 7) / 8); }
  /** Gets the memory, sets up the pins and resets the display. false: not enough memory. */
  bool open(uint8_t address, bool reset, bool start) {
    if (!buffer_ && !(buffer_ = (uint8_t *)malloc(size()))) return false;
    clearDisplay();
    address_ = address;
    if (wire_) { if (start) wire_->begin(); }
    else {
      pinMode(dc_, OUTPUT); pinMode(cs_, OUTPUT); digitalWrite(cs_, HIGH);
      if (sck_ >= 0) { pinMode(sck_, OUTPUT); pinMode(mosi_, OUTPUT); }
      else if (start) SPI.begin();
    }
    if (reset && rst_ >= 0) { pinMode(rst_, OUTPUT); digitalWrite(rst_, HIGH); delay(1); digitalWrite(rst_, LOW); delay(10); digitalWrite(rst_, HIGH); }
    return true;
  }
  /** Sends bytes: commands, or data for the display's memory. */
  void send(const uint8_t *bytes, uint16_t n, bool data) {
    if (wire_) {
      while (n) {
        wire_->beginTransmission(address_);
        wire_->write((uint8_t)(data ? 0x40 : 0x00));
        for (uint8_t k = 0; k < 31 && n; k++, n--) wire_->write(*bytes++);
        wire_->endTransmission();
      }
      return;
    }
    digitalWrite(dc_, data);
    digitalWrite(cs_, LOW);
    if (sck_ < 0) SPI.beginTransaction(SPISettings(8000000, MSBFIRST, SPI_MODE0));
    while (n--) if (sck_ >= 0) shiftOut(mosi_, sck_, MSBFIRST, *bytes++); else SPI.transfer(*bytes++);
    if (sck_ < 0) SPI.endTransaction();
    digitalWrite(cs_, HIGH);
  }
  void command(uint8_t c) { send(&c, 1, false); }
  void command(uint8_t c, uint8_t value) { command(c); command(value); }
  void commands(const uint8_t *list, uint8_t n) { while (n--) command(pgm_read_byte(list++)); }

 private:
  /** From the turned drawing to the panel; false: outside. */
  bool turn(int16_t &x, int16_t &y) {
    if (x < 0 || y < 0 || x >= _width || y >= _height) return false;
    int16_t t = x;
    if (rotation == 1) { x = WIDTH - 1 - y; y = t; }
    else if (rotation == 2) { x = WIDTH - 1 - x; y = HEIGHT - 1 - y; }
    else if (rotation == 3) { x = y; y = HEIGHT - 1 - t; }
    return true;
  }
};
