// Programming the boards with blocks (Blockly): the blocks of the toolbox and the code they make, C++ (Arduino
// sketch) for the Nano and MicroPython for the Pico and the STM32 board (`stm32`: its pins have names, "D9"). One program block holds "on start" and "forever"; the others
// are Blockly's own (logic, loops, math, variables, text) and a few for pins, the serial monitor and servos.
// Loaded only when the Blocks tab is opened (Blockly is big).
import * as Blockly from 'blockly/core';
import 'blockly/blocks';
import * as En from 'blockly/msg/en';
import * as De from 'blockly/msg/de';
import * as Es from 'blockly/msg/es';
import * as Fr from 'blockly/msg/fr';
import * as It from 'blockly/msg/it';
import * as Pl from 'blockly/msg/pl';
import { lang as language, tr } from './i18n';
import { pythonGenerator, Order as Py } from 'blockly/python';

/** Blockly's own blocks and menus in the language of the interface (a text missing there stays English). */
const MESSAGES = { en: En, pl: Pl, de: De, fr: Fr, es: Es, it: It };
export const useLanguage = () => Blockly.setLocale({ ...En, ...MESSAGES[language()] } as unknown as Record<string, string>);
useLanguage();

export type Lang = 'arduino' | 'micropython' | 'stm32';
type Opt = [string, string][];
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const PINS: Record<Lang, { digital: Opt; analog: Opt; pwm: Opt }> = {
  arduino: {
    digital: [...range(2, 13).map((n): [string, string] => [`D${n}`, `${n}`]), ...range(0, 5).map((n): [string, string] => [`A${n}`, `A${n}`])],
    analog: range(0, 7).map((n) => [`A${n}`, `A${n}`]),
    pwm: [3, 5, 6, 9, 10, 11].map((n) => [`D${n}`, `${n}`]),
  },
  micropython: {
    digital: [...range(0, 22), 25, 26, 27, 28].map((n) => [n === 25 ? 'GP25 (on-board LED)' : `GP${n}`, `${n}`]),
    analog: [26, 27, 28].map((n) => [`GP${n}`, `${n}`]),
    pwm: [...range(0, 22), 26, 27, 28].map((n) => [`GP${n}`, `${n}`]),
  },
  // The NUCLEO-G0B1RE's Arduino header (MicroPython knows these names). Its firmware reads A0–A3 as analog inputs.
  stm32: {
    digital: [...range(0, 15).map((n): [string, string] => [n === 13 ? 'D13 (on-board LED)' : `D${n}`, `D${n}`]), ...range(0, 5).map((n): [string, string] => [`A${n}`, `A${n}`]), ['B1 (blue button)', 'PC13']],
    analog: range(0, 3).map((n) => [`A${n}`, `A${n}`]),
    pwm: [...range(0, 15).map((n): [string, string] => [`D${n}`, `D${n}`]), ...range(0, 4).map((n): [string, string] => [`A${n}`, `A${n}`])],
  },
};
/** Board whose pins the pin lists show (the Program window sets it before it opens the blocks). */
let lang: Lang = 'arduino';
const pins = (kind: 'digital' | 'analog' | 'pwm') => () => PINS[lang][kind].map(([name, value]): [string, string] => [tr(name), value]);

