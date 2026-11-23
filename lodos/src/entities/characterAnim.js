// Procedural character animation. No clips: every frame a target pose (Euler angles per bone) is synthesised from the
// motion state and layered with damped weights, so every transition is smooth and nothing allocates.
//
//   locomotion   idle (breathing, weight shift, look-around) ↔ walk ↔ run ↔ sprint as ONE continuous function of speed.
//                The stride phase advances with the distance actually travelled and the feet are placed by a two-bone
//                IK from a ground-fixed stance path, so feet do not slide and never sink below the floor.
//   layers       airborne (jump / fall), landing spring, scripted poses (talk, cower, hands_up, sit, lean, phone, point,
//                cheer + drive / passenger), aim (torso twist + arms with pitch), punch, recoil, flinch, look-at,
//                ragdoll limpness, get-up, dead.
//
// API
//   POSES                                   names accepted by Animator.in.pose
//   new Animator(model, seed)               model from characterModel.js
//   anim.in                                 inputs written by the character every frame (see constructor)
//   anim.update(dt)                         writes bone rotations + hips height
//   anim.punch(), recoil(), flinch(k), land(speed), reset()
//   anim.step                               0 | 1 (left foot) | 2 (right foot): a foot touched down during the last update
//   anim.punching                           true while a punch plays
import { BONE as B, BONE_COUNT, THIGH, SHIN } from './characterModel.js';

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
const POSE_DEF = {
  talk: { b: { [B.UAR]: [-0.55, 0.2, -0.12], [B.LAR]: [-1.3, 0, 0], [B.UAL]: [-0.22, -0.1, 0.1], [B.LAL]: [-0.85, 0, 0] } },
  cower: { drop: 0.36, b: { [B.SPINE]: [0.5, 0, 0], [B.CHEST]: [0.4, 0, 0], [B.NECK]: [0.3, 0, 0], [B.HEAD]: [0.25, 0, 0], [B.UAL]: [-2.25, 0, -0.3], [B.UAR]: [-2.25, 0, 0.3], [B.LAL]: [-2.05, 0, 0], [B.LAR]: [-2.05, 0, 0] } },
  hands_up: { b: { [B.SPINE]: [-0.04, 0, 0], [B.UAL]: [0, 0, 1.95], [B.UAR]: [0, 0, -1.95], [B.LAL]: [-0.15, 0, 0.9], [B.LAR]: [-0.15, 0, -0.9], [B.SHL]: [0, 0, 0.2], [B.SHR]: [0, 0, -0.2] } },
  sit: { drop: 0.44, legs: true, b: { ...SEAT_LEGS, [B.HIPS]: [-0.1, 0, 0], [B.SPINE]: [0.08, 0, 0], [B.UAL]: [-0.42, 0, 0.06], [B.UAR]: [-0.42, 0, -0.06], [B.LAL]: [-0.8, 0, 0], [B.LAR]: [-0.8, 0, 0] } },
  lean: { b: { [B.HIPS]: [-0.08, 0, 0], [B.SPINE]: [-0.05, 0, 0], [B.NECK]: [0.1, 0, 0], [B.UAL]: [-0.3, -1.05, 0.08], [B.UAR]: [-0.36, 1.05, -0.08], [B.LAL]: [-1.55, 0, 0], [B.LAR]: [-1.5, 0, 0] } },
  phone: { b: { [B.UAR]: [-0.7, 0.55, -0.42], [B.LAR]: [-2.35, 0, 0], [B.HEAD]: [0.04, -0.12, 0.13], [B.UAL]: [0, 0, 0.07], [B.LAL]: [-0.15, 0, 0] } },
  point: { b: { [B.CHEST]: [0, 0.18, 0], [B.UAR]: [-1.47, 0, 0.1], [B.LAR]: [-0.06, 0, 0], [B.UAL]: [0, 0, 0.08], [B.LAL]: [-0.2, 0, 0] } },
  cheer: { b: { [B.SPINE]: [-0.08, 0, 0], [B.UAL]: [-0.2, 0, 2.5], [B.UAR]: [-0.2, 0, -2.5], [B.LAL]: [-0.3, 0, 0.3], [B.LAR]: [-0.3, 0, -0.3], [B.HEAD]: [-0.15, 0, 0] } },
  drive: { legs: true, b: { ...SEAT_LEGS, [B.HIPS]: [-0.2, 0, 0], [B.SPINE]: [0.06, 0, 0], [B.NECK]: [0.12, 0, 0], [B.UAL]: [-0.92, 0, -0.1], [B.UAR]: [-0.92, 0, 0.1], [B.LAL]: [-0.72, 0, 0], [B.LAR]: [-0.72, 0, 0] } },
  passenger: { legs: true, b: { ...SEAT_LEGS, [B.HIPS]: [-0.22, 0, 0], [B.SPINE]: [0.06, 0, 0], [B.NECK]: [0.14, 0, 0], [B.UAL]: [-0.4, 0, 0.05], [B.UAR]: [-0.4, 0, -0.05], [B.LAL]: [-0.85, 0, 0], [B.LAR]: [-0.85, 0, 0] } },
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
const ARMS = [B.SHL, B.UAL, B.LAL, B.HAL, B.SHR, B.UAR, B.LAR, B.HAR];
const LEGS = [B.ULL, B.LLL, B.FTL, B.ULR, B.LLR, B.FTR];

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
      steer: 0,          // -1..1 (+ = right) for the 'drive' pose
      ragdoll: false, tumble: 0, dead: false, getup: -1,
      lookYaw: null, lookPitch: 0,   // head look target relative to the body, null = none
      stoop: model.look.stoop || 0,
    };
    this.phase = ((seed * 0.6180339) % 1 + 1) % 1;
    this.time = (seed % 97) * 0.37;
    this.seed = (seed >>> 0) || 1;
    this.step = 0;
    this.punching = false;
    this.reset();
  }

  reset() {
    this.w = { loco: 0, run: 0, air: 0, pose: 0, aim: 0, rag: 0, look: 0, seat: 0 };
    this.poseName = null; this.poseDrop = 0; this.poseLegs = 0;
    this.punchT = -1; this.recoilK = 0; this.flinchK = 0; this.flinchDir = 1;
    this.dropPos = 0; this.dropVel = 0;
    this.lookYaw = 0; this.lookPitch = 0; this.idleYaw = 0; this.idleNext = 2 + (this.seed % 5); this.idleTarget = 0;
    this.steer = 0; this.lean = 0; this.accLean = 0;
  }

  punch() { if (this.punchT < 0 || this.punchT > 0.7) this.punchT = 0; }
  recoil(k = 1) { this.recoilK = Math.min(1.6, this.recoilK + k); }
  flinch(k = 1, dir = 1) { this.flinchK = Math.min(1.5, this.flinchK + k); this.flinchDir = dir; }
  /** Landing impact (m/s downward) → compression spring. */
  land(speed) { this.dropVel += clamp(speed * 0.24, 0, 3.2); }

  _rand() { let s = this.seed; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; this.seed = s >>> 0; return this.seed / 4294967296; }

  /** Two-bone leg IK in the (rotated) sagittal plane. fz forward, fx lateral (+ = left), hipH hip height above the ankle. */
  _leg(ul, ll, ft, fz, fx, lift, hipH, pitch, w) {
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
    this.step = 0;
    const speed = I.speed === I.speed ? Math.abs(I.speed) : 0;
    const seated = I.pose === 'drive' || I.pose === 'passenger' || (I.pose === 'sit');
    const limp = I.ragdoll || I.dead;

    // ---- layer weights
    const grounded = I.onGround && !limp && !I.seated;
    W.loco += (sstep(0.12, 0.9, speed) * (grounded ? 1 : 0.35) - W.loco) * dampK(12, dt);
    W.run += (sstep(2.3, 4.9, speed) - W.run) * dampK(10, dt);
    W.air += ((!I.onGround && !limp && !I.seated ? 1 : 0) - W.air) * dampK(I.onGround ? 16 : 9, dt);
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
    const L = strideFor(speed);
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

    const armA = (0.42 + 0.5 * run + 0.1 * sprint) * w;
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
    const elbow = 0.14 + 0.2 * w + 1.15 * run;
    T[B.UAL * 3] = armA * c - 0.12 * run + shift * 0.02; T[B.UAR * 3] = -armA * c - 0.12 * run - shift * 0.02;
    T[B.UAL * 3 + 2] = 0.07 + 0.05 * run + 0.015 * breath; T[B.UAR * 3 + 2] = -0.07 - 0.05 * run - 0.015 * breath;
    T[B.UAL * 3 + 1] = -0.25 * run; T[B.UAR * 3 + 1] = 0.25 * run;
    T[B.LAL * 3] = -elbow - Math.max(0, -c) * 0.3 * w; T[B.LAR * 3] = -elbow - Math.max(0, c) * 0.3 * w;
    T[B.HAL * 3] = -0.1; T[B.HAR * 3] = -0.1;

    // ---- landing spring + hip height
    this.dropVel += (-150 * this.dropPos - 17 * this.dropVel) * dt;
    this.dropPos = clamp(this.dropPos + this.dropVel * dt, -0.03, 0.42);
    const crouch = clamp((I.crouch === I.crouch ? I.crouch : 0), 0, 0.62);
    const baseDrop = 0.012 + 0.014 * w + 0.045 * run + Math.abs(shift) * 0.006;
    const bob = (0.014 + 0.022 * run) * w * Math.cos(2 * TAU * ph + 0.5);
    let hipH = LEG - baseDrop - this.poseDrop - Math.max(0, this.dropPos) - crouch + bob;

    // ---- feet: stance path fixed to the ground, swing arc; then IK
    const stance = mix(0.62, 0.36, run) - 0.04 * sprint;
    const travel = L * stance * w;
    const front = mix(0.5, 0.36, run);
    const Af = travel * front, Ab = travel - Af;
    const heelRise = mix(0.035, 0.13, run) * w, swingH = mix(0.075, 0.26, run) * w + 0.05 * sprint * w;
    const strike = mix(0.32, 0.05, run) * w, push = mix(0.55, 0.9, run) * w;
    const kexp = mix(1, 0.72, run);
    const cr = Math.cos(I.moveRel), sr = Math.sin(I.moveRel);
    let fzL, fzR, liftL, liftR, pitL, pitR;
    for (let side = 0; side < 2; side++) {
      const p = side === 0 ? ph : (ph + 0.5) % 1;
      let fz, lift, pit;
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
    hipH = Math.min(hipH, reachL, reachR);
    hipH = Math.max(hipH, 0.22);
    const sway = shift * 0.018 - 0.012 * w * s2;      // lateral hip shift over the supporting foot
    this._leg(B.ULL, B.LLL, B.FTL, fzL * cr, fzL * sr - sway, liftL, hipH, pitL, 1);
    this._leg(B.ULR, B.LLR, B.FTR, fzR * cr, fzR * sr - sway, liftR, hipH, pitR, 1);
    let hipsY = hipH - LEG, hipsX = sway;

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
      this._poseMotion(this.poseName, t, pw, dt);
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
      if (!I.oneHanded && this.poseName !== 'drive') {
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
      this.punchT += dt / 0.4;
      const u = this.punchT;
      if (u >= 1) this.punchT = -1;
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
    if (I.getup >= 0 && !limp) {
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

    // ---- write the bones
    const bones = this.bones;
    for (let i = 0; i < BONE_COUNT; i++) { const j = i * 3; bones[i].rotation.set(T[j], T[j + 1], T[j + 2]); }
    bones[B.HIPS].position.y = this.hipsRestY + hipsY;
    bones[B.HIPS].position.x = hipsX;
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
    } else if (name === 'drive') {
      this.steer += (clamp(this.in.steer === this.in.steer ? this.in.steer : 0, -1, 1) - this.steer) * dampK(9, dt);
      const s = this.steer * w;                          // + = right: left hand rises, right hand drops
      T[B.UAL * 3] -= 0.26 * s; T[B.LAL * 3] -= 0.22 * s; T[B.UAL * 3 + 2] -= 0.16 * s;
      T[B.UAR * 3] += 0.26 * s; T[B.LAR * 3] += 0.22 * s; T[B.UAR * 3 + 2] -= 0.16 * s;
      T[B.CHEST * 3 + 2] += 0.07 * s; T[B.HEAD * 3 + 2] -= 0.05 * s; T[B.HEAD * 3 + 1] -= 0.12 * s;
    }
  }
}
export { ARMS as ARM_BONES, LEGS as LEG_BONES };
