// Writes a schematic as a KiCad 8 file (`.kicad_sch`, described at dev-docs.kicad.org): every symbol as it is drawn here, kept
// inside the file, the wires as they lie here and labels where no way was found for one. kicad-out.ts writes the board.
import type { Circuit, PartInst } from '../circuit';
import { specOf } from '../bom';
import { PART } from '../parts';
import { footprintOf, offBoard } from '../pcb/footprints';
import { captions, route, symbols } from '../schematic/route';
import { marks } from '../schematic/shapes';
import { dirWorld, extent, symbolOf, toWorld, type Sym } from '../schematic/symbols';
import { sheetOf, tree, where } from '../schematic/sheets';
import type { Place } from '../schematic/types';
import { libraryName } from './kicad-out';
import { word, write, type List } from './kicad-list';
import { numbered } from './match';

/** One step of the schematic's grid is 0.1 inch, as in KiCad's own symbols. */
const G = 2.54;
const PAPERS: [string, number, number][] = [['A4', 297, 210], ['A3', 420, 297], ['A2', 594, 420], ['A1', 841, 594], ['A0', 1189, 841]];
/** Room round the drawing, for the frame and its title. */
const EDGE = 10 * G, TITLE = 14 * G;

/** The pads of the case each pin of a part goes to, as on the board (kicad-out.ts). */
export function padNumbers(inst: PartInst): Map<string, string[]> {
  const def = PART[inst.type], out = new Map<string, string[]>(), f = footprintOf(inst), num = numbered(def, f);
  f.pads.forEach((p, k) => out.set(p.pin, [...new Set([...(out.get(p.pin) ?? []), num[k]])]));
  def.pins.forEach((p, k) => out.has(p.id) || out.set(p.id, [f.pads.length ? p.id : String(k + 1)]));
  return out;
}

const none = (): List => ['effects', ['font', ['size', 1.27, 1.27]], ['hide', word('yes')]];
const effects = (size: number, anchor?: string): List => ['effects', ['font', ['size', size, size]], ...(anchor === 'start' || anchor === 'end' ? [['justify', word(anchor === 'start' ? 'left' : 'right')] as List] : [])];
const orient = (at: Place) => `${((at.rot % 4) + 4) % 4}${at.flip ? 'm' : ''}`;

/** The symbols made so far, by name and by what they look like: all sheets share them. */
type Book = { lib: Map<string, List>; known: Map<string, string> };
/** Which sheet is written: `path`: the ids of the sheets above it, from the first file on; `no`: its number, for ids of its own. */
type SheetFile = { path: string; no: number; root: string; book: Book; child: (id: string) => { uuid: string; file: string; page: number; name: string } };
const uid = (no: number, k: number) => `00000000-0000-4000-9${no.toString(16).padStart(3, '0')}-${k.toString(16).padStart(12, '0')}`;

/** The files of a schematic: the first sheet is `title.kicad_sch`, the others beside it. */
export function kicadSheets(c: Circuit, title: string, board?: Circuit, book: Book = { lib: new Map(), known: new Map() }): { name: string; data: string }[] {
  const s = c.sch!, pages = tree(s), names = new Set([title.toLowerCase()]), root = uid(0, 1);
  const file = new Map(pages.map(({ sheet }) => { const base = sheet.name.replace(/[^\w -]/g, '_').trim() || sheet.id.slice(1); let n = base, k = 1; while (names.has(n.toLowerCase())) n = `${base} ${++k}`; names.add(n.toLowerCase()); return [sheet.id, `${n}.kicad_sch`]; }));
  const child = (id: string) => { const k = pages.findIndex((p) => p.sheet.id === id); return { uuid: uid(4095, k + 1), file: file.get(id)!, page: k + 2, name: pages[k].sheet.name }; };
  const path = (id: string): string => (id ? `${path(where(s, id))}/${child(id).uuid}` : `/${root}`);
  return [{ name: `${title}.kicad_sch`, data: kicadSch(sheetOf(c, ''), title, board, { path: path(''), no: 0, root, child, book }) },
    ...pages.map(({ sheet }, k) => ({ name: file.get(sheet.id)!, data: kicadSch(sheetOf(c, sheet.id), title, board, { path: path(sheet.id), no: k + 1, root, child, book }) }))];
}

