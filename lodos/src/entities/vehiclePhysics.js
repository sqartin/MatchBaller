// Vehicle dynamics: one CANNON.Body per vehicle + a custom raycast-wheel force model, stepped at 60 Hz
// from vehicles.js (fixedUpdate, before the world steps). No allocations after construction.
//
// Model in short
//   suspension  4 rays (vehicleSimRays.js), preloaded spring + bump/rebound damper + progressive bump stop +
//               anti-roll bars; forces act along the ground normal at the contact patch.
//   tyres       normalised combined-slip curve (traction circle): the longitudinal demand (engine, brakes, rolling
//               drag) and the slip angle form one slip vector whose length picks the grip — so throttle, braking and
//               cornering saturate together. Load sensitive, per-wheel surface grip, wet-road loss. Below walking
//               pace the lateral / braking forces turn into exact static friction (no creep, holds on slopes).
//   drivetrain  torque curve, automatic gearbox with shift time, torque-converter launch, rev limiter, engine
//               braking, reverse, limited-slip torque split, wheel-spin state for visuals / audio.
//   assists     speed-sensitive steering lock, rate-limited input, counter-steer help, yaw damping at very high
//               speed, spin guard, handbrake-turn help, air levelling + mild air control, automatic self-righting,
//               continuous-collision guard against walls at very high speed, NaN / out-of-world recovery.
//
// API (used by vehicles.js)
//   new VehicleSim(physics, rays, def, handling, entity)
//   sim.gripMul / sim.stabMul (optional, default 1): tyre grip / yaw-damping factors (driving skill, gameplay/fitness.js)
//   sim.body                         CANNON.Body (origin = centre of mass; model origin = body − R·(0, comY, comZ))
//   sim.step(h, controls, env)       env = { engineOn, hold, power 0..1, wet 0..1, surfaceAt(x, z)|null }
//   sim.place(x, y, z, yaw)          teleport (y = road level under the model origin), resets all dynamic state
//   sim.stepKinematic(h, speed, yawRate)   wheel spin / steer visuals while the body is driven on rails
//   sim.setDynamic(bool)             DYNAMIC ↔ KINEMATIC with the tuned mass properties restored
//   sim.dispose()
//   outputs: speed (signed m/s), rpm, gear, throttle, braking, wheelsOnGround, slip, steerAngle (+ = left),
//            shifted (true for the step an upshift happened), lateralG, righting,
//            per wheel (Float64Array[4], order FL FR RL RR): comp (m from rest, + = bump), spin (rad), omega (rad/s),
//            wslip (0..1), load (N), cpx/cpy/cpz (contact point), grounded / surface (Uint8Array)
import * as CANNON from 'cannon-es';
import { GRAVITY } from '../core/config.js';
import { SURFACES, TYRE_A, TYRE_B, TYRE_FALL, surfaceIndex } from './vehicleHandling.js';
import { downshiftAt, torqueAt, upshiftAt } from './vehicleSimEngine.js';

const STATIC = CANNON.Body.STATIC;
const DYNAMIC = CANNON.Body.DYNAMIC;
const KINEMATIC = CANNON.Body.KINEMATIC;

const TAU = Math.PI * 2;
const BLEND = 2 * (TYRE_B - TYRE_A);
const OVER_GAIN = 2.2;          // how fast excess demand turns into slip
const V_MIN = 2.0;              // slip-angle reference speed floor (m/s)
const STICK_LO = 1.0, STICK_HI = 3.0;   // rolling speed band where static friction blends into the slip model
const STEP_MAX = 0.05;          // max unexplained suspension compression per step (kerb edges), m
const STOP_GAIN = 0.5;          // share of the closing speed the hard bump stop removes per step
const GATHER_EVERY = 3;         // broadphase refresh interval (steps)
const AUTO_HOLD_SPEED = 0.6;
const REVERSE_SPEED = 1.4;      // below this the gearbox swaps direction, above it the opposite pedal brakes
const MAX_ANGULAR = 9;          // rad/s safety clamp
const MAX_SPEED = 135;          // m/s safety clamp
const CCD_STEP = 0.5;           // travel per step (m) above which the continuous collision guard probes ahead

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const num = (v) => (typeof v === 'number' && v === v ? v : 0);


