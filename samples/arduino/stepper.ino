// Stepper motor 28BYJ-48 with a ULN2003: a quarter turn one way, half a turn back.
// D8 to D11 to inputs 1 to 4 of the ULN2003.
#include <Stepper.h>

const int STEPS = 2048;                       // of one turn of the shaft
Stepper motor(STEPS, 8, 10, 9, 11);           // the pins in the order the coils are switched

void setup() {
  Serial.begin(9600);
  motor.setSpeed(14);                         // turns a minute; above 15 it loses steps
}

void loop() {
  Serial.println("a quarter turn");
  motor.step(STEPS / 4);
  delay(500);
  Serial.println("half a turn back");
  motor.step(-STEPS / 2);
  delay(500);
}
