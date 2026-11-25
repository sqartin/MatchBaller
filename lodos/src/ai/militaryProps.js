// militaryProps — base data normalisation + the few meshes ai/military.js owns (alarm beacons, weapons crate).
//
//   normalizeBase(raw, heightAt) → base | null
//     raw = layout.militaryBases[i] = { polygon: [[x, z]] | [{x, z}], gate: {x, z, yaw?, width?} | [x, z],
//       spawnPoints?: [{x, z, yaw?, kind?}] | [[x, z]], helipad?: {x, z}, motorPool?: {x, z, yaw?, w?, d?, slots?: [...]},
//       towers? / watchtowers?: [{x, z, height?}], crate? / armory?: {x, z} }   (everything but polygon is optional)
//     base = { xs, zs (Float64Array polygon), n, cx, cz (centroid), minX, maxX, minZ, maxZ, radius,
//       gate { x, z, yaw (facing OUT of the base), ox, oz (outward unit), sx, sz (side unit), width },
//       posts [{ x, z, yaw, kind }] (guard posts inside), loop [{ x, z }] (patrol loop inside),
//       helipad { x, z } | null, slots [{ x, z, yaw }] ×3 (jeep, truck, tank), crate { x, z, yaw }, beacons [{ x, z, y }] }
//   pointInBase(base, x, z) → bool          distToBase(base, x, z) → metres to the polygon (0 inside)
//   createBaseProps(game, base) → { group, setAlarm(on), update(dt), setVisible(bool), dispose() }
//     2 draw calls of beacons (instanced pole + lamp; lamps flash red while the alarm runs) + 1 crate mesh with a
//     static physics box. Built once per base on first activation; hidden while the base is dormant.
import * as THREE from 'three';

const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
function pt(v) {
  if (!v) return null;
  if (Array.isArray(v)) return Number.isFinite(v[0]) && Number.isFinite(v[v.length - 1]) ? { x: v[0], z: v[v.length - 1], yaw: num(v[2], NaN), kind: '' } : null;
  if (Number.isFinite(v.x) && Number.isFinite(v.z)) return { x: v.x, z: v.z, yaw: num(v.yaw, NaN), kind: String(v.kind || v.type || '') };
  return null;
}

export function pointInBase(b, x, z) {
  if (!b || x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return false;
  const xs = b.xs, zs = b.zs, n = b.n;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    if ((zs[i] > z) !== (zs[j] > z) && x < (xs[j] - xs[i]) * (z - zs[i]) / (zs[j] - zs[i]) + xs[i]) inside = !inside;
  }
  return inside;
}

