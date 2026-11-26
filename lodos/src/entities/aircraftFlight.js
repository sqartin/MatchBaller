// Arcade-but-believable flight model for the 'aircraft' system (kinematic integration, no cannon dynamics).
//
//   stepFlight(plane, h, env) → null | 'crash' | 'ditch' | 'touchdown'
//     plane: Aircraft (entities/aircraft.js) — reads def.flight, controls { pitch, roll, yaw, throttle, brake },
//            engineOn, assist, skillK? (0..1 flying skill: steadier rates, shorter stall drop); writes position, velocity, quat, rpm, onGround and the telemetry fields
//            (airspeed, alpha, beta, bank, pitchAngle, heading, vs, stall, crashInfo).
//     env:   { surface(x, z, y) → { y, water } (reused), G, ceiling, inBoundsGuide(plane) → { roll, pitch, active } }
//
// Model (all accelerations, mass-independent):
//   thrust   along the nose: flight.thrust · engineCurve(rpm) · (1 − V / vProp) (prop) · ceiling fade
//   lift     kL · V² · CL(α) along the airframe "up" projected perpendicular to the velocity; CL = CL0 + CLa·α up to the
//            stall angle, then breaks down; capped at maxG · g (g limiter)
//   drag     (cd0 + ki·CL²) · V² against the velocity;  side force kSide · (sideslip velocity) (fuselage + fin)
//   gravity  env.G
// Attitude: body rates are driven so that the nose FOLLOWS the flight path (the velocity's own turn rate) plus a stability
// term towards the commanded angle of attack (elevator) / zero sideslip; the ailerons command a roll rate. A banked
// plane therefore turns by itself (coordinated turn). Assist (default on, settings.flightAssist): with the stick
// released the wings level and the elevator holds level flight; banking adds the extra lift a level turn needs.
// Stall: α beyond the stall angle at low speed → the lift collapses and the nose drops for ~1 s (wing drop).
// Ground: wheels keep the plane on the surface (lateral slip killed, nose-wheel steering with rudder / stick, brakes,
// rolling resistance); the nose can only be raised near vRot. Touchdown sink > 6 m/s, bank > 0.3 rad or nose-first
// → crash; touching water → ditch (fast: crash).
import * as THREE from 'three';
import { clamp, damp, smoothstep } from '../core/util.js';

const _f = new THREE.Vector3(), _u = new THREE.Vector3(), _r = new THREE.Vector3(), _vh = new THREE.Vector3();
const _acc = new THREE.Vector3(), _ld = new THREE.Vector3(), _w = new THREE.Vector3(), _dq = new THREE.Quaternion();
const _eul = new THREE.Euler(0, 0, 0, 'YXZ');

export const MAX_SINK = 6;          // m/s vertical speed a gear survives
const WATER_CRASH_SPEED = 50;       // m/s: faster than this the water is concrete

function clCurve(F, a) {
  const as = F.aStall;
  if (a <= as && a >= -as) return F.CL0 + F.CLa * a;
  const peak = F.CL0 + F.CLa * as * Math.sign(a);
  const over = Math.abs(a) - as;
  return peak * Math.max(0.35, 1 - over * 3.2);
}

/** Thrust share of the engine at rpm (idle 0.22 → small idle thrust, 1 → full). */
function engineCurve(F, rpm) { return rpm <= 0.22 ? F.idle * rpm / 0.22 : F.idle + (1 - F.idle) * (rpm - 0.22) / 0.78; }

