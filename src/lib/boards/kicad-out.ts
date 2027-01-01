// Writes a board as a KiCad project: `.kicad_pcb` in the form of KiCad 8 (which 8, 9 and 10 open) and `.kicad_pro` with the
// rules and the classes of nets. Described at dev-docs.kicad.org (Board File Format). kicad.ts reads it back.
import type { Circuit, PartInst, Pt } from '../circuit';
import { toBoard } from '../circuit';
import { specOf } from '../bom';
import { PART } from '../parts';
import { area } from '../place';
import { copperOf } from '../pcb/copper';
import { cutRing, edgeOf } from '../pcb/edge';
import { bodyBox, footprintOf, offBoard, standardTurn } from '../pcb/footprints';
import { inside } from '../pcb/geom';
import { marksOf } from '../pcb/silk';
import { FINISHES, MASKS, MATERIALS, kindOf, stackOf, thickness } from '../pcb/stack';
import { classesOf, classOf, layersOf, mm, toMm, type Layer, type TextLayer } from '../pcb/types';
import { n4, word, write, type List } from './kicad-list';
import { numbered } from './match';

const layerId = (l: Layer | TextLayer) => (l === 'F' ? 'F.Cu' : l === 'B' ? 'B.Cu' : l === 'FS' ? 'F.SilkS' : l === 'BS' ? 'B.SilkS' : `In${l}.Cu`);
const xy = (name: string, p: Pt): List => [name, toMm(p.x), toMm(p.y)];

/** Footprints of KiCad's own library that a case here has the pads of, with their 3D models (`Library:Name`). */
const METRIC: Record<string, string> = { '0402': '1005', '0603': '1608', '0805': '2012', '1206': '3216', '1210': '3225', '1812': '4532' };
export function libraryName(inst: PartInst): string {
  const f = footprintOf(inst), type = inst.type, chip = METRIC[f.id];
  if (inst.pads) return `PCB_simulator:${type}`; // pads of its own
  if (f.kicad) return f.kicad;
  const pinRow = /^header(\d+)$/.exec(type);
  if (pinRow) return `Connector_PinHeader_2.54mm:PinHeader_1x${pinRow[1].padStart(2, '0')}_P2.54mm_Vertical`;
  if (chip) {
    const [lib, p] = type === 'led' || type === 'irled' ? ['LED_SMD', 'LED'] : type === 'capacitor' ? ['Capacitor_SMD', 'C'] : type === 'inductor' ? ['Inductor_SMD', 'L'] : type === 'fuse' || type === 'ptc' ? ['Fuse', 'Fuse'] : ['Resistor_SMD', 'R'];
    return `${lib}:${p}_${f.id}_${chip}Metric`;
  }
  const pins = f.pads.length;
  if (f.id === 'SOT-23') return 'Package_TO_SOT_SMD:SOT-23';
  if (f.id === 'SOT-223') return 'Package_TO_SOT_SMD:SOT-223-3_TabPin2';
  if (f.id === 'SOT-89') return 'Package_TO_SOT_SMD:SOT-89-3';
  if (f.id === 'DPAK') return 'Package_TO_SOT_SMD:TO-252-2';
  if (/^(SMA|SMB|SOD-123|SOD-323)$/.test(f.id)) return `Diode_SMD:D_${f.id}`;
  if (/^SO(IC)?/.test(f.id) && [8, 14, 16].includes(pins)) return `Package_SO:SOIC-${pins}_3.9x${pins === 8 ? '4.9' : pins === 14 ? '8.7' : '9.9'}mm_P1.27mm`;
  return `PCB_simulator:${type}${f.id ? `_${f.id}` : ''}`.replace(/[^\w:.+-]/g, '_');
}

