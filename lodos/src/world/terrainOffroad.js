// Belgrad Ormanı for terrain.js (wave 3): the OFF-ROAD PARKURU relief mesh (layout.relief, layoutForest.js), its
// physics heightfields, the forest walking trails, and the small decor that needs its own meshes (the muddy stream
// surface, the "OFF-ROAD PARKURU" signs).
//
// API
//   buildOffroad(layout, b /* terrainBuild builder */)       relief triangles (same diagonal as layout.relief.heightAt and
//                                                           the cannon heightfield) into the regular 200 m terrain chunks,
//                                                           grass / dirt / rock / mud layers blended per vertex
//   buildForestTrails(layout, b)                            2.4 m dirt strips along layout.forest.trails (flat ground only)
//   offroadColliders(layout) → [{ hf: { data, es, px, pz }, x, y, z, r }]   one heightfield per 64 m chunk (descriptors
//                                                           for world.streaming.colliders.add, or makeHeightfieldBody directly)
//   makeHeightfieldBody(physics, desc) → CANNON.Body        static Heightfield rotated into the world (local z = world y);
//                                                           its shape gets a real world AABB (cannon's is infinite, which
//                                                           would put it in physics.js' "big statics" list and in every
//                                                           wheel-ray candidate list)
//   createOffroadDecor(game, layout) → { group, colliders: [box desc], update(camPos), dispose() }
import * as THREE from 'three';
import { M } from './terrainBuild.js';
import { LAYER as L, tintOf } from './terrainMaterial.js';
import { SURF } from './layoutForest.js';

const CH = 16;                         // heightfield chunk: 16 × 16 cells (64 m at 4 m)
const LAYER_OF = [L.grass, L.dirt, L.rock, L.dirt];
const TINT_OF = [tintOf(L.grass, 104, 124, 62), tintOf(L.dirt, 128, 106, 84), tintOf(L.rock, 132, 126, 112), tintOf(L.dirt, 70, 56, 42)];
const WET_OF = [0.3, 0.35, 0.4, 0.95];

export function buildOffroad(layout, b) {
  const R = layout.relief; if (!R) return 0;
  const m = R.meta, N = m.nx, S = m.step, Hs = R.heights, T = R.surf;
  const cache = new Map();
  const mat = (sa, sb) => {
    const k = sa * 8 + sb; let r = cache.get(k);
    if (!r) { r = M(LAYER_OF[sa], { lb: LAYER_OF[sb], bias: 3, tint: TINT_OF[sa], wet: WET_OF[sa] }); cache.set(k, r); }
    return r;
  };
  const P = new Array(N * m.nz), NR = new Array(N * m.nz);
  const h = (i, j) => Hs[(j < 0 ? 0 : j >= m.nz ? m.nz - 1 : j) * N + (i < 0 ? 0 : i >= N ? N - 1 : i)];
  for (let j = 0; j < m.nz; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i;
    P[k] = [m.x0 + i * S, Hs[k], m.z0 + j * S];
    const gx = (h(i + 1, j) - h(i - 1, j)) / (2 * S), gz = (h(i, j + 1) - h(i, j - 1)) / (2 * S), l = Math.hypot(gx, 1, gz);
    NR[k] = [-gx / l, 1 / l, -gz / l];
  }
  const FL = [3, 3, 3], UP = [0, 1, 0];
  let tris = 0;
  const E = [0, 0, 0];
  const tri = (ka, kb, kc) => {
    // mud is only its own (dark, wet) material where all three corners are mud — elsewhere it blends as dirt
    const allMud = T[ka] === SURF.mud && T[kb] === SURF.mud && T[kc] === SURF.mud;
    E[0] = T[ka]; E[1] = T[kb]; E[2] = T[kc];
    if (!allMud) for (let q = 0; q < 3; q++) if (E[q] === SURF.mud) E[q] = SURF.dirt;
    const la = E[0], lb = E[1] !== la ? E[1] : E[2];
    const mixes = lb === la ? null : [0, E[1] === la ? 0 : 255, E[2] === la ? 0 : 255];
    b.tri(P[ka], P[kb], P[kc], mat(la, lb), UP, mixes, [NR[ka], NR[kb], NR[kc]], FL);
    tris++;
  };
  for (let j = 0; j + 1 < m.nz; j++) for (let i = 0; i + 1 < N; i++) {
    const k00 = j * N + i, k10 = k00 + 1, k01 = k00 + N, k11 = k01 + 1;
    tri(k00, k01, k11); tri(k00, k11, k10);
  }
  return tris;
}

