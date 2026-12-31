import { describe, it, expect } from 'vitest';
import { Sim, simulate, Sweep, SCOPE_N } from './simulate';
import { readout } from './editor';
import type { Trigger } from './parts/types';
import { pinPositions, syncEnds } from './circuit';
import { holeAt } from './board';
import { fixtures, lead, part, wire } from './examples';

describe('simulate', () => {
  it('LED with 330 Ω from 9 V: about 21 mA', () => {
    const r = simulate(fixtures.led());
    expect(r.partI.d[0]).toBeGreaterThan(0.019);
    expect(r.partI.d[0]).toBeLessThan(0.023);
    expect(r.failed.size).toBe(0);
    expect(r.pinV['d.a'] - r.pinV['d.k']).toBeGreaterThan(1.6);
  });

  it('current flows through the strip and wires (dots)', () => {
    const r = simulate(fixtures.led());
    const strip = r.segments.filter((s) => s.d === 'M3 3 L3 4' || s.d === 'M3 4 L3 5'); // column 4 strip: wire (3,3) -> resistor (3,5)
    expect(strip.length).toBe(2);
    for (const s of strip) expect(s.i).toBeCloseTo(r.partI.d[0], 4);
    expect(Math.abs(r.wireI.w1)).toBeCloseTo(r.partI.d[0], 4);
  });

  it('LED without a resistor burns out', () => {
    const c = fixtures.led();
    c.parts[1] = part('r', 'resistor', 3, 5, { resistance: 100 });
    c.wires.push(wire('w3', 3, 4, 7, 4)); // shorts the resistor
    expect(simulate(c).failed.has('d')).toBe(true);
  });

  it('reversed LED does not conduct', () => {
    const c = fixtures.led();
    c.parts[2] = part('d', 'led', 8, 7, {}, 2); // rotated 180°: anode in column 9, cathode in column 8
    expect(Math.abs(simulate(c).partI.d[0])).toBeLessThan(1e-6);
  });

  it('current dots run through the battery leads', () => {
    const bat = simulate(fixtures.led()).segments.find((s) => s.part === 'bat');
    expect(bat?.d).toMatch(/^M3.2 -1.2 V-2.4 C/); // from the + socket up the red lead
    expect(bat!.i).toBeLessThan(-0.019); // current runs from − to + inside the battery
  });

  it('nothing is computed without a battery', () => {
    expect(simulate({ parts: [part('r', 'resistor', 3, 5)], wires: [] }).segments).toEqual([]);
  });

  it('transistor switch: the button lights the LED', () => {
    const off = simulate(fixtures.transistor(0));
    const on = simulate(fixtures.transistor(1));
    expect(Math.abs(off.partI.d[0])).toBeLessThan(1e-4);
    expect(on.partI.d[0]).toBeGreaterThan(0.015);
    // Base current from Kirchhoff's law matches the current through the base resistor.
    expect(on.pinI['q.b']).toBeCloseTo(-on.partI.rb[0], 5);
  });

  it('two transistors: every strip obeys Kirchhoff\'s law', () => {
    const kcl = (c: ReturnType<typeof fixtures.transistor>) => {
      const r = simulate(c);
      const sums = new Map<string, number>();
      for (const inst of c.parts)
        for (const p of pinPositions(inst)) {
          const s = holeAt(p.x, p.y)?.strip;
          if (s) sums.set(s, (sums.get(s) ?? 0) + (r.pinI[`${inst.id}.${p.id}`] ?? 0));
        }
      for (const w of c.wires) {
        for (const [pt, sign] of [[w.a, 1], [w.b, -1]] as const) {
          if (pt.on) continue; // battery lead
          const s = holeAt(pt.x, pt.y)!.strip;
          sums.set(s, (sums.get(s) ?? 0) + sign * r.wireI[w.id]);
        }
      }
      for (const v of sums.values()) expect(Math.abs(v)).toBeLessThan(1e-6);
    };
    const parallel = fixtures.transistor(1);
    parallel.parts.push(part('q2', 'transistor', 8, 7)); // both bases in one strip
    kcl(parallel);
    const darlington = fixtures.transistor(1);
    darlington.parts.push(part('q2', 'transistor', 8, 10)); // C=F9, B=F10, E=F11
    darlington.wires.push(wire('w4', 10, 7, 9, 11)); // q emitter to q2 base
    kcl(darlington);
  });

  it('potentiometer changes LED brightness', () => {
    const at = (position: number) => {
      const c = structuredClone(fixtures.dimmer);
      c.parts[1].p.position = position;
      return simulate(c).partI.d[0];
    };
    expect(at(0.1)).toBeGreaterThan(at(0.9) * 2);
    expect(at(0.9)).toBeGreaterThan(0.001);
  });

  it('statistics of a square wave: average and range over the window, not the value at one instant', () => {
    // 1 kHz square wave 0–5 V (50 Ω inside) into a 1 kΩ resistor (2, 5)–(6, 5) through leads from its terminals.
    const sim = new Sim();
    sim.statWindow = 0.01;
    const c = { parts: [part('g', 'generator', 2, -6, { waveform: 'square', frequency: 1000, amplitude: 2.5, offset: 2.5 }), part('r', 'resistor', 2, 5, { resistance: 1000 })], wires: [lead('w1', 'g.out', 2, 4, 'red'), lead('w2', 'g.gnd', 6, 4, 'black')] };
    syncEnds(c);
    sim.load(c);
    sim.advance(0.025, 10_000);
    const r = sim.read();
    const top = (5 * 1000) / 1050;
    expect(r.stats['d:g'].min).toBeCloseTo(0, 2);
    expect(r.stats['d:g'].max).toBeCloseTo(top, 2);
    expect(r.stats['d:g'].avg).toBeCloseTo(top / 2, 1);
    expect(r.stats['i:r#0'].max).toBeCloseTo(top / 1000, 4);
    expect(readout(r, 'd:g', 0, 'V')).toMatch(/^2\.\d+ V$/); // the average, no range
    // A steady value reads as itself.
    expect(readout(simulate(fixtures.led()), 'i:r#0', 0.0213, 'A')).toBe('21.3 mA');
  });
});

