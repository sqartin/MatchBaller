// aircraft — flyable planes (system 'aircraft', registered right after 'vehicles'). One aircraft at a time (cheap).
//   Types (entities/aircraftDefs.js): 'marti' (Martı, high-wing single-engine prop, TC-LDS) and 'simsek' (Şimşek, small jet).
//   Model: entities/aircraftModel.js · flight model: entities/aircraftFlight.js · HUD: entities/aircraftHud.js.
//
// API (game.aircraft):
//   list: Aircraft[]                         (0 or 1 entries)
//   spawn(type, { position: [x,y,z]|Vector3, yaw?=0, speed?=0, airborne?, throttle? }) → Aircraft   (replaces the old one)
//   spawnOnRoad(type='marti', near?) → Aircraft|null     parked at the start of the longest straight road near `near`
//                                                         (player by default), facing along it (expressways preferred)
//   spawnInAir(type='marti', { near?, height?=150, speed? }) → Aircraft   in front of the camera, flying
//   findRunway(near, maxDist?) → { x, z, yaw, length, name, width } | null
//   despawn(plane), nearest(position, maxDist) → Aircraft|null
//   hud                                       the flight HUD (aircraftHud.js)
//
// Aircraft (vehicle-like, so the player / characters / HUD code that handles a Vehicle can seat a pilot in it):
//   kind 'vehicle', isAircraft true, id, type, def, team, group, body (kinematic CANNON box, collides with characters /
//   cars only while slow on the ground), position (CG, live), velocity, quat, yaw (heading), speed (signed forward m/s),
//   forward, controls { pitch, roll, yaw: −1..1 (+ nose up / right), throttle: 0..1 lever, brake: 0..1 },
//   scripted: null | { pitch, roll, yaw, throttle, brake } (overrides the player's input — tests / cutscenes),
//   driver, occupants, seatCount, seatPosition(i, out), seatHeadroom(i), doorPosition(side, out),
//   health, maxHealth, alive, onFire, takeDamage(n, info), repair(), explode(info?), crash(reason),
//   onGround, airspeed, alpha, beta, bank, pitchAngle, heading, vs, rpm, stall, sinking, crashed,
//   wheelsOnGround (4 on the wheels), slip 0, gear (1 on the ground / 0), engineOn, assist (flight assist on/off),
//   mode 'physics' (setMode is a no-op), teleport(x, y, z, yaw), setColor(), horn(), lights { headlights }
//   canExit (on the wheels and < 20 km/h, or sinking), applyInput(input, dt)
// Events: 'aircraft:spawned' { plane }, 'aircraft:takeoff' { plane }, 'aircraft:landed' { plane, vs },
//   'aircraft:crashed' { plane, reason }, 'vehicle:destroyed' { vehicle: plane, info } (crash: type 'explosion';
//   ditching: type 'water' — the player swims), 'aircraft:ditched' { plane }.
// World edge: within EDGE_SOFT m of the map bounds the HUD warns and an autopilot turns the plane back to the centre;
// it can never leave bounds + EDGE_HARD (the invisible boundary walls are not crashed into). Ceiling CEILING m (thrust
// fades, climb stops).
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { GROUPS } from '../core/config.js';
import { clamp, clamp01, damp, angleDelta, wrapAngle, smoothstep } from '../core/util.js';
import { AIRCRAFT_DEFS } from './aircraftDefs.js';
import { buildAircraftModel } from './aircraftModel.js';
import { stepFlight } from './aircraftFlight.js';
import { createFlightHud } from './aircraftHud.js';

export { AIRCRAFT_DEFS };
const G = 9.81;
const CEILING = 600;
const EDGE_SOFT = 320, EDGE_HARD = 30;
const EXIT_SPEED = 20 / 3.6;
const WRECK_TIME = 30, SINK_TIME = 9;
const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d);
const TXT = {
  edge: 'HARİTA SINIRI — GERİ DÖN', stall: 'HIZ KAYBI', exit: 'İNMEK İÇİN YAVAŞLA', ceiling: 'AZAMİ İRTİFA',
};

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _from = new THREE.Vector3(), _to = new THREE.Vector3(), _imp = new THREE.Vector3();

let SERIAL = 1;

