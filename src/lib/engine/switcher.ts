// Chips that switch many times a millisecond, as engine elements: the controllers of switching power supplies (MC34063,
// TL494, UC3842 family, LM2596) and the CD4046's oscillator and phase comparators; and two parts whose value follows
// from what happens to them: a varactor diode (its voltage) and an inrush limiter (its own heat).
//
// Each reads its pins at the end of an accepted step and keeps what it then does in the engine's icState, so within a
// step Newton's method sees constant sources and resistors. The parts that use them ask for short steps (`maxStep`).
// Output transistors and error amplifiers are elements of their own, next to these (parts/converters.ts).
import type { DeviceComponent, DeviceContext, DeviceModel } from 'brownout';

type St = Record<string, number>;
type Pin = (name: string) => number;
const num = (c: DeviceComponent, k: string, d = 0) => {
  const v = Number(c.params[k] ?? d);
  return Number.isFinite(v) ? v : d;
};
/** What a chip may put on its pins: a resistor between two, a voltage through a resistor to one (against `ref`), a current out of one into another. */
type Stamp = { r(a: string, b: string, ohms: number): void; v(a: string, ref: string, volts: number, ohms: number): void; i(from: string, to: string, amps: number): void };
type Chip = {
  pins: string[];
  init: St;
  stamp(s: St, to: Stamp, c: DeviceComponent): void;
  /** The state after a step of h seconds that ended with these voltages. */
  next(s: St, v: Pin, h: number, c: DeviceComponent): St;
  /** Between which pins the element's current is told, and through what resistance (for readouts); none: 0. */
  amps?(s: St, v: Pin, c: DeviceComponent): number;
};
export const SWITCHER_PINS: Record<string, string[]> = {};

const stateOf = (ctx: DeviceContext, c: DeviceComponent, d: St) => (ctx.state.icState.get(c.id) as St | undefined) ?? d;
const volts = (ctx: DeviceContext, c: DeviceComponent, x: Float64Array): Pin => (p) => ctx.vAt(x, ctx.pinNode(c.id, p));
function model(kind: string, chip: Chip): DeviceModel {
  SWITCHER_PINS[kind] = chip.pins;
  return {
    kinds: [kind],
    stamp(ctx, c) {
      const m = ctx.mna, at = (p: string) => ctx.pinNode(c.id, p);
      const add = (r: number, k: number, v: number) => r >= 0 && k >= 0 && m.add(r, k, v);
      const put = (r: number, v: number) => r >= 0 && m.addB(r, v);
      const r = (a: string, b: string, ohms: number) => {
        const [i, k, g] = [at(a), at(b), 1 / ohms];
        add(i, i, g), add(k, k, g), add(i, k, -g), add(k, i, -g);
      };
      const i = (from: string, to: string, amps: number) => (put(at(from), -amps), put(at(to), amps));
      chip.stamp(stateOf(ctx, c, chip.init), { r, i, v: (a, ref, volt, ohms) => (r(a, ref, ohms), i(ref, a, volt / ohms)) }, c);
    },
    commitState(ctx, c, x, h) {
      ctx.state.icState.set(c.id, chip.next({ ...stateOf(ctx, c, chip.init) }, volts(ctx, c, x), h, c));
    },
    updateCurrent(ctx, c, x) {
      ctx.setElementCurrent(c.id, chip.amps?.(stateOf(ctx, c, chip.init), volts(ctx, c, x), c) ?? 0);
    },
  };
}
/** An output transistor's base: driven from the supply, or tied to its emitter. */
const base = (to: Stamp, on: number, drv: string, supply: string, emitter: string, ohms: number) => to.r(drv, on ? supply : emitter, on ? ohms : 100);

/** MC34063: the timing capacitor goes up and down between 0.75 V and 1.25 V; the switch turns on while it rises, if the
 *  output is too low, and off when it falls. More than 0.3 V across the current-sense resistor ends the rise. */
