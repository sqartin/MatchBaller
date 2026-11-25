// Characters system: every human in the world (player, story cast, police, gangs, pedestrians).
// Couples the procedural model (characterModel.js) and animator (characterAnim.js) with a floating-capsule
// controller, vehicle seating, damage, ragdoll-lite and animation LOD. See ARCHITECTURE.md ("characters").
//
// Controller: a dynamic fixed-rotation body made of two spheres whose lower sphere hovers 0.36 m above the ground,
// held there by a ray-cast spring. Kerbs up to ~0.33 m are walked over, walls are slid along (friction-free
// material), slopes steeper than ~40° are not walkable, moving vehicles under the feet carry the character.
//
// API beyond the contract
//   system     WALK / RUN / SPRINT, stats { updateMs, fixedMs, animated, visible }, get(id), dispose()
//   Animation LOD also skips characters (> 20 m) that game.culling hid as occluded on the previous frame.
//   Character  id, preset, look, model, anim (Animator), seat (index | -1), invulnerable (bool), punching (bool),
//              speed (horizontal m/s, relative to a moving platform), mass
//              kill(info?)                 immediate death (same events as lethal damage)
//              revive(health?)             dead / downed → gets up again with full (or the given) health
//              lookAt(target|null)         head look target (world Vector3-like, read every frame), null = off
//              setAim(on, pitch)           pitch in radians, + = up; the aim yaw is the face(yaw) lock
//              jump() → bool,  enterVehicle() → bool,  exitVehicle() → bool
//   Events     'character:hitByVehicle' { character, vehicle, speed }  (speed = closing speed in m/s)
//              'character:created' { character }, 'character:removed' { character }
//   Notes      body is null while seated in a vehicle, with setPhysics(false) and once a dead body has settled.
//              position is the feet point (the ground point under the body while ragdolled); group follows it.
//              A passenger reports state 'pose'; the driver 'drive'.
//              Bail-out (exit above 8 m/s) ragdolls every character; the damage for kind 'player' is left to the
//              player module, which applies its own bail-out penalty.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { GRAVITY } from '../core/config.js';
import { clamp, angleDelta, wrapAngle } from '../core/util.js';
import { resolveLook, buildCharacterModel, BONE as B } from './characterModel.js';
import { Animator, POSES } from './characterAnim.js';

export const WALK = 1.6, RUN = 5.2, SPRINT = 7.2;

const MASS = 75;
const H0 = 0.92;                 // body origin above the feet
const R_LOW = 0.35, Y_LOW = -0.21, R_UP = 0.32, Y_UP = 0.46;
const PROBE = 0.6;               // ray length below the feet
const SNAP = 0.42;               // stay grounded over drops up to this (kerbs, slopes)
const SLOPE_NY = 0.74;           // min ground normal.y (~42°)
const SPRING = 22, SPRING_VMAX = 4.5;
const ACCEL = 26, DECEL = 34, AIR_ACCEL = 5;
const JUMP_V = Math.sqrt(2 * GRAVITY * 1.05);
const TURN_LAMBDA = 16, TURN_MAX = 12;
const SEAT_DROP = 0.86;          // hips above the group origin when seated
const BAIL_SPEED = 8, VEHICLE_HIT_SPEED = 3, FALL_SAFE = 4;
const GETUP_TIME = 1.15;
const NORMAL = 0, RAG = 1, GETUP = 2, DEAD = 3;
const NAMES = { player: 'Deniz Karaca', riza: 'Rıza Usta', selin: 'Selin Aksoy', baron: 'Haldun "Baron" Vural', komiser: 'Aydan Tekin', cop: 'Polis', gang_a: 'Çete Üyesi', gang_b: 'Çete Üyesi', worker: 'İşçi', tourist: 'Turist', civilian: 'Yurttaş' };

const num = (v, d = 0) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d);
const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _s1 = new THREE.Vector3(), _s2 = new THREE.Vector3();
const _yAxis = new THREE.Vector3(0, 1, 0);
const _cv = new CANNON.Vec3(), _cp = new CANNON.Vec3();
const _frustum = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sphere = new THREE.Sphere();
let _cull = null;   // game.culling (core/culling.js): characters hidden behind buildings last frame skip their animation
const _fallInfo = { type: 'fall' }, _killInfo = { type: 'fall' };
const _au = { position: null, volume: 1, pitch: 1 };

class Character {
  constructor(sys, id, o) {
    this.sys = sys;
    this.id = id;
    this.kind = o.kind || 'ped';
    this.team = o.team || 'civilian';
    this.preset = o.preset || 'civilian';
    const seed = Number.isFinite(o.seed) ? o.seed | 0 : (id * 7919 + 13) | 0;
    this.look = resolveLook(this.preset, seed);
    this.name = o.name || NAMES[this.look.preset] || NAMES.civilian;
    this.model = buildCharacterModel(this.look);
    this.anim = new Animator(this.model, seed);
    this.group = new THREE.Group();
    this.group.name = 'character:' + this.preset;
    this.group.add(this.model.group);
    this.rightHand = this.model.rightHand;
    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.yaw = num(o.yaw);
    this.radius = 0.35;
    this.height = 1.78;
    this.mass = MASS;
    this.onGround = true;
    this.speed = 0;
    this.maxHealth = num(o.health, 100) > 0 ? num(o.health, 100) : 100;
    this.health = this.maxHealth;
    this.armor = 0;
    this.alive = true;
    this.invulnerable = false;
    this.vehicle = null;
    this.seat = -1;
    this.body = null;

    this._body = null; this._off = null;
    this._physics = o.physics !== false;
    this._phase = NORMAL;
    this._mx = 0; this._mz = 0; this._mspeed = 0;
    this._face = null;
    this._aim = false; this._aimPitch = 0;
    this._pose = null;
    this._look = null;
    this._jumpT = 0; this._peakY = 0;
    this._pvx = 0; this._pvy = 0; this._pvz = 0;          // velocity of the platform under the feet
    this._ragT = 0; this._ragDur = 0; this._getT = 0; this._deadT = 0; this._lie = 0; this._ragGy = NaN;
    this._q0 = new THREE.Quaternion(); this._p0 = new THREE.Vector3();
    this._settle = false;
    this._hitCd = 0; this._pend = 0; this._pendBody = null; this._pendEntity = null;
    this._visible = true; this._lodHidden = false; this._seatParented = false;
    this._px = 0; this._pz = 0; this._prevYaw = this.yaw; this._prevFwd = 0;
    this._adt = 0; this._adist = 0; this._stepCd = 0;

    const p = o.position;
    let x = 0, y = NaN, z = 0;
    if (Array.isArray(p)) { x = num(p[0]); y = num(p[1], NaN); z = num(p[2]); } else if (p) { x = num(p.x); y = num(p.y, NaN); z = num(p.z); }
    if (y !== y) y = sys.groundAt(x, z);
    this.position.set(x, y, z);
    this._px = x; this._pz = z; this._peakY = y + H0;
    sys.root.add(this.group);
    if (this._physics) this._addBody();
    this._syncGroup();
  }

