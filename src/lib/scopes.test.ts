import { describe, it, expect } from 'vitest';
import { Sim } from './simulate';
import { Recorder, SCALES, bitAt, bitOf, bitRuns, MAX_TRACES, autoScale, cleanScopes, presetOf, scaleUpTo, defaultSpan, keysOf, newPane, niceStep, partTarget, labelOf } from './scopes';
import { decode, encode } from './share';
import { fixtures } from './examples';
import { nandLatch } from './examples-digital';

const columns = (r: Recorder) => {
  const out: [number, number, number][] = [];
  r.each((t, a, b) => out.push([t, a, b]));
  return out;
};

describe('scope recorder', () => {
  it('keeps the minimum, maximum and last value of each column', () => {
    const r = new Recorder('x', 1, 10); // columns of 0.1 s
    r.sample(0.01, 1);
    r.sample(0.05, 3);
    r.sample(0.09, 2);
    expect(columns(r)).toEqual([[0.05, 1, 3]]);
    expect(r.now).toBe(2);
    expect(r.end).toBeCloseTo(0.1);
  });

  it('fills skipped columns in a straight line and drops what is older than the span', () => {
    const r = new Recorder('x', 1, 10);
    r.sample(0.05, 0);
    r.sample(0.45, 4); // columns 1..3 lie between
    expect(columns(r).map(([, a]) => a)).toEqual([0, 1, 2, 3, 4]);
    for (let k = 5; k < 25; k++) r.sample(k / 10 + 0.05, k);
    const cols = columns(r);
    expect(cols.length).toBe(10);
    expect(cols[0][1]).toBe(15);
    expect(cols[9][1]).toBe(24);
    expect(r.range()).toEqual([15, 24]);
  });

  it('starts afresh when time goes back (reset) or jumps over the whole span', () => {
    const r = new Recorder('x', 1, 10);
    for (let t = 0; t < 1; t += 0.01) r.sample(t, 5);
    r.sample(0.001, 1);
    expect(columns(r)).toEqual([[0.05, 1, 1]]);
    r.sample(50, 2);
    expect(columns(r).length).toBe(1);
    expect(r.now).toBe(2);
    r.clear();
    expect(columns(r)).toEqual([]);
    expect(r.range().every(Number.isNaN)).toBe(true);
  });
});

describe('scope scale', () => {
  it('fixed scales to choose from: 1 mV … 100 V and 1 µA … 10 A in 1-2-5 steps', () => {
    expect(SCALES.V[0]).toBe(1e-3);
    expect(SCALES.V.at(-1)).toBe(100);
    expect(SCALES.V).toContain(0.5);
    expect(SCALES.V.length).toBe(16);
    expect(SCALES.A[0]).toBe(1e-6);
    expect(SCALES.A.at(-1)).toBe(10);
    expect(SCALES.A).toContain(2e-5);
    // Values that stay above zero get 0 … max, values below zero −max … max; the menu finds the preset again.
    expect(scaleUpTo(10, 0)).toEqual([0, 10]);
    expect(scaleUpTo(10, -3)).toEqual([-10, 10]);
    expect(presetOf([-0.02, 0.02], 'A')).toBe(0.02);
    expect(presetOf([0, 5], 'V')).toBe(5);
    expect(presetOf([1, 5], 'V')).toBeUndefined();
    expect(presetOf(undefined, 'V')).toBeUndefined();
  });

  it('round steps and limits', () => {
    expect(niceStep(0.37)).toBeCloseTo(0.5);
    expect(niceStep(1.8)).toBe(2);
    expect(niceStep(7)).toBe(10);
    expect(autoScale(0, 9, 'V')).toEqual({ lo: 0, hi: 10, step: 2 });
    expect(autoScale(-2.4, 2.4, 'V')).toEqual({ lo: -3, hi: 3, step: 1 });
  });
  it('a value that holds still is shown against zero; nothing at all gets a small range', () => {
    expect(autoScale(5, 5, 'V')).toEqual({ lo: 0, hi: 5, step: 1 });
    expect(autoScale(0, 0, 'A')).toEqual({ lo: -1e-3, hi: 1e-3, step: 5e-4 });
    expect(autoScale(-2e-7, 3e-7, 'V')).toEqual({ lo: -1, hi: 1, step: 0.5 });
    expect(autoScale(NaN, NaN, 'V')).toEqual({ lo: -1, hi: 1, step: 0.5 });
    // A small signal fills the pane.
    expect(autoScale(-0.0021, 0.0019, 'V')).toEqual({ lo: -0.003, hi: 0.002, step: 0.001 });
  });
});

