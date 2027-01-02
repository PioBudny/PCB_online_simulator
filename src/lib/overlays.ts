// Overlays: extra information drawn over the board and schematic views (the Overlays button next to the view switcher). Each one is
// a setting (kept with the other settings), has a key, and works in the views listed here. The logic levels are
// worked out in levels.ts; voltage colors, the power (heat) of each part, part currents and pin warnings here.
import { tr } from './i18n';
import { pinPositions, type Circuit, type PartInst } from './circuit';
import type { Levels } from './levels';
import { netOf } from './nets';
import { PART } from './parts';
import { LIKE } from './parts/discretes';
import { modelOf } from './parts/models';
import type { Params } from './parts/types';
import { wattsOf } from './pcb/footprints';
import { bodies } from './place';
import type { Result } from './simulate';
import type { Settings } from './settings';

export type OverlayKey = 'showCurrent' | 'showVoltage' | 'showWireCurrent' | 'showHeat' | 'showWarnings' | 'showPinLabels' | 'showPinsOnly' | 'showMissing' | 'showRules' | 'showLoad' | 'showTemp' | 'showDrop' | 'showDensity' | 'showEmc' | 'showField' | 'showBuses';
export type Overlay = { key: OverlayKey; name: string; hint: string; shortcut: string; views: ('2d' | '3d' | 'sch')[] };

/** The overlays in menu order; `shortcut` is the key that switches one on and off. The colors follow Falstad's
 *  CircuitJS: yellow current dots, green (+) / gray (0 V) / red (−) voltages. */
export const OVERLAYS: Overlay[] = [
  { key: 'showCurrent', name: 'Current flow', hint: 'Yellow dots move the way the current flows (+ to −); the larger the current, the faster they go', shortcut: 'Shift+1', views: ['2d', '3d', 'sch'] },
  { key: 'showVoltage', name: 'Voltage and logic levels', hint: 'Nets colored by voltage as in Falstad: green positive, gray 0 V, red negative, brighter the higher. Logic chips: H / L on their pins, floating nets dashed', shortcut: 'Shift+2', views: ['2d', '3d', 'sch'] },
  { key: 'showWireCurrent', name: 'Current values', hint: 'The current of every track, wire and two-pin part, with an arrow the way it flows', shortcut: 'Shift+3', views: ['2d', '3d', 'sch'] },
  { key: 'showHeat', name: 'Heat', hint: 'Parts colored by the power they turn into heat: the more, the darker (pale yellow, orange, red, dark red at the rating)', shortcut: 'Shift+4', views: ['2d', '3d', 'sch'] },
  { key: 'showWarnings', name: 'Warnings', hint: 'Pins connected to nothing, and CMOS inputs left floating (they pick up noise and switch at random)', shortcut: 'Shift+5', views: ['2d', '3d', 'sch'] },
  { key: 'showPinLabels', name: 'Pin labels', hint: 'The name of every pin of every part', shortcut: 'Shift+6', views: ['2d', '3d', 'sch'] },
  { key: 'showPinsOnly', name: 'Pins only', hint: 'The parts on the board are hidden: only their pads (with their names) and the copper are shown', shortcut: 'Shift+7', views: ['2d', '3d'] },
  { key: 'showMissing', name: 'Missing connections', hint: 'Thin lines between pads that belong together and are not joined by copper yet', shortcut: 'Shift+8', views: ['2d', '3d'] },
  { key: 'showRules', name: 'Rule errors', hint: 'Marks where the board breaks the design rules: copper too near, shorts, thin tracks, unconnected pins, parts on top of each other', shortcut: 'Shift+9', views: ['2d', '3d'] },
  { key: 'showLoad', name: 'Track load', hint: 'Tracks colored by their current against what their width carries at 10 °C of heating (IPC-2221)', shortcut: 'Shift+0', views: ['2d', '3d'] },
  { key: 'showTemp', name: 'Board temperature', hint: 'How warm the board gets from the heat of its parts and tracks, in still air', shortcut: 'H', views: ['2d', '3d'] },
  { key: 'showDrop', name: 'Voltage drop', hint: 'The voltage lost along the copper of one net, such as ground or a supply', shortcut: 'J', views: ['2d', '3d'] },
  { key: 'showDensity', name: 'Current density', hint: 'How closely the current flows in all copper, tracks and areas, with arrows the way it goes: narrow places stand out', shortcut: 'Y', views: ['2d', '3d'] },
  { key: 'showEmc', name: 'Interference hints', hint: 'Marks where a fast signal would radiate or pick up noise: no ground copper under a track, no ground via beside a change of the layer, a chip without a capacitor near', shortcut: 'E', views: ['2d', '3d'] },
  { key: 'showField', name: 'Field lines', hint: 'The magnetic field of the currents in the copper, or the electric field between its voltages, close over the board: lines with their direction, colors for the strength', shortcut: 'Q', views: ['2d', '3d'] },
  { key: 'showBuses', name: 'Bus lines', hint: 'Marks the lines of I²C, SPI, USB (D+ and D−), UART, CAN, RS-485 and 1-Wire in the color of their bus, told by the names of nets and the pins of chips', shortcut: 'K', views: ['2d', '3d', 'sch'] },
];
/** Keys of the overlays; L also switches the voltage and logic levels overlay. */
export const OVERLAY_KEYS: Record<string, OverlayKey> = { ...Object.fromEntries(OVERLAYS.map((o) => [o.shortcut.toLowerCase(), o.key])), l: 'showVoltage' };

