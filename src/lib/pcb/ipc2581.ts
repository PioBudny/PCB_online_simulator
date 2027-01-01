// The whole board in one XML file, IPC-2581 revision C: layers and how they are stacked, outline, holes, copper with its
// nets, mask, paste and print, the parts where they stand and a parts list. What Gerber, drill, netlist, position and
// parts files say in many. Millimetres, from the bottom left corner, y up.
import { toBoard, type Circuit, type PartInst, type Pt } from '../circuit';
import { bom, itemOf, specOn } from '../bom';
import { PART } from '../parts';
import { copperOf, type Item } from './copper';
import { cutRing, edgeOf } from './edge';
import { bodyBox, footprintOf, numbered, offBoard } from './footprints';
import { inside, outline } from './geom';
import { netNames } from './netnames';
import { printOf } from './silk';
import { copperThick, kindOf, materialOf, stackOf, thickness } from './stack';
import { textLines } from './strokes';
import { BIT, layersOf, mm, toMm, type Layer } from './types';

type Attrs = Record<string, string | number | boolean | undefined>;
const esc = (s: string) => s.replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const n = (v: number) => String(+v.toFixed(4) || 0);
const el = (name: string, a: Attrs = {}, ...kids: (string | string[])[]) => {
  const at = Object.entries(a).filter(([, v]) => v !== undefined).map(([k, v]) => ` ${k}="${typeof v === 'number' ? n(v) : esc(String(v))}"`).join(''), body = kids.flat().join('');
  return body ? `<${name}${at}>${body}</${name}>\n` : `<${name}${at}/>\n`;
};
/** A name for a reference: a colon would part it in two. */
const named = (s: string) => s.replace(/:/g, '_') || '_';
const layerName = (l: Layer) => (l === 'F' ? 'F_Cu' : l === 'B' ? 'B_Cu' : `In${l}_Cu`);

