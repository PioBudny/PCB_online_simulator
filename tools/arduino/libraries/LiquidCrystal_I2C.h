// Character LCD with an I2C backpack (PCF8574: P0 RS, P1 R/W, P2 E, P3 backlight, P4-P7 D4-D7). Same functions as the
// usual LiquidCrystal_I2C library.
#pragma once
#include "HD44780_Print.h"
#include <Wire.h>

class LiquidCrystal_I2C : public HD44780_Print {
 public:
  LiquidCrystal_I2C(uint8_t address, uint8_t cols, uint8_t rows) : address_(address) { cols_ = cols; rows_ = rows; }
  void init() { begin(cols_, rows_); }
  void begin() { begin(cols_, rows_); }
  void begin(uint8_t cols, uint8_t rows, uint8_t = 0) {
    Wire.begin();
    delay(50);  // the display starts
    out(0);
    for (uint8_t i = 0; i < 3; i++) { put(0x30); delay(5); }
    put(0x20);
    setUp(cols, rows, 0);
  }
  void backlight() { setBacklight(true); }
  void noBacklight() { setBacklight(false); }
  void setBacklight(uint8_t on) { light_ = on ? 8 : 0; out(0); }

 protected:
  void send(uint8_t value, bool characters) {
    put((value & 0xf0) | characters);
    put((value << 4) | characters);
  }

 private:
  uint8_t address_, light_ = 0;
  void out(uint8_t bits) {
    Wire.beginTransmission(address_);
    Wire.write(bits | light_);
    Wire.endTransmission();
  }
  void put(uint8_t bits) {
    out(bits | 4);
    out(bits);
    delayMicroseconds(50);
  }
};
