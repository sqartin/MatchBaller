// Vehicle system: spawns / owns every drivable vehicle. Each Vehicle couples the procedural model
// (vehicleModels.js) with the dynamics in vehiclePhysics.js (tuning: vehicleHandling.js) and adds the entity
// layer: modes, occupants, damage → smoke → fire → explosion, lights, fx and audio feedback.
// See ARCHITECTURE.md ("vehicles") for the contract.
// Model LOD by camera distance: 0 < detailDistance·0.35 < 1 < game.lod.vehLod2Dist() (core/lod.js) < 2 (box mesh).
//
// API beyond the contract
//   system   get(id) → Vehicle|null, dispose()
//   Vehicle  model (VehicleModel), sim (VehicleSim: per-wheel state, lateralG, steerAngle …), handling, color, plate
//            setKinematic(x, z, yaw, speed)   rail pose for "now" (model origin, road level from world.heightAt);
//                                             the body is driven by velocities, so it collides correctly
//            railKnockout = true              a hard hit from a dynamic body drops a kinematic vehicle into 'physics'
//                                             mode (momentum is exchanged for real); set false to stay on rails
//            setDriver(entity|null)           seat 0; starts / stops the engine, wakes a parked vehicle
//            addOccupant(entity, seat?) → seat index | -1,  removeOccupant(entity),  seatOf(entity) → index | -1
//            occupants                        everybody inside, the driver included
//            lights.indicators                null | 'left' | 'right' | 'hazard'
//            burnTime                         seconds a burning vehicle has left before it explodes
//            seatHeadroom(index) → m      free height above the seat cushion (seatPosition) to the roof lining
//            hideOccupants                true for the tank: seated characters are hidden
//            inWater, sinking             in deep water (> SINK_DEPTH) with the body under the surface: the vehicle is
//                                         slowed and sinks; after EJECT_AFTER s every occupant is put out (they swim;
//                                         the player module takes its own character out first), after WRECK_AFTER s
//                                         it is wrecked with 'water' damage (no blast) — deep water loses the vehicle.
//   Events   'vehicle:spawned' { vehicle }, 'vehicle:despawned' { vehicle }, 'vehicle:mode' { vehicle, mode, prev }
//            'vehicle:sinking' { vehicle }
//            isBike, isBoat               def.kind 'bike' / 'boat' (see below)
//            lean                         bikes: current visual lean (rad, + = towards the right side)
//   Two-wheelers (def.kind 'bike'): the raycast sim runs on a narrow virtual track and is held upright every step
//            (roll angle + roll rate driven to zero); the drawn model (and the seated rider, parented to the group) leans
//            into the turn from the lateral acceleration. A hard crash (> BIKE_THROW m/s × vehicle.throwMul, default 1; raised by the
//            motorcycle skill, gameplay/fitness.js) throws the rider off (ragdoll;
//            the player is put out by game.player.exitVehicle first). Traffic bikes show a stand-in helmeted rider
//            (model.setRider) while their driver is the traffic placeholder.
//   Boats (def.kind 'boat'): entities/boatPhysics.js BoatSim instead of VehicleSim (buoyancy on the sea, no driving on
//            land); never sink like cars; spray + wake (boat fx below, fx/boatWake.js); doorPosition prefers a dry spot
//            (pier / quay) next to the hull so the player steps ashore. Moored boats: entities/vehicleMarina.js.
//   Event payloads of 'vehicle:collision' / 'vehicle:damaged' are reused objects — copy what you keep.
//   Damage rules: collisions alone never destroy a vehicle outright — they leave it burning (explodes ~8 s later);
//   explosion damage detonates after a short fuse (chain reactions); 'water' wrecks without a blast.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
let _lod2Dist = Infinity;            // LOD2 (box mesh) distance from game.lod (core/lod.js), refreshed every update
import { VEHICLE_DEFS } from './vehicleDefs.js';
import { buildVehicleModel, PAINT_COLORS } from './vehicleModels.js';
import { getHandling, SURFACES } from './vehicleHandling.js';
import { VehicleSim } from './vehiclePhysics.js';
import { BoatSim } from './boatPhysics.js';
import { loadVehicleAssets } from './vehicleModelExtra.js';
import { resetVehicleType } from './vehicleModels.js';
import { setPaintShading, setPaintSheen } from './vehicleModelMaterials.js';
import { createMarina } from './vehicleMarina.js';
import { createBoatWake } from '../fx/boatWake.js';
import { createVehicleGlow } from '../fx/vehicleGlow.js';
import { GRAVITY } from '../core/config.js';
import { WheelRaycaster } from './vehicleSimRays.js';
import { clamp, wrapAngle } from '../core/util.js';

const SLEEPING = CANNON.Body.SLEEPING;
const GRAVITY_SINK = 9;           // buoyancy share of gravity while sinking (m/s²)
const DYNAMIC = CANNON.Body.DYNAMIC;
const STATIC = CANNON.Body.STATIC;

const MAX_HEALTH = 1000;
const SMOKE_BELOW = 0.4;        // health share
const FIRE_BELOW = 0.15;
const BURN_SECONDS = 8;
const CHAIN_FUSE = 0.35;        // delay before a vehicle caught in an explosion detonates
const HIT_MIN_SPEED = 3.5;      // impacts below this do no damage (m/s)
const HIT_DAMAGE = 7;           // health per m/s above HIT_MIN_SPEED
const HIT_WINDOW = 0.3;         // contacts within this time count as one impact (the hardest one)
const WRECK_COLOR = 0x17150f;
const LIVERY_COLOR = { taxi: 0xf2b705, police: 0xf4f5f7, ambulance: 0xf3f4f2, fire: 0xb3121a };   // ambulance / fire: gameplay/jobs.js
const PLATE_LETTERS = 'ABCDEFGHJKLMNPRSTUVYZ';
const RAIL_GAIN = 0.3;          // share of the rail error removed per physics step
const RAIL_SNAP = 3;            // rail error (m) beyond which the body is teleported instead
const CHARACTER_KINDS = { player: 1, ped: 1, npc: 1, cop: 1 };
const SINK_DEPTH = 1.2, EJECT_AFTER = 0.5, WRECK_AFTER = 2.5;
const WATER_INFO = { type: 'water', source: null };
const BIKE_THROW = 8.5;         // m/s impact that throws a rider off a two-wheeler
const BIKE_LEAN_MAX = 0.8;      // rad
const _qLean = new THREE.Quaternion(), _zAxis = new THREE.Vector3(0, 0, 1);
const _cv = new CANNON.Vec3(), _cw = new CANNON.Vec3();

const _v = new THREE.Vector3();
const _p = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _q = new CANNON.Quaternion();
const _imp = new CANNON.Vec3();
const _fxo = { position: _p, velocity: undefined, normal: undefined, count: 1, scale: 1 };
const _emo = { position: _p, rate: 0, scale: 1 };
const _auo = { position: _p, volume: 1, pitch: 1 };
const _lights = { head: 0, brake: 0, reverse: 0, indicatorL: 0, indicatorR: 0, siren: false, time: 0 };
const _engine = { rpm: 0, throttle: 0, speed: 0, gear: 1, slip: 0, onGround: true };
const _blast = [];
const num = (v, d = 0) => (typeof v === 'number' && v === v ? v : d);

