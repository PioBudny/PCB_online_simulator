// Lessons (Lessons menu): from a circuit on the schematic to the files a maker needs. What each one asks for and how its
// steps are checked: by what the circuits are like and what the simulation gives, so every board that does the job passes.
// The panel is components/Lessons.svelte. The texts are English keys, translated where they are shown.
import { setBuy } from './bom';
import { emptyDoc, syncEnds, type Circuit, type Doc } from './circuit';
import { example } from './examples';
import { routeAll } from './pcb/autoroute';
import { copperOf } from './pcb/copper';
import { drc } from './pcb/drc';
import { groundOf } from './pcb/emc';
import { airwires } from './pcb/ratsnest';
import { compare } from './pcb/sync';
import { emptyPcb, mm, toMm, type Rule } from './pcb/types';
import { ercMessages } from './schematic/erc';
import type { Result } from './simulate';

/** The project at one moment. `sch`: the schematic is shown, and `r` is its result; `made`: the files for production were
 *  downloaded in this lesson. */
export type Look = { doc: Doc; r: Result; sch: boolean; made: boolean };
type Step = { text: string; hint: string; check: (l: Look) => boolean };
/** `done`: a circuit that does all a circuit can do. */
export type Lesson = { id: string; title: string; goal: string; view: 'sch' | '2d'; start: () => Promise<Doc>; done: () => Promise<Doc>; steps: Step[]; learned: string };

/** An LED with at least this current is lit (A). */
const LIT = 5e-4;
const ledAmps = (l: Look, c: Circuit) => Math.max(0, ...c.parts.filter((p) => p.type === 'led' && !l.r.failed.has(p.id)).map((p) => l.r.partI[p.id]?.[0] ?? 0));
const errors = (c: Circuit, ...rules: Rule[]) => drc(c).filter((v) => (rules.length ? rules.includes(v.rule) : v.severity === 'error')).length;
const laid = (c: Circuit) => !!c.parts.length && !!c.pcb!.tracks.length && !airwires(c).length;
const has = (c: Circuit, ...types: string[]) => types.every((t) => c.parts.some((p) => p.type === t));

const LED = 'LED with resistor', BLINKER = 'NE555 LED blinker';
const both = async (name: string): Promise<Doc> => ({ pcb: await example(name, 'pcb'), sch: await example(name, 'sch') });
const board = (pcb: Circuit): Doc => ({ ...emptyDoc(), pcb });
/** The board without its copper. */
const bare = (d: Doc): Doc => ({ ...d, pcb: { ...d.pcb, pcb: { ...d.pcb.pcb!, tracks: [], vias: [], zones: [] } } });
const unpoured = (d: Doc): Doc => ({ ...d, pcb: { ...d.pcb, pcb: { ...d.pcb.pcb!, zones: [] } } });
const routed = (d: Doc): Doc => ({ ...d, pcb: { ...d.pcb, pcb: routeAll(d.pcb).pcb } });

