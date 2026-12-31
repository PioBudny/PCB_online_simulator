// The ready circuits of the Circuits menu: their list, and one of them as a board or as a schematic. The circuits lie in
// examples-data.json (made by scripts/examples/make.test.ts) and are fetched when the first one is opened.
import { PART } from './parts';
import { emptySch, syncEnds, type Circuit, type Doc } from './circuit';
import { EXAMPLES, type Example } from './examples-list';

export { EXAMPLES, type Example };
type Data = { group: string; name: string; pcb: Circuit; sch?: Circuit };
/** Only parameters other than the usual ones are kept in the file. */
export function whole(c: Circuit): Circuit {
  const out = structuredClone(c);
  for (const p of out.parts) p.p = { ...PART[p.type].defaults, ...p.p };
  syncEnds(out);
  return out;
}
let data: Promise<Data[]> | undefined;
const get = () => (data ??= import('./examples-data.json').then((m) => m.default as unknown as Data[]));

export async function example(name: string, view: 'pcb' | 'sch'): Promise<Circuit> {
  const e = (await get()).find((x) => x.name === name), c = e?.[view];
  if (!c) throw new Error(`no example ${name}`);
  return whole(c);
}
/** What the first visit starts with: an NE555 blinker whose speed a knob sets. */
export async function starter(): Promise<Doc> {
  const name = 'NE555 LED blinker with a speed knob (potentiometer)';
  return { pcb: await example(name, 'pcb'), sch: await example(name, 'sch').catch(emptySch) };
}
