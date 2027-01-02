// Schematic data stored with the circuit (and in the link). The parts are those of the circuit;
// the schematic keeps only where each symbol stands and which pins are wired together.

/** Where a symbol stands: grid position of its origin, quarter turns clockwise and a mirror image (before turning). */
export type Place = { x: number; y: number; rot: number; flip?: boolean };

/** A symbol that exists only on the schematic: ground, a supply label, or a port of a sheet. All power symbols of the same kind
 *  and name are one net; a port joins the pin of its name on the block that stands for its sheet. Its single pin is `${id}.p`; ids start with `$` so they never clash with part ids. */
export type Power = Place & { id: string; kind: 'gnd' | 'vcc' | 'port'; name: string };

/** A schematic wire: two pins ("part.pin" or "$id.p") connected. How it is drawn is worked out by the router. */
export type SchWire = [string, string];

/** A sheet under another one: a block on its parent, with a pin (`${id}.${name}`) for each port inside. Ids: `$S1`, `$S2`… */
export type Sheet = Place & { id: string; name: string };

/** Corners a wire was given by hand: it is drawn from its first pin through these points to the other one. */
export type Bend = { wire: SchWire; pts: { x: number; y: number }[] };

/** `nc`: pins marked as not connected on purpose. `on`: the sheet a symbol (part, power symbol or block) is drawn on; those of the first sheet are not listed. */
export type Schematic = { at: Record<string, Place>; power: Power[]; wires: SchWire[]; sheets?: Sheet[]; on?: Record<string, string>; bends?: Bend[]; nc?: string[] };

export const emptySchematic = (): Schematic => ({ at: {}, power: [], wires: [] });
