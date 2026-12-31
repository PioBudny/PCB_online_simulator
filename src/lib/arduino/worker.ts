// Web Worker that compiles Arduino sketches (./compile.ts) off the page's thread. The compiler's files are fetched
// from avr/ on the first compile (about 5.5 MB; the offline version keeps them) and kept for the next ones.
import { compile, unpack, TOOLS, type Factory, type Tool, type Toolchain } from './compile';

declare const __AVR__: string; // version of the compiler (vite.config.ts)
const base = new URL(`../avr/${__AVR__}/`, location.href); // the worker lives in assets/ (the dev server serves avr/ under any path)
/** A gzipped file of the compiler. Named .z, not .gz: servers send .gz files as gzip-encoded, which the browser
 *  would unpack itself (and some fail at it); a file that arrives unpacked anyway is taken as it is. */
const gunzip = async (name: string) => {
  const res = await fetch(new URL(name + '.txt', base)) /* preview: base64 text */;
  if (!res.ok) throw new Error(`${name}: ${res.status}`);
  const bytes = Uint8Array.from(atob((await res.text()).trim()), (c) => c.charCodeAt(0));
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
};

const tools = new Map<Tool, Promise<{ factory: Factory; wasm: WebAssembly.Module }>>();
const load = (name: Tool) => {
  let p = tools.get(name);
  if (!p) {
    p = Promise.all([import(/* @vite-ignore */ new URL(`${name}.mjs`, base).href), gunzip(`${name}.wasm.z`).then((b) => WebAssembly.compile(b as BufferSource))])
      .then(([m, wasm]) => ({ factory: m.default as Factory, wasm }));
    p.catch(() => tools.delete(name)); // offline: try again later
    tools.set(name, p);
  }
  return p;
};
let files: Promise<Map<string, Uint8Array>> | null = null;

self.onmessage = async (e: MessageEvent<{ id: number; src: string }>) => {
  const { id, src } = e.data;
  try {
    files ??= gunzip('files.pack.z').then(unpack);
    files.catch(() => (files = null));
    const [f] = await Promise.all([files, ...TOOLS.map(load)]);
    const tc: Toolchain = { files: f, tool: load };
    self.postMessage({ id, result: await compile(src, tc) });
  } catch (err) {
    self.postMessage({ id, failed: `The compiler could not be loaded (${(err as Error).message}). It is downloaded once, on the first compile: check the internet connection.` });
  }
};