export function ipc2581(c: Circuit, title: string, when = new Date()): string {
  const b = c.pcb!, cu = copperOf(c), nets = netNames(c), layers = layersOf(b), rim = edgeOf(b), stack = stackOf(b), step = named(title || 'board'), now = when.toISOString().slice(0, 19);
  const at = (p: Pt): Attrs => ({ x: toMm(p.x), y: toMm(b.h - p.y) }), spot = (p: Pt) => el('Location', at(p)), zero = el('Location', { x: 0, y: 0 });

  // Shapes and line widths are kept once, in the dictionaries at the top.
  const shapes = new Map<string, string>(), widths = new Map<string, string>();
  const shape = (xml: string) => { let id = shapes.get(xml); if (!id) shapes.set(xml, (id = `S${shapes.size + 1}`)); return el('StandardPrimitiveRef', { id }); };
  const width = (w: number) => { const k = n(toMm(w)); let id = widths.get(k); if (!id) widths.set(k, (id = `W${widths.size + 1}`)); return el('LineDescRef', { id }); };
  const poly = (tag: string, pts: readonly Pt[], to: (p: Pt) => Attrs = at) => el(tag, {}, el('PolyBegin', to(pts[0])), [...pts.slice(1), pts[0]].map((p) => el('PolyStepSegment', to(p))));
  const path = (pts: readonly Pt[], w: number) => pts.length < 2 ? el('Line', { startX: at(pts[0]).x, startY: at(pts[0]).y, endX: at(pts[0]).x, endY: at(pts[0]).y }, width(w))
    : el('Polyline', {}, el('PolyBegin', at(pts[0])), pts.slice(1).map((p) => el('PolyStepSegment', at(p))), width(w));
  const features = (xml: string) => el('Features', {}, zero, xml);
  /** The shape of a pad round its middle, `by` mm larger all round. */
  const mid = (x: Item): Pt => ({ x: (x.x0 + x.x1) / 2, y: (x.y0 + x.y1) / 2 });
  const padOf = (x: Item, by = 0) => {
    const w = toMm(x.x1 - x.x0) + 2 * by, h = toMm(x.y1 - x.y0) + 2 * by, r = toMm(x.r) + by, m = mid(x);
    if (x.pts.some((p, k) => { const q = x.pts[(k + 1) % x.pts.length]; return Math.abs(p.x - q.x) > 1e-4 && Math.abs(p.y - q.y) > 1e-4; }))
      return shape(el('Contour', {}, poly('Polygon', outline(x, mm(by)), (p) => ({ x: toMm(p.x - m.x), y: toMm(m.y - p.y) }))));
    if (x.pts.length === 1) return shape(el('Circle', { diameter: 2 * r }));
    return shape(x.pts.length === 2 ? el('Oval', { width: w, height: h }) : el('RectRound', { width: w, height: h, radius: r, upperRight: true, upperLeft: true, lowerLeft: true, lowerRight: true }));
  };

  const parts = c.parts.filter((p) => PART[p.type] && !offBoard(p.type)), numbers = new Map(parts.map((p) => [p.id, numbered(PART[p.type], footprintOf(p))]));
  const pinOf = (x: Item) => { const i = x.ref.indexOf('.'), id = x.ref.slice(0, i), pin = x.ref.slice(i + 1); return { id, pin: numbers.get(id)?.[x.pad ?? 0] ?? pin }; };
  const pinRef = (x: Item) => { const { id, pin } = pinOf(x); return el('PinRef', { componentRef: named(id), pin }); };

  // Each kind of case once, as it lies unturned on the top side.
  const packages = new Map<string, { name: string; xml: string }>(), names = new Set<string>();
  const packageOf = (p: PartInst) => {
    const f = footprintOf(p), flat: PartInst = { ...p, x: 0, y: 0, rot: 0, side: undefined }, [x0, y0, x1, y1] = bodyBox(flat), num = numbers.get(p.id)!, key = JSON.stringify([p.type, f.id, f.pads, x0, y0, x1, y1]);
    const old = packages.get(key); if (old) return old.name;
    let name = named(`${p.type}${f.id ? `_${f.id}` : ''}`).replace(/\s+/g, '_');
    for (let k = 2, base = name; names.has(name); k++) name = `${base}_${k}`;
    names.add(name);
    const to = (q: Pt): Attrs => ({ x: toMm(q.x), y: toMm(-q.y) }), box = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], line = width(mm(0.1));
    const pins = f.pads.map((q, k) => {
      const turn = ((-(q.turn ?? 0) % 360) + 360) % 360, size = { width: toMm(q.w), height: toMm(q.h) };
      const s = q.shape === 'round' ? el('Circle', { diameter: toMm(q.w) }) : q.shape === 'oval' ? el('Oval', size) : el('RectRound', { ...size, radius: Math.min(size.width, size.height) * 0.12, upperRight: true, upperLeft: true, lowerLeft: true, lowerRight: true });
      return el('Pin', { number: named(num[k] ?? q.pin), name: named(q.pin), type: q.drill ? 'THRU' : 'SURFACE', electricalType: 'ELECTRICAL' }, turn ? el('Xform', { rotation: turn }) : '', el('Location', to(q)), shape(s));
    });
    const one = num.find((v) => v === '1' || v === 'A1') ?? num[0], drawn = el('Outline', {}, poly('Polygon', box, to), line);
    packages.set(key, { name, xml: el('Package', { name, type: 'OTHER', pinOne: one, pinOneOrientation: 'OTHER' }, drawn, el('PickupPoint', { x: toMm((x0 + x1) / 2), y: -toMm((y0 + y1) / 2) }), el('AssemblyDrawing', {}, drawn), pins) });
    return name;
  };
  const saleName = (p: PartInst) => { const s = specOn(p); return `${itemOf(s)}${s.pkg ? `, ${s.pkg}` : ''}`; };
  const components = parts.map((p) => {
    // Turned counterclockwise; a part at the bottom is mirrored first.
    const o = toBoard(p, 0, 0), e = toBoard(p, p.side ? -1 : 1, 0), turn = (Math.round((Math.atan2(o.y - e.y, e.x - o.x) * 180) / Math.PI) + 360) % 360;
    return el('Component', { refDes: named(p.id), packageRef: packageOf(p), part: saleName(p), layerRef: layerName(p.side || layers.length === 1 ? 'B' : 'F'), mountType: footprintOf(p).pads.every((q) => !q.drill) ? 'SMT' : 'THMT' },
      turn || p.side ? el('Xform', { rotation: turn, mirror: p.side ? true : undefined }) : '', spot(p));
  });

  // Layers from the top: print, paste, mask, copper with the insulation between, and the same again at the bottom.
  type Row = { name: string; fn: string; side: string; thick?: number; spec?: string; span?: [string, string]; polarity?: string };
  const rows: Row[] = [], sheets: Row[] = [], specs: string[] = [], both = (side: 'F' | 'B') => layers.includes(side);
  const outer = (side: 'F' | 'B'): Row[] => { const s = side === 'F' ? 'TOP' : 'BOTTOM', l: Row[] = [{ name: `${side}_Silkscreen`, fn: 'SILKSCREEN', side: s }, ...(both(side) ? [{ name: `${side}_Paste`, fn: 'SOLDERPASTE', side: s }, { name: `${side}_Mask`, fn: 'SOLDERMASK', side: s, polarity: 'NEGATIVE', thick: 0.01 }] : [])]; return side === 'F' ? l : l.reverse(); };
  rows.push(...outer('F'));
  stack.gaps.forEach((g, k) => {
    const m = materialOf(g), name = `Dielectric_${k + 1}`;
    if (layers[k] && layers.length > 1) sheets.push({ name: layerName(layers[k]), fn: 'CONDUCTOR', side: k ? 'INTERNAL' : 'TOP', thick: copperThick(b, layers[k]) });
    specs.push(el('Spec', { name: `Spec_${name}` }, el('General', { type: 'MATERIAL' }, el('Property', { text: m.name })), el('Dielectric', { type: 'DIELECTRIC_CONSTANT' }, el('Property', { value: g.er })), el('Dielectric', { type: 'LOSS_TANGENT' }, el('Property', { value: m.df }))));
    sheets.push({ name, fn: g.kind === 'prepreg' ? 'DIELPREG' : 'DIELCORE', side: 'INTERNAL', thick: g.h, spec: `Spec_${name}` });
  });
  sheets.push({ name: 'B_Cu', fn: 'CONDUCTOR', side: 'BOTTOM', thick: copperThick(b, 'B') });
  rows.push(...sheets, ...outer('B'));

  const body = new Map<string, string[]>(), put = (layer: string, a: Attrs, kids: string[]) => { if (kids.length) (body.get(layer) ?? body.set(layer, []).get(layer)!).push(el('Set', a, kids)); };
  const pads = cu.items.filter((x) => x.kind === 'pad'), group = <T,>(list: T[], key: (x: T) => string) => { const m = new Map<string, T[]>(); for (const x of list) (m.get(key(x)) ?? m.set(key(x), []).get(key(x))!).push(x); return m; };
  const netOf = (x: Item) => nets.of(x.ref), withNet = (name: string): Attrs => ({ net: name ? named(name) : undefined });
  for (const l of layers) {
    const bit = BIT[l], on = layerName(l);
    for (const [net, list] of group(cu.areas.filter((a) => a.layer === bit), (a) => nets.at(a.node))) put(on, withNet(net), list.map((a) => features(el('Contour', {}, poly('Polygon', a.fill.outer), a.fill.holes.map((h) => poly('Cutout', h))))));
    for (const [net, list] of group(cu.drops.filter((d) => d.layer === bit), (d) => nets.of(d.track))) put(on, withNet(net), list.map((d) => features(el('Contour', {}, poly('Polygon', d.pts)))));
    for (const [net, list] of group(cu.items.filter((x) => x.mask & bit), netOf)) {
      put(on, { ...withNet(net), padUsage: 'TERMINATION' }, list.filter((x) => x.kind === 'pad').map((x) => el('Pad', {}, spot(mid(x)), padOf(x), pinRef(x))));
      put(on, { ...withNet(net), padUsage: 'VIA' }, list.filter((x) => x.kind === 'via').map((x) => el('Pad', {}, spot(x.c), padOf(x))));
      put(on, withNet(net), list.filter((x) => x.kind === 'track' || x.kind === 'text').map((x) => features(path(x.pts, 2 * x.r))));
    }
  }
  for (const side of ['F', 'B'] as const) {
    const on = pads.filter((x) => x.mask & BIT[side]);
    if (both(side)) {
      put(`${side}_Mask`, {}, on.map((x) => el('Pad', {}, spot(mid(x)), padOf(x, 0.05), pinRef(x))));
      put(`${side}_Paste`, {}, on.filter((x) => !x.hole).map((x) => el('Pad', {}, spot(mid(x)), padOf(x), pinRef(x))));
    }
    for (const p of parts) if (!!p.side === (side === 'B')) put(`${side}_Silkscreen`, { componentRef: named(p.id) }, printOf(p).map((l) => features(path(l, mm(0.15)))));
    for (const t of b.texts ?? []) if (t.layer === `${side}S`) put(`${side}_Silkscreen`, { geometryUsage: 'TEXT' }, textLines(t).map((l) => features(path(l, mm(t.w)))));
  }

  // Holes: a layer for those through the whole board, and one for each pair of layers blind and buried vias join.
  const cuts = (b.cuts ?? []).filter((k) => k.pts.some((p) => inside(p, rim.ring))), drills = new Map<string, { span: [string, string]; list: string[][] }>(), ends = [rows.find((r) => r.fn === 'CONDUCTOR')!.name, 'B_Cu'] as [string, string];
  const drill = (span: [string, string], net: string, xml: string) => { const key = `Drill_${span[0]}_${span[1]}`; (drills.get(key) ?? drills.set(key, { span, list: [] }).get(key)!).list.push([net, xml]); };
  const hole = (k: number, p: Pt, d: number, platingStatus: string) => el('Hole', { name: `H${k}`, diameter: toMm(d), platingStatus, plusTol: 0, minusTol: 0, ...at(p) });
  const slot = (k: number, p: Pt, q: Pt, d: number, platingStatus: string) => { const turn = (((-Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI) + 360) % 180; return el('SlotCavity', { name: `H${k}`, platingStatus, plusTol: 0, minusTol: 0 }, spot({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }), turn ? el('Xform', { rotation: turn }) : '', shape(el('Oval', { width: toMm(d + Math.hypot(p.x - q.x, p.y - q.y)), height: toMm(d) }))); };
  let made = 0;
  const vias = new Map(b.vias.map((v) => [v.id, v]));
  for (const x of cu.items) if (x.hole) {
    const v = x.kind === 'via' ? vias.get(x.ref) : undefined, through = !v || layers.length === 1 || kindOf(b, v) === 'through', s = x.kind === 'via' ? 'VIA' : 'PLATED';
    drill(through ? ends : [layerName(v!.from!), layerName(v!.to!)], netOf(x), x.slot ? slot(++made, ...x.slot, x.hole, s) : hole(++made, x.c, x.hole, s));
  }
  for (const k of cuts) if (k.pts.length < 3) drill(ends, '', k.pts.length > 1 ? slot(++made, k.pts[0], k.pts[1], 2 * k.r, 'NONPLATED') : hole(++made, k.pts[0], 2 * k.r, 'NONPLATED'));
  for (const [name, { span, list }] of drills) {
    rows.push({ name, fn: 'DRILL', side: span[0] === ends[0] && span[1] === ends[1] ? 'ALL' : 'INTERNAL', span });
    for (const [net, l] of group(list, (x) => x[0])) put(name, withNet(net), l.map((x) => x[1]));
  }

  const logical = nets.names.filter(Boolean).flatMap((net) => { const own = pads.filter((x) => nets.of(x.ref) === net); return own.length ? [el('LogicalNet', { name: named(net) }, own.map(pinRef))] : []; });
  const profile = el('Profile', {}, poly('Polygon', rim.ring), cuts.filter((k) => k.pts.length > 2).map((k) => poly('Cutout', cutRing(k))));
  const cover = [...(both('F') ? ['F_Mask'] : []), ...sheets.map((r) => r.name), 'B_Mask'].map((name) => rows.find((r) => r.name === name)!), whole = thickness(b) + cover.filter((r) => r.fn === 'SOLDERMASK').length * 0.01;
  const stackup = el('Stackup', { name: 'Stackup', overallThickness: whole, tolPlus: 0, tolMinus: 0, whereMeasured: 'MASK', stackupStatus: 'PROPOSED' }, el('StackupGroup', { name: 'Stackup_Group', thickness: whole, tolPlus: 0, tolMinus: 0 },
    cover.map((r, k) => el('StackupLayer', { layerOrGroupRef: r.name, thickness: r.thick ?? 0, tolPlus: 0, tolMinus: 0, sequence: k + 1 }, r.spec ? el('SpecRef', { id: r.spec }) : ''))));
  // The parts list; what is not bought (a test point, a screw hole) stands at its end as mechanical.
  const byId = new Map(parts.map((p) => [p.id, p])), list = bom(c), refs = new Map(Object.entries(list.designators).map(([id, r]) => [r, id]));
  const item = (own: PartInst[], category: string, description: string, value = '') => own.length ? [el('BomItem', { OEMDesignNumberRef: saleName(own[0]), quantity: own.length, pinCount: footprintOf(own[0]).pads.length, category, description },
    own.map((p) => el('RefDes', { name: named(p.id), packageRef: packageOf(p), populate: true, layerRef: layerName(p.side || layers.length === 1 ? 'B' : 'F') })),
    el('Characteristics', { category }, value ? el('Textual', { definitionSource: 'PCB online simulator', textualCharacteristicName: 'Value', textualCharacteristicValue: value }) : ''))] : [];
  const bought = list.lines.filter((l) => l.section === 'parts').map((l) => ({ l, own: l.refs.flatMap((r) => byId.get(refs.get(r) ?? r) ?? []) })), there = new Set(bought.flatMap((x) => x.own));
  const items = [...bought.flatMap(({ l, own }) => item(own, 'ELECTRICAL', l.item, l.value)), ...parts.filter((p) => !there.has(p)).flatMap((p) => item([p], 'MECHANICAL', PART[p.type].name))];

  const ecad = el('Ecad', { name: 'Design' }, el('CadHeader', { units: 'MILLIMETER' }, specs), el('CadData', {},
    rows.map((r) => el('Layer', { name: r.name, layerFunction: r.fn, side: r.side, polarity: r.polarity ?? 'POSITIVE' }, r.spec ? el('SpecRef', { id: r.spec }) : '', r.span ? el('Span', { fromLayer: r.span[0], toLayer: r.span[1] }) : '')), stackup,
    el('Step', { name: step, type: 'BOARD' }, el('Datum', { x: 0, y: 0 }), profile, [...packages.values()].map((p) => p.xml), components, logical, [...body].map(([layerRef, sets]) => el('LayerFeature', { layerRef }, sets)))));
  const content = el('Content', { roleRef: 'Owner' }, el('FunctionMode', { mode: 'ASSEMBLY' }), el('StepRef', { name: step }), rows.map((r) => el('LayerRef', { name: r.name })), ...(items.length ? [el('BomRef', { name: 'Parts' })] : []),
    el('DictionaryLineDesc', { units: 'MILLIMETER' }, [...widths].map(([w, id]) => el('EntryLineDesc', { id }, el('LineDesc', { lineWidth: +w, lineEnd: 'ROUND' })))),
    el('DictionaryStandard', { units: 'MILLIMETER' }, [...shapes].map(([xml, id]) => el('EntryStandard', { id }, xml))));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<IPC-2581 revision="C" xmlns="http://webstds.ipc.org/2581" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://webstds.ipc.org/2581 http://webstds.ipc.org/2581/IPC-2581C.xsd">\n` + content +
    el('LogisticHeader', {}, el('Role', { id: 'Owner', roleFunction: 'SENDER' }), el('Enterprise', { id: 'UNKNOWN', code: 'NONE' }), el('Person', { name: 'UNKNOWN', enterpriseRef: 'UNKNOWN', roleRef: 'Owner' })) +
    el('HistoryRecord', { number: 1, origination: now, software: 'PCB online simulator', lastChange: now }, el('FileRevision', { fileRevisionId: '1', comment: '', label: '' }, el('SoftwarePackage', { name: 'PCB online simulator', revision: '1', vendor: 'PCB online simulator' }, el('Certification', { certificationStatus: 'SELFTEST' })))) +
    (items.length ? el('Bom', { name: 'Parts' }, el('BomHeader', { revision: '1', assembly: step }, el('StepRef', { name: step })), items) : '') + ecad + '</IPC-2581>\n';
}
