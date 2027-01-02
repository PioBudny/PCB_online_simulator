// The debugger of the boards' programs as the page sees it: breakpoints at lines, steps, and what a stopped program holds.
// The Nano's works on the compiled program (avr.ts, with dwarf.ts), the MicroPython boards' inside the program (python.ts).

/** A variable or register; `value` is null when it has none now (kept only in a register that was used again). */
export type Value = { name: string; value: string | null; type?: string };
/** A function that is running; line 0: not in the user's program (the Arduino core). */
export type Frame = { name: string; line: number; locals: Value[] };
export type Stop = { stack: Frame[]; globals: Value[]; registers?: Value[] };
/** How a stopped program goes on: freely, or to the next line, into a call, or out of the function. */
export type Go = 'run' | 'over' | 'into' | 'out';

export interface Debugger {
  /** The program that is loaded instead of the board's own. */
  readonly params: { hex: string } | { script: string };
  /** Where the program stands; undefined while it runs. */
  stop?: Stop;
  /** The board's emulator, again after each load of the circuit. */
  attach(board: object | undefined): void;
  /** Called after each step of the simulation: has it stopped? */
  poll(): void;
  /** Breakpoints at lines; `placed` says at which line one really stops (the next that has code). */
  setBreakpoints(lines: number[]): void;
  placed(line: number): number | undefined;
  go(how: Go): void;
  pause(): void;
  /** Takes the debugger's own messages out of what the board printed. */
  heard?(text: string): string;
}

/** The commands of the debugger with their keys, as in VS Code. */
export const COMMANDS = [
  { does: 'run', icon: '▶', name: 'Continue', key: 'F5' },
  { does: 'pause', icon: '❚❚', name: 'Pause', key: 'F6' },
  { does: 'over', icon: '↷', name: 'Step over', key: 'F10' },
  { does: 'into', icon: '↓', name: 'Step into', key: 'F11' },
  { does: 'out', icon: '↑', name: 'Step out', key: 'Shift+F11' },
  { does: 'restart', icon: '↻', name: 'Restart', key: 'Ctrl+Shift+F5' },
  { does: 'stop', icon: '■', name: 'Stop', key: 'Shift+F5' },
] as const;
export type Command = (typeof COMMANDS)[number]['does'];
