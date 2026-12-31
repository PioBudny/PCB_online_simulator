// Modules that talk to a board's pin in time (a servo's pulses, an echo, a DHT's bits), not through the circuit's
// voltages, which are only known once a simulation step: they hear each change of the pin at the clock cycle it comes
// and pull the pin's input low at the cycle they choose. The Nano's emulator has this itself (nano.ts); the other
// boards use `PeerPins`. The simulation finds which pins the modules are on (`Sim.wireModules`).

/** A pin as a module sees it. Times in cycles of a clock of `hz`. */
export type PinLine = { hz: number; now(): number; after(cycles: number, then: () => void): void; pull(low: boolean): void };

/** A module on a pin. */
export interface PinPeer {
  /** It drives the pin's input: the board reads what it says (high unless pulled low) instead of the circuit's level.
   *  (May change with time.) */
  readonly talks: boolean;
  /** Put on a pin, or the board started again: what was scheduled is gone. */
  attach(line: PinLine): void;
  /** The board drives the pin high or low, or lets it go (null). */
  drive(level: 0 | 1 | null, line: PinLine): void;
  /** The program has switched the pin's pull-up on (called after `drive`). */
  raised?(line: PinLine): void;
}
export type Peers = Map<string, PinPeer[]>;

/** What a board's emulator does for its modules: `level` sets what the program reads on a pin. */
type Host = { hz: number; now(): number; after(cycles: number, then: () => void): void; level(pin: string, high: boolean): void; driven(pin: string): 0 | 1 | null; /** its pull-up is on */ up(pin: string): boolean };

export class PeerPins {
  /** `low`: the modules that pull the pin low now (each has its own line, so that several can share a wire). */
  private pins = new Map<string, { peers: PinPeer[]; lines: PinLine[]; low: Set<number> }>();
  constructor(private host: Host) {}

  connect(peers: Peers) {
    this.pins.clear();
    const { host } = this;
    for (const [pin, list] of peers) {
      const at: { peers: PinPeer[]; lines: PinLine[]; low: Set<number> } = { peers: list, lines: [], low: new Set() };
      at.lines = list.map((_, k) => ({
        hz: host.hz, now: () => host.now(), after: (n, f) => host.after(Math.max(0, n), f),
        pull: (low) => {
          if (this.pins.get(pin) !== at) return; // (taken off the pin since)
          if (low) at.low.add(k);
          else at.low.delete(k);
          this.apply(pin);
        },
      }));
      this.pins.set(pin, at);
      list.forEach((p, k) => p.attach(at.lines[k]));
    }
    for (const [pin, { peers, lines }] of this.pins) {
      const level = host.driven(pin);
      if (level !== null) peers.forEach((p, k) => p.drive(level, lines[k]));
      this.apply(pin);
    }
  }
  private apply(pin: string) {
    const at = this.pins.get(pin)!;
    if (this.talks(pin)) this.host.level(pin, (this.host.driven(pin) ?? +!at.low.size) === 1);
  }
  /** Pins whose input does not come from the circuit. */
  talks = (pin: string) => !!this.pins.get(pin)?.peers.some((p) => p.talks);
  /** Every pin with a module. */
  names = () => [...this.pins.keys()];
  /** The board changed what it does to a pin. */
  drive(pin: string, level = this.host.driven(pin)) {
    const at = this.pins.get(pin);
    if (!at) return;
    if (level !== null) {
      if (at.peers.some((p) => p.talks)) this.host.level(pin, level === 1);
      return at.peers.forEach((p, k) => p.drive(level, at.lines[k]));
    }
    this.apply(pin);
    at.peers.forEach((p, k) => p.drive(null, at.lines[k]));
    if (this.host.up(pin)) at.peers.forEach((p, k) => p.raised?.(at.lines[k]));
  }
}

/** The level of a pin's drive state. */
export const levelOf = (d: string): 0 | 1 | null => (d === 'out-high' ? 1 : d === 'out-low' ? 0 : null);

/** Two board pins joined by a wire: each hears what the other drives. On the same board at once; another board has its
 *  own clock, and gets the changes of a simulation step in the next one, with the time between them kept. */
