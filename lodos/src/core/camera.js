// cameraRig — the one camera of the game. See ARCHITECTURE.md ("cameraRig").
//
// Sources, highest priority first: cinematic shot → explicit orbit → menu orbit (game.mode 'menu') → follow
// (third-person character boom / vehicle chase / bonnet). Every change of source cross-fades from the pose
// that was on screen, so there is never a cut unless a blend of 0 is asked for.
//
// Contract: follow(target, mode), yaw, pitch, aimRay(outOrigin, outDir), forwardXZ, cinematic(), endCinematic(),
//           orbit(), shake(), cycleView(), lookBack. Calls audio.setListener and sky.setShadowFocus in lateUpdate.
// Beyond the contract:
//   follow(null)                 stop following (camera stays where it is)
//   follow(target, mode, { blend?=0.55, behind?=false })    behind: start right behind the target
//   yaw / pitch                  are writable (character mode: orbit angles; vehicle mode: writes are ignored)
//   setAim(bool), aiming         over-the-shoulder framing (boom 2.4 m, FOV 50) — driven by the player
//   snap(behind = true)          drop all smoothing / blends this frame (teleport, respawn); behind re-seats the
//                                orbit behind the target
//   view                         0 near chase · 1 far chase · 2 bonnet;  setView(i)
//   mode, target, source         'character' | 'vehicle' | null, the followed entity,
//                                'none' | 'character' | 'vehicle' | 'orbit' | 'menu' | 'cinematic'
//   distance                     current boom length (m) after collision
//   position, forward            stable Vector3s of the rendered camera (after shake)
//   aimRay()                     uses the un-shaken pose (recoil shake never deflects the next shot)
//   speedFactor                  0..1 smoothed share of the followed vehicle's top speed
//   cinematic({ lookAt })        lookAt may be a Vector3-like / [x,y,z] (copied) or an entity with .position (tracked)
//   orbit(center)                center may be a live Vector3 / entity (tracked) or [x,y,z]
//   isCinematic, dispose()
//   setZoom(fov|null)            override the target FOV (degrees, 5..120, before the aspect correction) while set;
//                                eases in/out (~0.15 s) from whatever FOV the active source wants; null restores the
//                                normal behaviour (sniper scope, binoculars). Survives source changes; zoomFov reads it.
//                                baseFov = the FOV the active source wants (before the zoom); core/input.js scales the
//                                look sensitivity by zoomFov / baseFov while zoomed.
//   follow(plane, 'aircraft')    chase camera for entities/aircraft.js: behind and above along the nose (pitch included),
//                                rolls with the plane (smoothed, ~45 % of the bank), FOV widens with airspeed, free
//                                look (drag / right stick) that springs back, lookBack, collision probe near the ground.
//                                The target needs position, velocity, quat (or group.quaternion), def { length, topSpeed }.
// Look sign: input.lookX > 0 means "turn right". Game yaw grows towards +X, which is the camera's LEFT
// (yaw 0 faces +Z, right = (−cos yaw, 0, sin yaw)), so look input is SUBTRACTED from yaw / freeYaw.
// input.lookY > 0 means "look up" and is added to pitch (pitch > 0 looks up).
// The far plane is kept at max(2500, 1.6 × drawDistance): the ocean and sky dome are built for the 2500 m of core.
import * as THREE from 'three';
import { GROUPS } from './config.js';
import { DEG, angleDelta, clamp, clamp01, damp, dampAngle, lerp, smoothstep, wrapAngle } from './util.js';
import { aspectFov, createBoomProbe, makePose, quatFromYawPitch, shakeNoise } from './cameraUtil.js';

// ---- character boom
const BOOM = 4.2, BOOM_AIM = 2.4;
const FOV_FOOT = 62, FOV_AIM = 50;
const HEAD = 1.58, HEAD_AIM = 1.5;          // pivot height above the feet
const SIDE = 0.32, SIDE_AIM = 0.62;         // shoulder offset to the right (m): the head never covers the screen centre
const PITCH_MIN = -1.15, PITCH_MAX = 0.95;  // look down / look up limits
const PITCH_REST = -0.16;
const RECENTRE_AFTER = 2.5;                 // s without look input
const HIDE_BELOW = 0.5, SHOW_ABOVE = 0.7;   // boom lengths at which the followed character is hidden / shown again
// ---- vehicle chase
const FOV_DRIVE = 60, FOV_FAST = 78;
const VIEWS = [
  { len: 0.9, dist: 2.7, up: 0.62, pitch: -0.15, speedDist: 1.3 },   // near chase
  { len: 1.25, dist: 4.8, up: 1.0, pitch: -0.2, speedDist: 2.2 },    // far chase
  null,                                                                // bonnet
];
const FREE_RETURN = 1.5, FREE_RETURN_PARKED = 5;
// ---- aircraft chase
const FOV_AIR = 62, FOV_AIR_FAST = 80, AIR_ROLL = 0.45;
const REVERSE_AFTER = 1.0;
// ---- misc
const NEAR = 0.25, FAR_MIN = 2500;
const TELEPORT_SQ = 12 * 12;

