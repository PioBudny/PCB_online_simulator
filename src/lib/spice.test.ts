import { describe, it, expect } from 'vitest';
import { runSpice } from 'brownout/spice';
import { spice, num } from './spice';
import { fixtures } from './examples';
import { simulate } from './simulate';
import { translate } from './partfile/spice';
import { run } from './engine/netlist';
import './engine/devices';

describe('SPICE export', () => {
  it('numbers with engineering suffixes', () => {
    expect([num(330), num(4700), num(1e-7), num(2.2e6), num(0.02), num(9), num(0)]).toEqual(['330', '4.7k', '100n', '2.2meg', '20m', '9', '0']);
  });

  it('LED example: the netlist text', () => {
    expect(spice(fixtures.led(), 'LED with resistor')).toBe(
      [
        '* LED with resistor',
        '* Exported from the breadboard simulator. Wires are ideal connections; node 0 is the minus side of the first source.',
        '* Nodes (part pins in each):',
        '*   0: bat.neg d.k',
        '*   N1: bat.pos r.a',
        '*   N2: r.b d.a',
        '',
        '* 9 V battery bat',
        'Vbat bat_int 0 DC 9',
        'Rbat_int N1 bat_int 1.5',
        'Rr N1 N2 330',
        'Dd N2 0 LED_red',
        '',
        '.model LED_red D(IS=1.52e-17 N=2 RS=2)',
        '',
        '.op',
        '.end',
        '',
      ].join('\n'),
    );
  });

  it('LED example: SPICE gives the same LED current as the simulation', () => {
    const op = runSpice(spice(fixtures.led())).op!;
    const sim = simulate(fixtures.led()).partI.d[0];
    expect(op.elementCurrents.dd).toBeGreaterThan(sim * 0.93);
    expect(op.elementCurrents.dd).toBeLessThan(sim * 1.07);
  });

  it('every example parses and runs', () => {
    for (const [name, f] of Object.entries(fixtures)) {
      const c = typeof f === 'function' ? f() : f;
      const text = spice(c, name);
      expect(text.split('\n')[0]).toBe(`* ${name}`);
      if (!text.includes('OPCORE')) {
        expect(runSpice(text).op, name).toBeTruthy();
        continue;
      }
      // Op-amps go out as the OPCORE subcircuit (parameters, behavioural sources: ngspice, not the engine's SPICE
      // subset): read back with our own SPICE reader and run.
      const lines = text.split('\n');
      const top = [...lines.filter((l) => l.startsWith('.model')), text.slice(text.indexOf('.subckt OPCORE'), text.indexOf('.ends') + 5)];
      const body = lines.filter((l) => l && !/^[.*+]/.test(l) && !l.startsWith(' ') && lines.indexOf(l) < lines.findIndex((x) => x.startsWith('.subckt') || x.startsWith('.model') || x === '.op'));
      const t = translate(`${top.join('\n')}\n.subckt TB 0\n${body.join('\n')}\n.ends`, ['0'], 'tb');
      const r = run(t.elements, 1e-4, 1e-6);
      expect(Number.isFinite(r.v('0')), name).toBe(true);
    }
  });

  it('transistor, generator, power supply and meter cards', () => {
    const t = spice(fixtures.transistor(1));
    expect(t).toMatch(/^Qq N\d+ N\d+ 0 BC546$/m);
    expect(t).toContain('.model BC546 NPN(IS=1.00e-14 BF=300 BR=1 NF=1 NR=1 VAF=75)');
    const f = spice(fixtures.filter);
    expect(f).toMatch(/^Vgen gen_int 0 PULSE\(0 5 0 /m);
    expect(f).toContain('Rgen_out N1 gen_int 50');
    expect(f).toContain('.tran 50u 50m');
    expect(f).toContain('Cc N2 0 1u');
    const m = spice(fixtures.meters);
    expect(m).toMatch(/^Vpsu N1 0 DC 5$/m);
    expect(m).toMatch(/^Rma N\d+ N\d+ 50m$/m);
  });
});
