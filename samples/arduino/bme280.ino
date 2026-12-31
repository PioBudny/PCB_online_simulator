// BME280 on I2C: SDA to A4, SCL to A5, VCC to 3V3 (not 5V!).
#include <Wire.h>
#include <Adafruit_BME280.h>

Adafruit_BME280 bme;

void setup() {
  Serial.begin(9600);
  if (!bme.begin(0x76)) {           // 0x77 with SDO at 3V3
    Serial.println("BME280 not found");
    while (true) {}
  }
}

void loop() {
  Serial.print(bme.readPressure() / 100, 1);
  Serial.print(" hPa  ");
  Serial.print(bme.readTemperature(), 1);
  Serial.print(" C  ");
  Serial.print(bme.readHumidity(), 0);
  Serial.println(" %");
  delay(500);
}
