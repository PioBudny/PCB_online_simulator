import { expect, it } from 'vitest';
import { programFile } from './firmware';
import { NUCLEO_IO, PICO2_CHIP } from './mcu';
import { PicoBoard } from './rp2040';
import { Rp2350Board, flashBlocks } from './rp2350';
import { Stm32Board, flashOf } from './stm32';

const fs = (globalThis as unknown as { process: { getBuiltinModule(m: string): { readFileSync(p: string): Uint8Array } } }).process.getBuiltinModule('fs');
const file = async (path: string) => fs.readFileSync(`public/${path}`);
/** A program of several sectors whose last line sets a pin, so that all of it must have been read right. */
const program = (pin: string) => `from machine import Pin\nimport ssd1306\nx = 0\n${Array.from({ length: 1500 }, (_, k) => `x += ${k}  # line ${k}`).join('\n')}\nif x == ${(1499 * 1500) / 2}: Pin(${pin}, Pin.OUT).value(1)\n`;
type Board = { step(s: number): void; pinDriveState(pin: string): string };
/** Nobody types the program in here: the board must start it from its own files. */
const runs = (b: Board, pin: string) => {
  for (let k = 0; k < 4000 && b.pinDriveState(pin) !== 'out-high'; k++) b.step(1e-3);
  return b.pinDriveState(pin);
};

it('the UF2 files start the program on a Pico and a Pico 2', async () => {
  const uf2 = await programFile('pico', 'uf2', { src: program('7') }, file);
  // The loader of the chip erases a sector at every 16th block.
  const v = new DataView(uf2.buffer);
  for (let k = 0; k < uf2.length / 512; k++) expect([v.getUint32(512 * k + 20, true), (v.getUint32(512 * k + 12, true) >> 8) % 16]).toEqual([k, k % 16]);
  const pico = new PicoBoard(uf2);
  pico.setPeers(new Map());
  expect(runs(pico, 'gp7')).toBe('out-high');
  const second = await programFile('pico2', 'uf2', { src: program('7') }, file);
  const chip = await WebAssembly.compile((await file(PICO2_CHIP)) as BufferSource);
  expect(runs(new Rp2350Board(chip, flashBlocks(second)) as Board, 'gp7')).toBe('out-high');
}, 120_000);

it('the BIN and HEX files start the program on a Nucleo', async () => {
  const bin = await programFile('nucleo', 'bin', { src: program("'B5'") }, file);
  const flash = flashOf('');
  flash.set(bin);
  expect(runs(new Stm32Board(flash, NUCLEO_IO), 'pb5')).toBe('out-high');
  const hex = await programFile('nucleo', 'hex', { src: program("'B5'") }, file);
  expect(flashOf(new TextDecoder().decode(hex))).toEqual(flash);
}, 120_000);