const mc34063 = model('mc34063', {
  pins: ['vcc', 'gnd', 'ct', 'fb', 'ipk', 'drv', 'e'],
  init: { up: 1, on: 0, over: 0, live: 0 },
  stamp(s, to) {
    to.r('vcc', 'gnd', 5e3), to.r('fb', 'gnd', 1e8), to.r('ipk', 'gnd', 1e7), to.r('ct', 'gnd', 1e9);
    if (s.live) s.up ? to.i('vcc', 'ct', s.over ? 5e-3 : 35e-6) : to.i('ct', 'gnd', 200e-6);
    base(to, s.on, 'drv', 'vcc', 'e', 470);
  },
  next(s, v) {
    const g = v('gnd');
    s.live = +(v('vcc') - g > 3);
    const ct = v('ct') - g;
    if (s.up && ct >= 1.25) s.up = 0;
    else if (!s.up && ct <= 0.75) s.up = 1;
    s.over = +(v('vcc') - v('ipk') > 0.3);
    if (!s.up || !s.live) s.on = 0;
    else if (v('fb') - g < 1.25) s.on = 1;
    return s;
  },
});

/** TL494: a sawtooth from CT (its current set by the resistor at RT) compared with the dead-time input and the feedback
 *  pin; in push-pull mode the two outputs take turns. */
const tl494 = model('tl494', {
  pins: ['vcc', 'gnd', 'ct', 'rt', 'fb', 'dtc', 'mode', 'ref', 'drv1', 'e1', 'drv2', 'e2'],
  init: { live: 0, i: 0, fall: 0, pwm: 0, ff: 0, q1: 0, q2: 0, sink: 1e6 },
  stamp(s, to) {
    to.r('vcc', 'gnd', 2e3), to.r('ct', 'gnd', 1e9), to.r('dtc', 'gnd', 1e7), to.r('mode', 'gnd', 1e6), to.r('fb', 'gnd', s.sink);
    if (s.live) to.v('ref', 'gnd', 5, 1), to.v('rt', 'gnd', 3.3, 10), to.i('vcc', 'ct', s.i);
    else to.r('ref', 'gnd', 1e5), to.r('rt', 'gnd', 1e5);
    if (s.fall) to.r('ct', 'gnd', 20);
    base(to, s.q1, 'drv1', 'vcc', 'e1', 1000), base(to, s.q2, 'drv2', 'vcc', 'e2', 1000);
  },
  next(s, v) {
    const g = v('gnd'), ct = v('ct') - g;
    s.live = +(v('vcc') - g > (s.live ? 6 : 6.4));
    // The feedback pin takes about 0.5 mA, less near 0 V.
    s.sink = s.live ? Math.max(500, Math.min(1e4, (v('fb') - g) / 5e-4)) : 1e6;
    s.i = Math.max(0, Math.min(5e-3, (3.3 - (v('rt') - g)) / 10));
    if (ct >= 3) s.fall = 1;
    else if (ct < 0.1) s.fall = 0;
    const on = +(!!s.live && !s.fall && ct > Math.max(v('dtc') - g + 0.12, v('fb') - g + 0.7, 0.1));
    if (on && !s.pwm) s.ff = 1 - s.ff;
    s.pwm = on;
    const turns = v('mode') - g > 2.4;
    s.q1 = on && (!turns || s.ff) ? 1 : 0;
    s.q2 = on && (!turns || !s.ff) ? 1 : 0;
    return s;
  },
});

/** UC3842 family: on at each start of the sawtooth, off when the current sense reaches (COMP − 1.4 V) / 3, at most 1 V. */
const uc384x = model('uc384x', {
  pins: ['vcc', 'gnd', 'comp', 'cs', 'rc', 'out', 'ref'],
  init: { live: 0, fall: 0, on: 0, ff: 0 },
  stamp(s, to) {
    to.r('cs', 'gnd', 1e6), to.r('rc', 'gnd', 1e9);
    if (!s.live) return to.r('vcc', 'gnd', 3e4), to.r('ref', 'gnd', 1e4), to.r('out', 'gnd', 1e4);
    to.r('vcc', 'gnd', 1500), to.v('ref', 'gnd', 5, 1);
    if (s.fall) to.i('rc', 'gnd', 8.3e-3);
    if (s.on) to.v('out', 'vcc', -1.2, 10);
    else to.r('out', 'gnd', 8);
  },
  next(s, v, _h, c) {
    const g = v('gnd'), rc = v('rc') - g;
    s.live = +(v('vcc') - g > (s.live ? num(c, 'stop', 7.6) : num(c, 'start', 8.4)));
    if (!s.live) return { live: 0, fall: 0, on: 0, ff: 0 };
    if (!s.fall && rc >= 2.8) s.fall = 1, s.on = 0;
    else if (s.fall && rc <= 1.1) {
      s.fall = 0, s.ff = 1 - s.ff;
      s.on = num(c, 'half') && s.ff ? 0 : 1;
    }
    const most = Math.min(1, (v('comp') - g - 1.4) / 3);
    if (s.on && (most <= 0 || v('cs') - g >= most)) s.on = 0;
    return s;
  },
});

