// Dimmer: a potentiometer on A0 sets the brightness of the LED on D9 (PWM).
// The potentiometer's ends go to 5V and GND, its wiper to A0.

void setup() {
  pinMode(9, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  int value = analogRead(A0);          // 0 ... 1023
  analogWrite(9, value / 4);           // 0 ... 255
  Serial.print("A0 = ");
  Serial.print(value);
  Serial.print("  (");
  Serial.print(value * 5.0 / 1023.0);
  Serial.println(" V)");
  delay(200);
}