class Vehicle {
  constructor(sys, id, def, opts) {
    const game = sys.game;
    this._sys = sys;
    this.kind = 'vehicle';
    this.id = id;
    this.type = def.id;
    this.def = def;
    this.team = def.livery === 'police' ? 'police' : 'civilian';
    this.handling = getHandling(def);
    this.isBike = def.kind === 'bike';
    this.isBoat = def.kind === 'boat';
    this.lean = 0;
    this.color = opts.color;
    this.plate = opts.plate;
    this.model = buildVehicleModel(def, { color: opts.color, plate: opts.plate });
    this.group = this.model.group;
    this.group.name = `vehicle:${def.id}:${id}`;
    this.sim = this.isBoat ? new BoatSim(game, def, this.handling, this) : new VehicleSim(game.physics, sys.rays, def, this.handling, this);
    this.body = this.sim.body;

    this.position = this.group.position;
    this.velocity = new THREE.Vector3();
    this.forward = new THREE.Vector3(0, 0, 1);
    this.yaw = 0;
    this.speed = 0;
    this.controls = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    this.driver = null;
    this.occupants = [];
    this.hideOccupants = def.body === 'tank';
    const A = this.model.anchors;
    this._seatPts = A && Array.isArray(A.seats) && A.seats.length ? A.seats : null;
    this._headroom = A && Array.isArray(A.headroom) ? A.headroom : null;
    this.seatCount = this._seatPts ? this._seatPts.length : this.handling.seats.length;
    this.inWater = false; this.sinking = false; this._waterT = 0; this._waterChk = (id % 8) * 0.03;
    this._wakeT = 0; this._sprayT = 0; this._riderShown = false; this._throwT = 0;
    this._lamp = { head: 0, brake: 0, indL: 0, indR: 0 };       // lamp state of the last visible frame (fx/vehicleGlow.js)
    this._seats = new Array(this.seatCount).fill(null);

    this.health = MAX_HEALTH;
    this.maxHealth = MAX_HEALTH;
    this.alive = true;
    this.onFire = false;
    this.burnTime = 0;
    this.wheelsOnGround = 4;
    this.slip = 0;
    this.rpm = 0;
    this.gear = 1;
    this.mode = 'physics';
    this.lights = { headlights: 'auto', brake: false, reverse: false, siren: false, indicators: null };
    this.locked = false;
    this.engineOn = true;
    this.isPlayerVehicle = false;
    this.railKnockout = true;

    this._rail = { x: 0, z: 0, yaw: 0, speed: 0, prevSpeed: 0, braking: false, fresh: true };
    this._skidKeys = [`veh${id}:0`, `veh${id}:1`, `veh${id}:2`, `veh${id}:3`];
    this._skidOn = [false, false, false, false];
    this._lod = -1;
    this._near = true;
    this._shiftFx = false;
    this._fxT = 0; this._exhT = 0; this._hitT = -1; this._wreckT = 0; this._dmgT = -1; this._dmgLast = 0;
    this._fuseInfo = null;
    this._engineSnd = null; this._engineTried = false;
    this._sirenSnd = null; this._hornSnd = null; this._skidSnd = null; this._fireSnd = null;
    this._horn = false;
    this._smokeEm = null; this._fireEm = null;
    this._collision = { vehicle: this, other: null, otherEntity: null, speed: 0, point: new THREE.Vector3(), normal: new THREE.Vector3() };
    this._damaged = { vehicle: this, amount: 0, info: null };
    this._hitInfo = { source: null, type: 'vehicle', point: this._collision.point, direction: this._collision.normal };

    this._offCollide = game.physics.onCollide(this.body, (info) => this._onCollide(info));
    game.scene.add(this.group);
    this.sim.place(opts.x, opts.y, opts.z, opts.yaw);
    this._syncPose();
    this.mode = '';
    this.setMode(opts.mode);
  }

  // ------------------------------------------------------------------------------------------- modes
  setMode(mode) {
    if (mode !== 'kinematic' && mode !== 'parked') mode = 'physics';
    const prev = this.mode;
    if (mode === prev) return;
    const sim = this.sim, b = this.body;
    this.mode = mode;
    if (mode === 'kinematic') {
      // level the body on its current heading and hand it to the rail
      const yaw = Math.atan2(this.forward.x, this.forward.z);
      const r = this._rail;
      r.x = this.position.x; r.z = this.position.z; r.yaw = yaw; r.speed = r.prevSpeed = this.speed; r.fresh = true; r.braking = false;
      sim.setDynamic(false);
      b.angularVelocity.set(0, 0, 0);
      this._railSnap();
      if (prev === 'parked' && this.alive) this.engineOn = true;
    } else {
      if (prev === 'kinematic') sim.setDynamic(true);
      if (mode === 'parked') {
        this.engineOn = false;
        this.controls.throttle = 0; this.controls.brake = 0; this.controls.steer = 0; this.controls.handbrake = false;
      } else if (prev === 'parked' && this.alive) this.engineOn = true;
      b.wakeUp();
    }
    if (prev) this._sys.game.events.emit('vehicle:mode', { vehicle: this, mode, prev });
  }

  /** Rail pose for "now" (kinematic mode only): model origin (x, z), heading and signed speed along it. */
  setKinematic(x, z, yaw, speed) {
    if (this.mode !== 'kinematic') return;
    if (!(x === x && z === z && yaw === yaw)) return;
    const r = this._rail;
    r.x = x; r.z = z; r.yaw = yaw; r.speed = num(speed);
    if (r.fresh) this._railSnap();
  }

  _railY(x, z) {
    const w = this._sys.game.world;
    return num(w && typeof w.heightAt === 'function' ? w.heightAt(x, z) : 0);
  }

  _railSnap() {
    const r = this._rail, H = this.handling, b = this.body;
    const s = Math.sin(r.yaw), c = Math.cos(r.yaw);
    _q.set(0, Math.sin(r.yaw * 0.5), 0, Math.cos(r.yaw * 0.5));
    this._sys.game.physics.setPose(b, r.x + s * H.comZ, this._railY(r.x, r.z) + H.comY, r.z + c * H.comZ, _q, true);
    b.velocity.set(s * r.speed, 0, c * r.speed);
    b.angularVelocity.set(0, 0, 0);
    r.fresh = false;
    this._syncPose();
  }

