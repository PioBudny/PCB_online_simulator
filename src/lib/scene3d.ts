// Three.js scene of the board: the board with its copper, parts built from their solids, cables and current dots.
// Board coordinates (x right, y down, z up) map to three.js as (x, z, y) with y up. 1 unit = 1 pitch = 2.54 mm.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { OutlinePass } from 'three/addons/postprocessing/OutlinePass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fitted, pinPositions, stackLift, terminal, type Circuit, type End, type PartInst, type Pt } from './circuit';
import { PART } from './parts';
import { METAL, type Solid, type Vec } from './parts/types';
import { lightLook } from './parts/light';
import { PAINT } from './parts/pcb';
import { viewOf, type Result, type Segment } from './simulate';
import { Flow, MIN_FLOW, dotGap, dotGaps, flowKeys } from './editor';
import { THICK as BOARD, setThick, area, badgeSpot, bodies, type Body, type Rect } from './place';
import { copperKey, itemsOf } from './pcb/copper';
import { edgeOf } from './pcb/edge';
import { footprintOf, offBoard, solidsOf } from './pcb/footprints';
import { paintBoard } from './pcb/paint';
import { thickness } from './pcb/stack';
import { emptyPcb, mm } from './pcb/types';
import { burnt } from './messages';
import { hiddenPins, pinLabels, pinsOnlyHides } from './pins';
import type { Quality3d } from './settings';
import { PLATE_EDGE, PLATE_PX } from './plate';
import { backdrop, paintDesk, type BackdropId } from './backdrops';
import { clearance, curveOf, insulation, wirePaths } from './wires3d';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, z, y);
const MAX_DOTS = 3000;
/** A frame that takes longer (ms) is slow, and how long after its last move the camera counts as still (see `pace`). */
const SLOW = 50;
const STILL = 250;
/** Size of a current dot's dark rim against the dot. */
const RIM = new THREE.Vector3(1.45, 1.45, 1.45);
/** Outline of the selected part or wire (red while it cannot be dropped there). */
const EDGE = new THREE.Color('#1e64c8');
const EDGE_BAD = new THREE.Color('#e53935');
/** The board stands on spacers: its top is at z = 0, the desk at −THICK (legs stick out under the board). */
const THICK = 3.3;
/** Pixels of the painted board per pitch, at most this many in all across. */
const PX = 40, MAX_PX = 4096;
/** Size of the desk plane (pitches). */
const DESK = 1000;

/** A jumper wire: insulation from just above one hole to the other, a bare tinned tip into each hole. On an
 *  instrument terminal the wire ends in a plug in the jack instead: a grip and a thinner boot. */
function jumper(curve: THREE.Curve<THREE.Vector3>, a: End, b: End, color: string) {
  const g = new THREE.Group();
  const n = Math.max(24, Math.round(curve.getLength() * 3));
  const pts = insulation(curve, a, b, n);
  // Two meshes: the insulation (with its plugs) and the bare metal tips.
  const skin: THREE.BufferGeometry[] = [new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n, 0.18, 10)];
  const metal: THREE.BufferGeometry[] = [];
  const at = (geo: THREE.BufferGeometry, p: THREE.Vector3, q?: THREE.Quaternion) =>
    geo.applyMatrix4(new THREE.Matrix4().compose(p, q ?? new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)));
  for (const [p, q, next] of [[a, pts[0], pts[1]], [b, pts[pts.length - 1], pts[pts.length - 2]]] as const) {
    if (p.on && !p.pad) {
      const dir = next.clone().sub(q).normalize();
      const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      for (const [r0, r1, len, d] of [[0.3, 0.27, 1, 0.45], [0.25, 0.2, 0.5, 1.2]])
        skin.push(at(new THREE.CylinderGeometry(r1, r0, len, 20), q.clone().addScaledVector(dir, d), turn));
      continue;
    }
    skin.push(at(new THREE.SphereGeometry(0.18, 12, 8), q));
    metal.push(at(new THREE.CylinderGeometry(0.08, 0.08, 0.6, 8), new THREE.Vector3(p.x, 0.05, p.y)));
  }
  g.add(new THREE.Mesh(merge(skin), sharedMaterial({ color })));
  if (metal.length) g.add(new THREE.Mesh(merge(metal), sharedMaterial({ color: METAL })));
  g.traverse((o) => (o.castShadow = true));
  return g;
}

/** Invisible pick targets on an instrument's terminals (lit green while hovered or while a wire starts there). */
function terminals(c: Circuit, id: string) {
  const g = new THREE.Group();
  const inst = c.parts.find((p) => p.id === id)!;
  for (const pin of pinPositions(inst).filter((p) => p.terminal)) {
    const on = `${id}.${pin.id}`;
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.55, 12, 8), new THREE.MeshBasicMaterial({ color: '#33cc33', transparent: true, opacity: 0.45, depthWrite: false, visible: false }));
    m.position.copy(V(...terminal(c, on)!.at));
    m.userData.terminal = on;
    g.add(m);
  }
  return g;
}

type LookOf = { color: string; glow?: number; opacity?: number; lamp?: boolean };

/** Material settings for a look (shared by `material` and `restyle`). */
function lookParams(s: LookOf, map?: THREE.Texture) {
  const metal = s.color === METAL;
  const clear = s.opacity !== undefined;
  const glow = s.glow ?? 0;
  const lamp = !!s.lamp && glow > 0;
  return {
    // A glowing part is lit from inside: less of the outside light, more of its own. A lit lamp shines in its full,
    // saturated color: not so bright that the tone mapping washes it out toward white.
    color: map ? new THREE.Color('#fff') : new THREE.Color(s.color).multiplyScalar(1 - (lamp ? 0.95 : 0.6) * glow),
    map: map ?? null,
    emissive: new THREE.Color(s.glow ? s.color : '#000'),
    emissiveIntensity: lamp ? 0.6 + 0.8 * glow : glow * 1.2,
    transparent: clear,
    opacity: s.opacity ?? 1,
    metalness: metal ? 1 : 0,
    roughness: metal ? 0.28 : clear ? (glow > 0 ? 0.3 : 0.12) : lamp ? 0.9 : 0.42,
    // Reflections of the room would wash a lit lamp's (or a glowing lens's) color out.
    envMapIntensity: lamp ? 0.05 : clear && glow > 0 ? 0.15 : 1,
  };
}

function material(s: LookOf, map?: THREE.Texture) {
  const m = new THREE.MeshStandardMaterial(lookParams(s, map));
  if (s.opacity !== undefined) m.onBeforeCompile = roundGlow;
  return m;
}

/** How dark the room is (0–1), for `roundGlow`. */
const nightness = { value: 0 };
/** In the dark a lit lens shines most where it faces the eye and less toward its edge: an even glow is a flat blot. */
function roundGlow(shader: { fragmentShader: string; uniforms: Record<string, { value: unknown }> }) {
  shader.uniforms.nightness = nightness;
  shader.fragmentShader =
    'uniform float nightness;\n' +
    shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= mix(1.0, 0.35 + 0.95 * pow(saturate(dot(normal, normalize(vViewPosition))), 2.0), nightness);',
    );
}

/** Materials shared by everything of the same look, by look, counted. Switching materials is most of the work of
 *  drawing a big circuit, and things that share one are drawn one after another without a switch. */
const looks = new Map<string, { m: THREE.MeshStandardMaterial; refs: number }>();
function sharedMaterial(s: LookOf) {
  const key = JSON.stringify([s.color, s.glow ?? 0, s.opacity, !!s.lamp]);
  let e = looks.get(key);
  if (!e) {
    e = { m: material(s), refs: 0 };
    e.m.userData.shared = key;
    looks.set(key, e);
  }
  e.refs++;
  return e.m;
}
function releaseMaterial(m: THREE.Material) {
  const key = m.userData.shared;
  const e = key !== undefined && looks.get(key);
  if (!e) return m.dispose();
  if (--e.refs <= 0) (looks.delete(key), m.dispose());
}
/** A mesh's material, for changing it: a shared one is first replaced by the mesh's own copy. */
function ownMaterial(o: THREE.Mesh) {
  const m = o.material as THREE.MeshStandardMaterial;
  if (Array.isArray(m) || m.userData.shared === undefined) return m;
  const own = m.clone();
  delete own.userData.shared;
  releaseMaterial(m);
  return (o.material = own);
}

/** Gives an existing material a new look in place (a lamp lighting up, a display showing new text): no new mesh,
 *  and the shader is only rebuilt when the kind of material changes (a texture or transparency added or removed). */
function restyle(m: THREE.MeshStandardMaterial, s: LookOf, map?: THREE.Texture, over?: { transparent?: boolean }) {
  const p = { ...lookParams(s, map), ...over };
  const kind = m.transparent !== p.transparent || !m.map !== !p.map;
  m.color.copy(p.color);
  m.emissive.copy(p.emissive);
  Object.assign(m, { map: p.map, emissiveIntensity: p.emissiveIntensity, transparent: p.transparent, opacity: p.opacity, metalness: p.metalness, roughness: p.roughness, envMapIntensity: p.envMapIntensity });
  if (kind) m.needsUpdate = true;
}

/** A burnt part: every material darkened toward soot, no glow. */
function scorch(g: THREE.Object3D) {
  const soot = new THREE.Color('#2a1d16');
  g.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of [ownMaterial(o)].flat())
      if (m instanceof THREE.MeshStandardMaterial) {
        m.color.lerp(soot, 0.65);
        m.emissiveIntensity = 0;
        m.metalness *= 0.5;
        m.roughness = Math.max(m.roughness, 0.8);
      }
  });
}

/** The badge over a burnt part (the same mark as in 2D): smoke over a red disc with "!", drawn once. */
let badgeTexture: THREE.CanvasTexture | undefined;
function burntBadge() {
  if (!badgeTexture) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const g = cv.getContext('2d')!;
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(90,90,90,0.75)';
    g.lineWidth = 9;
    g.beginPath();
    g.moveTo(52, 50);
    g.bezierCurveTo(36, 36, 66, 26, 52, 8);
    g.moveTo(78, 52);
    g.bezierCurveTo(92, 40, 66, 30, 78, 14);
    g.stroke();
    g.fillStyle = '#d84315';
    g.strokeStyle = '#fff';
    g.lineWidth = 7;
    g.beginPath();
    g.arc(64, 88, 34, 0, 2 * Math.PI);
    g.fill();
    g.stroke();
    g.fillStyle = '#fff';
    g.fillRect(59, 66, 10, 28);
    g.beginPath();
    g.arc(64, 104, 5.5, 0, 2 * Math.PI);
    g.fill();
    badgeTexture = new THREE.CanvasTexture(cv);
    badgeTexture.colorSpace = THREE.SRGBColorSpace;
  }
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: badgeTexture, depthTest: false, toneMapped: false }));
  sprite.renderOrder = 10;
  sprite.scale.setScalar(2.6);
  return sprite;
}

/** A polyline with its corners rounded off (bent wire). */
function bentPath(pts: THREE.Vector3[], bend = 0.15) {
  const path = new THREE.CurvePath<THREE.Vector3>();
  let from = pts[0];
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const a = p.clone().addScaledVector(p.clone().sub(pts[i - 1]).normalize(), -Math.min(bend, p.distanceTo(pts[i - 1]) / 2));
    const b = p.clone().addScaledVector(pts[i + 1].clone().sub(p).normalize(), Math.min(bend, p.distanceTo(pts[i + 1]) / 2));
    path.add(new THREE.LineCurve3(from, a));
    path.add(new THREE.QuadraticBezierCurve3(a, p, b));
    from = b;
  }
  path.add(new THREE.LineCurve3(from, pts[pts.length - 1]));
  return path;
}

