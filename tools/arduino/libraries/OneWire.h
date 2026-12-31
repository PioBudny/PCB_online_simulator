// 1-Wire bus of an Arduino pin, with the functions of the OneWire library. Written for this simulator.
#pragma once
#include <Arduino.h>

class OneWire {
  uint8_t pin, bit;
  volatile uint8_t *mode, *out, *in;
  uint8_t rom[8], lastDiscrepancy;
  bool lastDevice;
  void low() { *mode |= bit; }
  void release() { *mode &= ~bit; }

public:
  OneWire() {}
  OneWire(uint8_t p) { begin(p); }
  void begin(uint8_t p) {
    pin = p;
    pinMode(p, INPUT);
    digitalWrite(p, LOW);
    bit = digitalPinToBitMask(p);
    const uint8_t port = digitalPinToPort(p);
    mode = portModeRegister(port), out = portOutputRegister(port), in = portInputRegister(port);
    reset_search();
  }
  // 1: something on the wire answered.
  uint8_t reset() {
    release();
    for (uint8_t tries = 125; !(*in & bit); delayMicroseconds(2))
      if (!--tries) return 0;  // held low, or no pull-up resistor
    low();
    delayMicroseconds(480);
    noInterrupts();
    release();
    delayMicroseconds(70);
    const uint8_t here = !(*in & bit);
    interrupts();
    delayMicroseconds(410);
    return here;
  }
  void write_bit(uint8_t v) {
    noInterrupts();
    low();
    delayMicroseconds(v & 1 ? 10 : 65);
    release();
    interrupts();
    delayMicroseconds(v & 1 ? 55 : 5);
  }
  uint8_t read_bit() {
    noInterrupts();
    low();
    delayMicroseconds(3);
    release();
    delayMicroseconds(10);
    const uint8_t r = (*in & bit) != 0;
    interrupts();
    delayMicroseconds(53);
    return r;
  }
  void write(uint8_t v, uint8_t = 0) { for (uint8_t m = 1; m; m <<= 1) write_bit((v & m) != 0); }
  void write_bytes(const uint8_t *b, uint16_t n, bool = false) { while (n--) write(*b++); }
  uint8_t read() {
    uint8_t v = 0;
    for (uint8_t m = 1; m; m <<= 1) if (read_bit()) v |= m;
    return v;
  }
  void read_bytes(uint8_t *b, uint16_t n) { while (n--) *b++ = read(); }
  void select(const uint8_t address[8]) { write(0x55); write_bytes(address, 8); }
  void skip() { write(0xCC); }
  void depower() {}

  void reset_search() { lastDiscrepancy = 0; lastDevice = false; memset(rom, 0, 8); }
  void target_search(uint8_t family) { reset_search(); rom[0] = family; lastDiscrepancy = 64; }
  // The next device's address; false: there are no more.
  bool search(uint8_t *address, bool normal = true) {
    if (lastDevice || !reset()) { reset_search(); return false; }
    write(normal ? 0xF0 : 0xEC);
    uint8_t zero = 0;
    for (uint8_t n = 1; n <= 64; n++) {
      uint8_t &b = rom[(n - 1) >> 3];
      const uint8_t m = 1 << ((n - 1) & 7);
      const uint8_t one = read_bit(), nil = read_bit();
      if (one && nil) { reset_search(); return false; }
      bool way;
      if (one != nil) way = one;
      else {
        way = n < lastDiscrepancy ? (b & m) != 0 : n == lastDiscrepancy;
        if (!way) zero = n;
      }
      if (way) b |= m; else b &= ~m;
      write_bit(way);
    }
    lastDiscrepancy = zero;
    lastDevice = !zero;
    memcpy(address, rom, 8);
    return true;
  }
  static uint8_t crc8(const uint8_t *b, uint8_t n) {
    uint8_t c = 0;
    while (n--) {
      uint8_t v = *b++;
      for (uint8_t k = 8; k; k--, v >>= 1) c = (c ^ v) & 1 ? (c >> 1) ^ 0x8C : c >> 1;
    }
    return c;
  }
};
