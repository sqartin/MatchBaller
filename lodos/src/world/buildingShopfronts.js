// Shop fronts: recognisable exteriors for the POI shops (hospital, burger, gun, clothes) and the respray garage,
// Rıza's garage and the police stations — big lit signs (buildingSigns.js atlas, fictional brands), a glowing entrance
// door with canopy, and per-kind dressing:
//   hospital  "HASTANE" light box high on the facade + a red-crescent pylon at the kerb, "ACİL" over the door,
//             a parked ambulance (static collider) with a blue light bar
//   food      "Boğaz Burger" board, red / yellow striped awning, a giant burger on a pole, outdoor tables + umbrellas
//   gun       "Avcı Silah" board with crossed rifles, barred dark windows, orange neon
//   clothes   "Moda Butik" board, two lit display bays with mannequins, pink neon
//   respray / garage / police   pylon or facade light box ("OTO BOYA", "OTO TAMİR", "POLİS" + light bar)
// Shops get a GTA-style yellow arrow bobbing over a glowing floor ring in front of the door (the walk-in point).
// Mobile: everything is merged into TWO meshes for the whole city (vertex-coloured Lambert body + unlit atlas glow,
// one shared material each) plus ONE InstancedMesh for the door arrows — 3 draw calls, ~15k triangles in total.
// Each shop's triangles are contiguous (mesh.userData.cullRanges = [start, count, …] index ranges): core/culling.js
// tests one box per shop and draws only the index span of the shops in view (nothing when none is).
// Signs brighten at night (glow colour × (1 + 0.55 · sky night)) so the bloom picks them up.
//
// API
//   shopDoor(world, poi) → { x, y, z, nx, nz, yaw (outward), kerb (m from facade to the POI), building|null, hw }
//   createShopfronts(game, entries) → { group, doors: Map(poiName → door), setArrow(poiName, state 'open'|'closed'|
//        'hidden'), update(dt), dispose(), stats { triangles } }
//   entries = [{ kind: 'hospital'|'food'|'gun'|'clothes'|'respray'|'garage'|'police', poi }]
import * as THREE from 'three';
import { isLowEnd } from '../core/config.js';
import { Kit, SIGN, getSignAtlas } from './buildingSigns.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

function findBuilding(world, poi) {
  const list = world && ((world.layout && world.layout.buildings) || (world.data && world.data.layout && world.data.layout.buildings));
  if (!Array.isArray(list) || !poi) return null;
  for (const b of list) if (b && b.poi === poi.name) return b;
  return null;
}

/** Entrance door of a POI's building: on the facade nearest to the POI (kerb point), facing the street. */
export function shopDoor(world, poi) {
  const b = findBuilding(world, poi);
  let x, z, nx, nz, hw = 3;
  if (b && num(b.w) > 2 && num(b.d) > 2) {
    const c = Math.cos(num(b.yaw)), s = Math.sin(num(b.yaw)), dx = poi.x - b.x, dz = poi.z - b.z;
    const lx = dx * c - dz * s, lz = dx * s + dz * c, hW = b.w / 2, hD = b.d / 2;
    let Lx, Lz, fx = 0, fz = 0;
    if (Math.abs(lz) / hD >= Math.abs(lx) / hW) { fz = lz >= 0 ? 1 : -1; Lx = clamp(lx, -hW + 1.8, hW - 1.8); Lz = fz * hD; hw = hW; }
    else { fx = lx >= 0 ? 1 : -1; Lz = clamp(lz, -hD + 1.8, hD - 1.8); Lx = fx * hW; hw = hD; }
    x = b.x + Lx * c + Lz * s; z = b.z - Lx * s + Lz * c;
    nx = fx * c + fz * s; nz = -fx * s + fz * c;
  } else {
    const yaw = num(poi.yaw);
    nx = Math.cos(yaw); nz = -Math.sin(yaw);
    x = poi.x - nx * 2.6; z = poi.z - nz * 2.6;
  }
  const kerb = (poi.x - x) * nx + (poi.z - z) * nz;
  const w = world || {};
  const fy = typeof w.surfaceY === 'function' ? w.surfaceY : typeof w.heightAt === 'function' ? w.heightAt : null;
  let y = 0;
  try { y = fy ? num(fy(x + nx * 0.8, z + nz * 0.8)) : 0; } catch (e) { y = 0; }
  return { x, y, z, nx, nz, yaw: Math.atan2(nx, nz), kerb: Number.isFinite(kerb) ? kerb : 3, building: b, hw, height: b ? num(b.height, 8) : 8, floors: b ? Math.max(1, num(b.floors, 2)) : 2 };
}

