// Procedural character animation. No clips: every frame a target pose (Euler angles per bone) is synthesised from the
// motion state and layered with damped weights, so every transition is smooth and nothing allocates.
//
//   locomotion   idle (breathing, weight shift, look-around) ↔ walk ↔ run ↔ sprint as ONE continuous function of speed.
//                The stride phase advances with the distance actually travelled and the feet are placed by a two-bone
//                IK from a ground-fixed stance path, so feet do not slide and never sink below the floor.
//   layers       airborne (jump / fall), landing spring, scripted poses (talk, cower, hands_up, sit, lean, phone, point,
//                cheer + drive / passenger), aim (torso twist + arms with pitch), punch, recoil, flinch, look-at,
//                ragdoll limpness, get-up, dead, swimming, climbing out of the water.
//   swimming     three styles blended by the smoothed swim speed: treading water (upright, waterline at the shoulders,
//                sculling hands, eggbeater legs, bob) · breaststroke (< ~1.2 m/s: glide, outsweep, insweep with the
//                head rising to breathe, shoot forward, whip kick) · front crawl (alternating arms: entry, catch,
//                high-elbow pull under the body, high-elbow recovery over the water; body roll towards the recovering
//                arm, breath to the right, six-beat flutter kick; stroke rate follows the speed). Body / legs are FK,
//                the hands follow stroke paths in the chest frame through the two-bone arm IK, so the procedural body
//                and the realistic skins (which copy these bones) swim the same way.
//
// API
//   POSES                                   names accepted by Animator.in.pose
//   new Animator(model, seed)               model from characterModel.js
//   anim.in                                 inputs written by the character every frame (see constructor)
//   anim.update(dt)                         writes bone rotations + hips height
//   anim.punch(kind?), recoil(), flinch(k), land(speed), reset()   kind: characterStrikes.js STRIKE (fighting-style combos)
//   anim.overlay                            optional fn(anim, T, dt, hipsY) → hipsY run after every layer (gym exercise poses)
//   anim.step                               0 | 1 (left foot) | 2 (right foot): a foot touched down during the last update
//   anim.punching                           true while a punch plays
//   anim.heldWeapon                         weapon id found on model.rightHand (child mesh with userData.weapon) or null
//   anim.drawK                              0 (hand at the holster) .. 1 (weapon up and ready)
//   model.handCurl {L, R}                   finger curl (rad) written every update for skinned hands (characterSkins)
//   anim.holster()                          play the holster motion (drawK → 0); the owner removes the model afterwards
//   anim.holstering                         true while that motion plays
//   anim.stroke                             0 | 1 (left hand entered the water) | 2 (right hand) | 3 (breaststroke hands
//                                           shoot forward) during the last update; anim.strokePos = that hand (world)
//   anim.swimMode {tread, breast, crawl}    current swim style weights (sum 1)
//   anim.in.climb / anim.in.ledge           climbing out of the water / mantling: progress 0..1 (-1 = none) and the world
//                                           point on the edge where both hands are planted (arm IK); in.climbStage /
//                                           climbU / climbRungs / climbFace / climbVault / climbLand: see _climbBody
//
// Motion-capture clips (wave 4): anim.setClips(clipSet) (characterSkins ClipSet: baked walk / run / idle / talk in this
//   skeleton's local Euler angles) replaces the synthesised base pose by mocap where it fits: grounded, upright, moving
//   roughly forwards (strafe / backpedal keep the procedural feet). The clip phase advances with the distance travelled
//   (walk: exact stride, no foot slide; run: stride stretched with speed). Every later layer (air, swim, pose, aim,
//   weapon IK, look-at, punch, ragdoll, death) still blends on top, so behaviours the clips lack stay procedural.
//   The 'talk' pose plays the talk clip on the upper body when present. anim.clipW = current clip weight.
// Weapon hold (any character with a weapon mesh in the right hand, NPCs included): a world-space two-bone arm IK
// places the gun — pistol: low ready one-handed, aimed two-handed (support hand wraps the grip); smg / shotgun /
// rifle: carried across the body with the support hand on the foregrip, aimed with the stock in the shoulder pocket.
// A newly attached weapon is drawn from the holster (pistol: right hip, long gun: across the back).
// sniper: like the rifle (cheek on the stock); rocket: the tube rests ON the right shoulder when aimed.
// Animation timers on the gun mesh (written by gameplay/combat.js, run down here, seconds): userData.reloadT / reloadDur
// → reload motion (gun tilted + lowered, support hand to the magazine; rocket: off the shoulder, a new rocket pushed into
// the tube mouth, the warhead reappears half-way); userData.boltT / boltDur → bolt cycle (sniper: the handle child
// lifts, slides back and returns while the gun dips and cants).
import * as THREE from 'three';
import { BONE as B, BONE_COUNT, THIGH, SHIN } from './characterModel.js';
import { gearLayer } from './characterAnimGear.js';      // gameplay/gear.js poses: skydive, canopy, jetpack, pedalling
import { strikePose, STRIKE_INFO } from './characterStrikes.js';

const TAU = Math.PI * 2;
const LEG = THIGH + SHIN;
const MAX_REACH = LEG * 0.996;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const dampK = (lambda, dt) => 1 - Math.exp(-lambda * dt);

/** Stride length (two steps, metres) for a ground speed. */
function strideFor(v) {
  if (v < 1.6) return 0.95 + 0.41 * v;
  if (v < 5.2) return 1.606 + (v - 1.6) * 0.47;
  return 3.3 + (v - 5.2) * 0.4;
}

// ---- static pose table: bone → [x, y, z]; `drop` lowers the hips (m); `legs` = seated FK legs replace the leg IK.
const SEAT_LEGS = { [B.ULL]: [-1.2, 0, 0.13], [B.ULR]: [-1.2, 0, -0.13], [B.LLL]: [1.12, 0, 0], [B.LLR]: [1.12, 0, 0], [B.FTL]: [0.1, 0, 0], [B.FTR]: [0.1, 0, 0] };
// in a car the shins reach forward to the pedals / footwell (feet stay above the floor pan instead of hanging through it)
const CAR_LEGS = { [B.ULL]: [-1.3, 0, 0.1], [B.ULR]: [-1.3, 0, -0.1], [B.LLL]: [0.55, 0, 0], [B.LLR]: [0.6, 0, 0], [B.FTL]: [-0.35, 0, 0], [B.FTR]: [-0.3, 0, 0] };
// ---- rider pose (vehicleDefs riderPose 'ride': motorbike, jet ski) — astride: thighs forward / out, shins back to the
// pegs, torso tucked forward, hands wide on the bars; the steer input animates it like 'drive' (seated pose).
const RIDER_POSES = {
  ride: { legs: true, b: {
    [B.ULL]: [-0.98, 0, 0.24], [B.ULR]: [-0.98, 0, -0.24], [B.LLL]: [1.6, 0, 0], [B.LLR]: [1.6, 0, 0], [B.FTL]: [-0.3, 0, 0], [B.FTR]: [-0.3, 0, 0],
    [B.HIPS]: [0.08, 0, 0], [B.SPINE]: [0.36, 0, 0], [B.CHEST]: [0.12, 0, 0], [B.NECK]: [-0.32, 0, 0], [B.HEAD]: [-0.14, 0, 0],
    [B.UAL]: [-0.88, 0, 0.16], [B.UAR]: [-0.88, 0, -0.16], [B.LAL]: [-0.42, 0, 0], [B.LAR]: [-0.42, 0, 0] } },
};
const isSeatedPose = (p) => p === 'drive' || p === 'passenger' || p === 'sit' || p === 'ride';
const POSE_DEF = {
  talk: { b: { [B.UAR]: [-0.55, 0.2, -0.12], [B.LAR]: [-1.3, 0, 0], [B.UAL]: [-0.22, -0.1, 0.1], [B.LAL]: [-0.85, 0, 0] } },
  cower: { drop: 0.36, b: { [B.SPINE]: [0.5, 0, 0], [B.CHEST]: [0.4, 0, 0], [B.NECK]: [0.3, 0, 0], [B.HEAD]: [0.25, 0, 0], [B.UAL]: [-2.25, 0, -0.3], [B.UAR]: [-2.25, 0, 0.3], [B.LAL]: [-2.05, 0, 0], [B.LAR]: [-2.05, 0, 0] } },
  hands_up: { b: { [B.SPINE]: [-0.04, 0, 0], [B.UAL]: [0, 0, 1.95], [B.UAR]: [0, 0, -1.95], [B.LAL]: [-0.15, 0, 0.9], [B.LAR]: [-0.15, 0, -0.9], [B.SHL]: [0, 0, 0.2], [B.SHR]: [0, 0, -0.2] } },
  sit: { drop: 0.44, legs: true, b: { ...SEAT_LEGS, [B.HIPS]: [-0.1, 0, 0], [B.SPINE]: [0.08, 0, 0], [B.UAL]: [-0.42, 0, 0.06], [B.UAR]: [-0.42, 0, -0.06], [B.LAL]: [-0.8, 0, 0], [B.LAR]: [-0.8, 0, 0] } },
  lean: { b: { [B.HIPS]: [-0.08, 0, 0], [B.SPINE]: [-0.05, 0, 0], [B.NECK]: [0.1, 0, 0], [B.UAL]: [-0.3, -1.05, 0.08], [B.UAR]: [-0.36, 1.05, -0.08], [B.LAL]: [-1.55, 0, 0], [B.LAR]: [-1.5, 0, 0] } },
  phone: { b: { [B.UAR]: [-0.7, 0.55, -0.42], [B.LAR]: [-2.35, 0, 0], [B.HEAD]: [0.04, -0.12, 0.13], [B.UAL]: [0, 0, 0.07], [B.LAL]: [-0.15, 0, 0] } },
  point: { b: { [B.CHEST]: [0, 0.18, 0], [B.UAR]: [-1.47, 0, 0.1], [B.LAR]: [-0.06, 0, 0], [B.UAL]: [0, 0, 0.08], [B.LAL]: [-0.2, 0, 0] } },
  cheer: { b: { [B.SPINE]: [-0.08, 0, 0], [B.UAL]: [-0.2, 0, 2.5], [B.UAR]: [-0.2, 0, -2.5], [B.LAL]: [-0.3, 0, 0.3], [B.LAR]: [-0.3, 0, -0.3], [B.HEAD]: [-0.15, 0, 0] } },
  drive: { legs: true, b: { ...CAR_LEGS, [B.HIPS]: [-0.2, 0, 0], [B.SPINE]: [0.06, 0, 0], [B.NECK]: [0.12, 0, 0], [B.UAL]: [-0.92, 0, -0.1], [B.UAR]: [-0.92, 0, 0.1], [B.LAL]: [-0.72, 0, 0], [B.LAR]: [-0.72, 0, 0] } },
  passenger: { legs: true, b: { ...CAR_LEGS, [B.HIPS]: [-0.22, 0, 0], [B.SPINE]: [0.06, 0, 0], [B.NECK]: [0.14, 0, 0], [B.UAL]: [-0.4, 0, 0.05], [B.UAR]: [-0.4, 0, -0.05], [B.LAL]: [-0.85, 0, 0], [B.LAR]: [-0.85, 0, 0] } },
  ...RIDER_POSES,
};
export const POSES = Object.freeze(Object.keys(POSE_DEF));
const N3 = BONE_COUNT * 3;
const POSE = {};
for (const name of POSES) {
  const d = POSE_DEF[name], a = new Float32Array(N3), mask = new Uint8Array(BONE_COUNT);
  for (const k in d.b) { const i = +k; a[i * 3] = d.b[k][0]; a[i * 3 + 1] = d.b[k][1]; a[i * 3 + 2] = d.b[k][2]; }
  // upper-body poses leave the leg IK (and the hips twist) alone so the character can keep walking
  for (let i = 0; i < BONE_COUNT; i++) mask[i] = d.legs ? 1 : (i >= B.ULL || i === B.HIPS ? 0 : 1);
  POSE[name] = { a, mask, drop: d.drop || 0, legs: !!d.legs };
}

