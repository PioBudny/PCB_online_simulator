// Traffic lights: red on D2, yellow on D3, green on D4, each LED with its own 220 Ω resistor to GND.

const int RED = 2, YELLOW = 3, GREEN = 4;

void light(bool r, bool y, bool g, int ms) {
  digitalWrite(RED, r);
  digitalWrite(YELLOW, y);
  digitalWrite(GREEN, g);
  delay(ms);
}

void setup() {
  pinMode(RED, OUTPUT);
  pinMode(YELLOW, OUTPUT);
  pinMode(GREEN, OUTPUT);
}

void loop() {
  light(1, 0, 0, 2000);  // stop
  light(1, 1, 0, 700);   // get ready
  light(0, 0, 1, 2000);  // go
  light(0, 1, 0, 700);   // slow down
}