/** Text printed on a face of size w × h: drawn on a canvas, one texture per text. */
const textures = new Map<string, THREE.CanvasTexture>();
function printed(text: string, ink: string, bg: string, w: number, h: number) {
  const id = [text, ink, bg, w, h].join('|');
  let tex = textures.get(id);
  // The cache keeps the most recently used texts (displays show a new value many times a second).
  if (tex) return textures.delete(id), textures.set(id, tex), tex;
  const px = 96;
  const cv = document.createElement('canvas');
  cv.width = Math.max(8, Math.round(w * px));
  cv.height = Math.max(8, Math.round(h * px));
  const g = cv.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(0, 0, cv.width, cv.height);
  g.fillStyle = ink;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const lines = text.split('\n');
  const size = Math.min(cv.height / lines.length / 1.25, (cv.width / Math.max(...lines.map((l) => l.length))) * 1.6);
  g.font = `bold ${size}px ui-monospace, Menlo, Consolas, monospace`;
  lines.forEach((l, k) => g.fillText(l, cv.width / 2, cv.height / 2 + (k - (lines.length - 1) / 2) * size * 1.15));
  tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.userData.printed = id;
  if (textures.size >= 300) {
    // The oldest one is dropped and freed. A mesh still showing it uploads it again and frees it with its material
    // (see disposeObject).
    const [old, t] = textures.entries().next().value!;
    textures.delete(old);
    t.dispose();
  }
  textures.set(id, tex);
  return tex;
}

/** The marks of a part's hidden legs while it is hovered: a ring at each hole and the leg's label above it, drawn
 *  over everything (the body is see-through meanwhile). */
function pinMarks(inst: PartInst) {
  const g = new THREE.Group();
  const ring = new THREE.MeshBasicMaterial({ color: '#ffd23f', depthTest: false, transparent: true, toneMapped: false });
  for (const q of hiddenPins(inst)) {
    const r = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.32, 20).rotateX(-Math.PI / 2), ring);
    r.position.copy(V(q.x, q.y, 0.03));
    r.renderOrder = 11;
    const w = 0.28 + 0.24 * q.tag.length;
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: printed(q.tag, '#fff', 'rgba(20,24,30,0.85)', w * 2, 0.9), depthTest: false, toneMapped: false }));
    tag.scale.set(w, 0.45, 1);
    tag.center.set(0.5, 0);
    tag.position.copy(V(q.x, q.y, 0.45));
    tag.renderOrder = 12;
    g.add(r, tag);
  }
  return g;
}

/** A ring and a label at every pin of the parts (the pin labels overlay). Over 300 pins: rings only (labels for so
 *  many would only be in each other's way, and slow). */
function allPinMarks(c: Circuit, list: PartInst[]) {
  const g = new THREE.Group();
  const ring = new THREE.MeshBasicMaterial({ color: '#1f6feb', depthTest: false, transparent: true, toneMapped: false });
  const geo = new THREE.RingGeometry(0.16, 0.3, 16).rotateX(-Math.PI / 2);
  // A board on the desk is wired at the ends of its pins, above it.
  const pins = list.flatMap((inst) => pinLabels(inst).map((q) => ({ ...q, z: (q.terminal && terminal(c, `${inst.id}.${q.id}`)?.at[2]) || 0 })));
  const labels = pins.length <= 300;
  for (const q of pins) {
    const r = new THREE.Mesh(geo.clone(), ring);
    r.position.copy(V(q.x, q.y, q.z + 0.03));
    r.renderOrder = 11;
    r.raycast = () => {};
    g.add(r);
    if (!labels) continue;
    const w = 0.22 + 0.2 * q.tag.length;
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: printed(q.tag, '#fff', 'rgba(20,24,30,0.85)', w * 2, 0.9), depthTest: false, toneMapped: false }));
    tag.scale.set(w, 0.38, 1);
    const [dx, dy] = q.side;
    tag.center.set(0.5 - dx / 2, dx ? 0.5 : dy > 0 ? 1 : 0);
    tag.position.copy(dx || dy > 0 ? V(q.x + dx * 0.36, q.y + dy * 0.36, q.z + 0.03) : V(q.x, q.y, q.z + 0.4));
    tag.renderOrder = 12;
    tag.raycast = () => {};
    g.add(tag);
  }
  return g;
}

/** A current to show: of a wire (its place and direction come from the wire), or at a point of the board along
 *  (dx, dy). `dir` 0: it alternates. */
export type CurrentMark = { text: string; dir: -1 | 0 | 1 } & ({ wire: string } | { wire?: undefined; x: number; y: number; z: number; dx: number; dy: number });
/** Labels of more currents than this would only be in each other's way. */
export const MAX_AMPS = 200;

/** Camera layers: what is seen only with the lamp over the desk dimmed (lamps' own light), and only with it on. */
const NIGHT = 1;
const DAY = 2;
const WHITE = new THREE.Color('#fff');

/** The light of a lit lamp: a soft glow in the air around it and a colored spot on the board under it. Neither is
 *  picked by the mouse nor casts shadows. The board is dark, so its spot is added light: a tint
 *  (which multiplies by the lamp's color) would leave a burnt-looking stain on it.
 *  `userData.restyle` changes its color, brightness and place in place. */
let haloTexture: THREE.CanvasTexture | undefined;
let softTexture: THREE.CanvasTexture | undefined;
/** A glow with no edge to see: a bell curve down to nothing. The alpha is the curve squared, because the screen's
 *  gamma lifts the faint end. */
