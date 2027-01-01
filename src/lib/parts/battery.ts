
import { DESK, jackAt, panel2d, panel3d, riser, terminalPin, type El, type P } from './bench';
import type { Params, PartDef, Solid, Vec } from './types';

// A 9 V block (48.5 × 26.5 × 17.5 mm) lying on the desk behind the board like the instruments. Its snap clip is on
// the left end; the clip's red and black leads go to a small terminal block in front of it, whose two sockets take
// wires to the board (click a socket, then a hole). Front view: x to the right, y up from the desk (y = 0) to −6.9.
const POS: P = [3.2, -1.2];
const NEG: P = [1.2, -1.2];
const z = (h: number) => DESK + h;
/** A clip lead in 3D: out of the front of the clip (at x0, height h), in a short arc forward and down into the top of
 *  the terminal block (at x). */
function clipLead(x0: number, h: number, x: number): Vec[] {
  const [a, b, c, d]: Vec[] = [[x0, -2.6, z(h)], [x0, -1.3, z(h)], [x, -1, z(h - 1.2)], [x, -1, z(2.2)]];
  return Array.from({ length: 13 }, (_, k) => {
    const t = k / 12;
    const w = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
    return [0, 1, 2].map((i) => w[0] * a[i] + w[1] * b[i] + w[2] * c[i] + w[3] * d[i]) as Vec;
  });
}
const RED = clipLead(1.2, 4.6, POS[0]);
const BLACK = clipLead(0.7, 3.6, NEG[0]);
const RED2D = 'M0.4 -5.2 C-1.4 -5.2 -0.6 -3.2 3.2 -2.4';
const BLACK2D = 'M0.4 -4.6 C-0.9 -4.6 -0.9 -3 1.2 -2.4';
const sockets: El[] = [{ text: '−', at: [NEG[0], -1.9], size: 0.8, fill: '#e6e8ea', anchor: 'middle' }, { text: '+', at: [POS[0], -1.9], size: 0.8, fill: '#ff8a80', anchor: 'middle' }, { jack: NEG, color: '#1a1a1a' }, { jack: POS, color: '#c81e1e' }];

export const battery = {
  type: 'battery',
  name: '9 V battery',
  group: 'Sources',
  symbol: "<path d='M0 0H1.7M1.7 -1V1M2.3 -0.5V0.5M2.3 0H4'/><text x='1.2' y='-0.8'>+</text>",
  place: 'top',
  box: [-1, -6.9, 20.5, 0],
  pins: [{ ...terminalPin('pos', POS, 'plus (+, red lead)', 'red'), does: '+9 V: to the + rail' }, { ...terminalPin('neg', NEG, 'minus (−, black lead)', 'black'), does: '0 V: to the − rail (ground)' }],
  params: {},
  defaults: {},
  // A 9 V battery has about 1.5 Ω internal resistance, so a short gives a large but finite current.
  sim: () => [{ kind: 'battery_pack', pins: ['pos', 'neg'], params: { voltage: 9, rInternal: 1.5, capacityAh: 0.55, charge: 1 } }],
  label: () => '9 V',
  // Current dots run from the + socket along the red lead, through the clip and back along the black lead.
  flow: { 0: `M3.2 -1.2 V-2.4 C-0.6 -3.2 -1.4 -5.2 0.4 -5.2 H1 V-4.6 H0.4 C-0.9 -4.6 -0.9 -3 1.2 -2.4 V-1.2` },
  flow3d: { 0: [jackAt(POS), ...[...RED].reverse(), ...BLACK, jackAt(NEG)] },
  art: {
    '2d': () => `
    <rect x="1.4" y="-6.9" width="19.1" height="6.9" rx="0.6" fill="#1f1f1f" stroke="#000" stroke-width="0.06"/>
    <rect x="12" y="-6.9" width="8.5" height="6.9" fill="#c98f1a"/>
    <rect x="12" y="-6.9" width="8.5" height="6.9" rx="0.6" fill="none" stroke="#000" stroke-width="0.06"/>
    <rect x="1.6" y="-6.4" width="18.7" height="0.5" rx="0.25" fill="#fff" opacity="0.1"/>
    <text x="16.25" y="-2.6" font-size="2.6" fill="#1a1a1a" text-anchor="middle" font-weight="bold" font-family="sans-serif">9V</text>
    <text x="7" y="-3.1" font-size="0.9" fill="#c98f1a" text-anchor="middle" font-family="sans-serif" letter-spacing="0.1">ALKALINE</text>
    <rect x="0.3" y="-6.55" width="1.3" height="6.2" rx="0.3" fill="#141414"/>
    <path d="${RED2D}" stroke="#c81e1e" stroke-width="0.3" fill="none" stroke-linecap="round"/>
    <path d="${BLACK2D}" stroke="#0a0a0a" stroke-width="0.3" fill="none" stroke-linecap="round"/>
    <rect x="0" y="-2.4" width="4.4" height="2.4" rx="0.25" fill="#262626" stroke="#000" stroke-width="0.06"/>
    ${panel2d(sockets)}`,
    '3d': () => [
      { box: [19.1, 10.4, 6.9], at: [10.95, -7.4, z(3.45)], round: 0.6, color: '#1c1c1c' },
      { box: [8.56, 10.46, 6.96], at: [16.28, -7.4, z(3.45)], round: 0.6, color: '#c98f1a' },
      { decal: '9V', size: [4.4, 2.4], at: [16.25, -7.4, z(6.94)], color: '#1a1a1a' },
      { decal: '9V', size: [5, 2.6], at: [16.25, -2.17, z(3.3)], facing: 'front', color: '#1a1a1a' },
      { decal: 'ALKALINE', size: [7, 0.9], at: [7, -2.17, z(3.4)], facing: 'front', color: '#c98f1a' },
      // Snap clip over the studs, its leads, the terminal block with the two sockets.
      { box: [1.3, 9.4, 6.2], at: [0.95, -7.4, z(3.45)], round: 0.4, color: '#141414' },
      { lead: RED, r: 0.16, color: '#c81e1e' },
      { lead: BLACK, r: 0.16, color: '#151515' },
      { box: [4.4, 1.9, 2.4], at: [2.2, -0.95, z(1.2)], round: 0.25, color: '#262626' },
      ...panel3d(sockets),
      riser(21, 12.6),
    ] satisfies Solid[],
  },
} satisfies PartDef;

