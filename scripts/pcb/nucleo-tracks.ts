// Draws the NUCLEO-G0B1RE's tracks (half a minute):
//   npx rolldown scripts/pcb/nucleo-tracks.ts --platform node -o /tmp/tracks.mjs && node /tmp/tracks.mjs > src/lib/parts/pcb-nucleo-tracks.ts
// ST shows the pads (pcb-nucleo.ts) and the schematic (MB1360-G0B1RE-C02) but not the tracks in its documents, so the
// connections here are the schematic's and their ways are the autorouter's (src/lib/parts/route.ts).
import { nucleo } from '../../src/lib/parts/nucleo';
import { NUCLEO_PCB } from '../../src/lib/parts/pcb-nucleo';
import { route, type Pad } from '../../src/lib/parts/route';

const nums = (s: string) => (s.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
const pads: Pad[] = NUCLEO_PCB.pads.split('M').filter(Boolean).map((s) => {
  const n = nums(s), xs = n.filter((_, k) => k % 2 === 0), ys = n.filter((_, k) => k % 2);
  const [a, b, c, d] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return { x: (a + b) / 2, y: (c + d) / 2, w: b - a, h: d - c };
});
const holes: Pad[] = NUCLEO_PCB.holes.map(([x, y, r, square]) => ({ x, y, w: 2 * r, h: 2 * r, through: true, round: !square }));
/** The pad nearest a point. */
const at = (list: Pad[], x: number, y: number, far = 0.35) => {
  const p = list.reduce((a, b) => (Math.hypot(a.x - x, a.y - y) <= Math.hypot(b.x - x, b.y - y) ? a : b));
  if (Math.hypot(p.x - x, p.y - y) > far) throw new Error(`no pad at ${x}, ${y}`);
  return p;
};
const pad = (net: string, x: number, y: number) => void (at(pads, x, y).net = net);
const hole = (net: string, x: number, y: number) => void (at(holes, x, y).net = net);

// The microcontroller and the ST-LINK's: pin 1 at the top of the left side, counted down and round.
const chip = (cx: number, cy: number, n: number, half: number, nets: Record<number, string>) => {
  for (const [k, net] of Object.entries(nets)) {
    const side = Math.floor((+k - 1) / n), t = (((+k - 1) % n) - (n - 1) / 2) * 0.197;
    pad(net, cx + [-half, t, half, -t][side], cy + [t, half, -t, -half][side]);
  }
};
const G0 = 'pc11 pc12 pc13 pc14 pc15 vdd avdd vdd gnd pf0 pf1 nrst pc0 pc1 pc2 pc3 pa0 pa1 pa2 pa3 pa4 pa5 pa6 pa7 pc4 pc5 pb0 pb1 pb2 pb10 pb11 pb12 pb13 pb14 pb15 pa8 pa9 pc6 pc7 pd8 pd9 pa10 pa11 pa12 pa13 pa14 pa15 pc8 pc9 pd0 pd1 pd2 pd3 pd4 pd5 pd6 pb3 pb4 pb5 pb6 pb7 pb8 pb9 pc10';
chip(13.5, -9.7, 16, 2.32, Object.fromEntries(G0.split(' ').map((n, k) => [k + 1, n])));
chip(13.5, -26.46, 12, 1.6, {
  1: '3v3s', 2: 'ident', 5: 'oscin', 6: 'oscout', 7: 'strst', 8: 'gnd', 9: '3v3s', 10: 'ain', 12: 'pa3', 13: 'pa2', 15: 'tck', 18: 'nrst', 20: 'gnd', 23: 'gnd', 24: '3v3s',
  25: 'swdin', 26: 'tck', 27: 'tms', 28: 'pwren', 29: 'mco', 30: 'led', 31: 'pb3', 32: 'dm', 33: 'dp', 35: 'gnd', 36: '3v3s', 38: 'renum', 39: 'ext', 44: 'boot', 47: 'gnd', 48: '3v3s',
});
// Headers: the part's own pins. A4 and A5 reach the chip through the solder bridges SB4 and SB3.
const own: Record<string, string> = { pb11: 'a4', pb12: 'a5', ioref: '3v3', agnd: 'gnd', usb_chg: 'chg', vbat: 'vdd', nc: 'r30' };
for (const p of nucleo.pins) {
  const key = p.id.split('_cn')[0].replace(/^gnd\d$/, 'gnd');
  const net = /^[ad]\d+$/.test(p.id) ? /\((\w+)\)/.exec(p.name)![1].toLowerCase() : key;
  hole(own[net] ?? net, p.x, p.y);
}
pad('a4', 6.42, -3.36), pad('pb11', 6.85, -3.36), pad('a5', 6.42, -2.76), pad('pb12', 6.85, -2.76);
const strip = (x: number, y: number, dx: number, dy: number, nets: string) => nets.split(' ').forEach((n, k) => n !== '-' && hole(n, x + k * dx, y + k * dy));
strip(3, -28.99, 0, 1, 'swd1 swd2 gnd swd4 swd5 swd6'); // CN11
strip(8.5, -31.49, 0, 1, 'tck pa14 tms pa13'); // CN4
strip(5, -24.99, 0, 1, 'pa3 pa2'); // JP6
strip(12.75, -31.49, 1, 0, 'strst gnd'); // JP1
strip(12.75, -16.74, 1, 0, '3v3 vdd'); // JP3
strip(16.5, -17.99, 1, 0, 'chg e5v vin5 stlk'), strip(16.5, -16.99, 1, 0, '5v 5v 5v 5v'); // JP2
strip(1, -30.99, 0, 1, 'gnd gnd'), strip(26, -30.99, 0, 1, 'gnd gnd'); // JP4, JP5

// Chips with few pins, the buttons, the USB socket, the LEDs with four pads.
const list = (nets: string, spots: number[][]) => nets.split(' ').forEach((n, k) => pad(n, spots[k][0], spots[k][1]));
list('dm gnd dp dp chg dm', [[18.74, -29.69], [18.37, -29.69], [18, -29.69], [18, -28.78], [18.37, -28.78], [18.74, -28.78]]); // U1
list('base emit 3v3s', [[21.44, -30.36], [22.18, -30.36], [21.81, -31.23]]); // T1
list('in gnd in byp 3v3s', [[20.01, -26.1], [20.01, -25.73], [20.01, -25.35], [20.87, -25.35], [20.87, -26.1]]); // U3
list('stlk gnd fault pwren chg', [[24.43, -25.24], [24.8, -25.24], [25.17, -25.24], [25.17, -26.1], [24.43, -26.1]]); // U4
list('gnd vin5 vin vin5', [[7.39, -15.89], [8.3, -15.89], [9.21, -15.89], [8.3, -18.39]]); // U5
list('5v gnd out 5v gnd', [[17.86, -15.26], [17.86, -15.63], [16.84, -16], [16.84, -15.26], [17.35, -15.63]]); // U6
list('gnd gnd pc13 pc13', [[8.38, -21.88], [12.12, -21.88], [8.38, -20.11], [12.12, -20.11]]); // B1
list('gnd gnd nrst nrst', [[14.88, -21.88], [18.62, -21.88], [14.88, -20.11], [18.62, -20.11]]); // B2
list('chg dm dp id gnd', [[18.76, -30.85], [18.51, -30.85], [18.25, -30.85], [17.99, -30.85], [17.74, -30.85]]); // CN2
list('gnd red green 3v3s', [[23.81, -31.25], [23.81, -30.07], [23.21, -30.07], [23.21, -31.25]]); // LD1

// Parts with two pads: which pad is which follows from where their nets go (the shorter way round).
type Two = [a: string, b: string, x: number, y: number, along?: 'x'];
const TWO: Two[] = [
  ['ident', 'gnd', 11.8, -29.08], ['3v3s', 'gnd', 12.42, -29.08], ['boot', 'gnd', 13.11, -29.08], ['ext', 'gnd', 14.2, -29.08], ['ext', 'diode', 14.81, -29.08], ['5v', 'diode', 15.59, -29.08],
  ['id', 'gnd', 16.7, -29.08], ['emit', 'dp', 17.3, -29.08], ['chg', 'gnd', 20.25, -29.08], ['chg', 'base', 20.84, -29.08], ['base', 'gnd', 21.44, -29.08], ['base', 'renum', 22.03, -29.08],
  ['led', 'green', 23.21, -29.08], ['led', 'red', 23.8, -29.08], ['chg', 'lamp', 25.11, -27.32], ['lamp', 'fault', 25.73, -27.3], ['chg', 'fault', 26.33, -27.32], ['chg', 'pwren', 26.1, -25.82],
  ['3v3s', 'gnd', 16.2, -27.74, 'x'], ['mco', 'pf0', 16.2, -26.1, 'x'], ['oscin', 'gnd', 9.05, -26.95, 'x'], ['oscout', 'gnd', 9.05, -26.2, 'x'], ['3v3s', 'gnd', 10.65, -25.19, 'x'],
  ['swd1', 'gnd', 4.55, -30.89, 'x'], ['swd1', 'ain', 4.79, -28.99, 'x'], ['swd2', 'tck', 4.55, -27.99, 'x'], ['swd4', 'tms', 4.55, -27.4, 'x'], ['swd5', 'nrst', 4.55, -26.81, 'x'], ['swd6', 'pb3', 4.55, -26.22, 'x'],
  ['3v3', 'ain', 11.74, -23.7], ['ain', 'gnd', 12.34, -23.7], ['3v3s', 'gnd', 14.6, -23.7], ['tms', 'swdin', 15.19, -23.7],
  ['chg', 'in', 18.69, -26.09, 'x'], ['e5v', 'in', 18.69, -25.33, 'x'], ['vin5', 'in', 18.69, -24.56, 'x'], ['3v3s', 'gnd', 21.59, -25.83], ['3v3s', 'gnd', 22.19, -25.83], ['chg', 'gnd', 23.68, -25.83],
  ['stlk', 'gnd', 24.43, -24.27], ['in', 'gnd', 19.7, -24.29], ['in', 'gnd', 20.3, -24.29], ['byp', 'gnd', 20.89, -24.29],
  ['rc', 'gnd', 7.45, -21.59], ['vdd', 'pc13', 6.86, -20.35], ['rc', 'pc13', 7.45, -20.35], ['5v', 'ld3', 20.26, -20.4], ['ld3', 'gnd', 20.26, -21.56], ['3v3', 'ld4', 21.57, -20.4], ['ld4', 't2', 21.58, -21.55],
  ['r30', 'vin5', 3.98, -18.01], ['vin5', 'gnd', 6.1, -18.04], ['vin', 'gnd', 11, -16.22], ['out', '3v3', 15.05, -15.68], ['out', 'gnd', 15.65, -15.68], ['out', 'gnd', 16.25, -15.68], ['5v', 'gnd', 18.46, -15.63], ['5v', 'gnd', 19.06, -15.63],
  ['pc14', 'xa', 9.66, -10.8, 'x'], ['pc15', 'xb', 9.66, -10.2, 'x'], ['xa', 'gnd', 7.32, -11, 'x'], ['xb', 'gnd', 7.32, -10.02, 'x'], ['xa', 'xb', 8.43, -10.52], ['oscin', 'oscout', 10.4, -26.57],
];
const ends = ([, , x, y, along]: Two) => [-1, 1].map((s) => at(pads, x + (along ? s * 0.3 : 0), y + (along ? 0 : s * 0.3), 0.25));
const settled = (net: string, not: Pad[]) => net === 'gnd' ? [] : [...pads, ...holes].filter((p) => p.net === net && !not.includes(p));
/** How far a pad is from the rest of a net. */
const far = (p: Pad, net: string, not: Pad[]) => Math.min(20, ...settled(net, not).map((q) => Math.hypot(p.x - q.x, p.y - q.y)));
for (let round = 0; round < 3; round++) for (const t of TWO) {
  const e = ends(t), [p, q] = e;
  if (p === q) throw new Error(`one pad for ${t}`);
  const turned = far(p, t[1], e) + far(q, t[0], e) < far(p, t[0], e) + far(q, t[1], e) - 1e-6;
  (p.net = t[turned ? 1 : 0]), (q.net = t[turned ? 0 : 1]);
}
// Kept free: the slots, the drills, the board's cut corners.
const keep = (x0: number, y0: number, x1: number, y1: number): Pad => ({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0, through: true });
const slots = [[-0.3, 6.02], [7, 14.88], [16.3, 19.58], [20.78, 27.3]].map(([a, b]) => keep(a, -22.81, b, -22.41));
const cuts = [keep(-0.3, -0.95, 4.9, 0.1), keep(18.2, -0.95, 27.3, 0.1)];
const drills = [[4, -21.49], [23, -20.99], [17, -0.97]].map(([x, y]): Pad => ({ x, y, w: 1.4, h: 1.4, through: true, round: true }));

const WIDE = ['5v', '3v3', '3v3s', 'vdd', 'vin', 'vin5', 'e5v', 'chg', 'stlk', 'in', 'out', 'avdd'];
const r = route({
  area: [-0.1, -32.3, 27.1, -0.2], pads: [...pads, ...holes, ...slots, ...cuts, ...drills], poured: ['gnd'],
  width: 0.07, wideWidth: 0.14, wide: WIDE, gap: 0.05, step: 0.1, via: 0.11,
}, 8);
console.error(`${r.tracks.length} tracks, ${r.vias.length} vias; not routed: ${r.failed.join(', ') || 'none'}`);
const ground = [...pads, ...holes].filter((p) => p.net === 'gnd').map((p) => [+p.x.toFixed(2), +p.y.toFixed(2)]);
console.log(`// NUCLEO-G0B1RE: the tracks on its top side. Generated by scripts/pcb/nucleo-tracks.ts: the connections are those of ST's
// schematic (MB1360-G0B1RE-C02), the ways of the tracks are ours, as ST's documents do not show them. Do not edit by hand.
/** tracks: [x0, y0, x1, y1, width]; vias: [x, y]; ground: middles of the pads joined to the copper area. */
export const NUCLEO_TRACKS: { tracks: number[][]; vias: number[][]; ground: number[][] } = ${JSON.stringify({ tracks: r.tracks, vias: r.vias, ground })};`);