/** The symbols of those files as a library, `PCB_simulator.kicad_sym`. */
export const kicadSymbols = ({ lib }: Book) => write(['kicad_symbol_lib', ['version', word('20231120')], ['generator', 'PCB_simulator'], ['generator_version', '8.0'], ...[...lib].map(([name, [, , ...rest]]): List => ['symbol', name, ...rest])]) + '\n';

export function kicadSch(c: Circuit, title: string, board?: Circuit, on?: SheetFile): string {
  const s = c.sch!, list = symbols(c, s), notes = new Map(captions(c, list).map((k) => [k.ref, k])), wires = route(c, s);
  let made = 0;
  const id = () => uid(on?.no ?? 0, ++made), root = id(), way = on?.path ?? `/${root}`;
  const all = [...list.map((l) => extent(l.sym, l.at)), ...[...notes.values()].map((n) => n.box), ...wires.flatMap((g) => g.branches.flatMap((b) => b.pts.map((p) => [p.x, p.y, p.x, p.y])))];
  const lo = [0, 1].map((k) => Math.floor(Math.min(...all.map((b) => b[k]), Infinity))), hi = [2, 3].map((k) => Math.ceil(Math.max(...all.map((b) => b[k]), -Infinity)));
  const size = all.length ? [(hi[0] - lo[0]) * G + 2 * EDGE, (hi[1] - lo[1]) * G + 2 * EDGE + TITLE] : [0, 0];
  const paper = PAPERS.find(([, w, h]) => size[0] <= w && size[1] <= h);
  const at = (p: { x: number; y: number }, name = 'at', ...rest: number[]): List => [name, (p.x - lo[0]) * G + EDGE, (p.y - lo[1]) * G + EDGE, ...rest];

  /** The symbols of the file by name: one for each drawing and way it is turned. */
  const { lib, known } = on?.book ?? { lib: new Map<string, List>(), known: new Map<string, string>() }, used = new Set<string>();
  function symbol(base: string, sym: Sym, place: Place, svg: string, pins: { id: string; num: string; name: string; hidden?: boolean }[], prefix: string): string {
    const power = !prefix;
    const key = `${base}|${orient(place)}|${svg}|${pins.map((p) => p.num)}`, old = known.get(key);
    if (old) return used.add(old), old;
    let name = `${base}_${orient(place)}`;
    for (let k = 2; lib.has(name); k++) name = `${base}_${orient(place)}_${k}`;
    const own = { ...place, x: 0, y: 0 }, pt = (p: { x: number; y: number }) => { const q = toWorld(own, p.x, p.y); return [q.x * G, -q.y * G]; };
    const line = (w?: number, dash?: boolean): List => ['stroke', ['width', w ? w * G : 0.254], ['type', word(dash ? 'dash' : 'default')]], fill = (yes: boolean): List => ['fill', ['type', word(yes ? 'outline' : 'none')]];
    const drawn = marks(svg).map((m): List => {
      if (m.kind === 'line') { const pts = m.closed ? [...m.pts, m.pts[0]] : m.pts; return ['polyline', ['pts', ...pts.map((p): List => ['xy', ...pt(p)])], line(m.w, m.dash), fill(m.fill)]; }
      if (m.kind === 'circle') return ['circle', ['center', ...pt(m.at)], ['radius', m.r * G], line(m.w), fill(m.fill)];
      // Texts are never upside down or mirrored: they keep the place they take, whichever way the symbol is turned.
      const d = dirWorld(own, 1, 0), [x, y] = pt({ x: m.at.x, y: m.at.y - 0.35 * m.size }), back = d.x < 0 || d.y > 0, side = m.anchor === 'middle' ? 'middle' : (m.anchor === 'start') === back ? 'end' : 'start';
      return ['text', m.text, ['at', x, y, d.y ? 900 : 0], effects(m.size * G * 0.75, side)];
    });
    lib.set(name, ['symbol', `PCB_simulator:${name}`, ...(power ? [['power'] as List] : []), ['pin_numbers', word('hide')], ['pin_names', ['offset', 0], word('hide')], ['exclude_from_sim', word('no')], ['in_bom', word(power ? 'no' : 'yes')], ['on_board', word('yes')],
      ['property', 'Reference', prefix || '#PWR', ['at', 0, 0, 0], none()], ['property', 'Value', name, ['at', 0, 0, 0], none()], ['property', 'Footprint', '', ['at', 0, 0, 0], none()], ['property', 'Datasheet', '', ['at', 0, 0, 0], none()],
      ['symbol', `${name}_0_1`, ...drawn],
      ['symbol', `${name}_1_1`, ...pins.map((p): List => { const [px, py] = sym.pins[p.id]; return ['pin', word(power ? 'power_in' : 'passive'), word('line'), ['at', ...pt({ x: px, y: py }), 0], ['length', 0], ...(p.hidden ? [word('hide')] : []), ['name', p.name, effects(1.27)], ['number', p.num, effects(1.27)]]; })],
    ]);
    known.set(key, name), used.add(name);
    return name;
  }

  const power0 = on ? on.no * 1000 : 0; // numbers of power symbols are not used twice
  const isPort = (ref: string) => s.power.some((p) => p.id === ref && p.kind === 'port');
  const placed = list.filter((q) => !isPort(q.ref) && !q.ref.startsWith('$S')).map(({ ref, sym, at: place }, k): List => {
    const inst = c.parts.find((p) => p.id === ref), own = inst && { ...PART[inst.type] }, power = s.power.find((p) => p.id === ref), note = notes.get(ref);
    let value: string, name: string, foot = '', pins: { id: string; num: string; name: string; hidden?: boolean }[];
    if (inst && own) {
      const num = padNumbers(inst), used = new Set<string>(), what = specOf(inst), merged = symbolOf(inst.type).merge ?? [];
      pins = [];
      const add = (pin: string, as: string, hidden: boolean) => { for (const n of num.get(as) ?? []) if (!used.has(n)) used.add(n), pins.push({ id: pin, num: n, name: own.pins.find((q) => q.id === as)?.name ?? as, ...((hidden || pins.some((q) => q.id === pin)) && { hidden: true }) }); };
      for (const pin of Object.keys(sym.pins)) add(pin, pin, false);
      for (const g of merged) for (const other of g.slice(1)) if (sym.pins[g[0]] && !sym.pins[other]) add(g[0], other, true);
      value = what.value || what.item || what.kind || own.name;
      const there = board?.parts.find((p) => p.id === ref && p.type === inst.type);
      foot = offBoard(inst.type) ? '' : libraryName(there ?? inst);
      name = symbol(inst.type.replace(/[^\w.-]/g, '_'), sym, place, sym.svg(inst.p), pins, /^[A-Za-z]+/.exec(ref)?.[0] ?? 'U');
    } else {
      pins = [{ id: 'p', num: '1', name: '' }];
      value = power?.name ?? '';
      name = symbol(power?.kind ?? 'gnd', sym, place, sym.svg({}), pins, '');
    }
    const box = extent(sym, place), mid = { x: (box[0] + box[2]) / 2, y: box[1] - 0.8 }, spot = note ?? { ...mid, anchor: 'middle' as const };
    // The designator above its value, together where the text stands here.
    const two = note && note.y > box[3] ? 0.8 : 0, up = power ? (dirWorld(place, 0, power.kind === 'gnd' ? 1 : -1).y > 0 ? { x: mid.x, y: box[3] + 0.8 } : mid) : null;
    const shown = (dy: number, size = 1.27) => [at({ x: (up ?? spot).x, y: (up ?? spot).y + dy }, 'at', 0), effects(size, up ? 'middle' : spot.anchor)] as List[];
    return ['symbol', ['lib_id', `PCB_simulator:${name}`], at(place, 'at', 0), ['unit', 1], ['exclude_from_sim', word('no')], ['in_bom', word(inst ? 'yes' : 'no')], ['on_board', word(inst && offBoard(inst.type) ? 'no' : 'yes')], ['dnp', word('no')], ['uuid', id()],
      ['property', 'Reference', inst ? ref : `#PWR${String(power0 + k + 1).padStart(3, '0')}`, ...(inst ? shown(up ? 0 : two ? 0.35 : -0.8) : [at(place, 'at', 0), none()])],
      ['property', 'Value', value, ...shown(up ? 0.2 : two ? 1.15 : 0)], ['property', 'Footprint', foot, at(place, 'at', 0), none()], ['property', 'Datasheet', '', at(place, 'at', 0), none()],
      ...pins.map((p): List => ['pin', p.num, ['uuid', id()]]),
      ['instances', ['project', title, ['path', way, ['reference', inst ? ref : `#PWR${String(power0 + k + 1).padStart(3, '0')}`], ['unit', 1]]]]];
  });

  // Ports are hierarchical labels, blocks are sheets with a pin for each.
  const ports = s.power.filter((p) => p.kind === 'port').map((p): List => { const d = dirWorld(p, 1, 0), turn = d.x > 0 ? 180 : d.x < 0 ? 0 : d.y > 0 ? 90 : 270; return ['hierarchical_label', p.name, ['shape', word('passive')], at(p, 'at', turn), effects(1.27, turn === 180 || turn === 270 ? 'end' : 'start'), ['uuid', id()]]; });
  const blocks = on ? list.filter((q) => q.ref.startsWith('$S')).map(({ ref, sym, at: place }): List => {
    const k = on.child(ref), w = sym.body[2] + 0.3, h = sym.body[3];
    return ['sheet', at(place), ['size', w * G, h * G], ['stroke', ['width', 0.1524], ['type', word('solid')]], ['fill', ['color', 0, 0, 0, word('0.0000')]], ['uuid', k.uuid],
      ['property', 'Sheetname', k.name, at({ x: place.x, y: place.y - 0.3 }, 'at', 0), effects(1.27, 'start')], ['property', 'Sheetfile', k.file, at({ x: place.x, y: place.y + h + 0.6 }, 'at', 0), effects(1.27, 'start')],
      ...Object.entries(sym.pins).map(([p, [x, y]]): List => ['pin', p, word('passive'), at(toWorld(place, x, y), 'at', x ? 0 : 180), effects(1.27, x ? 'end' : 'start'), ['uuid', id()]]),
      ['instances', ['project', title, ['path', way, ['page', String(k.page)]]]]];
  }) : [];

  const drawn: List[] = [], pinAt = new Map(list.flatMap(({ ref, sym, at: place }) => Object.entries(sym.pins).map(([p, [x, y]]) => [`${ref}.${p}`, toWorld(place, x, y)] as const)));
  wires.forEach((g, k) => {
    // KiCad joins wires only at their ends: they are cut where another one of the net ends, or a pin lies on them.
    const lines = g.branches.filter((b) => !b.air).flatMap((b) => b.pts.slice(1).map((p, i) => [b.pts[i], p] as const)).filter(([a, b]) => a.x !== b.x || a.y !== b.y);
    const key = (p: { x: number; y: number }) => `${p.x},${p.y}`, pins = g.pins.flatMap((p) => pinAt.get(p as `${string}.${string}`) ?? []), stops = [...new Map([...lines.flat(), ...pins, ...g.dots].map((p) => [key(p), p])).values()], ends = new Map<string, number>(pins.map((p) => [key(p), 1])), done = new Set<string>();
    for (const [a, b] of lines) {
      const on = stops.filter((p) => Math.min(a.x, b.x) <= p.x && p.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= p.y && p.y <= Math.max(a.y, b.y)).sort((p, q) => p.x - q.x || p.y - q.y);
      for (let i = 1; i < on.length; i++) {
        const [p, q] = [on[i - 1], on[i]], name = `${key(p)} ${key(q)}`;
        if (done.has(name)) continue;
        done.add(name);
        for (const e of [p, q]) ends.set(key(e), (ends.get(key(e)) ?? 0) + 1);
        drawn.push(['wire', ['pts', at(p, 'xy'), at(q, 'xy')], ['stroke', ['width', 0], ['type', word('default')]], ['uuid', id()]]);
      }
    }
    for (const p of stops) if (ends.get(key(p))! > 2) drawn.push(['junction', at(p), ['diameter', 0], ['color', 0, 0, 0, 0], ['uuid', id()]]);
    // No way was found: a label with the same name at both ends.
    const air = g.branches.filter((b) => b.air);
    if (air.length) for (const p of [...new Map(air.flatMap((b) => [b.pts[0], b.pts[b.pts.length - 1]]).map((q) => [`${q.x},${q.y}`, q])).values()]) drawn.push(['label', `N${k + 1}`, at(p, 'at', 0), effects(1.27, 'start'), ['uuid', id()]]);
  });
  for (const r of s.nc ?? []) { const p = pinAt.get(r as `${string}.${string}`); if (p) drawn.push(['no_connect', at(p), ['uuid', id()]]); }
  return write(['kicad_sch', ['version', word('20231120')], ['generator', 'PCB_simulator'], ['generator_version', '8.0'], ['uuid', root], ['paper', ...(paper ? [paper[0]] : ['User', size[0], size[1]])] as List, ['title_block', ['title', title]],
    ['lib_symbols', ...[...used].map((n) => lib.get(n)!)], ...drawn, ...ports, ...placed, ...blocks, ...(on?.no ? [] : [['sheet_instances', ['path', '/', ['page', '1']]] as List])]) + '\n';
}
