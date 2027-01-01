// Connectors made to real drawings: pin headers in two rows, sockets, coaxial ones (SMA, BNC, U.FL), JST XH, the supply jack,
// USB and the 3.5 mm audio jack. Each brings its own pads (`feet`, sizes in mm as in KiCad's library).
import type { Sym } from '../schematic/symbols';
import { topView } from '../pcb/topview';
import { METAL, type Foot, type FootPad, type PartDef, type Solid, type Vec } from './types';

const MM = 1 / 2.54, BLACK = '#1b1c1f', GOLD = '#d9b44a', DARK = '#0c0d0f', WHITE = '#e9e6da', STEEL = '#aeb3b9';
type Look = { round?: number };
/** A box in mm: its middle (x, y), its lowest height z, its sizes. */
const box = (x: number, y: number, z: number, w: number, d: number, h: number, color: string, more: Look = {}): Solid => ({ box: [w * MM, d * MM, h * MM], at: [x * MM, y * MM, (z + h / 2) * MM], color, ...more });
/** A cylinder in mm round an axis through `at`, `from`–`to` along it. */
const tube = (axis: 'x' | 'y' | 'z', r: number, at: [number, number], from: number, to: number, color: string): Solid => {
  const m = (from + to) / 2, c: Vec = axis === 'z' ? [at[0], at[1], m] : axis === 'x' ? [m, at[0], at[1]] : [at[0], m, at[1]];
  return { cyl: [r * MM, (to - from) * MM], at: c.map((v) => v * MM) as Vec, axis, color };
};
const P = 2.54, upTo = (n: number) => Array.from({ length: n }, (_, k) => k);

/** Schematic symbol: a box with the pins on the left, named. */
const block = (pins: [string, string][]) => (): Sym => ({
  pins: Object.fromEntries(pins.map(([id], k) => [id, [0, 2 * k, -1, 0]])), body: [0.8, -1, 4.4, 2 * pins.length - 1],
  svg: () => `<rect x='0.8' y='-1' width='3.6' height='${2 * pins.length}' rx='0.2'/><path d='${pins.map((_, k) => `M0 ${2 * k}H0.8`).join('')}'/>${pins.map(([, name], k) => `<text x='1.1' y='${2 * k + 0.28}'>${name}</text>`).join('')}`,
});
/** Two rows: odd pins on the left, even ones on the right. */
const twin = (n: number) => (): Sym => ({
  pins: Object.fromEntries(upTo(n).map((k) => [`${k + 1}`, k % 2 ? [4, k - 1, 1, 0] : [0, k, -1, 0]])), body: [0.8, -1, 3.2, n - 1],
  svg: () => `<rect x='0.8' y='-1' width='2.4' height='${n}' rx='0.2'/><path d='${upTo(n).map((k) => (k % 2 ? `M4 ${k - 1}H3.2` : `M0 ${k}H0.8`)).join('')}'/>${upTo(n).map((k) => `<text x='${k % 2 ? 2.95 : 1.05}' y='${(k % 2 ? k - 1 : k) + 0.28}'${k % 2 ? " text-anchor='end'" : ''}>${k + 1}</text>`).join('')}`,
});
const comb = (n: number) => `<path d='${upTo(n).map((k) => `M0 ${(n === 1 ? 0 : -1.2 + (2.4 * k) / (n - 1)).toFixed(2)}H1.6`).join('')}'/><rect x='1.6' y='-1.5' width='1.2' height='3' rx='0.2'/>`;

type Pin = { id: string; name: string; does: string; tag: string };
/** A connector from its feet: the pins stand where the first foot has their first pads. */
function made({ label, pins, feet, ...d }: { type: string; name: string; feet: Foot[]; pins: Pin[]; symbol: string; schematic: () => Sym; label: string; words: string[] } & Partial<Pick<PartDef, 'params' | 'defaults' | 'sim'>>): PartDef {
  const [f] = feet, at = (id: string) => f.pads.find((p) => p[0] === id)!, all = f.pads.map(([, x, y, w, h]) => [x - w / 2, y - h / 2, x + w / 2, y + h / 2]);
  const edge = (k: number, pick: (...v: number[]) => number) => pick(...all.map((b) => b[k])) * MM;
  return {
    ref: 'J', group: 'Connectors', params: {}, defaults: {}, sim: () => [], ...d, feet,
    label: (p) => (+p.plugged ? `${p.plugged} V` : label),
    pins: pins.map((p) => ({ ...p, x: at(p.id)[1] * MM, y: at(p.id)[2] * MM })),
    box: [edge(0, Math.min), edge(1, Math.min), edge(2, Math.max), edge(3, Math.max)],
    art: { '2d': (p, v) => topView(f.solids(p, v)), '3d': (p, v) => f.solids(p, v) },
  };
}

