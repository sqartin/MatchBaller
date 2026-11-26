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
//              seaLevel, waterColumn(x, z) → sea depth over the terrain (decks ignored), findShore(x, z, outV3) → bool,
//              splash(character, strength, x?, z?), vehicleOver(x, y, z) → bool
//   Animation LOD also skips characters (> 20 m) that game.culling hid as occluded on the previous frame.
//   Distances come from game.lod (core/lod.js) when present: hidden beyond lod.charHideDist(), animation at ~4 Hz
//   (every 16th frame) beyond lod.charFreezeDist().
//   Character  id, preset, look, model, anim (Animator), seat (index | -1), invulnerable (bool), punching (bool),
//              swimMul / climbRate (optional numbers, default 1: swim speed / climb-out speed factors, set by gameplay/fitness.js),
//              punch(kind?) (kind = characterStrikes.js STRIKE id, 0 = the classic right jab),
//              speed (horizontal m/s, relative to a moving platform), mass, lastHitDamage, runOverCount
//              kill(info?)                 immediate death (same events as lethal damage)
//              revive(health?)             dead / downed → gets up again with full (or the given) health
//              lookAt(target|null)         head look target (world Vector3-like, read every frame), null = off
//              setAim(on, pitch)           pitch in radians, + = up; the aim yaw is the face(yaw) lock
//              jump() → bool,  enterVehicle() → bool,  exitVehicle() → bool
//              swimming (bool, state 'swim'), autoSwim (bool, default: every kind but 'player' — while swimming the
//              character steers itself to the nearest shore and ignores move()), climbing (bool), swimTime (s in water),
//              climbHint (height of the climbable edge ahead while swimming: 0 none, −1 too high)
//              seatFit { drop, recline, scale }   how the seated pose was adapted to the cabin (see "Seating")
//   Gear (gameplay/gear*.js — parachute / jetpack / bicycle; this block only): gearMotor { fixed(character, h, body) → bool }
//              takes over the fixed step while set (true = handled; NORMAL phase, alive, on foot, after ragdoll / climb);
//              gearPose (object | null) → anim.in.gear (characterAnimGear.js layer; a seated rider reads vehicle.gearPose);
//              gearMove(out { x, z, speed }, consume?) reads (and with consume clears) the move() intent;
//              resetFall() restarts the fall-damage height from here (soft landings)
//   Events     'character:hitByVehicle' { character, vehicle, speed, runOver }  (speed = closing speed in m/s;
//              runOver = true when a wheel rolled over a downed body, emitted once per vehicle pass)
//              'character:swim' { character, swimming }  (entered / left the water)
//              'character:created' { character }, 'character:removed' { character }
//   Notes      body is null while seated in a vehicle, with setPhysics(false) and once a dead body has settled.
//              position is the feet point (the ground point under the body while ragdolled); group follows it.
//              A passenger reports state 'pose'; the driver 'drive'.
//              Bail-out (exit above 8 m/s) ragdolls every character; the damage for kind 'player' is left to the
//              player module, which applies its own bail-out penalty.
//
// Realistic skins (wave 4, characterSkins.js): every character is dressed asynchronously in a scanned avatar matching
//   its preset / look / outfit (character.skin; the procedural body stays the logical skeleton and the far LOD beyond
//   skins.nearDist(); the player is always near). Baked mocap clips drive idle / walk / run / talk (characterAnim).
//   Without the pack (single-file build, fetch error) everything stays procedural. system.skins = the library,
//   character.redress() re-picks the avatar (setOutfit calls it), stats.skinned = near skins drawn last frame.
// Swimming: a character whose feet go under the sea surface where the water column (world.isSea / groundAt, decks
//   ignored) is deeper than SWIM_DEPTH floats with the head above water (feet SWIM_FEET below the surface), moves at
//   SWIM_SPEED (SWIM_FAST when asked for sprint speed), never takes fall damage on entry (splash fx + 'splash' audio).
//   It stands again where the sea bed comes within reach (beaches) and climbs out automatically onto any edge up to
//   CLIMB_AUTO (2.6 m) above the water that it swims into; higher edges (up to CLIMB_MAX, 4 m) are climbed with jump()
//   or after pushing against them for a moment. A ragdoll that lands in deep water floats and (alive) starts swimming.
// Climbing / mantling (_ledgeScan → _startClimb → _fixedClimb): physics rays find the wall face ahead (a fan of three
//   directions, so a diagonal approach climbs straight up the wall), the edge top, and a free standing spot behind it.
//   Works on every collider: quay walls, promenades, piers / bridge decks, rocks, boat decks (moving platforms: the
//   path follows the boat), test blocks. A railing / bollard on the edge: the nearest gap within ±1.8 m (the swimmer
//   shimmies over during the reach), else it is vaulted. The body follows a scripted path with the collision mask
//   off (never stuck in a wall, no teleport): reach (move to the wall, arms up) → hand over hand up walls higher than
//   CLIMB_REACH above the feet → mantle (pull up, knee onto the edge, stand). On land jump() into a wall 0.55..1.95 m
//   high mantles onto it. character.climbHint = height of the climbable edge ahead while swimming (0 none, −1 too
//   high; the player's "Tırman" prompt). Event 'character:climb' { character, height, land }.
//   Animation (characterAnim.js): treading water / breaststroke / front crawl by speed; a small splash where each hand
//   enters the water (anim.stroke); climbing out plants both hands on the edge (anim.in.climb / in.ledge).
// Vehicle hits: any vehicle contact above KNOCK_SPEED knocks the character down (small bumps: a short fall and a
//   scratch; damage grows with closing speed and vehicle mass). Downed / dead bodies do not collide with vehicles
//   (VEHICLE is filtered out of their mask), so cars roll over them: every wheel that passes over a downed body
//   deals run-over damage (per-wheel edge detection) and gives the car a small suspension jolt.
// Seating: vehicle.seatPosition(i) is the seat cushion; vehicle.seatHeadroom(i) (optional) the free height above it.
//   The seated character sinks into the cushion, reclines and as a last resort scales down so the head stays under
//   the roof; vehicle.hideOccupants (tank) hides the model while seated.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { GRAVITY } from '../core/config.js';
import { clamp, angleDelta, wrapAngle } from '../core/util.js';
import { resolveLook, buildCharacterModel, BONE as B } from './characterModel.js';
import { Animator, POSES } from './characterAnim.js';
import { createSkinLibrary } from './characterSkins.js';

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
const BAIL_SPEED = 8, KNOCK_SPEED = 1.5, FALL_SAFE = 4;
const SWIM_DEPTH = 1.15;         // water column (m) where swimming starts
const SWIM_EXIT = 0.95;          // ...and ends (the sea bed is within reach again)
const SWIM_FEET = 1.3;           // feet below the sea surface while floating
const SWIM_SPEED = 1.8, SWIM_FAST = 2.8, SWIM_ACCEL = 4.5, SWIM_DECEL = 2.5;
const CLIMB_AUTO = 2.6, CLIMB_MAX = 4.0;  // edge height above the sea: climbed on contact / with jump() or after pushing
const CLIMB_REACH = 1.85;        // hands on an edge this high above the feet start the pull-up (higher: hand over hand)
const LADDER_SPEED = 1.05;       // m/s up a wall too high to reach from the water
const MANTLE_LAND_MIN = 0.55, MANTLE_LAND_MAX = 1.95;   // on land: jump() into a wall this high (above the feet) mantles it
const GAP = [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8];       // lateral offsets (m) searched for a gap (railing posts, bollards)
const TAU = Math.PI * 2;
const HEAD_SEATED = 0.92;        // head top above the seat cushion (scale 1, default recline) incl. hair
const HEAD_CLEAR = 0.07;          // incl. ~3 cm the strong recline gives back through the neck / head counter-tilt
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
let _skinNear2 = 1600, _skinned = 0, _skinOn = true; // squared realistic-skin distance (skins.nearDist()), near skins this frame
let _full2 = 625, _half2 = 3600; // (wave 3 perf) full-rate / half-rate animation radii² — 14 m / 40 m on potato + low
let _freeze2 = Infinity; // squared distance beyond which far characters animate at ~4 Hz (game.lod.charFreezeDist())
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
    this._seed = seed;
    this.look = resolveLook(this.preset, seed);
    this.name = o.name || NAMES[this.look.preset] || NAMES.civilian;
    this.model = buildCharacterModel(this.look);
    this.anim = new Animator(this.model, seed);
    this.skin = null; this._skinNear = true; this._disposed = false;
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
    this.swimming = false;
    this.autoSwim = this.kind !== 'player';
    this.swimTime = 0;
    this._climbT = -1; this._climbReq = 0; this._push = 0; this._scanT = 0;
    this._c0 = new THREE.Vector3(); this._c1 = new THREE.Vector3(); this._ledge = new THREE.Vector3();
    this.climbHint = 0;            // height of the climbable edge ahead while swimming (player prompt), 0 = none, -1 = too high
    this._cand = { ox: 0, oz: 0, cx: 0, cz: 1, hands: 0, edge: 0, apex: 0, rail: 0, vault: false, lx: 0, ly: 0, lz: 0, plat: null, lat: 0 };
    this._cl = {
      land: false, vault: false, rail: 0, cw: new THREE.Vector3(), ce: new THREE.Vector3(), face: new THREE.Vector3(), dir: new THREE.Vector3(),
      yM: 0, yPull: 0, yKnee: 0, tR: 0, tL: 0, tM: 1, dur: 1, rungs: 1, plat: null, platY: 0,
      l1: new CANNON.Vec3(), lh: new CANNON.Vec3(), lw: new CANNON.Vec3(), le: new CANNON.Vec3(), lf: new CANNON.Vec3(),
    };
    this._shoreT = 0; this._shoreX = NaN; this._shoreZ = NaN; this._swimStuck = 0;
    this._roVeh = null; this._roMask = 0; this._roEvT = 0;
    this.seatFit = { drop: 0, recline: 0, scale: 1 };
    this._fitT = 9; this._fitRoom = 0;
    this._wet = false; this.lastHitDamage = 0; this.runOverCount = 0;
    this.gearMotor = null; this.gearPose = null;     // gear hooks (gameplay/gear.js), see the header

    const p = o.position;
    let x = 0, y = NaN, z = 0;
    if (Array.isArray(p)) { x = num(p[0]); y = num(p[1], NaN); z = num(p[2]); } else if (p) { x = num(p.x); y = num(p.y, NaN); z = num(p.z); }
    if (y !== y) y = sys.groundAt(x, z);
    this.position.set(x, y, z);
    this._px = x; this._pz = z; this._peakY = y + H0;
    sys.root.add(this.group);
    if (this._physics) this._addBody();
    this._syncGroup();
    this.redress();
  }

  /** (Re)pick the realistic avatar for the current look / outfit (async; procedural until it is loaded). */
  redress() {
    const lib = this.sys.skins;
    if (!lib) return;
    if (lib.clips) this.anim.setClips(lib.clips);
    lib.dress(this).then((ok) => { if (ok && lib.clips && !this._disposed) this.anim.setClips(lib.clips); }).catch(() => {});
  }

  _onSkin(skin) {
    // far LOD (procedural body) in the avatar's colours
    const c = this.sys.skins.avatarColors(skin.spec.body), h = this.sys.skins.avatarColors(skin.spec.head);
    if (c && h) {
      const l = this.look;
      this.model.setColors({ ...l, skin: h.skin, hairColor: h.hair, topColor: c.top, bottomColor: c.bottom, shoeColor: c.shoe, accent: c.top });
    }
    skin.setNear(this._skinNear);
    // dressed while seated: refit the seat to the skin's own crown height
    const v = this.vehicle;
    if (v && this._seatParented && Math.abs(this._crown() - 0.205) > 0.005 && typeof v.seatPosition === 'function') {
      this._fitSeat(v, this.seat);
      v.seatPosition(this.seat, _v1); if (v.group) v.group.worldToLocal(_v1);
      this.group.position.set(_v1.x, _v1.y - this._seatDrop(), _v1.z);
    }
  }

  // --------------------------------------------------------------------------------------------- state
  get state() {
    if (this._phase === DEAD || !this.alive) return this._phase === RAG ? 'ragdoll' : 'dead';
    if (this._phase !== NORMAL) return 'ragdoll';
    if (this.vehicle) return this.seat === 0 ? 'drive' : 'pose';
    if (this.swimming) return 'swim';
    if (!this.onGround) return this.velocity.y > 0.4 ? 'jump' : 'fall';
    if (this._aim) return 'aim';
    if (this.speed > 3.2) return 'run';
    if (this.speed > 0.2) return 'walk';
    return this._pose ? 'pose' : 'idle';
  }

  get punching() { return this.anim.punching; }
  get climbing() { return this._climbT >= 0; }

  // --------------------------------------------------------------------------------------------- commands
  move(dirX, dirZ, speed) {
    dirX = num(dirX); dirZ = num(dirZ); speed = clamp(num(speed), 0, 14);
    const l = Math.hypot(dirX, dirZ);
    if (l < 1e-5 || speed <= 0) { this._mspeed = 0; return; }
    this._mx = dirX / l; this._mz = dirZ / l; this._mspeed = speed;
  }

  face(yaw) { this._face = typeof yaw === 'number' && yaw === yaw ? wrapAngle(yaw) : null; }

  jump() {
    if (this._climbT >= 0) return false;
    if (this.swimming) { if (this.alive && this._phase === NORMAL) { this._climbReq = 0.5; this._scanT = 0; return true; } return false; }
    if (!this.onGround || this._phase !== NORMAL || this.vehicle || this._jumpT > 0 || !this.alive) return false;
    // a low wall right ahead (0.55..1.95 m): mantle onto it instead of jumping
    if (this.body && this.sys.physics) {
      let dx = this._mx, dz = this._mz;
      if (!(this._mspeed > 0.3)) { dx = Math.sin(this.yaw); dz = Math.cos(this.yaw); }
      if (this._ledgeScan(this.body, dx, dz, true) > 0) { this._startClimb(this.body, true); return true; }
    }
    if (this.body) this.body.velocity.y = JUMP_V + this._pvy; else this.velocity.y = JUMP_V;
    this._jumpT = 0.2;
    this.onGround = false;
    this._peakY = this.position.y + H0;
    this.sys.sound('jump', this, 0.7);
    return true;
  }

  setPose(name) { this._pose = name && POSES.indexOf(name) >= 0 ? name : null; }
  setAim(on, pitch = 0) { this._aim = !!on && !this.swimming; this._aimPitch = clamp(num(pitch), -1.3, 1.3); }
  recoil() { this.anim.recoil(1); }
  punch(kind = 0) { if (this._phase === NORMAL && this.alive) { this.anim.punch(kind); return true; } return false; }   // kind: characterStrikes.js STRIKE
  lookAt(target) { this._look = target || null; }

  // ---- gear hooks (gameplay/gear.js: parachute / jetpack) ----
  gearMove(out, consume) { out.x = this._mx; out.z = this._mz; out.speed = this._mspeed; if (consume) this._mspeed = 0; return out; }
  resetFall() { this._peakY = this.body ? this.body.position.y : this.position.y + H0; this._jumpT = 0; }

  _bone(bone, out, up, fwd) {
    bone.updateWorldMatrix(true, false);
    const e = bone.matrixWorld.elements;
    return out.set(e[12] + e[4] * up + e[8] * fwd, e[13] + e[5] * up + e[9] * fwd, e[14] + e[6] * up + e[10] * fwd);
  }
  /** Point (x, y, z) in a procedural bone's frame → world. */
  _bonePt(bone, x, y, z, out) {
    bone.updateWorldMatrix(true, false);
    return out.set(x, y, z).applyMatrix4(bone.matrixWorld);
  }
  head(out = new THREE.Vector3()) {
    const s = this.skin, o = s && s.near ? s.headO : null;
    return o ? this._bonePt(this.model.bones[B.HEAD], o.x, o.y + 0.1, o.z, out) : this._bone(this.model.bones[B.HEAD], out, 0.1, 0);
  }
  chest(out = new THREE.Vector3()) {
    const s = this.skin, o = s && s.near ? s.chestO : null;
    return o ? this._bonePt(this.model.bones[B.CHEST], o.x, o.y + 0.08, o.z, out) : this._bone(this.model.bones[B.CHEST], out, 0.08, 0);
  }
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
    if (this._climbT >= 0) this._endClimb(b);
    if (this.swimming) this._setSwim(false);
    if (this._phase !== RAG) {
      if (this._phase === GETUP) this._syncGroup();
      b.fixedRotation = false;
      b.angularDamping = 0.3; b.linearDamping = 0.03;
      b.updateMassProperties();
      this._phase = RAG;
      this._lie = 0; this._ragGy = NaN;
      this._roVeh = null; this._roMask = 0; this._wet = false;
      this._setMask();                     // a body on the ground is no wall for cars: they roll over it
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
    if (this._climbT >= 0) this._endClimb(this.body);
    if (this.swimming) this._setSwim(false);
    this._removeBody();
    this.vehicle = vehicle; this.seat = seat;
    this._fitSeat(vehicle, seat);
    this._mspeed = 0; this.onGround = true; this.speed = 0;
    this.velocity.set(0, 0, 0);
    const vg = vehicle.group;
    this._seatParented = !!(vg && vg.isObject3D && typeof vehicle.seatPosition === 'function');
    if (this._seatParented) {
      vg.updateWorldMatrix(true, false);
      vehicle.seatPosition(seat, _v1);
      vg.worldToLocal(_v1);
      vg.add(this.group);
      this.group.position.set(_v1.x, _v1.y - this._seatDrop(), _v1.z);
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
    this._fitSeat(null, -1);
  }

  /** Hips → group origin offset while seated (sinks into the cushion when the cabin is low). */
  _seatDrop() { const f = this.seatFit; return SEAT_DROP * (this.look.scale || 1) * f.scale + f.drop; }

  /**
   * Adapt the seated pose to the cabin: the head (HEAD_SEATED above the cushion at scale 1) must stay HEAD_CLEAR under
   * the roof lining. First sink into the cushion (≤ 12 cm), then recline (≤ 0.4 rad), then scale down (≥ 0.8);
   * _seatFeedback() then corrects drop / scale from the real posed head.
   */
  _fitSeat(v, seat) {
    const f = this.seatFit, I = this.anim.in, mg = this.model.group;
    f.drop = 0; f.recline = 0; f.scale = 1;
    I.recline = 0;
    mg.scale.setScalar(1);
    mg.visible = true;
    if (!v) return;
    this._fitT = 9;
    if (v.hideOccupants) { mg.visible = false; return; }
    const room = typeof v.seatHeadroom === 'function' ? num(v.seatHeadroom(seat), NaN) : NaN;
    if (!(room > 0)) return;
    const s = this.look.scale || 1, cosR = Math.cos(0.2);
    const headUp = HEAD_SEATED + this._crown() - 0.205;     // realistic skins: their own crown height (hair / caps)
    let over = headUp * s + HEAD_CLEAR - room;
    if (over <= 0) return;
    f.drop = Math.min(0.12, over); over -= f.drop;
    if (over > 0) {
      // the spine (0.82 m to the crown) pivots at the hips: cos(0.2 + r) · 0.82 s
      const want = clamp((0.82 * s * cosR - over) / (0.82 * s), 0.55, 1);
      f.recline = clamp(Math.acos(want) - 0.2, 0, 0.4);
      over -= 0.82 * s * (cosR - Math.cos(0.2 + f.recline));
    }
    if (over > 0.002) f.scale = clamp(1 - over / (headUp * s), 0.8, 1);
    I.recline = f.recline;
    mg.scale.setScalar(f.scale);
    this._fitT = 0; this._fitRoom = room;
  }

  /**
   * Refines the fit from the real posed skeleton once the seated pose has blended in: the crown (head bone + 0.205 m,
   * in vehicle space) must stay 3 cm under the roof lining. Runs for ~1 s after sitting down (animated frames only).
   */
  /** Head joint → crown (m, model scale 1): the realistic skin's own, else the procedural head's. */
  _crown() { return this.skin && this.skin.crown > 0 ? this.skin.crown : 0.205; }

  _seatFeedback(v) {
    const vg = v.group, f = this.seatFit, mg = this.model.group;
    if (!this._seatParented || !vg || typeof v.seatPosition !== 'function') return;
    const hb = this.model.bones[B.HEAD];
    hb.updateWorldMatrix(true, false);
    const e = hb.matrixWorld.elements, cu = this._crown();
    _v1.set(e[12] + e[4] * cu, e[13] + e[5] * cu, e[14] + e[6] * cu);
    vg.worldToLocal(_v1);
    v.seatPosition(this.seat, _v2); vg.worldToLocal(_v2);
    const err = _v1.y - (_v2.y + this._fitRoom - 0.03);
    if (err > 0.004) {
      const d = Math.min(err, 0.14 - f.drop);
      if (d > 0) f.drop += d;
      if (err - Math.max(0, d) > 0.004) f.scale = Math.max(0.76, f.scale - (err - Math.max(0, d)) / 0.9);
    } else if (err < -0.03 && f.scale < 1) f.scale = Math.min(1, f.scale - err * 0.5 / 0.9);
    else return;
    mg.scale.setScalar(f.scale);
    this.group.position.y = _v2.y - this._seatDrop();
  }

  _syncSeat() {
    const v = this.vehicle;
    this.yaw = num(v.yaw, this.yaw);
    if (typeof v.seatPosition === 'function') {
      v.seatPosition(this.seat, _v3);
      if (_v3.x === _v3.x && _v3.y === _v3.y && _v3.z === _v3.z) { _v3.y -= this._seatDrop(); this.position.copy(_v3); }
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
    if (this._climbT >= 0) this._endClimb(this.body);
    if (this.swimming) this._setSwim(false);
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
    this.body = b;
    this._setMask();
    phys.addBody(b, { entity: this });
    phys.setPose(b, this.position.x, this.position.y + H0, this.position.z, b.quaternion);
    b.velocity.set(this.velocity.x, this.velocity.y, this.velocity.z);
    this.body = b;
  }

  /** Collision mask for the current phase: downed / dead bodies ignore vehicles, a climbing body ignores everything. */
  _setMask() {
    const b = this.body, phys = this.sys.physics;
    if (!b || !phys) return;
    const full = phys.masks.CHARACTER;
    b.collisionFilterMask = this._climbT >= 0 ? 0 : this._phase === RAG || this._phase === DEAD || !this.alive ? full & ~phys.groups.VEHICLE : full;
  }

  _removeBody() {
    if (!this.body) return;
    this.sys.physics.removeBody(this.body);
    this.body = null;
  }

  _onCollide(info) {
    const o = info.other, b = this.body;
    if (!o || !b || this._hitCd > 0 || this._phase === DEAD || this._phase === RAG) return;
    if (!(o.collisionFilterGroup & this.sys.physics.groups.VEHICLE)) return;
    const ov = o.velocity, bv = b.velocity;
    const vs = Math.hypot(ov.x, ov.y, ov.z);
    const rel = Math.hypot(ov.x - bv.x, ov.y - bv.y, ov.z - bv.z);
    if (vs < 1.2 || rel < KNOCK_SPEED || rel < this._pend) return;
    // the vehicle must be moving towards the character (a car driving away under a jumper is not a hit)
    if (ov.x * (b.position.x - o.position.x) + ov.z * (b.position.z - o.position.z) < 0) return;
    this._pend = rel; this._pendBody = o; this._pendEntity = info.otherEntity || null;
  }

  /** Applied outside the physics step. */
  _vehicleHit() {
    const rel = this._pend, o = this._pendBody, ent = this._pendEntity;
    this._pend = 0; this._pendBody = null; this._pendEntity = null;
    if (!this.body || this._phase === DEAD || !o) return;
    this._hitCd = 0.55;
    const ov = o.velocity, l = Math.hypot(ov.x, ov.z) || 1;
    const sys = this.sys, hit = sys.hitInfo;
    hit.source = ent && ent.driver ? ent.driver : ent;
    hit.direction.set(ov.x / l, 0, ov.z / l);
    hit.point.copy(this.position); hit.point.y += 0.8;
    hit.runOver = false;
    sys.game.events.emit('character:hitByVehicle', { character: this, vehicle: ent, speed: rel, runOver: false });
    // small bumps: a stumble and a scratch; real hits: damage by closing speed and vehicle mass
    const dmg = rel < 3 ? 0.5 + (rel - KNOCK_SPEED) : Math.pow(rel - 2.6, 1.15) * 6 * sys.massFactor(ent, o);
    this.lastHitDamage = dmg;
    if (this.alive) this.takeDamage(dmg, hit);
    const bv = this.body.velocity, soft = clamp((rel - KNOCK_SPEED) / 4, 0, 1);
    const push = 0.45 + 0.45 * soft;
    _v4.set((ov.x * push - bv.x * soft) * MASS, (0.4 + 1.2 * soft + rel * 0.16 * soft) * MASS, (ov.z * push - bv.z * soft) * MASS);
    this.ragdoll(_v4, rel < 3 ? 1.1 : 2.2 + Math.min(2, rel * 0.08));
    sys.sound('punch', this, clamp(rel / 12, 0.3, 1));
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
      let gy = this.sys.floorAt(b.position.x, b.position.y + 0.4, b.position.z, null);
      const sea = this.sys.seaLevel;
      if (this.alive && this.sys.waterColumn(b.position.x, b.position.z) > SWIM_DEPTH && gy < sea - SWIM_EXIT) { gy = sea - SWIM_FEET; this._setSwim(true); }
      this.sys.physics.setPose(b, b.position.x, gy + H0, b.position.z, b.quaternion);
      this.position.set(b.position.x, gy, b.position.z);
      this._setMask();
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
    if (this._climbT >= 0) { this._fixedClimb(h, b); return; }
    if (this.gearMotor && this._phase === NORMAL && this.alive && this.gearMotor.fixed(this, h, b)) { this._px = p.x; this._pz = p.z; return; }   // gear.js
    if (this._phase === NORMAL) {
      const col = sys.waterColumn(p.x, p.z);
      if (this.swimming) {
        if (col >= SWIM_EXIT) { this._fixedSwim(h, b); return; }
        this._setSwim(false);                                   // the sea bed is within reach again: wade out
      } else if (col > SWIM_DEPTH && p.y - H0 < sys.seaLevel - 0.7) {
        this._setSwim(true, Math.max(0, -v.y));
        this._fixedSwim(h, b);
        return;
      }
    }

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
    const sea = sys.seaLevel;
    if (p.y < sea + 0.25 && sys.waterColumn(p.x, p.z) > SWIM_DEPTH) {
      // deep water: buoyancy + drag; the living start swimming, the dead float
      const k = Math.exp(-2.2 * h), ka = Math.exp(-3 * h);
      v.x *= k; v.z *= k; w.x *= ka; w.y *= ka; w.z *= ka;
      v.y += (GRAVITY + (sea - 0.3 - p.y) * 10) * h; v.y *= Math.exp(-2.5 * h);
      if (!this._wet) { this._wet = true; sys.splash(this, Math.max(2, Math.abs(v.y) * 2)); }
      if (this.alive && this._ragT > 0.75) { this._stand(); return; }
      if (!this.alive && this._ragT > 2.5 && Math.abs(v.y) < 0.4) this._settle = true;
      this._px = p.x; this._pz = p.z;
      return;
    }
    const sp = Math.hypot(v.x, v.y, v.z), ws = Math.hypot(w.x, w.y, w.z);
    const calm = near && sp < 0.7 && ws < 1.4;
    if (this.alive) {
      // never stand up inside a car that stopped on top of the body
      if (((this._ragT > this._ragDur && calm) || this._ragT > this._ragDur + 3.5) && !sys.vehicleOver(p.x, p.y, p.z)) this._startGetup();
    } else if ((this._ragT > 1.0 && calm) || this._ragT > 7) this._settle = true;
    this._px = p.x; this._pz = p.z;
  }

  _fixedKinematic(h) {
    const pos = this.position, v = this.velocity, sys = this.sys;
    const live = this._phase === NORMAL && this.alive;
    const col = live ? sys.waterColumn(pos.x, pos.z) : 0;
    if (col > (this.swimming ? SWIM_EXIT : SWIM_DEPTH) && (this.swimming || pos.y < sys.seaLevel)) {
      // far LOD (no body): float at the surface and paddle (to the shore unless controlled)
      if (!this.swimming) this._setSwim(true, 0);
      this.swimTime += h;
      const want = this._swimSteer(h, pos, live);
      v.x += (this._mx * want - v.x) * Math.min(1, SWIM_ACCEL * h); v.z += (this._mz * want - v.z) * Math.min(1, SWIM_ACCEL * h);
      pos.x += v.x * h; pos.z += v.z * h; pos.y = sys.seaLevel - SWIM_FEET; v.y = 0;
      this._pvx = this._pvy = this._pvz = 0;
      return;
    }
    if (this.swimming) this._setSwim(false);
    const want = live ? this._mspeed : 0;
    let dvx = this._mx * want - v.x, dvz = this._mz * want - v.z;
    const dl = Math.hypot(dvx, dvz), maxDv = (this.onGround ? (want > 0.01 ? ACCEL : DECEL) : AIR_ACCEL) * h;
    if (dl > maxDv) { const s = maxDv / dl; dvx *= s; dvz *= s; }
    v.x += dvx; v.z += dvz;
    pos.x += v.x * h; pos.z += v.z * h;
    const gy = sys.groundAt(pos.x, pos.z);
    if (this._jumpT > 0) this._jumpT -= h;
    if (!this.onGround || v.y > 0) {
      v.y -= GRAVITY * h; pos.y += v.y * h;
      if (pos.y <= gy && v.y <= 0) { this.anim.land(-v.y); pos.y = gy; v.y = 0; this.onGround = true; } else this.onGround = false;
    } else { pos.y = gy; v.y = 0; }
    this._pvx = this._pvy = this._pvz = 0;
  }

  // --------------------------------------------------------------------------------------------- swimming
  _setSwim(on, impact = 0) {
    on = !!on;
    if (on === this.swimming) return;
    this.swimming = on;
    this.anim.in.swim = on;
    this._push = 0; this._climbReq = 0; this._scanT = 0.15; this._swimStuck = 0; this.climbHint = 0;
    if (on) {
      this.swimTime = 0; this._shoreT = 0; this._shoreX = NaN;
      this.onGround = false; this._jumpT = 0; this._aim = false;
      this.sys.splash(this, 1.5 + impact * 1.5);
    } else {
      this._peakY = this.position.y + H0;            // leaving the water never counts as a fall
    }
    this._wet = false;
    this.sys.game.events.emit('character:swim', { character: this, swimming: on });
  }

  /** Desired swim speed for this step; steers autoSwim characters to the shore (writes _mx/_mz). */
  _swimSteer(h, pos, live) {
    if (!live) return 0;
    let want = this._mspeed;
    if (this.autoSwim) {
      this._shoreT -= h;
      if (this._shoreT <= 0) {
        this._shoreT = 4;
        if (this.sys.findShore(pos.x, pos.z, _s1)) { this._shoreX = _s1.x; this._shoreZ = _s1.z; } else this._shoreX = NaN;
      }
      if (this._shoreX === this._shoreX) {
        const dx = this._shoreX - pos.x, dz = this._shoreZ - pos.z, l = Math.hypot(dx, dz) || 1;
        this._mx = dx / l; this._mz = dz / l; this._mspeed = want = SWIM_SPEED;
        this._face = null;
      } else want = 0;
    }
    if (want <= 0.05) return 0;
    return (want >= SPRINT * 0.9 ? SWIM_FAST : Math.min(want, SWIM_SPEED)) * (this.swimMul > 0 ? this.swimMul : 1);   // swimMul: gameplay/fitness.js (swim skill)
  }

  _fixedSwim(h, b) {
    const p = b.position, v = b.velocity, sys = this.sys, sea = sys.seaLevel;
    const live = this._phase === NORMAL && this.alive;
    this.swimTime += h;
    if (this._climbReq > 0) this._climbReq -= h;
    const want = this._swimSteer(h, p, live);
    let dvx = this._mx * want - v.x, dvz = this._mz * want - v.z;
    const dl = Math.hypot(dvx, dvz), maxDv = (want > 0.05 ? SWIM_ACCEL : SWIM_DECEL) * h;
    if (dl > maxDv) { const s = maxDv / dl; dvx *= s; dvz *= s; }
    v.x += dvx; v.z += dvz;
    // float: a soft spring towards the swimming height with a gentle bob (gravity cancelled)
    const ty = sea - SWIM_FEET + H0 + 0.035 * Math.sin(this.swimTime * 2.1 + this.id);
    const vy = clamp((ty - p.y) * 3.2, -2.4, 1.8);
    v.y += (vy - v.y) * (1 - Math.exp(-7 * h));
    v.y += GRAVITY * h;
    this.onGround = false;
    this._pvx = this._pvy = this._pvz = 0;
    this._peakY = p.y;
    // pushing against something (a quay wall): counts towards climbing higher edges
    const sp = Math.hypot(v.x, v.z);
    if (want > 0.3 && sp < want * 0.35) this._push += h; else this._push = Math.max(0, this._push - h * 2);
    const intent = want > 0.3 || this._climbReq > 0;
    if (live && (intent || this.kind === 'player')) {
      // edge scan (the player also scans while idle, for the "Tırman" prompt)
      this._scanT -= h;
      if (this._scanT <= 0) {
        this._scanT = intent ? 0.1 : 0.2;
        let dx = this._mx, dz = this._mz;
        if (!(want > 0.3)) { dx = Math.sin(this.yaw); dz = Math.cos(this.yaw); }
        const hgt = sys.ray(p.x, sea + 3.3, p.z, p.x, sea + 0.05, p.z, b) ? 0 : this._ledgeScan(b, dx, dz, false);   // not under a deck
        this.climbHint = hgt;
        if (hgt > 0 && intent && hgt <= (this._climbReq > 0 || this._push > 0.8 ? CLIMB_MAX : CLIMB_AUTO)) { this._climbReq = 0; this._startClimb(b, false); return; }
      }
    } else this.climbHint = 0;
    // an AI swimmer that cannot reach its shore for a long time is put on it (never stuck in the water)
    if (this.autoSwim && live) {
      this._swimStuck = sp < 0.3 ? this._swimStuck + h : Math.max(0, this._swimStuck - h);
      if ((this._swimStuck > 12 || this.swimTime > 120) && this._shoreX === this._shoreX) this.teleport(this._shoreX, NaN, this._shoreZ, this.yaw);
    }
    this._px = p.x; this._pz = p.z;
  }

  // --------------------------------------------------------------------------------------------- climbing / mantling
  /**
   * Looks for a climbable edge in direction (dx, dz): a wall face within reach, a flat top on it, and a free standing
   * spot just behind the edge (railings / bollards on the edge: a gap beside them, else vaulted over). land = mantle
   * from the ground (low walls). Returns the edge height (above the sea; on land above the feet) and keeps the plan in
   * this._cand, 0 = nothing climbable, -1 = an edge that is too high.
   */
  _ledgeScan(b, dx, dz, land) {
    const sys = this.sys, p = b.position, fy = p.y - H0;
    const reach = land ? 0.95 : 1.3;
    let found = false, best = 9, fx = 0, fz = 0, nx = 0, nz = 0;
    // 1. the wall face: a fan of three directions, a few heights (the first height that hits per direction)
    for (let a = 0; a < 3 && !(found && a === 1); a++) {
      const ang = a === 0 ? 0 : a === 1 ? 0.5 : -0.5, c = Math.cos(ang), s = Math.sin(ang);
      const ux = dx * c + dz * s, uz = -dx * s + dz * c;
      for (let k = 0; k < 3; k++) {
        const y = fy + (land ? (k === 0 ? 0.45 : k === 1 ? 1.0 : 1.5) : (k === 0 ? 1.2 : k === 1 ? 0.7 : 1.75));
        const hit = sys.ray(p.x, y, p.z, p.x + ux * reach, y, p.z + uz * reach, b);
        if (!hit || Math.abs(hit.normal.y) > 0.55) continue;
        if (hit.distance < best) { best = hit.distance; fx = hit.point.x; fz = hit.point.z; nx = hit.normal.x; nz = hit.normal.z; found = true; }
        break;
      }
    }
    if (!found) return 0;
    const nl = Math.hypot(nx, nz);
    if (nl < 0.3) return 0;
    const cx = -nx / nl, cz = -nz / nl;
    if (cx * dx + cz * dz < 0.3) return 0;                       // a wall we only brush along
    // 2. straight up first; else the nearest gap along the edge (railing posts, bollards, benches)
    const tx = -cz, tz = cx, faceY = fy + (land ? 0.45 : 1.2);
    let high = false;
    for (let g = 0; g < GAP.length; g++) {
      let ox = fx, oz = fz;
      if (g > 0) {
        if (land) break;                                           // on land: straight ahead only
        const qx = fx + tx * GAP[g], qz = fz + tz * GAP[g];
        const hit = sys.ray(qx - cx * 0.9, faceY, qz - cz * 0.9, qx + cx * 0.4, faceY, qz + cz * 0.4, b);
        if (!hit || Math.abs(hit.normal.y) > 0.55) continue;
        ox = hit.point.x; oz = hit.point.z;
      }
      const r = this._ledgeAt(b, ox, oz, cx, cz, fy, land);
      if (r > 0) { this._cand.lat = GAP[g]; return r; }
      if (r < 0) high = true;
      if (r < 0 && g === 0) return -1;
    }
    return high ? -1 : 0;
  }

  /** One edge position (face point ox, oz; climb direction cx, cz). See _ledgeScan for the result. */
  _ledgeAt(b, ox, oz, cx, cz, fy, land) {
    const sys = this.sys, sea = sys.seaLevel, ref = land ? fy : sea;
    const maxTop = ref + (land ? MANTLE_LAND_MAX : CLIMB_MAX);
    // a wall still standing above the highest edge we could ever climb
    if (sys.ray(ox - cx * 0.6, maxTop + 0.15, oz - cz * 0.6, ox + cx * 0.3, maxTop + 0.15, oz + cz * 0.3, b)) return -1;
    // what stands right behind the face (edge top, or railing / bollard tops on it) — rays from above
    let s0 = NaN, lo = Infinity, obst = -Infinity, plat = null;
    for (let k = 0; k < 3; k++) {
      const d = k === 0 ? 0.07 : k === 1 ? 0.22 : 0.4;
      const hit = sys.ray(ox + cx * d, maxTop + 0.4, oz + cz * d, ox + cx * d, fy + 0.25, oz + cz * d, b);
      if (!hit) { if (k === 0) return -1; continue; }              // started inside something taller
      if (k === 0) { if (hit.normal.y < 0.5) return 0; s0 = hit.point.y; plat = hit.body; }
      if (hit.point.y > obst) obst = hit.point.y;
      if (hit.point.y < lo) lo = hit.point.y;
    }
    if (!(s0 === s0) || obst - ref < (land ? MANTLE_LAND_MIN : 0.12)) return 0;
    // the outer face just under the top (a coping / slab that overhangs the wall below)
    { const y = s0 - 0.12, hit = sys.ray(ox - cx * 1.0, y, oz - cz * 1.0, ox + cx * 0.05, y, oz + cz * 0.05, b);
      if (hit && Math.abs(hit.normal.y) < 0.55) { ox = hit.point.x; oz = hit.point.z; } }
    // the standing spot behind the edge
    let ly = NaN, lx = 0, lz = 0;
    for (let k = 0; k < 4; k++) {
      const d = k === 0 ? 0.55 : k === 1 ? 0.8 : k === 2 ? 1.1 : 1.45;
      const x = ox + cx * d, z = oz + cz * d;
      const hit = sys.ray(x, obst + 2.1, z, x, lo - 1.0, z, b);
      if (!hit || hit.normal.y < 0.7) continue;
      const y = hit.point.y;
      if (y > lo + 0.45 || y < lo - 0.6) continue;
      if (!this._standFree(b, x, y, z, cx, cz)) continue;
      ly = y; lx = x; lz = z;
      if (!plat || plat.type === CANNON.Body.STATIC) plat = hit.body;
      break;
    }
    if (!(ly === ly)) return 0;
    const edge = s0 > ly + 0.3 ? Math.max(lo, ly) : s0;          // a railing right on the edge: the deck is the edge
    if (edge - ref < (land ? MANTLE_LAND_MIN : 0.12) && ly - ref < (land ? MANTLE_LAND_MIN : 0.12)) return 0;
    const vault = obst - Math.max(edge, ly) > 0.3;
    if (vault && obst - ly > 1.45) return 0;                       // a wall behind the edge, not a railing
    const hands = edge, apex = Math.max(vault ? obst : edge, ly);
    if (apex > maxTop) return -1;
    // the way over the edge (no wall / sign at body height) and no overhang above the climber
    const py = (vault ? obst : apex) + 0.55;
    if (sys.ray(ox - cx * 0.25, py, oz - cz * 0.25, lx + cx * 0.3, py, lz + cz * 0.3, b)) return 0;
    if (sys.ray(ox - cx * 0.4, fy + 1.0, oz - cz * 0.4, ox - cx * 0.4, apex + 1.9, oz - cz * 0.4, b)) return 0;
    const C = this._cand;
    C.ox = ox; C.oz = oz; C.cx = cx; C.cz = cz; C.hands = hands; C.edge = edge; C.apex = apex; C.vault = vault; C.rail = obst;
    C.lx = lx; C.ly = ly; C.lz = lz; C.plat = plat && plat.type !== CANNON.Body.STATIC ? plat : null;
    return apex - ref;
  }

  /** Room for a standing character at feet point (x, y, z) entered along (cx, cz). */
  _standFree(b, x, y, z, cx, cz) {
    const sys = this.sys, tx = -cz * 0.3, tz = cx * 0.3;
    if (sys.ray(x, y + 0.2, z, x, y + 1.8, z, b)) return false;
    for (let k = 0; k < 2; k++) {
      const yy = y + (k === 0 ? 0.5 : 1.35);
      if (sys.ray(x - tx, yy, z - tz, x + tx, yy, z + tz, b) || sys.ray(x + tx, yy, z + tz, x - tx, yy, z - tz, b)) return false;
      if (sys.ray(x - cx * 0.1, yy, z - cz * 0.1, x + cx * 0.32, yy, z + cz * 0.32, b)) return false;
    }
    return true;
  }

  /** Start the climb planned by the last successful _ledgeScan (this._cand). */
  _startClimb(b, land) {
    const C = this._cand, P = this._cl, p = b.position, fy = p.y - H0;
    P.land = land; P.vault = C.vault;
    this._c0.set(p.x, fy, p.z);
    const off = land ? 0.38 : 0.36;
    P.cw.set(C.ox - C.cx * off, 0, C.oz - C.cz * off);
    P.ce.set(C.ox + C.cx * 0.1, 0, C.oz + C.cz * 0.1);
    this._c1.set(C.lx, C.ly, C.lz);
    this._ledge.set(C.ox + C.cx * 0.07, C.hands, C.oz + C.cz * 0.07);
    P.rail = C.vault ? C.rail - C.hands : 0;                        // railing top above the hands (vault)
    P.face.set(C.ox, C.edge, C.oz);
    P.dir.set(C.cx, 0, C.cz);
    P.yM = Math.max(fy, C.hands - CLIMB_REACH);
    P.yPull = Math.max(P.yM, C.hands - (land ? 0.85 : 1.0));
    P.yKnee = Math.max(P.yPull, C.apex - (C.vault ? 0.2 : 0.42));
    const lat = Math.hypot(P.cw.x - p.x, P.cw.z - p.z);
    P.tR = land ? 0.14 + lat * 0.3 : 0.26 + Math.max(0, lat - 0.3) * 0.4;
    const rise = P.yM - fy;
    P.tL = rise > 0.05 ? rise / LADDER_SPEED : 0;
    P.rungs = Math.max(1, Math.round(rise / 0.5));
    P.tM = (land ? 0.72 : 0.92) + 0.14 * clamp((C.hands - P.yM) / 1.8, 0, 1) + (C.vault ? 0.3 : 0);
    P.dur = P.tR + P.tL + P.tM;
    // a moving platform (boat deck): keep the plan in its frame
    P.plat = C.plat;
    if (P.plat) {
      const q = P.plat, toL = (v, out, y) => { _cp.set(v.x, y === undefined ? v.y : y, v.z); q.pointToLocalFrame(_cp, out); };
      toL(this._c1, P.l1); toL(this._ledge, P.lh); toL(P.cw, P.lw, 0); toL(P.ce, P.le, 0); toL(P.face, P.lf);
      P.platY = q.position.y;
    }
    this._climbT = 0;
    this.climbHint = 0;
    this.yaw = Math.atan2(C.cx, C.cz); this._prevYaw = this.yaw; this._face = null;
    b.velocity.set(0, 0, 0);
    this._setMask();
    this.anim.in.swim = false;
    if (!land) this.sys.splash(this, 1.2);
    this.sys.game.events.emit('character:climb', { character: this, height: C.apex - (land ? fy : this.sys.seaLevel), land });
  }

  /** Feet position along the climb path at time t (written to out). */
  _climbPose(t, out) {
    const P = this._cl, c0 = this._c0, c1 = this._c1, cw = P.cw, ce = P.ce;
    if (t < P.tR) {
      const u = sstep(0, 1, t / P.tR);
      out.set(c0.x + (cw.x - c0.x) * u, c0.y + (P.land ? 0 : 0.06 * Math.sin(Math.PI * u)), c0.z + (cw.z - c0.z) * u);
      return out;
    }
    t -= P.tR;
    if (t < P.tL) {
      // hand over hand: each re-grip surges the body up by one rung
      const u = t / P.tL, n = P.rungs, e = u - Math.sin(TAU * n * u) / (TAU * n);
      out.set(cw.x, c0.y + (P.yM - c0.y) * e, cw.z);
      return out;
    }
    const m = clamp((t - P.tL) / P.tM, 0, 1);
    if (m < 0.42) { out.set(cw.x, P.yM + (P.yPull - P.yM) * sstep(0, 0.42, m), cw.z); return out; }
    if (m < 0.72) {
      const u = sstep(0.42, 0.72, m), f = sstep(0.5, 0.72, m);
      out.set(cw.x + (ce.x - cw.x) * f, P.yPull + (P.yKnee - P.yPull) * u, cw.z + (ce.z - cw.z) * f);
      return out;
    }
    const u = sstep(0.72, 1, m);
    out.set(ce.x + (c1.x - ce.x) * u, P.yKnee + (c1.y - P.yKnee) * (P.vault ? u : sstep(0.72, 0.9, m)), ce.z + (c1.z - ce.z) * u);
    return out;
  }

  _fixedClimb(h, b) {
    const P = this._cl;
    this._climbT += h * (this.climbRate > 0 ? this.climbRate : 1);   // climbRate: gameplay/fitness.js (body fat)
    if (P.plat) {
      const q = P.plat;
      if (!q.world) P.plat = null;                                  // the boat is gone: finish where we are
      else {
        const toW = (l, out, keepY) => { q.pointToWorldFrame(l, _cp); out.set(_cp.x, keepY ? out.y : _cp.y, _cp.z); };
        toW(P.l1, this._c1); toW(P.lh, this._ledge); toW(P.lf, P.face); toW(P.lw, P.cw, true); toW(P.le, P.ce, true);
        const dy = q.position.y - P.platY; P.platY = q.position.y;
        this._c0.y += dy; P.yM += dy; P.yPull += dy; P.yKnee += dy;
      }
    }
    this._climbPose(this._climbT, _v3);
    this.sys.physics.setPose(b, _v3.x, _v3.y + H0, _v3.z, b.quaternion);
    if (P.plat) { _cp.set(_v3.x, _v3.y, _v3.z); P.plat.getVelocityAtWorldPoint(_cp, _cv); b.velocity.set(_cv.x, _cv.y, _cv.z); } else b.velocity.set(0, 0, 0);
    this._px = _v3.x; this._pz = _v3.z;
    if (this._climbT >= P.dur) this._endClimb(b);
  }

  _endClimb(b) {
    if (this._climbT < 0) return;
    this._climbT = -1;
    if (b && this._c1.x === this._c1.x) this.sys.physics.setPose(b, this._c1.x, this._c1.y + H0, this._c1.z, b.quaternion);
    if (this.swimming) this._setSwim(false);
    this.onGround = true;
    this._peakY = this._c1.y + H0;
    this._cl.plat = null;
    const I = this.anim.in; I.getup = -1; I.crouch = 0; I.climb = -1; I.ledge = null;
    this._setMask();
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
        if (this._climbT >= 0) target = null;                      // climbing: facing the wall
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
    if (this.skin) {
      // realistic skin near, procedural body far (hysteresis ±10 %)
      const near = _skinOn && (this.kind === 'player' || d2 < _skinNear2 * (this._skinNear ? 1.21 : 1));
      if (near !== this._skinNear) { this._skinNear = near; this.skin.setNear(near); }
      if (near) _skinned++;
    }
    if (this._phase === DEAD && this._deadT > 1.6) return false;           // settled corpse: pose is final
    _sphere.center.set(this.position.x, this.position.y + 0.9, this.position.z); _sphere.radius = 1.5;
    if (!_frustum.intersectsSphere(_sphere) || (_cull && d2 > 400 && _cull.isOccluded(this.group))) { if (this._adt > 0.25) { this._adt = 0.25; this._adist = 0; } return false; }
    const every = (d2 < _full2 || this.kind === 'player') ? 1 : d2 < _half2 ? 2 : d2 < _freeze2 ? 4 : 16;
    if (every > 1 && (frame + this.id) % every !== 0) return false;

    const adt = Math.min(this._adt, 0.12);
    I.speed = this.speed;
    I.dist = seatedOrDown ? 0 : this._adist;
    I.moveRel = this.speed > 0.25 ? Math.atan2(rvx * cy - rvz * sy, fwd) : 0;
    I.turnRate = adt > 0 ? clamp(angleDelta(this._prevYaw, this.yaw) / adt, -12, 12) : 0;
    I.accel = adt > 0 ? clamp((fwd - this._prevFwd) / adt, -40, 40) : 0;
    I.onGround = this.onGround || !!v;
    I.swim = this.swimming && this._climbT < 0 && this._phase === NORMAL;
    I.climb = -1; I.ledge = null;
    if (this._climbT >= 0) {
      const P = this._cl, t = this._climbT;
      I.onGround = true; I.climb = clamp(t / P.dur, 0, 0.999); I.ledge = this._ledge; I.climbFace = P.face;
      I.climbVault = P.vault; I.climbLand = P.land; I.climbRail = P.rail;
      if (t < P.tR) { I.climbStage = 0; I.climbU = t / P.tR; } else if (t < P.tR + P.tL) { I.climbStage = 1; I.climbU = (t - P.tR) / P.tL; I.climbRungs = P.rungs; } else { I.climbStage = 2; I.climbU = clamp((t - P.tR - P.tL) / P.tM, 0, 1); }
    }
    I.vy = this.velocity.y - this._pvy;
    I.ragdoll = this._phase === RAG;
    I.dead = !this.alive;
    I.aim = this._aim && this._phase === NORMAL;
    I.aimPitch = this._aimPitch;
    I.aimYaw = this._face !== null ? angleDelta(this.yaw, this._face) : 0;
    I.oneHanded = !!v;
    if (v) {
      const vd = v.def;   // vehicleDefs riderPose: astride two-wheelers / jet ski ('ride'), else the car poses
      I.pose = vd && vd.riderPose ? vd.riderPose : this.seat === 0 ? 'drive' : 'passenger';
      I.steer = v.controls ? num(v.controls.steer) : 0;
    } else I.pose = this._pose;
    const lk = this._look;
    if (lk && this.alive) {
      const lx = num(lk.x) - this.position.x, lz = num(lk.z) - this.position.z;
      I.lookYaw = angleDelta(this.yaw, Math.atan2(lx, lz));
      I.lookPitch = Math.atan2(num(lk.y) - (this.position.y + 1.6), Math.hypot(lx, lz) + 0.001);
      if (Math.abs(I.lookYaw) > 1.9) I.lookYaw = null;
    } else I.lookYaw = null;
    I.gear = this.gearPose || (v && v.gearPose) || null;     // gear.js pose layer (characterAnimGear.js)
    this.anim.update(adt);
    if (v && this._fitT < 1.8) { this._fitT += adt; if (this._fitT > 0.6) this._seatFeedback(v); }
    this._adt = 0; this._adist = 0; this._prevYaw = this.yaw; this._prevFwd = fwd;

    if (I.swim && d2 < 900) {
      // a splash where each hand enters the water (crawl) / as the hands shoot forward (breaststroke)
      const st = this.anim.stroke;
      if (st) { const sp = this.anim.strokePos; sys.splash(this, st === 3 ? 0.25 : 0.35, sp.x, sp.z); }
    }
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
    this._disposed = true; this._skinToken = (this._skinToken | 0) + 1;
    if (this.skin) { this.skin.dispose(); this.skin = null; }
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
    hitInfo: { type: 'vehicle', source: null, direction: new THREE.Vector3(), point: new THREE.Vector3(), runOver: false },
    runInfo: { type: 'vehicle', source: null, direction: new THREE.Vector3(), point: new THREE.Vector3(), runOver: true },
    seaLevel: -0.5,
    stats: { updateMs: 0, fixedMs: 0, animated: 0, visible: 0, skinned: 0 },
    skins: null,

    init() {
      bindPhysics();
      for (const c of sys.list) c.redress();
      const w = game.world, sl = w && w.layout && w.layout.coast ? w.layout.coast.seaLevel : undefined;
      sys.seaLevel = num(sl, -0.5);
      offs.push(game.events.on('vehicle:despawned', (e) => { if (e && e.vehicle) evict(e.vehicle); }));
      // wait (briefly) for the avatar index + clips so the first characters spawn dressed
      const lib = sys.skins;
      return Promise.race([lib.ready, new Promise((r) => setTimeout(r, 4000))]).catch(() => {});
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
      const lod = game.lod && !game.lod.isStub && typeof game.lod.charHideDist === 'function' ? game.lod : null;
      const lodFar = lod ? lod.charHideDist() : num(game.quality && game.quality.drawDistance, 480) * 0.6;
      const fz = lod ? lod.charFreezeDist() : Infinity; _freeze2 = fz * fz;
      const q = game.quality; if (q && (q.lowEnd === true || q.name === 'potato' || q.name === 'low')) { _full2 = 196; _half2 = 1600; } else { _full2 = 625; _half2 = 3600; }
      const frame = game.time.frame | 0;
      const nd = sys.skins ? sys.skins.nearDist() : 40; _skinNear2 = nd * nd; _skinned = 0; _skinOn = !sys.skins || sys.skins.enabled !== false;
      let animated = 0, visible = 0;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c._update(dt, frame, _camPos, lodFar)) animated++;
        if (c.group.visible) visible++;
      }
      sys.stats.animated = animated; sys.stats.visible = visible; sys.stats.skinned = _skinned;
      runOver(dt);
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

    /** Ray cast between two points against STATIC | VEHICLE | PROP (ignoring `ignore`); the shared physics hit or null. */
    ray(ax, ay, az, bx, by, bz, ignore) {
      if (!sys.physics) return null;
      _s1.set(ax, ay, az); _s2.set(bx, by, bz);
      sys.spotRay.ignoreBody = ignore || null;
      const hit = sys.physics.raycast(_s1, _s2, sys.spotRay);
      sys.spotRay.ignoreBody = null;
      return hit;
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

    /** Depth of the sea above the terrain at (x, z) — decks / bridges ignored; 0 on land or without a world. */
    waterColumn(x, z) {
      const w = game.world;
      if (!w || w.isStub || typeof w.isSea !== 'function' || typeof w.groundAt !== 'function') return 0;
      if (!w.isSea(x, z)) return 0;
      const d = sys.seaLevel - num(w.groundAt(x, z), 0);
      return d > 0 ? d : 0;
    },

    /** Nearest dry, reachable shore point around (x, z) → out.x / out.z; false when none within 160 m. */
    findShore(x, z, out) {
      const w = game.world;
      if (!w || w.isStub || typeof w.heightAt !== 'function') return false;
      const sea = sys.seaLevel;
      for (let r = 0; r < SHORE_R.length; r++) {
        const R = SHORE_R[r];
        let best = -1, bd = Infinity;
        for (let i = 0; i < 16; i++) {
          const a = i * Math.PI / 8, px = x + Math.sin(a) * R, pz = z + Math.cos(a) * R;
          const hy = num(w.heightAt(px, pz), -9);
          if (hy < sea + 0.05 || hy > sea + 2.2) continue;
          if (typeof w.isWater === 'function' && w.isWater(px, pz)) continue;
          // prefer the shore point whose water side is shallow / low (beaches, low quays)
          const d = R + (hy - sea) * 2;
          if (d < bd) { bd = d; best = i; }
        }
        if (best >= 0) {
          // walk back towards the swimmer to the waterline so the target is the edge, not a point inland
          const a = best * Math.PI / 8, sx = Math.sin(a), sz = Math.cos(a);
          let t = R;
          for (let k = 0; k < 12 && t > 1; k++) { const tt = t - 1.5; if (w.isWater && w.isWater(x + sx * tt, z + sz * tt)) break; t = tt; }
          out.set(x + sx * (t + 1.5), 0, z + sz * (t + 1.5));
          return true;
        }
      }
      return false;
    },

    /** Water splash fx (+ 'splash' audio for strong ones) at the character's spot on the surface. */
    splash(c, strength, x, z) {
      const fx = game.fx;
      if (c._lodHidden) return;
      _sp.set(x === x && x !== undefined ? x : c.position.x, sys.seaLevel + 0.05, z === z && z !== undefined ? z : c.position.z);
      if (fx && !fx.isStub && typeof fx.emit === 'function') {
        _fxo.count = Math.round(clamp(2 + strength * 5, 2, 24)); _fxo.scale = clamp(0.4 + strength * 0.3, 0.4, 1.6);
        fx.emit('water_splash', _fxo);
      }
      if (strength >= 1) sys.sound('splash', c, clamp(0.35 + strength * 0.12, 0.35, 1));
    },

    /** Damage scale of a vehicle hit by mass (1 for a 1.4 t sedan). */
    massFactor(ent, body) {
      const m = num(ent && ent.def && ent.def.mass, num(body && body.mass, 1400)) || 1400;
      return clamp(Math.sqrt(m / 1400), 0.75, 2.6);
    },

    /** True when a vehicle body covers (x, z) at about height y. */
    vehicleOver(x, y, z) {
      const vl = game.vehicles && !game.vehicles.isStub ? game.vehicles.list : null;
      if (!Array.isArray(vl)) return false;
      for (let i = 0; i < vl.length; i++) {
        const v = vl[i], d = v && v.def, g = v && v.group;
        if (!d || !g || !v.position) continue;
        const dx = x - v.position.x, dz = z - v.position.z, L = num(d.length, 4.5) * 0.5 + 0.3;
        if (dx * dx + dz * dz > L * L + 4 || Math.abs(y - v.position.y) > 2.5) continue;
        const fx = Math.sin(num(v.yaw)), fz = Math.cos(num(v.yaw));
        const lz = dx * fx + dz * fz, lx = dx * fz - dz * fx;
        if (Math.abs(lz) < L && Math.abs(lx) < num(d.width, 1.8) * 0.5 + 0.25) return true;
      }
      return false;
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
  sys.skins = createSkinLibrary(game);
  const _camPos = new THREE.Vector3();
  const _sp = new THREE.Vector3(), _wp = new THREE.Vector3(), _ax = new THREE.Vector3(), _cimp = new CANNON.Vec3(), _crel = new CANNON.Vec3();
  const _fxo = { position: _sp, count: 4, scale: 1 };
  const SHORE_R = [5, 9, 14, 22, 32, 46, 64, 90, 125, 160];

  /**
   * Wheels rolling over downed / dead bodies: per character the wheels of ONE vehicle are tracked as a bit mask; a
   * wheel that newly overlaps the lying body (segment feet → head) deals run-over damage and jolts the car.
   */
  function runOver(dt) {
    const vl = game.vehicles && !game.vehicles.isStub ? game.vehicles.list : null;
    if (!Array.isArray(vl) || !vl.length) return;
    const list = sys.list;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c._roEvT > 0) c._roEvT -= dt;
      const down = c._phase === RAG || c._phase === DEAD || (c._phase === GETUP && c._getT < GETUP_TIME * 0.35);
      if (!down || c.vehicle) { c._roVeh = null; c._roMask = 0; continue; }
      const g = c.group, A = g.position, s = c.look.scale || 1;
      _ax.set(0, 1.55 * s, 0).applyQuaternion(g.quaternion);
      const bx = A.x + _ax.x, bz = A.z + _ax.z, by = A.y + _ax.y * 0.5;
      const mx = A.x + _ax.x * 0.5, mz = A.z + _ax.z * 0.5;
      let veh = null, mask = 0;
      for (let k = 0; k < vl.length && !veh; k++) {
        const v = vl[k];
        if (!v || !v.def || !v.position || !v.group) continue;
        const sp = v.velocity ? Math.hypot(v.velocity.x, v.velocity.z) : 0;
        const dx = v.position.x - mx, dz = v.position.z - mz, reach = num(v.def.length, 4.5) * 0.5 + 1.6;
        if (dx * dx + dz * dz > reach * reach || Math.abs(v.position.y - by) > 1.6) continue;
        const half = num(v.def.track, 1.5) * 0.5, wb = num(v.def.wheelBase, 2.6) * 0.5, wr = num(v.def.wheelWidth, 0.22) * 0.5 + 0.24;
        const q = v.group.quaternion;
        let m = 0;
        for (let w = 0; w < 4; w++) {
          _wp.set(w % 2 === 0 ? half : -half, 0, w < 2 ? wb : -wb).applyQuaternion(q).add(v.position);
          const ex = bx - A.x, ez = bz - A.z, ll = ex * ex + ez * ez;
          let t = ll > 1e-6 ? ((_wp.x - A.x) * ex + (_wp.z - A.z) * ez) / ll : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const px = A.x + ex * t - _wp.x, pz = A.z + ez * t - _wp.z;
          if (px * px + pz * pz < wr * wr) m |= 1 << w;
        }
        if (m) { veh = v; mask = m; if (sp < 0.4) mask = c._roVeh === v ? c._roMask : m; }
      }
      if (!veh) { c._roVeh = null; c._roMask = 0; continue; }
      const prev = c._roVeh === veh ? c._roMask : 0, fresh = mask & ~prev;
      c._roVeh = veh; c._roMask = mask;
      if (!fresh) continue;
      const vel = veh.velocity, spd = vel ? Math.hypot(vel.x, vel.z) : 0;
      if (spd < 0.4) continue;
      for (let w = 0; w < 4; w++) {
        if (!(fresh & (1 << w))) continue;
        // a small suspension jolt on that wheel
        const b = veh.body;
        if (b && b.type === CANNON.Body.DYNAMIC && b.mass > 0) {
          _wp.set(w % 2 === 0 ? num(veh.def.track, 1.5) * 0.5 : -num(veh.def.track, 1.5) * 0.5, 0.2, w < 2 ? num(veh.def.wheelBase, 2.6) * 0.5 : -num(veh.def.wheelBase, 2.6) * 0.5).applyQuaternion(veh.group.quaternion).add(veh.position);
          _crel.set(_wp.x - b.position.x, _wp.y - b.position.y, _wp.z - b.position.z);
          _cimp.set(0, b.mass * clamp(0.25 + spd * 0.025, 0.25, 0.7), 0);
          b.applyImpulse(_cimp, _crel);
          b.wakeUp();
        }
        if (c.alive) {
          const hit = sys.runInfo, l = spd || 1;
          hit.source = veh.driver || veh;
          hit.direction.set(vel.x / l, 0, vel.z / l);
          hit.point.set(mx, by, mz);
          const dmg = (6 + spd * 2.6) * sys.massFactor(veh, b);
          c.lastHitDamage = dmg;
          c.takeDamage(dmg, hit);
          if (c.body && c._phase === RAG) { c.body.velocity.y -= 0.6; c.body.velocity.x += vel.x * 0.08; c.body.velocity.z += vel.z * 0.08; c.body.wakeUp(); }
        }
        c.runOverCount = (c.runOverCount || 0) + 1;
        sys.sound('punch', c, clamp(spd / 14, 0.25, 0.8));
        if (c._roEvT <= 0) {
          c._roEvT = 1.5;
          game.events.emit('character:hitByVehicle', { character: c, vehicle: veh, speed: spd, runOver: true });
        }
      }
    }
  }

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
