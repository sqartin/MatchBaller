// Gear pose layer for characterAnim.js (gameplay/gear.js: parachute, jetpack, bicycles). Runs after every other layer
// of Animator.update (before the bones are written, so the weapon-hold IK still applies on top) and blends a full-body
// pose by anim.w.gear (damped in / out). Input: anim.in.gear = a plain object owned by the gear module (read only here):
//   { name: 'freefall', dive 0..1, turn -1..1 (+ right), flail 0..1 (no parachute: panic) }
//       belly-to-earth arch (pelvis pitched forward ~80°, arms spread with bent elbows, knees bent), dive = arms swept
//       back along the body and head down, turn = roll + asymmetric arms; constant wind flutter.
//   { name: 'chute', steer -1..1, flare 0..1, swing (rad), deploy 0..1 }
//       hanging in the harness, hands up on the steering toggles (the toggle of the turn side pulled down), legs together
//       and dangling, flare = both toggles down + legs forward for the landing; deploy < 1 = the opening shock.
//   { name: 'jetpack', fwd -1..1, side -1..1 (+ right), vy (m/s), thrust 0..1 }
//       upright hover, the body tilts into the travel direction, legs together and trailing, hands on the throttle grips
//       (the arms are left to the aim / weapon IK while aiming).
//   { name: 'pedal', crank (rad, 0 = left pedal at the top), bbF, bbD (bottom bracket forward of / below the hip joint, m),
//     crankR (m), tilt (pelvis pitch, rad), reach 0..1 (bars low / far → high / near), stand 0..1, hop 0..1, steer -1..1 }
//       seated rider (riderPose 'ride'): both legs follow the pedals through the two-bone leg IK (in the pitched pelvis
//       frame), ankling; standing on the pedals raises the pelvis; hands stay on the bars.
// Allocation-free; anim.gearGrip (0..1) closes the hands (characterAnim hand curl).
import { BONE as B } from './characterModel.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const dampK = (lambda, dt) => 1 - Math.exp(-lambda * dt);
const num = (v, d = 0) => (typeof v === 'number' && v === v ? v : d);
const _la = new Float64Array(6);

/** Returns the new hipsY (hips offset from the rest height). */
export function gearLayer(a, dt, t, hipsY, limp) {
  const I = a.in, W = a.w, G = I.gear;
  const on = !!G && !limp;
  if (G) a.gearSt = G;
  const g = a.gearSt;
  W.gear += ((on ? 1 : 0) - W.gear) * dampK(on ? (g && g.name === 'pedal' ? 14 : 8) : 6, dt);
  if (!g || W.gear < 0.002) { a.gearGrip = 0; if (!G) a.gearSt = null; return hipsY; }
  const w = W.gear;
  switch (g.name) {
    case 'freefall': return freefall(a, g, w, t, hipsY);
    case 'chute': return chute(a, g, w, t, hipsY);
    case 'jetpack': return jetpack(a, g, w, t, hipsY);
    case 'pedal': return pedal(a, g, w, t, hipsY);
    default: return hipsY;
  }
}

function freefall(a, g, w, t, hipsY) {
  const dive = clamp(num(g.dive), 0, 1), turn = clamp(num(g.turn), -1, 1), fl = clamp(num(g.flail), 0, 1);
  const f = Math.sin(t * 17.3) * 0.035 + Math.sin(t * 29.1) * 0.02;            // wind flutter
  const q = t * 6.1, wa = fl * Math.sin(q), wb = fl * Math.cos(q * 1.13);
  const arch = 1 - dive;
  a._blend(B.HIPS, 1.3 + 0.32 * dive, 0, -0.38 * turn, w);
  a._blend(B.SPINE, -0.22 * arch + 0.05, 0, -0.08 * turn, w);
  a._blend(B.CHEST, -0.12 * arch, 0.06 * turn, 0, w);
  a._blend(B.NECK, -0.42 * arch - 0.2 * dive, 0, 0, w);
  a._blend(B.HEAD, -0.32 * arch - 0.15 * dive + f, 0, 0, w);
  a._blend(B.SHL, 0, 0, 0.12 * arch, w); a._blend(B.SHR, 0, 0, -0.12 * arch, w);
  // arms: spread (box position) ↔ swept back along the body (dive); the turn side drops, the other rises
  // box: upper arms raised past the shoulders towards the head (arch), elbows soft; the turn side drops
  const zl = 2.05 * arch + 0.28 * dive - 0.45 * turn + 0.6 * wa, zr = -(2.05 * arch + 0.28 * dive + 0.45 * turn) - 0.6 * wb;
  a._blend(B.UAL, 0.25 * arch + 0.55 * dive + f + 0.5 * wb, 0, zl, w);
  a._blend(B.UAR, 0.25 * arch + 0.55 * dive - f + 0.5 * wa, 0, zr, w);
  a._blend(B.LAL, -0.45 * arch - 0.08 * dive - 0.4 * fl * (0.5 + 0.5 * wa), 0, 0.25 * arch, w);
  a._blend(B.LAR, -0.45 * arch - 0.08 * dive - 0.4 * fl * (0.5 + 0.5 * wb), 0, -0.25 * arch, w);
  a._blend(B.HAL, 0.1, 0, 0, w); a._blend(B.HAR, 0.1, 0, 0, w);
  // legs: knees bent (shins up) and apart in the box, straight and together in the dive; panic kicks
  a._blend(B.ULL, 0.12 + 0.08 * dive + 0.35 * wa, 0, 0.26 * arch + 0.04, w);
  a._blend(B.ULR, 0.12 + 0.08 * dive + 0.35 * wb, 0, -0.26 * arch - 0.04, w);
  a._blend(B.LLL, 0.95 * arch + 0.08 + f + 0.5 * fl * (0.5 + 0.5 * wb), 0, 0, w);
  a._blend(B.LLR, 0.95 * arch + 0.08 - f + 0.5 * fl * (0.5 + 0.5 * wa), 0, 0, w);
  a._blend(B.FTL, 0.65, 0, 0, w); a._blend(B.FTR, 0.65, 0, 0, w);
  a.gearGrip = 0;
  return hipsY * (1 - w);
}