// ---- pin headers ----

const GAP = 0.02;
const post = (x: number, y: number, from: number, to: number): Solid => box(x, y, from, 0.64, 0.64, to - from, GOLD);
const round = (k: number, x: number, y: number): FootPad => [`${k + 1}`, x, y, 1.7, 1.7, { drill: 1, shape: k ? 'round' : 'rect' }];
/** The other ways a single row comes: pins to the side, a socket, surface-mount. The straight one is the part's own. */
export const rowFeet = (n: number): Foot[] => {
  const xs = upTo(n).map((k) => k * P), mid = ((n - 1) * P) / 2, pads = xs.map((x, k) => round(k, x, 0));
  return [
    { id: 'angle', name: 'Pins to the side', kicad: `Connector_PinHeader_2.54mm:PinHeader_1x${String(n).padStart(2, '0')}_P2.54mm_Horizontal`, pads, solids: () => xs.flatMap((x) => [box(x, -2.77, 0, P - GAP, 2.54, 2.54, BLACK, { round: 0.1 }), box(x, -1.9, 0.95, 0.64, 4.4, 0.64, GOLD), box(x, -7, 0.95, 0.64, 6, 0.64, GOLD), post(x, 0, 0, 1.5)]) },
    { id: 'socket', name: 'Socket', kicad: `Connector_PinSocket_2.54mm:PinSocket_1x${String(n).padStart(2, '0')}_P2.54mm_Vertical`, pads, solids: () => [box(mid, 0, 0, n * P - GAP, 2.5, 8.5, BLACK), ...xs.map((x) => box(x, 0, 8.45, 0.9, 0.9, 0.1, GOLD)), ...xs.map((x) => box(x, 0, 8.5, 0.6, 0.6, 0.08, DARK))] },
    ...(n > 1 ? [{
      id: 'smd', name: 'SMD pins', kicad: `Connector_PinHeader_2.54mm:PinHeader_1x${String(n).padStart(2, '0')}_P2.54mm_Vertical_SMD_Pin1Left`,
      pads: xs.map((x, k): FootPad => [`${k + 1}`, x - mid, k % 2 ? -1.655 : 1.655, 1, 2.51]),
      solids: () => xs.map((x) => x - mid).flatMap((x, k) => [box(x, 0, 0.3, P - GAP, 2.54, 2.54, BLACK, { round: 0.1 }), post(x, 0, 2.8, 8.8), box(x, k % 2 ? -1.6 : 1.6, 0, 0.64, 2.3, 0.3, GOLD)]),
    } satisfies Foot] : []),
  ];
};

