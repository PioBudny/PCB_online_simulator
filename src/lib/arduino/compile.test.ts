import { describe, it, expect } from 'vitest';
import { compile, toCpp, type Factory, type Toolchain } from './compile';
import { packFiles } from '../../../tools/arduino/compiler-files.mjs';
import { Sim } from '../simulate';
import { ready } from '../mcu';
import { part } from '../examples';
import { codeOf, starter } from '../blocks';
import { ARDUINO_EXAMPLES } from '../parts/mcu';

// The real compiler, read from node_modules (the page loads the same files from avr/).
const fs = (globalThis as unknown as { process: { getBuiltinModule(m: string): { readFileSync(p: string): Uint8Array } } }).process.getBuiltinModule('fs');
const dir = 'node_modules/@horang-corp/avr-gcc-wasm/tools/';
const tc: Toolchain = {
  files: new Map(packFiles()),
  tool: async (name) => ({
    factory: (await import(/* @vite-ignore */ `../../../${dir}${name}.mjs`)).default as Factory,
    wasm: await WebAssembly.compile(fs.readFileSync(dir + name + '.wasm') as BufferSource),
  }),
};

describe('Arduino compiler', () => {
  it('declares functions before their first use, keeping line numbers', () => {
    const cpp = toCpp('// hi\nint n = 0;\nvoid setup() { go(3); }\nvoid loop() {}\nstatic int go(int k) { return k; }\n');
    expect(cpp).toContain('int n = 0;\nvoid setup();\nvoid loop();\nstatic int go(int k);\n#line 3 "sketch.ino"\nvoid setup()');
    // Types, arrays and functions with default arguments get no declaration.
    expect(toCpp('struct P { int x; };\nint a[] = {1, 2};\nvoid f(int k = 2) {}\n')).toBe('#include <Arduino.h>\n#line 1 "sketch.ino"\nstruct P { int x; };\nint a[] = {1, 2};\nvoid f(int k = 2) {}\n');
  });

  it('compiles a sketch that the Nano then runs (function used above its definition)', async () => {
    const src = 'void setup() { pinMode(13, OUTPUT); Serial.begin(9600); Serial.println("hello"); }\nvoid loop() { blink(200); }\nvoid blink(int ms) { digitalWrite(13, !digitalRead(13)); delay(ms); }\n';
    const r = await compile(src, tc);
    expect(r.diagnostics.filter((d) => d.kind === 'error')).toEqual([]);
    if (r.hex === null) throw new Error('no hex');
    expect(r.hex).toMatch(/:00000001FF/);
    expect(r.flash).toBeGreaterThan(500);
    expect(r.ram).toBeGreaterThan(100); // Serial's buffers
    const sim = new Sim();
    sim.load({ parts: [part('n', 'nano', 2, 12, { hex: r.hex, src })], wires: [] });
    await ready('arduino_nano');
    await new Promise((res) => setTimeout(res, 0));
    sim.advance(0.5, 100_000);
    expect(sim.serial.n).toContain('hello');
  });

  it('reports errors at the sketch line, and unknown libraries plainly', async () => {
    const r = await compile('void setup() {\n  int x = 1\n}\nvoid loop() { foo(); }\n', tc);
    expect(r.hex).toBeNull();
    expect([2, 3]).toContain(r.diagnostics.find((d) => d.kind === 'error')?.line); // the missing ';'
    expect(r.diagnostics.some((d) => d.line === 4 && /foo/.test(d.text))).toBe(true);
    const lib = await compile('#include <TFT_eSPI.h>\nvoid setup() {}\nvoid loop() {}\n', tc);
    expect(lib.diagnostics[0]).toMatchObject({ line: 1, kind: 'error' });
    expect(lib.diagnostics[0].text).toMatch(/not available here.*Servo\.h/);
  });

  it('links a library the sketch includes (Servo)', async () => {
    const r = await compile('#include <Servo.h>\nServo s;\nvoid setup() { s.attach(9); }\nvoid loop() { s.write(90); }\n', tc);
    expect(r.diagnostics.filter((d) => d.kind === 'error')).toEqual([]);
    expect(r.hex).not.toBeNull();
  });

  it('compiles the sketch the blocks make', async () => {
    const r = await compile(codeOf(JSON.stringify(starter('arduino')), 'arduino'), tc);
    expect(r.diagnostics.filter((d) => d.kind === 'error')).toEqual([]);
    expect(r.hex).not.toBeNull();
  });

  it('compiles plain C for the AVR (registers, its own main), which the Nano runs', async () => {
    const src = ARDUINO_EXAMPLES.find((e) => e.id === 'c_blink')!.src;
    const r = await compile(src, tc);
    expect(r.diagnostics.filter((d) => d.kind === 'error')).toEqual([]);
    if (r.hex === null) throw new Error('no hex');
    const sim = new Sim();
    sim.load({ parts: [part('n', 'nano', 2, 12, { hex: r.hex, src })], wires: [] });
    await ready('arduino_nano');
    await new Promise((res) => setTimeout(res, 0));
    sim.advance(0.3, 100_000);
    expect(sim.pinModes('n').d13).toMatch(/^out/);
  });
});
