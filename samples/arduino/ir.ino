// An infrared LED on D3 sends key codes of a remote control; the receiver on D2 gets them back.
// TSOP38238 passes only light that blinks at 38 kHz: IrSender makes it so.
#include <IRremote.hpp>

const uint8_t KEYS[] = {0x0C, 0x18, 0x5E};  // the keys 1, 2 and 3 of the small remote
uint8_t next = 0;
unsigned long sent = 0;

void setup() {
  Serial.begin(115200);
  IrReceiver.begin(2);
  IrSender.begin(3);
}

void loop() {
  if (millis() - sent >= 1000) {
    sent = millis();
    Serial.print("send 0x");
    Serial.println(KEYS[next], HEX);
    IrSender.sendNEC(0x00, KEYS[next]);
    next = (next + 1) % 3;
  }
  if (IrReceiver.decode()) {
    IrReceiver.printIRResultShort(&Serial);
    IrReceiver.resume();
  }
}
