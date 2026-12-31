// The electrical side of an I²C module (display, sensor) for the engine: what it draws from its supply, and the
// pull-up resistors on its SDA and SCL, which hold them at the module's own logic voltage. What it does with the
// bytes is ../displays.ts and ../sensors.ts. And the output pin of a module.
import type { DeviceModel } from 'brownout';

export const MODULE_PINS = ['vcc', 'gnd', 'sda', 'scl'];
/** Supply load of each module now (Ω), by engine element id: set by the simulation as the module works. */
export const moduleLoads = new Map<string, number>();
/** Whether the output of a module is high, by engine element id. */
export const moduleOutputs = new Map<string, boolean>();
/** What each `module_drive` puts on its pin, by engine element id. */
export const moduleDrives = new Map<string, { v: number; r: number } | null>();
const IDLE = 5000;

export const i2cModule: DeviceModel = {
  kinds: ['i2c_module'],
  stamp(ctx, c, x) {
    const [vcc, gnd, ...lines] = c.pins.map((p) => ctx.pinNode(c.id, p.id));
    const add = (r: number, k: number, v: number) => r >= 0 && k >= 0 && ctx.mna.add(r, k, v);
    const g = 1 / (moduleLoads.get(c.id) ?? IDLE);
    add(vcc, vcc, g), add(gnd, gnd, g), add(vcc, gnd, -g), add(gnd, vcc, -g);
    // A pull-up to the supply, or to the module's 3.3 V regulator (`vio`) when the supply is higher.
    const vio = Number(c.params.vio) || Infinity;
    const limited = ctx.vAt(x, vcc) - ctx.vAt(x, gnd) > vio;
    const gp = 1 / Number(c.params.pullup ?? 4700);
    for (const n of lines) {
      if (n < 0) continue;
      add(n, n, gp);
      // The current gp · (V+ − V) leaves `from`: the supply, at vio above ground.
      add(n, limited ? gnd : vcc, -gp);
      add(vcc, n, -gp), add(vcc, limited ? gnd : vcc, gp);
      if (limited) {
        ctx.mna.addB(n, gp * vio);
        if (vcc >= 0) ctx.mna.addB(vcc, -gp * vio);
      }
    }
  },
  updateCurrent(ctx, c, x) {
    const [vcc, gnd] = c.pins.map((p) => ctx.pinNode(c.id, p.id));
    ctx.setElementCurrent(c.id, (ctx.vAt(x, vcc) - ctx.vAt(x, gnd)) / (moduleLoads.get(c.id) ?? IDLE));
  },
};

export const OUT_PINS = ['vcc', 'gnd', 'out'];
/** An output between the module's ground and its supply (or `vio`, when that is lower), through `r` ohms. */
export const moduleOut: DeviceModel = {
  kinds: ['module_out'],
  stamp(ctx, c, x) {
    const [vcc, gnd, out] = c.pins.map((p) => ctx.pinNode(c.id, p.id));
    if (out < 0) return;
    const add = (r: number, k: number, v: number) => r >= 0 && k >= 0 && ctx.mna.add(r, k, v);
    const g = 1 / Number(c.params.r ?? 1000), vio = Number(c.params.vio) || Infinity;
    const high = !!moduleOutputs.get(c.id);
    const limited = high && ctx.vAt(x, vcc) - ctx.vAt(x, gnd) > vio;
    const from = high && !limited ? vcc : gnd;
    add(out, out, g), add(out, from, -g), add(from, out, -g), add(from, from, g);
    if (limited) {
      // The current of the 3.3 V regulator comes from the supply.
      ctx.mna.addB(out, g * vio);
      if (gnd >= 0) ctx.mna.addB(gnd, -g * vio);
    }
  },
  updateCurrent(ctx, c, x) {
    const [, gnd, out] = c.pins.map((p) => ctx.pinNode(c.id, p.id));
    ctx.setElementCurrent(c.id, (ctx.vAt(x, out) - ctx.vAt(x, gnd)) / Number(c.params.r ?? 1000));
  },
};

export const DRIVE_PINS = ['out', 'ref'];
/** A pin that the module sets to a voltage (against `ref`) through a resistance, or lets go. */
export const moduleDrive: DeviceModel = {
  kinds: ['module_drive'],
  stamp(ctx, c) {
    const d = moduleDrives.get(c.id), [out, ref] = c.pins.map((p) => ctx.pinNode(c.id, p.id)), g = d ? 1 / d.r : 1e-9;
    const add = (r: number, k: number, v: number) => r >= 0 && k >= 0 && ctx.mna.add(r, k, v);
    add(out, out, g), add(ref, ref, g), add(out, ref, -g), add(ref, out, -g);
    if (!d) return;
    if (out >= 0) ctx.mna.addB(out, g * d.v);
    if (ref >= 0) ctx.mna.addB(ref, -g * d.v);
  },
  updateCurrent(ctx, c, x) {
    const d = moduleDrives.get(c.id), [out, ref] = c.pins.map((p) => ctx.pinNode(c.id, p.id));
    ctx.setElementCurrent(c.id, d ? (ctx.vAt(x, out) - ctx.vAt(x, ref) - d.v) / d.r : 0);
  },
};