function chute(a, g, w, t, hipsY) {
  const st = clamp(num(g.steer), -1, 1), fl = clamp(num(g.flare), 0, 1), sw = num(g.swing), dep = clamp(num(g.deploy, 1), 0, 1);
  const L = clamp(-st, 0, 1), R = clamp(st, 0, 1);            // toggle pulled on that side
  const shock = (1 - dep) * Math.sin(dep * Math.PI);
  const breath = Math.sin(t * 1.7) * 0.03;
  a._blend(B.HIPS, -0.06 + 0.12 * sw - 0.15 * fl + 0.25 * shock, 0, -0.16 * st, w);
  a._blend(B.SPINE, 0.06 + 0.1 * fl, 0, 0.05 * st, w);
  a._blend(B.CHEST, 0.02, 0, 0, w);
  a._blend(B.NECK, 0.1 + 0.12 * fl, -0.12 * st, 0, w);
  a._blend(B.HEAD, 0.18 + 0.1 * fl, -0.18 * st, 0, w);
  a._blend(B.SHL, 0, 0, 0.18 * (1 - fl), w); a._blend(B.SHR, 0, 0, -0.18 * (1 - fl), w);
  // hands up on the toggles (above / in front of the shoulders); pulling one = that arm comes down
  const upL = (1 - fl) * (1 - 0.75 * L), upR = (1 - fl) * (1 - 0.75 * R);
  a._blend(B.UAL, -0.95 - 1.55 * upL + breath, 0, 0.32 + 0.08 * upL, w);
  a._blend(B.UAR, -0.95 - 1.55 * upR - breath, 0, -0.32 - 0.08 * upR, w);
  a._blend(B.LAL, -0.35 - 0.75 * (1 - upL), 0, 0, w);
  a._blend(B.LAR, -0.35 - 0.75 * (1 - upR), 0, 0, w);
  a._blend(B.HAL, 0, 0, 0, w); a._blend(B.HAR, 0, 0, 0, w);
  // legs together, dangling (slightly forward under the seat strap), toes down; flare = legs forward, knees soft
  const sway = Math.sin(t * 2.3) * 0.05;
  a._blend(B.ULL, -0.22 - 0.45 * fl + sway - 0.4 * shock, 0, 0.05, w);
  a._blend(B.ULR, -0.26 - 0.45 * fl - sway - 0.4 * shock, 0, -0.05, w);
  a._blend(B.LLL, 0.32 + 0.25 * fl + 0.3 * shock, 0, 0, w);
  a._blend(B.LLR, 0.38 + 0.25 * fl + 0.3 * shock, 0, 0, w);
  a._blend(B.FTL, 0.5 - 0.35 * fl, 0, 0, w); a._blend(B.FTR, 0.55 - 0.35 * fl, 0, 0, w);
  a.gearGrip = 1;
  return hipsY * (1 - w);
}

