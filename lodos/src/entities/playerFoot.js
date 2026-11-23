// On-foot control of the player character: camera-relative movement, aim / strafe stance, third-person aim
// correction, auto-aim lock, weapon actions and the crosshair. Created by entities/player.js; not a system.
//
//   createFootControl(game, player, state) → {
//     update(dt, control, busy)   busy = another controller (vehicle entry) steers the character this frame
//     rest()                      leave the combat stance, hide the crosshair (entering a car, cutscene, death)
//     aiming, lockTarget, spread  deliberate aim held · current auto-aim target · estimated spread (rad)
//     dispose()
//   }
// Aim modes: free aim shoots from the muzzle at whatever is under the screen centre (ray starts at the player's
// depth so nothing between camera and character is hit). Auto-aim (settings.autoAim) replaces it when a target
// is locked: always on touch / gamepad, on keyboard + mouse only while hip-firing.
import * as THREE from 'three';
import { GROUPS } from '../core/config.js';
import { DEG, angleDelta, clamp, clamp01, dampAngle, remap } from '../core/util.js';
import { createCrosshair } from './playerCrosshair.js';
import * as CH from './characters.js';

const STANCE_HOLD = 0.7;        // s the strafe stance outlasts the last shot
const LOCK_REFRESH = 0.18;      // s between auto-aim queries
const CENTRE_SAMPLE = 0.1;      // s between screen-centre hostile checks
const DEAD = 0.12;              // stick dead zone

const num = (v, d = 0) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d);
const speedOf = (name, d) => { const v = CH[name]; return typeof v === 'number' && v > 0 ? v : d; };

