// The commands of character LCDs (HD44780), shared by LiquidCrystal.h and LiquidCrystal_I2C.h: a class that says how a
// byte is sent gets the rest here. Written for this simulator with the function names of the Arduino libraries.
#pragma once
#include <Arduino.h>
#include <Print.h>

class HD44780_Print : public Print {
 public:
  void clear() { command(0x01); delay(2); }
  void home() { command(0x02); delay(2); }
  void setCursor(uint8_t col, uint8_t row) {
    if (row >= rows_) row = rows_ - 1;
    command(0x80 | (col + ((row & 1) ? 0x40 : 0) + ((row & 2) ? cols_ : 0)));
  }
  void noDisplay() { control(4, false); }
  void display() { control(4, true); }
  void noCursor() { control(2, false); }
  void cursor() { control(2, true); }
  void noBlink() { control(1, false); }
  void blink() { control(1, true); }
  void scrollDisplayLeft() { command(0x18); }
  void scrollDisplayRight() { command(0x1c); }
  void leftToRight() { mode(2, true); }
  void rightToLeft() { mode(2, false); }
  void autoscroll() { mode(1, true); }
  void noAutoscroll() { mode(1, false); }
  void createChar(uint8_t location, const uint8_t dots[]) {
    command(0x40 | ((location & 7) << 3));
    for (uint8_t i = 0; i < 8; i++) send(dots[i], true);
  }
  void createChar(uint8_t location, const char *dots) {
    command(0x40 | ((location & 7) << 3));
    for (uint8_t i = 0; i < 8; i++) send(pgm_read_byte(dots++), true);
  }
  void command(uint8_t value) { send(value, false); }
  virtual size_t write(uint8_t value) { send(value, true); return 1; }
  using Print::write;

 protected:
  uint8_t cols_ = 16, rows_ = 1, control_ = 4, mode_ = 2;
  virtual void send(uint8_t value, bool characters) = 0;
  void control(uint8_t bit, bool on) { control_ = on ? control_ | bit : control_ & ~bit; command(0x08 | control_); }
  void mode(uint8_t bit, bool on) { mode_ = on ? mode_ | bit : mode_ & ~bit; command(0x04 | mode_); }
  /** After the data width is set: one or more rows, display on, cleared, writing to the right. */
  void setUp(uint8_t cols, uint8_t rows, uint8_t function) {
    cols_ = cols;
    rows_ = rows;
    command(0x20 | function | (rows > 1 ? 8 : 0));
    control_ = 4;
    command(0x08 | control_);
    clear();
    mode_ = 2;
    command(0x04 | mode_);
  }
};