// Battery holder with 1–4 cells side by side (AA alkaline or NiMH, 18650 Li-ion) or a CR2032 coin cell holder, lying
// on the desk behind the board like the 9 V battery. Two sockets on its front take wires to the board.
// Front view: x to the right, y up from the desk (y = 0).

/** Cell types: name, volts per cell, internal resistance (Ω), capacity (Ah), diameter and length in pitches. */
export const CELLS: Record<string, { name: string; v: number; r: number; ah: number; d: number; len: number; color: string; band: string }> = {
  aa: { name: 'AA alkaline (1.5 V)', v: 1.5, r: 0.15, ah: 2.5, d: 5.7, len: 19.9, color: '#1d1d1d', band: '#c98f1a' },
  nimh: { name: 'AA NiMH rechargeable (1.2 V)', v: 1.2, r: 0.05, ah: 2, d: 5.7, len: 19.9, color: '#1f5fd1', band: '#e6e6e6' },
  liion: { name: '18650 Li-ion (3.7 V)', v: 3.7, r: 0.05, ah: 3, d: 7.3, len: 25.6, color: '#2e7d32', band: '#a5d6a7' },
  coin: { name: 'CR2032 coin cell (3 V)', v: 3, r: 15, ah: 0.22, d: 7.9, len: 1.3, color: '#c9ccd1', band: '#9aa0a6' },
};
const kind = (p: Params) => CELLS[String(p.cell)] ?? CELLS.aa;
const count = (p: Params) => (p.cell === 'coin' ? 1 : Math.max(1, Math.min(4, Math.round(+p.count || 1))));
/** Holder front width and height (pitches). */
const size = (p: Params): [number, number] => {
  const c = kind(p);
  return p.cell === 'coin' ? [10, 3] : [count(p) * (c.d + 0.4) + 1.4, c.d * 0.75 + 0.6];
};
const CELL_NEG: P = [1.2, -1.1];
const CELL_POS: P = [3.2, -1.1];
const volts = (p: Params) => +(count(p) * kind(p).v).toFixed(2);

function front(p: Params): El[] {
  const [w, h] = size(p);
  return [
    { rect: [0, -h, w, 0], fill: '#202225', r: 0.3 },
    { rect: [0.3, -h + 0.3, 4.4, -0.2], fill: '#2b2e33', r: 0.2 },
    { text: '−', at: [CELL_NEG[0], -2.0], size: 0.6, fill: '#c8ccd0', anchor: 'middle' },
    { text: '+', at: [CELL_POS[0], -2.0], size: 0.6, fill: '#ff8a80', anchor: 'middle' },
    { text: `${volts(p)} V`, at: [w - 0.4, -h + 1.0], size: Math.min(0.9, h * 0.35), fill: '#e6e6e6', anchor: 'end', mono: true },
    { text: p.cell === 'coin' ? 'CR2032' : `${count(p)} × ${p.cell === 'liion' ? '18650' : 'AA'}`, at: [w - 0.4, -0.5], size: 0.45, fill: '#9aa3ad', anchor: 'end' },
    { jack: CELL_NEG, color: '#1a1a1a' },
    { jack: CELL_POS, color: '#c81e1e' },
  ];
}