/** Two rows of pins; pin 2 is beside pin 1. */
const dual = (n: number) => {
  const half = n / 2, at = upTo(n).map((k): [number, number] => [(k >> 1) * P, k % 2 ? -P : 0]), pads = at.map(([x, y], k) => round(k, x, y)), mid = ((half - 1) * P) / 2, name = String(half).padStart(2, '0');
  const feet: Foot[] = [
    { id: '', name: 'Straight pins', kicad: `Connector_PinHeader_2.54mm:PinHeader_2x${name}_P2.54mm_Vertical`, pads, solids: () => at.flatMap(([x, y]) => [box(x, y, 0, P - GAP, P - GAP, 2.5, BLACK, { round: 0.1 }), post(x, y, 0, 8.9)]) },
    // Its pin 2 is on the other side of pin 1, so that pin meets pin when it is plugged on a header.
    { id: 'socket', name: 'Socket', kicad: `Connector_PinSocket_2.54mm:PinSocket_2x${name}_P2.54mm_Vertical`, pads: at.map(([x, y], k) => round(k, x, -y)), solids: () => [box(mid, P / 2, 0, half * P - GAP, 5.04, 8.5, BLACK), ...at.flatMap(([x, y]) => [box(x, -y, 8.45, 0.9, 0.9, 0.1, GOLD), box(x, -y, 8.5, 0.6, 0.6, 0.08, DARK)])] },
    ...(n > 4 ? [{ id: 'idc', name: 'Box for a ribbon cable', kicad: `Connector_IDC:IDC-Header_2x${name}_P2.54mm_Vertical`, pads, solids: () => {
      const w = (half - 1) * P + 10.2, d = 8.9, y = -P / 2;
      return [box(mid, y, 0, w, d, 2.4, BLACK), box(mid, y - d / 2 + 0.6, 2.4, w, 1.2, 6.6, BLACK), box(mid - w / 4 - 1.15, y + d / 2 - 0.6, 2.4, w / 2 - 2.3, 1.2, 6.6, BLACK), box(mid + w / 4 + 1.15, y + d / 2 - 0.6, 2.4, w / 2 - 2.3, 1.2, 6.6, BLACK),
        box(mid - w / 2 + 0.6, y, 2.4, 1.2, d - 2.4, 6.6, BLACK), box(mid + w / 2 - 0.6, y, 2.4, 1.2, d - 2.4, 6.6, BLACK), ...at.map(([x, q]) => post(x, q, 2.3, 8.6))];
    } } satisfies Foot] : []),
  ];
  return made({
    type: `dual${n}`, name: `Pin header 2 × ${half}`, feet, symbol: "<path d='M0 -1H1.2M0 0H1.2M0 1H1.2M2.8 -1H4M2.8 0H4M2.8 1H4'/><rect x='1.2' y='-1.5' width='1.6' height='3' rx='0.2'/>", schematic: twin(n), label: `2 × ${half}`,
    words: ['goldpin', 'listwa dwurzędowa', 'IDC', 'header', 'connector'], pins: upTo(n).map((k) => ({ id: `${k + 1}`, name: `pin ${k + 1}`, does: 'a cable or another board plugs in here', tag: `${k + 1}` })),
  });
};

// ---- coaxial ----

const COAX: Pin[] = [{ id: 'c', name: 'center contact', does: 'the signal', tag: 'C' }, { id: 's', name: 'shield', does: 'the ground around the signal', tag: 'S' }];
const coaxSym = (): Sym => ({ pins: { c: [0, 0, -1, 0], s: [2, 2, 0, 1] }, body: [0.8, -1.2, 3.2, 1.2], svg: () => "<circle cx='2' cy='0' r='1.2'/><circle cx='2' cy='0' r='0.35'/><path d='M0 0H1.65M2 1.2V2'/>" });
const COAX_ICON = "<circle cx='2' cy='0' r='1.1'/><circle cx='2' cy='0' r='0.35'/><path d='M0 0H1.65M2 1.1V1.5'/>";
const ring = (r: number, w: number, drill: number): FootPad[] => [[-r, -r], [-r, r], [r, -r], [r, r]].map(([x, y]): FootPad => ['s', x, y, w, w, { drill, shape: 'round' }]);
/** The open end of a coaxial socket: its rim, the insulation and the contact in the middle. */
const mouth = (axis: 'x' | 'y' | 'z', at: [number, number], end: number, dir: 1 | -1, r: [number, number, number], metal: string): Solid[] => {
  const t = (radius: number, a: number, b: number, color: string) => tube(axis, radius, at, Math.min(end + dir * a, end + dir * b), Math.max(end + dir * a, end + dir * b), color);
  return [t(r[0], 0, 0.04, DARK), t(r[1], 0.04, 0.08, WHITE), t(r[2], 0.08, 0.12, metal === GOLD ? DARK : GOLD)];
};
const coax = (type: string, name: string, feet: Foot[], label: string, words: string[]) => made({ type, name, feet, symbol: COAX_ICON, schematic: coaxSym, label, words: ['coaxial', 'koncentryczne', 'RF', 'antena', '50 Ω', ...words], pins: COAX });

