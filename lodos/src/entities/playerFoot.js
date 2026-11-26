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
// stroke). Swimming into any edge up to 2.6 m above the water climbs out by itself; while a climbable edge is ahead
// (character.climbHint) the jump action shows the prompt "Tırman" and climbs it (also higher walls, up to 4 m).
// On land, jump into a low wall (0.55..1.95 m) mantles onto it (characters.js).
//
// Aim assist (settings.autoAim, on by default; firearms except the rocket launcher): while aiming or firing the
// best head is locked — inside a cone around the view (wider on touch / gamepad and when hip-firing), in range, in
// sight; priority: characters that shot the player in the last 8 s > hostiles (gangs, police while wanted) > police >
// civilians. The camera view is eased onto the locked head (fast snap, then tracking; never an instant jump), so
// the crosshair sits on it; the bracket closes on the head with a pip once the view is on it ("hard" lock). A swipe
// (look input) switches to the next target on that side; dragging the view far off breaks the lock; when the target
// dies the next one is locked at once. Shots go at the locked head (first shot after a pause exactly). Sniper scope:
// a narrow cone, a slow pull that the player's own look input always overrides (fine aim), shots along the reticle.
// Targeting: on every shot the locked head, else the screen-centre ray picks the target — a living character under the crosshair, else the
// closest one whose head / chest lies inside a cone around the ray (generous on touch / gamepad / with autoAim,
// tight on mouse), else (autoAim) the hostile auto-aim lock. With a target the bullet is fired from the real muzzle
// straight at target.head(); the first shot after a pause is perfectly accurate. Without one the classic third-
// person correction aims the muzzle at whatever static point lies under the crosshair.
//
// Scope (weapons with WEAPONS[id].scope, the sniper): aiming (RMB held / touch aim toggle) zooms the camera with
// cameraRig.setZoom(scope FOV), shows the scope overlay and hides the third-person crosshair. Scoped shots go exactly
// through the screen centre (no target assist, no auto-aim lock); the spread falls from 30 % to ~0 over the first
// second of holding the scope, and a slow sway (stronger while moving) is added to the view. Reloading drops the scope.
// Hip-fired, the sniper aims at the chest (not the head) with its full spread.
// Projectile weapons (the rocket launcher): the shot is aimed at the lead point of the auto-aim target (cars with a
// hostile driver, the police helicopter, characters' chests; combat.leadAim) or else under the crosshair.
//   api.scoped (bool), api.scopeK (0..1 steadiness)
// Body stats / skills (gameplay/fitness.js, optional): fitness.canSprint() gates the sprint (stamina), fitness.sprintSpeed(base)
// scales it (fat / stamina), fitness.assistRange(weaponId) scales the aim-assist range (weapon skill).
import * as THREE from 'three';
import { GROUPS } from '../core/config.js';
import { DEG, angleDelta, clamp, clamp01, dampAngle, remap, wrapAngle } from '../core/util.js';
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
const DRAW_TIME = { pistol: 0.32, smg: 0.4, shotgun: 0.46, rifle: 0.46, sniper: 0.5, rocket: 0.6 };
const LONG = { smg: true, shotgun: true, rifle: true, sniper: true, rocket: true };
const BLOOM = { shotgun: 0.5, rifle: 0.3, sniper: 0.7, rocket: 0.9 };
const SCOPE_STEADY = 1.0;       // s holding the scope until the spread reaches ~0
const SWAY = 0.0035, SWAY_MOVE = 0.007;   // rad view sway in the scope (still / moving)
const CLIMB_TEXT = 'Tırman';
const SNAP_RATE = 16, TRACK_RATE = 11;     // 1/s camera ease onto a new lock / while tracking it
const SWIPE = 0.07;                         // rad of decayed look input that switches the lock to the next target
const SWITCH_CONE = 1.0;                    // rad around the view searched for the next target when switching
const ATTACKER_MEMORY = 8;                  // s a character that hurt the player stays top lock priority

const num = (v, d = 0) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d);
const speedOf = (name, d) => { const v = CH[name]; return typeof v === 'number' && v > 0 ? v : d; };

