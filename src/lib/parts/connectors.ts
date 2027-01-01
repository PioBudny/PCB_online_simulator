// Parts that only make sense on a printed board: pin headers, screw terminals, a jumper, a test point, a mounting hole
// (connectors-more.ts has the others).
import type { Sym } from '../schematic/symbols';
import { MORE_CONNECTORS, rowFeet } from './connectors-more';
import { METAL, type PartDef, type Solid } from './types';

const BLACK = '#1b1c1f', GOLD = '#d9b44a', GREEN = '#1f8a4c';
const row = (n: number, step = 1) => Array.from({ length: n }, (_, k) => k * step);
const comb = (n: number) => `<path d='${row(n).map((k) => { const y = n === 1 ? 0 : -1.2 + (2.4 * k) / (n - 1); return `M0 ${y.toFixed(2)}H1.6`; }).join('')}'/><rect x='1.6' y='-1.5' width='1.2' height='3' rx='0.2'/>`;

/** Schematic symbol: a box with its pins one below the other on the left. */
const strip = (n: number) => (): Sym => ({
  pins: Object.fromEntries(row(n).map((k) => [`${k + 1}`, [0, 2 * k, -1, 0]])), body: [0.8, -1, 2.6, 2 * n - 1],
  svg: () => `<rect x='0.8' y='-1' width='1.8' height='${2 * n}' rx='0.2'/><path d='${row(n).map((k) => `M0 ${2 * k}H0.8`).join('')}'/>${row(n).map((k) => `<text x='1.7' y='${2 * k + 0.28}' text-anchor='middle'>${k + 1}</text>`).join('')}`,
});
const single = (svg: string) => (): Sym => ({ pins: { p: [0, 0, -1, 0] }, body: [0.6, -0.8, 2.8, 0.8], svg: () => svg });

/** A row of square pins, 2.54 mm apart. */
const header = (n: number) => ({
  type: `header${n}`, ref: 'J', name: n === 1 ? 'Pin header, 1 pin' : `Pin header, ${n} pins`, group: 'Connectors', symbol: comb(n), schematic: strip(n),
  box: [-0.5, -0.5, n - 0.5, 0.5],
  pins: row(n).map((x) => ({ id: `${x + 1}`, x, y: 0, name: `pin ${x + 1}`, does: 'a cable or another board plugs in here', tag: `${x + 1}` })),
  params: {}, defaults: {},
  sim: () => [],
  label: () => `1 × ${n}`,
  feet: rowFeet(n),
  words: ['goldpin', 'listwa', 'connector', 'header'],
  art: {
    '2d': () => `<rect x="-0.48" y="-0.48" width="${n - 0.04}" height="0.96" rx="0.06" fill="${BLACK}"/>${row(n).map((x) => `<rect x="${x - 0.45}" y="-0.45" width="0.9" height="0.9" rx="0.14" fill="#26282c"/><rect x="${x - 0.13}" y="-0.13" width="0.26" height="0.26" fill="${GOLD}"/>`).join('')}`,
    '3d': () => row(n).flatMap((x): Solid[] => [
      { box: [0.97, 0.97, 0.98], at: [x, 0, 0.49], round: 0.12, color: BLACK },
      { box: [0.25, 0.25, 3.6], at: [x, 0, 1.75], color: GOLD },
    ]),
  },
}) satisfies PartDef;

/** Screw terminals, 5.08 mm apart: for the supply and for thick wires. */
const screw = (n: number) => ({
  type: `screw${n}`, ref: 'J', name: `Screw terminal, ${n} wires`, group: 'Connectors', symbol: comb(n), schematic: strip(n),
  box: [-1, -1.7, 2 * n - 1, 1.5],
  pins: row(n, 2).map((x, k) => ({ id: `${k + 1}`, x, y: 0, name: `clamp ${k + 1}`, does: 'a stripped wire goes under the screw', tag: `${k + 1}` })),
  params: {}, defaults: {},
  sim: () => [],
  label: () => '5.08 mm',
  words: ['ark', 'zacisk', 'złącze', 'terminal block'],
  art: {
    '2d': () => `<rect x="-0.98" y="-1.65" width="${2 * n - 0.04}" height="3.1" rx="0.1" fill="${GREEN}" stroke="#0d4f2a" stroke-width="0.06"/><path d="M-0.98 0.95H${2 * n - 1.02}" stroke="#0d4f2a" stroke-width="0.05"/>${row(n, 2).map((x) => `<circle cx="${x}" cy="-0.1" r="0.72" fill="#176b3a"/><circle cx="${x}" cy="-0.1" r="0.58" fill="${METAL}"/><path d="M${x - 0.4} ${-0.5}L${x + 0.4} 0.3" stroke="#6b6f75" stroke-width="0.14"/><rect x="${x - 0.55}" y="1.05" width="1.1" height="0.32" fill="#0b3d20"/>`).join('')}`,
    '3d': () => [
      { box: [2 * n - 0.05, 3.1, 2.6], at: [n - 1, -0.1, 1.3], round: 0.08, color: GREEN },
      { box: [2 * n - 0.05, 1.9, 1.3], at: [n - 1, -0.1, 3.2], round: 0.08, color: GREEN },
      ...row(n, 2).flatMap((x): Solid[] => [
        { cyl: [0.62, 0.06], at: [x, -0.1, 3.87], color: METAL },
        { box: [0.95, 0.05, 0.1], at: [x, -0.1, 3.9], color: '#6b6f75' },
        { box: [1.15, 0.06, 1.2], at: [x, 1.46, 1], color: '#0b3d20' },
      ]),
    ],
  },
}) satisfies PartDef;

