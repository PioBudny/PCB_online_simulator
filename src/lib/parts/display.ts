// Display modules: character LCDs (HD44780), wired pin by pin or with an I²C backpack, and SSD1306 OLEDs. Their
// electronics are in ../displays.ts; here are their connections and how they look. Sizes from the makers' drawings.
import { LcdI2cModule, LcdModule, OledModule, type Screen } from '../displays';
import { copper2d, copper3d, once } from './copper';
import { letter } from './font';
import { modelParam, withModels, type Model } from './models';
import { METAL, leg, type Params, type PartDef, type SimElement, type Solid, type View } from './types';

const MM = 1 / 2.54;
const GOLD = '#d8b45a', BLACK = '#141416';
type Rect = [x: number, y: number, w: number, h: number];

/** A character LCD (mm, from the board's top left corner): the board, the first pin, the metal frame, the window in it,
 *  the first character and the distances between characters. */
type Glass = { cols: number; rows: number; board: [number, number]; pin: [number, number]; frame: Rect; window: Rect; first: [number, number]; pitch: [number, number]; dot: [number, number]; screws: number };
const GLASS: Record<string, Glass> = {
  LCD1602: { cols: 16, rows: 2, board: [80, 36], pin: [8, 2.5], frame: [4.4, 5.6, 71.2, 25.2], window: [7.75, 11, 64.5, 14.5], first: [11.9, 12.5], pitch: [3.55, 5.94], dot: [0.6, 0.7], screws: 2.5 },
  LCD2004: { cols: 20, rows: 4, board: [98, 60], pin: [10, 2.5], frame: [0.7, 10, 96.6, 40], window: [10.5, 17.2, 77, 25.6], first: [13.8, 19.6], pitch: [3.55, 5.35], dot: [0.6, 0.6], screws: 2.5 },
};
const LCD_MODELS = (wires: string, omits: string[]): Model[] => [
  { id: 'LCD1602', name: 'LCD1602', aka: ['HD44780', '1602A', '16x2', 'QC1602A'], fidelity: 'datasheet', about: '2 rows of 16 characters', pkg: `80 × 36 mm, ${wires}`, values: '5 V, HD44780 controller', omits },
  { id: 'LCD2004', name: 'LCD2004', aka: ['HD44780', '2004A', '20x4'], fidelity: 'datasheet', about: '4 rows of 20 characters', pkg: `98 × 60 mm, ${wires}`, values: '5 V, HD44780 controller', omits },
];
const glassOf = (p: Params) => GLASS[String(p.model)] ?? GLASS.LCD1602;

/** Colors of the glass without and with its light, and of the dots. */
const TINTS: Record<string, { dark: number[]; lit: number[]; ink: [number[], number[]] }> = {
  blue: { dark: [16, 26, 66], lit: [28, 66, 214], ink: [[70, 84, 130], [236, 243, 255]] },
  green: { dark: [92, 112, 48], lit: [158, 204, 44], ink: [[34, 44, 22], [24, 34, 10]] },
};
const mix = (a: number[], b: number[], t: number) => `rgb(${a.map((x, k) => Math.round(x + (b[k] - x) * t)).join(',')})`;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const TINT = { label: 'Color', options: [['blue', 'white on blue'], ['green', 'black on green']] as [string, string][] };

