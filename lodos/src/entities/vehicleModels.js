// Procedural vehicle models — every car, van and truck in the game is generated here from the frozen VEHICLE_DEFS.
// INTERFACE (frozen — entities/vehicles.js relies on it):
//
//   buildVehicleModel(def, { color?: hex, plate?: string }) → VehicleModel
//   VehicleModel = {
//     group: THREE.Group        origin = centre of the wheelbase ON THE GROUND (y = 0 is the road), +Z forward, +X left
//     wheels: [FL, FR, RL, RR]  each { pivot: Object3D, spin: Object3D }
//                               pivot is a child of group at the wheel hub rest position
//                               (x = ±def.track/2 (+X = left), y = def.wheelRadius, z = ±def.wheelBase/2).
//                               The physics writes pivot.position.y (suspension travel) and pivot.rotation.y (steer);
//                               spin is a child of pivot, the physics writes spin.rotation.x (roll).
//     anchors: {                local-space THREE.Vector3 positions
//       headlights: [L, R], taillights: [L, R], exhaust: [..], engine: Vector3 (smoke origin), siren: Vector3|null,
//       seats: [Vector3] seat cushion points (hip contact; 0 = driver on +X, 1 = front passenger, 2.. rear) — added,
//       headroom: [number] free height from each cushion point to the roof lining above the occupant's head }
//     setLights({ head: 0..1, brake: 0..1, reverse: 0..1, indicatorL: 0..1, indicatorR: 0..1, siren: bool, time: seconds })
//     setColor(hex)             repaint
//     setDamage(0..1)           visual wear / crumple
//     setLOD(level)             0 = full detail, 1 = far (cheap), 2 = very far: one box-ish paint mesh (body + cabin,
//                               ~20 triangles), no contact blob (added for core/lod.js). Called by vehicles.js from camera distance.
//     dispose()
//   }
//   PAINT_COLORS: hex[]         tasteful palette used for random traffic colours
//
// API beyond the contract:
//   PAINT_BY_BODY               { bodyStyle: hex[] } preferred colours per body style (nicer traffic)
//   PAINT_NAMES                 { hex: Turkish colour name } for UI (garage / wanted descriptions)
//   prewarmVehicleModels(defs?) build + cache the shared geometry of the given defs (default: all) → build time in ms
//   vehicleModelStats(def)      { lod0: triangles, lod1: triangles } of the cached geometry
//   randomPlate(seed?)          fictional plate string (re-exported from vehicleModelAtlas.js)
//   setLod2Batching(bool)       LOD2 boxes + contact blobs of all vehicles as instanced draws (default on; "batches")
//   Active rear spoiler (style spoiler.kind 'active', the 'reargt' body): setLights() estimates the speed from the group
//   position between calls (s.time) and raises the spoiler through the LIGHT.lift uniform (no extra draw call).
//   VehicleModel.type           def.id;  VehicleModel.lod  current level
//   Extra types (vehicleModelExtra.js, same record as the lofted ones): packed GLB models (def.glb; built after
//   vehicles.init loaded them — resetVehicleType(id) drops a fallback built earlier), procedural two-wheelers
//   ('scooter', 'bike') and boats ('jetski', 'speedboat', 'skiff'). type.wheelMode 'bike' draws the front / rear wheel in
//   line at x = 0 on pivots 0 / 2 (1 / 3 stay empty), 'none' (boats) no wheels; boats have no contact blob.
//   Textured cars (tools/pack-cars.mjs, type.tex = the car's atlas): everything but the glass is in the detail mesh, which
//   samples the car atlas (paint mask in its alpha); the wheels share that per-vehicle detail material; paint mesh empty.
//   VehicleModel.setRider(bool)        stand-in helmeted rider (types with riderGeo: bikes, jet ski) for traffic riders
//   VehicleModel.refreshMaterials()    re-acquire the paint (vehicleModelMaterials setPaintShading changed: potato = Phong)
//   resetVehicleType(id)               forget the cached type of a def
//   Custom body styles (not lofted, own generator, same interface): 'tank' → ai/armorModel.js buildTankModel, whose model
//   also exposes turret / gun (Object3D) and muzzle (Vector3, gun space) for the police armour rig.
//
// Structure: geometry is generated once per vehicle type and shared (vehicleModelBody.js lofts the shell from the
// style data in vehicleModelStyles.js, vehicleModelDetail.js drapes lamps / trim / liveries, vehicleModelWheel.js makes
// the wheels). LOD0 = paint + glass + detail + 4 wheels + contact blob (+ headlight pool at night) ≤ 9 draw calls;
// LOD1 = one merged mesh + blob. Rendering pass: four-wheeled types draw their wheels INSIDE the detail mesh (type.detWGeo
// = detail + 4 wheel copies tagged aux.z = WHEEL_ID + i, moved in the vertex shader by the pivot · spin matrices, updated
// in the detail mesh's onBeforeRender) → LOD0 = paint + detail + glass + blob (textured cars: no paint mesh) = 3–4 draws
// instead of 8–9; the wheels[] pivots / spins stay the physics interface. Per vehicle only the detail material (lamp uniforms, plate slot) is unique; paint is
// ref-counted per colour. dispose() never touches the shared caches.
import * as THREE from 'three';
import { VEHICLE_DEFS } from './vehicleDefs.js';
import { GeoBuilder } from './vehicleModelGeo.js';
import { createShape, buildShell } from './vehicleModelBody.js';
import { getStyle } from './vehicleModelStyles.js';
import { buildDetails } from './vehicleModelDetail.js';
import { buildWheel, buildWheelSimple } from './vehicleModelWheel.js';
import { buildTankModel } from '../ai/armorModel.js';
import { extraType } from './vehicleModelExtra.js';
import { mergeGeometries } from '../core/lod.js';
import { allocPlate, freePlate, plateOffset, randomPlate } from './vehicleModelAtlas.js';
import {
  LIGHT, WEAR_STEPS, WHEEL_ID, createDetailMaterial, wheelMaterial, burntWheelMaterial, acquirePaint, releasePaint, glassMaterial, blobMaterial, beamMaterial, unitPlane,
} from './vehicleModelMaterials.js';