export class VehicleSim {
  constructor(physics, rays, def, handling, entity) {
    this.physics = physics;
    this.rays = rays;
    this.def = def;
    this.H = handling;
    const H = handling;

    const body = new CANNON.Body({ mass: H.mass, material: physics.materials.vehicle });
    for (const s of H.shapes) {
      body.addShape(new CANNON.Box(new CANNON.Vec3(s.half[0], s.half[1], s.half[2])), new CANNON.Vec3(s.offset[0], s.offset[1], s.offset[2]));
    }
    body.collisionFilterGroup = physics.groups.VEHICLE;
    body.collisionFilterMask = physics.masks.VEHICLE;
    body.linearDamping = 0;
    body.angularDamping = 0.03;
    body.allowSleep = true;
    body.sleepSpeedLimit = 0.16;
    body.sleepTimeLimit = 0.7;
    this.body = body;
    this._applyMassProps();
    physics.addBody(body, { entity });

    // per-wheel state (FL, FR, RL, RR)
    this.comp = new Float64Array(4);
    this.spin = new Float64Array(4);
    this.omega = new Float64Array(4);
    this.wslip = new Float64Array(4);
    this.load = new Float64Array(4);
    this.slide = new Float64Array(4);
    this.cpx = new Float64Array(4); this.cpy = new Float64Array(4); this.cpz = new Float64Array(4);
    this.grounded = new Uint8Array(4);
    this.surface = new Uint8Array(4);
    // scratch (per wheel × 3)
    this._n = new Float64Array(12);    // ground normal
    this._r = new Float64Array(12);    // contact point relative to the CoM
    this._cv = new Float64Array(12);   // contact point velocity relative to the ground
    this._wf = new Float64Array(12);   // wheel heading on the ground plane
    this._ws = new Float64Array(12);   // wheel side axis (left)
    this._vlong = new Float64Array(4);
    this._vlat = new Float64Array(4);
    this._cands = [];
    this._safe = new Float64Array(4);  // x, y (road level), z, yaw
    this._ccdV = new Float64Array(5);  // unit velocity, true speed, applied scale
    this._ra = new Float64Array(7);    // ray origin, direction, length for rays.castV
    this._ccd = false;
    this._ccdCool = 0;
    this._hasSafe = false;
    this._resetState();
  }

  _applyMassProps() {
    const b = this.body, I = this.H.inertia;
    b.mass = this.H.mass;
    b.updateMassProperties();
    b.inertia.set(I.x, I.y, I.z);
    b.invInertia.set(1 / I.x, 1 / I.y, 1 / I.z);
    b.updateInertiaWorld(true);
  }

  _resetState() {
    this.comp.fill(0); this.omega.fill(0); this.wslip.fill(0); this.load.fill(0); this.slide.fill(0);
    this.grounded.fill(0);
    this.speed = 0; this.rpm = 0; this.gear = 1; this.throttle = 0; this.braking = false;
    this.wheelsOnGround = 0; this.slip = 0; this.steerAngle = 0; this.shifted = false; this.lateralG = 0;
    this.righting = false;
    this._steerIn = 0; this._thr = 0; this._shift = 0; this._dwell = 0;
    this._gatherIn = 0; this._surfI = 0; this._upside = 0; this._rightT = 0; this._safeT = 0; this._ccd = false; this._ccdCool = 0;
  }

  /** Switch between dynamic simulation and kinematic rail mode. */
  setDynamic(on) {
    const b = this.body;
    if (on) {
      if (b.type !== DYNAMIC) { b.type = DYNAMIC; this._applyMassProps(); }
      b.allowSleep = true;
    } else {
      b.type = KINEMATIC;
      b.allowSleep = false;
      b.updateMassProperties();
    }
    b.wakeUp();
    this._gatherIn = 0;
  }

  /** Teleport: (x, y, z) is the model origin (road level under the wheelbase centre). */
  place(x, y, z, yaw) {
    const H = this.H, b = this.body;
    const s = Math.sin(yaw * 0.5), c = Math.cos(yaw * 0.5);
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    b.quaternion.set(0, s, 0, c);
    this.physics.setPose(b, x + sy * H.comZ, y + H.comY, z + cy * H.comZ, b.quaternion, false);
    b.force.set(0, 0, 0); b.torque.set(0, 0, 0);
    this._resetState();
    this._safe[0] = x; this._safe[1] = y; this._safe[2] = z; this._safe[3] = yaw; this._hasSafe = true;
  }

  /** Body went NaN or fell out of the world: back to the last pose that had the wheels on the ground. */
  recover() {
    const s = this._safe;
    if (this._hasSafe && s[0] === s[0] && s[1] === s[1] && s[2] === s[2]) this.place(s[0], s[1] + 0.25, s[2], s[3] === s[3] ? s[3] : 0);
    else this.place(0, 1, 0, 0);
    this.recovered = true;
  }

  /** Rail mode visuals: wheels roll with the given speed, front wheels follow the yaw rate. */
  stepKinematic(h, speed, yawRate) {
    const R = this.H.radius;
    const om = speed / R;
    for (let i = 0; i < 4; i++) {
      this.omega[i] = om;
      let a = this.spin[i] + om * h;
      if (a > TAU || a < -TAU) a %= TAU;
      this.spin[i] = a;
      this.comp[i] += (0 - this.comp[i]) * 0.2;
      this.grounded[i] = 1; this.wslip[i] = 0; this.slide[i] = 0;
    }
    const target = Math.abs(speed) > 0.5 ? clamp(Math.atan(this.H.wheelBase * yawRate / Math.abs(speed)), -this.H.steer.lock, this.H.steer.lock) : 0;
    this.steerAngle += clamp(target - this.steerAngle, -3 * h, 3 * h);
    this.speed = speed; this.wheelsOnGround = 4; this.slip = 0; this.shifted = false; this.braking = false;
    this.throttle = Math.abs(speed) > 0.5 ? 0.3 : 0;
    // plausible rpm / gear for the engine note
    const D = this.H.drive, gears = D.gears, v = Math.abs(speed);
    let g = 0;
    while (g < gears.length - 1 && v > gears[g] * 0.62) g++;
    this.gear = g + 1;
    const x = clamp(v / gears[g], D.idle, 1);
    this.rpm += (x - this.rpm) * Math.min(1, 6 * h);
  }

