// OLED modules of Waveshare, as parts: 0.96″ and 1.3″ on a header of eight pins, and 1.5″ (gray or color) on a cable of
// seven wires. They talk SPI as sold and I²C after two resistors are moved. Boards, pins and chips from Waveshare's pages
// and schematic; where the glass sits on the board, and the tracks, are ours. What the chips do: ../oleds.ts.
import { OLED_LEAST, OledI2c, OledSpi, type OledChip } from '../oleds';
import { real } from './analog';
import { MINUS, R, boardPart, row, supply } from './bus-chips';
import { copper2d, copper3d, once } from './copper';
import { DESK, MM, cables2d, cables3d, n2, rect2d, slab, socketColumn } from './desk';
import { ADDRESS, OLED_ICON, oledId, oledLayers, oledSvg, panelOf, picture, type Panel } from './display';
import { tftFace, tftOf, tftSvg } from './input-output';
import { BOARD_TOP, board2d, board3d, boxOf, text, type Board } from './modules';
import type { Param, Params, PartDef, Solid, View } from './types';

type Rect = [x: number, y: number, w: number, h: number];
const WORDS = ['oled', 'waveshare', 'SPI', 'I2C', 'display', 'wyświetlacz', 'graficzny', 'Anzeige', 'afficheur', 'pantalla', 'schermo'];
const OMITS = ['scrolling by the controller', 'reading from the display'];
const BUS: Param = { label: 'Connection (resistors on the back)', options: [['spi', 'SPI, 4 wires (as sold)'], ['i2c', 'I²C']] };
const DIN = 'data from the board: MOSI of SPI, or SDA of I²C', CLK = 'clock: SCK of SPI, or SCL of I²C', CS = 'chip select: low while the board talks to it (not used with I²C)';
const RES = 'a low pulse starts the display again, then it must stay high: to a pin of the board, or to +';
const isI2c = (p: Params) => p.bus === 'i2c';
/** Its supply, and what an open input reads as. */
const inputs = (rst: string) => [supply('vcc', 'gnd'), ...['din', 'clk', 'dc', rst].map((q) => R(q, 'gnd', 1e6)), R('cs', 'vcc', 1e6)];

// ---- 0.96″ and 1.3″, on the breadboard ----