const num = (v, d = 0) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d);
const ease = (t) => t * t * t * (t * (t * 6 - 15) + 10);

function readPoint(src, out) {
  if (!src) return false;
  if (Array.isArray(src)) { out.set(num(src[0]), num(src[1]), num(src[2])); return true; }
  const p = src.position && typeof src.position.x === 'number' ? src.position : src;
  if (typeof p.x !== 'number') return false;
  const x = p.x, y = p.y, z = p.z;
  if (!(x === x && y === y && z === z)) return false;
  out.set(x, y, z);
  return true;
}

export function createCameraRig(game) {
  const cam = game.camera;
  const probe = createBoomProbe(game);
  const sideRay = { mask: GROUPS.STATIC };

  const out = makePose(), cur = makePose(), from = makePose();
  const position = cam.position.clone(), forward = new THREE.Vector3(0, 0, 1), forwardXZ = new THREE.Vector3(0, 0, 1);
  const aimPos = cam.position.clone(), aimFwd = new THREE.Vector3(0, 0, 1);   // un-shaken view: shots never follow the shake
  const _up = new THREE.Vector3(0, 1, 0), _back = new THREE.Vector3(), _right = new THREE.Vector3();
  const _head = new THREE.Vector3(), _pivot = new THREE.Vector3(), _to = new THREE.Vector3(), _v = new THREE.Vector3();
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
  const _yAxis = new THREE.Vector3(0, 1, 0);
  const sm = new THREE.Vector3();             // smoothed follow point
  const ahead = new THREE.Vector3();          // vehicle look-ahead offset
  const vq = new THREE.Quaternion();          // smoothed vehicle orientation (bonnet view)
  const focus = new THREE.Vector3();
  const offs = [];
  const aq = new THREE.Quaternion(), _rq = new THREE.Quaternion(), _zAxis = new THREE.Vector3(0, 0, 1);
  let aqValid = false, aRoll = 0;

  // follow state
  let target = null, mode = null, smValid = false;
  let yaw = 0, pitch = PITCH_REST;
  let aiming = false, aimBlend = 0, sideCur = SIDE, boom = BOOM, idleLook = 0, hidden = null;
  let view = 0, vHead = 0, vHeadVel = 0, vDist = 6, vPitch = VIEWS[0].pitch, freeYaw = 0, freePitch = 0, freeT = 99, revT = 0;
  let speedSm = 0, speedSent = -1, vqValid = false;
  // sources
  const cine = { on: false, pos: new THREE.Vector3(), look: new THREE.Vector3(), track: null, fov: 55 };
  const orb = { on: false, center: null, c: new THREE.Vector3(), radius: 12, height: 4, speed: 0.15, angle: 0 };
  let menuAngle = 0;
  let source = 'none', serial = 0, lastSerial = -1, lastSource = null;
  let nextBlend = -1, blendT = 0, blendDur = 0, hasPose = false, doSnap = false, fovApplied = -1;
  // FOV override (setZoom)
  let zoomFov = null, zoomTarget = 60, zoomK = 0;
  // shake
  let trauma = 0, traumaDecay = 1, shakeT = 0;

  function setFar() {
    const q = game.quality, dd = num(q && q.drawDistance);
    // short user view distance (settings "Görüş mesafesi" ≤ 250 m): clip at the fog wall, so the GPU does not rasterize
    // the ocean / terrain / sky beyond it (sky.js hides the dome and clears to the fog colour then)
    const far = q && q.viewCap && dd <= 250 ? dd * 1.08 + 6 : Math.max(FAR_MIN, dd * 1.6);
    if (cam.near !== NEAR || cam.far !== far) { cam.near = NEAR; cam.far = far; cam.updateProjectionMatrix(); }
  }

  function showTarget() {
    if (hidden) { if (typeof hidden.setVisible === 'function' && !hidden.vehicle) hidden.setVisible(true); hidden = null; }
  }

  function poseAngles() {
    // heading / pitch of the pose that is on screen (used to enter a follow mode without a swing)
    _v.set(0, 0, -1).applyQuaternion(out.quat);
    yaw = Math.atan2(_v.x, _v.z);
    pitch = clamp(Math.asin(clamp(_v.y, -1, 1)), PITCH_MIN, PITCH_MAX);
  }

  function transition(blend) { serial++; nextBlend = blend; }

  // ------------------------------------------------------------------ follow point
  function followPoint(p, dt, lambdaXZ, lambdaY) {
    const dx = p.x - sm.x, dy = p.y - sm.y, dz = p.z - sm.z;
    if (!smValid || dx * dx + dy * dy + dz * dz > TELEPORT_SQ) { sm.copy(p); smValid = true; return; }
    const k = 1 - Math.exp(-lambdaXZ * dt);
    sm.x += dx * k; sm.z += dz * k;
    sm.y += dy * (1 - Math.exp(-lambdaY * dt));
  }

  // ------------------------------------------------------------------ third-person character boom
  // Horizontal look direction. Players reported the standard mapping (drag right = turn right) as backwards on their
  // phone, so 'invertX' (default true) swaps it; the settings menu exposes "Yatay bakışı ters çevir".
  function lookXSign() { const st = game.settings; return st && st.invertX === false ? 1 : -1; }

  function updateCharacter(dt, lx, ly, looking, pose) {
    const t = target;
    if (looking) { yaw = wrapAngle(yaw - lx * lookXSign()); pitch = clamp(pitch + ly, PITCH_MIN, PITCH_MAX); idleLook = 0; } else idleLook += dt;
    aimBlend = damp(aimBlend, aiming ? 1 : 0, 11, dt);

    const v = t.velocity;
    const vx = v ? num(v.x) : 0, vz = v ? num(v.z) : 0;
    if (!aiming && idleLook > RECENTRE_AFTER && vx * vx + vz * vz > 1) {
      // settle behind the direction of travel — but never fight a player who runs towards the camera
      const d = angleDelta(yaw, Math.atan2(vx, vz));
      if (Math.abs(d) < 2.2) {
        const w = smoothstep(RECENTRE_AFTER, RECENTRE_AFTER + 1.2, idleLook);
        yaw = wrapAngle(yaw + d * (1 - Math.exp(-1.3 * w * dt)));
        pitch = damp(pitch, PITCH_REST, 0.9 * w, dt);
      }
    }

    followPoint(t.position, dt, 26, 11);
    const cp = Math.cos(pitch), sp = Math.sin(pitch), sy = Math.sin(yaw), cy = Math.cos(yaw);
    _back.set(-sy * cp, -sp, -cy * cp);
    _right.set(-cy, 0, sy);
    _head.set(sm.x, sm.y + lerp(HEAD, HEAD_AIM, aimBlend), sm.z);

    // shoulder offset, pulled in when a wall is beside the character
    let side = lerp(SIDE, SIDE_AIM, aimBlend);
    const physics = game.physics;
    if (physics && typeof physics.raycast === 'function') {
      _to.copy(_head).addScaledVector(_right, side + 0.34);
      const hit = physics.raycast(_head, _to, sideRay);
      if (hit) side = clamp(hit.distance - 0.34, 0, side);
    }
    sideCur = side < sideCur ? side : Math.min(side, damp(sideCur, side, 7, dt));
    _pivot.copy(_head).addScaledVector(_right, sideCur);

    const want = lerp(BOOM, BOOM_AIM, aimBlend);
    const free = probe(_pivot, _back, _right, want);
    boom = free < boom ? free : Math.min(free, damp(boom, free, 3.4, dt));   // in: at once · out: eased
    pose.pos.copy(_pivot).addScaledVector(_back, boom);
    if (boom < 1.1) pose.pos.y += (1.1 - boom) * 0.22;                        // squeezed against a wall: look over the head
    quatFromYawPitch(pose.quat, yaw, pitch);
    pose.fov = lerp(FOV_FOOT, FOV_AIM, aimBlend);

    if (typeof t.setVisible === 'function') {
      if (!hidden && boom < HIDE_BELOW && !t.vehicle) { t.setVisible(false); hidden = t; }
      else if (hidden && boom > SHOW_ABOVE) showTarget();
    }
    focus.copy(sm);
  }

  // ------------------------------------------------------------------ vehicle chase / bonnet
  function updateVehicle(dt, lx, ly, looking, pose) {
    const t = target, def = t.def || null;
    const len = num(def && def.length, 4.5), h = num(def && def.height, 1.5);
    const v = t.velocity;
    const vx = v ? num(v.x) : 0, vz = v ? num(v.z) : 0;
    const spd = Math.sqrt(vx * vx + vz * vz);
    const tyaw = num(t.yaw);
    const fs = typeof t.speed === 'number' && t.speed === t.speed ? t.speed : vx * Math.sin(tyaw) + vz * Math.cos(tyaw);
    const top = num(def && def.topSpeed, 180) / 3.6;
    speedSm = damp(speedSm, clamp01(spd / (top * 0.92)), 3.5, dt);

    if (fs < -1.2) revT += dt; else if (fs > -0.3) revT = 0;
    const rev = revT > REVERSE_AFTER;

    // heading spring: follows the car, leans towards the direction of travel when the tail steps out
    let want = tyaw;
    if (spd > 4 && fs > 0) want += clamp(angleDelta(tyaw, Math.atan2(vx, vz)), -0.9, 0.9) * 0.5 * smoothstep(4, 14, spd);
    if (rev) want += Math.PI;
    {
      const smoothTime = rev ? 0.3 : lerp(0.46, 0.2, smoothstep(2, 18, spd));
      const omega = 2 / smoothTime, x = omega * dt;
      const e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
      const change = angleDelta(want, vHead);
      const temp = (vHeadVel + omega * change) * dt;
      vHeadVel = (vHeadVel - omega * temp) * e;
      vHead = wrapAngle(want + (change + temp) * e);
    }

    if (looking) { freeYaw = wrapAngle(freeYaw - lx * lookXSign()); freePitch = clamp(freePitch + ly, -0.5, 0.6); freeT = 0; }
    else {
      freeT += dt;
      if (freeT > (spd > 1.5 ? FREE_RETURN : FREE_RETURN_PARKED)) { freeYaw = dampAngle(freeYaw, 0, 4.5, dt); freePitch = damp(freePitch, 0, 4.5, dt); }
    }
    const back = rig.lookBack ? Math.PI : 0;
    const vw = VIEWS[view];
    focus.copy(t.position);

    if (!vw) {
      // bonnet: rides with the body (pitch and roll included), free look on top
      const g = t.group;
      if (g && g.quaternion) {
        if (!vqValid) { vq.copy(g.quaternion); vqValid = true; } else vq.slerp(g.quaternion, 1 - Math.exp(-16 * dt));
      } else { vq.setFromAxisAngle(_yAxis, tyaw); vqValid = true; }
      if (back) _v.set(0, h * 0.82 + 0.1, -len * 0.34); else _v.set(0, h * 0.74 + 0.1, len * 0.2);
      pose.pos.copy(t.position).add(_v.applyQuaternion(vq));
      quatFromYawPitch(_q, freeYaw + back, freePitch - 0.04);
      pose.quat.copy(vq).multiply(_q);
      pose.fov = lerp(FOV_DRIVE + 6, FOV_FAST + 4, smoothstep(0.08, 1, speedSm));
      _v.set(0, 0, -1).applyQuaternion(pose.quat);
      yaw = Math.atan2(_v.x, _v.z); pitch = Math.asin(clamp(_v.y, -1, 1));
      sm.copy(t.position); smValid = true;
      return;
    }
    vqValid = false;

    // look a little ahead along the direction of travel
    const la = Math.min(2.4, spd * 0.07), inv = spd > 0.01 ? la / spd : 0;
    ahead.x = damp(ahead.x, vx * inv, 3, dt); ahead.z = damp(ahead.z, vz * inv, 3, dt);
    const py = t.position.y + h * 0.5 + vw.up;
    if (!smValid || Math.abs(py - sm.y) > 8) sm.y = py; else sm.y = damp(sm.y, py, 8, dt);
    sm.x = t.position.x; sm.z = t.position.z; smValid = true;
    _pivot.set(sm.x + ahead.x, sm.y, sm.z + ahead.z);

    yaw = wrapAngle(vHead + back + freeYaw);
    vPitch = damp(vPitch, vw.pitch - speedSm * 0.03, 5, dt);
    pitch = clamp(vPitch + freePitch, -0.9, 0.5);
    const cp = Math.cos(pitch), sp = Math.sin(pitch), sy = Math.sin(yaw), cy = Math.cos(yaw);
    _back.set(-sy * cp, -sp, -cy * cp);
    _right.set(-cy, 0, sy);
    const wantDist = len * vw.len + vw.dist + speedSm * vw.speedDist;
    const free = probe(_pivot, _back, _right, wantDist);
    vDist = free < vDist ? free : Math.min(free, damp(vDist, free, 3.2, dt));
    pose.pos.copy(_pivot).addScaledVector(_back, vDist);
    quatFromYawPitch(pose.quat, yaw, pitch);
    pose.fov = lerp(FOV_DRIVE, FOV_FAST, smoothstep(0.08, 1, speedSm));
  }

  // ------------------------------------------------------------------ aircraft chase
  function updateAircraft(dt, lx, ly, looking, pose) {
    const t = target, def = t.def || null;
    const len = num(def && def.length, 8);
    const q = t.quat || t.quaternion || (t.group && t.group.quaternion);
    const v = t.velocity;
    const spd = v ? Math.sqrt(num(v.x) ** 2 + num(v.y) ** 2 + num(v.z) ** 2) : 0;
    const top = num(def && def.topSpeed, 240) / 3.6;
    speedSm = damp(speedSm, clamp01(spd / top), 2.5, dt);
    if (q && q.w === q.w) {
      if (!aqValid) { aq.copy(q); aqValid = true; } else aq.slerp(q, 1 - Math.exp(-4.2 * dt));
    } else if (!aqValid) { aq.setFromAxisAngle(_yAxis, num(t.yaw)); aqValid = true; }
    _v.set(0, 0, 1).applyQuaternion(aq);
    const head = Math.atan2(_v.x, _v.z), pa = Math.asin(clamp(_v.y, -1, 1));
    _right.set(-1, 0, 0).applyQuaternion(aq); _to.set(0, 1, 0).applyQuaternion(aq);
    const bank = Math.atan2(-_right.y, _to.y);
    aRoll = damp(aRoll, clamp(bank, -1.4, 1.4) * AIR_ROLL, 3.5, dt);

    if (looking) { freeYaw = wrapAngle(freeYaw - lx * lookXSign()); freePitch = clamp(freePitch + ly, -0.9, 0.9); freeT = 0; }
    else { freeT += dt; if (freeT > FREE_RETURN) { freeYaw = dampAngle(freeYaw, 0, 3.5, dt); freePitch = damp(freePitch, 0, 3.5, dt); } }
    const back = rig.lookBack ? Math.PI : 0;
    yaw = wrapAngle(head + back + freeYaw);
    pitch = clamp((back ? -pa : pa) * 0.75 - 0.13 + freePitch, -1.2, 1.0);
    const cp = Math.cos(pitch), sp = Math.sin(pitch), sy = Math.sin(yaw), cy = Math.cos(yaw);
    _back.set(-sy * cp, -sp, -cy * cp);
    _right.set(-cy, 0, sy);
    _pivot.copy(t.position); _pivot.y += 1.3;
    const want = len * 0.9 + 7 + speedSm * 5;
    const free = probe(_pivot, _back, _right, want);
    vDist = free < vDist ? free : Math.min(free, damp(vDist, free, 2.5, dt));
    pose.pos.copy(_pivot).addScaledVector(_back, vDist);
    pose.pos.y += 1.2 * cp;
    quatFromYawPitch(pose.quat, yaw, pitch);
    _rq.setFromAxisAngle(_zAxis, -aRoll * Math.cos(freeYaw));
    pose.quat.multiply(_rq);
    pose.fov = lerp(FOV_AIR, FOV_AIR_FAST, smoothstep(0.15, 1, speedSm));
    focus.copy(t.position);
    sm.copy(t.position); smValid = true;
  }

  // ------------------------------------------------------------------ scripted sources
  function updateCinematic(pose) {
    if (cine.track) readPoint(cine.track, cine.look);
    pose.pos.copy(cine.pos);
    _v.subVectors(cine.look, cine.pos);
    if (_v.lengthSq() < 1e-8) cine.look.z += 0.01;
    _m.lookAt(cine.pos, cine.look, _up);
    pose.quat.setFromRotationMatrix(_m);
    pose.fov = cine.fov;
    focus.copy(cine.look);
  }

  function updateOrbit(dt, pose, center, radius, height, angle) {
    pose.pos.set(center.x + Math.sin(angle) * radius, center.y + height, center.z + Math.cos(angle) * radius);
    _to.set(center.x, center.y + 1.2, center.z);
    _m.lookAt(pose.pos, _to, _up);
    pose.quat.setFromRotationMatrix(_m);
    pose.fov = 55;
    focus.copy(center);
  }

  function menuCenter(o) {
    if (target && readPoint(target, o)) return;
    const p = game.player;
    if (p && !p.isStub && readPoint(p, o)) return;
    const s = game.world && game.world.size;
    const x = s && typeof s.minX === 'number' ? (s.minX + s.maxX) / 2 : 0, z = s && typeof s.minZ === 'number' ? (s.minZ + s.maxZ) / 2 : 0;
    o.set(x, groundAt(x, z), z);
  }

  function groundAt(x, z) {
    const w = game.world;
    return w && typeof w.heightAt === 'function' ? num(w.heightAt(x, z)) : 0;
  }

  function pickSource() {
    if (cine.on) return 'cinematic';
    if (orb.on) return 'orbit';
    if (game.mode === 'menu') return 'menu';
    if (target && mode && target.position && num(target.position.x, NaN) === target.position.x) return mode;
    return 'none';
  }

  const rig = {
    name: 'cameraRig',
    lookBack: false,
    forwardXZ, position, forward,

    get yaw() { return yaw; },
    set yaw(v) { if (typeof v === 'number' && v === v) yaw = wrapAngle(v); },
    get pitch() { return pitch; },
    set pitch(v) { if (typeof v === 'number' && v === v) pitch = clamp(v, PITCH_MIN, PITCH_MAX); },
    get mode() { return mode; },
    get target() { return target; },
    get source() { return source; },
    get view() { return view; },
    get aiming() { return aiming; },
    get distance() { return mode === 'vehicle' || mode === 'aircraft' ? vDist : boom; },
    get speedFactor() { return speedSm; },
    get isCinematic() { return cine.on; },
    get zoomFov() { return zoomFov; },
    get baseFov() { return out.fov; },

    setZoom(fov) {
      if (fov === null || fov === undefined || fov === false) { zoomFov = null; return; }
      const f = num(fov, NaN);
      if (f !== f) return;
      zoomFov = clamp(f, 5, 120); zoomTarget = zoomFov;
    },

    init() {
      setFar();
      offs.push(game.events.on('quality:changed', setFar));
      out.pos.copy(cam.position); out.quat.copy(cam.quaternion); out.fov = cam.fov;
    },

    follow(t, m, opts) {
      if (!t || !t.position) { showTarget(); target = null; mode = null; return; }
      const nextMode = m === 'vehicle' ? 'vehicle' : m === 'aircraft' ? 'aircraft' : 'character';
      const fresh = !target || !hasPose;
      if (t === target && nextMode === mode) return;
      showTarget();
      const behind = fresh || !!(opts && opts.behind);
      if (!behind) poseAngles();                // keep looking where the camera looks now
      else { yaw = wrapAngle(num(t.yaw)); pitch = PITCH_REST; }
      target = t; mode = nextMode; smValid = false; idleLook = 0;
      if (mode === 'aircraft') { aqValid = false; aRoll = 0; freeYaw = 0; freePitch = 0; freeT = 99; vDist = Math.min(Math.max(vDist, 6), 12); }
      else if (mode === 'vehicle') {
        vHead = yaw; vHeadVel = 0; freeYaw = 0; freePitch = 0; freeT = 99; revT = 0; vqValid = false;
        ahead.set(0, 0, 0); vPitch = pitch; vDist = Math.min(vDist, 7);
      } else { boom = Math.min(boom, BOOM); sideCur = SIDE; aimBlend = aiming ? 1 : 0; }
      transition(fresh ? 0 : num(opts && opts.blend, 0.55));
    },

    setAim(on) { aiming = !!on; },

    snap(behind = true) {
      doSnap = true; smValid = false; vqValid = false; aqValid = false; idleLook = 0;
      if (behind && target) {
        yaw = wrapAngle(num(target.yaw)); pitch = PITCH_REST;
        vHead = yaw; vHeadVel = 0; freeYaw = 0; freePitch = 0; revT = 0; ahead.set(0, 0, 0);
      }
    },

    aimRay(outOrigin, outDir) {
      if (outOrigin) outOrigin.copy(aimPos);
      if (outDir) outDir.copy(aimFwd);
      return outDir || null;
    },

    cinematic(shot) {
      if (!shot || !readPoint(shot.position, cine.pos)) return;
      cine.track = null;
      const la = shot.lookAt;
      if (la && !Array.isArray(la) && la.position) { cine.track = la; readPoint(la, cine.look); }
      else if (!readPoint(la, cine.look)) cine.look.copy(cine.pos).add(forward);
      cine.fov = clamp(num(shot.fov, 55), 10, 100);
      cine.on = true;
      transition(Math.max(0, num(shot.blend, 0)));
    },

    endCinematic(blend = 0.6) {
      if (!cine.on) return;
      cine.on = false; cine.track = null;
      transition(Math.max(0, num(blend, 0.6)));
    },

    orbit(center, opts) {
      if (!center) {
        if (orb.on) { orb.on = false; orb.center = null; transition(0.8); }
        return;
      }
      if (!readPoint(center, orb.c)) return;
      orb.center = Array.isArray(center) ? null : center;
      orb.radius = Math.max(0.5, num(opts && opts.radius, 12));
      orb.height = num(opts && opts.height, 4);
      orb.speed = num(opts && opts.speed, 0.15);
      if (!orb.on) {
        // start from the side the camera is on, so the blend is short
        orb.angle = Math.atan2(out.pos.x - orb.c.x, out.pos.z - orb.c.z);
        orb.on = true;
        transition(hasPose ? 0.8 : 0);
      }
    },

    shake(intensity, seconds) {
      if (!game.settings.cameraShake) return;
      const i = clamp01(num(intensity)), s = Math.max(0.05, num(seconds, 0.3));
      if (i <= 0) return;
      if (i >= trauma) { trauma = i; traumaDecay = i / s; }
    },

    cycleView() { rig.setView((view + 1) % VIEWS.length); return view; },
    setView(i) {
      i = clamp(Math.round(num(i)), 0, VIEWS.length - 1);
      if (i === view) return;
      const bonnet = !VIEWS[i] || !VIEWS[view];
      view = i;
      if (mode === 'vehicle' && bonnet) { freeYaw = 0; freePitch = 0; transition(0.3); }
    },

    lateUpdate(dtIn) {
      const dt = clamp(num(dtIn), 0, 0.1);
      if (dt <= 0) return;
      const input = game.input;
      const playing = game.mode === 'play';
      const lx = playing ? num(input.lookX) : 0, ly = playing ? num(input.lookY) : 0;
      const looking = Math.abs(lx) + Math.abs(ly) > 1e-5;

      source = pickSource();
      if (source !== lastSource || serial !== lastSerial) {
        if (lastSource === 'character' && source !== 'character') showTarget();
        if (source === 'menu') { menuCenter(_pivot); menuAngle = Math.atan2(out.pos.x - _pivot.x, out.pos.z - _pivot.z); }
        from.pos.copy(out.pos); from.quat.copy(out.quat); from.fov = out.fov;
        blendDur = !hasPose ? 0 : nextBlend >= 0 ? nextBlend : source === 'menu' || lastSource === 'menu' ? 1.2 : 0.6;
        blendT = 0; nextBlend = -1; lastSource = source; lastSerial = serial;
      }

      if (source === 'none') {
        // nobody drives the camera: leave it to whoever placed it, but keep the derived vectors and listeners fresh
        out.pos.copy(cam.position); out.quat.copy(cam.quaternion); out.fov = cam.fov; hasPose = false;
        position.copy(cam.position); forward.set(0, 0, -1).applyQuaternion(cam.quaternion);
        aimPos.copy(position); aimFwd.copy(forward);
        focus.copy(cam.position);
      } else {
        if (source === 'cinematic') updateCinematic(cur);
        else if (source === 'orbit') {
          if (orb.center) readPoint(orb.center, orb.c);
          orb.angle = wrapAngle(orb.angle + orb.speed * dt);
          updateOrbit(dt, cur, orb.c, orb.radius, orb.height, orb.angle);
        } else if (source === 'menu') {
          menuCenter(_pivot);
          menuAngle = wrapAngle(menuAngle + 0.07 * dt);
          updateOrbit(dt, cur, _pivot, 15, 5.5, menuAngle);
        } else if (source === 'vehicle') updateVehicle(dt, lx, ly, looking, cur);
        else if (source === 'aircraft') updateAircraft(dt, lx, ly, looking, cur);
        else updateCharacter(dt, lx, ly, looking, cur);

        if (doSnap) { blendT = blendDur; doSnap = false; }
        if (blendT < blendDur) {
          blendT += dt;
          const k = ease(clamp01(blendT / blendDur));
          out.pos.lerpVectors(from.pos, cur.pos, k);
          out.quat.slerpQuaternions(from.quat, cur.quat, k);
          out.fov = lerp(from.fov, cur.fov, k);
        } else { out.pos.copy(cur.pos); out.quat.copy(cur.quat); out.fov = cur.fov; }

        const o = out.pos, q = out.quat;
        if (!(o.x === o.x && o.y === o.y && o.z === o.z && q.x === q.x && q.w === q.w && out.fov === out.fov)) {
          // a NaN slipped in from a target: hold the last rendered pose and restart the smoothing
          out.pos.copy(position); out.quat.copy(cam.quaternion); out.fov = FOV_DRIVE; smValid = false; vHeadVel = 0; blendT = blendDur;
        }
        if (source === 'character' || source === 'vehicle' || source === 'aircraft') {
          let floor = groundAt(o.x, o.z) + 0.22;
          // never under the sea surface (the ocean is one-sided: from below the swimmer would hang in the sky)
          const w = game.world, coast = w && w.layout && w.layout.coast;
          if (coast && typeof w.isSea === 'function' && w.isSea(o.x, o.z)) floor = Math.max(floor, num(coast.seaLevel, -0.5) + 0.3);
          if (o.y < floor && o.y > floor - 30) o.y = floor;
        }
        hasPose = true;

        // shake + high-speed vibration on top of the smooth pose
        cam.position.copy(o); cam.quaternion.copy(q);
        const vib = source === 'vehicle' && game.settings.cameraShake ? Math.max(0, speedSm - 0.6) * 0.012 : 0;
        if (trauma > 0 || vib > 0) {
          shakeT += dt;
          const a = trauma * Math.sqrt(trauma) + vib;
          _e.set(shakeNoise(shakeT, 0) * 0.032 * a, shakeNoise(shakeT, 1) * 0.032 * a, shakeNoise(shakeT, 2) * 0.022 * a, 'YXZ');
          cam.quaternion.multiply(_q.setFromEuler(_e));
          const s = trauma * trauma * 0.09;
          cam.position.x += shakeNoise(shakeT, 3) * s; cam.position.y += shakeNoise(shakeT, 4) * s; cam.position.z += shakeNoise(shakeT, 5) * s;
          trauma = Math.max(0, trauma - traumaDecay * dt);
        }
        zoomK = damp(zoomK, zoomFov !== null ? 1 : 0, 16, dt);
        if (zoomK < 0.002 && zoomFov === null) zoomK = 0;
        const fov = aspectFov(zoomK > 0 ? lerp(out.fov, zoomTarget, zoomK) : out.fov, game.viewport.aspect);
        if (Math.abs(fov - fovApplied) > 0.01 || Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; fovApplied = fov; cam.updateProjectionMatrix(); }
        position.copy(cam.position);
        forward.set(0, 0, -1).applyQuaternion(cam.quaternion);
        aimPos.copy(o); aimFwd.set(0, 0, -1).applyQuaternion(q);
        cam.updateMatrixWorld();        // keeps matrixWorldInverse current for everyone who projects points (crosshair, HUD)
      }

      // movement reference: where the un-shaken camera looks, flattened
      _v.set(0, 0, -1).applyQuaternion(out.quat);
      const fl = Math.hypot(_v.x, _v.z);
      if (fl > 1e-4) forwardXZ.set(_v.x / fl, 0, _v.z / fl);

      const speed = source === 'vehicle' ? smoothstep(0.45, 1, speedSm) : source === 'aircraft' ? smoothstep(0.55, 1, speedSm) * 0.6 : 0;
      if (source !== 'vehicle' && source !== 'aircraft') speedSm = damp(speedSm, 0, 4, dt);
      if (Math.abs(speed - speedSent) > 0.004 || (speed === 0 && speedSent !== 0)) { speedSent = speed; game.postfx.setSpeed(speed); }

      _v.set(0, 1, 0).applyQuaternion(cam.quaternion);
      game.audio.setListener(position, forward, _v);
      game.sky.setShadowFocus(focus);
    },

    dispose() {
      for (const off of offs) off();
      offs.length = 0;
      showTarget();
      target = null; mode = null; cine.on = false; orb.on = false;
      if (speedSent > 0) game.postfx.setSpeed(0);
    },
  };
  return rig;
}