  _railStep(h) {
    const r = this._rail, H = this.handling, b = this.body;
    const s = Math.sin(r.yaw), c = Math.cos(r.yaw);
    r.x += s * r.speed * h; r.z += c * r.speed * h;      // the rail keeps moving between setKinematic calls
    const p = b.position;
    const ex = r.x + s * H.comZ - p.x, ez = r.z + c * H.comZ - p.z, ey = this._railY(r.x, r.z) + H.comY - p.y;
    if (ex * ex + ez * ez + ey * ey > RAIL_SNAP * RAIL_SNAP || !(p.x === p.x && p.y === p.y && p.z === p.z)) { this._railSnap(); return; }
    const k = RAIL_GAIN / h;
    b.velocity.set(s * r.speed + ex * k, ey * k, c * r.speed + ez * k);
    const q = b.quaternion;
    const cur = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
    const wy = clamp(wrapAngle(r.yaw - cur) * k, -4, 4);
    b.angularVelocity.set(0, wy, 0);
    const acc = (r.speed - r.prevSpeed) / h;
    r.braking = acc * (r.speed >= 0 ? 1 : -1) < -1.2 ? true : acc * (r.speed >= 0 ? 1 : -1) > -0.2 ? false : r.braking;
    r.prevSpeed = r.speed;
    this.sim.stepKinematic(h, r.speed, wy);
  }

  teleport(x, y, z, yaw) {
    yaw = num(yaw);
    if (this.mode === 'kinematic') {
      const r = this._rail;
      r.x = num(x); r.z = num(z); r.yaw = yaw; r.speed = r.prevSpeed = 0;
      this._railSnap();
      return;
    }
    this.sim.place(num(x), num(y), num(z), yaw);
    this._endSkids();
    this._syncPose();
  }

  // ------------------------------------------------------------------------------------------- simulation
  _fixed(h, env) {
    if (this.inWater && this.mode === 'kinematic') this.setMode('physics');
    if (this.mode === 'kinematic') { this._railStep(h); return; }
    if (this.inWater) {
      // water drag: the car slows down and sinks slowly instead of dropping like a stone
      const b = this.body, v = b.velocity, w = b.angularVelocity, k = Math.exp(-1.6 * h), kw = Math.exp(-1.2 * h);
      v.x *= k; v.z *= k; w.x *= kw; w.y *= kw; w.z *= kw;
      if (v.y < -1.4) v.y = -1.4;
      v.y += GRAVITY_SINK * h;
    }
    const b = this.body, c = this.controls;
    if (b.sleepState === SLEEPING) {
      if (this.mode === 'physics' && this.alive && this.engineOn && c.throttle !== 0) b.wakeUp();
      else return;
    }
    const share = this.health / this.maxHealth;
    env.engineOn = this.engineOn && this.alive;
    env.hold = this.mode === 'parked' || !this.alive;
    env.power = share >= SMOKE_BELOW ? 1 : 0.62 + 0.38 * share / SMOKE_BELOW;
    this.sim.step(h, c, env);
    if (this.sim.shifted) this._shiftFx = true;
    if (this.isBike) this._upright(h);
  }

  /** Two-wheelers: hold the chassis upright (roll angle and roll rate → 0); the lean is purely visual. */
  _upright(h) {
    const b = this.body, q = b.quaternion;
    if (this.sim.righting) return;
    q.vmult(_cv.set(1, 0, 0), _cv);          // local left axis in world
    q.vmult(_cw.set(0, 0, 1), _cw);          // forward
    const roll = Math.asin(clamp(_cv.y, -1, 1));
    const w = b.angularVelocity, wr = w.x * _cw.x + w.y * _cw.y + w.z * _cw.z;
    if (Math.abs(_cw.y) > 0.85) return;      // nose straight up / down (wall ride, fall): leave it to the sim
    if (this.sim.wheelsOnGround === 0) {
      // airborne: a light two-wheeler would cartwheel — level the pitch towards the flight path and damp it
      const v = b.velocity, sp = Math.hypot(v.x, v.z);
      const want = sp > 3 ? Math.atan2(v.y, sp) * 0.5 : 0, pitch = Math.asin(clamp(_cw.y, -1, 1));
      const lx = _cv.x, ly = _cv.y, lz = _cv.z;           // pitch axis = local left
      const wp = w.x * lx + w.y * ly + w.z * lz;
      const corr = (-(want - pitch) * 5 - wp) * Math.min(1, h * 12);
      w.x += lx * corr; w.y += ly * corr; w.z += lz * corr;
    }
    // remove the roll rate and steer the roll angle back (critically damped, ~0.15 s)
    const want = -roll * 12 - wr;
    const k = Math.min(1, h * 30);
    w.x += _cw.x * want * k; w.y += _cw.y * want * k; w.z += _cw.z * want * k;
  }

  _syncPose() {
    const b = this.body, H = this.handling, g = this.group;
    const ip = b.interpolatedPosition, iq = b.interpolatedQuaternion;
    if (!(ip.x === ip.x && ip.y === ip.y && ip.z === ip.z && iq.w === iq.w)) return;
    g.quaternion.set(iq.x, iq.y, iq.z, iq.w);
    _v.set(0, -H.comY, -H.comZ).applyQuaternion(g.quaternion);
    g.position.set(ip.x + _v.x, ip.y + _v.y, ip.z + _v.z);
    // bikes lean around the contact line (model origin is on the ground): rider + model, not the physics body
    if (this.isBike && this.lean !== 0) g.quaternion.multiply(_qLean.setFromAxisAngle(_zAxis, this.lean));
    this.forward.set(0, 0, 1).applyQuaternion(g.quaternion);
    this.yaw = Math.atan2(this.forward.x, this.forward.z);
    const v = b.velocity;
    if (v.x === v.x && v.y === v.y && v.z === v.z) this.velocity.set(v.x, v.y, v.z);
  }

  _update(dt, cam, quality, night, time) {
    const sim = this.sim, b = this.body, sys = this._sys, game = sys.game;
    const asleep = b.sleepState === SLEEPING;
    if (this.isBike) this._updateLean(dt, asleep);
    this._syncPose();
    if (!this.isBoat) this._water(dt, game);
    this.speed = asleep ? 0 : this.mode === 'kinematic' ? this._rail.speed : sim.speed;
    this.rpm = this.engineOn && this.alive ? sim.rpm : 0;
    this.gear = sim.gear;
    this.slip = asleep ? 0 : sim.slip;
    this.wheelsOnGround = sim.wheelsOnGround;

    // --- visibility + LOD
    const pos = this.position;
    const dx = pos.x - cam.x, dy = pos.y - cam.y, dz = pos.z - cam.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    const visible = d2 < quality.drawDistance * quality.drawDistance;
    if (this.group.visible !== visible) this.group.visible = visible;
    const lodDist = quality.detailDistance * 0.35, lod2 = _lod2Dist;
    const lod = d2 < lodDist * lodDist ? 0 : d2 < lod2 * lod2 ? 1 : 2;
    if (lod !== this._lod) { this._lod = lod; this.model.setLOD(lod); }
    this._near = d2 < quality.detailDistance * quality.detailDistance;

    const L = this.lights;
    const braking = this.mode === 'kinematic' ? this._rail.braking : (!asleep && sim.braking);
    L.brake = this.alive && braking;
    L.reverse = this.alive && this.engineOn && this.mode !== 'kinematic' && sim.gear < 0;

    if (visible) {
      const R = this.def.wheelRadius, wheels = this.model.wheels;
      for (let i = 0; i < 4; i++) {
        const w = wheels[i];
        w.pivot.position.y = R + sim.comp[i];
        if (i < 2) w.pivot.rotation.y = sim.steerAngle;
        w.spin.rotation.x = sim.spin[i];
      }
      const headOn = this.alive && (L.headlights === true || (L.headlights === 'auto' && this.engineOn && night > 0.4));
      const ind = this.alive ? L.indicators : null;
      const blink = (time * 1.6) % 1 < 0.5 ? 1 : 0;
      _lights.head = headOn ? 1 : 0;
      _lights.brake = L.brake ? 1 : 0;
      _lights.reverse = L.reverse ? 1 : 0;
      _lights.indicatorL = ind === 'left' || ind === 'hazard' ? blink : 0;
      _lights.indicatorR = ind === 'right' || ind === 'hazard' ? blink : 0;
      _lights.siren = this.alive && !!L.siren;
      _lights.time = time;
      this.model.setLights(_lights);
      const lp = this._lamp;
      lp.head = _lights.head; lp.brake = _lights.brake; lp.indL = _lights.indicatorL; lp.indR = _lights.indicatorR;
    }

    // stand-in rider for traffic two-wheelers (their placeholder driver has no body)
    const rider = !!(this.driver && this.driver.isTrafficDriver && this.alive);
    if (rider !== this._riderShown) { this._riderShown = rider; this.model.setRider?.(rider); }
    if (this.isBike && this._throwT > 0) this._throwT -= dt;

    this._updateAudio(asleep);
    if (this.isBoat) { if (this._near && !asleep) this._boatFx(dt, sys); }
    else if (this._near && !asleep && this.mode !== 'kinematic') this._updateWheelFx(dt);
    else this._endSkids();
    this._updateDamageFx(dt);
  }

