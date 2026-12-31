import { describe, expect, it } from 'vitest';
import { swapLegs } from './swap';
import { copperOf } from './pcb/copper';
import { diagnose, fixtures, joined, part, simulate } from './testboard';

const reversed = () => { const c = fixtures.led(); c.parts[2] = part('d', 'led', 8, 7, {}, 2); return c; };
const texts = (c: ReturnType<typeof reversed>) => diagnose(c, simulate(c)).map((m) => m.text).join('\n');

describe('turning a two-legged part round in place', () => {
  it('lights a reversed LED on the board, and the part stays where it is', () => {
    const c = joined(reversed()), at = copperOf(c).members.size;
    expect(texts(c)).toMatch(/reversed/);
    expect(diagnose(c, simulate(c)).find((m) => m.swap)?.part).toBe('d');
    expect(swapLegs(c, 'd')).toBe(true);
    expect(texts(c)).toBe('');
    expect(copperOf(c).members.size).toBe(at);
  });
  it('twice changes nothing', () => {
    const c = joined(reversed()), was = structuredClone(c);
    swapLegs(c, 'd'), swapLegs(c, 'd');
    expect(c).toEqual(was);
  });
  it('leaves parts with other than two legs alone', () => {
    const c = joined({ parts: [part('q', 'transistor', 5, 5)], wires: [] } as never);
    expect(swapLegs(c, 'q')).toBe(false);
  });
});
