// The autorouter and the copper of the boards: joined pads, clearances, the modules' tracks; the pin labels of boards.
import { describe, expect, it } from 'vitest';
import { PART } from './parts';
import { netlist, netOf, copperOf, type Copper } from './parts/copper';
import { NUCLEO_TRACKS } from './parts/pcb-nucleo-tracks';
import { PICO2_COPPER } from './parts/pcb-pico2-copper';
import { TINYFPGA_COPPER } from './parts/pcb-tinyfpga';
import { route, type Pad, type Plan } from './parts/route';
import { pinLabels, pinsOnlyHides } from './pins';
import type { View } from './parts/types';

const plan = (pads: Pad[]): Plan => ({ area: [0, 0, 6, 4], pads, width: 0.1, gap: 0.1, step: 0.1, via: 0.15 });
const pad = (x: number, y: number, net?: string, through = false): Pad => ({ x, y, w: 0.3, h: 0.3, net, through });
/** Distance from a point to a track's middle line. */
const off = ([x0, y0, x1, y1]: number[], x: number, y: number) => {
  const [dx, dy] = [x1 - x0, y1 - y0], t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x0 + t * dx - x, y0 + t * dy - y);
};

describe('autorouter', () => {
  it('joins two pads round one of another net', () => {
    const r = route(plan([pad(1, 2, 'a'), pad(5, 2, 'a'), pad(3, 2)]));
    expect(r.failed).toEqual([]);
    for (const [x, y] of [[1, 2], [5, 2]]) expect(Math.min(...r.tracks.map((t) => off(t, x, y)))).toBeLessThan(0.05);
    // Half the pad, the gap and half the track.
    expect(Math.min(...r.tracks.map((t) => off(t, 3, 2)))).toBeGreaterThan(0.29);
  });
  it('crosses another net through vias and says what does not fit', () => {
    const wall: Pad = { x: 3, y: 2, w: 0.2, h: 5 };
    const r = route(plan([pad(1, 2, 'a'), pad(5, 2, 'a'), wall]));
    expect([r.failed, r.vias.length]).toEqual([[], 2]);
    expect(route(plan([pad(1, 2, 'a'), pad(5, 2, 'a'), { ...wall, through: true }])).failed).toEqual(['a']);
  });
});

describe('copper of the boards', () => {
  it('knows ground and supply pins by their names', () => {
    expect(['GND', 'IN−', 'VCC', '+5V', '+', 'VIN−', 'SDA'].map(netOf)).toEqual(['gnd', 'gnd', 'vcc', 'vcc', 'vcc', undefined, undefined]);
  });
  it('a module: every pin but ground has a track and nothing fails', () => {
    const c: Copper = { area: [-1, -0.6, 7, 6], color: '#1d4d8f', pins: ['VCC', 'GND', 'SCL', 'SDA', 'INT'].map((tag, x) => ({ x, y: 0, tag })), chips: [[1.5, 2, 2, 2]] };
    const d = copperOf(c);
    expect(d.failed).toEqual([]);
    expect(copperOf(c)).toBe(d);
    const pads = netlist(c);
    for (const p of pads.slice(0, 5)) expect(pads.filter((q) => q.net === p.net).length).toBeGreaterThan(1);
  });
  it('modules show copper in 2D and in 3D', () => {
    const v = { i: [], v: {} } as unknown as View;
    for (const type of ['ds3231', 'ina219', 'mcp4725', 'mpu6050', 'microsd', 'tp4056', 'joystick', 'encoder', 'microphone', 'tft', 'scale', 'neopixel', 'lcd', 'lcd_i2c', 'oled', 'oled32', 'oled_ws', 'oled_gray', 'oled_rgb', 'bmp280', 'bme280', 'pir', 'dht_module', 'hcsr04']) {
      const d = PART[type];
      // Standing boards show only their edge from above.
      if (!['dht_module', 'hcsr04'].includes(type)) expect(d.art['2d'](d.defaults, v), type).toContain('class="copper"');
      expect(d.art['3d'](d.defaults, v).some((s) => 'paint' in s && s.paint?.startsWith('copper')), type).toBe(true);
    }
  }, 30_000);
  it('the microcontroller and FPGA boards have tracks, inside their outlines', () => {
    for (const [{ tracks }, x0, y0, x1, y1] of [[PICO2_COPPER, -0.54, -7.64, 19.54, 0.64], [TINYFPGA_COPPER, -0.5, -6.5, 13.5, 0.5], [NUCLEO_TRACKS, -0.28, -32.47, 27.28, 0.01]] as const) {
      expect(tracks.length).toBeGreaterThan(150);
      expect(tracks.every(([a, b, c, d]) => Math.min(a, c) > x0 && Math.max(a, c) < x1 && Math.min(b, d) > y0 && Math.max(b, d) < y1)).toBe(true);
    }
  });
});

describe('pins only overlay', () => {
  it('hides boards on the desk too, but no instruments', () => {
    expect(['nucleo', 'lcd_i2c', 'pico', 'resistor', 'multimeter', 'psu'].map((t) => pinsOnlyHides(PART[t]))).toEqual([true, true, true, true, false, false]);
  });
  it('labels every pin of the NUCLEO, none over another pin or label', () => {
    for (const rot of [0, 1, 2, 3]) {
      const list = pinLabels({ id: 'n', type: 'nucleo', x: 0, y: 0, rot, p: {} } as never);
      expect(list.length).toBe(PART.nucleo.pins.length);
      expect(list.find((p) => p.id === 'd13')?.tag).toBe('D13');
      if (rot % 2) continue;
      // In columns: the label goes to the side, away from the next column.
      for (const p of list) {
        expect(p.side[1], p.id).toBe(0);
        for (const q of list) if (Math.abs(q.y - p.y) < 0.6 && q !== p) expect((q.x - p.x) * p.side[0] > 0.1 && (q.x - p.x) * p.side[0] < 1.5, `${p.id} over ${q.id}`).toBe(false);
      }
    }
  });
});