export const cells = {
  type: 'cells',
  name: 'Battery holder (AA, 18650, coin)',
  group: 'Sources',
  symbol: "<path d='M0 0H1.2M1.2 -1V1M1.7 -0.5V0.5M2.3 -1V1M2.8 -0.5V0.5M2.8 0H4'/><text x='0.6' y='-0.8'>+</text>",
  place: 'top',
  box: (p) => {
    const [w, h] = size(p);
    return [0, -h, w, 0];
  },
  pins: [
    { ...terminalPin('pos', CELL_POS, 'plus (+)', 'red'), does: 'to the + rail' },
    { ...terminalPin('neg', CELL_NEG, 'minus (−)', 'black'), does: 'to the − rail (ground)' },
  ],
  params: {
    cell: { label: 'Cells', options: Object.entries(CELLS).map(([k, c]) => [k, c.name]) },
    count: { label: 'How many in series', options: [[1, '1'], [2, '2'], [3, '3'], [4, '4']] },
  },
  defaults: { cell: 'aa', count: 2 },
  sim: (p) => {
    const c = kind(p);
    const n = count(p);
    return [{ kind: 'battery_pack', pins: ['pos', 'neg'], params: { voltage: n * c.v, rInternal: n * c.r, capacityAh: c.ah, charge: 1 } }];
  },
  label: (p) => `${volts(p)} V (${count(p)} × ${kind(p).name.split(' (')[0]})`,
  flow: { 0: `M${CELL_POS[0]} ${CELL_POS[1]} V-2.6 H${CELL_NEG[0]} V${CELL_NEG[1]}` },
  flow3d: { 0: [[CELL_POS[0], 0.5, DESK + 1.1], [CELL_POS[0], -1, DESK + 1.1], [CELL_NEG[0], -1, DESK + 1.1], [CELL_NEG[0], 0.5, DESK + 1.1]] },
  art: {
    '2d': (p) => {
      const [w, h] = size(p);
      return `<rect x="0" y="${-h}" width="${w}" height="${h}" rx="0.3" fill="#2a2c30" stroke="#000" stroke-width="0.06"/>${panel2d(front(p))}`;
    },
    // A black holder; the cells lie in it from front to back (a coin cell flat in its round holder).
    '3d': (p) => {
      const c = kind(p);
      const [w, h] = size(p);
      if (p.cell === 'coin') {
        return [
          { box: [w, 9, h], at: [w / 2, -4.5, DESK + h / 2], round: 0.3, color: '#1c1c1c' },
          { cyl: [c.d / 2, c.len], at: [w / 2 + 1.5, -4.8, DESK + h + c.len / 2 - 0.4], color: c.color },
          { decal: 'CR2032', size: [4, 1], at: [w / 2 + 1.5, -4.8, DESK + h + c.len - 0.38], color: '#555' },
          { decal: '3V', size: [1.6, 1], at: [w / 2 + 1.5, -6.2, DESK + h + c.len - 0.38], color: '#555' },
          ...panel3d(front(p)),
          riser(w, 9),
        ] satisfies Solid[];
      }
      const n = count(p);
      const depth = c.len + 2;
      const cells: Solid[] = Array.from({ length: n }, (_, k): Solid[] => {
        const x = 1.4 + (c.d + 0.4) * k + c.d / 2;
        const z = DESK + h - c.d / 2 + 0.6;
        return [
          { cyl: [c.d / 2, c.len], at: [x, -1 - depth / 2, z], axis: 'y', color: c.color },
          { cyl: [c.d / 2 + 0.01, c.len * 0.25], at: [x, -1 - depth / 2 - c.len * 0.3, z], axis: 'y', color: c.band },
          { cyl: [c.d / 6, 0.3], at: [x, -1 - depth / 2 + c.len / 2 + 0.1, z], axis: 'y', color: '#c9ccd1' },
        ];
      }).flat();
      return [
        { box: [w, depth, h], at: [w / 2, -depth / 2, DESK + h / 2], round: 0.3, color: '#1c1c1c' },
        ...cells,
        ...panel3d(front(p)),
        riser(w, depth),
      ] satisfies Solid[];
    },
  },
} satisfies PartDef;
