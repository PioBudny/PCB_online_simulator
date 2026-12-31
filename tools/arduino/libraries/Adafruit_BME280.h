// BME280 pressure, temperature and humidity sensor on I2C, with the functions of the Adafruit library. Written for this
// simulator from the compensation formulas of Bosch's datasheet.
#pragma once
#include <Adafruit_BMP280.h>

#define BME280_ADDRESS 0x77
#define BME280_ADDRESS_ALTERNATE 0x76

class Adafruit_BME280 : private Adafruit_BMP280 {
  uint8_t H1, H3;
  int16_t H2, H4, H5;
  int8_t H6;

public:
  using Adafruit_BMP280::sensor_sampling;
  using Adafruit_BMP280::sensor_filter;
  using Adafruit_BMP280::SAMPLING_NONE; using Adafruit_BMP280::SAMPLING_X1; using Adafruit_BMP280::SAMPLING_X2;
  using Adafruit_BMP280::SAMPLING_X4; using Adafruit_BMP280::SAMPLING_X8; using Adafruit_BMP280::SAMPLING_X16;
  using Adafruit_BMP280::FILTER_OFF; using Adafruit_BMP280::FILTER_X2; using Adafruit_BMP280::FILTER_X4;
  using Adafruit_BMP280::FILTER_X8; using Adafruit_BMP280::FILTER_X16;
  enum sensor_mode { MODE_SLEEP, MODE_FORCED, MODE_NORMAL = 3 };
  enum standby_duration { STANDBY_MS_0_5, STANDBY_MS_62_5, STANDBY_MS_125, STANDBY_MS_250, STANDBY_MS_500, STANDBY_MS_1000, STANDBY_MS_10, STANDBY_MS_20 };

  using Adafruit_BMP280::readTemperature;
  using Adafruit_BMP280::readPressure;
  using Adafruit_BMP280::readAltitude;
  using Adafruit_BMP280::seaLevelForAltitude;
  using Adafruit_BMP280::takeForcedMeasurement;

  bool begin(uint8_t a = BME280_ADDRESS, TwoWire *w = &Wire) {
    wire = w;
    if (!Adafruit_BMP280::begin(a, 0x60)) return false;
    H1 = get(0xA1, 1), H2 = word(0xE1), H3 = get(0xE3, 1);
    const uint8_t mid = get(0xE5, 1);
    H4 = (int16_t)(int8_t)get(0xE4, 1) * 16 | (mid & 15);
    H5 = (int16_t)(int8_t)get(0xE6, 1) * 16 | mid >> 4;
    H6 = get(0xE7, 1);
    setSampling();
    delay(100);
    return true;
  }
  uint32_t sensorID() { return Adafruit_BMP280::sensorID(); }
  void setSampling(sensor_mode mode = MODE_NORMAL, sensor_sampling t = SAMPLING_X16, sensor_sampling p = SAMPLING_X16, sensor_sampling h = SAMPLING_X16, sensor_filter filter = FILTER_OFF, standby_duration pause = STANDBY_MS_0_5) {
    // (It counts from the next write of the register that the others go to.)
    put(0xF2, h);
    Adafruit_BMP280::setSampling((Adafruit_BMP280::sensor_mode)mode, t, p, filter, (Adafruit_BMP280::standby_duration)pause);
  }
  // Percent.
  float readHumidity() {
    readTemperature();
    const int32_t adc = get(0xFD, 2);
    if (adc == 0x8000) return NAN;
    int32_t v = fine - 76800;
    v = (((adc << 14) - ((int32_t)H4 << 20) - (int32_t)H5 * v + 16384) >> 15) * (((((((v * H6) >> 10) * (((v * H3) >> 11) + 32768)) >> 10) + 2097152) * H2 + 8192) >> 14);
    v -= ((((v >> 15) * (v >> 15)) >> 7) * H1) >> 4;
    v = constrain(v, 0, 419430400);
    return (v >> 12) / 1024.0;
  }
};
