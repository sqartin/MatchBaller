// On-foot control of the player character: camera-relative movement, weapon draw / holster, aim / strafe stance,
// head targeting, third-person aim correction, auto-aim lock, weapon actions and the crosshair.
// Created by entities/player.js; not a system.
//
//   createFootControl(game, player, state) → {
//     update(dt, control, busy)   busy = another controller (vehicle entry) steers the character this frame
//     rest()                      leave the combat stance, put the weapon away at once, hide the crosshair
//                                 (entering a car, cutscene, menu, death)
//     aiming, lockTarget, spread  deliberate aim held · current head target (auto-aim lock or the character under /
//                                 near the crosshair) · estimated spread (rad)
//     drawn                       a firearm is out (in the hand) — false while holstered or holding fists
//     draw(), holster()           programmatic draw / holster of the selected firearm
//     dispose()
//   }
//
// Draw / holster: firearms start holstered (pistol on the right hip, long guns slung across the back, shown on the
// body). Selecting a firearm (nextWeapon / prevWeapon), aim or fire draws it (characterAnim plays the draw; a fire
// press during the draw is queued). It is holstered again by holding nextWeapon (≥ 0.45 s), by cycling to fists, or
// after IDLE_HOLSTER seconds without aiming / shooting. The model is in the hand only while drawn.
//
// Swimming (character.swimming): weapons are put away and no weapon action works; the stick swims (sprint = faster
// stroke), jump climbs out at a high quay edge (low edges are climbed automatically by the character).
//
// Targeting: on every shot the screen-centre ray picks the target — a living character under the crosshair, else the
// closest one whose head / chest lies inside a cone around the ray (generous on touch / gamepad / with autoAim,
// tight on mouse), else (autoAim) the hostile auto-aim lock. With a target the bullet is fired from the real muzzle
// straight at target.head(); the first shot after a pause is perfectly accurate. Without one the classic third-
// person correction aims the muzzle at whatever static point lies under the crosshair.
import * as THREE from 'three';
import { GROUPS } from '../core/config.js';
import { DEG, angleDelta, clamp, clamp01, dampAngle, remap } from '../core/util.js';
import { createCrosshair } from './playerCrosshair.js';
import { BONE } from './characterModel.js';
import { createWeaponModel, WEAPON_MUZZLE } from '../gameplay/weaponModels.js';
import * as CH from './characters.js';

const STANCE_HOLD = 0.7;        // s the strafe stance outlasts the last shot
const LOCK_REFRESH = 0.18;      // s between auto-aim queries
const CENTRE_SAMPLE = 0.1;      // s between crosshair target checks
const DEAD = 0.12;              // stick dead zone
const IDLE_HOLSTER = 8;         // s without aim / shots → holster
const LONG_PRESS = 0.45;        // s holding nextWeapon → holster
const HOLSTER_TIME = 0.34;      // s of holster motion before the model leaves the hand
const FIRE_QUEUE = 0.7;         // s a fire press during the draw is remembered
const FIRST_SHOT = 0.35;        // s without shooting → the next targeted shot is perfectly accurate
const CONE_ASSIST = 0.1, CONE_MOUSE = 0.032;   // rad around the screen-centre ray (target pick)
const DRAW_TIME = { pistol: 0.32, smg: 0.4, shotgun: 0.46, rifle: 0.46 };
const LONG = { smg: true, shotgun: true, rifle: true };

const num = (v, d = 0) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d);
const speedOf = (name, d) => { const v = CH[name]; return typeof v === 'number' && v > 0 ? v : d; };

