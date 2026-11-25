// police — the response to the wanted level. See ARCHITECTURE.md ("police").
// Spawns patrol cars (two officers each, driven through game.aiDrivers), foot officers and, from level 3,
// roadblocks around the player, always out of view. Officers are game.npcs actors (preset 'cop', team 'police';
// special forces use preset 'swat' when the character module has it, else 'cop').
// Level 0: ambient patrols — now and then a patrol car cruising in traffic and a foot patrol (a pair of cops, sometimes
//          a 3-man special-forces squad with rifles) walking the sidewalks. They are ordinary witnesses for wanted.js:
//          a crime in their sight gives stars at once, and they join the pursuit.
// Level 1: one patrol car; officers close in and arrest (a cop within 2.5 m of a player who is on foot or in a nearly
//          stopped car, for 1.5 s, while the player is not shooting → player.arrest()).
// Level 2: more cars; they return fire when the player shot in the last seconds (resisting).
// Level 3: shoot to kill, roadblocks, faster / more aggressive cars, the special-forces van ('swat' armoured van,
//          4 officers with SMGs / rifles).
// Level 4: more swat vans, 'police_suv' units (police livery), SMGs, swat foot squads.
// Level 5: + the police helicopter (ai/heli.js: orbits the player at 25–60 m, a gunner fires rifle bursts, searchlight
//          at night, can be shot down) and the armoured 'tank' (ai/armor.js: slow, very heavy, rams cars, the turret
//          tracks the player and fires a shell every ~4.6 s → combat.explode). Both count toward the car caps.
// Without line of sight (wanted.state 'search') units comb the area around wanted.lastKnownPosition (the helicopter
// sweeps it with its searchlight). When the level clears they holster, get back in, drive off without sirens and
// despawn out of view; the helicopter climbs away.
// Friendly fire: every police character / vehicle is shielded (ai/armor.js shield): damage whose source is the police
// (stray bullets, a team-mate's car, a tank shell) is ignored. Cars stuck for long are respawned out of view.
//
// API beyond the contract
//   units            live array of { id, kind: 'car'|'foot'|'block'|'heli'|'tank', mode, vehicle|null, officers: Npc[],
//                    position: Vector3, heli?: Heli, rig?: TankRig, swat: bool }
//   mode             'ambient' | 'chase' | 'stopping' | 'onfoot' | 'remount' | 'leave' | 'block' | 'hold' | 'air' | 'armor'
//   carCount, officerCount, caps → { cars, officers, hard } for the current level and quality (hard = absolute car
//                    limit including a roadblock: 4 on low, 6 on medium, 8 on high)
//   arrestProgress   0..1 (HUD may show a "teslim ol" ring)
//   ambient          bool (default true): occasional patrol cars / foot patrols at level 0
//   heli, tank       the active helicopter / tank unit (or null);  swatPreset  'swat' | 'cop' (what special forces wear)
//   stats { spawnedCars, spawnedOfficers, roadblocks, arrests, despawned, thinkMs, ambientCars, ambientFoot, swatVans,
//           helis, tanks, helisDown, tanksDown, stuckRespawns }
//   clear()          remove every unit right now;  dispose()
//   force(kind)      tests / missions: spawn 'patrol' | 'patrolSwat' | 'car' | 'swat' | 'roadblock' | 'heli' | 'tank' now → bool
//                    | 'patrolCar' (level-0 patrol car in traffic)
//   Event 'police:spawned' { unit } (reused payload), 'police:roadblock' { x, z }, 'police:heliDown' { heli, byPlayer },
//   'police:armorDown' { vehicle, byPlayer }.
// Needs real vehicles + aiDrivers for cars and real npcs for officers; whatever is missing is simply not spawned.
// Witness reaction (wave 3): on every 'wanted:crime' that counts, each unit with an officer who saw it (line of sight
// within REACT_SIGHT m, the cop wanted.js named as the witness, or earshot for gunfire / explosions) reacts AT ONCE (its
// brain runs in the same frame): ambient patrols join the pursuit, sirens go on, patrol cars chase (aiDrivers.chase).
// Violent crimes (wanted.violent: shooting, killing, armed assault, running people over, attacking the police,
// explosions) → officers draw and engage (npcs.attack) on sight at every level, cars stop near a player on foot and the
// crew gets out shooting; non-violent crimes (car theft, property damage, a fist fight) → chase and arrest, switching to
// gunfire when the player resists (aims a gun near officers → wanted.markViolent(), shoots, hits or rams a cop). Officers
// whose fight dropped (target lost for long) are re-ordered to attack while the stance is 'attack'; at level 0 every
// officer is calmed (provocation cleared) so a leaving patrol never re-engages. A bark ('chase' / 'arrest') is shouted
// through audio.barks when available. stats.reactions counts reacting units.
import * as THREE from 'three';
import { PRESETS } from '../entities/characterModel.js';
import { createHeli, createHeliLight, prewarmHeli } from './heli.js';
import { createTankRig, shield, unshield, armorExplode } from './armor.js';

const CAR_CAP = [1, 1, 2, 3, 4, 6];            // by level (index 0 = ambient patrol); level 5 includes heli + tank
const FOOT_CAP = [0, 1, 2, 2, 2, 2];           // extra foot officers while the player is on foot
const SPAWN_GAP = [0, 4.5, 3.5, 2.8, 2.2, 1.6];
const AGGRESSION = [0, 0.3, 0.45, 0.65, 0.8, 1];
const CHASE_SPEED = [12, 24, 28, 32, 36, 40];
const ACCURACY = [0.3, 0.3, 0.35, 0.45, 0.55, 0.65];
const SUV_SHARE = [0, 0, 0, 0, 0.55, 0.5];      // 'police_suv'
const SWAT_SHARE = [0, 0, 0, 0.4, 0.45, 0.4];    // 'swat' armoured van with 4 special-forces officers
const SWAT_VANS = [0, 0, 0, 1, 2, 2];
const AMBIENT_CAR_GAP = [35, 75], AMBIENT_FOOT_GAP = [30, 70];
const STUCK_RESPAWN = 9, HELI_DELAY = 3, HELI_RESPAWN = 35, TANK_DELAY = 6, TANK_RESPAWN = 45;
const TANK_COLOR = 0x2c3542, SWAT_COLOR = 0x1d2a44, TANK_HEALTH = 4000;
const ARREST_RADIUS = 2.5, ARREST_TIME = 1.5;
const REACT_SIGHT = 70, REACT_RAYS = 10, ENGAGE_DISMOUNT = 45;
const SPAWN_MIN = 70, SPAWN_MAX = 135, FAR_OK = 128;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const real = (s) => !!s && !s.isStub;