/** The names of the nets by copper node and by pin: the declared ones, and names KiCad would give to the rest. */
function netNames(c: Circuit) {
  const cu = copperOf(c), b = c.pcb!, declared = new Map(b.nets.flatMap((n) => n.pins.map((p) => [p, n.name] as const)));
  const byId = new Map(b.nets.map((n) => [n.id, n.name])), nodes = new Map<string, string>();
  for (const [node, members] of cu.members) {
    const pads = members.filter((x) => x.kind === 'pad').map((x) => x.ref), id = [...(cu.nets.get(node) ?? [])][0];
    const name = (id && byId.get(id)) ?? (new Set(pads).size > 1 ? `Net-(${pads[0].replace('.', '-')})` : '');
    if (name) nodes.set(node, name);
  }
  const of = (ref: string) => declared.get(ref) ?? nodes.get(cu.node.get(ref) ?? '') ?? '';
  const names = [...new Set(['', ...b.nets.map((n) => n.name), ...nodes.values()])];
  return { of, names, number: (name: string) => names.indexOf(name) };
}

export function kicadPcb(c: Circuit, title: string): string {
  const b = c.pcb!, layers = layersOf(b), nets = netNames(c), rim = edgeOf(b), stack = stackOf(b);
  let made = 0;
  /** Numbers that name things, the same every time the same board is written. */
  const uuid = (): List => ['uuid', `00000000-0000-4000-8000-${(++made).toString(16).padStart(12, '0')}`];
  const net = (ref: string): List => ['net', nets.number(nets.of(ref))];
  const font = (size: number, w: number, back = false): List => ['effects', ['font', ['size', size, size], ['thickness', w]], ...(back ? [['justify', word('mirror')] as List] : [])];
  const stroke = (w: number): List => ['stroke', ['width', w], ['type', word('solid')]];
  // A one-sided board has its copper at the bottom, but KiCad's boards have both outsides.
  const cu = layers.length === 1 ? (['F', 'B'] as Layer[]) : layers;
  const rows: List[] = [
    ...cu.map((l): List => [String(l === 'F' ? 0 : l === 'B' ? 31 : +l), layerId(l), word('signal'), ...(b.names?.[l] ? [b.names[l]!] : [])]),
    ...([[32, 'B.Adhes', 'B.Adhesive'], [33, 'F.Adhes', 'F.Adhesive'], [34, 'B.Paste'], [35, 'F.Paste'], [36, 'B.SilkS', 'B.Silkscreen'], [37, 'F.SilkS', 'F.Silkscreen'], [38, 'B.Mask'], [39, 'F.Mask'], [40, 'Dwgs.User', 'User.Drawings'], [41, 'Cmts.User', 'User.Comments'], [44, 'Edge.Cuts'], [45, 'Margin'], [46, 'B.CrtYd', 'B.Courtyard'], [47, 'F.CrtYd', 'F.Courtyard'], [48, 'B.Fab'], [49, 'F.Fab']] as const).map(([n, id, name]): List => [String(n), id, word('user'), ...(name ? [name] : [])]),
  ];
  const mask = b.stack?.mask ?? 'green', color = mask[0].toUpperCase() + mask.slice(1);
  const built: List = ['stackup',
    ['layer', 'F.SilkS', ['type', 'Top Silk Screen']], ['layer', 'F.Paste', ['type', 'Top Solder Paste']], ['layer', 'F.Mask', ['type', 'Top Solder Mask'], ['color', MASKS[mask] ? color : 'Green'], ['thickness', 0.01]],
    ...cu.flatMap((l, k): List[] => {
      const g = stack.gaps[k];
      return [['layer', layerId(l), ['type', 'copper'], ['thickness', stack.cu[Math.min(k, stack.cu.length - 1)]]], ...(k < cu.length - 1 && g ? [['layer', `dielectric ${k + 1}`, ['type', g.kind === 'prepreg' ? 'prepreg' : 'core'], ['thickness', g.h], ['material', MATERIALS.find((m) => m.id === g.mat)?.name ?? 'FR4'], ['epsilon_r', g.er]] as List] : [])];
    }),
    ['layer', 'B.Mask', ['type', 'Bottom Solder Mask'], ['color', MASKS[mask] ? color : 'Green'], ['thickness', 0.01]], ['layer', 'B.Paste', ['type', 'Bottom Solder Paste']], ['layer', 'B.SilkS', ['type', 'Bottom Silk Screen']],
    ['copper_finish', FINISHES[b.stack?.finish ?? 'enig']?.name ?? 'ENIG'], ['dielectric_constraints', word('no')]];

  const parts = c.parts.filter((p) => PART[p.type] && !offBoard(p.type)).map((p): List => {
    const f = footprintOf(p), back = p.side === 'b', S = back ? 'B' : 'F', turn = standardTurn(p), a = (turn * Math.PI) / 180, s = specOf(p), num = numbered(PART[p.type], f);
    /** A place of the part, in the directions of KiCad's footprint. */
    const into = (q: Pt): Pt => { const [dx, dy] = [q.x - p.x, q.y - p.y]; return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) }; }, local = (x: number, y: number) => into(toBoard(p, x, y));
    const [x0, y0, x1, y1] = bodyBox(p), [u, v] = [local(x0, y0), local(x1, y1)], lo = { x: Math.min(u.x, v.x), y: Math.min(u.y, v.y) }, hi = { x: Math.max(u.x, v.x), y: Math.max(u.y, v.y) };
    // The texts stand upright over and under the part, whichever way it is turned.
    const on = area(p), over = into({ x: (on.x0 + on.x1) / 2, y: on.y0 - mm(1) }), under = into({ x: (on.x0 + on.x1) / 2, y: on.y1 + mm(1) });
    const frame = (layer: string, w: number, by = 0): List => ['fp_rect', ['start', toMm(lo.x) - by, toMm(lo.y) - by], ['end', toMm(hi.x) + by, toMm(hi.y) + by], stroke(w), ['fill', word('none')], ['layer', layer], uuid()];
    const text = (name: string, value: string, at: [number, number], layer: string, hide = false): List => ['property', name, value, ['at', ...at, 0], ['layer', layer], ...(hide ? [['hide', word('yes')] as List] : []), uuid(), font(1, 0.15, back)];
    const lib = libraryName(p), [where, name] = lib.split(':');
    return ['footprint', lib, ['layer', `${S}.Cu`], uuid(), ['at', toMm(p.x), toMm(p.y), turn], ['descr', `${PART[p.type].name}${f.name ? `, ${f.name}` : ''}`],
      text('Reference', p.id, [toMm(over.x), toMm(over.y)], `${S}.SilkS`), text('Value', s.value || s.item || s.kind || PART[p.type].name, [toMm(under.x), toMm(under.y)], `${S}.Fab`),
      ['attr', word(f.pads.every((q) => !q.drill) ? 'smd' : 'through_hole')],
      frame(`${S}.SilkS`, 0.12, 0.1),
      ...marksOf(p).flatMap((l) => l.slice(1).map((q, k): List => ['fp_line', xy('start', into(l[k])), xy('end', into(q)), stroke(0.12), ['layer', `${S}.SilkS`], uuid()])),
      frame(`${S}.Fab`, 0.1), frame(`${S}.CrtYd`, 0.05, 0.25),
      ...f.pads.map((q, k): List => {
        const at = local(q.x, q.y), far = !!q.far !== back ? 'B' : 'F', ref = `${p.id}.${q.pin}`, name = nets.of(ref);
        const angle = (((-(back ? -(q.turn ?? 0) : q.turn ?? 0) - p.rot * 90) % 360) + 360) % 360, plain = q.shape === 'round';
        return ['pad', num[k] ?? q.pin, word(q.drill ? 'thru_hole' : 'smd'), word(plain ? 'circle' : q.shape === 'oval' ? 'oval' : 'roundrect'), ['at', toMm(at.x), toMm(at.y), ...(angle && !plain ? [angle] : [])], ['size', toMm(q.w), toMm(q.h)],
          ...(q.drill ? [['drill', ...(q.slot ? [word('oval'), ...(q.tall || q.h > q.w ? [toMm(q.drill), toMm(q.drill + q.slot)] : [toMm(q.drill + q.slot), toMm(q.drill)])] : [toMm(q.drill)])] as List] : []), ['layers', ...(q.drill ? ['*.Cu', '*.Mask'] : [`${far}.Cu`, `${far}.Paste`, `${far}.Mask`])], ...(q.shape === 'rect' ? [['roundrect_rratio', 0.12] as List] : []),
          ...(name ? [['net', nets.number(name), name] as List] : []), ['pinfunction', q.pin], ['pintype', 'passive'], ...(q.join ? [['zone_connect', q.join === 'solid' ? 2 : 0] as List] : []), uuid()];
      }),
      ...(where === 'PCB_simulator' ? [] : [['model', `\${KICAD8_3DMODEL_DIR}/${where}.3dshapes/${name}.wrl`, ['offset', ['xyz', 0, 0, 0]], ['scale', ['xyz', 1, 1, 1]], ['rotate', ['xyz', 0, 0, 0]]] as List])];
  });

  const line = (p: Pt, q: Pt): List => ['gr_line', xy('start', p), xy('end', q), stroke(0.1), ['layer', 'Edge.Cuts'], uuid()];
  const ring = (r: Pt[]) => r.map((p, k) => line(p, r[(k + 1) % r.length])).filter((_, k) => Math.hypot(r[k].x - r[(k + 1) % r.length].x, r[k].y - r[(k + 1) % r.length].y) > 1e-5);
  const cuts = (b.cuts ?? []).filter((k) => k.pts.some((p) => inside(p, rim.ring)));
  // Round holes and slots without copper are footprints with one bare hole, as in KiCad's MountingHole library.
  const holes = cuts.filter((k) => k.pts.length < 3).map((k, i): List => {
    const [p, q = p] = k.pts, m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, d = toMm(2 * k.r), long = toMm(Math.hypot(q.x - p.x, q.y - p.y)), slot = long > 1e-3, w = d + (slot ? long : 0), angle = slot ? ((Math.atan2(-(q.y - p.y), q.x - p.x) * 180) / Math.PI + 360) % 360 : 0;
    return ['footprint', slot ? 'PCB_simulator:Slot' : `MountingHole:MountingHole_${n4(d)}mm`, ['layer', 'F.Cu'], uuid(), xy('at', m), ['property', 'Reference', `H${i + 1}`, ['at', 0, -d / 2 - 1, 0], ['layer', 'F.SilkS'], ['hide', word('yes')], uuid(), font(1, 0.15)],
      ['attr', word('exclude_from_pos_files'), word('exclude_from_bom')],
      ['pad', '', word('np_thru_hole'), word(slot ? 'oval' : 'circle'), ['at', 0, 0, ...(angle ? [angle] : [])], ['size', w, d], ['drill', ...(slot ? [word('oval'), w, d] : [d])], ['layers', '*.Cu', '*.Mask'], uuid()]];
  });

  const out: List = ['kicad_pcb', ['version', word('20240108')], ['generator', 'pcb_simulator'], ['generator_version', '8.0'],
    ['general', ['thickness', +thickness(b).toFixed(3)], ['legacy_teardrops', word('no')]], ['paper', Math.max(toMm(b.w), toMm(b.h)) > 250 ? 'A3' : 'A4'], ['title_block', ['title', title]],
    ['layers', ...rows], ['setup', built, ['pad_to_mask_clearance', 0.05], ['allow_soldermask_bridges_in_footprints', word('no')]],
    ...nets.names.map((name, k): List => ['net', k, name]),
    ...parts, ...holes,
    ...ring(rim.ring), ...cuts.filter((k) => k.pts.length > 2).flatMap((k) => ring(cutRing(k))),
    ...(b.texts ?? []).map((t): List => ['gr_text', t.text, ['at', toMm(t.x), toMm(t.y), (360 - t.rot) % 360], ['layer', layerId(t.layer)], uuid(), font(t.size, t.w, t.layer === 'B' || t.layer === 'BS')]),
    ...b.tracks.filter((t) => layers.includes(t.layer)).map((t): List => ['segment', xy('start', t.a), xy('end', t.b), ['width', toMm(t.w)], ['layer', layerId(t.layer)], net(t.id), uuid()]),
    ...b.vias.map((v): List => { const kind = layers.length > 1 ? kindOf(b, v) : 'through'; return ['via', ...(kind === 'through' ? [] : [word('blind')]), xy('at', v), ['size', toMm(v.d)], ['drill', toMm(v.h)], ['layers', layerId(kind === 'through' ? 'F' : v.from!), layerId(kind === 'through' ? 'B' : v.to!)], net(v.id), uuid()]; }),
    ...b.zones.filter((z) => layers.includes(z.layer)).map((z): List => {
      const name = b.nets.find((q) => q.id === z.net)?.name ?? '';
      return ['zone', ['net', nets.number(name)], ['net_name', name], ['layer', layerId(z.layer)], uuid(), ['hatch', word('edge'), 0.5], ...(z.top ? [['priority', Math.max(0, Math.min(1000, z.top))] as List] : []), ['connect_pads', ['clearance', b.rules.clear]], ['min_thickness', Math.max(0.1, b.rules.min)], ['filled_areas_thickness', word('no')],
        ['fill', word('yes'), ['thermal_gap', 0.3], ['thermal_bridge_width', Math.max(0.3, b.rules.min)]], ['polygon', ['pts', ...z.pts.map((p) => xy('xy', p))]]];
    })];
  return write(out) + '\n';
}