  /** Visual lean of a two-wheeler from the lateral acceleration (v · yaw rate), smoothed; + = towards the right. */
  _updateLean(dt, asleep) {
    let want = 0;
    if (!asleep && this.alive) {
      const w = this.body.angularVelocity;
      const yawRate = w.y, v = this.mode === 'kinematic' ? this._rail.speed : this.sim.speed;
      want = clamp(-Math.atan2(v * yawRate, GRAVITY), -BIKE_LEAN_MAX, BIKE_LEAN_MAX) * clamp(Math.abs(v) / 4, 0, 1);
    }
    this.lean += (want - this.lean) * Math.min(1, dt * 7);
    if (Math.abs(this.lean) < 1e-4) this.lean = 0;
  }

  /** Boats: bow spray when planing / turning hard, stern wash, and the foam wake ribbon. */
  _boatFx(dt, sys) {
    const sim = this.sim, fx = sys.game.fx, spd = Math.abs(this.speed);
    if (!sim.afloat || !this.alive) return;
    this._sprayT -= dt;
    if (this._sprayT <= 0 && spd > 3) {
      this._sprayT = 0.07 - sim.slip * 0.04;
      const L = this.def.length, s = Math.sin(this.yaw), c = Math.cos(this.yaw);
      const side = this._spraySide = -(this._spraySide || 1);
      _p.set(this.position.x + s * L * 0.28 + c * side * this.def.width * 0.5, sim.waterY + 0.05, this.position.z + c * L * 0.28 - s * side * this.def.width * 0.5);
      _vel.set(c * side * 2.5, 1.2 + sim.planing * 2.5, -s * side * 2.5).addScaledVector(this.velocity, 0.6);
      this._emit('water_splash', 1, 0.35 + sim.slip * 0.6, _vel, _up);
      if (sim.throttle > 0.3) {
        _p.set(this.position.x - s * L * 0.5, sim.waterY + 0.1, this.position.z - c * L * 0.5);
        _vel.set(-s * 3, 1.5 + sim.throttle * 2, -c * 3).addScaledVector(this.velocity, 0.3);
        this._emit('water_splash', 1, 0.4 + sim.throttle * 0.5, _vel, _up);
      }
    }
    sys.wake?.track(this, sim.waterY, spd);
  }

  // ------------------------------------------------------------------------------------------- feedback
  _updateAudio(asleep) {
    const audio = this._sys.game.audio, sim = this.sim, pos = this.position;
    const running = this.engineOn && this.alive && !this.def.pedal;     // bicycles (def.pedal): silent
    if (running) {
      if (!this._engineSnd && !this._engineTried) {
        this._engineTried = true;
        this._engineSnd = audio.createEngine(this.def) || null;
      }
      const e = this._engineSnd;
      if (e && typeof e.update === 'function') {
        _engine.rpm = this.rpm; _engine.throttle = asleep ? 0 : sim.throttle; _engine.speed = Math.abs(this.speed);
        _engine.gear = this.gear; _engine.slip = this.slip; _engine.onGround = this.wheelsOnGround > 0;
        e.update(_engine, pos, this.isPlayerVehicle);
      }
    } else if (this._engineSnd || this._engineTried) {
      this._engineSnd?.dispose?.();
      this._engineSnd = null; this._engineTried = false;
    }
    // siren / horn loops follow the vehicle
    const wantSiren = this.alive && !!this.lights.siren;
    if (wantSiren && !this._sirenSnd) { _auo.volume = 1; _auo.pitch = 1; _p.copy(pos); this._sirenSnd = audio.loop('siren', _auo) || null; }
    else if (!wantSiren && this._sirenSnd) { this._sirenSnd.stop?.(0.15); this._sirenSnd = null; }
    this._sirenSnd?.setPosition?.(pos);
    const wantHorn = this.alive && this._horn;
    if (wantHorn && !this._hornSnd) { _auo.volume = 1; _auo.pitch = 1; _p.copy(pos); this._hornSnd = audio.loop('horn', _auo) || null; }
    else if (!wantHorn && this._hornSnd) { this._hornSnd.stop?.(0.08); this._hornSnd = null; }
    this._hornSnd?.setPosition?.(pos);
    // tyre squeal for the player's car
    const squeal = this.isPlayerVehicle && this.alive && !asleep && this.slip > 0.12 && this.wheelsOnGround > 0 && !SURFACES[sim.surface[2]].loose;
    if (squeal) {
      if (!this._skidSnd) { _auo.volume = 0; _auo.pitch = 1; _p.copy(pos); this._skidSnd = audio.loop('skid', _auo) || null; }
      if (this._skidSnd) {
        this._skidSnd.setVolume?.(clamp(this.slip * 1.3, 0, 1));
        this._skidSnd.setPitch?.(0.85 + 0.3 * clamp(Math.abs(this.speed) / 40, 0, 1));
        this._skidSnd.setPosition?.(pos);
      }
    } else if (this._skidSnd) { this._skidSnd.stop?.(0.15); this._skidSnd = null; }
  }

  _endSkids() {
    const on = this._skidOn;
    if (!(on[0] || on[1] || on[2] || on[3])) return;
    const fx = this._sys.game.fx;
    for (let i = 0; i < 4; i++) if (on[i]) { on[i] = false; fx.endSkid(this._skidKeys[i]); }
  }

  _emit(type, count, scale, velocity, normal) {
    _fxo.count = count; _fxo.scale = scale; _fxo.velocity = velocity; _fxo.normal = normal;
    this._sys.game.fx.emit(type, _fxo);
  }