class Aircraft {
  constructor(sys, def, opts) {
    this.sys = sys;
    this.kind = 'vehicle';
    this.isAircraft = true;
    this.id = 'air' + SERIAL++;
    this.type = def.id;
    this.def = def;
    this.team = 'civilian';
    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.quaternion = this.quat;
    this.forward = new THREE.Vector3(0, 0, 1);
    this.controls = { pitch: 0, roll: 0, yaw: 0, throttle: 0, brake: 0 };
    this.scripted = null;
    this.driver = null; this.occupants = [];
    this.seatCount = def.seats;
    this.health = def.health; this.maxHealth = def.health; this.alive = true; this.onFire = false;
    this.onGround = true; this.airT = 0; this.gPitch = 0;
    this.airspeed = 0; this.alpha = 0; this.beta = 0; this.bank = 0; this.pitchAngle = 0; this.heading = 0; this.vs = 0; this.lift = 0;
    this.pitchRate = 0; this.yawRate = 0; this.rollRate = 0;
    this.rpm = 0; this.stall = false; this.stallT = 0; this.stallRoll = 1;
    this.sinking = false; this.crashed = false; this.crashInfo = '';
    this.engineOn = false; this.assist = true;
    this.mode = 'physics'; this.locked = false; this.isPlayerVehicle = false; this.hideOccupants = false;
    this.lights = { headlights: 'auto' };
    this.slip = 0; this.touchdownVs = 0;
    this.wreckT = 0; this.sinkT = 0;
    this._step = 0;
    this.model = buildAircraftModel(def);
    this.group = this.model.group;
    this.group.userData.entity = this;
    sys.root.add(this.group);
    this.body = null;
    this._bodyOn = false;
    this._makeBody();
    const p = opts.position;
    const x = Array.isArray(p) ? num(p[0]) : num(p && p.x), z = Array.isArray(p) ? num(p[2]) : num(p && p.z);
    const y = Array.isArray(p) ? num(p[1], NaN) : num(p && p.y, NaN);
    this.teleport(x, y, z, num(opts.yaw), opts);
  }

  get yaw() { return this.heading; }
  get speed() { return this.velocity.dot(this.forward); }
  get wheelsOnGround() { return this.onGround && !this.sinking ? 4 : 0; }
  get gear() { return this.onGround ? 1 : 0; }
  get canExit() { return this.sinking || !this.alive || (this.onGround && this.velocity.length() < EXIT_SPEED); }