export { randomPlate };

const C = {
  white: 0xf1f1ee, pearl: 0xe6e2d8, silver: 0xc3c7cb, steel: 0x8b9198, graphite: 0x3a3e44, black: 0x0c0d0f,
  navy: 0x14284a, azure: 0x2a5f93, teal: 0x0f6f78, burgundy: 0x6e1420, red: 0xa8201c, sand: 0xc2a878,
  forest: 0x254a38, orange: 0xe2601c, yellow: 0xe9b40c, olive: 0x5a5d3c,
  lime: 0x6cbf2a, chalk: 0xc4c1b6, shark: 0x1f6fd0,
};
export const PAINT_COLORS = [C.white, C.pearl, C.silver, C.steel, C.graphite, C.black, C.navy, C.azure, C.teal, C.burgundy, C.sand, C.forest];
export const PAINT_BY_BODY = {
  hatch: [C.white, C.silver, C.azure, C.teal, C.red, C.sand, C.graphite, C.yellow],
  sedan: [C.silver, C.pearl, C.graphite, C.black, C.navy, C.steel, C.burgundy, C.white],
  coupe: [C.red, C.orange, C.teal, C.white, C.black, C.azure, C.yellow],
  muscle: [C.orange, C.black, C.burgundy, C.navy, C.forest, C.yellow, C.steel],
  super: [C.orange, C.yellow, C.teal, C.red, C.white, C.black],
  suv: [C.black, C.pearl, C.graphite, C.forest, C.sand, C.navy, C.steel],
  pickup: [C.white, C.sand, C.forest, C.red, C.steel, C.olive, C.navy],
  van: [C.white, C.pearl, C.silver, C.azure, C.sand],
  truck: [C.white, C.azure, C.red, C.teal, C.graphite],
  rearcoupe: [C.lime, C.orange, C.white, C.red, C.chalk, C.shark, C.black],
  reargt: [C.silver, C.graphite, C.chalk, C.black, C.navy, C.white, C.burgundy],
  bike: [C.red, C.black, C.white, C.orange, C.shark, C.lime, C.graphite],
  scooter: [C.azure, C.white, C.yellow, C.teal, C.red, C.pearl, C.olive, C.chalk],
  jetski: [C.orange, C.shark, C.lime, C.yellow, C.white, C.red],
  speedboat: [C.navy, C.azure, C.burgundy, C.teal, C.black],
  skiff: [C.azure, C.white, C.red, C.forest, C.teal],
};
export const PAINT_NAMES = {
  [C.white]: 'Beyaz', [C.pearl]: 'Sedef', [C.silver]: 'Gümüş', [C.steel]: 'Çelik Grisi', [C.graphite]: 'Grafit', [C.black]: 'Siyah',
  [C.navy]: 'Lacivert', [C.azure]: 'Boğaz Mavisi', [C.teal]: 'Marmara Turkuazı', [C.burgundy]: 'Bordo', [C.red]: 'Kırmızı', [C.sand]: 'Kum Beji',
  [C.forest]: 'Orman Yeşili', [C.orange]: 'Günbatımı Turuncusu', [C.yellow]: 'Sarı', [C.olive]: 'Zeytin',
  [C.lime]: 'Zehir Yeşili', [C.chalk]: 'Tebeşir Grisi', [C.shark]: 'Köpekbalığı Mavisi',
};

// ------------------------------------------------------------------------------------------------ shared type cache
const types = new Map();
const DET_LAYOUT = { uv: true, aux: { name: 'aux', size: 4 } };