  step(h, ctl, env) {
    const b = this.body, H = this.H;
    const p = b.position, q = b.quaternion, v = b.velocity, w = b.angularVelocity;
    const chk = p.x + p.y + p.z + q.x + q.y + q.z + q.w + v.x + v.y + v.z + w.x + w.y + w.z;
    if (!(chk === chk) || chk > 1e7 || chk < -1e7 || p.y < -50) { this.recover(); return; }

    // ---------------------------------------------------------------- safety clamps
    {
      const w2 = w.x * w.x + w.y * w.y + w.z * w.z;
      if (w2 > MAX_ANGULAR * MAX_ANGULAR) { const k = MAX_ANGULAR / Math.sqrt(w2); w.x *= k; w.y *= k; w.z *= k; }
      const v2 = v.x * v.x + v.y * v.y + v.z * v.z;
      if (v2 > MAX_SPEED * MAX_SPEED) { const k = MAX_SPEED / Math.sqrt(v2); v.x *= k; v.y *= k; v.z *= k; }
    }

    // a wall would be passed in one step at this speed: this step only went as far as shallow contact (see below),
    // now the true velocity is back so the solver sees the real impact
    if (this._ccd) {
      this._ccd = false;
      const c = this._ccdV;
      const now = v.x * c[0] + v.y * c[1] + v.z * c[2];
      if (now > 0.5 * c[3] * c[4] && now < 1.5 * c[3] * c[4]) { v.x = c[0] * c[3]; v.y = c[1] * c[3]; v.z = c[2] * c[3]; }
    }

    // ---------------------------------------------------------------- body frame
    const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
    const lx = 1 - 2 * (qy * qy + qz * qz), ly = 2 * (qx * qy + qw * qz), lz = 2 * (qx * qz - qw * qy);   // left
    const ux = 2 * (qx * qy - qw * qz), uy = 1 - 2 * (qx * qx + qz * qz), uz = 2 * (qy * qz + qw * qx);   // up
    const fx = 2 * (qx * qz + qw * qy), fy = 2 * (qy * qz - qw * qx), fz = 1 - 2 * (qx * qx + qy * qy);   // forward
    const vx = v.x, vy = v.y, vz = v.z, wx = w.x, wy = w.y, wz = w.z;
    const vF = vx * fx + vy * fy + vz * fz;
    const vL = vx * lx + vy * ly + vz * lz;
    const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
    const yawRate = wx * ux + wy * uy + wz * uz;
    const mass = H.mass;

    // ---------------------------------------------------------------- driver inputs
    const hold = !!env.hold;
    let thrIn = hold || !env.engineOn ? 0 : clamp(num(ctl.throttle), -1, 1);
    let brk = clamp(num(ctl.brake), 0, 1);
    const steerCmd = hold ? 0 : clamp(num(ctl.steer), -1, 1);
    const hb = hold || !!ctl.handbrake;

    // direction logic: the opposite pedal brakes until the car is slow, then the gearbox swaps direction
    if (this.gear >= 0) {
      if (thrIn < -0.02) {
        if (vF > REVERSE_SPEED) { if (-thrIn > brk) brk = -thrIn; thrIn = 0; }
        else { this.gear = -1; this._shift = 0; }
      } else if (this.gear === 0) this.gear = 1;
    }
    if (this.gear < 0) {
      if (thrIn > 0.02) {
        if (vF < -REVERSE_SPEED) { if (thrIn > brk) brk = thrIn; thrIn = 0; }
        else { this.gear = 1; this._shift = 0; }
      }
    }
    const dir = this.gear < 0 ? -1 : 1;
    const thrTarget = thrIn * dir > 0 ? thrIn * dir : 0;
    this._thr += clamp(thrTarget - this._thr, -14 * h, 10 * h);
    const thr = this._thr;
    // automatic hold: nobody on the pedals and almost stopped → park the brakes so it never creeps
    if (thrTarget < 0.01 && speed < AUTO_HOLD_SPEED && brk < 0.6) brk = 0.6;

    // ---------------------------------------------------------------- steering
    const ST = H.steer;
    {
      const cur = this._steerIn;
      const rate = (steerCmd * cur >= 0 && Math.abs(steerCmd) > Math.abs(cur)) ? ST.rateIn : ST.rateOut;
      this._steerIn = cur + clamp(steerCmd - cur, -rate * h, rate * h);
      const full = Math.min(ST.lock, Math.atan(H.wheelBase * ST.aRef / (vF * vF + 1)) + ST.allow);
      let target = -this._steerIn * full;              // input + = right, wheel angle + = left
      if (vF > 4 && (this.grounded[0] | this.grounded[1])) {
        // counter-steer help: let the front wheels fall partly into the direction of travel when the car slides
        const betaF = Math.atan2(vL + yawRate * H.aF, vF);
        const mag = Math.abs(betaF) - ST.counterDead;
        if (mag > 0) {
          const fade = vF < 10 ? (vF - 4) / 6 : 1;
          target += (betaF > 0 ? 1 : -1) * Math.min(mag, ST.counterMax) * ST.counter * fade;
        }
      }
      target = clamp(target, -ST.lock, ST.lock);
      this.steerAngle += clamp(target - this.steerAngle, -ST.angRate * h, ST.angRate * h);
    }

    // ---------------------------------------------------------------- wheel rays + suspension
    const S = H.susp, R = H.radius, rays = this.rays;
    const rayLen = R + S.up + S.droop;
    if (--this._gatherIn <= 0) {
      this._gatherIn = GATHER_EVERY;
      rays.gather(this._cands, p.x, p.y, p.z, b.boundingRadius + 1.5 + speed * h * GATHER_EVERY * 2, rayLen, b);
    }
    const cands = this._cands;
    if (this._ccdCool > 0) this._ccdCool--;
    else if (speed * h > CCD_STEP) {
      // continuous collision guard: probe along the velocity from the centre of mass to the hull's leading face
      const dx = vx / speed, dy = vy / speed, dz = vz / speed;
      const hs = H.shapes[0].half, ho = H.shapes[0].offset;
      const dl = dx * lx + dy * ly + dz * lz, du = dx * ux + dy * uy + dz * uz, df = dx * fx + dy * fy + dz * fz;
      const reach = dl * ho[0] + du * ho[1] + df * ho[2] + Math.abs(dl) * hs[0] + Math.abs(du) * hs[1] + Math.abs(df) * hs[2];
      const RA = this._ra; RA[0] = p.x; RA[1] = p.y; RA[2] = p.z; RA[3] = dx; RA[4] = dy; RA[5] = dz; RA[6] = reach + speed * h;
      const d = rays.castV(cands, RA) ? rays.hitD : -1;
      if (d >= 0 && rays.hitBody.type === STATIC && rays.hitNX * dx + rays.hitNY * dy + rays.hitNZ * dz < -0.5) {
        const travel = d - reach + 0.04;
        if (travel > 0 && travel < speed * h) {
          const k = Math.max(0.02, travel / (speed * h));
          const c = this._ccdV;
          c[0] = dx; c[1] = dy; c[2] = dz; c[3] = speed; c[4] = k;
          v.x *= k; v.y *= k; v.z *= k;
          this._ccd = true;
          this._ccdCool = 2;                                  // the impact itself is the solver's job
        }
      }
    }
    const N = this._n, RR = this._r, CV = this._cv;
    const load = this.load, comp = this.comp, grounded = this.grounded;
    const dnx = -ux, dny = -uy, dnz = -uz;
    let Fx = 0, Fy = 0, Fz = 0, Tx = 0, Ty = 0, Tz = 0;       // accumulated world force / torque
    let onGround = 0;
    for (let i = 0; i < 4; i++) {
      const wl = H.wheels[i];
      const oyL = wl[1] + S.up;                               // ray starts at the hub's highest position
      const ox = p.x + lx * wl[0] + ux * oyL + fx * wl[2];
      const oy = p.y + ly * wl[0] + uy * oyL + fy * wl[2];
      const oz = p.z + lz * wl[0] + uz * oyL + fz * wl[2];
      const RA = this._ra; RA[0] = ox; RA[1] = oy; RA[2] = oz; RA[3] = dnx; RA[4] = dny; RA[5] = dnz; RA[6] = rayLen;
      const d = rays.castV(cands, RA) ? rays.hitD : -1;     // (array in, field out: no boxed numbers per ray)
      let hit = false;
      if (d >= 0) {
        const nx = rays.hitNX, ny = rays.hitNY, nz = rays.hitNZ;
        const nu = nx * ux + ny * uy + nz * uz;
        if (nu > 0.35) {
          hit = true;
          const i3 = i * 3;
          const cx = ox + dnx * d, cy = oy + dny * d, cz = oz + dnz * d;
          const rx = cx - p.x, ry = cy - p.y, rz = cz - p.z;
          let cvx = vx + wy * rz - wz * ry, cvy = vy + wz * rx - wx * rz, cvz = vz + wx * ry - wy * rx;
          const gb = rays.hitBody;
          if (gb.type !== STATIC) {
            const gv = gb.velocity, gw = gb.angularVelocity, gp = gb.position;
            const gx = cx - gp.x, gy = cy - gp.y, gz = cz - gp.z;
            cvx -= gv.x + gw.y * gz - gw.z * gy; cvy -= gv.y + gw.z * gx - gw.x * gz; cvz -= gv.z + gw.x * gy - gw.y * gx;
          }
          const closing = -(cvx * nx + cvy * ny + cvz * nz) / (nu < 0.5 ? 0.5 : nu);
          const raw = R + S.up - d;
          let x = raw;
          const lim = (grounded[i] ? comp[i] : -S.droop) + closing * h + STEP_MAX;
          if (x > lim) x = lim;                               // soften vertical edges (kerbs)
          if (x < -S.droop) x = -S.droop;
          const front = i < 2;
          const k = front ? S.kF : S.kR;
          let F = (front ? S.loadF : S.loadR) + k * x + closing * (closing > 0 ? (front ? S.bumpF : S.bumpR) : (front ? S.reboundF : S.reboundR));
          if (x > S.stopStart) F += k * S.stopK * (x - S.stopStart);
          if (raw > S.up && closing > 0) F += STOP_GAIN * mass * 0.25 * closing / h;
          load[i] = F;
          comp[i] = x;
          N[i3] = nx; N[i3 + 1] = ny; N[i3 + 2] = nz;
          RR[i3] = rx; RR[i3 + 1] = ry; RR[i3 + 2] = rz;
          CV[i3] = cvx; CV[i3 + 1] = cvy; CV[i3 + 2] = cvz;
          this.cpx[i] = cx; this.cpy[i] = cy; this.cpz[i] = cz;
        }
      }
      if (!hit) {
        load[i] = 0;
        if (comp[i] > -S.droop) { comp[i] -= 2.5 * h; if (comp[i] < -S.droop) comp[i] = -S.droop; }
      }
      grounded[i] = hit ? 1 : 0;
      if (hit) onGround++;
    }
    // anti-roll bars + force cap, then apply along the ground normal at the contact patch
    let sumFz = 0, sumFzRear = 0;
    for (let a = 0; a < 4; a += 2) {
      const front = a === 0;
      const xl = clamp(comp[a], -S.droop, S.up), xr = clamp(comp[a + 1], -S.droop, S.up);
      const dF = (front ? S.arbF : S.arbR) * (xl - xr);
      const cap = (front ? S.loadF : S.loadR) * S.maxLoad;
      for (let j = 0; j < 2; j++) {
        const i = a + j;
        if (!grounded[i]) continue;
        let F = load[i] + (j === 0 ? dF : -dF);
        F = F < 0 ? 0 : F > cap ? cap : F;
        load[i] = F;
        sumFz += F; if (!front) sumFzRear += F;
        const i3 = i * 3;
        const nx = N[i3], ny = N[i3 + 1], nz = N[i3 + 2], rx = RR[i3], ry = RR[i3 + 1], rz = RR[i3 + 2];
        const sx = nx * F, sy = ny * F, sz = nz * F;
        Fx += sx; Fy += sy; Fz += sz;
        Tx += ry * sz - rz * sy; Ty += rz * sx - rx * sz; Tz += rx * sy - ry * sx;
      }
    }

    // ---------------------------------------------------------------- wheel frames and patch velocities
    const WF = this._wf, WS = this._ws, vlong = this._vlong, vlat = this._vlat;
    const sA = Math.sin(this.steerAngle), cA = Math.cos(this.steerAngle);
    for (let i = 0; i < 4; i++) {
      if (!grounded[i]) { vlong[i] = vF; vlat[i] = 0; continue; }
      const i3 = i * 3;
      const nx = N[i3], ny = N[i3 + 1], nz = N[i3 + 2];
      let hx = fx, hy = fy, hz = fz;
      if (i < 2) { hx = fx * cA + lx * sA; hy = fy * cA + ly * sA; hz = fz * cA + lz * sA; }
      const dn = hx * nx + hy * ny + hz * nz;
      hx -= nx * dn; hy -= ny * dn; hz -= nz * dn;
      const hl = Math.sqrt(hx * hx + hy * hy + hz * hz) || 1;
      hx /= hl; hy /= hl; hz /= hl;
      const sx = ny * hz - nz * hy, sy = nz * hx - nx * hz, sz = nx * hy - ny * hx;   // n × heading = left
      WF[i3] = hx; WF[i3 + 1] = hy; WF[i3 + 2] = hz;
      WS[i3] = sx; WS[i3 + 1] = sy; WS[i3 + 2] = sz;
      vlong[i] = CV[i3] * hx + CV[i3 + 1] * hy + CV[i3 + 2] * hz;
      vlat[i] = CV[i3] * sx + CV[i3 + 1] * sy + CV[i3 + 2] * sz;
    }

    // ---------------------------------------------------------------- engine + gearbox
    const D = H.drive, share = D.share, slide = this.slide;
    const vg = this.gear < 0 ? D.reverse : D.gears[this.gear - 1];
    let roadV = 0, surfV = 0, shareSum = 0, drivenGrounded = 0;
    for (let i = 0; i < 4; i++) {
      const s = share[i];
      if (s <= 0) continue;
      const along = dir * vlong[i];
      roadV += s * along; surfV += s * (along + slide[i]); shareSum += s;
      if (grounded[i]) drivenGrounded++;
    }
    roadV /= shareSum; surfV /= shareSum;
    if (surfV < 0) surfV = 0;
    const xRoad = roadV / vg, xWheel = surfV / vg;
    this.shifted = false;
    if (this._shift > 0) this._shift -= h;
    if (this._dwell > 0) this._dwell -= h;
    if (this.gear > 0 && this._shift <= 0 && this._dwell <= 0 && drivenGrounded > 0) {
      const up = upshiftAt(thr);
      if (this.gear < D.gears.length && xRoad > up) {
        this.gear++; this._shift = D.shiftTime; this._dwell = 0.55; this.shifted = true;
      } else if (this.gear > 1 && xRoad < downshiftAt(thr) && roadV / D.gears[this.gear - 2] < 0.9) {
        this.gear--; this._shift = D.shiftTime * 0.6; this._dwell = 0.45;
      }
    }
    let driveForce = 0, engineBrake = 0;
    if (env.engineOn) {
      // torque follows the road speed (wheel spin only raises the revs you hear), exactly like the calibration model
      const stall = D.idle + (D.stall - D.idle) * thr;
      const xr = xRoad > 0 ? xRoad : 0;
      const xe = xr > stall ? xr : stall;
      if (this._shift <= 0 && xr < 1) {
        driveForce = dir * D.power * (env.power < 1 ? env.power : 1) * torqueAt(xe, D.curve) * thr / vg;
      }
      engineBrake = (1 - thr) * D.engineBrake * D.power / vg * (xr > 1 ? 1 : xr);
      const xs = xWheel > xe ? xWheel : xe;
      const xt = xs < D.idle ? D.idle : xs > 1 ? 1 : xs;
      this.rpm += clamp(xt - this.rpm, -3.2 * h, 4.2 * h);
    } else {
      this.rpm += (0 - this.rpm) * Math.min(1, 4 * h);
    }

    // ---------------------------------------------------------------- tyre forces
    const T = H.tyre, BR = H.brake, A = H.assist;
    const skillGrip = this.gripMul > 0 ? this.gripMul : 1;      // driving skill (gameplay/fitness.js), default 1
    const wet = clamp(num(env.wet), 0, 1);
    // refresh one wheel's surface per step (round robin)
    if (env.surfaceAt) {
      const i = this._surfI = (this._surfI + 1) & 3;
      if (grounded[i]) this.surface[i] = surfaceIndex(env.surfaceAt(this.cpx[i], this.cpz[i]));
    }
    const hbOnly = hb && brk <= 0;
    let maxSlip = 0;
    for (let i = 0; i < 4; i++) {
      const rear = i >= 2;
      const driven = share[i] > 0;
      if (!grounded[i]) {
        // free wheel: driven ones rev up with the engine, the others coast down
        const target = driven && env.engineOn ? Math.max(0, thr * vg * 0.96 - dir * vF) : 0;
        slide[i] += clamp(target - slide[i], -12 * h, 40 * h);
        this.omega[i] = hb && rear ? 0 : (vF + dir * slide[i]) / R;
        this.wslip[i] = 0;
        continue;
      }
      const i3 = i * 3;
      const Fn = load[i];
      const F0 = rear ? S.loadR : S.loadF;
      const surf = SURFACES[this.surface[i]];
      const grip = surf.grip + (1 - surf.grip) * H.offroad * 0.5;
      const mu = T.muLat * grip * (1 - 0.25 * wet * surf.wet) * (rear ? T.rearGrip : 1) * clamp(1 - T.loadSens * (Fn / F0 - 1), 0.78, 1.1) * skillGrip;
      const FmaxY = mu * Fn, FmaxX = FmaxY * T.longRatio;
      const vl = vlong[i], vs = vlat[i];
      const hx = WF[i3], hy = WF[i3 + 1], hz = WF[i3 + 2], sxw = WS[i3], syw = WS[i3 + 1], szw = WS[i3 + 2];
      let fxN = 0, fyN = 0, rho = 0, FyT = 0, FxT = 0, over = 0, locked = false;
      if (FmaxY > 1) {
        // limited-slip split: an airborne partner hands most of its torque to this wheel
        let sh = share[i];
        if (driven && !grounded[i ^ 1] && share[i ^ 1] > 0) sh += share[i ^ 1] * 0.7;
        const drive = driveForce * sh;
        let resist = brk * BR.force * (rear ? (1 - BR.bias) : BR.bias) * 0.5
          + T.rollRes * surf.drag * (surf.loose ? 1 - 0.6 * H.offroad : 1) * Fn
          + engineBrake * share[i];
        if (hb && rear) resist += T.hb * FmaxX * 1.2;
        // rolling-direction force: drive plus friction that may at most stop the wheel (incl. the pull of a slope)
        const ms = mass * Fn / (hbOnly && rear ? sumFzRear : sumFz);
        const want = -ms * (0.9 * vl - GRAVITY * hy * h) / h - drive;
        const Fd = drive + (want > resist ? resist : want < -resist ? -resist : want);
        const dN = Fd / FmaxX;
        const dA = dN < 0 ? -dN : dN;
        const driving = Fd * drive > 0 && (drive < 0 ? -drive : drive) > resist;
        const cap = driving ? T.tc : (hb && rear ? T.hb : T.abs);
        let sA_ = dA <= TYRE_A ? dA : dA < 1 ? TYRE_B - Math.sqrt(BLEND * (1 - dA)) : TYRE_B + (dA - 1) * OVER_GAIN;
        if (sA_ > cap) sA_ = cap;
        const sx = dN < 0 ? -sA_ : sA_;
        const avl = vl < 0 ? -vl : vl;
        const sy = vs / ((avl > V_MIN ? avl : V_MIN) * T.sigmaY);
        rho = Math.sqrt(sx * sx + sy * sy);
        let g = 1;
        if (rho > 1e-9) {
          // tyre grip curve g(rho), written out here (as a call it boxed its double argument and result, 4× per step)
          if (rho <= TYRE_A) g = rho;
          else if (rho < TYRE_B) { const u = TYRE_B - rho; g = 1 - u * u / BLEND; }
          else g = T.slide + (1 - T.slide) * Math.exp(-(rho - TYRE_B) * TYRE_FALL);
          fxN = g * sx / rho; fyN = -g * sy / rho;
        }
        FxT = fxN * FmaxX; FyT = fyN * FmaxY;
        if (avl < STICK_HI) {
          // static friction at crawling speed: exactly what stops the patch, bounded by the remaining grip
          const wS = avl <= STICK_LO ? 1 : (STICK_HI - avl) / (STICK_HI - STICK_LO);
          const gm = rho > TYRE_B ? g : 1;
          const rem = FmaxY * Math.sqrt(Math.max(0, gm * gm - fxN * fxN));
          let FyS = -(mass * Fn / sumFz) * (0.7 * vs / h - GRAVITY * syw);
          FyS = FyS > rem ? rem : FyS < -rem ? -rem : FyS;
          FyT += (FyS - FyT) * wS;
        }
        if (driving && dA > 1) over = dA - 1;
        locked = !driving && hb && rear && dA > 1;
        // apply: lateral part acts at the roll-centre height, longitudinal at the anti-pitch height
        const rx = RR[i3], ry = RR[i3 + 1], rz = RR[i3 + 2];
        const hgt = -(rx * ux + ry * uy + rz * uz);
        const hL = hgt * A.rollC, hP = hgt * A.pitchC;
        let ax = sxw * FyT, ay = syw * FyT, az = szw * FyT;
        let px = rx + ux * hL, py = ry + uy * hL, pz = rz + uz * hL;
        Fx += ax; Fy += ay; Fz += az;
        Tx += py * az - pz * ay; Ty += pz * ax - px * az; Tz += px * ay - py * ax;
        ax = hx * FxT; ay = hy * FxT; az = hz * FxT;
        px = rx + ux * hP; py = ry + uy * hP; pz = rz + uz * hP;
        Fx += ax; Fy += ay; Fz += az;
        Tx += py * az - pz * ay; Ty += pz * ax - px * az; Tz += px * ay - py * ax;
      }
      // wheel spin state (visual + rpm): excess drive spins the wheel up, the handbrake locks it
      const along = dir * vl;
      let target = 0;
      if (over > 0) target = Math.min(over < 3 ? over * D.spinGain : 3 * D.spinGain, Math.max(0, vg * 0.97 - along));
      slide[i] += clamp(target - slide[i], -30 * h, 24 * h);
      const om = locked ? 0 : (vl + dir * slide[i]) / R;
      this.omega[i] += (om - this.omega[i]) * (locked ? 0.5 : 0.8);
      // slip indicator for skid marks / smoke / audio
      const patch = Math.sqrt(vl * vl + vs * vs) + slide[i];
      let sl = (rho - 1.3) / 1.7;
      sl = sl < 0 ? 0 : sl > 1 ? 1 : sl;
      sl *= patch > 3 ? 1 : patch / 3;
      this.wslip[i] = sl;
      if (sl > maxSlip) maxSlip = sl;
    }

    // ---------------------------------------------------------------- aero
    const AE = H.aero;
    {
      const k = AE.drag * speed;
      Fx -= k * vx; Fy -= k * vy; Fz -= k * vz;
      if (onGround > 0) { const dfc = AE.down * vF * vF; Fx -= ux * dfc; Fy -= uy * dfc; Fz -= uz * dfc; }
    }

    // ---------------------------------------------------------------- assists (yaw only, all gentle)
    const I = H.inertia;
    if (onGround >= 2) {
      let k = A.yawDamp * 0.25 * (this.stabMul > 0 ? this.stabMul : 1);      // stabMul: driving skill, default 1
      if (speed > 45) k += A.hiStab * (speed > 80 ? 1 : (speed - 45) / 35);
      if (!hb && vF > 6) {
        // spin guard: resist yaw that keeps increasing an already large slide angle
        const betaR = Math.atan2(vL - yawRate * H.aR, vF);
        const ab = betaR < 0 ? -betaR : betaR;
        const over = (ab - A.guardAt) / 0.4;
        if (over > 0 && yawRate * betaR < 0) k += A.spinGuard * (over > 1 ? 1 : over);
      }
      let t = -I.y * yawRate * k;
      // handbrake turn: a little help to swing long, heavy vehicles round (steer + = right = negative yaw)
      if (hb && vF > 5 && (grounded[2] | grounded[3])) t -= I.y * this._steerIn * A.hbTurn * (vF < 12 ? (vF - 5) / 7 : 1);
      Tx += ux * t; Ty += uy * t; Tz += uz * t;
    } else if (onGround === 0) {
      // air: a little pitch / yaw authority, roll levelling and damping so landings stay sane
      const air = A.air;
      const pitchRate = wx * lx + wy * ly + wz * lz, rollRate = wx * fx + wy * fy + wz * fz;
      // the nose follows the flight path (so the car lands on its wheels); throttle / brake trim it a little
      const path = speed > 6 ? clamp(vy / speed, -0.3, 0.3) * 0.5 : 0;
      const tp = I.x * ((fy - path) * 7 + (brk - thr) * 1.2 * air - pitchRate * 2.2);
      const tyw = I.y * (-this._steerIn * 1.3 * air - yawRate * 0.7);
      const tr = I.z * (-ly * 3.0 * (uy > 0 ? 1 : 0.2) - rollRate * 1.2);
      Tx += lx * tp + ux * tyw + fx * tr; Ty += ly * tp + uy * tyw + fy * tr; Tz += lz * tp + uz * tyw + fz * tr;
    }

    // ---------------------------------------------------------------- upside down → gently self-right
    if (uy < 0.3 && speed < 2.5 && !this.righting) {
      this._upside += h;
      b.timeLastSleepy = b.world ? b.world.time : 0;          // a car on its roof must not doze off before it is righted
      if (this._upside > 2) { this.righting = true; this._rightT = 0; }
    } else if (!this.righting) this._upside = 0;
    if (this.righting) {
      this._rightT += h;
      const want = (ly >= 0 ? -1 : 1) * 2.4;                  // roll rate about the forward axis towards wheels-down
      const rollRate = wx * fx + wy * fy + wz * fz;
      const dw = clamp(want - rollRate, -9 * h, 9 * h);
      w.x = (w.x + fx * dw) * 0.985; w.y = (w.y + fy * dw) * 0.985; w.z = (w.z + fz * dw) * 0.985;
      Fy += mass * GRAVITY * (this._rightT < 0.35 ? 1.25 : 0.75);   // take the weight off the roof
      v.x *= 0.97; v.z *= 0.97;
      if (uy > 0.82 || this._rightT > 3.2) {
        this.righting = false; this._upside = 0;
        w.x *= 0.4; w.y *= 0.4; w.z *= 0.4;
      }
    }

    b.force.x += Fx; b.force.y += Fy; b.force.z += Fz;
    b.torque.x += Tx; b.torque.y += Ty; b.torque.z += Tz;

    // ---------------------------------------------------------------- outputs
    this.speed = vF;
    this.throttle = thr;
    this.braking = brk > 0.05 && (ctl.brake > 0.05 || (thrTarget < 0.01 && num(ctl.throttle) !== 0));
    this.wheelsOnGround = onGround;
    this.slip += (maxSlip - this.slip) * 0.35;
    this.lateralG = vF * yawRate / 9.81;
    for (let i = 0; i < 4; i++) {
      let a = this.spin[i] + this.omega[i] * h;
      if (a > TAU || a < -TAU) a %= TAU;
      this.spin[i] = a;
    }
    if (onGround >= 3 && uy > 0.85) {
      this._safeT += h;
      if (this._safeT > 0.5) {
        this._safeT = 0;
        const s = this._safe;
        const yaw = Math.atan2(fx, fz);
        s[0] = p.x - (lx * 0 + ux * H.comY + fx * H.comZ);
        s[1] = p.y - H.comY;
        s[2] = p.z - (lz * 0 + uz * H.comY + fz * H.comZ);
        s[3] = yaw;
        this._hasSafe = true;
      }
    }
  }

  dispose() {
    this.physics.removeBody(this.body);
    this._cands.length = 0;
  }
}
