// SPI: each byte goes to a 74HC595 shift register, whose 8 outputs light the LEDs.
// D11 (MOSI) to SER, D13 (SCK) to SRCLK, D10 to RCLK.
#include <SPI.h>

const int LATCH = 10;

void show(byte value) {
  SPI.transfer(value);         // 8 bits, the highest one first
  digitalWrite(LATCH, HIGH);   // the outputs change now
  digitalWrite(LATCH, LOW);
}

void setup() {
  pinMode(LATCH, OUTPUT);
  SPI.begin();
  SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
}

void loop() {
  for (int k = 0; k < 8; k++) { show(1 << k); delay(100); }
  for (int k = 6; k > 0; k--) { show(1 << k); delay(100); }
}