export function createPolice(game) {
  const events = game.events;
  const units = [];
  const jobs = [];          // staggered spawn work: one character / roadblock car per frame
  const wrecks = [];        // { vehicle, t } abandoned / destroyed police cars waiting to be removed out of view
  const corpses = [];       // { npc, t }
  const offs = [];
  const stats = {
    spawnedCars: 0, spawnedOfficers: 0, roadblocks: 0, arrests: 0, despawned: 0, thinkMs: 0, ambientCars: 0, ambientFoot: 0,
    swatVans: 0, helis: 0, tanks: 0, helisDown: 0, tanksDown: 0, stuckRespawns: 0, reactions: 0,
  };
  const SWAT_PRESET = PRESETS.indexOf('swat') >= 0 ? 'swat' : 'cop';
  const evHeli = { heli: null, byPlayer: false };
  const evArmor = { vehicle: null, byPlayer: false };
  let heliLight = null, heliT = HELI_DELAY, tankT = TANK_DELAY, ambientFootT = 20, forcedSwat = -1, forcedType = '';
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
  const _vehOpts = { position: _spawnPos, yaw: 0, color: undefined };
  const _heliOpts = { x: 0, z: 0, y: 0, light: null };

  let enabled = true, ambient = true, nextId = 1;
  let spawnT = 2, ambientT = 12, blockT = 10, cursor = 0, failStreak = 0;
  let stillT = 0, arrestT = 0, held = false, lastLevel = 0, hadHostile = false, reacting = false;

  // ------------------------------------------------------------------ helpers
  const level = () => { const w = game.wanted; return real(w) ? Math.max(0, Math.min(5, num(w.level) | 0)) : 0; };
  const wstate = () => (real(game.wanted) ? game.wanted.state : 'none');
  const sinceShot = () => (real(game.wanted) ? num(game.wanted.timeSinceShot, 999) : 999);
  /** The player is known to be violent (or just fired): officers shoot instead of arresting. */
  const aggressive = () => sinceShot() < 6 || (real(game.wanted) && game.wanted.violent === true);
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
    caps.cars = Math.min(CAR_CAP[l], l >= 5 ? Math.max(3, carMax) : carMax);
    caps.hard = Math.max(carMax, caps.cars) + 1;
    caps.officers = Math.max(4, Math.min(14, Math.round(num(q.pedsMax, 10)) + 2));
    return caps;
  }
  function runJob() {
    const j = jobs.shift();
    if (j.car) { blockCar(j); return; }
    const u = j.unit;
    u.pending--;
    if (units.indexOf(u) < 0) return;
    const npc = spawnOfficer(j.x, j.z, j.yaw, j.lvl, j.swat);
    if (!npc) return;
    u.officers.push(npc);
    if (u.mode === 'ambient' && !u.vehicle && u.officers.length > 1) {
      // squad members fall in behind the leader
      const lead = u.officers[0].character.position;
      _goto.set(lead.x + (rnd() - 0.5) * 2, num(lead.y), lead.z + (rnd() - 0.5) * 2);
      npc.goTo(_goto, _walk);
    }
    if (u.kind !== 'block' && u.vehicle) seat(npc, u.vehicle, j.index);      // if that fails he stays next to the car and walks
  }
  function carCount() {
    let n = 0;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (u.mode === 'leave' || u.mode === 'ambient') continue;
      if (u.vehicle || (u.heli && u.heli.state === 'fly')) n++;
    }
    return n;
  }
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

  function spawnOfficer(x, z, yaw, lvl, swat) {
    if (!canOfficers()) return null;
    setSpawnPos(x, groundY(x, z), z);
    _npcOpts.yaw = yaw;
    _npcOpts.preset = swat ? SWAT_PRESET : 'cop';
    _npcOpts.weapon = swat ? (rnd() < 0.5 ? 'rifle' : 'smg') : lvl >= 4 ? 'smg' : lvl === 3 && rnd() < 0.35 ? 'smg' : 'pistol';
    _npcOpts.accuracy = Math.min(0.85, ACCURACY[lvl] + (swat ? 0.12 : 0));
    _npcOpts.health = swat ? 150 : 100;
    _npcOpts.name = swat ? 'Özel Harekat' : undefined;
    let npc = null;
    try { npc = game.npcs.spawn(_npcOpts); } catch (err) { npc = null; }
    if ((!npc || !npc.character) && swat && _npcOpts.preset !== 'cop') {
      _npcOpts.preset = 'cop';
      try { npc = game.npcs.spawn(_npcOpts); } catch (err) { npc = null; }
    }
    if (!npc || !npc.character) return null;
    const ch = npc.character;
    ch.kind = 'cop';
    if (swat) { npc.swat = true; if (typeof ch.armor === 'number') ch.armor = Math.max(ch.armor, 60); }
    shield(ch, { seatedBullet: 0.35 });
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
      heli: null, rig: null, swat: false, stuckT: 0, goalT: 0, retired: false,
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
  function countType(type) { let n = 0; for (let i = 0; i < units.length; i++) if (units[i].vehicle && units[i].vehicle.type === type && units[i].mode !== 'leave') n++; return n; }
  function pickType(lvl, mode) {
    if (mode === 'tank') return 'tank';
    if (forcedType) return forcedType;
    if (mode === 'ambient') return 'police';
    const r = rnd(), vans = countType('swat');
    // from level 3 the first reinforcement is (almost always) the special-forces van
    if (mode !== 'block' && vans < SWAT_VANS[lvl] && (vans === 0 ? r < 0.85 : r < SWAT_SHARE[lvl])) return 'swat';
    if (rnd() < SUV_SHARE[lvl]) return 'police_suv';
    return 'police';
  }
  /** bx / bz: for roadblock cars, the direction "behind the block" (away from the approaching player). */
  function spawnCar(x, z, yaw, lvl, mode, bx = 0, bz = 0) {
    const type = pickType(lvl, mode);
    const tank = type === 'tank', swat = type === 'swat';
    setSpawnPos(x, groundY(x, z) + 0.35, z);
    _vehOpts.yaw = yaw; _vehOpts.color = tank ? TANK_COLOR : swat ? SWAT_COLOR : undefined;
    let vehicle = null;
    try { vehicle = game.vehicles.spawn(type, _vehOpts); } catch (err) { vehicle = null; }
    _vehOpts.color = undefined;
    if (!vehicle) return null;
    vehicle.team = 'police';
    shield(vehicle, tank ? { bullet: 0.12, explosion: 0.45, crash: 0.08 } : swat ? { bullet: 0.5, explosion: 0.8, crash: 0.6 } : {});
    if (tank) {
      vehicle.maxHealth = TANK_HEALTH; vehicle.health = TANK_HEALTH;
      armorExplode(vehicle, 0.02);
      if (vehicle.railKnockout !== undefined) vehicle.railKnockout = false;
    } else if (swat) { vehicle.maxHealth = 1800; vehicle.health = 1800; }
    const u = makeUnit(mode === 'block' ? 'block' : tank ? 'tank' : 'car', tank ? 'armor' : mode, vehicle);
    u.position.copy(vehicle.position);
    u.swat = swat || tank;
    // the crew arrives over the next frames (one character build per frame keeps the spawn hitch small)
    const crew = tank ? 1 : swat ? Math.min(4, vehicle.seatCount || 2) : 2;
    const want = canOfficers() ? Math.min(crew, Math.max(0, refreshCaps().officers - officerCount())) : 0;
    for (let i = 0; i < want; i++) {
      const side = i % 2 ? -1 : 1, row = i >> 1;
      jobs.push(mode === 'block'
        ? { unit: u, index: i, lvl, swat: false, x: x + Math.sin(yaw) * 2.2 * side + bx * 3, z: z + Math.cos(yaw) * 2.2 * side + bz * 3, yaw: Math.atan2(-bx, -bz) }
        : { unit: u, index: i, lvl, swat: u.swat, x: x + Math.cos(yaw) * 1.6 * side - Math.sin(yaw) * row * 1.4, z: z - Math.sin(yaw) * 1.6 * side - Math.cos(yaw) * row * 1.4, yaw });
      u.pending++;
    }
    if (mode !== 'block') attachDriver(u);
    siren(u, mode !== 'ambient');
    if (tank) {
      u.rig = createTankRig(game, vehicle, { kind: 'npc', team: 'police', name: 'Kale Zırhlısı', alive: true, position: vehicle.position, __police: true });
      stats.tanks++;
    }
    if (swat) stats.swatVans++;
    if (mode === 'ambient') stats.ambientCars++;
    stats.spawnedCars++;
    evSpawn.unit = u; events.emit('police:spawned', evSpawn); evSpawn.unit = null;
    return u;
  }

  function removeNpc(npc) {
    try {
      if (npc.character && npc.character.vehicle && typeof npc.character.exitVehicle === 'function' && npc.alive === false) npc.character.exitVehicle('left');
      if (npc.character) unshield(npc.character);
      if (typeof npc.remove === 'function') npc.remove();
    } catch (err) { game._report && game._report('police', 'removeNpc', err); }
  }
  function removeVehicle(v) {
    if (!v) return;
    if (game.player && game.player.vehicle === v) { v.team = 'police'; unshield(v); return; }    // the player stole it: it is theirs now
    if (real(game.aiDrivers)) game.aiDrivers.detach(v);
    if (real(game.vehicles)) game.vehicles.despawn(v);
  }
  function removeUnit(u) {
    const i = units.indexOf(u);
    if (i >= 0) units.splice(i, 1);
    for (let k = 0; k < u.officers.length; k++) removeNpc(u.officers[k]);
    u.officers.length = 0;
    if (u.rig) { u.rig.dispose(); u.rig = null; }
    if (u.heli) { u.heli.dispose(); u.heli = null; }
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
    ambientFootT = 12 + rnd() * 15; heliT = HELI_DELAY; tankT = TANK_DELAY;
    if (heliLight) heliLight.visible = false;
  }
  function abandonVehicle(u) {
    const v = u.vehicle;
    if (!v) return;
    if (real(game.aiDrivers)) game.aiDrivers.detach(v);
    if (v.lights) v.lights.siren = false;
    if (u.rig) { u.rig.dispose(); u.rig = null; }
    wrecks.push({ vehicle: v, t: 0 });
    u.vehicle = null; u.driver = null; u.kind = 'foot';
    if (u.mode === 'chase' || u.mode === 'stopping' || u.mode === 'remount' || u.mode === 'armor') { u.mode = 'onfoot'; u.t = 0; u.stance = ''; }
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

  /** Draw and fight: every officer on foot targets the player; ones whose fight dropped are re-ordered. */
  function engageAll(u) {
    const first = u.stance !== 'attack';
    if (first) { u.stance = 'attack'; u.orderT = 0; }
    const p = game.player, tg = p.character || p, acc = ACCURACY[level()];
    for (let i = 0; i < u.officers.length; i++) {
      const npc = u.officers[i];
      if (!onFoot(npc)) continue;
      if (!first && npc.target === tg && npc.behavior === 'attack') continue;
      if (!first && npc.busy && npc.behavior !== 'goto') continue;          // boarding a car
      if (typeof npc.accuracy === 'number' && npc.accuracy < acc) npc.accuracy = acc;
      npc.attack(p);
      // an officer who just watched the crime already has the weapon up: short reaction time
      if (reacting && typeof npc.reactAt === 'number') npc.reactAt = Math.min(npc.reactAt, game.time.elapsed + 0.3 + rnd() * 0.25);
    }
  }
  /** Level 0 / leaving: lower weapons and forget the provocation (an idle → guard officer must not re-engage). */
  function calm(u) {
    for (let i = 0; i < u.officers.length; i++) {
      const npc = u.officers[i];
      if (npc.alive === false) continue;
      npc.provoked = null; npc.threat = null;
      if (npc.target || npc.behavior === 'attack' || npc.behavior === 'guard') behave(npc, 'idle');
    }
  }
  function stance(u, s) {
    if (s === 'arrest') { closeIn(u); return; }
    if (s === 'attack') { engageAll(u); return; }
    if (u.stance === s && (s !== 'search' || u.orderT < 7)) return;
    u.stance = s; u.orderT = 0;
    for (let i = 0; i < u.officers.length; i++) {
      const npc = u.officers[i];
      if (!onFoot(npc)) continue;
      if (s === 'search') {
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
    return lvl >= 3 || aggressive() ? 'attack' : 'arrest';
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

  // ------------------------------------------------------------------ helicopter / armour / ambient foot brains
  function heliThink(u, lvl, pp) {
    const h = u.heli;
    if (!h || h.state === 'done') { removeUnit(u); return; }
    if (h.state !== 'fly') return;
    const w = game.wanted;
    if (held || lvl < 5) {
      if (h.mode !== 'leave') {
        h.mode = 'leave'; h.engage = false;
        const dx = h.position.x - pp.x, dz = h.position.z - pp.z, d = Math.hypot(dx, dz) || 1;
        h.goal.set(pp.x + dx / d * 400, 0, pp.z + dz / d * 400);
      }
      const d = Math.sqrt(dist2(h.position, pp));
      if (d > 260 || (d > 160 && outOfView(h.position.x, h.position.z, 150, false)) || u.t > 60) removeUnit(u);
      return;
    }
    u.t = 0;
    if (wstate() === 'search') {
      h.mode = 'search'; h.engage = false;
      const lk = w.lastKnownPosition; h.goal.set(lk.x, 0, lk.z);
    } else { h.mode = 'follow'; h.engage = true; }
    if (h.seesPlayer && real(w) && typeof w.reportSighting === 'function' && (h.mode === 'follow' || Math.sqrt(dist2(h.position, pp)) < 70)) w.reportSighting();
  }
  function onHeliDown(h, info) {
    stats.helisDown++;
    heliT = HELI_RESPAWN;
    const byPlayer = isPlayerSource(info && info.source);
    if (byPlayer && real(game.wanted) && typeof game.wanted.crime === 'function') game.wanted.crime('copAirDown', { always: true, position: h.position });
    evHeli.heli = h; evHeli.byPlayer = byPlayer; events.emit('police:heliDown', evHeli); evHeli.heli = null;
  }
  function isPlayerSource(src) {
    const p = game.player;
    if (!src || !p) return false;
    return src === p || src === p.character || src.kind === 'player' || (src.kind === 'vehicle' && (src === p.vehicle || src.isPlayerVehicle === true));
  }
  function spawnHeli(pp) {
    // out of view, behind / beside the camera, ~190 m away
    const cam = game.camera;
    let ang = rnd() * Math.PI * 2;
    if (cam) { cam.getWorldDirection(_c); ang = Math.atan2(-_c.x, -_c.z) + (rnd() - 0.5) * 1.6; }
    const x = pp.x + Math.sin(ang) * 190, z = pp.z + Math.cos(ang) * 190;
    _heliOpts.x = x; _heliOpts.z = z; _heliOpts.y = groundY(x, z) + 58; _heliOpts.light = heliLight;
    let h = null;
    try { h = createHeli(game, _heliOpts); } catch (err) { game._report && game._report('police', 'heli', err); h = null; }
    if (!h) return false;
    h.onDown = onHeliDown;
    const u = makeUnit('heli', 'air', null);
    u.heli = h; u.position.copy(h.position); u.swat = true;
    stats.helis++;
    evSpawn.unit = u; events.emit('police:spawned', evSpawn); evSpawn.unit = null;
    return true;
  }
  function tankThink(u, lvl, pp, d) {
    const v = u.vehicle, p = game.player;
    if (!v) { if (u.officers.length) { u.kind = 'foot'; u.mode = 'onfoot'; } else removeUnit(u); return; }
    if (v.alive === false || p.vehicle === v) {
      abandonVehicle(u);
      if (u.officers.length) { u.kind = 'foot'; u.mode = 'onfoot'; } else removeUnit(u);
      return;
    }
    if (held || lvl < 5) { u.mode = 'leave'; u.leaving = true; u.t = 0; u.stance = ''; u.kind = 'car'; siren(u, false); if (u.rig) u.rig.engage = false; return; }
    if (u.officers.length && !hasDriver(u)) { remount(u, 0); }
    attachDriver(u);
    if (v.controls) v.controls.handbrake = false;
    const rig = u.rig;
    if (rig) { rig.target = p; rig.engage = wstate() === 'pursuit'; }
    if (wstate() === 'search') orderSearch(u);
    else if (p.inVehicle) { if (drive(u, 'tank')) { _chase.aggression = 1; _chase.speed = 15; u.driver.chase(p, _chase); } }   // ram
    else if (d < 15) {
      // too close for the gun: back off to a firing position
      if (u.order !== 'tankBack' || u.orderT > 6) {
        u.order = 'tankBack'; u.orderT = 0;
        const dx = u.position.x - pp.x, dz = u.position.z - pp.z, l = Math.hypot(dx, dz) || 1;
        _goto.set(u.position.x + dx / l * 30, 0, u.position.z + dz / l * 30);
        _gotoOpts.speed = 8; u.driver.goto(_goto, _gotoOpts);
      }
    } else if (d < 34 && u.rig && u.rig.los) orderStop(u);      // firing position
    else if (u.order !== 'tankBack' || u.orderT > 4 || d > 34) { if (drive(u, 'tank')) { _chase.aggression = 0.7; _chase.speed = 13; u.driver.chase(p, _chase); } }
    if (d > 300 && outOfView(u.position.x, u.position.z, 200, false)) removeUnit(u);
  }
  function ambientFoot(u, pp, d) {
    // walk the sidewalks in the player's part of town; the squad follows the leader
    const lead = u.officers[0];
    if (!lead || !onFoot(lead)) return;
    const lp = lead.character.position;
    u.goalT -= 0.2;
    if (u.goalT <= 0) {
      u.goalT = 18 + rnd() * 14;
      let sp = null;
      sp = footPoint(d > 90 ? pp : lp, 20, 60);
      if (sp) {
        _goto.set(sp.x, groundY(sp.x, sp.z), sp.z);
        u.stance = 'walk';
        lead.goTo(_goto, _walk);
        for (let i = 1; i < u.officers.length; i++) {
          const n = u.officers[i];
          if (!onFoot(n)) continue;
          _w.set(_goto.x + (i % 2 ? 1.2 : -1.2), _goto.y, _goto.z - 1.4 * i);
          n.goTo(_w, _walk);
        }
      }
    } else if (u.officers.length > 1 && (game.time.frame & 7) === 0) {
      for (let i = 1; i < u.officers.length; i++) {         // keep up with the leader
        const n = u.officers[i];
        if (!onFoot(n)) continue;
        if (dist2(n.character.position, lp) > 36) { _w.set(lp.x + (i % 2 ? 1 : -1), num(lp.y), lp.z); n.goTo(_w, _run); }
      }
    }
    if ((d > 170 && outOfView(u.position.x, u.position.z, 130, false)) || (u.age > 200 && d > 70 && outOfView(u.position.x, u.position.z, 60, false))) removeUnit(u);
  }

  function think(u, dt) {
    const pp = playerPos();
    if (!pp) return;
    const lvl = level(), p = game.player;
    u.t += dt; u.age += dt; u.orderT += dt;
    if (u.kind === 'heli') { heliThink(u, lvl, pp); return; }
    if (u.pending > 0) return;
    const v = u.vehicle;
    pruneOfficers(u);
    const d = Math.sqrt(dist2(u.position, pp));
    if (u.kind === 'tank' && u.mode === 'armor') { tankThink(u, lvl, pp, d); return; }
    if (v && (v.alive === false || p.vehicle === v)) abandonVehicle(u);
    if (!u.vehicle && u.officers.length === 0) { removeUnit(u); return; }
    if (u.vehicle && u.officers.length === 0 && u.mode !== 'block') { abandonVehicle(u); removeUnit(u); return; }

    if (held) {
      if (u.driver) orderStop(u);
      stance(u, 'idle');
      return;
    }
    if (lvl === 0 && u.mode !== 'ambient' && u.mode !== 'leave') { u.mode = 'leave'; u.leaving = true; u.t = 0; u.stance = ''; siren(u, false); calm(u); }
    if (lvl > 0 && (u.mode === 'ambient' || (u.mode === 'leave' && !u.retired))) {
      u.leaving = false; u.t = 0; u.order = ''; u.stance = '';
      u.mode = u.vehicle ? (hasDriver(u) ? 'chase' : 'remount') : 'onfoot';
      if (u.vehicle) siren(u, true);
    }
    const catchable = !p.inVehicle || stillT > 1.2;

    switch (u.mode) {
      case 'ambient':
        if (!u.vehicle) { ambientFoot(u, pp, d); break; }
        orderCruise(u);
        if (d > 260 || (d > 200 && outOfView(u.position.x, u.position.z, 200, false))) removeUnit(u);
        break;
      case 'chase': {
        if (!hasDriver(u)) { u.mode = 'remount'; u.t = 0; break; }
        if (u.vehicle.controls) u.vehicle.controls.handbrake = false;
        // stuck (wedged against a wall / another car): respawn out of view, or get out and run when close
        const sp = Math.abs(num(u.vehicle.speed));
        u.stuckT = sp < 1.2 && d > 22 ? u.stuckT + dt : Math.max(0, u.stuckT - dt * 2);
        if (u.stuckT > STUCK_RESPAWN && outOfView(u.position.x, u.position.z, 35, true)) { stats.stuckRespawns++; removeUnit(u); break; }
        if (u.stuckT > 6 && d < 60 && u.officers.length) { u.stuckT = 0; dismount(u); u.mode = 'onfoot'; u.t = 0; break; }
        if (wstate() === 'search') { orderSearch(u); break; }
        orderChase(u, lvl);
        // close enough to arrest, or a violent suspect on foot in range: stop and get out (shooting)
        if (u.officers.length && ((catchable && d < (p.inVehicle ? 16 : 24)) || (!p.inVehicle && d < ENGAGE_DISMOUNT && aggressive() && u.kind !== 'tank'))) { orderStop(u); u.mode = 'stopping'; u.t = 0; }
        else if (d > 320 && outOfView(u.position.x, u.position.z, 200, false)) removeUnit(u);     // hopelessly behind: respawn closer
        break;
      }
      case 'stopping':
        if (!u.vehicle) { u.mode = 'onfoot'; break; }
        orderStop(u);
        {
          const sp = Math.abs(num(u.vehicle.speed));
          // never bail out of a fast car (the crew would ragdoll); overshot / the suspect got away: chase again
          if (sp < 2.2 || (u.t > 2.5 && sp < 5)) { dismount(u); u.mode = 'onfoot'; u.t = 0; stance(u, wantStance(lvl)); }
          else if ((!catchable && d > 30) || (catchable && d > ENGAGE_DISMOUNT + 15) || u.t > 6) { u.mode = 'chase'; u.order = ''; u.t = 0; }
        }
        break;
      case 'onfoot': {
        stance(u, wantStance(lvl));
        if (u.stance === 'search' && sees(u, pp, 45) && real(game.wanted)) { game.wanted.reportSighting(); stance(u, wantStance(lvl)); }
        if (!u.vehicle) {
          if (d > 150 && outOfView(u.position.x, u.position.z, 120, false)) removeUnit(u);
          break;
        }
        const fleeing = p.inVehicle && (playerSpeed() > 3 || d > 30);
        if (u.t > 1.5 && (fleeing || d > 55 || (wstate() === 'search' && u.t > 10 && d > 40))) { u.mode = 'remount'; u.t = 0; u.stance = ''; }
        break;
      }
      case 'remount':
        if (!u.vehicle) { u.mode = 'onfoot'; break; }
        if (u.t > 30 && outOfView(u.position.x, u.position.z, 40, true)) { stats.stuckRespawns++; removeUnit(u); break; }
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
    const nav = game.world.nav, pp = spawnCentre();
    if (!nav || !pp || typeof nav.randomLanePoint !== 'function') return false;
    const lenient = failStreak >= 5;
    for (let i = 0; i < 3; i++) {
      const lp = nav.randomLanePoint(pp, mode === 'ambient' ? 100 : mode === 'tank' ? 90 : SPAWN_MIN, mode === 'ambient' ? 170 : mode === 'tank' ? 150 : SPAWN_MAX, game.rng);
      if (!lp) continue;
      const x = lp.x, z = lp.z, yaw = lp.yaw;
      // prefer lanes that head towards the player
      if (mode !== 'ambient' && failStreak < 3 && Math.sin(yaw) * (pp.x - x) + Math.cos(yaw) * (pp.z - z) < 0) continue;
      if (!outOfView(x, z, SPAWN_MIN - 5, lenient)) continue;
      _v.set(x, 0, z);
      if (game.vehicles.nearest(_v, mode === 'tank' ? 12 : 9)) continue;
      if (real(game.world) && typeof game.world.isWater === 'function' && game.world.isWater(x, z)) continue;
      const u = spawnCar(x, z, yaw, lvl, mode);
      if (u) { failStreak = 0; return true; }
    }
    failStreak++;
    return false;
  }

  /** Where reinforcements gather: the player, or the last known position while they are searching. */
  function spawnCentre() {
    const pp = playerPos();
    if (!pp || wstate() !== 'search' || !real(game.wanted)) return pp;
    return game.wanted.lastKnownPosition || pp;
  }
  /** A walkable point minDist..maxDist from `near`: a sidewalk point, else the kerb beside a random lane. Reused object. */
  const _foot = { x: 0, z: 0, yaw: 0 };
  function footPoint(near, minDist, maxDist) {
    const nav = game.world && game.world.nav;
    if (!nav || !near) return null;
    let p = typeof nav.randomSidewalkPoint === 'function' ? nav.randomSidewalkPoint(near, minDist, maxDist, game.rng) : null;
    if (p) { _foot.x = p.x; _foot.z = p.z; _foot.yaw = num(p.yaw); return _foot; }
    p = typeof nav.randomLanePoint === 'function' ? nav.randomLanePoint(near, minDist, maxDist, game.rng) : null;
    if (!p) return null;
    const yaw = num(p.yaw);
    _foot.x = p.x - Math.cos(yaw) * 4.5; _foot.z = p.z + Math.sin(yaw) * 4.5; _foot.yaw = yaw;      // right-hand kerb
    return _foot;
  }
  function trySpawnFoot(lvl) {
    const pp = playerPos();
    const sp = footPoint(pp, 40, 85);
    if (!sp || !outOfView(sp.x, sp.z, 38, false)) return false;
    const swat = lvl >= 4 && rnd() < 0.6;
    const npc = spawnOfficer(sp.x, sp.z, num(sp.yaw), lvl, swat);
    if (!npc) return false;
    const u = makeUnit('foot', 'onfoot', null);
    u.officers.push(npc); u.position.copy(npc.character.position); u.swat = swat;
    evSpawn.unit = u; events.emit('police:spawned', evSpawn); evSpawn.unit = null;
    return true;
  }
  /** Level 0: a pair of cops, or (30 %) a 3-man special-forces squad, walking the sidewalks. */
  function trySpawnPatrol() {
    const pp = playerPos();
    if (!pp) return false;
    for (let k = 0; k < 3; k++) {
      const sp = footPoint(pp, 55, 110);
      if (!sp || !outOfView(sp.x, sp.z, 50, false)) continue;
      if (real(game.world) && typeof game.world.isWater === 'function' && game.world.isWater(sp.x, sp.z)) continue;
      const swat = forcedSwat >= 0 ? forcedSwat === 1 : rnd() < 0.3;
      const n = swat ? 3 : 2;
      if (officerCount() + n > caps.officers) return false;
      const u = makeUnit('foot', 'ambient', null);
      u.swat = swat; u.position.set(sp.x, 0, sp.z); u.goalT = 0.5;
      const yaw = num(sp.yaw);
      for (let i = 0; i < n; i++) {
        jobs.push({ unit: u, index: i, lvl: 0, swat, x: sp.x - Math.sin(yaw) * 1.6 * i + (i % 2 ? 0.8 : -0.8), z: sp.z - Math.cos(yaw) * 1.6 * i, yaw });
        u.pending++;
      }
      stats.ambientFoot++;
      evSpawn.unit = u; events.emit('police:spawned', evSpawn); evSpawn.unit = null;
      return true;
    }
    return false;
  }
  function ambientUnits(foot) {
    let n = 0;
    for (let i = 0; i < units.length; i++) { const u = units[i]; if (u.mode === 'ambient' && (foot ? !u.vehicle : !!u.vehicle)) n++; }
    return n;
  }
  function findKind(kind) { for (let i = 0; i < units.length; i++) if (units[i].kind === kind && units[i].mode !== 'leave') return units[i]; return null; }

  const edgeOf = (nav, e) => (typeof e === 'number' ? (typeof nav.edge === 'function' ? nav.edge(e) : nav.edges[e]) : e);
  function tryRoadblock(lvl, flip) {
    const nav = game.world.nav, p = game.player, pp = playerPos();
    if (!nav || !pp || typeof nav.nearestRoad !== 'function' || typeof nav.nextEdges !== 'function') return false;
    const r = nav.nearestRoad(pp.x, pp.z, 14);
    if (!r) return false;
    let edge = edgeOf(nav, r.edge);
    if (!edge) return false;
    const vel = p.velocity;
    let sign = num(vel.x) * edge.dirX + num(vel.z) * edge.dirZ >= 0 ? 1 : -1;
    if (flip) sign = -sign;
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
      if (!ambient || held || units.length > 4) return;
      const q = game.quality || {};
      const maxFoot = num(q.pedsMax, 10) >= 14 ? 2 : 1;
      ambientT -= dt; ambientFootT -= dt;
      if (ambientT <= 0 && canCars() && ambientUnits(false) < 1) {
        ambientT = trySpawnCar(0, 'ambient') ? AMBIENT_CAR_GAP[0] + rnd() * (AMBIENT_CAR_GAP[1] - AMBIENT_CAR_GAP[0]) : 4;
      }
      if (ambientFootT <= 0 && canOfficers() && ambientUnits(true) < maxFoot) {
        ambientFootT = trySpawnPatrol() ? AMBIENT_FOOT_GAP[0] + rnd() * (AMBIENT_FOOT_GAP[1] - AMBIENT_FOOT_GAP[0]) : 5;
      }
      return;
    }
    if (held) return;
    spawnT -= dt; blockT -= dt;
    let cars = carCount();
    if (lvl >= 5) {
      heliT -= dt; tankT -= dt;
      const pp = playerPos();
      // heli + tank count toward the cap: retire the farthest patrol car to make room for them
      const wantAir = heliT <= 0 && !findKind('heli'), wantArmor = tankT <= 0 && canCars() && !findKind('tank');
      if ((wantAir || wantArmor) && cars >= caps.cars && pp) {
        let far = null, fd = -1;
        for (let i = 0; i < units.length; i++) {
          const u = units[i];
          if (u.kind !== 'car' || !u.vehicle || u.mode === 'leave' || u.mode === 'block' || u.mode === 'ambient') continue;
          const d = dist2(u.position, pp);
          if (d > fd) { fd = d; far = u; }
        }
        if (far) { far.mode = 'leave'; far.leaving = true; far.retired = true; far.t = 0; far.stance = ''; siren(far, false); cars = carCount(); }
      }
      if (pp && heliT <= 0 && !findKind('heli') && cars < caps.cars) {
        heliT = spawnHeli(pp) ? 5 : 3;
        return;
      }
      if (tankT <= 0 && canCars() && !findKind('tank') && cars < caps.cars) {
        tankT = trySpawnCar(lvl, 'tank') ? 8 : 2.5;
        return;
      }
    } else { if (heliT < HELI_DELAY) heliT = Math.max(heliT, HELI_DELAY * 0.5); if (tankT < TANK_DELAY) tankT = Math.max(tankT, TANK_DELAY * 0.5); }
    if (lvl >= 3 && blockT <= 0 && canCars() && p.inVehicle && playerSpeed() > 6 && wstate() === 'pursuit' && !hasBlock() && cars + 2 <= caps.hard) {
      blockT = tryRoadblock(lvl) ? 26 - lvl * 2 : 3;
      return;
    }
    if (spawnT > 0) return;
    spawnT = 0.6;
    const off = officerCount();
    const reserve = lvl >= 5 ? (findKind('heli') ? 0 : 1) + (findKind('tank') ? 0 : 1) : 0;
    if (cars < caps.cars - reserve && canCars() && (off < caps.officers || !canOfficers())) {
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

  // ------------------------------------------------------------------ witness reaction
  function losTo(from, to) {
    const ph = game.physics;
    if (!real(ph) || typeof ph.raycast !== 'function') return true;
    _rayOpts.mask = (ph.groups && ph.groups.STATIC) || 1;
    _c.set(from.x, num(from.y) + 1.5, from.z); _d.set(to.x, num(to.y) + 1.1, to.z);
    return !ph.raycast(_c, _d, _rayOpts);
  }
  /** Does any officer of the unit see the player (one ray: the first officer within range)? */
  function sees(u, pp, range) {
    for (let i = 0; i < u.officers.length; i++) {
      const ch = u.officers[i].character;
      if (!ch || ch.alive === false) continue;
      const cp = ch.vehicle ? ch.vehicle.position : ch.position;
      if (dist2(cp, pp) > range * range) continue;
      return losTo(cp, pp);
    }
    return false;
  }
  function bark(ch, tag) {
    const a = game.audio, b = real(a) ? a.barks : null;
    if (!b || typeof b.speak !== 'function' || !ch) return;
    try { b.speak(ch, tag); } catch (err) { game._report && game._report('police', 'bark', err); }
  }
  /** A unit whose officers witnessed a crime: switch to the pursuit and act on it in this very frame. */
  function react(u) {
    if (u.kind === 'heli' || u.mode === 'armor' || u.mode === 'block' || (u.mode === 'leave' && u.retired)) return false;
    stats.reactions++;
    const lvl = level(), acc = ACCURACY[lvl];
    for (let i = 0; i < u.officers.length; i++) { const n = u.officers[i]; if (typeof n.accuracy === 'number' && n.accuracy < acc) n.accuracy = acc; }
    if (u.mode === 'leave') { u.leaving = false; u.mode = u.vehicle ? (hasDriver(u) ? 'chase' : 'remount') : 'onfoot'; }
    u.stance = ''; u.order = ''; u.orderT = 0;
    if (u.vehicle) siren(u, true);
    u.thinkT = 0;
    reacting = true;
    try { think(u, 0); } finally { reacting = false; }
    return true;
  }
  function onCrime(e) {
    if (!enabled || held || !e || level() === 0 || !real(game.player)) return;
    const pp = playerPos();
    if (!pp) return;
    const cpos = e.position && Number.isFinite(e.position.x) ? e.position : pp;
    const loud = e.reason === 'gunfire' || e.reason === 'explosion' || e.reason === 'vehicleDestroyed' || e.reason === 'copKill';
    const hear = loud ? 40 : 12, h2 = hear * hear, s2 = REACT_SIGHT * REACT_SIGHT;
    let rays = 0, shout = null;
    for (let k = 0; k < units.length; k++) {
      const u = units[k];
      if (u.kind === 'heli' || !u.officers.length) continue;
      let saw = null;
      for (let i = 0; i < u.officers.length && !saw; i++) {
        const npc = u.officers[i], ch = npc.character;
        if (npc.alive === false || !ch || ch.alive === false) continue;
        const cp = ch.vehicle ? ch.vehicle.position : ch.position;
        const d2 = Math.min(dist2(cp, pp), dist2(cp, cpos));
        if (d2 > s2) continue;
        if (ch === e.witness || d2 < h2) saw = ch;
        else if (rays < REACT_RAYS) { rays++; if (losTo(cp, pp) || (cpos !== pp && losTo(cp, cpos))) saw = ch; }
      }
      if (saw && react(u) && !shout && !saw.vehicle) shout = saw;
    }
    if (shout) bark(shout, aggressive() ? 'chase' : 'arrest');
  }
  /** Non-violent suspect aiming a gun near officers on foot = resisting → violent from now on. */
  function resistCheck() {
    const w = game.wanted, p = game.player, pp = playerPos();
    if (!real(w) || w.violent || held || !pp || p.inVehicle || !p.aiming || level() === 0) return;
    const inv = p.inventory;
    if (!inv || !inv.current || inv.current === 'fist') return;
    for (let i = 0; i < units.length; i++) {
      const offs2 = units[i].officers;
      for (let k = 0; k < offs2.length; k++) {
        if (onFoot(offs2[k]) && dist2(offs2[k].character.position, pp) < 30 * 30) { if (typeof w.markViolent === 'function') w.markViolent(); return; }
      }
    }
  }

  function arrestCheck(dt) {
    const lvl = level(), p = game.player, pp = playerPos();
    if (!pp || held || lvl < 1 || lvl > 2 || p.alive === false || p.busted || p.wasted || (real(game.wanted) && game.wanted.violent)) { arrestT = 0; return; }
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
    /** Tests / missions: spawn one thing now (out of view rules apply where they can). kind: 'patrol' | 'patrolSwat' |
     *  'car' | 'swat' | 'roadblock' | 'heli' | 'tank'. Returns true when something was spawned. */
    force(kind) {
      const pp = playerPos(), lvl = Math.max(1, level());
      if (!pp) return false;
      refreshCaps();
      switch (kind) {
        case 'patrol': case 'patrolSwat': { forcedSwat = kind === 'patrolSwat' ? 1 : 0; const ok = trySpawnPatrol(); forcedSwat = -1; return ok; }
        case 'car': case 'swat': case 'tank': {
          if (!canCars()) return false;
          forcedType = kind === 'swat' ? 'swat' : '';
          let ok = false;
          for (let k = 0; k < 8 && !ok; k++) ok = trySpawnCar(kind === 'tank' ? 5 : kind === 'swat' ? Math.max(3, lvl) : lvl, kind === 'tank' ? 'tank' : 'chase');
          forcedType = '';
          return ok;
        }
        case 'patrolCar': {                 // a level-0 patrol car cruising in traffic
          if (!canCars()) return false;
          let ok = false;
          for (let k = 0; k < 8 && !ok; k++) ok = trySpawnCar(0, 'ambient');
          return ok;
        }
        case 'roadblock': return canCars() && (tryRoadblock(Math.max(3, lvl), false) || tryRoadblock(Math.max(3, lvl), true));
        case 'heli': return spawnHeli(pp);
        default: return false;
      }
    },
    get heli() { return findKind('heli'); },
    get tank() { return findKind('tank'); },
    swatPreset: SWAT_PRESET,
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
        for (const type of ['police', 'police_suv', 'swat', 'tank']) {
          try { setSpawnPos(0, -40, 0); _vehOpts.yaw = 0; const v = game.vehicles.spawn(type, _vehOpts); if (v) game.vehicles.despawn(v); }
          catch (err) { game._report && game._report('police', 'prewarm', err); }
        }
      }
      try { prewarmHeli(); } catch (err) { game._report && game._report('police', 'prewarmHeli', err); }
      // build the officer / special-forces looks once during loading (first-use geometry builds cause hitches)
      if (real(game.characters) && typeof game.characters.create === 'function') {
        for (const preset of SWAT_PRESET === 'cop' ? ['cop'] : ['cop', SWAT_PRESET]) {
          try {
            const c = game.characters.create({ preset, team: 'police', kind: 'cop', position: [0, -60, 0], physics: false });
            if (c) game.characters.remove(c);
          } catch (err) { game._report && game._report('police', 'prewarmChars', err); }
        }
      }
      if (num(game.quality && game.quality.dynamicLights, 1) >= 3) {
        try { heliLight = createHeliLight(game); } catch (err) { heliLight = null; }
      }
      on('vehicle:destroyed', (e) => {
        const v = e && e.vehicle;
        if (!v || v.type !== 'tank') return;
        let mine = false;
        for (let i = 0; i < units.length; i++) if (units[i].vehicle === v) mine = true;
        for (let i = 0; i < wrecks.length; i++) if (wrecks[i].vehicle === v) mine = true;
        if (!mine) return;
        stats.tanksDown++; tankT = TANK_RESPAWN;
        const byPlayer = isPlayerSource(e.info && e.info.source);
        if (byPlayer && real(game.wanted) && typeof game.wanted.crime === 'function') game.wanted.crime('armorDown', { always: true, position: v.position });
        evArmor.vehicle = v; evArmor.byPlayer = byPlayer; events.emit('police:armorDown', evArmor); evArmor.vehicle = null;
      });
      on('wanted:crime', onCrime);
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
        if (u.heli) { u.heli.update(dt); u.position.copy(u.heli.position); }
        else if (u.vehicle) u.position.copy(u.vehicle.position);
        else if (u.officers.length) u.position.copy(u.officers[0].character.position);
        if (u.rig) u.rig.update(dt);
        u.thinkT += dt;
      }
      stillT = p.inVehicle && Math.abs(num(p.vehicle && p.vehicle.speed)) < 2 ? stillT + dt : 0;
      const lvl = level();
      if (lvl !== lastLevel) {
        if (lvl > lastLevel && lastLevel === 0) { spawnT = 1.2; blockT = 8; }
        if (lvl >= 5 && lastLevel < 5) { heliT = Math.min(heliT, HELI_DELAY); tankT = Math.min(tankT, TANK_DELAY); }
        lastLevel = lvl;
      }
      arrestCheck(dt);
      if ((game.time.frame & 7) === 3) resistCheck();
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