  // --------------------------------------------------------------------------------------------- state
  get state() {
    if (this._phase === DEAD || !this.alive) return this._phase === RAG ? 'ragdoll' : 'dead';
    if (this._phase !== NORMAL) return 'ragdoll';
    if (this.vehicle) return this.seat === 0 ? 'drive' : 'pose';
    if (!this.onGround) return this.velocity.y > 0.4 ? 'jump' : 'fall';
    if (this._aim) return 'aim';
    if (this.speed > 3.2) return 'run';
    if (this.speed > 0.2) return 'walk';
    return this._pose ? 'pose' : 'idle';
  }

  get punching() { return this.anim.punching; }

  // --------------------------------------------------------------------------------------------- commands
  move(dirX, dirZ, speed) {
    dirX = num(dirX); dirZ = num(dirZ); speed = clamp(num(speed), 0, 14);
    const l = Math.hypot(dirX, dirZ);
    if (l < 1e-5 || speed <= 0) { this._mspeed = 0; return; }
    this._mx = dirX / l; this._mz = dirZ / l; this._mspeed = speed;
  }

  face(yaw) { this._face = typeof yaw === 'number' && yaw === yaw ? wrapAngle(yaw) : null; }

  jump() {
    if (!this.onGround || this._phase !== NORMAL || this.vehicle || this._jumpT > 0 || !this.alive) return false;
    if (this.body) this.body.velocity.y = JUMP_V + this._pvy; else this.velocity.y = JUMP_V;
    this._jumpT = 0.2;
    this.onGround = false;
    this._peakY = this.position.y + H0;
    this.sys.sound('jump', this, 0.7);
    return true;
  }

  setPose(name) { this._pose = name && POSES.indexOf(name) >= 0 ? name : null; }
  setAim(on, pitch = 0) { this._aim = !!on; this._aimPitch = clamp(num(pitch), -1.3, 1.3); }
  recoil() { this.anim.recoil(1); }
  punch() { if (this._phase === NORMAL && this.alive) { this.anim.punch(); return true; } return false; }
  lookAt(target) { this._look = target || null; }

  _bone(bone, out, up, fwd) {
    bone.updateWorldMatrix(true, false);
    const e = bone.matrixWorld.elements;
    return out.set(e[12] + e[4] * up + e[8] * fwd, e[13] + e[5] * up + e[9] * fwd, e[14] + e[6] * up + e[10] * fwd);
  }
  head(out = new THREE.Vector3()) { return this._bone(this.model.bones[B.HEAD], out, 0.1, 0); }
  chest(out = new THREE.Vector3()) { return this._bone(this.model.bones[B.CHEST], out, 0.08, 0); }
  muzzle(out = new THREE.Vector3()) { return this._bone(this.rightHand, out, 0.03, 0.24); }

  // --------------------------------------------------------------------------------------------- damage
  takeDamage(amount, info) {
    amount = num(amount);
    if (!this.alive || this.invulnerable || amount <= 0) return 0;
    let rest = amount, absorbed = 0;
    if (this.armor > 0 && info && info.type === 'bullet') {
      absorbed = Math.min(this.armor, rest);
      this.armor -= absorbed; rest -= absorbed;
    }
    const dealt = Math.min(this.health, rest);
    this.health -= dealt;
    const total = absorbed + dealt;
    const d = info && info.direction;
    const dir = d ? (num(d.x) * Math.sin(this.yaw) + num(d.z) * Math.cos(this.yaw) >= 0 ? 1 : -1) : -1;
    this.anim.flinch(clamp(total / 28, 0.3, 1.2), dir);
    this.sys.game.events.emit('character:damaged', { character: this, amount: total, info: info || null });
    if (this.health <= 0.0001) this._die(info);
    return total;
  }

  kill(info) {
    if (!this.alive) return;
    this.health = 0;
    this._die(info || _killInfo);
  }

  _die(info) {
    if (!this.alive) return;
    this.alive = false;
    this.health = 0;
    this._mspeed = 0; this._aim = false;
    this.sys.game.events.emit('character:died', { character: this, info: info || null });
    if (this.vehicle) this.exitVehicle('left');
    const d = info && info.direction, type = info && info.type;
    const k = type === 'explosion' ? 6.5 : type === 'melee' ? 2.6 : type === 'bullet' ? 1.8 : 0;
    _v4.set(d ? num(d.x) * k * MASS : 0, k > 0 ? (type === 'explosion' ? 4.5 : 1.2) * MASS : 0, d ? num(d.z) * k * MASS : 0);
    this.ragdoll(_v4, 3);
  }

