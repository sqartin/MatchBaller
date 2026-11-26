// traffic — ambient city traffic around the player. See ARCHITECTURE.md ("traffic").
// Moving cars run on cheap kinematic rails (trafficRail.js): lane centres, speed limits, car following, signals,
// junction reservation / yielding, Bezier turn arcs. They are spawned out of sight in a ring around the player
// (never close inside the camera frustum), recycled beyond it (a pristine car is simply moved to its next spawn
// point), and parked cars fill layout.parkingSpots nearby (deterministic per spot; a spot with `vehicle` — the SUVs /
// pickups at the Belgrad off-road trailhead — always holds that type). Budget = quality.trafficMax /
// parkedMax × density.
//
// Drivers: vehicle.driver of a moving car is a lightweight placeholder { kind: 'ped', team: 'civilian',
// isTrafficDriver: true, position, velocity, health, alive, takeDamage, exitVehicle(side), ragdoll(impulse, s),
// materialize(side?) → Character|null, character }. A real Character is only created when the driver has to appear:
// the player drags him out (playerVehicle.js calls exitVehicle + ragdoll), the car burns (he bails) or blows up.
// Evicted drivers run from the player and are removed once far away and unseen.
//
// Reactions: brake + honk for vehicles / people in the lane; a car the player is about to enter while it stands
// stays put for a few seconds; a hard hit (vehicles.js railKnockout → 'vehicle:mode') turns the car into a physics
// car with an aiDrivers brain that is either shocked (stops, hazard lights) or flees, then cruises until it sits
// cleanly on a lane again and re-joins the rails.
//
// API beyond the contract
//   moving, parked: live counts;  budget → { moving, parked };  stats { spawned, moved, despawned, minVisibleSpawn, knocked, rejoined }
//   clearArea(position, radius, seconds = 10)     also blocks spawning there for `seconds`
//   materializeDriver(vehicle) → Character|null   make the placeholder driver of an owned car real (he steps out)
//   isOwned(vehicle) → bool,  railOf(vehicle) → rail car record | null (debug / tests),  rails
//   dispose()
import * as THREE from 'three';
import { VEHICLE_DEFS } from '../entities/vehicleDefs.js';
import { PAINT_BY_BODY, PAINT_COLORS, prewarmVehicleModels } from '../entities/vehicleModels.js';
import { hash2 } from '../core/rng.js';
import { createRails } from './trafficRail.js';
import { laneStartS, laneEndS, endNodeOf, lanePoint } from './aiDriverPath.js';

const VIS_MIN = 115;            // nearest spawn inside the camera frustum (m from the camera)
const HID_MIN = 42;             // nearest spawn outside it
const RING_MAX = 175;
const DESPAWN = 235;            // moving cars beyond this are recycled
const HID_DESPAWN = 135;        // ... or beyond this when out of sight
const PARK_R = 120;
const RUN = 5.2, WALK = 1.6;

const TYPES = Object.values(VEHICLE_DEFS).filter((d) => d.trafficWeight > 0);
const PARK_TYPES = TYPES.filter((d) => d.length <= 5.25 && d.width <= 2.0);
const DISTRICT_BIAS = {
  sanayi: { truck: 3, van: 2.4, pickup: 2.4, sport: 0.4, super: 0.2 },
  liman: { truck: 3.2, van: 2.2, pickup: 2, sport: 0.4, super: 0.2, taxi: 0.6 },
  yamaclar: { sport: 2.6, super: 3, suv: 2, muscle: 1.6, truck: 0.15, van: 0.5, akbaba_rs: 3, akbaba_turbo: 3 },
  merkez: { taxi: 2, sedan: 1.3, truck: 0.4, akbaba_rs: 2, akbaba_turbo: 2.5 },
  kordon: { taxi: 1.6, sport: 1.6, muscle: 1.4, truck: 0.3 },
  eski_carsi: { hatch: 1.6, taxi: 1.4, truck: 0.15, suv: 0.7 },
};

