// Fade: the LED on D9 slowly gets brighter and darker again, with PWM (analogWrite).
// Wire an LED with a 220 Ω resistor from D9 to GND.

void setup() {
  pinMode(9, OUTPUT);
}

void loop() {
  for (int b = 0; b <= 255; b += 5) {
    analogWrite(9, b);
    delay(20);
  }
  for (int b = 255; b >= 0; b -= 5) {
    analogWrite(9, b);
    delay(20);
  }
}
