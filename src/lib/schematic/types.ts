// Schematic data stored with the circuit (and in the link). Parts are shared with the breadboard (same ids and
// parameters); the schematic keeps only where each symbol stands and which pins are wired together.

/** Where a symbol stands: grid position of its origin, quarter turns clockwise and a mirror image (before turning). */
export type Place = { x: number; y: number; rot: number; flip?: boolean };

/** A symbol that exists only on the schematic: ground, or a supply label. All power symbols of the same kind and
 *  name are one net. Its single pin is `${id}.p`; ids start with `$` so they never clash with part ids. */
export type Power = Place & { id: string; kind: 'gnd' | 'vcc'; name: string };

/** A schematic wire: two pins ("part.pin" or "$id.p") connected. How it is drawn is worked out by the router. */
export type SchWire = [string, string];

export type Schematic = { at: Record<string, Place>; power: Power[]; wires: SchWire[] };

export const emptySchematic = (): Schematic => ({ at: {}, power: [], wires: [] });