function buildType(def) {
  // downloaded GLB models, two-wheelers and boats (vehicleModelExtra.js); null = lofted procedural car
  const ext = extraType(def);
  if (ext) {
    if (!ext.boxGeo) ext.boxGeo = buildBoxGeo(def, ext.st && ext.st.box ? ext.st : null);
    types.set(def.id, ext);
    return ext;
  }
  const st = getStyle(def);
  const sh = createShape(def, st);
  // LOD0
  const paint = new GeoBuilder(), glass = new GeoBuilder(), det = new GeoBuilder(DET_LAYOUT);
  buildShell(sh, { paint, glass, det }, 0);
  const info = buildDetails(sh, { paint, glass, det }, 0);
  const wheel = new GeoBuilder(DET_LAYOUT);
  buildWheel(wheel, def, st.wheel);
  // LOD1: one merged vertex-coloured mesh
  const far = new GeoBuilder(DET_LAYOUT);
  buildShell(sh, { det: far }, 1);
  buildDetails(sh, { det: far }, 1);
  for (const sx of [1, -1]) for (const sz of [1, -1]) buildWheelSimple(far, def, st.wheel, sx * def.track / 2, def.wheelRadius, sz * def.wheelBase / 2, sx);
  const t = {
    id: def.id, st,
    paintGeo: paint.build(), glassGeo: glass.build(), detGeo: det.build(), wheelGeo: wheel.build(), farGeo: far.build(),
    anchors: { ...info.anchors, ...seatAnchors(def, st, sh) }, castDetail: !!(st.box || st.bed),
    tris0: paint.triangles + glass.triangles + det.triangles + wheel.triangles * 4, tris1: far.triangles,
    boxGeo: buildBoxGeo(def, st),
  };
  types.set(def.id, t);
  return t;
}
const getType = (def) => types.get(def.id) || buildType(def);

/** Detail geometry + the four wheels (hub-local, left ones turned by π like the old wheel meshes), wheel vertices
 *  tagged aux.z = WHEEL_ID + wheel index. null when the layouts differ (then the wheels stay separate meshes). */
function mergedWheelGeo(type) {
  if (type.detWGeo !== undefined) return type.detWGeo;
  type.detWGeo = null;
  const d = type.detGeo, w = type.wheelGeo;
  if (!d || !w || !d.attributes.aux || !w.attributes.aux || !d.attributes.position.count || !w.attributes.position.count) return null;
  const names = Object.keys(d.attributes);
  for (const n of names) { const a = w.attributes[n], b = d.attributes[n]; if (!a || a.itemSize !== b.itemSize || a.normalized !== b.normalized) return null; }
  const flip = new THREE.Matrix4().makeRotationY(Math.PI);
  const parts = [{ geometry: d }];
  const copies = [];
  for (let i = 0; i < 4; i++) {
    const g = w.clone();
    const A = g.attributes.aux;
    for (let k = 0; k < A.count; k++) A.setZ(k, WHEEL_ID + i);
    if (i === 1 || i === 3) g.applyMatrix4(flip);   // FR / RR (x < 0): the old meshes had rotation.y = π
    copies.push(g); parts.push({ geometry: g });
  }
  const m = mergeGeometries(parts, names);
  for (const g of copies) g.dispose();
  if (m) {
    // bounds: wheels sit at the hubs (± track / 2, ± wheelBase / 2), not at the origin
    m.computeBoundingBox(); const bb = m.boundingBox;
    bb.expandByScalar(0.6); m.boundingSphere = bb.getBoundingSphere(new THREE.Sphere());
  }
  type.detWGeo = m;
  return m;
}

/** LOD2: lower body box + cabin box (vans / trucks / pickups: a taller box over the front), no bottoms. */
function buildBoxGeo(def, st) {
  const L = def.length, Wd = def.width, H = def.height, y0 = def.wheelRadius * 0.55, yb = Math.max(y0 + 0.3, H * 0.56);
  const tall = !!(st && (st.box || st.bed));
  const lower = new THREE.BoxGeometry(Wd * 0.98, yb - y0, L * 0.98); lower.translate(0, (y0 + yb) / 2, 0);
  const cl = tall ? (st.bed ? L * 0.36 : L * 0.9) : L * 0.52, cz = tall ? (st.bed ? L * 0.28 : 0.02 * L) : -L * 0.04;
  const upper = new THREE.BoxGeometry(Wd * 0.86, H - yb, cl); upper.translate(0, (yb + H) / 2, cz);
  const g = mergeGeometries([{ geometry: lower }, { geometry: upper }], ['position', 'normal']);
  lower.dispose(); upper.dispose();
  return g;
}