  revive(health) {
    this.health = clamp(num(health, this.maxHealth), 1, this.maxHealth);
    if (this.alive && this._phase === NORMAL) return;
    this.alive = true;
    this._deadT = 0;
    this.anim.in.dead = false;
    if (this.vehicle) return;
    if (this._phase === DEAD) {
      if (this._physics && !this.body) this._addBody();
      this._startGetup();
    } else if (this._phase === RAG) this._ragDur = Math.min(this._ragDur, this._ragT + 0.3);
  }

  /** Knock down: the body tumbles freely, then the character gets up again if alive. impulse in N·s. */
  ragdoll(impulse, seconds = 2.5) {
    if (this._phase === DEAD) return;
    if (this.vehicle) this.exitVehicle('left');
    if (!this.body) this._addBody();
    const b = this.body;
    if (!b) { if (!this.alive) this._freezeDead(); return; }     // no physics available: collapse on the spot
    if (this._phase !== RAG) {
      if (this._phase === GETUP) this._syncGroup();
      b.fixedRotation = false;
      b.angularDamping = 0.3; b.linearDamping = 0.03;
      b.updateMassProperties();
      this._phase = RAG;
      this._lie = 0; this._ragGy = NaN;
    }
    this._ragT = 0;
    this._ragDur = clamp(num(seconds, 2.5), 0.4, 20);
    this._jumpT = 0;
    this.onGround = false;
    let ix = impulse ? num(impulse.x) / MASS : 0, iy = impulse ? num(impulse.y) / MASS : 0, iz = impulse ? num(impulse.z) / MASS : 0;
    const il = Math.hypot(ix, iy, iz);
    if (il > 26) { const s = 26 / il; ix *= s; iy *= s; iz *= s; }
    b.velocity.x += ix; b.velocity.y += iy; b.velocity.z += iz;
    let hx = ix, hz = iz, hl = Math.hypot(hx, hz);
    if (hl < 0.3) { const a = this.yaw + Math.PI + (this.sys.game.rng.next() - 0.5) * 2; hx = Math.sin(a); hz = Math.cos(a); hl = 1; }
    const spin = clamp(Math.hypot(ix, iz) * 0.9, 2.6, 9) / hl;   // up × dir: the head goes where the push goes
    b.angularVelocity.x += hz * spin; b.angularVelocity.z -= hx * spin;
    b.angularVelocity.y += (this.sys.game.rng.next() - 0.5) * 3;
    b.wakeUp();
  }

  // --------------------------------------------------------------------------------------------- vehicles
  enterVehicle(vehicle, seat = 0) {
    if (!vehicle || vehicle.isStub || !this.alive) return false;
    if (this.vehicle) this._leaveSeat();
    seat = Math.max(0, seat | 0);
    if (typeof vehicle.addOccupant === 'function') {
      if (seat === 0 && typeof vehicle.setDriver === 'function') {
        if (vehicle.driver && vehicle.driver !== this) return false;
        vehicle.setDriver(this);
      } else {
        const s = vehicle.addOccupant(this, seat);
        if (!(s >= 0)) return false;
        seat = s;
      }
    } else {
      if (seat === 0) vehicle.driver = this;
      if (Array.isArray(vehicle.occupants) && vehicle.occupants.indexOf(this) < 0) vehicle.occupants.push(this);
    }
    if (this._phase !== NORMAL) this._stand();
    this._removeBody();
    this.vehicle = vehicle; this.seat = seat;
    this._mspeed = 0; this.onGround = true; this.speed = 0;
    this.velocity.set(0, 0, 0);
    const vg = vehicle.group;
    this._seatParented = !!(vg && vg.isObject3D && typeof vehicle.seatPosition === 'function');
    if (this._seatParented) {
      vg.updateWorldMatrix(true, false);
      vehicle.seatPosition(seat, _v1);
      vg.worldToLocal(_v1);
      vg.add(this.group);
      this.group.position.set(_v1.x, _v1.y - SEAT_DROP * (this.look.scale || 1), _v1.z);
      this.group.quaternion.identity();
    }
    this.anim.in.seated = true;
    this._syncSeat();
    return true;
  }

  exitVehicle(side = 'left') {
    const v = this.vehicle;
    if (!v) return false;
    const sys = this.sys;
    const vy = num(v.yaw, this.yaw), vp = v.position || this.position;
    const fx = Math.sin(vy), fz = Math.cos(vy);
    // candidates: requested door, other door, behind, in front, roof
    let found = false;
    const seatW = _v2.copy(this.position); seatW.y = num(vp.y) + 1.0;
    const sides = side === 'right' ? ['right', 'left'] : ['left', 'right'];
    for (let i = 0; i < 4 && !found; i++) {
      if (i < 2) {
        if (typeof v.doorPosition === 'function') v.doorPosition(sides[i], _v1);
        else { const s = sides[i] === 'left' ? 1 : -1; _v1.set(vp.x + fz * 1.6 * s, vp.y, vp.z - fx * 1.6 * s); }
      } else {
        const half = (v.def && num(v.def.length, 4.5) || 4.5) * 0.5 + 0.9, s = i === 2 ? -1 : 1;
        _v1.set(vp.x + fx * half * s, vp.y, vp.z + fz * half * s);
      }
      found = sys.spotFree(seatW, _v1, v.body);
    }
    if (!found) _v1.set(vp.x, num(vp.y) + (v.def ? num(v.def.height, 1.5) : 1.5) + 0.1, vp.z);
    else _v1.y = sys.floorAt(_v1.x, num(vp.y) + 1.2, _v1.z, v.body);
    const vel = v.velocity, vx = vel ? num(vel.x) : 0, vyv = vel ? num(vel.y) : 0, vz = vel ? num(vel.z) : 0;
    const spd = Math.hypot(vx, vz);
    const leftSide = (_v1.x - vp.x) * fz - (_v1.z - vp.z) * fx >= 0 ? 1 : -1;
    this._leaveSeat();
    this.yaw = vy; this._prevYaw = vy;
    this.position.copy(_v1);
    this._px = _v1.x; this._pz = _v1.z; this._peakY = _v1.y + H0;
    this.velocity.set(vx, vyv, vz);
    if (this._physics) {
      this._addBody();
      if (this.body) this.body.velocity.set(vx, Math.max(vyv, 0), vz);
    }
    this._syncGroup();
    if (spd > BAIL_SPEED && this.alive) {
      _v4.set((vx * 0.1 + fz * 1.4 * leftSide) * MASS, 1.1 * MASS, (vz * 0.1 - fx * 1.4 * leftSide) * MASS);
      this.ragdoll(_v4, 2.4);
      if (this.kind !== 'player') this.takeDamage(clamp(5 + (spd - BAIL_SPEED) * 1.5, 5, 45), _fallInfo);
    }
    return true;
  }

