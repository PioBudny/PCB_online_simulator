import { describe, it, expect } from 'vitest';
import { search } from './catalog';
import { setLang } from './i18n';
import { PART, PARTS, VARIANTS } from './parts';
import { KIND_PINS, simulate } from './simulate';
import { modelOf, spiceElements } from './parts/models';
import { fixtures, part } from './examples';
import { decode, encode } from './share';
import { specOf } from './bom';
import { spice } from './spice';
import { run } from './engine/netlist';
import type { Circuit } from './circuit';

describe('components search', () => {
  const first = (q: string) => search(q)[0];
  it('finds a part number and gives its model', () => {
    expect(first('1N4148')).toMatchObject({ type: 'diode', params: { model: '1N4148' }, title: 'Diode › 1N4148' });
    expect(first('bc 547')).toMatchObject({ type: 'transistor', params: { model: 'BC547' } });
    expect(first('2n2222')).toMatchObject({ type: 'npn_ebc', params: { model: '2N2222' } });
    expect(first('TL072')).toMatchObject({ type: 'lm358', params: { model: 'TL072' } });
    expect(first('irlz44n')).toMatchObject({ type: 'mosfet220', params: { model: 'IRLZ44N' } });
    expect(first('LM317')).toMatchObject({ type: 'lm317' });
    expect(first('1N4001')).toMatchObject({ type: 'diode', params: { model: '1N4001' } });
    expect(first('2N3055')).toBeUndefined();
    expect(first('BD139')).toMatchObject({ type: 'npn_126', params: { model: 'BD139' } });
    expect(first('7400')).toMatchObject({ type: '74hc00' });
    expect(first('LM324')).toMatchObject({ type: 'opamp4' });
  });
  it('finds a kind in English or Polish (part first, its models after it)', () => {
    expect(first('dioda')).toMatchObject({ type: 'diode', params: {} });
    expect(search('dioda').map((h) => h.title)).toContain('Diode › 1N5819');
    expect(first('wzmacniacz operacyjny')?.type).toBe('opamp');
    expect(first('tranzystor pnp')?.type).toBe('pnp');
    expect(first('Rezystor')?.type).toBe('resistor');
    expect(search('xyzzy')).toEqual([]);
  });
  it('finds a kind in the language of the interface, also by its other names', async () => {
    const found = async (lang: Parameters<typeof setLang>[0], ...words: string[]) => (await setLang(lang), words.map((w) => first(w)?.type));
    try {
      expect(await found('de', 'Widerstand', 'elko', 'Verstärker', 'Taster')).toEqual(['resistor', 'electrolytic', 'opamp', 'button']);
      expect(await found('fr', 'résistance', 'amplificateur', 'pile', 'afficheur')).toEqual(['resistor', 'opamp', 'battery', 'seg7']);
      expect(await found('es', 'resistencia', 'pulsador', 'batería', 'zumbador')).toEqual(['resistor', 'button', 'battery', 'buzzer']);
      expect(await found('it', 'resistenza', 'pulsante', 'amplificatore', 'relè')).toEqual(['resistor', 'button', 'opamp', 'relay']);
    } finally {
      await setLang('en');
    }
  });
});