// ---- weapon hold tables (gun model space: origin = grip, +Z barrel, +Y sights; see gameplay/weaponModels.js)
//   butt [y, z]  butt plate (rests in the shoulder pocket when aimed) · fore [y, z]  where the support hand holds
//   draw         seconds for the full draw / holster motion
const GUN = {
  pistol: { long: false, draw: 0.32 },
  smg: { long: true, butt: [0.075, -0.29], fore: [-0.01, 0.2], draw: 0.4 },
  shotgun: { long: true, butt: [-0.045, -0.352], fore: [0.02, 0.42], draw: 0.46 },
  rifle: { long: true, butt: [0.032, -0.366], fore: [0.045, 0.34], draw: 0.46 },
  sniper: { long: true, butt: [0.03, -0.395], fore: [0.04, 0.33], draw: 0.5, mag: [-0.02, 0.15] },
  // pocket: body-space offset (x left, y up, z forward) of the butt point from the shoulder joint (default long gun pocket)
  rocket: { long: true, butt: [0.075, -0.16], fore: [-0.02, 0.3], draw: 0.6, pocket: [-0.02, 0.09, 0.0], muzzle: [0.13, 0.62] },
};
const POCKET = [0.075, -0.05, 0.03];
const _bx = new THREE.Vector3(), _by = new THREE.Vector3(), _bz = new THREE.Vector3(), _d = new THREE.Vector3(), _ug = new THREE.Vector3();
const _xg = new THREE.Vector3(), _G = new THREE.Vector3(), _GR = new THREE.Vector3(), _GH = new THREE.Vector3(), _dR = new THREE.Vector3();
const _dH = new THREE.Vector3(), _H = new THREE.Vector3(), _W = new THREE.Vector3(), _S = new THREE.Vector3(), _E = new THREE.Vector3();
const _n = new THREE.Vector3(), _p = new THREE.Vector3(), _t = new THREE.Vector3(), _t2 = new THREE.Vector3(), _ts = new THREE.Vector3();
const _qh = new THREE.Quaternion(), _qa = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _qi = new THREE.Quaternion(), _q = new THREE.Quaternion();
const _mtx = new THREE.Matrix4();
const setV = (out, e, i) => out.set(e[i], e[i + 1], e[i + 2]);
/** out = v + body-space offset (x left, y up, z forward) scaled by sc. */
const s3 = (out, v, sc, x, y, z) => out.copy(v).addScaledVector(_bx, x * sc).addScaledVector(_by, y * sc).addScaledVector(_bz, z * sc);
const worldQuat = (o, out) => { o.matrixWorld.decompose(_ts, out, _t2); return out; };
const ARMS = [B.SHL, B.UAL, B.LAL, B.HAL, B.SHR, B.UAR, B.LAR, B.HAR];
const LEGS = [B.ULL, B.LLL, B.FTL, B.ULR, B.LLR, B.FTR];

// ---- swim strokes: hand (wrist) paths relative to the shoulder in the chest frame (x outward, y towards the head,
// z out of the chest = down when prone; metres) + elbow pole direction, written into o (see Animator._swimBody)
const _hp = { x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0 };
/** sin bump between a and b (0 outside). */
const bump = (v, a, b) => (v > a && v < b ? Math.sin(Math.PI * (v - a) / (b - a)) : 0);
/** Front crawl, u = this arm's phase: 0 entry in front of the head → catch → pull under the body (0.5 exit at the hip)
 *  → high-elbow recovery over the water. */
function crawlHand(u, o) {
  if (u < 0.5) {
    const s = u / 0.5;
    if (s < 0.2) {
      const g = sstep(0, 0.2, s);                       // entry → reach / catch
      o.x = 0.06 + 0.04 * g; o.y = 0.5 + 0.06 * g; o.z = 0.06 + 0.12 * g;
      o.px = 1; o.py = 0.2; o.pz = -0.6;
    } else {
      const p = (s - 0.2) / 0.8, e = p * p * (3 - 2 * p), sp = Math.sin(Math.PI * p);
      o.x = 0.1 - 0.17 * sp + 0.08 * p; o.y = 0.56 - 1.0 * e; o.z = 0.18 + 0.24 * sp - 0.1 * p;
      const k = sstep(0, 0.35, p);
      o.px = 1 - 0.5 * k; o.py = 0.2 - 0.2 * k; o.pz = -0.6 - 0.4 * k;   // elbow stays high (up, a little out) through the pull
    }
  } else {
    const s = (u - 0.5) / 0.5, e = s * s * (3 - 2 * s), sp = Math.sin(Math.PI * s);
    o.x = 0.18 + 0.07 * sp - 0.12 * s; o.y = -0.44 + 0.94 * e; o.z = 0.08 - 0.2 * sp - 0.02 * s;
    const k = sstep(0.65, 1, s);
    o.px = 0.6 + 0.4 * k; o.py = -0.3 + 0.5 * k; o.pz = -1 + 0.4 * k;   // high elbow, forearm hanging, into the entry
  }
}
/** Breaststroke, v = cycle phase: glide → outsweep → insweep (breath) → shoot forward → glide. */
function breastHand(v, o) {
  o.px = 1; o.py = -0.2; o.pz = -0.8;
  if (v < 0.15 || v >= 0.86) { o.x = -0.13; o.y = 0.5; o.z = 0.2; return; }
  if (v < 0.42) { const g = sstep(0.15, 0.42, v); o.x = -0.13 + 0.42 * g; o.y = 0.5 - 0.06 * g; o.z = 0.2 + 0.02 * g; return; }
  if (v < 0.66) { const g = sstep(0.42, 0.66, v); o.x = 0.29 - 0.39 * g; o.y = 0.44 - 0.4 * g; o.z = 0.22 + 0.06 * g + 0.08 * Math.sin(Math.PI * g); return; }
  const g = sstep(0.66, 0.86, v); o.x = -0.1 - 0.03 * g; o.y = 0.04 + 0.46 * g; o.z = 0.28 - 0.08 * g;
}

export class Animator {
  constructor(model, seed = 1) {
    this.model = model;
    this.bones = model.bones;
    this.hipsRestY = model.rest[B.HIPS].y;
    this.T = new Float32Array(N3);            // working pose
    this.P = new Float32Array(N3);            // damped scripted pose
    this.in = {
      speed: 0,          // horizontal ground speed (m/s)
      dist: 0,           // distance travelled since the last update (m)
      moveRel: 0,        // travel direction relative to the facing (rad, + = towards the left)
      turnRate: 0,       // rad/s
      accel: 0,          // forward acceleration (m/s²)
      onGround: true, vy: 0,
      crouch: 0,         // extra hip drop requested by the controller (m)
      aim: false, aimPitch: 0, aimYaw: 0, oneHanded: false,
      pose: null,        // name from POSES
      seated: false,     // inside a vehicle (seat height comes from the vehicle, not from the pose)
      recline: 0,        // extra lean back (rad) of the drive / passenger pose in a low cabin
      swim: false,       // floating in deep water (speed = swim speed)
      steer: 0,          // -1..1 (+ = right) for the 'drive' pose
      ragdoll: false, tumble: 0, dead: false, getup: -1,
      climb: -1,         // 0..1 progress of climbing out of the water / mantling onto an edge, -1 = none
      climbStage: 0, climbU: 0, climbRungs: 1, climbFace: null, climbVault: false, climbRail: 0, climbLand: false,
      ledge: null,       // world point on the edge top where the hands are planted while climbing (Vector3 | null)
      lookYaw: null, lookPitch: 0,   // head look target relative to the body, null = none
      gear: null,        // gameplay/gear.js pose (characterAnimGear.js): { name: 'freefall'|'chute'|'jetpack'|'pedal', ... } | null
      stoop: model.look.stoop || 0,
    };
    this.phase = ((seed * 0.6180339) % 1 + 1) % 1;
    this.clips = null; this.clipW = 0; this.cph = this.phase;
    this._ca = new Float32Array(N3 + 3); this._cb = new Float32Array(N3 + 3); this._cc = new Float32Array(N3 + 3);
    this._la = new Float64Array(6);           // _legV arguments
    this.time = (seed % 97) * 0.37;
    this.seed = (seed >>> 0) || 1;
    this.step = 0;
    this.punching = false;
    this.strokePos = new THREE.Vector3();
    this.reset();
  }

  reset() {
    this.w = { loco: 0, run: 0, air: 0, pose: 0, aim: 0, rag: 0, look: 0, seat: 0, swim: 0, gear: 0 };
    this.gearGrip = 0; this.gearSt = null;     // characterAnimGear.js state
    this.swimPh = 0; this.swimSpd = 0; this.swimRoll = 0; this.stroke = 0;
    this.swimMode = { tread: 1, breast: 0, crawl: 0 };
    this.poseName = null; this.poseDrop = 0; this.poseLegs = 0;
    this.punchT = -1; this.recoilK = 0; this.flinchK = 0; this.flinchDir = 1;
    this.dropPos = 0; this.dropVel = 0;
    this.lookYaw = 0; this.lookPitch = 0; this.idleYaw = 0; this.idleNext = 2 + (this.seed % 5); this.idleTarget = 0;
    this.steer = 0; this.lean = 0; this.accLean = 0;
    this.heldWeapon = null; this.drawK = 0; this.holstering = false; this.holdW = 0; this.holdIn = 0; this._gunMesh = null;
  }

  /** Use baked mocap clips (characterSkins ClipSet) for idle / walk / run / talk; null = procedural only. */
  setClips(clips) { this.clips = clips && typeof clips.sample === 'function' ? clips : null; }

  /** Put the held weapon away (drawK runs down to 0); the owner detaches the model once drawK is ~0. */
  holster() { if (this.heldWeapon) this.holstering = true; }
  /** Bring it back up (cancels a running holster). */
  draw() { this.holstering = false; }

