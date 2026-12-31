import { describe, it, expect } from 'vitest';
import { formatSI, parseSI, snap, SERIES } from './units';
import { bands, capPrinted as sleeve, code, printed } from './parts/passive';

describe('typed values', () => {
  it('reads SI prefixes, units and the prefix as the decimal point', () => {
    const cases: [string, string, number][] = [
      ['4k7', 'Ω', 4700], ['4.7k', 'Ω', 4700], ['4,7 kΩ', 'Ω', 4700], ['330', 'Ω', 330], ['4R7', 'Ω', 4.7], ['1M', 'Ω', 1e6],
      ['1meg', 'Ω', 1e6], ['10 ohm', 'Ω', 10], ['10 µ', 'F', 1e-5], ['2u2', 'F', 2.2e-6], ['100nF', 'F', 1e-7], ['22p', 'F', 2.2e-11],
      ['1e-6', 'F', 1e-6], ['1.5 kHz', 'Hz', 1500], ['-2.5 V', 'V', -2.5], ['500m', 'A', 0.5], ['.5', 'V', 0.5],
    ];
    for (const [text, unit, v] of cases) expect(parseSI(text, unit), text).toBe(v);
  });
  it('rejects what is not a number', () => {
    for (const text of ['', 'abc', '4k7k', '1.2k3', '4x', 'k', '1 2']) expect(parseSI(text, 'Ω'), text).toBeNull();
  });
  it('formats for the field', () => {
    expect(formatSI(4700, 'Ω')).toBe('4.7 kΩ');
    expect(formatSI(1e-7, 'F')).toBe('100 nF');
    expect(formatSI(4.7e-6, 'F')).toBe('4.7 µF');
    expect(formatSI(1e6, 'Ω')).toBe('1 MΩ');
    expect(formatSI(-2.5, 'V')).toBe('-2.5 V');
    expect(formatSI(0, 'V')).toBe('0 V');
    for (const v of [4750, 2.2e-11, 0.05, 12.34]) expect(parseSI(formatSI(v, 'X'), 'X')).toBe(v);
  });
});

describe('E series', () => {
  it('tables', () => {
    expect(SERIES.E6).toEqual([10, 15, 22, 33, 47, 68]);
    expect(SERIES.E12).toEqual([10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82]);
    // IEC 60063
    expect(SERIES.E96.join(' ')).toBe(
      '100 102 105 107 110 113 115 118 121 124 127 130 133 137 140 143 147 150 154 158 162 165 169 174 178 182 187 191 196 ' +
        '200 205 210 215 221 226 232 237 243 249 255 261 267 274 280 287 294 301 309 316 324 332 340 348 357 365 374 383 392 ' +
        '402 412 422 432 442 453 464 475 487 499 511 523 536 549 562 576 590 604 619 634 649 665 681 698 715 732 750 768 787 ' +
        '806 825 845 866 887 909 931 953 976',
    );
    expect(SERIES.E96).toHaveLength(96);
    expect(SERIES.E48).toContain(487);
  });
  it('snaps to the nearest value of the series', () => {
    expect(snap(5000, 'E24')).toBe(5100);
    expect(snap(5000, 'E12')).toBe(4700);
    expect(snap(4800, 'E96')).toBe(4750);
    expect(snap(9.8e-8, 'E6')).toBe(1e-7); // up into the next decade
    expect(snap(2.3e-6, 'E12')).toBe(2.2e-6);
    expect(snap(1234, 'any')).toBe(1234);
  });
});

describe('printed codes', () => {
  it('resistor bands: 4 for two digits, 5 for three', () => {
    expect(bands(4700)).toEqual(['#fd0', '#a2d', '#e00', '#c9a227']); // yellow violet red gold
    expect(bands(4.7)).toEqual(['#fd0', '#a2d', '#c9a227', '#c9a227']); // × 0.1
    expect(bands(4870)).toEqual(['#fd0', '#888', '#a2d', '#8b4513', '#8b4513']); // 487 × 10, 1 %
    expect(bands(10e6)).toEqual(['#8b4513', '#000', '#22d', '#c9a227']);
  });
  it('ceramic capacitor codes', () => {
    expect(code(1e-7)).toBe('104');
    expect(code(4.7e-9)).toBe('472');
    expect(code(2.2e-11)).toBe('220');
    expect(code(4.7e-12)).toBe('4R7');
    expect(code(9.99e-8)).toBe('104');
    expect(code(1e-11)).toBe('100');
    expect(code(1e-6)).toBe('105');
  });
  it('printed resistor values', () => {
    const cases: [number, string][] = [[4700, '4k7'], [330, '330R'], [1e6, '1M'], [10e6, '10M'], [1000, '1k'], [10000, '10k'], [100e3, '100k'], [2.2e6, '2M2'], [4.7, '4R7'], [1, '1R'], [0.47, 'R47'], [4870, '4k87'], [999.7, '1k']];
    for (const [r, s] of cases) expect(printed(r), String(r)).toBe(s);
  });
  it('electrolytic capacitor labels', () => {
    expect(sleeve(1e-4)).toBe('100µF 16V');
    expect(sleeve(4.7e-6)).toBe('4.7µF 16V');
    expect(sleeve(1e-3)).toBe('1000µF 16V');
  });
});