/** Error in the output → switch current asked for (A): 2 % too low asks for 3 A. */
export const BUCK = { gain: 150, limit: 4.5, hz: 150e3, ron: 0.3 };
/** LM2596 cycle by cycle: a switch to the input that turns on 150 000 times a second until its current is what the output needs. */
const lm2596 = model('lm2596', {
  pins: ['vin', 'out', 'gnd', 'fb', 'off'],
  init: { on: 0, t: 0 },
  stamp(s, to, c) {
    to.r('vin', 'gnd', 3e3), to.r('fb', 'gnd', num(c, 'rfb', 1e4)), to.r('off', 'gnd', 1e5);
    to.r('vin', 'out', s.on ? BUCK.ron : 1e7);
  },
  next(s, v, h, c) {
    const g = v('gnd'), vref = num(c, 'vref', 5);
    const works = v('vin') - g > 4 && v('off') - g < 1.3;
    const want = Math.max(0, Math.min(BUCK.limit, BUCK.gain * (1.01 - (v('fb') - g) / vref)));
    s.t += h * BUCK.hz;
    // (Less towards the end of a cycle: without that every other cycle would be longer.)
    if (!works || (v('vin') - v('out')) / BUCK.ron > want - 0.4 * s.t) s.on = 0;
    if (s.t >= 1) (s.t %= 1), (s.on = +(works && want > 0.02));
    return s;
  },
  amps: (s, v) => (s.on ? (v('vin') - v('out')) / BUCK.ron : 0),
});

/** LM2596 without its cycles: the mean current that they make, `gain` times the error of the output, between nothing and
 *  the limit, and no more than what brings OUT 1.2 V below the input. The input gives the power for it.
 *  Newton's method may not go from one of these straight from nothing to all or back: between them it tries the
 *  slope, whose answer then tells the right one. */
const [OFF, SLOPE, LIMIT, FULL] = [0, 1, 2, 3];
const lm2596avg: DeviceModel = {
  kinds: ['lm2596avg'],
  stamp(ctx, c, x) {
    const m = ctx.mna, n = (p: string) => ctx.pinNode(c.id, p), v = (p: string) => ctx.vAt(x, n(p));
    const add = (r: number, k: number, g: number) => r >= 0 && k >= 0 && m.add(r, k, g);
    const res = (a: number, b: number, g: number) => (add(a, a, g), add(b, b, g), add(a, b, -g), add(b, a, -g));
    const flow = (from: number, to: number, amps: number) => (from >= 0 && m.addB(from, -amps), to >= 0 && m.addB(to, amps));
    const [vin, out, gnd, fb, off] = ['vin', 'out', 'gnd', 'fb', 'off'].map(n);
    const vref = num(c, 'vref', 5), G = BUCK.gain / vref, vi = v('vin') - v('gnd'), room = (vi - 1.2 - (v('out') - v('gnd'))) / 0.2;
    res(vin, gnd, 1 / 3e3), res(fb, gnd, 1 / num(c, 'rfb', 1e4)), res(off, gnd, 1e-5);
    let s = ctx.state.icState.get(c.id) as St | undefined;
    if (!s) ctx.state.icState.set(c.id, (s = { way: SLOPE }));
    const want = G * (1.01 * vref - (v('fb') - v('gnd')));
    let way = !(vi > 4 && v('off') - v('gnd') < 1.3) || want < 0 ? OFF : Math.min(want, BUCK.limit) > room ? FULL : want > BUCK.limit ? LIMIT : SLOPE;
    if (way !== s.way && (way === OFF ? s.way !== SLOPE : s.way === OFF && way !== SLOPE)) way = SLOPE;
    s.way = way;
    const amps = way === OFF ? 0 : way === FULL ? Math.max(0, room) : Math.max(0, Math.min(want, BUCK.limit));
    if (way === LIMIT) flow(gnd, out, BUCK.limit);
    else if (way === FULL) (res(vin, out, 5), flow(vin, out, -1.2 * 5));
    else if (way === SLOPE) (add(out, fb, G), add(out, gnd, -G), add(gnd, fb, -G), add(gnd, gnd, G), flow(gnd, out, G * 1.01 * vref));
    // (With OUT fully on its current already comes from the input.)
    const from = (1.2 * amps * Math.max(0, v('out') - v('gnd'))) / Math.max(vi, 3) - (way === FULL ? amps : 0);
    flow(vin, gnd, from);
    s.amps = amps;
  },
  commitState() {},
  updateCurrent(ctx, c) { ctx.setElementCurrent(c.id, (ctx.state.icState.get(c.id) as St | undefined)?.amps ?? 0); },
};
SWITCHER_PINS.lm2596avg = SWITCHER_PINS.lm2596;