/** Overlays on in settings `s`. */
export const overlaysOn = (s: Settings) => OVERLAYS.filter((o) => s[o.key]).length;

/** Falstad's voltage colors: gray at 0 V, toward green for positive and red for negative voltages, full at `range`
 *  (the highest voltage in the circuit). */
export function voltColor(v: number, range: number) {
  const k = Math.max(-1, Math.min(1, v / Math.max(range, 0.5)));
  const [g, to] = [[128, 128, 128], k >= 0 ? [0, 190, 40] : [230, 40, 40]];
  const a = Math.sqrt(Math.abs(k)); // low voltages still show a tint
  const c = g.map((x, j) => Math.round(x + (to[j] - x) * a));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}
/** The voltage range of the colors: the largest voltage (either sign) in the circuit, at least 1 V. */
export function voltRange(r: Result) {
  let top = 1;
  for (const k in r.v) top = Math.max(top, Math.abs(r.v[k]));
  return top;
}

/** Power ratings (W) of the parts that have a typical one; other parts get DEFAULT_RATING. */
const RATING: Record<string, number> = {
  resistor: 0.25, potentiometer: 0.25, ldr: 0.1, thermistor: 0.25, led: 0.075, irled: 0.2, rgbled: 0.075, diode: 1, schottky: 1, zener: 0.5,
  transistor: 0.625, pnp: 0.625, mosfet: 1, l7805: 1.5, ne555: 0.6, lm358: 0.5, lm311: 0.5, opamp: 0.5, motor: 3, lamp: 3, varistor: 0.5, transformer: 2, solar: 1, buzzer: 0.3, relay: 0.5,
  light: 1, seg7: 0.3,
};
const DEFAULT_RATING = 0.5;
export const ratingOf = (type: string, p: Params = {}) => (PART[type] && modelOf(PART[type], p)?.max?.watts) ?? RATING[LIKE[type] ?? type] ?? (PART[type]?.group === 'Digital' ? 0.5 : DEFAULT_RATING);

/** Power a part turns into heat (W): the sum over its pins of voltage × current into the pin. Sources (they put
 *  power in) and instruments get none. */
export function partPower(r: Result, inst: PartInst): number {
  const def = PART[inst.type];
  if (!def || def.place === 'top' || def.group === 'Sources') return 0;
  let p = 0;
  for (const pin of def.pins) {
    const k = `${inst.id}.${pin.id}`;
    p += (r.pinV[k] ?? 0) * (r.pinI[k] ?? 0);
  }
  return Math.max(0, p);
}

/** Heat of the parts that dissipate at least 1 mW and 5 % of their rating: power, rating and load = power / rating. */
export type Heat = { id: string; w: number; rating: number; load: number };
export function heatOf(c: Circuit, r: Result): Heat[] {
  const out: Heat[] = [];
  for (const inst of c.parts) {
    const w = partPower(r, inst);
    if (w < 1e-3) continue;
    const rating = inst.type === 'resistor' ? wattsOf(inst) : ratingOf(inst.type, inst.p);
    if (w < 0.05 * rating) continue;
    out.push({ id: inst.id, w, rating, load: w / rating });
  }
  return out;
}

/** Color of a load: the more heat, the darker. Pale yellow (a little), orange, red, dark red at the rating, nearly
 *  brown-black beyond it (overloaded). */
