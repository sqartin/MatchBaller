// Visible projectiles for gameplay/combat.js (the 'rocket' weapon, or any WEAPONS entry with a `projectile` block).
// Internal helper — callers use combat.fire(); the projectile is launched along the given direction.
//
//   createRockets(game, ctx) → { launch(owner, weapon, origin, dir) → bool, update(dt), clear(), dispose(),
//                                active (number in flight), list (pool, read-only), stats { launched, detonated } }
//   ctx = { nextInfo, emitHit, explode(position, opts) }   shared helpers owned by combat.js
//
// Flight: straight line at projectile.speed with a slight drop (projectile.gravity), one ray per frame from the previous
// to the new position (STATIC | VEHICLE | CHARACTER | PROP, the shooter and the shooter's vehicle ignored). It detonates
// on the first hit, below the terrain height, or after projectile.maxDist metres (air burst). The entity struck takes
// projectile.direct extra damage, then combat.explode(point, { radius, damage, source }) does the rest.
// Pool: POOL rockets (mesh + additive exhaust flame), created lazily and reused; a launch with the pool full detonates
// the oldest one first. Each rocket in flight owns one fx 'tire_smoke' emitter (light grey trail) (created at launch, stopped at detonation).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GROUPS } from '../core/config.js';

const POOL = 4;
const MASK = GROUPS.STATIC | GROUPS.VEHICLE | GROUPS.CHARACTER | GROUPS.PROP;
const _prev = new THREE.Vector3(), _dir = new THREE.Vector3(), _p = new THREE.Vector3(), _n = new THREE.Vector3();
const _Z = new THREE.Vector3(0, 0, 1);
const _ignore = [null, null];
const _rayOpts = { mask: MASK, ignoreBodies: _ignore };
const _emOpts = { position: new THREE.Vector3(), rate: 40, scale: 0.45, normal: new THREE.Vector3(), velocity: new THREE.Vector3() };
const _fxOpts = { position: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0), scale: 1, count: undefined };
const _expOpts = { radius: 9, damage: 400, source: null };
const _snd = { position: new THREE.Vector3(), volume: 1, pitch: 1 };

let shared = null;
function sharedAssets() {
  if (shared) return shared;
  const paint = (g, hex) => {
    const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv');
    return g;
  };
  const cyl = (r0, r1, len, z, hex, sides = 8) => paint(new THREE.CylinderGeometry(r1, r0, len, sides, 1).rotateX(Math.PI / 2).translate(0, 0, z), hex);
  const parts = [
    cyl(0.036, 0.036, 0.46, -0.05, 0x4d5636),            // motor body
    cyl(0.036, 0.05, 0.08, 0.22, 0x5e6a44),             // warhead flare
    cyl(0.05, 0.022, 0.13, 0.325, 0x5e6a44),            // ogive
    cyl(0.022, 0.006, 0.05, 0.415, 0x17191c, 6),        // fuse tip
  ];
  for (let i = 0; i < 4; i++) {
    const fin = paint(new THREE.BoxGeometry(0.004, 0.07, 0.09), 0x363d26);
    fin.translate(0, 0.06, -0.24); fin.rotateZ(i * Math.PI / 2 + Math.PI / 4);
    parts.push(fin);
  }
  const body = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  body.computeBoundingSphere();
  const flame = new THREE.ConeGeometry(0.05, 0.45, 7, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.5);
  shared = {
    body, flame,
    bodyMat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3 }),
    flameMat: new THREE.MeshBasicMaterial({ color: 0xffb050, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }),
  };
  shared.bodyMat.name = 'rocket'; shared.flameMat.name = 'rocket:flame';
  return shared;
}

