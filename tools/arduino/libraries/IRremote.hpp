// Infrared remotes with the NEC code: an interrupt times each change on the receiver's pin. Written for this simulator with the
// function names of the IRremote library. Sending switches the pin itself, at the carrier's rate (NEC only).
#pragma once
#include <Arduino.h>
#include <util/delay_basic.h>

#define ENABLE_LED_FEEDBACK true
#define DISABLE_LED_FEEDBACK false
#define IRDATA_FLAGS_IS_REPEAT 0x01
typedef enum { UNKNOWN = 0, NEC = 8 } decode_type_t;
struct IRData { decode_type_t protocol; uint16_t address, command, extra, numberOfBits; uint8_t flags; uint32_t decodedRawData; };
struct decode_results { decode_type_t decode_type; uint32_t value; int bits; };

namespace ir_ {
/** 0: waits for a start, 1-32: bits, 33 and 40: the last light (of a frame, of a repeated one), 255: done. */
inline volatile uint8_t state = 0;
inline volatile bool was = true, again = false;
inline volatile unsigned long bits, at, light;
inline uint8_t pin;
inline void edge() {
  bool now = digitalRead(pin);
  if (now == was) return;
  was = now;
  unsigned long t = micros(), d = t - at;
  at = t;
  if (state == 255) return;
  if (now) { light = d; if (state == 33 || state == 40) { again = state == 40; state = 255; } return; }
  // The light comes on again after a dark time of `d`.
  if (light > 7000) state = d > 3500 ? 1 : 40;
  else if (state >= 1 && state <= 32) { bits = bits >> 1 | (d > 1100 ? 0x80000000UL : 0); state = state + 1; }
}
}
ISR(PCINT0_vect) { ir_::edge(); }
ISR(PCINT1_vect) { ir_::edge(); }
ISR(PCINT2_vect) { ir_::edge(); }

class IRrecv {
 public:
  IRData decodedIRData = {};
  IRrecv() {}
  IRrecv(uint8_t pin) { ir_::pin = pin; }
  void begin(uint8_t pin, bool = false, uint8_t = 0) { ir_::pin = pin; start(); }
  void enableIRIn() { start(); }
  void start() {
    pinMode(ir_::pin, INPUT);
    *digitalPinToPCMSK(ir_::pin) |= _BV(digitalPinToPCMSKbit(ir_::pin));
    *digitalPinToPCICR(ir_::pin) |= _BV(digitalPinToPCICRbit(ir_::pin));
    resume();
  }
  void stop() { *digitalPinToPCMSK(ir_::pin) &= ~_BV(digitalPinToPCMSKbit(ir_::pin)); }
  bool decode() {
    if (ir_::state != 255) return false;
    if (ir_::again) { decodedIRData.flags = IRDATA_FLAGS_IS_REPEAT; return true; }
    uint32_t w = ir_::bits;
    uint8_t a = w, b = w >> 8, c = w >> 16, d = w >> 24;
    decodedIRData = {(uint8_t)(c ^ d) == 0xFF ? NEC : UNKNOWN, (uint8_t)(a ^ b) == 0xFF ? a : (uint16_t)w, c, 0, 32, 0, w};
    return true;
  }
  /** The older way: the value is the bits as they came, the first one highest. */
  bool decode(decode_results *r) {
    if (!decode()) return false;
    r->value = 0;
    for (uint8_t k = 0; k < 32; k++) r->value = r->value << 1 | ((decodedIRData.decodedRawData >> k) & 1);
    if (decodedIRData.flags) r->value = 0xFFFFFFFF;
    r->bits = 32; r->decode_type = decodedIRData.protocol;
    return true;
  }
  void resume() { ir_::state = 0; }
  bool isIdle() { return ir_::state == 0; }
  bool printIRResultShort(Print *out) {
    out->print(F("Protocol=")); out->print(decodedIRData.protocol == NEC ? F("NEC") : F("UNKNOWN"));
    out->print(F(" Address=0x")); out->print(decodedIRData.address, HEX);
    out->print(F(" Command=0x")); out->print(decodedIRData.command, HEX);
    if (decodedIRData.flags) out->print(F(" Repeat"));
    out->println();
    return true;
  }
};
inline IRrecv IrReceiver;

class IRsend {
 public:
  IRsend() {}
  IRsend(uint8_t pin) { setSendPin(pin); }
  void begin(uint8_t pin, bool = false, uint8_t = 0) { setSendPin(pin); }
  void begin() { setSendPin(pin); }
  void setSendPin(uint8_t p) { pin = p; pinMode(p, OUTPUT); digitalWrite(p, LOW); }
  /** The carrier of the light that follows, in kHz (a TSOP38238 passes 38). */
  void enableIROut(uint_fast8_t khz) { rate = khz; }
  /** Light with the carrier for `us` microseconds (on a third of each period, as the remotes send it). */
  void mark(unsigned int us) {
    volatile uint8_t *out = portOutputRegister(digitalPinToPort(pin));
    uint8_t mask = digitalPinToBitMask(pin);
    // Turns of _delay_loop_2 take 4 cycles; the rest of each half takes about 8.
    uint16_t period = F_CPU / 1000UL / rate, on = (period / 3 - 8) / 4, off = (period - period / 3 - 16) / 4;
    for (uint16_t n = (uint32_t)us * rate / 1000; n; n--) {
      *out |= mask;
      _delay_loop_2(on);
      *out &= ~mask;
      _delay_loop_2(off);
    }
  }
  void space(unsigned int us) { digitalWrite(pin, LOW); if (us > 16000) delay(us / 1000); else delayMicroseconds(us); }
  /** A frame of the NEC code, then `repeats` short ones, 108 ms apart. */
  void sendNEC(uint16_t address, uint16_t command, int_fast8_t repeats = 0) {
    uint16_t a = address > 0xFF ? address : address | (uint16_t)(uint8_t)~address << 8;
    uint16_t c = command > 0xFF ? command : command | (uint16_t)(uint8_t)~command << 8;
    sendNECRaw((uint32_t)c << 16 | a, repeats);
  }
  void sendNECRaw(uint32_t data, int_fast8_t repeats = 0) {
    unsigned long start = millis();
    enableIROut(38);
    mark(9000); space(4500);
    for (uint8_t k = 0; k < 32; k++, data >>= 1) { mark(560); space(data & 1 ? 1690 : 560); }
    mark(560); space(0);
    while (repeats-- > 0) {
      while (millis() - start < 108) {}
      start = millis();
      mark(9000); space(2250); mark(560); space(0);
    }
  }
 private:
  uint8_t pin = 3, rate = 38;
};
inline IRsend IrSender;
