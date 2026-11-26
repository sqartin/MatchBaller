// Gym ("Spor salonu") geometry + layout for gameplay/gym.js — pure builders, no game state.
//   registerGymRoom()      adds kind 'gym' to world/interiorRooms.js ROOM_BUILDERS (built by world/interiors.js on enter)
//   GYM                    room-local layout (metres, origin = floor centre, entrance wall at z = −D/2, room towards +z):
//                          { W, D, stations: [{ id, type, name, x, z, yaw (facing while used), r (use radius), ... }],
//                            trainer { x, z, yaw }, ring { x, z, half }, goers: [{ station, seed }], bag positions }
//                          station types: 'treadmill' | 'bike' | 'bench' | 'dumbbell' | 'bag'
//   buildExterior(doors) → { body: BufferGeometry|null (Lambert vertex colours), glow: BufferGeometry|null (sign atlas),
//                          sign: BufferGeometry|null (uv into the gym sign canvas) }   doors = [{ x, y, z, yaw, hw }]
//   signTexture(lowEnd) → THREE.CanvasTexture "DEMİR SPOR / SPOR SALONU" (shared, one per game)
//   makeBarbell(), makeDumbbell(), makeBag()   small prop meshes (Lambert) for the animated equipment
import * as THREE from 'three';
import { Kit, SIGN } from '../world/buildingSigns.js';
import { ROOM_BUILDERS } from '../world/interiorRooms.js';

const H = 3.6;
export const GYM = Object.freeze({
  W: 18, D: 16,
  stations: Object.freeze([
    { id: 'tread1', type: 'treadmill', name: 'Koşu bandı', x: -7.0, z: -4.2, yaw: -Math.PI / 2, r: 1.0 },
    { id: 'tread2', type: 'treadmill', name: 'Koşu bandı', x: -7.0, z: -1.8, yaw: -Math.PI / 2, r: 1.0 },
    { id: 'bike1', type: 'bike', name: 'Kondisyon bisikleti', x: -7.2, z: 1.2, yaw: -Math.PI / 2, r: 1.0 },
    { id: 'bike2', type: 'bike', name: 'Kondisyon bisikleti', x: -7.2, z: 3.4, yaw: -Math.PI / 2, r: 1.0 },
    { id: 'bench', type: 'bench', name: 'Bench press', x: -2.4, z: -2.4, yaw: 0, r: 1.1 },
    { id: 'dumbbell', type: 'dumbbell', name: 'Dambıl', x: 6.9, z: -2.4, yaw: Math.PI / 2, r: 1.0 },
    { id: 'bag1', type: 'bag', name: 'Kum torbası', x: -2.6, z: 4.6, yaw: 0, r: 1.0, bx: -2.6, bz: 5.55 },
    { id: 'bag2', type: 'bag', name: 'Kum torbası', x: 0.0, z: 4.6, yaw: 0, r: 1.0, bx: 0.0, bz: 5.55 },
  ]),
  trainer: Object.freeze({ x: 2.6, z: 1.6, yaw: Math.PI * 0.85, r: 1.5 }),
  ring: Object.freeze({ x: 5.4, z: 4.6, half: 2.5 }),
  goers: Object.freeze([{ station: 'tread2', seed: 5150 }, { station: 'bike2', seed: 6262 }]),
  bench: Object.freeze({ top: 0.46, x: -2.4, z0: -3.75, z1: -1.65, rackZ: -3.55 }),
});

const C = { floorA: 0x5a5e66, floorB: 0x686c74, wallLow: 0x4a4e56, wallHigh: 0xd8d4cb, stripe: 0xd2452f, steel: 0x8e959c, dark: 0x1d1f23, black: 0x141518, red: 0xc0392b, pad: 0x24262b, mat: 0x2a4f8a, rope: 0xe8e2d4, wood: 0x8a6a46 };

