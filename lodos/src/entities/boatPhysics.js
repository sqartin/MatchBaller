// Boat dynamics (vehicleDefs kind 'boat': jet ski, speedboat, fishing skiff) with the same surface as VehicleSim, so
// vehicles.js drives boats through the very same Vehicle entity (damage, occupants, audio, police, HUD speedo).
//
// Model: one CANNON.Body (hull box) floating on the sea plane (layoutCoast SEA_LEVEL = −0.5, plus a gentle swell).
//   buoyancy   8 sample points on the hull bottom; each submerged point pushes up with a spring (sized so the boat
//              floats at def.draft) and damps the vertical speed at that point → heave, pitch and roll settle naturally.
//   planing    above ~35 % of top speed the hull rises (less wetted surface, bow up a touch, less drag).
//   thrust     at the stern, along the hull, only while the stern is in the water (jet / prop): no driving on land;
//              brake / reverse = reverse thrust. Top speed and launch come from def.topSpeed / def.accel.
//   water      strong lateral drag (keel), light longitudinal drag, yaw from the jet / rudder (stronger with speed and
//              with throttle — a jet ski needs thrust to turn), lean into turns, self-righting after a capsize.
//   aground    sea bed (world.groundAt) within reach of the keel, or no water at all: heavy friction, no thrust.
//
// API (as VehicleSim, see vehiclePhysics.js):  new BoatSim(game, def, handling, entity)
//   body, step(h, controls, env), place(x, y, z, yaw), stepKinematic(h), setDynamic(bool), dispose()
//   outputs speed, rpm, gear, throttle, braking, wheelsOnGround (4 afloat / 0), slip (spray 0..1), steerAngle, shifted,
//   lateralG, per-wheel arrays (all zero: comp, spin, omega, wslip, load, cpx/cpy/cpz, grounded, surface)
//   extra: afloat (bool), aground (bool), planing 0..1, submerged (sample count), waterY (surface under the hull)
import * as CANNON from 'cannon-es';
import { GRAVITY } from '../core/config.js';

const SEA = -0.5;
const DYNAMIC = CANNON.Body.DYNAMIC, KINEMATIC = CANNON.Body.KINEMATIC;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const num = (v, d = 0) => (typeof v === 'number' && v === v ? v : d);

const _p = new CANNON.Vec3(), _r = new CANNON.Vec3(), _f = new CANNON.Vec3(), _v = new CANNON.Vec3(), _l = new CANNON.Vec3();
const _fw = new CANNON.Vec3(), _up = new CANNON.Vec3(), _lt = new CANNON.Vec3(), _q = new CANNON.Quaternion();