  /** Detach from the seat (model back into the world), no placement. */
  _leaveSeat() {
    const v = this.vehicle;
    if (!v) return;
    this._syncSeat();
    if (typeof v.removeOccupant === 'function') v.removeOccupant(this);
    else {
      if (v.driver === this) v.driver = null;
      if (Array.isArray(v.occupants)) { const i = v.occupants.indexOf(this); if (i >= 0) v.occupants.splice(i, 1); }
    }
    this.vehicle = null; this.seat = -1;
    this._seatParented = false;
    this.sys.root.add(this.group);
    this.anim.in.seated = false;
    this.anim.in.steer = 0;
  }

  _syncSeat() {
    const v = this.vehicle;
    this.yaw = num(v.yaw, this.yaw);
    if (typeof v.seatPosition === 'function') {
      v.seatPosition(this.seat, _v3);
      if (_v3.x === _v3.x && _v3.y === _v3.y && _v3.z === _v3.z) { _v3.y -= SEAT_DROP * (this.look.scale || 1); this.position.copy(_v3); }
    } else if (v.position) this.position.copy(v.position);
    if (v.velocity) this.velocity.set(num(v.velocity.x), num(v.velocity.y), num(v.velocity.z));
    if (!this._seatParented) { this.group.position.copy(this.position); this.group.quaternion.setFromAxisAngle(_yAxis, this.yaw); }
  }

  // --------------------------------------------------------------------------------------------- placement
  teleport(x, y, z, yaw) {
    if (this.vehicle) this._leaveSeat();
    x = num(x, this.position.x); z = num(z, this.position.z);
    y = num(y, NaN); if (y !== y) y = this.sys.groundAt(x, z);
    if (typeof yaw === 'number' && yaw === yaw) this.yaw = wrapAngle(yaw);
    this._prevYaw = this.yaw;
    this.position.set(x, y, z);
    this.velocity.set(0, 0, 0);
    this._px = x; this._pz = z; this._peakY = y + H0; this._jumpT = 0;
    this._pvx = this._pvy = this._pvz = 0;
    if (this._phase === DEAD && !this.alive) { this.group.position.set(x, y, z); return; }
    if (this._phase !== NORMAL) this._stand();
    if (this.body) this.sys.physics.setPose(this.body, x, y + H0, z);
    this.onGround = true;
    this._syncGroup();
  }

  setPhysics(on) {
    on = !!on;
    if (this._physics === on) return;
    this._physics = on;
    if (this.vehicle || this._phase === DEAD) return;
    if (on) this._addBody();
    else {
      if (this._phase !== NORMAL) { if (this.alive) this._stand(); else { this._freezeDead(); return; } }
      this._removeBody();
      this.position.y = this.sys.groundAt(this.position.x, this.position.z);
      this.onGround = true;
    }
  }

  setVisible(v) { this._visible = !!v; this.group.visible = this._visible && !this._lodHidden; }

  // --------------------------------------------------------------------------------------------- body
  _addBody() {
    const sys = this.sys, phys = sys.physics;
    if (!phys || this.body) return;
    let b = this._body;
    if (!b) {
      b = new CANNON.Body({ mass: MASS, material: phys.materials.character, fixedRotation: true, allowSleep: false, linearDamping: 0, angularDamping: 0 });
      b.addShape(new CANNON.Sphere(R_LOW), new CANNON.Vec3(0, Y_LOW, 0));
      b.addShape(new CANNON.Sphere(R_UP), new CANNON.Vec3(0, Y_UP, 0));
      b.collisionFilterGroup = phys.groups.CHARACTER;
      b.collisionFilterMask = phys.masks.CHARACTER;
      this._body = b;
      this._off = phys.onCollide(b, (info) => this._onCollide(info));
    }
    b.fixedRotation = true; b.linearDamping = 0; b.angularDamping = 0;
    b.updateMassProperties();
    b.quaternion.set(0, 0, 0, 1);
    phys.addBody(b, { entity: this });
    phys.setPose(b, this.position.x, this.position.y + H0, this.position.z, b.quaternion);
    b.velocity.set(this.velocity.x, this.velocity.y, this.velocity.z);
    this.body = b;
  }

  _removeBody() {
    if (!this.body) return;
    this.sys.physics.removeBody(this.body);
    this.body = null;
  }

  _onCollide(info) {
    const o = info.other, b = this.body;
    if (!o || !b || this._hitCd > 0 || this._phase === DEAD) return;
    if (!(o.collisionFilterGroup & this.sys.physics.groups.VEHICLE)) return;
    const ov = o.velocity, bv = b.velocity;
    const vs = Math.hypot(ov.x, ov.y, ov.z);
    const rel = Math.hypot(ov.x - bv.x, ov.y - bv.y, ov.z - bv.z);
    if (vs < 2.5 || rel < VEHICLE_HIT_SPEED) return;
    // the vehicle must be moving towards the character (a car driving away under a jumper is not a hit)
    if (ov.x * (b.position.x - o.position.x) + ov.z * (b.position.z - o.position.z) < 0) return;
    this._pend = rel; this._pendBody = o; this._pendEntity = info.otherEntity || null;
  }