function treadmill(R, s) {
  const B = R.body, x = s.x, z = s.z;
  // belt along x (runner faces −x), console at the −x end
  B.color(0x8a9097); R.box(x - 0.95, x + 0.95, 0, 0.16, z - 0.42, z + 0.42);
  B.color(0x17181b).box(x - 0.85, x + 0.85, 0.16, 0.2, z - 0.32, z + 0.32);
  B.color(C.steel).box(x - 0.98, x - 0.9, 0.16, 1.3, z - 0.38, z - 0.32).box(x - 0.98, x - 0.9, 0.16, 1.3, z + 0.32, z + 0.38);
  B.color(C.steel).box(x - 0.92, x - 0.4, 1.0, 1.05, z - 0.4, z - 0.34).box(x - 0.92, x - 0.4, 1.0, 1.05, z + 0.34, z + 0.4);
  B.color(C.dark).box(x - 1.08, x - 0.86, 1.28, 1.5, z - 0.36, z + 0.36);
  R.glow.color(0x46d9ff, 1.2).quadX(x - 0.855, z - 0.22, z + 0.22, 1.32, 1.46, SIGN.white, 1);
}
function bike(R, s) {
  const B = R.body, x = s.x, z = s.z;
  B.color(C.dark).box(x - 0.55, x + 0.45, 0, 0.06, z - 0.22, z + 0.22);
  B.color(C.steel).box(x - 0.05, x + 0.05, 0.06, 0.72, z - 0.04, z + 0.04);              // seat post
  B.color(C.black).box(x - 0.14, x + 0.16, 0.72, 0.8, z - 0.13, z + 0.13);                // saddle
  B.color(C.steel).box(x - 0.52, x - 0.44, 0.06, 1.0, z - 0.04, z + 0.04);                // stem
  B.color(C.black).box(x - 0.62, x - 0.48, 0.98, 1.03, z - 0.26, z + 0.26);               // bars
  B.color(C.red).cyl(x - 0.32, z, 0.22, 0.2, 0.6, 10);                                     // flywheel housing (vertical stand-in)
  B.color(C.dark).box(x - 0.7, x - 0.56, 1.0, 1.18, z - 0.12, z + 0.12);
  R.glow.color(0x9bff8a, 1.1).quadX(x - 0.705, z - 0.08, z + 0.08, 1.04, 1.14, SIGN.white, -1);
  R.boxes.push({ x: x - 0.55, y: 0.5, z, hx: 0.1, hy: 0.5, hz: 0.2 });        // stem only: the rider sits where the saddle is
}
function bench(R) {
  const B = R.body, b = GYM.bench, x = b.x;
  B.color(C.steel).box(x - 0.05, x + 0.05, 0, b.top - 0.06, b.z0 + 0.15, b.z0 + 0.25).box(x - 0.05, x + 0.05, 0, b.top - 0.06, b.z1 - 0.25, b.z1 - 0.15);
  B.color(C.steel).box(x - 0.2, x + 0.2, 0, 0.04, b.z0 + 0.1, b.z0 + 0.3).box(x - 0.2, x + 0.2, 0, 0.04, b.z1 - 0.3, b.z1 - 0.1);
  B.color(C.pad).box(x - 0.16, x + 0.16, b.top - 0.08, b.top, b.z0, b.z1);
  // rack uprights at the head end (−z) with J-hooks
  for (const sx of [-0.55, 0.55]) {
    B.color(C.steel).box(x + sx - 0.04, x + sx + 0.04, 0, 1.2, b.rackZ - 0.04, b.rackZ + 0.04);
    B.color(C.black).box(x + sx - 0.05, x + sx + 0.05, 1.02, 1.06, b.rackZ - 0.04, b.rackZ + 0.1);
    R.boxes.push({ x: x + sx, y: 0.6, z: b.rackZ, hx: 0.05, hy: 0.6, hz: 0.05 });
  }
  B.color(C.steel).box(x - 0.6, x + 0.6, 0, 0.04, b.rackZ - 0.25, b.rackZ + 0.05);
  // plate tree
  B.color(C.steel).cyl(x + 1.3, b.z0 + 0.2, 0.04, 0, 1.1, 6);
  for (let i = 0; i < 3; i++) B.color(i === 1 ? C.red : C.black).cyl(x + 1.3, b.z0 + 0.2, 0.22 - i * 0.04, 0.2 + i * 0.25, 0.27 + i * 0.25, 12);
}
function dumbbells(R, s) {
  const B = R.body, hw = R.W / 2;
  const x = hw - 0.45, z0 = s.z - 1.5, z1 = s.z + 1.5;
  B.color(C.dark); R.box(x - 0.35, x + 0.35, 0, 0.6, z0, z1);
  B.color(C.steel).box(x - 0.38, x + 0.38, 0.6, 0.64, z0, z1);
  B.color(C.dark).box(x - 0.1, x + 0.1, 0.64, 1.0, z0, z0 + 0.06).box(x - 0.1, x + 0.1, 0.64, 1.0, z1 - 0.06, z1).box(x - 0.1, x + 0.1, 0.96, 1.0, z0, z1);
  for (let i = 0; i < 8; i++) {
    const z = z0 + 0.22 + i * 0.37, r = 0.07 + i * 0.008;
    B.color(C.black).box(x - 0.26, x - 0.18, 0.64, 0.64 + r * 2, z - r, z + r).box(x + 0.18, x + 0.26, 0.64, 0.64 + r * 2, z - r, z + r);
    B.color(C.steel).box(x - 0.18, x + 0.18, 0.64 + r - 0.015, 0.64 + r + 0.015, z - 0.015, z + 0.015);
  }
  // wall mirror behind
  R.glow.color(0xcfe3ee, 0.75).quadX(hw - 0.02, s.z - 2.6, s.z + 2.6, 0.5, 2.6, SIGN.mirror, -1);
}
function ring(R) {
  const B = R.body, G = R.glow, g = GYM.ring, h = g.half;
  B.color(C.mat).box(g.x - h, g.x + h, 0, 0.08, g.z - h, g.z + h);
  B.color(0xf0ebe0).box(g.x - h, g.x + h, 0.08, 0.085, g.z - 0.03, g.z + 0.03);
  for (const [sx, sz, col] of [[-1, -1, C.red], [1, -1, 0x2d5bd0], [-1, 1, 0x2d5bd0], [1, 1, C.red]]) {
    const px = g.x + sx * h, pz = g.z + sz * h;
    B.color(col).cyl(px, pz, 0.08, 0, 1.4, 8);
    R.boxes.push({ x: px, y: 0.7, z: pz, hx: 0.08, hy: 0.7, hz: 0.08 });
  }
  // three ropes on the four sides (visual only: the gap is the way in)
  for (const y of [0.55, 0.88, 1.21]) {
    B.color(C.rope);
    B.box(g.x - h, g.x + h, y - 0.02, y + 0.02, g.z + h - 0.02, g.z + h + 0.02);
    B.box(g.x + h - 0.02, g.x + h + 0.02, y - 0.02, y + 0.02, g.z - h, g.z + h);
    B.box(g.x - h, g.x + h, y - 0.02, y + 0.02, g.z - h - 0.02, g.z - h + 0.02);
    B.box(g.x - h - 0.02, g.x - h + 0.02, y - 0.02, y + 0.02, g.z - h, g.z - h + 1.3);
  }
  G.color(0xfff1d0, 1.3).ceil(g.x - 1.2, g.x + 1.2, g.z - 1.2, g.z + 1.2, H - 0.03, SIGN.white);
}
function bagStand(R, s) {
  const B = R.body;
  B.color(C.steel).box(s.bx - 0.03, s.bx + 0.03, 2.3, H, s.bz - 0.03, s.bz + 0.03);     // chain to the ceiling beam
  B.color(C.dark).box(s.bx - 0.6, s.bx + 0.6, H - 0.12, H, s.bz - 0.08, s.bz + 0.08);
}

