// SOS in Morse code on the LED on D13: three short, three long, three short flashes, then a pause.
// The letters are written out in the serial monitor as they are sent.

const int LED = 13;
const int UNIT = 150;  // length of a dot in ms

void flash(int units) {
  digitalWrite(LED, HIGH);
  delay(units * UNIT);
  digitalWrite(LED, LOW);
  delay(UNIT);
}

void letter(const char *morse, char name) {
  Serial.print(name);
  for (const char *p = morse; *p; p++) flash(*p == '.' ? 1 : 3);
  delay(2 * UNIT);
}

void setup() {
  pinMode(LED, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  letter("...", 'S');
  letter("---", 'O');
  letter("...", 'S');
  Serial.println();
  delay(4 * UNIT);
}