describe('scope recording in the simulation', () => {
  /** Records `keys` while the circuit runs for `time` seconds. */
  function record(c = fixtures.led(), keys: string[], time = 0.05, span = 0.05) {
    const sim = new Sim();
    sim.load(c);
    const recs = keys.map((k) => new Recorder(k, span, 50));
    sim.recorders = recs;
    sim.advance(time, 10_000);
    return recs;
  }

  it('records part voltage and current, wire current, hole and pin voltages', () => {
    const [vd, id, iw, vh, vp, vw, none] = record(fixtures.led(), ['vd:d', 'i:d#0', 'i:w:w1', 'vh:2,0', 'vp:r.a', 'vw:w2', 'vd:nothing']);
    expect(vd.now).toBeGreaterThan(1.6);
    expect(vd.now).toBeLessThan(2.4);
    expect(id.now).toBeCloseTo(0.0213, 3);
    expect(Math.abs(iw.now)).toBeCloseTo(0.0213, 3);
    expect(vh.now).toBeCloseTo(9, 1); // + rail
    expect(vp.now).toBeCloseTo(9, 1); // resistor end at the + rail wire
    expect(vw.now).toBeLessThan(0.5); // LED cathode wire to the − rail
    expect(Number.isNaN(none.now)).toBe(true);
    expect(columns(vd).length).toBe(50);
  });

  it('follows the capacitor charging in the RC example', () => {
    const [vc] = record(fixtures.rc, [keysOf('p:c').v], 2, 2);
    const vals = columns(vc).map(([, , b]) => b);
    expect(vals[0]).toBeLessThan(vals.at(-1)! / 2);
    expect(vals.at(-1)!).toBeGreaterThan(vals[10]);
    for (let k = 1; k < vals.length; k++) expect(vals[k]).toBeGreaterThanOrEqual(vals[k - 1] - 1e-6);
  });

  it('sees the square wave of the signal generator', () => {
    const [v] = record(fixtures.filter, ['vp:gen.out'], 0.03, 0.02);
    const [lo, hi] = v.range();
    expect(lo).toBeLessThan(0.5);
    expect(hi).toBeGreaterThan(4.5);
  });
});

describe('scope panes', () => {
  it('targets, keys and labels', () => {
    const c = fixtures.led();
    expect(partTarget(c, 'r')).toBe('p:r');
    expect(keysOf('p:r')).toEqual({ v: 'vd:r', i: 'i:r#0' });
    expect(keysOf('w:w1')).toEqual({ v: 'vw:w1', i: 'i:w:w1' });
    expect(keysOf('h:2,0')).toEqual({ v: 'vh:2,0' });
    expect(labelOf(c, 'h:3,5')).toBe('C4');
    expect(newPane('n:r.a', 1).i).toBe(false);
    expect(newPane('p:r', 1).i).toBe(true);
  });

  it('a starting time span: four periods of the generator, else by the simulation speed', () => {
    expect(defaultSpan(fixtures.filter, 0.1)).toBe(0.05); // 100 Hz
    expect(defaultSpan(fixtures.led(), 0.1)).toBe(2);
  });

  it('only known targets and values come through a link', () => {
    const c = fixtures.led();
    c.scopes = [{ traces: ['p:r', 'h:3,5'], span: 0.5, v: true, i: true, scale: { v: [0, 10], i: [-1, 1] } }, newPane('w:w2', 2)];
    const back = decode('#' + encode(c));
    expect(back.scopes).toEqual(c.scopes);
    const bad = cleanScopes(
      [
        { traces: ['p:r', 'p:nope', 'x:r', 'h:999,999', 'p:r', '<script>'], span: 3, v: false, i: false, scale: { v: [5, 1], i: [0, 1] } },
        { traces: ['n:d.zz'] },
        'junk',
        ...Array.from({ length: 10 }, () => ({ traces: ['n:d.a'], span: 1 })),
      ],
      c,
    )!;
    expect(bad[0]).toEqual({ traces: ['p:r'], span: 1, v: true, i: false, scale: { i: [0, 1] } }); // each axis on its own
    expect(bad.length).toBe(4); // of the first 6 panes (the most kept), two had nothing left
    expect(cleanScopes(undefined, c)).toBeUndefined();
    expect(decode('#' + encode(fixtures.led())).scopes).toBeUndefined();
  });
});

describe('logic channels of a scope', () => {
  const th = { vil: 1.5, vih: 3.5 };
  it('reads a column as 1, 0, undefined or an edge', () => {
    expect(bitOf(4, 5, th)).toBe(1);
    expect(bitOf(0, 1, th)).toBe(0);
    expect(bitOf(2, 3, th)).toBe('X');
    expect(bitOf(0, 5, th)).toBe('T');
    expect(bitOf(NaN, NaN, th)).toBeNull();
  });
  it('turns a recording into runs of one value, and finds the value at a time', () => {
    const r = new Recorder('v:x', 1, 10); // columns of 0.1 s
    const wave = [0, 0, 5, 5, 5, 2.5, 0, 0, 5, 5];
    wave.forEach((v, k) => r.sample(k * 0.1 + 0.05, v));
    const runs = bitRuns(r, th);
    expect(runs.map((x) => x.bit)).toEqual([0, 1, 'X', 0, 1]);
    expect(runs[0].t0).toBeCloseTo(0);
    expect(runs[0].t1).toBeCloseTo(0.2);
    expect(runs[1].t1).toBeCloseTo(0.5);
    expect(bitAt(runs, 0.55)).toBe('X');
    expect(bitAt(runs, 0.75)).toBe(0);
    expect(bitAt(runs, 5)).toBeUndefined();
    // A floating net is Z over the whole recording.
    expect(bitRuns(r, th, true)).toEqual([{ t0: expect.closeTo(0), t1: expect.closeTo(1), bit: 'Z' }]);
  });
  it('a fast edge within one column shows as an edge (T)', () => {
    const r = new Recorder('v:x', 1, 10);
    r.sample(0.01, 0);
    r.sample(0.05, 5);
    expect(bitRuns(r, th)[0].bit).toBe('T');
  });
  it('scopes showing logic channels survive a link: up to MAX_TRACES channels, voltage only', () => {
    const c = nandLatch();
    const ids = c.parts.map((p) => p.id);
    const pane = { traces: ids.map((id) => `p:${id}`), span: 0.5, v: true, i: true, logic: true };
    const back = decode('#' + encode({ ...c, scopes: [pane] })).scopes!;
    expect(back[0].logic).toBe(true);
    expect(back[0].i).toBe(false);
    expect(back[0].span).toBe(0.5);
    expect(back[0].traces.length).toBe(Math.min(MAX_TRACES, ids.length));
  });
});
