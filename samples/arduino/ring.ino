// A ring of 16 addressable LEDs (WS2812B): all the colors run round it. DIN to D6.
#include <Adafruit_NeoPixel.h>

const int LEDS = 16;
Adafruit_NeoPixel ring(LEDS, 6, NEO_GRB + NEO_KHZ800);

void setup() {
  ring.begin();
  ring.setBrightness(60);      // 0–255; all LEDs at full white would take more than the USB port gives
}

void loop() {
  static unsigned int first = 0;
  for (int k = 0; k < LEDS; k++) ring.setPixelColor(k, ring.ColorHSV(first + k * 65536L / LEDS));
  ring.show();                 // sends the colors to the LEDs
  first += 1500;
  delay(30);
}