const HUE = { pins: 200, time: 120, serial: 300 };
type Def = { init(this: Blockly.Block): void };
const def = (f: (b: Blockly.Block) => void): Def => ({ init() { f(this); } });
Blockly.common.defineBlocks({
  mcu_program: def((b) => {
    b.appendDummyInput().appendField(tr('on start'));
    b.appendStatementInput('SETUP');
    b.appendDummyInput().appendField(tr('forever'));
    b.appendStatementInput('LOOP');
    b.setColour(HUE.time);
    b.setDeletable(false);
    b.setTooltip(tr('The program: "on start" runs once when the board starts, then "forever" runs again and again.'));
  }),
  mcu_write: def((b) => {
    b.appendDummyInput().appendField(tr('set pin')).appendField(new Blockly.FieldDropdown(pins('digital')), 'PIN').appendField(tr('to'))
      .appendField(new Blockly.FieldDropdown([[tr('HIGH (on)'), 'HIGH'], [tr('LOW (off)'), 'LOW']]), 'STATE');
    b.setPreviousStatement(true); b.setNextStatement(true); b.setColour(HUE.pins);
    b.setTooltip(tr('Digital output: the pin gives the supply voltage (HIGH) or 0 V (LOW).'));
  }),
  mcu_read: def((b) => {
    b.appendDummyInput().appendField(tr('pin')).appendField(new Blockly.FieldDropdown(pins('digital')), 'PIN').appendField(tr('is HIGH'))
      .appendField(new Blockly.FieldCheckbox('FALSE'), 'PULLUP').appendField(tr('pull-up'));
    b.setOutput(true, 'Boolean'); b.setColour(HUE.pins);
    b.setTooltip(tr('Digital input: true when the pin is at a high voltage. With pull-up, a button from the pin to GND reads false while pressed.'));
  }),
  mcu_analog: def((b) => {
    b.appendDummyInput().appendField(tr('analog read')).appendField(new Blockly.FieldDropdown(pins('analog')), 'PIN');
    b.setOutput(true, 'Number'); b.setColour(HUE.pins);
    b.setTooltip(tr('Voltage on the pin as a number from 0 (0 V) to 1023 (supply voltage).'));
  }),
  mcu_pwm: def((b) => {
    b.appendValueInput('VALUE').setCheck('Number').appendField(tr('PWM pin')).appendField(new Blockly.FieldDropdown(pins('pwm')), 'PIN').appendField(tr('to'));
    b.appendDummyInput().appendField('(0–255)');
    b.setInputsInline(true); b.setPreviousStatement(true); b.setNextStatement(true); b.setColour(HUE.pins);
    b.setTooltip(tr('Pulse-width modulation: 0 is always off, 255 always on, in between dims an LED or slows a motor.'));
  }),
  mcu_servo: def((b) => {
    b.appendValueInput('ANGLE').setCheck('Number').appendField(tr('servo on pin')).appendField(new Blockly.FieldDropdown(pins('pwm')), 'PIN').appendField(tr('to angle'));
    b.appendDummyInput().appendField('°');
    b.setInputsInline(true); b.setPreviousStatement(true); b.setNextStatement(true); b.setColour(HUE.pins);
    b.setTooltip(tr('Turns a hobby servo to an angle from 0 to 180 degrees.'));
  }),
  mcu_wait: def((b) => {
    b.appendValueInput('MS').setCheck('Number').appendField(tr('wait'));
    b.appendDummyInput().appendField('ms');
    b.setInputsInline(true); b.setPreviousStatement(true); b.setNextStatement(true); b.setColour(HUE.time);
    b.setTooltip(tr('Waits this many milliseconds (1000 ms = 1 s).'));
  }),
  mcu_millis: def((b) => {
    b.appendDummyInput().appendField(tr('milliseconds since start'));
    b.setOutput(true, 'Number'); b.setColour(HUE.time);
  }),
  mcu_print: def((b) => {
    b.appendValueInput('VALUE').appendField(tr('print'));
    b.setPreviousStatement(true); b.setNextStatement(true); b.setColour(HUE.serial);
    b.setTooltip(tr('Writes a number or a text and a new line to the serial monitor.'));
  }),
  mcu_map: def((b) => {
    b.appendValueInput('VALUE').setCheck('Number').appendField(tr('scale'));
    b.appendDummyInput().appendField(tr('from 0…')).appendField(new Blockly.FieldNumber(1023), 'FROM').appendField(tr('to 0…')).appendField(new Blockly.FieldNumber(255), 'TO');
    b.setInputsInline(true); b.setOutput(true, 'Number'); b.setColour(230);
    b.setTooltip(tr('Scales a number, e.g. an analog reading 0…1023 to a PWM value 0…255.'));
  }),
});

/** The toolbox, in the language of the interface. */
export const toolbox = () => ({
  kind: 'categoryToolbox',
  contents: [
    { kind: 'category', name: tr('Pins'), colour: HUE.pins, contents: [block('mcu_write'), block('mcu_read'), block('mcu_analog'), block('mcu_pwm', { VALUE: 128 }), block('mcu_servo', { ANGLE: 90 })] },
    { kind: 'category', name: tr('Time'), colour: HUE.time, contents: [block('mcu_wait', { MS: 500 }), block('mcu_millis')] },
    { kind: 'category', name: tr('Serial'), colour: HUE.serial, contents: [block('mcu_print', { VALUE: 'text' })] },
    { kind: 'category', name: tr('Logic'), colour: 210, contents: ['controls_if', 'logic_compare', 'logic_operation', 'logic_negate', 'logic_boolean'].map((t) => block(t)) },
    { kind: 'category', name: tr('Loops'), colour: 120, contents: [block('controls_repeat_ext', { TIMES: 10 }), block('controls_whileUntil'), block('controls_for', { FROM: 1, TO: 10, BY: 1 }), block('controls_flow_statements')] },
    { kind: 'category', name: tr('Math'), colour: 230, contents: [block('math_number'), block('math_arithmetic', { A: 1, B: 1 }), block('math_random_int', { FROM: 1, TO: 100 }), block('mcu_map', { VALUE: 512 })] },
    { kind: 'category', name: tr('Text'), colour: 160, contents: [block('text')] },
    { kind: 'category', name: tr('Variables'), colour: 330, custom: 'VARIABLE' },
  ],
});
/** A toolbox entry; `inputs` puts a number (or a text block) into value inputs. */
function block(type: string, inputs: Record<string, number | 'text'> = {}) {
  return {
    kind: 'block', type,
    inputs: Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, { shadow: v === 'text' ? { type: 'text', fields: { TEXT: 'hello' } } : { type: 'math_number', fields: { NUM: v } } }])),
  };
}