export const jumper = {
  type: 'jumper', ref: 'JP', name: 'Jumper', group: 'Connectors',
  symbol: "<path d='M0 0H1.1M2.9 0H4M1.3 -0.5Q2 -1.2 2.7 -0.5'/><circle cx='1.3' cy='0' r='0.2'/><circle cx='2.7' cy='0' r='0.2'/>",
  box: [-0.5, -0.5, 1.5, 0.5],
  pins: [{ id: 'a', x: 0, y: 0, name: 'pin 1', does: 'joined to pin 2 while the cap is on', tag: '1' }, { id: 'b', x: 1, y: 0, name: 'pin 2', does: 'joined to pin 1 while the cap is on', tag: '2' }],
  params: { on: { label: 'Cap', options: [[1, 'on'], [0, 'off']] } }, defaults: { on: 1 },
  press: { param: 'on', mode: 'toggle' },
  sim: (p) => (p.on ? [{ kind: 'resistor', pins: ['a', 'b'], params: { resistance: 0.02 } }] : []),
  label: (p) => (p.on ? 'closed' : 'open'),
  words: ['zworka', 'link'],
  art: {
    '2d': (p) => `<rect x="-0.48" y="-0.48" width="1.96" height="0.96" rx="0.06" fill="${BLACK}"/>${[0, 1].map((x) => `<rect x="${x - 0.13}" y="-0.13" width="0.26" height="0.26" fill="${GOLD}"/>`).join('')}${p.on ? '<rect x="-0.42" y="-0.42" width="1.84" height="0.84" rx="0.1" fill="#1f5fae" stroke="#0e3566" stroke-width="0.05"/><rect x="0.2" y="-0.14" width="0.6" height="0.28" rx="0.06" fill="#0e3566"/>' : ''}`,
    '3d': (p) => [
      ...[0, 1].flatMap((x): Solid[] => [{ box: [0.97, 0.97, 0.98], at: [x, 0, 0.49], round: 0.12, color: BLACK }, { box: [0.25, 0.25, 3.4], at: [x, 0, 1.7], color: GOLD }]),
      ...(p.on ? [{ box: [1.9, 0.9, 2.3], at: [0.5, 0, 2.2], round: 0.08, color: '#1f5fae' } satisfies Solid] : []),
    ],
  },
} satisfies PartDef;

export const testpoint = {
  type: 'testpoint', ref: 'TP', name: 'Test point', group: 'Connectors', only: 'pcb',
  symbol: "<path d='M0 0H1.4'/><circle cx='2' cy='0' r='0.6'/>", schematic: single("<path d='M0 0H1.4'/><circle cx='2' cy='0' r='0.6'/>"),
  box: [-0.4, -0.4, 0.4, 0.4],
  pins: [{ id: 'p', x: 0, y: 0, name: 'loop', does: 'a probe hooks on here', tag: 'TP' }],
  params: {}, defaults: {}, sim: () => [], label: () => '',
  words: ['punkt pomiarowy', 'probe'],
  art: {
    '2d': () => '<circle r="0.4" fill="#d8322a"/><circle r="0.2" fill="#7e1712"/><rect x="-0.36" y="-0.07" width="0.72" height="0.14" rx="0.07" fill="#e9e9e9"/>',
    '3d': () => [{ cyl: [0.4, 0.5], at: [0, 0, 0.25], color: '#d8322a' }, { lead: [[-0.3, 0, 0.4], [-0.3, 0, 1.1], [0, 0, 1.45], [0.3, 0, 1.1], [0.3, 0, 0.4]], color: METAL }],
  },
} satisfies PartDef;

/** For an M3 screw; its copper ring can be connected (usually to ground). */
export const hole = {
  type: 'hole', ref: 'H', name: 'Mounting hole M3', group: 'Connectors', only: 'pcb',
  symbol: "<circle cx='2' cy='0' r='1.2'/><circle cx='2' cy='0' r='0.6'/>", schematic: single("<path d='M0 0H0.8'/><circle cx='2' cy='0' r='1.2'/>"),
  box: [-1.25, -1.25, 1.25, 1.25],
  pins: [{ id: 'p', x: 0, y: 0, name: 'ring', does: 'copper around the hole, often joined to ground', tag: 'M3' }],
  params: {}, defaults: {}, sim: () => [], label: () => 'M3',
  words: ['otwór montażowy', 'screw'],
  art: { '2d': () => '', '3d': () => [] },
} satisfies PartDef;

export const CONNECTORS: PartDef[] = [...[2, 1, 3, 4, 5, 6, 7, 8, 10, 12, 16, 20].map(header), ...[2, 3, 4].map(screw), jumper, testpoint, hole, ...MORE_CONNECTORS];