/** The LED's parts on a larger board with its holes, and 1 kΩ on both sides. */
const placed = async (): Promise<Doc> => {
  const d = bare(await both(LED)), b = d.pcb.pcb!, by = 4;
  for (const c of [d.pcb, d.sch]) for (const p of c.parts) if (p.type === 'resistor') p.p.resistance = 1000;
  for (const p of d.pcb.parts) (p.x += by), (p.y += by);
  (b.w += 2 * by), (b.h += 2 * by);
  b.cuts = [[1.5, 1.5], [b.w - 1.5, 1.5], [1.5, b.h - 1.5], [b.w - 1.5, b.h - 1.5]].map(([x, y], k) => ({ id: `c${k + 1}`, pts: [{ x, y }], r: mm(1.6) }));
  syncEnds(d.pcb);
  return d;
};
/** Two resistors on the top whose connection is cut by a track from edge to edge. */
const wall = (): Doc => {
  const r = (id: string, x: number) => ({ id, type: 'resistor', x, y: 6, rot: 0, p: { resistance: 1000 }, fp: '1206' }) as Circuit['parts'][0];
  return board({ parts: [r('R1', 2), r('R2', 12)], wires: [], pcb: { ...emptyPcb(18, 12), nets: [{ id: 'n1', name: 'A', pins: ['R1.b', 'R2.a'] }], tracks: [{ id: 't1', layer: 'F', w: mm(0.5), a: { x: 9, y: 0.4 }, b: { x: 9, y: 11.6 } }] } });
};
/** The blinker with two faults: a track thinner than the rules allow, and a piece of copper that leads nowhere. */
const faulty = async (): Promise<Doc> => {
  const d = await both(BLINKER), b = d.pcb.pcb!, long = b.tracks.reduce((m, t) => (Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y) > Math.hypot(m.a.x - m.b.x, m.a.y - m.b.y) ? t : m));
  return { ...d, pcb: { ...d.pcb, pcb: { ...b, tracks: [...b.tracks.map((t) => (t === long ? { ...t, w: mm(0.1) } : t)), { ...long, id: 't999', layer: long.layer === 'F' ? 'B' : 'F', w: mm(0.25), a: { x: 0.6, y: b.h - 0.6 }, b: { x: 1.6, y: b.h - 0.6 } }] } } };
};
const numbered = (d: Doc): Doc => {
  const c = structuredClone(d.pcb), b = c.pcb!;
  setBuy(c, ['U1'], { lcsc: 'C7593' });
  b.texts = [...(b.texts ?? []), { id: 's1', x: b.w / 2, y: b.h - 0.5, text: 'BLINK 1', size: 1, w: 0.15, rot: 0, layer: 'FS' }];
  return { ...d, pcb: c };
};

