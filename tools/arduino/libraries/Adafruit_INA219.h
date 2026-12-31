// INA219 current sensor. Written for this simulator with the function names of the Adafruit INA219 library.
#pragma once
#include <Arduino.h>
#include <Wire.h>

class Adafruit_INA219 {
 public:
  Adafruit_INA219(uint8_t address = 0x40) : address_(address) {}
  bool begin(TwoWire *wire = &Wire) {
    wire_ = wire;
    wire->begin();
    wire->beginTransmission(address_);
    if (wire->endTransmission()) return false;
    setCalibration_32V_2A();
    return true;
  }
  void setCalibration_32V_2A() { set(4096, 0x399F, 0.1f, 2); }
  void setCalibration_32V_1A() { set(10240, 0x399F, 0.04f, 0.8f); }
  void setCalibration_16V_400mA() { set(8192, 0x019F, 0.05f, 1); }
  float getBusVoltage_V() { return (int16_t)((read(2) >> 3) * 4) * 0.001f; }
  float getShuntVoltage_mV() { return (int16_t)read(1) * 0.01f; }
  float getCurrent_mA() { write(5, cal_); return (int16_t)read(4) * current_; }
  float getPower_mW() { write(5, cal_); return (int16_t)read(3) * power_; }

 private:
  uint8_t address_;
  TwoWire *wire_ = &Wire;
  uint16_t cal_ = 4096;
  float current_ = 0.1f, power_ = 2;
  void set(uint16_t cal, uint16_t config, float current, float power) { cal_ = cal; current_ = current; power_ = power; write(5, cal); write(0, config); }
  uint16_t read(uint8_t reg) {
    wire_->beginTransmission(address_); wire_->write(reg); wire_->endTransmission();
    wire_->requestFrom(address_, (uint8_t)2);
    uint16_t h = wire_->read();
    return h << 8 | wire_->read();
  }
  void write(uint8_t reg, uint16_t v) { wire_->beginTransmission(address_); wire_->write(reg); wire_->write(v >> 8); wire_->write(v & 255); wire_->endTransmission(); }
};
