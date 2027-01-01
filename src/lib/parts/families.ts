// Families: one generic entry in the components panel ("NAND gate", "Op-amp", "Voltage regulator") for part types
// that do the same job in different chips, packages or pinouts. The panel shows the family once (its first type);
// the part window's Model list offers every model of every type of the family, and picking one of another type
// turns the part into that type (another chip, package or number of pins) where it is. The search still finds each
// chip and model by its number.
import type { Model } from './models';
import type { PartDef } from './types';

export type Family = {
  /** As shown in the components panel: short and generic. */
  name: string;
  /** Part types in the family, the first one is the default (the panel's entry). */
  types: string[];
};

export const FAMILIES: Family[] = [
  { name: 'NAND gate', types: ['74hc00', 'cd4011', '74hc03', '74hc132', 'cd4093', '74hc10', 'cd4023', '74hc20', 'cd4012', '74hc30'] },
  { name: 'AND gate', types: ['74hc08', 'cd4081', '74hc11', 'cd4073', '74hc21', 'cd4082'] },
  { name: 'OR gate', types: ['74hc32', 'cd4071', 'cd4075', 'cd4072'] },
  { name: 'NOR gate', types: ['cd4001', '74hc02', '74hc27', 'cd4025', 'cd4002'] },
  { name: 'XOR gate', types: ['74hc86', 'cd4070', 'cd4077', '74hc7266'] },
  { name: 'NOT gate', types: ['74hc04', 'cd4069', '74hc14', 'cd40106', 'cd4049', '74ls05'] },
  { name: 'Buffer', types: ['74hc125', '74hc126', '74hc244', '74hc541', '74hc240', '74hc540', 'cd4050', '74ls07', '74hc245'] },
  { name: 'D flip-flop', types: ['74hc74', 'cd4013', '74hc174', '74hc175'] },
  { name: 'JK flip-flop', types: ['74hc73', '74ls76', '74hc107', '74hc109', '74hc112', 'cd4027'] },
  { name: 'Register and latch', types: ['74hc573', '74hc373', '74hc273', '74hc374', '74hc574', '74hc173', '74ls189'] },
  { name: 'Counter', types: ['cd4017', '74ls161', 'cd4060', 'cd4026', '74hc160', '74hc162', '74hc163', '74hc191', '74hc192', '74hc193', '74hc390', '74hc393', '74ls90', '74ls93', 'cd4020', 'cd4022', 'cd4024', 'cd4040', 'cd4510', 'cd4516', 'cd4518', 'cd4520'] },
  { name: 'Shift register', types: ['74hc595', '74hc164', '74hc165', '74hc194', '74hc299', 'cd4015', 'cd4021', 'cd4094'] },
  { name: 'Decoder and encoder', types: ['74hc138', '74hc139', '74hc154', '74hc42', 'cd4028', '74hc147', '74hc148'] },
  { name: 'Multiplexer', types: ['74hc151', '74hc153', '74hc157', '74hc257'] },
  { name: 'Analog switch', types: ['cd4066', 'cd4016', 'cd4051', 'cd4052', 'cd4053'] },
  { name: 'Adder and comparator', types: ['74hc283', 'cd4008', '74hc85', '74hc688', '74ls181'] },
  { name: '7-segment decoder', types: ['cd4511', '74ls47'] },
  { name: 'Op-amp', types: ['opamp', 'lm358', 'opamp4'] },
  { name: 'Comparator', types: ['lm311', 'lm393', 'lm339'] },
  { name: '555 timer', types: ['ne555', 'ne556'] },
  { name: 'Voltage regulator', types: ['l7805', 'reg78l', 'reg1117', 'regldo', 'lm317', 'lm317l', 'reg79', 'reg79l', 'lm337'] },
  { name: 'Voltage reference', types: ['tl431', 'lm385', 'ref02'] },
  { name: 'Pin header', types: ['header2', 'header1', 'header3', 'header4', 'header5', 'header6', 'header7', 'header8', 'header10', 'header12', 'header16', 'header20'] },
  { name: 'Pin header in two rows', types: ['dual4', 'dual6', 'dual8', 'dual10', 'dual16', 'dual20', 'dual40'] },
  { name: 'JST XH connector', types: ['xh2', 'xh3', 'xh4', 'xh5', 'xh6'] },
  { name: 'USB connector', types: ['usbc', 'usbmicro', 'usbb'] },
  { name: 'Screw terminal', types: ['screw2', 'screw3', 'screw4'] },
  { name: 'Push button', types: ['button', 'button2'] },
  { name: 'Fuse', types: ['fuse', 'ptc'] },
  { name: 'Thermistor', types: ['thermistor', 'inrush'] },
  { name: 'Hall sensor', types: ['hall', 'hall_lin'] },
  { name: 'Current sensor', types: ['acs712', 'ina219'] },
  { name: 'PWM controller', types: ['tl494', 'uc3843'] },
  { name: 'Switching converter', types: ['lm2596', 'mc34063'] },
  { name: 'Character LCD', types: ['lcd', 'lcd_i2c'] },
  { name: 'OLED display', types: ['oled', 'oled32', 'oled_ws', 'oled_gray', 'oled_rgb'] },
  { name: 'Stepper motor', types: ['stepper28', 'stepper17'] },
  { name: 'DC motor', types: ['motor', 'gearmotor'] },
  { name: 'Pressure sensor', types: ['bmp280', 'bme280'] },
  { name: 'Keypad', types: ['keypad', 'keypad12'] },
  { name: 'Load driver', types: ['uln2003', 'uln2803', 'l293d', 'tc4420'] },
  { name: 'Half-bridge driver', types: ['ir2104', 'ir2110'] },
  { name: 'D/A converter', types: ['mcp4921', 'mcp4725'] },
  { name: 'Optocoupler', types: ['pc817', 'opto6', 'optotriac'] },
  { name: 'Diode', types: ['diode', 'diode3a'] },
  { name: 'Thyristor (SCR)', types: ['scr', 'scr220'] },
  { name: 'Triac', types: ['triac', 'triac220'] },
  { name: 'Zener diode', types: ['zener', 'zener1w', 'zener5w'] },
  { name: 'NPN transistor', types: ['transistor', 'npn_ebc', 'npn_ecb', 'npn_126', 'npn_220'] },
  { name: 'PNP transistor', types: ['pnp', 'pnp_ebc', 'pnp_ecb', 'pnp_126', 'pnp_220'] },
  { name: 'Temperature and humidity sensor', types: ['dht_module', 'dht'] },
  { name: 'MOSFET (N)', types: ['mosfet', 'mosfet_sgd', 'mosfet220', 'fs8205'] },
  { name: 'MOSFET (P)', types: ['pmos', 'pmos_sgd', 'pmos220'] },
  { name: 'JFET', types: ['jfet', 'jfet_dgs', 'jfet_gsd', 'pjfet'] },
];

/** The family of a part type, if it has one. */
export const familyOf = (type: string) => FAMILIES.find((f) => f.types.includes(type));

/** The panel entry of a part: its family's name for the family's first type; null for the other types of a family
 *  (they are reached through the first one's Model list, or by searching); else the part's own name. */
export function panelName(def: Pick<PartDef, 'type' | 'name'>): string | null {
  const f = familyOf(def.type);
  if (!f) return def.name;
  return f.types[0] === def.type ? f.name : null;
}

/** One choice of the Model list of a family member: a model of one of the family's types (a chip without models
 *  is one choice of its own, `model` empty). */
export type Choice = { type: string; model: string; name: string; group: string };

/** Every model of every type of the family of `type` (or of `type` alone), grouped by type. */
export function choicesFor(type: string, part: (type: string) => PartDef | undefined): Choice[] {
  const types = familyOf(type)?.types ?? [type];
  return types.flatMap((t) => {
    const def = part(t);
    if (!def) return [];
    const models: Pick<Model, 'id' | 'name'>[] = def.models?.length ? def.models : [{ id: '', name: def.label(def.defaults) || def.name }];
    return models.map((m) => ({ type: t, model: m.id, name: m.name, group: def.name }));
  });
}