const sma = coax('sma', 'SMA connector', [
  { id: '', name: 'Vertical', kicad: 'Connector_Coaxial:SMA_Amphenol_901-144_Vertical', pads: [['c', 0, 0, 2.05, 2.05, { drill: 1.5, shape: 'round' }], ...ring(2.54, 2.25, 1.7)],
    solids: () => [box(0, 0, 0, 6.35, 6.35, 1.7, GOLD), tube('z', 2.7, [0, 0], 1.7, 3.2, GOLD), tube('z', 3.1, [0, 0], 3.2, 9.5, GOLD), ...mouth('z', [0, 0], 9.5, 1, [2.4, 2.1, 0.6], GOLD)] },
  { id: 'side', name: 'To the side', kicad: 'Connector_Coaxial:SMA_Amphenol_901-143_Horizontal', pads: [['c', 0, 0, 2.2, 2.2, { drill: 1.5, shape: 'round' }], ...ring(2.54, 2.4, 1.7)],
    solids: () => [box(0, 0, 0, 7, 7, 6.6, GOLD), tube('y', 2.7, [0, 3.3], -4.6, -3.5, GOLD), tube('y', 3.1, [0, 3.3], -11.4, -4.6, GOLD), ...mouth('y', [0, 3.3], -11.4, -1, [2.4, 2.1, 0.6], GOLD)] },
  { id: 'edge', name: 'At the edge of the board', kicad: 'Connector_Coaxial:SMA_Samtec_SMA-J-P-H-ST-EM1_EdgeMount', pads: [['c', 0, 0, 3.2, 1.27], ...[-2.825, 2.825].flatMap((y): FootPad[] => [['s', -0.25, y, 3.7, 1.35], ['s', -0.25, y, 3.7, 1.35, { far: true }]])],
    solids: () => [box(2.85, 0, -3.97, 1.7, 6.35, 6.35, GOLD), ...[-2.7, 2.7].flatMap((y) => [box(0, y, 0, 4, 0.95, 0.9, GOLD), box(0, y, -2.5, 4, 0.95, 0.9, GOLD)]), box(0.2, 0, 0, 3.6, 0.6, 0.5, GOLD), tube('x', 2.7, [0, -0.8], 3.7, 5, GOLD), tube('x', 3.1, [0, -0.8], 5, 11.6, GOLD), ...mouth('x', [0, -0.8], 11.6, 1, [2.4, 2.1, 0.6], GOLD)] },
], '50 Ω', ['SMA']);

const bnc = coax('bnc', 'BNC connector', [
  { id: '', name: 'To the side', kicad: 'Connector_Coaxial:BNC_Amphenol_B6252HB-NPP3G-50_Horizontal', pads: [['c', 0, 0, 1.6, 2.5, { drill: 0.89, shape: 'oval' }], ['s', -2.54, 0, 1.6, 2.5, { drill: 0.89, shape: 'oval' }], ['s', -5.08, -5.08, 3.5, 7, { drill: 2.01, shape: 'oval' }], ['s', 5.08, -5.08, 3.5, 7, { drill: 2.01, shape: 'oval' }]],
    solids: () => [box(0, -4.9, 0, 14.5, 14, 14.2, BLACK, { round: 0.15 }), tube('y', 6.2, [0, 7.4], -14.6, -11.9, STEEL), tube('y', 4.8, [0, 7.4], -25, -14.6, METAL), box(5.2, -21.5, 6.5, 1.6, 1.8, 1.8, METAL), box(-5.2, -21.5, 6.5, 1.6, 1.8, 1.8, METAL), ...mouth('y', [0, 7.4], -25, -1, [4.1, 2.4, 0.7], METAL)] },
  { id: 'up', name: 'Vertical', kicad: 'Connector_Coaxial:BNC_TEConnectivity_1478204_Vertical', pads: [['c', 0, 0, 3, 3, { drill: 1.27, shape: 'round' }], ...ring(3.175, 3, 1.524)],
    solids: () => [box(0, 0, 0, 9.8, 9.8, 4.5, METAL), tube('z', 4.8, [0, 0], 4.5, 15.5, METAL), box(5.2, 0, 10.5, 1.6, 1.8, 1.8, METAL), box(-5.2, 0, 10.5, 1.6, 1.8, 1.8, METAL), ...mouth('z', [0, 0], 15.5, 1, [4.1, 2.4, 0.7], METAL)] },
], '50 Ω', ['BNC', 'oscyloskop']);