export const LESSONS: Lesson[] = [
  {
    id: 'schematic', view: 'sch', title: 'Draw a schematic',
    goal: 'A schematic says what is joined with what, not where the parts stand. Draw a battery that lights an LED through a resistor.',
    start: async () => emptyDoc(), done: async () => ({ ...emptyDoc(), sch: await example(LED, 'sch') }),
    steps: [
      { text: 'Put a 9 V battery, a resistor and an LED on the schematic.', hint: 'Click them in the list of components, then drag the symbols apart.', check: (l) => has(l.doc.sch, 'battery', 'resistor', 'led') },
      { text: 'Join them in a ring so that the LED lights.', hint: 'Click a pin, then the one to join it with: plus of the battery, resistor, LED, minus. The LED conducts in the direction of its arrow.', check: (l) => l.sch && ledAmps(l, l.doc.sch) >= LIT },
      { text: 'Leave no pin forgotten: the list of problems has nothing to say about the wiring.', hint: 'The triangle at the top lists the problems. A pin that stays free on purpose gets a cross: right-click it.', check: (l) => !ercMessages(l.doc.sch).length },
    ],
    learned: 'The simulation runs on the schematic too, so you know that the circuit works before there is a board.',
  },
  {
    id: 'board', view: '2d', title: 'From the schematic to a board',
    goal: 'The board gets the parts of the schematic with their cases. Then you decide where they stand.',
    start: async () => ({ ...emptyDoc(), sch: await example(LED, 'sch') }), done: placed,
    steps: [
      { text: 'Carry the schematic over to the board.', hint: 'Board → Schematic and board, then the button at the bottom of that window.', check: (l) => !!l.doc.sch.parts.length && !!l.doc.pcb.parts.length && !compare(l.doc.sch, l.doc.pcb).some((d) => d.kind === 'missing') },
      { text: 'Give the resistor on the board 1 kΩ and carry that back to the schematic.', hint: 'Right-click the resistor and type 1k. In Board → Schematic and board choose then: the board is right.', check: (l) => [l.doc.pcb, l.doc.sch].every((c) => { const r = c.parts.filter((p) => p.type === 'resistor'); return r.length && r.every((p) => +p.p.resistance === 1000); }) },
      { text: 'Give the board a mounting hole in each corner, clear of the parts.', hint: 'Right-click the empty board: there you can type a larger size and press Holes in the corners. Then drag the parts away from the holes.', check: (l) => (l.doc.pcb.pcb!.cuts ?? []).filter((k) => k.pts.length === 1).length >= 4 && !errors(l.doc.pcb) && !errors(l.doc.pcb, 'outside', 'overlap') },
    ],
    learned: 'The place of the parts decides how easy the tracks are. Change the schematic later and carry it over again: what fits stays as it is.',
  },
  {
    id: 'tracks', view: '2d', title: 'Lay the tracks',
    goal: 'Tracks of copper take the place of the thin lines. When all are laid, the current flows.',
    start: async () => bare(await both(LED)), done: async () => both(LED),
    steps: [
      { text: 'Lay the first track.', hint: 'Take the Track tool (X), click a pad at the end of a thin line, then the pad at its other end. Every click between them makes a corner.', check: (l) => !!l.doc.pcb.pcb!.tracks.length },
      { text: 'Lay all the others.', hint: 'The number of connections still to lay is at the bottom left. The autorouter lays them all: Board → Lay all tracks.', check: (l) => laid(l.doc.pcb) },
      { text: 'The LED on the board lights, and no rule is broken.', hint: 'The triangle at the top names the faults and mends many of them with one click.', check: (l) => laid(l.doc.pcb) && !errors(l.doc.pcb) && !l.sch && ledAmps(l, l.doc.pcb) >= LIT },
    ],
    learned: 'V looks at the same board in 3D. Right-click a track to see its current and how much it can carry.',
  },
  {
    id: 'layers', view: '2d', title: 'Cross a track on the other side',
    goal: 'Two tracks on one layer may not cross. A via, a hole lined with copper, leads one of them to the other side and back.',
    start: async () => wall(), done: async () => routed(wall()),
    steps: [
      { text: 'Start a track at R1 and bring it to the bottom with a via.', hint: 'Take the Track tool (X), click the right pad of R1, click in front of the wall and press V (on a phone: tap the bottom layer in the Layers box): a via, and the track goes on at the bottom.', check: (l) => l.doc.pcb.pcb!.vias.length > 0 && l.doc.pcb.pcb!.tracks.some((t) => t.layer === 'B') },
      { text: 'Pass under the wall, come up again and end on R2.', hint: 'Press V once more behind the wall: R2 has its pads only on the top.', check: (l) => l.doc.pcb.pcb!.vias.length > 1 && !airwires(l.doc.pcb).length },
      { text: 'Leave the wall whole and keep all rules.', hint: 'The wall is the track from edge to edge. Ctrl+Z brings it back if it was moved or cut.', check: (l) => !airwires(l.doc.pcb).length && !errors(l.doc.pcb) && copperOf(l.doc.pcb).items.some((x) => x.kind === 'track' && x.mask === 1 && x.pts.some((p) => p.y < 1) && !(copperOf(l.doc.pcb).nets.get(copperOf(l.doc.pcb).node.get(x.ref)!)?.size)) },
    ],
    learned: 'PgUp and PgDn change the layer you look at, Ctrl+H dims the others.',
  },
  {
    id: 'ground', view: '2d', title: 'Pour a ground area',
    goal: 'Most boards fill the free space with copper joined to ground: fewer tracks to lay, less interference, cooler parts.',
    start: async () => unpoured(routed(bare(await both(BLINKER)))), done: async () => { const d = routed(bare(await both(BLINKER))), b = d.pcb.pcb!; return { ...d, pcb: { ...d.pcb, pcb: { ...b, zones: [{ id: 'z1', layer: 'B' as const, net: groundOf(b)!.id, pts: [{ x: 0, y: 0 }, { x: b.w, y: 0 }, { x: b.w, y: b.h }, { x: 0, y: b.h }] }] } } }; },
    steps: [
      { text: 'Draw a copper area.', hint: 'Take the Copper area tool (Z) and click its corners, then the first one again. The arrow beside the tool fills the whole board at once.', check: (l) => !!l.doc.pcb.pcb!.zones.length },
      { text: 'Join it to the net GND.', hint: 'Right-click the area and choose the net in its window.', check: (l) => l.doc.pcb.pcb!.zones.some((z) => z.net && z.net === groundOf(l.doc.pcb.pcb!)?.id) },
      { text: 'Let it cover at least half of the board without breaking a rule.', hint: 'Drag the corners of the area out to the edges of the board: the copper keeps its distance from the edge and other nets by itself.', check: (l) => { const b = l.doc.pcb.pcb!, area = (p: { x: number; y: number }[]) => Math.abs(p.reduce((s, q, k) => { const n = p[(k + 1) % p.length]; return s + q.x * n.y - n.x * q.y; }, 0)) / 2; return b.zones.some((z) => z.net === groundOf(b)?.id && area(z.pts) >= 0.5 * b.w * b.h) && !errors(l.doc.pcb); } },
    ],
    learned: 'Pads of the same net are joined to the area by thin spokes, so that the iron can still heat them.',
  },
  {
    id: 'rules', view: '2d', title: 'Find and mend the faults',
    goal: 'A maker can only do what the design rules allow. This board has two faults: the check finds them.',
    start: faulty, done: () => both(BLINKER),
    steps: [
      { text: 'Make the track that is too thin as wide as the rules ask.', hint: 'Board → Constraints and DRC… lists the findings. Click one to go there, or press Fix it beside it.', check: (l) => !!l.doc.pcb.parts.length && !errors(l.doc.pcb, 'width') },
      { text: 'Take off the copper that leads nowhere.', hint: 'Select the track and press Del, or press Fix it beside the finding.', check: (l) => !errors(l.doc.pcb, 'dangling') },
      { text: 'Nothing is missing and no rule is broken.', hint: 'A track that went by mistake comes back with Ctrl+Z.', check: (l) => laid(l.doc.pcb) && !errors(l.doc.pcb) },
    ],
    learned: 'The rules of makers such as JLCPCB are ready to choose in the window of the board.',
  },
  {
    id: 'order', view: '2d', title: 'Files for the maker',
    goal: 'The board is done. A maker needs its Gerber and drill files, and for soldering a list of the parts with their numbers.',
    start: () => both(BLINKER), done: async () => numbered(await both(BLINKER)),
    steps: [
      { text: 'Write a name on the board.', hint: 'Take the Text tool (T), click a free place and type the name.', check: (l) => !!l.doc.pcb.pcb!.texts?.some((t) => t.text.trim() && (t.layer === 'FS' || t.layer === 'BS')) },
      { text: 'Give U1 the number it is ordered by: C7593.', hint: 'Edit → Table of parts…, in the column LCSC.', check: (l) => l.doc.pcb.parts.some((p) => p.id === 'U1' && /^C\d+$/i.test(p.buy?.lcsc ?? '')) },
      { text: 'Download the files as one ZIP.', hint: 'File → Files for production…, then Download all (ZIP). The window says first whether a rule is broken.', check: (l) => l.made && !errors(l.doc.pcb) },
    ],
    learned: 'The ZIP goes to the maker as it is. Look at the files yourself first: File → Look at Gerber files….',
  },
];

/** How many steps are done, from the first one on. */
export function stepsDone(lesson: Lesson, l: Look): number {
  const k = lesson.steps.findIndex((s) => !s.check(l));
  return k < 0 ? lesson.steps.length : k;
}

const KEY = 'pcb-lessons';
/** Kept in the browser: the lessons finished so far, and the one that is open. */
export type Kept = { finished: string[]; open: string | null };
export function loadLessons(): Kept {
  const known = (id: unknown) => LESSONS.some((l) => l.id === id);
  try {
    const k = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { finished: Array.isArray(k.finished) ? k.finished.filter(known) : [], open: known(k.open) ? k.open : null };
  } catch {
    return { finished: [], open: null };
  }
}
export function saveLessons(k: Kept) {
  try { localStorage.setItem(KEY, JSON.stringify(k)); } catch { /* the browser keeps nothing: they are open only now */ }
}