/** What to draw on the glass: how strong the program's dots and all the other dots are, the light, the dots. */
type Glow = { id: string; ink: number; rest: number; light: number; tint: string; dots: Uint8Array[] };
/** `volts`: across the glass (VDD − V0): it sets the contrast. */
function glowOf(s: Screen | undefined, g: Glass, volts: number, light: number, tint: string): Glow {
  const [ink, rest] = [clamp((volts - 2.7) / 1.2), 0.6 * clamp((volts - 4.4) / 1.4)].map((x) => Math.round(x * 20) / 20);
  light = Math.round(light * 20) / 20;
  const beat = s?.kind === 'lcd' && s.blink && s.cursor >= 0 && Math.floor(Date.now() / 400) % 2 === 0;
  const n = g.cols * g.rows;
  const dots = Array.from({ length: n }, (_, k) => {
    const c = new Uint8Array(8);
    if (s?.kind !== 'lcd') return c;
    if (s.raw) return k < g.cols && volts > 1 ? c.fill(31) : c;
    if (!s.on) return c;
    const code = s.cells[k];
    if (code < 16) c.set(s.own.slice((code & 7) * 8, (code & 7) * 8 + 8));
    else {
      const col = letter(code);
      for (let y = 0; y < 8; y++) c[y] = col.reduce((v, bits, x) => v | (((bits >> y) & 1) << (4 - x)), 0);
    }
    if (k === s.cursor && beat) c.fill(31);
    else if (k === s.cursor && s.line) c[7] = 31;
    return c;
  });
  return { id: `${s?.id}.${ink}.${rest}.${light}.${tint}.${+beat}`, ink, rest, light, tint, dots };
}
/** Each dot of the glass as a rectangle (mm): the lit ones or the others. */
function dotRects(g: Glass, w: Glow, on: boolean): Rect[] {
  const out: Rect[] = [];
  w.dots.forEach((c, k) => {
    const x0 = g.first[0] + (k % g.cols) * g.pitch[0], y0 = g.first[1] + Math.floor(k / g.cols) * g.pitch[1];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 5; x++)
      if (!!((c[y] >> (4 - x)) & 1) === on) out.push([x0 + x * g.dot[0], y0 + y * g.dot[1], g.dot[0] - 0.05, g.dot[1] - 0.05]);
  });
  return out;
}
/** The window as layers: [color, opacity, rectangles in mm]. */
function glassLayers(g: Glass, w: Glow): [string, number, Rect[]][] {
  const t = TINTS[w.tint] ?? TINTS.blue;
  const ink = mix(t.ink[0], t.ink[1], w.light);
  return [
    [mix(t.dark, t.lit, w.light), 1, [g.window]],
    ...(w.rest ? [[ink, w.rest, dotRects(g, w, false)] as [string, number, Rect[]]] : []),
    ...(w.ink ? [[ink, w.ink, dotRects(g, w, true)] as [string, number, Rect[]]] : []),
  ];
}
const n2 = (x: number) => +x.toFixed(2);
const svgRects = (r: Rect[]) => r.map(([x, y, w, h]) => `M${n2(x)} ${n2(y)}h${n2(w)}v${n2(h)}h${n2(-w)}z`).join('');
/** The last drawing of each kind of picture: most frames show the same one. */
const drawn = new Map<string, string>();
function cached(id: string, make: () => string) {
  let s = drawn.get(id);
  if (s === undefined) {
    if (drawn.size > 60) drawn.clear();
    drawn.set(id, (s = make()));
  }
  return s;
}
const lcdSvg = (g: Glass, w: Glow) => cached(`${g.cols}|${w.id}|${w.dots.map((d) => d.join()).join('|')}`, () =>
  glassLayers(g, w).map(([c, o, r]) => `<path d="${svgRects(r)}" fill="${c}"${o < 1 ? ` fill-opacity="${n2(o)}"` : ''}/>`).join(''));

