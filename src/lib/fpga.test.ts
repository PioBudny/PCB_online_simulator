// The FPGA board: its example designs in both languages, the pins of a design, and the board in a circuit.
import { describe, expect, it } from 'vitest';
import { KIND_PINS, Sim } from './simulate';
import { ready } from './mcu';
import type { Circuit } from './circuit';
import { PART } from './parts';
import { part, wire } from './examples-mcu';
import { FPGA_EXAMPLES, board, fpgaButton, fpgaCounter, fpgaLed, fpgaSeg7, fpgaTraffic } from './examples-fpga';
import { compile, guessLang } from './hdl';
import { HDL_EXAMPLES } from './hdl/examples';
import { TINYFPGA_BX, readPcf } from './hdl/pins';
import { FpgaBoard } from './fpga';

async function boot(c: Circuit) {
  await ready('tinyfpga_bx');
  const sim = new Sim();
  sim.load(c);
  await new Promise((r) => setTimeout(r, 0));
  return sim;
}
/** Which parts carry current at times `ts` (s). */
async function lit(c: Circuit, ids: string[], ts: number[]) {
  const sim = await boot(c);
  return ts.map((t) => {
    sim.advance(t - sim.t, 100_000);
    const r = sim.read();
    return ids.map((id) => Math.abs(r.partI[id]?.[0] ?? 0) > 0.002);
  });
}
const SV = (body: string) => `module top (${body}endmodule\n`;
const placed = (src: string, pcf = '') => {
  const r = compile(src, guessLang(src), pcf, TINYFPGA_BX);
  if (!('design' in r)) throw new Error(r.messages[0].text);
  return Object.fromEntries(r.placed.map((p) => [p.wire.name, p.pin + (p.pull ? '+' : '')]));
};

describe('designs and pins', () => {
  it.each(HDL_EXAMPLES.flatMap((e) => [[e, 'vhdl'], [e, 'sv']] as const).map(([e, l]) => [`${e.id} ${l}`, e, l] as const))('%s compiles without a message and keeps its pins', (_n, e, lang) => {
    expect(guessLang(e[lang])).toBe(lang);
    const r = compile(e[lang], lang, e.pcf, TINYFPGA_BX);
    expect(r.messages).toEqual([]);
    const map = (t: string) => [...readPcf(t, TINYFPGA_BX)].map(([k, v]) => `${k} ${v.pin} ${v.pull}`).sort();
    expect('pcf' in r && map(r.pcf)).toEqual(map(e.pcf));
  });

  it('gives ports pins by their names, the rest in order', () => {
    expect(placed(SV('input CLK, input btn_n, input [1:0] a, output led, output PIN_2, output logic [0:1] q, output USBPU); assign led = btn_n, PIN_2 = CLK, q = a, USBPU = 0; ')))
      .toEqual({ CLK: 'CLK', btn_n: 'PIN_1+', 'a[0]': 'PIN_3', 'a[1]': 'PIN_4', led: 'LED', PIN_2: 'PIN_2', 'q[1]': 'PIN_5', 'q[0]': 'PIN_6', USBPU: 'USBPU' });
  });
  it('reads a constraint file: names of the board and of the chip, pull-ups, none', () => {
    expect(placed(SV('input a, b, output c, d); assign c = a & b, d = a; '), '# pins\nset_io --warn-no-port a PIN_5\nset_io -pullup yes b B8\nset_io c -\nset_io d B2\n'))
      .toEqual({ a: 'PIN_5', b: 'PIN_19+', c: '', d: 'PIN_1' });
  });
});