/** Error amplifier of a controller: a current of `gm` times what `p` (plus `offset`) is above `m`, at most `up` out of
 *  the output and `down` into it, and the output stays between `low` and `high`. (Solved like the mean current above.) */
const erramp: DeviceModel = {
  kinds: ['erramp'],
  stamp(ctx, c, x) {
    const m = ctx.mna, n = (p: string) => ctx.pinNode(c.id, p), [p, q, out, gnd] = ['p', 'm', 'out', 'gnd'].map(n), v = (k: number) => ctx.vAt(x, k);
    const add = (r: number, k: number, g: number) => r >= 0 && k >= 0 && m.add(r, k, g);
    const flow = (amps: number) => (gnd >= 0 && m.addB(gnd, -amps), out >= 0 && m.addB(out, amps));
    const [gm, up, down, offset, high, low] = ['gm', 'up', 'down', 'offset', 'high', 'low'].map((k) => num(c, k)), G = 0.1;
    let s = ctx.state.icState.get(c.id) as St | undefined;
    if (!s) ctx.state.icState.set(c.id, (s = { way: 0 }));
    const want = gm * (v(p) - v(q) + offset), at = v(out) - v(gnd), top = (high - at) * G, bottom = (low - at) * G;
    // −1, 1: all it can; −2, 2: at the end of its range; 0: in between.
    const asked = Math.max(-down, Math.min(up, want));
    let way = asked > Math.max(0, top) ? 2 : asked < Math.min(0, bottom) ? -2 : want > up ? 1 : want < -down ? -1 : 0;
    if (way * s.way < 0) way = 0;
    s.way = way;
    if (way === 2 || way === -2) add(out, out, G), add(out, gnd, -G), add(gnd, out, -G), add(gnd, gnd, G), flow(G * (way > 0 ? high : low));
    else if (way) flow(way > 0 ? up : -down);
    else add(out, p, -gm), add(out, q, gm), add(gnd, p, gm), add(gnd, q, -gm), flow(gm * offset);
  },
  commitState() {},
};
SWITCHER_PINS.erramp = ['p', 'm', 'out', 'gnd'];

/** CD4046: the oscillator drives a current through the capacitor between C1A and C1B, one way and then the other; the
 *  current is what flows out of R1 (which has VCO IN's voltage) and R2 (which has the supply's). */