  punch(kind = 0) { if (this.punchT < 0 || this.punchT > 0.7) { this.punchT = 0; this.punchKind = kind > 0 && STRIKE_INFO[kind] ? kind | 0 : 0; } }
  recoil(k = 1) { this.recoilK = Math.min(1.6, this.recoilK + k); }
  flinch(k = 1, dir = 1) { this.flinchK = Math.min(1.5, this.flinchK + k); this.flinchDir = dir; }
  /** Landing impact (m/s downward) → compression spring. */
  land(speed) { this.dropVel += clamp(speed * 0.24, 0, 3.2); }

  _rand() { let s = this.seed; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; this.seed = s >>> 0; return this.seed / 4294967296; }

  /** Two-bone leg IK in the (rotated) sagittal plane. fz forward, fx lateral (+ = left), hipH hip height above the ankle. */
  _leg(ul, ll, ft, fz, fx, lift, hipH, pitch, w) {
    const a = this._la; a[0] = fz; a[1] = fx; a[2] = lift; a[3] = hipH; a[4] = pitch; a[5] = w;
    this._legV(ul, ll, ft, a);
  }
  /** _leg with the doubles in a Float64Array [fz, fx, lift, hipH, pitch, w] (no boxed arguments: allocation-free). */
  _legV(ul, ll, ft, a) {
    const fz = a[0], fx = a[1], lift = a[2], hipH = a[3], pitch = a[4], w = a[5];
    const T = this.T;
    const down = Math.max(0.12, hipH - lift);
    let d = Math.sqrt(fz * fz + fx * fx + down * down);
    d = clamp(d, 0.2, MAX_REACH);
    const planar = Math.sqrt(fz * fz + down * down);
    const alpha = Math.atan2(fz, down);
    const cb = clamp((THIGH * THIGH + d * d - SHIN * SHIN) / (2 * THIGH * d), -1, 1);
    const ck = clamp((THIGH * THIGH + SHIN * SHIN - d * d) / (2 * THIGH * SHIN), -1, 1);
    const hip = alpha + Math.acos(cb), knee = Math.PI - Math.acos(ck);
    const roll = Math.atan2(fx, planar);
    let j = ul * 3;
    T[j] += (-hip - T[j]) * w; T[j + 1] += (0 - T[j + 1]) * w; T[j + 2] += (roll - T[j + 2]) * w;
    j = ll * 3;
    T[j] += (knee - T[j]) * w; T[j + 1] *= 1 - w; T[j + 2] *= 1 - w;
    j = ft * 3;
    T[j] += (pitch + hip - knee - T[j]) * w; T[j + 1] *= 1 - w; T[j + 2] += (-roll - T[j + 2]) * w;
  }

  update(dt) {
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.1);
    const I = this.in, W = this.w, T = this.T, P = this.P;
    this.time += dt;
    const t = this.time;
    this.step = 0; this.stroke = 0;
    const speed = I.speed === I.speed ? Math.abs(I.speed) : 0;
    const seated = isSeatedPose(I.pose);
    const limp = I.ragdoll || I.dead;

    // ---- layer weights
    const swim = !!I.swim && !limp && !I.seated;
    const grounded = I.onGround && !limp && !I.seated && !swim;
    W.loco += (sstep(0.12, 0.9, speed) * (grounded ? 1 : 0.35) - W.loco) * dampK(12, dt);
    W.run += (sstep(2.3, 4.9, speed) - W.run) * dampK(10, dt);
    W.swim += ((swim ? 1 : 0) - W.swim) * dampK(swim ? 6 : 9, dt);
    W.air += ((!I.onGround && !limp && !I.seated && !swim ? 1 : 0) - W.air) * dampK(I.onGround ? 16 : 9, dt);
    W.aim += ((I.aim && !limp ? 1 : 0) - W.aim) * dampK(14, dt);
    W.rag += ((limp ? 1 : 0) - W.rag) * dampK(limp ? 16 : 3.2, dt);
    const lookOn = I.lookYaw !== null && !limp;
    W.look += ((lookOn ? 1 : 0) - W.look) * dampK(5, dt);
    const pose = I.pose && POSE[I.pose] ? POSE[I.pose] : null;
    if (pose) {
      if (this.poseName !== I.pose) {
        if (W.pose < 0.03) P.set(pose.a);
        this.poseName = I.pose;
      }
      const k = dampK(9, dt);
      for (let i = 0; i < N3; i++) P[i] += (pose.a[i] - P[i]) * k;
    }
    W.pose += ((pose && !limp ? 1 : 0) - W.pose) * dampK(pose ? 8 : 6, dt);
    const wantLegs = pose && pose.legs ? 1 : 0;
    this.poseLegs += (wantLegs - this.poseLegs) * dampK(8, dt);
    this.poseDrop += ((pose && !I.seated ? pose.drop : 0) - this.poseDrop) * dampK(7, dt);
    if (W.pose < 0.01 && !pose) this.poseName = null;

    const sprint = sstep(5.4, 7.2, speed);
    const run = W.run, w = W.loco;

    // ---- stride phase from the distance travelled
    // sideways / backwards: shorter, quicker steps (a side-step never crosses the legs, see the feet below)
    const mrc = Math.cos(I.moveRel === I.moveRel ? I.moveRel : 0), mrs = Math.sin(I.moveRel === I.moveRel ? I.moveRel : 0);
    const sideK = Math.abs(mrs), backK = Math.max(0, -mrc);
    const L = strideFor(speed) * (1 - 0.5 * sideK - 0.22 * backK);
    const d = I.dist === I.dist ? Math.min(Math.abs(I.dist), 2) : 0;
    const prev = this.phase;
    if (grounded) this.phase = (prev + d / L) % 1;
    const ph = this.phase;
    if (grounded && w > 0.3) { if (ph < prev) this.step = 1; else if (prev < 0.5 && ph >= 0.5) this.step = 2; }
    const c = Math.cos(TAU * ph), s2 = Math.sin(TAU * ph);

    // ---- base: idle + locomotion upper body
    T.fill(0);
    const breath = Math.sin(t * 1.55), stoop = I.stoop;
    const idleK = (1 - w) * (1 - W.pose * 0.6);
    // look-around while idle
    this.idleNext -= dt;
    if (this.idleNext <= 0) { this.idleTarget = this.idleTarget !== 0 ? 0 : (this._rand() - 0.5) * 1.3; this.idleNext = this.idleTarget !== 0 ? 1.2 + this._rand() * 2 : 3 + this._rand() * 6; }
    this.idleYaw += (this.idleTarget * idleK - this.idleYaw) * dampK(2.6, dt);
    const shift = Math.sin(t * 0.42 + (this.seed % 7)) * idleK;   // slow weight shift

    const armA = (0.36 + 0.36 * run + 0.14 * sprint) * w;
    const twist = (0.07 + 0.07 * run) * w * c;
    // lean into acceleration and turns (damped so it never snaps)
    this.accLean += (clamp(I.accel * 0.011, -0.16, 0.22) - this.accLean) * dampK(6, dt);
    this.lean += (clamp(-I.turnRate * speed * 0.011, -0.22, 0.22) - this.lean) * dampK(7, dt);
    const fwdLean = 0.02 + 0.09 * run + 0.07 * sprint + this.accLean + stoop * 0.16;

    T[B.HIPS * 3 + 1] = -twist * 0.9;
    T[B.HIPS * 3 + 2] = -0.03 * w * s2 + shift * 0.035;
    T[B.SPINE * 3] = fwdLean * 0.6 + breath * 0.006;
    T[B.SPINE * 3 + 1] = twist * 0.9;
    T[B.SPINE * 3 + 2] = this.lean - shift * 0.03 + 0.02 * w * s2;
    T[B.CHEST * 3] = fwdLean * 0.4 + stoop * 0.14 + breath * 0.012;
    T[B.CHEST * 3 + 1] = twist * 1.5;
    T[B.NECK * 3] = -fwdLean * 0.45 + stoop * 0.12;
    T[B.NECK * 3 + 1] = -twist * 0.75 + this.idleYaw * 0.4;
    T[B.NECK * 3 + 2] = -this.lean * 0.5;
    T[B.HEAD * 3] = -fwdLean * 0.3 - stoop * 0.1 + 0.02 * w * Math.cos(2 * TAU * ph);
    T[B.HEAD * 3 + 1] = -twist * 0.75 + this.idleYaw * 0.6;
    T[B.SHL * 3 + 2] = breath * 0.012; T[B.SHR * 3 + 2] = -breath * 0.012;
    // arms: swing opposite to the legs, elbows fold as the pace rises
    // walk: arms hang nearly straight and swing a little further back than forward; run: elbows near 90°
    const elbow = 0.12 + 0.1 * w + 1.22 * run, armBias = 0.05 * w;
    T[B.UAL * 3] = armA * c + armBias + shift * 0.02; T[B.UAR * 3] = -armA * c + armBias - shift * 0.02;
    T[B.UAL * 3 + 2] = 0.07 + 0.05 * run + 0.015 * breath; T[B.UAR * 3 + 2] = -0.07 - 0.05 * run - 0.015 * breath;
    T[B.UAL * 3 + 1] = -0.25 * run; T[B.UAR * 3 + 1] = 0.25 * run;
    T[B.LAL * 3] = -elbow - Math.max(0, -c) * (0.26 - 0.1 * run) * w; T[B.LAR * 3] = -elbow - Math.max(0, c) * (0.26 - 0.1 * run) * w;
    T[B.HAL * 3] = -0.1; T[B.HAR * 3] = -0.1;

    // ---- landing spring + hip height
    this.dropVel += (-150 * this.dropPos - 17 * this.dropVel) * dt;
    this.dropPos = clamp(this.dropPos + this.dropVel * dt, -0.03, 0.42);
    const crouch = clamp((I.crouch === I.crouch ? I.crouch : 0), 0, 0.62);
    const baseDrop = 0.012 + 0.03 * w + 0.03 * run + Math.abs(shift) * 0.006;      // soft knees, never locked straight
    const bob = (0.014 + 0.022 * run) * w * Math.cos(2 * TAU * ph + 0.5);
    let hipH = LEG - baseDrop - this.poseDrop - Math.max(0, this.dropPos) - crouch + bob;