const ufl = coax('ufl', 'U.FL connector', [
  { id: '', name: 'Surface-mount', kicad: 'Connector_Coaxial:U.FL_Hirose_U.FL-R-SMT-1_Vertical', pads: [['c', -1.525, 0, 1.05, 1], ['s', 0, -1.475, 2.2, 1.05], ['s', 0, 1.475, 2.2, 1.05]],
    solids: () => [box(0, 0, 0, 2.6, 2.6, 0.35, WHITE), box(0, 0, 0, 1.9, 3.1, 0.2, GOLD), box(-1.5, 0, 0, 0.6, 0.6, 0.15, GOLD), tube('z', 1, [0, 0], 0.35, 1.25, GOLD), ...mouth('z', [0, 0], 1.25, 1, [0.8, 0.5, 0.2], GOLD)] },
], '50 Ω', ['U.FL', 'IPEX', 'WiFi']);

// ---- cables of devices ----

const xh = (n: number) => made({
  type: `xh${n}`, name: `JST XH connector 1 × ${n}`, symbol: comb(n), schematic: block(upTo(n).map((k) => [`${k + 1}`, `${k + 1}`])), label: '2.5 mm', words: ['JST', 'XH', 'akumulator', 'battery', 'złącze'],
  pins: upTo(n).map((k) => ({ id: `${k + 1}`, name: `pin ${k + 1}`, does: 'a wire of the cable', tag: `${k + 1}` })),
  feet: [{ id: '', name: 'Vertical', kicad: `Connector_JST:JST_XH_B${n}B-XH-A_1x${String(n).padStart(2, '0')}_P2.50mm_Vertical`, pads: upTo(n).map((k): FootPad => [`${k + 1}`, 2.5 * k, 0, 1.7, n > 2 ? 1.95 : 2, { drill: n > 2 ? 0.95 : 1, shape: k ? 'oval' : 'rect' }]),
    solids: () => { const w = (n - 1) * 2.5 + 4.9, m = ((n - 1) * 2.5) / 2; return [box(m, 0.525, 0, w, 5.75, 1.6, WHITE), box(m, 2.9, 1.6, w, 1, 5.4, WHITE), box(m, -1.95, 1.6, w, 0.8, 5.4, WHITE), ...[-1, 1].map((s) => box(m + s * (w / 2 - 0.4), 0.43, 1.6, 0.8, 3.95, 5.4, WHITE)), ...upTo(n).map((k) => post(2.5 * k, 0, 1.5, 5.5))]; } }],
});

