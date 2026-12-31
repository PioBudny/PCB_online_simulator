// For the unit tests: a circuit from a list of parts and of what is joined ("nano.d10 u.10"), without choosing places (cables join the pads); and
// the boards' emulators and the Arduino compiler from the disk. (Not used by the app.)
import { newPart, terminal, type Circuit, type End } from './circuit';
import { compile, type Factory, type Toolchain } from './arduino/compile';
import { packFiles } from '../../tools/arduino/compiler-files.mjs';
import { ready } from './mcu';
import type { Params } from './parts/types';
import { area } from './place';
import { emptyPcb } from './pcb/types';
import { Sim } from './simulate';

const fs = (globalThis as unknown as { process: { getBuiltinModule(m: string): { readFileSync(p: string): Uint8Array } } }).process.getBuiltinModule('fs');
const dir = 'node_modules/@horang-corp/avr-gcc-wasm/tools/';
let tc: Toolchain | undefined;
const programs = new Map<string, Promise<string>>();
/** The program that a sketch compiles to. */
export function sketch(src: string): Promise<string> {
  tc ??= {
    files: new Map(packFiles()),
    tool: async (name) => ({ factory: (await import(/* @vite-ignore */ `../../${dir}${name}.mjs`)).default as Factory, wasm: await WebAssembly.compile(fs.readFileSync(dir + name + '.wasm') as BufferSource) }),
  };
  const made = programs.get(src) ?? compile(src, tc).then((r) => {
    if (r.hex === null) throw new Error(r.diagnostics.map((d) => `${d.line}: ${d.text}`).join('\n'));
    return r.hex;
  });
  programs.set(src, made);
  return made;
}

/** `parts`: id → [type, settings]; `nets`: pins that are joined, as "id.pin id.pin …". */
export function bench(parts: Record<string, [string, Params?]>, nets: string[]): Circuit {
  const c: Circuit = { parts: [], wires: [], pcb: emptyPcb(1000, 60) };
  let x = 1;
  for (const [id, [type, p]] of Object.entries(parts)) {
    const inst = { ...newPart(c, type, 0, 0, p), id }, a = area(inst);
    Object.assign(inst, { x: Math.ceil(x - a.x0), y: 40 });
    x = area(inst).x1 + 1;
    c.parts.push(inst);
  }
  const end = (name: string): End => {
    const at = terminal(c, name);
    if (!at) throw new Error(`no pin ${name}`);
    return { ...at.pos, on: name, ...(at.pad && { pad: true as const }) };
  };
  nets.forEach((net, n) => net.trim().split(/\s+/).map(end).forEach((b, k, all) => k && c.wires.push({ id: `w${n}_${k}`, a: all[k - 1], b, color: 'green' })));
  return c;
}

export const bootBoards = (...kinds: Parameters<typeof ready>[0][]) => Promise.all(kinds.map((k) => ready(k, async (path: string) => new Uint8Array(fs.readFileSync(`public/${path}`)))));
export async function boot(c: Circuit) {
  const sim = new Sim();
  sim.load(c);
  await new Promise((r) => setTimeout(r, 0));
  return sim;
}
/** Runs until `done`, at most until `most` seconds. */
export const until = (sim: Sim, done: () => boolean, most: number, step = 0.05) => {
  while (sim.t < most && !done()) sim.advance(step, 1e6);
};
/** Runs until the boards have said something like `what`; returns all they said. */
export function hear(sim: Sim, what: RegExp, most = 6) {
  const said = () => Object.values(sim.serial).join('');
  until(sim, () => what.test(said()), most);
  if (!what.test(said())) throw new Error(`no ${what} in ${sim.t.toFixed(1)} s, but:\n${said().slice(-600)}`);
  return said();
}
export const set = (sim: Sim, c: Circuit, id: string, p: Params) => (Object.assign(c.parts.find((x) => x.id === id)!.p, p), sim.load(c));
