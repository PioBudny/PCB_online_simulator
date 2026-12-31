// Stepper motors on two or four pins. Written for this simulator with the function names of the Arduino Stepper library.
#pragma once
#include <Arduino.h>

class Stepper {
 public:
  Stepper(int steps, int a, int b) : steps_(steps), pins_{a, b, -1, -1} { begin(2); }
  Stepper(int steps, int a, int b, int c, int d) : steps_(steps), pins_{a, b, c, d} { begin(4); }
  void setSpeed(long rpm) { wait_ = 60L * 1000L * 1000L / steps_ / rpm; }
  /** Turns by `n` steps (backwards if negative); returns when it is done. */
  void step(int n) {
    for (int left = abs(n); left > 0;) {
      if (micros() - last_ < wait_) continue;
      last_ = micros();
      at_ = (at_ + (n > 0 ? 1 : 3)) & 3;
      left--;
      // Four pins: 1010 0110 0101 1001; two pins: 01 11 10 00.
      static const uint8_t four[] = {0b0101, 0b0110, 0b1010, 0b1001}, two[] = {0b10, 0b11, 0b01, 0b00};
      for (uint8_t k = 0; k < count_; k++) digitalWrite(pins_[k], ((count_ == 4 ? four : two)[at_] >> k) & 1);
    }
  }
  int version() { return 5; }

 private:
  int steps_, pins_[4];
  uint8_t count_, at_ = 0;
  unsigned long wait_ = 0, last_ = 0;
  void begin(uint8_t n) { count_ = n; for (uint8_t k = 0; k < n; k++) pinMode(pins_[k], OUTPUT); }
};
