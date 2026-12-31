import { describe, expect, it } from 'vitest';
import { viewOf } from './simulate';
import { display, reading } from './parts/multimeter';
import { measure } from './parts/scope';
import type { Circuit, PartInst } from './circuit';
import { PART, PARTS } from './parts';
import { partTip } from './editor';
import { brightness, mix, unlit } from './parts/light';
import { hiddenPins, pinTag } from './pins';
import { pieceGeometry, planPieces } from './scene3d';
import type { Solid, View } from './parts/types';
import { Sim, fixtures, lead, part, simulate, wire, withBattery } from './testboard';

// Battery in the top rails, resistor 330 Ω from column 4 to 8 (row B), LED from column 8 to 9 (row C).
// `low` is the part under test that connects column 9 (and up) to the − rail.
const led = (low: PartInst[], wires = [wire('w9', 10, 3, 10, 1)]): Circuit => withBattery({
  parts: [part('r', 'resistor', 3, 4), part('d', 'led', 7, 5), ...low],
  wires: [wire('w1', 2, 0, 3, 3), ...wires],
});
const ledI = (c: Circuit) => simulate(c).partI.d[0];

describe('new parts', () => {
  it('every part has a 2D and a 3D drawing', () => {
    for (const p of PARTS.filter((q) => q.type !== 'hole')) { // a hole is only a hole
      expect(p.art['2d'](p.defaults, { i: [], v: {}, failed: false }), p.type).toContain('<');
      expect(p.art['3d'](p.defaults, { i: [], v: {}, failed: false }).length).toBeGreaterThan(0);
    }
  });

  it('Zener diode holds about 5.1 V in reverse', () => {
    const r = simulate(withBattery({
      parts: [part('r', 'resistor', 3, 5, { resistance: 1000 }), part('z', 'zener', 11, 7, {}, 2)],
      wires: [wire('w1', 2, 0, 3, 3), wire('w2', 11, 3, 11, 1)],
    }));
    expect(r.pinV['z.k'] - r.pinV['z.a']).toBeCloseTo(5.1, 0);
  });

  it('MOSFET: gate to + lights the LED, gate to − turns it off', () => {
    const c = (gate: number) => led([part('m', 'mosfet', 8, 6), part('rg', 'resistor', 9, 7, { resistance: 10000 })], [wire('w9', 10, 3, 10, 1), wire('wg', 13, 3, 13, gate)]);
    expect(ledI(c(0))).toBeGreaterThan(0.015);
    expect(Math.abs(ledI(c(1)))).toBeLessThan(1e-4);
    expect(simulate(c(0)).pinI['m.g']).toBe(0);
  });

  it('PNP transistor: base pulled to − switches the collector on', () => {
    const r = simulate(withBattery({
      parts: [
        part('q', 'pnp', 8, 6), part('rb', 'resistor', 9, 4, { resistance: 100000 }),
        part('rc', 'resistor', 4, 5), part('d', 'led', 4, 7),
      ],
      wires: [wire('w1', 10, 3, 10, 0), wire('w2', 13, 3, 13, 1), wire('w3', 5, 3, 5, 1)],
    }));
    expect(r.partI.d[0]).toBeGreaterThan(0.015);
    expect(r.pinI['q.b'] + r.pinI['q.c'] + r.pinI['q.e']).toBeCloseTo(0, 9);
  });

  it('photoresistor: more light, more current', () => {
    const at = (light: number) => ledI(led([part('ldr', 'ldr', 8, 6, { light })]));
    expect(at(1)).toBeGreaterThan(at(0.3) * 2);
    expect(at(0)).toBeLessThan(1e-4);
  });

  it('slide switch connects the middle leg to the left or the right leg', () => {
    const at = (position: number) => ledI(led([part('s', 'switch', 8, 6, { position })], [wire('w9', 9, 3, 9, 1)]));
    expect(at(0)).toBeGreaterThan(0.015);
    expect(Math.abs(at(1))).toBeLessThan(1e-4);
  });
});