  /** Applied outside the physics step. */
  _vehicleHit() {
    const rel = this._pend, o = this._pendBody, ent = this._pendEntity;
    this._pend = 0; this._pendBody = null; this._pendEntity = null;
    if (!this.body || this._phase === DEAD) return;
    this._hitCd = 0.55;
    const ov = o.velocity, l = Math.hypot(ov.x, ov.z) || 1;
    const sys = this.sys, hit = sys.hitInfo;
    hit.source = ent && ent.driver ? ent.driver : ent;
    hit.direction.set(ov.x / l, 0, ov.z / l);
    hit.point.copy(this.position); hit.point.y += 0.8;
    sys.game.events.emit('character:hitByVehicle', { character: this, vehicle: ent, speed: rel });
    if (this.alive) this.takeDamage((rel - VEHICLE_HIT_SPEED) * 7 + 4, hit);
    const bv = this.body.velocity;
    _v4.set((ov.x * 0.9 - bv.x) * MASS, (1.6 + rel * 0.16) * MASS, (ov.z * 0.9 - bv.z) * MASS);
    this.ragdoll(_v4, 2.2 + Math.min(2, rel * 0.08));
    sys.sound('punch', this, clamp(rel / 12, 0.4, 1));
  }

  /** Back to the upright controller immediately (no blend). */
  _stand() {
    const b = this.body;
    this._phase = NORMAL;
    this._lie = 0;
    this.anim.in.ragdoll = false; this.anim.in.dead = false; this.anim.in.getup = -1; this.anim.in.crouch = 0; this.anim.in.tumble = 0;
    if (b) {
      b.fixedRotation = true; b.linearDamping = 0; b.angularDamping = 0;
      b.updateMassProperties();
      b.quaternion.set(0, 0, 0, 1);
      b.angularVelocity.set(0, 0, 0);
      const gy = this.sys.floorAt(b.position.x, b.position.y + 0.4, b.position.z, null);
      this.sys.physics.setPose(b, b.position.x, gy + H0, b.position.z, b.quaternion);
      this.position.set(b.position.x, gy, b.position.z);
    }
    this._peakY = this.position.y + H0;
    this.onGround = true;
  }

  _startGetup() {
    this._q0.copy(this.group.quaternion); this._p0.copy(this.group.position);
    // face where the body was heading: along the spine if lying, else keep the forward direction
    _v1.set(0, 0, 1).applyQuaternion(this._q0); _v2.set(0, 1, 0).applyQuaternion(this._q0);
    if (Math.hypot(_v1.x, _v1.z) > 0.55) this.yaw = Math.atan2(_v1.x, _v1.z);
    else if (Math.hypot(_v2.x, _v2.z) > 0.2) { const s = _v1.y < 0 ? 1 : -1; this.yaw = Math.atan2(_v2.x * s, _v2.z * s); }
    this._prevYaw = this.yaw;
    this._stand();
    this._phase = GETUP;
    this._getT = 0;
    this.anim.in.getup = 0;
    if (this.body) this.body.velocity.set(0, 0, 0);
    this.velocity.set(0, 0, 0);
  }

  _freezeDead() {
    this._phase = DEAD;
    this._deadT = 0;
    this._removeBody();
    this.velocity.set(0, 0, 0);
    this.speed = 0;
  }

  _syncGroup() {
    if (this._seatParented) return;
    this.group.position.copy(this.position);
    this.group.quaternion.setFromAxisAngle(_yAxis, this.yaw);
  }

  // --------------------------------------------------------------------------------------------- fixed step
  _fixed(h) {
    if (this._hitCd > 0) this._hitCd -= h;
    if (this._pend > 0) this._vehicleHit();
    if (this.vehicle || this._phase === DEAD) return;
    const b = this.body;
    if (!b) { this._fixedKinematic(h); return; }
    const p = b.position, v = b.velocity;
    if (!(p.x === p.x && p.y === p.y && p.z === p.z && v.x === v.x && v.y === v.y && v.z === v.z) || p.y < -60) {
      // solver blew up or fell out of the world: recover at the last good spot
      const gy = this.sys.groundAt(this._px, this._pz);
      b.quaternion.set(0, 0, 0, 1); b.angularVelocity.set(0, 0, 0);
      this.sys.physics.setPose(b, this._px, gy + H0, this._pz, b.quaternion);
      if (this._phase !== NORMAL && this.alive) this._stand();
      return;
    }
    const sys = this.sys;
    if (this._phase === RAG) { this._fixedRagdoll(h, b); return; }

    // ---- ground probe
    if (this._jumpT > 0) this._jumpT -= h;
    _v1.set(p.x, p.y, p.z); _v2.set(p.x, p.y - H0 - PROBE, p.z);
    const hit = sys.physics.raycast(_v1, _v2, sys.groundRay);
    let grounded = false, gy = 0, pvx = 0, pvy = 0, pvz = 0;
    if (hit && hit.normal.y > SLOPE_NY && this._jumpT <= 0) {
      const reach = this.onGround ? H0 + SNAP : H0 + 0.03 + Math.max(0, -v.y) * h;
      if (hit.distance <= reach) {
        grounded = true; gy = hit.point.y;
        const hb = hit.body;
        if (hb && hb.type !== CANNON.Body.STATIC) {
          _cp.set(hit.point.x, hit.point.y, hit.point.z);
          hb.getVelocityAtWorldPoint(_cp, _cv);
          pvx = num(_cv.x); pvy = num(_cv.y); pvz = num(_cv.z);
        }
      }
    }
    if (grounded && !this.onGround) {
      const impact = Math.max(0, pvy - v.y), drop = this._peakY - p.y;
      this.anim.land(impact);
      if (impact > 3) sys.sound('land', this, clamp(impact / 9, 0.3, 1));
      if (drop > FALL_SAFE) {
        this.takeDamage((drop - FALL_SAFE) * 13 + 10, _fallInfo);
        if (this.alive && drop > FALL_SAFE + 2.5) { _v4.set(v.x * MASS * 0.3, 0, v.z * MASS * 0.3); this.ragdoll(_v4, 1.6); }
        if (this._phase !== NORMAL) return;
      }
    }
    if (grounded) this._peakY = p.y; else if (p.y > this._peakY) this._peakY = p.y;
    this.onGround = grounded;
    this._pvx = pvx; this._pvy = pvy; this._pvz = pvz;

    // ---- horizontal: approach the desired velocity with limited acceleration
    const live = this._phase === NORMAL && this.alive;
    const want = live ? this._mspeed : 0;
    let dvx = this._mx * want + pvx - v.x, dvz = this._mz * want + pvz - v.z;
    const dl = Math.hypot(dvx, dvz), maxDv = (grounded ? (want > 0.01 ? ACCEL : DECEL) : AIR_ACCEL) * h;
    if (dl > maxDv) { const s = maxDv / dl; dvx *= s; dvz *= s; }
    v.x += dvx; v.z += dvz;
    // ---- vertical: hover spring (gravity is cancelled while supported)
    if (grounded) v.y = clamp((gy + H0 - p.y) * SPRING, -SPRING_VMAX, SPRING_VMAX) + pvy + GRAVITY * h;
    this._px = p.x; this._pz = p.z;
  }

