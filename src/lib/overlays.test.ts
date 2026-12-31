// Overlays: part heat against its rating, wire widths by current, the overlay list and its keys.
import { describe, expect, it } from 'vitest';
import { simulate } from './simulate';
import { nandLatch } from './examples-digital';
import { OVERLAYS, OVERLAY_KEYS, heatColor, heatOf, partPower, pinWarnings, ratingOf, voltColor, wireWidth } from './overlays';
import { logicLevels, planLogic } from './levels';
import { PART } from './parts';

describe('overlays', () => {
  it('every overlay has its own key; L also switches voltage and logic levels', () => {
    const keys = OVERLAYS.map((o) => o.shortcut.toLowerCase());
    expect(new Set(keys).size).toBe(keys.length);
    expect(OVERLAY_KEYS.l).toBe('showVoltage');
    expect(OVERLAY_KEYS['2']).toBe('showVoltage');
    expect(OVERLAY_KEYS['1']).toBe('showCurrent');
  });

  it('voltage colors as in Falstad: gray at 0 V, green positive, red negative', () => {
    const rgb = (s: string) => s.match(/\d+/g)!.map(Number);
    expect(rgb(voltColor(0, 5))).toEqual([128, 128, 128]);
    const [r, g] = rgb(voltColor(5, 5));
    expect(g).toBeGreaterThan(150);
    expect(r).toBeLessThan(30);
    const [r2, g2] = rgb(voltColor(-5, 5));
    expect(r2).toBeGreaterThan(200);
    expect(g2).toBeLessThan(60);
    // Half the range is still clearly green, but less so.
    expect(rgb(voltColor(2.5, 5))[1]).toBeLessThan(g);
  });

  it('heat: the more power against the rating, the darker the color', () => {
    const light = (s: string) => +s.match(/(\d+)%\)$/)![1];
    expect(light(heatColor(0.05))).toBeGreaterThan(light(heatColor(0.5)));
    expect(light(heatColor(0.5))).toBeGreaterThan(light(heatColor(1)));
    expect(light(heatColor(1))).toBeGreaterThan(light(heatColor(2)));
  });

  it('warnings: a pin alone on its strip and a floating CMOS input', () => {
    const c = nandLatch(0, 0);
    // A resistor with one leg on a strip of its own, far from everything.
    c.parts.push({ id: 'rx', type: 'resistor', x: 20, y: 15, rot: 0, p: { ...PART.resistor.defaults } });
    const lv = logicLevels(planLogic(c), simulate(c, 0.01), 'ttl');
    const w = pinWarnings(c, lv);
    expect(w.filter((x) => x.key.startsWith('rx.')).map((x) => x.kind)).toEqual(['open', 'open']);
    // The latch is wired (its unused gate outputs may stay open): nothing else.
    expect(w.filter((x) => !x.key.startsWith('rx.'))).toEqual([]);
    // A CMOS input on a strip of its own floats.
    const loose = nandLatch(0, 0);
    loose.wires = loose.wires.filter((x) => x.id !== 'w5'); // pin 1 of the chip loses its wire
    const w2 = pinWarnings(loose, logicLevels(planLogic(loose), simulate(loose, 0.01), 'ttl'));
    expect(w2.find((x) => x.kind === 'floating')).toBeTruthy();
  });

  it('heat: the LED resistor turns about I²R into heat; sources and parts far below their rating are left out', () => {
    const c = nandLatch(1, 0);
    const r = simulate(c, 0.02);
    const r3 = c.parts.find((p) => p.id === 'r3')!;
    const i = Math.abs(r.partI.r3[0]);
    expect(partPower(r, r3)).toBeCloseTo(i * i * 1000, 4);
    const hot = heatOf(c, r);
    const res = hot.find((h) => h.id === 'r3')!;
    expect(res.rating).toBe(0.25);
    expect(res.load).toBeCloseTo(res.w / 0.25);
    expect(hot.some((h) => h.id === 'bat')).toBe(false);
    expect(hot.some((h) => h.id === 'r1')).toBe(false); // a pull-up carries almost nothing
    expect(ratingOf('cd4011')).toBe(0.5);
  });

  it('wires grow with their current on a log scale', () => {
    expect(wireWidth(0)).toBe(0.2);
    expect(wireWidth(1e-3)).toBeGreaterThan(0.2);
    expect(wireWidth(0.1)).toBeGreaterThan(wireWidth(1e-3));
    expect(wireWidth(-0.1)).toBe(wireWidth(0.1));
    expect(wireWidth(100)).toBeCloseTo(0.75);
  });
});