describe('oscilloscope trigger', () => {
  const trig = (t: Partial<Trigger> = {}): Trigger => ({ source: 0, edge: 'rising', level: 1, mode: 'normal', run: true, ac: [false, false], ...t });
  /** Feeds a 0…2 V square wave on CH1 (period 1 s, high in the first half) and 5 V on CH2 for `time` seconds. */
  const feed = (s: Sweep, from: number, time: number, wave = (t: number) => (t % 1 < 0.5 ? 2 : 0)) => {
    for (let t = from; t < from + time; t += 0.001) s.sample(t, [wave(t), 5]);
  };

  it('starts the sweep at the chosen edge and level', () => {
    for (const edge of ['rising', 'falling'] as const) {
      const s = new Sweep(0.5, 2, trig({ edge }));
      feed(s, 0.2, 1.4);
      // A window of half a period after a rising edge is all high, after a falling edge all low.
      expect(s.data[0].slice(0, SCOPE_N - 5).every((v) => v === (edge === 'rising' ? 2 : 0))).toBe(true);
      expect(s.status).not.toBe('stop');
    }
  });

  it('trigger source CH2 and Normal mode: a flat channel never triggers', () => {
    const s = new Sweep(0.5, 2, trig({ source: 1 }));
    feed(s, 0, 3);
    expect(s.data[0].every(Number.isNaN)).toBe(true);
    expect(s.status).toBe('wait');
    const auto = new Sweep(0.5, 2, trig({ source: 1, mode: 'auto' }));
    feed(auto, 0, 3);
    expect(auto.data[1].every((v) => v === 5)).toBe(true);
    expect(auto.status).toBe('auto');
  });

  it('Single stops after one sweep; Stop freezes the screen; a new setting re-arms', () => {
    const s = new Sweep(0.4, 2, trig({ mode: 'single' }));
    feed(s, 0.2, 2, () => 0);
    feed(s, 2.2, 1);
    expect(s.status).toBe('stop');
    const shot = s.data[0].join();
    feed(s, 3.2, 1.3, (t) => (t % 1 < 0.5 ? 0 : 2)); // inverted: a new sweep would show it
    expect(s.data[0].join()).toBe(shot);
    s.set(trig({ mode: 'single', run: false }));
    s.set(trig({ mode: 'single' }));
    feed(s, 4.5, 1.5, (t) => (t % 1 < 0.5 ? 0 : 2));
    expect(s.data[0].join()).not.toBe(shot);
  });

  it('AC coupling removes the average', () => {
    const s = new Sweep(0.1, 2, trig({ mode: 'auto', ac: [false, true] }));
    feed(s, 0, 2);
    expect(Math.abs(s.data[1][SCOPE_N - 1])).toBeLessThan(0.01);
  });
});