  _fixedRagdoll(h, b) {
    const sys = this.sys, p = b.position, v = b.velocity, w = b.angularVelocity;
    this._ragT += h;
    _v1.set(p.x, p.y, p.z); _v2.set(p.x, p.y - 1.3, p.z);
    const hit = sys.physics.raycast(_v1, _v2, sys.groundRay);
    const near = hit && hit.distance < 0.62;
    this._ragGy = hit ? hit.point.y : NaN;
    if (near) {
      // the character material is friction-free: scrub the slide and the roll while lying on something
      const k = Math.exp(-3.2 * h), ka = Math.exp(-4.5 * h);
      v.x *= k; v.z *= k; w.x *= ka; w.y *= ka; w.z *= ka;
    }
    const sp = Math.hypot(v.x, v.y, v.z), ws = Math.hypot(w.x, w.y, w.z);
    const calm = near && sp < 0.7 && ws < 1.4;
    if (this.alive) {
      if ((this._ragT > this._ragDur && calm) || this._ragT > this._ragDur + 3.5) this._startGetup();
    } else if ((this._ragT > 1.0 && calm) || this._ragT > 7) this._settle = true;
    this._px = p.x; this._pz = p.z;
  }

  _fixedKinematic(h) {
    const pos = this.position, v = this.velocity;
    const live = this._phase === NORMAL && this.alive;
    const want = live ? this._mspeed : 0;
    let dvx = this._mx * want - v.x, dvz = this._mz * want - v.z;
    const dl = Math.hypot(dvx, dvz), maxDv = (this.onGround ? (want > 0.01 ? ACCEL : DECEL) : AIR_ACCEL) * h;
    if (dl > maxDv) { const s = maxDv / dl; dvx *= s; dvz *= s; }
    v.x += dvx; v.z += dvz;
    pos.x += v.x * h; pos.z += v.z * h;
    const gy = this.sys.groundAt(pos.x, pos.z);
    if (this._jumpT > 0) this._jumpT -= h;
    if (!this.onGround || v.y > 0) {
      v.y -= GRAVITY * h; pos.y += v.y * h;
      if (pos.y <= gy && v.y <= 0) { this.anim.land(-v.y); pos.y = gy; v.y = 0; this.onGround = true; } else this.onGround = false;
    } else { pos.y = gy; v.y = 0; }
    this._pvx = this._pvy = this._pvz = 0;
  }

