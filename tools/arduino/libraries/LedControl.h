// MAX7219 LED matrices, on any three pins. Written for this simulator with the function names of the LedControl library by
// Eberhard Fahle (without its digits).
#pragma once
#include <Arduino.h>

class LedControl {
 public:
  LedControl(int data, int clk, int cs, int devices = 1) : data_(data), clk_(clk), cs_(cs), n_(devices < 1 || devices > 8 ? 8 : devices) {
    pinMode(data, OUTPUT); pinMode(clk, OUTPUT); pinMode(cs, OUTPUT);
    digitalWrite(cs, HIGH);
    for (uint8_t a = 0; a < n_; a++) { send(a, 15, 0); send(a, 11, 7); send(a, 9, 0); clearDisplay(a); shutdown(a, true); }
  }
  int getDeviceCount() { return n_; }
  void shutdown(int a, bool off) { send(a, 12, !off); }
  void setScanLimit(int a, int limit) { if (limit >= 0 && limit < 8) send(a, 11, limit); }
  /** 0–15. */
  void setIntensity(int a, int v) { if (v >= 0 && v < 16) send(a, 10, v); }
  void clearDisplay(int a) { for (uint8_t r = 0; r < 8; r++) setRow(a, r, 0); }
  void setLed(int a, int row, int col, boolean on) {
    if (a < 0 || a >= n_ || row < 0 || row > 7 || col < 0 || col > 7) return;
    uint8_t v = rows_[a * 8 + row], bit = 0x80 >> col;
    setRow(a, row, on ? v | bit : v & ~bit);
  }
  void setRow(int a, int row, byte v) {
    if (a < 0 || a >= n_ || row < 0 || row > 7) return;
    rows_[a * 8 + row] = v;
    send(a, row + 1, v);
  }
  void setColumn(int a, int col, byte v) { for (uint8_t r = 0; r < 8; r++) setLed(a, r, col, v & (0x80 >> r)); }

 private:
  uint8_t data_, clk_, cs_, n_, rows_[64] = {0};
  void send(int a, uint8_t reg, uint8_t v) {
    if (a < 0 || a >= n_) return;
    digitalWrite(cs_, LOW);
    for (int k = n_ - 1; k >= 0; k--) { shiftOut(data_, clk_, MSBFIRST, k == a ? reg : 0); shiftOut(data_, clk_, MSBFIRST, k == a ? v : 0); }
    digitalWrite(cs_, HIGH);
  }
};