function buildGymRoom(R, h) {
  R.W = GYM.W; R.D = GYM.D;
  h.shell(R, C.wallLow, C.wallHigh, C.floorA, C.floorB, 1.2, C.stripe);
  R.box = (x0, x1, y0, y1, z0, z1, solid = true) => h.box(R, x0, x1, y0, y1, z0, z1, solid);
  const { body: B, glow: G } = R, hd = R.D / 2, hw = R.W / 2;
  for (const s of GYM.stations) {
    if (s.type === 'treadmill') treadmill(R, s);
    else if (s.type === 'bike') bike(R, s);
    else if (s.type === 'dumbbell') dumbbells(R, s);
    else if (s.type === 'bag') bagStand(R, s);
  }
  bench(R);
  ring(R);
  // TV / mirror wall in front of the cardio row, posters, a water cooler, the trainer's desk
  G.color(0xcfe3ee, 0.75).quadX(-hw + 0.02, -5.2, 4.4, 0.6, 2.5, SIGN.mirror, 1);
  B.color(C.dark).box(-hw + 0.02, -hw + 0.12, 2.6, 3.3, -2.0, -0.4);
  G.color(0x5ab0ff, 0.9).quadX(-hw + 0.13, -1.92, -0.48, 2.66, 3.24, SIGN.white, 1);
  G.color(0xffffff).quad(-hw + 1.0, -hw + 2.2, 1.6, 3.2, hd - 0.03, SIGN.poster_saglik, -1);
  G.color(0xffffff).quad(hw - 2.4, hw - 1.2, 1.6, 3.2, -hd + 0.03, SIGN.poster_moda, 1);
  B.color(0x4a90c8).cyl(hw - 0.6, -hd + 0.7, 0.18, 0, 1.15, 10); B.color(0xf2f2f2).box(hw - 0.75, hw - 0.45, 1.15, 1.25, -hd + 0.55, -hd + 0.85);
  R.boxes.push({ x: hw - 0.6, y: 0.6, z: -hd + 0.7, hx: 0.2, hy: 0.6, hz: 0.2 });
  // trainer desk
  const t = GYM.trainer;
  B.color(C.wood); R.box(t.x + 0.6, t.x + 1.9, 0, 0.95, t.z - 1.4, t.z - 0.85);
  B.color(C.dark).box(t.x + 0.55, t.x + 1.95, 0.95, 1.0, t.z - 1.45, t.z - 0.8);
  h.plant(R, -hw + 0.7, -hd + 0.7); h.plant(R, hw - 0.7, hd - 0.7);
  // benches (rest) along the south wall
  B.color(C.pad); R.box(1.2, 3.6, 0, 0.45, hd - 0.75, hd - 0.35);
  R.lights.push({ x: -5, y: H - 0.4, z: -1, color: 0xf4f7ff, intensity: 0.8, distance: 16 });
  R.lights.push({ x: 5, y: H - 0.4, z: 4, color: 0xfff2dc, intensity: 0.8, distance: 14 });
  R.talk = null;                       // the trainer is the gym module's own character (talk handled there)
  R.view = null;
  R.staff = [];
  R.models.push({ id: 'plastic_crate_02', x: hw - 0.8, z: hd - 2.2, yaw: 0.3 });
}