  // --------------------------------------------------------------------------------------------- frame update
  _update(dt, frame, camPos, lodFar) {
    const I = this.anim.in, sys = this.sys;
    if (this._pend > 0) this._vehicleHit();
    if (this._settle) { this._settle = false; if (!this.alive && this._phase === RAG) this._freezeDead(); }
    const v = this.vehicle;
    if (v) {
      if (v.alive === false && this.alive && v.group && !v.group.parent) { this.exitVehicle('left'); return; }
      this._syncSeat();
    } else if (this._phase === DEAD) {
      this._deadT += dt;
    } else {
      const b = this.body;
      if (b) {
        const ip = b.interpolatedPosition, bv = b.velocity;
        if (ip.x === ip.x && ip.y === ip.y && ip.z === ip.z) {
          this.velocity.set(bv.x, bv.y, bv.z);
          if (this._phase === RAG) this._syncRagdoll(b, dt);
          else this.position.set(ip.x, ip.y - H0, ip.z);
        }
      }
      if (this._phase === GETUP) this._updateGetup(dt);
      else if (this._phase === NORMAL) {
        // ---- facing
        let target = this._face;
        if (target === null && this._mspeed > 0.05 && this.alive) target = Math.atan2(this._mx, this._mz);
        if (target !== null) {
          const d = angleDelta(this.yaw, target);
          this.yaw = wrapAngle(this.yaw + clamp(d * (1 - Math.exp(-TURN_LAMBDA * dt)), -TURN_MAX * dt, TURN_MAX * dt));
        }
        this._syncGroup();
      }
    }

    // ---- motion measurements for the animator
    const rvx = this.velocity.x - this._pvx, rvz = this.velocity.z - this._pvz;
    const seatedOrDown = !!v || this._phase !== NORMAL;
    this.speed = seatedOrDown ? 0 : Math.hypot(rvx, rvz);
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    const fwd = rvx * sy + rvz * cy;
    this._adt += dt;
    this._adist += this.speed * dt;

    // ---- visibility + animation LOD
    const dx = this.position.x - camPos.x, dy = this.position.y - camPos.y, dz = this.position.z - camPos.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    const hide = d2 > lodFar * lodFar;
    if (hide !== this._lodHidden) { this._lodHidden = hide; this.group.visible = this._visible && !hide; }
    if (!this.group.visible) { this._adt = 0; this._adist = 0; this._prevYaw = this.yaw; this._prevFwd = fwd; return false; }
    if (this._phase === DEAD && this._deadT > 1.6) return false;           // settled corpse: pose is final
    _sphere.center.set(this.position.x, this.position.y + 0.9, this.position.z); _sphere.radius = 1.5;
    if (!_frustum.intersectsSphere(_sphere) || (_cull && d2 > 400 && _cull.isOccluded(this.group))) { if (this._adt > 0.25) { this._adt = 0.25; this._adist = 0; } return false; }
    const every = d2 < 625 ? 1 : d2 < 3600 ? 2 : 4;
    if (every > 1 && (frame + this.id) % every !== 0) return false;

    const adt = Math.min(this._adt, 0.12);
    I.speed = this.speed;
    I.dist = seatedOrDown ? 0 : this._adist;
    I.moveRel = this.speed > 0.25 ? Math.atan2(rvx * cy - rvz * sy, fwd) : 0;
    I.turnRate = adt > 0 ? clamp(angleDelta(this._prevYaw, this.yaw) / adt, -12, 12) : 0;
    I.accel = adt > 0 ? clamp((fwd - this._prevFwd) / adt, -40, 40) : 0;
    I.onGround = this.onGround || !!v;
    I.vy = this.velocity.y - this._pvy;
    I.ragdoll = this._phase === RAG;
    I.dead = !this.alive;
    I.aim = this._aim && this._phase === NORMAL;
    I.aimPitch = this._aimPitch;
    I.aimYaw = this._face !== null ? angleDelta(this.yaw, this._face) : 0;
    I.oneHanded = !!v;
    if (v) {
      I.pose = this.seat === 0 ? 'drive' : 'passenger';
      I.steer = v.controls ? num(v.controls.steer) : 0;
    } else I.pose = this._pose;
    const lk = this._look;
    if (lk && this.alive) {
      const lx = num(lk.x) - this.position.x, lz = num(lk.z) - this.position.z;
      I.lookYaw = angleDelta(this.yaw, Math.atan2(lx, lz));
      I.lookPitch = Math.atan2(num(lk.y) - (this.position.y + 1.6), Math.hypot(lx, lz) + 0.001);
      if (Math.abs(I.lookYaw) > 1.9) I.lookYaw = null;
    } else I.lookYaw = null;
    this.anim.update(adt);
    this._adt = 0; this._adist = 0; this._prevYaw = this.yaw; this._prevFwd = fwd;

    if (this.anim.step && d2 < 900 && this._stepCd <= 0) { sys.sound('footstep', this, clamp(0.25 + this.speed * 0.09, 0.25, 0.9)); this._stepCd = 0.12; }
    if (this._stepCd > 0) this._stepCd -= adt;
    return true;
  }

  _syncRagdoll(b, dt) {
    const ip = b.interpolatedPosition, iq = b.interpolatedQuaternion, g = this.group;
    g.quaternion.set(iq.x, iq.y, iq.z, iq.w);
    _v1.set(0, 1, 0).applyQuaternion(g.quaternion);
    // The collision spheres hover / roll, the visible body must not: shift the model so its lowest end (feet or
    // head) rests on the ground and a lying torso touches it instead of floating on the sphere radius.
    const feetY = ip.y - _v1.y * H0, headY = ip.y + _v1.y * (this.height - H0), gy = this._ragGy;
    let shift = 0;
    if (gy === gy) shift = clamp(gy + 0.12 * (1 - Math.abs(_v1.y)) - Math.min(feetY, headY), ip.y - gy < 0.75 ? -0.26 : 0, 0.7);
    this._lie += (shift - this._lie) * (1 - Math.exp(-14 * dt));
    g.position.set(ip.x - _v1.x * H0, feetY + this._lie, ip.z - _v1.z * H0);
    this.position.set(ip.x, gy === gy && ip.y - gy < 1.3 ? gy : ip.y - H0, ip.z);
    const w = b.angularVelocity;
    this.anim.in.tumble = clamp(Math.hypot(w.x, w.y, w.z) / 6 + Math.abs(b.velocity.y) * 0.05, 0, 1);
  }

  _updateGetup(dt) {
    this._getT += dt;
    const u = clamp(this._getT / GETUP_TIME, 0, 1), I = this.anim.in;
    _q1.setFromAxisAngle(_yAxis, this.yaw);
    this.group.quaternion.slerpQuaternions(this._q0, _q1, sstep(0, 0.62, u));
    this.group.position.lerpVectors(this._p0, this.position, sstep(0, 0.5, u));
    I.getup = u;
    I.crouch = 0.52 * (1 - sstep(0.3, 1, u));
    if (u >= 1) { this._phase = NORMAL; I.getup = -1; I.crouch = 0; this._syncGroup(); }
  }

  _dispose() {
    if (this.vehicle) this._leaveSeat();
    this._removeBody();
    if (this._off) this._off();
    this._off = null; this._body = null;
    if (this.group.parent) this.group.parent.remove(this.group);
    this.model.dispose();
    this._look = null; this._pendBody = null; this._pendEntity = null;
  }
}

