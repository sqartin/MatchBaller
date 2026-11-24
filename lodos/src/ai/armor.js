// armor — helpers for the police module (ai/police.js): damage shields for police units and the tank rig.
//
//   shield(entity, { bullet?=1, explosion?=1, crash?=1, other?=1, seatedBullet? }) wraps entity.takeDamage on the
//       instance: damage whose source is the police (friendly fire: stray bullets, a team-mate's car, a tank shell) is
//       ignored, the rest is scaled per damage type. seatedBullet: multiplier for bullets while the entity sits in a
//       vehicle (tank crew). unshield(entity) restores the class method. Idempotent.
//   armorExplode(vehicle, minShare) makes vehicle.explode() a no-op while health > maxHealth·minShare (a chain blast
//       next to the tank cannot detonate it outright).
//   isPoliceSource(src) → bool
//   createTankRig(game, vehicle, gunner) → rig — turret aiming + main gun for a 'tank' vehicle:
//       rig.target (entity|null), rig.engage (bool), rig.update(dt) each frame, rig.dispose().
//       rig.stats { shots, hits }, rig.reload (s), rig.aimError (rad), rig.los (clear line to the target). Shells are pooled (3 per rig): a lit slug flies
//       at SHELL_SPEED with a little drop, ray-cast per frame; impact → combat.explode (radius 6.5, damage 210, source =
//       gunner, so the police are never blamed on the player and other police units ignore it).
//       Fires only with the barrel on target, no building between muzzle and target, 12–125 m away, every RELOAD s.
//       Feedback: muzzle flash / smoke, 'explosion' one-shot pitched down as the gun report, camera shake nearby,
//       hull recoil impulse, barrel recoil animation.
import * as THREE from 'three';
import { GROUPS } from '../core/config.js';

const SHELL_SPEED = 85, SHELL_DROP = 4, SHELL_LIFE = 2.4, RELOAD = 4.6;
const TRAVERSE = 1.1, ELEVATE = 0.6, AIM_TOL = 0.09, MIN_RANGE = 12, MAX_RANGE = 125;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const real = (s) => !!s && !s.isStub;
const wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };

export function isPoliceSource(src) {
  if (!src) return false;
  if (src.team === 'police' || src.__police) return true;
  return !!(src.kind === 'vehicle' && src.team === 'police' && !src.isPlayerVehicle);
}

export function shield(e, opts = {}) {
  if (!e || typeof e.takeDamage !== 'function' || e.__polShield) return;
  const own = Object.prototype.hasOwnProperty.call(e, 'takeDamage');
  const orig = e.takeDamage;
  const m = { bullet: num(opts.bullet, 1), explosion: num(opts.explosion, 1), vehicle: num(opts.crash, 1), other: num(opts.other, 1), seated: opts.seatedBullet };
  e.__polShield = { orig, own, m };
  e.takeDamage = function polShieldDamage(amount, info) {
    const src = info && info.source;
    if (src && src !== e && isPoliceSource(src)) {
      // a police car hitting a cop on foot still knocks him over, but does not hurt him
      return 0;
    }
    const t = info && info.type;
    let k = t === 'bullet' ? m.bullet : t === 'explosion' ? m.explosion : t === 'vehicle' ? m.vehicle : m.other;
    if (t === 'bullet' && m.seated !== undefined && e.vehicle) k = m.seated;
    if (!(k > 0)) return 0;
    return orig.call(e, amount * k, info);
  };
}
export function unshield(e) {
  const s = e && e.__polShield;
  if (!s) return;
  if (s.own) e.takeDamage = s.orig; else delete e.takeDamage;
  delete e.__polShield;
  if (e.__polExplode) { if (e.__polExplode.own) e.explode = e.__polExplode.orig; else delete e.explode; delete e.__polExplode; }
}
export function armorExplode(v, minShare) {
  if (!v || typeof v.explode !== 'function' || v.__polExplode) return;
  const own = Object.prototype.hasOwnProperty.call(v, 'explode');
  const orig = v.explode;
  v.__polExplode = { orig, own };
  v.explode = function polArmorExplode(info) {
    if (v.health > v.maxHealth * minShare) return;
    orig.call(v, info);
  };
}