describe('sources and instruments', () => {
  const run = (c: Circuit, t: number) => {
    const sim = new Sim();
    sim.load(c);
    sim.advance(t, 10_000);
    return sim.read();
  };

  it('RC charging: after one time constant the capacitor holds 63 % of the supply', () => {
    // 9 V battery (1.5 Ω inside), 1 kΩ, 100 µF: τ ≈ 0.1 s.
    const c = withBattery({ parts: [part('r', 'resistor', 3, 5, { resistance: 1000 }), part('c', 'electrolytic', 7, 7, { capacitance: 1e-4 })], wires: [wire('w1', 2, 0, 3, 3), wire('w2', 8, 3, 8, 1)] });
    expect(run(c, 0.1).pinV['c.pos']).toBeCloseTo(9 * (1 - Math.exp(-1)), 1);
    expect(run(c, 1).pinV['c.pos']).toBeGreaterThan(8.9);
  });

  it('power supply: set voltage, then the current limit', () => {
    // The wires from the terminals join the supply's pins to the rails.
    const c = (iLimit: number) => ({
      parts: [part('psu', 'psu', 0, -6, { voltage: 5, iLimit }), part('r', 'resistor', 3, 5, { resistance: 100 })],
      wires: [lead('t1', 'psu.pos', 1, 0, 'red'), lead('t2', 'psu.neg', 1, 1, 'black'), wire('w1', 2, 0, 3, 3), wire('w2', 7, 3, 7, 1)],
    });
    expect(simulate(c(0.5)).pinV['psu.pos']).toBeCloseTo(5, 3);
    expect(-simulate(c(0.5)).partI.psu[0]).toBeCloseTo(0.05, 3);
    expect(-simulate(c(0.01)).partI.psu[0]).toBeCloseTo(0.01, 3);
  });

  it('signal generator: a 1 Hz square wave blinks the LED', () => {
    const c = {
      parts: [part('g', 'generator', 0, -6, { frequency: 1 }), part('r', 'resistor', 2, 5, { resistance: 220 }), part('d', 'led', 6, 7)],
      wires: [lead('t1', 'g.out', 2, 3, 'orange'), lead('t2', 'g.gnd', 3, 1, 'black'), wire('w1', 7, 5, 7, 1)],
    };
    expect(run(c, 0.25).partI.d[0]).toBeGreaterThan(0.01);
    expect(Math.abs(run(c, 0.75).partI.d[0])).toBeLessThan(1e-4);
  });

  it('multimeter reads the LED current in series and the LED voltage across it', () => {
    const c = fixtures.meters();
    const r = simulate(c);
    const view = (id: string) => viewOf(r, c.parts.find((p) => p.id === id)!);
    const ma = c.parts.find((p) => p.id === 'ma')!.p;
    const mv = c.parts.find((p) => p.id === 'mv')!.p;
    expect(reading(ma, view('ma'))).toBeCloseTo(r.partI.d[0], 4);
    expect(reading(mv, view('mv'))).toBeCloseTo(r.pinV['d.a'] - r.pinV['d.k'], 2);
    expect(display(ma, view('ma'))[1]).toBe('mA');
    expect(r.partI.d[0]).toBeGreaterThan(0.012);
  });

  it('oscilloscope measurements: Vpp, average and frequency', () => {
    const data = Array.from({ length: 200 }, (_, k) => 1 + 2 * Math.sin((2 * Math.PI * 5 * k) / 200));
    const m = measure(data, 0.01)!; // 5 periods in 10 ms
    expect(m.vpp).toBeCloseTo(4, 1);
    expect(m.avg).toBeCloseTo(1, 2);
    expect(m.freq).toBeCloseTo(500, -1);
    expect(measure(new Array(200).fill(3), 1)!.freq).toBeNaN();
  });

  it('oscilloscope: both channels fill the screen; the RC output is smoothed', () => {
    const r = run(fixtures.filter(), 0.1);
    const [ch1, ch2] = r.traces.osc;
    expect(ch1.every(Number.isFinite) && ch2.every(Number.isFinite)).toBe(true);
    expect(Math.max(...ch1)).toBeCloseTo(5, 1);
    expect(Math.min(...ch1)).toBeCloseTo(0, 1);
    // A square wave jumps between two samples; the filtered output never does.
    const jump = (d: number[]) => Math.max(...d.slice(1).map((v, k) => Math.abs(v - d[k])));
    expect(jump(ch1)).toBeGreaterThan(4);
    expect(jump(ch2)).toBeLessThan(1);
  });
});

describe('pinout', () => {
  it('every part in the components panel says what each of its pins does', () => {
    for (const p of PARTS) for (const pin of p.pins) expect(pin.does?.trim(), `${p.type}.${pin.id}`).toBeTruthy();
  });
});

