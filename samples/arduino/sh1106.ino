// Waveshare 1.3" OLED (SH1106, 128 x 64 dots) on SPI: CLK to D13, DIN to D11, CS to D10, RES to D9, D/C to D8.
// The 0.96" one has an SSD1306: include Adafruit_SSD1306.h, and use Adafruit_SSD1306 and display.begin().
#include <SPI.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SH110X.h>

Adafruit_SH1106G display(128, 64, &SPI, 8, 9, 10);  // D/C, RES, CS
int x = 20, y = 40, dx = 3, dy = 2;

void setup() {
  Serial.begin(9600);
  if (!display.begin()) {
    Serial.println("Not enough memory");
    while (true) {}
  }
  display.setTextColor(SH110X_WHITE);
}

void loop() {
  display.clearDisplay();
  display.setTextSize(2);
  display.setCursor(4, 0);
  display.print("Bouncing");
  display.drawRect(0, 18, 128, 46, SH110X_WHITE);
  x += dx;
  y += dy;
  if (x < 8 || x > 119) dx = -dx;
  if (y < 26 || y > 55) dy = -dy;
  display.fillCircle(x, y, 5, SH110X_WHITE);
  display.display();
}
