// A clock on a color display: DS3231 on I2C (SDA A4, SCL A5), ST7735 on SPI (SCK D13, SDA D11, A0 D9, RES D8, CS D10).
#include <Adafruit_ST7735.h>
#include <RTClib.h>

Adafruit_ST7735 tft(10, 9, 8);   // CS, A0 (data or command), RES
RTC_DS3231 rtc;

void setup() {
  rtc.begin();
  tft.initR(INITR_BLACKTAB);
  tft.fillScreen(ST77XX_BLACK);
  tft.drawRoundRect(6, 40, 116, 40, 8, ST77XX_CYAN);
}

void loop() {
  static int last = -1;
  DateTime now = rtc.now();
  if (now.second() == last) return;
  last = now.second();
  char text[] = "hh:mm:ss", date[] = "YYYY-MM-DD";
  tft.setTextColor(ST77XX_YELLOW, ST77XX_BLACK);   // with a background: the new text covers the old one
  tft.setTextSize(2);
  tft.setCursor(17, 53);
  tft.print(now.toString(text));
  tft.setTextColor(ST77XX_WHITE, ST77XX_BLACK);
  tft.setCursor(5, 98);
  tft.print(now.toString(date));
}