/** What is plugged in: nothing, or a supply of some volts. */
const plugged = (volts: number[], limit: number, plus: string, minus: string): Pick<PartDef, 'params' | 'defaults' | 'sim'> => ({
  params: { plugged: { label: 'Plugged in', options: [[0, 'nothing'], ...volts.map((v): [number, string] => [v, `${v} V supply`])] } }, defaults: { plugged: 0 },
  sim: (p) => (+p.plugged ? [{ kind: 'bench_psu', pins: [plus, minus], params: { voltage: +p.plugged, iLimit: limit } }] : []),
});
const dcjack = made({
  type: 'dcjack', name: 'DC supply jack', symbol: "<path d='M0 -0.8H2.6M0 0.8H1.4L1.8 0.3L2.2 0.8'/><rect x='2.6' y='-1.1' width='1' height='0.6'/>", label: '5.5 × 2.1 mm', words: ['zasilanie', 'gniazdo zasilania', 'barrel jack', '5.5/2.1'], ...plugged([5, 9, 12], 2, '1', '2'),
  schematic: block([['1', '+'], ['2', '−'], ['3', 'SW']]),
  pins: [{ id: '1', name: 'plus (+, the pin inside)', does: 'the supply voltage', tag: '+' }, { id: '2', name: 'minus (−, the sleeve)', does: 'ground', tag: '−' }, { id: '3', name: 'switch contact', does: 'joined to minus while no plug is in', tag: 'SW' }],
  feet: [{ id: '', name: 'To the side', kicad: 'Connector_BarrelJack:BarrelJack_Horizontal', pads: [['1', 0, 0, 3.5, 3.5, { drill: 1, slot: 2, tall: true, shape: 'rect' }], ['2', -6, 0, 3, 3.5, { drill: 1, slot: 2, shape: 'oval' }], ['3', -3, 4.7, 3.5, 3, { drill: 1, slot: 2, shape: 'oval' }]],
    solids: () => [box(-6.45, 0, 0, 14.4, 9, 6.2, BLACK), tube('x', 4.5, [0, 6.3], -13.6, 0.7, BLACK), tube('x', 3.1, [0, 6.3], -13.65, -13.6, DARK), tube('x', 1.05, [0, 6.3], -13.75, -13.65, METAL)] }],
});
const USB = (type: string, name: string, pins: Pin[], feet: Foot[], words: string[], row: string[][]): PartDef => made({
  type, name, pins, feet, label: 'USB', words: ['USB', 'zasilanie', ...words], schematic: block(row as [string, string][]), ...plugged([5], 1.5, 'vbus', 'gnd'),
  symbol: "<path d='M0 0H1.2M2 0m-0.9 0a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0 -1.8 0M2 0.9V1.5'/><path d='M2 0.5V-0.5M1.7 -0.2L2 -0.5L2.3 -0.2'/>",
});
const V5 = { id: 'vbus', name: 'VBUS', does: '+5 V from the cable', tag: '5V' }, G = { id: 'gnd', name: 'GND', does: 'ground', tag: 'G' }, SH = { id: 'sh', name: 'shield', does: 'the metal shell, often joined to ground', tag: 'SH' };
const DATA = [{ id: 'dm', name: 'D−', does: 'data, as a pair with D+', tag: 'D−' }, { id: 'dp', name: 'D+', does: 'data, as a pair with D−', tag: 'D+' }];
const CC = (k: number) => ({ id: `cc${k}`, name: `CC${k}`, does: '5.1 kΩ to ground asks the charger for 5 V', tag: `CC${k}` });
const shell = (x: number, y: number, w: number, h: number, slot: number): FootPad => ['sh', x, y, w, h, { drill: 0.6, slot, shape: 'oval' }];
const usbc = USB('usbc', 'USB-C connector (power)', [V5, G, CC(1), CC(2), SH], [
  { id: '', name: 'Surface-mount', kicad: 'Connector_USB:USB_C_Receptacle_GCT_USB4125-xx-x_6P_TopMnt_Horizontal', numbers: ['A9', 'B9', 'A12', 'B12', 'A5', 'B5', 'SH', 'SH', 'SH', 'SH'],
    pads: [['vbus', 1.52, -3.08, 0.76, 1.2], ['vbus', -1.52, -3.08, 0.76, 1.2], ['gnd', 2.75, -3.08, 0.8, 1.2], ['gnd', -2.75, -3.08, 0.8, 1.2], ['cc1', -0.5, -3.08, 0.7, 1.2], ['cc2', 0.5, -3.08, 0.7, 1.2], ...[[-4.32, -3], [-4.32, 0.8], [4.32, -3], [4.32, 0.8]].map(([x, y]) => shell(x, y, 1.1, 1.7, 0.6))],
    solids: () => [box(0, 0, 0.1, 8.94, 6.8, 3.16, STEEL, { round: 0.35 }), box(0, 3.42, 0.55, 8.3, 0.06, 2.25, DARK), box(0, 3.46, 1.33, 6.7, 0.06, 0.7, BLACK), ...[-2.75, -1.52, -0.5, 0.5, 1.52, 2.75].map((x) => box(x, -3.3, 0, 0.5, 0.8, 0.2, GOLD))] },
], ['USB-C', 'Type-C'], [['vbus', 'VBUS'], ['cc1', 'CC1'], ['cc2', 'CC2'], ['gnd', 'GND'], ['sh', 'SH']]);
const micro = USB('usbmicro', 'Micro USB connector', [V5, ...DATA, { id: 'id', name: 'ID', does: 'left free in a device', tag: 'ID' }, G, SH], [
  { id: '', name: 'Surface-mount', kicad: 'Connector_USB:USB_Micro-B_Molex-105017-0001', numbers: ['1', '2', '3', '4', '5', ...upTo(8).map(() => 'SH')],
    pads: [...['vbus', 'dm', 'dp', 'id', 'gnd'].map((id, k): FootPad => [id, (k - 2) * 0.65, -1.4625, 0.4, 1.35]), shell(-3.5, 1.2375, 1.2, 1.9, 0.7), ['sh', -2.9, 1.2375, 1.2, 1.9], ['sh', -2.5, -1.4625, 1.45, 1.45, { drill: 0.85, shape: 'round' }], ['sh', -1, 1.2375, 1.5, 1.9], ['sh', 1, 1.2375, 1.5, 1.9], ['sh', 2.5, -1.4625, 1.45, 1.45, { drill: 0.85, shape: 'round' }], ['sh', 2.9, 1.2375, 1.2, 1.9], shell(3.5, 1.2375, 1.2, 1.9, 0.7)],
    solids: () => [box(0, 0.6, 0.1, 7.5, 5, 2.5, STEEL, { round: 0.2 }), box(0, 3.12, 0.55, 6.6, 0.06, 1.6, DARK), box(0, 3.16, 1.3, 4, 0.06, 0.5, BLACK)] },
], ['micro USB'], [['vbus', 'VBUS'], ['dm', 'D−'], ['dp', 'D+'], ['id', 'ID'], ['gnd', 'GND'], ['sh', 'SH']]);
const usbb = USB('usbb', 'USB-B connector', [V5, ...DATA, G, SH], [
  { id: '', name: 'To the side', kicad: 'Connector_USB:USB_B_Lumberg_2411_02_Horizontal', numbers: ['1', '2', '3', '4', 'SH', 'SH'],
    pads: [['vbus', 0, 0, 1.6, 1.6, { drill: 0.95, shape: 'rect' }], ['dm', 0, 2.5, 1.6, 1.6, { drill: 0.95, shape: 'round' }], ['dp', 2, 2.5, 1.6, 1.6, { drill: 0.95, shape: 'round' }], ['gnd', 2, 0, 1.6, 1.6, { drill: 0.95, shape: 'round' }], ['sh', 4.86, -4.75, 4, 4, { drill: 2.3, shape: 'round' }], ['sh', 4.86, 7.25, 4, 4, { drill: 2.3, shape: 'round' }]],
    solids: () => [box(6.96, 1.25, 0.1, 16.4, 12, 10.8, STEEL, { round: 0.1 }), box(15.18, 1.25, 1.4, 0.06, 8.4, 7.8, DARK), box(15.22, 1.25, 3.6, 0.06, 5.4, 3.2, WHITE)] },
], ['USB-B', 'drukarka'], [['vbus', 'VBUS'], ['dm', 'D−'], ['dp', 'D+'], ['gnd', 'GND'], ['sh', 'SH']]);