/** Where the board's corner is (pitches), and the drawing of everything on it. */
type At = [number, number];
export const place = ([x, y]: At, [a, b, w, h]: Rect): Rect => [x + a * MM, y + b * MM, w * MM, h * MM];
/** The board's copper: from the pins along its top edge to the frame, which covers the rest. */
const [lcdPlain, lcdBus] = [(g: Glass) => cornerOf(g), (g: Glass) => lcdCorner(g)].map((corner) => once((g: Glass) => {
  const at = corner(g);
  const area = place(at, [0, 0, ...g.board]), frame = place(at, g.frame);
  return {
    area, color: '#1f6b3a', bare: true, within: [area[0], area[1], area[2], frame[1] - area[1] + 1.2],
    pins: LCD_PINS.map(([, tag], x) => ({ x: n2(at[0] + g.pin[0] * MM + x), y: n2(at[1] + g.pin[1] * MM), tag })),
    bodies: [[n2(at[0] + g.pin[0] * MM - 0.75), frame[1], 16.5, 4]],
    keep: [g.screws, g.board[0] - g.screws].map((x) => ({ x: at[0] + x * MM, y: at[1] + g.screws * MM, w: 1.5, h: 1.5, round: true, through: true })),
  };
}));
const lcdCopper = (g: Glass, at: At) => (at[0] === LEFT ? lcdBus : lcdPlain)(g);
function lcd2d(g: Glass, at: At, w: Glow) {
  const [bw, bh] = g.board, [fx, fy, fw, fh] = g.frame, [wx, wy, ww, wh] = g.window;
  const t = `<g transform="translate(${n2(at[0])} ${n2(at[1])}) scale(${MM})">`;
  return `${t}<rect width="${bw}" height="${bh}" rx="0.8" fill="#1f6b3a" stroke="#0f3f20" stroke-width="0.2"/></g>${copper2d(lcdCopper(g, at))}${t}
    ${[[g.screws, g.screws], [bw - g.screws, g.screws], [g.screws, bh - g.screws], [bw - g.screws, bh - g.screws]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.5" fill="#e8e8e8" stroke="${GOLD}" stroke-width="0.6"/>`).join('')}
    <rect x="${fx}" y="${fy}" width="${fw}" height="${fh}" rx="0.8" fill="#26272a" stroke="#000" stroke-width="0.2"/>
    <rect x="${wx - 0.7}" y="${wy - 0.7}" width="${ww + 1.4}" height="${wh + 1.4}" rx="0.6" fill="#0b0b0d"/>
    ${lcdSvg(g, w)}</g>`;
}
export function picture(area: Rect, scale: number, id: string, layers: () => [string, number, Rect[]][]) {
  return {
    id, px: [Math.round(area[2] * scale), Math.round(area[3] * scale)] as [number, number],
    draw(c: CanvasRenderingContext2D) {
      c.setTransform(scale, 0, 0, scale, -area[0] * scale, -area[1] * scale);
      for (const [color, alpha, rects] of layers()) {
        c.fillStyle = color;
        c.globalAlpha = alpha;
        for (const r of rects) c.fillRect(...r);
      }
      c.globalAlpha = 1;
    },
  };
}
/** A flat box: a rectangle of the board from height `z0` to `z1`. */
export const slab = ([x, y, w, h]: Rect, z0: number, z1: number, color: string, round?: number): Solid => ({ box: [w, h, z1 - z0], at: [x + w / 2, y + h / 2, (z0 + z1) / 2], color, ...(round && { round }) });
function lcd3d(g: Glass, at: At, w: Glow, z: number): Solid[] {
  const top = z + 0.63, lid = top + 2.8;
  const [x, y, ww, wh] = place(at, g.window);
  const [bw, bh] = g.board;
  return [
    copper3d(lcdCopper(g, at), z, top),
    slab(place(at, g.frame), top, lid, '#26272a', 0.12),
    slab(place(at, [g.window[0] - 0.7, g.window[1] - 0.7, g.window[2] + 1.4, g.window[3] + 1.4]), lid, lid + 0.02, '#0b0b0d'),
    ...[[g.screws, g.screws], [bw - g.screws, g.screws], [g.screws, bh - g.screws], [bw - g.screws, bh - g.screws]]
      .map(([a, b]): Solid => ({ cyl: [0.7, 0.02], at: [at[0] + a * MM, at[1] + b * MM, top + 0.01], color: GOLD })),
    { decal: '', size: [ww, wh], at: [x + ww / 2, y + wh / 2, lid + 0.03], color: '#fff', glow: 0.75 * w.light, picture: picture(g.window, 10, `${w.id}|${w.dots.map((d) => d.join()).join('|')}`, () => glassLayers(g, w)) },
  ];
}
/** The screen alone, for the part window (viewBox 0 0 100 70). */
export const panelOf = ([x, y, w, h]: Rect, svg: string) => {
  const k = 100 / w;
  return `<g transform="translate(0 ${n2((70 - h * k) / 2)}) scale(${n2(k)}) translate(${-x} ${-y})">${svg}</g>`;
};
const LCD_ICON = "<rect x='0.4' y='-1.1' width='3.2' height='2.2' rx='0.12'/><rect x='0.8' y='-0.65' width='2.4' height='1.3'/><path d='M1.1 -0.2H1.5M1.8 -0.2H2.2M2.5 -0.2H2.9M1.1 0.25H1.5M1.8 0.25H2.2'/>";
export const OLED_ICON = "<rect x='0.7' y='-1.25' width='2.6' height='2.5' rx='0.12'/><rect x='0.9' y='-0.5' width='2.2' height='1.2'/><path d='M1.55 -0.9H1.65M1.85 -0.9H1.95M2.15 -0.9H2.25M2.45 -0.9H2.55M1.2 0.4L1.6 -0.1L2 0.3L2.7 -0.2'/>";

// ---- Character LCD, wired pin by pin ----

const LCD_PINS: [id: string, tag: string, name: string, does: string][] = [
  ['vss', 'VSS', 'VSS', 'ground (−)'], ['vdd', 'VDD', 'VDD', 'to +5 V'], ['vo', 'V0', 'V0 (contrast)', 'to a 10 kΩ potentiometer between +5 V and −, or through 1 kΩ to −'],
  ['rs', 'RS', 'RS', 'high: characters, low: commands'], ['rw', 'RW', 'R/W', 'to −: the program only writes'], ['e', 'E', 'E', 'the display reads its inputs when this falls'],
  ...[0, 1, 2, 3].map((k): [string, string, string, string] => [`d${k}`, `D${k}`, `D${k}`, 'data, unused with 4 data wires']),
  ...[4, 5, 6, 7].map((k): [string, string, string, string] => [`d${k}`, `D${k}`, `D${k}`, 'data']),
  ['a', 'A', 'A (backlight +)', 'to +5 V (the module has its resistor)'], ['k', 'K', 'K (backlight −)', 'ground (−)'],
];
const cornerOf = (g: Glass): At => [-g.pin[0] * MM, -g.pin[1] * MM];
/** Voltage across the glass and brightness of the backlight (its LED is the third element). */
const lcdGlow = (p: Params, v: View) => glowOf(v.screen, glassOf(p), (v.v.vdd ?? 0) - (v.v.vo ?? 0), Math.sqrt(clamp((v.i[2] ?? 0) / 0.012)), String(p.color));

export const lcd = withModels({
  type: 'lcd',
  name: 'Character LCD',
  words: ['lcd', 'hd44780', 'display', 'wyświetlacz', 'ciekłokrystaliczny', 'tekst', 'Anzeige', 'afficheur', 'pantalla', 'schermo'],
  group: 'Outputs',
  symbol: LCD_ICON,
  pins: LCD_PINS.map(([id, tag, name, does], x) => ({ id, x, y: 0, name, does, tag })),
  models: LCD_MODELS('16 pins', ['the busy flag (reading from the display)', 'the time an instruction takes']),
  params: { model: modelParam(LCD_MODELS('', [])), color: TINT },
  defaults: { model: 'LCD1602', color: 'blue' },
  // The controller's supply, its resistor ladder from VDD to V0, the backlight with the module's resistor, and the
  // controller's weak pull-ups.
  sim: (): SimElement[] => [
    { kind: 'resistor', pins: ['vdd', 'vss'], params: { resistance: 4000 } },
    { kind: 'resistor', pins: ['vdd', 'vo'], params: { resistance: 11000 } },
    { kind: 'led', pins: ['a', '~light'], params: { color: 'white', vf: 3 } },
    { kind: 'resistor', pins: ['~light', 'k'], params: { resistance: 150 } },
    ...['rs', 'rw', 'd0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'].map((id): SimElement => ({ kind: 'resistor', pins: ['vdd', id], params: { resistance: 47000 } })),
    { kind: 'resistor', pins: ['e', 'vss'], params: { resistance: 1e6 } },
  ],
  module: { key: (p) => String(p.model), make: (p) => new LcdModule(glassOf(p).cols, glassOf(p).rows), supply: ['vdd', 'vss'] },
  label: (p) => String(p.model),
  box: (p) => {
    const g = glassOf(p), [x, y] = cornerOf(g);
    return [x, y, x + g.board[0] * MM, y + g.board[1] * MM];
  },
  printedPins: true,
  panel: (p, v) => panelOf(glassOf(p).window, lcdSvg(glassOf(p), lcdGlow(p, v))),
  art: {
    '2d': (p, v) => lcd2d(glassOf(p), cornerOf(glassOf(p)), lcdGlow(p, v)) +
      LCD_PINS.map(([, tag], x) => `<circle cx="${x}" cy="0" r="0.33" fill="${GOLD}"/><text x="${x}" y="-0.45" font-size="0.4" fill="#f2f2ee" text-anchor="middle" font-family="Arial, sans-serif">${tag}</text>`).join(''),
    '3d': (p, v) => {
      const g = glassOf(p), at = cornerOf(g);
      return [
        ...LCD_PINS.map((_, x) => leg(x, 0, 1.9)),
        { box: [16, 0.98, 1], at: [7.5, 0, 0.55], color: BLACK },
        ...lcd3d(g, at, lcdGlow(p, v), 1.05),
        ...LCD_PINS.flatMap(([, tag], x): Solid[] => [
          { cyl: [0.32, 0.04], at: [x, 0, 1.7], color: GOLD },
          { decal: tag, size: [0.9, 0.42], at: [x, -0.62, 1.69], color: '#f2f2ee' },
        ]),
      ];
    },
  },
} satisfies PartDef as PartDef);

// ---- Modules on the desk, with a header of four pins on their left ----

const BUS = { gnd: ['GND', 'ground (−)', 'black'], vcc: ['VCC', 'to + (3.3–5 V)', 'red'], sda: ['SDA', 'I²C data', 'blue'], scl: ['SCL', 'I²C clock', 'yellow'] } as const;
type BusPin = keyof typeof BUS;
/** Height of a module's board over the breadboard's top, and of the ends of its pins. */
export const LOW = -2.2, PIN_TOP = 0.9;
/** A column of four sockets for jumper wires at x = 0, the middle of the column at `y`. */
const column = (order: BusPin[], y: number, does: Partial<Record<BusPin, string>> = {}): PartDef['pins'] => order.map((id, k) => ({
  id, x: 0, y: y - 1.5 + k, name: BUS[id][0], tag: BUS[id][0], does: does[id] ?? BUS[id][1],
  terminal: { at: [0, y - 1.5 + k, PIN_TOP], color: BUS[id][2], up: true },
}));
export const column2d = (pins: PartDef['pins']) => pins.map(({ y, tag }) =>
  `<rect x="-0.49" y="${y - 0.49}" width="0.98" height="0.98" fill="${BLACK}"/><rect x="-0.14" y="${y - 0.14}" width="0.28" height="0.28" fill="${GOLD}"/>
  <text x="-0.65" y="${y + 0.18}" font-size="0.5" class="ink" fill="#7a808a" text-anchor="end" font-family="Arial, sans-serif">${tag}</text>`).join('');
export const column3d = (pins: PartDef['pins']): Solid[] => pins.flatMap(({ y, tag }): Solid[] => [
  { box: [0.98, 0.98, 1], at: [0, y, LOW + 0.5], color: BLACK },
  { box: [0.25, 0.25, PIN_TOP - LOW + 0.6], at: [0, y, (PIN_TOP + LOW - 0.6) / 2], color: GOLD },
  { decal: tag!, size: [1.1, 0.5], at: [0.05, y + 0.36, LOW + 1.01], color: '#f2f2ee' },
]);
/** The four pins' board (the I²C backpack, or the module's own left end). */
export const ADDRESS = (list: number[]) => ({ label: 'I²C address', options: list.map((a): [number, string] => [a, `0x${a.toString(16).toUpperCase()}`]) });
const addressOf = (p: Params, list: number[]) => (list.includes(+p.address) ? +p.address : list[0]);
const busSim = (vio: number): SimElement[] => [{ kind: 'i2c_module', pins: ['vcc', 'gnd', 'sda', 'scl'], params: { pullup: 4700, vio } }];

// ---- Character LCD with an I²C backpack ----

const PCF = [0x27, 0x3f];
const LEFT = 0.75;
/** The board's bottom edge is at y = 0, as the NUCLEO's; the pins are beside it. */
const lcdCorner = (g: Glass): At => [LEFT, -g.board[1] * MM];
const lcdPins = column(['gnd', 'vcc', 'sda', 'scl'], -9, { vcc: 'to +5 V' });
const i2cGlow = (p: Params, v: View) => {
  const s = v.screen;
  const volts = (v.v.vcc ?? 0) - (v.v.gnd ?? 0);
  return glowOf(s, glassOf(p), volts * (0.5 + 0.5 * +p.contrast), (s?.kind === 'lcd' ? s.light ?? 0 : 0) * clamp((volts - 2.5) / 2), String(p.color));
};
export const lcdI2c = withModels({
  type: 'lcd_i2c',
  name: 'Character LCD, I²C',
  words: ['lcd', 'i2c', 'hd44780', 'pcf8574', 'display', 'wyświetlacz', 'ciekłokrystaliczny', 'tekst', 'Anzeige', 'afficheur', 'pantalla', 'schermo'],
  ref: 'lcd',
  group: 'Outputs',
  symbol: LCD_ICON,
  place: 'top',
  flat: true,
  pins: lcdPins,
  models: LCD_MODELS('I²C backpack', ['the busy flag (reading from the display)', 'the time an instruction takes']),
  params: {
    model: modelParam(LCD_MODELS('', [])), address: ADDRESS(PCF), color: TINT,
    contrast: { label: 'Contrast (blue trimmer on the back)', range: [0, 1, 0.01] },
  },
  defaults: { model: 'LCD1602', address: PCF[0], color: 'blue', contrast: 0.65 },
  // The PCF8574 board on the back drives the display with 4 data wires and switches the backlight.
  sim: () => busSim(0),
  module: { key: (p) => `${p.model} ${p.address}`, make: (p) => new LcdI2cModule(glassOf(p).cols, glassOf(p).rows, addressOf(p, PCF)), supply: ['vcc', 'gnd'] },
  label: (p) => `${p.model} I²C`,
  box: (p) => [-1.9, Math.min(-11, -glassOf(p).board[1] * MM), LEFT + glassOf(p).board[0] * MM, 0],
  printedPins: true,
  panel: (p, v) => panelOf(glassOf(p).window, lcdSvg(glassOf(p), i2cGlow(p, v))),
  art: {
    '2d': (p, v) => column2d(lcdPins) + lcd2d(glassOf(p), lcdCorner(glassOf(p)), i2cGlow(p, v)),
    '3d': (p, v) => [
      ...column3d(lcdPins),
      slab([-0.6, -11.6, 17, 7], LOW - 0.6, LOW, '#1b2a5c'),
      ...lcd3d(glassOf(p), lcdCorner(glassOf(p)), i2cGlow(p, v), LOW + 0.05),
      // It stands on four spacers.
      ...[2.5, glassOf(p).board[0] - 2.5].flatMap((x) => [2.5, glassOf(p).board[1] - 2.5].map((y): Solid => ({ cyl: [0.5, 1.15], at: [LEFT + x * MM, lcdCorner(glassOf(p))[1] + y * MM, -2.72], color: METAL }))),
    ],
  },
} satisfies PartDef as PartDef);

// ---- OLEDs ----

const SSD = [0x3c, 0x3d];
/** An OLED module (mm): the board, the glass on it and the dots in it. */
export type Panel = { board: [number, number]; glass: Rect; dots: Rect; w: number; h: number };
const O64: Panel = { board: [27.3, 27.8], glass: [0.3, 4.6, 26.7, 19.3], dots: [2.8, 6.9, 21.74, 10.86], w: 128, h: 64 };
const O32: Panel = { board: [38, 12], glass: [5.2, 0.25, 30, 11.5], dots: [7.3, 2.7, 22.38, 5.58], w: 128, h: 32 };
const INKS: Record<string, string> = { white: '#f4f8ff', blue: '#5cc8ff', yellow: '#ffd84a' };
const OLED_COLOR = { label: 'Color', options: [['white', 'white'], ['blue', 'blue'], ['two', 'yellow and blue']] as [string, string][] };

/** Runs of lit dots as rectangles (mm), by color. */
export function oledLayers(o: Panel, s: Screen | undefined, color: string): [string, number, Rect[]][] {
  const out: [string, number, Rect[]][] = [['#050607', 1, [o.dots]]];
  if (s?.kind !== 'oled' || !s.on) return out;
  const [dx, dy] = [o.dots[2] / o.w, o.dots[3] / o.h];
  const add = (from: number, to: number, ink: string) => {
    const rects: Rect[] = [];
    for (let y = from; y < to; y++)
      for (let x = 0; x < o.w; x++) {
        const at = (k: number) => k < o.w && (s.dots[(y * o.w) / 8 + (k >> 3)] >> (7 - (k & 7))) & 1;
        if (!at(x)) continue;
        const x0 = x;
        while (at(x)) x++;
        rects.push([o.dots[0] + x0 * dx, o.dots[1] + y * dy, (x - x0) * dx, dy]);
      }
    if (rects.length) out.push([ink, 0.55 + 0.45 * (s.contrast / 255), rects]);
  };
  // The two-color glass: the top 16 rows are yellow.
  if (color === 'two') add(0, 16, INKS.yellow), add(16, o.h, INKS.blue);
  else add(0, o.h, INKS[color] ?? INKS.white);
  return out;
}
export const oledId = (o: Panel, v: View, color: string) => `${o.h}|${v.screen?.id}|${v.screen?.kind === 'oled' && v.screen.on}|${color}`;
// (Kept by the dots themselves: two displays may have the same count of pictures.)
const oledDrawn = new WeakMap<Uint8Array, Map<string, string>>();
export function oledSvg(o: Panel, v: View, color: string) {
  const make = () => oledLayers(o, v.screen, color).map(([c, a, r]) => `<path d="${r.map(([x, y, w, h]) => `M${+x.toFixed(3)} ${+y.toFixed(3)}h${+w.toFixed(3)}v${+h.toFixed(3)}h${+(-w).toFixed(3)}z`).join('')}" fill="${c}" fill-opacity="${n2(a)}"/>`).join('');
  if (v.screen?.kind !== 'oled') return make();
  const id = `${v.screen.on}|${color}`;
  let list = oledDrawn.get(v.screen.dots);
  if (!list) oledDrawn.set(v.screen.dots, (list = new Map()));
  if (!list.has(id)) list.set(id, make());
  return list.get(id)!;
}
const oledCopper = once((o: Panel) => {
  const at = o === O64 ? o64At : o32At;
  const area = place(at, [0, 0, ...o.board]);
  return o === O64
    ? { area, color: '#17407c', pins: o64Pins.map((id, x) => ({ x, y: 0, tag: BUS[id][0] })), bodies: [place(at, o.glass)], keep: O64_HOLES.map(([x, y]) => ({ x: at[0] + x * MM, y: at[1] + y * MM, w: 1, h: 1, round: true, through: true })) }
    : { area, color: '#17407c', bare: true, pins: o32Pins.map(({ y, tag }) => ({ x: n2(at[0] + 0.75), y: n2(at[1] + area[3] / 2 + (y - o32Pins[0].y - 1.5)), tag })), bodies: [place(at, o.glass)] };
});
const oled2d = (o: Panel, at: At, v: View, color: string, holes: number[][]) => `<rect x="${n2(at[0])}" y="${n2(at[1])}" width="${n2(o.board[0] * MM)}" height="${n2(o.board[1] * MM)}" rx="0.3" fill="#17407c" stroke="#0b2347" stroke-width="0.06"/>${copper2d(oledCopper(o))}<g transform="translate(${n2(at[0])} ${n2(at[1])}) scale(${MM})">
  ${holes.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1" fill="#e8e8e8" stroke="${GOLD}" stroke-width="0.5"/>`).join('')}
  <path d="${svgRects([o.glass])}" fill="#101216" stroke="#2c3038" stroke-width="0.15"/>${oledSvg(o, v, color)}</g>`;
function oled3d(o: Panel, at: At, v: View, color: string, z: number): Solid[] {
  const top = z + 0.47, lid = top + 0.55;
  const [x, y, w, h] = place(at, o.dots);
  const lit = v.screen?.kind === 'oled' && v.screen.on;
  return [
    copper3d(oledCopper(o), z, top),
    slab(place(at, o.glass), top, lid, '#101216', 0.05),
    { decal: '', size: [w, h], at: [x + w / 2, y + h / 2, lid + 0.02], color: '#fff', glow: lit ? 1 : 0, picture: picture(o.dots, 512 / o.dots[2], oledId(o, v, color), () => oledLayers(o, v.screen, color)) },
  ];
}
export const OLED_WORDS = ['oled', 'ssd1306', 'i2c', 'display', 'wyświetlacz', 'graficzny', 'Anzeige', 'afficheur', 'pantalla', 'schermo'];
const OLED_OMITS = ['scrolling by the controller'];
const o64Models: Model[] = [{ id: 'SSD1306', name: 'SSD1306 128×64', aka: ['SSD1306', 'GME12864'], fidelity: 'datasheet', about: '0.96″ graphic display, 128 × 64 dots', pkg: '27 × 28 mm, 4 pins', values: '3.3–5 V, up to 20 mA', omits: OLED_OMITS }];
const o32Models: Model[] = [{ id: 'SSD1306_32', name: 'SSD1306 128×32', aka: ['SSD1306', 'GME12832'], fidelity: 'datasheet', about: '0.91″ graphic display, 128 × 32 dots', pkg: '38 × 12 mm, 4 pins', values: '3.3–5 V, up to 20 mA', omits: OLED_OMITS }];

const O64_HOLES = [[2.2, 2.3], [25.1, 2.3], [2.2, 25.6], [25.1, 25.6]];
const o64At: At = [1.5 - (O64.board[0] / 2) * MM, -1.9 * MM];
const o64Pins: BusPin[] = ['gnd', 'vcc', 'scl', 'sda'];
export const oled = withModels({
  type: 'oled',
  name: 'OLED display',
  words: OLED_WORDS,
  group: 'Outputs',
  symbol: OLED_ICON,
  pins: o64Pins.map((id, x) => ({ id, x, y: 0, name: BUS[id][0], does: BUS[id][1], tag: BUS[id][0] })),
  models: o64Models,
  params: { model: modelParam(o64Models), address: ADDRESS(SSD), color: OLED_COLOR },
  defaults: { model: 'SSD1306', address: SSD[0], color: 'white' },
  // The module's regulator makes 3.3 V, to which its pull-ups go.
  sim: () => busSim(3.3),
  module: { key: (p) => `${p.address}`, make: (p) => new OledModule(64, addressOf(p, SSD)), supply: ['vcc', 'gnd'] },
  label: () => 'SSD1306',
  box: [o64At[0], o64At[1], o64At[0] + O64.board[0] * MM, o64At[1] + O64.board[1] * MM],
  printedPins: true,
  panel: (p, v) => panelOf(O64.dots, oledSvg(O64, v, String(p.color))),
  art: {
    '2d': (p, v) => oled2d(O64, o64At, v, String(p.color), O64_HOLES) +
      o64Pins.map((id, x) => `<circle cx="${x}" cy="0" r="0.33" fill="${GOLD}"/><text x="${x}" y="0.75" font-size="0.42" fill="#f2f2ee" text-anchor="middle" font-family="Arial, sans-serif">${BUS[id][0]}</text>`).join(''),
    '3d': (p, v) => [
      ...o64Pins.map((_, x) => leg(x, 0, 1.75)),
      { box: [4, 0.98, 1], at: [1.5, 0, 0.55], color: BLACK },
      ...oled3d(O64, o64At, v, String(p.color), 1.05),
      ...o64Pins.flatMap((id, x): Solid[] => [
        { cyl: [0.32, 0.04], at: [x, 0, 1.54], color: GOLD },
        { decal: BUS[id][0], size: [0.9, 0.42], at: [x, 0.65, 1.53], color: '#f2f2ee' },
      ]),
    ],
  },
} satisfies PartDef as PartDef);

const o32At: At = [LEFT, -O32.board[1] * MM];
const o32Pins = column(['gnd', 'vcc', 'scl', 'sda'], o32At[1] / 2);
/** The narrow OLED has its four pins at the short side: in a row of holes they would all be on one strip, so it lies
 *  on the desk. */
export const oled32 = withModels({
  type: 'oled32',
  name: 'OLED display, narrow',
  words: OLED_WORDS,
  ref: 'oled',
  group: 'Outputs',
  symbol: OLED_ICON,
  place: 'top',
  flat: true,
  pins: o32Pins,
  models: o32Models,
  params: { model: modelParam(o32Models), address: ADDRESS(SSD), color: { ...OLED_COLOR, options: OLED_COLOR.options.slice(0, 2) } },
  defaults: { model: 'SSD1306_32', address: SSD[0], color: 'white' },
  sim: () => busSim(3.3),
  module: { key: (p) => `${p.address}`, make: (p) => new OledModule(32, addressOf(p, SSD)), supply: ['vcc', 'gnd'] },
  label: () => 'SSD1306',
  box: [-1.9, o32At[1], LEFT + O32.board[0] * MM, 0],
  printedPins: true,
  panel: (p, v) => panelOf(O32.dots, oledSvg(O32, v, String(p.color))),
  art: {
    '2d': (p, v) => column2d(o32Pins) + oled2d(O32, o32At, v, String(p.color), []),
    '3d': (p, v) => [
      ...column3d(o32Pins),
      ...oled3d(O32, o32At, v, String(p.color), LOW - 0.6),
      slab([LEFT + 1, o32At[1] + 0.5, 12, 3.7], -3.3, LOW - 0.6, '#1c1c1e'),
    ],
  },
} satisfies PartDef as PartDef);

