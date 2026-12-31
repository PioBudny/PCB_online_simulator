import { describe, it, expect } from 'vitest';
import { codeOf, starter } from './blocks';

const num = (n: number) => ({ shadow: { type: 'math_number', fields: { NUM: n } } });
/** A program that uses most blocks: pins, PWM from an analog reading, a servo, a variable, the serial monitor. */
function program(digital: string, out: string, analog: string, pwm: string) {
  const set = (state: string) => ({ block: { type: 'mcu_write', fields: { PIN: out, STATE: state } } });
  return JSON.stringify({
    variables: [{ name: 'count', id: 'v1' }],
    blocks: { languageVersion: 0, blocks: [{
      type: 'mcu_program', x: 0, y: 0,
      inputs: {
        SETUP: { block: { type: 'mcu_print', inputs: { VALUE: { block: { type: 'text', fields: { TEXT: 'hi' } } } } } },
        LOOP: { block: {
          type: 'controls_if', extraState: { hasElse: true },
          inputs: { IF0: { block: { type: 'mcu_read', fields: { PIN: digital, PULLUP: true } } }, DO0: set('HIGH'), ELSE: set('LOW') },
          next: { block: {
            type: 'math_change', fields: { VAR: { id: 'v1' } }, inputs: { DELTA: num(1) },
            next: { block: {
              type: 'mcu_pwm', fields: { PIN: pwm }, inputs: { VALUE: { block: { type: 'mcu_map', fields: { FROM: 1023, TO: 255 }, inputs: { VALUE: { block: { type: 'mcu_analog', fields: { PIN: analog } } } } } } },
              next: { block: { type: 'mcu_servo', fields: { PIN: pwm }, inputs: { ANGLE: num(90) }, next: { block: { type: 'mcu_wait', inputs: { MS: num(100) } } } } },
            } },
          } },
        } },
      },
    }] },
  });
}

describe('blocks', () => {
  it('make an Arduino sketch', () => {
    const code = codeOf(program('2', '13', 'A0', '9'), 'arduino');
    for (const line of [
      '#include <Servo.h>', 'Servo servo9;', 'long count = 0;', 'pinMode(2, INPUT_PULLUP);', 'pinMode(13, OUTPUT);', 'Serial.begin(9600);', 'servo9.attach(9);',
      'Serial.println("hi");', 'if ((digitalRead(2) == HIGH)) {', 'digitalWrite(13, HIGH);', '} else {', 'digitalWrite(13, LOW);', 'count += 1;',
      'analogWrite(9, map(analogRead(A0), 0, 1023, 0, 255));', 'servo9.write(90);', 'delay(100);',
    ]) expect(code).toContain(line);
    expect(code.indexOf('void setup()')).toBeLessThan(code.indexOf('void loop()'));
  });

  it('make a MicroPython program', () => {
    const code = codeOf(program('14', '15', '26', '16'), 'micropython');
    for (const line of [
      'from machine import Pin, ADC, PWM', 'pin14_in = Pin(14, Pin.IN, Pin.PULL_UP)', 'pin15 = Pin(15, Pin.OUT)', 'adc26 = ADC(26)', 'pwm16 = PWM(Pin(16), freq=1000)',
      "print('hi')", 'while True:', '  if pin14_in.value() == 1:', '    pin15.value(1)', '  else:', '    pin15.value(0)', 'count = 0', '  count += 1',
      'pwm16.duty_u16(int((adc26.read_u16() >> 6) * 255 // 1023) * 257)', 'servo16.duty_ns(int(500000 + 90 * 2000000 / 180))', 'time.sleep_ms(int(100))',
    ]) expect(code).toContain(line);
    // "on start" runs before the loop, at the top level.
    expect(code).toMatch(/^print\('hi'\)$/m);
  });

  it('name the pins of the STM32 board', () => {
    const code = codeOf(program('PC13', 'D13', 'A0', 'D9'), 'stm32');
    for (const line of ['pinPC13_in = Pin("PC13", Pin.IN, Pin.PULL_UP)', 'pinD13 = Pin("D13", Pin.OUT)', 'adcA0 = ADC("A0")', 'pwmD9 = PWM(Pin("D9"), freq=1000)', '    pinD13.value(1)'])
      expect(code).toContain(line);
  });

  it('the starter blinks the on-board LED', () => {
    expect(codeOf(JSON.stringify(starter('arduino')), 'arduino')).toContain('void loop() {\n  digitalWrite(13, HIGH);\n  delay(500);\n  digitalWrite(13, LOW);\n  delay(500);\n}');
    expect(codeOf(JSON.stringify(starter('micropython')), 'micropython')).toContain('while True:\n  pin25.value(1)\n  time.sleep_ms(int(500))\n  pin25.value(0)\n  time.sleep_ms(int(500))\n');
  });
});
