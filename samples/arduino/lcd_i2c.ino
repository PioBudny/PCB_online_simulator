// Character LCD with an I2C backpack: only two signal wires, SDA to A4 and SCL to A5.
#include <Wire.h>
#include <LiquidCrystal_I2C.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);  // address (or 0x3F), columns, rows (20, 4 for the LCD2004)

void setup() {
  lcd.init();
  lcd.backlight();
  lcd.print("Knob on A0:");
}

void loop() {
  int value = analogRead(A0);
  lcd.setCursor(0, 1);
  lcd.print(value * 5.0 / 1023.0);
  lcd.print(" V  ");
  int bar = map(value, 0, 1023, 0, 8);
  for (int i = 0; i < 8; i++) lcd.write(i < bar ? byte(0xFF) : byte('.'));
  delay(100);
}
