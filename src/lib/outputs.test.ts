import { describe, it, expect } from 'vitest';
import { Sim, simulate, viewOf, type Result } from './simulate';
import { fixtures, part, wire, withBattery } from './examples';
import { diagnose } from './messages';
import { rgbMix } from './parts/light';
import { ntcOhms } from './parts/passive';
import type { Circuit, PartInst } from './circuit';

const run = (c: Circuit, t: number) => {
  const sim = new Sim();
  sim.load(c);
  sim.advance(t, 10_000);
  return sim.read();
};
// Battery in the top rails, resistor 330 Ω from column 4 to 8 (row B), LED from column 8 to 9 (row C).
// `low` is the part under test between column 9 and the − rail (wire from column `gnd` to the rail at `rail`).
const led = (low: PartInst[], gnd = 10, rail = gnd): Circuit => withBattery({
  parts: [part('r', 'resistor', 3, 4), part('d', 'led', 7, 5), ...low],
  wires: [wire('w1', 2, 0, 3, 3), wire('w9', gnd, 3, rail, 1)],
});
const ledI = (c: Circuit) => simulate(c).partI.d[0];
/** Kirchhoff's current law over a part's pins. */
const pinSum = (r: Result, id: string) => Object.entries(r.pinI).filter(([k]) => k.startsWith(`${id}.`)).reduce((s, [, i]) => s + i, 0);

describe('examples', () => {
  it('the RGB and relay examples have no warnings', () => {
    for (const c of [fixtures.rgb, fixtures.relay]) expect(diagnose(c, simulate(c)).filter((m) => m.level !== 'info')).toEqual([]);
  });
});

describe('RGB LED', () => {
  it('mixing: each potentiometer sets its color, the lens shows the mix', () => {
    const c = fixtures.rgb;
    const r = simulate(c);
    const [ir, ig, ib] = r.partI.d;
    expect(ir).toBeGreaterThan(0.015); // red knob near its end: about 20 mA
    expect(ib).toBeGreaterThan(0.005);
    expect(ig).toBeLessThan(ib);
    expect(r.failed.size).toBe(0);
    expect(pinSum(r, 'd')).toBeCloseTo(0, 9);
    expect(rgbMix(viewOf(r, c.parts.find((p) => p.id === 'd')!)).color).toMatch(/^rgb\(255,\d+,\d+\)$/);
  });

  it('common anode: the common leg goes to +, the colors to −', () => {
    // Red leg (column 15) through 330 Ω to −, common leg (column 16) to +.
    const c = (common: string) => withBattery({
      parts: [part('d', 'rgbled', 14, 7, { common }), part('r', 'resistor', 10, 5)],
      wires: [wire('w1', 15, 3, 15, 0), wire('w2', 10, 4, 10, 1)],
    });
    expect(simulate(c('anode')).partI.d[0]).toBeGreaterThan(0.015);
    expect(Math.abs(simulate(c('cathode')).partI.d[0])).toBeLessThan(1e-6);
  });

  it('dark and failed lenses', () => {
    expect(rgbMix({ i: [0, 0, 0], v: {}, failed: false }).glow).toBe(0);
    expect(rgbMix({ i: [0.02, 0.02, 0.02], v: {}, failed: false }).color).toBe('rgb(255,255,255)');
    expect(rgbMix({ i: [0.02, 0, 0], v: {}, failed: true }).glow).toBe(0);
  });
});

describe('7-segment display', () => {
  // Display across the channel at column 11: segment b (top right, column 15) through 330 Ω to a top rail, the
  // lower common pin (column 13) to a bottom rail. Wires join the top and bottom rails.
  const seg = (common: string, wiring: string) => withBattery({
    parts: [part('s', 'seg7', 10, 6, { common }), part('r', 'resistor', 14, 3)],
    wires: [wire('w1', 18, 4, 19, wiring === 'cathode' ? 0 : 1), wire('w2', 12, 13, 13, wiring === 'cathode' ? 17 : 16), wire('w3', 2, 0, 2, 16), wire('w4', 3, 1, 3, 17)],
  });
  it('a segment lights by its own current; the others stay dark', () => {
    const r = simulate(seg('cathode', 'cathode'));
    expect(r.partI.s[1]).toBeGreaterThan(0.015); // b
    for (const k of [0, 2, 3, 4, 5, 6, 7]) expect(Math.abs(r.partI.s[k])).toBeLessThan(1e-6);
    expect(pinSum(r, 's')).toBeCloseTo(0, 9);
  });
  it('a common-anode display needs the common pins on +', () => {
    expect(simulate(seg('anode', 'anode')).partI.s[1]).toBeGreaterThan(0.015);
    expect(Math.abs(simulate(seg('anode', 'cathode')).partI.s[1])).toBeLessThan(1e-6);
  });
});