export function stepFlight(pl, h, env) {
  const def = pl.def, F = def.flight, c = pl.controls, G = env.G;
  const pos = pl.position, vel = pl.velocity, q = pl.quat;
  _f.set(0, 0, 1).applyQuaternion(q);
  _u.set(0, 1, 0).applyQuaternion(q);
  _r.set(-1, 0, 0).applyQuaternion(q);

  const V = vel.length();
  if (V > 1e-3) _vh.copy(vel).multiplyScalar(1 / V); else _vh.copy(_f);
  const vf = vel.dot(_f), vu = vel.dot(_u), vr = vel.dot(_r);
  const alpha = V > 2 ? Math.atan2(-vu, Math.max(Math.abs(vf), 0.5)) : 0;
  const beta = V > 2 ? Math.atan2(vr, Math.max(Math.abs(vf), 0.5)) : 0;
  const bank = Math.atan2(-_r.y, _u.y);
  const pitchA = Math.asin(clamp(_f.y, -1, 1));
  const gamma = V > 2 ? Math.asin(clamp(_vh.y, -1, 1)) : 0;

  // ---- engine
  const rpmT = pl.engineOn ? 0.22 + 0.78 * clamp(c.throttle, 0, 1) : Math.min(0.35, V / 120);
  pl.rpm = damp(pl.rpm, rpmT, pl.engineOn ? 1.8 : 0.8, h);
  const ceil = 1 - smoothstep(env.ceiling - 80, env.ceiling, pos.y);
  let thrust = pl.engineOn ? F.thrust * engineCurve(F, pl.rpm) * ceil : 0;
  if (F.vProp > 0) thrust *= Math.max(0, 1 - V / F.vProp);

  // ---- aero
  const qd = V * V;
  const CL = clCurve(F, alpha);
  let lift = F.kL * qd * CL;
  const liftCap = F.maxG * G;
  if (lift > liftCap) lift = liftCap; else if (lift < -liftCap * 0.5) lift = -liftCap * 0.5;
  _ld.copy(_u).addScaledVector(_vh, -_u.dot(_vh));
  const ll = _ld.length();
  if (ll > 1e-4) _ld.multiplyScalar(1 / ll); else _ld.copy(_u);
  // a windmilling propeller / spooled-down engine at idle adds drag (lets the plane slow down on an approach)
  const idleDrag = (F.vProp > 0 ? 1.6 : 0.9) * clamp((0.45 - pl.rpm) / 0.23, 0, 1) * Math.min(1, V / 20);
  const drag = (F.cd0 + F.ki * CL * CL) * qd + idleDrag;
  _acc.set(0, -G, 0)
    .addScaledVector(_f, thrust)
    .addScaledVector(_ld, lift)
    .addScaledVector(_vh, -drag)
    .addScaledVector(_r, -vr * F.kSide);

  pl.airspeed = V; pl.alpha = alpha; pl.beta = beta; pl.bank = bank; pl.pitchAngle = pitchA;
  pl.heading = Math.atan2(_f.x, _f.z); pl.lift = lift;

  // ---- surface below
  const surf = env.surface(pos.x, pos.z, pos.y);
  const gearY = surf.y + def.gearH;

  if (pl.onGround) {
    // ======================================================== on the wheels
    if (surf.water) { pl.crashInfo = 'water'; return V > WATER_CRASH_SPEED ? 'crash' : 'ditch'; }
    let hd = pl.heading;
    const fx = Math.sin(hd), fz = Math.cos(hd);
    let fs = vel.x * fx + vel.z * fz;
    // longitudinal: thrust, drag, rolling resistance, brakes (friction never reverses the motion)
    const aero = thrust - drag * Math.sign(fs);
    const fric = F.roll * (surf.soft ? 3 : 1) + clamp(c.brake, 0, 1) * F.brake;
    fs += aero * h;
    if (fs > 0) fs = Math.max(0, fs - fric * h); else if (fs < 0) fs = Math.min(0, fs + fric * h);
    if (fs < -3) fs = -3;
    // nose-wheel steering: rudder, or the stick sideways (touch / gamepad)
    const steer = clamp(Math.abs(c.yaw) > 0.05 ? c.yaw : c.roll, -1, 1);
    const sr = F.steerRate * clamp(1 - Math.abs(fs) / 45, 0.22, 1) * clamp(Math.abs(fs) / 1.5, 0, 1) * Math.sign(fs || 1);
    hd -= steer * sr * h;
    pl.yawRate = steer * sr; pl.pitchRate = 0; pl.rollRate = 0;
    // pitch: ground slope + rotation near vRot
    const s1 = env.surface(pos.x + Math.sin(hd) * 2.5, pos.z + Math.cos(hd) * 2.5, pos.y).y;
    const s0 = env.surface(pos.x - Math.sin(hd) * 2.5, pos.z - Math.cos(hd) * 2.5, pos.y).y;
    const slope = clamp(Math.atan2(s1 - s0, 5), -0.15, 0.15);
    const rot = c.pitch > 0 ? c.pitch * F.rotMax * smoothstep(F.vRot * 0.8, F.vRot, V) : 0;
    pl.gPitch = damp(pl.gPitch, slope + rot, 3.5, h);
    _eul.set(-pl.gPitch, hd, 0, 'YXZ');
    q.setFromEuler(_eul);
    // vertical: lift against gravity
    const liftY = lift * _ld.y;
    let vy = (vel.y > 0 ? vel.y : 0) + (liftY - G + thrust * Math.sin(pl.gPitch)) * h;
    if (vy <= 0 || (pl.gPitch < rot * 0.5 && liftY < G)) vy = 0;
    vel.set(Math.sin(hd) * fs, vy, Math.cos(hd) * fs);
    pos.x += vel.x * h; pos.z += vel.z * h;
    if (vy > 0) {
      pos.y += vy * h;
      if (pos.y > gearY + 0.08) { pl.onGround = false; pl.airT = 0; pl.rollRate = 0; pl.pitchRate = 0; }
    } else pos.y = env.surface(pos.x, pos.z, pos.y).y + def.gearH;
    pl.stall = false;
    pl.vs = vel.y;
    return null;
  }

  // ============================================================ airborne
  pl.airT += h;
  const authA = clamp(V / F.vCtrl, 0.25, 1);
  const auth = Math.max(0.06, Math.min(1, (V / F.vCtrl) * (V / F.vCtrl)));
  let pitchIn = clamp(c.pitch, -1, 1), rollIn = clamp(c.roll, -1, 1);
  const yawIn = clamp(c.yaw, -1, 1);
  const guide = env.guide ? env.guide(pl) : null;
  if (guide && guide.active > 0) {
    const w = guide.active;
    rollIn = rollIn * (1 - w) + guide.roll * w;
    pitchIn = pitchIn * (1 - w) + guide.pitch * w;
  }
  const assist = pl.assist !== false;

  // commanded angle of attack (elevator): level-flight alpha (incl. the bank) when the stick is released
  const cosB = Math.max(Math.cos(bank), 0.5);
  const qq = Math.max(F.kL * qd, 1e-3);
  const levelAlpha = clamp((G / qq / cosB - F.CL0) / F.CLa, -0.12, F.aStall - 0.03);
  const range = clamp((F.maxG * G / qq - F.CL0) / F.CLa, 0.03, F.aStall + 0.05);
  let base;
  if (assist && Math.abs(pitchIn) < 0.05) base = clamp(levelAlpha - gamma * 0.6, -0.1, F.aStall - 0.03);
  else base = clamp((G / qq) * (1 / cosB - 1) / F.CLa, 0, 0.08);           // auto-coordination: keep the turn level
  let aT = pitchIn >= 0 ? base + pitchIn * Math.max(0, range - base) : base + pitchIn * (range + base);
  // stall break
  pl.stall = alpha > F.aStall && V < F.vStall * 1.6;
  if (pl.stall && pl.stallT <= 0) { pl.stallT = 1.1 * (1 - 0.45 * (pl.skillK > 0 ? Math.min(1, pl.skillK) : 0)); pl.stallRoll = (pl.position.x * 7.13 + pl.position.z) % 2 > 1 ? 1 : -1; }
  if (pl.stallT > 0) { pl.stallT -= h; aT = Math.min(aT, -0.04); }

  // the flight path's own turn rate (nose follows the velocity)
  let pathPitch = 0, pathYaw = 0;
  if (V > 2) {
    _w.crossVectors(_vh, _acc).multiplyScalar(1 / V);
    pathPitch = _w.dot(_r);
    pathYaw = -_w.dot(_u);
  }
  const pitchT = pathPitch + F.kAlpha * (aT - alpha) * authA;
  const yawT = pathYaw + F.kBeta * beta * authA + yawIn * F.yawRate * auth;
  let rollT;
  if (assist && Math.abs(rollIn) < 0.05 && !(guide && guide.active > 0.05)) rollT = clamp(-bank * 1.8, -0.9, 0.9) * Math.max(auth, 0.3);
  else rollT = rollIn * F.rollRate * auth;
  if (pl.stallT > 0) rollT += pl.stallRoll * 0.9;
  const sk = pl.skillK > 0 ? Math.min(1, pl.skillK) : 0;          // flying skill (gameplay/fitness.js): crisper, steadier rates
  pl.pitchRate = clamp(damp(pl.pitchRate, pitchT, 9 * (1 + 0.5 * sk), h), -2.2, 2.2);
  pl.yawRate = clamp(damp(pl.yawRate, yawT, 7 * (1 + 0.5 * sk), h), -1.5, 1.5);
  pl.rollRate = clamp(damp(pl.rollRate, rollT, 6 * (1 + 0.5 * sk), h), -3.5, 3.5);

  // integrate attitude (body rates: nose up = −X, yaw right = −Y, roll right = +Z)
  _w.set(-pl.pitchRate * h, -pl.yawRate * h, pl.rollRate * h);
  const ang = _w.length();
  if (ang > 1e-9) { _dq.setFromAxisAngle(_w.multiplyScalar(1 / ang), ang); q.multiply(_dq).normalize(); }

  // integrate motion
  vel.addScaledVector(_acc, h);
  if (pos.y > env.ceiling && vel.y > 0) vel.y *= 0.9;
  pos.addScaledVector(vel, h);
  if (pos.y > env.ceiling + 15) pos.y = env.ceiling + 15;
  pl.vs = vel.y;

  // ---- contact with the surface
  const surf2 = env.surface(pos.x, pos.z, pos.y);
  // lowest airframe points: wingtips, tail, nose
  _f.set(0, 0, 1).applyQuaternion(q); _u.set(0, 1, 0).applyQuaternion(q); _r.set(-1, 0, 0).applyQuaternion(q);
  const half = def.span * 0.5;
  const tipL = pos.y - _r.y * half + _u.y * 0.9, tipR = pos.y + _r.y * half + _u.y * 0.9;
  const tail = pos.y - _f.y * def.tail + _u.y * 0.2, nose = pos.y + _f.y * def.nose - _u.y * 0.2;
  // a tail scrape on rotation / a soft flare is forgiven: the airframe is pushed back up (no crash)
  if (tail - surf2.y < 0.05 && vel.y > -4 && tail <= Math.min(tipL, tipR, nose)) {
    pos.y += 0.05 - (tail - surf2.y);
    if (vel.y < 0) vel.y = 0;
    if (pl.pitchRate > 0) pl.pitchRate = 0;
    pl.scrape = (pl.scrape || 0) + 1;
  }
  const low = Math.min(tipL, tipR, pos.y - _f.y * def.tail + _u.y * 0.2 + (tail - surf2.y < 0.05 && vel.y >= -4 ? 1 : 0), nose) - surf2.y;
  const wheels = pos.y - def.gearH * Math.max(0.3, _u.y) - surf2.y;
  if (surf2.water && (wheels <= 0 || low <= 0)) {
    pl.crashInfo = 'water';
    return V > WATER_CRASH_SPEED || vel.y < -18 ? 'crash' : 'ditch';
  }
  if (low <= 0.02 && V > 6) { pl.crashInfo = 'strike'; return 'crash'; }
  if (wheels <= 0) {
    const b2 = Math.atan2(-_r.y, _u.y), p2 = Math.asin(clamp(_f.y, -1, 1));
    if (vel.y < -MAX_SINK) { pl.crashInfo = 'sink'; return 'crash'; }
    if (Math.abs(b2) > 0.3 && V > 8) { pl.crashInfo = 'bank'; return 'crash'; }
    if (p2 < -0.14 && V > 12) { pl.crashInfo = 'nose'; return 'crash'; }
    if (_u.y < 0.5) { pl.crashInfo = 'flip'; return 'crash'; }
    // touchdown
    pl.onGround = true;
    pl.gPitch = clamp(p2, -0.05, F.rotMax);
    pl.touchdownVs = vel.y;
    vel.y = 0;
    pos.y = surf2.y + def.gearH;
    pl.rollRate = 0; pl.pitchRate = 0;
    pl.stallT = 0;
    return 'touchdown';
  }
  return null;
}