let registered = false;
export function registerGymRoom() {
  if (registered) return;
  ROOM_BUILDERS.gym = buildGymRoom;
  registered = true;
}

// ------------------------------------------------------------------ exterior (door + canopy + sign board)
export function buildExterior(doors) {
  const B = new Kit(), G = new Kit(), S = new Kit();
  for (const d of doors) {
    B.frame(d.x, d.y, d.z, d.yaw); G.frame(d.x, d.y, d.z, d.yaw); S.frame(d.x, d.y, d.z, d.yaw);
    // a shallow vestibule standing 0.3 m proud of the facade (ground floors have arcades / shop dressing)
    B.color(0x2a2b2e).box(-0.95, 0.95, 0, 2.6, -0.05, 0.34);
    G.color(0xdff2ff, 1).quad(-0.72, 0.72, 0.02, 2.4, 0.35, SIGN.door);
    B.color(C.stripe).box(-1.5, 1.5, 2.62, 2.78, -0.05, 1.45);
    G.color(0xfff1c2, 1.4).quad(-1.35, 1.35, 2.6, 2.62, 1.46, SIGN.white);
    // walk-in floor ring
    const seg = 16, r0 = 0.62, r1 = 0.78, y = 0.04, zc = 0.95;
    G.color(0xffd23f, 1.3);
    for (let k = 0; k < seg; k++) {
      const a0 = (k / seg) * Math.PI * 2, a1 = ((k + 1) / seg) * Math.PI * 2;
      G._q([Math.sin(a0) * r1, y, zc + Math.cos(a0) * r1], [Math.sin(a1) * r1, y, zc + Math.cos(a1) * r1], [Math.sin(a1) * r0, y, zc + Math.cos(a1) * r0], [Math.sin(a0) * r0, y, zc + Math.cos(a0) * r0], 0, 1, 0, SIGN.white);
    }
    // the sign board above the canopy (uv 0..1 of the sign canvas)
    const w = Math.min(4.6, Math.max(3.2, (d.hw || 3) * 1.4)), hh = w / 4;
    // board on brackets ~1 m proud of the facade, above the canopy (clear of cornices / balconies)
    B.color(0x16171a).box(-w / 2 - 0.08, w / 2 + 0.08, 2.84, 2.94 + hh + 0.1, 0.78, 0.94);
    B.color(0x16171a).box(-w / 2 + 0.2, -w / 2 + 0.3, 3.2, 3.3, -0.02, 0.8).box(w / 2 - 0.3, w / 2 - 0.2, 3.2, 3.3, -0.02, 0.8);
    S.color(0xffffff)._q([-w / 2, 2.89, 0.95], [w / 2, 2.89, 0.95], [w / 2, 2.89 + hh, 0.95], [-w / 2, 2.89 + hh, 0.95], 0, 0, 1, { u0: 0, u1: 1, v0: 0, v1: 1 });
  }
  return { body: B.build(), glow: G.build(), sign: S.build() };
}

