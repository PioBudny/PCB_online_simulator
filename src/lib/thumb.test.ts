// The fast paths of the board emulators do exactly what the slow interpreters do: thumb.ts against the core of
// rp2040js, instruction by instruction, and tools/pico2/plain.go by the result of a program.
import { describe, it, expect } from 'vitest';
import { Simulator } from 'rp2040js';
import { region, runPlain, signed } from './thumb';
import { Rp2350Board, flashBlocks } from './rp2350';
import { PICO2_CHIP, PICO2_FIRMWARE } from './mcu';

const fs = (globalThis as unknown as { process: { getBuiltinModule(m: string): { readFileSync(p: string): Uint8Array } } }).process.getBuiltinModule('fs');

describe('fast paths of the emulators', () => {
  it('Cortex-M0+: random instructions give the same registers, flags, memory and time as the core', () => {
    const { rp2040 } = new Simulator(), { core } = rp2040;
    const memory = { ram: region(0x20000000, rp2040.sram), flash: region(0x10000000, rp2040.flash), boot: region(0, rp2040.bootrom) };
    const R = signed(core);
    let seed = 1;
    const random = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 4;
    // Registers point into a window of RAM, into flash, or hold any number (often one near a limit).
    const WINDOW = 4096, CODE = 0x20000000 + WINDOW + 256, view = rp2040.sram.subarray(0, WINDOW);
    for (let k = 0; k < WINDOW; k++) view[k] = random();
    for (let k = 0; k < WINDOW; k++) rp2040.flash[k] = random();
    const value = () => {
      const r = random();
      return [0x20000400 + ((r >> 4) & 0x7fc), 0x10000400 + ((r >> 4) & 0x7ff), (r >> 4) & 63, 0x7fffffff + ((r >> 4) & 3), -((r >> 4) & 3), Math.imul(r, 0x9e3779b1)][r % 6];
    };
    const state = () => [...R, core.N, core.Z, core.C, core.V, core.cycles].join();
    const start = new Uint32Array(16), before = new Uint8Array(WINDOW);
    let plain = 0;
    const wrong: string[] = [];
    for (let k = 0; k < 60_000; k++) {
      const op = random() & 0xffff, op2 = random() & 0xffff, flags = random();
      for (let r = 0; r < 15; r++) start[r] = value();
      start[13] = 0x20000800 + (random() & 0x3fc);
      start[15] = CODE;
      const set = () => {
        core.registers.set(start);
        (core.N = !!(flags & 1)), (core.Z = !!(flags & 2)), (core.C = !!(flags & 4)), (core.V = !!(flags & 8));
        core.cycles = 0;
        core.waiting = false;
      };
      rp2040.sramView.setUint16(CODE - 0x20000000, op, true);
      rp2040.sramView.setUint16(CODE - 0x20000000 + 2, op2, true);
      set();
      before.set(view);
      const was = state(), took = runPlain(core, R, memory, 1), fast = state(), stored = view.slice();
      if (!took) {
        if (was !== fast) wrong.push(`${op.toString(16)}: changed something before it gave up`);
        continue;
      }
      plain++;
      set();
      view.set(before);
      const slow = core.executeInstruction();
      if (slow !== took || state() !== fast || view.some((b, i) => b !== stored[i])) wrong.push(`${op.toString(16)} ${op2.toString(16)}: ${took} ${fast} instead of ${slow} ${state()}`);
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(plain).toBeGreaterThan(30_000);
  }, 60_000);

  it('Pico 2: a program with sorting, long numbers, floats and text comes to the result of the interpreter', async () => {
    const chip = await WebAssembly.compile(new Uint8Array(fs.readFileSync(`public/${PICO2_CHIP}`)));
    const board = new Rp2350Board(chip, flashBlocks(new Uint8Array(fs.readFileSync(`public/${PICO2_FIRMWARE}`))));
    board.runScript(`import math, hashlib, json
h = hashlib.sha256()
r = 12345
for i in range(600):
    r = (r * 1103515245 + 12345) & 0x7fffffff
    x = (r % 2001 - 1000) / ((r >> 5) % 97 + 1)
    l = sorted([r >> k & 255 for k in range(8)])
    big = (r ** 5) // (r + 7)
    h.update(('%d %r %s %d %.4f %s' % (r, round(x, 3), l, big, math.atan2(x, 3) * math.exp(-abs(x) / 50), json.dumps({'a': l[0], 'b': -r % 13, 'c': r << (r & 31)}))).encode())
print(h.digest().hex())
`);
    let out = '';
    for (let ms = 0; ms < 3000 && !out.includes('\n'); ms++) {
      board.step(1e-3);
      out += String.fromCharCode(...board.drainSerialOutput());
    }
    expect(out.trim()).toBe('f619a5205a49d420fc981afd428463611aa05037a5d5289c7fbe030d34e7ab18');
  }, 60_000);
});
