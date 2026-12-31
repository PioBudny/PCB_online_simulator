// Serial: type a line in the serial monitor and press Send; the board answers with it in capitals
// and counts the lines it got.

int lines = 0;

void setup() {
  Serial.begin(9600);
  Serial.println("Type something and press Send.");
}

void loop() {
  if (Serial.available()) {
    String text = Serial.readStringUntil('\n');
    text.toUpperCase();
    lines++;
    Serial.print(lines);
    Serial.print(": ");
    Serial.println(text);
  }
}
