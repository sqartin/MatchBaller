// Explosions for gameplay/combat.js: blast feedback, radial damage with line-of-sight attenuation, impulses and
// delayed chain reactions. Internal helper — other modules call game.combat.explode().
//
// Rules
//   damage(d) = damage · (1 − (d / radius)²), d measured to the victim (vehicles: to their hull, not their centre).
//   Vehicles and explosive props take BLAST.vehicleMul × that damage (a blast next to a car wrecks it).
//   A victim hidden behind STATIC geometry (one ray per victim) takes BLAST.coverMul of the damage and impulse.
//   A vehicle / explosive prop that would be destroyed is not damaged at once: it is queued and detonates
//   BLAST.chainDelay seconds later (lethal damage attributed to the original source, then entity.explode()).
//   At most BLAST.chainPerFrame blasts run per frame: queued detonations and explode() calls beyond that wait for the
//   next frame. A re-entrant explode() (called from inside a takeDamage / explode callback while a blast is being
//   resolved) is deferred to the next frame too.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { GROUPS } from '../core/config.js';
import { clamp01 } from '../core/util.js';

export const BLAST = {
  vehicleMul: 6, coverMul: 0.2, chainDelay: 0.32, chainJitter: 0.25, chainPerFrame: 2,
  maxVictims: 28, queueSize: 24,
  charImpulse: 420, vehicleImpulse: 5200, propImpulse: 9,
};

const _c = new THREE.Vector3(), _p = new THREE.Vector3(), _d = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
const _imp = new THREE.Vector3(), _ground = new THREE.Vector3(), _origin = new THREE.Vector3(), _queued = new THREE.Vector3();
const _ci = new CANNON.Vec3(), _cz = new CANNON.Vec3();
const _losOpts = { mask: GROUPS.STATIC };
const _fx = { position: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0), scale: 1 };
const _snd = { position: new THREE.Vector3(), volume: 1, pitch: 1 };

/**
 * @param {object} game
 * @param {{ nextInfo: Function, emitHit: Function }} ctx  shared helpers owned by combat.js
 */
