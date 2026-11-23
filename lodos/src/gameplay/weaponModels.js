// Procedural low-poly firearms (pistol, smg, shotgun, rifle). One merged vertex-coloured geometry per weapon
// (≤ 200 triangles, 1 draw call), built lazily once and shared by every instance together with ONE material.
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
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const C = {
  metal: 0x2d3138, slide: 0x444a53, dark: 0x17191c, steel: 0x858c95,
  wood: 0x8a5429, woodDark: 0x643a1a, brass: 0xc79a3e, polymer: 0x22262b,
};

/** Hand-bone offsets. The palm sits a little in front of the wrist joint, the gun is held slightly below the forearm axis. */
export const WEAPON_GRIP = {
  pistol: { position: [0, -0.015, 0.085], rotation: [0, 0, 0], scale: 1 },
  smg: { position: [0, -0.02, 0.085], rotation: [0, 0, 0], scale: 1 },
  shotgun: { position: [0, -0.03, 0.08], rotation: [0, 0, 0], scale: 1 },
  rifle: { position: [0, -0.03, 0.08], rotation: [0, 0, 0], scale: 1 },
};

export const WEAPON_MUZZLE = Object.freeze({
  pistol: Object.freeze([0, 0.086, 0.15]),
  smg: Object.freeze([0, 0.09, 0.34]),
  shotgun: Object.freeze([0, 0.085, 0.78]),
  rifle: Object.freeze([0, 0.092, 0.82]),
});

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
/** Tube along +Z starting at z0. */
function tube(r, len, x, y, z0, hex, sides = 6) {
  const g = new THREE.CylinderGeometry(r, r, len, sides, 1);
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
  const geo = getWeaponGeometry(id);
  if (!geo) return null;
  const mesh = new THREE.Mesh(geo, getWeaponMaterial());
  mesh.name = `weapon:${id}`;
  mesh.castShadow = true;
  mesh.userData.weapon = id;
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
