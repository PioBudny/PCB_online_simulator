// Date, time and the DS3231 clock. Written for this simulator with the function names of the Adafruit RTClib (without alarms).
#pragma once
#include <Arduino.h>
#include <Wire.h>

class TimeSpan {
 public:
  TimeSpan(int32_t s = 0) : s_(s) {}
  TimeSpan(int16_t d, int8_t h, int8_t m, int8_t s) : s_(d * 86400L + h * 3600L + m * 60 + s) {}
  int16_t days() const { return s_ / 86400L; }
  int8_t hours() const { return s_ / 3600 % 24; }
  int8_t minutes() const { return s_ / 60 % 60; }
  int8_t seconds() const { return s_ % 60; }
  int32_t totalseconds() const { return s_; }
 private:
  int32_t s_;
};

class DateTime {
 public:
  DateTime(uint32_t unix = 946684800UL) {
    uint32_t t = unix - 946684800UL;
    ss = t % 60; t /= 60; mm = t % 60; t /= 60; hh = t % 24;
    uint16_t day = t / 24;
    for (y = 0;; y++) { uint16_t n = 365 + (y % 4 == 0); if (day < n) break; day -= n; }
    for (m = 1;; m++) { uint8_t n = length(y, m); if (day < n) break; day -= n; }
    d = day + 1;
  }
  DateTime(uint16_t year, uint8_t month, uint8_t day, uint8_t hour = 0, uint8_t min = 0, uint8_t sec = 0)
      : y(year >= 2000 ? year - 2000 : year), m(month), d(day), hh(hour), mm(min), ss(sec) {}
  /** From F(__DATE__) and F(__TIME__), such as "Dec 26 2025" and "12:34:56". */
  DateTime(const __FlashStringHelper *date, const __FlashStringHelper *time) {
    char a[12], b[9];
    memcpy_P(a, date, 11); memcpy_P(b, time, 8); a[11] = b[8] = 0;
    set(a, b);
  }
  DateTime(const char *date, const char *time) { set(date, time); }
  uint16_t year() const { return 2000 + y; }
  uint8_t month() const { return m; }
  uint8_t day() const { return d; }
  uint8_t hour() const { return hh; }
  uint8_t twelveHour() const { return hh % 12 ? hh % 12 : 12; }
  uint8_t isPM() const { return hh >= 12; }
  uint8_t minute() const { return mm; }
  uint8_t second() const { return ss; }
  /** 0 = Sunday. */
  uint8_t dayOfTheWeek() const { return (days() + 6) % 7; }
  uint32_t secondstime() const { return ((days() * 24UL + hh) * 60 + mm) * 60 + ss; }
  uint32_t unixtime() const { return secondstime() + 946684800UL; }
  /** Changes YYYY, YY, MM, DD, hh, mm, ss in `s` to the numbers. */
  char *toString(char *s) const {
    for (char *p = s; *p; p++) {
      if (!strncmp(p, "YYYY", 4)) { p[0] = '2'; p[1] = '0'; two(p + 2, y); p += 3; }
      else if (!strncmp(p, "YY", 2)) two(p++, y);
      else if (!strncmp(p, "MM", 2)) two(p++, m);
      else if (!strncmp(p, "DD", 2)) two(p++, d);
      else if (!strncmp(p, "hh", 2)) two(p++, hh);
      else if (!strncmp(p, "mm", 2)) two(p++, mm);
      else if (!strncmp(p, "ss", 2)) two(p++, ss);
    }
    return s;
  }
  enum timestampOpt { TIMESTAMP_FULL, TIMESTAMP_TIME, TIMESTAMP_DATE };
  String timestamp(timestampOpt o = TIMESTAMP_FULL) const {
    char s[] = "YYYY-MM-DDThh:mm:ss";
    toString(s);
    if (o == TIMESTAMP_DATE) s[10] = 0;
    return String(o == TIMESTAMP_TIME ? s + 11 : s);
  }
  DateTime operator+(const TimeSpan &t) const { return DateTime(unixtime() + t.totalseconds()); }
  DateTime operator-(const TimeSpan &t) const { return DateTime(unixtime() - t.totalseconds()); }
  TimeSpan operator-(const DateTime &o) const { return TimeSpan((int32_t)(unixtime() - o.unixtime())); }
  bool operator<(const DateTime &o) const { return unixtime() < o.unixtime(); }
  bool operator>(const DateTime &o) const { return o < *this; }
  bool operator==(const DateTime &o) const { return unixtime() == o.unixtime(); }

 private:
  uint8_t y, m, d, hh, mm, ss;
  static uint8_t length(uint8_t y, uint8_t m) { return m == 2 ? 28 + (y % 4 == 0) : 30 + ((m + (m > 7)) & 1); }
  static void two(char *p, uint8_t v) { p[0] = '0' + v / 10; p[1] = '0' + v % 10; }
  static uint8_t number(const char *p) { return (*p >= '0' ? (*p - '0') * 10 : 0) + p[1] - '0'; }
  uint16_t days() const {
    uint16_t n = d - 1;
    for (uint8_t k = 1; k < m; k++) n += length(y, k);
    return n + 365 * y + (y + 3) / 4;
  }
  void set(const char *date, const char *time) {
    static const char names[] PROGMEM = "JanFebMarAprMayJunJulAugSepOctNovDec";
    for (m = 1; m < 12 && strncmp_P(date, names + 3 * (m - 1), 3); m++) {}
    d = number(date + 4); y = number(date + 9);
    hh = number(time); mm = number(time + 3); ss = number(time + 6);
  }
};

class RTC_DS3231 {
 public:
  bool begin(TwoWire *wire = &Wire) { wire_ = wire; wire->begin(); wire->beginTransmission(0x68); return wire->endTransmission() == 0; }
  void adjust(const DateTime &t) {
    const uint8_t v[] = {t.second(), t.minute(), t.hour(), (uint8_t)(t.dayOfTheWeek() ? t.dayOfTheWeek() : 7), t.day(), t.month(), (uint8_t)(t.year() - 2000)};
    wire_->beginTransmission(0x68);
    wire_->write((uint8_t)0);
    for (uint8_t k = 0; k < 7; k++) wire_->write(v[k] + 6 * (v[k] / 10));
    wire_->endTransmission();
    write(0x0F, read(0x0F) & ~0x80);
  }
  /** Whether the clock stood still (without its battery) and has to be set. */
  bool lostPower() { return read(0x0F) >> 7; }
  DateTime now() {
    uint8_t v[7];
    ask(0, 7);
    for (uint8_t k = 0; k < 7; k++) { uint8_t b = wire_->read() & (k == 0 ? 0x7F : k == 5 ? 0x1F : 0xFF); v[k] = b - 6 * (b >> 4); }
    return DateTime(2000 + v[6], v[5], v[4], v[2], v[1], v[0]);
  }
  float getTemperature() { ask(0x11, 2); int8_t h = wire_->read(); return h + (wire_->read() >> 6) * 0.25f; }

 private:
  TwoWire *wire_ = &Wire;
  void ask(uint8_t reg, uint8_t n) { wire_->beginTransmission(0x68); wire_->write(reg); wire_->endTransmission(); wire_->requestFrom((uint8_t)0x68, n); }
  uint8_t read(uint8_t reg) { ask(reg, 1); return wire_->read(); }
  void write(uint8_t reg, uint8_t v) { wire_->beginTransmission(0x68); wire_->write(reg); wire_->write(v); wire_->endTransmission(); }
};
