// Matrix keypads: each row is pulled low in turn and the columns are read. Written for this simulator with the function
// names of the Keypad library by Mark Stanley and Alexander Brevig (one key at a time).
#pragma once
#include <Arduino.h>

#define makeKeymap(x) ((char *)x)
const char NO_KEY = '\0';
typedef enum { IDLE, PRESSED, HOLD, RELEASED } KeyState;

class Keypad {
 public:
  Keypad(char *keymap, uint8_t *row, uint8_t *col, uint8_t rows, uint8_t cols) : map_(keymap), row_(row), col_(col), rows_(rows), cols_(cols) {}
  /** The key that has just been pressed, else NO_KEY. */
  char getKey() {
    if (millis() - looked_ < debounce_) return NO_KEY;
    looked_ = millis();
    char now = scan();
    if (now == key_) {
      if (now && state_ == PRESSED && millis() - since_ > hold_) change(HOLD);
      else if (!now && state_ == RELEASED) change(IDLE);
      return NO_KEY;
    }
    if (now) last_ = now;
    key_ = now;
    since_ = millis();
    change(now ? PRESSED : RELEASED);
    return now;
  }
  bool getKeys() { return getKey() != NO_KEY; }
  char waitForKey() { char k; while ((k = getKey()) == NO_KEY) {} return k; }
  bool isPressed(char k) { return key_ == k; }
  KeyState getState() { return state_; }
  bool keyStateChanged() { bool c = changed_; changed_ = false; return c; }
  void setDebounceTime(unsigned int ms) { debounce_ = ms ? ms : 1; }
  void setHoldTime(unsigned int ms) { hold_ = ms; }
  void addEventListener(void (*heard)(char)) { heard_ = heard; }

 private:
  char *map_, key_ = NO_KEY, last_ = NO_KEY;
  uint8_t *row_, *col_, rows_, cols_;
  unsigned long looked_ = 0, since_ = 0;
  unsigned int debounce_ = 10, hold_ = 500;
  KeyState state_ = IDLE;
  bool changed_ = false;
  void (*heard_)(char) = nullptr;
  void change(KeyState s) { state_ = s; changed_ = true; if (heard_) heard_(last_); }
  char scan() {
    char found = NO_KEY;
    for (uint8_t c = 0; c < cols_; c++) pinMode(col_[c], INPUT_PULLUP);
    for (uint8_t r = 0; r < rows_; r++) {
      pinMode(row_[r], OUTPUT);
      digitalWrite(row_[r], LOW);
      for (uint8_t c = 0; c < cols_; c++) if (!found && digitalRead(col_[c]) == LOW) found = map_[r * cols_ + c];
      pinMode(row_[r], INPUT);
    }
    return found;
  }
};