export function distToBase(b, x, z) {
  if (!b) return Infinity;
  if (pointInBase(b, x, z)) return 0;
  const xs = b.xs, zs = b.zs, n = b.n;
  let best = Infinity;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = xs[j], az = zs[j], ex = xs[i] - ax, ez = zs[i] - az;
    const l2 = ex * ex + ez * ez || 1;
    let t = ((x - ax) * ex + (z - az) * ez) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = x - (ax + ex * t), dz = z - (az + ez * t), d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/** Move (x, z) toward the centroid until it is inside (shrink factor k first). */
function inward(b, x, z, k) {
  let px = b.cx + (x - b.cx) * k, pz = b.cz + (z - b.cz) * k;
  for (let i = 0; i < 6 && !pointInBase(b, px, pz); i++) { px = b.cx + (px - b.cx) * 0.7; pz = b.cz + (pz - b.cz) * 0.7; }
  return pointInBase(b, px, pz) ? { x: px, z: pz } : { x: b.cx, z: b.cz };
}

export function normalizeBase(raw) {
  if (!raw || !Array.isArray(raw.polygon) || raw.polygon.length < 3) return null;
  const pts = [];
  for (const v of raw.polygon) { const p = pt(v); if (p) pts.push(p); }
  if (pts.length < 3) return null;
  const n = pts.length, xs = new Float64Array(n), zs = new Float64Array(n);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, a2 = 0, cx = 0, cz = 0;
  for (let i = 0; i < n; i++) {
    xs[i] = pts[i].x; zs[i] = pts[i].z;
    if (xs[i] < minX) minX = xs[i]; if (xs[i] > maxX) maxX = xs[i];
    if (zs[i] < minZ) minZ = zs[i]; if (zs[i] > maxZ) maxZ = zs[i];
  }
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const c = xs[j] * zs[i] - xs[i] * zs[j];
    a2 += c; cx += (xs[j] + xs[i]) * c; cz += (zs[j] + zs[i]) * c;
  }
  if (Math.abs(a2) > 1e-6) { cx /= 3 * a2; cz /= 3 * a2; } else { cx = (minX + maxX) / 2; cz = (minZ + maxZ) / 2; }
  const b = { raw, xs, zs, n, cx, cz, minX, maxX, minZ, maxZ, radius: 0, gate: null, posts: [], loop: [], helipad: null, slots: [], crate: null, beacons: [] };
  if (!pointInBase(b, cx, cz)) { b.cx = (minX + maxX) / 2; b.cz = (minZ + maxZ) / 2; }
  for (let i = 0; i < n; i++) b.radius = Math.max(b.radius, Math.hypot(xs[i] - b.cx, zs[i] - b.cz));

  // gate: outward direction = away from the centroid (whatever the data's yaw convention)
  let g = pt(raw.gate);
  if (!g) { let k = 0, bd = Infinity; for (let i = 0; i < n; i++) { const d = Math.hypot(xs[i] - b.cx, zs[i] - b.cz); if (d < bd) { bd = d; k = i; } } g = { x: (xs[k] + xs[(k + 1) % n]) / 2, z: (zs[k] + zs[(k + 1) % n]) / 2 }; }
  let ox = g.x - b.cx, oz = g.z - b.cz;
  const ol = Math.hypot(ox, oz) || 1; ox /= ol; oz /= ol;
  b.gate = { x: g.x, z: g.z, yaw: Math.atan2(ox, oz), ox, oz, sx: -oz, sz: ox, width: num(raw.gate && raw.gate.width, 8) };

  // guard posts: the data's spawn points / towers, else spots inside the corners
  const posts = [];
  const towers = raw.watchtowers || raw.towers;
  if (Array.isArray(towers)) for (const t of towers) { const p = pt(t); if (p) posts.push({ x: p.x, z: p.z, yaw: NaN, kind: 'tower' }); }
  if (Array.isArray(raw.spawnPoints)) for (const s of raw.spawnPoints) { const p = pt(s); if (p) posts.push(p); }
  if (!posts.length) for (let i = 0; i < n; i++) { const p = inward(b, xs[i], zs[i], 0.8); posts.push({ x: p.x, z: p.z, yaw: NaN, kind: 'corner' }); }
  for (const p of posts) {
    if (!pointInBase(b, p.x, p.z)) { const q = inward(b, p.x, p.z, 0.92); p.x = q.x; p.z = q.z; }
    // face outwards (towards the fence) unless the data says otherwise
    if (!Number.isFinite(p.yaw)) p.yaw = Math.atan2(p.x - b.cx, p.z - b.cz);
  }
  b.posts = posts;
  // patrol loop: the polygon pulled 25 % towards the centre (≤ 8 points)
  const step = Math.max(1, Math.ceil(n / 8));
  for (let i = 0; i < n; i += step) b.loop.push(inward(b, xs[i], zs[i], 0.72));
  if (b.loop.length < 2) { b.loop.push({ x: b.cx + 10, z: b.cz }, { x: b.cx - 10, z: b.cz }); }

  const h = pt(raw.helipad);
  b.helipad = h ? { x: h.x, z: h.z } : null;
  // motor pool: three parking slots (jeep, truck, tank) side by side
  const mp = raw.motorPool;
  if (mp && Array.isArray(mp.slots) && mp.slots.length >= 3) {
    for (let i = 0; i < 3; i++) { const s = pt(mp.slots[i]); if (s) b.slots.push({ x: s.x, z: s.z, yaw: Number.isFinite(s.yaw) ? s.yaw : num(mp.yaw) }); }
  }
  if (b.slots.length < 3) {
    b.slots.length = 0;
    const m = pt(mp) || inward(b, b.cx - b.gate.ox * b.radius * 0.4 + b.gate.sx * b.radius * 0.3, b.cz - b.gate.oz * b.radius * 0.4 + b.gate.sz * b.radius * 0.3, 1);
    const yaw = mp && Number.isFinite(mp.yaw) ? mp.yaw : b.gate.yaw;
    const lx = Math.cos(yaw), lz = -Math.sin(yaw);
    const offs = [-7, 0, 8];
    for (let i = 0; i < 3; i++) b.slots.push({ x: m.x + lx * offs[i], z: m.z + lz * offs[i], yaw });
  }
  // weapons crate: the data's armory / crate, else between the centre and the helipad (or just off the centre)
  const c = pt(raw.crate) || pt(raw.armory);
  if (c) b.crate = { x: c.x, z: c.z, yaw: num(c.yaw) };
  else {
    const tx = b.helipad ? (b.cx + b.helipad.x) / 2 : b.cx - b.gate.sx * 9, tz = b.helipad ? (b.cz + b.helipad.z) / 2 : b.cz - b.gate.sz * 9;
    const q = inward(b, tx, tz, 1);
    b.crate = { x: q.x, z: q.z, yaw: b.gate.yaw };
  }
  // alarm beacons: both gate posts + up to four polygon corners
  const gw = b.gate.width / 2 + 1.2;
  b.beacons.push({ x: g.x + b.gate.sx * gw, z: g.z + b.gate.sz * gw, y: 4.2 }, { x: g.x - b.gate.sx * gw, z: g.z - b.gate.sz * gw, y: 4.2 });
  const cstep = Math.max(1, Math.floor(n / 4));
  for (let i = 0, k = 0; i < n && k < 4; i += cstep, k++) { const q = inward(b, xs[i], zs[i], 0.97); b.beacons.push({ x: q.x, z: q.z, y: 6 }); }
  return b;
}

