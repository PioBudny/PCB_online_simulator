// HX711, the converter of load cells. Written for this simulator with the function names of the HX711 library by Bogdan Necula.
#pragma once
#include <Arduino.h>

class HX711 {
 public:
  void begin(byte dout, byte sck, byte gain = 128) { dt_ = dout; sck_ = sck; pinMode(sck, OUTPUT); pinMode(dout, INPUT_PULLUP); set_gain(gain); }
  bool is_ready() { return digitalRead(dt_) == LOW; }
  void wait_ready(unsigned long ms = 0) { while (!is_ready()) delay(ms); }
  bool wait_ready_timeout(unsigned long timeout = 1000, unsigned long ms = 0) {
    for (unsigned long t = millis(); millis() - t < timeout; delay(ms)) if (is_ready()) return true;
    return false;
  }
  void set_gain(byte gain = 128) { extra_ = gain == 64 ? 3 : gain == 32 ? 2 : 1; }
  long read() {
    wait_ready();
    unsigned long v = 0;
    noInterrupts();
    for (uint8_t k = 0; k < 24 + extra_; k++) {
      digitalWrite(sck_, HIGH);
      delayMicroseconds(1);
      if (k < 24) v = (v << 1) | digitalRead(dt_);
      digitalWrite(sck_, LOW);
      delayMicroseconds(1);
    }
    interrupts();
    return (long)(v & 0x800000 ? v | 0xFF000000 : v);
  }
  long read_average(byte times = 10) { long sum = 0; for (byte k = 0; k < times; k++) sum += read(); return sum / times; }
  double get_value(byte times = 1) { return read_average(times) - offset_; }
  float get_units(byte times = 1) { return get_value(times) / scale_; }
  void tare(byte times = 10) { offset_ = read_average(times); }
  void set_scale(float s = 1.f) { scale_ = s; }
  float get_scale() { return scale_; }
  void set_offset(long o = 0) { offset_ = o; }
  long get_offset() { return offset_; }
  void power_down() { digitalWrite(sck_, LOW); digitalWrite(sck_, HIGH); delayMicroseconds(70); }
  void power_up() { digitalWrite(sck_, LOW); }

 private:
  byte dt_ = 0, sck_ = 0, extra_ = 1;
  long offset_ = 0;
  float scale_ = 1;
};