export function createRockets(game, ctx) {
  const list = [];
  const stats = { launched: 0, detonated: 0 };
  let active = 0, serial = 0;

  function make() {
    const s = sharedAssets();
    const mesh = new THREE.Mesh(s.body, s.bodyMat);
    mesh.name = 'rocket'; mesh.castShadow = false; mesh.visible = false; mesh.frustumCulled = true;
    const flame = new THREE.Mesh(s.flame, s.flameMat);
    flame.name = 'rocket:flame'; flame.renderOrder = 2;
    mesh.add(flame);
    game.scene.add(mesh);
    const r = {
      active: false, owner: null, weapon: null, mesh, flame, emitter: null, serial: 0,
      position: new THREE.Vector3(), velocity: new THREE.Vector3(), travelled: 0, age: 0,
    };
    list.push(r);
    return r;
  }

  function slot() {
    let oldest = null;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (!r.active) return r;
      if (!oldest || r.serial < oldest.serial) oldest = r;
    }
    if (list.length < POOL) return make();
    detonate(oldest, oldest.position, null);
    return oldest;
  }

  function launch(owner, w, origin, dir) {
    const P = w && w.projectile;
    if (!P || !origin || !dir) return false;
    const r = slot();
    r.active = true; active++;
    r.owner = owner || null; r.weapon = w; r.serial = ++serial; r.travelled = 0; r.age = 0;
    _dir.copy(dir).normalize();
    r.position.copy(origin).addScaledVector(_dir, 0.25);
    r.velocity.copy(_dir).multiplyScalar(P.speed);
    r.mesh.position.copy(r.position);
    r.mesh.quaternion.setFromUnitVectors(_Z, _dir);
    r.mesh.visible = true;
    const fx = game.fx;
    if (fx && !fx.isStub && typeof fx.emitter === 'function') {
      _emOpts.position.copy(r.position).addScaledVector(_dir, -0.45);
      _emOpts.normal.copy(_dir).negate();
      _emOpts.velocity.set(0, 0, 0);
      try { r.emitter = fx.emitter('tire_smoke', _emOpts) || null; } catch (err) { r.emitter = null; }
    }
    const audio = game.audio;
    if (audio && !audio.isStub) {
      _snd.position.copy(r.position).addScaledVector(_dir, 12); _snd.volume = 0.9; _snd.pitch = 0.96 + game.rng.next() * 0.08;
      audio.play('rocket_whoosh', _snd);
    }
    stats.launched++;
    return true;
  }

  function detonate(r, point, entity) {
    if (!r.active) return;
    r.active = false; active--;
    r.mesh.visible = false;
    if (r.emitter) { try { r.emitter.stop(); } catch (err) { /* ignore */ } r.emitter = null; }
    const P = r.weapon.projectile, owner = r.owner;
    r.owner = null;
    stats.detonated++;
    _p.copy(point);
    if (entity && P.direct > 0 && typeof entity.takeDamage === 'function' && entity.alive !== false) {
      _n.copy(r.velocity).normalize();
      const info = ctx.nextInfo(owner, 'explosion', _p, _n, r.weapon.id);
      let dealt = entity.takeDamage(P.direct, info);
      if (typeof dealt !== 'number' || !isFinite(dealt)) dealt = P.direct;
      if (dealt > 0) ctx.emitHit(owner, entity, dealt, _p, false, r.weapon.id);
    }
    _expOpts.radius = P.radius; _expOpts.damage = P.damage; _expOpts.source = owner;
    ctx.explode(_p, _expOpts);
    _expOpts.source = null;
  }

  function groundAt(x, z) {
    const w = game.world;
    const y = w && !w.isStub && typeof w.heightAt === 'function' ? w.heightAt(x, z) : -Infinity;
    return typeof y === 'number' && isFinite(y) ? y : -Infinity;
  }

  function update(dt) {
    if (active === 0 || !(dt > 0)) return;
    const physics = game.physics, hasPhys = physics && !physics.isStub && typeof physics.raycast === 'function';
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (!r.active) continue;
      const P = r.weapon.projectile;
      r.age += dt;
      _prev.copy(r.position);
      r.velocity.y -= P.gravity * dt;
      r.position.addScaledVector(r.velocity, dt);
      const step = r.position.distanceTo(_prev);
      r.travelled += step;
      // collision along this frame's path
      if (hasPhys) {
        const o = r.owner;
        _ignore[0] = (o && o.body) || null;
        _ignore[1] = (o && o.vehicle && o.vehicle.body) || null;
        const hit = physics.raycast(_prev, r.position, _rayOpts);
        _ignore[0] = null; _ignore[1] = null;
        if (hit) {
          const ent = hit.entity;
          _dir.copy(r.velocity).normalize();
          _p.copy(hit.point).addScaledVector(_dir, -0.2);
          detonate(r, _p, ent);
          continue;
        }
      }
      const gy = groundAt(r.position.x, r.position.z);
      if (r.position.y < gy + 0.05) { _p.set(r.position.x, gy + 0.2, r.position.z); detonate(r, _p, null); continue; }
      if (r.travelled >= P.maxDist || r.age > 12) { detonate(r, r.position, null); continue; }
      // visuals
      _dir.copy(r.velocity).normalize();
      r.mesh.position.copy(r.position);
      r.mesh.quaternion.setFromUnitVectors(_Z, _dir);
      const k = 0.8 + Math.sin(r.age * 91 + i) * 0.15 + Math.sin(r.age * 37) * 0.1;
      r.flame.scale.set(k, k, 0.7 + k * 0.6);
      if (r.emitter) { r.emitter.position.copy(r.position).addScaledVector(_dir, -0.45); r.emitter.normal.copy(_dir).negate(); }
    }
  }

  function clear() {
    for (const r of list) {
      if (!r.active) continue;
      r.active = false; r.owner = null; r.mesh.visible = false;
      if (r.emitter) { try { r.emitter.stop(); } catch (err) { /* ignore */ } r.emitter = null; }
    }
    active = 0;
  }

  function dispose() {
    clear();
    for (const r of list) r.mesh.removeFromParent();
    list.length = 0;
    if (shared) { shared.body.dispose(); shared.flame.dispose(); shared.bodyMat.dispose(); shared.flameMat.dispose(); shared = null; }
  }

  return { launch, update, clear, dispose, list, stats, get active() { return active; } };
}

/**
 * Direction from `origin` that leads a target moving at `velocity` for a projectile of `speed` m/s dropping at
 * `gravity` m/s² (3 fixed-point iterations; plenty for cars / the helicopter). Writes the unit vector into `out`.
 */
export function leadDirection(origin, targetPos, velocity, speed, gravity, out) {
  let t = targetPos.distanceTo(origin) / Math.max(1, speed);
  const vx = velocity ? velocity.x || 0 : 0, vy = velocity ? velocity.y || 0 : 0, vz = velocity ? velocity.z || 0 : 0;
  for (let i = 0; i < 3; i++) {
    out.set(targetPos.x + vx * t, targetPos.y + vy * t, targetPos.z + vz * t);
    t = out.distanceTo(origin) / Math.max(1, speed);
  }
  out.y += 0.5 * (gravity || 0) * t * t;
  out.sub(origin);
  const l = out.length();
  if (l > 1e-6) out.multiplyScalar(1 / l); else out.set(0, 0, 1);
  return out;
}
