import type { PartDef } from './types';
import { battery, cells } from './battery';
import psu from './psu';
import generator from './generator';
import multimeter from './multimeter';
import scope from './scope';
import { resistor, capacitor, electrolytic, potentiometer, ldr, thermistor } from './passive';
import { irled, led, rgbled, seg7 } from './light';
import { button, button2, slide, reed, dipswitch, relay } from './switches';
import { diode, schottky, zener, transistor, npnEbc, pnp, mosfet, mosfet220 } from './semis';
import { ne555, lm358, opamp, lm311, l7805, lm317 } from './dip';
import { buzzer, motor, label, probe, clock, logicprobe } from './misc';
import {
  ic74hc00, ic74hc04, ic74hc08, ic74hc14, ic74hc32, ic74hc86, ic74hc74, ic74hc595, ic74ls47, ic74ls161,
  cd4001, cd4011, cd4013, cd4017, cd4026, cd4060, cd4069, cd4070, cd4071, cd4081, cd4511,
} from './chips';
import { lcd, lcdI2c, oled, oled32 } from './display';
import { bme280, bmp280, dht, dhtModule, ds18b20, hcsr04, pir, servo } from './sensor';
import { OLED_MODULES } from './oled-modules';
import { crystal } from './crystal';
import { DISCRETE_PANEL, DISCRETE_VARIANTS } from './discretes';
import { ANALOG_PANEL, ANALOG_VARIANTS } from './analog';
import { PASSIVE_PANEL, speaker } from './passive-more';
import { POWER_BASIC, POWER_PANEL, POWER_VARIANTS } from './power';
import { ANALOG_MORE, ANALOG_MORE_VARIANTS, LIGHT_PANEL, lamp, solar, supercap } from './analog-more';
import { CONVERTER_PANEL, CONVERTER_VARIANTS, cd4046, fs8205, inrush, tp4056, varactor } from './converters';
import { DRIVE_PANEL } from './drives';
import { INPUT_PANEL, INPUT_VARIANTS, OUTPUT_PANEL, SENSOR_PANEL } from './input-output';
import { BUS_PANEL, BUS_SENSORS, BUS_VARIANTS } from './bus-chips';
import { LOGIC_CHIPS } from './logic-chips';
import { nano, pico, pico2 } from './mcu';
import { nucleo } from './nucleo';
import { tinyfpga } from './fpga';
import { CONNECTORS } from './connectors';

/** Parts in the Components menu, in this order. New part = its definition in the file of its kind + an entry here. */
export const PARTS: PartDef[] = [
  battery, cells, tp4056, solar, psu, generator, multimeter, scope,
  ...CONNECTORS,
  resistor, capacitor, electrolytic, supercap, ...PASSIVE_PANEL, crystal, ...POWER_BASIC, inrush, led, irled, button, slide, potentiometer, ...INPUT_PANEL, ldr, diode, zener, transistor, pnp, mosfet, ...DISCRETE_PANEL, ...POWER_PANEL, varactor, fs8205, ...LIGHT_PANEL,
  ne555, opamp, lm311, l7805, lm317, ...ANALOG_PANEL, ...ANALOG_MORE, ...CONVERTER_PANEL, ...BUS_PANEL,
  // Digital
  cd4011, cd4001, cd4081, cd4071, cd4070, cd4069, cd4013, cd4017, cd4026, cd4060, cd4511, ic74hc00, ic74hc08, ic74hc32, ic74hc86, ic74hc04, ic74hc14, ic74hc74, ic74hc595, ic74ls161, ic74ls47, ...LOGIC_CHIPS, cd4046, clock, logicprobe, dipswitch,
  nano, pico, pico2, nucleo,
  tinyfpga,
  button2, reed, thermistor, rgbled, lamp, buzzer, speaker, seg7, lcd, lcdI2c, oled, oled32, ...OLED_MODULES, ...OUTPUT_PANEL, relay, motor, servo, ...DRIVE_PANEL,
  ds18b20, dhtModule, hcsr04, bmp280, bme280, pir, ...BUS_SENSORS, ...SENSOR_PANEL,
  probe, label,
];
/** Parts that circuits saved earlier may still use, not offered in the panel any more. */
const RETIRED: PartDef[] = [schottky];
/** Parts found by searching the components panel (and in the part window of their kind) rather than shown in it:
 *  real parts of a kind on the panel whose legs are in another order. */
export const VARIANTS: PartDef[] = [npnEbc, mosfet220, lm358, dht, ...DISCRETE_VARIANTS, ...ANALOG_VARIANTS, ...POWER_VARIANTS, ...ANALOG_MORE_VARIANTS, ...CONVERTER_VARIANTS, ...BUS_VARIANTS, ...INPUT_VARIANTS];
export const PART = Object.fromEntries([...PARTS, ...VARIANTS, ...RETIRED].map((p) => [p.type, p])) as Record<string, PartDef>;

// Imported parts (see ../partfile): added and taken away while the app runs. A removed type leaves the panel but
// stays known to `PART` until the page is reloaded, so circuits (and undo steps) that still use it keep working.
const listeners = new Set<() => void>();
/** Adds a part type to `PART` and the components panel (`PARTS`), or replaces one with the same type. */
export function registerPart(def: PartDef) {
  const old = PARTS.findIndex((p) => p.type === def.type);
  if (old >= 0) PARTS[old] = def;
  else PARTS.push(def);
  PART[def.type] = def;
  listeners.forEach((f) => f());
}
/** Takes an imported part type out of the components panel. */
export function unregisterPart(type: string) {
  const k = PARTS.findIndex((p) => p.type === type);
  if (k < 0 || !PART[type]?.imported) return;
  PARTS.splice(k, 1);
  listeners.forEach((f) => f());
}
/** Calls `f` whenever the list of parts changes; returns the function that stops it. */
export function onPartsChange(f: () => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}
export type { PartDef } from './types';
