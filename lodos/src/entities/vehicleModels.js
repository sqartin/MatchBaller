// PLACEHOLDER vehicle model (simple box car) — the real procedural models replace this file.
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
//       headlights: [L, R], taillights: [L, R], exhaust: [..], engine: Vector3 (smoke origin), siren: Vector3|null }
//     setLights({ head: 0..1, brake: 0..1, reverse: 0..1, indicatorL: 0..1, indicatorR: 0..1, siren: bool, time: seconds })
//     setColor(hex)             repaint
//     setDamage(0..1)           visual wear / crumple
//     setLOD(level)             0 = full detail, 1 = far (cheap). Called by vehicles.js from camera distance.
//     dispose()
//   }
//   PAINT_COLORS: hex[]         tasteful palette used for random traffic colours
import * as THREE from 'three';

export const PAINT_COLORS = [0xc8ccd0, 0x1d2a3a, 0x8c1c1c, 0x2f5d8a, 0xe6e2d8, 0x30343a, 0x3d6b4a, 0xb88a2a];

const wheelGeo = new THREE.CylinderGeometry(1, 1, 1, 14).rotateZ(Math.PI / 2);
const wheelMat = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.85 });
const glassMat = new THREE.MeshStandardMaterial({ color: 0x0c1218, roughness: 0.15, metalness: 0.6 });

export function buildVehicleModel(def, opts = {}) {
  const group = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color: opts.color ?? PAINT_COLORS[0], roughness: 0.4, metalness: 0.5, clearcoat: 1, clearcoatRoughness: 0.1 });
  const clearance = def.wheelRadius * 0.75;
  const lowerH = (def.height - clearance) * 0.5;
  const lower = new THREE.Mesh(new THREE.BoxGeometry(def.width, lowerH, def.length), paint);
  lower.position.y = clearance + lowerH / 2;
  const cabinH = def.height - clearance - lowerH;
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(def.width * 0.86, cabinH, def.length * 0.5), glassMat);
  cabin.position.set(0, clearance + lowerH + cabinH / 2, -def.length * 0.06);
  lower.castShadow = cabin.castShadow = true;
  group.add(lower, cabin);
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2cc, emissiveIntensity: 0 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x551111, emissive: 0xff2222, emissiveIntensity: 0.2 });
  const lightGeo = new THREE.BoxGeometry(def.width * 0.22, 0.14, 0.06);
  const anchors = { headlights: [], taillights: [], exhaust: [new THREE.Vector3(-def.width * 0.3, clearance, -def.length / 2)], engine: new THREE.Vector3(0, clearance + lowerH, def.length * 0.32), siren: def.livery === 'police' ? new THREE.Vector3(0, def.height + 0.08, -0.1) : null };
  for (const sx of [1, -1]) {
    const h = new THREE.Mesh(lightGeo, headMat); h.position.set(sx * def.width * 0.32, clearance + lowerH * 0.7, def.length / 2 + 0.01); group.add(h);
    const t = new THREE.Mesh(lightGeo, tailMat); t.position.set(sx * def.width * 0.32, clearance + lowerH * 0.7, -def.length / 2 - 0.01); group.add(t);
    anchors.headlights.push(h.position.clone()); anchors.taillights.push(t.position.clone());
  }
  const wheels = [];
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const pivot = new THREE.Object3D(); pivot.position.set(sx * def.track / 2, def.wheelRadius, sz * def.wheelBase / 2);
    const spin = new THREE.Object3D();
    const m = new THREE.Mesh(wheelGeo, wheelMat); m.scale.set(def.wheelWidth, def.wheelRadius, def.wheelRadius); m.castShadow = true;
    spin.add(m); pivot.add(spin); group.add(pivot); wheels.push({ pivot, spin });
  }
  return {
    group, wheels, anchors,
    setLights(s) { headMat.emissiveIntensity = (s.head || 0) * 3; tailMat.emissiveIntensity = 0.2 + (s.head ? 0.6 : 0) + (s.brake || 0) * 3; },
    setColor(hex) { paint.color.setHex(hex); },
    setDamage(d) { paint.roughness = 0.4 + 0.5 * d; },
    setLOD() {},
    dispose() { paint.dispose(); headMat.dispose(); tailMat.dispose(); lower.geometry.dispose(); cabin.geometry.dispose(); },
  };
}