const PINS = row([['vcc', 'VCC', 'to +3.3 V'], ['gnd', 'GND', MINUS], ['nc', 'NC', 'not connected inside'], ['din', 'DIN', DIN], ['clk', 'CLK', CLK], ['cs', 'CS', CS], ['dc', 'D/C', 'SPI: low for commands, high for data; I²C: low (or open) address 0x3C, high 0x3D'], ['rst', 'RES', RES]]);
type Small = { board: Board; panel: Panel; chip: OledChip; most: number };
/** Sizes in mm: the board, the glass on it, the dots in it. */
const small = (size: [number, number], glass: Rect, dots: Rect, title: string, chip: OledChip, most: number): Small => {
  const x = 3.5 - (size[0] / 2) * MM, y = -2 * MM;
  const at = ([a, b, w, h]: Rect): Rect => [x + a * MM, y + b * MM, w * MM, h * MM];
  return {
    board: { pins: PINS, area: at([0, 0, ...size]), color: '#1b3f86', title, at: [3.5, y + (size[1] - 2.2) * MM], size: 0.6, chips: [[...at(glass), '#101216', 0.55]] },
    panel: { board: size, glass: at(glass), dots: at(dots), w: 128, h: 64 }, chip, most,
  };
};
const SMALL: Record<string, Small> = {
  '0.96inch OLED': small([33, 33.5], [3.15, 6.5, 26.7, 19.3], [5.63, 9, 21.74, 11.2], 'Waveshare 0.96″', 'SSD1306', 0.022),
  '1.3inch OLED': small([40.5, 37.5], [3, 6.5, 34.5, 23], [5.54, 9.2, 29.42, 14.7], 'Waveshare 1.3″', 'SH1106', 0.029),
};
const smallOf = (p: Params) => SMALL[String(p.model)] ?? SMALL['0.96inch OLED'];
const COLOR: Param = { label: 'Color', options: [['white', 'white'], ['blue', 'blue'], ['two', 'yellow and blue']] };
export const oledWs = boardPart({
  type: 'oled_ws', name: 'OLED display, SPI or I²C', ref: 'oled', group: 'Outputs', words: [...WORDS, 'ssd1306', 'sh1106'], symbol: OLED_ICON,
  pins: PINS, board: SMALL['0.96inch OLED'].board,
  models: [
    real('0.96inch OLED', '0.96″ graphic display, 128 × 64 dots, SSD1306', '33 × 33.5 mm, 8 pins', () => inputs('rst'), { name: 'Waveshare 0.96″ (SSD1306)', aka: ['0.96inch OLED (A)', '0.96inch OLED (B)', 'SSD1306'], values: '3.3 V, up to 25 mA', omits: OMITS }),
    real('1.3inch OLED', '1.3″ graphic display, 128 × 64 dots, SH1106: needs its own library', '40.5 × 37.5 mm, 8 pins', () => inputs('rst'), { name: 'Waveshare 1.3″ (SH1106)', aka: ['1.3inch OLED (A)', '1.3inch OLED (B)', 'SH1106'], values: '3.3–5 V, up to 30 mA', omits: OMITS }),
  ],
  params: { bus: BUS, color: COLOR }, defaults: { bus: 'spi', color: 'blue' },
  label: (p) => `${smallOf(p).chip} ${isI2c(p) ? 'I²C' : 'SPI'}`,
  module: { key: (p) => `${p.model} ${p.bus}`, make: (p) => { const { chip, most } = smallOf(p); return isI2c(p) ? new OledI2c(chip, most, 0) : new OledSpi(chip, most); }, supply: ['vcc', 'gnd'], least: () => OLED_LEAST },
  box: (p) => boxOf(smallOf(p).board),
  panel: (p, v) => panelOf(smallOf(p).panel.dots, oledSvg(smallOf(p).panel, v, String(p.color))),
  art: {
    '2d': (p, v) => board2d(smallOf(p).board) + oledSvg(smallOf(p).panel, v, String(p.color)),
    '3d': (p, v): Solid[] => {
      const { board, panel } = smallOf(p), [x, y, w, h] = panel.dots, color = String(p.color);
      return [
        ...board3d(board),
        { decal: '', size: [w, h], at: [x + w / 2, y + h / 2, BOARD_TOP + 0.57], color: '#fff', glow: v.screen?.kind === 'oled' && v.screen.on ? 1 : 0,
          picture: picture(panel.dots, 512 / w, `${p.model}|${oledId(panel, v, color)}`, () => oledLayers(panel, v.screen, color)) },
      ];
    },
  },
});

// ---- 1.5″, on the desk ----