/**
 * Seat cushion points + headroom from the cabin the interior builder draws (vehicleModelDetail.js: seats squashed by
 * k so the headrest stays under the roof, cushion top at floor + 0.27 k). Headroom = lowest roof lining (shell top −
 * 5 cm) over the occupant's head path (from the hips forward 0.1 m back to 0.45 m) above the cushion.
 */
function seatAnchors(def, st, sh) {
  const it = st.interior || {}, fy = typeof it.floor === 'number' ? it.floor : 0.33;
  const sx = typeof it.seatX === 'number' ? it.seatX : def.width * 0.21;
  const rows = Array.isArray(it.seatZ) && it.seatZ.length ? it.seatZ : [0];
  const seats = [], headroom = [];
  const row = (z) => {
    const k = Math.min(1, (sh.topY(z - 0.25, sx) - fy - 0.09) / 1.03);
    const y = fy + 0.27 * k, zs = z + 0.02;
    let roof = Infinity;
    for (let dz = -0.45; dz <= 0.1001; dz += 0.05) roof = Math.min(roof, sh.topY(zs + dz, sx));
    return { y, z: zs, room: roof - 0.05 - y };
  };
  const n = Math.max(1, def.seats || 2);
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / 2), side = i % 2 === 0 ? 1 : -1;
    let s;
    if (r < rows.length) s = row(rows[r]);
    else { s = row(rows[rows.length - 1] - 0.85 * (r - rows.length + 1)); }   // extra rows (armoured van): further back
    seats.push(new THREE.Vector3(side * sx, s.y, s.z));
    headroom.push(Math.max(0.3, s.room));
  }
  return { seats, headroom };
}
/** Body styles with their own generator (not lofted): 'tank' (ai/armorModel.js, police armour at wanted level 5). */
const CUSTOM_BODY = { tank: buildTankModel };

/** Drop the cached type of a def (after its GLB arrived): new instances use the new geometry, old ones keep theirs. */
export function resetVehicleType(id) { types.delete(id); }

/** Build and cache the shared geometry for the given defs (default: every vehicle type). @returns {number} ms spent */
export function prewarmVehicleModels(defs) {
  const t0 = performance.now();
  for (const def of defs || Object.values(VEHICLE_DEFS)) if (!CUSTOM_BODY[def.body]) getType(def);
  return performance.now() - t0;
}
export function vehicleModelStats(def) {
  if (CUSTOM_BODY[def.body]) return { lod0: 0, lod1: 0 };
  const t = getType(def);
  return { lod0: t.tris0, lod1: t.tris1 };
}

// ------------------------------------------------------------------------------------------------ dents
// Smooth pseudo-random crumple field: every vertex is pulled towards the body core by amp · s(p). The same field is
// applied to the paint, glass and detail geometry so they stay glued together.
function dentGeometry(src, level, seed, def) {
  const g = src.clone();
  const P = g.attributes.position, N = g.attributes.normal;
  const amp = level === 1 ? 0.06 : level === 2 ? 0.11 : 0.15;
  const Cc = g.attributes.color, scuff = level === 1 ? 0.55 : level === 2 ? 0.8 : 0.85;
  const k1 = 2.1 + (seed % 7) * 0.13, k2 = 3.3 + (seed % 5) * 0.21, k3 = 1.7 + (seed % 3) * 0.3, ph = seed * 1.37;
  const half = def.length / 2, cy = def.height * 0.45;
  const AX = g.attributes.aux;
  for (let i = 0; i < P.count; i++) {
    if (AX && AX.getZ(i) > WHEEL_ID - 0.5) continue;      // merged wheel vertices (hub-local): no crumple
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    const ends = 0.45 + 0.55 * Math.min(1, Math.abs(z) / half) ** 2;
    const a1 = k1 * z + ph, a2 = k2 * y + 1.3 * x + ph * 2, a3 = k3 * x - 2.2 * z + ph * 3;
    const s = (0.5 + 0.5 * Math.sin(a1) * Math.sin(a2)) * (0.6 + 0.4 * Math.sin(a3)) * ends;
    let dx = -x, dy = cy - y, dz = -z * 0.25;
    const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
    P.setXYZ(i, x + dx * amp * s, Math.max(y + dy * amp * s, Math.min(y, 0.12)), z + dz * amp * s);
    // tilt the normal by the gradient of the field so the dents catch the light
    const gz = 0.5 * k1 * Math.cos(a1) * Math.sin(a2) * ends, gy = 0.5 * k2 * Math.sin(a1) * Math.cos(a2) * ends, gx = 0.5 * 1.3 * Math.sin(a1) * Math.cos(a2) * ends;
    const nx = N.getX(i), ny = N.getY(i), nz = N.getZ(i);
    const f = amp * 3.6 * (nx * dx + ny * dy + nz * dz);
    let mx = nx - f * gx, my = ny - f * gy, mz = nz - f * gz;
    const ml = Math.hypot(mx, my, mz) || 1;
    N.setXYZ(i, mx / ml, my / ml, mz / ml);
    // scuffed / sooty panels where the metal is pushed in the most
    const k = 1 - scuff * s * s;
    Cc.setXYZ(i, Cc.getX(i) * k, Cc.getY(i) * k, Cc.getZ(i) * k);
  }
  g.computeBoundingSphere();
  return g;
}

