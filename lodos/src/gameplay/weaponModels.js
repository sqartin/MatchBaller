// Procedural low-poly firearms (pistol, smg, shotgun, rifle, sniper, rocket). One merged vertex-coloured geometry per weapon
// (≤ 200 triangles; sniper / rocket ≤ 340, 1 draw call), built lazily once and shared by every instance together with ONE material.
//
// Model frame: origin = centre of the pistol grip (where the palm closes), barrel along +Z, sights up +Y.
// A hand bone whose local +Z points along the forearm therefore holds the gun as a straight extension of the arm.
//
// API
//   createWeaponModel(id) → THREE.Mesh | null       new mesh sharing geometry + material (null for 'fist' / unknown)
//   applyGrip(mesh, id)                              apply WEAPON_GRIP[id] (position / rotation / scale) to a mesh parented to a hand bone
//   WEAPON_GRIP: { [id]: { position:[x,y,z], rotation:[x,y,z] (XYZ euler, rad), scale } }   mutable tuning table
//   WEAPON_MUZZLE: { [id]: [x,y,z] }                 muzzle tip in model space (for muzzle() helpers)
//   getWeaponGeometry(id) → BufferGeometry | null    the shared geometry (pickups build their instanced meshes from it)
//   getWeaponMaterial() → MeshStandardMaterial       the shared material
//   weaponTriangles(id) → number
//   disposeWeaponModels()                            free the shared GPU resources (they are rebuilt on next use)
//   WEAPON_BACK: { [id]: [x,y,z] }                   rear end of the tube in model space (rocket backblast)
// Moving parts are child meshes (same material) reachable through mesh.userData:
//   rocket  userData.warhead  the loaded rocket's head in the tube mouth (hidden while the tube is empty)
//   sniper  userData.bolt     the bolt handle (characterAnim animates it during the bolt cycle; rest pose in userData.boltRest)
// Animation timers on mesh.userData written by combat.js and run down by characterAnim.js (seconds left / total):
//   boltT / boltDur (bolt cycle after a shot), reloadT / reloadDur (reload in progress).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const C = {
  metal: 0x2d3138, slide: 0x444a53, dark: 0x17191c, steel: 0x858c95,
  wood: 0x8a5429, woodDark: 0x643a1a, brass: 0xc79a3e, polymer: 0x22262b,
  olive: 0x4d5636, oliveDark: 0x363d26, sand: 0x8c7c58, lens: 0x2a4a6a, warhead: 0x5e6a44,
};

/** Hand-bone offsets. The palm sits a little in front of the wrist joint, the gun is held slightly below the forearm axis. */
export const WEAPON_GRIP = {
  pistol: { position: [0, -0.015, 0.085], rotation: [0, 0, 0], scale: 1 },
  smg: { position: [0, -0.02, 0.085], rotation: [0, 0, 0], scale: 1 },
  shotgun: { position: [0, -0.03, 0.08], rotation: [0, 0, 0], scale: 1 },
  rifle: { position: [0, -0.03, 0.08], rotation: [0, 0, 0], scale: 1 },
  sniper: { position: [0, -0.03, 0.08], rotation: [0, 0, 0], scale: 1 },
  rocket: { position: [0, -0.03, 0.08], rotation: [0, 0, 0], scale: 1 },
};

export const WEAPON_MUZZLE = Object.freeze({
  pistol: Object.freeze([0, 0.086, 0.15]),
  smg: Object.freeze([0, 0.09, 0.34]),
  shotgun: Object.freeze([0, 0.085, 0.78]),
  rifle: Object.freeze([0, 0.092, 0.82]),
  sniper: Object.freeze([0, 0.094, 1.06]),
  rocket: Object.freeze([0, 0.13, 0.62]),
});
export const WEAPON_BACK = Object.freeze({ rocket: Object.freeze([0, 0.13, -0.56]) });