// ------------------------------------------------------------------------------------------------ tank rig
let shellGeo = null, shellMat = null;
const _m = new THREE.Vector3(), _d = new THREE.Vector3(), _t = new THREE.Vector3(), _n = new THREE.Vector3(), _q = new THREE.Quaternion();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _imp = { x: 0, y: 0, z: 0 };
const _ray = { mask: GROUPS.STATIC | GROUPS.VEHICLE | GROUPS.CHARACTER, ignoreBody: null };
const _los = { mask: GROUPS.STATIC, ignoreBodies: [null, null] };
const _fx = { position: new THREE.Vector3(), normal: new THREE.Vector3(), velocity: new THREE.Vector3(), count: 1, scale: 1 };
const _snd = { position: new THREE.Vector3(), volume: 1, pitch: 0.6 };
const _boom = { radius: 6.5, damage: 210, source: null };
const Z = new THREE.Vector3(0, 0, 1);

export function createTankRig(game, vehicle, gunner) {
  if (!shellGeo) {
    shellGeo = new THREE.CylinderGeometry(0.09, 0.09, 1.6, 6).rotateX(Math.PI / 2);
    shellMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, fog: false });
    shellMat.color.multiplyScalar(3);
  }
  const model = vehicle.model;
  const shells = [];
  for (let i = 0; i < 3; i++) {
    const mesh = new THREE.Mesh(shellGeo, shellMat);
    mesh.visible = false; mesh.frustumCulled = false;
    game.scene.add(mesh);
    shells.push({ mesh, pos: new THREE.Vector3(), vel: new THREE.Vector3(), t: 0, active: false });
  }
  let reload = 2.5, losT = 0, los = false, kick = 0, disposed = false;
  const rig = {
    vehicle, gunner, target: null, engage: false, reload: 0, aimError: 0, los: false, stats: { shots: 0, hits: 0 },
    update(dt) {
      if (disposed) return;
      updateShells(dt);
      const turret = model && model.turret, gun = model && model.gun;
      if (!turret || !gun) return;
      // barrel recoil animation
      if (kick > 0) { kick = Math.max(0, kick - dt * 1.6); gun.position.z = 1.2 - kick * 0.5; }
      const tg = rig.target, alive = vehicle.alive !== false;
      reload -= dt; rig.reload = Math.max(0, reload);
      if (!alive) return;
      let yawGoal = 0, pitchGoal = 0, dist = 0;
      if (rig.engage && tg && tg.position && tg.alive !== false) {
        const vp = vehicle.position, tp = tg.position;
        const dx = tp.x - vp.x, dz = tp.z - vp.z;
        dist = Math.hypot(dx, dz);
        yawGoal = wrap(Math.atan2(dx, dz) - num(vehicle.yaw));
        // ballistic elevation (flat-fire approximation with drop compensation)
        const tof = dist / SHELL_SPEED;
        const dy = num(tp.y) + 0.9 - (vp.y + 1.75) + 0.5 * SHELL_DROP * tof * tof;
        pitchGoal = Math.max(-0.12, Math.min(0.35, Math.atan2(dy, Math.max(1, dist))));
      }
      const ry = turret.rotation.y, dy = wrap(yawGoal - ry), stepY = TRAVERSE * dt;
      turret.rotation.y = wrap(ry + (Math.abs(dy) < stepY ? dy : Math.sign(dy) * stepY));
      const pitch = -gun.rotation.x, dp = pitchGoal - pitch, stepP = ELEVATE * dt;
      gun.rotation.x = -(pitch + (Math.abs(dp) < stepP ? dp : Math.sign(dp) * stepP));
      rig.aimError = Math.abs(wrap(yawGoal - turret.rotation.y)) + Math.abs(pitchGoal + gun.rotation.x);
      if (!rig.engage || !tg) return;
      losT -= dt;
      if (losT <= 0) { losT = 0.3; los = clearShot(tg); rig.los = los; }
      if (reload <= 0 && los && rig.aimError < AIM_TOL && dist > MIN_RANGE && dist < MAX_RANGE) fire();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const s of shells) { s.active = false; if (s.mesh.parent) s.mesh.parent.remove(s.mesh); }
      rig.target = null;
    },
  };

  function muzzleWorld(out, dir) {
    const gun = model.gun;
    gun.updateWorldMatrix(true, false);
    out.copy(model.muzzle).applyMatrix4(gun.matrixWorld);
    if (dir) { gun.getWorldQuaternion(_q); dir.copy(Z).applyQuaternion(_q).normalize(); }
    return out;
  }
  function clearShot(tg) {
    const ph = game.physics;
    if (!real(ph)) return true;
    muzzleWorld(_a, null);
    _b.set(tg.position.x, num(tg.position.y) + 1.0, tg.position.z);
    _los.ignoreBodies[0] = vehicle.body || null;
    _los.ignoreBodies[1] = (tg.vehicle && tg.vehicle.body) || null;
    const hit = ph.raycast(_a, _b, _los);
    _los.ignoreBodies[0] = null; _los.ignoreBodies[1] = null;
    return !hit;
  }
  function fire() {
    let s = null;
    for (let i = 0; i < shells.length; i++) if (!shells[i].active) { s = shells[i]; break; }
    if (!s) return;
    reload = RELOAD * (0.85 + game.rng.next() * 0.3);
    muzzleWorld(_m, _d);
    // dispersion
    _d.x += (game.rng.next() - 0.5) * 0.03; _d.y += (game.rng.next() - 0.5) * 0.015; _d.z += (game.rng.next() - 0.5) * 0.03;
    _d.normalize();
    s.active = true; s.t = 0; s.pos.copy(_m); s.vel.copy(_d).multiplyScalar(SHELL_SPEED);
    s.mesh.visible = true; s.mesh.position.copy(_m); s.mesh.quaternion.setFromUnitVectors(Z, _d);
    rig.stats.shots++;
    kick = 1;
    // hull recoil
    const b = vehicle.body;
    if (b && b.applyImpulse) { b.wakeUp && b.wakeUp(); _imp.x = -_d.x * 6000; _imp.y = 0; _imp.z = -_d.z * 6000; b.applyImpulse(_imp); }
    const fx = game.fx;
    if (real(fx)) {
      _fx.position.copy(_m); _fx.normal.copy(_d); _fx.velocity.copy(_d).multiplyScalar(4); _fx.count = 1; _fx.scale = 3.2;
      fx.emit('muzzle', _fx);
      _fx.count = 5; _fx.scale = 1.6; fx.emit('smoke', _fx);
      if (typeof fx.flash === 'function') fx.flash(_m, 0xffc070, 5, 0.12);
    }
    if (real(game.audio)) { _snd.position.copy(_m); _snd.volume = 1; _snd.pitch = 0.55 + game.rng.next() * 0.1; game.audio.play('explosion', _snd); }
    const rigCam = game.cameraRig, pp = game.player && game.player.position;
    if (real(rigCam) && pp && typeof rigCam.shake === 'function') {
      const d = Math.hypot(pp.x - _m.x, pp.z - _m.z);
      if (d < 70) rigCam.shake(0.35 * (1 - d / 70), 0.35);
    }
  }
  function updateShells(dt) {
    const ph = game.physics;
    for (let i = 0; i < shells.length; i++) {
      const s = shells[i];
      if (!s.active) continue;
      s.t += dt;
      _a.copy(s.pos);
      s.vel.y -= SHELL_DROP * dt;
      s.pos.addScaledVector(s.vel, dt);
      let hit = null;
      if (real(ph)) {
        _ray.ignoreBody = vehicle.body || null;
        hit = ph.raycast(_a, s.pos, _ray);
        _ray.ignoreBody = null;
      }
      if (hit || s.pos.y < -2) {
        if (hit) { _t.copy(hit.point); _n.copy(hit.normal); } else { _t.copy(s.pos); _n.set(0, 1, 0); }
        _t.addScaledVector(_n, 0.3);
        explodeAt(_t);
        if (hit && hit.entity === game.player || (hit && hit.entity && game.player && hit.entity === game.player.character)) rig.stats.hits++;
        s.active = false; s.mesh.visible = false;
        continue;
      }
      if (s.t > SHELL_LIFE) { s.active = false; s.mesh.visible = false; continue; }
      s.mesh.position.copy(s.pos);
      _d.copy(s.vel).normalize();
      s.mesh.quaternion.setFromUnitVectors(Z, _d);
    }
  }
  function explodeAt(p) {
    const cb = game.combat;
    _boom.source = gunner || null;
    if (real(cb) && typeof cb.explode === 'function') cb.explode(p, _boom);
    else if (real(game.fx)) { _fx.position.copy(p); _fx.count = 1; _fx.scale = 1.6; game.fx.emit('explosion', _fx); }
    _boom.source = null;
  }
  return rig;
}