  _updateWheelFx(dt) {
    const sim = this.sim, fx = this._sys.game.fx, on = this._skidOn;
    const speed = Math.abs(this.speed);
    this._fxT -= dt;
    const puff = this._fxT <= 0;
    if (puff) this._fxT = 0.055;
    for (let i = 0; i < 4; i++) {
      if (this.isBike && (i & 1)) continue;           // two-wheelers: one track per wheel (the virtual outriggers are skipped)
      const s = sim.wslip[i];
      const grounded = sim.grounded[i] === 1;
      const surf = SURFACES[sim.surface[i]];
      const marking = grounded && s > 0.16 && !surf.loose && surf.name !== 'water';
      if (grounded) _p.set(sim.cpx[i], sim.cpy[i] + 0.02, sim.cpz[i]);
      if (marking) { fx.skid(this._skidKeys[i], _p, this.def.wheelWidth, s); on[i] = true; }
      else if (on[i]) { on[i] = false; fx.endSkid(this._skidKeys[i]); }
      if (!puff || !grounded) continue;
      if (marking && s > 0.38) {
        _vel.copy(this.velocity).multiplyScalar(0.25); _vel.y += 0.6;
        this._emit('tire_smoke', 1, 0.7 + s * 0.8, _vel, _up);
      } else if (surf.loose && i >= 2 && (speed > 5 || s > 0.2)) {
        _vel.copy(this.velocity).multiplyScalar(0.3); _vel.y += 0.8;
        this._emit('dust', 1, 0.7 + clamp(speed / 25, 0, 1) + s, _vel, _up);
      }
    }
    // exhaust puffs on launch and on upshifts
    this._exhT -= dt;
    if (this._exhT <= 0 && this.engineOn && this.alive && !this.def.pedal && ((sim.throttle > 0.6 && speed < 9) || this._shiftFx)) {
      this._exhT = this._shiftFx ? 0.02 : 0.08;
      const ex = this.model.anchors.exhaust;
      if (ex && ex.length) {
        _vel.copy(this.forward).multiplyScalar(-1.6 - sim.throttle * 1.5).add(this.velocity);
        for (let i = 0; i < ex.length; i++) {
          _p.copy(ex[i]).applyQuaternion(this.group.quaternion).add(this.position);
          this._emit('exhaust', this._shiftFx ? 2 : 1, 0.6 + sim.throttle * 0.5, _vel, undefined);
        }
      }
    }
    this._shiftFx = false;
  }

  _engineAnchor(out) {
    const a = this.model.anchors.engine;
    if (a) out.copy(a); else out.set(0, this.def.height * 0.6, this.def.length * 0.3);
    return out.applyQuaternion(this.group.quaternion).add(this.position);
  }

  _updateDamageFx(dt) {
    const fx = this._sys.game.fx;
    const share = this.health / this.maxHealth;
    let smokeRate = 0;
    if (this.alive) {
      if (share < SMOKE_BELOW) smokeRate = 5 + 20 * (1 - share / SMOKE_BELOW);
    } else if (this._wreckT > 0) {
      this._wreckT -= dt;
      smokeRate = 16 * clamp(this._wreckT / 12, 0, 1);
    }
    if (smokeRate > 0 && this._near) {
      if (!this._smokeEm) { this._engineAnchor(_p); _emo.rate = smokeRate; _emo.scale = 1.1; this._smokeEm = fx.emitter('smoke', _emo) || null; }
      const e = this._smokeEm;
      if (e) { if (e.position) this._engineAnchor(e.position); e.rate = smokeRate; }
    } else if (this._smokeEm) { this._smokeEm.stop?.(); this._smokeEm = null; }

    if (this.onFire && this.alive) {
      if (this._near) {
        if (!this._fireEm) { this._engineAnchor(_p); _emo.rate = 26; _emo.scale = 1.2; this._fireEm = fx.emitter('fire', _emo) || null; }
        if (this._fireEm && this._fireEm.position) this._engineAnchor(this._fireEm.position);
      }
      if (!this._fireSnd) { _auo.volume = 0.9; _auo.pitch = 1; _p.copy(this.position); this._fireSnd = this._sys.game.audio.loop('fire', _auo) || null; }
      if (this._fireSnd) this._fireSnd.setPosition?.(this.position);
      this.burnTime -= dt;
      if (this.burnTime <= 0) this.explode(this._fuseInfo);
    } else this._stopFire();
  }

  _stopFire() {
    if (this._fireEm) { this._fireEm.stop?.(); this._fireEm = null; }
    if (this._fireSnd) this._fireSnd.stop?.(0.3);
    this._fireSnd = null;
  }

  _onCollide(info) {
    const speed = info.speed;
    if (!(speed > 0.8)) return;
    const game = this._sys.game, other = info.other, otherEntity = info.otherEntity;
    const ev = this._collision;
    ev.other = other; ev.otherEntity = otherEntity; ev.speed = speed;
    ev.point.copy(info.point); ev.normal.copy(info.normal);

    // a rail car that gets rammed becomes a real physics object for this very impact
    if (this.mode === 'kinematic' && this.railKnockout && speed > 3 && other && other.type === DYNAMIC && other.mass > 250) this.setMode('physics');
    game.events.emit('vehicle:collision', ev);

    const now = game.time.elapsed;
    const feedback = (this._near || this.isPlayerVehicle) && now - this._hitT > 0.12;
    if (feedback) {
      this._hitT = now;
      _p.copy(ev.point);
      _auo.volume = clamp(0.35 + speed / 18, 0, 1); _auo.pitch = 1;
      game.audio.play(speed < 6 ? 'crash_small' : speed < 14 ? 'crash_medium' : 'crash_big', _auo);
      const v = this.body.velocity;
      const vn = v.x * ev.normal.x + v.y * ev.normal.y + v.z * ev.normal.z;
      const scrape = Math.sqrt(Math.max(0, v.x * v.x + v.y * v.y + v.z * v.z - vn * vn));
      if (speed > 3 || scrape > 7) {
        _vel.set(v.x, v.y, v.z).multiplyScalar(0.4);
        this._emit('sparks', Math.min(14, 3 + Math.floor(speed * 0.6 + scrape * 0.3)), 1, _vel, ev.normal);
        if (scrape > 7 && speed < 6) game.audio.play('metal_scrape', _auo);
      }
      if (speed > 9) {
        this._emit('debris', Math.min(10, 2 + Math.floor(speed * 0.4)), 1, _vel, ev.normal);
        if (speed > 12) { this._emit('glass', 8, 1, _vel, ev.normal); game.audio.play('glass', _auo); }
      }
      if (this.isPlayerVehicle && speed > 4) {
        game.cameraRig.shake(clamp(speed / 26, 0.12, 1), 0.2 + clamp(speed / 40, 0, 0.45));
        if (speed > 7) game.input.vibrate(Math.min(180, Math.round(speed * 7)));
      }
    }

    if (this.isBike && speed > (this.def.throwSpeed || BIKE_THROW) * (this.throwMul > 0 ? this.throwMul : 1) && this._throwT <= 0 && this.driver && !(otherEntity && CHARACTER_KINDS[otherEntity.kind])) this._throwRider(speed, ev.normal);

    if (speed > HIT_MIN_SPEED && this.alive) {
      let k = 1;
      if (otherEntity && CHARACTER_KINDS[otherEntity.kind]) k = 0.04;
      else if (other && other.type === DYNAMIC) k = clamp(2 * other.mass / (other.mass + this.body.mass), 0.03, 1.25);
      else if (other && other.type === STATIC && ev.normal.y < -0.7) k = 0.45;      // belly / wheel-well landing
      const hit = this._hitInfo;
      hit.source = otherEntity && otherEntity.kind === 'vehicle' ? (otherEntity.driver || otherEntity) : (otherEntity || null);
      // a crash produces a burst of contacts: only the excess over the hardest one so far counts
      let dmg = (speed - HIT_MIN_SPEED) * HIT_DAMAGE * k;
      if (now - this._dmgT < HIT_WINDOW) { const more = dmg - this._dmgLast; if (more > 0) this._dmgLast = dmg; dmg = more; }
      else { this._dmgT = now; this._dmgLast = dmg; }
      if (dmg > 0) this.takeDamage(dmg, hit);
    }
  }