let signTex = null;
export function signTexture(lowEnd) {
  if (signTex) return signTex;
  const cv = document.createElement('canvas');
  cv.width = lowEnd ? 256 : 512; cv.height = cv.width / 4;
  const c = cv.getContext('2d'), W = cv.width, Hh = cv.height, k = W / 512;
  const grad = c.createLinearGradient(0, 0, 0, Hh);
  grad.addColorStop(0, '#d2452f'); grad.addColorStop(1, '#8e2417');
  c.fillStyle = grad; c.fillRect(0, 0, W, Hh);
  c.strokeStyle = '#ffd9a8'; c.lineWidth = 4 * k; c.strokeRect(5 * k, 5 * k, W - 10 * k, Hh - 10 * k);
  // dumbbell glyph
  c.fillStyle = '#ffffff';
  const gx = 64 * k, gy = Hh / 2;
  c.fillRect(gx - 34 * k, gy - 5 * k, 68 * k, 10 * k);
  c.fillRect(gx - 46 * k, gy - 26 * k, 12 * k, 52 * k); c.fillRect(gx + 34 * k, gy - 26 * k, 12 * k, 52 * k);
  c.fillRect(gx - 34 * k, gy - 18 * k, 8 * k, 36 * k); c.fillRect(gx + 26 * k, gy - 18 * k, 8 * k, 36 * k);
  c.textAlign = 'left'; c.textBaseline = 'middle';
  c.font = `800 ${46 * k}px 'Barlow Condensed', 'Arial Narrow', sans-serif`;
  c.fillText('DEMİR SPOR', 124 * k, Hh * 0.4);
  c.fillStyle = '#ffe3b8';
  c.font = `700 ${21 * k}px 'Barlow Condensed', 'Arial Narrow', sans-serif`;
  c.fillText('SPOR SALONU · BOKS · FİTNES', 126 * k, Hh * 0.76);
  signTex = new THREE.CanvasTexture(cv);
  signTex.colorSpace = THREE.SRGBColorSpace;
  signTex.anisotropy = 2;
  return signTex;
}

// ------------------------------------------------------------------ animated props
const propMat = { steel: null, black: null, red: null };
function mat(name, hex) { return propMat[name] || (propMat[name] = new THREE.MeshLambertMaterial({ color: hex })); }
export function makeBarbell() {
  const g = new THREE.Group();
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 1.9, 6), mat('steel', 0xb8bec4));
  bar.rotation.z = Math.PI / 2; g.add(bar);
  const plate = new THREE.CylinderGeometry(0.21, 0.21, 0.05, 14);
  for (const s of [-1, 1]) for (let i = 0; i < 2; i++) {
    const p = new THREE.Mesh(plate, i ? mat('red', 0xc0392b) : mat('black', 0x1a1b1e));
    p.rotation.z = Math.PI / 2; p.position.x = s * (0.72 + i * 0.06); g.add(p);
  }
  return g;
}
export function makeDumbbell() {
  const g = new THREE.Group();
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.3, 6), mat('steel', 0xb8bec4));
  bar.rotation.z = Math.PI / 2; g.add(bar);
  const plate = new THREE.CylinderGeometry(0.065, 0.065, 0.05, 10);
  for (const s of [-1, 1]) { const p = new THREE.Mesh(plate, mat('black', 0x1a1b1e)); p.rotation.z = Math.PI / 2; p.position.x = s * 0.12; g.add(p); }
  return g;
}
export function makeBag() {
  const g = new THREE.Group();
  const m = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 1.15, 12), mat('red', 0xc0392b));
  m.position.y = -0.85; g.add(m);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.205, 0.205, 0.12, 12), mat('black', 0x1a1b1e));
  top.position.y = -0.3; g.add(top);
  return g;
}