export class BoatSim {
  constructor(game, def, H, entity) {
    this.game = game; this.def = def; this.H = H;
    const physics = game.physics;
    this.physics = physics;
    const L = def.length, W = def.width, Hh = def.height;
    const draft = num(def.draft, 0.25);
    this.draft = draft;
    this.vTop = def.topSpeed / 3.6;
    const m = def.mass;
    // hull box: keel → 60 % of the height, slightly inside the outline
    const hy = Math.max(0.2, Hh * 0.3), hx = W * 0.44, hz = L * 0.45;
    const body = new CANNON.Body({ mass: m, material: physics.materials.vehicle });
    body.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)), new CANNON.Vec3(0, hy - H.comY + 0.02, -H.comZ));
    body.collisionFilterGroup = physics.groups.VEHICLE;
    body.collisionFilterMask = physics.masks.VEHICLE;
    body.linearDamping = 0.02; body.angularDamping = 0.2;
    body.allowSleep = true; body.sleepSpeedLimit = 0.05; body.sleepTimeLimit = 3;
    this.body = body;
    this._mass();
    physics.addBody(body, { entity });
    // buoyancy samples (model space, keel level): 4 stations × 2 sides
    this.samples = [];
    for (const z of [-0.42, -0.14, 0.14, 0.38]) for (const s of [1, -1]) this.samples.push([s * W * 0.32 * (z > 0.3 ? 0.6 : 1), 0.02 + (z > 0.3 ? 0.08 : 0), z * L]);
    this.kSpring = m * GRAVITY / (this.samples.length * draft);
    this.kDamp = 2 * Math.sqrt(this.kSpring * m / this.samples.length) * 0.9;
    this.thrustMax = m * (2.2 + 4.2 * clamp(num(def.accel, 0.6), 0.2, 1.2));
    this.dragLin = m * 0.06;
    // quadratic drag so that thrust = drag at top speed (planing hull: 0.65 × the displacement drag)
    this.dragQ = Math.max(0.1, this.thrustMax - this.dragLin * this.vTop) / (this.vTop * this.vTop * 0.65);
    this.comp = new Float64Array(4); this.spin = new Float64Array(4); this.omega = new Float64Array(4); this.wslip = new Float64Array(4);
    this.load = new Float64Array(4); this.cpx = new Float64Array(4); this.cpy = new Float64Array(4); this.cpz = new Float64Array(4);
    this.grounded = new Uint8Array(4); this.surface = new Uint8Array(4);
    this._reset();
  }

  _mass() {
    const b = this.body, d = this.def, m = d.mass;
    b.mass = m; b.updateMassProperties();
    // a boat is long and low: generous roll / pitch inertia keeps it steady
    const Ix = m * (d.length * d.length + d.height * d.height) / 12 * 1.4;
    const Iy = m * (d.length * d.length + d.width * d.width) / 12;
    const Iz = m * (d.width * d.width + d.height * d.height) / 12 * 2.2;
    b.inertia.set(Ix, Iy, Iz); b.invInertia.set(1 / Ix, 1 / Iy, 1 / Iz); b.updateInertiaWorld(true);
  }

  _reset() {
    this.speed = 0; this.rpm = 0; this.gear = 1; this.throttle = 0; this.braking = false; this.wheelsOnGround = 0; this.slip = 0;
    this.steerAngle = 0; this.shifted = false; this.lateralG = 0; this.righting = false;
    this.afloat = false; this.aground = false; this.planing = 0; this.submerged = 0; this.waterY = SEA;
    this._steer = 0; this._thr = 0; this._upT = 0; this._t = 0;
  }

  /** Sea surface height at (x, z): sea level + a gentle swell (wind-dependent). */
  waterAt(x, z) {
    const sky = this.game.sky, wind = sky && sky.wind ? Math.hypot(num(sky.wind.x), num(sky.wind.z)) : 3;
    const a = 0.035 + clamp(wind, 0, 14) * 0.006, t = this._t;
    return SEA + a * (Math.sin(t * 1.1 + x * 0.21 + z * 0.07) + 0.6 * Math.sin(t * 1.7 - z * 0.27 + x * 0.05));
  }

  _ground(x, z) {
    const w = this.game.world;
    if (!w || w.isStub) return -10;
    if (typeof w.isSea === 'function' && !w.isSea(x, z)) return typeof w.heightAt === 'function' ? num(w.heightAt(x, z)) : 0;
    return typeof w.groundAt === 'function' ? num(w.groundAt(x, z), -10) : -10;
  }

  place(x, y, z, yaw) {
    const b = this.body, H = this.H;
    yaw = num(yaw);
    const ground = this._ground(x, z), wy = this.waterAt(x, z);
    // on water: float at the draft; on land: rest on the ground (the given y is the road level under the origin)
    const keel = ground < wy - this.draft ? wy - this.draft : Math.max(num(y), ground) + 0.05;
    const s = Math.sin(yaw), c = Math.cos(yaw);
    _q.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
    this.physics.setPose(b, x + s * H.comZ, keel + H.comY, z + c * H.comZ, _q, false);
    b.velocity.set(0, 0, 0); b.angularVelocity.set(0, 0, 0);
    this._reset();
  }

  setDynamic(on) {
    const b = this.body;
    if (on) { if (b.type !== DYNAMIC) { b.type = DYNAMIC; this._mass(); } b.allowSleep = true; }
    else { b.type = KINEMATIC; b.allowSleep = false; b.updateMassProperties(); }
  }

  stepKinematic() { /* boats never run on rails */ }

  step(h, c, env) {
    const b = this.body, def = this.def;
    this._t += h;
    const q = b.quaternion;
    q.vmult(_fw.set(0, 0, 1), _fw); q.vmult(_up.set(0, 1, 0), _up); q.vmult(_lt.set(1, 0, 0), _lt);
    const v = b.velocity;
    const vf = v.x * _fw.x + v.y * _fw.y + v.z * _fw.z, vl = v.x * _lt.x + v.y * _lt.y + v.z * _lt.z;
    this.speed = vf;
    const px = b.position.x, pz = b.position.z;
    const wyC = this.waterAt(px, pz);
    this.waterY = wyC;
    const ground = this._ground(px, pz);
    // --- buoyancy
    const plan = clamp((Math.abs(vf) / this.vTop - 0.3) / 0.35, 0, 1);
    this.planing += (plan - this.planing) * Math.min(1, h * 3);
    let sub = 0, sternWet = false;
    const H = this.H;
    for (let i = 0; i < this.samples.length; i++) {
      const s = this.samples[i];
      _l.set(s[0], s[1] - H.comY, s[2] - H.comZ);
      q.vmult(_l, _r);
      const wx = px + _r.x, wy = b.position.y + _r.y, wz = pz + _r.z;
      const depth = this.waterAt(wx, wz) - wy;
      if (depth <= 0) continue;
      sub++;
      if (s[2] < -0.3 * def.length) sternWet = true;
      // planing: the aft hull carries more, the bow lifts
      const lift = 1 + this.planing * (s[2] > 0 ? -0.35 : 0.25);
      b.getVelocityAtWorldPoint(_p.set(wx, wy, wz), _v);
      const fy = Math.min(depth, this.draft * 3) * this.kSpring * lift - _v.y * this.kDamp;
      _f.set(0, Math.max(0, fy), 0);
      b.applyForce(_f, _r);
    }
    this.submerged = sub;
    this.afloat = sub > 0;
    const keelY = b.position.y - H.comY;
    this.aground = ground > keelY - 0.1 && ground > wyC - this.draft - 0.15;
    const run = env.engineOn && !env.hold;
    // --- controls
    const thrIn = run ? clamp(num(c.throttle), -1, 1) : 0, brk = run ? clamp(num(c.brake), 0, 1) : 0;
    let thr = thrIn > 0 ? thrIn : 0;
    if (thrIn < 0) thr = thrIn * 0.45;
    // brake = reverse thrust while moving ahead (the pedal logic selects reverse at a standstill: throttle < 0)
    if (brk > 0.05 && thrIn >= 0) thr = vf > 0.3 ? -brk * 0.6 * clamp(vf / 3, 0.35, 1) : 0;
    this._thr += (thr - this._thr) * Math.min(1, h * 4);
    this.throttle = Math.abs(this._thr);
    this.braking = brk > 0.05 && vf > 1;
    this._steer += (clamp(num(c.steer), -1, 1) - this._steer) * Math.min(1, h * 5);
    this.steerAngle = -this._steer * 0.5;
    if (this.afloat) {
      // thrust at the stern along the hull (horizontal), only with the jet / prop in the water
      if (sternWet && !this.aground) {
        const T = this._thr * this.thrustMax;
        const fl = Math.hypot(_fw.x, _fw.z) || 1;
        _f.set(_fw.x / fl * T, 0, _fw.z / fl * T);
        q.vmult(_l.set(0, -H.comY * 0.5, -def.length * 0.4 - H.comZ), _r);
        b.applyForce(_f, _r);
      }
      // drag: quadratic along the hull (less when planing), keel against side slip, vertical slosh
      const wet = sub / this.samples.length;
      const dq = this.dragQ * (1 - 0.35 * this.planing) * (0.4 + 0.6 * wet);
      const lin = this.dragLin + (this.throttle < 0.05 ? def.mass * 0.3 : 0);   // off the throttle the hull settles and slows quickly
      const dl = -(dq * Math.abs(vf) * vf + lin * vf);
      const dlat = -vl * def.mass * 2.6 * wet;
      b.applyForce(_f.set(_fw.x * dl + _lt.x * dlat, 0, _fw.z * dl + _lt.z * dlat), _r.set(0, 0, 0));
      // yaw: jet / rudder authority grows with speed and (jet) throttle; reverse flips it
      const sp = Math.abs(vf), dir = vf < -0.5 ? -1 : 1;
      const auth = clamp(sp / 6, 0, 1) * 0.75 + this.throttle * 0.45;
      const wantYaw = -this._steer * dir * 1.25 * clamp(auth, 0, 1) * (1 - 0.35 * clamp(sp / this.vTop, 0, 1));
      const w = b.angularVelocity;
      const wy = w.x * _up.x + w.y * _up.y + w.z * _up.z;
      const Iy = b.inertia.y;
      const k = (wantYaw - wy) * Iy * 4 * wet;
      b.applyTorque(_f.set(_up.x * k, _up.y * k, _up.z * k));
      // lean into the turn (roll towards the inside), damp pitch / roll a bit more in the water
      const roll = Math.asin(clamp(_lt.y, -1, 1));            // + = left side up
      const wantRoll = clamp(-wy * sp * 0.035, -0.35, 0.35);
      const kr = ((wantRoll - roll) * 6 - (w.x * _fw.x + w.y * _fw.y + w.z * _fw.z) * 1.5) * b.inertia.z * wet;
      b.applyTorque(_f.set(_fw.x * kr, _fw.y * kr, _fw.z * kr));
      this.lateralG = vf * wy / GRAVITY;
      this.slip = clamp(this.planing * 0.6 + Math.abs(vl) * 0.08 + this.throttle * 0.2 * clamp(sp / 4, 0, 1), 0, 1);
    } else this.slip = 0;
    if (this.aground || !this.afloat) {
      // hull on the sea bed / on land: heavy friction, no propulsion
      const k = Math.exp(-(this.aground ? 2.8 : 1.2) * h);
      v.x *= k; v.z *= k;
      b.angularVelocity.y *= k;
    }
    // --- self-righting after a capsize (2 s upside down / on the side)
    if (_up.y < 0.35) {
      this._upT += h;
      if (this._upT > 2) {
        const yaw = Math.atan2(_fw.x, _fw.z);
        _q.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
        b.quaternion.copy(_q); b.angularVelocity.set(0, 0, 0);
        b.position.y = Math.max(b.position.y, wyC - this.draft + H.comY + 0.1);
        this._upT = 0; this.righting = true;
      }
    } else { this._upT = 0; this.righting = false; }
    // --- engine note
    const load = clamp(Math.abs(vf) / this.vTop, 0, 1);
    const want = run ? clamp(0.12 + this.throttle * 0.55 + load * 0.4 - (sternWet ? 0 : -0.25 * this.throttle), 0.08, 1) : 0;
    this.rpm += (want - this.rpm) * Math.min(1, h * (want > this.rpm ? 3.5 : 2));
    this.wheelsOnGround = this.afloat ? 4 : 0;
    // safety
    if (!(b.position.x === b.position.x && b.position.y === b.position.y)) this.place(0, 0, 0, 0);
    if (b.velocity.length() > 80) b.velocity.scale(80 / b.velocity.length(), b.velocity);
  }

  dispose() { this.physics.removeBody(this.body); }
}