    // ---- feet: stance path fixed to the ground, swing arc; then IK
    // ground contact: long double support when walking, a real flight phase when running. The contact length is
    // capped (a runner lands under the body instead of lunging), so the duty factor shrinks as the stride grows.
    const stance = Math.min(mix(0.6, 0.32, run) - 0.05 * sprint, mix(1.1, 0.92, run) / Math.max(L, 0.5));
    const travel = L * stance * w;
    const front = mix(0.5, 0.42, run);
    const Af = travel * front, Ab = travel - Af;
    const heelRise = mix(0.035, 0.13, run) * w, swingH = mix(0.11, 0.26, run) * w + 0.05 * sprint * w;
    const strike = mix(0.32, 0.05, run) * w * (1 - backK), push = mix(0.55, 0.9, run) * w * (1 - 0.6 * backK);
    const kexp = mix(1, 0.72, run);
    const cr = Math.cos(I.moveRel), sr = Math.sin(I.moveRel);
    let fzL = 0, fzR = 0, liftL = 0, liftR = 0, pitL = 0, pitR = 0;     // (initialised: an undefined start makes them boxed numbers)
    for (let side = 0; side < 2; side++) {
      const p = side === 0 ? ph : (ph + 0.5) % 1;
      let fz = 0, lift = 0, pit = 0;
      if (p < stance) {
        const u = p / stance;
        fz = Af - travel * u;
        const h = sstep(0.62, 1, u);
        lift = heelRise * h * h;
        pit = u < 0.18 ? -strike * (1 - u / 0.18) : push * h * h;
      } else {
        const u = (p - stance) / (1 - stance), e = u * u * (3 - 2 * u);
        fz = -Ab + travel * e;
        lift = heelRise * (1 - u) * (1 - u) + swingH * Math.sin(Math.PI * Math.pow(u, kexp));
        pit = mix(push, -strike, e) + 0.35 * run * Math.sin(Math.PI * u);
      }
      if (side === 0) { fzL = fz; liftL = lift; pitL = pit; } else { fzR = fz; liftR = lift; pitR = pit; }
    }
    // keep both ankles reachable: lower the hips just enough (this is the natural double-support dip)
    const reachL = Math.sqrt(Math.max(0.04, MAX_REACH * MAX_REACH - fzL * fzL)) + liftL;
    const reachR = Math.sqrt(Math.max(0.04, MAX_REACH * MAX_REACH - fzR * fzR)) + liftR;
    // ...but only a little: a trailing foot that cannot reach simply rolls onto its toes / leaves the ground
    hipH = Math.max(Math.min(hipH, reachL, reachR), hipH - mix(0.06, 0.03, run));
    hipH = Math.max(hipH, 0.22);
    const sway = shift * 0.018 - 0.012 * w * s2;      // lateral hip shift over the supporting foot
    const outK = Math.abs(sr) * travel * 0.4;          // side-steps: each foot works on its own side, legs never cross
    const LA = this._la;
    LA[0] = fzL * cr; LA[1] = fzL * sr + outK - sway; LA[2] = liftL; LA[3] = hipH; LA[4] = pitL; LA[5] = 1;
    this._legV(B.ULL, B.LLL, B.FTL, LA);
    LA[0] = fzR * cr; LA[1] = fzR * sr - outK - sway; LA[2] = liftR; LA[3] = hipH; LA[4] = pitR; LA[5] = 1;
    this._legV(B.ULR, B.LLR, B.FTR, LA);
    let hipsY = hipH - LEG, hipsX = sway, hipsZ = 0;

    // ---- mocap clips (see header)
    const C = this.clips;
    if (C) {
      const fwdK = speed < 0.4 ? 1 : sstep(0.55, 0.9, mrc);
      const want = grounded && !(pose && pose.legs) ? fwdK * (1 - sstep(0.02, 0.12, crouch + this.poseDrop)) * (I.getup >= 0 || I.climb >= 0 ? 0 : 1) : 0;
      this.clipW += (want - this.clipW) * dampK(want > this.clipW ? 7 : 10, dt);
      const cw = this.clipW;
      if (cw > 0.002) {
        const female = this.model.look && this.model.look.sex === 'f';
        const idleName = C.has(female ? 'idle_f' : 'idle_m') ? (female ? 'idle_f' : 'idle_m') : 'mx_idle';
        const wk = C.meta('walk'), rn = C.meta('run');
        const out = this._cc, A = this._ca, Bf = this._cb;
        const idleT = t + (this.seed % 89) * 0.7;
        if (!C.sample(idleName, idleT, out)) out.fill(0);
        if (wk && rn && w > 0.002) {
          const sw = wk.stride, sr = rn.stride * Math.pow(Math.max(1, speed / rn.speed), 0.6);
          const stride = mix(sw, sr, run);
          if (grounded) this.cph = (this.cph + d / Math.max(0.5, stride)) % 1;
          C.sample('walk', ((this.cph + wk.phase0) % 1) * wk.dur, A);
          C.sample('run', ((this.cph + rn.phase0) % 1) * rn.dur, Bf);
          for (let i = 0; i < N3 + 3; i++) out[i] += (A[i] + (Bf[i] - A[i]) * run - out[i]) * w;
        } else this.cph = this.phase;
        for (let i = 0; i < N3; i++) T[i] += (out[i] - T[i]) * cw;
        // keep the procedural lean into turns / acceleration and the stoop on top of the mocap
        T[B.SPINE * 3 + 2] += this.lean * 0.8 * cw; T[B.SPINE * 3] += (this.accLean * 0.6 + stoop * 0.1) * cw; T[B.CHEST * 3] += stoop * 0.14 * cw;
        hipsX += (out[N3] - hipsX) * cw; hipsY += (out[N3 + 1] - Math.max(0, this.dropPos) - hipsY) * cw; hipsZ = out[N3 + 2] * cw;
      }
    } else this.clipW = 0;

    // ---- airborne
    if (W.air > 0.002) {
      const a = W.air, up = sstep(-2.5, 1.5, I.vy), fl = Math.sin(t * 8.5) * (1 - up);
      this._blend(B.ULL, -0.95 * up - 0.3 * (1 - up) + 0.1 * fl, 0, 0.04, a); this._blend(B.LLL, 1.35 * up + 0.5 * (1 - up), 0, 0, a);
      this._blend(B.ULR, -0.15 * up - 0.12 * (1 - up) - 0.1 * fl, 0, -0.04, a); this._blend(B.LLR, 0.55 * up + 0.4 * (1 - up), 0, 0, a);
      this._blend(B.FTL, 0.35, 0, 0, a); this._blend(B.FTR, 0.3, 0, 0, a);
      this._blend(B.UAL, -0.5 * up - 0.2 * (1 - up) + 0.16 * fl, 0, 0.3 + 0.65 * (1 - up), a); this._blend(B.UAR, 0.25 * up - 0.2 * (1 - up) - 0.16 * fl, 0, -0.3 - 0.65 * (1 - up), a);
      this._blend(B.LAL, -0.9 * up - 0.35 * (1 - up), 0, 0, a); this._blend(B.LAR, -0.7 * up - 0.35 * (1 - up), 0, 0, a);
      this._blend(B.SPINE, 0.1 * up - 0.02, 0, 0, a);
      hipsY *= 1 - a; hipsX *= 1 - a;
    }

    // ---- swimming (see _swimBody / _swimArms): treading water ↔ breaststroke ↔ front crawl by the smoothed speed
    if (W.swim > 0.002) {
      const r = this._swimBody(dt, t, speed, W.swim);
      hipsY = hipsY * (1 - W.swim) + r * W.swim; hipsX *= 1 - W.swim; hipsZ *= 1 - W.swim;
    } else this.swimSpd = Math.min(speed, 2);          // enter the water at the pace we came in with

    // ---- scripted pose
    if (W.pose > 0.002 && this.poseName) {
      const pd = POSE[this.poseName], pw = W.pose;
      for (let i = 0; i < BONE_COUNT; i++) {
        const m = pd.mask[i] ? (i >= B.ULL ? this.poseLegs : pw) : 0;
        if (m <= 0) continue;
        const j = i * 3;
        T[j] += (P[j] - T[j]) * m; T[j + 1] += (P[j + 1] - T[j + 1]) * m; T[j + 2] += (P[j + 2] - T[j + 2]) * m;
      }
      if (pd.legs) { const m = this.poseLegs, j = B.HIPS * 3; T[j] += (P[j] - T[j]) * m; T[j + 1] *= 1 - m; T[j + 2] *= 1 - m; hipsY = hipsY * (1 - m) - this.poseDrop * m; hipsX *= 1 - m; }
      if (this.poseName === 'talk' && this.clips) {
        const female = this.model.look && this.model.look.sex === 'f', nm = female ? 'talk_f' : 'talk_m';
        if (this.clips.sample(nm, t + (this.seed % 53) * 1.3, this._ca)) {
          const A = this._ca;
          for (let i = B.SPINE; i < B.ULL; i++) { const j = i * 3; T[j] += (A[j] - T[j]) * pw; T[j + 1] += (A[j + 1] - T[j + 1]) * pw; T[j + 2] += (A[j + 2] - T[j + 2]) * pw; }
        } else this._poseMotion(this.poseName, t, pw, dt);
      } else this._poseMotion(this.poseName, t, pw, dt);
      if (pd.legs && I.seated && I.recline > 0) {
        // low cabin: lean back further, keep the eyes on the road
        const r = I.recline * pw;
        T[B.HIPS * 3] -= r; T[B.NECK * 3] += r * 0.3; T[B.HEAD * 3] += r * 0.25;
        T[B.ULL * 3] += r; T[B.ULR * 3] += r;
      }
    }

    // ---- aim: torso turns to the aim yaw, arms follow the pitch
    if (W.aim > 0.002) {
      const a = W.aim, pitch = clamp(I.aimPitch === I.aimPitch ? I.aimPitch : 0, -1.2, 1.2), yaw = clamp(I.aimYaw === I.aimYaw ? I.aimYaw : 0, -1.25, 1.25);
      const sw = Math.sin(t * 1.7) * 0.012;                       // tiny breathing sway keeps it alive, weapon stays steady
      let j = B.SPINE * 3;
      T[j] += (-pitch * 0.18 + 0.03 - T[j]) * a; T[j + 1] += (yaw * 0.42 - T[j + 1]) * a;
      j = B.CHEST * 3;
      T[j] += (-pitch * 0.14 - T[j]) * a; T[j + 1] += (yaw * 0.58 - 0.22 - T[j + 1]) * a; T[j + 2] *= 1 - a;
      this._blend(B.NECK, 0, 0.1, 0, a); this._blend(B.HEAD, -pitch * 0.25, 0.12, 0, a);
      const ap = -1.5 - pitch * 0.68 + sw;
      this._blend(B.SHR, 0, 0, -0.08, a); this._blend(B.UAR, ap, 0.22, 0.2, a); this._blend(B.LAR, -0.12, 0, 0, a); this._blend(B.HAR, 0, 0, 0, a);
      if (!I.oneHanded && this.poseName !== 'drive' && this.poseName !== 'ride') {
        this._blend(B.UAL, ap + 0.22, -0.55, -0.62, a); this._blend(B.LAL, -0.62, 0, 0, a); this._blend(B.HAL, 0, 0, 0, a);
      }
    }

