// police — the response to the wanted level. See ARCHITECTURE.md ("police").
// Spawns patrol cars (two officers each, driven through game.aiDrivers), foot officers and, from level 3,
// roadblocks around the player, always out of view. Officers are game.npcs actors (preset 'cop', team 'police').
// Level 1–2: officers close in and arrest (a cop within 2.5 m of a player who is on foot or in a nearly stopped
// car, for 1.5 s, while the player is not shooting → player.arrest()). They only return fire when the player shot
// in the last seconds. Level 3+: shoot to kill, roadblocks; 4–5: more cars, 'suv' units, SMGs.
// Without line of sight (wanted.state 'search') units comb the area around wanted.lastKnownPosition. When the
// level clears they holster, get back in, drive off without sirens and despawn out of view.
//
// API beyond the contract
//   units            live array of { id, kind: 'car'|'foot'|'block', mode, vehicle|null, officers: Npc[], position: Vector3 }
//   mode             'ambient' | 'chase' | 'stopping' | 'onfoot' | 'remount' | 'leave' | 'block' | 'hold'
//   carCount, officerCount, caps → { cars, officers, hard } for the current level and quality (hard = absolute car
//                    limit including a roadblock: 4 on low, 6 on medium, 8 on high)
//   arrestProgress   0..1 (HUD may show a "teslim ol" ring)
//   ambient          bool (default true): an occasional patrol car cruising at level 0
//   stats { spawnedCars, spawnedOfficers, roadblocks, arrests, despawned, thinkMs }
//   clear()          remove every unit right now;  dispose()
//   Event 'police:spawned' { unit } (reused payload), 'police:roadblock' { x, z }.
// Needs real vehicles + aiDrivers for cars and real npcs for officers; whatever is missing is simply not spawned.
import * as THREE from 'three';

const CAR_CAP = [1, 1, 2, 3, 4, 6];            // by level (index 0 = ambient patrol)
const FOOT_CAP = [0, 1, 2, 2, 2, 2];           // extra foot officers while the player is on foot
const SPAWN_GAP = [0, 4.5, 3.5, 2.8, 2.2, 1.6];
const AGGRESSION = [0, 0.3, 0.45, 0.65, 0.8, 1];
const CHASE_SPEED = [12, 24, 28, 32, 36, 40];
const ACCURACY = [0.3, 0.3, 0.35, 0.45, 0.55, 0.65];
const SUV_SHARE = [0, 0, 0, 0, 0.35, 0.5];
const ARREST_RADIUS = 2.5, ARREST_TIME = 1.5;
const SPAWN_MIN = 70, SPAWN_MAX = 135, FAR_OK = 128;
const SUV_COLOR = 0x18202c;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const real = (s) => !!s && !s.isStub;