export function createExplosions(game, ctx) {
  const victims = [];
  const queue = [];
  for (let i = 0; i < BLAST.queueSize; i++) {
    queue.push({ active: false, time: 0, entity: null, source: null, damage: 0, radius: 7, blast: 250, position: new THREE.Vector3() });
  }
  const pending = new Set();
  let depth = 0;
  let requested = false;      // an explode() call arrived while a blast / detonation was being resolved
  let blastFrame = -1, blastsThisFrame = 0;
  const api = { count: 0, queued: 0 };

  function enqueue(time, entity, source, damage, position, radius, blast) {
    for (let i = 0; i < queue.length; i++) {
      const q = queue[i];
      if (q.active) continue;
      q.active = true; q.time = time; q.entity = entity; q.source = source || null; q.damage = damage;
      q.radius = radius; q.blast = blast;
      if (position) q.position.copy(position);
      api.queued++;
      return true;
    }
    return false;
  }

  function feedback(pos, radius) {
    const fx = game.fx, scale = radius / 7;
    if (fx && !fx.isStub) {
      _fx.position.copy(pos); _fx.normal.copy(_up); _fx.scale = scale;
      fx.emit('explosion', _fx);
      fx.flash(pos, 0xffa040, 6 * scale, 0.35);
      const world = game.world;
      let gy = world && typeof world.heightAt === 'function' ? world.heightAt(pos.x, pos.z) : 0;
      if (typeof gy !== 'number' || !isFinite(gy)) gy = 0;
      if (pos.y - gy < 3) { _ground.set(pos.x, gy, pos.z); fx.decal('scorch', _ground, _up, radius * 0.85); }
    }
    const audio = game.audio;
    if (audio && !audio.isStub) { _snd.position.copy(pos); _snd.volume = 1; _snd.pitch = 0.92 + game.rng.next() * 0.16; audio.play('explosion', _snd); }
    // camera shake / haptics scaled by the distance to the player (or to the camera when there is no player yet)
    const player = game.player;
    const ref = player && !player.isStub && player.position && player.position.isVector3 ? player.position : game.camera.position;
    const k = clamp01(1 - ref.distanceTo(pos) / (radius * 6));
    if (k > 0.02) {
      const rig = game.cameraRig;
      if (rig && !rig.isStub) rig.shake(Math.min(1, 0.15 + k * 0.85), 0.3 + k * 0.5);
      if (k > 0.35 && game.input && !game.input.isStub) game.input.vibrate(60 + Math.round(k * 120));
    }
  }

  function blast(pos, radius, damage, source) {
    api.count++;
    feedback(pos, radius);
    const physics = game.physics;
    if (!physics || physics.isStub) return;
    const found = physics.queryRadius(pos, radius, GROUPS.CHARACTER | GROUPS.VEHICLE | GROUPS.PROP);
    // copy: takeDamage callbacks may run their own queries (the returned array is shared)
    let n = 0;
    for (let i = 0; i < found.length && n < BLAST.maxVictims; i++) victims[n++] = found[i];
    const now = game.time.elapsed;
    _c.set(pos.x, pos.y + 0.4, pos.z);
    depth++;
    try {
      for (let i = 0; i < n; i++) {
        const body = victims[i];
        victims[i] = null;
        if (!body || body.world !== physics.world) continue;
        const entity = physics.entityOf(body);
        const isVehicle = !!entity && entity.kind === 'vehicle';
        const isChar = !isVehicle && !!entity && (body.collisionFilterGroup & GROUPS.CHARACTER) !== 0;
        // victim reference point: characters at chest height above their feet, everything else at the body centre
        if (isChar && entity.position) _p.set(entity.position.x, entity.position.y + 1.0, entity.position.z);
        else _p.set(body.position.x, body.position.y, body.position.z);
        _d.subVectors(_p, _c);
        const centreDist = _d.length();
        const hull = isChar ? 0 : Math.min(body.boundingRadius < 1e5 ? body.boundingRadius : 0, 2.2) * 0.6;
        const dist = Math.max(0, centreDist - hull);
        if (!(dist < radius)) continue;
        let f = 1 - (dist / radius) * (dist / radius);
        if (centreDist > 0.6) {
          const hit = physics.raycast(_c, _p, _losOpts);
          if (hit && hit.distance < centreDist - 0.35) f *= BLAST.coverMul;
        }
        if (centreDist > 1e-4) _d.multiplyScalar(1 / centreDist); else _d.set(0, 1, 0);
        // impulse: outward and up
        _imp.set(_d.x, Math.max(_d.y, 0) + 0.55, _d.z).normalize();
        const explosive = isVehicle || (!!entity && !!entity.explosive);
        const dmg = damage * f * (explosive ? BLAST.vehicleMul : 1);
        if (isChar) {
          applyDamage(entity, dmg, source, pos, _d);
          if (typeof entity.ragdoll === 'function' && f > 0.12) {
            _imp.multiplyScalar(BLAST.charImpulse * f);
            entity.ragdoll(_imp, 2.5);
          }
          continue;
        }
        if (body.type === CANNON.Body.DYNAMIC && body.mass > 0) {
          const k = isVehicle ? BLAST.vehicleImpulse * f : Math.min(body.mass, 400) * BLAST.propImpulse * f;
          _ci.set(_imp.x * k, _imp.y * k, _imp.z * k);
          body.wakeUp();
          body.applyImpulse(_ci, _cz);
          body.angularVelocity.x += (game.rng.next() - 0.5) * 3 * f;
          body.angularVelocity.z += (game.rng.next() - 0.5) * 3 * f;
        }
        if (!entity || typeof entity.takeDamage !== 'function' || entity.alive === false) continue;
        if (explosive && typeof entity.health === 'number' && dmg >= entity.health) {
          // delayed detonation → visible chain reaction
          if (!pending.has(entity)) {
            const delay = BLAST.chainDelay + game.rng.next() * BLAST.chainJitter;
            if (enqueue(now + delay, entity, source, dmg, null, entity.blastRadius || 7, entity.blastDamage || 250)) pending.add(entity);
            else applyDamage(entity, dmg, source, pos, _d);
          }
        } else {
          applyDamage(entity, dmg, source, pos, _d);
        }
      }
    } finally { depth--; }
  }

  function applyDamage(entity, dmg, source, point, dir) {
    if (!(dmg > 0.5) || typeof entity.takeDamage !== 'function' || entity.alive === false) return;
    const info = ctx.nextInfo(source || null, 'explosion', point, dir, 'explosion');
    let dealt = entity.takeDamage(dmg, info);
    if (typeof dealt !== 'number' || !isFinite(dealt)) dealt = dmg;
    if (dealt > 0) ctx.emitHit(source || null, entity, dealt, point, false, 'explosion');
  }

  function detonate(e, source, damage, radius, blastDamage) {
    pending.delete(e);
    if (!e || e.alive === false || !e.position) return;      // already destroyed by something else in the meantime
    const before = api.count;
    requested = false;
    depth++;
    try {
      _d.set(0, 1, 0);
      const info = ctx.nextInfo(source, 'explosion', e.position, _d, 'explosion');
      const dealt = e.takeDamage(Math.max(damage, (e.health || 0) + 1), info);
      ctx.emitHit(source, e, typeof dealt === 'number' && isFinite(dealt) ? dealt : damage, e.position, false, 'explosion');
      if (!requested && e.alive !== false && typeof e.explode === 'function') e.explode(info);
    } finally { depth--; }
    // The entity's own explode() is expected to call combat.explode (deferred to the next frame while depth > 0).
    // If nothing was requested, produce the blast here so the chain never silently stops.
    if (api.count === before && !requested) blast(_origin.copy(e.position), radius, blastDamage, source);
    requested = false;
  }

  /** Public entry (combat.explode). */
  api.explode = function explode(position, opts) {
    if (!position || !isFinite(position.x + position.y + position.z)) return;
    let radius = opts && opts.radius, damage = opts && opts.damage;
    if (!(radius > 0)) radius = 7;
    if (!(damage >= 0)) damage = 250;
    const source = (opts && opts.source) || null;
    const frame = game.time.frame;
    if (frame !== blastFrame) { blastFrame = frame; blastsThisFrame = 0; }
    if (depth > 0 || blastsThisFrame >= BLAST.chainPerFrame) {
      // re-entrant call, or too many blasts this frame: run it from update() (a full queue drops the blast)
      if (depth > 0) requested = true;
      enqueue(game.time.elapsed, null, source, damage, position, radius, damage);
      return;
    }
    blastsThisFrame++;
    blast(_origin.copy(position), radius, damage, source);
  };

  api.update = function update() {
    if (api.queued === 0) return;
    const now = game.time.elapsed;
    let budget = BLAST.chainPerFrame;
    for (let i = 0; i < queue.length && budget > 0; i++) {
      const q = queue[i];
      if (!q.active || q.time > now) continue;
      // release the slot before running it: the blast may queue new detonations into this very slot
      const entity = q.entity, source = q.source, damage = q.damage, radius = q.radius, blastDamage = q.blast;
      q.active = false; q.entity = null; q.source = null; api.queued--;
      budget--;
      if (entity) detonate(entity, source, damage, radius, blastDamage);
      else blast(_queued.copy(q.position), radius, blastDamage, source);
    }
  };

  api.clear = function clear() {
    for (const q of queue) { q.active = false; q.entity = null; q.source = null; }
    pending.clear(); api.queued = 0; depth = 0; requested = false;
    for (let i = 0; i < victims.length; i++) victims[i] = null;
  };

  return api;
}