    // ---- look-at (neck + head share the angle)
    if (W.look > 0.002) {
      const k = dampK(7, dt);
      if (lookOn) { this.lookYaw += (clamp(I.lookYaw, -1.2, 1.2) - this.lookYaw) * k; this.lookPitch += (clamp(I.lookPitch, -0.6, 0.6) - this.lookPitch) * k; }
      const a = W.look * (1 - W.aim);
      T[B.NECK * 3 + 1] += this.lookYaw * 0.45 * a; T[B.HEAD * 3 + 1] += this.lookYaw * 0.55 * a;
      T[B.NECK * 3] -= this.lookPitch * 0.4 * a; T[B.HEAD * 3] -= this.lookPitch * 0.6 * a;
    } else { this.lookYaw = 0; this.lookPitch = 0; }

    // ---- punch (wind-up → strike → recover)
    this.punching = this.punchT >= 0;
    if (this.punchT >= 0) {
      const pk = this.punchKind | 0;
      this.punchT += dt / (pk ? STRIKE_INFO[pk].dur : 0.4);
      const u = this.punchT;
      if (u >= 1) this.punchT = -1;
      else if (pk) hipsY += strikePose(this, pk, u, T);
      else {
        const guard = sstep(0, 0.16, u) * (1 - sstep(0.72, 1, u)), ext = sstep(0.2, 0.42, u) * (1 - sstep(0.52, 0.85, u)), wind = sstep(0, 0.18, u) * (1 - sstep(0.18, 0.36, u));
        this._blend(B.UAR, mix(-0.55 + 0.5 * wind, -1.5, ext), 0.15, mix(0.1, 0.3, ext), guard);
        this._blend(B.LAR, mix(-2.0, -0.12, ext), 0, 0, guard);
        this._blend(B.UAL, -0.7, -0.2, -0.15, guard); this._blend(B.LAL, -1.95, 0, 0, guard);
        T[B.CHEST * 3 + 1] += 0.6 * ext - 0.3 * wind; T[B.SPINE * 3 + 1] += 0.25 * ext - 0.12 * wind;
        T[B.SPINE * 3] += 0.12 * ext; T[B.HIPS * 3 + 1] += 0.15 * ext;
      }
    }

    // ---- additive impulses
    if (this.recoilK > 0.001) {
      const r = this.recoilK;
      T[B.UAR * 3] -= 0.2 * r; T[B.LAR * 3] -= 0.12 * r; T[B.UAL * 3] -= 0.16 * r * W.aim; T[B.CHEST * 3] -= 0.035 * r; T[B.HEAD * 3] += 0.02 * r;
      this.recoilK *= Math.exp(-15 * dt);
    }
    if (this.flinchK > 0.001) {
      const f = this.flinchK, dir = this.flinchDir;
      T[B.SPINE * 3] += 0.22 * f * dir; T[B.CHEST * 3] += 0.14 * f * dir; T[B.HEAD * 3] += 0.2 * f * dir;
      T[B.SHL * 3 + 2] += 0.22 * f; T[B.SHR * 3 + 2] -= 0.22 * f; T[B.UAL * 3 + 2] += 0.18 * f; T[B.UAR * 3 + 2] -= 0.18 * f;
      T[B.LAL * 3] -= 0.35 * f; T[B.LAR * 3] -= 0.35 * f;
      this.flinchK *= Math.exp(-7.5 * dt);
    }

    // ---- get-up: hands and torso towards the ground while the controller raises the hips
    if (I.climb >= 0 && !limp) {
      hipsY = this._climbBody(t, hipsY);
    } else if (I.getup >= 0 && !limp) {
      const g = 1 - sstep(0.25, 1, I.getup);
      this._blend(B.SPINE, 0.7, 0, 0, g); this._blend(B.CHEST, 0.35, 0, 0, g); this._blend(B.NECK, -0.45, 0, 0, g);
      this._blend(B.UAL, -0.75, 0, 0.25, g); this._blend(B.UAR, -0.75, 0, -0.25, g); this._blend(B.LAL, -0.55, 0, 0, g); this._blend(B.LAR, -0.55, 0, 0, g);
    }

    // ---- ragdoll / dead: limp limbs, flailing with the tumble
    if (W.rag > 0.002) {
      const a = W.rag, fl = clamp(I.tumble, 0, 1) * (I.dead && I.tumble < 0.05 ? 0 : 1);
      const q = t * 7.3, sd = (this.seed % 5) * 0.12 - 0.24;
      this._blend(B.HIPS, 0, 0, 0, a); this._blend(B.SPINE, 0.12 + 0.25 * fl * Math.sin(q * 0.8), 0.15 * fl * Math.sin(q * 0.6) + sd * 0.4, 0.1 * fl * Math.cos(q * 0.7), a);
      this._blend(B.CHEST, 0.08, sd * 0.3, 0, a); this._blend(B.NECK, -0.1 + 0.2 * fl * Math.sin(q), 0.25 + sd, 0.1, a); this._blend(B.HEAD, -0.12, 0.3 + sd, 0.12, a);
      this._blend(B.UAL, -0.25 + 0.6 * fl * Math.sin(q + 1), 0, 0.95 + 0.4 * fl * Math.cos(q * 0.9) + sd, a); this._blend(B.LAL, -0.5 - 0.4 * fl * Math.sin(q * 1.2), 0, 0, a);
      this._blend(B.UAR, -0.1 - 0.6 * fl * Math.sin(q + 2), 0, -0.7 - 0.4 * fl * Math.sin(q * 1.1) + sd, a); this._blend(B.LAR, -0.75 - 0.4 * fl * Math.cos(q), 0, 0, a);
      this._blend(B.SHL, 0, 0, 0, a); this._blend(B.SHR, 0, 0, 0, a); this._blend(B.HAL, 0, 0, 0, a); this._blend(B.HAR, 0, 0, 0, a);
      this._blend(B.ULL, -0.2 + 0.45 * fl * Math.sin(q * 0.9 + 0.5), 0, 0.14, a); this._blend(B.LLL, 0.35 + 0.4 * fl * (0.5 + 0.5 * Math.sin(q)), 0, 0, a);
      this._blend(B.ULR, -0.42 - 0.45 * fl * Math.sin(q * 0.9 + 0.5) + sd, 0, -0.2, a); this._blend(B.LLR, 0.8 + 0.4 * fl * (0.5 + 0.5 * Math.cos(q)), 0, 0, a);
      this._blend(B.FTL, 0.45, 0, 0, a); this._blend(B.FTR, 0.4, 0, 0, a);
      hipsY *= 1 - a; hipsX *= 1 - a;
    }

    // ---- optional overlay layer (gym exercises, gameplay/gymGames.js): fn(anim, T, dt, hipsY) → hipsY
    if (this.overlay) { const r = this.overlay(this, T, dt, hipsY); if (r === r && typeof r === 'number') hipsY = r; }

    // ---- gear layer (characterAnimGear.js: skydive / canopy / jetpack / pedalling)
    if (I.gear || W.gear > 0.002) { hipsY = gearLayer(this, dt, t, hipsY, limp); hipsX *= 1 - W.gear; hipsZ *= 1 - W.gear; }

