// Plain C (avr-libc), without the Arduino functions: the LED on D13 (port B, bit 5) blinks.
// The pins are set through the chip's registers: DDRB (direction), PORTB (output level), PINB (input level).
// A program with its own main() replaces setup() and loop() (and the Arduino core's timers).
#include <avr/io.h>
#include <util/delay.h>

int main(void) {
    DDRB |= (1 << PB5);           /* D13 is an output */
    for (;;) {
        PORTB ^= (1 << PB5);      /* toggle D13 */
        _delay_ms(500);
    }
    return 0;
}
