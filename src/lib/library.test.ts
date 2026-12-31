import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { feetFor, readFootList } from './library';

test('the first footprint offered has as many pads as the symbol has pins, in a usual case', () => {
  const list = readFootList(readFileSync('public/kicad/footprints.txt', 'utf8')), pins = (n: number) => Array.from({ length: n }, () => ({ same: [] })) as never;
  const opamp = feetFor({ footprint: '', filters: ['SOIC*3.9x4.9mm*P1.27mm*', 'DIP*W7.62mm*', 'TO*99*', 'OnSemi*Micro8*', 'TSSOP*3x3mm*P0.65mm*', 'SIP*', 'LGA*'], pins: pins(8) }, list);
  expect(opamp[0]).toBe('Package_SO:SOIC-8_3.9x4.9mm_P1.27mm');
  expect(opamp[1]).toMatch(/DIP-8_W7.62mm$/);
  expect(feetFor({ footprint: 'A:B', filters: ['TO?92*'], pins: pins(3) }, list)[0]).toBe('A:B');
});