const WIRES = ['#d8322a', '#26272a', '#2f6fd0', '#e8c62a', '#e08a2a', '#2e9a4a', '#e9eaec'];
const [BX, BY, BW, BH] = [3.4, -44.5 * MM, 37 * MM, 44.5 * MM];
const GLASS: Rect = [BX + 1.6 * MM, BY + 3 * MM, 33.8 * MM, 35 * MM], DOTS: Rect = [BX + 5.07 * MM, BY + 6 * MM, 26.86 * MM, 26.86 * MM];
/** The white socket of the cable, on the board's lower edge. */
const PLUG: Rect = [BX + 0.15, BY + BH / 2 - 8.5 * MM, 4.6 * MM, 17 * MM];
const large = (dc: string) => socketColumn(-12, [
  ['vcc', 'VCC', 'to + (3.3–5 V)', 'red'], ['gnd', 'GND', MINUS, 'black'], ['din', 'DIN', dc ? DIN : 'data from the board (MOSI)', 'blue'], ['clk', 'CLK', dc ? CLK : 'SPI clock', 'yellow'], ['cs', 'CS', dc ? CS : 'chip select: low while the board talks to it', 'orange'],
  ['dc', 'DC', `low: a command, high: data${dc}`, 'green'], ['rst', 'RST', RES, 'white'],
]);
const mid = BY + BH / 2;
const plug = once((title: string) => ({
  area: [BX, BY, BW, BH] as Rect, color: title === 'gray' ? '#1b3f86' : '#17181c', bodies: [GLASS],
  pins: ['VCC', 'GND', 'DIN', 'CLK', 'CS', 'DC', 'RST'].map((tag, k) => ({ x: n2(BX + 0.55), y: n2(mid + (k - 3) * 0.787), tag })),
}));
function cabled(type: string, name: string, kind: 'gray' | 'color', pins: PartDef['pins'], title: string, o: Pick<PartDef, 'module' | 'label'> & Partial<PartDef> & Pick<Parameters<typeof boardPart>[0], 'models'>): PartDef {
  const holes = [[3, 3], [34, 3], [3, 41.5], [34, 41.5]].map(([x, y]) => [BX + x * MM, BY + y * MM]);
  return boardPart({
    type, name, ref: 'oled', group: 'Outputs', symbol: OLED_ICON, place: 'top', flat: true, pins,
    board: { area: [BX, BY, BW, BH], color: '', title, at: [0, 0], chips: [] },
    box: [-1.9, BY, BX + BW, 0],
    panel: (_, v) => tftSvg(tftOf(v), [15, 0, 70, 70]),
    art: {
      '2d': (_: Params, v: View) => cables2d(pins, PLUG[0] + 0.2, mid, WIRES, 0.6) + rect2d([BX, BY, BW, BH], plug(kind).color) + copper2d(plug(kind)) +
        holes.map(([x, y]) => `<circle cx="${n2(x)}" cy="${n2(y)}" r="0.6" fill="#e8e8e8" stroke="#d8b45a" stroke-width="0.2"/>`).join('') +
        rect2d(GLASS, '#101216', 0.1) + rect2d(PLUG, '#eeece4', 0.1) + tftSvg(tftOf(v), DOTS) + text(BX + BW / 2, -0.8, 0.7, title),
      '3d': (_: Params, v: View): Solid[] => {
        const z = DESK + 1.2, top = z + 0.63, [x, y, w, h] = GLASS;
        return [
          ...cables3d(pins, PLUG[0] + 0.1, mid, top + 0.7, WIRES, 0.6),
          copper3d(plug(kind), z, top), slab(GLASS, top, top + 0.6, '#101216', 0.05), slab(PLUG, top, top + 1.6, '#eeece4', 0.05),
          ...holes.flatMap(([a, b]): Solid[] => [{ cyl: [0.6, 0.03], at: [a, b, top + 0.01], color: '#d8b45a' }, { cyl: [0.45, 1.2], at: [a, b, DESK + 0.6], color: '#c9ccd1' }]),
          { decal: title, size: [w * 0.7, 0.8], at: [x + w / 2, y + h + 0.9, top + 0.02], color: '#f2f2ee' },
          tftFace(tftOf(v), DOTS, top + 0.62, [128, 128]),
        ];
      },
    },
    ...o,
  });
}
const FIXED = [0x3d, 0x3c];
export const oledGray = cabled('oled_gray', 'OLED display, 16 grays', 'gray', large(' (not used with I²C)'), 'Waveshare 1.5″', {
  words: [...WORDS, 'ssd1327', 'szarość', 'grayscale'],
  models: [real('1.5inch OLED Module', '1.5″ graphic display, 128 × 128 dots in 16 shades of gray, SSD1327', '37 × 44.5 mm, 7 wires', () => inputs('rst'), { name: 'Waveshare 1.5″ (SSD1327)', aka: ['1.5inch OLED Module', 'SSD1327'], values: '3.3–5 V, up to 60 mA', omits: [...OMITS, 'the gray scale table'] })],
  params: { bus: BUS, address: ADDRESS(FIXED) }, defaults: { bus: 'spi', address: FIXED[0] },
  label: (p) => `SSD1327 ${isI2c(p) ? 'I²C' : 'SPI'}`,
  module: { key: (p) => `${p.bus} ${p.address}`, make: (p) => (isI2c(p) ? new OledI2c('SSD1327', 0.06, +p.address) : new OledSpi('SSD1327', 0.06)), supply: ['vcc', 'gnd'], least: () => OLED_LEAST },
});
export const oledRgb = cabled('oled_rgb', 'OLED display, color', 'color', large(''), 'Waveshare 1.5″ RGB', {
  words: [...WORDS, 'ssd1351', 'RGB', 'kolorowy', 'color', 'Farbdisplay'],
  models: [real('1.5inch RGB OLED Module', '1.5″ color display, 128 × 128 dots, SSD1351, on SPI', '37 × 44.5 mm, 7 wires', () => inputs('rst'), { name: 'Waveshare 1.5″ RGB (SSD1351)', aka: ['1.5inch RGB OLED Module', 'SSD1351'], values: '3.3–5 V, 65 536 colors, up to 80 mA', omits: [...OMITS, 'SPI with 3 wires'] })],
  label: () => 'SSD1351 SPI',
  module: { key: () => '', make: () => new OledSpi('SSD1351', 0.08), supply: ['vcc', 'gnd'], least: () => OLED_LEAST },
});

export const OLED_MODULES: PartDef[] = [oledWs, oledGray, oledRgb];
