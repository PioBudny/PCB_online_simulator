import { expect, it } from 'vitest';
import { compile, type Factory, type Toolchain } from '../arduino/compile';
import { packFiles } from '../../../tools/arduino/compiler-files.mjs';
import { part, Sim } from '../testboard';
import { ready } from '../mcu';
import { AvrDebugger } from './avr';
import type { Value } from './types';

// The real compiler, as in arduino/compile.test.ts.
const fs = (globalThis as unknown as { process: { getBuiltinModule(m: string): { readFileSync(p: string): Uint8Array } } }).process.getBuiltinModule('fs');
const dir = 'node_modules/@horang-corp/avr-gcc-wasm/tools/';
const tc: Toolchain = {
  files: new Map(packFiles()),
  tool: async (name) => ({
    factory: (await import(/* @vite-ignore */ `../../../${dir}${name}.mjs`)).default as Factory,
    wasm: await WebAssembly.compile(fs.readFileSync(dir + name + '.wasm') as BufferSource),
  }),
};
const SRC = `int count = 0;
float avg = 1.5;
char text[8] = "abc";
struct P { int x; byte y; } pt = {3, 4};
bool on = true;
int blink(int ms) {
  int half = ms * 2;
  digitalWrite(13, HIGH);
  delay(half);
  return half + 1;
}
void setup() {
  pinMode(13, OUTPUT);
  Serial.begin(9600);
}
void loop() {
  char buf[6];
  for (int i = 0; i < 3; i++) {
    count += blink(i);
  }
  sprintf(buf, "%d", count);
  pt.x++;
  Serial.println(buf);
  Serial.println(text + pt.y - 4);
  on = avg > count;
}
`;
const of = (list: Value[]) => Object.fromEntries(list.map((v) => [v.name, v.value]));

it('stops a sketch at lines, steps over, into and out of functions, and reads its variables', async () => {
  const r = await compile(SRC, tc, true);
  if (r.hex === null || !r.elf) throw new Error(JSON.stringify(r.diagnostics));
  const own = await compile(SRC, tc);
  await ready('arduino_nano');
  const sim = new Sim();
  const c = { parts: [part('n', 'nano', 2, 12, { hex: own.hex!, src: SRC })], wires: [] };
  sim.load(c);
  await new Promise((res) => setTimeout(res, 0));
  let d = new AvrDebugger(r.hex, r.elf, true);
  sim.debug('n', d);
  const wait = () => {
    for (let k = 0; k < 400 && !d.stop; k++) sim.advance(1e-3);
    return d.stop!;
  };
  const line = () => wait().stack.find((f) => f.line)?.line;
  const go = (how: Parameters<typeof d.go>[0]) => (d.go(how), line());

  // At the start of setup(), then line by line into loop().
  expect(line()).toBe(13);
  sim.advance(1e-3);
  const t = sim.t;
  sim.advance(1e-3);
  expect(sim.t).toBe(t); // time stands still
  expect(go('over')).toBe(14);
  // A line that is no code: the next one that is.
  expect(d.placed(16)).toBe(18);
  d.setBreakpoints([19]);
  expect(go('run')).toBe(19);
  expect(of(d.stop!.globals)).toMatchObject({ count: '0', avg: '1.5', text: '"abc"', pt: '{x: 3, y: 4}', on: 'true' });
  expect(of(d.stop!.stack[0].locals).i).toBe('0');

  expect(go('into')).toBe(7);
  expect(d.stop!.stack.map((f) => [f.name, f.line])).toEqual([['blink', 7], ['loop', 19], ['main', 0]]);
  expect(go('over')).toBe(8);
  expect(go('over')).toBe(9);
  // The pin that the line has set is there on the board, and a variable that is not used any more keeps its value.
  sim.advance(1e-3);
  expect(sim.read().pinV['n.d13']).toBeGreaterThan(4);
  expect(of(d.stop!.stack[0].locals).ms).toBe('0');
  expect(go('out')).toBe(19); // back in the line that called
  expect(go('run')).toBe(19);
  expect(of(d.stop!.globals).count).toBe('1');
  expect(of(d.stop!.stack[0].locals).i).toBe('1');
  expect(go('into')).toBe(7);
  expect(of(d.stop!.stack[0].locals).ms).toBe('1');
  expect(go('over')).toBe(8);
  expect(of(d.stop!.stack[0].locals).half).toBe('2');
  // The caller's variables too.
  expect(of(d.stop!.stack[1].locals).i).toBe('1');

  d.setBreakpoints([22]);
  expect(go('run')).toBe(22);
  expect(of(d.stop!.stack[0].locals).buf).toBe('"9"');
  // Stepping over a call never ends up in it; the next loop() is reached through the core.
  expect([go('over'), go('over'), go('over')]).toEqual([23, 24, 25]);
  d.setBreakpoints([]);
  expect([17, 18]).toContain(go('over') === 26 ? go('over') : line());

  // From setup() into loop(), whose variables take more of the stack.
  d = new AvrDebugger(r.hex, r.elf, true);
  sim.debug('n', d);
  expect(line()).toBe(13);
  expect([go('over'), go('over'), go('over')]).toEqual([14, 15, 18]);
  expect(go('out')).toBe(18);

  // Paused inside delay(): the stack shows who called it, and a step goes on in the sketch.
  d.go('run');
  for (let k = 0; k < 5; k++) sim.advance(1e-3);
  expect(d.stop).toBeUndefined();
  d.pause();
  expect(d.stop!.registers!.find((v) => v.name === 'PC')?.value).toMatch(/^0x/);
  expect(d.stop!.stack.map((f) => f.name)).toContain('loop');
  expect(line()).toBeGreaterThan(0);

  // Without the debugger the board runs its own program from the start.
  sim.debug('n');
  const was = sim.t;
  sim.advance(1e-3);
  expect(sim.t).toBeGreaterThan(was);
}, 60_000);