/** The project file: what the rules and the classes say. */
export function kicadProject(c: Circuit, name: string): string {
  const b = c.pcb!, r = b.rules, classes = classesOf(b), [first] = classes, pair = b.pair ?? { w: r.track, gap: Math.max(0.15, r.clear) };
  const of = (k: (typeof classes)[number], title: string) => ({ name: title, clearance: k.clear, track_width: k.track, via_diameter: k.via, via_drill: k.drill, microvia_diameter: 0.3, microvia_drill: 0.1, diff_pair_width: pair.w, diff_pair_gap: pair.gap, diff_pair_via_gap: 0.25, bus_width: 12, wire_width: 6, line_style: 0, pcb_color: 'rgba(0, 0, 0, 0.000)', schematic_color: 'rgba(0, 0, 0, 0.000)' });
  return JSON.stringify({
    board: {
      design_settings: {
        defaults: {}, diff_pair_dimensions: [{ gap: 0, via_gap: 0, width: 0 }, { gap: pair.gap, via_gap: 0.25, width: pair.w }],
        rules: { min_clearance: r.clear, min_track_width: r.min, min_via_annular_width: r.ring, min_via_diameter: Math.min(r.via, ...b.vias.map((v) => +toMm(v.d).toFixed(3))), min_through_hole_diameter: r.hole, min_hole_to_hole: r.holes, min_copper_edge_clearance: r.edge, min_silk_clearance: r.silk, solder_mask_to_copper_clearance: 0 },
        track_widths: [0, ...new Set([r.track, r.power])], via_dimensions: [{ diameter: 0, drill: 0 }, ...(b.viaTypes ?? []).map((v) => ({ diameter: v.d, drill: v.h }))],
      },
    },
    meta: { filename: `${name}.kicad_pro`, version: 1 },
    net_settings: {
      classes: [of(first, 'Default'), ...classes.slice(1).map((k) => of(k, k.name))], meta: { version: 3 }, net_colors: null, netclass_assignments: null,
      netclass_patterns: b.nets.map((n) => ({ n, k: classOf(b, n) })).filter(({ k }) => k.id !== first.id).map(({ n, k }) => ({ netclass: k.name, pattern: n.name })),
    },
    schematic: { meta: { version: 1 } }, sheets: [], text_variables: {},
  }, null, 2) + '\n';
}
