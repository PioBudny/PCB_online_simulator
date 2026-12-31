import { describe, it, expect } from 'vitest';
import diode from '../../../samples/parts/1n5819.part.json?raw';
import npn from '../../../samples/parts/2n2222.part.json?raw';
import bridge from '../../../samples/parts/bridge-sensor.part.json?raw';
import { PartFileError, SvgError, sanitizeSvg, validatePart } from './format';
import { parseSpice, spiceNumber, translate, SpiceError } from './spice';
import { addParts, buildPart, partsFromSpice, readParts, removePart, typeOf, useLib, withLib, libraryFiles } from '.';
import { PART, PARTS } from '../parts';
import { parse, serialize } from '../files';
import { decode, encode } from '../share';
import { symbolOf } from '../schematic/symbols';
import { emptySch, type Circuit, type Doc } from '../circuit';
import { bodies, collides } from '../place';
import { joined, part, simulate, spice, wire, withBattery } from '../testboard';

const SAMPLES: Record<string, string> = { '1n5819.part.json': diode, '2n2222.part.json': npn, 'bridge-sensor.part.json': bridge };
const sample = (name: string) => SAMPLES[name];
const load = (name: string) => validatePart(JSON.parse(sample(name)));
/** Registers a sample part and returns its type. */
const use = (name: string) => addParts([load(name)], false)[0].type;
const IDLE = { i: [], v: {}, failed: false };

