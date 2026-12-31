import { describe, it, expect } from 'vitest';
import { e12Above, ledResistor, wiringHints } from './hints';
import { diagnose, type Msg } from './messages';
import { Sim, simulate } from './simulate';
import { EXAMPLES, fixtures, lead, part, wire } from './examples';
import { syncEnds, type Circuit } from './circuit';

const all = (c: Circuit) => (syncEnds(c), diagnose(c, simulate(c)));
const about = (c: Circuit, id: string, re: RegExp): Msg => {
  const list = all(c);
  const m = list.find((x) => x.part === id && re.test(x.text));
  expect(m, JSON.stringify(list, null, 1)).toBeTruthy();
  return m!;
};
const without = (c: Circuit, ...ids: string[]) => ({ parts: c.parts.filter((p) => !ids.includes(p.id)), wires: c.wires.filter((w) => !ids.includes(w.id)) });
/** Supply leads at column 1 of the top rails, for circuits with another source than the battery. */
const from = (id: string, type: string, p = {}, plus = 'pos', minus = 'neg'): Circuit => ({
  parts: [part(id, type, -1, -12, p)],
  wires: [lead('sp', `${id}.${plus}`, 1, 0, 'red'), lead('sn', `${id}.${minus}`, 1, 1, 'black')],
});

describe('resistor for an LED', () => {
  it('is a common value', () => {
    expect(ledResistor(5, 1.8)).toBe(220);
    expect(ledResistor(9, 1.8)).toBe(470);
    expect(ledResistor(3.3, 1.8)).toBe(100);
    expect([1, 95, 101, 990, 1200].map(e12Above)).toEqual([1, 100, 100, 1000, 1200]);
  });
  it('burnt LED without a resistor: put one in', () => {
    const c = fixtures.led();
    c.wires.push(wire('w3', 3, 4, 7, 4));
    expect(about(c, 'd', /burnt out/).fix).toMatch(/^Put a 470 Ω resistor in series with the LED: \(9 V − 1.8 V\)/);
  });
  it('LED with a resistor that is too small: change it', () => {
    expect(about(fixtures.led(10), 'd', /rated/).fix).toMatch(/^Change r from 10 Ω to 470 Ω/);
  });
  it('and the suggested value works', () => {
    expect(all(fixtures.led(470))).toEqual([]);
  });
  it('too large a resistor: too dim', () => {
    expect(about(fixtures.led(100000), 'd', /too dim/).fix).toMatch(/Change r to about 470 Ω/);
  });
});

describe('why nothing works', () => {
  it('no supply: said once', () => {
    const c = without(fixtures.led(), 'bat', 'bp', 'bn');
    about(c, 'd', /no power supply/);
    c.parts.push(part('m', 'buzzer', 15, 7));
    expect(all(c).filter((m) => /no power supply/.test(m.text)).length).toBe(1);
  });
  it('a missing wire: names the leg and the hole where the path stops', () => {
    const m = about(without(fixtures.led(), 'w2'), 'd', /not closed at its leg "cathode/);
    expect(m.text).toMatch(/stops at hole/);
    about(without(fixtures.led(), 'w1'), 'd', /not closed at its leg "anode/);
  });
  it('a wire one column off: names the hole it is in', () => {
    const c = without(fixtures.led(), 'w1');
    c.wires.push(wire('w1', 2, 0, 4, 3));
    expect(about(c, 'd', /not closed/).fix).toMatch(/C4/); // the resistor's hole, one to the left
  });
  it('a voltmeter in the way of the current, but not one that only measures', () => {
    const c = without(fixtures.led(), 'w2'); // the cathode goes to − through the meter
    c.parts.push(part('m', 'multimeter', 20, -12, { mode: 'V' }));
    c.wires.push(lead('m1', 'm.red', 8, 6, 'red'), lead('m2', 'm.com', 8, 1, 'black'));
    expect(about(c, 'd', /lets no current through/).fix).toMatch(/current \(A\)/);
    c.wires[c.wires.length - 1] = lead('m2', 'm.com', 3, 6, 'black'); // across resistor and LED instead
    expect(about(c, 'd', /not closed/).text).not.toMatch(/lets no current/);
  });
  it('the output of a supply is off', () => {
    const c = without(fixtures.led(), 'bat', 'bp', 'bn');
    const s = from('u', 'psu', { output: 0 });
    about({ parts: [...s.parts, ...c.parts], wires: [...s.wires, ...c.wires] }, 'u', /output is off/);
  });
  it('a chip without its supply wire', () => {
    const c = structuredClone(fixtures.blinker);
    const chip = c.parts.find((p) => p.type === 'ne555')!;
    expect(wiringHints(c).supply.has(chip.id)).toBe(true);
    for (const w of [...c.wires]) {
      const cut = without(c, w.id);
      const m = wiringHints(cut).msgs.find((x) => x.part === chip.id);
      if (m) return expect(m).toMatchObject({ text: expect.stringMatching(/has no power: pin \d \(/), fix: expect.stringMatching(/pin 8 \(VCC\) to \+ and pin 1 \(GND\) to −/) });
    }
    throw new Error('no wire of the chip is its supply');
  });
});

describe('dangerous wiring', () => {
  it('a short circuit on a bench supply and on cells', () => {
    for (const type of ['psu', 'cells']) {
      const c = from('u', type);
      c.wires.push(wire('w3', 3, 0, 3, 1));
      expect(about(c, 'u', /short circuit/)).toMatchObject({ level: 'error', wire: 'w3' });
    }
  });
  it('a bench supply at its current limit', () => {
    const c = from('u', 'psu', { voltage: 5, iLimit: 0.05 });
    c.parts.push(part('r', 'resistor', 3, 5, { resistance: 10 }));
    c.wires.push(wire('w1', 3, 0, 3, 3), wire('w2', 7, 3, 7, 1));
    about(c, 'u', /current limit/);
  });
  it('a reversed electrolytic capacitor', () => {
    const c = from('u', 'psu');
    c.parts.push(part('c', 'electrolytic', 3, 5));
    c.wires.push(wire('w1', 3, 1, 3, 3), wire('w2', 4, 3, 4, 0));
    about(c, 'c', /reversed/);
  });
  it('a hot resistor: the suggested value keeps it cool', () => {
    const c = from('u', 'psu', { voltage: 5, iLimit: 3 });
    c.parts.push(part('r', 'resistor', 3, 5, { resistance: 47 }));
    c.wires.push(wire('w1', 3, 0, 3, 3), wire('w2', 7, 3, 7, 1));
    expect(about(c, 'r', /overheating/).fix).toBe('Use at least 100 Ω.');
    c.parts[1].p.resistance = 100;
    expect(all(c)).toEqual([]);
  });
});

it('every message says what to change', () => {
  const c = fixtures.led(10);
  c.wires.push(wire('w3', 3, 5, 3, 0), wire('w4', 5, 0, 5, 1));
  const list = all(c);
  expect(list.length).toBeGreaterThan(1);
  for (const m of list) expect(m.fix, m.text).toBeTruthy();
});

it('ready-made circuits stay free of messages while they run', () => {
  for (const ex of EXAMPLES) {
    const c = ex.circuit();
    const wiring = wiringHints(c);
    const sim = new Sim();
    sim.load(c);
    for (let k = 0; k < 20; k++) {
      sim.advance(0.05, 10_000);
      expect(diagnose(c, sim.read(), wiring), ex.name).toEqual([]);
    }
  }
}, 120_000);