/** A new program: blink the on-board LED. */
export function starter(l: Lang) {
  const pin = { arduino: '13', micropython: '25', stm32: 'D13' }[l];
  const set = (state: string, next?: object) => ({ type: 'mcu_write', fields: { PIN: pin, STATE: state }, next: { block: { type: 'mcu_wait', inputs: { MS: { shadow: { type: 'math_number', fields: { NUM: 500 } } } }, ...(next && { next: { block: next } }) } } });
  return { blocks: { languageVersion: 0, blocks: [{ type: 'mcu_program', x: 20, y: 20, deletable: false, inputs: { LOOP: { block: set('HIGH', set('LOW')) } } }] } };
}

// ---- C++ for the Arduino ----

const C = { ATOMIC: 0, CALL: 1, UNARY: 2, MUL: 3, ADD: 4, REL: 6, EQ: 7, AND: 11, OR: 12, NONE: 99 };
/** What the blocks need besides their own lines: libraries and objects, lines of setup(). */
const need = { top: new Set<string>(), setup: new Set<string>(), loops: 0 };
const cpp = new Blockly.CodeGenerator('Arduino');
cpp.INDENT = '  ';
cpp.scrub_ = (block, code, thisOnly) => {
  const next = block.nextConnection?.targetBlock();
  return next && !thisOnly ? code + cpp.blockToCode(next) : code;
};
const out = (b: Blockly.Block, name: string, order: number, empty = '0') => cpp.valueToCode(b, name, order) || empty;
const f = cpp.forBlock;
f.mcu_program = (b) => {
  const setup = cpp.statementToCode(b, 'SETUP'), loop = cpp.statementToCode(b, 'LOOP');
  const vars = b.workspace.getVariableMap().getAllVariables().map((v) => `long ${cpp.getVariableName(v.getId())} = 0;\n`).join('');
  return `// Made with blocks.\n${[...need.top].join('\n')}${need.top.size ? '\n' : ''}${vars}\nvoid setup() {\n${[...need.setup].map((l) => '  ' + l + '\n').join('')}${setup}}\n\nvoid loop() {\n${loop}}\n`;
};
f.mcu_write = (b) => (need.setup.add(`pinMode(${b.getFieldValue('PIN')}, OUTPUT);`), `digitalWrite(${b.getFieldValue('PIN')}, ${b.getFieldValue('STATE')});\n`);
f.mcu_read = (b) => (need.setup.add(`pinMode(${b.getFieldValue('PIN')}, ${b.getFieldValue('PULLUP') === 'TRUE' ? 'INPUT_PULLUP' : 'INPUT'});`), [`(digitalRead(${b.getFieldValue('PIN')}) == HIGH)`, C.ATOMIC]);
f.mcu_analog = (b) => [`analogRead(${b.getFieldValue('PIN')})`, C.CALL];
f.mcu_pwm = (b) => (need.setup.add(`pinMode(${b.getFieldValue('PIN')}, OUTPUT);`), `analogWrite(${b.getFieldValue('PIN')}, ${out(b, 'VALUE', C.NONE)});\n`);
f.mcu_servo = (b) => {
  const p = b.getFieldValue('PIN');
  need.top.add('#include <Servo.h>').add(`Servo servo${p};`);
  need.setup.add(`servo${p}.attach(${p});`);
  return `servo${p}.write(${out(b, 'ANGLE', C.NONE)});\n`;
};
f.mcu_wait = (b) => `delay(${out(b, 'MS', C.NONE)});\n`;
f.mcu_millis = () => ['millis()', C.CALL];
f.mcu_print = (b) => (need.setup.add('Serial.begin(9600);'), `Serial.println(${out(b, 'VALUE', C.NONE, '""')});\n`);
f.mcu_map = (b) => [`map(${out(b, 'VALUE', C.NONE)}, 0, ${+b.getFieldValue('FROM')}, 0, ${+b.getFieldValue('TO')})`, C.CALL];
f.math_number = (b) => { const n = +b.getFieldValue('NUM'); return [String(n), n < 0 ? C.UNARY : C.ATOMIC]; };
f.math_arithmetic = (b) => {
  const op = b.getFieldValue('OP');
  if (op === 'POWER') return [`pow(${out(b, 'A', C.NONE)}, ${out(b, 'B', C.NONE)})`, C.CALL];
  const [s, o] = ({ ADD: ['+', C.ADD], MINUS: ['-', C.ADD], MULTIPLY: ['*', C.MUL], DIVIDE: ['/', C.MUL] } as Record<string, [string, number]>)[op];
  return [`${out(b, 'A', o)} ${s} ${out(b, 'B', o)}`, o];
};
f.math_random_int = (b) => [`random(${out(b, 'FROM', C.NONE)}, ${out(b, 'TO', C.ADD)} + 1)`, C.CALL];
f.logic_boolean = (b) => [b.getFieldValue('BOOL') === 'TRUE' ? 'true' : 'false', C.ATOMIC];
f.logic_negate = (b) => [`!${out(b, 'BOOL', C.UNARY, 'true')}`, C.UNARY];
f.logic_compare = (b) => {
  const s = ({ EQ: '==', NEQ: '!=', LT: '<', LTE: '<=', GT: '>', GTE: '>=' } as Record<string, string>)[b.getFieldValue('OP')];
  const o = s.length === 2 && s[0] !== '<' && s[0] !== '>' ? C.EQ : C.REL;
  return [`${out(b, 'A', o)} ${s} ${out(b, 'B', o)}`, o];
};
f.logic_operation = (b) => {
  const [s, o] = b.getFieldValue('OP') === 'AND' ? ['&&', C.AND] : ['||', C.OR];
  return [`${out(b, 'A', o, 'false')} ${s} ${out(b, 'B', o, 'false')}`, o];
};
f.controls_if = (b) => {
  let code = '', n = 0;
  for (; b.getInput('IF' + n); n++) code += `${n ? ' else ' : ''}if (${out(b, 'IF' + n, C.NONE, 'false')}) {\n${cpp.statementToCode(b, 'DO' + n)}}`;
  if (b.getInput('ELSE')) code += ` else {\n${cpp.statementToCode(b, 'ELSE')}}`;
  return code + '\n';
};
f.controls_repeat_ext = (b) => {
  const i = `i${++need.loops}`;
  return `for (long ${i} = 0; ${i} < ${out(b, 'TIMES', C.REL)}; ${i}++) {\n${cpp.statementToCode(b, 'DO')}}\n`;
};
f.controls_whileUntil = (b) => {
  const until = b.getFieldValue('MODE') === 'UNTIL';
  return `while (${until ? '!' : ''}${out(b, 'BOOL', until ? C.UNARY : C.NONE, 'false')}) {\n${cpp.statementToCode(b, 'DO')}}\n`;
};
f.controls_for = (b) => {
  const v = cpp.getVariableName(b.getFieldValue('VAR'));
  return `for (${v} = ${out(b, 'FROM', C.NONE)}; ${v} <= ${out(b, 'TO', C.REL)}; ${v} += ${out(b, 'BY', C.NONE, '1')}) {\n${cpp.statementToCode(b, 'DO')}}\n`;
};
f.controls_flow_statements = (b) => (b.getFieldValue('FLOW') === 'BREAK' ? 'break;\n' : 'continue;\n');
f.variables_get = (b) => [cpp.getVariableName(b.getFieldValue('VAR')), C.ATOMIC];
f.variables_set = (b) => `${cpp.getVariableName(b.getFieldValue('VAR'))} = ${out(b, 'VALUE', C.NONE)};\n`;
f.math_change = (b) => `${cpp.getVariableName(b.getFieldValue('VAR'))} += ${out(b, 'DELTA', C.NONE)};\n`;
f.text = (b) => [JSON.stringify(String(b.getFieldValue('TEXT'))), C.ATOMIC];