export function createFootControl(game, player, state) {
  // body stats / skills (gameplay/fitness.js): stamina gates the sprint, fat slows it, weapon skill widens the assist range
  const fit = () => { const f = game.fitness; return f && f.isStub !== true ? f : null; };
  const sprintOk = () => { const f = fit(); return !f || typeof f.canSprint !== 'function' || f.canSprint() !== false; };
  const sprintSpeed = () => { const f = fit(); const v = f && typeof f.sprintSpeed === 'function' ? f.sprintSpeed(SPRINT) : SPRINT; return typeof v === 'number' && v > 1 && v < 14 ? v : SPRINT; };
  const assistMul = (wid) => { const f = fit(); const v = f && typeof f.assistRange === 'function' ? f.assistRange(wid) : 1; return typeof v === 'number' && v > 0.3 && v < 3 ? v : 1; };
  const WALK = speedOf('WALK', 1.6), RUN = speedOf('RUN', 5.2), SPRINT = speedOf('SPRINT', 7.2);
  const cross = createCrosshair(game);
  const _o = new THREE.Vector3(), _d = new THREE.Vector3(), _ro = new THREE.Vector3(), _rd = new THREE.Vector3();
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _tgt = new THREE.Vector3(), _p = new THREE.Vector3();
  const _h = new THREE.Vector3(), _c = new THREE.Vector3();
  const rayOpts = { mask: GROUPS.STATIC | GROUPS.VEHICLE | GROUPS.CHARACTER | GROUPS.PROP, ignoreBody: null };
  const losOpts = { mask: GROUPS.STATIC | GROUPS.VEHICLE, ignoreBody: null };
  const fireOpts = { inventory: null, spreadMul: 1 };
  const aimOpts = { range: 45, cone: 0.5 };
  const rocketAim = { range: 160, cone: 0.4, air: true };
  let scoped = false, scopeT = 0, zoomFov = 0, swayX = 0, swayY = 0, hidChar = false;
  const holsterMeshes = {};
  const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _ax = new THREE.Vector3();

  let aiming = false, aimToggle = false, stanceT = 0, inStance = false;
  let lock = null, lockT = 0, centreT = 0, hostile = false, bloom = 0, spread = 0, lookIdle = 1;
  let target = null;                       // head target under / near the crosshair (sampled)
  let drawn = false, drawT = 0, holsterT = 0, idleT = 0, fireQueue = 0, lastShot = -10;
  let cycleT = 0, cyclePending = false, shownHolster = null, lastFirearm = null, lastCurrent = null, wasSwimming = false;
  let climbShown = false, climbHud = false;
  let lockAge = 0, lockErr = 1, swipe = 0, switchCd = 0, losT = 0, lastDead = null;
  const attackers = [];                    // [entity, time, ...] who hurt the player recently (lock priority)

  const offShot = game.events.on('combat:shot', (e) => {
    if (!e || e.owner !== state.character) return;
    bloom = Math.min(1, bloom + (BLOOM[e.weapon] || 0.2));
    cross.kick();
  });
  const offPause = game.events.on('game:paused', (e) => { if (e && e.paused) { cross.set(false, 0, false); cross.lock(); } });
  const offHurt = game.events.on('player:damaged', (e) => {
    const src = e && e.info && e.info.source;
    const c = src && src.character ? src.character : src;
    if (!c || c === state.character || typeof c.head !== 'function') return;
    let i = attackers.indexOf(c);
    if (i < 0) { if (attackers.length >= 16) attackers.splice(0, 2); attackers.push(c, 0); i = attackers.length - 2; }
    attackers[i + 1] = game.time.elapsed;
  });
  const offDied = game.events.on('character:died', (e) => {
    const c = e && e.character;
    if (!c) return;
    if (c === lock) { lastDead = c; lock = null; lockT = 0; }           // the next target is picked at once
    const i = attackers.indexOf(c); if (i >= 0) attackers.splice(i, 2);
  });
  const offRemoved = game.events.on('character:removed', (e) => {
    const c = e && e.character;
    if (!c) return;
    if (c === lock) lock = null;
    if (c === lastDead) lastDead = null;
    const i = attackers.indexOf(c); if (i >= 0) attackers.splice(i, 2);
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

  // ------------------------------------------------------------------ aim assist lock
  /** Recent attacker of the player (hit us within ATTACKER_MEMORY s). */
  function attacker(c) {
    for (let i = 0; i < attackers.length; i += 2) if (attackers[i] === c) return game.time.elapsed - attackers[i + 1] < ATTACKER_MEMORY;
    return false;
  }
  /** Priority bonus (subtracted from the score): attackers > hostiles (gangs, police while wanted) > police > civilians. */
  function priority(c) {
    if (attacker(c)) return 0.55;
    if (isHostile(c)) return 0.32;
    return c.team === 'police' ? 0.05 : 0;
  }
  function losTo(ch, c) {
    const physics = game.physics;
    if (!physics || typeof physics.raycast !== 'function') return true;
    headOf(ch, _a); headOf(c, _h);
    losOpts.ignoreBody = ch.body || null;
    const block = physics.raycast(_a, _h, losOpts);
    losOpts.ignoreBody = null;
    return !block;
  }
  /**
   * Best head to lock: inside `cone` around the camera view, within range, in sight. dirSign ≠ 0: only targets on
   * that side (sign of the view-yaw difference) of the current lock (swipe switch), nearest first. Returns a character or null.
   */
  function bestLock(ch, range, cone, exclude, dirSign) {
    const list = game.characters && !game.characters.isStub ? game.characters.list : null;
    if (!Array.isArray(list)) return null;
    const cam = game.camera.position;
    const rig = game.cameraRig;
    if (typeof rig.aimRay === 'function') rig.aimRay(_ro, _rd); else _rd.set(Math.sin(num(ch.yaw)), 0, Math.cos(num(ch.yaw)));
    _rd.normalize();
    let ref = 0;
    if (dirSign && lock) { headOf(lock, _h); ref = Math.atan2(_h.x - cam.x, _h.z - cam.z); }
    let best = null, bestScore = Infinity;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c === exclude || c === lock && dirSign || !isTargetable(c)) continue;
      const px = c.position.x - ch.position.x, pz = c.position.z - ch.position.z;
      const flat = Math.hypot(px, pz);
      if (flat > range || flat < 0.4) continue;
      headOf(c, _h);
      const vx = _h.x - cam.x, vy = _h.y - cam.y, vz = _h.z - cam.z, len = Math.hypot(vx, vy, vz) || 1;
      const ang = Math.acos(clamp((vx * _rd.x + vy * _rd.y + vz * _rd.z) / len, -1, 1));
      const lim = flat < 4 ? cone * 1.6 : cone;
      let score;
      if (dirSign) {
        const d = angleDelta(ref, Math.atan2(vx, vz));                // + = larger view yaw than the lock
        if (d * dirSign <= 0.01 || ang > SWITCH_CONE) continue;
        score = Math.abs(d) - priority(c) * 0.3;
      } else {
        if (ang > lim) continue;
        score = ang / lim + (flat / range) * 0.3 - priority(c);
      }
      if (score >= bestScore || !losTo(ch, c)) continue;
      best = c; bestScore = score;
    }
    return best;
  }
  function dropLock() { lock = null; lockT = 0; lockAge = 0; lockErr = 1; swipe = 0; losT = 0; }
  /** Keep / pick / switch the lock and ease the camera onto its head (rotate the view, never a jump). */
  function updateLock(ch, dt, range, aiming, scope, scheme, firing) {
    const inp = game.input, rig = game.cameraRig;
    const r = Math.min(range, scope ? 220 : 70);
    const touchy = scheme === 'touch' || scheme === 'gamepad';
    const cone = scope ? 0.1 : (aiming ? 0.3 : 0.45) + (touchy ? 0.1 : 0);
    // swipe (look input) while locked → next target on that side
    const lx = num(inp.lookX);
    swipe = swipe * Math.exp(-dt / 0.15) + lx;
    switchCd = Math.max(0, switchCd - dt);
    if (lock && !scope && Math.abs(swipe) > SWIPE && switchCd <= 0) {
      // the side the view was dragged towards (camera yaw grows with −lookX × lookXSign, see core/camera.js)
      const yawDir = swipe * (game.settings && game.settings.invertX === false ? -1 : 1);
      const next = bestLock(ch, r, cone, null, yawDir > 0 ? 1 : -1);
      if (next) { lock = next; lockAge = 0; lockErr = 1; }
      switchCd = 0.35; swipe = 0;
    }
    // validity: alive, in range, in sight, not looked away from
    if (lock) {
      let ok = isTargetable(lock) && Math.hypot(lock.position.x - ch.position.x, lock.position.z - ch.position.z) < r * 1.1;
      if (ok) {
        losT -= dt;
        if (losT <= 0) { losT = 0.15; ok = losTo(ch, lock); }
      }
      if (ok && lockErr > (scope ? 0.25 : 0.75) && Math.abs(swipe) > SWIPE * 0.5) ok = false;   // dragged the view off it
      if (!ok) { const dead = lock.alive === false; lock = null; lockT = dead ? 0 : LOCK_REFRESH; }
    }
    if (!lock) {
      lockT -= dt;
      if (lockT <= 0) { lockT = LOCK_REFRESH; lock = bestLock(ch, r, cone, lastDead, 0); lockAge = 0; lockErr = 1; losT = 0.15; }
    }
    if (!lock) { lockErr = 1; return; }
    lockAge += dt;
    // ease the view so the crosshair sits on the head: fast at first, gentle tracking after; the player's own look
    // input (fine aim, scope) wins over the pull
    headOf(lock, _h);
    const cam = game.camera.position;
    const dx = _h.x - cam.x, dy = _h.y - cam.y, dz = _h.z - cam.z, flat = Math.hypot(dx, dz) || 1e-3;
    const wantYaw = Math.atan2(dx, dz), wantPitch = Math.atan2(dy, flat);
    const camYaw = num(rig.yaw), camPitch = num(rig.pitch);
    const ey = angleDelta(camYaw, wantYaw), ep = wantPitch - camPitch;
    lockErr = Math.hypot(ey * Math.cos(wantPitch), ep);
    if (rig.mode !== 'character') return;
    const looking = Math.abs(swipe) > SWIPE * 0.35;
    if (looking && (scope || !touchy)) return;
    let rate = lockAge < 0.3 ? SNAP_RATE : TRACK_RATE;
    if (scope) rate = 4;
    if (!firing && !aiming) rate *= 0.6;
    const k = 1 - Math.exp(-rate * dt);
    rig.yaw = wrapAngle(camYaw + ey * k);
    rig.pitch = clamp(camPitch + ep * k, -1.1, 0.9);
  }

  /** "Tırman" prompt on the jump action while a climbable edge is ahead of the swimmer (touch caption / HUD key hint). */
  function climbPrompt(on) {
    const inp = game.input;
    if (!inp || inp.isStub || typeof inp.setPrompt !== 'function') return;
    if (on === climbShown) { if (on && inp.getPrompt('jump') !== CLIMB_TEXT) inp.setPrompt('jump', CLIMB_TEXT); return; }
    climbShown = on;
    const ui = game.ui && !game.ui.isStub && typeof game.ui.prompt === 'function' ? game.ui : null;
    if (on) {
      if (ui && !inp.getPrompt('interact')) { ui.prompt('jump', CLIMB_TEXT); climbHud = true; } else inp.setPrompt('jump', CLIMB_TEXT);
    } else {
      if (climbHud && ui && !inp.getPrompt('interact')) ui.prompt(null);
      climbHud = false;
      inp.setPrompt('jump', null);
    }
  }

  function rest() {
    climbPrompt(false);
    const ch = state.character;
    if (inStance && ch) { ch.face(null); ch.setAim(false, 0); }
    inStance = false; aiming = false; aimToggle = false; stanceT = 0; lock = null; target = null; cyclePending = false;
    if (drawn || holsterT > 0) { drawn = false; holsterT = 0; fireQueue = 0; if (!state.vehicle) setHolstered(true); }
    game.cameraRig.setAim(false);
    setScope(false, 0);
    cross.set(false, 0, false); cross.lock();
    updateHolsterMesh();
  }

  /** Scope view on / off (zoom, overlay, sway reset, player model hidden so it never blocks the view). */
  function setScope(on, fov) {
    const rig = game.cameraRig;
    if (on) {
      if (!scoped) { scoped = true; scopeT = 0; swayX = 0; swayY = 0; }
      if (fov !== zoomFov) { zoomFov = fov; if (typeof rig.setZoom === 'function') rig.setZoom(fov); }
    } else if (scoped || zoomFov) {
      scoped = false; scopeT = 0; zoomFov = 0;
      if (typeof rig.setZoom === 'function') rig.setZoom(null);
      if (rig.mode === 'character') { rig.yaw = num(rig.yaw) - swayX; rig.pitch = num(rig.pitch) - swayY; }
      swayX = 0; swayY = 0;
    }
    cross.scope(scoped);
    const ch = state.character;
    const hide = scoped && scopeT > 0.12;
    if (ch && typeof ch.setVisible === 'function' && hide !== hidChar) { hidChar = hide; ch.setVisible(!hide); }
  }

  const api = {
    get aiming() { return aiming; },
    get lockTarget() { return lock || target; },
    get spread() { return spread; },
    get drawn() { return drawn; },
    get scoped() { return scoped; },
    get scopeK() { return scoped ? clamp01(scopeT / SCOPE_STEADY) : 0; },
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
        climbPrompt(!busy && num(ch.climbHint) > 0 && !ch.climbing);
        if (!busy) {
          const mx = num(inp.moveX), my = num(inp.moveY), mag = Math.min(1, Math.hypot(mx, my));
          if (mag > DEAD) {
            const f = rig.forwardXZ;
            const fx = f && typeof f.x === 'number' ? f.x : Math.sin(num(ch.yaw)), fz = f && typeof f.z === 'number' ? f.z : Math.cos(num(ch.yaw));
            const dx = fx * my - fz * mx, dz = fz * my + fx * mx, len = Math.hypot(dx, dz) || 1;
            ch.move(dx / len, dz / len, inp.down('sprint') && mag > 0.5 && sprintOk() ? SPRINT : mag < 0.55 ? WALK : RUN);
          } else ch.move(0, 0, 0);
          if (inp.pressed('jump')) ch.jump();
        }
        return;
      }
      wasSwimming = false;
      climbPrompt(false);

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
      const range = clamp(num(W && W.range, 60) * assistMul(wid), 5, 400);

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
          if (inp.down('sprint') && mag > 0.5 && !stance && sprintOk()) speed = sprintSpeed();
          if (stance) speed = Math.min(speed, RUN * (aiming ? 0.5 : 0.72));
          ch.move(dx / len, dz / len, speed);
        } else ch.move(0, 0, 0);
        if (inp.pressed('jump') && !stance) ch.jump();
      }

      // ---- aim assist (settings.autoAim): head lock on the best target, camera eased onto it (see header)
      const assistOn = game.settings.autoAim !== false;
      const scopeWeapon = !!(W && W.scope > 0);
      const projWeapon = !!(W && W.projectile);
      const assisted = armed && stance && assistOn && !projWeapon && !downed && !busy;
      if (assisted) updateLock(ch, dt, range, aiming, scopeWeapon && aiming, scheme, firePressed || fireHeld);
      else dropLock();

      // ---- crosshair target sampling (also feeds the facing below)
      const cone = assistOn || scheme === 'touch' || scheme === 'gamepad' ? CONE_ASSIST : CONE_MOUSE;
      let centreHit = null;
      if (armed && !downed) {
        centreT -= dt;
        if (centreT <= 0 || (target && !isTargetable(target))) {
          centreT = CENTRE_SAMPLE;
          centreHit = centreRay(ch, range);
          target = scopeWeapon && aiming ? (centreHit && isTargetable(centreHit.entity) ? centreHit.entity : null) : pickTarget(ch, range, cone, centreHit);
          hostile = !!(target || lock);
        }
      } else { target = null; hostile = false; }
      const aimAt = lock || target;

      // ---- facing
      const camYaw = num(rig.yaw, num(ch.yaw)), camPitch = num(rig.pitch, 0);
      if (stance) {
        muzzleOf(ch, _o);
        if (lock) {
          headOf(lock, _tgt);
          const dx = _tgt.x - ch.position.x, dz = _tgt.z - ch.position.z;
          ch.face(Math.atan2(dx, dz));
          ch.setAim(true, Math.atan2(_tgt.y - _o.y, Math.hypot(dx, dz) || 1));
        } else { ch.face(camYaw); ch.setAim(true, camPitch); }
        inStance = true;
      } else if (inStance) { ch.face(null); ch.setAim(false, 0); inStance = false; }
      rig.setAim(aiming);
      // ---- scope (sniper): zoom + overlay + sway while aiming
      const scopeFov = W && W.scope > 0 && aiming && drawT <= 0 && !inv.isReloading ? W.scope : 0;
      if (scopeFov) {
        scopeT += dt;
        setScope(true, scopeFov);
        if (rig.mode === 'character') {
          const v = ch.velocity, mv = clamp01(Math.hypot(num(v && v.x), num(v && v.z)) / WALK);
          const amp = SWAY * (1 - 0.65 * clamp01(scopeT / (SCOPE_STEADY * 2))) + SWAY_MOVE * mv;
          const t = now;
          const nx = amp * (Math.sin(t * 0.83) + 0.45 * Math.sin(t * 1.91 + 0.7));
          const ny = amp * 0.7 * (Math.sin(t * 1.27 + 1.3) + 0.4 * Math.sin(t * 2.33));
          rig.yaw = num(rig.yaw) + (nx - swayX); rig.pitch = num(rig.pitch) + (ny - swayY);
          swayX = nx; swayY = ny;
        }
      } else if (scoped || zoomFov) setScope(false, 0);

      // ---- trigger
      if (trigger) {
        if (!armed) game.combat.melee(ch);
        else {
          fireQueue = 0; idleT = 0;
          // fresh target for this very shot
          const hit = centreRay(ch, range);
          const scope = scopeWeapon && scoped;
          const proj = !!(W && W.projectile);
          const t = scope ? null : (lock && isTargetable(lock) ? lock : pickTarget(ch, range, cone, hit));
          let lead = null;
          if (proj) {
            lead = t;
            if (!lead && assistOn) { rocketAim.cone = aiming ? 0.22 : 0.4; lead = game.combat.autoAim(ch, rocketAim) || null; }
          }
          fireOpts.spreadMul = aiming ? 0.7 : 1;
          if (scope) fireOpts.spreadMul = 0.3 * (1 - clamp01(scopeT / SCOPE_STEADY));
          if (lead && typeof game.combat.leadAim === 'function') {
            game.combat.leadAim(_o, lead, wid, _d);
            if (aiming) fireOpts.spreadMul = 0.5;
          } else if (t && scopeWeapon) {
            chestOf(t, _tgt);                                               // hip-fired sniper: centre mass, full spread
            _d.subVectors(_tgt, _o);
          } else if (t) {
            headOf(t, _tgt);
            _d.subVectors(_tgt, _o);
            if (now - lastShot >= FIRST_SHOT) fireOpts.spreadMul = 0;       // the first bullet goes where you looked
          } else if (scope) {
            // through the scope the round leaves along the reticle line itself (no muzzle parallax at range)
            _o.copy(_a); _d.copy(_rd);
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
        cross.set(drawT <= 0 && !scoped, clamp(gap, 6, 64), hostile);
        if (aimAt && !scoped) {
          headOf(aimAt, _p);
          if (aimAt !== lock) _p.y -= 0.12;                                 // centre the bracket on head + shoulders (a hard lock: on the head)
          const dist = _p.distanceTo(game.camera.position);
          _p.project(game.camera);
          if (_p.z < 1 && Math.abs(_p.x) < 1.1 && Math.abs(_p.y) < 1.1) {
            const px = vp.height / (2 * Math.tan(game.camera.fov * DEG * 0.5) * Math.max(dist, 1));   // pixels per metre at the target
            cross.lock((_p.x * 0.5 + 0.5) * vp.width, (-_p.y * 0.5 + 0.5) * vp.height, clamp(px * 0.6, 22, 90), aimAt === lock && lockErr < 0.04);
          } else cross.lock();
        } else cross.lock();
      } else { cross.set(false, 0, false); cross.lock(); hostile = false; }
      updateHolsterMesh();
    },

    dispose() {
      setScope(false, 0);
      offShot(); offPause(); offRemoved(); offHurt(); offDied(); cross.dispose();
      for (const id of Object.keys(holsterMeshes)) { holsterMeshes[id].removeFromParent(); delete holsterMeshes[id]; }
    },
  };
  return api;
}