function soft() {
  if (softTexture) return softTexture;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  const bell = (r: number) => Math.exp(-4.5 * r * r);
  for (let k = 0; k <= 16; k++) grad.addColorStop(k / 16, `rgba(255,255,255,${((bell(k / 16) - bell(1)) / (1 - bell(1))) ** 2})`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return (softTexture = new THREE.CanvasTexture(cv));
}
/** The most real lights given to lit lamps in the dark, to light the board and the parts round them. Each one costs
 *  in every pixel; past this many lamps the brightest, spread over the boards, get them. */
const LAMP_LIGHTS = 24;
type Halo = Extract<Solid, { halo: number }>;
function halo(s: Halo) {
  haloTexture ??= spot();
  const g = new THREE.Group();
  const base = { map: haloTexture, transparent: true, depthWrite: false, toneMapped: false };
  const tint = { ...base, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneMinusSrcAlphaFactor, premultipliedAlpha: true };
  const add = { ...base, blending: THREE.AdditiveBlending };
  // In the air: over what is in front of the lamp too, like the glare of a bright light. A wide faint one, and a
  // small bright one at the middle of the lens.
  const [bloom, core] = [0, 1].map(() => {
    const o = new THREE.Sprite(new THREE.SpriteMaterial({ ...add, map: soft(), depthTest: false }));
    o.renderOrder = 6;
    return o;
  });
  const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const floor = new THREE.Mesh(flat, new THREE.MeshBasicMaterial({ ...add, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
  floor.renderOrder = -1; // under the lamp: drawn before the see-through lens over it
  // In the dark there is nothing to tint: the glare is added, and the brightest lamps light the board (see lightLamps).
  const night = [[bloom, 0.35], [core, 0.85]] as const;
  // As bright as the room is dark (`userData.night`, 0–1).
  for (const [o, full] of night) (o.layers.set(NIGHT), (o.onBeforeRender = (_r: unknown, scene: THREE.Scene) => (o.material.opacity = full * o.userData.glow * scene.userData.night)));
  const restyle = ([s]: Solid[]) => {
    const h = s as Halo;
    const glow = h.glow ?? 1;
    for (const [o] of night) (o.userData.glow = glow), o.position.copy(V(...h.at));
    bloom.material.color.set(h.color);
    core.material.color.set(h.color).lerp(WHITE, 0.25);
    bloom.scale.setScalar(h.halo * 4 * (0.7 + 0.3 * glow));
    core.scale.setScalar(h.halo * 1.1);
    floor.material.color.set(h.color);
    floor.material.opacity = 0.6 * glow;
    floor.scale.setScalar(h.halo * 2.8);
    floor.position.copy(V(h.at[0], h.at[1], 0.03));
    g.userData.lamp = { color: h.color, glow, at: core };
  };
  restyle([s]);
  // (The glare sprites in the air washed the lens out to pink in daylight: they are shown only in the dark.)
  for (const o of [floor, bloom, core]) (o.raycast = () => {}), (o.userData.halo = true), g.add(o);
  g.userData.halo = true;
  g.userData.restyle = restyle;
  return g;
}

/** A solid's geometry in part coordinates, its place and turn built in (so that solids can be merged and shared). */
function solidGeometry(s: Exclude<Solid, Halo>): THREE.BufferGeometry {
  if ('lead' in s) {
    const path = bentPath(s.lead.map((p: Vec) => V(...p)));
    return new THREE.TubeGeometry(path, path.curves.length * 4, s.r ?? 0.1, 8);
  }
  const o = new THREE.Object3D();
  let geo: THREE.BufferGeometry;
  if ('decal' in s) {
    geo = new THREE.PlaneGeometry(...s.size);
    if (s.facing !== 'front') o.rotation.x = -Math.PI / 2;
    o.rotateZ((s.turn ?? 0) * (Math.PI / 2));
    o.position.copy(V(...s.at));
  } else if ('prism' in s) {
    const shape = new THREE.Shape(s.prism.map(([x, y]) => new THREE.Vector2(x, -y)));
    const bevel = Math.min(0.08, (s.z[1] - s.z[0]) / 4);
    geo = new THREE.ExtrudeGeometry(shape, { depth: s.z[1] - s.z[0] - 2 * bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 24 });
    o.rotation.x = -Math.PI / 2;
    o.position.y = s.z[0] + bevel;
  } else {
    if ('box' in s) {
      const [w, d, h] = s.box;
      geo = s.round ? new RoundedBoxGeometry(w, h, d, 4, Math.min(s.round, w / 2, h / 2, d / 2)) : new THREE.BoxGeometry(w, h, d);
    } else if ('ball' in s) geo = new THREE.SphereGeometry(s.ball, 24, 16);
    else {
      geo = 'lathe' in s
        ? new THREE.LatheGeometry(s.lathe.map(([r, y]) => new THREE.Vector2(r, y)), 32)
        : new THREE.CylinderGeometry(s.cyl[0], s.cyl[0], s.cyl[1], 32);
      if (s.axis === 'x') o.rotation.z = -Math.PI / 2;
      if (s.axis === 'y') o.rotation.x = Math.PI / 2;
    }
    o.position.copy(V(...s.at));
  }
  o.updateMatrix();
  return geo.applyMatrix4(o.matrix);
}

/** Several geometries as one (one draw call): positions, normals and texture coordinates, all indexed. */
function merge(list: THREE.BufferGeometry[]) {
  if (list.length === 1) return list[0];
  const parts = list.map((g) => {
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
    g.clearGroups();
    return g;
  });
  const out = mergeGeometries(parts) ?? undefined;
  for (const g of list) g.dispose();
  if (!out) throw new Error('3D: geometries do not merge');
  return out;
}

/** Removes a group's meshes and frees their geometries. */
function clearGroup(g: THREE.Group) {
  for (const o of [...g.children]) (o as THREE.Mesh).geometry?.dispose();
  g.clear();
}

/** Geometries shared by every part (and every piece of a part) of the same shape, by shape key, counted. */
const shapes = new Map<string, { geo: THREE.BufferGeometry; refs: number }>();
function shared(key: string, make: () => THREE.BufferGeometry) {
  let e = shapes.get(key);
  if (!e) {
    e = { geo: make(), refs: 0 };
    e.geo.userData.shared = key;
    shapes.set(key, e);
  }
  e.refs++;
  return e.geo;
}
function release(geo: THREE.BufferGeometry) {
  const key = geo.userData.shared;
  const e = key !== undefined && shapes.get(key);
  if (!e) return geo.dispose();
  if (--e.refs <= 0) (shapes.delete(key), geo.dispose());
}

/** Frees what an object built here holds on the graphics card (shared geometries when their last user goes; printed
 *  textures are cached and kept). */
function disposeObject(root: THREE.Object3D) {
  root.traverse((o) => {
    if (o instanceof THREE.Sprite) o.material.dispose(); // its texture is shared
    if (!(o instanceof THREE.Mesh)) return;
    release(o.geometry);
    for (const m of [o.material].flat()) {
      if (m.map?.userData.printed && textures.get(m.map.userData.printed) !== m.map) m.map.dispose(); // left the cache
      releaseMaterial(m);
    }
  });
}

/** A painted face (PAINT, parts/pcb.ts) of size w × h whose top left corner is (x, y) in part units: one texture
 *  per painter and place, kept with the printed texts. */
function painted(paint: string, x: number, y: number, w: number, h: number) {
  const id = ['paint', paint, x, y, w, h].join('|');
  let tex = textures.get(id);
  if (tex) return tex;
  // Fine enough for the thinnest traces (0.15 mm), within the texture size every graphics card takes.
  const px = Math.min(96, 2048 / Math.max(w, h));
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * px);
  cv.height = Math.round(h * px);
  const g = cv.getContext('2d')!;
  g.scale(cv.width / w, cv.height / h);
  g.translate(-x, -y);
  PAINT.get(paint)?.(g);
  tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.userData.printed = id;
  textures.set(id, tex);
  return tex;
}

/** What a look-free key leaves out of a solid: its shape alone decides its geometry. */
const LOOK = new Set(['color', 'glow', 'opacity', 'lamp', 'text', 'ink', 'decal', 'paint', 'picture']);
const shapeKey = (s: Solid) => JSON.stringify(s, (k, v) => (LOOK.has(k) ? undefined : v));
const lookKey = (s: Solid) => {
  const o = s as { color: string; glow?: number; opacity?: number; lamp?: boolean; text?: string; ink?: string; decal?: string; paint?: string; picture?: { id: string } };
  return JSON.stringify([o.color, o.glow ?? 0, o.opacity, !!o.lamp, o.text, o.ink, o.decal, o.paint, o.picture?.id]);
};

/** A part's model is made of pieces: solids of the same look are merged into one mesh (legs apart from the body, so
 *  that a hovered part's body can turn see-through while its legs stay); printed, see-through and halo solids are
 *  pieces of their own. `key` names the piece's shape, `look` how it looks: when only the look changes (a lamp
 *  lighting up, a display showing a new value) the piece is restyled in place. */
type Plan = { kind: 'merge' | 'single' | 'halo'; key: string; look: string; solids: Solid[]; lead?: boolean };
type Piece = Plan & { obj: THREE.Object3D };

export function planPieces(solids: Solid[]): Plan[] {
  const out: Plan[] = [];
  const groups = new Map<string, Solid[]>();
  for (const s of solids) {
    if ('halo' in s) out.push({ kind: 'halo', key: 'halo', look: JSON.stringify(s), solids: [s] });
    else if ('decal' in s || ('box' in s && (s.text !== undefined || s.paint)) || s.opacity !== undefined)
      out.push({ kind: 'single', key: 's' + shapeKey(s), look: lookKey(s), solids: [s] });
    else {
      const k = ('lead' in s ? 'L' : 'M') + lookKey(s);
      const g = groups.get(k);
      if (g) g.push(s);
      else groups.set(k, [s]);
    }
  }
  for (const [k, list] of groups) out.push({ kind: 'merge', key: k[0] + list.map(shapeKey).join(';'), look: k.slice(1), solids: list, lead: k[0] === 'L' });
  return out;
}

/** The geometry of a piece that is not a halo: its solids merged into one. */
export const pieceGeometry = (p: Plan) => merge(p.solids.map((s) => solidGeometry(s as Exclude<Solid, Halo>)));

/** Builds a piece. Its `userData.restyle(solids)` gives it the look of new solids of the same shape. */
function makePiece(p: Plan): Piece {
  if (p.kind === 'halo') return { ...p, obj: halo(p.solids[0] as Halo) };
  const s = p.solids[0] as Exclude<Solid, Halo>;
  const geo = shared(p.key, () => pieceGeometry(p));
  let mesh: THREE.Mesh;
  let restyleAll: (solids: Solid[]) => void;
  if ('box' in s && (s.text !== undefined || s.paint)) {
    // Box faces: +x, −x, +y (top), −y, +z, −z. Only the top is printed.
    const [w, d] = s.box;
    const face = (b: typeof s) => (b.paint ? painted(b.paint, b.at[0] - w / 2, b.at[1] - d / 2, w, d) : printed(b.text!, b.ink ?? '#fff', b.color, w, d));
    const top = material(s, face(s));
    const side = material(s);
    mesh = new THREE.Mesh(geo, [side, side, top, side, side, side]);
    restyleAll = ([n]) => {
      const b = n as typeof s;
      restyle(side, b);
      restyle(top, b, face(b));
    };
  } else if ('decal' in s && s.picture) {
    // A display: one canvas of its own, painted again when the picture changes.
    const cv = document.createElement('canvas');
    [cv.width, cv.height] = s.picture.px;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.userData.printed = 'picture'; // not in the cache: freed with its material
    const g = cv.getContext('2d')!;
    s.picture.draw(g);
    const m = material({ ...s, color: '#fff' }, tex);
    // It shines by itself as bright as `glow` says, in its own colors.
    const shine = (d: typeof s) => (m.emissive.set('#fff'), Object.assign(m, { emissiveMap: tex, emissiveIntensity: d.glow ?? 0, toneMapped: true }));
    shine(s);
    Object.assign(m, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    mesh = new THREE.Mesh(geo, m);
    restyleAll = ([n]) => {
      const d = n as typeof s;
      d.picture!.draw(g);
      tex.needsUpdate = true;
      shine(d);
    };
  } else if ('decal' in s) {
    const [w, h] = s.size;
    const look = (d: typeof s) => [{ ...d, color: '#fff' }, d.paint ? painted(d.paint, d.at[0] - w / 2, d.at[1] - h / 2, w, h) : printed(d.decal, d.color, 'transparent', w, h)] as const;
    const m = material(...look(s));
    Object.assign(m, { transparent: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    mesh = new THREE.Mesh(geo, m);
    // A display's text shines in its own colors as the room gets dark (nothing in daylight).
    const selfLit = () => s.lit && (m.emissive.set('#fff'), (m.emissiveMap = m.map));
    selfLit();
    if (s.lit) mesh.onBeforeRender = (_r, scene) => (m.emissiveIntensity = (scene as THREE.Scene).userData.night ?? 0);
    if (s.paint) mesh.renderOrder = -1; // under the labels printed on it, from whatever side it is seen
    restyleAll = ([n]) => (restyle(m, ...look(n as typeof s), { transparent: true }), selfLit());
  } else {
    mesh = new THREE.Mesh(geo, sharedMaterial(s));
    restyleAll = ([n]) => restyle(ownMaterial(mesh), n as LookOf);
  }
  mesh.castShadow = mesh.receiveShadow = true;
  if (p.lead) mesh.userData.lead = true;
  mesh.userData.restyle = restyleAll;
  return { ...p, obj: mesh };
}

/** Makes a mesh's body see-through (a hovered part), remembering how it was; `restore` undoes it. */
function seeThrough(o: THREE.Mesh) {
  const m0 = [ownMaterial(o)].flat()[0];
  o.userData.seeThrough = [m0.opacity, m0.transparent, m0.depthWrite];
  for (const m of [o.material].flat()) Object.assign(m, { opacity: m0.opacity * 0.3, transparent: true, depthWrite: false, needsUpdate: true });
}

/** A function that maps a distance along a current path to a 3D point, the path's length and dot spacing, and the
 *  dot size: on wires the dots are a little thicker than the insulation, on legs and cables thicker than the metal;
 *  along tracks at the back they are flat glows on the surface, as if seen through the board. */
type Track = { at: (d: number, out: THREE.Vector3) => THREE.Vector3; length: number; gap: number; i: number; key: string; size: number; strip?: boolean };

/** Points along a curve every ~0.05 units (by length), looked up by distance without allocating: current dots are
 *  placed many times a second. */
function sampled(curve: THREE.Curve<THREE.Vector3>, length: number) {
  const n = Math.max(2, Math.min(4000, Math.ceil(length / 0.05)));
  const pts = new Float32Array((n + 1) * 3);
  const p = new THREE.Vector3();
  for (let k = 0; k <= n; k++) curve.getPointAt(k / n, p).toArray(pts, k * 3);
  return (d: number, out: THREE.Vector3) => {
    const u = Math.min(1, Math.max(0, d / length)) * n;
    const k = Math.min(n - 1, Math.floor(u));
    const t = u - k;
    const [a, b] = [k * 3, k * 3 + 3];
    return out.set(pts[a] + (pts[b] - pts[a]) * t, pts[a + 1] + (pts[b + 1] - pts[a + 1]) * t, pts[a + 2] + (pts[b + 2] - pts[a + 2]) * t);
  };
}

/** A soft round spot (strip current seen through the board). */
function spot() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, '#ffffffff');
  grad.addColorStop(0.35, '#ffffffcc');
  grad.addColorStop(1, '#ffffff00');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(cv);
}

/** The path of a part's current through its legs: up the first leg, through the body, down the other leg (part-local). */
function legPath(solids: Solid[], a: Pt, b: Pt): Vec[] {
  const leads = solids.filter((s) => 'lead' in s).map((s) => s.lead);
  const at = (p: Vec, q: Pt) => Math.abs(p[0] - q.x) < 0.01 && Math.abs(p[1] - q.y) < 0.01 && p[2] <= 0;
  const both = leads.find((l) => at(l[0], a) && at(l[l.length - 1], b));
  if (both) return both;
  const leg = (q: Pt): Vec[] => leads.find((l) => at(l[0], q)) ?? [[q.x, q.y, -0.3], [q.x, q.y, 0.5]];
  return [...leg(a), ...leg(b).reverse()];
}

export class Scene3D {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  /** The near plane is not closer than needed (the camera keeps 4 units from its target): the depth buffer then
   *  separates the board's print, the hole openings and decals from the surfaces under them (no flicker). */
  camera = new THREE.PerspectiveCamera(40, 1, 0.5, 600);
  controls: OrbitControls;
  parts = new THREE.Group();
  wires = new THREE.Group();
  dots: THREE.InstancedMesh;
  /** A dark rim around each dot (its back faces, a little larger): the dots stay readable on yellow and white wires. */
  rims: THREE.InstancedMesh;
  glows: THREE.InstancedMesh;
  private auras: THREE.Points;
  ghost: THREE.Line;
  tracks: Track[] = [];
  speed = 1;
  /** Resistors show their value as text instead of color bands (Options). */
  printed = false;
  /** Light round lamps (Options) and whether things cast shadows. */
  private look = { glow: 1, shadows: true };
  setLook(look: { glow: number; shadows: boolean }) {
    if (look.glow === this.look.glow && look.shadows === this.look.shadows) return;
    this.look = { ...look };
    this.sun.castShadow = look.shadows && this.drawn !== 'low';
    this.renderer.shadowMap.needsUpdate = true;
    this.invalidate();
  }
  /** Frames drawn so far: it only grows while something changes or moves (tests read it). */
  frames = 0;
  private composer: EffectComposer;
  /** The outline round the selected part or wire. */
  private outline: OutlinePass;
  private outlined: THREE.Object3D | null = null;
  /** Built objects by id: `key` says what they show; parts also keep their position and settings (`base`) and
   *  when they were built (`at`). */
  private built = new Map<string, { key: string; obj: THREE.Object3D; base?: string; at?: number }>();
  /** Current dot paths by segment and shape, reused while they stay the same. */
  private trackCache = new Map<string, Track>();
  private later?: ReturnType<typeof setTimeout>;
  private raycaster = new THREE.Raycaster();
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private frame = 0;
  /** Something changed since the last frame. */
  private dirty = true;
  /** The last frame moved current dots (the next one continues from it). */
  private moving = false;
  /** Slow frames in a row, and whether the view was switched to low quality because of them. */
  private slow = 0;
  private lowered = false;
  /** When the next frame was asked for, and how long drawing the last one kept the page busy (ms). */
  private asked = 0;
  private spent = 0;
  /** The camera moved at this time; `rough`: the view is drawn with fewer pixels until it stops (see `pace`). */
  private turned = -Infinity;
  private rough = false;
  /** Fewer pixels were needed before: the next slow frame of a moving camera switches at once. */
  private heavy = false;
  private settle?: ReturnType<typeof setTimeout>;
  private disposed = false;
  private flow = new Flow();
  private last = 0;
  private desk: THREE.MeshStandardMaterial;
  private deskMesh: THREE.Mesh;
  private hemi = new THREE.HemisphereLight('#ffffff', '#9a9488', 1.2);
  private c: Circuit = { parts: [], wires: [], pcb: emptyPcb() };
  private sun = new THREE.DirectionalLight('#ffffff', 3.2);
  private boards = new THREE.Group();
  private boardKey = '';
  /** The painted sides: their canvases and textures, and what they show. */
  private sides: { side: 'F' | 'B'; g: CanvasRenderingContext2D; map: THREE.CanvasTexture; px: number }[] = [];
  private painted = '';
  private size = { w: 32, h: 24 };
  private shown = false;
  /** The hovered part: see-through, its hidden legs marked (see `peek`). */
  private peeked: { id: string; obj: THREE.Object3D; marks: THREE.Group } | null = null;

  // ---- the 2D board's picture on the board (see lib/plate.ts) ----
  /** The picture lies in the page over this canvas; what stands in front of it is drawn once more on `front` over both. */
  private plate: { svg: () => SVGElement | undefined; front: HTMLCanvasElement } | null = null;
  /** Something is to be seen on the plate; how solid the bodies of the parts on the board are (1: they hide it, 0: not
   *  shown). */
  private plateOn = false;
  private solid = 1;
  private depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false });
  setPlate(plate: { svg: () => SVGElement | undefined; front: HTMLCanvasElement }) { this.plate = plate; }
  showPlate(on: boolean, solid: number) {
    if (on === this.plateOn && solid === this.solid) return;
    this.plateOn = on;
    this.solid = solid;
    this.invalidate();
  }
  /** The parts on the board themselves, not the instruments. */
  private bodiesOfBoard() { return this.parts.children.filter((o) => { const p = this.c.parts.find((q) => q.id === o.userData.part); return p && !offBoard(p.type); }); }
  /** What stands in front of the board's surface, with nothing where the board or the background is. */
  private drawFront() {
    const cv = this.plate!.front, g = cv.getContext('2d')!, r = this.renderer;
    if (cv.width !== this.canvas.width || cv.height !== this.canvas.height) (cv.width = this.canvas.width), (cv.height = this.canvas.height);
    g.clearRect(0, 0, cv.width, cv.height);
    if (!this.plateOn) return;
    const bg = this.scene.background, was = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>(), off = [this.deskMesh, this.solder].filter((o) => o?.visible);
    this.scene.background = null;
    for (const o of off) o!.visible = false;
    for (const o of this.boards.children as THREE.Mesh[]) was.set(o, o.material), (o.material = this.depthOnly);
    r.setRenderTarget(null);
    r.setClearColor(0x000000, 0);
    const pass = (alpha: number) => { r.clear(); r.render(this.scene, this.camera); g.globalAlpha = alpha; g.drawImage(this.canvas, 0, 0); };
    // Seen-through bodies first, then all the rest as it is.
    const own = this.solid < 1 ? new Set(this.bodiesOfBoard().filter((o) => o.visible)) : null;
    if (own && this.solid) {
      const rest = [...this.parts.children.filter((o) => !own.has(o)), this.wires, this.dots, this.rims, this.glows].filter((o) => o.visible);
      for (const o of rest) o.visible = false;
      pass(this.solid);
      for (const o of rest) o.visible = true;
    }
    for (const o of own ?? []) o.visible = false;
    pass(1);
    for (const o of own ?? []) o.visible = true;
    this.scene.background = bg;
    for (const o of off) o!.visible = true;
    for (const [o, m] of was) o.material = m;
  }
  /** Lays the picture on the side of the board that is looked at: the way from its pixels to those of the view. */
  private layPlate() {
    const svg = this.plate?.svg();
    if (!svg) return;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight, k = 1 / PLATE_PX, y = this.below ? -BOARD - 0.004 : 0.004;
    this.camera.updateMatrixWorld();
    // Pixels to pitches (from below the picture is turned over), a height of its own that is never used, then the camera.
    const onto = new THREE.Matrix4().set(this.below ? -k : k, 0, 0, this.below ? this.size.w + PLATE_EDGE : -PLATE_EDGE, 0, 0, 0, y, 0, k, 0, -PLATE_EDGE, 0, 0, 0, 1);
    const m = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse).multiply(onto);
    const view = new THREE.Matrix4().set(w / 2, 0, 0, w / 2, 0, -h / 2, 0, h / 2, 0, 0, 0, 0, 0, 0, 0, 1).multiply(m), e = view.elements;
    [e[2], e[6], e[10], e[14]] = [0, 0, 1, 0];
    [e[8], e[9], e[11]] = [0, 0, 0];
    svg.style.transform = `matrix3d(${e.map((v) => +v.toPrecision(9)).join(',')})`;
    // Texts of the picture stand upright also when the camera looks from behind the board (see Board.svelte).
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    svg.style.setProperty('--up', (this.below ? right.x > 0 : right.x < 0) ? '-1' : '1');
  }
  /** The place of the board's side that is looked at under the mouse. */
  at(e: { clientX: number; clientY: number }) {
    const p = this.planeUnder(e, this.below ? -BOARD : 0);
    return p && { x: p.x, y: p.z };
  }
  /** Told when the camera goes to the other side of the board. */
  onside?: (below: boolean) => void;

  constructor(private canvas: HTMLCanvasElement, smooth = true, stage: HTMLElement = canvas) {
    // Frames are drawn into the composer's (multisampled) targets and copied to the canvas; its own anti-aliasing is for
    // what stands in front of the plate, which is drawn without the composer.
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: smooth, alpha: true });
    this.renderer.setPixelRatio(Math.min(1.5, devicePixelRatio));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environmentIntensity = 0.35;
    this.scene.background = new THREE.Color('#e9e7e3');
    this.scene.add(this.hemi, this.parts, this.wires);
    const sun = this.sun;
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    sun.shadow.radius = 3;
    Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 10, far: 90 });
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.05;
    this.scene.add(sun, sun.target);

    // The desk is a clearly darker gray-blue (an ESD mat) than the background: the boards and the instruments are
    // seen standing on the same surface.
    this.desk = new THREE.MeshStandardMaterial({ color: '#8f9ca3', roughness: 0.9 });
    const desk = (this.deskMesh = new THREE.Mesh(new THREE.PlaneGeometry(DESK, DESK), this.desk));
    desk.rotation.x = -Math.PI / 2;
    desk.position.y = -THICK;
    desk.receiveShadow = true;
    // Light from below, for looking at the bottom of the board.
    const under = new THREE.DirectionalLight('#ffffff', 1.4);
    under.position.set(10, -40, 20);
    this.scene.add(under);
    this.scene.add(desk, this.boards);
    this.setBoard({ parts: [], wires: [], pcb: emptyPcb() });

    const ball = new THREE.SphereGeometry(1, 12, 8);
    this.dots = new THREE.InstancedMesh(ball, new THREE.MeshBasicMaterial({ color: '#ffe14d', toneMapped: false }), MAX_DOTS);
    this.rims = new THREE.InstancedMesh(ball, new THREE.MeshBasicMaterial({ color: '#2b2100', side: THREE.BackSide, toneMapped: false }), MAX_DOTS);
    const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.glows = new THREE.InstancedMesh(flat, new THREE.MeshBasicMaterial({ color: '#ffb300', map: spot(), transparent: true, depthWrite: false, toneMapped: false }), MAX_DOTS);
    for (const m of [this.dots, this.rims, this.glows]) (m.count = 0), (m.frustumCulled = false);
    this.rims.layers.set(DAY); // a dark rim means nothing in the dark
    // In the dark each dot on a wire or leg has a soft glow round it.
    const auras = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_DOTS * 3), 3));
    auras.setDrawRange(0, 0);
    this.auras = new THREE.Points(auras, new THREE.PointsMaterial({ color: '#ffb300', map: soft(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    this.auras.frustumCulled = false;
    // A dot sits in the middle of its wire, so the glow is tested for being hidden as if a little nearer.
    (this.auras.material as THREE.PointsMaterial).onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace('#include <fog_vertex>', `#include <fog_vertex>
        vec4 nearer = projectionMatrix * (mvPosition + vec4(0.0, 0.0, 0.5, 0.0));
        gl_Position.z = nearer.z / nearer.w * gl_Position.w;`);
    };
    this.auras.raycast = () => {};
    this.auras.layers.set(NIGHT);
    this.camera.layers.enable(DAY);
    this.ghost = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: '#888', dashSize: 0.3, gapSize: 0.2 }));
    this.ghost.visible = false;
    this.scene.add(this.dots, this.rims, this.glows, this.auras, this.ghost);

    // The selected part gets an outline (no tint).
    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.outline = new OutlinePass(new THREE.Vector2(1, 1), this.scene, this.camera);
    Object.assign(this.outline, { edgeStrength: 16, edgeThickness: 6, edgeGlow: 0 });
    // Painted over the scene instead of added to it, so the line also shows on the white board.
    Object.assign(this.outline.overlayMaterial, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
    // Edges hidden behind other things are drawn faintly: a selected instrument behind the board must not look as if
    // it stood in front of it.
    this.outline.edgeDetectionMaterial.fragmentShader = this.outline.edgeDetectionMaterial.fragmentShader.replace(
      'gl_FragColor = vec4(edgeColor, 1.0) * vec4(d);',
      'gl_FragColor = vec4(edgeColor, 1.0) * vec4(d) * (1.0 - visibilityFactor > 0.001 ? 1.0 : 0.22);',
    );
    this.composer.addPass(this.outline);
    this.composer.addPass(new OutputPass());

    this.controls = new OrbitControls(this.camera, stage);
    // Left button edits the circuit; right button orbits, middle pans, wheel zooms.
    this.controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.touches = { ONE: null, TWO: THREE.TOUCH.DOLLY_ROTATE }; // one finger edits and moves the desk, as the left button
    this.controls.maxPolarAngle = Math.PI - 0.05; // the desk is not seen from below: the bottom of the board is
    this.controls.minDistance = 4;
    this.controls.maxDistance = 120;
    this.resetView();
    // Frames are drawn only when needed: a camera move, a change of the scene, or current dots moving.
    this.renderer.shadowMap.autoUpdate = false; // see invalidate()
    this.controls.addEventListener('change', () => {
      const under = this.camera.position.y < -BOARD / 2;
      if (this.shown && under !== this.below) (this.below = under), this.onside?.(under);
    });
    this.controls.addEventListener('change', () => ((this.turned = performance.now()), this.invalidate(false)));
    this.invalidate();
  }

  /** Asks for a new frame; `shadows`: something that casts shadows may have changed (not for camera moves and
   *  current dots: the shadow map is then reused). */
  invalidate(shadows = true) {
    this.dirty = true;
    if (shadows) this.renderer.shadowMap.needsUpdate = this.lampsMoved = true;
    if (!this.frame && !this.disposed) this.ask();
  }

  private ask() {
    this.asked = performance.now();
    this.frame = requestAnimationFrame(this.loop);
  }

  private loop = (t: number) => {
    this.frame = 0;
    const waited = performance.now() - this.asked;
    // With damping the camera keeps moving after the mouse is let go: each step fires 'change' (a new frame).
    if (this.controls.enableDamping) this.controls.update();
    const moving = this.tracks.length > 0;
    if (!this.dirty && !moving) return;
    // Frames that only move current dots: about 30 a second are enough.
    if (!this.dirty && t - this.last < 30) return this.ask();
    this.dirty = false;
    this.animateDots(this.moving && moving ? Math.min(0.1, (t - this.last) / 1000) : 0);
    this.moving = moving;
    this.last = t;
    this.pace(waited + this.spent);
    this.draw();
    if (moving) this.invalidate(false);
  };

  /** The real lights of the lit lamps, made when the room first goes dark. */
  private lampLights: THREE.PointLight[] = [];
  private lampsMoved = false;
  /** In the dark, puts the real lights at the brightest lit lamps. In daylight they are out of the scene, so they
   *  cost nothing. */
  private lightLamps() {
    this.lampsMoved = false;
    const night: number = this.scene.userData.night ?? 0;
    if (!night) {
      for (const l of this.lampLights) l.removeFromParent();
      return;
    }
    const lamps: { color: string; glow: number; at: THREE.Object3D }[] = [];
    this.parts.traverseVisible((o) => o.userData.lamp && lamps.push(o.userData.lamp));
    this.parts.updateMatrixWorld();
    lamps.sort((a, b) => b.glow - a.glow);
    // First the brightest of each neighborhood, so that the lights do not all end up side by side; then the rest.
    const spots = lamps.map((l) => ({ ...l, pos: l.at.getWorldPosition(new THREE.Vector3()) }));
    const apart: typeof spots = [];
    for (const l of spots) if (apart.every((q) => q.pos.distanceTo(l.pos) > 12)) apart.push(l);
    const picked = [...apart, ...spots.filter((l) => !apart.includes(l))];
    // Made in fours and never fewer again: a change of their number rebuilds every shader (a blinking lamp must not).
    const count = Math.min(LAMP_LIGHTS, 4 * Math.max(1, Math.ceil(lamps.length / 4)));
    while (this.lampLights.length < count) this.lampLights.push(new THREE.PointLight('#000', 0, 16, 1.6));
    this.lampLights.forEach((l, i) => {
      const lamp = picked[i];
      l.intensity = lamp ? 14 * lamp.glow * night : 0;
      if (lamp) l.color.set(lamp.color), l.position.copy(lamp.pos);
      if (!l.parent) this.scene.add(l);
    });
  }

  private draw() {
    const t0 = performance.now();
    this.frame3d();
    this.spent = performance.now() - t0;
    this.frames++;
  }

  private frame3d() {
    if (this.lampsMoved) this.lightLamps();
    if (this.plate) this.drawFront(), this.layPlate();
    // Bodies that are not solid are left out here: they are only on `front`, seen through.
    const hide = this.plateOn && this.solid < 1 ? this.bodiesOfBoard().filter((o) => o.visible) : [];
    for (const o of hide) o.visible = false;
    this.composer.render();
    for (const o of hide) o.visible = true;
  }

  /** Keeps the view moving on a slow graphics card. `ms`: what the last frame took, with the wait for the next one:
   *  the card draws after `render()` returned, and a card that is behind shows only as a late next frame. After a few
   *  slow frames a moving camera is drawn with fewer pixels until it stops; Balanced quality drops to Low for good. */
  private pace(ms: number) {
    this.slow = ms > SLOW ? this.slow + 1 : 0;
    if (this.slow > 5 && this.quality === 'balanced' && !this.lowered) {
      this.lowered = true;
      this.applyQuality('low');
    } else if (this.slow > (this.heavy ? 0 : 2) && !this.rough && performance.now() - this.turned < STILL) (this.heavy = true), this.setRough(true), this.sharpen();
  }

  /** Full quality again, once the camera has stopped. */
  private sharpen() {
    const left = STILL - (performance.now() - this.turned);
    clearTimeout(this.settle);
    if (left > 0) this.settle = setTimeout(() => this.sharpen(), left);
    else this.setRough(false), this.invalidate(false);
  }

  private setRough(on: boolean) {
    if (on === this.rough) return;
    this.rough = on;
    this.slow = 0;
    this.setPixels();
  }

  private quality: Quality3d = 'balanced';
  /** 3D quality (Options): pixels per CSS pixel, shadows and anti-aliasing. */
  setQuality(q: Quality3d) {
    if (q === this.quality) return;
    this.quality = q;
    this.slow = 0; // a choice of the user starts over
    this.lowered = this.heavy = false;
    this.applyQuality(q);
  }

  private applyQuality(q: Quality3d) {
    this.drawn = q;
    this.setPixels();
    this.sun.castShadow = q !== 'low' && this.look.shadows;
    this.renderer.shadowMap.needsUpdate = true;
    this.resize(this.canvas.clientWidth, this.canvas.clientHeight);
    this.invalidate();
  }

  /** The quality drawn now (`quality`, or Low when that was too slow). */
  private drawn: Quality3d = 'balanced';
  /** Pixels per CSS pixel and anti-aliasing: by quality, fewer while a slow view moves. */
  private setPixels() {
    const full = this.drawn === 'low' ? 1 : Math.min(this.drawn === 'high' ? 2 : 1.5, devicePixelRatio);
    const ratio = this.rough ? Math.min(1, full) * 0.6 : full;
    const samples = this.rough || this.drawn === 'low' ? 0 : 4;
    for (const rt of [this.composer.renderTarget1, this.composer.renderTarget2])
      if (rt.samples !== samples) (rt.samples = samples), rt.dispose();
    this.renderer.setPixelRatio(ratio);
    this.composer.setPixelRatio(ratio);
  }

  /** Builds the board (only when its size changed) and paints it (when anything on it changed): a slab on four spacers,
   *  its two sides painted. True when it was built anew. */
  private setBoard(c: Circuit): boolean {
    const b = c.pcb!, thick = mm(Math.min(4, Math.max(0.1, thickness(b)))), key = JSON.stringify([b.w, b.h, b.shape, b.round, b.cuts, thick]);
    setThick(thick);
    const anew = key !== this.boardKey;
    if (anew) {
      this.boardKey = key;
      this.size = { w: b.w, h: b.h };
      for (const s of this.sides) s.map.dispose();
      clearGroup(this.boards);
      const at = (g: THREE.BufferGeometry) => g.translate(b.w / 2, 0, b.h / 2);
      // With an outline of its own or openings: pushed out of that shape (its y is the board's y, turned to lie flat).
      const rim = edgeOf(b), flat = new THREE.Shape(rim.ring.map((p) => new THREE.Vector2(p.x, p.y)));
      flat.holes = rim.cuts.map((l) => new THREE.Path(l.map((p) => new THREE.Vector2(p.x, p.y))));
      const slab = new THREE.Mesh(rim.plain ? at(new THREE.BoxGeometry(b.w, BOARD - 0.01, b.h).translate(0, -BOARD / 2, 0)) : new THREE.ExtrudeGeometry(flat, { depth: BOARD - 0.01, bevelEnabled: false, curveSegments: 1 }).rotateX(Math.PI / 2).translate(0, -0.005, 0), new THREE.MeshStandardMaterial({ color: '#b9b071', roughness: 0.8 }));
      Object.assign(slab, { castShadow: true, receiveShadow: true });
      const feet = [[1, 1], [b.w - 1, 1], [1, b.h - 1], [b.w - 1, b.h - 1]].filter(([x, y]) => rim.has({ x, y })).map(([x, y]) => new THREE.CylinderGeometry(0.75, 0.75, THICK - BOARD, 6).translate(x, -(THICK + BOARD) / 2, y));
      const stand = new THREE.Mesh(feet.length ? merge(feet) : new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color: '#c9a24a', metalness: 0.8, roughness: 0.35 }));
      stand.castShadow = true;
      stand.raycast = () => {};
      this.boards.add(slab, stand);
      this.sides = (['F', 'B'] as const).map((side) => {
        const px = Math.min(PX, MAX_PX / Math.max(b.w, b.h));
        const cv = document.createElement('canvas');
        (cv.width = Math.round(b.w * px)), (cv.height = Math.round(b.h * px));
        const map = new THREE.CanvasTexture(cv);
        map.colorSpace = THREE.SRGBColorSpace;
        map.anisotropy = 8;
        const face = new THREE.PlaneGeometry(b.w, b.h).rotateX(side === 'F' ? -Math.PI / 2 : Math.PI / 2);
        if (side === 'B') { const uv = face.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setY(k, 1 - uv.getY(k)); }
        const mesh = new THREE.Mesh(at(face).translate(0, side === 'F' ? 0.002 : -BOARD - 0.002, 0), new THREE.MeshStandardMaterial({ map, roughness: 0.42, metalness: 0.05, alphaTest: rim.plain ? 0 : 0.5 }));
        mesh.receiveShadow = side === 'F';
        this.boards.add(mesh);
        return { side, g: cv.getContext('2d')!, map, px: cv.width / b.w };
      });
      this.painted = '';
      // The sun's shadow covers the board and the instruments behind it.
      this.sunAt = { mx: b.w / 2, my: b.h / 2 - 5, r: Math.max(30, b.w / 2 + 14, b.h / 2 + 18) };
      this.placeSun();
    }
    this.paint(c);
    const holes = JSON.stringify(c.parts.map((p) => [p.id, p.type, p.x, p.y, p.rot, p.side, p.fp, p.pads]));
    if (anew || holes !== this.solderKey) (this.solderKey = holes), this.solderJoints(c);
    return anew;
  }
  private solderKey = '';
  private solder?: THREE.InstancedMesh;
  /** The tin round the legs, on the side they come out at. */
  private solderJoints(c: Circuit) {
    this.solder?.removeFromParent();
    this.solder?.dispose();
    const list = itemsOf({ parts: c.parts, wires: [], pcb: { ...c.pcb!, tracks: [], vias: [], zones: [] } }).filter((x) => x.hole);
    this.solder ??= new THREE.InstancedMesh(new THREE.CylinderGeometry(0.3, 1, 1, 14).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: '#c3c8cc', metalness: 0.9, roughness: 0.3 }), 1);
    this.solder = new THREE.InstancedMesh(this.solder.geometry, this.solder.material, list.length);
    const m = new THREE.Matrix4(), over = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
    list.forEach((x, k) => {
      const back = c.parts.find((p) => x.ref.startsWith(`${p.id}.`))?.side === 'b', r = x.hole! * 0.85;
      this.solder!.setMatrixAt(k, m.compose(new THREE.Vector3(x.c.x, back ? 0 : -BOARD, x.c.y), back ? new THREE.Quaternion() : over, new THREE.Vector3(r, 0.42, r)));
    });
    this.solder.raycast = () => {};
    this.scene.add(this.solder);
  }
  private colors?: Map<string, string>;
  private paintLater?: ReturnType<typeof setTimeout>;
  private paintedAt = 0;
  private paint(c: Circuit) {
    const key = copperKey(c) + (this.colors ? JSON.stringify([...this.colors]) : '');
    if (key === this.painted) return;
    // Changing colors are painted at most eight times a second: a whole picture goes to the graphics card each time.
    const wait = 125 - (performance.now() - this.paintedAt);
    if (wait > 0 && this.painted) { clearTimeout(this.paintLater); this.paintLater = setTimeout(() => !this.disposed && this.paint(this.c), wait); return; }
    this.painted = key;
    this.paintedAt = performance.now();
    for (const s of this.sides) paintBoard(s.g, c, s.side, s.px, this.colors), (s.map.needsUpdate = true);
    this.invalidate(false);
  }
  /** Overlay colors of the copper by node (voltages, the net under the mouse); none: as it looks. */
  colorNets(colors?: Map<string, string>) {
    this.colors = colors?.size ? colors : undefined;
    this.paint(this.c);
  }

  /** Where the board's middle is and how far the sun's shadow must reach (set with the board). */
  private sunAt = { mx: 14, my: 4, r: 30 };
  /** The light the user set: direction round the desk and height (degrees), brightness. */
  private light = { angle: 207, height: 67, power: 1 };
  /** Moves the sun (Options → Light, or the ☀ button of the 3D view). */
  setLight(angle: number, height: number, power: number) {
    if (angle === this.light.angle && height === this.light.height && power === this.light.power) return;
    this.light = { angle, height, power };
    this.placeSun();
    this.dimRoom();
    this.invalidate();
  }
  private placeSun() {
    const { mx, my, r } = this.sunAt;
    const [a, h] = [(this.light.angle * Math.PI) / 180, (Math.max(5, Math.min(90, this.light.height)) * Math.PI) / 180];
    const dist = 45.7;
    // Angle 0: from the right (+x), 90: from the front (+z, toward the viewer).
    this.sun.position.set(mx + Math.cos(a) * Math.cos(h) * dist, Math.sin(h) * dist, my + Math.sin(a) * Math.cos(h) * dist);
    this.sun.target.position.set(mx, 0, my);
    this.sun.intensity = 3.2 * this.light.power;
    // A low sun throws long shadows: the shadow camera reaches further then.
    const far = 60 + r + (h < 0.6 ? 40 : 0);
    Object.assign(this.sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, far });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** What stands beside the board: the view starts on it too. */
  private flat: Rect[] = [];
  /** The board is looked at from below. */
  private below = false;
  /** Looks at the board and what is round it from the front, a little from above; or at the board from below. */
  resetView(below = this.below) {
    this.below = below;
    const rs = [{ x0: 0, y0: 0, x1: this.size.w, y1: this.size.h }, ...(below ? [] : this.flat)];
    const [x0, x1, y0, y1] = [Math.min(...rs.map((r) => r.x0)), Math.max(...rs.map((r) => r.x1)), Math.min(...rs.map((r) => r.y0)), Math.max(...rs.map((r) => r.y1))];
    const k = Math.max(0.45, (x1 - x0) / 38 / Math.min(1.6, this.camera.aspect || 1.6) * 1.5, (y1 - y0) / 22), tx = (x0 + x1) / 2, ty = (y0 + y1) / 2;
    this.controls.target.set(tx, 0, ty);
    this.camera.position.set(tx, (below ? -34 : 31) * k, ty + (below ? -16 : 27) * k);
    this.controls.update();
  }

  /** Nearer (k > 1) or farther. */
  zoom(k: number) {
    const d = this.camera.position.clone().sub(this.controls.target), far = Math.min(this.controls.maxDistance, Math.max(this.controls.minDistance, d.length() / k));
    this.camera.position.copy(this.controls.target).add(d.setLength(far));
    this.controls.update();
  }
  /** Pins only (overlay): the bodies of the parts on the boards are hidden, their legs and a labeled ring at each
   *  pin are shown. Instruments stay as they are. */
  private pinsOnly = false;
  private allLabels = false;
  private pinGroup: THREE.Group | null = null;
  private pinKey = '';
  setPinLabels(all: boolean, hideParts: boolean) {
    if (all === this.allLabels && hideParts === this.pinsOnly) return;
    this.allLabels = all;
    this.pinsOnly = hideParts;
    this.applyPinLabels(this.c);
  }
  private applyPinLabels(c: Circuit) {
    for (const o of this.parts.children) {
      const inst = o.userData.part && c.parts.find((p) => p.id === o.userData.part);
      if (!inst || !pinsOnlyHides(PART[inst.type])) continue;
      o.traverse((m) => m instanceof THREE.Mesh && !m.userData.lead && (m.visible = !this.pinsOnly));
    }
    const on = this.allLabels || this.pinsOnly;
    const key = on ? JSON.stringify([this.allLabels, c.parts.map((p) => [p.id, p.type, p.x, p.y, p.rot])]) : '';
    if (key !== this.pinKey) {
      this.pinKey = key;
      if (this.pinGroup) {
        this.pinGroup.removeFromParent();
        this.pinGroup.traverse((o) => (o instanceof THREE.Mesh || o instanceof THREE.Sprite) && (o instanceof THREE.Mesh && o.geometry.dispose(), o.material.map?.dispose(), o.material.dispose()));
        this.pinGroup = null;
      }
      if (on) this.scene.add((this.pinGroup = allPinMarks(c, c.parts.filter((p) => this.allLabels || pinsOnlyHides(PART[p.type])))));
    }
    this.invalidate();
  }

  /** Current values (overlay): the current of each wire and two-pin part in a label, and a cone pointing the way it
   *  flows (two, both ways, for one that alternates). A wire's sit at the middle of its insulation. */
  private amps?: { tags: THREE.Group; cones: THREE.InstancedMesh };
  private ampKey = '';
  setCurrents(list: CurrentMark[]) {
    const marks = list.flatMap((m): { at: THREE.Vector3; along: THREE.Vector3; text: string; dir: -1 | 0 | 1 }[] => {
      if ('x' in m) return [{ ...m, at: V(m.x, m.y, m.z), along: V(m.dx, m.dy, 0).normalize() }];
      const curve = this.built.get(m.wire)?.obj.userData.curve as THREE.Curve<THREE.Vector3> | undefined;
      return curve ? [{ ...m, at: curve.getPointAt(0.5), along: curve.getTangentAt(0.5) }] : [];
    });
    const key = JSON.stringify(marks.map((m) => [m.at.toArray().map((x) => +x.toFixed(2)), m.dir, m.text]));
    if (key === this.ampKey) return;
    this.ampKey = key;
    if (!this.amps) {
      const cones = new THREE.InstancedMesh(new THREE.ConeGeometry(0.22, 0.5, 10), new THREE.MeshBasicMaterial({ color: '#ff9f1c', transparent: true, depthTest: false, depthWrite: false, toneMapped: false }), MAX_AMPS * 2);
      cones.frustumCulled = false;
      cones.renderOrder = 10;
      cones.raycast = () => {};
      this.amps = { tags: new THREE.Group(), cones };
      this.scene.add(this.amps.tags, cones);
    }
    const { tags, cones } = this.amps;
    const up = new THREE.Vector3(0, 1, 0);
    const matrix = new THREE.Matrix4();
    const turn = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    let n = 0;
    marks.forEach((m, i) => {
      for (const d of m.dir ? [m.dir] : [1, -1]) {
        turn.setFromUnitVectors(up, m.along.clone().multiplyScalar(d));
        const at = m.dir ? m.at : m.at.clone().addScaledVector(m.along, d * 0.35);
        cones.setMatrixAt(n++, matrix.compose(at, turn, one));
      }
      let tag = tags.children[i] as THREE.Sprite | undefined;
      if (!tag) {
        tag = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, toneMapped: false }));
        tag.center.set(0.5, 0);
        tag.renderOrder = 13;
        tag.raycast = () => {};
        tags.add(tag);
      }
      const w = 0.3 + 0.24 * m.text.length;
      tag.material.map = printed(m.text, '#1b1f24', 'rgba(255,209,102,0.95)', w * 2, 0.9);
      tag.scale.set(w, 0.46, 1);
      tag.position.copy(m.at).y += 0.35;
    });
    for (const tag of tags.children.splice(marks.length)) (tag as THREE.Sprite).material.dispose();
    cones.count = n;
    cones.instanceMatrix.needsUpdate = true;
    this.invalidate(false);
  }

  /** A ring round the wire end a press would grab (null: none). */
  private endRing: THREE.Mesh | null = null;
  showEndRing(at: { x: number; y: number } | null) {
    // Most mouse moves change nothing here: no new frame for them (a frame takes seconds in software WebGL).
    if (!at && !this.endRing?.visible) return;
    if (!this.endRing) {
      const ring = new THREE.RingGeometry(0.42, 0.62, 28).rotateX(-Math.PI / 2);
      this.endRing = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ color: '#1f6feb', transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
      this.endRing.renderOrder = 7;
      this.endRing.raycast = () => {};
      this.scene.add(this.endRing);
    }
    const was = this.endRing.visible && this.endRing.position.x === at?.x && this.endRing.position.z === at?.y;
    if (was) return;
    this.endRing.visible = !!at;
    if (at) this.endRing.position.set(at.x, 0.08, at.y);
    this.invalidate(false);
  }

  /** The point of the desk plane under the mouse when the view was grabbed (dragging the empty desk or the board). */
  private grabbed: THREE.Vector3 | null = null;
  private planeUnder(e: { clientX: number; clientY: number }, height = 0) {
    const rect = this.canvas.getBoundingClientRect();
    this.raycaster.setFromCamera(new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1), this.camera);
    this.plane.constant = -height;
    const p = this.raycaster.ray.intersectPlane(this.plane, new THREE.Vector3());
    this.plane.constant = 0;
    return p;
  }
  /** Starts moving the view with the mouse: the desk follows the mouse like a sheet of paper. */
  grabView(e: { clientX: number; clientY: number }) {
    this.grabbed = this.planeUnder(e);
  }
  /** Moves the view so that the grabbed point is under the mouse again. */
  dragView(e: { clientX: number; clientY: number }) {
    const p = this.grabbed && this.planeUnder(e);
    if (!p || !this.grabbed) return;
    const d = this.grabbed.clone().sub(p);
    // Far off toward the horizon a small mouse move is a long way: keep each step sensible.
    if (d.length() > 40) d.setLength(40);
    this.controls.target.add(d);
    this.camera.position.add(d);
    this.controls.update();
  }
  releaseView() {
    this.grabbed = null;
  }

  /** Turns the camera to look at a part or a wire (problems list), keeping its distance and angle. */
  focus(id: string, at?: Pt, close = false) {
    const obj = this.built.get(id)?.obj;
    if (!obj && !at) return;
    const box = new THREE.Box3();
    const center = at ? V(at.x, at.y, 0) : box.setFromObject(obj!).getCenter(new THREE.Vector3());
    const shift = center.clone().sub(this.controls.target);
    this.controls.target.add(shift);
    this.camera.position.add(shift);
    if (close && !at) this.camera.position.sub(center).setLength(box.getSize(new THREE.Vector3()).length() * 2.6).add(center);
    this.controls.update();
  }

  /** Burnt parts by their badges (used by tests). */
  burntBadges() {
    return this.parts.children.filter((o) => o.userData.burnt).map((o) => o.userData.part as string);
  }

  /** Outlines `obj` (red while it is `blocked`); true if that changed. */
  private selectionOutline(obj: THREE.Object3D | null, blocked: boolean) {
    const edge = blocked ? EDGE_BAD : EDGE;
    if (obj === this.outlined && edge.equals(this.outline.visibleEdgeColor)) return false;
    this.outlined = obj;
    // The part's own solids only: a lit LED's light on the board (a flat square) is not outlined.
    const solids: THREE.Object3D[] = [];
    const walk = (o: THREE.Object3D) => {
      if (o.userData.halo) return;
      if ((o as THREE.Mesh).isMesh) solids.push(o);
      for (const k of o.children) walk(k);
    };
    if (obj) walk(obj);
    this.outline.selectedObjects = solids;
    this.outline.visibleEdgeColor.copy(edge);
    this.outline.hiddenEdgeColor.copy(edge);
    return true;
  }

  resize(w: number, h: number) {
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // A new size clears the canvas; draw again at once, or it shows blank until the next frame (white flashes
    // while the components panel slides).
    this.frame3d();
    this.frames++;
  }

  /** The view as a PNG data URL. The canvas is cleared after each frame, so it is drawn again right before reading. */
  png() {
    this.ghost.visible = false;
    this.setRough(false);
    this.composer.render();
    this.frames++;
    return this.canvas.toDataURL('image/png');
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    clearTimeout(this.later);
    clearTimeout(this.settle);
    this.controls.dispose();
    // Everything on the GPU goes with the view (it is made anew at each switch to 3D): the passes' targets, the
    // room light, the built parts and wires, and finally the context itself.
    for (const pass of this.composer.passes) pass.dispose();
    this.composer.dispose();
    this.scene.environment?.dispose();
    this.desk.map?.dispose();
    for (const s of this.sides) s.map.dispose();
    clearTimeout(this.paintLater);
    for (const { obj } of this.built.values()) disposeObject(obj);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  /** The last wire routes: rebuilt only when a wire, a terminal or a part body in the way changed. */
  private routes: { key: string; map: Map<string, { key: string; curve: THREE.Curve<THREE.Vector3> }> } | null = null;

  /** The path of every wire: over the parts in its way and never through another wire. */
  private routeWires(c: Circuit, all: Body[]) {
    const terms = c.wires.map((w) => [w.a, w.b].map((e) => (e.on && !e.pad ? terminal(c, e.on)?.at : null)));
    // Nothing moved: checked before any path is worked out (this runs at every simulation update).
    const key = JSON.stringify([c.wires.map((w) => [w.id, w.a, w.b]), all, terms]);
    if (this.routes?.key === key) return this.routes.map;
    const clears = c.wires.map((w) => clearance(w.a, w.b, all));
    const { raw, curves } = wirePaths(c, clears, all);
    const map = new Map(
      c.wires.map((w, i) => {
        const bent = curves[i] !== raw[i];
        // A wire's own key: its ends and height, and its humps (rounded) when it goes over other wires.
        const shape = bent ? curves[i].getPoints(12).flatMap((v) => [v.x, v.y, v.z].map((u) => Math.round(u * 50))) : null;
        return [w.id, { key: JSON.stringify([clears[i], terms[i], shape]), curve: curves[i] }];
      }),
    );
    this.routes = { key, map };
    return map;
  }

  /** Brings parts and wires up to date. Only what changed is rebuilt (the simulation updates many times a second). */
  update(c: Circuit, r: Result, selected: string | null, showCurrent: boolean, blocked = false) {
    this.c = c;
    let changed = this.setBoard(c);
    this.flat = c.parts.filter((p) => offBoard(p.type)).map(area);
    if (!this.shown) this.resetView(); // the view starts on the board and what is round it
    this.shown = true;
    const boxes = new Map(c.parts.map((p) => [p.id, bodies(p, stackLift(c, p))]));
    const want = new Map<string, { key: string; base?: string; pose?: string; solids?: Solid[]; make: () => THREE.Object3D; group: THREE.Group }>();
    /** Something was restyled or rebuilt in place (a new frame; the shadows only if `changed`). */
    let redraw = false;
    const scorched = burnt(c, r);
    const now = performance.now();
    clearTimeout(this.later);
    let waited = false;
    for (const inst of c.parts) {
      if (!fitted(c, inst)) continue; // its bare pads show
      const bad = scorched.has(inst.id);
      // Instruments (screens, displays) are redrawn at most about 8 times a second: they are big.
      const lift = stackLift(c, inst);
      const base = JSON.stringify([inst.x, inst.y, inst.rot, inst.side, inst.fp, inst.p, bad, this.printed, this.look.glow, lift.dy, lift.dz]);
      const old = this.built.get(inst.id);
      const wait = PART[inst.type].place === 'top' && old?.base === base && now - (old.at ?? 0) < 120;
      waited ||= wait;
      lightLook.glow = this.look.glow;
      let solids = wait ? [] : solidsOf(inst, { ...viewOf(r, inst), printed: this.printed });
      // Standing on another instrument: no riser under it.
      if (lift.dz > 0) solids = solids.filter((q) => !('box' in q) || q.at[2] + q.box[2] / 2 > 0.01);
      if (bad) {
        const at = badgeSpot(inst);
        want.set(`${inst.id}~burnt`, {
          key: JSON.stringify(at),
          group: this.parts,
          make: () => {
            const b = burntBadge();
            b.position.copy(V(at.x, at.y, at.z + 0.5));
            b.userData = { part: inst.id, burnt: true };
            return b;
          },
        });
      }
      want.set(inst.id, {
        key: wait ? old!.key : JSON.stringify([inst.x, inst.y, inst.rot, inst.side && BOARD, inst.fp, solids, bad, lift.dy, lift.dz]),
        base,
        pose: JSON.stringify([inst.type, inst.fp, inst.side && BOARD, inst.x, inst.y, inst.rot, bad, lift.dy, lift.dz]),
        solids,
        group: this.parts,
        make: () => {
          const g = new THREE.Group();
          const pieces = planPieces(solids).map(makePiece);
          for (const p of pieces) g.add(p.obj);
          g.userData.pieces = pieces;
          g.userData.pose = JSON.stringify([inst.type, inst.fp, inst.side && BOARD, inst.x, inst.y, inst.rot, bad, lift.dy, lift.dz]);
          g.position.set(inst.x, inst.side ? -BOARD : lift.dz, inst.y + lift.dy);
          // On the bottom: turned over (left and right change places), then turned like any part.
          g.rotation.set(0, (-inst.rot * Math.PI) / 2, inst.side ? Math.PI : 0, 'YXZ');
          g.userData.part = inst.id;
          if (bad) scorch(g);
          return g;
        },
      });
    }
    // Wires go over the part bodies in their way.
    const all = [...boxes.values()].flat();
    const routes = this.routeWires(c, all);
    for (const w of c.wires) {
      const r = routes.get(w.id)!;
      want.set(w.id, {
        key: JSON.stringify([w, r.key]),
        group: this.wires,
        make: () => Object.assign(jumper(r.curve, w.a, w.b, w.color), { userData: { wire: w.id, curve: r.curve } }),
      });
    }
    for (const inst of c.parts)
      if (PART[inst.type].pins.some((p) => p.terminal))
        want.set(`${inst.id}~terminals`, { key: JSON.stringify([inst.x, inst.y, inst.rot]), group: this.parts, make: () => terminals(c, inst.id) });
    this.c = c;
    for (const [id, old] of this.built) {
      const w = want.get(id);
      if (w?.key === old.key) continue;
      // A part in the same place: only its pieces that changed are restyled or rebuilt.
      if (w?.solids && old.obj.userData.pose === w.pose) {
        changed = this.reshape(old.obj, w.solids, scorched.has(id)) || changed;
        Object.assign(old, { key: w.key, base: w.base, at: now });
        redraw = true;
        continue;
      }
      old.obj.removeFromParent();
      disposeObject(old.obj);
      this.built.delete(id);
      changed = true;
    }
    for (const [id, w] of want)
      if (!this.built.has(id)) {
        const obj = w.make();
        w.group.add(obj);
        this.built.set(id, { key: w.key, obj, base: w.base, at: now });
        changed = true;
      }
    // A rebuilt hovered part (its look changed) is made see-through again.
    if (this.peeked) this.peek(this.peeked.id);
    if (this.pinsOnly || this.allLabels) this.applyPinLabels(c);
    // New meshes get their world matrices at the next render; picking may happen before that.
    if (changed) this.parts.updateMatrixWorld(true), this.wires.updateMatrixWorld(true);
    const sel = selected && this.built.get(selected);
    if (this.selectionOutline(sel ? sel.obj : null, blocked)) changed = true;
    const keys = flowKeys(r.segments);
    const had = this.tracks.length > 0;
    const cache = new Map<string, Track>();
    const places = new Map(c.parts.map((p) => [p.id, JSON.stringify([p.x, p.y, p.rot, p.side, p.fp, p.p])]));
    this.tracks = showCurrent ? r.segments.flatMap((s, k) => (Math.abs(s.i) > MIN_FLOW ? this.cachedTracks(s, c, keys[k], cache, places) : [])) : [];
    this.trackCache = cache;
    // Fewer dots in big circuits (the same spacing rule as in 2D).
    dotGaps(this.tracks).forEach((gap, k) => (this.tracks[k].gap = gap));
    // A lamp lit or gone out changes no shape, but its light has to follow.
    this.lampsMoved ||= redraw;
    if (changed || redraw || had || this.tracks.length) this.invalidate(changed);
    // An instrument left waiting is brought up to date a moment later (the simulation may have been paused).
    if (waited) this.later = setTimeout(() => this.update(c, r, selected, showCurrent, blocked), 130);
  }

  /** Brings a built part to new solids of the same part in the same place: pieces whose shape stayed are restyled in
   *  place, the others are built anew (shared geometries make that cheap). Returns whether something that casts
   *  shadows was added or removed. */
  private reshape(g: THREE.Object3D, solids: Solid[], bad: boolean) {
    const pool = new Map<string, Piece[]>();
    for (const p of g.userData.pieces as Piece[]) pool.set(p.key, [...(pool.get(p.key) ?? []), p]);
    let shadows = false;
    const pieces = planPieces(solids).map((n) => {
      const old = pool.get(n.key)?.shift();
      if (old) {
        if (old.look === n.look) return old;
        old.obj.userData.restyle(n.solids);
        if (bad) scorch(old.obj);
        // A hovered part stays see-through.
        old.obj.traverse((o) => o instanceof THREE.Mesh && o.userData.seeThrough && seeThrough(o));
        return { ...n, obj: old.obj };
      }
      const p = makePiece(n);
      if (bad) scorch(p.obj);
      if (this.peeked?.obj === g && p.obj instanceof THREE.Mesh && !p.lead) seeThrough(p.obj);
      g.add(p.obj);
      shadows ||= n.kind !== 'halo';
      return p;
    });
    for (const rest of pool.values())
      for (const p of rest) {
        p.obj.removeFromParent();
        disposeObject(p.obj);
        shadows ||= p.kind !== 'halo';
      }
    g.userData.pieces = pieces;
    g.updateMatrixWorld(true);
    return shadows;
  }

  private dark = false;
  private backdropId: BackdropId = 'plain';
  /** Dark theme: dark desk and background, a little less light. */
  setTheme(dark: boolean) {
    this.dark = dark;
    this.paintBackdrop();
  }

  /** What the boards lie on (Options → Background): the desk's color and pattern and the space round it. */
  setBackdrop(id: BackdropId) {
    if (id === this.backdropId) return;
    this.backdropId = id;
    this.desk.map?.dispose();
    this.desk.map = null;
    this.paintBackdrop();
  }

  /** The room's light and the space round the desk go out with the lamp (below brightness 1): at 0 only what shines by
   *  itself is seen. */
  private dimRoom() {
    const lit = Math.min(1, this.light.power);
    // Most light from the sun, which casts shadows; the room's reflections (not shadowed) only fill in.
    this.hemi.intensity = (this.dark ? 0.55 : 0.7) * lit;
    this.scene.environmentIntensity = (this.dark ? 0.3 : 0.35) * lit;
    (this.scene.background as THREE.Color).set(backdrop(this.backdropId).sky[this.dark ? 1 : 0]).multiplyScalar(lit);
    this.scene.userData.night = nightness.value = 1 - lit;
    if (lit < 1) this.camera.layers.enable(NIGHT);
    else this.camera.layers.disable(NIGHT);
    (this.auras.material as THREE.PointsMaterial).opacity = 0.9 * (1 - lit);
    this.lampsMoved = true;
    if (lit > 0) this.camera.layers.enable(DAY);
    else this.camera.layers.disable(DAY);
  }

  private paintBackdrop() {
    const b = backdrop(this.backdropId);
    const k = this.dark ? 1 : 0;
    this.dimRoom();
    this.desk.color.set(b.desk[k]);
    if (b.pattern !== 'none' && !this.desk.map) {
      const size = 512;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      paintDesk(canvas.getContext('2d')!, b.pattern, size);
      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      map.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      // The desk plane is DESK units (pitches of 2.54 mm) across; one repeat covers b.tile millimetres.
      map.repeat.setScalar((DESK * 2.54) / b.tile);
      this.desk.map = map;
    }
    this.desk.needsUpdate = true;
    this.invalidate();
  }

  /** Overlay colors of wires by id (logic levels): the insulation takes the color and glows a little; wires left out
   *  get their own color back. Only changed wires are restyled. */
  tintWires(colors: Map<string, string>) {
    let changed = false;
    for (const [id, b] of this.built) {
      if (!b.obj.userData.wire) continue;
      const skin = b.obj.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
      if (!skin) continue;
      const want = colors.get(id) ?? null;
      if ((skin.material.userData.tint ?? null) === want) continue;
      const m = ownMaterial(skin);
      m.userData.base ??= m.color.getHex();
      if (want) m.color.set(want), m.emissive.set(want), (m.emissiveIntensity = 0.35);
      else m.color.setHex(m.userData.base), m.emissive.setHex(0), (m.emissiveIntensity = 1);
      m.userData.tint = want;
      changed = true;
    }
    if (changed) this.invalidate(false);
  }

  /** Warm glows over hot parts (heat overlay): position (board x, y and height z), radius, color and strength 0–1. */
  private heat?: THREE.InstancedMesh;
  private heatKey = '';
  setHeat(spots: { x: number; y: number; z: number; r: number; color: string; alpha: number }[]) {
    const key = JSON.stringify(spots.map((s) => [s.x, s.y, s.z, +s.r.toFixed(2), s.color, +s.alpha.toFixed(2)]));
    if (key === this.heatKey) return;
    this.heatKey = key;
    if (!this.heat) {
      const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
      this.heat = new THREE.InstancedMesh(flat, new THREE.MeshBasicMaterial({ map: spot(), transparent: true, opacity: 0.8, depthWrite: false, depthTest: false, toneMapped: false }), 64);
      this.heat.frustumCulled = false;
      this.heat.renderOrder = 5;
      this.scene.add(this.heat);
    }
    const m = new THREE.Matrix4();
    const color = new THREE.Color();
    const list = spots.slice(0, 64);
    list.forEach((s, i) => {
      const d = s.r * (1.6 + 1.2 * s.alpha);
      m.compose(new THREE.Vector3(s.x, s.z + 0.05, s.y), new THREE.Quaternion(), new THREE.Vector3(d, 1, d));
      this.heat!.setMatrixAt(i, m);
      this.heat!.setColorAt(i, color.set(s.color));
    });
    this.heat.count = list.length;
    this.heat.instanceMatrix.needsUpdate = true;
    if (this.heat.instanceColor) this.heat.instanceColor.needsUpdate = true;
    this.invalidate(false);
  }

  /** Warning rings at pins (warnings overlay): flat rings around the holes, seen through the parts above them. */
  private warns?: THREE.InstancedMesh;
  private warnKey = '';
  setWarnings(list: { x: number; y: number; color: string }[]) {
    const key = JSON.stringify(list);
    if (key === this.warnKey) return;
    this.warnKey = key;
    if (!this.warns) {
      const ring = new THREE.RingGeometry(0.36, 0.5, 24).rotateX(-Math.PI / 2);
      this.warns = new THREE.InstancedMesh(ring, new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false }), 128);
      this.warns.frustumCulled = false;
      this.warns.renderOrder = 6;
      this.warns.raycast = () => {};
      this.scene.add(this.warns);
    }
    const m = new THREE.Matrix4();
    const color = new THREE.Color();
    const shown = list.slice(0, 128);
    shown.forEach((w, i) => {
      this.warns!.setMatrixAt(i, m.makeTranslation(w.x, 0.06, w.y));
      this.warns!.setColorAt(i, color.set(w.color));
    });
    this.warns.count = shown.length;
    this.warns.instanceMatrix.needsUpdate = true;
    if (this.warns.instanceColor) this.warns.instanceColor.needsUpdate = true;
    this.invalidate(false);
  }

  /** A segment's dot paths, from the cache when its shape did not change (only its current is new). */
  private cachedTracks(s: Segment, c: Circuit, key: string, cache: Map<string, Track>, places: Map<string, string>): Track[] {
    const track = s.track ? c.pcb!.tracks.find((t) => t.id === s.track) : undefined;
    // A track at the back runs along the board's lower face, and glows through from above; one on an inner layer glows only.
    const looks = !track || track.layer === 'F' ? [''] : track.layer === 'B' ? ['', 'glow'] : ['glow'];
    return looks.map((look) => {
      const shape = (s.wire
        ? `${key}|${this.built.get(s.wire)?.key}`
        : `${key}|${s.d}|${s.transform}|${track?.layer}|${(s.part && places.get(s.part)) ?? ''}`) + look;
      const t = { ...(this.trackCache.get(shape) ?? this.track(s, c, key + look, look ? 0.02 : track?.layer === 'B' ? -BOARD - 0.05 : 0.05, !!look)), i: s.i };
      cache.set(shape, t);
      return t;
    });
  }

  private track(s: Segment, c: Circuit, key: string, z: number, strip: boolean): Track {
    const wire = s.wire && c.wires.find((w) => w.id === s.wire);
    const inst = s.part ? c.parts.find((p) => p.id === s.part) : undefined;
    const make = (curve: THREE.Curve<THREE.Vector3>, size: number) => {
      const length = curve.getLength();
      return { at: sampled(curve, length), length, gap: dotGap(length), i: s.i, key, size };
    };
    // A wire: along the middle of its insulation (the same curve as the wire).
    if (wire) return make(this.built.get(wire.id)?.obj.userData.curve ?? curveOf(wire.a, wire.b, c), 0.22);
    if (inst) return make(this.placed(this.partPath(s, inst), inst), 0.13);
    const [x0, y0, x1, y1] = s.d.match(/-?[\d.]+/g)!.map(Number);
    return { ...make(new THREE.LineCurve3(V(x0, y0, z), V(x1, y1, z)), strip ? 0.42 : 0.13), strip };
  }

  /** A part's current path in its own 3D coordinates: its `flow3d`, or up one leg and down the other. */
  private partPath(s: Segment, inst: PartInst): Vec[] {
    const def = PART[inst.type];
    const own = s.el !== undefined && !inst.fp ? def.flow3d?.[s.el] : undefined;
    if (own) return own;
    // Without a flow path of its own the segment is a line between two pins (absolute): find them on the part.
    const [x0, y0, x1, y1] = s.d.match(/-?[\d.]+/g)!.map(Number);
    const pads = footprintOf(inst).pads, at = pinPositions(inst);
    const local = (x: number, y: number) => {
      const pin = at.find((q) => Math.abs(q.x - x) < 1e-3 && Math.abs(q.y - y) < 1e-3), pad = pin && (pads.find((q) => q.pin === pin.id) ?? def.pins.find((q) => q.id === pin.id));
      return pad ? { x: pad.x, y: pad.y } : { x: 0, y: 0 };
    };
    return legPath(solidsOf(inst, { i: [], v: {}, failed: false }), local(x0, y0), local(x1, y1));
  }

  /** A part-local 3D polyline placed on the board. */
  private placed(pts: Vec[], { x, y, rot, side }: PartInst) {
    const cos = Math.cos((rot * Math.PI) / 2);
    const sin = Math.sin((rot * Math.PI) / 2);
    const path = new THREE.CurvePath<THREE.Vector3>();
    const v = pts.map(([qx, py, pz]) => { const px = side ? -qx : qx; return V(x + px * cos - py * sin, y + px * sin + py * cos, side ? -BOARD - pz : pz); });
    for (let i = 1; i < v.length; i++) path.add(new THREE.LineCurve3(v[i - 1], v[i]));
    return path;
  }

  /** Size of the current dots (Options). */
  dotSize = 1;
  private dotM = new THREE.Matrix4();
  private dotP = new THREE.Vector3();
  private animateDots(dt: number) {
    const phase = this.flow.step(this.tracks, dt, this.speed);
    const [m, p] = [this.dotM, this.dotP];
    const scale = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const n = [0, 0];
    for (const tr of this.tracks) {
      const mesh = tr.strip ? this.glows : this.dots;
      const k = tr.strip ? 1 : 0;
      scale.setScalar(tr.strip ? tr.size : tr.size * this.dotSize);
      for (let d = phase.get(tr.key) ?? 0; d < tr.length - 1e-6 && n[k] < MAX_DOTS; d += tr.gap) {
        tr.at(d, p);
        mesh.setMatrixAt(n[k], m.compose(p, q, scale));
        if (!tr.strip) (this.rims.setMatrixAt(n[k], m.scale(RIM)), this.auras.geometry.attributes.position.setXYZ(n[k], p.x, p.y, p.z));
        n[k]++;
      }
    }
    this.dots.count = this.rims.count = n[0];
    this.auras.geometry.setDrawRange(0, n[0]);
    this.auras.geometry.attributes.position.needsUpdate = true;
    (this.auras.material as THREE.PointsMaterial).size = 1.5 * this.dotSize;
    this.glows.count = n[1];
    this.dots.instanceMatrix.needsUpdate = this.rims.instanceMatrix.needsUpdate = this.glows.instanceMatrix.needsUpdate = true;
  }

  /** What is under the mouse: a part, a wire or the board, plus the point of the board (in pitches). */
  pick(e: { clientX: number; clientY: number }) {
    const rect = this.canvas.getBoundingClientRect();
    this.raycaster.setFromCamera(
      new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1),
      this.camera,
    );
    const hits = this.raycaster.intersectObjects([this.parts, this.wires, this.boards], true);
    // A terminal wins over wires in front of it (its own plugs, cables hanging over it), so wires can start there.
    const t = hits.findIndex((h) => h.object.userData.terminal);
    const inWires = (o: THREE.Object3D | null): boolean => !!o && (o === this.wires || inWires(o.parent));
    const hit = t > 0 && hits.slice(0, t).every((h) => inWires(h.object)) ? hits[t] : hits[0];
    const onBoard = !!hit && hit.object.parent === this.boards;
    const p = onBoard ? hit.point : this.raycaster.ray.intersectPlane(this.plane, new THREE.Vector3());
    let o: THREE.Object3D | null = hit?.object ?? null;
    while (o && !o.userData.part && !o.userData.wire && !o.userData.terminal) o = o.parent;
    // The hit point in the part's own coordinates (x, y, height): instrument front panels find their controls by it.
    const q = o?.userData.part && hit ? o.worldToLocal(hit.point.clone()) : undefined;
    return {
      /** The board itself is under the mouse, seen from this side. */
      board: !o && onBoard ? (this.raycaster.ray.direction.y > 0 ? ('B' as const) : ('F' as const)) : undefined,
      local: q ? ([q.x, q.z, q.y] as Vec) : undefined,
      terminal: o?.userData.terminal as string | undefined,
      part: o?.userData.part as string | undefined,
      wire: o?.userData.wire as string | undefined,
      /** Where the mouse is on the wire itself (grid units, `h` above the board): its ends are grabbed by it. */
      onWire: o?.userData.wire && hit ? { x: hit.point.x, y: hit.point.z, h: hit.point.y } : undefined,
      point: p ? { x: p.x, y: p.z } : null,
    };
  }

  /** Screen position of a board point (used by tests). */
  project(x: number, y: number, z = 0) {
    const p = V(x, y, z).project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
  }

  /** Lights the terminal pick targets that are hovered or where a wire starts. */
  litTerminals(on: (string | undefined)[]) {
    this.parts.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !o.userData.terminal) return;
      const m = o.material as THREE.Material;
      const show = on.includes(o.userData.terminal);
      if (m.visible !== show) (m.visible = show), this.invalidate();
    });
  }

  /** Labels of the hidden legs marked now (used by tests). */
  markedPins() {
    const inst = this.peeked && this.c.parts.find((p) => p.id === this.peeked!.id);
    return inst ? hiddenPins(inst).map((q) => q.tag) : [];
  }

  /** Makes the hovered part's body see-through and marks where its hidden legs go into the board (null: none). */
  peek(id: string | null) {
    const obj = id ? this.built.get(id)?.obj : undefined;
    const inst = id ? this.c.parts.find((p) => p.id === id) : undefined;
    if (this.peeked && this.peeked.id === id && this.peeked.obj === obj) return;
    if (this.peeked) {
      this.peeked.obj.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || !o.userData.seeThrough) return;
        const [opacity, transparent, depthWrite] = o.userData.seeThrough;
        // (needsUpdate: an opaque material's shader writes no alpha.)
        for (const m of [o.material].flat()) Object.assign(m, { opacity, transparent, depthWrite, needsUpdate: true });
        delete o.userData.seeThrough;
      });
      this.peeked.marks.removeFromParent();
      this.peeked.marks.traverse((o) => (o instanceof THREE.Mesh || o instanceof THREE.Sprite) && (o instanceof THREE.Mesh && o.geometry.dispose(), o.material.dispose()));
      this.peeked = null;
      this.invalidate();
    }
    if (!obj || !inst || !obj.userData.part || !hiddenPins(inst).length) return;
    obj.traverse((o) => {
      if (o instanceof THREE.Mesh && !o.userData.lead) seeThrough(o);
    });
    const marks = pinMarks(inst);
    this.scene.add(marks);
    this.peeked = { id: id!, obj, marks };
    this.invalidate();
  }

  showGhost(a: End | null, b: Pt | null) {
    if (this.ghost.visible || (a && b)) this.invalidate();
    this.ghost.visible = !!(a && b);
    if (a && b) {
      const t = a.on ? terminal(this.c, a.on) : undefined;
      this.ghost.geometry.setFromPoints([t && !a.pad ? V(...t.at) : V(a.x, a.y, 0.3), V(b.x, b.y, 0.3)]);
      this.ghost.computeLineDistances();
    }
  }
}
