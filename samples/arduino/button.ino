// Button: while the push button on D2 is pressed, the LED on D3 is on.
// The button goes from D2 to GND; the pin's internal pull-up keeps it HIGH when the button is released.

void setup() {
  pinMode(2, INPUT_PULLUP);
  pinMode(3, OUTPUT);
  Serial.begin(9600);
}

bool was = false;

void loop() {
  bool pressed = digitalRead(2) == LOW;
  digitalWrite(3, pressed ? HIGH : LOW);
  if (pressed != was) {
    Serial.println(pressed ? "pressed" : "released");
    was = pressed;
  }
}
