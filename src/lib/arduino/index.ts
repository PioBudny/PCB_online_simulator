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
    // Its file did not come (no internet, or an old page after a new version): the next compile starts another one.
    worker.onerror = (e) => {
      for (const done of waiting.values()) done({ failed: e.message || 'worker' });
      waiting.clear();
      worker?.terminate();
      worker = null;
    };
  }
  const id = ++next;
  worker.postMessage({ id, src });
  return new Promise((r) => waiting.set(id, r));
}