describe('potentiometer', () => {
  it('tells the resistance from each leg to the wiper (hover tip too)', () => {
    const p = { rTotal: 39000, position: 0.47 };
    expect(PART.potentiometer.detail!(p)).toBe('1–2: 18.3 kΩ · 2–3: 20.7 kΩ');
    expect(partTip({ parts: [part('pot', 'potentiometer', 3, 5, p)], wires: [] }, 'pot')).toContain('1–2: 18.3 kΩ');
    // The wiper is set as the resistance from leg 1: a fraction of the total, shown in ohms.
    expect(PART.potentiometer.params.position).toMatchObject({ unit: 'Ω', of: 'rTotal' });
  });
});

describe('multimeter functions', () => {
  const meter = (mode: string, r: number) => {
    const c: Circuit = {
      parts: [part('m', 'multimeter', 0, -6, { mode }), part('r', 'resistor', 2, 5, { resistance: r })],
      wires: [lead('t1', 'm.red', 2, 3, 'red'), lead('t2', 'm.com', 6, 3, 'black')],
    };
    const res = simulate(c);
    const inst = c.parts[0];
    return { value: reading(inst.p, viewOf(res, inst)), text: display(inst.p, viewOf(res, inst)) };
  };
  it('Ω: reads the resistance between the probes, OL when open', () => {
    expect(meter('R', 4700).value).toBeCloseTo(4700, -1);
    expect(meter('R', 4700).text).toEqual(['4.70', 'kΩ']);
    expect(meter('R', 1e9).text[0]).toBe('OL');
  });
  it('continuity beeps on a short, not on 1 kΩ', async () => {
    const { beeping } = await import('./parts/multimeter');
    const at = (r: number) => {
      const c: Circuit = { parts: [part('m', 'multimeter', 0, -6, { mode: 'CONT' }), part('r', 'resistor', 2, 5, { resistance: r })], wires: [lead('t1', 'm.red', 2, 3, 'red'), lead('t2', 'm.com', 6, 3, 'black')] };
      return beeping(c.parts[0].p, viewOf(simulate(c), c.parts[0]));
    };
    expect([at(10), at(1000)]).toEqual([true, false]);
  });
  it('AC V: the RMS of a sine from the generator, without its offset', () => {
    const c: Circuit = {
      parts: [part('g', 'generator', 0, -6, { waveform: 'sine', frequency: 100, amplitude: 1, offset: 2 }), part('m', 'multimeter', 15, -6, { mode: 'VAC' })],
      wires: [lead('t1', 'g.out', 2, 3, 'orange'), lead('t2', 'g.gnd', 6, 3, 'black'), lead('t3', 'm.red', 2, 4, 'red'), lead('t4', 'm.com', 6, 4, 'black')],
    };
    const sim = new Sim();
    sim.load(c);
    sim.statWindow = 0.05;
    sim.advance(0.2, 4000);
    const m = c.parts[1];
    expect(reading(m.p, viewOf(sim.read(), m))).toBeCloseTo(Math.SQRT1_2, 1);
  });
});

describe('lamps', () => {
  it('brightness rises fast with the current and is capped', () => {
    expect(brightness(0, 0.015)).toBe(0);
    expect(brightness(0.001, 0.015)).toBeGreaterThan(0.25);
    expect(brightness(0.005, 0.015)).toBeGreaterThan(brightness(0.001, 0.015));
    expect(brightness(0.1, 0.015)).toBe(1);
    expect(brightness(0.01, 0.015, true)).toBe(0);
  });
  it('a dark lamp is darker and grayer than its color', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    const [r, g, b] = unlit('#22bb22').match(/\w\w/g)!.map((x) => parseInt(x, 16));
    expect(g).toBeLessThan(0xbb);
    expect(g - r).toBeLessThan(0xbb - 0x22);
  });
  it('a lit LED has a halo in 3D, a dark one does not, and the halo grows with the current', () => {
    const halo = (i: number) => PART.led.art['3d']({ color: 'green' }, { i: [i], v: {}, failed: false }).find((s) => 'halo' in s);
    expect(halo(0)).toBeUndefined();
    expect(halo(0.002)?.glow).toBeGreaterThan(0.3);
    expect(halo(0.015)?.glow).toBe(1);
    expect(PART.led.art['3d']({ color: 'green' }, { i: [0], v: {}, failed: false }).some((s) => s.color === '#22bb22')).toBe(false);
  });
});

const inst = (type: string, x = 2, y = 5) => ({ id: type, type, x, y, rot: 0, p: { ...PART[type].defaults } });