const audio = made({
  type: 'audio', name: 'Audio jack 3.5 mm', label: '3.5 mm', words: ['jack', 'mini jack', 'słuchawki', 'headphones', 'PJ398SM'], symbol: "<path d='M0 -0.8H1.6L2 -0.3L2.4 -0.8M0 0.8H3.2V-1'/><rect x='3' y='-1.4' width='0.5' height='2.4'/>",
  schematic: block([['t', 'T'], ['tn', 'TN'], ['s', 'S']]),
  pins: [{ id: 's', name: 'sleeve of the plug', does: 'ground', tag: 'S' }, { id: 't', name: 'tip of the plug', does: 'the signal', tag: 'T' }, { id: 'tn', name: 'switch contact', does: 'joined to the tip while no plug is in', tag: 'TN' }],
  feet: [{ id: '', name: 'Vertical', kicad: 'Connector_Audio:Jack_3.5mm_QingPu_WQP-PJ398SM_Vertical_CircularHoles', numbers: ['S', 'T', 'TN'], pads: [['s', 0, 0, 1.93, 1.83, { drill: 1.22, shape: 'rect' }], ['t', 0, 11.4, 2.13, 2.13, { drill: 1.43, shape: 'round' }], ['tn', 0, 3.1, 2.13, 2.13, { drill: 1.42, shape: 'round' }]],
    solids: () => [box(0, 7.2, 0, 9, 10.5, 9, BLACK), tube('z', 3, [0, 6.48], 9, 13.5, METAL), tube('z', 1.8, [0, 6.48], 13.5, 13.55, DARK), box(0, 0, 0, 1, 0.3, 7, METAL), box(0, 1, 6.7, 1.4, 2, 0.3, METAL)] }],
});

export const MORE_CONNECTORS: PartDef[] = [...[4, 6, 8, 10, 16, 20, 40].map(dual), sma, bnc, ufl, ...[2, 3, 4, 5, 6].map(xh), dcjack, usbc, micro, usbb, audio];