  /** Hard crash on a two-wheeler: every occupant comes off and tumbles (the player through the player module). */
  _throwRider(speed, normal) {
    const game = this._sys.game;
    this._throwT = 1.5;
    const v = this.body.velocity, f = this.forward;
    const player = game.player && !game.player.isStub ? game.player : null;
    for (let i = this._seats.length - 1; i >= 0; i--) {
      const c = this._seats[i];
      if (!c) continue;
      const vx = num(v.x) * 0.6 + f.x * speed * 0.5 - normal.x * 2, vz = num(v.z) * 0.6 + f.z * speed * 0.5 - normal.z * 2;
      if (player && player.character === c) {
        if (typeof player.exitVehicle === 'function') player.exitVehicle({ instant: true, silent: true });
        if (player.character && typeof player.character.ragdoll === 'function') {
          _vel.set(vx * 70, (3 + speed * 0.25) * 70, vz * 70);
          player.character.ragdoll(_vel, 2.6);
        }
        if (typeof player.takeDamage === 'function') player.takeDamage(clamp(4 + (speed - BIKE_THROW) * 2.2, 4, 60), { type: 'fall' });
      } else {
        if (typeof c.exitVehicle === 'function') c.exitVehicle('left');
        if (this._seats[i] === c) this.removeOccupant(c);
        if (typeof c.ragdoll === 'function') { _vel.set(vx * 70, (3 + speed * 0.25) * 70, vz * 70); c.ragdoll(_vel, 2.8); }
        if (typeof c.takeDamage === 'function') c.takeDamage(clamp(5 + (speed - BIKE_THROW) * 2.5, 5, 80), { type: 'fall', source: null });
      }
    }
  }

  // ------------------------------------------------------------------------------------------- damage
  takeDamage(amount, info) {
    amount = num(amount);
    if (!this.alive || !(amount > 0)) return 0;
    const type = info && info.type;
    let dealt = Math.min(amount, this.health);
    // a crash alone never detonates the car: it is left burning so the occupants can bail out
    if (type === 'vehicle' && dealt >= this.health) dealt = Math.max(0, this.health - 1);
    this.health -= dealt;
    this.model.setDamage(1 - this.health / this.maxHealth);
    const ev = this._damaged;
    ev.amount = dealt; ev.info = info || null;
    this._sys.game.events.emit('vehicle:damaged', ev);
    if (this.health <= 0) {
      if (type === 'water') this._destroy(info, false);
      else if (type === 'explosion') { this._ignite(info); this.burnTime = Math.min(this.burnTime, CHAIN_FUSE); }
      else this.explode(info);
    } else if (this.health < this.maxHealth * FIRE_BELOW && !this.onFire) this._ignite(info);
    return dealt;
  }

  _ignite(info) {
    if (this.onFire) return;
    this.onFire = true;
    this.burnTime = BURN_SECONDS;
    this._fuseInfo = info ? { source: info.source || null, type: info.type || 'fire' } : null;
  }

  explode(info) {
    if (!this.alive) return;
    this._destroy(info || this._fuseInfo || null, true);
  }

  _destroy(info, blast) {
    const sys = this._sys, game = sys.game, b = this.body;
    this.alive = false;
    this.health = 0;
    this.onFire = false;
    this.burnTime = 0;
    this.engineOn = false;
    this._horn = false;
    this.lights.siren = false;
    const c = this.controls;
    c.throttle = 0; c.brake = 0; c.steer = 0; c.handbrake = false;
    this._stopFire();
    this.model.setDamage(1);
    if (blast) {
      this.model.setColor(WRECK_COLOR);
      this._wreckT = 26;
      if (this.mode === 'kinematic') this.setMode('physics');
      const pos = _v.copy(this.position); pos.y += this.def.height * 0.4;
      const source = (info && info.source) || this;
      if (game.combat && !game.combat.isStub && typeof game.combat.explode === 'function') {
        game.combat.explode(pos, { radius: 7, damage: 250, source });
      } else sys.blast(pos, 7, 250, source, this);
      // toss the wreck
      const rng = game.rng;
      b.wakeUp();
      b.velocity.y += 4.5;
      b.angularVelocity.x += rng.range(-2.5, 2.5); b.angularVelocity.z += rng.range(-2.5, 2.5); b.angularVelocity.y += rng.range(-1, 1);
    } else if (this.mode === 'kinematic') this.setMode('physics');
    game.events.emit('vehicle:destroyed', { vehicle: this, info: info || null });
  }

  repair() {
    this.health = this.maxHealth;
    this.alive = true;
    this.onFire = false;
    this.burnTime = 0;
    this._wreckT = 0;
    this._fuseInfo = null;
    this._stopFire();
    if (this._smokeEm) { this._smokeEm.stop?.(); this._smokeEm = null; }
    this.model.setDamage(0);
    if (this.color !== undefined) this.model.setColor(this.color);
    if (this.mode !== 'parked') this.engineOn = true;
    this.body.wakeUp();
  }

  // ------------------------------------------------------------------------------------------- occupants
  seatOf(entity) { return entity ? this._seats.indexOf(entity) : -1; }

  _syncOccupants() {
    const o = this.occupants;
    o.length = 0;
    for (let i = 0; i < this._seats.length; i++) if (this._seats[i]) o.push(this._seats[i]);
    this.driver = this._seats[0];
  }

  setDriver(entity) {
    const prev = this._seats[0];
    if (entity === prev) return;
    if (entity) {
      const old = this._seats.indexOf(entity);
      if (old > 0) this._seats[old] = null;
      this._seats[0] = entity;
      this._syncOccupants();
      if (this.alive) {
        if (!this.engineOn) {
          this.engineOn = true;
          _p.copy(this.position); _auo.volume = 1; _auo.pitch = 1;
          if (!this.def.pedal) this._sys.game.audio.play('engine_start', _auo);
        }
        if (this.mode === 'parked') this.setMode('physics');
        this.body.wakeUp();
      }
    } else {
      this._seats[0] = null;
      this._syncOccupants();
      const c = this.controls;
      c.throttle = 0; c.brake = 0; c.steer = 0; c.handbrake = false;
      this.engineOn = false;
      this._horn = false;
    }
  }

