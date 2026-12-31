// UART: sends the value of the potentiometer on A0 (0 ... 1023) to another board, one number in a line.
// TX is D1. A 3.3 V board needs a divider on that wire (10 k and 20 k), and the boards share GND.

void setup() {
  Serial.begin(9600);
}

void loop() {
  Serial.println(analogRead(A0));
  delay(100);
}
