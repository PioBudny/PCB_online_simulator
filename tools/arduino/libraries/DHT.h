// DHT11 and DHT22 sensors, with the functions of the Adafruit DHT library. Written for this simulator.
#pragma once
#include <Arduino.h>

static const uint8_t DHT11 = 11, DHT12 = 12, DHT21 = 21, DHT22 = 22, AM2301 = 21, AM2302 = 22;

class DHT {
  uint8_t pin, type, data[5];
  uint32_t last = 0;
  bool good = false;
  // Loop turns while the pin stays at a level (0: it never ended).
  uint16_t stays(bool level) {
    const uint8_t bit = digitalPinToBitMask(pin);
    volatile uint8_t *in = portInputRegister(digitalPinToPort(pin));
    uint16_t n = 1;
    while (((*in & bit) != 0) == level) if (!++n || n > 3000) return 0;
    return n;
  }

public:
  DHT(uint8_t p, uint8_t t, uint8_t = 6) : pin(p), type(t) {}
  void begin(uint8_t = 55) { pinMode(pin, INPUT_PULLUP); last = millis() - 2000; }
  bool read(bool force = false) {
    if (!force && millis() - last < 2000) return good;
    last = millis();
    good = false;
    memset(data, 0, 5);
    pinMode(pin, INPUT_PULLUP);
    delay(1);
    pinMode(pin, OUTPUT);
    digitalWrite(pin, LOW);
    if (type == DHT11 || type == DHT12) delay(20);
    else delayMicroseconds(1100);
    uint16_t low[40], high[40];
    pinMode(pin, INPUT_PULLUP);
    delayMicroseconds(55);
    noInterrupts();
    bool ok = stays(false) && stays(true);
    for (uint8_t k = 0; ok && k < 40; k++) ok = (low[k] = stays(false)) && (high[k] = stays(true));
    interrupts();
    if (!ok) return false;
    for (uint8_t k = 0; k < 40; k++) data[k / 8] = (data[k / 8] << 1) | (high[k] > low[k]);
    return good = data[4] == ((data[0] + data[1] + data[2] + data[3]) & 0xFF);
  }
  float readTemperature(bool fahrenheit = false, bool force = false) {
    if (!read(force)) return NAN;
    float t = type == DHT11 || type == DHT12 ? data[2] + (data[3] & 0x7F) * 0.1 : ((uint16_t)(data[2] & 0x7F) << 8 | data[3]) * 0.1;
    if ((type == DHT11 || type == DHT12 ? data[3] : data[2]) & 0x80) t = -t;
    return fahrenheit ? convertCtoF(t) : t;
  }
  float readHumidity(bool force = false) {
    if (!read(force)) return NAN;
    return type == DHT11 || type == DHT12 ? data[0] + data[1] * 0.1 : ((uint16_t)data[0] << 8 | data[1]) * 0.1;
  }
  float convertCtoF(float c) { return c * 1.8 + 32; }
  float convertFtoC(float f) { return (f - 32) / 1.8; }
  float computeHeatIndex(bool fahrenheit = true) { return computeHeatIndex(readTemperature(fahrenheit), readHumidity(), fahrenheit); }
  float computeHeatIndex(float t, float h, bool fahrenheit = true) {
    if (!fahrenheit) t = convertCtoF(t);
    float hi = 0.5 * (t + 61.0 + (t - 68.0) * 1.2 + h * 0.094);
    if (hi > 79) hi = -42.379 + 2.04901523 * t + 10.14333127 * h - 0.22475541 * t * h - 0.00683783 * t * t - 0.05481717 * h * h + 0.00122874 * t * t * h + 0.00085282 * t * h * h - 0.00000199 * t * t * h * h;
    return fahrenheit ? hi : convertFtoC(hi);
  }
};
