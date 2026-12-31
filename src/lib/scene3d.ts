// Three.js scene of the breadboard: board, holes, parts built from their `art['3d']` solids, wires and current dots.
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
import { HOLES, ROW_LABELS, boardHoles, boardRect, boardsOf, colsOf, holeAt, outline, railXs, sizeField, sizeOf, toLayout, turnsOf, useBoards, type BoardPos, type Hole } from './board';
import { pinPositions, rotate as rotateQ, stackLift, terminal, type Circuit, type End, type PartInst, type Pt } from './circuit';
import { PART } from './parts';
import { METAL, type Solid, type Vec } from './parts/types';
import { lightLook } from './parts/light';
import { PAINT } from './parts/pcb';
import { viewOf, type Result, type Segment } from './simulate';
import { Flow, MIN_FLOW, dotGap, dotGaps, flowKeys } from './editor';
import { area, badgeSpot, bodies, type Body, type Rect } from './place';
import { partsOn, wiresOn } from './arrange';
import { burnt } from './messages';
import { hiddenPins, pinLabels, pinsOnlyHides } from './pins';
import type { Quality3d } from './settings';
import { backdrop, paintDesk, type BackdropId } from './backdrops';
import { clearance, curveOf, insulation, wirePaths } from './wires3d';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, z, y);
const MAX_DOTS = 3000;
/** A frame that takes longer (ms) is slow, and how long after its last move the camera counts as still (see `pace`). */
const SLOW = 50;
const STILL = 250;
/** Size of a current dot's dark rim against the dot. */
const RIM = new THREE.Vector3(1.45, 1.45, 1.45);
const HOLE = new THREE.Color('#1d1d1d');
/** Outline of the selected part or wire (red while it cannot be dropped there). */
const EDGE = new THREE.Color('#1e64c8');
const EDGE_BAD = new THREE.Color('#e53935');
const LIT = new THREE.Color('#33cc33');
/** A real 400-point board: 8.5 mm thick, 82 × 55 mm (other sizes: see `outline` in board.ts). The desk is at
 *  z = −THICK. */
const THICK = 3.3;
/** The top is split by grooves (y, width): between the rails and the terminal strips (on boards with rails), and the
 *  center channel. */