// ------------------------------------------------------------------------------------------------ batches
// Rendering pass: things every vehicle draws once each are instances of shared InstancedMeshes instead:
//   'vehicle-lod2' / 'vehicle-lod2-tall'  the LOD2 far boxes (car template with a low cabin / vans, trucks, pickups),
//                                         Phong, colour per instance, scaled by width / height / length
//   'vehicle-blobs'                       the soft contact shadows (LOD0 / LOD1), same blob material, renderOrder 1
// → ≤ 3 draw calls for all of them instead of one each (5–10 far boxes + one blob per near car before). Matrices are
// written from the vehicles' world matrices in scene.onBeforeRender (the renderer has updated the world matrices; the
// instance buffers are uploaded after it). A vehicle hidden for this render (owner setVisible(false), core/culling.js
// frustum / occlusion / fog) is skipped. setLod2Batching(false) restores the per-vehicle meshes (A/B).
const BATCH = { scene: null, sets: null, enabled: true, mat: null };
const _bm = new THREE.Matrix4(), _bs = new THREE.Matrix4();
/** A/B switch for the batches (debug / tests): off = every vehicle draws its own box / blob mesh again. */
export function setLod2Batching(on) { BATCH.enabled = !!on; }
function batchSets() {
  if (BATCH.sets) return BATCH.sets;
  BATCH.mat = new THREE.MeshPhongMaterial({ color: 0xffffff, specular: 0x2a2a2a, shininess: 30 });
  const unitBox = (tall) => buildBoxGeo({ length: 1, width: 1, height: 1, wheelRadius: 0.24 }, tall ? { box: true } : null);
  BATCH.sets = [
    { name: 'vehicle-lod2', geo: unitBox(false), mat: BATCH.mat, color: true, order: 0, members: [], mesh: null, cap: 0 },
    { name: 'vehicle-lod2-tall', geo: unitBox(true), mat: BATCH.mat, color: true, order: 0, members: [], mesh: null, cap: 0 },
    { name: 'vehicle-blobs', geo: unitPlane(), mat: blobMaterial(), color: false, order: 1, members: [], mesh: null, cap: 0 },
  ];
  return BATCH.sets;
}
function batchInstall(scene) {
  if (BATCH.scene === scene) return;
  for (const set of batchSets()) { if (set.mesh && set.mesh.parent) set.mesh.parent.remove(set.mesh); set.cap = 0; }
  const prev = scene.onBeforeRender;
  scene.onBeforeRender = function (r, sc, cam, rt) { try { batchUpdate(); } catch (e) { /* never break the frame */ } if (prev) prev.call(this, r, sc, cam, rt); };
  BATCH.scene = scene;
}
function batchMesh(set, n) {
  if (set.mesh && set.cap >= n) return set.mesh;
  const cap = Math.max(16, 1 << Math.ceil(Math.log2(Math.max(1, n))));
  if (set.mesh) { if (set.mesh.parent) set.mesh.parent.remove(set.mesh); set.mesh.dispose(); }
  const im = new THREE.InstancedMesh(set.geo, set.mat, cap);
  im.name = set.name; im.frustumCulled = false; im.castShadow = false; im.receiveShadow = false; im.count = 0; im.renderOrder = set.order;
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  if (set.color) { im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3); im.instanceColor.setUsage(THREE.DynamicDrawUsage); }
  set.mesh = im; set.cap = cap;
  if (BATCH.scene) BATCH.scene.add(im);
  return im;
}
function visibleChain(o) {
  for (let n = o; n; n = n.parent) { if (!n.visible) return false; if (n.isScene) return true; }
  return false;
}
function batchUpdate() {
  if (!BATCH.sets) return;
  for (const set of BATCH.sets) {
    const L = set.members;
    if (!L.length && !set.mesh) continue;
    const im = batchMesh(set, L.length), a = im.instanceMatrix.array, c = set.color ? im.instanceColor.array : null;
    let k = 0;
    for (let i = 0; i < L.length; i++) {
      const m = L[i];
      if (!visibleChain(m.group)) continue;
      if (m.local) _bm.multiplyMatrices(m.group.matrixWorld, m.local.matrix);
      else { _bs.makeScale(m.w, m.h, m.l); _bm.multiplyMatrices(m.group.matrixWorld, _bs); }
      _bm.toArray(a, k * 16);
      if (c) { const col = m.color(); c[k * 3] = col.r; c[k * 3 + 1] = col.g; c[k * 3 + 2] = col.b; }
      k++;
    }
    im.count = k;
    im.visible = k > 0;
    if (k) { im.instanceMatrix.needsUpdate = true; if (c) im.instanceColor.needsUpdate = true; }
  }
}
/** m = { group, on, set (index), w, h, l, color() } (box) or { group, on, set: 2, local: Object3D } (blob) */
function batchAdd(m) {
  if (m.on || !BATCH.enabled) return m.on;
  let root = m.group; while (root.parent) root = root.parent;
  if (!root.isScene) return false;             // not in a scene yet: the vehicle keeps its own mesh
  batchInstall(root);
  m.on = true; batchSets()[m.set].members.push(m);
  return true;
}
function batchRemove(m) {
  if (!m.on) return;
  m.on = false;
  const L = BATCH.sets[m.set].members, i = L.indexOf(m);
  if (i >= 0) { L[i] = L[L.length - 1]; L.pop(); }
}

