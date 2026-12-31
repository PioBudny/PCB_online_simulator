// The HDL compiler as the app uses it (loaded only when a circuit has an FPGA board): source text and pins in, a
// running design or messages out.
import { Design } from './codegen';
import { HdlError, type Netlist, type Note, type Port } from './ir';
import { place, writePcf, CLOCK, type FpgaBoardInfo, type Placed } from './pins';
import { readVerilog } from './verilog';
import { readVhdl } from './vhdl';

export type Lang = 'vhdl' | 'sv';
export type Message = { kind: 'error' | 'warning' | 'note'; line: number; text: string };
export type Compiled = { design: Design; placed: Placed[]; pcf: string; messages: Message[]; top: string; ports: Port[] };

/** VHDL or SystemVerilog, from the text itself (a file picked from disk, a pasted program). */
export const guessLang = (src: string): Lang => (/^\s*(library|entity|use|architecture|package)\b/im.test(src.replace(/--.*/g, '')) && !/\bendmodule\b/.test(src) ? 'vhdl' : 'sv');

/** Compiles a design for a board; on an error only the messages are given. */
export function compile(src: string, lang: Lang, pcf: string, board: FpgaBoardInfo): Compiled | { messages: Message[] } {
  try {
    const net: Netlist = lang === 'vhdl' ? readVhdl(src) : readVerilog(src);
    const messages: Message[] = net.notes.map((n: Note) => ({ ...n }) as Message);
    const placed = place(net.ports, pcf, board);
    const clock = placed.find((p) => p.pin === CLOCK)?.wire.port;
    const design = new Design(net, clock?.name);
    for (const { name, line } of design.latched)
      messages.push({ kind: 'warning', line, text: `"${name}" keeps its value on some path through this process: a latch. Give it a value on every path, or set it at a clock edge.` });
    for (const p of placed)
      if (!p.pin) messages.push({ kind: 'warning', line: p.wire.port.line, text: `"${p.wire.name}" is not connected to a pin${p.wire.port.dir === 'out' ? '' : ' and reads 0'}.` });
    return { design, placed, pcf: writePcf(placed, board), messages, top: net.top, ports: net.ports };
  } catch (e) {
    if (!(e instanceof HdlError)) console.error(e);
    return { messages: [{ kind: 'error', line: e instanceof HdlError ? e.line : 0, text: (e as Error).message }] };
  }
}