describe('legs hidden under a body', () => {
  it('finds the legs of parts that cover their holes, not those of a resistor', () => {
    expect(hiddenPins(inst('buzzer')).map((p) => p.tag)).toEqual(['+', '−']);
    expect(hiddenPins(inst('seg7', 2, 4))).toHaveLength(10);
    expect(hiddenPins(inst('relay', 2, 3)).map((p) => p.tag)).toEqual(['coil', 'coil', 'COM', 'NC', 'NO']);
    expect(hiddenPins(inst('ne555', 2, 10)).map((p) => p.tag)).toEqual(['GND', 'TRIG', 'OUT', 'RESET', 'CV', 'THR', 'DIS', 'VCC']);
    expect(hiddenPins(inst('resistor'))).toEqual([]);
  });
  it('places them where the legs go into the board, also when the part is turned', () => {
    const p = { ...inst('buzzer'), rot: 1 };
    expect(hiddenPins(p).map(({ x, y }) => [x, y])).toEqual([[2, 5], [2, 8]]);
  });
  it('labels pins shortly', () => {
    expect(pinTag({ id: 'c', x: 0, y: 0, name: 'collector (C)' })).toBe('C');
    expect(pinTag({ id: 'in', x: 0, y: 0, name: 'IN (input, 7–35 V)' })).toBe('IN');
    expect(pinTag({ id: 'a', x: 0, y: 0, name: 'leg 1' })).toBe('1');
    expect(pinTag({ id: '6', x: 0, y: 0, name: 'pin 6: BAL/STROBE (leave open)' })).toBe('BAL');
  });
});

const dark: View = { i: [], v: {}, failed: false };
const models = () => Object.values(PART).map((def) => [def.type, def.art['3d'](def.defaults, dark)] as const);

describe('3D part pieces', () => {
  it('every solid of every part is in exactly one piece', () => {
    for (const [type, solids] of models()) {
      const pieces = planPieces(solids);
      const placed = pieces.flatMap((p) => p.solids);
      expect(placed.length, type).toBe(solids.length);
      expect(new Set(placed).size, type).toBe(solids.length);
      const all = new Set(placed);
      expect(solids.every((s) => all.has(s)), type).toBe(true);
    }
  });

  it('solids of one look are merged into one mesh (one draw call), legs apart from the body', () => {
    const pieces = planPieces(PART.ne555.art['3d'](PART.ne555.defaults, dark));
    const n = PART.ne555.art['3d'](PART.ne555.defaults, dark).length;
    expect(pieces.length).toBeLessThan(n / 3);
    const metal = pieces.filter((p) => p.solids.every((s) => s.color === pieces.find((q) => q.lead)!.solids[0].color));
    expect(metal.some((p) => p.lead)).toBe(true);
    for (const p of pieces) expect(p.solids.every((s) => 'lead' in s) || !p.lead).toBe(true);
  });

  it('the merged geometry of every piece of every part can be built', () => {
    for (const [type, solids] of models())
      for (const p of planPieces(solids).filter((p) => p.kind !== 'halo')) {
        const geo = pieceGeometry(p);
        expect(geo.attributes.position.count, `${type} ${p.key.slice(0, 40)}`).toBeGreaterThan(0);
        expect(Object.keys(geo.attributes).sort()).toEqual(p.solids.length > 1 ? ['normal', 'position', 'uv'] : expect.arrayContaining(['position']));
        geo.dispose();
      }
  });

  it('a lamp lighting up only changes the look of its pieces: they are restyled in place, not rebuilt', () => {
    const led = (i: number) => planPieces(PART.led.art['3d']({ color: 'red' }, { ...dark, i: [i] }));
    const [off, on, brighter] = [led(0), led(0.005), led(0.015)];
    const shapes = (ps: ReturnType<typeof led>) => ps.filter((p) => p.kind !== 'halo').map((p) => p.key).sort();
    expect(shapes(on)).toEqual(shapes(off));
    expect(on.map((p) => p.look)).not.toEqual(off.map((p) => p.look));
    // The halo appears when it lights up and is then restyled as it gets brighter.
    expect(off.some((p) => p.kind === 'halo')).toBe(false);
    expect(on.filter((p) => p.kind === 'halo').map((p) => p.key)).toEqual(brighter.filter((p) => p.kind === 'halo').map((p) => p.key));
  });

  it('printed text is a piece of its own whose shape does not depend on the text (a display shows new values in place)', () => {
    const box = (text: string): Solid => ({ box: [2, 1, 0.5], at: [0, 0, 0], color: '#111', text });
    const [a, b] = [planPieces([box('1.00 V')]), planPieces([box('2.50 V')])];
    expect(a[0].kind).toBe('single');
    expect(a[0].key).toBe(b[0].key);
    expect(a[0].look).not.toBe(b[0].look);
  });
});