  _makeBody() {
    const ph = this.sys.game.physics;
    if (!real(ph) || !ph.CANNON && !CANNON) return;
    try {
      const d = this.def;
      const b = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC });
      b.addShape(new CANNON.Box(new CANNON.Vec3(0.6, 0.75, d.length * 0.45)), new CANNON.Vec3(0, 0.1, -0.2));
      if (d.kind === 'jet') b.addShape(new CANNON.Box(new CANNON.Vec3(d.span * 0.42, 0.12, 0.8)), new CANNON.Vec3(0, -0.2, -0.9));
      else b.addShape(new CANNON.Box(new CANNON.Vec3(d.span * 0.47, 0.1, 0.72)), new CANNON.Vec3(0, 1.2, 0.25));
      b.collisionFilterGroup = GROUPS.VEHICLE;
      b.collisionFilterMask = 0;
      b.allowSleep = false;
      ph.addBody(b, { entity: this });
      this.body = b;
    } catch (err) { this.body = null; }
  }

  _syncBody() {
    const b = this.body;
    if (!b) return;
    const want = this.alive && !this.sinking && this.onGround && this.velocity.length() < 12;
    if (want !== this._bodyOn) { this._bodyOn = want; b.collisionFilterMask = want ? (GROUPS.CHARACTER | GROUPS.VEHICLE | GROUPS.PROP) : 0; }
    b.position.set(this.position.x, this.position.y, this.position.z);
    b.quaternion.set(this.quat.x, this.quat.y, this.quat.z, this.quat.w);
    b.velocity.set(0, 0, 0); b.angularVelocity.set(0, 0, 0);
    if (b.previousPosition) b.previousPosition.copy(b.position);
    if (b.interpolatedPosition) b.interpolatedPosition.copy(b.position);
    b.aabbNeedsUpdate = true;
  }

  syncVisual() {
    this.group.position.copy(this.position);
    this.group.quaternion.copy(this.quat);
    this.forward.set(0, 0, 1).applyQuaternion(this.quat);
  }

  // ------------------------------------------------------------------ vehicle-like API
  seatPosition(i, out) {
    const s = this.def.seat[Math.max(0, Math.min(this.def.seat.length - 1, i | 0))];
    out = out || new THREE.Vector3();
    out.set(s[0], s[1], s[2]);
    this.group.updateWorldMatrix(true, false);
    return out.applyMatrix4(this.group.matrixWorld);
  }
  seatHeadroom() { return this.def.headroom; }
  doorPosition(side, out) {
    out = out || new THREE.Vector3();
    const s = side === 'right' ? -1 : 1, h = this.heading;
    const d = this.def.door, z = this.def.kind === 'jet' ? 1.2 : 0.5;
    // local (s·d, ·, z) rotated by the heading only (doors are reached on the ground)
    out.set(this.position.x + Math.cos(h) * s * d + Math.sin(h) * z, 0, this.position.z - Math.sin(h) * s * d + Math.cos(h) * z);
    out.y = this.sys.groundY(out.x, out.z, this.position.y);
    return out;
  }
  setMode() {} horn() {} setColor() {}
  setDriver(ch) { this.driver = ch; if (ch && this.occupants.indexOf(ch) < 0) this.occupants.push(ch); if (ch && this.alive && !this.sinking) this.engineOn = true; }
  removeOccupant(ch) {
    if (this.driver === ch) this.driver = null;
    const i = this.occupants.indexOf(ch);
    if (i >= 0) this.occupants.splice(i, 1);
    if (!this.driver) { this.controls.pitch = this.controls.roll = this.controls.yaw = 0; this.controls.brake = 1; }
  }

  teleport(x, y, z, yaw, opts) {
    x = num(x, this.position.x); z = num(z, this.position.z);
    const gy = this.sys.groundY(x, z, num(y, 1e4));
    const air = (opts && opts.airborne) || (y === y && num(y, gy) > gy + this.def.gearH + 6);
    yaw = num(yaw, this.heading);
    this.heading = wrapAngle(yaw);
    _e.set(0, this.heading, 0, 'YXZ');
    this.quat.setFromEuler(_e);
    this.forward.set(Math.sin(this.heading), 0, Math.cos(this.heading));
    const spd = num(opts && opts.speed, air ? this.velocity.length() : 0);
    this.velocity.copy(this.forward).multiplyScalar(spd);
    this.pitchRate = this.yawRate = this.rollRate = 0;
    this.stallT = 0; this.gPitch = 0;
    if (air) { this.onGround = false; this.position.set(x, Math.min(CEILING, num(y, gy + 150)), z); this.airT = 1; }
    else { this.onGround = true; this.position.set(x, gy + this.def.gearH, z); }
    if (opts && typeof opts.throttle === 'number') this.controls.throttle = clamp01(opts.throttle);
    if (air) { this.rpm = 0.22 + 0.78 * this.controls.throttle; this.engineOn = true; }
    this.syncVisual();
    this._syncBody();
  }

  takeDamage(amount, info) {
    amount = num(amount);
    if (!this.alive || amount <= 0) return 0;
    const dealt = Math.min(this.health, amount);
    this.health -= dealt;
    const ev = this.sys.game.events;
    ev.emit('vehicle:damaged', { vehicle: this, amount: dealt, info: info || null });
    if (this.health < this.maxHealth * 0.25 && !this.onFire) this.onFire = true;
    if (this.health <= 0) this.explode(info);
    return dealt;
  }
  repair() {
    if (!this.alive) return;
    this.health = this.maxHealth; this.onFire = false;
  }
  explode(info) { if (this.alive) this.sys.crash(this, 'destroyed', info); }

  /** Map the player's input (or `scripted`) onto the controls. Called by entities/playerVehicle.js. */
  applyInput(input, dt, control) {
    const c = this.controls, s = this.scripted;
    if (s) {
      c.pitch = clamp(num(s.pitch), -1, 1); c.roll = clamp(num(s.roll), -1, 1); c.yaw = clamp(num(s.yaw), -1, 1);
      if (typeof s.throttle === 'number') c.throttle = clamp01(s.throttle);
      c.brake = clamp01(num(s.brake));
      return;
    }
    if (!control || !input) { c.pitch = 0; c.roll = 0; c.yaw = 0; c.brake = this.onGround ? 1 : 0; return; }
    const a = input.air;
    if (!a) { c.pitch = 0; c.roll = 0; c.yaw = 0; return; }
    const inv = this.sys.game.settings && this.sys.game.settings.invertFlight === true ? -1 : 1;
    c.pitch = clamp(num(a.pitch) * inv, -1, 1);
    c.roll = clamp(num(a.roll), -1, 1);
    c.yaw = clamp(num(a.yaw), -1, 1);
    c.throttle = clamp01(c.throttle + num(a.throttleRate) * 0.55 * dt);
    if (num(a.throttleSet, -1) >= 0) c.throttle = clamp01(a.throttleSet);
    c.brake = clamp01(num(a.brake));
    this.assist = this.sys.game.settings.flightAssist !== false;
  }
}