// ------------------------------------------------------------------------------------------------ instances
let instanceSeed = 0;
const triCountOf = (g) => (g && g.attributes && g.attributes.position ? (g.index ? g.index.count : g.attributes.position.count) / 3 : 0);
const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
const vec = (p) => new THREE.Vector3(p.x, p.y, p.z);
const num = (v) => (typeof v === 'number' && v === v ? v : 0);

export function buildVehicleModel(def, opts = {}) {
  if (CUSTOM_BODY[def.body]) return CUSTOM_BODY[def.body](def, opts);
  const type = getType(def);
  const st = type.st;
  const seed = ++instanceSeed;
  const group = new THREE.Group();
  group.name = 'vehicle:' + def.id;

  let colorHex = typeof opts.color === 'number' ? opts.color : PAINT_COLORS[0];
  let wearStep = 0, dentLevel = 0, glassState = 0, damage = 0, lod = 0, disposed = false;
  let paintMat = acquirePaint(colorHex, 0);
  let detMat = createDetailMaterial(type.tex || null);   // textured cars: their own atlas (alpha = paint mask)
  const u = detMat.userData.u, lights = u.uLights.value;
  u.uPaint.value.copy(paintMat.color);
  const plateSlot = allocPlate(opts.plate || randomPlate());
  plateOffset(plateSlot, u.uPlate.value);

  // wheels merged into the detail draw (four-wheeled types whose wheel / detail layouts match)
  const wheelMode = type.wheelMode || 'car';
  const detSrc = wheelMode === 'car' ? mergedWheelGeo(type) || type.detGeo : type.detGeo;
  const mergedWheels = detSrc !== type.detGeo;
  const paintMesh = new THREE.Mesh(type.paintGeo, paintMat);
  const glassMesh = new THREE.Mesh(type.glassGeo, glassMaterial(0));
  const detMesh = new THREE.Mesh(detSrc, detMat);
  // empty paint / glass geometry (textured cars keep the paint in the detail atlas): never submitted
  const hasPaint = triCountOf(type.paintGeo) > 0, hasGlass = triCountOf(type.glassGeo) > 0;
  paintMesh.visible = hasPaint; glassMesh.visible = hasGlass;
  const farMesh = new THREE.Mesh(type.farGeo, detMat);
  const boxMesh = new THREE.Mesh(type.boxGeo, paintMat);
  boxMesh.visible = false; boxMesh.castShadow = false;
  // batch members (see "batches"): the LOD2 box and the contact blob
  const st0 = type.st || null;
  const lod2 = { group, on: false, set: st0 && (st0.box || st0.bed) ? 1 : 0, w: def.width, h: def.height, l: def.length, color: () => paintMat.color };
  paintMesh.castShadow = true; paintMesh.receiveShadow = true;
  detMesh.castShadow = type.castDetail; detMesh.receiveShadow = type.castDetail;
  farMesh.castShadow = true; farMesh.visible = false;
  glassMesh.renderOrder = 2;
  group.add(paintMesh, detMesh, glassMesh, farMesh, boxMesh);

  // wheel layout: 'car' = four wheels on the track, 'bike' = front / rear wheel in line (x = 0), 'none' = boats
  const wheels = [], wheelMeshes = [];
  [[1, 1], [-1, 1], [1, -1], [-1, -1]].forEach(([sx, sz], wi) => {
    const pivot = new THREE.Object3D(); pivot.position.set(wheelMode === 'car' ? sx * def.track / 2 : 0, def.wheelRadius, sz * def.wheelBase / 2);
    const spin = new THREE.Object3D();
    const geo = wheelMode === 'car' ? (mergedWheels ? null : type.wheelGeo) : wheelMode === 'bike' ? (wi === 0 ? type.wheelGeoF : wi === 2 ? type.wheelGeoR : null) : null;
    if (geo) {
      const m = new THREE.Mesh(geo, type.tex ? detMat : wheelMaterial());
      if (sx < 0 && wheelMode === 'car') m.rotation.y = Math.PI;
      m.castShadow = wheelMode === 'bike';
      spin.add(m); wheelMeshes.push(m);
    }
    pivot.add(spin); group.add(pivot);
    wheels.push({ pivot, spin });
  });
  if (mergedWheels) {
    // pivot / spin matrices are current here (the renderer updated the scene's world matrices before drawing)
    detMesh.onBeforeRender = () => {
      const W = detMat.userData.u.uWheel.value;
      for (let i = 0; i < 4; i++) W[i].multiplyMatrices(wheels[i].pivot.matrix, wheels[i].spin.matrix);
    };
  }
  // stand-in rider (bikes / jet ski in traffic: the placeholder driver has no body) — shares the detail material
  const riderMesh = type.riderGeo ? new THREE.Mesh(type.riderGeo, detMat) : null;
  let riderOn = false;
  if (riderMesh) { riderMesh.visible = false; riderMesh.castShadow = true; group.add(riderMesh); }

  const blob = new THREE.Mesh(unitPlane(), blobMaterial());
  if (def.kind === 'boat') blob.visible = false;
  blob.scale.set(def.width * 1.22, 1, def.length * 1.12); blob.position.y = 0.02; blob.renderOrder = 1;
  const beam = new THREE.Mesh(unitPlane(), beamMaterial());
  const throwLen = 15;
  beam.scale.set(def.width * 3.4, 1, throwLen); beam.position.set(0, 0.035, st.F + throwLen / 2 - 0.2);
  beam.visible = false; beam.renderOrder = 1;
  group.add(blob, beam);
  blob.updateMatrix();
  const blobB = { group, on: false, set: 2, local: blob };
  // the contact blob is drawn by the shared 'vehicle-blobs' batch while the vehicle is in a scene
  const setBlob = (want) => {
    if (want && batchAdd(blobB)) { blob.visible = false; return; }
    if (!want) batchRemove(blobB);
    blob.visible = want && !blobB.on;
  };
  if (def.kind !== 'boat') queueMicrotask(() => { if (!disposed && lod !== 2) setBlob(true); });

  const A = type.anchors;
  const anchors = {
    headlights: A.headlights.map(vec), taillights: A.taillights.map(vec),
    exhaust: A.exhaust.map(vec), engine: vec(A.engine), siren: A.siren ? vec(A.siren) : null,
    seats: A.seats.map(vec), headroom: A.headroom.slice(),
  };

  let headOn = false;
  // active rear spoiler (style spoiler.kind 'active'): lift (m) from the speed seen between setLights calls
  const activeLift = !!(st.spoiler && st.spoiler.kind === 'active');
  let liftT = -1, liftX = 0, liftZ = 0, lift = 0, liftTarget = 0;
  const updateLift = (s, brake) => {
    const t = num(s.time), p = group.position, dt = t - liftT;
    if (liftT >= 0 && dt > 1e-3 && dt < 0.5) {
      const v = Math.hypot(p.x - liftX, p.z - liftZ) / dt;
      // hysteresis: up at 90 km/h, high above 160 km/h (and as an air brake when braking hard from speed)
      if (v > 44 || (brake > 0.5 && v > 30)) liftTarget = 0.11;
      else if (v > 25) liftTarget = liftTarget > 0.1 && v > 38 ? 0.11 : 0.06;
      else if (v < 19) liftTarget = 0;
      lift += (liftTarget - lift) * Math.min(1, dt * 2.5);
    } else if (dt < 0 || dt >= 0.5) lift = liftTarget = 0;
    liftT = t; liftX = p.x; liftZ = p.z;
    lights[LIGHT.lift] = lift;
  };
  const applyGeo = () => {
    for (const [mesh, src] of [[paintMesh, type.paintGeo], [glassMesh, type.glassGeo], [detMesh, detSrc]]) {
      if (mesh.geometry !== src) mesh.geometry.dispose();
      mesh.geometry = dentLevel && src.attributes.position && src.attributes.position.count ? dentGeometry(src, dentLevel, seed, def) : src;
    }
  };
  const applyPaint = () => {
    releasePaint(paintMat);
    paintMat = acquirePaint(colorHex, wearStep);
    paintMesh.material = paintMat; boxMesh.material = paintMat;
    u.uPaint.value.copy(paintMat.color);
  };

  const model = {
    group, wheels, anchors, type: def.id, lod: 0,
    setLights(s) {
      if (disposed || !s) return;
      const alive = damage < 1 ? 1 : 0;
      const head = clamp01(num(s.head)) * alive, brake = clamp01(num(s.brake)) * alive;
      lights[LIGHT.head] = head * 9;
      lights[LIGHT.drl] = head * 5;
      lights[LIGHT.tail] = head * 1.1 + brake * 3.2;
      lights[LIGHT.brake] = brake * 6;
      lights[LIGHT.reverse] = clamp01(num(s.reverse)) * alive * 5;
      lights[LIGHT.indL] = clamp01(num(s.indicatorL)) * alive * 7;
      lights[LIGHT.indR] = clamp01(num(s.indicatorR)) * alive * 7;
      lights[LIGHT.sign] = alive * (0.5 + head * 2.2);
      if (s.siren && alive) {
        // double-strobe per side, alternating red / blue
        const t = num(s.time) * 1.9, ph = t - Math.floor(t), fl = (ph % 0.5) * 2;
        const on = fl < 0.22 || (fl > 0.34 && fl < 0.56) ? 1 : 0.04;
        lights[LIGHT.sirenR] = ph < 0.5 ? on * 14 : 0.04;
        lights[LIGHT.sirenB] = ph < 0.5 ? 0.04 : on * 16;
      } else { lights[LIGHT.sirenR] = 0; lights[LIGHT.sirenB] = 0; }
      if (activeLift) updateLift(s, brake);
      headOn = head > 0.05;
      const showBeam = headOn && lod === 0;
      if (beam.visible !== showBeam) beam.visible = showBeam;
    },
    /** Show / hide the stand-in rider (types with riderGeo only). */
    setRider(on) {
      on = !!on;
      if (!riderMesh || on === riderOn) return;
      riderOn = on; riderMesh.visible = on && lod < 2;
    },
    /** Re-acquire the paint material (after a quality change switched the paint shading). */
    refreshMaterials() {
      if (disposed) return;
      applyPaint();
      // detail / glass / wheel shading follows the paint shading (potato: Lambert / Phong, else PBR)
      const want = createDetailMaterial(type.tex || null, u);
      if (want.type !== detMat.type) {
        const old = detMat; detMat = want;
        for (const m of [detMesh, farMesh, riderMesh]) if (m) m.material = detMat;
        if (type.tex) for (let i = 0; i < wheelMeshes.length; i++) wheelMeshes[i].material = detMat;
        old.dispose();
      } else want.dispose();
      glassMesh.material = glassMaterial(glassState);
      if (!type.tex) { const wm = glassState === 2 ? burntWheelMaterial() : wheelMaterial(); for (let i = 0; i < wheelMeshes.length; i++) wheelMeshes[i].material = wm; }
    },
    setColor(hex) {
      if (disposed || typeof hex !== 'number' || hex === colorHex) return;
      colorHex = hex;
      applyPaint();
    },
    setDamage(d) {
      if (disposed) return;
      d = clamp01(num(d));
      damage = d;
      const step = d >= 0.999 ? WEAR_STEPS : Math.min(WEAR_STEPS - 1, Math.floor(d * WEAR_STEPS));
      if (step !== wearStep) { wearStep = step; applyPaint(); }
      const dl = d >= 0.999 ? 3 : d >= 0.62 ? 2 : d >= 0.3 ? 1 : 0;
      if (dl !== dentLevel) { dentLevel = dl; applyGeo(); }
      const gs = d >= 0.999 ? 2 : d >= 0.45 ? 1 : 0;
      if (gs !== glassState) {
        glassState = gs; glassMesh.material = glassMaterial(gs);
        const wm = type.tex ? detMat : gs === 2 ? burntWheelMaterial() : wheelMaterial();
        for (let i = 0; i < wheelMeshes.length; i++) wheelMeshes[i].material = wm;
      }
      u.uWear.value = d >= 0.999 ? 1 : d * d * 0.55;
      if (d >= 0.999) { lights.fill(0); if (beam.visible) beam.visible = false; }
    },
    setLOD(level) {
      level = level >= 2 ? 2 : level ? 1 : 0;
      if (disposed || level === lod) return;
      lod = level; model.lod = level;
      const near = level === 0;
      paintMesh.visible = near && hasPaint; glassMesh.visible = near && hasGlass; detMesh.visible = near;
      for (let i = 0; i < wheelMeshes.length; i++) wheelMeshes[i].visible = near;
      farMesh.visible = level === 1;
      if (level === 2) batchAdd(lod2); else batchRemove(lod2);
      boxMesh.visible = level === 2 && !lod2.on;
      setBlob(level !== 2 && def.kind !== 'boat');
      if (riderMesh) riderMesh.visible = riderOn && level < 2;
      beam.visible = near && headOn;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      batchRemove(lod2); batchRemove(blobB);
      if (dentLevel) { dentLevel = 0; applyGeo(); }
      releasePaint(paintMat);
      detMat.dispose();
      freePlate(plateSlot);
      if (group.parent) group.parent.remove(group);
    },
  };
  return model;
}
