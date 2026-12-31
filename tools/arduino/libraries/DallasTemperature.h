// DS18B20 thermometers on a 1-Wire bus, with the functions of the DallasTemperature library. Written for this simulator.
#pragma once
#include <OneWire.h>

typedef uint8_t DeviceAddress[8];
#define DEVICE_DISCONNECTED_C -127
#define DEVICE_DISCONNECTED_F -196.6
#define DEVICE_DISCONNECTED_RAW -7040

class DallasTemperature {
  OneWire *wire;
  uint8_t devices = 0, bits = 9;
  bool waits = true;
  static bool known(uint8_t family) { return family == 0x28 || family == 0x22 || family == 0x10; }
  bool readMemory(const uint8_t *a, uint8_t *m) {
    if (!wire->reset()) return false;
    wire->select(a);
    wire->write(0xBE);
    wire->read_bytes(m, 9);
    return OneWire::crc8(m, 8) == m[8] && (m[4] || m[7]);
  }

public:
  DallasTemperature() {}
  DallasTemperature(OneWire *w) : wire(w) {}
  void setOneWire(OneWire *w) { wire = w; }
  void begin() {
    DeviceAddress a;
    devices = 0, bits = 9;
    wire->reset_search();
    while (wire->search(a))
      if (OneWire::crc8(a, 7) == a[7] && known(a[0])) devices++, bits = max(bits, getResolution(a));
  }
  uint8_t getDeviceCount() { return devices; }
  uint8_t getDS18Count() { return devices; }
  bool validAddress(const uint8_t *a) { return OneWire::crc8(a, 7) == a[7]; }
  bool validFamily(const uint8_t *a) { return known(a[0]); }
  bool getAddress(uint8_t *a, uint8_t index) {
    wire->reset_search();
    for (uint8_t k = 0; wire->search(a);)
      if (validAddress(a) && known(a[0]) && k++ == index) return true;
    return false;
  }
  bool isConnected(const uint8_t *a) { uint8_t m[9]; return readMemory(a, m); }
  uint8_t getResolution() { return bits; }
  uint8_t getResolution(const uint8_t *a) { uint8_t m[9]; return readMemory(a, m) ? 9 + ((m[4] >> 5) & 3) : 0; }
  bool setResolution(const uint8_t *a, uint8_t n) {
    uint8_t m[9];
    if (!readMemory(a, m)) return false;
    wire->reset();
    wire->select(a);
    wire->write(0x4E), wire->write(m[2]), wire->write(m[3]), wire->write(((constrain(n, 9, 12) - 9) << 5) | 0x1F);
    bits = max(bits, n);
    return true;
  }
  void setResolution(uint8_t n) {
    DeviceAddress a;
    bits = constrain(n, 9, 12);
    for (uint8_t k = 0; k < devices; k++) if (getAddress(a, k)) setResolution(a, bits);
  }
  void setWaitForConversion(bool w) { waits = w; }
  bool getWaitForConversion() { return waits; }
  bool isConversionComplete() { return wire->read_bit(); }
  uint16_t millisToWaitForConversion(uint8_t n) { return n == 9 ? 94 : n == 10 ? 188 : n == 11 ? 375 : 750; }
  uint16_t millisToWaitForConversion() { return millisToWaitForConversion(bits); }
  void wait() {
    if (!waits) return;
    for (uint32_t from = millis(); !isConversionComplete() && millis() - from < millisToWaitForConversion(bits);) {}
  }
  void requestTemperatures() { wire->reset(); wire->skip(); wire->write(0x44); wait(); }
  bool requestTemperaturesByAddress(const uint8_t *a) { wire->reset(); wire->select(a); wire->write(0x44); wait(); return true; }
  bool requestTemperaturesByIndex(uint8_t k) { DeviceAddress a; return getAddress(a, k) && requestTemperaturesByAddress(a); }
  int16_t getTemp(const uint8_t *a) {
    uint8_t m[9];
    return readMemory(a, m) ? (int16_t)((m[1] << 8) | m[0]) * 8 : DEVICE_DISCONNECTED_RAW;
  }
  float getTempC(const uint8_t *a) { const int16_t r = getTemp(a); return r <= DEVICE_DISCONNECTED_RAW ? DEVICE_DISCONNECTED_C : r / 128.0; }
  float getTempF(const uint8_t *a) { return toFahrenheit(getTempC(a)); }
  float getTempCByIndex(uint8_t k) { DeviceAddress a; return getAddress(a, k) ? getTempC(a) : DEVICE_DISCONNECTED_C; }
  float getTempFByIndex(uint8_t k) { DeviceAddress a; return getAddress(a, k) ? getTempF(a) : DEVICE_DISCONNECTED_F; }
  static float toFahrenheit(float c) { return c * 1.8 + 32; }
  static float toCelsius(float f) { return (f - 32) / 1.8; }
};
