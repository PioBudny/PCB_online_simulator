// DHT22 (or DHT11: change the name below): temperature and humidity on one wire, D2.
#include <DHT.h>

DHT dht(2, DHT22);

void setup() {
  Serial.begin(9600);
  dht.begin();
}

void loop() {
  delay(2000);                      // it measures once in two seconds
  float t = dht.readTemperature();
  float h = dht.readHumidity();
  if (isnan(t)) {
    Serial.println("no answer from the sensor");
    return;
  }
  Serial.print(t, 1);
  Serial.print(" C  ");
  Serial.print(h, 0);
  Serial.println(" %");
}