export class PinLink {
  readonly ends: [PinPeer, PinPeer];
  private at: { line?: PinLine; drives: boolean; from: number; sent: { t: number; low: boolean; drives: boolean }[] }[] = [0, 1].map(() => ({ drives: false, from: 0, sent: [] }));
  constructor(private same: boolean) {
    const { at } = this;
    /** End `k` hears end `1 - k`: while that drives, `heard[k]` holds. */
    const heard = (this.heard = [false, false]);
    const end = (k: number): PinPeer => ({
      get talks() { return heard[k]; },
      attach: (line) => {
        (at[k].line = line), (at[k].from = line.now()), (at[k].sent = []);
        heard[k] = false;
        this.tell(1 - k, { low: false, drives: false }); // (it started again, or was just wired)
      },
      drive: (level, line) => {
        const e = { t: (line.now() - at[k].from) / line.hz, low: level === 0, drives: level !== null };
        if (same) this.tell(1 - k, e);
        else at[k].sent.push(e);
      },
    });
    this.ends = [end(0), end(1)];
  }
  private heard: boolean[];
  private tell(k: number, e: { low: boolean; drives: boolean }) {
    this.heard[k] = e.drives;
    this.at[k].line?.pull(e.low);
  }
  /** A step of the simulation is over. */
  pass() {
    if (this.same) return;
    for (const k of [0, 1]) {
      const { line, sent } = this.at[k], other = this.at[1 - k].line;
      if (!line) continue;
      if (other) for (const e of sent) other.after(Math.round(e.t * other.hz), () => this.tell(1 - k, e));
      this.at[k].sent = [];
      this.at[k].from = line.now();
    }
  }
}

/** What one chip puts on a line of two wires, and what it hears there: `hears` gets the level of the line. */
export class LineEnd {
  bus?: LineBus;
  /** What it puts there: 0, 1, or nothing. */
  level: 0 | 1 | null = null;
  line?: PinLine;
  from = 0;
  sent: { t: number; level: 0 | 1 | null }[] = [];
  constructor(readonly hears: (level: 0 | 1) => void) {}
  attach(line: PinLine) {
    (this.line = line), (this.from = line.now()), (this.sent = []);
  }
  send(level: 0 | 1 | null, line = this.line) {
    if (level === this.level) return;
    this.level = level;
    this.bus?.changed(this, line ? (line.now() - this.from) / line.hz : 0);
  }
}
/** The line: low while any chip puts a 0 there, else high. Chips on the same board hear a change at once, those on another
 *  one in the next step of the simulation, with the time between changes kept (as `PinLink`). */
export class LineBus {
  /** `sees`: the level each other chip has, for this one. */
  private ends: { end: LineEnd; board: string; crossed: boolean; sees: Map<LineEnd, 0 | 1 | null> }[] = [];
  add(end: LineEnd, board: string, crossed: boolean) {
    end.bus = this;
    this.ends.push({ end, board, crossed, sees: new Map() });
    for (const a of this.ends) for (const b of this.ends) a.sees.set(b.end, this.plain(b.end.level, b.crossed));
    this.ends.forEach((e) => this.tell(e));
  }
  private plain = (level: 0 | 1 | null, crossed: boolean) => (level === null || !crossed ? level : ((1 - level) as 0 | 1));
  private tell(e: LineBus['ends'][number]) {
    const levels = [...e.sees.values()].filter((l) => l !== null);
    e.end.hears((levels.length ? this.plain(levels.includes(0) ? 0 : 1, e.crossed)! : 1));
  }
  changed(end: LineEnd, t: number) {
    const from = this.ends.find((e) => e.end === end);
    if (!from) return;
    for (const e of this.ends) if (e.board === from.board) e.sees.set(end, this.plain(end.level, from.crossed)), this.tell(e);
    end.sent.push({ t, level: this.plain(end.level, from.crossed) });
  }
  /** A step of the simulation is over. */
  pass() {
    for (const from of this.ends) {
      for (const e of this.ends) {
        if (e.board === from.board) continue;
        const { line } = e.end;
        for (const { t, level } of from.end.sent) {
          const hear = () => (e.sees.set(from.end, level), this.tell(e));
          if (line) line.after(Math.round(t * line.hz), hear);
          else hear();
        }
      }
      from.end.sent = [];
      if (from.end.line) from.end.from = from.end.line.now();
    }
  }
}