export function createCharacters(game) {
  let nextId = 1;
  const offs = [];
  const now = () => (typeof performance !== 'undefined' ? performance.now() : 0);

  const sys = {
    name: 'characters',
    game,
    list: [],
    WALK, RUN, SPRINT,
    root: game.scene,
    physics: null,
    groundRay: { mask: 0 },
    spotRay: { mask: 0, ignoreBody: null },
    hitInfo: { type: 'vehicle', source: null, direction: new THREE.Vector3(), point: new THREE.Vector3() },
    stats: { updateMs: 0, fixedMs: 0, animated: 0, visible: 0 },

    init() {
      bindPhysics();
      offs.push(game.events.on('vehicle:despawned', (e) => { if (e && e.vehicle) evict(e.vehicle); }));
    },

    create(o = {}) {
      bindPhysics();
      const c = new Character(sys, nextId++, o);
      sys.list.push(c);
      game.events.emit('character:created', { character: c });
      return c;
    },

    remove(c) {
      const i = sys.list.indexOf(c);
      if (i < 0) return;
      sys.list.splice(i, 1);
      c._dispose();
      game.events.emit('character:removed', { character: c });
    },

    get(id) { for (let i = 0; i < sys.list.length; i++) if (sys.list[i].id === id) return sys.list[i]; return null; },

    fixedUpdate(h) {
      const t0 = now(), list = sys.list;
      for (let i = 0; i < list.length; i++) list[i]._fixed(h);
      sys.stats.fixedMs += (now() - t0 - sys.stats.fixedMs) * 0.05;
    },

    update(dt) {
      if (!(dt > 0)) return;
      const t0 = now(), list = sys.list, cam = game.camera;
      _cull = game.culling && !game.culling.isStub && game.culling.isOccluded ? game.culling : null;
      cam.updateMatrixWorld();
      _pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_pm);
      const camPos = _v4.setFromMatrixPosition(cam.matrixWorld);
      _camPos.copy(camPos);
      const lodFar = num(game.quality && game.quality.drawDistance, 480) * 0.6;
      const frame = game.time.frame | 0;
      let animated = 0, visible = 0;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c._update(dt, frame, _camPos, lodFar)) animated++;
        if (c.group.visible) visible++;
      }
      sys.stats.animated = animated; sys.stats.visible = visible;
      sys.stats.updateMs += (now() - t0 - sys.stats.updateMs) * 0.05;
    },

    /** Ground height for kinematic characters / spawning. */
    groundAt(x, z) { const w = game.world; return num(w && w.surfaceY ? w.surfaceY(x, z) : (w && w.heightAt ? w.heightAt(x, z) : 0), 0); },

    /** Height of the walkable surface under (x, z), searched downwards from y. */
    floorAt(x, y, z, ignore) {
      if (!sys.physics) return sys.groundAt(x, z);
      _s1.set(x, y, z); _s2.set(x, y - 6, z);
      sys.spotRay.ignoreBody = ignore || null;
      const hit = sys.physics.raycast(_s1, _s2, sys.spotRay);
      sys.spotRay.ignoreBody = null;
      return hit ? hit.point.y : sys.groundAt(x, z);
    },

    /** True when a character can step from `from` (chest height) to the feet point `to` without crossing anything. */
    spotFree(from, to, ignore) {
      if (!sys.physics) return true;
      const r = sys.spotRay, phys = sys.physics;
      r.ignoreBody = ignore || null;
      let free = true;
      _s2.set(to.x, from.y, to.z);
      if (phys.raycast(from, _s2, r)) free = false;
      else {
        // widen the test around the spot (thin posts, walls parallel to the car)
        const dx = to.x - from.x, dz = to.z - from.z, l = Math.hypot(dx, dz) || 1, nx = -dz / l * 0.45, nz = dx / l * 0.45;
        _s1.set(to.x - nx, from.y, to.z - nz); _s2.set(to.x + nx, from.y, to.z + nz);
        if (phys.raycast(_s1, _s2, r) || phys.raycast(_s2, _s1, r)) free = false;
        else {
          _s1.set(to.x, from.y, to.z); _s2.set(to.x + dx / l * 0.4, from.y, to.z + dz / l * 0.4);
          if (phys.raycast(_s1, _s2, r)) free = false;
        }
      }
      r.ignoreBody = null;
      return free;
    },

    sound(name, c, volume) {
      const a = game.audio;
      if (!a || a.isStub || c._lodHidden) return;
      _au.position = c.position; _au.volume = volume; _au.pitch = 0.94 + (c.id % 7) * 0.02;
      a.play(name, _au);
    },

    dispose() {
      while (sys.list.length) sys.remove(sys.list[sys.list.length - 1]);
      for (const off of offs) if (typeof off === 'function') off();
      offs.length = 0;
      sys.physics = null;
    },
  };
  const _camPos = new THREE.Vector3();

  function bindPhysics() {
    if (sys.physics) return;
    const p = game.physics;
    if (!p || p.isStub || !p.world) return;
    sys.physics = p;
    const g = p.groups;
    sys.groundRay.mask = g.STATIC | g.VEHICLE | g.PROP;
    sys.spotRay.mask = g.STATIC | g.VEHICLE | g.PROP;
    // cannon-es computes a body's AABB in its constructor (at the origin) and only refreshes it for bodies that
    // move, so a static body positioned afterwards keeps a stale AABB and ray casts miss it (kerbs, walls, roofs).
    // The ground probe depends on those rays: flag static bodies once so the broadphase refreshes them.
    const STATIC = CANNON.Body.STATIC, bodies = p.world.bodies;
    for (let i = 0; i < bodies.length; i++) if (bodies[i].type === STATIC) bodies[i].aabbNeedsUpdate = true;
    const onAdd = (e) => { if (e.body && e.body.type === STATIC) e.body.aabbNeedsUpdate = true; };
    p.world.addEventListener('addBody', onAdd);
    offs.push(() => p.world.removeEventListener('addBody', onAdd));
  }

  /** A vehicle disappeared: nobody may stay parented to it. */
  function evict(vehicle) {
    for (let i = 0; i < sys.list.length; i++) {
      const c = sys.list[i];
      if (c.vehicle !== vehicle) continue;
      const p = _v2.copy(c.position);
      c._leaveSeat();
      c.position.set(p.x, sys.groundAt(p.x, p.z), p.z);
      if (c._physics) c._addBody();
      c._syncGroup();
    }
  }

  return sys;
}