// ------------------------------------------------------------------ per-kind dressing (local frame: x along the
// facade, z out to the street, y up; the door is at x = 0 on the facade plane z = 0)
function doorway(B, G, tint, canopy) {
  B.color(0x2a2b2e).box(-0.85, 0.85, 0, 2.55, -0.05, 0.14);                 // frame
  G.color(tint, 1).quad(-0.66, 0.66, 0.02, 2.36, 0.15, SIGN.door);          // lit glass door
  B.color(canopy).box(-1.35, 1.35, 2.58, 2.72, -0.05, 1.25);                 // canopy
  G.color(0xfff1c2, 1.4).quad(-1.2, 1.2, 2.56, 2.58, 1.26, SIGN.white).box(-1.2, 1.2, 2.55, 2.575, 0.1, 1.2);
  // floor ring of the walk-in point
  const seg = 16, r0 = 0.62, r1 = 0.78, y = 0.04, zc = 0.95;
  G.color(0xffd23f, 1.3);
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2, a1 = ((k + 1) / seg) * Math.PI * 2;
    G._q([Math.sin(a0) * r1, y, zc + Math.cos(a0) * r1], [Math.sin(a1) * r1, y, zc + Math.cos(a1) * r1], [Math.sin(a1) * r0, y, zc + Math.cos(a1) * r0], [Math.sin(a0) * r0, y, zc + Math.cos(a0) * r0], 0, 1, 0, SIGN.white);
  }
}
function boardSign(B, G, uv, w, yC, frame, z = 0.18) {
  const h = w / 2;
  B.color(frame).box(-w / 2 - 0.12, w / 2 + 0.12, yC - h / 2 - 0.12, yC + h / 2 + 0.12, -0.02, z);
  G.color(0xffffff).quad(-w / 2, w / 2, yC - h / 2, yC + h / 2, z + 0.01, uv);
}
function neonLine(G, color, x0, x1, y, z) { G.color(color, 1.5).box(x0, x1, y, y + 0.09, z, z + 0.07); }
/** Two-sided pylon sign perpendicular to the facade at local (x, z): readable from both directions along the street. */
function pylon(B, G, uv, x, z, w, y0, frame) {
  const h = w / 2;
  B.color(0x3a3d42).box(x - 0.12, x + 0.12, 0, y0, z - 0.12, z + 0.12);
  B.color(frame).box(x - 0.16, x + 0.16, y0 - 0.1, y0 + h + 0.1, z - w / 2 - 0.1, z + w / 2 + 0.1);
  G.color(0xffffff).quadX(x + 0.17, z - w / 2, z + w / 2, y0, y0 + h, uv, 1);
  G.color(0xffffff).quadX(x - 0.17, z - w / 2, z + w / 2, y0, y0 + h, uv, -1);
}
function ambulance(B, G, x, z) {
  // along local x, length 5.4, width 2.1; z = centre line
  const L = 2.7, W = 1.05;
  B.color(0xf4f4f0).box(x - L, x + L * 0.55, 0.45, 2.55, z - W, z + W);            // box body
  B.color(0xf4f4f0).box(x + L * 0.55, x + L, 0.45, 1.55, z - W, z + W);           // bonnet
  B.color(0x1d2733).box(x + L * 0.55, x + L * 0.6, 1.55, 2.35, z - W + 0.08, z + W - 0.08);   // windscreen
  B.color(0xd8121c).box(x - L - 0.01, x + L + 0.01, 1.15, 1.45, z - W - 0.01, z + W + 0.01);  // red stripe
  B.color(0x161616);
  for (const wx of [x - L * 0.62, x + L * 0.62]) for (const wz of [z - W + 0.05, z + W - 0.05]) B.box(wx - 0.38, wx + 0.38, 0, 0.76, wz - 0.16, wz + 0.16);
  G.color(0x2a6bff, 1.8).box(x + L * 0.1, x + L * 0.45, 2.55, 2.75, z - 0.7, z - 0.05);
  G.color(0xff2a2a, 1.8).box(x + L * 0.1, x + L * 0.45, 2.55, 2.75, z + 0.05, z + 0.7);
  G.color(0xffffff).quad(x - 2.2, x - 0.2, 1.5, 2.5, z + W + 0.02, SIGN.acil, 1);
  G.color(0xffffff).quad(x - 2.2, x - 0.2, 1.5, 2.5, z - W - 0.02, SIGN.acil, -1);
}
function table(B, x, z, top, umbrella) {
  B.color(0xd9d9d6).cyl(x, z, 0.06, 0, 0.74, 6);
  B.color(top).cyl(x, z, 0.5, 0.72, 0.78, 10);
  B.color(0xc9c9c4);
  for (const [dx, dz] of [[0.78, 0], [-0.78, 0]]) { B.box(x + dx - 0.22, x + dx + 0.22, 0.42, 0.47, z + dz - 0.22, z + dz + 0.22); B.box(x + dx - 0.03, x + dx + 0.03, 0, 0.42, z + dz - 0.03, z + dz + 0.03); }
  if (umbrella) { B.color(0xeeeeea).cyl(x, z, 0.035, 0.78, 2.35, 5); B.color(umbrella).cone(x, z, 1.25, 2.1, 2.55, 8); }
}
function mannequin(B, x, z, cloth, dress) {
  B.color(0xe9dfcf).box(x - 0.11, x + 0.11, 1.5, 1.74, z - 0.1, z + 0.1);                 // head
  B.color(cloth).box(x - 0.22, x + 0.22, 1.0, 1.5, z - 0.13, z + 0.13);                    // torso
  if (dress) B.color(cloth, 0.85).box(x - 0.26, x + 0.26, 0.45, 1.0, z - 0.16, z + 0.16);
  else B.color(0x2a3442).box(x - 0.2, x + 0.2, 0.45, 1.0, z - 0.11, z + 0.11);
  B.color(0x8a8a86).box(x - 0.03, x + 0.03, 0.05, 0.45, z - 0.03, z + 0.03).box(x - 0.2, x + 0.2, 0, 0.05, z - 0.2, z + 0.2);
}