  addOccupant(entity, seat) {
    if (!entity) return -1;
    const cur = this._seats.indexOf(entity);
    if (cur >= 0 && (seat === undefined || seat === cur)) return cur;
    let s = -1;
    if (Number.isInteger(seat) && seat >= 0 && seat < this.seatCount && !this._seats[seat]) s = seat;
    else for (let i = 1; i < this.seatCount; i++) if (!this._seats[i]) { s = i; break; }
    if (s < 0) return cur;
    if (s === 0) { this.setDriver(entity); return 0; }
    if (cur === 0) this.setDriver(null); else if (cur > 0) this._seats[cur] = null;
    this._seats[s] = entity;
    this._syncOccupants();
    return s;
  }

  removeOccupant(entity) {
    const s = this._seats.indexOf(entity);
    if (s < 0) return;
    if (s === 0) this.setDriver(null);
    else { this._seats[s] = null; this._syncOccupants(); }
  }

  doorPosition(side, out) {
    const H = this.handling;
    out = out || new THREE.Vector3();
    if (this.isBoat) return this._boatDoor(side, out);
    // next to the front seat row of the model (the handling layout is only a fallback)
    const z = this._seatPts ? this._seatPts[0].z - 0.05 : H.doorZ;
    return out.set(side === 'right' ? -H.doorX : H.doorX, 0, z).applyQuaternion(this.group.quaternion).add(this.position);
  }

  /** Boats: a dry spot (pier / quay / beach) beside the hull if there is one, else the water next to the side. */
  _boatDoor(side, out) {
    const w = this._sys.game.world, p = this.position, yaw = this.yaw;
    const s = Math.sin(yaw), c = Math.cos(yaw), sd = side === 'right' ? -1 : 1;
    const hw = this.def.width / 2, hl = this.def.length / 2;
    if (w && !w.isStub && typeof w.isSea === 'function') {
      // ring search around the hull (requested side first), from the hull edge out to 3.5 m: piers, quays, beaches
      for (let gap = 0.6; gap <= 3.6; gap += 0.6) {
        for (let k = 0; k < 12; k++) {
          const a = (k % 2 ? -1 : 1) * Math.ceil(k / 2) * (Math.PI / 6);       // 0, ±30°, ±60° … from the side normal
          const lx = Math.cos(a) * sd, lz = Math.sin(a);                         // local: x across (+ = left), z along
          const t = Math.min(Math.abs(lx) > 1e-3 ? hw / Math.abs(lx) : 1e9, Math.abs(lz) > 1e-3 ? hl / Math.abs(lz) : 1e9) + gap;
          const ox = lx * t, oz = lz * t;
          const x = p.x + c * ox + s * oz, z = p.z - s * ox + c * oz;
          let dry = !w.isSea(x, z);
          if (!dry && typeof w.heightAt === 'function') dry = num(w.heightAt(x, z), -9) > -0.2;    // decks (piers) sit at y = 0
          // (y one metre above the deck: the exit check ray from the seat must clear the quay edge; the character
          // drops onto the floor below the point)
          if (dry) return out.set(x, num(w.heightAt ? w.heightAt(x, z) : 0) + 1, z);
        }
      }
    }
    return out.set(p.x + c * (hw + 0.7) * sd, num(this.sim.waterY, -0.5), p.z - s * (hw + 0.7) * sd);
  }

  seatPosition(index, out) {
    out = out || new THREE.Vector3();
    if (this._seatPts) return out.copy(this._seatPts[clamp(index | 0, 0, this._seatPts.length - 1)]).applyQuaternion(this.group.quaternion).add(this.position);
    const seats = this.handling.seats;
    const s = seats[clamp(index | 0, 0, seats.length - 1)];
    return out.set(s[0], s[1], s[2]).applyQuaternion(this.group.quaternion).add(this.position);
  }

  seatHeadroom(index) {
    const h = this._headroom;
    if (this.hideOccupants) return 0;
    return h && h.length ? h[clamp(index | 0, 0, h.length - 1)] : 1.0;
  }

  /** Deep-water check (4×/s): drag + sinking, occupants out, then the wreck. */
  _water(dt, game) {
    this._waterChk -= dt;
    if (this._waterChk > 0 && !this.inWater) return;
    if (this._waterChk <= 0) {
      this._waterChk = 0.25;
      const w = game.world, p = this.position;
      let wet = false;
      if (w && !w.isStub && typeof w.isSea === 'function' && typeof w.groundAt === 'function' && w.isSea(p.x, p.z)) {
        const sea = w.layout && w.layout.coast ? num(w.layout.coast.seaLevel, -0.5) : -0.5;
        wet = sea - num(w.groundAt(p.x, p.z)) > SINK_DEPTH && p.y + this.def.height * 0.45 < sea;
      }
      if (wet && !this.inWater) {
        this.inWater = true; this._waterT = 0;
        if (this.mode !== 'physics') this.setMode('physics');
        game.events.emit('vehicle:sinking', { vehicle: this });
        _p.copy(p); _p.y = -0.45;
        _fxo.count = 18; _fxo.scale = 1.6; _fxo.velocity = undefined; _fxo.normal = undefined;
        game.fx.emit('water_splash', _fxo);
        _auo.volume = 1; _auo.pitch = 0.8; game.audio.play('splash', _auo);
      } else if (!wet && this.inWater && this.alive) { this.inWater = false; this.sinking = false; }
    }
    if (!this.inWater) return;
    this._waterT += dt;
    this.sinking = this.alive;
    if (this._waterT > EJECT_AFTER) {
      for (let i = this._seats.length - 1; i >= 0; i--) {
        const c = this._seats[i];
        if (!c || c.kind === 'player') continue;                  // the player module takes its own character out
        if (typeof c.exitVehicle === 'function') c.exitVehicle(i % 2 === 0 ? 'left' : 'right');
        if (this._seats[i] === c) this.removeOccupant(c);
      }
    }
    if (this._waterT > WRECK_AFTER && this.alive) this.takeDamage(this.maxHealth * 2, WATER_INFO);
  }

  // ------------------------------------------------------------------------------------------- misc
  horn(on) { this._horn = !!on && this.alive; }

  setColor(hex) {
    this.color = hex;
    if (this.alive || this._wreckT <= 0) this.model.setColor(hex);
  }

  _dispose() {
    const game = this._sys.game;
    this._endSkids();
    this._stopFire();
    if (this._smokeEm) { this._smokeEm.stop?.(); this._smokeEm = null; }
    this._engineSnd?.dispose?.(); this._engineSnd = null;
    this._sirenSnd?.stop?.(0.1); this._sirenSnd = null;
    this._hornSnd?.stop?.(0.05); this._hornSnd = null;
    if (this._skidSnd) this._skidSnd.stop?.(0.05);
    this._skidSnd = null;
    if (this._offCollide) { this._offCollide(); this._offCollide = null; }
    this.sim.dispose();
    game.scene.remove(this.group);
    this.model.dispose();
    this._seats.fill(null);
    this.occupants.length = 0;
    this.driver = null;
  }
}