// ---- MicroPython for the Pico and the STM32: Blockly's Python, plus the board's blocks ----

const py = pythonGenerator;
const pyNeed = new Map<string, string>(); // pin objects: name → how it is made
const pin = (name: string, make: string) => (pyNeed.set(name, make), name);
/** A pin as MicroPython takes it: a number (Pico) or a name in quotes (STM32). */
const pyPin = (b: Blockly.Block) => { const p = String(b.getFieldValue('PIN')); return /^\d+$/.test(p) ? p : `"${p}"`; };
const pv = (b: Blockly.Block, name: string, order: number, empty = '0') => py.valueToCode(b, name, order) || empty;
const g = py.forBlock;
g.mcu_program = (b) => {
  const setup = py.statementToCode(b, 'SETUP').replace(/^ {2}/gm, ''), loop = py.statementToCode(b, 'LOOP') || '  pass\n';
  const made = [...pyNeed].map(([n, m]) => `${n} = ${m}\n`).join('');
  return `# Made with blocks.\nfrom machine import Pin, ADC, PWM\nimport time\n\n${made}${setup}while True:\n${loop}`;
};
g.mcu_write = (b) => `${pin('pin' + b.getFieldValue('PIN'), `Pin(${pyPin(b)}, Pin.OUT)`)}.value(${b.getFieldValue('STATE') === 'HIGH' ? 1 : 0})\n`;
g.mcu_read = (b) => {
  const up = b.getFieldValue('PULLUP') === 'TRUE';
  return [`${pin(`pin${b.getFieldValue('PIN')}_in`, `Pin(${pyPin(b)}, Pin.IN${up ? ', Pin.PULL_UP' : ''})`)}.value() == 1`, Py.RELATIONAL];
};
g.mcu_analog = (b) => [`(${pin('adc' + b.getFieldValue('PIN'), `ADC(${pyPin(b)})`)}.read_u16() >> 6)`, Py.ATOMIC];
g.mcu_pwm = (b) => `${pin('pwm' + b.getFieldValue('PIN'), `PWM(Pin(${pyPin(b)}), freq=1000)`)}.duty_u16(int(${pv(b, 'VALUE', Py.NONE)}) * 257)\n`;
g.mcu_servo = (b) => `${pin('servo' + b.getFieldValue('PIN'), `PWM(Pin(${pyPin(b)}), freq=50)`)}.duty_ns(int(500000 + ${pv(b, 'ANGLE', Py.MULTIPLICATIVE)} * 2000000 / 180))\n`;
g.mcu_wait = (b) => `time.sleep_ms(int(${pv(b, 'MS', Py.NONE)}))\n`;
g.mcu_millis = () => ['time.ticks_ms()', Py.FUNCTION_CALL];
g.mcu_print = (b) => `print(${pv(b, 'VALUE', Py.NONE, "''")})\n`;
// Blockly's own makes `x = None` and a type check that needs the `numbers` module, which MicroPython lacks.
g.math_change = (b) => `${py.getVariableName(b.getFieldValue('VAR'))} += ${pv(b, 'DELTA', Py.NONE)}\n`;
g.mcu_map = (b) => [`${pv(b, 'VALUE', Py.MULTIPLICATIVE)} * ${+b.getFieldValue('TO')} // ${+b.getFieldValue('FROM') || 1}`, Py.MULTIPLICATIVE];