export function createAircraft(game) {
  const root = new THREE.Group();
  root.name = 'aircraft';
  const list = [];
  const offs = [];
  let hud = null;
  const surf = { y: 0, water: false, soft: false };
  const guideOut = { roll: 0, pitch: 0, active: 0 };
  const rayOpts = { mask: GROUPS.STATIC, ignoreBody: null };
  let engine = null, wind = null, fire = null, warnT = 0;
  const evPlane = { plane: null }, evLand = { plane: null, vs: 0 }, evCrash = { plane: null, reason: '' };

  const world = () => game.world;
  function groundY(x, z, y) {
    const w = world();
    if (!real(w) || typeof w.heightAt !== 'function') return 0;
    let h = num(w.heightAt(x, z));
    if (typeof w.groundAt === 'function') {
      const g0 = num(w.groundAt(x, z), h);
      if (h > g0 + 2 && y < h - 3) h = g0;           // under a bridge deck: the ground / sea below counts
    }
    return h;
  }
  function surface(x, z, y) {
    const w = world();
    surf.y = groundY(x, z, y); surf.water = false; surf.soft = false;
    if (!real(w)) return surf;
    const deck = surf.y > -0.2;
    const sea = typeof w.isSea === 'function' ? w.isSea(x, z) : typeof w.isWater === 'function' ? w.isWater(x, z) : false;
    if (sea && (!deck || y < surf.y - 3 || (typeof w.isWater === 'function' && w.isWater(x, z)))) {
      const lvl = num(w.seaLevel, -0.5);
      if (surf.y < lvl) { surf.y = lvl; surf.water = true; }
    }
    if (!surf.water && typeof w.surfaceAt === 'function') { const s = w.surfaceAt(x, z); surf.soft = s === 'sand' || s === 'grass' || s === 'dirt'; }
    return surf;
  }
  function bounds() {
    const w = world();
    const s = real(w) && w.size;
    return s && typeof s.minX === 'number' ? s : { minX: -1400, maxX: 1400, minZ: -1400, maxZ: 1100 };
  }
  /** Map-edge autopilot: steer back towards the centre once inside the soft margin. */
  function guide(pl) {
    const b = bounds(), p = pl.position;
    const depth = Math.max(b.minX + EDGE_SOFT - p.x, p.x - (b.maxX - EDGE_SOFT), b.minZ + EDGE_SOFT - p.z, p.z - (b.maxZ - EDGE_SOFT));
    guideOut.active = 0; pl.guideW = 0;
    if (depth <= 0) return guideOut;
    const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
    const want = Math.atan2(cx - p.x, cz - p.z);
    const err = angleDelta(pl.heading, want);
    // heading back inwards already: leave the pilot alone (approaches from the edge stay possible)
    guideOut.active = Math.abs(err) < 1.0 ? 0 : smoothstep(0, EDGE_SOFT * 0.35, depth) * smoothstep(1.0, 1.4, Math.abs(err));
    // turn left (heading grows) = roll left (negative)
    // never a steep bank close to the ground: climb first, then turn
    const agl = p.y - Math.max(groundY(p.x, p.z, p.y), 0);
    const rmax = clamp((agl - 12) / 50, 0, 0.85);
    const bankT = clamp(-err * 1.6, -rmax, rmax);            // a bank target, flown with a roll command
    guideOut.roll = clamp((bankT - pl.bank) * 2.2 - pl.rollRate * 0.3, -1, 1);
    pl.guideW = guideOut.active;
    guideOut.pitch = agl < 60 ? 0.35 : 0.1 + Math.abs(Math.sin(pl.bank)) * 0.25;
    return guideOut;
  }
  const env = { G, ceiling: CEILING, surface, guide };

  function audioFor(pl) {
    const a = game.audio;
    if (!real(a) || typeof a.loop !== 'function') return;
    const name = pl.def.kind === 'jet' ? 'jet_engine' : 'prop_engine';
    if (!engine) engine = a.loop(name, { position: pl.position, volume: 0 });
    if (!wind) wind = a.loop('wind_rush', { volume: 0 });
  }
  function stopAudio() {
    if (engine) { engine.stop(0.3); engine = null; }
    if (wind) { wind.stop(0.3); wind = null; }
    if (fire) { fire.stop(0.5); fire = null; }
  }

  // ------------------------------------------------------------------ crash / ditch
  function crash(pl, reason, info) {
    if (!pl.alive) return;
    pl.alive = false; pl.crashed = true; pl.engineOn = false; pl.onFire = true; pl.health = 0;
    pl.crashInfo = reason || pl.crashInfo || 'crash';
    const pos = pl.position;
    const s = surface(pos.x, pos.z, pos.y);
    if (pos.y < s.y + 0.6) pos.y = s.y + 0.6;
    pl.velocity.multiplyScalar(0.05);
    pl.wreckT = 0;
    pl.model.setWreck();
    pl.syncVisual();
    stopAudio();
    const pilot = pl.driver;
    const p = game.player;
    const playerAboard = real(p) && p.vehicle === pl;
    if (playerAboard) {
      // out of the wreck, thrown clear as a ragdoll, then dead
      try { p.exitVehicle({ instant: true, silent: true }); } catch (err) { /* player optional */ }
      const ch = p.character;
      if (ch && typeof ch.ragdoll === 'function' && ch.alive !== false) {
        _imp.set((Math.random() - 0.5) * 300, 380, (Math.random() - 0.5) * 300);
        try { ch.ragdoll(_imp, 3); } catch (err) { /* optional */ }
      }
    } else if (pilot && typeof pilot.exitVehicle === 'function') pilot.exitVehicle('left');
    const ex = { type: 'explosion', source: (info && info.source) || null };
    try {
      if (real(game.combat) && typeof game.combat.explode === 'function') game.combat.explode(pos, { radius: 9, damage: 260, source: ex.source || pl });
      else {
        if (real(game.fx)) game.fx.emit('explosion', { position: pos, scale: 1.6 });
        if (real(game.audio)) game.audio.play('explosion', { position: pos });
      }
    } catch (err) { game._report('aircraft', 'explode', err); }
    if (real(game.fx) && typeof game.fx.emitter === 'function') {
      try { pl.fireFx = game.fx.emitter('fire', { position: pl.position.clone(), rate: 14, scale: 1.4 }); } catch (err) { pl.fireFx = null; }
    }
    if (real(game.audio) && typeof game.audio.loop === 'function') fire = game.audio.loop('fire', { position: pl.position, volume: 0.9 });
    if (real(game.cameraRig)) game.cameraRig.shake(0.9, 0.9);
    evCrash.plane = pl; evCrash.reason = pl.crashInfo;
    game.events.emit('aircraft:crashed', evCrash);
    game.events.emit('vehicle:destroyed', { vehicle: pl, info: ex });
    if (playerAboard && real(p) && !p.wasted) { try { p.kill(ex); } catch (err) { /* */ } }
  }

  function ditch(pl) {
    if (pl.sinking) return;
    pl.sinking = true; pl.engineOn = false; pl.sinkT = 0;
    pl.velocity.multiplyScalar(0.25); pl.velocity.y = 0;
    const s = surface(pl.position.x, pl.position.z, pl.position.y);
    pl.position.y = Math.max(pl.position.y, s.y + 0.4);
    stopAudio();
    if (real(game.fx)) { try { game.fx.emit('water_splash', { position: pl.position, count: 40, scale: 2.2 }); } catch (err) { /* */ } }
    if (real(game.audio)) game.audio.play('splash', { position: pl.position, volume: 1 });
    if (real(game.cameraRig)) game.cameraRig.shake(0.5, 0.5);
    evPlane.plane = pl;
    game.events.emit('aircraft:ditched', evPlane);
    // player.js sees `sinking` and takes the player out (they swim); a non-player pilot just leaves
    const p = game.player;
    if (pl.driver && !(real(p) && p.vehicle === pl) && typeof pl.driver.exitVehicle === 'function') pl.driver.exitVehicle('left');
  }

  // ------------------------------------------------------------------ obstacles (buildings, bridge towers, decks)
  function sweep(pl, prevX, prevY, prevZ) {
    const ph = game.physics;
    if (!real(ph) || typeof ph.raycast !== 'function') return false;
    const V = pl.velocity.length();
    if (V < 0.5 && pl.onGround) return false;
    rayOpts.ignoreBody = pl.body;
    pl._step++;
    const f = pl.forward, d = pl.def;
    _from.set(prevX, prevY, prevZ);
    _to.copy(pl.position).addScaledVector(f, d.nose);
    let hit = ph.raycast(_from, _to, rayOpts);
    if (!hit && (pl._step % 3 === 0) && !pl.onGround) {
      // wingtips
      _v.set(-1, 0, 0).applyQuaternion(pl.quat);
      for (let s = -1; s <= 1 && !hit; s += 2) {
        _to.copy(pl.position).addScaledVector(_v, s * d.span * 0.5).addScaledVector(f, Math.min(6, V * 0.05));
        _from.copy(pl.position);
        hit = ph.raycast(_from, _to, rayOpts);
      }
    }
    rayOpts.ignoreBody = null;
    if (!hit) return false;
    const n = hit.normal, b = hit.body;
    { const bb = bounds(), q = hit.point; if (q.x < bb.minX + 4 || q.x > bb.maxX - 4 || q.z < bb.minZ + 4 || q.z > bb.maxZ - 4) return false; }   // map boundary walls
    if (n && n.y > 0.75) return false;                         // ground / deck top: the surface model handles it
    const sh = b && b.shapes && b.shapes.length === 1 ? b.shapes[0] : null;
    if (sh && sh.halfExtents && Math.min(sh.halfExtents.x, sh.halfExtents.z) < 0.4 && n && Math.abs(n.y) < 0.5) return false;   // poles
    if (sh && typeof sh.radiusTop === 'number' && Math.max(sh.radiusTop, sh.radiusBottom || 0) < 0.4) return false;
    pl.lastHit = { x: Math.round(hit.point.x * 10) / 10, y: Math.round(hit.point.y * 10) / 10, z: Math.round(hit.point.z * 10) / 10,
      n: n ? [+n.x.toFixed(2), +n.y.toFixed(2), +n.z.toFixed(2)] : null, he: sh && sh.halfExtents ? [sh.halfExtents.x, sh.halfExtents.y, sh.halfExtents.z].map((v) => +v.toFixed(2)) : null,
      bp: b ? [Math.round(b.position.x), +b.position.y.toFixed(1), Math.round(b.position.z)] : null, ent: hit.entity ? hit.entity.kind || 'entity' : null };
    if (V > 9) { crash(pl, 'obstacle'); return true; }
    // a slow bump: stop
    pl.position.set(prevX, prevY, prevZ);
    pl.velocity.multiplyScalar(-0.1);
    pl.takeDamage(V * 8, { type: 'vehicle' });
    return true;
  }

  // ------------------------------------------------------------------ runway finder
  /** Metres of flat, building-free-ish air beyond (x, z) along (dx, dz) before the map edge margin (≤ 1500). */
  function roomAhead(x, z, dx, dz) {
    const b = bounds();
    let d = 0;
    while (d < 1500) {
      const qx = x + dx * d, qz = z + dz * d;
      if (qx < b.minX + 150 || qx > b.maxX - 150 || qz < b.minZ + 150 || qz > b.maxZ - 150) break;
      if (d < 500 && groundY(qx, qz, 0) > 6) break;              // a bridge ramp / deck right ahead
      d += 25;
    }
    return d;
  }
  function findRunway(near, maxDist = 1600) {
    const w = world();
    const L = real(w) && w.layout;
    if (!L || !Array.isArray(L.edges) || !Array.isArray(L.nodes)) return null;
    const px = num(near && near.x), pz = num(near && near.z);
    const edges = L.edges, nodes = L.nodes;
    const flat = (e) => num(e.ya) === 0 && num(e.yb) === 0 && e.width >= 9 && (e.kind === 'expressway' || e.kind === 'avenue' || e.kind === 'boulevard' || e.kind === 'service' || e.kind === 'street');
    const used = new Set();
    let best = null, bestScore = -1e9;
    for (let i = 0; i < edges.length; i++) {
      const e0 = edges[i];
      if (used.has(i) || !flat(e0)) continue;
      // grow a collinear run both ways
      const run = [e0];
      used.add(i);
      for (const end of ['a', 'b']) {
        let e = e0, nodeId = end === 'a' ? e0.a : e0.b;
        for (let guard = 0; guard < 20; guard++) {
          const node = nodes[nodeId];
          if (!node || !Array.isArray(node.edges)) break;
          let next = null;
          for (const id of node.edges) {
            if (id === e.id || used.has(id)) continue;
            const c = edges[id];
            if (!c || !flat(c)) continue;
            if (Math.abs(c.dirX * e.dirX + c.dirZ * e.dirZ) > 0.9985 && Math.abs(c.width - e.width) < 6) { next = c; break; }
          }
          if (!next) break;
          used.add(next.id); run.push(next);
          nodeId = next.a === nodeId ? next.b : next.a;
          e = next;
        }
      }
      // run extent along e0's direction
      let lo = 1e9, hi = -1e9;
      const dx = e0.dirX, dz = e0.dirZ;
      for (const e of run) {
        for (const [x, z] of [[e.ax, e.az], [e.bx, e.bz]]) { const s = (x - e0.ax) * dx + (z - e0.az) * dz; if (s < lo) lo = s; if (s > hi) hi = s; }
      }
      const len = hi - lo;
      if (len < 260) continue;
      const mx = e0.ax + dx * (lo + hi) / 2, mz = e0.az + dz * (lo + hi) / 2;
      const dist = Math.hypot(mx - px, mz - pz);
      if (dist > maxDist + len / 2) continue;
      // direction: the one with more open air beyond the far end (climb-out away from the map edge)
      const sx0 = e0.ax + dx * lo, sz0 = e0.az + dz * lo, sx1 = e0.ax + dx * hi, sz1 = e0.az + dz * hi;
      const ahead0 = roomAhead(sx1, sz1, dx, dz), ahead1 = roomAhead(sx0, sz0, -dx, -dz);
      const fromLo = ahead0 === ahead1 ? Math.hypot(sx0 - px, sz0 - pz) <= Math.hypot(sx1 - px, sz1 - pz) : ahead0 > ahead1;
      const ahead = Math.max(ahead0, ahead1);
      const score = Math.min(len, 700) * (e0.kind === 'expressway' ? 1.25 : 1) - dist * 0.35 + Math.min(ahead, 900) * 0.3 + (e0.width >= 14 ? 60 : 0);
      if (score > bestScore) {
        bestScore = score;
        const ux = fromLo ? dx : -dx, uz = fromLo ? dz : -dz;
        const sx = fromLo ? sx0 : sx1, sz = fromLo ? sz0 : sz1;
        // stay on the right-hand carriageway when the road has a median
        const off = e0.median > 0 ? (e0.median / 2 + (e0.width - e0.median) / 4) : 0;
        best = { x: sx + ux * 35 - uz * off, z: sz + uz * 35 + ux * off, yaw: Math.atan2(ux, uz), length: len, name: e0.name || '', width: e0.width, ahead: Math.round(ahead) };
      }
    }
    return best;
  }

  // ------------------------------------------------------------------ system
  const sys = {
    name: 'aircraft',
    game,
    list,
    root,
    groundY,
    surface,
    findRunway,
    get hud() { return hud; },
    crash,

    init() {
      game.scene.add(root);
      hud = createFlightHud(game);
    },

    spawn(type, opts = {}) {
      const def = AIRCRAFT_DEFS[type] || AIRCRAFT_DEFS.marti;
      while (list.length) sys.despawn(list[0]);
      const pl = new Aircraft(sys, def, opts);
      list.push(pl);
      evPlane.plane = pl;
      game.events.emit('aircraft:spawned', evPlane);
      return pl;
    },

    /** Park at the airport runway threshold (layout.airports[0]) — null when the map has no airport. */
    spawnAtAirport(type = 'marti') {
      const ap = game.world && game.world.layout && game.world.layout.airports && game.world.layout.airports[0];
      const r = ap && ap.runway;
      if (!r || !r.thresholds || !r.thresholds[0]) return null;
      const t = r.thresholds[0], dx = Math.sin(t.yaw), dz = Math.cos(t.yaw);
      const x = t.x + dx * 60, z = t.z + dz * 60;
      const pl = sys.spawn(type, { position: [x, NaN, z], yaw: t.yaw });
      pl.runway = { x, z, yaw: t.yaw, length: r.length || 1250, width: r.width || 45, name: 'Lodos Havalimanı' };
      return pl;
    },

    spawnOnRoad(type = 'marti', near) {
      const p = near || (real(game.player) ? game.player.position : null) || _v.set(0, 0, 0);
      const rw = findRunway(p, 1600) || findRunway(p, 6000);
      if (!rw) return null;
      if (real(game.traffic) && typeof game.traffic.clearArea === 'function') { try { game.traffic.clearArea(_v2.set(rw.x, 0, rw.z), 90); } catch (err) { /* */ } }
      const pl = sys.spawn(type, { position: [rw.x, NaN, rw.z], yaw: rw.yaw });
      pl.runway = rw;
      return pl;
    },

    spawnInAir(type = 'marti', o = {}) {
      const cam = game.cameraRig;
      const p = o.near || (real(game.player) ? game.player.position : _v.set(0, 0, 0));
      const f = cam && cam.forwardXZ ? cam.forwardXZ : _v2.set(0, 0, 1);
      const yaw = Math.atan2(num(f.x), num(f.z, 1));
      const x = p.x + Math.sin(yaw) * 40, z = p.z + Math.cos(yaw) * 40;
      const def = AIRCRAFT_DEFS[type] || AIRCRAFT_DEFS.marti;
      const y = Math.max(groundY(x, z, 1e4), 0) + num(o.height, 150);
      return sys.spawn(type, { position: [x, y, z], yaw, airborne: true, speed: num(o.speed, def.flight.vRot * 1.7), throttle: 0.7 });
    },

    despawn(pl) {
      const i = list.indexOf(pl);
      if (i < 0) return;
      const p = game.player;
      if (real(p) && p.vehicle === pl) { try { p.exitVehicle({ instant: true, silent: true }); } catch (err) { /* */ } }
      for (const o of pl.occupants.slice()) { if (o && typeof o.exitVehicle === 'function') o.exitVehicle('left'); }
      list.splice(i, 1);
      if (pl.fireFx && typeof pl.fireFx.stop === 'function') pl.fireFx.stop();
      if (pl.body && real(game.physics)) game.physics.removeBody(pl.body);
      pl.model.dispose();
      stopAudio();
    },

    nearest(position, maxDist = 1e9) {
      let best = null, bd = maxDist * maxDist;
      for (const pl of list) {
        const dx = pl.position.x - position.x, dz = pl.position.z - position.z, d = dx * dx + dz * dz;
        if (d < bd && pl.alive) { bd = d; best = pl; }
      }
      return best;
    },

    fixedUpdate(h) {
      for (let i = 0; i < list.length; i++) {
        const pl = list[i];
        if (!pl.alive || pl.sinking) continue;
        const px = pl.position.x, py = pl.position.y, pz = pl.position.z;
        const wasGround = pl.onGround;
        if (!pl.driver && !pl.scripted) {
          // nobody at the controls: idle down, hold the brakes
          const c = pl.controls; c.pitch = 0; c.roll = 0; c.yaw = 0; c.brake = 1;
          if (pl.onGround) { c.throttle = Math.max(0, c.throttle - h * 0.5); if (pl.velocity.lengthSq() < 0.01 && c.throttle === 0) pl.engineOn = false; }
        } else if (pl.scripted && !pl.driver) pl.applyInput(null, h, true);
        if (pl.onGround && pl.velocity.lengthSq() < 1e-4 && !pl.engineOn && !pl.scripted) { pl.rpm = damp(pl.rpm, 0, 1, h); pl.syncVisual(); pl._syncBody(); continue; }
        let res;
        try { res = stepFlight(pl, h, env); } catch (err) { game._report('aircraft', 'flight', err); res = null; }
        // world edge (hard)
        const b = bounds();
        const p = pl.position;
        if (p.x < b.minX - EDGE_HARD || p.x > b.maxX + EDGE_HARD || p.z < b.minZ - EDGE_HARD || p.z > b.maxZ + EDGE_HARD) {
          p.x = clamp(p.x, b.minX - EDGE_HARD, b.maxX + EDGE_HARD); p.z = clamp(p.z, b.minZ - EDGE_HARD, b.maxZ + EDGE_HARD);
          // slide along the edge: drop the outward velocity component
          if (p.x <= b.minX - EDGE_HARD && pl.velocity.x < 0) pl.velocity.x = 0;
          if (p.x >= b.maxX + EDGE_HARD && pl.velocity.x > 0) pl.velocity.x = 0;
          if (p.z <= b.minZ - EDGE_HARD && pl.velocity.z < 0) pl.velocity.z = 0;
          if (p.z >= b.maxZ + EDGE_HARD && pl.velocity.z > 0) pl.velocity.z = 0;
        }
        if (!(p.x === p.x && p.y === p.y && p.z === p.z) || !(pl.velocity.x === pl.velocity.x)) {
          // never let a NaN escape: put it back where it was, stopped
          p.set(px, py, pz); pl.velocity.set(0, 0, 0); pl.pitchRate = pl.yawRate = pl.rollRate = 0;
          if (!(pl.quat.w === pl.quat.w)) pl.quat.identity();
        }
        if (res === 'crash') { crash(pl, pl.crashInfo); continue; }
        if (res === 'ditch') { ditch(pl); continue; }
        pl.forward.set(0, 0, 1).applyQuaternion(pl.quat);
        if (sweep(pl, px, py, pz)) { if (!pl.alive) continue; }
        if (res === 'touchdown') {
          evLand.plane = pl; evLand.vs = pl.touchdownVs;
          game.events.emit('aircraft:landed', evLand);
          if (pl.driver && real(game.audio)) game.audio.play('land', { position: pl.position, volume: clamp01(-pl.touchdownVs / 4) });
          if (pl.driver && real(game.cameraRig)) game.cameraRig.shake(clamp01(-pl.touchdownVs / 8) * 0.5, 0.25);
        } else if (wasGround && !pl.onGround) { evPlane.plane = pl; game.events.emit('aircraft:takeoff', evPlane); }
        pl._syncBody();
      }
    },

    update(dt) {
      const t = game.time.elapsed;
      const night = real(game.sky) ? num(game.sky.nightFactor) : 0;
      const p = game.player;
      for (let i = list.length - 1; i >= 0; i--) {
        const pl = list[i];
        if (pl.sinking) {
          pl.sinkT += dt;
          const s = surface(pl.position.x, pl.position.z, pl.position.y);
          pl.velocity.multiplyScalar(Math.exp(-1.5 * dt));
          pl.position.x += pl.velocity.x * dt; pl.position.z += pl.velocity.z * dt;
          pl.position.y = Math.max(s.y - 8, pl.position.y - dt * (0.15 + pl.sinkT * 0.12));
          _e.set(-0.04 * dt, 0, 0); _q.setFromEuler(_e); pl.quat.multiply(_q);
          pl.syncVisual(); pl._syncBody();
          if (pl.sinkT > SINK_TIME) {
            game.events.emit('vehicle:destroyed', { vehicle: pl, info: { type: 'water' } });
            sys.despawn(pl);
          }
          continue;
        }
        pl.syncVisual();
        if (!pl.alive) {
          pl.wreckT += dt;
          if (pl.fireFx && pl.wreckT > 12) { if (typeof pl.fireFx.stop === 'function') pl.fireFx.stop(); pl.fireFx = null; if (fire) { fire.stop(1); fire = null; } }
          const far = !real(p) || p.position.distanceTo(pl.position) > 120;
          if (pl.wreckT > WRECK_TIME && far) sys.despawn(pl);
          continue;
        }
        const c = pl.controls;
        pl.model.setControls(c.pitch, c.roll, c.yaw);
        pl.model.setEngine(pl.rpm, dt);
        pl.model.setLights(night, t);
        // audio
        const mine = real(p) && p.vehicle === pl;
        if (pl.engineOn || pl.rpm > 0.05) {
          audioFor(pl);
          if (engine) {
            engine.setPosition(mine ? null : pl.position);
            engine.setVolume(clamp01(pl.rpm * 1.25) * (mine ? 0.85 : 1));
            engine.setPitch(pl.def.kind === 'jet' ? 0.55 + pl.rpm * 0.85 : 0.5 + pl.rpm * 0.75);
          }
          if (wind) wind.setVolume(mine ? smoothstep(15, 70, pl.airspeed) * 0.9 : 0);
          if (wind) wind.setPitch(0.6 + clamp01(pl.airspeed / 80) * 0.9);
        } else if (engine && pl.rpm <= 0.05) stopAudio();
      }
      // HUD + warnings
      const pv = real(p) && p.vehicle && p.vehicle.isAircraft ? p.vehicle : null;
      if (hud) {
        if (pv) {
          warnT += dt;
          const b = bounds(), q = pv.position;
          const edge = Math.max(b.minX + EDGE_SOFT - q.x, q.x - (b.maxX - EDGE_SOFT), b.minZ + EDGE_SOFT - q.z, q.z - (b.maxZ - EDGE_SOFT)) > -60;
          if (!pv.alive || pv.sinking) hud.setWarning(null);
          else if (pv.stall && !pv.onGround) hud.setWarning(TXT.stall);
          else if (edge && !pv.onGround) hud.setWarning(TXT.edge);
          else if (q.y > CEILING - 30) hud.setWarning(TXT.ceiling, true);
          else hud.setWarning(null);
        }
        hud.update(pv && pv.alive ? pv : null, dt);
      }
    },

    dispose() {
      while (list.length) sys.despawn(list[0]);
      for (const off of offs) off();
      offs.length = 0;
      if (hud) hud.dispose();
      if (root.parent) root.parent.remove(root);
    },
  };
  return sys;
}
