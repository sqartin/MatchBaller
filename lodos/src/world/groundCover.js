// Ground cover: photographed grass tufts (the 'grass' cell of the tree atlas, world/treeModels.js) scattered on grass
// ground around the camera — forest floor, parks, verges. One InstancedMesh (crossed quads, 4 triangles per tuft) whose
// instances are re-placed when the camera has moved a few metres: a jittered grid in world space (deterministic hash, so
// tufts stay put), patchy value-noise density, only where surfaceAt() is 'grass' and off roads. Radius / spacing per
// quality (potato ≈ 150 tufts, medium ≈ 800). Created by world/props.js once the tree pack has loaded.
//
// createGroundCover(game, { material, rect: [u0, v0, du, dv], surfaceAt, heightAt, isRoad, densityAt?(x, z) → 0…1 }) →
//   { mesh, update(x, z), stats { tufts }, dispose() }
import * as THREE from 'three';

const QUAL = { potato: { R: 16, S: 2.3 }, low: { R: 20, S: 2.0 }, medium: { R: 28, S: 1.7 }, high: { R: 36, S: 1.5 }, ultra: { R: 44, S: 1.4 } };
const TINTS = [[0.78, 0.8, 0.66], [0.7, 0.76, 0.58], [0.84, 0.8, 0.6], [0.66, 0.72, 0.56], [0.86, 0.78, 0.55]];

const hash = (x, z, s) => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(s, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};
function noise(x, z) {        // value noise, ~14 m patches
  const fx = x / 14, fz = z / 14, ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
  const sx = tx * tx * (3 - 2 * tx), sz = tz * tz * (3 - 2 * tz);
  const a = hash(ix, iz, 7), b = hash(ix + 1, iz, 7), c = hash(ix, iz + 1, 7), d = hash(ix + 1, iz + 1, 7);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

function tuftGeometry(rect) {
  const [u0, v0, du, dv] = rect, W = 0.75, H = 0.42;
  const pos = [], nor = [], uv = [], td = [], idx = [];
  for (let q = 0; q < 2; q++) {
    const a = q * Math.PI / 2 + 0.3, cx = Math.cos(a), cz = Math.sin(a), b = pos.length / 3;
    for (const [x, y] of [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]]) {
      pos.push(x * W * cx, y * H - 0.04, x * W * cz); nor.push(0, 1, 0);
      uv.push(u0 + (x + 0.5) * du, v0 + y * dv); td.push(0.62 + 0.38 * y, y * 0.5, -1, -1);
    }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('tdata', new THREE.Float32BufferAttribute(td, 4));
  g.setIndex(idx); g.computeBoundingSphere();
  return g;
}

export function createGroundCover(game, o) {
  const q = QUAL[(game.quality && game.quality.name) || 'medium'] || QUAL.medium;
  const R = q.R, S = q.S, cap = Math.ceil((Math.PI * R * R) / (S * S) * 1.05) + 8;
  const geo = tuftGeometry(o.rect);
  const mesh = new THREE.InstancedMesh(geo, o.material, cap);
  mesh.name = 'prop:groundCover';
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
  mesh.count = 0; mesh.frustumCulled = true; mesh.matrixAutoUpdate = false; mesh.castShadow = false; mesh.receiveShadow = true;
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), R + 2);
  game.scene.add(mesh);
  const m4 = new THREE.Matrix4(), qt = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3(), yAx = new THREE.Vector3(0, 1, 0);
  const last = { x: 1e9, z: 1e9 };
  const stats = { tufts: 0 };
  function fill(fx, fz) {
    const arr = mesh.instanceMatrix.array, col = mesh.instanceColor.array, R2 = R * R;
    const i0 = Math.floor((fx - R) / S), i1 = Math.floor((fx + R) / S), k0 = Math.floor((fz - R) / S), k1 = Math.floor((fz + R) / S);
    let n = 0;
    for (let k = k0; k <= k1 && n < cap; k++) for (let i = i0; i <= i1 && n < cap; i++) {
      const h = hash(i, k, 1), x = (i + hash(i, k, 2)) * S, z = (k + hash(i, k, 3)) * S, dx = x - fx, dz = z - fz;
      if (dx * dx + dz * dz > R2) continue;
      const dens = o.densityAt ? o.densityAt(x, z) : 1;
      if (dens <= 0 || h > (0.2 + noise(x, z) * 0.9) * dens) continue;   // patchy, only where things grow
      if (o.surfaceAt(x, z) !== 'grass' || (o.isRoad && o.isRoad(x, z))) continue;
      const s = (0.55 + hash(i, k, 4) * 0.75) * Math.min(1, (R2 - dx * dx - dz * dz) / (R2 * 0.36));   // shrink in at the rim
      qt.setFromAxisAngle(yAx, hash(i, k, 5) * 6.283);
      m4.compose(p.set(x, o.heightAt(x, z), z), qt, sc.set(s, s * (0.8 + hash(i, k, 6) * 0.5), s));
      m4.toArray(arr, n * 16);
      const t = TINTS[(h * 997 | 0) % TINTS.length];
      col[n * 3] = t[0]; col[n * 3 + 1] = t[1]; col[n * 3 + 2] = t[2];
      n++;
    }
    mesh.count = n; mesh.visible = n > 0;
    mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true;
    mesh.boundingSphere.center.set(fx, o.heightAt(fx, fz), fz);
    stats.tufts = n; last.x = fx; last.z = fz;
  }
  return {
    mesh, stats,
    update(x, z) { const dx = x - last.x, dz = z - last.z; if (dx * dx + dz * dz > S * S * 4) fill(x, z); },
    dispose() { game.scene.remove(mesh); mesh.dispose(); geo.dispose(); },
  };
}