/** The program of a workspace as code for the board. */
export function generate(ws: Blockly.Workspace, l: Lang): string {
  const root = ws.getTopBlocks(false).find((b) => b.type === 'mcu_program');
  if (!root) return '';
  const gen = l === 'arduino' ? cpp : py;
  need.top.clear(); need.setup.clear(); need.loops = 0; pyNeed.clear();
  if (gen === cpp) {
    cpp.nameDB_ = new Blockly.Names('setup,loop,int,long,float,char,bool,byte,void,for,while,if,else,return,break,continue,switch,case,default,const,static,new,delete,true,false,HIGH,LOW,INPUT,OUTPUT,Serial,delay,millis,map,random,pow,min,max,abs,class,struct,unsigned,signed');
    cpp.nameDB_.setVariableMap(ws.getVariableMap());
  } else gen.init(ws);
  const code = gen.blockToCode(root) as string;
  return gen === py ? py.finish(code).replace(/^(\w+) = None$/gm, '$1 = 0').trimStart() : code;
}

/** Sets the board whose pins the blocks offer. */
export const useBoard = (l: Lang) => void (lang = l);

/** Code of a saved workspace (JSON), without showing it: for tests and to check the code is still the blocks'. */
export function codeOf(json: string, l: Lang): string {
  useBoard(l);
  const ws = new Blockly.Workspace();
  try {
    Blockly.serialization.workspaces.load(JSON.parse(json), ws);
    return generate(ws, l);
  } finally {
    ws.dispose();
  }
}

export { Blockly };