function dress(kind, d, B, G) {
  const H = d.height, fh = H / d.floors, span = Math.max(4, d.hw - 0.5);
  const kerb = clamp(d.kerb, 1.2, 14);
  const side = Math.min(span - 1, 5);
  const boardY = clamp(Math.min(fh + 0.9, H - 1.4), 3.6, 6);
  if (kind === 'hospital') {
    doorway(B, G, 0xdff4ff, 0xd8121c);
    boardSign(B, G, SIGN.acil, 2.6, 3.45, 0xb0101a);
    const hy = clamp(H - 3.2, 4.8, 12);
    boardSign(B, G, SIGN.hastane, Math.min(9, span * 1.4), hy, 0xf4f4f0, 0.3);
    neonLine(G, 0xff2a2a, -Math.min(span, 9), Math.min(span, 9), hy - Math.min(9, span * 1.4) / 4 - 0.45, 0.05);
    pylon(B, G, SIGN.hastane, side + 0.6, Math.min(kerb - 0.9, 3.5), 3.2, 3.3, 0xd8121c);
    const az = clamp(kerb - 1.6, 2.2, 7.5);
    ambulance(B, G, -side - 1.2, az);
    return [{ x: -side - 1.2, z: az, hx: 2.75, hz: 1.1, h: 2.6 }];
  }
  if (kind === 'food') {
    doorway(B, G, 0xffe6b0, 0xd62828);
    boardSign(B, G, SIGN.burger, 4.2, boardY + 0.5, 0xd62828);
    neonLine(G, 0xffcc1d, -2.4, 2.4, boardY + 0.5 - 1.25, 0.2);
    // striped awning over the windows either side of the door
    const ax = Math.min(span, 4.4), ya = 2.95, out = Math.min(1.7, kerb - 0.3);
    for (let i = 0, x = -ax; x < ax - 0.01; i++, x += 0.55) {
      if (Math.abs(x + 0.275) < 1.4) continue;
      B.color(i % 2 ? 0xffcc1d : 0xd62828);
      const x1 = Math.min(ax, x + 0.55);
      B._q([x, ya - 0.55, out], [x1, ya - 0.55, out], [x1, ya, 0.02], [x, ya, 0.02], 0, 0.8, 0.6);
      B._q([x1, ya - 0.55, out], [x, ya - 0.55, out], [x, ya, 0.02], [x1, ya, 0.02], 0, -0.8, -0.6);
      B.box(x, x1, ya - 0.8, ya - 0.55, out - 0.02, out);
    }
    // giant burger on a pole
    const px = Math.min(span, 5.2), pz = Math.min(kerb - 0.6, 1.2);
    B.color(0x3a3d42).box(px - 0.1, px + 0.1, 0, 4.4, pz - 0.1, pz + 0.1);
    B.color(0xe8962f).cyl(px, pz, 0.85, 4.4, 4.72, 12);
    B.color(0x6b3519).cyl(px, pz, 0.92, 4.72, 5.0, 12);
    B.color(0xffd23f).cyl(px, pz, 0.95, 5.0, 5.06, 12);
    B.color(0x5fc23a).cyl(px, pz, 0.98, 5.06, 5.14, 12);
    B.color(0xf0a43a).cyl(px, pz, 0.88, 5.14, 5.42, 12).cone(px, pz, 0.88, 5.42, 5.78, 12);
    G.color(0xffcc1d, 1.6).box(px - 0.95, px + 0.95, 4.3, 4.38, pz - 0.95, pz + 0.95);
    // terrace
    const cols = [];
    if (kerb > 3.2) {
      const tz = clamp(kerb * 0.55, 2.2, 4);
      for (const tx of [-2.9, 2.9, -5.2]) if (Math.abs(tx) < span + 1.5) { table(B, tx, tz, 0xf4f4f0, cols.length % 2 ? 0xffcc1d : 0xd62828); cols.push({ x: tx, z: tz, hx: 0.55, hz: 0.55, h: 0.8 }); }
    }
    return cols;
  }
  if (kind === 'gun') {
    doorway(B, G, 0xffcf8a, 0x1f2a1d);
    boardSign(B, G, SIGN.silah, 4.2, boardY + 0.4, 0x1f2a1d);
    neonLine(G, 0xff9f1c, -2.3, 2.3, boardY + 0.4 - 1.25, 0.2);
    for (const s of [-1, 1]) {
      const x0 = s > 0 ? 1.3 : -3.5, x1 = s > 0 ? 3.5 : -1.3;
      if (Math.abs(x1) > span + 0.5) continue;
      G.color(0x7a5a2a, 0.55).quad(x0, x1, 0.7, 2.3, 0.05, SIGN.window);
      B.color(0x1d1f22).box(x0 - 0.08, x1 + 0.08, 0.62, 0.7, 0, 0.2).box(x0 - 0.08, x1 + 0.08, 2.3, 2.38, 0, 0.2).box(x0, x1, 1.48, 1.54, 0.12, 0.17);
      for (let x = x0 + 0.1; x <= x1; x += 0.27) B.box(x - 0.025, x + 0.025, 0.7, 2.3, 0.12, 0.17);
    }
    return [];
  }
  if (kind === 'clothes') {
    doorway(B, G, 0xfff2e0, 0x121014);
    boardSign(B, G, SIGN.butik, 4.2, boardY + 0.4, 0x121014);
    neonLine(G, 0xff4fa3, -2.3, 2.3, boardY + 0.4 - 1.25, 0.2);
    const cloth = [[0xff5fae, true], [0x2f6f8f, false], [0xf0b23e, true], [0x18181b, false]];
    let k = 0;
    for (const s of [-1, 1]) {
      const x0 = s > 0 ? 1.25 : -3.75, x1 = s > 0 ? 3.75 : -1.25;
      if (Math.abs(x1) > span + 0.5) continue;
      G.color(0xffffff, 1).quad(x0, x1, 0.45, 2.45, 0.04, SIGN.window);
      B.color(0x121014).box(x0 - 0.12, x1 + 0.12, 0.3, 0.45, 0, 0.75).box(x0 - 0.12, x1 + 0.12, 2.45, 2.62, 0, 0.75)
        .box(x0 - 0.12, x0, 0.3, 2.62, 0, 0.75).box(x1, x1 + 0.12, 0.3, 2.62, 0, 0.75);
      G.color(0xff4fa3, 1.6).box(x0 - 0.12, x1 + 0.12, 2.62, 2.68, 0.68, 0.76);
      B.frame(B.ox, B.oy + 0.45, B.oz, Math.atan2(B.sn, B.cs));
      mannequin(B, x0 + 0.75, 0.35, cloth[k][0], cloth[k][1]); k++;
      mannequin(B, x1 - 0.75, 0.35, cloth[k][0], cloth[k][1]); k++;
      B.frame(B.ox, B.oy - 0.45, B.oz, Math.atan2(B.sn, B.cs));
    }
    return [];
  }
  if (kind === 'respray') { pylon(B, G, SIGN.boya, side + 1.5, clamp(kerb - 1, 1.5, 4), 4, 3.6, 0x16181d); return []; }
  if (kind === 'garage') { pylon(B, G, SIGN.tamir, side + 1.5, clamp(kerb - 1, 1.5, 4), 3.6, 3.4, 0x1f4e8c); return []; }
  if (kind === 'police') {
    const py = clamp(H - 2.6, 4.5, 10);
    boardSign(B, G, SIGN.polis, Math.min(7, span * 1.2), py, 0xf2f4f8, 0.3);
    G.color(0x2a6bff, 1.8).box(-1.6, -0.1, 2.75, 2.95, 0, 0.45); G.color(0xff2a2a, 1.8).box(0.1, 1.6, 2.75, 2.95, 0, 0.45);
    B.color(0x123a8c).box(-1.8, 1.8, 2.6, 2.75, -0.05, 0.9);
    return [];
  }
  return [];
}