const _color = new THREE.Color();
function paint(geo, hex) {
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  _color.setHex(hex);
  for (let i = 0; i < n; i++) { arr[i * 3] = _color.r; arr[i * 3 + 1] = _color.g; arr[i * 3 + 2] = _color.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  geo.deleteAttribute('uv');
  return geo;
}
/** Box centred at (x, y, z); rx tilts it about X first (positive: the bottom swings back toward −Z). */
function box(w, h, d, x, y, z, hex, rx = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  return paint(g, hex);
}
/** Tube along +Z starting at z0 (r1: radius at the far end, default r). */
function tube(r, len, x, y, z0, hex, sides = 6, r1 = r) {
  const g = new THREE.CylinderGeometry(r1, r, len, sides, 1);
  g.rotateX(Math.PI / 2);
  g.translate(x, y, z0 + len / 2);
  return paint(g, hex);
}

const BUILDERS = {
  pistol: () => [
    box(0.030, 0.105, 0.044, 0, -0.005, -0.004, C.polymer, 0.2),      // grip
    box(0.030, 0.024, 0.150, 0, 0.055, 0.045, C.metal),               // frame
    box(0.032, 0.034, 0.190, 0, 0.083, 0.040, C.slide),               // slide
    tube(0.008, 0.016, 0, 0.086, 0.134, C.dark, 5),                   // barrel tip
    box(0.010, 0.008, 0.052, 0, 0.036, 0.048, C.dark),                // trigger guard
    box(0.014, 0.008, 0.012, 0, 0.104, -0.040, C.dark),               // rear sight
    box(0.006, 0.008, 0.010, 0, 0.104, 0.125, C.dark),                // front sight
  ],
  smg: () => [
    box(0.032, 0.100, 0.042, 0, 0, 0, C.polymer, 0.18),               // grip
    box(0.046, 0.075, 0.300, 0, 0.085, 0.070, C.metal),               // receiver
    tube(0.016, 0.120, 0, 0.090, 0.220, C.dark, 6),                   // barrel shroud
    box(0.028, 0.170, 0.040, 0, -0.030, 0.120, C.slide, -0.08),       // long magazine
    box(0.014, 0.020, 0.210, 0, 0.100, -0.185, C.steel),              // stock strut
    box(0.030, 0.090, 0.020, 0, 0.075, -0.290, C.dark),               // butt plate
    box(0.020, 0.012, 0.160, 0, 0.128, 0.060, C.dark),                // top rail
    box(0.028, 0.060, 0.030, 0, 0.020, 0.200, C.polymer),             // fore grip
  ],
  shotgun: () => [
    box(0.034, 0.050, 0.120, 0, 0.010, -0.020, C.wood, 0.35),         // wrist of the stock
    box(0.046, 0.070, 0.260, 0, 0.065, 0.130, C.metal),               // receiver
    tube(0.014, 0.520, 0, 0.085, 0.260, C.slide, 6),                  // barrel
    tube(0.013, 0.420, 0, 0.052, 0.260, C.dark, 6),                   // magazine tube
    box(0.050, 0.045, 0.170, 0, 0.050, 0.420, C.wood),                // pump
    box(0.040, 0.085, 0.300, 0, -0.020, -0.200, C.wood, 0.16),        // stock
    box(0.042, 0.100, 0.020, 0, -0.045, -0.352, C.dark, 0.16),        // butt pad
    box(0.006, 0.008, 0.008, 0, 0.103, 0.765, C.brass),               // bead sight
  ],
  rifle: () => [
    box(0.030, 0.095, 0.040, 0, 0, 0, C.wood, 0.25),                  // grip
    box(0.046, 0.072, 0.340, 0, 0.085, 0.080, C.metal),               // receiver
    box(0.040, 0.020, 0.260, 0, 0.130, 0.060, C.slide),               // dust cover
    box(0.046, 0.050, 0.200, 0, 0.085, 0.350, C.wood),                // hand guard
    tube(0.011, 0.330, 0, 0.092, 0.450, C.dark, 6),                   // barrel
    tube(0.015, 0.040, 0, 0.092, 0.780, C.dark, 5),                   // muzzle brake
    box(0.020, 0.030, 0.030, 0, 0.112, 0.550, C.dark),                // gas block
    box(0.008, 0.045, 0.012, 0, 0.126, 0.720, C.dark),                // front sight post
    box(0.030, 0.110, 0.060, 0, -0.005, 0.140, C.slide, -0.18),       // magazine (upper)
    box(0.030, 0.090, 0.058, 0, -0.088, 0.172, C.slide, -0.5),        // magazine (lower, curved forward)
    box(0.038, 0.070, 0.270, 0, 0.055, -0.225, C.woodDark, 0.1),      // stock
    box(0.040, 0.100, 0.020, 0, 0.032, -0.366, C.dark, 0.1),          // butt plate
  ],
  sniper: () => [
    box(0.030, 0.095, 0.040, 0, 0, 0, C.polymer, 0.3),                // pistol grip
    box(0.044, 0.064, 0.300, 0, 0.088, 0.090, C.metal),               // receiver
    box(0.050, 0.050, 0.300, 0, 0.070, 0.360, C.oliveDark),           // fore-end
    tube(0.010, 0.560, 0, 0.094, 0.480, C.dark, 6),                   // long barrel
    tube(0.016, 0.060, 0, 0.094, 1.000, C.dark, 6),                   // muzzle brake
    tube(0.020, 0.300, 0, 0.165, -0.020, C.dark, 8),                  // scope tube
    tube(0.020, 0.060, 0, 0.165, 0.280, C.dark, 8, 0.030),            // objective bell
    tube(0.030, 0.012, 0, 0.165, 0.340, C.lens, 8),                   // objective lens
    tube(0.026, 0.050, 0, 0.165, -0.070, C.dark, 8, 0.020),           // eyepiece
    box(0.016, 0.028, 0.020, 0, 0.130, 0.020, C.steel),               // rear ring
    box(0.016, 0.028, 0.020, 0, 0.130, 0.210, C.steel),               // front ring
    box(0.012, 0.022, 0.022, 0, 0.195, 0.100, C.dark),                // elevation turret
    box(0.026, 0.060, 0.050, 0, 0.030, 0.150, C.slide, -0.1),         // box magazine
    box(0.040, 0.075, 0.300, 0, 0.050, -0.235, C.olive, 0.12),        // stock
    box(0.040, 0.035, 0.120, 0, 0.115, -0.230, C.olive),              // cheek rest
    box(0.042, 0.105, 0.022, 0, 0.020, -0.395, C.dark, 0.12),         // butt pad
    box(0.008, 0.090, 0.008, -0.022, 0.010, 0.470, C.steel, 0.5),     // bipod leg (folded)
    box(0.008, 0.090, 0.008, 0.022, 0.010, 0.470, C.steel, 0.5),      // bipod leg (folded)
  ],
  'sniper:bolt': () => [
    box(0.050, 0.010, 0.012, -0.030, 0, 0, C.steel),                  // bolt arm (sticks out to the right, −X)
    box(0.018, 0.018, 0.018, -0.058, -0.004, 0, C.dark),              // knob
  ],
  rocket: () => [
    tube(0.052, 1.040, 0, 0.130, -0.500, C.olive, 10),                // launch tube
    tube(0.062, 0.070, 0, 0.130, -0.560, C.oliveDark, 10, 0.054),     // rear flare (venturi)
    tube(0.058, 0.040, 0, 0.130, 0.520, C.oliveDark, 10),             // muzzle ring
    tube(0.058, 0.120, 0, 0.130, -0.150, C.oliveDark, 10),            // heat shield
    box(0.030, 0.100, 0.040, 0, 0.010, 0, C.polymer, 0.22),           // pistol grip
    box(0.020, 0.060, 0.090, 0, 0.065, 0.010, C.dark),                // trigger housing
    box(0.028, 0.090, 0.036, 0, 0.030, 0.300, C.polymer, 0.12),       // fore grip
    box(0.020, 0.050, 0.080, 0.062, 0.175, 0.120, C.dark),            // optical sight body (left side)
    tube(0.014, 0.030, 0.062, 0.195, 0.065, C.lens, 6),               // sight eyepiece
    box(0.012, 0.030, 0.012, 0.050, 0.150, 0.130, C.steel),           // sight bracket
    box(0.006, 0.030, 0.006, 0, 0.198, 0.440, C.dark),                // front post
    box(0.010, 0.012, 0.090, 0, 0.074, -0.330, C.sand),               // shoulder pad
  ],
  'rocket:warhead': () => [
    tube(0.036, 0.080, 0, 0.130, 0.560, C.warhead, 8, 0.050),         // body flare
    tube(0.050, 0.120, 0, 0.130, 0.640, C.warhead, 8, 0.024),         // ogive
    tube(0.024, 0.040, 0, 0.130, 0.760, C.dark, 6, 0.008),            // fuse tip
  ],
};

const geometries = {};
let material = null;

export function getWeaponGeometry(id) {
  if (geometries[id]) return geometries[id];
  const build = BUILDERS[id];
  if (!build) return null;
  const parts = build();
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  merged.name = `weapon:${id}`;
  geometries[id] = merged;
  return merged;
}

export function getWeaponMaterial() {
  if (!material) {
    material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.35 });
    material.name = 'weapon';
  }
  return material;
}