describe('SVG sanitizer', () => {
  it('keeps simple shapes and their presentation attributes', () => {
    const svg = '<g transform="translate(1 2) rotate(90)"><rect x="0" y="-1" width="2" height="1" rx="0.1" fill="#123456" stroke="black" stroke-width="0.05"/><path d="M0 0 L1 1Z"/><text x="1" y="0" font-size="0.5">A&amp;B</text></g>';
    expect(sanitizeSvg(svg)).toBe(svg);
  });

  it('drops scripts, event handlers, links, styles, foreignObject and external references', () => {
    const out = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect x="1" onclick="alert(1)" onload='x()' style="fill:url(http://evil)" width="2" height="2" fill="url(#g)"/>
      <foreignObject><div>hi</div></foreignObject><image href="http://evil/x.png"/><use href="#a"/><a href="javascript:alert(1)"><circle r="1"/></a>
      <circle cx="1" cy="1" r="0.5" fill="javascript:alert(1)"/><!-- <script>bad()</script> --><animate attributeName="x"/></svg>`);
    expect(out).not.toMatch(/script|onclick|onload|style|url|foreignObject|image|href|use|animate|div|alert/i);
    expect(out).toContain('<rect x="1" width="2" height="2"/>');
    expect(out).toContain('<circle cx="1" cy="1" r="0.5"/>');
  });

  it('escapes text and refuses broken markup', () => {
    expect(sanitizeSvg('<text>&lt;script&gt;</text>')).toBe('<text>&lt;script&gt;</text>');
    expect(() => sanitizeSvg('<g><rect/>')).toThrow(SvgError);
    expect(() => sanitizeSvg('<g></rect>')).toThrow(SvgError);
    expect(() => sanitizeSvg('<rect x="1" <script>')).toThrow(SvgError);
  });
});

describe('SPICE reader', () => {
  it('reads numbers with engineering suffixes and units', () => {
    expect(spiceNumber('4.7k')).toBeCloseTo(4700);
    expect(spiceNumber('2.2meg')).toBeCloseTo(2.2e6);
    expect(spiceNumber('100n')).toBeCloseTo(1e-7);
    expect(spiceNumber('10uF')).toBeCloseTo(1e-5);
    expect(spiceNumber('1e-14')).toBe(1e-14);
    expect(spiceNumber('.2847')).toBeCloseTo(0.2847);
    expect(spiceNumber('5mil')).toBeNull();
    expect(spiceNumber('abc')).toBeNull();
  });

  it('a diode model: IS and N as they are, RS in series, BV makes a Zener with the same forward curve', () => {
    const plain = translate('.model D1 D(IS=1e-9 N=1.8 CJO=4p)', ['a', 'k']);
    expect(plain.elements).toEqual([{ kind: 'diode', pins: ['a', 'k'], params: { Is: 1e-9, n: 1.8 } }]);
    expect(plain.notes.join()).toMatch(/CJO ignored/);
    const rs = translate('.model D2 D(IS=1e-9 RS=0.5)', ['a', 'k']);
    expect(rs.elements).toEqual([
      { kind: 'resistor', pins: ['k', '~k'], params: { resistance: 0.5 } },
      { kind: 'diode', pins: ['a', '~k'], params: { Is: 1e-9, n: 1 } },
    ]);
    const z = translate('.model DZ D(IS=1e-12 N=1 BV=5.1 IBV=2m)', ['a', 'k']).elements[0];
    expect(z.kind).toBe('zener_diode');
    expect(z.params.vz).toBe(5.1);
    expect(z.params.iz_knee).toBe(0.002);
    // The engine's Zener takes vf at iRated: IS·(e^(vf / n·Vt) − 1) = iRated.
    expect(1e-12 * (Math.exp(+z.params.vf / 0.025693) - 1)).toBeCloseTo(+z.params.iRated, 4);
  });

  it('transistor models: Ebers-Moll parameters, series resistances, MOSFET k from KP, W and L, PMOS threshold as a magnitude', () => {
    const q = translate('.model QX PNP(IS=1f BF=200 VAF=50 RB=10 TF=1n)', ['c', 'b', 'e']);
    expect(q.elements).toEqual([
      { kind: 'resistor', pins: ['b', '~b'], params: { resistance: 10 } },
      { kind: 'bjt_pnp', pins: ['c', '~b', 'e'], params: { Is: 1e-15, betaF: 200, betaR: 1, nF: 1, nR: 1, earlyVoltage: 50 } },
    ]);
    expect(q.notes.join()).toMatch(/TF ignored/);
    const m = translate('.model MP PMOS(VTO=-1.5 KP=50u LAMBDA=0.01)', ['d', 'g', 's'], undefined, { w: 200e-6, l: 100e-6 });
    expect(m.elements[0]).toMatchObject({ kind: 'pmos', pins: ['d', 'g', 's'], params: { vto: 1.5, lambda: 0.01 } });
    expect(m.elements[0].params.k).toBeCloseTo(5e-5, 12);
    const j = translate('.model J1 NJF(VTO=-2 BETA=1m)', ['d', 'g', 's']);
    expect(j.elements[0].params).toEqual({ vto: -2, idss: 0.004, lambda: 0 });
  });

  it('a subcircuit: its nodes on the part pins, inner nodes, nested subcircuits, continuation lines and comments', () => {
    const text = `* filter
.subckt RCF in out gnd
R1 in mid 1k ; first
C1 mid gnd 100n
X1 mid out gnd BUF
.ends
.subckt BUF a y g
R1 a y
+ 10
D1 y g DX
.model DX D(IS=1e-14)
.ends RCF`;
    const t = translate(text, ['i', 'o', 'g'], 'rcf');
    expect(t.type).toBe('subckt');
    expect(t.elements).toEqual([
      { kind: 'resistor', pins: ['i', '~mid'], params: { resistance: 1000 } },
      { kind: 'capacitor', pins: ['~mid', 'g'], params: { capacitance: 1e-7 } },
      { kind: 'resistor', pins: ['~mid', 'o'], params: { resistance: 10 } },
      { kind: 'diode', pins: ['o', 'g'], params: { Is: 1e-14, n: 1 } },
    ]);
  });

  it('says clearly what is not supported', () => {
    const sub = (body: string) => () => translate(`.subckt S a b\n${body}\n.ends`, ['a', 'b']);
    expect(sub('R1 a 0 1k')).toThrow(/ground/);
    expect(sub('E1 a b LAPLACE {v(a)} = {1/s}')).toThrow(/LAPLACE/);
    expect(sub('V1 a b PWL(0 0 1 1)')).toThrow(/PWL sources are not supported/);
    expect(sub('I1 a b SIN(0 1 1k)')).toThrow(/only DC/);
    expect(sub('D1 a b NOPE')).toThrow(/model nope is not in the file/);
    expect(sub('R1 a b {2*r}')).toThrow(/unknown parameter r/);
    expect(sub('T1 a b a b Z0=50')).toThrow(/T cards are not supported/);
    expect(sub('G1 a b POLY(2) a b a b 0 1 1')).toThrow(/POLY\(2\)/);
    expect(() => translate('.include missing.lib\n.model D1 D', ['a', 'k'])).toThrow(/missing.lib: that file is not here/);
    expect(() => translate('.model Q1 NPN', ['a', 'k'])).toThrow(/needs 3 pins/);
    expect(parseSpice('.model S1 XYZ(RON=1)').notes.join()).toMatch(/XYZ is not supported/);
  });

  it('a SPICE library becomes one part per subcircuit and per model no subcircuit uses', () => {
    const { files, notes } = partsFromSpice(`.model 1N4001 D(IS=14n RS=33m N=1.98 BV=50)
.MODEL BC547B NPN(IS=7.049E-14 BF=374.6 VAF=62.79)
.SUBCKT DIV top out bot
R1 top out 10k
R2 out bot 10k
D1 out bot DINT
.MODEL DINT D(IS=1e-15)
.ENDS
`);
    expect(files.map((f) => [f.name, f.body.preset, f.pins.map((p) => p.id).join(' ')])).toEqual([
      ['DIV', 'sip', 'top out bot'],
      ['1N4001', 'axial', 'a k'],
      ['BC547B', 'to92', 'c b e'],
    ]);
    expect(notes).toEqual([]);
    // Each part file carries only the SPICE cards it needs.
    expect((files[0].model as { spice: string }).spice).toMatch(/DINT/);
    expect((files[1].model as { spice: string }).spice).not.toMatch(/BC547/);
  });
});

describe('part files', () => {
  it('the samples are valid, and normalizing is stable (same type everywhere)', () => {
    for (const name of ['1n5819.part.json', '2n2222.part.json', 'bridge-sensor.part.json']) {
      const f = load(name);
      expect(validatePart(JSON.parse(JSON.stringify(f)))).toEqual(f);
      expect(typeOf(validatePart(JSON.parse(sample(name))))).toBe(typeOf(f));
      expect(typeOf(f)).toMatch(/^imp-[a-z0-9-]+-[a-z0-9]{6}$/);
    }
    // A different file gets a different type.
    const other = JSON.parse(sample('1n5819.part.json'));
    other.body.color = '#333333';
    expect(typeOf(validatePart(other))).not.toBe(typeOf(load('1n5819.part.json')));
  });

  it('lists what is wrong', () => {
    const base = JSON.parse(sample('bridge-sensor.part.json'));
    const err = (change: (f: Record<string, any>) => void) => {
      const f = structuredClone(base);
      change(f);
      try {
        validatePart(f);
      } catch (e) {
        expect(e).toBeInstanceOf(PartFileError);
        return (e as Error).message;
      }
      return '';
    };
    expect(err((f) => delete f.name)).toMatch(/needs a name/);
    expect(err((f) => (f.body.preset = 'DIP-8'))).toMatch(/DIP/);
    expect(err((f) => (f.body.preset = 'blob'))).toMatch(/body.preset/);
    expect(err((f) => (f.pins[1].id = 'vcc'))).toMatch(/Two pins/);
    expect(err((f) => (f.pins[1].x = 7))).toMatch(/leave x and y out/);
    expect(err((f) => (f.model.elements[0].kind = 'eval'))).toMatch(/not an element/);
    expect(err((f) => (f.model.elements[0].pins = ['vcc']))).toMatch(/has 2 pins/);
    expect(err((f) => (f.model.elements[0].params = { resistance: -5 }))).toMatch(/positive resistance/);
    expect(err((f) => (f.model.elements[0].params.ohms = 5))).toMatch(/no "ohms"/);
    expect(err((f) => (f.model.elements[0].params.resistance = '1k<script>'))).toMatch(/must be a number/);
    expect(err((f) => (f.body.color = 'red; background:url(x)'))).toMatch(/body.color/);
    expect(err((f) => (f.symbol = { preset: 'npn' }))).toMatch(/npn symbol has 3 pins/);
    expect(err((f) => (f.format = 'something-else'))).toMatch(/not a part file/);
    expect(err(() => {})).toBe('');
  });

  it('strips markup from names and sanitizes drawings', () => {
    const f = validatePart({
      name: '<img src=x onerror=alert(1)>Sensor', pins: [{ id: 'a', name: '<b>A</b>' }, { id: 'b', name: 'B', x: 2, y: 0 }],
      body: { preset: 'box', svg: '<rect x="-0.5" y="-0.5" width="3" height="1" onclick="x()"/><script>x()</script>', box: [-0.5, -0.5, 2.5, 0.5] },
      symbol: { svg: '<rect x="1" y="-1" width="2" height="2"/>', at: { a: [0, 0, -1, 0], b: [4, 0, 1, 0] }, body: [1, -1, 3, 1] },
      model: { elements: [{ kind: 'resistor', pins: ['a', 'b'], params: { resistance: 100 } }] },
    });
    expect(f.name).toBe('img src=x onerror=alert(1)Sensor');
    expect(f.pins[0].name).toBe('bA/b');
    expect(f.body.svg).toBe('<rect x="-0.5" y="-0.5" width="3" height="1"/>');
    const def = buildPart(f);
    expect(def.art['2d']({}, IDLE)).toBe(f.body.svg);
    expect(def.box).toEqual([-0.5, -0.5, 2.5, 0.5]);
    expect(def.schematic!().pins).toEqual({ a: [0, 0, -1, 0], b: [4, 0, 1, 0] });
  });

  it('every body preset gives legs where the preset has them, a 2D drawing, a 3D model inside its box and a symbol', () => {
    const presets: [string, number][] = [['axial', 2], ['radial', 2], ['to92', 3], ['to220', 3], ['DIP-14', 14], ['sip8', 8], ['box', 4]];
    for (const [preset, n] of presets) {
      const f = validatePart({
        name: `Test ${preset}`, pins: Array.from({ length: n }, (_, k) => ({ id: `p${k + 1}`, name: `pin ${k + 1}`, ...(preset === 'box' ? { x: k % 2 ? 2 : 0, y: k < 2 ? 0 : 2 } : {}) })),
        body: { preset, text: 'X1' }, model: { elements: [{ kind: 'resistor', pins: ['p1', 'p2'], params: { resistance: 1000 } }] },
      });
      const def = buildPart(f);
      expect(def.art['2d']({}, IDLE), preset).toContain('<');
      const solids = def.art['3d']({}, IDLE);
      expect(solids.length, preset).toBeGreaterThan(n - 1);
      if (preset === 'DIP-14') expect(def.pins.map((p) => [p.x, p.y]).slice(6, 8)).toEqual([[6, 0], [6, -3]]);
      if (preset === 'axial') expect(def.pins[1]).toMatchObject({ x: 4, y: 0 });
      const sym = def.schematic!();
      expect(Object.keys(sym.pins).sort(), preset).toEqual(f.pins.map((p) => p.id).sort());
      const box = typeof def.box === 'function' ? def.box({}) : def.box;
      expect(box[0] < box[2] && box[1] < box[3], preset).toBe(true);
    }
  });
});

describe('imported parts in the app', () => {
  it('a Schottky diode from a SPICE .model conducts with its low forward drop; the SPICE export has its model', () => {
    const type = use('1n5819.part.json');
    expect(PART[type].group).toBe('Imported');
    expect(PARTS.some((p) => p.type === type)).toBe(true);
    const c = (diode: string) => withBattery({
      parts: [part('r', 'resistor', 3, 4, { resistance: 1000 }), part('d', diode, 7, 5)],
      wires: [wire('w1', 2, 0, 3, 3), wire('w2', 11, 3, 11, 1)],
    });
    const r = simulate(c(type));
    const vf = r.pinV['d.a'] - r.pinV['d.k'];
    expect(r.partI.r[0]).toBeGreaterThan(0.008);
    expect(vf).toBeGreaterThan(0.15);
    expect(vf).toBeLessThan(0.3);
    // A silicon diode drops much more.
    const si = simulate(c('diode'));
    expect(si.pinV['d.a'] - si.pinV['d.k']).toBeGreaterThan(vf + 0.3);
    // Reversed it blocks.
    const back = simulate(withBattery({ parts: [part('r', 'resistor', 3, 4, { resistance: 1000 }), part('d', type, 11, 5, {}, 2)], wires: [wire('w1', 2, 0, 3, 3), wire('w2', 11, 3, 11, 1)] }));
    expect(Math.abs(back.partI.r[0])).toBeLessThan(1e-4);
    const net = spice(c(type));
    // BV = 40 V: a Zener model with the same forward curve.
    expect(net).toMatch(/\.model DZ40_imp_1n5819_\w+ D\(IS=3\.\d+e-5 N=1\.373 BV=40 IBV=1m\)/);
    expect(net).toMatch(/^Rd_1 /m); // RS in series
  });

  it('a 2N2222 from a SPICE .model switches on with base current; pin currents add up to zero', () => {
    const type = use('2n2222.part.json');
    // E B C in columns 8, 9, 10. Collector: 1 kΩ from +; base: 10 kΩ from +; emitter to −.
    const r = simulate(withBattery({
      parts: [part('q', type, 8, 6), part('rc', 'resistor', 10, 4, { resistance: 1000 }), part('rb', 'resistor', 9, 5, { resistance: 10000 })],
      wires: [wire('w1', 14, 3, 14, 0), wire('w2', 13, 3, 13, 0), wire('w3', 8, 3, 8, 1)],
    }));
    expect(r.pinV['q.c']).toBeLessThan(0.5);
    expect(r.pinI['q.c']).toBeGreaterThan(0.008);
    expect(r.pinI['q.b']).toBeGreaterThan(0.0005);
    expect(r.pinI['q.b'] + r.pinI['q.c'] + r.pinI['q.e']).toBeCloseTo(0, 6);
    expect(symbolOf(type).pins).toEqual({ b: [0, 0, -1, 0], c: [2, -2, 0, -1], e: [2, 2, 0, 1] });
  });

  it('the bridge sensor (resistors and a node inside the part) gives its output voltage', () => {
    const type = use('bridge-sensor.part.json');
    const r = simulate(withBattery({
      parts: [part('s', type, 20, 5)],
      wires: [wire('w1', 20, 3, 20, 0), wire('w2', 23, 3, 23, 1)],
    }));
    const top = 9 * (1 / (1 / 2100 + 1 / 2000)) / (1 / (1 / 2100 + 1 / 2000) + 10);
    const out = r.pinV['s.outp'] - r.pinV['s.outn'];
    expect(out).toBeCloseTo(top * (1100 / 2100 - 1000 / 2000), 1);
    expect(out).toBeGreaterThan(0.2);
    expect(Object.keys(r.pinI).filter((k) => k.startsWith('s.')).sort()).toEqual(['s.gnd', 's.outn', 's.outp', 's.vcc']);
    // Its body collides like any part.
    const placed = part('s', type, 20, 5);
    expect(bodies(placed).length).toBeGreaterThan(0);
    expect(collides({ parts: [placed], wires: [] }, part('t', type, 21, 5))).toBe(true);
  });

  it('a circuit with an imported part carries the part file in saved files and links, and opens where the part is unknown', () => {
    const file = load('bridge-sensor.part.json');
    const type = addParts([file], false)[0].type;
    const c: Circuit = { parts: [part('s', type, 20, 5)], wires: [] };
    expect(withLib(c).lib).toEqual([file]);
    expect(withLib({ parts: [part('r', 'resistor', 3, 4)], wires: [] }).lib).toBeUndefined();
    const doc: Doc = { pcb: joined(c), sch: emptySch() }, text = serialize(doc, 'x'), link = encode(doc);
    // Elsewhere: the type is not known yet.
    const forget = () => (delete PART[type], PARTS.splice(PARTS.findIndex((p) => p.type === type), 1));
    forget();
    expect(parse(text).pcb.parts.map((p) => p.type)).toEqual([type]);
    forget();
    expect(decode(link).pcb.parts.map((p) => p.type)).toEqual([type]);
    expect(PART[type].imported).toBeTruthy();
    // A tampered embedded file does not pass: its parts are dropped like unknown ones.
    forget();
    const bad = JSON.parse(text);
    bad.doc.lib[0].model.elements[0].kind = 'eval';
    expect(parse(JSON.stringify(bad)).pcb.parts).toEqual([]);
    useLib([file]);
  });

  it('the library keeps imported parts in the browser; removing a type takes it out of the panel but parts on the board keep working', () => {
    const store = new Map<string, string>();
    (globalThis as unknown as { localStorage: Partial<Storage> }).localStorage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
    };
    const { files } = readParts('1n5819.part.json', sample('1n5819.part.json'));
    const [def] = addParts(files);
    expect(libraryFiles().map(typeOf)).toContain(def.type);
    expect(JSON.parse(store.get('pcb-parts')!)).toEqual(libraryFiles());
    removePart(def.type);
    expect(libraryFiles().map(typeOf)).not.toContain(def.type);
    expect(PARTS.some((p) => p.type === def.type)).toBe(false);
    expect(PART[def.type]).toBe(def);
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it('reads part files, lists of them and SPICE libraries', () => {
    expect(readParts('x.part.json', `[${sample('1n5819.part.json')}, ${sample('2n2222.part.json')}]`).files).toHaveLength(2);
    const { files, notes } = readParts('2n2222.part.json', sample('2n2222.part.json'));
    expect(files[0].name).toBe('2N2222 transistor (NPN)');
    expect(notes.join('\n')).toMatch(/CJC, MJC/);
    expect(readParts('diodes.lib', '.model 1N914 D(IS=2.52n N=1.752)').files[0].name).toBe('1N914');
    expect(() => readParts('x.part.json', '{"name": 3}')).toThrow(PartFileError);
    expect(() => readParts('x.lib', 'R1 a b 1k')).toThrow(SpiceError);
  });
});

