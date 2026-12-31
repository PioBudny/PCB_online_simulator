// BMP280 on I2C: SDA to A4, SCL to A5, VCC to 3V3 (not 5V!).
#include <Wire.h>
#include <Adafruit_BMP280.h>

Adafruit_BMP280 bmp;

void setup() {
  Serial.begin(9600);
  if (!bmp.begin(0x76)) {           // 0x77 with SDO at 3V3
    Serial.println("BMP280 not found");
    while (true) {}
  }
}

void loop() {
  Serial.print(bmp.readPressure() / 100, 1);
  Serial.print(" hPa  ");
  Serial.print(bmp.readTemperature(), 1);
  Serial.print(" C  ");
  Serial.print(bmp.readAltitude(1013.25), 0);
  Serial.println(" m");
  delay(500);
}