const _v = new THREE.Vector3(), _fwd = new THREE.Vector3();
const _lp = { x: 0, z: 0, yaw: 0 }, _ls = { edge: null, dirSign: 1, lane: 0, s: 0, lateral: 0, heading: 0 };
const _focus = { x: 0, z: 0 };
const real = (s) => !!s && s.isStub !== true;

export function createTraffic(game) {
  const rails = createRails(game);
  const list = [];
  const loose = [];             // knocked-off-the-rail cars: { vehicle, driver, brain, state, t, threat, check }
  const parked = [];            // { vehicle, spot }
  const walkers = [];           // evicted drivers: { character, t, tick }
  const zones = [];             // { x, z, r, until }
  const drivers = new Map();    // vehicle → placeholder driver
  const offs = [];
  const view = { x: 0, z: 0, fx: 0, fz: 1, cos: 0.5 };
  const stats = { spawned: 0, moved: 0, despawned: 0, minVisibleSpawn: Infinity, knocked: 0, rejoined: 0 };
  let nav = null, layout = null, selfSwitch = false, spawnT = 0, parkT = 0, cursor = 0, freshT = 2, seedN = 1;

  // ------------------------------------------------------------------ helpers
  function inView(x, z) {
    const dx = x - view.x, dz = z - view.z, d = Math.hypot(dx, dz);
    return d < 8 || (dx * view.fx + dz * view.fz) / d > view.cos;
  }
  const camDist = (x, z) => Math.hypot(x - view.x, z - view.z);
  function blocked(x, z) {
    const now = game.time.elapsed;
    for (let i = 0; i < zones.length; i++) { const q = zones[i]; if (q.until > now && (x - q.x) * (x - q.x) + (z - q.z) * (z - q.z) < q.r * q.r) return true; }
    return false;
  }
  function vehicleNear(x, z, r, except) {
    const all = game.vehicles.list;
    for (let i = 0; i < all.length; i++) {
      const o = all[i]; if (o === except) continue;
      const dx = o.position.x - x, dz = o.position.z - z;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }
  function pickType(types, district, r, noTruck) {
    const bias = DISTRICT_BIAS[district] || null;
    let total = 0;
    for (let i = 0; i < types.length; i++) { const d = types[i]; if (noTruck && d.id === 'truck') continue; total += d.trafficWeight * (bias && bias[d.id] || 1); }
    let x = r * total;
    for (let i = 0; i < types.length; i++) {
      const d = types[i]; if (noTruck && d.id === 'truck') continue;
      x -= d.trafficWeight * (bias && bias[d.id] || 1);
      if (x <= 0) return d;
    }
    return types[0];
  }
  function pickColor(def, r) {
    if (def.livery) return undefined;
    const pal = PAINT_BY_BODY[def.body] || PAINT_COLORS;
    return pal[Math.min(pal.length - 1, Math.floor(r * pal.length))];
  }
  function unlist(vehicle) { const i = list.indexOf(vehicle); if (i >= 0) list.splice(i, 1); }
  const budgetMoving = () => (sys.enabled ? Math.round((game.quality.trafficMax || 0) * sys.density) : 0);
  const budgetParked = () => (sys.enabled ? Math.round((game.quality.parkedMax || 0) * sys.density) : 0);

  // ------------------------------------------------------------------ placeholder drivers
  function makeDriver(vehicle) {
    const d = {
      kind: 'ped', team: 'civilian', isTrafficDriver: true, name: 'Sürücü', vehicle,
      position: vehicle.position, velocity: vehicle.velocity, health: 100, maxHealth: 100, alive: true,
      character: null, seed: (seedN++ * 2654435761) | 0,
      takeDamage(amount, info) {
        if (d.character) return d.character.takeDamage(amount, info);
        if (!d.alive || !(amount > 0)) return 0;
        const dealt = Math.min(d.health, amount);
        d.health -= dealt;
        if (d.health <= 0) { d.alive = false; driverDown(d, info); } else panic(d.vehicle, info && info.source);
        return dealt;
      },
      exitVehicle(side) { return !!materialize(d, side); },
      ragdoll(impulse, seconds) { if (d.character && typeof d.character.ragdoll === 'function') d.character.ragdoll(impulse, seconds); },
      materialize(side) { return materialize(d, side); },
    };
    drivers.set(vehicle, d);
    if (typeof vehicle.setDriver === 'function') vehicle.setDriver(d); else vehicle.driver = d;
    return d;
  }
  function dropDriver(vehicle) {
    const d = drivers.get(vehicle);
    if (!d) return;
    drivers.delete(vehicle);
    if (vehicle.driver === d) { if (typeof vehicle.removeOccupant === 'function') vehicle.removeOccupant(d); else vehicle.driver = null; }
    d.vehicle = null;
  }
  /** The driver becomes a real Character standing at the door. */
  function materialize(d, side) {
    if (d.character) return d.character;
    const v = d.vehicle, chars = game.characters;
    if (!v || !real(chars) || typeof chars.create !== 'function') return null;
    v.doorPosition(side === 'right' ? 'right' : 'left', _v);
    let c = null;
    try { c = chars.create({ preset: 'civilian', seed: d.seed, position: [_v.x, v.position.y + 0.05, _v.z], yaw: v.yaw, kind: 'ped', team: 'civilian', health: Math.max(1, d.health) }); } catch (err) { c = null; }
    if (!c) return null;
    d.character = c;
    drivers.delete(v);
    if (v.driver === d) { if (typeof v.removeOccupant === 'function') v.removeOccupant(d); else v.driver = null; }
    d.position = c.position; d.velocity = c.velocity;
    walkers.push({ character: c, t: 0, tick: 0 });
    return c;
  }
  function driverDown(d, info) {
    const v = d.vehicle; if (!v) return;
    const c = rails.of(v);
    if (c) knock(c, info && info.source);
    const rec = looseOf(v);
    if (rec) { rec.state = 'empty'; if (rec.brain) { game.aiDrivers.detach(v); rec.brain = null; } }
    v.controls.throttle = 0; v.controls.brake = 0.25; v.controls.steer = (game.rng.next() - 0.5) * 0.6;
    if (v.lights) v.lights.indicators = null;
    v.horn(true); if (rec) rec.hornOff = game.time.elapsed + 3.5;
  }
  /** Shot at / threatened: the driver floors it. */
  function panic(vehicle, threat) {
    const c = rails.of(vehicle);
    if (c) { knock(c, threat, 'flee'); return; }
    const rec = looseOf(vehicle);
    if (rec && rec.brain && rec.state !== 'flee' && rec.state !== 'empty') { rec.state = 'flee'; rec.t = 16; rec.brain.flee(threat || game.player, {}); }
  }

  // ------------------------------------------------------------------ knocked off the rail
  function looseOf(vehicle) { for (let i = 0; i < loose.length; i++) if (loose[i].vehicle === vehicle) return loose[i]; return null; }

  function knock(c, threat, force) {
    const v = c.vehicle, rng = game.rng;
    rails.remove(c);
    if (v.mode === 'kinematic') { selfSwitch = true; v.setMode('physics'); selfSwitch = false; }
    v.horn(false);
    const d = drivers.get(v) || null;
    const rec = { vehicle: v, driver: d, brain: null, state: 'empty', t: 0, threat: threat || null, check: 0, hornOff: 0 };
    loose.push(rec);
    stats.knocked++;
    if (!v.alive || !d || !d.alive) return rec;
    const ai = game.aiDrivers;
    rec.brain = real(ai) ? ai.attach(v) || null : null;
    if (rec.brain && (force === 'flee' || rng.next() < 0.42)) {
      rec.state = 'flee'; rec.t = 14 + rng.next() * 8;
      rec.brain.flee(threat || game.player, {});
    } else {
      rec.state = 'shock'; rec.t = 4 + rng.next() * 4;
      if (rec.brain) rec.brain.stop(); else { v.controls.throttle = 0; v.controls.brake = 1; }
      if (v.lights) v.lights.indicators = 'hazard';
      v.horn(true); rec.hornOff = game.time.elapsed + 0.9;
    }
    return rec;
  }

  function railNear(x, z, r) {
    const cars = rails.cars;
    for (let i = 0; i < cars.length; i++) { const dx = cars[i].x - x, dz = cars[i].z - z; if (dx * dx + dz * dz < r * r) return true; }
    return false;
  }

  function removeLoose(rec, despawn) {
    const i = loose.indexOf(rec); if (i >= 0) loose.splice(i, 1);
    const v = rec.vehicle;
    if (rec.brain) { game.aiDrivers.detach(v); rec.brain = null; }
    if (despawn) retire(v);
  }

  function updateLoose(dt) {
    const now = game.time.elapsed;
    for (let i = loose.length - 1; i >= 0; i--) {
      const rec = loose[i], v = rec.vehicle, p = v.position;
      if (rec.hornOff && now > rec.hornOff) { v.horn(false); rec.hornOff = 0; }
      const far = camDist(p.x, p.z), seen = inView(p.x, p.z);
      if (far > DESPAWN || (!seen && far > (v.alive && rec.state !== 'empty' ? HID_DESPAWN : 80))) { removeLoose(rec, true); continue; }
      if (rec.state === 'empty') continue;
      const d = rec.driver;
      if (!v.alive || !d || !d.alive || d.character) { rec.state = 'empty'; if (rec.brain) { game.aiDrivers.detach(v); rec.brain = null; } continue; }
      if (rec.threat === null && v.isPlayerVehicle !== true && real(game.player)) rec.threat = game.player;
      // burning or wrecked: bail out
      if (v.onFire || v.health < v.maxHealth * 0.3) {
        if (rec.brain && rec.state !== 'bail') { rec.brain.stop(); rec.state = 'bail'; }
        if (Math.abs(v.speed) < 3) { materialize(d, 'left'); rec.state = 'empty'; if (rec.brain) { game.aiDrivers.detach(v); rec.brain = null; } v.controls.brake = 1; v.controls.throttle = 0; }
        continue;
      }
      rec.t -= dt;
      if ((rec.state === 'shock' || rec.state === 'flee') && rec.t <= 0) {
        if (!rec.brain) { rec.state = 'empty'; continue; }
        rec.state = 'recover'; rec.t = 0;
        rec.brain.cruise({});
        if (v.lights) v.lights.indicators = null;
      } else if (rec.state === 'recover' && (rec.check -= dt) <= 0) {
        rec.check = 0.4;
        const st = rec.brain.laneState(_ls);
        if (st && st.lateral < 0.8 && st.heading < 0.2 && v.speed > 1.5 && v.speed < st.edge.speedLimit && v.wheelsOnGround >= 3
          && st.s > laneStartS(nav, st.edge, st.dirSign) + 6 && st.s < laneEndS(nav, st.edge, st.dirSign) - 12 - v.speed * v.speed / 5
          && rails.laneFree(st.edge, st.dirSign, st.lane, st.s, 15) && !railNear(p.x, p.z, 9)) {
          const speed = v.speed;
          removeLoose(rec, false);
          selfSwitch = true; v.setMode('kinematic'); selfSwitch = false;
          rails.add(v, st.edge, st.dirSign, st.lane, st.s, speed, nav);
          stats.rejoined++;
        }
      }
    }
  }

  // ------------------------------------------------------------------ moving cars
  function retire(vehicle) {
    dropDriver(vehicle);
    unlist(vehicle);
    selfSwitch = true;
    try { game.vehicles.despawn(vehicle); } finally { selfSwitch = false; }
    stats.despawned++;
  }

  /** A legal, unseen spawn point on a lane → _lp (+ edge / dir / lane / s in `sp`). */
  const sp = { edge: null, dir: 1, lane: 0, s: 0 };
  function findSpawn(except) {
    const rng = game.rng;
    for (let a = 0; a < 3; a++) {
      const pt = nav.randomLanePoint(_focus, HID_MIN, RING_MAX, rng);
      if (!pt) continue;
      const e = pt.edge, d = pt.dirSign;
      const cd = camDist(pt.x, pt.z), seen = inView(pt.x, pt.z);
      if (cd < (seen ? VIS_MIN : HID_MIN) || cd > DESPAWN - 25) continue;
      if (e.kind === 'service' && rng.next() < 0.7) continue;
      if (e.kind === 'alley' && rng.next() < 0.5) continue;
      if (nav.nodes[endNodeOf(e, d)].kind === 'end') continue;
      const s = d > 0 ? pt.t * e.length : (1 - pt.t) * e.length;
      if (s < laneStartS(nav, e, d) + 6 || s > laneEndS(nav, e, d) - 9) continue;
      if (blocked(pt.x, pt.z) || !rails.laneFree(e, d, pt.lane, s, 17)) continue;
      lanePoint(nav, e, d, pt.lane, s, _lp);
      if (layout.isWater && layout.isWater(_lp.x, _lp.z)) continue;
      if (vehicleNear(_lp.x, _lp.z, 8.5, except)) continue;
      sp.edge = e; sp.dir = d; sp.lane = pt.lane; sp.s = s;
      if (seen && cd < stats.minVisibleSpawn) stats.minVisibleSpawn = cd;
      return true;
    }
    return false;
  }

  /** Initial speed at the spawn point `sp`: below the limit and slow enough to stop at the next stop line. */
  function spawnSpeed() {
    const e = sp.edge, room = laneEndS(nav, e, sp.dir) - sp.s - 9;
    return Math.min(e.speedLimit * 0.8, Math.sqrt(2 * 2.4 * Math.max(0.5, room)));
  }

  function spawnMoving() {
    if (!findSpawn(null)) return false;
    const rng = game.rng, e = sp.edge;
    const def = pickType(TYPES, e.district, rng.next(), e.kind === 'alley' || e.laneWidth < 3.2);
    const y = layout.heightAt(_lp.x, _lp.z) || 0;
    const v = game.vehicles.spawn(def.id, { position: [_lp.x, y, _lp.z], yaw: _lp.yaw, color: pickColor(def, rng.next()), mode: 'kinematic' });
    if (!v) return false;
    list.push(v);
    makeDriver(v);
    const v0 = spawnSpeed();
    rails.add(v, e, sp.dir, sp.lane, sp.s, v0, nav);
    v.setKinematic(_lp.x, _lp.z, _lp.yaw, v0);
    stats.spawned++;
    return true;
  }

  /** Recycle a rail car: move it to a fresh spawn point when it is pristine, otherwise despawn it. */
  function recycle(c) {
    const v = c.vehicle;
    rails.remove(c);
    v.horn(false);
    const d = drivers.get(v);
    const pristine = v.alive && v.health >= v.maxHealth && d && d.alive && v.def.id !== 'truck' && rails.cars.length + loose.length < budgetMoving();
    if (pristine && findSpawn(v)) {
      const e = sp.edge;
      v.teleport(_lp.x, layout.heightAt(_lp.x, _lp.z) || 0, _lp.z, _lp.yaw);
      if (!v.def.livery && game.rng.next() < 0.6) v.setColor(pickColor(v.def, game.rng.next()));
      if (v.lights) v.lights.indicators = null;
      d.health = 100;
      const v0 = spawnSpeed();
      rails.add(v, e, sp.dir, sp.lane, sp.s, v0, nav);
      v.setKinematic(_lp.x, _lp.z, _lp.yaw, v0);
      stats.moved++;
    } else retire(v);
  }

  function updateMoving(dt) {
    const now = game.time.elapsed, rng = game.rng, cars = rails.cars;
    const player = game.player, onFoot = real(player) && !player.inVehicle;
    const cand = onFoot ? player.enterCandidate : null;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i], v = c.vehicle;
      // honk at whatever blocks the lane
      if (c.hornOn && now > c.hornOff) { v.horn(false); c.hornOn = false; }
      const cutIn = c.obPlayer && c.obGap < 7 && c.v > 6;
      if (!c.hornOn && now > c.hornNext && (cutIn || (c.blockT > 1.3 && (c.obVehicle || c.obPlayer)))) {
        v.horn(true); c.hornOn = true;
        c.hornOff = now + 0.3 + rng.next() * 0.55; c.hornNext = now + 2.2 + rng.next() * 3.5;
      }
      // a standing car the player is about to enter stays put for a moment
      if (c.v > 3) c.heldT = 0;
      if (cand === v && c.v < 1.5 && c.heldT < 6) { c.hold = 0.4; c.heldT += dt; }
    }
    // recycle: one candidate per frame
    if (cars.length) {
      cursor = (cursor + 1) % cars.length;
      const c = cars[cursor];
      const far = camDist(c.x, c.z), seen = inView(c.x, c.z);
      if (c.done || far > DESPAWN || (!seen && (far > HID_DESPAWN || (far > 50 && (c.stillT > 40 || c.blockT > 15)))) || rails.cars.length + loose.length > budgetMoving()) {
        if (rails.cars.length + loose.length > budgetMoving() && seen && far < VIS_MIN && !c.done) { /* over budget but in plain sight: wait */ } else recycle(c);
      }
    }
    spawnT -= dt;
    if (spawnT <= 0 && rails.cars.length + loose.length < budgetMoving()) {
      spawnT = freshT > 0 ? 0.03 : 0.12;
      spawnMoving();
    }
  }

  // ------------------------------------------------------------------ parked cars
  function spotTaken(spot) { for (let i = 0; i < parked.length; i++) if (parked[i].spot === spot) return true; return false; }

  function updateParked() {
    const budget = budgetParked();
    for (let i = parked.length - 1; i >= 0; i--) {
      const rec = parked[i], p = rec.vehicle.position;
      const far = camDist(p.x, p.z);
      if (parked.length > budget ? (far > 60 && !inView(p.x, p.z)) || far > PARK_R : far > PARK_R + 90 || (far > PARK_R + 30 && !inView(p.x, p.z))) {
        parked.splice(i, 1); retire(rec.vehicle);
      }
    }
    let room = Math.min(budget - parked.length, freshT > 0 ? 4 : 1);
    if (room <= 0) return;
    const spots = nav.parkingNear(_focus.x, _focus.z, PARK_R);
    while (room-- > 0) {
      let best = null, bd = Infinity;
      for (let i = 0; i < spots.length; i++) {
        const s = spots[i];
        if (!s.vehicle && hash2(s.id, 77, 3) > 0.5) continue;         // deterministic occupancy: the same streets look the same (reserved spots: always taken)
        const cd = camDist(s.x, s.z);
        if (cd >= bd || cd > PARK_R + 20) continue;
        if (freshT <= 0 && cd < (inView(s.x, s.z) ? 75 : 22)) continue;
        if (spotTaken(s) || blocked(s.x, s.z) || vehicleNear(s.x, s.z, 3.2, null)) continue;
        bd = cd; best = s;
      }
      if (!best) return;
      const e = best.edge >= 0 ? layout.edges[best.edge] : null;
      const def = (best.vehicle && VEHICLE_DEFS[best.vehicle]) || pickType(PARK_TYPES, e ? e.district : (layout.districtAt(best.x, best.z) || {}).id, hash2(best.id, 91, 5), false);
      let x = best.x, z = best.z;
      if (e && (e.parking === 'right' || e.parking === 'left')) {      // hug the kerb on narrow one-sided strips
        const lat = (x - e.ax) * -e.dirZ + (z - e.az) * e.dirX, want = e.width * 0.5 - 0.1 - def.width * 0.5;
        const push = Math.max(0, want - Math.abs(lat)) * (lat >= 0 ? 1 : -1);
        x += -e.dirZ * push; z += e.dirX * push;
      }
      const v = game.vehicles.spawn(def.id, { position: [x, (layout.heightAt(x, z) || 0) + 0.03, z], yaw: best.yaw, color: pickColor(def, hash2(best.id, 13, 9)), mode: 'parked' });
      if (!v) return;
      list.push(v); parked.push({ vehicle: v, spot: best });
      stats.spawned++;
    }
  }

  // ------------------------------------------------------------------ evicted drivers on foot
  function updateWalkers(dt) {
    const chars = game.characters, player = game.player;
    for (let i = walkers.length - 1; i >= 0; i--) {
      const w = walkers[i], c = w.character, p = c.position;
      w.t += dt;
      const far = camDist(p.x, p.z), seen = inView(p.x, p.z);
      if (chars.list.indexOf(c) < 0) { walkers.splice(i, 1); continue; }
      if ((!seen && (far > 70 || w.t > 90)) || far > 160) { walkers.splice(i, 1); chars.remove(c); continue; }
      if ((w.tick -= dt) > 0 || c.alive === false || c.state === 'ragdoll') continue;
      w.tick = 0.3;
      const tp = real(player) && player.position ? player.position : game.camera.position;
      let dx = p.x - tp.x, dz = p.z - tp.z; const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
      const k = hash2(c.id | 0, 5, 1) - 0.5;                              // everyone veers a little differently
      c.move(dx - dz * k, dz + dx * k, w.t < 12 && l < 45 ? RUN : WALK);
    }
  }

  // ------------------------------------------------------------------ release / events
  function forget(vehicle, keepDriver) {
    const c = rails.of(vehicle);
    if (c) rails.remove(c);
    const rec = looseOf(vehicle);
    if (rec) { const i = loose.indexOf(rec); loose.splice(i, 1); if (rec.brain) { game.aiDrivers.detach(vehicle); rec.brain = null; } }
    for (let i = 0; i < parked.length; i++) if (parked[i].vehicle === vehicle) { parked.splice(i, 1); break; }
    if (!keepDriver) dropDriver(vehicle); else drivers.delete(vehicle);
    unlist(vehicle);
    return !!c;
  }

  let disposedT = false;
  const sys = {
    name: 'traffic',
    enabled: true,
    density: 1,
    list, rails, stats,
    get moving() { return rails.cars.length + loose.length; },
    get parked() { return parked.length; },
    get budget() { return { moving: budgetMoving(), parked: budgetParked() }; },

    init() {
      // perf: the shared model geometry of the traffic types is built after the boot, one type per idle slot (it was ~1 s
      // of the boot on a weak phone); a type spawned before its turn is simply built on that first spawn, as before
      const pend = TYPES.slice();
      const warm = () => {
        if (disposedT || !pend.length) return;
        try { prewarmVehicleModels([pend.shift()]); } catch (err) { /* built on first spawn */ }
        if (pend.length) idle();
      };
      const idle = () => (typeof requestIdleCallback === 'function' ? requestIdleCallback(warm, { timeout: 600 }) : setTimeout(warm, 40));
      if (game.ready) idle(); else offs.push(game.events.once('game:ready', idle));
      const ev = game.events;
      offs.push(ev.on('vehicle:mode', (e) => {
        if (selfSwitch || !e || e.mode !== 'physics' || e.prev !== 'kinematic') return;
        const c = rails.of(e.vehicle);
        if (c) knock(c, null);
      }));
      offs.push(ev.on('vehicle:collision', (e) => {
        if (!e || !loose.length) return;
        const rec = looseOf(e.vehicle);
        if (!rec || rec.threat || !e.otherEntity || e.otherEntity.kind !== 'vehicle') return;
        rec.threat = e.otherEntity;
        if (rec.state === 'flee' && rec.brain) rec.brain.flee(rec.threat, {});
      }));
      offs.push(ev.on('vehicle:destroyed', (e) => {
        const v = e && e.vehicle, d = v && drivers.get(v);
        if (!d) return;
        const c = rails.of(v);
        if (c) knock(c, null);
        if (d.alive && !d.character && camDist(v.position.x, v.position.z) < 110) {
          const ch = materialize(d, 'left');
          if (ch) { if (typeof ch.kill === 'function') ch.kill(e.info || undefined); else ch.takeDamage(9999, e.info || { type: 'explosion' }); }
        }
        d.alive = false;
      }));
      offs.push(ev.on('vehicle:despawned', (e) => { if (!selfSwitch && e && e.vehicle && list.indexOf(e.vehicle) >= 0) forget(e.vehicle, false); }));
    },

    setDensity(d) { sys.density = Math.min(1, Math.max(0, +d || 0)); },
    setEnabled(on) {
      on = !!on;
      if (on === sys.enabled) return;
      sys.enabled = on;
      if (!on) sys.clearArea(null, Infinity, 0); else freshT = 2;
    },

    /** Remove every owned vehicle within radius of position (not the player's) and keep the area empty for a while. */
    clearArea(position, radius, seconds = 10) {
      const px = position ? position.x : 0, pz = position ? position.z : 0, r = radius > 0 ? radius : 0;
      for (let i = list.length - 1; i >= 0; i--) {
        const v = list[i];
        if (v.isPlayerVehicle) continue;
        const dx = v.position.x - px, dz = v.position.z - pz;
        if (r !== Infinity && dx * dx + dz * dz > r * r) continue;
        forget(v, false);
        selfSwitch = true;
        try { game.vehicles.despawn(v); } finally { selfSwitch = false; }
        stats.despawned++;
      }
      if (position && seconds > 0 && r !== Infinity) {
        let q = null;
        const now = game.time.elapsed;
        for (let i = 0; i < zones.length; i++) if (zones[i].until <= now) q = zones[i];
        if (!q) { if (zones.length < 6) { q = { x: 0, z: 0, r: 0, until: 0 }; zones.push(q); } else q = zones[0]; }
        q.x = px; q.z = pz; q.r = r; q.until = now + seconds;
      }
    },

    /** Stop managing a vehicle (the player or a mission took it). A rail car becomes a normal physics car. */
    release(vehicle) {
      if (!vehicle || list.indexOf(vehicle) < 0) return;
      const wasRail = forget(vehicle, false);
      if (wasRail && vehicle.mode === 'kinematic') { selfSwitch = true; vehicle.setMode('physics'); selfSwitch = false; }
      vehicle.horn(false);
      if (vehicle.lights) vehicle.lights.indicators = null;
    },

    isOwned: (vehicle) => list.indexOf(vehicle) >= 0,
    railOf: (vehicle) => rails.of(vehicle),
    materializeDriver(vehicle) { const d = drivers.get(vehicle); return d ? materialize(d, 'left') : null; },

    update(dt) {
      const world = game.world;
      nav = world && world.nav && world.layout && typeof world.nav.randomLanePoint === 'function' ? world.nav : null;
      if (!nav || !real(game.vehicles) || !(dt > 0)) return;
      layout = world.layout;
      // view + focus
      const cam = game.camera;
      cam.getWorldDirection(_fwd);
      const fl = Math.hypot(_fwd.x, _fwd.z);
      view.x = cam.position.x; view.z = cam.position.z;
      if (fl > 0.05) { view.fx = _fwd.x / fl; view.fz = _fwd.z / fl; }
      view.cos = Math.cos(Math.min(1.45, Math.atan(Math.tan(cam.fov * 0.5 * Math.PI / 180) * cam.aspect) + 0.16));
      const pl = game.player;
      if (real(pl) && pl.position) {
        const vel = pl.velocity;
        _focus.x = pl.position.x + (vel ? vel.x * 2.5 : 0); _focus.z = pl.position.z + (vel ? vel.z * 2.5 : 0);
        if (Math.hypot(pl.position.x - view.x, pl.position.z - view.z) > 60) { _focus.x = view.x; _focus.z = view.z; }      // cutscene camera far from the player
      } else { _focus.x = view.x; _focus.z = view.z; }
      if (freshT > 0) freshT -= dt;

      rails.step(dt, nav);
      if (loose.length) updateLoose(dt);
      updateMoving(dt);
      parkT -= dt;
      if (parkT <= 0) { parkT = freshT > 0 ? 0.05 : 0.35; updateParked(); }
      if (walkers.length) updateWalkers(dt);
    },

    dispose() {
      disposedT = true;
      sys.clearArea(null, Infinity, 0);
      if (real(game.characters)) for (let i = walkers.length - 1; i >= 0; i--) game.characters.remove(walkers[i].character);
      walkers.length = 0;
      for (const off of offs) off();
      offs.length = 0;
    },
  };
  return sys;
}
