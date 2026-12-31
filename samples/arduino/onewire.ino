// 1-Wire: many DS18B20 thermometers on one wire (D2), each with its own number.
// The wire needs a 4.7 k resistor to 5V.
#include <OneWire.h>
#include <DallasTemperature.h>

OneWire wire(2);
DallasTemperature sensors(&wire);

void setup() {
  Serial.begin(9600);
  sensors.begin();
  Serial.print("Found: ");
  Serial.println(sensors.getDeviceCount());
}

void loop() {
  sensors.requestTemperatures();   // all of them measure (0.75 s)
  for (int k = 0; k < sensors.getDeviceCount(); k++) {
    Serial.print(sensors.getTempCByIndex(k));
    Serial.print(" C  ");
  }
  Serial.println();
}
