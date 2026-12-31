// Motion: the output of the sensor (D2) is high while something moves; the LED on D3 shows it.
// Click the sensor to make something move in front of it.

bool was = false;

void setup() {
  pinMode(2, INPUT);
  pinMode(3, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  bool now = digitalRead(2);
  digitalWrite(3, now);
  if (now != was) Serial.println(now ? "motion!" : "quiet");
  was = now;
}