export function buildForestTrails(layout, b) {
  const F = layout.forest, R = layout.relief; if (!F) return;
  const m = M(L.dirt, { bias: 2, tint: tintOf(L.dirt, 142, 118, 90), wet: 0.35 });
  const W = 1.2, Y = 0.004;
  const free = (x, z) => !(R && R.inside(x, z)) && !layout.isRoad(x, z) && !layout.isWater(x, z) && Math.abs(layout.heightAt(x, z)) < 0.01;
  for (const pts of F.trails) {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1], len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(len / 12));
      const dx = (bx - ax) / len, dz = (bz - az) / len, px = -dz * W, pz = dx * W;
      for (let s = 0; s < n; s++) {
        const x0 = ax + (bx - ax) * s / n, z0 = az + (bz - az) * s / n, x1 = ax + (bx - ax) * (s + 1) / n, z1 = az + (bz - az) * (s + 1) / n;
        if (!free(x0, z0) || !free(x1, z1) || !free((x0 + x1) / 2, (z0 + z1) / 2)) continue;
        b.quad([x0 - px, Y, z0 - pz], [x1 - px, Y, z1 - pz], [x1 + px, Y, z1 + pz], [x0 + px, Y, z0 + pz], m);
      }
      if (i > 0 && free(ax, az)) {                       // round joint over the mitre gap
        const ring = []; for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; ring.push([ax + Math.cos(a) * W, Y, az + Math.sin(a) * W]); }
        b.fan([ax, Y, az], ring, m, true);
      }
    }
  }
}

export function offroadColliders(layout) {
  const R = layout.relief; if (!R) return [];
  const m = R.meta, N = m.nx, S = m.step, out = [];
  for (let j0 = 0; j0 < m.nz - 1; j0 += CH) for (let i0 = 0; i0 < N - 1; i0 += CH) {
    // always CH × CH cells: cannon-es' Ray._intersectHeightfield clamps BOTH indices to data.length (square fields
    // only) — the chunks past the relief edge are padded with the flat ground (y = 0) instead
    const i1 = i0 + CH, j1 = j0 + CH;
    const data = [];
    let lo = Infinity, hi = -Infinity;
    for (let xi = 0; xi <= CH; xi++) {
      const col = [];
      for (let yi = 0; yi <= CH; yi++) {
        const i = i0 + xi, j = j1 - yi, v = i < N && j < m.nz ? R.heights[j * N + i] : 0;
        col.push(v); if (v < lo) lo = v; if (v > hi) hi = v;
      }
      data.push(col);
    }
    const px = m.x0 + i0 * S, pz = m.z0 + j1 * S, wx = (i1 - i0) * S, wz = (j1 - j0) * S;
    out.push({ hf: { data, es: S, px, pz }, x: px + wx / 2, y: (lo + hi) / 2, z: pz - wz / 2, r: Math.hypot(wx, wz) / 2 });
  }
  return out;
}

export function makeHeightfieldBody(physics, d) {
  const C = physics.CANNON, h = d.hf;
  const shape = new C.Heightfield(h.data, { elementSize: h.es });
  const lx = (h.data.length - 1) * h.es, ly = (h.data[0].length - 1) * h.es;
  // fixed orientation (−90° about X: local x → world x, local y → world −z, local z → world y), pos = body position
  shape.calculateWorldAABB = (pos, quat, min, max) => { min.set(pos.x, pos.y + shape.minValue - 0.2, pos.z - ly); max.set(pos.x + lx, pos.y + shape.maxValue + 0.2, pos.z); };
  const body = new C.Body({ mass: 0, type: C.Body.STATIC, material: physics.materials.ground });
  body.addShape(shape);
  body.position.set(h.px, 0, h.pz);
  body.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  body.collisionFilterGroup = physics.groups.STATIC;
  body.collisionFilterMask = physics.masks.STATIC;
  return physics.addBody(body);
}