export function createVehicles(game) {
  const list = [];
  const env = { engineOn: true, hold: false, power: 1, wet: 0, surfaceAt: null };
  const surfaceAt = (x, z) => game.world.surfaceAt(x, z);
  let nextId = 1;
  let offQuality = null;

  const sys = {
    name: 'vehicles',
    game,
    list,
    rays: null,

    async init() {
      sys.rays = new WheelRaycaster(game.physics);
      const q0 = game.quality;
      setPaintShading(q0 && q0.lambert ? 'phong' : 'pbr');
      offQuality = game.events.on('quality:changed', () => {
        const q = game.quality, mode = q && q.lambert ? 'phong' : 'pbr';
        setPaintShading(mode);
        for (let i = 0; i < list.length; i++) { list[i]._lod = -1; list[i].model.refreshMaterials?.(); }
      });
      sys.wake = createBoatWake(game);
      sys.glow = createVehicleGlow(game);
      sys.marina = createMarina(game, sys);
      // packed GLB models (downloaded cars / bike / boats): types built before they arrive are rebuilt from them
      try {
        const ids = await Promise.race([loadVehicleAssets(game), new Promise((r) => setTimeout(() => r([]), 9000))]);
        for (const def of Object.values(VEHICLE_DEFS)) if (def.glb && ids.includes(def.glb)) resetVehicleType(def.id);
        sys.assetsLoaded = ids;
      } catch (e) { sys.assetsLoaded = []; }
    },

    spawn(typeId, opts = {}) {
      const def = VEHICLE_DEFS[typeId] || VEHICLE_DEFS.sedan;
      if (!sys.rays) sys.rays = new WheelRaycaster(game.physics);
      const p = opts.position;
      const rng = game.rng;
      let plate = opts.plate;
      if (!plate) {
        const L = PLATE_LETTERS;
        plate = `34 ${L[rng.int(0, L.length - 1)]}${L[rng.int(0, L.length - 1)]}${L[rng.int(0, L.length - 1)]} ${String(rng.int(1, 999)).padStart(3, '0')}`;
      }
      const v = new Vehicle(sys, nextId++, def, {
        x: num(Array.isArray(p) ? p[0] : p && p.x), y: num(Array.isArray(p) ? p[1] : p && p.y), z: num(Array.isArray(p) ? p[2] : p && p.z),
        yaw: num(opts.yaw),
        color: opts.color ?? LIVERY_COLOR[def.livery] ?? rng.pick(PAINT_COLORS),
        plate,
        mode: opts.mode || 'physics',
      });
      list.push(v);
      game.events.emit('vehicle:spawned', { vehicle: v });
      return v;
    },

    despawn(vehicle) {
      const i = list.indexOf(vehicle);
      if (i < 0) return;
      list.splice(i, 1);
      vehicle._dispose();
      game.events.emit('vehicle:despawned', { vehicle });
    },

    nearest(position, maxDist = Infinity, filter) {
      let best = null, bd = maxDist * maxDist;
      for (let i = 0; i < list.length; i++) {
        const v = list[i], p = v.position;
        const dx = p.x - position.x, dy = p.y - (position.y || 0), dz = p.z - position.z;
        const d = dx * dx + dy * dy + dz * dz;
        if (d <= bd && (!filter || filter(v))) { bd = d; best = v; }
      }
      return best;
    },

    get(id) {
      for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
      return null;
    },

    /** Built-in explosion used while the combat system is not available: fx, damage with falloff, impulses. */
    blast(pos, radius, damage, source, self) {
      const physics = game.physics, fx = game.fx;
      _p.copy(pos);
      _fxo.count = 1; _fxo.scale = 1.6; _fxo.velocity = undefined; _fxo.normal = undefined;
      fx.emit('explosion', _fxo);
      fx.flash(pos, 0xffa040, 5, 0.4);
      _p.y = pos.y - 0.6; fx.decal('scorch', _p, _up, 5);
      _p.copy(pos); _auo.volume = 1; _auo.pitch = 1;
      game.audio.play('explosion', _auo);
      const cam = game.camera.position;
      game.cameraRig.shake(clamp(1.2 - cam.distanceTo(pos) / 45, 0, 1), 0.7);
      const found = physics.queryRadius(pos, radius);
      _blast.length = 0;
      for (let i = 0; i < found.length; i++) _blast.push(found[i]);
      const info = { source, type: 'explosion', point: pos.clone(), direction: new THREE.Vector3() };
      for (let i = 0; i < _blast.length; i++) {
        const b = _blast[i];
        if (b === (self && self.body) || b.type === STATIC) continue;
        const dx = b.position.x - pos.x, dy = b.position.y - pos.y, dz = b.position.z - pos.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const f = clamp(1 - d / (radius + 2), 0, 1);
        if (f <= 0) continue;
        const inv = 1 / (d || 1);
        info.direction.set(dx * inv, dy * inv, dz * inv);
        const ent = physics.entityOf(b);
        if (ent && ent !== self && typeof ent.takeDamage === 'function') ent.takeDamage(damage * f, info);
        if (b.type === DYNAMIC && b.world) {
          const j = Math.min(b.mass * 9, 9000) * f;
          _imp.set(dx * inv * j, (dy * inv * 0.5 + 0.6) * j, dz * inv * j);
          b.wakeUp();
          b.applyImpulse(_imp);
        }
      }
      _blast.length = 0;
    },

    fixedUpdate(h) {
      const sky = game.sky, world = game.world;
      env.wet = clamp(num(sky && sky.wetness), 0, 1);
      env.surfaceAt = world && typeof world.surfaceAt === 'function' ? surfaceAt : null;
      for (let i = 0; i < list.length; i++) list[i]._fixed(h, env);
    },

    update(dt) {
      const cam = game.camera.position, quality = game.quality;
      const night = num(game.sky && game.sky.nightFactor);
      const time = game.time.elapsed;
      const lod = game.lod;
      _lod2Dist = lod && !lod.isStub && typeof lod.vehLod2Dist === 'function' ? Math.max(quality.detailDistance * 0.4, lod.vehLod2Dist()) : Infinity;
      for (let i = 0; i < list.length; i++) list[i]._update(dt, cam, quality, night, time);
      setPaintSheen(0.04 + 0.5 * (1 - night));
      sys.wake?.update(dt);
      sys.glow?.update(list, night, time);
      sys.marina?.update(dt);
    },

    dispose() {
      sys.marina?.dispose(); sys.marina = null;
      while (list.length) sys.despawn(list[list.length - 1]);
      sys.wake?.dispose(); sys.wake = null;
      sys.glow?.dispose(); sys.glow = null;
      if (offQuality) { offQuality(); offQuality = null; }
    },
  };
  return sys;
}