export function createFootControl(game, player, state) {
  const WALK = speedOf('WALK', 1.6), RUN = speedOf('RUN', 5.2), SPRINT = speedOf('SPRINT', 7.2);
  const cross = createCrosshair(game);
  const _o = new THREE.Vector3(), _d = new THREE.Vector3(), _ro = new THREE.Vector3(), _rd = new THREE.Vector3();
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _tgt = new THREE.Vector3(), _p = new THREE.Vector3();
  const rayOpts = { mask: GROUPS.STATIC | GROUPS.VEHICLE | GROUPS.CHARACTER | GROUPS.PROP, ignoreBody: null };
  const fireOpts = { inventory: null };
  const aimOpts = { range: 45, cone: 0.5 };

  let aiming = false, aimToggle = false, stanceT = 0, inStance = false;
  let lock = null, lockT = 0, centreT = 0, hostile = false, bloom = 0, spread = 0, lookIdle = 1;

  const offShot = game.events.on('combat:shot', (e) => {
    if (!e || e.owner !== state.character) return;
    bloom = Math.min(1, bloom + (e.weapon === 'shotgun' ? 0.5 : e.weapon === 'rifle' ? 0.3 : 0.2));
    cross.kick();
  });

  function weaponDef(id) {
    const all = game.combat.WEAPONS;
    const w = all && typeof all === 'object' ? all[id] : null;
    return w && typeof w === 'object' ? w : null;
  }

  function isHostile(e) {
    if (!e || e.alive === false || e === state.character) return false;
    return e.team === 'gang' || (e.team === 'police' && num(game.wanted.level) > 0);
  }

  function chestOf(e, out) {
    const c = typeof e.chest === 'function' ? e.chest(out) : null;
    if (c && c.x === c.x) { if (c !== out) out.copy(c); return out; }
    return out.copy(e.position).setY(e.position.y + (e.kind === 'vehicle' ? 0.7 : 1.25));
  }

  /** Screen-centre ray, starting at the player's depth. Returns the physics hit (reused object) or null; fills _a (start) and _b (end). */
  function centreRay(ch, range) {
    _rd.set(0, 0, 0);
    const rig = game.cameraRig;
    if (typeof rig.aimRay === 'function') rig.aimRay(_ro, _rd);
    if (!(_rd.lengthSq() > 0.5)) {
      const yaw = num(ch.yaw);
      _rd.set(Math.sin(yaw), 0, Math.cos(yaw));
      chestOf(ch, _ro);
    }
    chestOf(ch, _p);
    const skip = Math.max(0, (_p.x - _ro.x) * _rd.x + (_p.y - _ro.y) * _rd.y + (_p.z - _ro.z) * _rd.z);
    _a.copy(_ro).addScaledVector(_rd, skip);
    _b.copy(_ro).addScaledVector(_rd, skip + range);
    const physics = game.physics;
    if (!physics || typeof physics.raycast !== 'function') return null;
    rayOpts.ignoreBody = ch.body || null;
    const hit = physics.raycast(_a, _b, rayOpts) || null;
    rayOpts.ignoreBody = null;
    return hit;
  }

  function muzzleOf(ch, out) {
    const m = typeof ch.muzzle === 'function' ? ch.muzzle(out) : null;
    if (m && m.x === m.x) { if (m !== out) out.copy(m); return out; }
    return chestOf(ch, out);
  }

  function rest() {
    const ch = state.character;
    if (inStance && ch) { ch.face(null); ch.setAim(false, 0); }
    inStance = false; aiming = false; aimToggle = false; stanceT = 0; lock = null;
    game.cameraRig.setAim(false);
    cross.set(false, 0, false); cross.lock();
  }

  const api = {
    get aiming() { return aiming; },
    get lockTarget() { return lock; },
    get spread() { return spread; },
    rest,

    update(dt, control, busy) {
      const ch = state.character;
      if (!ch) return;
      if (!control) { if (!busy) ch.move(0, 0, 0); rest(); return; }
      const inp = game.input, rig = game.cameraRig, inv = state.inventory;
      const downed = ch.state === 'ragdoll' || ch.state === 'dead';

      // ---- weapons
      if (inp.pressed('nextWeapon')) inv.next();
      if (inp.pressed('prevWeapon')) inv.prev();
      if (inp.pressed('reload')) inv.reload();
      const wid = typeof inv.current === 'string' ? inv.current : 'fist';
      const W = weaponDef(wid);
      const armed = wid !== 'fist' && !(W && W.melee);
      const range = clamp(num(W && W.range, 60), 5, 400);

      // ---- stance
      const scheme = inp.scheme;
      if (scheme === 'touch') { if (inp.pressed('aim')) aimToggle = !aimToggle; } else aimToggle = false;
      aiming = armed && !downed && !busy && (!!inp.down('aim') || aimToggle);
      const fireHeld = !!inp.down('fire'), firePressed = !!inp.pressed('fire');
      const trigger = !busy && !downed && (armed ? ((W && W.auto) || scheme === 'touch' || scheme === 'gamepad' ? fireHeld || firePressed : firePressed) : firePressed);
      if (armed && (trigger || fireHeld) && !busy) stanceT = STANCE_HOLD; else stanceT = Math.max(0, stanceT - dt);
      const stance = armed && !downed && !busy && (aiming || stanceT > 0);
      const lookMoved = Math.abs(num(inp.lookX)) + Math.abs(num(inp.lookY)) > 1e-4;
      lookIdle = lookMoved ? 0 : lookIdle + dt;

      // ---- movement, relative to the camera
      if (!busy) {
        const mx = num(inp.moveX), my = num(inp.moveY);
        const mag = Math.min(1, Math.hypot(mx, my));
        if (mag > DEAD) {
          const f = rig.forwardXZ;
          const fx = f && typeof f.x === 'number' ? f.x : Math.sin(num(ch.yaw)), fz = f && typeof f.z === 'number' ? f.z : Math.cos(num(ch.yaw));
          const dx = fx * my - fz * mx, dz = fz * my + fx * mx;          // right-hand side of (fx, fz) is (−fz, fx)
          const len = Math.hypot(dx, dz) || 1;
          let speed = mag < 0.55 ? WALK : remap(mag, 0.55, 0.9, WALK * 1.7, RUN);
          if (inp.down('sprint') && mag > 0.5 && !stance) speed = SPRINT;
          if (stance) speed = Math.min(speed, RUN * (aiming ? 0.5 : 0.72));
          ch.move(dx / len, dz / len, speed);
        } else ch.move(0, 0, 0);
        if (inp.pressed('jump') && !stance) ch.jump();
      }

      // ---- auto-aim lock
      const assisted = armed && stance && game.settings.autoAim !== false && (scheme === 'touch' || scheme === 'gamepad' || !aiming);
      if (assisted) {
        lockT -= dt;
        if (lockT <= 0 || (lock && lock.alive === false)) {
          aimOpts.range = Math.min(range, 60); aimOpts.cone = aiming ? 0.32 : 0.6;
          lock = game.combat.autoAim(ch, aimOpts) || null;
          if (lock && (lock.alive === false || !lock.position)) lock = null;
          lockT = LOCK_REFRESH;
        }
      } else { lock = null; lockT = 0; }

      // ---- facing
      const camYaw = num(rig.yaw, num(ch.yaw)), camPitch = num(rig.pitch, 0);
      if (stance) {
        muzzleOf(ch, _o);
        if (lock) {
          chestOf(lock, _tgt);
          const dx = _tgt.x - ch.position.x, dz = _tgt.z - ch.position.z;
          const yawT = Math.atan2(dx, dz);
          ch.face(yawT);
          ch.setAim(true, Math.atan2(_tgt.y - _o.y, Math.hypot(dx, dz) || 1));
          // nudge the camera towards the target unless the player is steering it
          if (lookIdle > 0.35 && rig.mode === 'character') {
            const off = angleDelta(camYaw, yawT);
            if (Math.abs(off) < 1.35) rig.yaw = dampAngle(camYaw, yawT, aiming ? 3.2 : 1.5, dt);
          }
        } else { ch.face(camYaw); ch.setAim(true, camPitch); }
        inStance = true;
      } else if (inStance) { ch.face(null); ch.setAim(false, 0); inStance = false; }
      rig.setAim(aiming);

      // ---- trigger
      if (trigger) {
        if (!armed) game.combat.melee(ch);
        else {
          if (lock) _d.subVectors(_tgt, _o);
          else {
            const hit = centreRay(ch, range);
            if (hit) _d.subVectors(hit.point, _o); else _d.subVectors(_b, _o);
            const len = _d.length();
            if (len < 1.2 || _d.dot(_rd) < 0.25 * len) _d.copy(_rd);       // something right in front of the muzzle
          }
          if (_d.lengthSq() > 1e-8) {
            _d.normalize();
            fireOpts.inventory = inv;
            game.combat.fire(ch, _o, _d, fireOpts);
          }
        }
      }

      // ---- crosshair
      bloom = Math.max(0, bloom - dt * 1.7);
      if (armed && !downed) {
        centreT -= dt;
        if (centreT <= 0) {
          centreT = CENTRE_SAMPLE;
          const hit = lock ? null : centreRay(ch, range);
          hostile = lock ? true : !!(hit && isHostile(hit.entity));
        }
        const v = ch.velocity;
        const moving = clamp01(Math.hypot(num(v && v.x), num(v && v.z)) / RUN);
        spread = num(W && W.spread, 0.02) * (1 + bloom * 2.2 + moving * 0.9) * (aiming ? 0.6 : 1);
        const vp = game.viewport;
        const gap = 5 + (Math.tan(Math.min(spread, 0.6)) / Math.tan(game.camera.fov * DEG * 0.5)) * vp.height * 0.5;
        cross.set(true, clamp(gap, 6, 64), hostile);
        if (lock) {
          chestOf(lock, _p);
          const dist = _p.distanceTo(game.camera.position);
          _p.project(game.camera);
          if (_p.z < 1 && Math.abs(_p.x) < 1.1 && Math.abs(_p.y) < 1.1) {
            const px = vp.height / (2 * Math.tan(game.camera.fov * DEG * 0.5) * Math.max(dist, 1));   // pixels per metre at the target
            cross.lock((_p.x * 0.5 + 0.5) * vp.width, (-_p.y * 0.5 + 0.5) * vp.height, clamp(px * 1.1, 26, 110));
          } else cross.lock();
        } else cross.lock();
      } else { cross.set(false, 0, false); cross.lock(); hostile = false; }
    },

    dispose() { offShot(); cross.dispose(); },
  };
  return api;
}