/** "OFF-ROAD PARKURU" board texture (brown forest-service sign, white lettering). */
function signTexture(sub) {
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 200;
  const c = cv.getContext('2d');
  c.fillStyle = '#5b3a1e'; c.fillRect(0, 0, 512, 200);
  c.strokeStyle = '#f1e6cf'; c.lineWidth = 8; c.strokeRect(12, 12, 488, 176);
  c.fillStyle = '#f6efdd'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = 'bold 62px sans-serif'; c.fillText('OFF-ROAD', 256, 66);
  c.font = 'bold 46px sans-serif'; c.fillText('PARKURU', 256, 118);
  c.font = '26px sans-serif'; c.fillText(sub, 256, 162);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

export function createOffroadDecor(game, layout) {
  const R = layout.relief;
  const group = new THREE.Group(); group.name = 'offroadDecor';
  const disposables = [], colliders = [], items = [];
  if (!R || typeof document === 'undefined') return { group, colliders, update() {}, dispose() {} };
  const m = R.meta;
  // ---- muddy stream surface: a strip along the channel, never above its lower bank
  {
    const pos = [], idx = [], HW = 3.2;
    const pts = m.stream;
    for (let k = 0; k < pts.length; k++) {
      const [x, z] = pts[k], q = pts[Math.min(k + 1, pts.length - 1)], p = pts[Math.max(k - 1, 0)];
      let dx = q[0] - p[0], dz = q[1] - p[1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      const lx = x + dz * HW, lz = z - dx * HW, rx = x - dz * HW, rz = z + dx * HW;
      const y = Math.min(R.heightAt(x, z) + 0.42, R.heightAt(lx, lz) - 0.03, R.heightAt(rx, rz) - 0.03);
      pos.push(lx, y, lz, rx, y, rz);
      if (k) { const a = (k - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }     // (up-facing winding)
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const mat = new THREE.MeshPhongMaterial({ color: 0x6e5a3c, specular: 0x8a8a80, shininess: 90, transparent: true, opacity: 0.82, depthWrite: false });
    const mesh = new THREE.Mesh(g, mat); mesh.name = 'offroad:stream'; mesh.renderOrder = 1; mesh.receiveShadow = true;
    g.computeBoundingSphere();
    disposables.push(g, mat);
    group.add(mesh); items.push({ obj: mesh, x: g.boundingSphere.center.x, z: g.boundingSphere.center.z, r: g.boundingSphere.radius });
  }
  // ---- signs: two posts + a board (text on the front = local +Z)
  {
    const wood = new THREE.MeshLambertMaterial({ color: 0x4a3120 });
    const texMain = signTexture('Belgrad Ormanı · 400 m'), texPark = signTexture('4×4 araçlar · dikkatli sürün');
    const front = [new THREE.MeshLambertMaterial({ map: texMain }), new THREE.MeshLambertMaterial({ map: texPark })];
    const board = new THREE.BoxGeometry(3.2, 1.25, 0.1), post = new THREE.BoxGeometry(0.14, 2.9, 0.14);
    disposables.push(wood, texMain, texPark, ...front, board, post);
    for (const s of m.signs) {
      const y0 = layout.heightAt(s.x, s.z), gS = new THREE.Group();
      gS.position.set(s.x, y0, s.z); gS.rotation.y = s.yaw;
      const mats = [wood, wood, wood, wood, s.main ? front[0] : front[1], wood];
      const bd = new THREE.Mesh(board, mats); bd.position.y = 2.25; bd.castShadow = true; gS.add(bd);
      for (const sx of [-1.3, 1.3]) { const p = new THREE.Mesh(post, wood); p.position.set(sx, 1.45, -0.09); p.castShadow = true; gS.add(p); }
      gS.updateMatrixWorld(true);
      group.add(gS); items.push({ obj: gS, x: s.x, z: s.z, r: 3 });
      const c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
      for (const sx of [-1.3, 1.3]) colliders.push({ x: s.x + sx * c, y: y0 + 1.45, z: s.z - sx * sn, hx: 0.09, hy: 1.45, hz: 0.09, yaw: s.yaw });
    }
  }
  return {
    group, colliders,
    /** Distance visibility (the decor is small: hidden beyond 260 m / the draw distance). */
    update(cam) {
      const far = Math.min(260, ((game.quality && game.quality.drawDistance) || 480));
      for (const it of items) { const dx = it.x - cam.x, dz = it.z - cam.z, r = far + it.r; it.obj.visible = dx * dx + dz * dz < r * r; }
    },
    dispose() { if (group.parent) group.parent.remove(group); for (const d of disposables) d.dispose(); },
  };
}
