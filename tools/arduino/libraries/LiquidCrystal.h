// Character LCD (HD44780) wired pin by pin, with 4 or 8 data wires. Same functions as the Arduino LiquidCrystal library.
#pragma once
#include "HD44780_Print.h"

class LiquidCrystal : public HD44780_Print {
 public:
  LiquidCrystal(uint8_t rs, uint8_t enable, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7) { pins(false, rs, 255, enable, d4, d5, d6, d7, 0, 0, 0, 0); }
  LiquidCrystal(uint8_t rs, uint8_t rw, uint8_t enable, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7) { pins(false, rs, rw, enable, d4, d5, d6, d7, 0, 0, 0, 0); }
  LiquidCrystal(uint8_t rs, uint8_t enable, uint8_t d0, uint8_t d1, uint8_t d2, uint8_t d3, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7) { pins(true, rs, 255, enable, d0, d1, d2, d3, d4, d5, d6, d7); }
  LiquidCrystal(uint8_t rs, uint8_t rw, uint8_t enable, uint8_t d0, uint8_t d1, uint8_t d2, uint8_t d3, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7) { pins(true, rs, rw, enable, d0, d1, d2, d3, d4, d5, d6, d7); }

  void begin(uint8_t cols, uint8_t rows, uint8_t = 0) {
    pinMode(rs_, OUTPUT);
    if (rw_ != 255) { pinMode(rw_, OUTPUT); digitalWrite(rw_, LOW); }
    pinMode(enable_, OUTPUT);
    digitalWrite(rs_, LOW);
    digitalWrite(enable_, LOW);
    for (uint8_t i = 0; i < count(); i++) pinMode(data_[i], OUTPUT);
    delay(50);  // the display starts
    // Whatever width it was in, three times "8 bits" sets it right.
    for (uint8_t i = 0; i < 3; i++) { put(wide_ ? 0x30 : 0x03); delay(5); }
    if (!wide_) put(0x02);
    setUp(cols, rows, wide_ ? 0x10 : 0);
  }

 protected:
  void send(uint8_t value, bool characters) {
    digitalWrite(rs_, characters);
    if (wide_) return put(value);
    put(value >> 4);
    put(value & 15);
  }

 private:
  bool wide_;
  uint8_t rs_, rw_, enable_, data_[8];
  uint8_t count() { return wide_ ? 8 : 4; }
  void pins(bool wide, uint8_t rs, uint8_t rw, uint8_t enable, uint8_t a, uint8_t b, uint8_t c, uint8_t d, uint8_t e, uint8_t f, uint8_t g, uint8_t h) {
    wide_ = wide; rs_ = rs; rw_ = rw; enable_ = enable;
    data_[0] = a; data_[1] = b; data_[2] = c; data_[3] = d; data_[4] = e; data_[5] = f; data_[6] = g; data_[7] = h;
  }
  void put(uint8_t bits) {
    for (uint8_t i = 0; i < count(); i++) digitalWrite(data_[i], (bits >> i) & 1);
    digitalWrite(enable_, HIGH);
    delayMicroseconds(1);
    digitalWrite(enable_, LOW);
    delayMicroseconds(100);
  }
};