function jetpack(a, g, w, t, hipsY) {
  const fwd = clamp(num(g.fwd), -1, 1), side = clamp(num(g.side), -1, 1), th = clamp(num(g.thrust), 0, 1);
  const vib = Math.sin(t * 31) * 0.012 * th, bob = Math.sin(t * 2.1) * 0.04;
  a._blend(B.HIPS, 0.3 * fwd, 0, -0.22 * side, w);
  a._blend(B.SPINE, 0.04 + 0.08 * fwd, 0, -0.05 * side, w);
  a._blend(B.NECK, -0.1 * fwd, 0, 0, w);
  a._blend(B.HEAD, -0.08 * fwd, 0, 0.06 * side, w);
  if (!a.in.aim && !(a.holdW > 0.3)) {
    // hands on the two throttle grips at the waist
    a._blend(B.SHL, 0, 0, 0, w); a._blend(B.SHR, 0, 0, 0, w);
    a._blend(B.UAL, -0.15 + vib, 0.1, 0.2, w); a._blend(B.UAR, -0.15 - vib, -0.1, -0.2, w);
    a._blend(B.LAL, -1.0, 0, 0, w); a._blend(B.LAR, -1.0, 0, 0, w);
    a._blend(B.HAL, 0.1, 0, 0, w); a._blend(B.HAR, 0.1, 0, 0, w);
    a.gearGrip = 0.9;
  } else a.gearGrip = 0;
  // legs together, hanging and trailing the motion; a slow scissor while hovering
  const sc = bob * (1 - Math.abs(fwd));
  a._blend(B.ULL, -0.14 + 0.28 * fwd + sc, 0, 0.05 + 0.08 * side, w);
  a._blend(B.ULR, -0.14 + 0.28 * fwd - sc, 0, -0.05 + 0.08 * side, w);
  a._blend(B.LLL, 0.42 + 0.2 * Math.abs(fwd) + vib * 4, 0, 0, w);
  a._blend(B.LLR, 0.5 + 0.2 * Math.abs(fwd) - vib * 4, 0, 0, w);
  a._blend(B.FTL, 0.55, 0, 0, w); a._blend(B.FTR, 0.55, 0, 0, w);
  return hipsY * (1 - w);
}

function pedal(a, g, w, t, hipsY) {
  const T = a.T;
  const th = num(g.crank), R = num(g.crankR, 0.17), bbF = num(g.bbF, 0.2), bbD = num(g.bbD, 0.8);
  const tilt = num(g.tilt, 0.25), reach = clamp(num(g.reach, 0.5), 0, 1), st = clamp(num(g.stand), 0, 1), hop = clamp(num(g.hop), 0, 1);
  const steer = clamp(num(g.steer), -1, 1);
  const raise = 0.13 * st + 0.1 * hop;
  // pelvis + torso: road / city posture by reach; standing = more forward lean, rocking side to side with the cranks
  const rock = st * 0.12 * Math.sin(th);
  a._blend(B.HIPS, tilt + 0.1 * st, 0, rock, w);
  a._blend(B.SPINE, 0.16 + 0.32 * (1 - reach) + 0.12 * st, 0, -rock * 0.6, w);
  a._blend(B.CHEST, 0.08 + 0.08 * (1 - reach), 0, 0, w);
  a._blend(B.NECK, -0.18 - 0.26 * (1 - reach) - 0.1 * st, -0.08 * steer, 0, w);
  a._blend(B.HEAD, -0.1 - 0.12 * (1 - reach), -0.12 * steer, 0, w);
  // arms to the bars: shoulder flexion grows with a low / far bar; steering raises the inside hand
  const flex = -0.62 - 0.42 * (1 - reach) - 0.12 * st - 0.2 * hop, elb = -0.3 - 0.42 * reach + 0.2 * st + 0.3 * hop;
  a._blend(B.SHL, 0, 0, 0, w); a._blend(B.SHR, 0, 0, 0, w);
  a._blend(B.UAL, flex - 0.2 * steer, 0, 0.2, w); a._blend(B.UAR, flex + 0.2 * steer, 0, -0.2, w);
  a._blend(B.LAL, elb - 0.15 * steer, 0, 0, w); a._blend(B.LAR, elb + 0.15 * steer, 0, 0, w);
  a._blend(B.HAL, 0.15, 0, 0, w); a._blend(B.HAR, 0.15, 0, 0, w);
  // legs: two-bone IK onto the pedals, in the pelvis frame (pitched by `tilt`)
  const al = T[B.HIPS * 3], ca = Math.cos(al), sa = Math.sin(al);
  for (let s = 0; s < 2; s++) {
    const ang = th + s * Math.PI;
    const pz = bbF + R * Math.sin(ang) - 0.04, down = bbD + raise - R * Math.cos(ang) - 0.07;   // ankle sits above / behind the pedal axle
    _la[0] = down * sa + pz * ca;             // forward in the pelvis frame
    _la[1] = s === 0 ? 0.12 : -0.12;          // lateral (+ = left)
    _la[2] = 0;
    _la[3] = down * ca - pz * sa;             // drop in the pelvis frame
    _la[4] = -0.12 + 0.22 * Math.sin(ang + 0.6) - al;   // ankling: heel drops on the down stroke
    _la[5] = w;
    if (s === 0) a._legV(B.ULL, B.LLL, B.FTL, _la); else a._legV(B.ULR, B.LLR, B.FTR, _la);
  }
  a.gearGrip = 1;
  return hipsY * (1 - w) + raise * w;
}
