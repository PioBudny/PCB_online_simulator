// OLED display (SSD1306, 128 x 64 dots) on I2C, SDA to A4 and SCL to A5: text and a running sine wave.
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

Adafruit_SSD1306 display(128, 64, &Wire, -1);  // 128, 32 for the narrow display
int shift = 0;

void setup() {
  Serial.begin(9600);
  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {  // the display's address
    Serial.println("Not enough memory");
    while (true) {}
  }
  display.setTextColor(SSD1306_WHITE);
}

void loop() {
  display.clearDisplay();
  display.setTextSize(2);
  display.setCursor(4, 0);
  display.print("Sine wave");
  display.drawRect(0, 18, 128, 46, SSD1306_WHITE);
  for (int x = 2; x < 126; x++) display.drawPixel(x, 41 - 18 * sin((x + shift) * 0.1), SSD1306_WHITE);
  display.display();
  shift += 4;
}
