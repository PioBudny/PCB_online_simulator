// The debugger of the Nano: breakpoints, steps and variables of a sketch compiled with debug information. The engine's
// emulator stops at addresses; here they become lines, calls and values (dwarf.ts).
import { DebugInfo, leaf, type Memory, type Regs } from './dwarf';
import type { Debugger, Go, Stop, Value } from './types';

/** What of the engine's ATmega328P is used here. */
type Mcu = {
  setBreakpoints(a: number[]): void; stepTo(a: number[], minSp: number): void; resume(): void; pausedAt(): number | null; _pause(pc: number): void;
  debugSnapshot(): { pc: number; sp: number; sreg: number; registers: Uint8Array }; readData(at: number, n: number): Uint8Array;
};
type At = Regs & { line: number; name: string };
const PORTS: [string, number][] = ['B', 'C', 'D'].flatMap((p, k) => [[`PORT${p}`, 0x25 + 3 * k], [`DDR${p}`, 0x24 + 3 * k], [`PIN${p}`, 0x23 + 3 * k]] as [string, number][]);
const hex = (n: number, digits: number) => '0x' + n.toString(16).toUpperCase().padStart(digits, '0');

export class AvrDebugger implements Debugger {
  readonly params: { hex: string };
  stop?: Stop;
  private info: DebugInfo;
  private mcu?: Mcu;
  private lines: number[] = [];
  /** Addresses where lines begin, without the entries of functions (their variables are not set up yet there). */
  private starts: { addr: number; line: number }[];
  private frames: At[] = [];

  /** `entry`: stop at the first line of setup(). */
  constructor(hexFile: string, elf: Uint8Array, private entry: boolean) {
    this.params = { hex: hexFile };
    this.info = new DebugInfo(elf);
    const { rows, funcs } = this.info;
    this.starts = rows.filter((r) => {
      const f = funcs.find((f) => r.addr >= f.low && r.addr < f.high);
      return r.stmt && f && !(r.addr === f.low && r.line === f.line && rows.some((q) => q.addr > f.low && q.addr < f.high));
    });
  }

  attach(board: object | undefined) {
    const fresh = board !== this.mcu;
    this.mcu = board as Mcu | undefined;
    if (!this.mcu?.setBreakpoints) return void (this.mcu = undefined);
    if (fresh) {
      this.stop = undefined;
      // (The engine counts a step only from a stop, but takes its addresses at any time.)
      if (this.entry) this.mcu.stepTo(this.entryAt(), 0);
    }
    this.mcu.setBreakpoints(this.addresses());
  }
  private entryAt() {
    const f = this.info.funcs.find((f) => f.name === 'setup') ?? this.info.funcs.find((f) => f.name === 'main');
    return f ? [this.starts.find((s) => s.addr >= f.low)?.addr ?? f.low] : [];
  }

  placed(line: number) {
    return this.starts.reduce<number | undefined>((best, s) => (s.line >= line && (best === undefined || s.line < best) ? s.line : best), undefined);
  }
  setBreakpoints(lines: number[]) {
    this.lines = lines;
    this.mcu?.setBreakpoints(this.addresses());
  }
  /** One address for each line, its first. */
  private addresses() {
    return this.lines.flatMap((l) => this.starts.find((s) => s.line === this.placed(l))?.addr ?? []);
  }

  private memory: Memory = (at, n) => this.mcu!.readData(at, n);
  poll() {
    if (this.stop || !this.mcu || this.mcu.pausedAt() === null) return;
    const s = this.mcu.debugSnapshot(), { info, memory } = this;
    let at: Regs | undefined = { r: [...s.registers], sp: s.sp, pc: s.pc };
    this.frames = [];
    const stack: Stop['stack'] = [];
    for (let k = 0; at && k < 24; k++) {
      // A caller stands after its call, which may be the last thing of its line.
      const here: Regs = k ? { ...at, pc: at.pc - 2 } : at;
      const name = info.nameAt(here.pc);
      if (k && name === '?') break;
      const next: Regs | undefined = info.unwind(here, memory) ?? (k ? undefined : leaf(here, memory));
      this.frames.push({ ...at, line: info.lineAt(here.pc), name });
      stack.push({ name, line: info.lineAt(here.pc), locals: info.locals(here, next?.sp ?? 0, memory) });
      at = next;
    }
    this.stop = { stack, globals: info.globalValues({ r: [], sp: 0, pc: 0 }, memory), registers: this.registers(s) };
  }
  private registers(s: ReturnType<Mcu['debugSnapshot']>): Value[] {
    return [
      { name: 'PC', value: hex(s.pc, 4) }, { name: 'SP', value: hex(s.sp, 4) },
      { name: 'SREG', value: [...'CZNVSHTI'].map((f, k) => (s.sreg & (1 << k) ? f : '–')).reverse().join('') },
      ...PORTS.map(([name, at]) => ({ name, value: '0b' + this.memory(at, 1)[0].toString(2).padStart(8, '0') })),
      ...Array.from(s.registers, (v, k) => ({ name: `R${k}`, value: `${hex(v, 2)}  ${v}` })),
    ];
  }

  go(how: Go) {
    if (!this.mcu || !this.stop) return;
    this.stop = undefined;
    if (how === 'run') return this.mcu.resume();
    // From the line of the sketch that is running: the calls below it (the core's delay, say) are passed over.
    const k = this.frames.findIndex((f) => f.line), at = this.frames[k], caller = this.frames[k + 1];
    const func = at && this.info.funcs.find((f) => at.pc - (k && 2) >= f.low && at.pc - (k && 2) < f.high);
    const inside = (f: typeof func) => this.starts.filter((s) => f && s.addr >= f.low && s.addr < f.high);
    if (how !== 'into' && func && !caller?.line) {
      // setup() or loop(), called by the core: next comes loop() from its start, however deep its variables put the stack.
      const again = inside(this.info.funcs.find((f) => f.name === 'loop')).slice(0, 1);
      return this.mcu.stepTo([...again, ...(how === 'over' ? inside(func).filter((s) => s.line !== at.line) : [])].map((s) => s.addr), 0);
    }
    // The same line counts again only when its function was left.
    const lines = this.starts.filter((s) => how === 'out' || !func || s.line !== at.line || s.addr < func.low || s.addr >= func.high).map((s) => s.addr);
    const back = caller?.line ? [caller.pc] : [];
    this.mcu.stepTo([...lines, ...back], how === 'into' || !at ? 0 : how === 'over' ? at.sp : (caller?.sp ?? at.sp));
  }
  pause() {
    if (this.mcu && !this.stop) this.mcu._pause(this.mcu.debugSnapshot().pc), this.poll();
  }
}
