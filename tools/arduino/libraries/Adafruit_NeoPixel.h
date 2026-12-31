// WS2812B (NeoPixel) LEDs. Written for this simulator with the function names of the Adafruit NeoPixel library (800 kHz, a
// 16 MHz ATmega328P).
#pragma once
#include <Arduino.h>
#include <stdlib.h>
#include <string.h>

#define NEO_RGB 0x06
#define NEO_GRB 0x52
#define NEO_RGBW 0x18
#define NEO_GRBW 0xD2
#define NEO_KHZ800 0x0000
#define NEO_KHZ400 0x0100

class Adafruit_NeoPixel {
 public:
  Adafruit_NeoPixel(uint16_t n, int16_t pin = 6, uint16_t type = NEO_GRB + NEO_KHZ800) : n_(n), pin_(pin), rgb_((type & 0xFF) == NEO_RGB) { data_ = (uint8_t *)calloc(n, 3); }
  ~Adafruit_NeoPixel() { free(data_); }
  void begin() { pinMode(pin_, OUTPUT); digitalWrite(pin_, LOW); }
  bool canShow() { return micros() - shown_ >= 300; }
  void show() {
    if (!data_) return;
    while (!canShow()) {}
    volatile uint8_t *port = portOutputRegister(digitalPinToPort(pin_));
    const uint8_t mask = digitalPinToBitMask(pin_), sreg = SREG;
    cli();
    uint8_t hi = *port | mask, lo = *port & ~mask, b = 0, bit = 0;
    uint16_t left = n_ * 3;
    const uint8_t *p = data_;
    // 20 clocks for a bit: 7 high for a 0, 13 for a 1.
    asm volatile(
      "2: ld %[b], Z+\n ldi %[bit], 8\n"
      "1: st X, %[hi]\n rjmp .+0\n rjmp .+0\n sbrs %[b], 7\n st X, %[lo]\n lsl %[b]\n rjmp .+0\n rjmp .+0\n st X, %[lo]\n nop\n dec %[bit]\n brne 1b\n"
      "sbiw %[left], 1\n brne 2b\n"
      : [b] "+r" (b), [bit] "+d" (bit), [left] "+w" (left), "+z" (p) : "x" (port), [hi] "r" (hi), [lo] "r" (lo) : "memory");
    SREG = sreg;
    shown_ = micros();
  }
  void setPixelColor(uint16_t k, uint8_t r, uint8_t g, uint8_t b, uint8_t = 0) {
    if (k >= n_ || !data_) return;
    if (bright_) { r = r * bright_ >> 8; g = g * bright_ >> 8; b = b * bright_ >> 8; }
    uint8_t *p = data_ + 3 * k;
    p[0] = rgb_ ? r : g; p[1] = rgb_ ? g : r; p[2] = b;
  }
  void setPixelColor(uint16_t k, uint32_t c) { setPixelColor(k, (uint8_t)(c >> 16), (uint8_t)(c >> 8), (uint8_t)c); }
  uint32_t getPixelColor(uint16_t k) const {
    if (k >= n_) return 0;
    const uint8_t *p = data_ + 3 * k;
    uint8_t v[] = {p[rgb_ ? 0 : 1], p[rgb_ ? 1 : 0], p[2]};
    if (bright_) for (uint8_t i = 0; i < 3; i++) v[i] = ((uint16_t)v[i] << 8) / bright_;
    return Color(v[0], v[1], v[2]);
  }
  void fill(uint32_t c = 0, uint16_t from = 0, uint16_t count = 0) { for (uint16_t k = from, end = count ? min((uint16_t)(from + count), n_) : n_; k < end; k++) setPixelColor(k, c); }
  void clear() { memset(data_, 0, n_ * 3); }
  /** 0–255; what is set already is changed too. */
  void setBrightness(uint8_t b) {
    uint8_t next = b + 1;
    if (next == bright_) return;
    uint8_t old = bright_ - 1;
    uint16_t scale = old == 0 ? 0 : b == 255 ? 65535 / old : (((uint16_t)next << 8) - 1) / old;
    for (uint16_t k = 0; k < n_ * 3; k++) data_[k] = (data_[k] * (uint32_t)scale) >> 8;
    bright_ = next;
  }
  uint8_t getBrightness() const { return bright_ - 1; }
  uint16_t numPixels() const { return n_; }
  uint8_t *getPixels() const { return data_; }
  static uint32_t Color(uint8_t r, uint8_t g, uint8_t b) { return ((uint32_t)r << 16) | ((uint32_t)g << 8) | b; }
  static uint32_t Color(uint8_t r, uint8_t g, uint8_t b, uint8_t w) { return ((uint32_t)w << 24) | Color(r, g, b); }
  /** Hue 0–65535 round the circle of colors. */
  static uint32_t ColorHSV(uint16_t hue, uint8_t sat = 255, uint8_t val = 255) {
    uint16_t h = (hue * 1530L + 32768) / 65536;
    uint8_t r = 0, g = 0, b = 0, x = h % 255;
    switch (h / 255) {
      case 0: r = 255; g = x; break;
      case 1: r = 255 - x; g = 255; break;
      case 2: g = 255; b = x; break;
      case 3: g = 255 - x; b = 255; break;
      case 4: r = x; b = 255; break;
      case 5: r = 255; b = 255 - x; break;
      default: r = 255;
    }
    uint16_t v = val + 1, s = sat + 1; uint8_t w = 255 - sat;
    return Color((((r * s) >> 8) + w) * v >> 8, (((g * s) >> 8) + w) * v >> 8, (((b * s) >> 8) + w) * v >> 8);
  }
  static uint8_t gamma8(uint8_t x) { return ((uint32_t)x * x * x / 255 + 127) / 255; }
  static uint32_t gamma32(uint32_t c) { return Color(gamma8(c >> 16), gamma8(c >> 8), gamma8(c)); }
  void rainbow(uint16_t first = 0, int8_t reps = 1, uint8_t sat = 255, uint8_t val = 255, bool gammify = true) {
    for (uint16_t k = 0; k < n_; k++) {
      uint32_t c = ColorHSV(first + (k * reps * 65536) / n_, sat, val);
      setPixelColor(k, gammify ? gamma32(c) : c);
    }
  }

 private:
  uint16_t n_;
  int16_t pin_;
  bool rgb_;
  uint8_t *data_, bright_ = 0;
  unsigned long shown_ = 0;
};
