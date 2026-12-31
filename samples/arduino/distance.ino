// Distance: the HC-SR04 sends a sound and waits for its echo. TRIG to D9, ECHO to D10.
// The LED on D3 lights when something is nearer than 15 cm. (Move the distance in the sensor's window.)

const int TRIG = 9, ECHO = 10, LED = 3;

void setup() {
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
  pinMode(LED, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  unsigned long us = pulseIn(ECHO, HIGH, 30000);   // the time there and back
  float cm = us / 58.2;
  if (us == 0) Serial.println("nothing in range");
  else {
    Serial.print(cm, 1);
    Serial.println(" cm");
  }
  digitalWrite(LED, us > 0 && cm < 15);
  delay(200);
}