// ------------------------------------------------------------------------------------------------ meshes
let shared = null;
function getShared() {
  if (shared) return shared;
  const pole = new THREE.CylinderGeometry(0.09, 0.12, 1, 6).translate(0, 0.5, 0);
  const lamp = new THREE.CylinderGeometry(0.22, 0.26, 0.42, 10);
  // crate: olive box + darker lid band + stencil stripe (vertex colours, one mesh)
  const parts = [];
  const add = (g, hex) => {
    g = g.index ? g.toNonIndexed() : g;
    const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv'); parts.push(g);
  };
  add(new THREE.BoxGeometry(1.8, 0.8, 1.0).translate(0, 0.45, 0), 0x4b5534);
  add(new THREE.BoxGeometry(1.86, 0.12, 1.06).translate(0, 0.86, 0), 0x363d26);
  add(new THREE.BoxGeometry(1.84, 0.06, 1.04).translate(0, 0.25, 0), 0x363d26);
  add(new THREE.BoxGeometry(0.9, 0.18, 0.02).translate(0, 0.55, 0.51), 0xd8c25a);      // stencil band
  add(new THREE.BoxGeometry(0.9, 0.18, 0.02).translate(0, 0.55, -0.51), 0xd8c25a);
  for (const sx of [-0.75, 0.75]) add(new THREE.BoxGeometry(0.1, 0.1, 1.08).translate(sx, 0.05, 0), 0x2a2a24);   // skids
  let count = 0; for (const g of parts) count += g.attributes.position.count;
  const crate = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'color']) {
    const arr = new Float32Array(count * 3); let o = 0;
    for (const g of parts) { arr.set(g.attributes[name].array, o); o += g.attributes[name].array.length; }
    crate.setAttribute(name, new THREE.BufferAttribute(arr, 3));
  }
  crate.computeBoundingSphere();
  shared = {
    pole, lamp, crate,
    poleMat: new THREE.MeshStandardMaterial({ color: 0x3a3f35, roughness: 0.7, metalness: 0.4 }),
    crateMat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05 }),
  };
  return shared;
}

const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
const LAMP_OFF = new THREE.Color(0x3a0806), LAMP_ON = new THREE.Color(0xff2a14);

export function createBaseProps(game, base, heightAt) {
  const S = getShared();
  const group = new THREE.Group(); group.name = 'military:props';
  const nb = base.beacons.length;
  const poles = new THREE.InstancedMesh(S.pole, S.poleMat, nb);
  const lampMat = new THREE.MeshBasicMaterial({ color: LAMP_OFF.clone() });
  const lamps = new THREE.InstancedMesh(S.lamp, lampMat, nb);
  poles.castShadow = true;
  for (let i = 0; i < nb; i++) {
    const b = base.beacons[i], gy = heightAt(b.x, b.z);
    _p.set(b.x, gy, b.z); _s.set(1, b.y, 1); _m.compose(_p, _q.identity(), _s); poles.setMatrixAt(i, _m);
    _p.set(b.x, gy + b.y + 0.2, b.z); _s.set(1, 1, 1); _m.compose(_p, _q, _s); lamps.setMatrixAt(i, _m);
  }
  poles.computeBoundingSphere(); lamps.computeBoundingSphere();
  const crate = new THREE.Mesh(S.crate, S.crateMat);
  const cr = base.crate, cy = heightAt(cr.x, cr.z);
  crate.position.set(cr.x, cy, cr.z); crate.rotation.y = cr.yaw; crate.castShadow = true; crate.receiveShadow = true;
  group.add(poles, lamps, crate);
  game.scene.add(group);
  let body = null;
  const ph = game.physics;
  if (ph && !ph.isStub && typeof ph.addStaticBox === 'function') {
    try { body = ph.addStaticBox({ position: [cr.x, cy + 0.45, cr.z], halfExtents: [0.93, 0.47, 0.53], yaw: cr.yaw }); } catch (err) { body = null; }
  }
  let alarm = false, t = 0, disposed = false;
  return {
    group, crate, lamps,
    setAlarm(on) {
      alarm = !!on;
      if (!alarm) lampMat.color.copy(LAMP_OFF);
    },
    setVisible(v) { group.visible = !!v; },
    update(dt) {
      if (!alarm || !group.visible) return;
      t += dt;
      // rotating-beacon look: a sharp double flash every 0.8 s
      const ph2 = (t % 0.8) / 0.8;
      const k = ph2 < 0.12 || (ph2 > 0.24 && ph2 < 0.34) ? 1 : 0.08;
      lampMat.color.copy(LAMP_OFF).lerp(LAMP_ON, k);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      game.scene.remove(group);
      poles.dispose(); lamps.dispose(); lampMat.dispose();
      if (body && ph && typeof ph.removeBody === 'function') { try { ph.removeBody(body); } catch (err) { /* gone */ } }
    },
  };
}

