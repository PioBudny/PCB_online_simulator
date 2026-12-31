// The I²C bus between a microcontroller board and the modules on it (displays, sensors). Bytes do not go through the
// circuit's voltages: a bit lasts microseconds, a simulation step up to a millisecond. Each board is told which of
// its pins share a net with a module's SDA and SCL (`Sim.wireModules`) and hands the bytes over itself: from the
// chip's I²C controller (`I2cLink`), or bit by bit when the program moves the pins itself (`I2cWire`).

/** A module on the bus. The same shape as the engine's `I2cDevice`, which the Nano's emulator talks to directly. */
export interface I2cTarget {
  readonly address: number;
  /** Has its supply: without it the module does not answer. */
  powered: boolean;
  start(): void;
  /** A byte written to it; true = acknowledged. */
  write(value: number): boolean;
  read(): number;
  stop(): void;
  reset(): void;
}

/** Two pins of a board (engine ids) with modules on them. */
export type I2cBus = { sda: string; scl: string; find(address: number): I2cTarget | undefined };

export const findOn = (targets: I2cTarget[]) => (address: number) => targets.find((t) => t.address === address && t.powered);

/** What a chip's I²C controller does on the bus. */
export class I2cLink {
  private target?: I2cTarget;
  /** START (or repeated START) and the address; true when a module answers. */
  begin(find: I2cBus['find'] | undefined, address: number): boolean {
    this.target = find?.(address);
    this.target?.start();
    return !!this.target;
  }
  write = (value: number) => this.target?.write(value) ?? false;
  read = () => this.target?.read() ?? 0xff;
  end() {
    this.target?.stop();
    this.target = undefined;
  }
}

/** The modules' side of a bus whose pins the program moves itself (SoftI2C). `drive` tells what the board does to a
 *  line; `level` is called with the level each line then has (low when the board or a module pulls it down). */
export class I2cWire {
  private pulls = { sda: false, scl: false };
  private hold = false;
  private sda = true;
  private scl = true;
  private mode: 'idle' | 'in' | 'ack' | 'out' | 'answer' = 'idle';
  private bits = 0;
  private byte = 0;
  private first = false;
  private reading = false;
  private nack = false;
  private link = new I2cLink();

  constructor(private find: I2cBus['find'], private level: (line: 'sda' | 'scl', high: boolean) => void) {}

  drive(line: 'sda' | 'scl', low: boolean) {
    if (this.pulls[line] === low) return;
    this.pulls[line] = low;
    const scl = !this.pulls.scl;
    const sda = () => !(this.pulls.sda || this.hold);
    if (scl && this.scl && sda() !== this.sda) this.condition(!sda());
    else if (scl && !this.scl) this.rise(sda());
    else if (!scl && this.scl) this.fall();
    this.scl = scl;
    this.sda = sda();
    this.level('sda', this.sda);
    this.level('scl', this.scl);
  }
  /** SDA moved while SCL is high: START (falling) or STOP. */
  private condition(start: boolean) {
    if (!start) this.link.end();
    this.mode = start ? 'in' : 'idle';
    this.bits = this.byte = 0;
    this.first = start;
    this.reading = false;
  }
  private rise(sda: boolean) {
    if (this.mode === 'in') (this.byte = ((this.byte << 1) | +sda) & 0xff), this.bits++;
    if (this.mode === 'answer') this.nack = sda;
  }
  private fall() {
    if (this.mode === 'in' && this.bits === 8) {
      const ok = this.first ? this.link.begin(this.find, this.byte >> 1) : this.link.write(this.byte);
      if (this.first) this.reading = !!(this.byte & 1);
      this.first = false;
      this.hold = ok;
      this.mode = ok ? 'ack' : 'idle';
    } else if (this.mode === 'ack' || this.mode === 'answer') {
      this.hold = false;
      this.bits = 0;
      if (this.mode === 'answer' && this.nack) this.mode = 'idle';
      else if (this.reading) {
        this.byte = this.link.read();
        this.mode = 'out';
        this.hold = !(this.byte & 0x80);
      } else (this.mode = 'in'), (this.byte = 0);
    } else if (this.mode === 'out') {
      if (++this.bits === 8) (this.mode = 'answer'), (this.hold = false);
      else this.hold = !(this.byte & (0x80 >> this.bits));
    }
  }
}

/** The buses on a board's pins, for boards whose emulator tells when a pin changes. */
export class I2cPins {
  buses: I2cBus[] = [];
  private lines = new Map<string, [I2cWire, 'sda' | 'scl'][]>();

  /** `low`: whether the board pulls a pin down now; `level`: sets the level the board reads on a pin. */
  connect(buses: I2cBus[], low: (pin: string) => boolean, level: (pin: string, high: boolean) => void) {
    this.buses = buses;
    this.lines.clear();
    for (const bus of buses) {
      const wire = new I2cWire(bus.find, (line, high) => level(bus[line], high));
      for (const line of ['sda', 'scl'] as const) {
        this.lines.set(bus[line], [...(this.lines.get(bus[line]) ?? []), [wire, line]]);
        level(bus[line], !low(bus[line]));
        if (low(bus[line])) wire.drive(line, true);
      }
    }
  }
  has = (pin: string) => this.lines.has(pin);
  drive(pin: string, low: boolean) {
    for (const [wire, line] of this.lines.get(pin) ?? []) wire.drive(line, low);
  }
}