export function createShopfronts(game, entries) {
  const lowEnd = isLowEnd(game.quality);
  const group = new THREE.Group();
  group.name = 'shopfronts';
  const B = new Kit(), G = new Kit();
  const doors = new Map(), colliders = [], arrows = [], rangesB = [], rangesG = [];
  for (const e of entries || []) {
    if (!e || !e.poi) continue;
    let d;
    try { d = shopDoor(game.world, e.poi); } catch (err) { continue; }
    if (!Number.isFinite(d.x) || !Number.isFinite(d.z)) continue;
    doors.set(e.poi.name, d);
    B.frame(d.x, d.y, d.z, d.yaw); G.frame(d.x, d.y, d.z, d.yaw);
    const b0 = B.triangles, g0 = G.triangles;
    let boxes = [];
    try { boxes = dress(e.kind, d, B, G) || []; } catch (err) { if (game._report) game._report('activities', 'shopfront', err); }
    // per-shop index ranges: core/culling.js draws only the span of the shops in view (drawRange)
    if (B.triangles > b0) rangesB.push(b0 * 3, (B.triangles - b0) * 3);
    if (G.triangles > g0) rangesG.push(g0 * 3, (G.triangles - g0) * 3);
    const c = Math.cos(d.yaw), s = Math.sin(d.yaw);
    for (const bx of boxes) colliders.push({ x: d.x + bx.x * c + bx.z * s, y: d.y + bx.h / 2, z: d.z - bx.x * s + bx.z * c, hx: bx.hx, hy: bx.h / 2, hz: bx.hz, yaw: d.yaw });
    if (e.kind === 'hospital' || e.kind === 'food' || e.kind === 'gun' || e.kind === 'clothes') arrows.push({ name: e.poi.name, x: d.x + d.nx * 0.95, y: d.y, z: d.z + d.nz * 0.95, state: 'open', phase: arrows.length * 0.9 });
  }
  const bodyMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const atlas = getSignAtlas(lowEnd);
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, map: atlas });
  const bg = B.build(), gg = G.build();
  const meshes = [];
  if (bg) { const m = new THREE.Mesh(bg, bodyMat); m.name = 'shopfronts-body'; m.userData.cullRanges = rangesB; m.castShadow = !!game.quality.shadows && !lowEnd; m.receiveShadow = !!game.quality.shadows; group.add(m); meshes.push(m); }
  if (gg) { const m = new THREE.Mesh(gg, glowMat); m.name = 'shopfronts-glow'; m.userData.cullRanges = rangesG; group.add(m); meshes.push(m); }
  // GTA-style door arrows
  let arrowMesh = null;
  if (arrows.length) {
    const K = new Kit();
    K.color(0xffffff).cone(0, 0, 0.26, 0.42, 0, 8).cyl(0, 0, 0.1, 0.42, 0.78, 6);
    const ag = K.build();
    const am = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: true });
    arrowMesh = new THREE.InstancedMesh(ag, am, arrows.length);
    arrowMesh.name = 'shop-door-arrows';
    arrowMesh.frustumCulled = false;
    const col = new THREE.Color();
    arrows.forEach((a, i) => arrowMesh.setColorAt(i, col.setHex(0xffd23f).multiplyScalar(1.6)));
    group.add(arrowMesh);
  }
  const bodies = [];
  const phys = game.physics;
  if (phys && !phys.isStub && typeof phys.addStaticBox === 'function') {
    for (const cb of colliders) { try { bodies.push(phys.addStaticBox({ position: [cb.x, cb.y, cb.z], halfExtents: [cb.hx, cb.hy, cb.hz], yaw: cb.yaw })); } catch (err) { /* keep going */ } }
  }
  game.scene.add(group);
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _up = new THREE.Vector3(0, 1, 0), _col = new THREE.Color();
  let t = 0, lastNight = -1;
  const api = {
    group, doors,
    stats: { triangles: (B.triangles + G.triangles) | 0, arrows: arrows.length, colliders: bodies.length },
    setArrow(name, state) {
      const i = arrows.findIndex((a) => a.name === name);
      if (i < 0 || !arrowMesh || arrows[i].state === state) return;
      arrows[i].state = state;
      arrowMesh.setColorAt(i, _col.setHex(state === 'closed' ? 0xff3b30 : 0xffd23f).multiplyScalar(1.6));
      arrowMesh.instanceColor.needsUpdate = true;
    },
    update(dt) {
      t += num(dt);
      const sky = game.sky, nu = sky && sky.uniforms && sky.uniforms.night;
      const night = nu ? clamp(num(nu.value), 0, 1) : 0;
      if (Math.abs(night - lastNight) > 0.01) { lastNight = night; glowMat.color.setScalar(1 + 0.55 * night); }
      if (!arrowMesh) return;
      for (let i = 0; i < arrows.length; i++) {
        const a = arrows[i];
        if (a.state === 'hidden') { _s.setScalar(0); _p.set(a.x, a.y - 50, a.z); } else { _s.setScalar(1); _p.set(a.x, a.y + 1.15 + Math.sin(t * 2.6 + a.phase) * 0.12, a.z); }
        _q.setFromAxisAngle(_up, t * 1.8 + a.phase);
        arrowMesh.setMatrixAt(i, _m.compose(_p, _q, _s));
      }
      arrowMesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      game.scene.remove(group);
      for (const m of meshes) m.geometry.dispose();
      if (arrowMesh) { arrowMesh.geometry.dispose(); arrowMesh.material.dispose(); arrowMesh.dispose(); }
      bodyMat.dispose(); glowMat.dispose();
      for (const b of bodies) { try { phys.removeBody(b); } catch (err) { /* gone */ } }
      bodies.length = 0;
    },
  };
  api.update(0);
  return api;
}