export function createPolice(game) {
  const events = game.events;
  const units = [];
  const jobs = [];          // staggered spawn work: one character / roadblock car per frame
  const wrecks = [];        // { vehicle, t } abandoned / destroyed police cars waiting to be removed out of view
  const corpses = [];       // { npc, t }
  const offs = [];
  const stats = { spawnedCars: 0, spawnedOfficers: 0, roadblocks: 0, arrests: 0, despawned: 0, thinkMs: 0 };
  const caps = { cars: 0, officers: 0, hard: 0 };   // hard: absolute car limit incl. a roadblock
  const evSpawn = { unit: null };
  const evBlock = { x: 0, z: 0 };
  const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
  const _spawnPos = new THREE.Vector3();
  const _goto = new THREE.Vector3();
  const _rayOpts = { mask: 1 };
  const _chase = { aggression: 0.5, speed: 30 };
  const _cruise = { speed: 11 };
  const _gotoOpts = { speed: 16, obey: false, arriveRadius: 8, onArrive: null };
  const _run = { run: true, onArrive: null };
  const _walk = { run: false, onArrive: null };
  const _npcOpts = { preset: 'cop', team: 'police', position: _spawnPos, yaw: 0, weapon: 'pistol', health: 100, accuracy: 0.4, behavior: 'idle', tag: 'police' };
  const _vehOpts = { position: _spawnPos, yaw: 0 };
  const _vehOptsSuv = { position: _spawnPos, yaw: 0, color: SUV_COLOR };

  let enabled = true, ambient = true, nextId = 1;
  let spawnT = 2, ambientT = 12, blockT = 10, cursor = 0, failStreak = 0;
  let stillT = 0, arrestT = 0, held = false, lastLevel = 0, hadHostile = false;

  // ------------------------------------------------------------------ helpers
  const level = () => { const w = game.wanted; return real(w) ? Math.max(0, Math.min(5, num(w.level) | 0)) : 0; };
  const wstate = () => (real(game.wanted) ? game.wanted.state : 'none');
  const sinceShot = () => (real(game.wanted) ? num(game.wanted.timeSinceShot, 999) : 999);
  const canCars = () => real(game.vehicles) && real(game.aiDrivers) && real(game.world) && !!game.world.nav;
  const canOfficers = () => real(game.npcs);
  const rnd = () => game.rng.next();
  function playerPos() {
    const p = game.player, pos = p && p.position;
    return pos && Number.isFinite(pos.x) && Number.isFinite(pos.z) ? pos : null;
  }
  function playerSpeed() {
    const p = game.player, v = p && p.velocity;
    return v ? Math.hypot(num(v.x), num(v.z)) : 0;
  }
  const groundY = (x, z) => (real(game.world) && typeof game.world.heightAt === 'function' ? num(game.world.heightAt(x, z)) : 0);
  const onFoot = (npc) => !!npc && npc.alive !== false && !!npc.character && !npc.character.vehicle;
  function dist2(a, b) { const dx = a.x - b.x, dz = a.z - b.z; return dx * dx + dz * dz; }

  function refreshCaps() {
    const q = game.quality || {};
    const l = level();
    const carMax = Math.max(2, Math.min(7, Math.round(num(q.trafficMax, 10) * 0.5)));
    caps.cars = Math.min(CAR_CAP[l], carMax);
    caps.hard = carMax + 1;
    caps.officers = Math.max(4, Math.min(14, Math.round(num(q.pedsMax, 10)) + 2));
    return caps;
  }
  function runJob() {
    const j = jobs.shift();
    if (j.car) { blockCar(j); return; }
    const u = j.unit;
    u.pending--;
    if (units.indexOf(u) < 0) return;
    const npc = spawnOfficer(j.x, j.z, j.yaw, j.lvl);
    if (!npc) return;
    u.officers.push(npc);
    if (u.kind !== 'block' && u.vehicle) seat(npc, u.vehicle, j.index);      // if that fails he stays next to the car and walks
  }
  function carCount() { let n = 0; for (let i = 0; i < units.length; i++) if (units[i].vehicle && units[i].mode !== 'leave') n++; return n; }
  function officerCount() { let n = 0; for (let i = 0; i < units.length; i++) n += units[i].officers.length + units[i].pending; return n; }

  /** True when a point is not visible to the player: behind the camera, hidden by buildings, or (lenient) far away. */
  function outOfView(x, z, minDist, lenient) {
    const pp = playerPos();
    if (!pp) return true;
    const dx = x - pp.x, dz = z - pp.z, d = Math.hypot(dx, dz);
    if (d < minDist) return false;
    if (lenient && d >= FAR_OK) return true;
    const cam = game.camera;
    if (!cam) return true;
    cam.getWorldDirection(_c);
    _d.set(x - cam.position.x, 0, z - cam.position.z);
    const len = Math.hypot(_d.x, _d.z) || 1, fl = Math.hypot(_c.x, _c.z) || 1;
    const cos = (_d.x * _c.x + _d.z * _c.z) / (len * fl);
    const half = Math.atan(Math.tan(num(cam.fov, 60) * Math.PI / 360) * num(cam.aspect, 1.6)) + 0.12;
    if (cos < Math.cos(Math.min(half, 1.5))) return true;
    const ph = game.physics;
    if (!real(ph) || typeof ph.raycast !== 'function') return false;
    _rayOpts.mask = (ph.groups && ph.groups.STATIC) || 1;
    _w.set(x, groundY(x, z) + 1.3, z);
    return !!ph.raycast(cam.position, _w, _rayOpts);
  }

  function setSpawnPos(x, y, z) {
    _spawnPos.set(x, y, z);
    _spawnPos[0] = x; _spawnPos[1] = y; _spawnPos[2] = z;      // readable as an array too
    return _spawnPos;
  }

  function spawnOfficer(x, z, yaw, lvl) {
    if (!canOfficers()) return null;
    setSpawnPos(x, groundY(x, z), z);
    _npcOpts.yaw = yaw; _npcOpts.weapon = lvl >= 4 ? 'smg' : 'pistol'; _npcOpts.accuracy = ACCURACY[lvl];
    let npc = null;
    try { npc = game.npcs.spawn(_npcOpts); } catch (err) { npc = null; }
    if (!npc || !npc.character) return null;
    npc.character.kind = 'cop';
    stats.spawnedOfficers++;
    return npc;
  }
  function seat(npc, vehicle, index) {
    const ch = npc.character;
    if (ch.vehicle === vehicle) return true;
    if (typeof ch.enterVehicle === 'function') ch.enterVehicle(vehicle, index);      // instant (npc.enterVehicle walks there)
    if (ch.vehicle !== vehicle) return false;
    if (typeof ch.setAim === 'function') ch.setAim(false);
    if (npc.inventory && typeof npc.inventory.setHolstered === 'function') npc.inventory.setHolstered(true);
    return true;
  }
  function unseat(npc, side) {
    const ch = npc.character;
    if (!ch.vehicle) return;
    if (typeof npc.exitVehicle === 'function') npc.exitVehicle();
    if (ch.vehicle && typeof ch.exitVehicle === 'function') ch.exitVehicle(side);
  }
  function behave(npc, b) { if (npc.alive !== false && typeof npc.setBehavior === 'function') npc.setBehavior(b); }

  function makeUnit(kind, mode, vehicle) {
    const u = {
      id: nextId++, kind, mode, vehicle, officers: [], position: new THREE.Vector3(),
      driver: null, pending: 0, t: 0, thinkT: rnd() * 0.25, order: '', orderT: 0, stance: '', age: 0, leaving: false,
    };
    units.push(u);
    return u;
  }
  function attachDriver(u) {
    if (!u.driver && u.vehicle && real(game.aiDrivers)) u.driver = game.aiDrivers.attach(u.vehicle) || null;
    return u.driver;
  }
  function siren(u, on) { const v = u.vehicle; if (v && v.lights) v.lights.siren = !!on && v.alive !== false; }

  /** bx / bz: for roadblock cars, the direction "behind the block" (away from the approaching player). */
  function spawnCar(x, z, yaw, lvl, mode, bx = 0, bz = 0) {
    const suv = rnd() < SUV_SHARE[lvl];
    setSpawnPos(x, groundY(x, z) + 0.35, z);
    const opts = suv ? _vehOptsSuv : _vehOpts;
    opts.yaw = yaw;
    let vehicle = null;
    try { vehicle = game.vehicles.spawn(suv ? 'suv' : 'police', opts); } catch (err) { vehicle = null; }
    if (!vehicle) return null;
    vehicle.team = 'police';
    const u = makeUnit(mode === 'block' ? 'block' : 'car', mode, vehicle);
    u.position.copy(vehicle.position);
    // the crew arrives over the next frames (one character build per frame keeps the spawn hitch small)
    const want = canOfficers() ? Math.min(2, Math.max(0, refreshCaps().officers - officerCount())) : 0;
    for (let i = 0; i < want; i++) {
      const side = i ? -1 : 1;
      jobs.push(mode === 'block'
        ? { unit: u, index: i, lvl, x: x + Math.sin(yaw) * 2.2 * side + bx * 3, z: z + Math.cos(yaw) * 2.2 * side + bz * 3, yaw: Math.atan2(-bx, -bz) }
        : { unit: u, index: i, lvl, x: x + Math.cos(yaw) * 1.5 * side, z: z - Math.sin(yaw) * 1.5 * side, yaw });
      u.pending++;
    }
    if (mode !== 'block') attachDriver(u);
    siren(u, mode !== 'ambient');
    stats.spawnedCars++;
    evSpawn.unit = u; events.emit('police:spawned', evSpawn); evSpawn.unit = null;
    return u;
  }

  function removeNpc(npc) {
    try {
      if (npc.character && npc.character.vehicle && typeof npc.character.exitVehicle === 'function' && npc.alive === false) npc.character.exitVehicle('left');
      if (typeof npc.remove === 'function') npc.remove();
    } catch (err) { game._report && game._report('police', 'removeNpc', err); }
  }
  function removeVehicle(v) {
    if (!v) return;
    if (game.player && game.player.vehicle === v) { v.team = 'police'; return; }    // the player stole it: it is theirs now
    if (real(game.aiDrivers)) game.aiDrivers.detach(v);
    if (real(game.vehicles)) game.vehicles.despawn(v);
  }
  function removeUnit(u) {
    const i = units.indexOf(u);
    if (i >= 0) units.splice(i, 1);
    for (let k = 0; k < u.officers.length; k++) removeNpc(u.officers[k]);
    u.officers.length = 0;
    const v = u.vehicle;
    u.vehicle = null; u.driver = null;
    removeVehicle(v);
    stats.despawned++;
  }
  function clear() {
    while (units.length) removeUnit(units[units.length - 1]);
    jobs.length = 0;
    while (wrecks.length) removeVehicle(wrecks.pop().vehicle);
    while (corpses.length) removeNpc(corpses.pop().npc);
    arrestT = 0; held = false; stillT = 0; spawnT = 2; blockT = 10; ambientT = 8 + rnd() * 10; failStreak = 0; cursor = 0;
  }
  function abandonVehicle(u) {
    const v = u.vehicle;
    if (!v) return;
    if (real(game.aiDrivers)) game.aiDrivers.detach(v);
    if (v.lights) v.lights.siren = false;
    wrecks.push({ vehicle: v, t: 0 });
    u.vehicle = null; u.driver = null; u.kind = 'foot';
  }

  // ------------------------------------------------------------------ orders (deduplicated)
  function drive(u, key) {
    const d = u.driver;
    if (!d || u.order === key) return false;
    u.order = key; u.orderT = 0;
    return true;
  }
  function orderChase(u, lvl) {
    if (!drive(u, 'chase' + lvl)) return;
    _chase.aggression = AGGRESSION[lvl]; _chase.speed = CHASE_SPEED[lvl];
    u.driver.chase(game.player, _chase);
  }
  function orderSearch(u) {
    const d = u.driver;
    if (!d) return;
    if (u.order === 'search' && u.orderT < 9 && !d.arrived) return;
    u.order = 'search'; u.orderT = 0;
    const lk = game.wanted.lastKnownPosition;
    _goto.set(lk.x + (rnd() - 0.5) * 90, 0, lk.z + (rnd() - 0.5) * 90);
    _gotoOpts.speed = 15;
    d.goto(_goto, _gotoOpts);
  }
  function orderStop(u) { if (drive(u, 'stop')) u.driver.stop(); }
  function orderCruise(u) { if (drive(u, 'cruise')) u.driver.cruise(_cruise); }

  function stance(u, s) {
    if (s === 'arrest') { closeIn(u); return; }
    if (u.stance === s && (s !== 'search' || u.orderT < 7)) return;
    u.stance = s; u.orderT = 0;
    const p = game.player;
    for (let i = 0; i < u.officers.length; i++) {
      const npc = u.officers[i];
      if (!onFoot(npc)) continue;
      if (s === 'attack') npc.attack(p);
      else if (s === 'search') {
        const lk = game.wanted.lastKnownPosition;
        _goto.set(lk.x + (rnd() - 0.5) * 36, num(lk.y), lk.z + (rnd() - 0.5) * 36);
        npc.goTo(_goto, _run);
      } else behave(npc, 'idle');
    }
  }
  /** Level 1–2: walk up to the player with the weapon lowered (the arrest itself is timed in arrestCheck). */
  function closeIn(u) {
    const first = u.stance !== 'arrest';
    const again = first || u.orderT > 0.6;
    if (first) u.stance = 'arrest';
    if (!again) return;
    u.orderT = 0;
    const pp = game.player.position;
    for (let i = 0; i < u.officers.length; i++) {
      const npc = u.officers[i];
      if (!onFoot(npc)) continue;
      const ch = npc.character;
      if (first) behave(npc, 'idle');
      const dx = pp.x - ch.position.x, dz = pp.z - ch.position.z, d = Math.hypot(dx, dz);
      if (d > 1.9) {
        const k = (d - 1.2) / d, side = i ? 0.5 : -0.5;
        _goto.set(ch.position.x + dx * k - dz / d * side, num(pp.y), ch.position.z + dz * k + dx / d * side);
        npc.goTo(_goto, _run);
      } else {
        if (npc.busy || npc.behavior === 'goto') behave(npc, 'idle');
        if (typeof ch.face === 'function') ch.face(Math.atan2(dx, dz));
      }
    }
  }
  function wantStance(lvl) {
    if (held || lvl === 0) return 'idle';
    if (wstate() === 'search') return 'search';
    return lvl >= 3 || sinceShot() < 6 ? 'attack' : 'arrest';
  }

  // ------------------------------------------------------------------ unit brains
  function pruneOfficers(u) {
    for (let i = u.officers.length - 1; i >= 0; i--) {
      const npc = u.officers[i];
      if (npc.alive === false || !npc.character || npc.character.alive === false) {
        u.officers.splice(i, 1);
        corpses.push({ npc, t: 0 });
      }
    }
  }
  function hasDriver(u) {
    const v = u.vehicle;
    if (!v || !v.driver) return false;
    for (let i = 0; i < u.officers.length; i++) if (u.officers[i].character === v.driver) return true;
    return false;
  }
  function allSeated(u) {
    for (let i = 0; i < u.officers.length; i++) if (u.officers[i].character.vehicle !== u.vehicle) return false;
    return true;
  }
  /** Get everybody (back) into the car. Returns true once the car can drive. */
  function remount(u, dt) {
    const v = u.vehicle;
    let seated = 0, n = u.officers.length;
    for (let i = 0; i < n; i++) {
      const npc = u.officers[i], ch = npc.character;
      if (ch.vehicle === v) { seated++; continue; }
      if (ch.vehicle) { unseat(npc, 'left'); continue; }
      v.doorPosition(i === 0 ? 'left' : 'right', _v);
      const d2 = dist2(ch.position, _v);
      if (d2 < 3.2 * 3.2 || (u.t > 7 && (d2 < 100 || outOfView(ch.position.x, ch.position.z, 25, false)))) {
        if (seat(npc, v, i)) { seated++; continue; }
      }
      if (u.stance !== 'remount' || u.orderT > 4) {
        if (typeof npc.enterVehicle === 'function') npc.enterVehicle(v, i); else npc.goTo(_v, _run);
      }
    }
    if (u.stance !== 'remount' || u.orderT > 4) { u.stance = 'remount'; u.orderT = 0; }
    if (u.t > 12) {      // stragglers are left behind as a foot patrol
      for (let i = n - 1; i >= 0; i--) {
        const npc = u.officers[i];
        if (npc.character.vehicle === v) continue;
        u.officers.splice(i, 1);
        const f = makeUnit('foot', u.leaving ? 'leave' : 'onfoot', null);
        f.officers.push(npc); f.leaving = u.leaving; f.position.copy(npc.character.position);
      }
      n = u.officers.length;
    }
    if (n > 0 && seated === n && !hasDriver(u)) {     // nobody took the wheel: shuffle the first one over
      unseat(u.officers[0], 'left'); seat(u.officers[0], v, 0);
    }
    return n > 0 && seated === n && hasDriver(u);
  }

  function dismount(u) {
    for (let i = 0; i < u.officers.length; i++) unseat(u.officers[i], i === 0 ? 'left' : 'right');
    u.stance = ''; u.order = '';
    if (u.vehicle && u.vehicle.controls) { u.vehicle.controls.throttle = 0; u.vehicle.controls.handbrake = true; }
  }

  function leaveStep(u, pp) {
    const v = u.vehicle;
    if (v) {
      if (u.officers.length === 0) { abandonVehicle(u); removeUnitIfEmpty(u); return; }
      if (!allSeated(u) || !hasDriver(u)) {
        if (!remount(u, 0)) { if (u.t > 120) removeUnit(u); return; }
        u.stance = 'gone';
      }
      attachDriver(u);
      if (v.controls) v.controls.handbrake = false;
      siren(u, false);
      orderCruise(u);
    } else if (u.stance !== 'away' || u.orderT > 8) {
      u.stance = 'away'; u.orderT = 0;
      for (let i = 0; i < u.officers.length; i++) {
        const npc = u.officers[i], cp = npc.character.position;
        const dx = cp.x - pp.x, dz = cp.z - pp.z, d = Math.hypot(dx, dz) || 1;
        _goto.set(cp.x + dx / d * 60, num(cp.y), cp.z + dz / d * 60);
        npc.goTo(_goto, d > 40 ? _run : _walk);
      }
    }
    const far = Math.sqrt(dist2(u.position, pp));
    if (outOfView(u.position.x, u.position.z, 45, true) || far > 200 || (u.t > 60 && far > 60) || u.t > 120) removeUnit(u);
  }
  function removeUnitIfEmpty(u) { if (!u.vehicle && u.officers.length === 0) removeUnit(u); }

  function think(u, dt) {
    const pp = playerPos();
    if (!pp) return;
    const lvl = level(), p = game.player, v = u.vehicle;
    u.t += dt; u.age += dt; u.orderT += dt;
    if (u.pending > 0) return;
    pruneOfficers(u);
    if (v && (v.alive === false || p.vehicle === v)) abandonVehicle(u);
    if (!u.vehicle && u.officers.length === 0) { removeUnit(u); return; }
    if (u.vehicle && u.officers.length === 0 && u.mode !== 'block') { abandonVehicle(u); removeUnit(u); return; }
    const d = Math.sqrt(dist2(u.position, pp));

    if (held) {
      if (u.driver) orderStop(u);
      stance(u, 'idle');
      return;
    }
    if (lvl === 0 && u.mode !== 'ambient' && u.mode !== 'leave') { u.mode = 'leave'; u.leaving = true; u.t = 0; u.stance = ''; siren(u, false); }
    if (lvl > 0 && (u.mode === 'ambient' || u.mode === 'leave')) {
      u.leaving = false; u.t = 0; u.order = ''; u.stance = '';
      u.mode = u.vehicle ? (hasDriver(u) ? 'chase' : 'remount') : 'onfoot';
      if (u.vehicle) siren(u, true);
    }
    const catchable = !p.inVehicle || stillT > 1.2;

    switch (u.mode) {
      case 'ambient':
        orderCruise(u);
        if (d > 260 || (d > 200 && outOfView(u.position.x, u.position.z, 200, false))) removeUnit(u);
        break;
      case 'chase': {
        if (!hasDriver(u)) { u.mode = 'remount'; u.t = 0; break; }
        if (u.vehicle.controls) u.vehicle.controls.handbrake = false;
        if (wstate() === 'search') { orderSearch(u); break; }
        orderChase(u, lvl);
        if (catchable && d < (p.inVehicle ? 16 : 24) && u.officers.length) { orderStop(u); u.mode = 'stopping'; u.t = 0; }
        else if (d > 320 && outOfView(u.position.x, u.position.z, 200, false)) removeUnit(u);     // hopelessly behind: respawn closer
        break;
      }
      case 'stopping':
        orderStop(u);
        if (Math.abs(num(u.vehicle.speed)) < 2.2 || u.t > 2.5) { dismount(u); u.mode = 'onfoot'; u.t = 0; }
        else if (!catchable && d > 30) { u.mode = 'chase'; u.order = ''; }
        break;
      case 'onfoot': {
        stance(u, wantStance(lvl));
        if (!u.vehicle) {
          if (d > 150 && outOfView(u.position.x, u.position.z, 120, false)) removeUnit(u);
          break;
        }
        const fleeing = p.inVehicle && playerSpeed() > 6;
        if (u.t > 2.5 && (fleeing || d > 55 || (wstate() === 'search' && u.t > 10 && d > 40))) { u.mode = 'remount'; u.t = 0; u.stance = ''; }
        break;
      }
      case 'remount':
        if (!u.vehicle) { u.mode = 'onfoot'; break; }
        if (remount(u, dt)) { u.mode = 'chase'; u.t = 0; u.order = ''; u.stance = ''; }
        else if (u.officers.length === 0) { abandonVehicle(u); removeUnit(u); }
        else if (catchable && d < 18 && u.t > 1.5 && !hasDriver(u)) { dismount(u); u.mode = 'onfoot'; u.t = 0; }
        break;
      case 'block':
        stance(u, d < 75 ? wantStance(Math.max(lvl, 3)) : 'idle');
        if ((d > 190 || (u.age > 55 && d > 80)) && outOfView(u.position.x, u.position.z, 80, false)) removeUnit(u);
        else if (u.age > 120) { u.mode = 'leave'; u.leaving = true; u.t = 0; u.stance = 'remount'; }
        break;
      case 'leave':
        leaveStep(u, pp);
        break;
      default: u.mode = u.vehicle ? 'chase' : 'onfoot';
    }
  }

  // ------------------------------------------------------------------ spawning
  function trySpawnCar(lvl, mode) {
    const nav = game.world.nav, pp = playerPos();
    if (!nav || !pp || typeof nav.randomLanePoint !== 'function') return false;
    const lenient = failStreak >= 5;
    for (let i = 0; i < 3; i++) {
      const lp = nav.randomLanePoint(pp, mode === 'ambient' ? 100 : SPAWN_MIN, mode === 'ambient' ? 170 : SPAWN_MAX, game.rng);
      if (!lp) continue;
      const x = lp.x, z = lp.z, yaw = lp.yaw;
      // prefer lanes that head towards the player
      if (mode !== 'ambient' && failStreak < 3 && Math.sin(yaw) * (pp.x - x) + Math.cos(yaw) * (pp.z - z) < 0) continue;
      if (!outOfView(x, z, SPAWN_MIN - 5, lenient)) continue;
      _v.set(x, 0, z);
      if (game.vehicles.nearest(_v, 9)) continue;
      if (real(game.world) && typeof game.world.isWater === 'function' && game.world.isWater(x, z)) continue;
      const u = spawnCar(x, z, yaw, lvl, mode);
      if (u) { failStreak = 0; return true; }
    }
    failStreak++;
    return false;
  }

  function trySpawnFoot(lvl) {
    const nav = game.world && game.world.nav, pp = playerPos();
    if (!nav || !pp || typeof nav.randomSidewalkPoint !== 'function') return false;
    const sp = nav.randomSidewalkPoint(pp, 40, 85, game.rng);
    if (!sp || !outOfView(sp.x, sp.z, 38, false)) return false;
    const npc = spawnOfficer(sp.x, sp.z, num(sp.yaw), lvl);
    if (!npc) return false;
    const u = makeUnit('foot', 'onfoot', null);
    u.officers.push(npc); u.position.copy(npc.character.position);
    evSpawn.unit = u; events.emit('police:spawned', evSpawn); evSpawn.unit = null;
    return true;
  }

  const edgeOf = (nav, e) => (typeof e === 'number' ? (typeof nav.edge === 'function' ? nav.edge(e) : nav.edges[e]) : e);
  function tryRoadblock(lvl) {
    const nav = game.world.nav, p = game.player, pp = playerPos();
    if (!nav || !pp || typeof nav.nearestRoad !== 'function' || typeof nav.nextEdges !== 'function') return false;
    const r = nav.nearestRoad(pp.x, pp.z, 14);
    if (!r) return false;
    let edge = edgeOf(nav, r.edge);
    if (!edge) return false;
    const vel = p.velocity;
    let sign = num(vel.x) * edge.dirX + num(vel.z) * edge.dirZ >= 0 ? 1 : -1;
    let left = sign > 0 ? (1 - r.t) * edge.length : r.t * edge.length;
    let want = 115 + rnd() * 45, t = -1;
    for (let hop = 0; hop < 7; hop++) {
      if (left >= want) {
        const along = (sign > 0 ? edge.length - left : left) + sign * want;      // metres from a
        t = along / edge.length;
        break;
      }
      want -= left;
      const node = sign > 0 ? edge.b : edge.a;
      const exits = nav.nextEdges(node, edge.id);
      let best = null, bestA = 9;
      for (let i = 0; i < exits.length; i++) {
        const ex = exits[i];
        if (ex.turn === 'uturn') continue;
        const a = Math.abs(num(ex.angle));
        if (a < bestA) { bestA = a; best = ex; }
      }
      if (!best) return false;
      edge = edgeOf(nav, best.edge); sign = best.dirSign >= 0 ? 1 : -1;
      if (!edge) return false;
      left = edge.length;
    }
    if (t < 0 || edge.length < 34) return false;
    const margin = 15 / edge.length;
    t = Math.max(margin, Math.min(1 - margin, t));
    const cx = edge.ax + (edge.bx - edge.ax) * t, cz = edge.az + (edge.bz - edge.az) * t;
    if (Math.hypot(cx - pp.x, cz - pp.z) < 95) return false;
    _v.set(cx, 0, cz);
    if (game.vehicles.nearest(_v, 10)) { if (real(game.traffic)) game.traffic.clearArea(_v, 14); return false; }
    if (real(game.traffic)) game.traffic.clearArea(_v, 16);
    if (real(game.peds)) game.peds.clearArea(_v, 10);
    const half = Math.max(2.4, Math.min(4.2, num(edge.width, 9) * 0.27));
    const tx = edge.dirX * sign, tz = edge.dirZ * sign;          // travel direction of the player
    const lx = tz, lz = -tx;                                      // left of travel
    const yaw = Math.atan2(tx, tz);
    for (let k = 0; k < 2; k++) {
      const sd = k ? -1 : 1;
      const job = { car: true, lvl, x: cx + lx * half * sd + tx * (k ? 0.6 : -0.6), z: cz + lz * half * sd + tz * (k ? 0.6 : -0.6), yaw: yaw + Math.PI / 2 * sd + 0.22, bx: tx, bz: tz };
      if (k === 0) blockCar(job); else jobs.push(job);
    }
    stats.roadblocks++;
    evBlock.x = cx; evBlock.z = cz; events.emit('police:roadblock', evBlock);
    return true;
  }
  function blockCar(j) {
    const u = spawnCar(j.x, j.z, j.yaw, j.lvl, 'block', j.bx, j.bz);
    if (u && u.vehicle.controls) u.vehicle.controls.handbrake = true;
  }
  function hasBlock() { for (let i = 0; i < units.length; i++) if (units[i].mode === 'block') return true; return false; }
  function footUnits() { let n = 0; for (let i = 0; i < units.length; i++) if (units[i].kind === 'foot' && units[i].mode !== 'leave') n++; return n; }

  function manage(dt) {
    const lvl = level(), p = game.player;
    refreshCaps();
    if (lvl === 0) {
      if (!ambient || !canCars() || units.length > 0) return;
      ambientT -= dt;
      if (ambientT <= 0) { ambientT = trySpawnCar(0, 'ambient') ? 35 + rnd() * 40 : 4; }
      return;
    }
    if (held) return;
    spawnT -= dt; blockT -= dt;
    const cars = carCount();
    if (lvl >= 3 && blockT <= 0 && canCars() && p.inVehicle && playerSpeed() > 9 && wstate() === 'pursuit' && !hasBlock() && cars + 2 <= caps.hard) {
      blockT = tryRoadblock(lvl) ? 26 - lvl * 2 : 3;
      return;
    }
    if (spawnT > 0) return;
    spawnT = 0.6;
    const off = officerCount();
    if (cars < caps.cars && canCars() && (off < caps.officers || !canOfficers())) {
      if (trySpawnCar(lvl, 'chase')) spawnT = SPAWN_GAP[lvl] * (cars === 0 ? 0.5 : 1);
    } else if (!p.inVehicle && canOfficers() && footUnits() < FOOT_CAP[lvl] && off + 2 * Math.max(0, caps.cars - cars) < caps.officers && wstate() === 'pursuit') {
      if (trySpawnFoot(lvl)) spawnT = SPAWN_GAP[lvl] * 2;
    }
  }

  function sweep(dt) {
    const pp = playerPos();
    for (let i = wrecks.length - 1; i >= 0; i--) {
      const w = wrecks[i]; w.t += dt;
      const v = w.vehicle;
      const taken = game.player && game.player.vehicle === v;
      if (taken) { wrecks.splice(i, 1); continue; }
      if (!pp || w.t > (wrecks.length > 2 ? 30 : 90) || (w.t > 6 && outOfView(v.position.x, v.position.z, 45, false))) { wrecks.splice(i, 1); removeVehicle(v); }
    }
    for (let i = corpses.length - 1; i >= 0; i--) {
      const c = corpses[i]; c.t += dt;
      const cp = c.npc.character && c.npc.character.position;
      if (!pp || !cp || c.t > 40 || (c.t > 8 && outOfView(cp.x, cp.z, 30, false))) { corpses.splice(i, 1); removeNpc(c.npc); }
    }
  }

  function arrestCheck(dt) {
    const lvl = level(), p = game.player, pp = playerPos();
    if (!pp || held || lvl < 1 || lvl > 2 || p.alive === false || p.busted || p.wasted) { arrestT = 0; return; }
    const stopped = !p.inVehicle || Math.abs(num(p.vehicle && p.vehicle.speed)) < 1.5;
    let close = false;
    if (stopped && sinceShot() > ARREST_TIME) {
      const r = p.inVehicle ? ARREST_RADIUS + 1.2 : ARREST_RADIUS, r2 = r * r;
      for (let i = 0; i < units.length && !close; i++) {
        const offs2 = units[i].officers;
        for (let k = 0; k < offs2.length; k++) {
          const npc = offs2[k];
          if (!onFoot(npc)) continue;
          const st = npc.character.state;
          if (st === 'ragdoll' || st === 'dead') continue;
          if (dist2(npc.character.position, pp) < r2) { close = true; break; }
        }
      }
    }
    if (close) arrestT += dt; else arrestT = Math.max(0, arrestT - dt * 2);
    if (arrestT >= ARREST_TIME) {
      arrestT = 0;                 // 'player:busted' puts every unit on hold
      stats.arrests++;
      if (typeof p.arrest === 'function') p.arrest();
    }
  }

  function onReset() { clear(); }

  const police = {
    name: 'police',
    units, stats,
    get enabled() { return enabled; },
    get ambient() { return ambient; },
    set ambient(v) { ambient = !!v; },
    get carCount() { return carCount(); },
    get officerCount() { return officerCount(); },
    get caps() { return refreshCaps(); },
    get arrestProgress() { return Math.min(1, arrestT / ARREST_TIME); },
    setEnabled(on) {
      on = on !== false;
      if (on === enabled) return;
      enabled = on;
      if (!on) clear();
    },
    clear,

    init() {
      const on = (n, f) => offs.push(events.on(n, f));
      on('flow:newGame', onReset); on('flow:respawned', onReset); on('flow:menu', onReset);
      // build the patrol-car model once during loading, so the first unit of a chase does not cause a hitch
      if (real(game.vehicles)) {
        try { setSpawnPos(0, -40, 0); _vehOpts.yaw = 0; const v = game.vehicles.spawn('police', _vehOpts); if (v) game.vehicles.despawn(v); }
        catch (err) { game._report && game._report('police', 'prewarm', err); }
      }
      on('player:busted', () => { held = true; });
      on('player:wasted', () => { held = true; });
      on('player:spawned', () => { if (held) clear(); });
      on('vehicle:despawned', (e) => {       // somebody else removed one of our cars
        const v = e && e.vehicle;
        if (!v) return;
        for (let i = 0; i < units.length; i++) if (units[i].vehicle === v) { units[i].vehicle = null; units[i].driver = null; units[i].kind = 'foot'; if (units[i].mode !== 'leave') units[i].mode = 'onfoot'; }
        for (let i = wrecks.length - 1; i >= 0; i--) if (wrecks[i].vehicle === v) wrecks.splice(i, 1);
      });
    },

    update(dt) {
      dt = num(dt);
      if (!enabled || dt <= 0 || !real(game.player) || game.mode === 'boot') return;
      const t0 = performance.now();
      const p = game.player;
      // live positions for the minimap
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (u.vehicle) u.position.copy(u.vehicle.position);
        else if (u.officers.length) u.position.copy(u.officers[0].character.position);
        u.thinkT += dt;
      }
      stillT = p.inVehicle && Math.abs(num(p.vehicle && p.vehicle.speed)) < 2 ? stillT + dt : 0;
      const lvl = level();
      if (lvl !== lastLevel) {
        if (lvl > lastLevel && lastLevel === 0) { spawnT = 1.2; blockT = 8; }
        lastLevel = lvl;
      }
      arrestCheck(dt);
      if (jobs.length) runJob();
      // one unit brain per frame (each unit still thinks every 0.2 s or faster)
      if (units.length) {
        cursor = (cursor + 1) % units.length;
        const u = units[cursor];
        if (u.thinkT >= 0.2 || units.length > 12) { const tdt = u.thinkT; u.thinkT = 0; think(u, tdt); }
      }
      manage(dt);
      if ((game.time.frame & 31) === 0) sweep(dt * 32);
      stats.thinkMs += (performance.now() - t0 - stats.thinkMs) * 0.05;
    },

    dispose() {
      for (const off of offs) { if (typeof off === 'function') off(); }
      offs.length = 0;
      clear();
    },
  };
  return police;
}
