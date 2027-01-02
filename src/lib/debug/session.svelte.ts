// A debugging session of one board, as its Program window shows it: breakpoints, where the program stands and what it
// holds. The work is done by the debuggers (avr.ts, python.ts), which are loaded with the first session.
import { tick } from 'svelte';
import { tr } from '../i18n';
import type { Sim } from '../simulate';
import { compileSketch, loadFailed } from '../arduino';
import type { Debugger, Go, Stop } from './types';

export class DebugSession {
  /** Lines with a breakpoint, in order; they stay between the sessions. */
  breakpoints = $state.raw<number[]>([]);
  /** off; starting: being compiled; runs, or stopped (then `stop` says where). */
  state = $state<'off' | 'starting' | 'runs' | 'stopped'>('off');
  stop = $state.raw<Stop>();
  /** The function of the call stack whose variables are shown. */
  frame = $state(0);
  error = $state('');
  /** All breakpoints are skipped, as with CubeIDE's button; they stay where they are. */
  muted = $state(false);
  /** The line of "Run to this line", a breakpoint until the program next stops. */
  private once = 0;
  /** Values at the stop before, by place: the changed ones are marked. */
  private before = new Map<string, string | null>();
  private now = new Map<string, string | null>();
  private debugger?: Debugger & { shift?: number };
  private count = 0;

  /** `run`: lets simulated time go on. */
  constructor(private sim: Sim, private id: string, private run: () => void) {}

  get on() {
    return this.state === 'runs' || this.state === 'stopped';
  }
  /** Lines that the debugger put before the program (python.ts). */
  get shift() {
    return this.debugger?.shift ?? 0;
  }
  /** The line to mark in the editor: of the chosen function. */
  get line() {
    return this.stop?.stack[this.frame]?.line ?? 0;
  }

  /** Starts the program anew in the debugger. It stops at its first line, unless there are breakpoints. */
  async start(python: boolean, src: string) {
    const turn = ++this.count;
    const first = this.muted || !this.breakpoints.length;
    this.once = 0;
    this.error = '';
    this.state = 'starting';
    try {
      let d: Debugger;
      if (python) d = new (await import('./python')).PythonDebugger(src, first);
      else {
        const [{ AvrDebugger }, r] = await Promise.all([import('./avr'), compileSketch(src, true)]);
        if ('failed' in r) throw new Error(loadFailed(r.failed));
        if (!r.hex || !r.elf) throw new Error(tr('The sketch could not be compiled for the debugger.'));
        d = new AvrDebugger(r.hex, r.elf, first);
      }
      // The program itself was put on the board a moment ago: the simulation takes that first.
      await tick();
      if (turn !== this.count) return;
      this.debugger = d;
      this.debugger.setBreakpoints(this.armed());
      this.forget();
      this.sim.debug(this.id, d);
      this.state = 'runs';
      this.run();
    } catch (e) {
      if (turn !== this.count) return;
      this.end();
      this.error = e instanceof Error ? e.message : String(e);
    }
  }
  /** Ends the session: the board runs its own program from the start. */
  end() {
    this.count++;
    if (this.debugger) this.sim.debug(this.id);
    this.debugger = undefined;
    this.state = 'off';
    this.forget();
  }
  private forget() {
    this.stop = undefined;
    this.frame = 0;
    this.before = new Map();
    this.now = new Map();
  }

  go(how: Go) {
    if (this.state !== 'stopped') return;
    this.debugger!.go(how);
    this.read();
    this.run();
  }
  pause() {
    if (this.state !== 'runs') return;
    this.debugger!.pause();
    this.run();
  }
  toggle(line: number) {
    this.place(this.breakpoints.includes(line) ? this.breakpoints.filter((l) => l !== line) : [...this.breakpoints, line]);
  }
  place(lines: number[]) {
    this.breakpoints = [...new Set(lines)].sort((a, b) => a - b);
    this.arm();
  }
  private armed() {
    return [...(this.muted ? [] : this.breakpoints), ...(this.once ? [this.once] : [])];
  }
  private arm() {
    this.debugger?.setBreakpoints(this.armed());
  }
  mute() {
    this.muted = !this.muted;
    this.arm();
  }
  /** Goes on until it comes to a line (or to a breakpoint before it). */
  until(line: number) {
    if (this.state !== 'stopped') return;
    this.once = line;
    this.arm();
    this.go('run');
  }
  /** Does a breakpoint there never stop (no code at that line or after it)? */
  idle(line: number) {
    return this.on && this.debugger?.placed(line) === undefined;
  }

  /** Called a few times a second: has the program stopped? */
  read() {
    const stop = this.debugger?.stop;
    if (stop === this.stop) return;
    this.stop = stop;
    this.state = stop ? 'stopped' : 'runs';
    if (!stop) return;
    if (this.once) (this.once = 0), this.arm();
    this.frame = Math.max(0, stop.stack.findIndex((f) => f.line > 0));
    this.before = this.now;
    this.now = new Map([
      ...stop.globals.map((v) => [`:${v.name}`, v.value] as const),
      ...(stop.registers ?? []).map((v) => [`%${v.name}`, v.value] as const),
      // (Counted from the outermost function, which keeps its place while others are called.)
      ...stop.stack.flatMap((f, k) => f.locals.map((v) => [`${stop.stack.length - k}${f.name}:${v.name}`, v.value] as const)),
    ]);
  }
  /** Has a value changed since the last stop? `frame`: of a function's variable, '%' of a register, '' of a global one. */
  changed(name: string, frame: number | '' | '%' = '') {
    const key = typeof frame === 'number' ? `${this.stop!.stack.length - frame}${this.stop!.stack[frame].name}:${name}` : frame === '%' ? `%${name}` : `:${name}`;
    return this.before.has(key) && this.before.get(key) !== this.now.get(key);
  }
  /** What a name stands for where the program is, for the tip over the code. */
  valueOf(name: string) {
    const of = (list?: { name: string; value: string | null }[]) => list?.find((v) => v.name === name);
    return (of(this.stop?.stack[this.frame]?.locals) ?? of(this.stop?.globals))?.value ?? undefined;
  }
}