const HALF = 8;
const cd4046 = model('cd4046', {
  pins: ['vdd', 'vss', 'pp', 'pc1', 'comp', 'vco', 'inh', 'c1a', 'c1b', 'in', 'sf', 'r1', 'r2', 'pc2', 'sig', 'zen'],
  init: { live: 0, q: 0, i: 0, turn: 0, vin: 0, zen: 0, sig: 0, comp: 0, up: 0, down: 0, vdd: 0, r1: 0, quiet: 1 },
  stamp(s, to) {
    to.r('vdd', 'vss', 1e5), to.r('in', 'vss', 1e9), to.r('comp', 'vss', 1e7), to.r('inh', 'vss', 1e6);
    if (!s.live) return void ['pp', 'pc1', 'vco', 'c1a', 'c1b', 'sf', 'r1', 'r2', 'pc2', 'sig'].forEach((p) => to.r(p, 'vss', 1e6));
    // SIG IN rests at half the supply: it takes small signals through a capacitor.
    to.v('sig', 'vss', s.vdd / 2, 4e5);
    const out = (p: string, high: number) => to.r(p, high ? 'vdd' : 'vss', 400);
    out('vco', s.q), out('pc1', s.sig ^ s.comp), out('pp', +!(s.up || s.down));
    if (s.up || s.down) out('pc2', s.up);
    to.v('r1', 'vss', s.r1, 50), to.v('r2', 'vss', s.vdd, 50), to.v('sf', 'vss', Math.max(0, s.vin - 1.5), 300);
    to.v('c1a', 'vss', s.vdd / 2, 1e6), to.v('c1b', 'vss', s.vdd / 2, 1e6);
    if (!s.quiet) s.q ? to.i('c1a', 'c1b', s.i) : to.i('c1b', 'c1a', s.i);
    // The 5.4 V Zener diode at pin 15.
    if (s.zen) to.v('zen', 'vss', 5.4, 100);
    else to.r('zen', 'vss', 1e7);
  },
  next(s, v) {
    const g = v('vss'), vdd = v('vdd') - g, half = vdd / 2;
    const was = s.live;
    s.live = +(vdd > 3);
    s.vdd = vdd, s.vin = v('in') - g, s.r1 = Math.max(0, Math.min(vdd, s.vin));
    s.zen = +(v('zen') - g > 5.4 || (!!s.zen && v('zen') - g > 5.3));
    s.quiet = +(v('inh') - g > half);
    // What flows out of R1 and R2 through the 50 Ω, and through the 2 × 1 MΩ beside the capacitor.
    const across = v('c1b') - v('c1a');
    const need = !was ? 0 : Math.max(0, (s.r1 - (v('r1') - g)) / 50) + Math.max(0, (vdd - (v('r2') - g)) / 50);
    const leak = (s.q ? 1 : -1) * across / 2e6;
    s.i = need > 1e-9 ? Math.min(5e-3, need) + leak : 0;
    // It turns at ± an eighth of the supply; what a step went too far is taken off the next half, so the frequency is right.
    const way = s.q ? across : -across, top = vdd / HALF;
    if (way >= top - s.turn && s.i > 0) (s.turn = Math.max(-top, Math.min(top, 2 * (way - top) + s.turn))), (s.q = 1 - s.q);
    if (s.quiet || !s.live) s.q = 0;
    const level = (p: string, was: number) => { const x = v(p) - g; return x > half * 1.02 ? 1 : x < half * 0.98 ? 0 : was; };
    const sig = level('sig', s.sig), comp = level('comp', s.comp);
    // Comparator II: an edge of SIG IN asks for more, an edge of COMP IN for less; both together end it.
    if (sig && !s.sig) s.down ? (s.down = 0) : (s.up = 1);
    if (comp && !s.comp) s.up ? (s.up = 0) : (s.down = 1);
    s.sig = sig, s.comp = comp;
    return s;
  },
});

/** Half-bridge driver: LO between COM and VCC, HO between VS and VB, each off when its supply is too low. `one`: a single
 *  input (HIN) for both, and SD that is active low (IR2104); else HIN, LIN and SD that is active high (IR2110). */