export function createFootControl(game, player, state) {
  const WALK = speedOf('WALK', 1.6), RUN = speedOf('RUN', 5.2), SPRINT = speedOf('SPRINT', 7.2);
  const cross = createCrosshair(game);
  const _o = new THREE.Vector3(), _d = new THREE.Vector3(), _ro = new THREE.Vector3(), _rd = new THREE.Vector3();
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _tgt = new THREE.Vector3(), _p = new THREE.Vector3();
  const _h = new THREE.Vector3(), _c = new THREE.Vector3();
  const rayOpts = { mask: GROUPS.STATIC | GROUPS.VEHICLE | GROUPS.CHARACTER | GROUPS.PROP, ignoreBody: null };
  const losOpts = { mask: GROUPS.STATIC | GROUPS.VEHICLE, ignoreBody: null };
  const fireOpts = { inventory: null, spreadMul: 1 };
  const aimOpts = { range: 45, cone: 0.5 };
  const holsterMeshes = {};
  const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _ax = new THREE.Vector3();

  let aiming = false, aimToggle = false, stanceT = 0, inStance = false;
  let lock = null, lockT = 0, centreT = 0, hostile = false, bloom = 0, spread = 0, lookIdle = 1;
  let target = null;                       // head target under / near the crosshair (sampled)
  let drawn = false, drawT = 0, holsterT = 0, idleT = 0, fireQueue = 0, lastShot = -10;
  let cycleT = 0, cyclePending = false, shownHolster = null, lastFirearm = null, lastCurrent = null, wasSwimming = false;

  const offShot = game.events.on('combat:shot', (e) => {
    if (!e || e.owner !== state.character) return;
    bloom = Math.min(1, bloom + (e.weapon === 'shotgun' ? 0.5 : e.weapon === 'rifle' ? 0.3 : 0.2));
    cross.kick();
  });
  const offPause = game.events.on('game:paused', (e) => { if (e && e.paused) { cross.set(false, 0, false); cross.lock(); } });
  const offRemoved = game.events.on('character:removed', (e) => {
    const c = e && e.character;
    if (!c) return;
    if (c === lock) lock = null;
    if (c === target) { target = null; centreT = 0; }
  });

  function weaponDef(id) {
    const all = game.combat.WEAPONS;
    const w = all && typeof all === 'object' ? all[id] : null;
    return w && typeof w === 'object' ? w : null;
  }
  const isFirearm = (id) => { if (typeof id !== 'string' || id === 'fist') return false; const W = weaponDef(id); return !!W && !W.melee; };

  function isTargetable(e) {
    return !!e && e !== state.character && e.alive !== false && e.kind !== 'vehicle' && e.kind !== 'prop'
      && !!e.position && typeof e.head === 'function' && !e.vehicle && e.state !== 'ragdoll';
  }

  function chestOf(e, out) {
    const c = typeof e.chest === 'function' ? e.chest(out) : null;
    if (c && c.x === c.x) { if (c !== out) out.copy(c); return out; }
    return out.copy(e.position).setY(e.position.y + (e.kind === 'vehicle' ? 0.7 : 1.25));
  }
  function headOf(e, out) {
    const h = typeof e.head === 'function' ? e.head(out) : null;
    if (h && h.x === h.x) { if (h !== out) out.copy(h); return out; }
    return out.copy(e.position).setY(e.position.y + 1.65);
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
    _rd.normalize();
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

  /**
   * The character the crosshair means: under the centre ray, else the best one inside `cone` around it (head or
   * chest, visible from the camera, nearer than the first static hit). Uses _ro/_rd/_a from centreRay().
   */
  function pickTarget(ch, range, cone, hit) {
    if (hit && isTargetable(hit.entity)) return hit.entity;
    const chars = game.characters;
    const list = chars && !chars.isStub ? chars.list : null;
    if (!Array.isArray(list)) return null;
    const wall = hit ? hit.distance + 0.5 : range;
    const physics = game.physics;
    let best = null, bestScore = Infinity;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!isTargetable(c)) continue;
      const px = c.position.x - _a.x, py = c.position.y + 1.4 - _a.y, pz = c.position.z - _a.z;
      const along = px * _rd.x + py * _rd.y + pz * _rd.z;
      if (along < 0.3 || along > wall + 1) continue;
      const off = Math.sqrt(Math.max(0, px * px + py * py + pz * pz - along * along));
      if (off > along * cone + 0.6) continue;                        // cheap reject before the bone queries
      let ang = Infinity;
      for (let k = 0; k < 2; k++) {
        const q = k === 0 ? headOf(c, _h) : chestOf(c, _c);
        const vx = q.x - _ro.x, vy = q.y - _ro.y, vz = q.z - _ro.z;
        const len = Math.hypot(vx, vy, vz) || 1;
        const a = Math.acos(clamp((vx * _rd.x + vy * _rd.y + vz * _rd.z) / len, -1, 1));
        if (a < ang) ang = a;
      }
      if (ang > cone) continue;
      const score = ang + along * 0.0015 + (isHostile(c) ? 0 : 0.01);
      if (score >= bestScore) continue;
      if (physics && typeof physics.raycast === 'function') {
        headOf(c, _h);
        losOpts.ignoreBody = ch.body || null;
        const block = physics.raycast(_a, _h, losOpts);
        losOpts.ignoreBody = null;
        if (block) continue;
      }
      best = c; bestScore = score;
    }
    return best;
  }

  function isHostile(e) {
    if (!e || e.alive === false || e === state.character) return false;
    return e.team === 'gang' || (e.team === 'police' && num(game.wanted.level) > 0);
  }

  function muzzleOf(ch, out) {
    const inv = state.inventory, m = inv && inv.model, id = inv && inv.current;
    const tip = typeof id === 'string' ? WEAPON_MUZZLE[id] : null;
    if (m && m.isObject3D && m.parent && tip) {
      m.updateWorldMatrix(true, false);
      out.set(tip[0], tip[1], tip[2]).applyMatrix4(m.matrixWorld);
      if (out.x === out.x) return out;
    }
    const mz = typeof ch.muzzle === 'function' ? ch.muzzle(out) : null;
    if (mz && mz.x === mz.x) { if (mz !== out) out.copy(mz); return out; }
    return chestOf(ch, out);
  }

  // ------------------------------------------------------------------ draw / holster
  const setHolstered = (on) => { const inv = state.inventory; if (inv && typeof inv.setHolstered === 'function') inv.setHolstered(on); };
  const anim = () => { const ch = state.character; return ch && ch.anim && typeof ch.anim.holster === 'function' ? ch.anim : null; };

  function draw() {
    const inv = state.inventory;
    if (!isFirearm(inv.current) || state.vehicle) return false;
    if (drawn) { if (holsterT > 0) { holsterT = 0; const a = anim(); if (a) a.draw(); } return true; }
    drawn = true; holsterT = 0; idleT = 0;
    drawT = DRAW_TIME[inv.current] || 0.4;
    setHolstered(false);
    return true;
  }
  function holster(instant) {
    if (!drawn) return;
    drawn = false; fireQueue = 0;
    const a = anim();
    if (!instant && a && a.heldWeapon) { a.holster(); holsterT = HOLSTER_TIME; } else { holsterT = 0; setHolstered(true); }
  }

  /** Holstered firearm shown on the body: pistol on the right hip, long guns across the back. */
  function updateHolsterMesh() {
    const ch = state.character, inv = state.inventory;
    let id = null;
    if (ch && !state.vehicle && !drawn && holsterT <= 0 && ch.visible !== false) {
      id = isFirearm(inv.current) ? inv.current : lastFirearm && inv.has(lastFirearm) ? lastFirearm : null;
    }
    const bones = ch && ch.model && ch.model.bones;
    const bone = id && bones ? bones[LONG[id] ? BONE.CHEST : BONE.HIPS] : null;
    const cur = shownHolster ? holsterMeshes[shownHolster] : null;
    if (cur && (shownHolster !== id || cur.parent !== bone)) { cur.removeFromParent(); shownHolster = null; }
    if (!id || !bone || shownHolster === id) return;
    let m = holsterMeshes[id];
    if (!m) {
      m = holsterMeshes[id] = createWeaponModel(id);
      if (!m) return;
      m.userData.weapon = undefined;              // not a held weapon (the animator looks for userData.weapon)
      m.userData.holstered = id;
      if (LONG[id]) {
        // across the back, muzzle up over the left shoulder, sights facing away from the body
        _q.setFromAxisAngle(_ax.set(1, 0, 0), -Math.PI / 2);
        _q2.setFromAxisAngle(_ax.set(0, 0, 1), -0.75);
        m.quaternion.copy(_q2).multiply(_q);
        m.position.set(-0.13, -0.2, -0.16);
      } else {
        // right hip holster, muzzle down
        m.quaternion.setFromAxisAngle(_ax.set(1, 0, 0), Math.PI / 2 + 0.12);
        m.position.set(-0.19, 0.0, 0.01);
      }
    }
    bone.add(m);
    shownHolster = id;
  }

  function rest() {
    const ch = state.character;
    if (inStance && ch) { ch.face(null); ch.setAim(false, 0); }
    inStance = false; aiming = false; aimToggle = false; stanceT = 0; lock = null; target = null; cyclePending = false;
    if (drawn || holsterT > 0) { drawn = false; holsterT = 0; fireQueue = 0; if (!state.vehicle) setHolstered(true); }
    game.cameraRig.setAim(false);
    cross.set(false, 0, false); cross.lock();
    updateHolsterMesh();
  }

  const api = {
    get aiming() { return aiming; },
    get lockTarget() { return lock || target; },
    get spread() { return spread; },
    get drawn() { return drawn; },
    draw, holster: () => holster(false),
    rest,

    update(dt, control, busy) {
      const ch = state.character;
      if (!ch) return;
      if (!control) { if (!busy) ch.move(0, 0, 0); rest(); return; }
      const inp = game.input, rig = game.cameraRig, inv = state.inventory;
      const downed = ch.state === 'ragdoll' || ch.state === 'dead';
      const now = game.time.elapsed;

      // ---- swimming: holstered, move + climb only
      if (ch.swimming) {
        if (!wasSwimming) { wasSwimming = true; rest(); }
        if (!busy) {
          const mx = num(inp.moveX), my = num(inp.moveY), mag = Math.min(1, Math.hypot(mx, my));
          if (mag > DEAD) {
            const f = rig.forwardXZ;
            const fx = f && typeof f.x === 'number' ? f.x : Math.sin(num(ch.yaw)), fz = f && typeof f.z === 'number' ? f.z : Math.cos(num(ch.yaw));
            const dx = fx * my - fz * mx, dz = fz * my + fx * mx, len = Math.hypot(dx, dz) || 1;
            ch.move(dx / len, dz / len, inp.down('sprint') && mag > 0.5 ? SPRINT : mag < 0.55 ? WALK : RUN);
          } else ch.move(0, 0, 0);
          if (inp.pressed('jump')) ch.jump();
        }
        return;
      }
      wasSwimming = false;

      // ---- weapon selection: tap nextWeapon cycles (fists included), hold it to holster
      let selected = false;
      if (inp.pressed('nextWeapon')) { cyclePending = true; cycleT = 0; }
      if (cyclePending) {
        if (inp.down('nextWeapon')) { cycleT += dt; if (cycleT >= LONG_PRESS) { cyclePending = false; holster(false); } }
        else { cyclePending = false; inv.next(); selected = true; }
      }
      if (inp.pressed('prevWeapon')) { inv.prev(); selected = true; }
      if (inp.pressed('reload')) inv.reload();
      const wid = typeof inv.current === 'string' ? inv.current : 'fist';
      const W = weaponDef(wid);
      const firearm = isFirearm(wid);
      if (firearm) lastFirearm = wid;
      if (selected) { if (firearm) { if (!drawn) draw(); else drawT = DRAW_TIME[wid] || 0.4; } else holster(false); }
      else if (wid !== lastCurrent && drawn) { if (!firearm) holster(true); else drawT = DRAW_TIME[wid] || 0.4; }
      lastCurrent = wid;
      // holster motion finished → the model leaves the hand
      if (holsterT > 0) { holsterT -= dt; if (holsterT <= 0) { holsterT = 0; setHolstered(true); } }
      else setHolstered(!drawn);
      drawT = Math.max(0, drawT - dt);

      // ---- aim / fire input; either one draws a holstered firearm
      const scheme = inp.scheme;
      if (scheme === 'touch') { if (inp.pressed('aim')) aimToggle = !aimToggle; } else aimToggle = false;
      const aimHeld = !!inp.down('aim') || aimToggle;
      const fireHeld = !!inp.down('fire'), firePressed = !!inp.pressed('fire');
      if (firearm && !drawn && !busy && !downed && (aimHeld || firePressed || fireHeld)) { draw(); if (firePressed || fireHeld) fireQueue = FIRE_QUEUE; }
      fireQueue = Math.max(0, fireQueue - dt);
      const armed = firearm && drawn && holsterT <= 0;
      const ready = armed && drawT <= 0;
      aiming = armed && !downed && !busy && aimHeld;
      const wantFire = armed ? ((W && W.auto) || scheme === 'touch' || scheme === 'gamepad' ? fireHeld || firePressed : firePressed) || fireQueue > 0 : firePressed;
      const trigger = !busy && !downed && (armed ? ready && wantFire : !firearm && firePressed);
      if (armed && (wantFire || fireHeld) && !busy) stanceT = STANCE_HOLD; else stanceT = Math.max(0, stanceT - dt);
      const stance = armed && !downed && !busy && (aiming || stanceT > 0);
      const lookMoved = Math.abs(num(inp.lookX)) + Math.abs(num(inp.lookY)) > 1e-4;
      lookIdle = lookMoved ? 0 : lookIdle + dt;
      // idle holster
      if (armed && !aiming && !wantFire && !inv.isReloading) { idleT += dt; if (idleT >= IDLE_HOLSTER) holster(false); } else idleT = 0;
      const range = clamp(num(W && W.range, 60), 5, 400);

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

      // ---- auto-aim lock (hostiles only)
      const assistOn = game.settings.autoAim !== false;
      const assisted = armed && stance && assistOn && (scheme === 'touch' || scheme === 'gamepad' || !aiming);
      if (assisted) {
        lockT -= dt;
        if (lockT <= 0 || (lock && !isTargetable(lock))) {
          aimOpts.range = Math.min(range, 60); aimOpts.cone = aiming ? 0.32 : 0.6;
          lock = game.combat.autoAim(ch, aimOpts) || null;
          if (lock && !isTargetable(lock)) lock = null;
          lockT = LOCK_REFRESH;
        }
      } else { lock = null; lockT = 0; }

      // ---- crosshair target sampling (also feeds the facing below)
      const cone = assistOn || scheme === 'touch' || scheme === 'gamepad' ? CONE_ASSIST : CONE_MOUSE;
      let centreHit = null;
      if (armed && !downed) {
        centreT -= dt;
        if (centreT <= 0 || (target && !isTargetable(target))) {
          centreT = CENTRE_SAMPLE;
          centreHit = centreRay(ch, range);
          target = pickTarget(ch, range, cone, centreHit);
          hostile = !!(target || lock);
        }
      } else { target = null; hostile = false; }
      const aimAt = target || lock;

      // ---- facing
      const camYaw = num(rig.yaw, num(ch.yaw)), camPitch = num(rig.pitch, 0);
      if (stance) {
        muzzleOf(ch, _o);
        if (lock && !target) {
          headOf(lock, _tgt);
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
          fireQueue = 0; idleT = 0;
          // fresh target for this very shot
          const hit = centreRay(ch, range);
          const t = pickTarget(ch, range, cone, hit) || (lock && isTargetable(lock) ? lock : null);
          fireOpts.spreadMul = aiming ? 0.7 : 1;
          if (t) {
            headOf(t, _tgt);
            _d.subVectors(_tgt, _o);
            if (now - lastShot >= FIRST_SHOT) fireOpts.spreadMul = 0;       // the first bullet goes where you looked
          } else {
            if (hit) _d.subVectors(hit.point, _o); else _d.subVectors(_b, _o);
            const len = _d.length();
            if (len < 1.2 || _d.dot(_rd) < 0.25 * len) _d.copy(_rd);       // something right in front of the muzzle
          }
          if (_d.lengthSq() > 1e-8) {
            _d.normalize();
            fireOpts.inventory = inv;
            if (game.combat.fire(ch, _o, _d, fireOpts)) lastShot = now;
          }
          fireOpts.spreadMul = 1;
        }
      }

      // ---- crosshair: whenever a firearm is drawn on foot
      bloom = Math.max(0, bloom - dt * 1.7);
      if (armed && !downed) {
        const v = ch.velocity;
        const moving = clamp01(Math.hypot(num(v && v.x), num(v && v.z)) / RUN);
        const live = typeof inv.spread === 'function' ? num(inv.spread(), 0) : 0;
        spread = (live > 0 ? live : num(W && W.spread, 0.02) * (1 + moving * 0.9)) * (1 + bloom * 1.6) * (aiming ? 0.7 : 1);
        const vp = game.viewport;
        const gap = 5 + (Math.tan(Math.min(spread, 0.6)) / Math.tan(game.camera.fov * DEG * 0.5)) * vp.height * 0.5;
        cross.set(drawT <= 0, clamp(gap, 6, 64), hostile);
        if (aimAt) {
          headOf(aimAt, _p);
          _p.y -= 0.12;                                                     // centre the bracket on head + shoulders
          const dist = _p.distanceTo(game.camera.position);
          _p.project(game.camera);
          if (_p.z < 1 && Math.abs(_p.x) < 1.1 && Math.abs(_p.y) < 1.1) {
            const px = vp.height / (2 * Math.tan(game.camera.fov * DEG * 0.5) * Math.max(dist, 1));   // pixels per metre at the target
            cross.lock((_p.x * 0.5 + 0.5) * vp.width, (-_p.y * 0.5 + 0.5) * vp.height, clamp(px * 0.6, 22, 90));
          } else cross.lock();
        } else cross.lock();
      } else { cross.set(false, 0, false); cross.lock(); hostile = false; }
      updateHolsterMesh();
    },

    dispose() {
      offShot(); offPause(); offRemoved(); cross.dispose();
      for (const id of Object.keys(holsterMeshes)) { holsterMeshes[id].removeFromParent(); delete holsterMeshes[id]; }
    },
  };
  return api;
}
