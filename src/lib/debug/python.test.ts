import { describe, expect, it } from 'vitest';
import { part, Sim } from '../testboard';
import { ready, type McuKind } from '../mcu';
import { instrument, PythonDebugger, statements } from './python';
import type { Value } from './types';

const fs = (globalThis as unknown as { process: { getBuiltinModule(m: string): { readFileSync(p: string): Uint8Array } } }).process.getBuiltinModule('fs');
const file = async (path: string) => fs.readFileSync(`public/${path}`);
const of = (list: Value[]) => Object.fromEntries(list.map((v) => [v.name, v.value]));

const SRC = `from machine import Pin
import time
count = 0
names = ['a', "b:#"]  # a list
def blink(ms, *more):
    """Blinks."""
    half = ms * 2
    for k, x in enumerate(names):
        half += k
    if half > 100 and \\
       more:
        return 0
    return half
class Lamp:
    def __init__(self, pin):
        self.pin = pin
lamp = Lamp(3)
for i in 1, 2, 3:
    count += blink(
        i)
    while count < 0: pass
print('sum', count)
missing()
`;

describe('the program that debugs itself', () => {
  it('splits into statements', () => {
    expect(statements('a = (1,\n 2) # x\n\nif a: # y\n  s = """q\n"""\n').map((s) => [s.line, s.indent, s.text])).toEqual([[1, 0, 'a = (1,\n 2)'], [4, 0, 'if a:'], [5, 2, 's = """q\n"""']]);
  });
  it('keeps the lines, and leaves native code and definitions alone', () => {
    const r = instrument(SRC);
    expect(r.shift).toBe(0);
    expect(r.script.split('\n').length).toBe(SRC.split('\n').length);
    expect([...r.lines]).toEqual([[3, '<module>'], [4, '<module>'], [6, 'blink'], [7, 'blink'], [8, 'blink'], [9, 'blink'], [10, 'blink'], [12, 'blink'], [13, 'blink'], [16, '__init__'], [17, '<module>'], [18, '<module>'], [19, '<module>'], [21, '<module>'], [22, '<module>'], [23, '<module>']]);
    expect([...instrument('import rp2\n@rp2.asm_pio()\ndef p():\n    nop()\nx = 1\n').lines.keys()]).toEqual([5]);
    expect(instrument('def f():\n    pass\nf()\n').shift).toBe(1);
  });
});

describe.each([['pico', 'raspberry_pi_pico'], ['pico2', 'raspberry_pi_pico2'], ['nucleo', 'nucleo_g0b1re']] as [string, McuKind][])('%s', (type, kind) => {
  it('stops, steps and shows variables', async () => {
    await ready(kind, file);
    const sim = new Sim();
    sim.load({ parts: [part('u', type, 2, 12, { script: 'print(1)' })], wires: [] });
    await new Promise((res) => setTimeout(res, 0));
    const d = new PythonDebugger(SRC, true);
    sim.debug('u', d);
    const line = () => {
      for (let k = 0; k < 8000 && !d.stop; k++) sim.advance(1e-3);
      return d.stop?.stack[0].line;
    };
    const go = (how: Parameters<typeof d.go>[0]) => (d.go(how), line());
    expect(line(), sim.serial.u).toBe(3);
    expect(go('over')).toBe(4);
    expect(go('over')).toBe(17);
    expect(of(d.stop!.globals)).toEqual({ count: '0', names: `['a', 'b:#']` });
    expect(go('over')).toBe(18);
    expect(go('over')).toBe(19);
    expect(go('into')).toBe(6);
    expect(go('over')).toBe(7);
    expect(d.stop!.stack.map((f) => [f.name, f.line])).toEqual([['blink', 7], ['<module>', 19]]);
    expect(of(d.stop!.stack[0].locals)).toEqual({ ms: '1', more: '()' });
    expect([go('over'), go('over')]).toEqual([8, 9]);
    expect(of(d.stop!.stack[0].locals)).toEqual({ ms: '1', more: '()', half: '2', k: '0', x: `'a'` });
    expect(go('out')).toBe(21);
    expect(of(d.stop!.globals)).toMatchObject({ count: '3', i: '1', lamp: `{'pin': 3}` });
    // (Line 20 belongs to the statement of line 19: the next one is 21.)
    d.setBreakpoints([20]);
    expect(go('run')).toBe(21);
    d.setBreakpoints([22]);
    expect(go('run')).toBe(22);
    d.go('run');
    for (let k = 0; k < 100; k++) sim.advance(1e-3);
    // The program's own output only, with the right line of its error.
    expect(sim.serial.u.replace(/\r/g, '')).toMatch(/^sum 15\nTraceback[^]*line 23, in <module>\nNameError/);
  }, 120_000);
});
