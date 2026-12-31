// Which pin of an FPGA board each port of a design goes to. The choice is kept as lines of a real constraint file
// (`set_io led B3`, the PCF format of the iCE40 tools); ports without a line get a pin by their name, or the next free one.
import type { Port } from './ir';

/** An FPGA board: its clock, and the pins a design can use. `id`: the engine's pin, `name`: as printed on the board
 *  (and used as a port name), `ball`: the pin of the chip. `header`: it is on the board's headers. */
export type BoardPin = { id: string; name: string; ball: string; header?: boolean };
export type FpgaBoardInfo = { name: string; chip: string; hz: number; clock: string; pins: BoardPin[] };

const BALLS = 'A2 A1 B1 C2 C1 D2 D1 E2 E1 G2 H1 J1 H2 H9 D9 D8 C9 A9 B8 A8 B7 A7 B6 A6'.split(' ');
export const TINYFPGA_BX: FpgaBoardInfo = {
  name: 'TinyFPGA BX', chip: 'iCE40LP8K-CM81', hz: 16e6, clock: 'B2',
  pins: [
    ...BALLS.map((ball, k) => ({ id: `pin_${k + 1}`, name: `PIN_${k + 1}`, ball, header: true })),
    { id: 'led', name: 'LED', ball: 'B3' }, { id: 'usbpu', name: 'USBPU', ball: 'A3' },
  ],
};
export const CLOCK = 'CLK';

/** One wire of a port: its name in the constraint file (`q[2]`), and its place counted from the lowest bit. */
export type Wire = { name: string; port: Port; bit: number };
export function wiresOf(ports: Port[]): Wire[] {
  return ports.flatMap((port) => Array.from({ length: port.w }, (_, bit) => {
    if (!port.range) return { name: port.name, port, bit };
    const [l, r] = port.range;
    return { name: `${port.name}[${l >= r ? r + bit : r - bit}]`, port, bit };
  }));
}

/** What a wire is on: a pin's name, CLK, or '' (not connected). `pull`: with the chip's pull-up resistor. */
export type Place = { pin: string; pull: boolean };
export type Placed = { wire: Wire; pin: string; pull: boolean };

/** Reads a constraint file: the pin of each wire. A pin can be named as on the board or as on the chip. */
export function readPcf(text: string, board: FpgaBoardInfo): Map<string, Place> {
  const out = new Map<string, Place>();
  for (const line of text.split('\n')) {
    const words = line.replace(/#.*/, '').trim().split(/\s+/);
    if (words[0] !== 'set_io') continue;
    let pull = false;
    const rest: string[] = [];
    for (let k = 1; k < words.length; k++) {
      if (words[k] === '-pullup') pull = words[++k] === 'yes';
      else if (/^-(pullup_resistor|drive_strength)$/.test(words[k])) k++;
      else if (words[k][0] !== '-') rest.push(words[k]);
    }
    const [name, at = ''] = rest;
    if (!name) continue;
    const up = at.toUpperCase();
    const pin = up === CLOCK || up === board.clock ? CLOCK : board.pins.find((p) => p.name === up || p.ball === up)?.name ?? '';
    out.set(name.toLowerCase(), { pin, pull });
  }
  return out;
}

/** Writes the constraint file. A wire left unconnected is a comment the reader above understands as none. */
export function writePcf(placed: Placed[], board: FpgaBoardInfo): string {
  const ball = (pin: string) => (pin === CLOCK ? board.clock : board.pins.find((p) => p.name === pin)!.ball);
  return placed.map(({ wire, pin, pull }) => (pin ? `set_io${pull ? ' -pullup yes' : ''} ${wire.name} ${ball(pin)}` : `set_io ${wire.name} -`)).join('\n') + (placed.length ? '\n' : '');
}

const CLOCKS = /^(i_?)?(sys_?)?(clk|clock)(_?(16|16_?mhz|in|i|sys))?$/;
/** Active-low inputs and buttons idle high: they get the pull-up. */
const LOW = /^(i_)?(btn|button|key|sw|switch|n_?(rst|reset))\w*$|(rst|reset|btn|button|key)_?n(_i|_in)?$|^(rst|reset)n$/;

/** The pin of every wire of a design. The clock of a design that runs on one is its input named like one. */
export function place(ports: Port[], pcf: string, board: FpgaBoardInfo): Placed[] {
  const wires = wiresOf(ports), told = readPcf(pcf, board), taken = new Set<string>();
  const out: (Placed | undefined)[] = wires.map((wire) => {
    const at = told.get(wire.name.toLowerCase());
    if (!at || (at.pin && taken.has(at.pin)) || (at.pin === CLOCK && wire.port.dir !== 'in')) return;
    if (at.pin && at.pin !== CLOCK) taken.add(at.pin);
    return { wire, ...at };
  });
  const free = (name: string) => board.pins.some((p) => p.name === name) && !taken.has(name);
  const give = (k: number, pin: string) => {
    if (pin && pin !== CLOCK) taken.add(pin);
    out[k] = { wire: wires[k], pin, pull: wires[k].port.dir === 'in' && !!pin && pin !== CLOCK && LOW.test(wires[k].port.name.toLowerCase()) };
  };
  let clocked = out.some((p) => p?.pin === CLOCK);
  wires.forEach((w, k) => {
    if (out[k]) return;
    const n = w.port.name.toLowerCase();
    if (!clocked && w.port.dir === 'in' && w.port.w === 1 && CLOCKS.test(n)) return (clocked = true), give(k, CLOCK);
    const pin = /^(?:pin_?|p)(\d+)$/.exec(n);
    if (pin && w.port.w === 1 && free(`PIN_${+pin[1]}`)) return give(k, `PIN_${+pin[1]}`);
    if (w.port.dir === 'out' && w.port.w === 1 && /^(o_)?leds?(_o|_out)?$/.test(n) && free('LED')) return give(k, 'LED');
    if (n === 'usbpu' && free('USBPU')) return give(k, 'USBPU');
  });
  const rest = board.pins.filter((p) => p.header).map((p) => p.name);
  wires.forEach((_, k) => out[k] || give(k, rest.find((n) => !taken.has(n)) ?? ''));
  return out as Placed[];
}