describe('part models', () => {
  const all = [...PARTS, ...VARIANTS].filter((d) => d.models);
  it('every model of every part gives engine elements the simulator knows', () => {
    for (const def of all)
      for (const m of def.models!) {
        const els = def.sim({ ...def.defaults, model: m.id });
        expect(els.length, `${def.type} ${m.id}`).toBeGreaterThan(0);
        for (const e of els) expect(KIND_PINS[e.kind], `${def.type} ${m.id}: ${e.kind}`).toBeDefined();
        if (m.spice) expect(spiceElements(m.spice).notes.join(), m.id).not.toMatch(/not supported/);
      }
  });

  it('circuits saved before models existed open as the same parts (first model, same elements)', () => {
    const old: Circuit = { parts: [part('d', 'diode', 2, 5), part('q', 'transistor', 2, 8), part('m', 'mosfet', 8, 8), part('s', 'schottky', 12, 5)], wires: [] };
    for (const p of old.parts) delete p.p.model;
    const c = decode(encode(old));
    expect(c.parts.map((p) => p.p.model)).toEqual(['1N4148', 'BC546', 'BS170', undefined]);
    expect(PART.diode.sim(c.parts[0].p)).toEqual([{ kind: 'diode', pins: ['a', 'k'], params: { vf: 0.7 } }]);
    expect(PART.transistor.label(c.parts[1].p)).toBe('BC546');
    expect(PART.schottky.sim({})[0].kind).toBe('schottky_diode');
  });

  it('a link keeps the chosen model; an unknown model falls back to the default', () => {
    const c: Circuit = { parts: [part('d', 'diode', 2, 5, { model: '1N4007' }), part('e', 'diode', 2, 8, { model: 'BAD' })], wires: [] };
    const back = decode(encode(c));
    expect(back.parts.map((p) => p.p.model)).toEqual(['1N4007', '1N4148']);
    expect(modelOf(PART.diode, back.parts[0].p)?.pkg).toBe('DO-41');
  });

  it('the generic model takes its settings; a real part ignores them', () => {
    expect(PART.diode.sim({ ...PART.diode.defaults, model: 'generic', vf: 0.45 })[0].params.vf).toBe(0.45);
    expect(PART.transistor.sim({ ...PART.transistor.defaults, model: 'generic', betaF: 50 })[0].params.betaF).toBe(50);
    expect(PART.transistor.sim({ ...PART.transistor.defaults, model: 'BC546', betaF: 50 })[0].params.betaF).toBe(300);
  });

  it('the op-amp amplifier gives its gain of 5.7 with each macromodel', () => {
    for (const model of ['generic', 'LM321', 'TL071', 'NE5534']) {
      const c = structuredClone(fixtures.amplifier);
      c.parts.find((p) => p.id === 'u')!.p.model = model;
      const r = simulate(c, 0.012);
      expect(r.pinV['u.6'] / r.pinV['u.3'], model).toBeCloseTo(5.7, 1);
    }
  });

  it('LM317 with 240 Ω and 720 Ω gives 5 V', () => {
    const r = run([
      { kind: 'voltage_source', pins: ['in', '0'], params: { voltage: 9 } },
      ...PART.lm317.sim({}).map((e) => ({ ...e, pins: e.pins.map((p) => p) })),
      { kind: 'resistor', pins: ['out', 'adj'], params: { resistance: 240 } },
      { kind: 'resistor', pins: ['adj', '0'], params: { resistance: 720 } },
    ]);
    expect(r.v('out')).toBeCloseTo(5, 1);
  });

  it('a dual TL072 runs both channels as followers', () => {
    // The part's elements with its pin numbers as nodes: 8 = +12 V, 4 = 0 V.
    const r = run([
      ...PART.lm358.sim({ model: 'TL072' }),
      { kind: 'voltage_source', pins: ['8', '0'], params: { voltage: 12 } },
      { kind: 'voltage_source', pins: ['4', '0'], params: { voltage: 0 } },
      { kind: 'voltage_source', pins: ['3', '0'], params: { voltage: 4 } },
      { kind: 'voltage_source', pins: ['5', '0'], params: { voltage: 7 } },
      { kind: 'resistor', pins: ['1', '2'], params: { resistance: 1 } },
      { kind: 'resistor', pins: ['7', '6'], params: { resistance: 1 } },
      { kind: 'resistor', pins: ['1', '0'], params: { resistance: 1e4 } },
      { kind: 'resistor', pins: ['7', '0'], params: { resistance: 1e4 } },
    ]);
    expect(r.v('1')).toBeCloseTo(4, 2);
    expect(r.v('7')).toBeCloseTo(7, 2);
  });

  it('parts lists and SPICE export name the model', () => {
    expect(specOf({ type: 'diode', p: { model: '1N4007' } })).toMatchObject({ kind: 'Rectifier diode', value: '1N4007', pkg: 'DO-41' });
    expect(specOf({ type: 'transistor', p: {} }).item).toBe('BC546B NPN transistor');
    expect(specOf({ type: 'diode', p: { model: 'generic', vf: 0.5, pkg: 'DO-41' } })).toMatchObject({ value: 'any (diode 0.5 V)', pkg: 'DO-41' });
    const c = structuredClone(fixtures.amplifier);
    c.parts.find((p) => p.id === 'u')!.p.model = 'TL071';
    const net = spice(c);
    // The op-amp goes out as the OPCORE subcircuit with its values (13 V/µs), and the subcircuit comes along.
    expect(net).toMatch(/^Xu (N\d+|0) (N\d+|0) (N\d+|0) (N\d+|0) (N\d+|0) OPCORE aol=200k gbw=3meg sr=13meg /m);
    expect(net).toMatch(/^\.subckt OPCORE /m);
    c.parts.find((p) => p.id === 'u')!.p.model = 'LM321';
    expect(spice(c)).toMatch(/^Xu_A .* OPCORE aol=100k gbw=1meg sr=400k /m);
    expect(spice(c)).not.toMatch(/_B /);
  });
});
