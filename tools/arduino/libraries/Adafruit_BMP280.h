// BMP280 pressure sensor on I2C, with the functions of the Adafruit library. Written for this simulator from the
// compensation formulas of Bosch's datasheet.
#pragma once
#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_Sensor.h>

#define BMP280_ADDRESS 0x77
#define BMP280_ADDRESS_ALT 0x76
#define BMP280_CHIPID 0x58

class Adafruit_BMP280 {
protected:
  TwoWire *wire;
  uint8_t address = BMP280_ADDRESS, control = 0x3F;
  uint16_t T1, P1;
  int16_t T2, T3, P[10];
  int32_t fine = 0;
  void put(uint8_t reg, uint8_t v) { wire->beginTransmission(address); wire->write(reg); wire->write(v); wire->endTransmission(); }
  uint32_t get(uint8_t reg, uint8_t n) {
    wire->beginTransmission(address);
    wire->write(reg);
    wire->endTransmission(false);
    wire->requestFrom(address, n);
    uint32_t v = 0;
    while (n--) v = v << 8 | (uint8_t)wire->read();
    return v;
  }
  uint16_t word(uint8_t reg) { const uint16_t v = get(reg, 2); return v << 8 | v >> 8; }

public:
  enum sensor_sampling { SAMPLING_NONE, SAMPLING_X1, SAMPLING_X2, SAMPLING_X4, SAMPLING_X8, SAMPLING_X16 };
  enum sensor_mode { MODE_SLEEP, MODE_FORCED, MODE_NORMAL = 3, MODE_SOFT_RESET_CODE = 0xB6 };
  enum sensor_filter { FILTER_OFF, FILTER_X2, FILTER_X4, FILTER_X8, FILTER_X16 };
  enum standby_duration { STANDBY_MS_1, STANDBY_MS_63, STANDBY_MS_125, STANDBY_MS_250, STANDBY_MS_500, STANDBY_MS_1000, STANDBY_MS_2000, STANDBY_MS_4000 };

  Adafruit_BMP280(TwoWire *w = &Wire) : wire(w) {}
  bool begin(uint8_t a = BMP280_ADDRESS, uint8_t chip = BMP280_CHIPID) {
    address = a;
    wire->begin();
    if (sensorID() != chip) return false;
    T1 = word(0x88), T2 = word(0x8A), T3 = word(0x8C), P1 = word(0x8E);
    for (uint8_t k = 2; k < 10; k++) P[k] = word(0x8C + 2 * k);
    setSampling();
    delay(100);
    return true;
  }
  uint8_t sensorID() { return get(0xD0, 1); }
  uint8_t getStatus() { return get(0xF3, 1); }
  void reset() { put(0xE0, 0xB6); }
  void setSampling(sensor_mode mode = MODE_NORMAL, sensor_sampling t = SAMPLING_X16, sensor_sampling p = SAMPLING_X16, sensor_filter filter = FILTER_OFF, standby_duration pause = STANDBY_MS_1) {
    control = t << 5 | p << 2 | mode;
    put(0xF5, pause << 5 | filter << 2);
    put(0xF4, control);
  }
  bool takeForcedMeasurement() {
    if ((control & 3) != MODE_FORCED) return false;
    put(0xF4, control);
    for (uint8_t n = 0; n < 100; n++) { delay(1); if (!(getStatus() & 8)) return true; }
    return false;
  }
  float readTemperature() {
    const int32_t adc = get(0xFA, 3) >> 4;
    const int32_t a = ((adc >> 3) - ((int32_t)T1 << 1)) * T2 >> 11;
    const int32_t d = (adc >> 4) - (int32_t)T1;
    fine = a + ((d * d >> 12) * T3 >> 14);
    return ((fine * 5 + 128) >> 8) / 100.0;
  }
  // Pascals.
  float readPressure() {
    readTemperature();
    const int32_t adc = get(0xF7, 3) >> 4;
    int64_t a = (int64_t)fine - 128000;
    int64_t b = a * a * P[6] + (a * P[5] << 17) + ((int64_t)P[4] << 35);
    a = (a * a * P[3] >> 8) + (a * P[2] << 12);
    a = ((((int64_t)1) << 47) + a) * P1 >> 33;
    if (!a) return 0;
    int64_t p = 1048576 - adc;
    p = ((p << 31) - b) * 3125 / a;
    const int64_t c = (int64_t)P[9] * (p >> 13) * (p >> 13) >> 25, d = (int64_t)P[8] * p >> 19;
    return (float)(((p + c + d) >> 8) + ((int64_t)P[7] << 4)) / 256;
  }
  // Metres above the place where the pressure is `sea` hPa.
  float readAltitude(float sea = 1013.25) { return 44330 * (1.0 - pow(readPressure() / 100 / sea, 0.1903)); }
  float seaLevelForAltitude(float altitude, float pressure) { return pressure / pow(1.0 - altitude / 44330.0, 5.255); }
};