export function weaponTriangles(id) {
  const g = getWeaponGeometry(id);
  return g ? g.index.count / 3 : 0;
}

export function createWeaponModel(id) {
  if (typeof id !== 'string' || id.indexOf(':') >= 0) return null;
  const geo = getWeaponGeometry(id);
  if (!geo) return null;
  const mesh = new THREE.Mesh(geo, getWeaponMaterial());
  mesh.name = `weapon:${id}`;
  mesh.castShadow = true;
  mesh.userData.weapon = id;
  if (id === 'rocket') {
    const w = new THREE.Mesh(getWeaponGeometry('rocket:warhead'), getWeaponMaterial());
    w.name = 'weapon:rocket:warhead'; w.castShadow = true;
    mesh.add(w);
    mesh.userData.warhead = w;
  } else if (id === 'sniper') {
    const b = new THREE.Mesh(getWeaponGeometry('sniper:bolt'), getWeaponMaterial());
    b.name = 'weapon:sniper:bolt';
    b.position.set(-0.012, 0.1, -0.045);
    mesh.add(b);
    mesh.userData.bolt = b;
    mesh.userData.boltRest = -0.045;
  }
  return mesh;
}

export function applyGrip(mesh, id) {
  const g = WEAPON_GRIP[id];
  if (!mesh || !g) return mesh;
  mesh.position.set(g.position[0], g.position[1], g.position[2]);
  mesh.rotation.set(g.rotation[0], g.rotation[1], g.rotation[2]);
  mesh.scale.setScalar(g.scale);
  return mesh;
}

export function disposeWeaponModels() {
  for (const id of Object.keys(geometries)) { geometries[id].dispose(); delete geometries[id]; }
  if (material) { material.dispose(); material = null; }
}