    // ---- write the bones
    const bones = this.bones;
    for (let i = 0; i < BONE_COUNT; i++) { const j = i * 3; bones[i].rotation.set(T[j], T[j + 1], T[j + 2]); }
    bones[B.HIPS].position.y = this.hipsRestY + hipsY;
    bones[B.HIPS].position.x = hipsX;
    bones[B.HIPS].position.z = hipsZ * (1 - W.rag);
    if (W.swim > 0.002) this._swimArms();
    if (I.climb >= 0 && I.ledge && !limp) this._climbHands();
    this._weaponHold(dt, limp);
    // finger curl for skinned hands (characterSkins reads model.handCurl): relaxed, gripping a gun / the wheel, fist
    const hc = this.model.handCurl || (this.model.handCurl = { L: 0.3, R: 0.3 });
    const wheel = Math.max(this.poseName === 'drive' || this.poseName === 'ride' ? W.pose : 0, this.gearGrip * W.gear), fist = this.punching ? 1 : 0, lax = 0.3 + 0.25 * W.rag - 0.16 * W.swim;
    hc.R = lax + Math.max(1.2 * Math.min(1, this.holdW * this.holdIn), 0.9 * wheel, 1.25 * fist) * (1 - W.rag);
    hc.L = lax + Math.max(1.1 * Math.min(1, this.supportW || 0), 0.9 * wheel, 1.25 * fist) * (1 - W.rag);
  }

  // ------------------------------------------------------------------ weapon hold (arm IK, see header)
  _weaponHold(dt, limp) {
    const m = this.model, rh = m.rightHand, I = this.in;
    let id = null, mesh = null;
    if (rh) {
      const ch = rh.children;
      for (let i = 0; i < ch.length; i++) { const c = ch[i]; if (c.userData && c.userData.weapon) { id = c.userData.weapon; mesh = c; break; } }
    }
    if (id !== this.heldWeapon || mesh !== this._gunMesh) {
      this.heldWeapon = id; this._gunMesh = mesh; this.drawK = 0; this.holstering = false; this.holdIn = 0;
    }
    if (!id) { this.holdW = 0; this.supportW = 0; return; }
    const g = GUN[id] || GUN.pistol;
    // reload / bolt timers (see header)
    const ud = mesh.userData;
    let rl = 0, rk = 0, bk = 0;
    if (ud.reloadT > 0) {
      ud.reloadT = Math.max(0, ud.reloadT - dt);
      rk = 1 - ud.reloadT / Math.max(1e-3, ud.reloadDur || 1);
      rl = (id === 'rocket' ? sstep(0.08, 0.24, rk) : sstep(0, 0.14, rk)) * (1 - sstep(0.86, 1, rk));   // the rocket stays up a moment after the launch
      if (ud.warhead && rk > 0.55) ud.warhead.visible = true;
    }
    if (ud.boltT > 0) { ud.boltT = Math.max(0, ud.boltT - dt); bk = 1 - ud.boltT / Math.max(1e-3, ud.boltDur || 1); }
    if (ud.bolt) {
      // handle: up (0.2–0.35) → back (0.35–0.55) → forward (0.6–0.75) → down (0.75–0.88)
      const up = bk > 0 && bk < 1 ? sstep(0.2, 0.35, bk) * (1 - sstep(0.75, 0.88, bk)) : 0;
      const back = bk > 0 && bk < 1 ? sstep(0.35, 0.55, bk) * (1 - sstep(0.6, 0.75, bk)) : 0;
      ud.bolt.rotation.z = -1.3 * up;
      ud.bolt.position.z = (ud.boltRest || 0) - 0.085 * back;
    }
    const bw = bk > 0 && bk < 1 ? Math.sin(Math.PI * sstep(0.12, 0.92, bk)) : 0;
    this.drawK = clamp(this.drawK + (this.holstering ? -dt : dt) / g.draw, 0, 1);
    const blocked = limp || I.seated || I.getup >= 0 || I.climb >= 0 || this.punchT >= 0 || (this.w.pose > 0.5 && !!this.poseName);
    this.holdW += ((blocked ? 0 : 1) - this.holdW) * dampK(blocked ? 14 : 10, dt);
    this.holdIn = Math.min(1, this.holdIn + dt / 0.05);
    const w = this.holdW * this.holdIn;
    if (w < 0.01) return;

    const bones = this.bones;
    bones[B.CHEST].updateWorldMatrix(true, false);
    bones[B.SHR].updateWorldMatrix(false, false); bones[B.SHL].updateWorldMatrix(false, false);
    bones[B.UAR].updateWorldMatrix(false, false); bones[B.UAL].updateWorldMatrix(false, false);
    const e = m.group.matrixWorld.elements;
    setV(_bx, e, 0); setV(_by, e, 4); setV(_bz, e, 8);
    const sc = _bx.length() || 1;
    _bx.divideScalar(sc); _by.normalize(); _bz.normalize();
    setV(_S, bones[B.UAR].matrixWorld.elements, 12);

    // aim direction in the world (aim yaw is relative to the body, pitch + = up)
    const aw = this.w.aim * (1 - rl);
    const ay = clamp(I.aimYaw === I.aimYaw ? I.aimYaw : 0, -1.25, 1.25), ap = clamp(I.aimPitch === I.aimPitch ? I.aimPitch : 0, -1.2, 1.2);
    const cp = Math.cos(ap);
    _d.set(0, 0, 0).addScaledVector(_bx, Math.sin(ay) * cp).addScaledVector(_by, Math.sin(ap)).addScaledVector(_bz, Math.cos(ay) * cp);
    const run = this.w.run * this.w.loco;
    if (g.long) {
      // ready: carried across the body (higher "port" carry when running), aimed: butt in the shoulder pocket
      _dR.set(0, 0, 0).addScaledVector(_bx, 0.45 + 0.15 * run).addScaledVector(_by, -0.42 + 0.8 * run).addScaledVector(_bz, 0.78 - 0.38 * run).normalize();
      s3(_GR, _S, sc, 0.08, -0.3 + 0.1 * run, 0.2);
      _ug.copy(_by).addScaledVector(_d, -_d.dot(_by)).normalize();
      const pk = g.pocket || POCKET;
      s3(_G, _S, sc, pk[0], pk[1], pk[2]).addScaledVector(_ug, -g.butt[0] * sc).addScaledVector(_d, -g.butt[1] * sc);
      _GR.lerp(_G, aw); _dR.lerp(_d, aw).normalize();
      // holster: slung across the back, grabbed over the right shoulder
      s3(_GH, _S, sc, 0.04, 0.14, -0.14);
      _dH.set(0, 0, 0).addScaledVector(_bx, 0.4).addScaledVector(_by, 0.75).addScaledVector(_bz, -0.5).normalize();
    } else {
      _dR.set(0, 0, 0).addScaledVector(_bx, 0.05).addScaledVector(_by, -0.62).addScaledVector(_bz, 0.78).normalize();
      s3(_GR, _S, sc, 0.04, -0.4 + 0.04 * run, 0.22);
      s3(_G, _S, sc, 0.17, -0.07, 0).addScaledVector(_d, 0.5 * sc);
      _GR.lerp(_G, aw); _dR.lerp(_d, aw).normalize();
      s3(_GH, _S, sc, -0.04, -0.5, -0.02);
      _dH.set(0, 0, 0).addScaledVector(_by, -1).addScaledVector(_bz, 0.18).normalize();
    }
    // draw / holster path: holster → ready with a small forward arc
    const k = this.drawK, kk = k * k * (3 - 2 * k), arc = Math.sin(Math.PI * kk);
    _G.lerpVectors(_GH, _GR, kk).addScaledVector(_bz, 0.1 * arc * sc).addScaledVector(_by, (g.long ? 0.06 : 0.03) * arc * sc);
    _d.lerpVectors(_dH, _dR, kk).addScaledVector(_bz, 0.4 * arc);
    if (_d.lengthSq() < 1e-6) _d.copy(_bz);
    _d.normalize();
    // reload: gun lowered towards the chest and pointed down / outward; bolt cycle: a small dip
    if (rl > 0.001) {
      if (id === 'rocket') {
        // tube stood up in front of the chest, mouth up and to the left, so the support hand can load it
        s3(_t, _S, sc, 0.12, -0.42, 0.26);
        _G.lerp(_t, rl);
        _t2.set(0, 0, 0).addScaledVector(_bx, 0.5).addScaledVector(_by, 0.72).addScaledVector(_bz, 0.48).normalize();
        _d.lerp(_t2, rl).normalize();
      } else {
        _G.addScaledVector(_by, -0.06 * rl * sc).addScaledVector(_bx, 0.06 * rl * sc);
        _d.addScaledVector(_by, -0.35 * rl).addScaledVector(_bx, 0.35 * rl).normalize();
      }
    }
    if (bw > 0.001) {
      _G.addScaledVector(_by, -0.025 * bw * sc).addScaledVector(_d, -0.03 * bw * sc);
      _d.addScaledVector(_by, -0.12 * bw).normalize();
    }
    // recoil kick: back and up
    const r = this.recoilK;
    _ug.copy(_by).addScaledVector(_d, -_d.dot(_by));
    if (_ug.lengthSq() < 1e-6) _ug.copy(_bz).addScaledVector(_d, -_d.dot(_bz));
    _ug.normalize();
    if (r > 0.001) {
      _G.addScaledVector(_d, -(g.long ? 0.035 : 0.05) * r * sc).addScaledVector(_ug, 0.015 * r * sc);
      _d.addScaledVector(_ug, (g.long ? 0.06 : 0.14) * r).normalize();
      _ug.copy(_by).addScaledVector(_d, -_d.dot(_by)).normalize();
    }
    const cant = rl * (id === 'rocket' ? 0 : 0.55) + bw * 0.3;
    if (cant > 0.001) { _q.setFromAxisAngle(_d, cant); _ug.applyQuaternion(_q); }
    _xg.crossVectors(_ug, _d);                                       // gun +X (model left)
    _mtx.makeBasis(_xg, _ug, _d);
    _qh.setFromRotationMatrix(_mtx);                                 // hand frame = gun frame
    // right hand: grip origin → hand origin → wrist
    _H.copy(mesh.position).multiplyScalar(sc).applyQuaternion(_qh);
    _H.subVectors(_G, _H);
    _qa.copy(rh.quaternion).invert().premultiply(_qh);               // wrist bone world rotation
    _W.copy(rh.position).multiplyScalar(sc).applyQuaternion(_qa);
    _W.subVectors(_H, _W);
    const aimLong = g.long ? aw : 0;
    _p.set(0, 0, 0).addScaledVector(_by, -1 + 0.45 * aimLong).addScaledVector(_bx, -0.45 - 0.5 * aimLong).addScaledVector(_bz, -0.15);
    this._arm(B.SHR, B.UAR, B.LAR, B.HAR, _W, _qa, _p, sc, w);

    // support hand
    const lw = w * (g.long ? 1 : Math.max(aw, rl)) * sstep(0.45, 1, k);
    this.supportW = lw;
    const lh = m.leftHand;
    if (lw > 0.01 && lh) {
      if (g.long) _H.copy(_G).addScaledVector(_d, g.fore[1] * sc).addScaledVector(_ug, g.fore[0] * sc);
      else _H.copy(_G).addScaledVector(_xg, 0.045 * sc).addScaledVector(_ug, -0.025 * sc).addScaledVector(_d, -0.005 * sc);
      if (rl > 0.001) {
        // reload hand path: out to the fresh magazine / rocket and back in
        const out = Math.sin(Math.PI * sstep(0.12, 0.62, rk));
        if (id === 'rocket') {
          // rocket pushed into the tube mouth: hand travels from in front of the muzzle back onto it
          const mz = g.muzzle;
          _t.copy(_G).addScaledVector(_d, (mz[1] + 0.25 * out) * sc).addScaledVector(_ug, (mz[0] - 0.02) * sc);
          _H.lerp(_t, rl * sstep(0.08, 0.25, rk) * (1 - sstep(0.7, 0.85, rk)));
        } else {
          const mg = g.mag || [-0.06, 0.14];
          _t.copy(_G).addScaledVector(_d, mg[1] * sc).addScaledVector(_ug, (mg[0] - 0.05 - 0.18 * out) * sc).addScaledVector(_xg, 0.06 * out * sc);
          _H.lerp(_t, rl);
        }
      }
      // palm under the foregrip / wrapped round the pistol grip: rotate the gun frame about the barrel
      _q.setFromAxisAngle(_d, g.long ? -0.5 : -0.25);
      _qh.premultiply(_q);
      _qa.copy(lh.quaternion).invert().premultiply(_qh);
      _W.copy(lh.position).multiplyScalar(sc).applyQuaternion(_qa);
      _W.subVectors(_H, _W);
      _p.set(0, 0, 0).addScaledVector(_by, -1).addScaledVector(_bx, 0.35).addScaledVector(_bz, -0.1);
      this._arm(B.SHL, B.UAL, B.LAL, B.HAL, _W, _qa, _p, sc, lw);
    }
  }

  /** Two-bone arm IK towards wrist position W with wrist world rotation Q; elbow bends towards `pole`; blend weight w. */
  _arm(sh, ua, la, ha, W, Q, pole, sc, w) {
    const bones = this.bones, U = bones[ua], L = bones[la], Hb = bones[ha];
    setV(_S, U.matrixWorld.elements, 12);
    const a = L.position.length() * sc, b = Hb.position.length() * sc;
    _n.subVectors(W, _S);
    let dist = _n.length();
    if (dist < 1e-4) return;
    _n.divideScalar(dist);
    dist = clamp(dist, Math.abs(a - b) + 1e-3, (a + b) * 0.999);
    const x = (a * a - b * b + dist * dist) / (2 * dist), h = Math.sqrt(Math.max(0, a * a - x * x));
    _t.copy(pole).addScaledVector(_n, -pole.dot(_n));
    if (_t.lengthSq() < 1e-8) _t.copy(_by).negate().addScaledVector(_n, _n.y);
    _t.normalize();
    _E.copy(_S).addScaledVector(_n, x).addScaledVector(_t, h);
    // upper arm: rest direction (towards the elbow) → shoulder-to-elbow, in the parent frame
    worldQuat(bones[sh], _qp);
    _t.subVectors(_E, _S).applyQuaternion(_qi.copy(_qp).invert()).normalize();
    _t2.copy(L.position).normalize();
    _q.setFromUnitVectors(_t2, _t);
    U.quaternion.slerp(_q, w);
    U.updateWorldMatrix(false, false);
    // forearm
    worldQuat(U, _qp);
    _E.copy(L.position).applyMatrix4(U.matrixWorld);
    _t.subVectors(W, _E).applyQuaternion(_qi.copy(_qp).invert()).normalize();
    _t2.copy(Hb.position).normalize();
    _q.setFromUnitVectors(_t2, _t);
    L.quaternion.slerp(_q, w);
    L.updateWorldMatrix(false, false);
    if (!Q) { Hb.updateWorldMatrix(false, false); return; }      // null: the wrist keeps its local rotation
    // wrist: absolute world rotation
    worldQuat(L, _qp);
    _q.copy(_qp).invert().multiply(Q);
    Hb.quaternion.slerp(_q, w);
    Hb.updateWorldMatrix(false, false);
  }

  // ------------------------------------------------------------------ swimming
  // Three styles blended by the smoothed swim speed (swimMode weights): treading water (upright, sculling hands,
  // eggbeater legs, bobbing) · breaststroke (slow: glide → outsweep → insweep + breath → shoot, whip kick) · front crawl
  // (alternating arms: entry → catch → high-elbow pull under the body → push → high-elbow recovery over the water,
  // body roll towards the recovering arm, breath to the right, six-beat flutter kick from the hips). One phase drives
  // the stroke; its rate follows the speed so the distance per stroke stays plausible. Body / legs are FK (here),
  // the hands follow paths in the chest frame through the arm IK (_swimArms, after the bones are written).
  _swimBody(dt, t, speed, a) {
    const I = this.in, M = this.swimMode;
    this.swimSpd += (Math.min(speed, 3.2) - this.swimSpd) * dampK(2.4, dt);
    const s = this.swimSpd;
    const mv = sstep(0.12, 0.6, s), cr = mv * sstep(1.0, 1.4, s), br = mv - cr, tr = 1 - mv;
    M.tread = tr; M.breast = br; M.crawl = cr;
    // stroke cycles / s: crawl 0.8 at 1.8 m/s (≈2.2 m per cycle), 1.0 sprinting; breaststroke ≈0.65
    const f = tr * 0.5 + br * (0.5 + 0.15 * s) + cr * (0.42 + 0.21 * s);
    const prev = this.swimPh;
    this.swimPh = (prev + dt * f) % 1;
    const ph = this.swimPh, P = TAU * ph;
    if (a > 0.5) {
      if (cr > 0.5) { if (ph < prev) this.stroke = 1; else if (prev < 0.5 && ph >= 0.5) this.stroke = 2; }
      else if (br > 0.5 && prev < 0.7 && ph >= 0.7) this.stroke = 3;
    }
    this.swimRoll += (clamp(-(I.turnRate === I.turnRate ? I.turnRate : 0) * 0.16, -0.4, 0.4) * mv - this.swimRoll) * dampK(4, dt);
    // crawl: shoulder roll (+ = left shoulder up, peaks mid left recovery), breath to the right mid right recovery
    const R = 0.42 + 0.1 * sstep(1.8, 2.8, s);
    const roll = -R * Math.sin(P), breath = Math.max(0, Math.sin(P)) ** 2;
    // breaststroke: head and shoulders rise during the insweep
    const rise = bump(ph, 0.32, 0.78);
    const q = t * 2.9 + (this.seed % 11), sway = 0.03 * Math.sin(t * 1.3 + (this.seed % 7));
    const iy = this.idleYaw * tr;
    this._blend(B.HIPS, tr * 0.1 + br * (1.26 - 0.15 * rise) + cr * 1.38, cr * roll * 0.45 + this.swimRoll, cr * 0.04 * Math.sin(P), a);
    this._blend(B.SPINE, tr * 0.07 + br * (-0.06 - 0.1 * rise) + cr * -0.03, cr * roll * 0.3 + this.swimRoll * 0.3, 0, a);
    this._blend(B.CHEST, tr * 0.05 + br * (-0.05 - 0.12 * rise) + cr * -0.02, cr * roll * 0.3, 0, a);
    this._blend(B.NECK, tr * -0.06 + br * (-0.5 - 0.15 * rise) + cr * (-0.48 + 0.12 * breath), cr * (-roll * 0.35 - 0.3 * breath) + iy * 0.4 - this.swimRoll * 0.4, 0, a);
    this._blend(B.HEAD, tr * -0.06 + br * (-0.32 - 0.1 * rise) + cr * -0.26, cr * (-roll * 0.35 - 0.45 * breath) + iy * 0.6 - this.swimRoll * 0.5, cr * 0.12 * breath, a);
    this._blend(B.SHL, 0, 0, 0.06 * cr, a); this._blend(B.SHR, 0, 0, -0.06 * cr, a);
    // rough arm FK under the IK (only visible while the IK blends in)
    this._blend(B.UAL, -1.2 * mv - 0.5 * tr, 0, 0.5 * tr + 0.2 * mv, a); this._blend(B.UAR, -1.2 * mv - 0.5 * tr, 0, -0.5 * tr - 0.2 * mv, a);
    this._blend(B.LAL, -0.6, 0, 0, a); this._blend(B.LAR, -0.6, 0, 0, a);
    this._blend(B.HAL, 0.12, 0, 0.05, a); this._blend(B.HAR, 0.12, 0, -0.05, a);
    // legs: flutter (6 beats per cycle) · whip kick · eggbeater
    const k = 3 * P;
    const rec = sstep(0.5, 0.72, ph) * (1 - sstep(0.72, 0.88, ph)), out = bump(ph, 0.68, 0.92);
    for (let side = 0; side < 2; side++) {
      const sg = side === 0 ? 1 : -1, ks = Math.sin(k + side * Math.PI), kc = Math.sin(k + side * Math.PI + 0.9);
      const qe = q + side * Math.PI;
      const ux = cr * (-0.08 + 0.11 * ks) + br * (-0.06 - 0.8 * rec) + tr * (-1.05 + 0.12 * Math.sin(qe));
      const uy = sg * (cr * 0.08 + br * 0.45 * rec + tr * (0.3 + 0.25 * Math.cos(qe)));
      const uz = sg * (cr * 0.04 + br * (0.03 + 0.22 * rec + 0.3 * out) + tr * 0.5);
      const lx = cr * (0.1 + 0.26 * Math.max(0, kc)) + br * (0.06 + 1.95 * rec + 0.25 * out) + tr * (1.35 + 0.35 * Math.sin(qe + 0.8));
      const fx = cr * (0.75 + 0.18 * ks) + br * (0.7 - 1.05 * rec) + tr * (-0.1 + 0.25 * Math.sin(qe + 1.6));
      this._blend(side === 0 ? B.ULL : B.ULR, ux, uy, uz, a);
      this._blend(side === 0 ? B.LLL : B.LLR, lx, 0, 0, a);
      this._blend(side === 0 ? B.FTL : B.FTR, fx, sg * -0.12 * cr, 0, a);
    }
    // hips height: shoulders / back at the surface, head out; eggbeater bob, breaststroke rise, a slow swell
    return tr * (-0.12 + 0.035 * Math.sin(2 * q)) + br * (0.15 + 0.06 * rise) + cr * (0.21 + 0.015 * Math.sin(2 * P)) + sway;
  }

  // ------------------------------------------------------------------ climbing out / mantling
  // Driven by the character (characters.js _fixedClimb): in.climbStage 0 = reach (swim up to the wall, both arms up),
  // 1 = hand over hand up a wall too high to reach (in.climbRungs re-grips, alternate knees against the wall),
  // 2 = mantle: pull up on straight-then-pressing arms (0..0.42) → right knee up onto the edge, body over the hands
  // (0.42..0.72; vault: both knees tucked over the railing) → stand up, hands released (0.72..1). in.climbU = stage
  // progress; the hands are placed by the arm IK (_climbHands) on in.ledge / the wall face (in.climbFace).
  /** FK part of the climb (spine, neck, legs, arm pre-pose); returns the new hips offset. */
  _climbBody(t, hipsY) {
    const I = this.in, st = I.climbStage | 0, u = I.climbU === I.climbU ? clamp(I.climbU, 0, 1) : 0;
    const kick = Math.sin(t * 7.5 + (this.seed % 5));
    if (st === 0) {
      const r = sstep(0, 1, u), land = !!I.climbLand;
      this._blend(B.SPINE, 0.06 + 0.08 * r, 0, 0, 1); this._blend(B.CHEST, 0.05, 0, 0, 1);
      this._blend(B.NECK, -0.35 * r, 0, 0, 1); this._blend(B.HEAD, -0.2 * r, 0, 0, 1);
      this._blend(B.UAL, -0.6 - 1.5 * r, 0, 0.25, 1); this._blend(B.UAR, -0.6 - 1.5 * r, 0, -0.25, 1);
      this._blend(B.LAL, -0.4 * (1 - r), 0, 0, 1); this._blend(B.LAR, -0.4 * (1 - r), 0, 0, 1);
      if (land) {
        // a little crouch before springing up
        this._blend(B.ULL, -0.55 * r, 0, 0.06, 1); this._blend(B.LLL, 0.95 * r, 0, 0, 1); this._blend(B.FTL, -0.4 * r, 0, 0, 1);
        this._blend(B.ULR, -0.55 * r, 0, -0.06, 1); this._blend(B.LLR, 0.95 * r, 0, 0, 1); this._blend(B.FTR, -0.4 * r, 0, 0, 1);
        return hipsY - 0.22 * r;
      }
      this._blend(B.ULL, -0.2 + 0.25 * kick, 0, 0.06, 1); this._blend(B.LLL, 0.35 + 0.2 * Math.max(0, kick), 0, 0, 1); this._blend(B.FTL, 0.6, 0, 0, 1);
      this._blend(B.ULR, -0.2 - 0.25 * kick, 0, -0.06, 1); this._blend(B.LLR, 0.35 + 0.2 * Math.max(0, -kick), 0, 0, 1); this._blend(B.FTR, 0.6, 0, 0, 1);
      return hipsY * 0.3;
    }
    if (st === 1) {
      // hand over hand: the knee on the side of the lower hand comes up, foot pushing against the wall
      const n = Math.max(1, I.climbRungs | 0), q = u * n, ph = q * TAU;
      const sl = Math.sin(ph), sr = -sl;
      this._blend(B.SPINE, 0.12, 0, 0.05 * sl, 1); this._blend(B.CHEST, 0.06, 0.06 * sl, 0, 1);
      this._blend(B.NECK, -0.4, 0, 0, 1); this._blend(B.HEAD, -0.25, 0.05 * sl, 0, 1);
      this._blend(B.UAL, -2.2, 0, 0.25, 1); this._blend(B.UAR, -2.2, 0, -0.25, 1);
      this._blend(B.ULL, -0.75 - 0.45 * sl, 0, 0.12, 1); this._blend(B.LLL, 1.15 + 0.45 * sl, 0, 0, 1); this._blend(B.FTL, -0.25, 0, 0, 1);
      this._blend(B.ULR, -0.75 - 0.45 * sr, 0, -0.12, 1); this._blend(B.LLR, 1.15 + 0.45 * sr, 0, 0, 1); this._blend(B.FTR, -0.25, 0, 0, 1);
      return 0;
    }
    // mantle
    const pull = sstep(0, 0.42, u), knee = sstep(0.42, 0.66, u), stand = sstep(0.72, 1, u), g = 1 - stand;
    const vault = !!I.climbVault;
    const lean = 0.12 + 0.3 * pull + 0.3 * knee - 0.15 * stand;
    this._blend(B.SPINE, lean, 0, 0, g); this._blend(B.CHEST, 0.06 + 0.22 * knee, 0, 0, g);
    this._blend(B.NECK, -0.35 + 0.15 * pull + 0.1 * knee, 0, 0, g); this._blend(B.HEAD, -0.15 + 0.1 * knee, 0, 0, g);
    // arm pre-pose (the IK takes over while the hands are on the edge): overhead → beside the body, pressing down
    const ua = -2.1 + 1.75 * pull + 0.2 * knee;
    this._blend(B.UAL, ua, 0, 0.22, g); this._blend(B.UAR, ua, 0, -0.22, g);
    this._blend(B.LAL, -0.9 * pull * (1 - knee), 0, 0, g); this._blend(B.LAR, -0.9 * pull * (1 - knee), 0, 0, g);
    // legs: hanging (a kick or two) → right knee up onto the edge (vault: both knees tucked) → step through, stand
    const hang = 1 - knee, kk = kick * hang * (1 - pull * 0.6);
    const kneeR = knee * (1 - stand), kneeL = vault ? kneeR : sstep(0.6, 0.85, u) * (1 - sstep(0.85, 1, u)) * 0.7;
    this._blend(B.ULR, -0.15 - 0.2 * kk - 1.65 * kneeR, 0, -0.06, g); this._blend(B.LLR, 0.3 + 1.9 * kneeR, 0, 0, g); this._blend(B.FTR, 0.55 - 0.3 * kneeR, 0, 0, g);
    this._blend(B.ULL, -0.15 + 0.2 * kk + 0.25 * knee * (vault ? 0 : 1) - 1.65 * kneeL, 0, 0.06, g);
    this._blend(B.LLL, 0.3 + 0.3 * knee + 1.9 * kneeL, 0, 0, g); this._blend(B.FTL, 0.55, 0, 0, g);
    const drop = (vault ? 0.3 : 0.38) * knee * (1 - stand);
    return hipsY * (1 - g) + (-0.04 * hang - drop) * g;
  }

  /** Climb arm IK: both hands on the edge (reach / mantle) or gripping the wall face (hand over hand). */
  _climbHands() {
    const I = this.in, st = I.climbStage | 0, u = I.climbU === I.climbU ? clamp(I.climbU, 0, 1) : 0, ledge = I.ledge;
    let w = st === 0 ? sstep(0.35, 0.95, u) : st === 1 ? 1 : 1 - sstep(0.7, 0.84, u);
    if (w < 0.01) return;
    const bones = this.bones;
    bones[B.CHEST].updateWorldMatrix(true, false);
    const e = this.model.group.matrixWorld.elements;
    setV(_bx, e, 0); setV(_by, e, 4); setV(_bz, e, 8);
    const sc = _bx.length() || 1, feetY = e[13];
    _bx.divideScalar(sc); _by.normalize(); _bz.normalize();
    const face = I.climbFace;
    const n = Math.max(1, I.climbRungs | 0);
    for (let side = 0; side < 2; side++) {
      const sg = side === 0 ? 1 : -1, sh = side === 0 ? B.SHL : B.SHR, ua = side === 0 ? B.UAL : B.UAR;
      bones[sh].updateWorldMatrix(false, false); bones[ua].updateWorldMatrix(false, false);
      _W.copy(ledge).addScaledVector(_bx, sg * 0.25 * sc); _W.y += 0.05 * sc;
      if (st === 1 && face) {
        // grip points on the wall face, one rung (≈ 0.5 m) apart, the two hands half a rung out of step
        const q = u * n + side * 0.5, f = q - Math.floor(q), rung = 0.5 * sc;
        let gy = feetY + 1.95 * sc - f * rung, out = 0;             // held still in the world while the body rises
        if (f > 0.72) { const m = sstep(0.72, 1, f); gy += m * rung; out = 0.12 * Math.sin(Math.PI * m); }   // re-grip one rung up
        if (gy > ledge.y + 0.05 * sc) gy = ledge.y + 0.05 * sc;
        _W.set(face.x + _bx.x * sg * 0.26 * sc - _bz.x * (0.05 + out), gy, face.z + _bx.z * sg * 0.26 * sc - _bz.z * (0.05 + out));
      } else if (st === 2) {
        // pressing on the edge: hands a little wider; vaulting: hands move up onto the railing
        if (u > 0.42) _W.addScaledVector(_bx, sg * 0.04 * sc);
        const rail = I.climbVault && I.climbRail > 0 ? sstep(0.3, 0.5, u) : 0;
        if (rail > 0) { _W.y += I.climbRail * rail; _W.addScaledVector(_bz, 0.1 * rail); }
      }
      _p.set(0, 0, 0).addScaledVector(_bz, st === 2 && u > 0.3 ? -0.9 : -0.6).addScaledVector(_bx, sg * 0.6).addScaledVector(_by, st === 2 && u > 0.3 ? 0.3 : -0.2);
      this._arm(sh, ua, side === 0 ? B.LAL : B.LAR, side === 0 ? B.HAL : B.HAR, _W, null, _p, sc, w);
    }
  }

  /** Swim arm IK: hand paths in the chest frame (x outward, y towards the head, z out of the chest), see _swimBody. */
  _swimArms() {
    const bones = this.bones, M = this.swimMode, w = this.w.swim, ph = this.swimPh;
    const cr = M.crawl, br = M.breast, tr = M.tread, q = this.time * 3.1 + (this.seed % 5);
    bones[B.CHEST].updateWorldMatrix(true, false);
    const e = bones[B.CHEST].matrixWorld.elements;
    setV(_bx, e, 0); setV(_by, e, 4); setV(_bz, e, 8);
    const sc = _bx.length() || 1;
    _bx.divideScalar(sc); _by.normalize(); _bz.normalize();
    for (let side = 0; side < 2; side++) {
      const sg = side === 0 ? 1 : -1, sh = side === 0 ? B.SHL : B.SHR, ua = side === 0 ? B.UAL : B.UAR;
      bones[sh].updateWorldMatrix(false, false); bones[ua].updateWorldMatrix(false, false);
      let x = 0, y = 0, z = 0, px = 0, py = 0, pz = 0;
      if (cr > 0.001) {
        const u = (ph + side * 0.5) % 1;
        crawlHand(u, _hp);
        x += _hp.x * cr; y += _hp.y * cr; z += _hp.z * cr; px += _hp.px * cr; py += _hp.py * cr; pz += _hp.pz * cr;
      }
      if (br > 0.001) {
        breastHand(ph, _hp);
        x += _hp.x * br; y += _hp.y * br; z += _hp.z * br; px += _hp.px * br; py += _hp.py * br; pz += _hp.pz * br;
      }
      if (tr > 0.001) {
        // sculling: hands sweep out and in just under the surface, elbows out
        x += (0.1 + 0.15 * Math.sin(q)) * tr; y += (-0.2 + 0.03 * Math.cos(q)) * tr; z += (0.34 + 0.05 * Math.cos(q)) * tr;
        px += 0.6 * tr; py -= tr; pz -= 0.3 * tr;
      }
      setV(_H, bones[ua].matrixWorld.elements, 12);
      _W.copy(_H).addScaledVector(_bx, sg * x * sc).addScaledVector(_by, y * sc).addScaledVector(_bz, z * sc);
      _p.set(0, 0, 0).addScaledVector(_bx, sg * px).addScaledVector(_by, py).addScaledVector(_bz, pz);
      this._arm(sh, ua, side === 0 ? B.LAL : B.LAR, side === 0 ? B.HAL : B.HAR, _W, null, _p, sc, w);
      if (this.stroke === side + 1 || (this.stroke === 3 && side === 0)) this.strokePos.copy(_W);
    }
  }

  _blend(i, x, y, z, w) {
    const T = this.T, j = i * 3;
    T[j] += (x - T[j]) * w; T[j + 1] += (y - T[j + 1]) * w; T[j + 2] += (z - T[j + 2]) * w;
  }

  /** Small procedural motion on top of a static pose. */
  _poseMotion(name, t, w, dt) {
    const T = this.T, q = t + (this.seed % 13);
    if (name === 'talk') {
      T[B.LAR * 3] += (0.26 * Math.sin(q * 3.1) + 0.12 * Math.sin(q * 5.3)) * w; T[B.UAR * 3] += 0.14 * Math.sin(q * 2.3) * w; T[B.UAR * 3 + 2] += 0.1 * Math.sin(q * 1.7) * w;
      T[B.LAL * 3] += 0.2 * Math.sin(q * 2.7 + 1) * w; T[B.HEAD * 3 + 1] += 0.1 * Math.sin(q * 1.3) * w; T[B.HEAD * 3] += 0.05 * Math.sin(q * 2.9) * w;
    } else if (name === 'cower') {
      const tr = Math.sin(q * 23) * 0.018 * w;
      T[B.CHEST * 3 + 1] += tr; T[B.UAL * 3] += tr; T[B.UAR * 3] -= tr; T[B.HEAD * 3 + 1] += 0.06 * Math.sin(q * 3.3) * w;
    } else if (name === 'hands_up') {
      const tr = Math.sin(q * 4.1) * 0.03 * w;
      T[B.LAL * 3 + 2] += tr; T[B.LAR * 3 + 2] += tr;
    } else if (name === 'cheer') {
      const p = Math.sin(q * 9.5);
      T[B.UAL * 3 + 2] += 0.22 * p * w; T[B.UAR * 3 + 2] -= 0.22 * p * w; T[B.LAL * 3 + 2] += 0.3 * p * w; T[B.LAR * 3 + 2] -= 0.3 * p * w;
      if (p > 0.95 && this.dropVel < 0.3) this.dropVel += 14 * dt * w;
    } else if (name === 'phone') {
      T[B.HEAD * 3] += 0.03 * Math.sin(q * 2.2) * w; T[B.LAL * 3] += 0.08 * Math.sin(q * 1.1) * w;
    } else if (name === 'lean') {
      T[B.HEAD * 3 + 1] += 0.18 * Math.sin(q * 0.5) * w;
    } else if (name === 'drive' || name === 'ride') {
      this.steer += (clamp(this.in.steer === this.in.steer ? this.in.steer : 0, -1, 1) - this.steer) * dampK(9, dt);
      const s = this.steer * w;                          // + = right: left hand rises, right hand drops
      T[B.UAL * 3] -= 0.26 * s; T[B.LAL * 3] -= 0.22 * s; T[B.UAL * 3 + 2] -= 0.16 * s;
      T[B.UAR * 3] += 0.26 * s; T[B.LAR * 3] += 0.22 * s; T[B.UAR * 3 + 2] -= 0.16 * s;
      T[B.CHEST * 3 + 2] += 0.07 * s; T[B.HEAD * 3 + 2] -= 0.05 * s; T[B.HEAD * 3 + 1] -= 0.12 * s;
    }
  }
}
export { ARMS as ARM_BONES, LEGS as LEG_BONES };
