// Character LCD wired with 4 data wires: a greeting, a heart made of dots, and the seconds since the start.
// RS to D12, E to D11, D4-D7 to D5, D4, D3, D2; R/W to GND, contrast (V0) to the middle of a potentiometer.
#include <LiquidCrystal.h>

LiquidCrystal lcd(12, 11, 5, 4, 3, 2);
byte heart[8] = {0b00000, 0b01010, 0b11111, 0b11111, 0b01110, 0b00100, 0b00000, 0b00000};

void setup() {
  lcd.begin(16, 2);          // 16 columns, 2 rows (20, 4 for the LCD2004)
  lcd.createChar(0, heart);
  lcd.setCursor(1, 0);
  lcd.print("Hello, world!");
  lcd.write(byte(0));
}

void loop() {
  lcd.setCursor(0, 1);       // first column, second row
  lcd.print("Time: ");
  lcd.print(millis() / 1000);
  lcd.print(" s ");
  delay(100);
}