describe('buzzer', () => {
  it('sounds with DC across it and draws about 45 mA; silent without supply', () => {
    const c = withBattery({ parts: [part('b', 'buzzer', 10, 6)], wires: [wire('w1', 10, 3, 10, 0), wire('w2', 13, 3, 13, 1)] });
    const r = run(c, 0.01);
    expect(r.state.b.sounding).toBe(1);
    expect(r.partI.b[0]).toBeCloseTo(0.045, 2);
    const off = run({ ...c, wires: c.wires.slice(0, -1) }, 0.01);
    expect(off.state.b?.sounding ?? 0).toBe(0);
  });
  it('reversed, it stays silent and says so', () => {
    const c = withBattery({ parts: [part('b', 'buzzer', 10, 6)], wires: [wire('w1', 10, 3, 10, 1), wire('w2', 13, 3, 13, 0)] });
    const r = run(c, 0.01);
    expect(r.state.b.sounding).toBe(0);
    expect(diagnose(c, r).some((m) => m.part === 'b' && /reversed/.test(m.text))).toBe(true);
  });
});

describe('relay', () => {
  it('the button pulls the relay in: NC opens, NO closes and the motor spins up', () => {
    const c = (pressed: number) => ({ ...fixtures.relay, parts: fixtures.relay.parts.map((p) => (p.id === 's' ? { ...p, p: { pressed } } : p)) });
    const off = run(c(0), 0.05);
    expect(off.state.k.on).toBe(0);
    expect(off.state.m.omega).toBeCloseTo(0, 6);
    const on = run(c(1), 1);
    expect(on.state.k.on).toBe(1);
    expect(on.partI.k[0]).toBeGreaterThan(0.03); // coil current
    expect(on.pinI['k.com']).toBeGreaterThan(0.05); // motor current through the contacts
    expect(on.pinI['k.com']).toBeCloseTo(-on.pinI['k.no'], 9);
    expect(pinSum(on, 'k')).toBeCloseTo(0, 9);
    expect(on.state.m.omega).toBeGreaterThan(100);
  });

  it('warns when no diode is across the coil', () => {
    const c = fixtures.relay;
    const flyback = (x: Circuit) => diagnose(x, simulate(x)).filter((m) => m.part === 'k' && /diode across the coil/.test(m.text));
    expect(flyback(c)).toHaveLength(0);
    expect(flyback({ ...c, parts: c.parts.filter((p) => p.id !== 'd') })).toHaveLength(1);
  });
});

describe('DC motor', () => {
  // Motor straight from 9 V.
  const motor = withBattery({ parts: [part('m', 'motor', 10, 7)], wires: [wire('w1', 10, 3, 10, 0), wire('w2', 12, 3, 13, 1)] });
  it('spins up: the back EMF lowers the current as the speed rises', () => {
    const early = run(motor, 0.02);
    const late = run(motor, 2);
    expect(early.partI.m[0]).toBeGreaterThan(0.5); // nearly stalled: 9 V over 8 Ω and the battery
    expect(late.partI.m[0]).toBeLessThan(0.25);
    expect(late.state.m.omega).toBeGreaterThan(early.state.m.omega * 3);
    expect(late.state.m.omega * 60 / (2 * Math.PI)).toBeGreaterThan(5000); // rpm
  });
  it('the rotor angle advances with time', () => {
    const sim = new Sim();
    sim.load(motor);
    sim.advance(0.5, 10_000);
    const a = sim.read().state.m.angle;
    sim.advance(0.001, 100);
    const b = sim.read().state.m.angle;
    expect(b).not.toBeCloseTo(a, 3);
  });
});

describe('thermistor, reed switch, Schottky diode, 2-leg button', () => {
  it('NTC: 10 kΩ at 25 °C, less resistance (more current) when warm', () => {
    expect(ntcOhms({ temp: 25 })).toBeCloseTo(10000, 6);
    expect(ntcOhms({ temp: 100 })).toBeLessThan(1000);
    const at = (temp: number) => ledI(led([part('t', 'thermistor', 8, 6, { temp })]));
    expect(at(100)).toBeGreaterThan(at(25) * 3);
  });

  it('reed switch closes when the magnet is near', () => {
    const at = (magnet: number) => ledI(led([part('s', 'reed', 8, 6, { magnet })], 13));
    expect(at(1)).toBeGreaterThan(0.015);
    expect(Math.abs(at(0))).toBeLessThan(1e-6);
  });

  it('Schottky diode drops less voltage than a 1N4148', () => {
    const drop = (type: string) => {
      const r = simulate(led([part('x', type, 8, 6)], 12, 13));
      return r.pinV['x.a'] - r.pinV['x.k'];
    };
    expect(drop('schottky')).toBeLessThan(0.45);
    expect(drop('diode') - drop('schottky')).toBeGreaterThan(0.2);
  });

  it('2-leg push button conducts only while pressed', () => {
    const at = (pressed: number) => ledI(led([part('s', 'button2', 8, 6, { pressed })]));
    expect(at(1)).toBeGreaterThan(0.015);
    expect(Math.abs(at(0))).toBeLessThan(1e-6);
  });
});