export function heatColor(load: number) {
  const k = Math.min(1.5, Math.max(0, load)) / 1.5;
  // Hue from yellow to red, lightness from light to dark.
  return `hsl(${Math.round(52 - 52 * Math.min(1, k * 1.4))}, ${Math.round(100 - 25 * k)}%, ${Math.round(72 - 56 * k)}%)`;
}
/** How strongly a load shows (0–1): faint at a few percent, full at the rating. */
export const heatAlpha = (load: number) => Math.min(0.9, 0.35 + 0.55 * Math.sqrt(Math.min(1, load)));

/** The current (A) a track `w` mm wide of 35 µm copper carries while it gets `rise` °C warmer (IPC-2221); a track inside the
 *  board gives its heat off worse and carries half. */
export function trackLimit(w: number, inner = false, thick = 0.035, rise = 10) {
  const area = (w / 0.0254) * (thick / 0.0254); // square mils
  return (inner ? 0.024 : 0.048) * rise ** 0.44 * area ** 0.725;
}

/** Where a hot part glows in 3D: the middle of its body, its top and its size. */
export function heatSpot(inst: PartInst) {
  const b = bodies(inst);
  const pins = pinPositions(inst);
  if (!b.length) {
    const xs = pins.map((p) => p.x);
    const ys = pins.map((p) => p.y);
    return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2, z: 0.5, r: 1 };
  }
  const [x0, x1, y0, y1] = [Math.min(...b.map((q) => q.x0)), Math.max(...b.map((q) => q.x1)), Math.min(...b.map((q) => q.y0)), Math.max(...b.map((q) => q.y1))];
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: Math.max(...b.map((q) => q.z1)), r: Math.max(0.8, Math.hypot(x1 - x0, y1 - y0) / 2 + 0.6) };
}

/** Stroke width of a wire carrying `i` amperes (pitches): 0.2 at 100 µA or less, about 0.75 at 1 A. */
export function wireWidth(i: number) {
  const a = Math.abs(i);
  if (a < 1e-4) return 0.2;
  return 0.2 + Math.min(1, Math.log10(a / 1e-4) / 4) * 0.55;
}

/** Current through a two-pin part (A), from its first pin to its second; undefined for other parts and instruments. */
export function partCurrent(r: Result, inst: PartInst): number | undefined {
  const def = PART[inst.type];
  if (!def || def.place === 'top' || def.pins.length !== 2) return undefined;
  return r.pinI[`${inst.id}.${def.pins[0].id}`];
}

/** A warning of the Warnings overlay at a pin: connected to nothing, or a CMOS input left floating. */
export type PinWarning = { key: string; kind: 'open' | 'floating'; text: string };

/** Connectors may have free pins. */
const QUIET = /^(header|screw|hole|testpoint|jumper)/;

/** Pins that are connected to nothing (no other pin or cable on their net), and inputs of CMOS chips
 *  (74HC, CD4000) on a floating net. Instrument terminals and unused chip outputs are left out. */
export function pinWarnings(c: Circuit, levels: Levels): PinWarning[] {
  const nets = levels.plan.nets;
  const count = new Map<string, number>();
  for (const [k, net] of nets) if (!k.startsWith('w:') && !k.startsWith('n:')) count.set(net, (count.get(net) ?? 0) + 1);
  for (const w of c.wires) {
    const net = netOf(nets, `w:${w.id}`);
    count.set(net, (count.get(net) ?? 0) + 2);
  }
  const out: PinWarning[] = [];
  // Unused chip outputs are left open on purpose: not a warning.
  const skip = new Set(levels.plan.pins.filter((p) => p.role === 'out').map((p) => p.key));
  const floating = new Set<string>();
  for (const cp of levels.plan.pins) {
    if (cp.role !== 'in' || !/HC|4000|CMOS/i.test(cp.family)) continue;
    if (levels.level(cp.key) !== 'Z') continue;
    floating.add(cp.key);
    out.push({ key: cp.key, kind: 'floating', text: tr('CMOS input floating: it picks up noise and switches at random. Tie it to + or − (through a resistor if it is a button).') });
  }
  for (const inst of c.parts) {
    const def = PART[inst.type];
    if (!def || def.place === 'top') continue;
    for (const p of pinPositions(inst)) {
      const key = `${inst.id}.${p.id}`;
      if (p.terminal || floating.has(key) || skip.has(key)) continue;
      if ((count.get(netOf(nets, key)) ?? 0) > 1 || QUIET.test(inst.type)) continue;
      out.push({ key, kind: 'open', text: tr('Connected to nothing: no other pin is on its net.') });
    }
  }
  return out;
}
