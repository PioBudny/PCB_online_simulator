// attachInterrupt() for pins 2 and 3: the compiler's package leaves this file of the Arduino core out. A sketch that uses it
// gets it by itself (src/lib/arduino/compile.ts).
#pragma once
#include <Arduino.h>
#include <avr/interrupt.h>

namespace interrupts_ { inline void (*volatile run[2])(void); }
extern "C" {
void attachInterrupt(uint8_t n, void (*f)(void), int mode) {
  if (n > 1) return;
  interrupts_::run[n] = f;
  EICRA = (EICRA & ~(3 << (2 * n))) | (mode << (2 * n));
  EIMSK |= 1 << n;
}
void detachInterrupt(uint8_t n) {
  if (n > 1) return;
  EIMSK &= ~(1 << n);
  interrupts_::run[n] = nullptr;
}
}
ISR(INT0_vect) { if (interrupts_::run[0]) interrupts_::run[0](); }
ISR(INT1_vect) { if (interrupts_::run[1]) interrupts_::run[1](); }
