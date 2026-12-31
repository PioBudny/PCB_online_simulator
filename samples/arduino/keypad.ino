// Keypad and LED matrix: the key that you press is shown on the matrix (and in the serial monitor).
// Keypad: rows on D9 to D6, columns on D5 to D2. MAX7219: DIN D12, CLK D11, CS D10.
#include <Keypad.h>
#include <LedControl.h>
#include <Adafruit_GFX.h>      // for its letters

char keys[4][4] = {
  {'1', '2', '3', 'A'},
  {'4', '5', '6', 'B'},
  {'7', '8', '9', 'C'},
  {'*', '0', '#', 'D'},
};
byte rows[] = {9, 8, 7, 6}, cols[] = {5, 4, 3, 2};
Keypad pad = Keypad(makeKeymap(keys), rows, cols, 4, 4);
LedControl matrix(12, 11, 10, 1);

/** A letter is 5 columns of dots, the top one in bit 0. */
void show(char c) {
  for (int x = 0; x < 5; x++) {
    byte dots = pgm_read_byte(&gfxFont[(c - ' ') * 5 + x]);
    for (int y = 0; y < 8; y++) matrix.setLed(0, y, x + 1, dots >> y & 1);
  }
}

void setup() {
  Serial.begin(9600);
  matrix.shutdown(0, false);   // it sleeps after power on
  matrix.setIntensity(0, 8);   // brightness, 0–15
  show('?');
}

void loop() {
  char key = pad.getKey();
  if (key) {
    Serial.println(key);
    show(key);
  }
}
