// The page's side of the Arduino compiler: one worker (./worker.ts), started on the first compile.
import type { Result } from './compile';

let worker: Worker | null = null;
let next = 0;
const waiting = new Map<number, (r: Result | { failed: string }) => void>();

/** Compiles a sketch in the worker; `failed` (why) when the compiler itself could not be loaded. */
export function compileSketch(src: string): Promise<Result | { failed: string }> {
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      waiting.get(e.data.id)?.(e.data.failed ? { failed: e.data.failed } : e.data.result);
      waiting.delete(e.data.id);
    };
  }
  const id = ++next;
  worker.postMessage({ id, src });
  return new Promise((r) => waiting.set(id, r));
}