const groovesOf = (b: { size?: number }): (readonly [number, number])[] => (sizeOf(b).rails ? [[2.2, 0.3], [8.5, 0.8], [14.8, 0.3]] : [[8.5, 0.8]]);
const PLASTIC = '#f4f2ed';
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
    if (p.on) {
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
  return new THREE.MeshStandardMaterial(lookParams(s, map));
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

/** A ring and a label at every pin of the parts (the pins only overlay). Over 300 pins: rings only (labels for so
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

/** The light of a lit lamp: a soft glow in the air around it and a colored spot on the board under it. Neither is
 *  picked by the mouse nor casts shadows. The white board is brighter than the screen can show, so added light
 *  would not show on it: the light also tints what is under it (multiplies it by the lamp's color).
 *  `userData.restyle` changes its color, brightness and place in place. */
let haloTexture: THREE.CanvasTexture | undefined;
type Halo = Extract<Solid, { halo: number }>;
function halo(s: Halo) {
  haloTexture ??= spot();
  const g = new THREE.Group();
  const base = { map: haloTexture, transparent: true, depthWrite: false, toneMapped: false };
  const tint = { ...base, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneMinusSrcAlphaFactor, premultipliedAlpha: true };
  const add = { ...base, blending: THREE.AdditiveBlending };
  // In the air: over what is in front of the lamp too, like the glare of a bright light.
  const air = [new THREE.SpriteMaterial({ ...tint, depthTest: false }), new THREE.SpriteMaterial({ ...add, depthTest: false })].map((m) => {
    const o = new THREE.Sprite(m);
    o.renderOrder = 6;
    return o;
  });
  const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const floor = new THREE.Mesh(flat, new THREE.MeshBasicMaterial({ ...tint, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
  floor.renderOrder = -1; // under the lamp: drawn before the see-through lens over it
  const restyle = ([s]: Solid[]) => {
    const h = s as Halo;
    const glow = h.glow ?? 1;
    for (const [o, opacity] of [[air[0], 0.1], [air[1], 0.18]] as const) {
      o.material.color.set(h.color);
      o.material.opacity = opacity * glow;
      o.scale.setScalar(h.halo * 2 * (0.7 + 0.3 * glow));
      o.position.copy(V(...h.at));
    }
    floor.material.color.set(h.color);
    floor.material.opacity = 0.7 * glow;
    floor.scale.setScalar(h.halo * 2.8);
    floor.position.copy(V(h.at[0], h.at[1], 0.03));
  };
  restyle([s]);
  // (The glare sprites in the air washed the lens out to pink: only the light on the board is shown.)
  for (const o of [floor]) (o.raycast = () => {}), (o.userData.halo = true), g.add(o);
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
    if (s.paint) mesh.renderOrder = -1; // under the labels printed on it, from whatever side it is seen
    restyleAll = ([n]) => restyle(m, ...look(n as typeof s), { transparent: true });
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

/** The printed top of a board of `size` points: off-white plastic, rail stripes, row letters, column numbers, the
 *  center channel. */
function boardTexture(size: number) {
  const b = { size };
  const BOARD = outline(b);
  const COLS = colsOf(b);
  const rails = railXs(b);
  const px = 48;
  const w = (BOARD.x1 - BOARD.x0) * px;
  const h = (BOARD.y1 - BOARD.y0) * px;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d')!;
  const X = (x: number) => (x - BOARD.x0) * px;
  const Y = (y: number) => (y - BOARD.y0) * px;
  g.fillStyle = PLASTIC;
  g.fillRect(0, 0, w, h);
  // The grooves are cut out (transparent): the real grooves of the board show through.
  for (const [y, gw] of groovesOf(b)) g.clearRect(0, Y(y - gw / 2 - 0.12), w, (gw + 0.24) * px);
  // Each hole sits in a small square funnel; its walls catch the light (from the front left) differently.
  const o = 0.3 * px, i = 0.17 * px;
  const walls: [string, number[]][] = [
    ['#fdfcf8', [-o, -o, o, -o, i, -i, -i, -i]], // far wall, faces the viewer and the light
    ['#cdc8bd', [-o, o, o, o, i, i, -i, i]],
    ['#bfb9ad', [-o, -o, -o, o, -i, i, -i, -i]],
    ['#e9e5dc', [o, -o, o, o, i, i, i, -i]],
  ];
  for (const hole of boardHoles(size))
    for (const [c, q] of walls) {
      g.fillStyle = c;
      g.beginPath();
      for (let k = 0; k < 8; k += 2) g.lineTo(X(hole.x) + q[k], Y(hole.y) + q[k + 1]);
      g.fill();
    }
  g.lineWidth = 0.09 * px;
  if (rails.length)
    for (const [y, c] of [[-0.75, '#d22'], [1.75, '#1f5fd1'], [15.25, '#d22'], [17.75, '#1f5fd1']] as const) {
      g.strokeStyle = c;
      g.beginPath();
      g.moveTo(X(rails[0] - 0.5), Y(y));
      g.lineTo(X(rails.at(-1)! - 0.5), Y(y));
      g.stroke();
    }
  g.fillStyle = '#8a8a8a';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `${0.55 * px}px sans-serif`;
  for (const { r, y } of ROW_LABELS) (g.fillText(r, X(-0.8), Y(y)), g.fillText(r, X(COLS - 0.2), Y(y)));
  // Column numbers on both sides of the center channel, in the free strip between the holes and the channel, each
  // right under (over) its column.
  g.font = `${0.45 * px}px sans-serif`;
  for (let x = 0; x < COLS; x++) if (x % 5 === 0 || x === COLS - 1) (g.fillText(String(x + 1), X(x), Y(7.66)), g.fillText(String(x + 1), X(x), Y(9.36)));
  g.font = `bold ${0.7 * px}px sans-serif`;
  if (rails.length)
    for (const [y, s, c] of [[0, '+', '#d22'], [1, '−', '#1f5fd1'], [16, '+', '#d22'], [17, '−', '#1f5fd1']] as const)
      (g.fillStyle = c), g.fillText(s, X(-0.6), Y(y)), g.fillText(s, X(COLS - 0.4), Y(y));
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** A function that maps a distance along a current path to a 3D point, the path's length and dot spacing, and the
 *  dot size: on wires the dots are a little thicker than the insulation, on legs and cables thicker than the metal;
 *  along board strips (inside the board) they are flat glows on the surface. */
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
  holes: THREE.InstancedMesh;
  parts = new THREE.Group();
  wires = new THREE.Group();
  dots: THREE.InstancedMesh;
  /** A dark rim around each dot (its back faces, a little larger): the dots stay readable on yellow and white wires. */
  rims: THREE.InstancedMesh;
  glows: THREE.InstancedMesh;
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
  private hemi = new THREE.HemisphereLight('#ffffff', '#9a9488', 1.2);
  private c: Circuit = { parts: [], wires: [] };
  private sun = new THREE.DirectionalLight('#ffffff', 3.2);
  private boards = new THREE.Group();
  private layout: BoardPos[] = [];
  private shown = false;
  private plastic = new THREE.MeshStandardMaterial({ color: PLASTIC, roughness: 0.55 });
  /** The printed tops, one material for each board size. */
  private prints = new Map<number, THREE.MeshStandardMaterial>();
  /** A board being dragged (see `beginBoardDrag`). */
  private dragged: {
    k: number;
    from: BoardPos;
    group: THREE.Group;
    plastic: THREE.MeshStandardMaterial;
    print: THREE.MeshStandardMaterial;
    /** Built objects that move with the board as they are (by id). */
    ids: string[];
    /** Wires with one end on the board: hidden while stand-ins with the moved end are shown. */
    half: Circuit['wires'];
    on: (e: End) => boolean;
    stretch: THREE.Group;
    holes: number[];
    at: BoardPos;
    blocked: boolean;
  } | null = null;
  /** The hovered part: see-through, its hidden legs marked (see `peek`). */
  private peeked: { id: string; obj: THREE.Object3D; marks: THREE.Group } | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    // Frames are drawn into the composer's (multisampled) targets and copied to the canvas: the canvas itself needs no
    // anti-aliasing of its own.
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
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
    const desk = new THREE.Mesh(new THREE.PlaneGeometry(DESK, DESK), this.desk);
    desk.rotation.x = -Math.PI / 2;
    desk.position.y = -THICK;
    desk.receiveShadow = true;
    this.holes = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.3, 0.3).rotateX(-Math.PI / 2).translate(0, 0.005, 0), new THREE.MeshBasicMaterial({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), 0);
    this.scene.add(desk, this.boards);
    this.setBoards();

    const ball = new THREE.SphereGeometry(1, 12, 8);
    this.dots = new THREE.InstancedMesh(ball, new THREE.MeshBasicMaterial({ color: '#ffe14d', toneMapped: false }), MAX_DOTS);
    this.rims = new THREE.InstancedMesh(ball, new THREE.MeshBasicMaterial({ color: '#2b2100', side: THREE.BackSide, toneMapped: false }), MAX_DOTS);
    const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.glows = new THREE.InstancedMesh(flat, new THREE.MeshBasicMaterial({ color: '#ffb300', map: spot(), transparent: true, depthWrite: false, toneMapped: false }), MAX_DOTS);
    for (const m of [this.dots, this.rims, this.glows]) (m.count = 0), (m.frustumCulled = false);
    this.ghost = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: '#888', dashSize: 0.3, gapSize: 0.2 }));
    this.ghost.visible = false;
    this.scene.add(this.dots, this.rims, this.glows, this.ghost);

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

    this.controls = new OrbitControls(this.camera, canvas);
    // Left button edits the circuit; right button orbits, middle pans, wheel zooms.
    this.controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.maxPolarAngle = Math.PI / 2 - 0.05; // stay above the desk
    this.controls.minDistance = 4;
    this.controls.maxDistance = 120;
    this.resetView();
    // Frames are drawn only when needed: a camera move, a change of the scene, or current dots moving.
    this.renderer.shadowMap.autoUpdate = false; // see invalidate()
    this.controls.addEventListener('change', () => ((this.turned = performance.now()), this.invalidate(false)));
    this.invalidate();
  }

  /** Asks for a new frame; `shadows`: something that casts shadows may have changed (not for camera moves and
   *  current dots: the shadow map is then reused). */
  invalidate(shadows = true) {
    this.dirty = true;
    if (shadows) this.renderer.shadowMap.needsUpdate = true;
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

  private draw() {
    const t0 = performance.now();
    this.composer.render();
    this.spent = performance.now() - t0;
    this.frames++;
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

  /** The meshes of some boards (all in two merged meshes: the plastic blocks and the printed tops), added to `to`. */
  /** The printed top of boards of `size` points (made the first time it is needed). */
  private printOf(size: number) {
    let print = this.prints.get(size);
    if (print) return print;
    const BOARD = outline({ size });
    const [bw, bd] = [BOARD.x1 - BOARD.x0, BOARD.y1 - BOARD.y0];
    // The print lies just above the blocks' tops and is pushed toward the camera in depth as well, so the two never
    // fight over the same pixels (flicker while orbiting).
    print = new THREE.MeshStandardMaterial({ map: boardTexture(size), roughness: 0.55, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    print.map!.repeat.set((bw - 0.3) / bw, (bd - 0.3) / bd);
    print.map!.offset.set(0.15 / bw, 0.15 / bd);
    this.prints.set(size, print);
    return print;
  }

  private boardMeshes(all: BoardPos[], to: THREE.Group, plastic: THREE.Material) {
    const blocks: THREE.BufferGeometry[] = [];
    const tops = new Map<number, THREE.BufferGeometry[]>();
    for (const o of all) {
      const BOARD = outline(o);
      const [bw, bd] = [BOARD.x1 - BOARD.x0, BOARD.y1 - BOARD.y0];
      const edges = [BOARD.y0, ...groovesOf(o).flatMap(([y, w]) => [y - w / 2, y + w / 2]), BOARD.y1];
      const size = sizeOf(o).size;
      if (!tops.has(size)) tops.set(size, []);
      // Built in the board's own layout, then turned (a quarter turn: (x, y) to (−y, x), as in board.ts) and moved.
      const cx = (BOARD.x0 + BOARD.x1) / 2;
      const place = (g: THREE.BufferGeometry) => g.rotateY((-turnsOf(o) * Math.PI) / 2).translate(o.x, 0, o.y);
      const block = (y0: number, y1: number, h: number, r: number, drop = 0) =>
        blocks.push(place(new RoundedBoxGeometry(bw, h, y1 - y0, 3, r).translate(cx, -h / 2 - drop, (y0 + y1) / 2)));
      block(BOARD.y0, BOARD.y1, THICK, 0.35, 0.45);
      for (let k = 0; k < edges.length; k += 2) block(edges[k], edges[k + 1], 0.8, 0.12);
      tops.get(size)!.push(place(new THREE.PlaneGeometry(bw - 0.3, bd - 0.3).rotateX(-Math.PI / 2).translate(cx, 0.006, (BOARD.y0 + BOARD.y1) / 2)));
    }
    if (!all.length) return;
    to.add(Object.assign(new THREE.Mesh(merge(blocks), plastic), { castShadow: true, receiveShadow: true }));
    for (const [size, list] of tops) to.add(Object.assign(new THREE.Mesh(merge(list), this.printOf(size)), { receiveShadow: true }));
  }

  /** Builds the breadboards (only when they changed): each a base, four raised blocks separated by the grooves and
   *  the printed top on them; the hole openings (pick targets, voltage colors) of all boards in one mesh. */
  setBoards(list?: BoardPos[]) {
    const all = boardsOf({ boards: list }).map((b) => ({ x: b.x, y: b.y, r: turnsOf(b), ...sizeField(b.size) }));
    if (JSON.stringify(all) === JSON.stringify(this.layout)) return false;
    this.layout = all;
    clearGroup(this.boards);
    this.boardMeshes(all, this.boards, this.plastic);
    // No grab handle on the boards (it looked like a stray part): a board is dragged by its edge, where the cursor
    // turns into a hand.
    const holes = useBoards(list);
    this.holes.removeFromParent();
    this.holes.dispose();
    this.holes = new THREE.InstancedMesh(this.holes.geometry, this.holes.material, holes.length);
    const m = new THREE.Matrix4();
    holes.forEach((h, i) => {
      this.holes.setMatrixAt(i, m.makeTranslation(h.x, 0.008, h.y));
      this.holes.setColorAt(i, HOLE);
    });
    this.scene.add(this.holes);
    // The sun's shadow covers all boards and the instruments behind them.
    // (Board outlines of every size; for 400-point boards side by side: their offsets' middle + 14, 4.)
    const rs = all.map(boardRect);
    const [x0, x1, y0, y1] = [Math.min(...rs.map((r) => r.x0)), Math.max(...rs.map((r) => r.x1)), Math.min(...rs.map((r) => r.y0)), Math.max(...rs.map((r) => r.y1))];
    const [mx, my] = [(x0 + x1) / 2 - 0.5, (y0 + y1) / 2 - 4.5];
    const r = Math.max(30, (x1 - x0 - 32.2) / 2 + 24, (y1 - y0 - 21) / 2 + 24);
    // High and a little behind on the left: shadows fall slightly toward the viewer, so they are seen (falling away
    // from the viewer they hid behind what casts them).
    this.sunAt = { mx, my, r };
    this.placeSun();
    return true;
  }

  /** Where the boards' middle is and how far the sun's shadow must reach (set with the boards). */
  private sunAt = { mx: 14, my: 4, r: 30 };
  /** The light the user set: direction round the desk and height (degrees), brightness. */
  private light = { angle: 207, height: 67, power: 1 };
  /** Moves the sun (Options → Light, or the ☀ button of the 3D view). */
  setLight(angle: number, height: number, power: number) {
    if (angle === this.light.angle && height === this.light.height && power === this.light.power) return;
    this.light = { angle, height, power };
    this.placeSun();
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

  /** Boards lying on the desk that the view starts on too (`flat` parts). */
  private flat: Rect[] = [];
  /** Looks at all boards from the front, a little from above. */
  resetView() {
    // The boards' outlines (turned boards too), as if each were an unturned board's offset.
    const rs = [...this.layout.map(boardRect), ...this.flat];
    const [x0, x1, y0, y1] = [Math.min(...rs.map((r) => r.x0)) + 1.6, Math.max(...rs.map((r) => r.x1)) - 30.6, Math.min(...rs.map((r) => r.y0)) + 2, Math.max(...rs.map((r) => r.y1)) - 19];
    const k = Math.max(1, ((x1 - x0 + 31) / 31) * 0.8, ((y1 - y0 + 21) / 21) * 0.8);
    const [tx, ty] = [(x0 + x1) / 2 + 14.5, (y0 + y1) / 2 + 4];
    this.controls.target.set(tx, 0, ty);
    this.camera.position.set(tx, 34 * k, ty + 33 * k);
    this.controls.update();
  }

  /** Pins only (overlay): the bodies of the parts on the boards are hidden, their legs and a labeled ring at each
   *  pin are shown. Instruments stay as they are. */
  private pinsOnly = false;
  private pinGroup: THREE.Group | null = null;
  private pinKey = '';
  setPinsOnly(on: boolean) {
    if (on === this.pinsOnly) return;
    this.pinsOnly = on;
    this.applyPinsOnly(this.c);
  }
  private applyPinsOnly(c: Circuit) {
    const on = this.pinsOnly;
    for (const o of this.parts.children) {
      const inst = o.userData.part && c.parts.find((p) => p.id === o.userData.part);
      if (!inst || !pinsOnlyHides(PART[inst.type])) continue;
      o.traverse((m) => m instanceof THREE.Mesh && !m.userData.lead && (m.visible = !on));
    }
    const key = on ? JSON.stringify(c.parts.map((p) => [p.id, p.type, p.x, p.y, p.rot])) : '';
    if (key !== this.pinKey) {
      this.pinKey = key;
      if (this.pinGroup) {
        this.pinGroup.removeFromParent();
        this.pinGroup.traverse((o) => (o instanceof THREE.Mesh || o instanceof THREE.Sprite) && (o instanceof THREE.Mesh && o.geometry.dispose(), o.material.map?.dispose(), o.material.dispose()));
        this.pinGroup = null;
      }
      if (on) this.scene.add((this.pinGroup = allPinMarks(c, c.parts.filter((p) => pinsOnlyHides(PART[p.type])))));
    }
    this.invalidate();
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

  /** The point of the desk plane under the mouse when the view was grabbed (dragging the empty desk or the holes). */
  private grabbed: THREE.Vector3 | null = null;
  private planeUnder(e: { clientX: number; clientY: number }) {
    const rect = this.canvas.getBoundingClientRect();
    this.raycaster.setFromCamera(new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1), this.camera);
    return this.raycaster.ray.intersectPlane(this.plane, new THREE.Vector3());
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
  focus(id: string) {
    const obj = this.built.get(id)?.obj;
    if (!obj) return;
    const center = new THREE.Box3().setFromObject(obj).getCenter(new THREE.Vector3());
    const shift = center.clone().sub(this.controls.target);
    this.controls.target.add(shift);
    this.camera.position.add(shift);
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
    this.composer.render();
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
    for (const { obj } of this.built.values()) disposeObject(obj);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  /** The last wire routes: rebuilt only when a wire, a terminal or a part body in the way changed. */
  private routes: { key: string; map: Map<string, { key: string; curve: THREE.Curve<THREE.Vector3> }> } | null = null;

  /** The path of every wire: over the parts in its way and never through another wire. */
  private routeWires(c: Circuit, all: Body[]) {
    const terms = c.wires.map((w) => [w.a, w.b].map((e) => (e.on ? terminal(c, e.on)?.at : null)));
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
    let changed = this.setBoards(c.boards);
    this.flat = c.parts.filter((p) => PART[p.type]?.flat).map(area);
    if (!this.shown && (changed || this.flat.length)) this.resetView(); // the view starts on all boards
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
      const bad = scorched.has(inst.id);
      // Instruments (screens, displays) are redrawn at most about 8 times a second: they are big.
      const lift = stackLift(c, inst);
      const base = JSON.stringify([inst.x, inst.y, inst.rot, inst.p, bad, this.printed, this.look.glow, lift.dy, lift.dz]);
      const old = this.built.get(inst.id);
      const wait = PART[inst.type].place === 'top' && old?.base === base && now - (old.at ?? 0) < 120;
      waited ||= wait;
      lightLook.glow = this.look.glow;
      let solids = wait ? [] : PART[inst.type].art['3d'](inst.p, { ...viewOf(r, inst), printed: this.printed });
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
        key: wait ? old!.key : JSON.stringify([inst.x, inst.y, inst.rot, solids, bad, lift.dy, lift.dz]),
        base,
        pose: JSON.stringify([inst.type, inst.x, inst.y, inst.rot, bad, lift.dy, lift.dz]),
        solids,
        group: this.parts,
        make: () => {
          const g = new THREE.Group();
          const pieces = planPieces(solids).map(makePiece);
          for (const p of pieces) g.add(p.obj);
          g.userData.pieces = pieces;
          g.userData.pose = JSON.stringify([inst.type, inst.x, inst.y, inst.rot, bad, lift.dy, lift.dz]);
          g.position.set(inst.x, lift.dz, inst.y + lift.dy);
          g.rotation.y = (-inst.rot * Math.PI) / 2;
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
    // While a board is dragged, what was rebuilt on it is shown where the board is now.
    if (this.dragged) this.dragBoardTo(this.dragged.at, this.dragged.blocked);
    // A rebuilt hovered part (its look changed) is made see-through again.
    if (this.peeked) this.peek(this.peeked.id);
    if (this.pinsOnly) this.applyPinsOnly(c);
    // New meshes get their world matrices at the next render; picking may happen before that.
    if (changed) this.parts.updateMatrixWorld(true), this.wires.updateMatrixWorld(true);
    const sel = selected && this.built.get(selected);
    if (this.selectionOutline(sel ? sel.obj : null, blocked)) changed = true;
    const keys = flowKeys(r.segments);
    const had = this.tracks.length > 0;
    const cache = new Map<string, Track>();
    const places = new Map(c.parts.map((p) => [p.id, JSON.stringify([p.x, p.y, p.rot, p.p])]));
    this.tracks = showCurrent ? r.segments.flatMap((s, k) => (Math.abs(s.i) > MIN_FLOW ? [this.cachedTrack(s, c, keys[k], cache, places)] : [])) : [];
    this.trackCache = cache;
    // Fewer dots in big circuits (the same spacing rule as in 2D).
    dotGaps(this.tracks).forEach((gap, k) => (this.tracks[k].gap = gap));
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
    // Most light from the sun, which casts shadows; the room's reflections (not shadowed) only fill in.
    this.hemi.intensity = dark ? 0.55 : 0.7;
    this.scene.environmentIntensity = dark ? 0.3 : 0.35;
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

  private paintBackdrop() {
    const b = backdrop(this.backdropId);
    const k = this.dark ? 1 : 0;
    (this.scene.background as THREE.Color).set(b.sky[k]);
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

  /** Hole colors: voltage colors (optional), an overlay's color of a strip (`tint`, logic levels: before the voltage
   *  colors) and the highlighted strip. */
  colorHoles(lit: string | null, tint?: (strip: string) => string | undefined) {
    if (this.holes.count !== HOLES.length) return; // the boards are rebuilt at the next update
    const color = new THREE.Color();
    const colors = this.holes.instanceColor!.array;
    const before = colors.slice();
    HOLES.forEach((h, i) => {
      const over = tint?.(h.strip);
      this.holes.setColorAt(i, h.strip === lit ? LIT : over ? color.set(over) : HOLE);
    });
    // Redrawn only when a color changed (this runs at every simulation update).
    if (colors.some((x, i) => x !== before[i])) (this.holes.instanceColor!.needsUpdate = true), this.invalidate(false);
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

  /** A segment's dot path, from the cache when its shape did not change (only its current is new). */
  private cachedTrack(s: Segment, c: Circuit, key: string, cache: Map<string, Track>, places: Map<string, string>): Track {
    const shape = s.wire
      ? `${key}|${this.built.get(s.wire)?.key}`
      : `${key}|${s.d}|${s.transform}|${(s.part && places.get(s.part)) ?? ''}`;
    const t = { ...(this.trackCache.get(shape) ?? this.track(s, c, key)), i: s.i };
    cache.set(shape, t);
    return t;
  }

  private track(s: Segment, c: Circuit, key: string): Track {
    const wire = s.wire && c.wires.find((w) => w.id === s.wire);
    const inst = s.part ? c.parts.find((p) => p.id === s.part) : undefined;
    const make = (curve: THREE.Curve<THREE.Vector3>, size: number) => {
      const length = curve.getLength();
      return { at: sampled(curve, length), length, gap: dotGap(length), i: s.i, key, size };
    };
    // A wire: along the middle of its insulation (the same curve as the wire).
    if (wire) return make(this.built.get(wire.id)?.obj.userData.curve ?? curveOf(wire.a, wire.b, c), 0.22);
    if (inst) return make(this.placed(this.partPath(s, inst), inst.x, inst.y, inst.rot), 0.13);
    // Along a board strip: the metal clip is inside the board, so the current shows as a glow on the surface.
    const [x0, y0, x1, y1] = s.d.match(/-?[\d.]+/g)!.map(Number);
    return { ...make(new THREE.LineCurve3(V(x0, y0, 0.03), V(x1, y1, 0.03)), 0.42), strip: true };
  }

  /** A part's current path in its own 3D coordinates: its `flow3d`, or up one leg and down the other. */
  private partPath(s: Segment, inst: PartInst): Vec[] {
    const def = PART[inst.type];
    const own = s.el !== undefined ? def.flow3d?.[s.el] : undefined;
    if (own) return own;
    // Without a flow path of its own the segment is a line between two pins (absolute): find them on the part.
    const [x0, y0, x1, y1] = s.d.match(/-?[\d.]+/g)!.map(Number);
    const local = (x: number, y: number) => {
      const pin = def.pins.find((p) => {
        const q = rotateQ(p.x, p.y, inst.rot);
        return inst.x + q.x === x && inst.y + q.y === y;
      });
      return pin ? { x: pin.x, y: pin.y } : { x: 0, y: 0 };
    };
    return legPath(def.art['3d'](inst.p, { i: [], v: {}, failed: false }), local(x0, y0), local(x1, y1));
  }

  /** A part-local 3D polyline placed on the board. */
  private placed(pts: Vec[], x: number, y: number, rot: number) {
    const cos = Math.cos((rot * Math.PI) / 2);
    const sin = Math.sin((rot * Math.PI) / 2);
    const path = new THREE.CurvePath<THREE.Vector3>();
    const v = pts.map(([px, py, pz]) => V(x + px * cos - py * sin, y + px * sin + py * cos, pz));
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
        if (!tr.strip) this.rims.setMatrixAt(n[k], m.scale(RIM));
        n[k]++;
      }
    }
    this.dots.count = this.rims.count = n[0];
    this.glows.count = n[1];
    this.dots.instanceMatrix.needsUpdate = this.rims.instanceMatrix.needsUpdate = this.glows.instanceMatrix.needsUpdate = true;
  }

  /** What is under the mouse: a part, a wire or a hole, plus the board point (in grid units). */
  pick(e: { clientX: number; clientY: number }) {
    const rect = this.canvas.getBoundingClientRect();
    this.raycaster.setFromCamera(
      new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1),
      this.camera,
    );
    const hits = this.raycaster.intersectObjects([this.parts, this.wires, this.holes], true);
    // A terminal wins over wires in front of it (its own plugs, cables hanging over it), so wires can start there.
    const t = hits.findIndex((h) => h.object.userData.terminal);
    const inWires = (o: THREE.Object3D | null): boolean => !!o && (o === this.wires || inWires(o.parent));
    const hit = t > 0 && hits.slice(0, t).every((h) => inWires(h.object)) ? hits[t] : hits[0];
    const p = this.raycaster.ray.intersectPlane(this.plane, new THREE.Vector3());
    let o: THREE.Object3D | null = hit?.object ?? null;
    while (o && !o.userData.part && !o.userData.wire && !o.userData.terminal) o = o.parent;
    // The hit point in the part's own coordinates (x, y, height): instrument front panels find their controls by it.
    const q = o?.userData.part && hit ? o.worldToLocal(hit.point.clone()) : undefined;
    const hole = hit?.object === this.holes ? (HOLES[hit.instanceId!] as Hole) : !o && p ? this.near(p.x, p.z) : undefined;
    return {
      /** A board's edge (frame or sides) is under the mouse: the board can be dragged there. */
      board: !o && !hole ? this.boardEdge() : undefined,
      local: q ? ([q.x, q.z, q.y] as Vec) : undefined,
      terminal: o?.userData.terminal as string | undefined,
      part: o?.userData.part as string | undefined,
      wire: o?.userData.wire as string | undefined,
      /** Where the mouse is on the wire itself (grid units, `h` above the board): its ends are grabbed by it. */
      onWire: o?.userData.wire && hit ? { x: hit.point.x, y: hit.point.z, h: hit.point.y } : undefined,
      hole,
      point: p ? { x: p.x, y: p.z } : null,
    };
  }

  /** The board whose edge the raycaster's ray hits first (see `pick`). */
  private boardEdge(): number | undefined {
    const hit = this.raycaster.intersectObjects([this.boards], true)[0];
    if (!hit) return undefined;
    const p = hit.point;
    const inside = (b: BoardPos) => {
      const l = toLayout(b, p.x, p.z);
      const BOARD = outline(b);
      return l.x > BOARD.x0 - 0.1 && l.x < BOARD.x1 + 0.1 && l.y > BOARD.y0 - 0.1 && l.y < BOARD.y1 + 0.1;
    };
    const k = this.layout.findIndex(inside);
    if (k < 0) return undefined;
    const { x, y } = toLayout(this.layout[k], p.x, p.z);
    // The sides, or the frame around the holes (outside the outermost columns and rails).
    const top = sizeOf(this.layout[k]).rails ? 0 : 3;
    return p.y < -0.05 || x < -0.6 || x > colsOf(this.layout[k]) - 0.4 || y < top - 0.7 || y > 17.7 - top ? k : undefined;
  }

  /** Starts dragging board `k`: it gets a group of its own that `dragBoardTo` moves with the parts and wires on it,
   *  without rebuilding them. `endBoardDrag` puts everything back together. */
  beginBoardDrag(k: number) {
    if (this.dragged || !this.layout[k]) return;
    const c = this.c;
    const from = this.layout[k];
    clearGroup(this.boards);
    this.boardMeshes(this.layout.filter((_, j) => j !== k), this.boards, this.plastic);
    const plastic = this.plastic.clone();
    const group = new THREE.Group();
    this.boardMeshes([from], group, plastic);
    // Its own print too, tinted red with the plastic where the board does not fit.
    const own = this.printOf(sizeOf(from).size);
    const print = own.clone();
    for (const o of group.children) if ((o as THREE.Mesh).material === own) (o as THREE.Mesh).material = print;
    const { whole, half, on } = wiresOn(c, k);
    const ids = partsOn(c, k).flatMap((p) => [p.id, `${p.id}~burnt`, `${p.id}~terminals`]).concat(whole.map((w) => w.id));
    const stretch = new THREE.Group();
    const holes = HOLES.flatMap((h, i) => (h.board === k ? [i] : []));
    this.scene.add(group, stretch);
    this.dots.visible = this.rims.visible = this.glows.visible = false;
    this.dragged = { k, from, group, plastic, print, ids, half, on, stretch, holes, at: from, blocked: false };
    this.dragBoardTo(from, false);
  }

  /** Shows the dragged board at `at` (red when it does not fit there). */
  dragBoardTo(at: BoardPos, blocked: boolean) {
    const d = this.dragged;
    if (!d) return;
    const [dx, dy] = [at.x - d.from.x, at.y - d.from.y];
    d.plastic.color.set(blocked ? '#f2a5a0' : PLASTIC);
    d.plastic.emissive.set(blocked ? '#7a0d0a' : '#000000');
    d.print.color.set(blocked ? '#ffb4ae' : '#ffffff');
    const moved = at.x !== d.at.x || at.y !== d.at.y;
    d.at = at;
    d.blocked = blocked;
    d.group.position.set(dx, 0, dy);
    for (const id of d.ids) {
      const obj = this.built.get(id)?.obj;
      if (!obj) continue;
      const home = (obj.userData.home ??= obj.position.clone()) as THREE.Vector3;
      obj.position.set(home.x + dx, home.y, home.z + dy);
    }
    for (const w of d.half) {
      const obj = this.built.get(w.id)?.obj;
      if (obj) obj.visible = false;
    }
    const m = new THREE.Matrix4();
    for (const i of d.holes) this.holes.setMatrixAt(i, m.makeTranslation(HOLES[i].x + dx, 0.008, HOLES[i].y + dy));
    this.holes.instanceMatrix.needsUpdate = true;
    this.holes.computeBoundingSphere();
    if (moved || !d.stretch.children.length) {
      for (const o of [...d.stretch.children]) disposeObject(o);
      d.stretch.clear();
      const shift = (e: End): End => (d.on(e) ? { ...e, x: e.x + dx, y: e.y + dy } : e);
      for (const w of d.half) {
        const [a, b] = [shift(w.a), shift(w.b)];
        d.stretch.add(jumper(curveOf(a, b, this.c), a, b, w.color));
      }
    }
    this.scene.updateMatrixWorld();
    this.invalidate();
  }

  /** Ends a board drag: everything goes back to where the circuit has it, the boards at `list` (the circuit's boards
   *  after the drop: the old ones when it was cancelled). */
  endBoardDrag(list?: BoardPos[]) {
    const d = this.dragged;
    if (!d) return;
    this.dragged = null;
    for (const id of d.ids) {
      const obj = this.built.get(id)?.obj;
      if (obj?.userData.home) obj.position.copy(obj.userData.home), delete obj.userData.home;
    }
    for (const w of d.half) {
      const obj = this.built.get(w.id)?.obj;
      if (obj) obj.visible = true;
    }
    for (const o of [...d.stretch.children]) disposeObject(o);
    d.stretch.removeFromParent();
    for (const o of [...d.group.children]) (o as THREE.Mesh).geometry.dispose();
    d.group.removeFromParent();
    d.plastic.dispose();
    d.print.dispose(); // its texture is the boards' own
    this.dots.visible = this.rims.visible = this.glows.visible = true;
    this.layout = []; // built again
    this.setBoards(list ?? this.c.boards);
    this.scene.updateMatrixWorld();
    this.invalidate();
  }

  /** Where the dragged board is shown now (used by tests). */
  draggedBoard() {
    return this.dragged && { k: this.dragged.k, ...this.dragged.at };
  }

  /** The hole whose opening (with its funnel) contains the board point. */
  private near(x: number, y: number) {
    const [hx, hy] = [Math.round(x), Math.round(y)];
    return Math.max(Math.abs(x - hx), Math.abs(y - hy)) < 0.25 ? holeAt(hx, hy) : undefined;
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
      this.ghost.geometry.setFromPoints([t ? V(...t.at) : V(a.x, a.y, 0.3), V(b.x, b.y, 0.3)]);
      this.ghost.computeLineDistances();
    }
  }
}