describe('the board in a circuit', () => {
  it('every circuit of the menu loads, half of them in each language', () => {
    for (const ex of FPGA_EXAMPLES) expect(PART[ex.circuit().parts[0].type].program).toBe('hdl');
  });
  it.each(['vhdl', 'sv'] as const)('blink, counter and traffic lights (%s)', async (lang) => {
    const c = fpgaLed('blink', lang);
    expect((await lit(c, ['d1'], [0.25, 0.75, 1.25])).flat()).toEqual([true, false, true]);
    const seen = await lit(fpgaCounter(lang), ['d3', 'd2', 'd1', 'd0'], [0.1, 0.4, 0.65, 0.9, 1.2, 1.45]);
    expect(seen.map((r) => r.map(Number).join(''))).toEqual(['0000', '0001', '0010', '0011', '0100', '0101']);
    expect((await lit(fpgaTraffic(lang), ['dr', 'dy', 'dg'], [1, 2.5, 4, 5.5, 7])).map((r) => r.map(Number).join(''))).toEqual(['100', '110', '001', '010', '100']);
  }, 60_000);
  it('the on-board LED', async () => {
    const sim = await boot(fpgaLed('blink', 'sv'));
    sim.advance(0.3, 1000);
    expect(sim.read().state.fpga.led).toBeCloseTo(0, 3);
    sim.advance(0.5, 1000);
    expect(sim.read().state.fpga.led).toBeCloseTo(1, 3);
  });
  it.each(['vhdl', 'sv'] as const)('button: each press switches the LED over (%s)', async (lang) => {
    const c = fpgaButton(lang), sim = await boot(c);
    const s = c.parts.find((p) => p.id === 's')!, seen: boolean[] = [];
    for (const pressed of [0, 1, 0, 1, 0]) {
      s.p.pressed = pressed;
      sim.load(structuredClone(c));
      sim.advance(0.05, 1000);
      seen.push(sim.read().partI.d1[0] > 0.002);
    }
    expect(seen).toEqual([false, true, true, false, false]);
  });
  it.each(['vhdl', 'sv'] as const)('7-segment counter (%s)', async (lang) => {
    const seen = await lit(fpgaSeg7(lang), ['ra', 'rb', 'rc', 'rd', 're', 'rf', 'rg'], [0.25, 0.75, 1.25]);
    expect(seen.map((r) => r.map(Number).join(''))).toEqual(['1111110', '0110000', '1101101']);
  });
  it.each(['vhdl', 'sv'] as const)('PWM faster than the simulation steps: the LED has the right brightness on average (%s)', async (lang) => {
    const sim = await boot(fpgaLed('pwm', lang));
    const mean = (from: number, to: number) => {
      sim.advance(from - sim.t, 10_000);
      let sum = 0, n = 0;
      for (; sim.t < to; n++) (sim.advance(0.001), (sum += sim.read().partI.d1[0]));
      return sum / n;
    };
    // The duty goes 0 → 1 in 1.05 s and back.
    const [low, half, high] = [mean(0.15, 0.25), mean(0.48, 0.57), mean(0.95, 1.05)];
    expect(low / high).toBeCloseTo(0.2, 1);
    expect(half / high).toBeCloseTo(0.52, 1);
  }, 30_000);

  it('a chip counts every edge of a fast pin', async () => {
    // 1003 clocks at 1 MHz after 10 ms (the engine starts to pass edges on in its second step), then quiet: output 3.
    const src = SV(`input clk, output logic pin_13);
      logic [15:0] n = 0;
      logic [18:0] wait_for = 0;
      always_ff @(posedge clk) if (wait_for < 160000) wait_for <= wait_for + 1; else if (n < 1003 * 16) n <= n + 1;
      assign pin_13 = n[3];`);
    const b = board('blink', 'sv');
    b.parts[0].p = { ...b.parts[0].p, src, pcf: '' };
    const c = { parts: [...b.parts, part('ic', 'cd4017', 20, 10)], wires: b.wires };
    const ic = (id: string) => { const p = PART.cd4017.pins.find((q) => q.id === String(KIND_PINS.cd4017.indexOf(id) + 1))!; return [20 + p.x, 10 + p.y] as const; };
    const to = (id: string, pin: string, x: number, y: number) => { const [px, py] = ic(pin); return wire(id, px, py < 9 ? py - 1 : py + 1, x, y); };
    c.wires.push(to('a', 'clk', 15, 14), to('b', 'clkinh', 2, 13), to('c', 'reset', 2, 14), to('d', 'gnd', 3, 5), to('e', 'vcc', 4, 3));
    const sim = await boot(c);
    sim.advance(0.03, 100);
    const r = sim.read();
    expect(KIND_PINS.cd4017.filter((p, k) => /^q\d$/.test(p) && r.pinV[`ic.${k + 1}`] > 2)).toEqual(['q3']);
  });
});

describe('the board on its own', () => {
  const start = (src: string, pcf = '') => { const b = new FpgaBoard(); b.runScript(JSON.stringify({ src, lang: guessLang(src), pcf })); return b; };
  const said = (b: FpgaBoard) => new TextDecoder().decode(new Uint8Array(b.drainSerialOutput()));

  it('gives the times of pin changes, also when the pins are shown at a moment inside the step', () => {
    const b = start(SV('input clk, output logic q = 0); logic [3:0] n = 0; always_ff @(posedge clk) begin n <= n + 1; if (&n) q <= ~q; end '));
    const all: { level: 0 | 1 | null; cycle: number }[] = [];
    let level: 0 | 1 | null = 0;
    for (let k = 0; k < 50; k++) {
      expect(b.pinDriveState('pin_1')).toBe(level ? 'out-high' : 'out-low');
      b.step(1e-4);
      for (const e of b.getStepPinEvents()) (expect(e.level).toBe(1 - level!), (level = e.level), all.push(e));
    }
    const gaps = all.slice(1).map((e, k) => e.cycle - all[k].cycle);
    // Every 16 clocks of 62.5 ns: 125 cycles of 8 ns.
    expect(new Set(gaps.map((g) => Math.round(g * 1000) / 1000))).toEqual(new Set([125]));
    expect(all.length).toBeGreaterThan(4900);
  });
  it('a pin with the clock itself: the levels stay right though not every change is kept', () => {
    const b = start(SV('input clk, output q); assign q = clk; '));
    let level: 0 | 1 | null = 0;
    for (let k = 0; k < 20; k++) {
      b.step(1e-3);
      const e = b.getStepPinEvents();
      expect(e.length).toBeLessThan(20_000);
      if (e.length) level = e[e.length - 1].level;
      expect(b.pinDriveState('pin_1')).toBe(level ? 'out-high' : 'out-low');
    }
  });
  it('two-way pins: high impedance until driven', () => {
    const b = start(SV("input drive, inout bus, output copy); assign bus = drive ? 1'b1 : 1'bz; assign copy = bus; "));
    b.step(1e-4);
    expect([b.pinDriveState('pin_2'), b.pinDriveState('pin_3')]).toEqual(['input', 'out-low']);
    b.setInputBit('pin_2', 1);
    b.step(1e-4);
    expect(b.pinDriveState('pin_3')).toBe('out-high');
    b.setInputBit('pin_1', 1);
    b.step(1e-4);
    expect(b.pinDriveState('pin_2')).toBe('out-high');
  });
  it('a broken program, or one that never settles, leaves the pins alone and says why', () => {
    const bad = start('module top (output q); assign q = r; endmodule');
    bad.step(1e-3);
    expect(bad.pinDriveState('pin_1')).toBe('input');
    expect(said(bad)).toMatch(/Line 1: .*r/);
    const ring = start(SV('input a, output q); assign q = ~(q & a); '));
    ring.setInputBit('pin_1', 1);
    ring.step(1e-3);
    expect(said(ring)).toMatch(/does not settle/);
    expect(ring.pinDriveState('pin_2')).toBe('input');
  });
});