const halfbridge = model('halfbridge', {
  pins: ['vcc', 'com', 'lo', 'vs', 'ho', 'vb', 'hin', 'lin', 'sd', 'vss', 'vdd'],
  init: { high: 0, low: 0 },
  stamp(s, to) {
    to.r('vcc', 'com', 5e4), to.r('vb', 'vs', 2e5);
    for (const p of ['hin', 'lin', 'sd']) to.r(p, 'vss', 5e5);
    s.high ? to.r('ho', 'vb', 40) : to.r('ho', 'vs', 15);
    s.low ? to.r('lo', 'vcc', 40) : to.r('lo', 'com', 15);
  },
  next(s, v, _h, c) {
    const vss = v('vss'), one = num(c, 'one'), logic = one ? 4.5 : v('vdd') - vss;
    // A 3 V signal is enough for the IR2104; the IR2110 wants 60 % of its logic supply, and 40 % counts as low.
    const level = (p: string, was: number) => { const x = v(p) - vss; return x > 0.6 * logic ? 1 : x < (one ? 0.8 : 0.4 * logic) ? 0 : was; };
    s.hin = level('hin', s.hin ?? 0), s.lin = level('lin', s.lin ?? 0), s.sd = level('sd', s.sd ?? 0);
    const works = v('vcc') - v('com') > 9 && logic > 2.5 && (one ? s.sd : !s.sd);
    s.high = +(works && !!s.hin && v('vb') - v('vs') > 8);
    s.low = +(works && !!(one ? !s.hin : s.lin));
    return s;
  },
});

/** Inrush limiter: a resistor that its own heat makes smaller (B equation), slow to warm up and to cool down. */
const inrush = model('inrush', {
  pins: ['a', 'b'],
  init: { t: 25 },
  stamp(s, to, c) { to.r('a', 'b', ohmsAt(s.t, c)); },
  next(s, v, h, c) {
    const u = v('a') - v('b');
    // Backward Euler: exact enough for steps far shorter than its half minute.
    s.t = Math.min(250, s.t + ((u * u) / ohmsAt(s.t, c) - num(c, 'loss', 0.011) * (s.t - 25)) * (h / num(c, 'heat', 0.38)));
    return s;
  },
  amps: (s, v, c) => (v('a') - v('b')) / ohmsAt(s.t, c),
});
const ohmsAt = (t: number, c: DeviceComponent) => num(c, 'r25', 5) * Math.exp(num(c, 'b', 2800) * (1 / (t + 273.15) - 1 / 298.15));

/** Varactor: a capacitor whose value falls as the reverse voltage grows, C = c0 / (1 + V / 0.75 V)^m. */
const FI = 0.75;
const charge = (c0: number, m: number, v: number) => {
  // (Forward: as at 0 V; the diode beside it conducts then.)
  if (v < 0) return { q: c0 * v, c: c0 };
  return { q: ((c0 * FI) / (1 - m)) * ((1 + v / FI) ** (1 - m) - 1), c: c0 / (1 + v / FI) ** m };
};
export const VARACTOR_PINS = ['k', 'a'];
const varactor: DeviceModel = {
  kinds: ['varactor'],
  stamp(ctx, c, x, h) {
    if (ctx.dcSolveMode()) return;
    const [k, a] = [ctx.pinNode(c.id, 'k'), ctx.pinNode(c.id, 'a')], v = ctx.vAt(x, k) - ctx.vAt(x, a);
    const { q, c: cap } = charge(num(c, 'cj0'), num(c, 'm', 0.45), v);
    const g = cap / h, i = (q - ((ctx.state.icState.get(c.id) as St | undefined)?.q ?? 0)) / h - g * v;
    for (const [n, o, s] of [[k, a, 1], [a, k, -1]] as const) {
      if (n < 0) continue;
      ctx.mna.add(n, n, g), ctx.mna.addB(n, -s * i);
      if (o >= 0) ctx.mna.add(n, o, -g);
    }
  },
  commitState(ctx, c, x, h) {
    const v = ctx.vAt(x, ctx.pinNode(c.id, 'k')) - ctx.vAt(x, ctx.pinNode(c.id, 'a'));
    const { q } = charge(num(c, 'cj0'), num(c, 'm', 0.45), v), was = (ctx.state.icState.get(c.id) as St | undefined)?.q ?? 0;
    ctx.state.icState.set(c.id, { q, i: (q - was) / h });
  },
  updateCurrent(ctx, c) { ctx.setElementCurrent(c.id, (ctx.state.icState.get(c.id) as St | undefined)?.i ?? 0); },
};
SWITCHER_PINS.varactor = VARACTOR_PINS;

export const SWITCHERS: DeviceModel[] = [mc34063, tl494, uc384x, lm2596, lm2596avg, erramp, cd4046, halfbridge, inrush, varactor];
