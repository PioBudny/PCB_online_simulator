// Blink: the LED on pin D13 (and the board's own "L" LED) goes on and off every half second.
// Wire an LED with a 220 Ω resistor from D13 to GND to see it on the breadboard too.

void setup() {
  pinMode(13, OUTPUT);
  Serial.begin(9600);
  Serial.println("Blink started");
}

void loop() {
  digitalWrite(13, HIGH);
  delay(500);
  digitalWrite(13, LOW);
  delay(500);
}
