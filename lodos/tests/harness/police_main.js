// police: spawning out of view, caps per level, bust at level 1, shot at level 3, stand-down, roadblock.
//   node tools/harness.mjs tests/harness/police_main.js --seconds 400
import { bootPolice, inFrustum, r2 } from './police_common.js';

const { game, R, check, shot, road, finish } = await bootPolice();
const { player, wanted, police, events, vehicles, characters, npcs, aiDrivers } = game;
const adv = (s) => game.advance(s);
try {
  const at = road(0, 0);
  player.spawn({ x: at.x, z: at.z, yaw: at.yaw });
  adv(1);
  const P = player.position;
  const spawns = [];
  events.on('police:spawned', (e) => {
    const u = e.unit, x = u.position.x, z = u.position.z, d = Math.hypot(x - P.x, z - P.z);
    spawns.push({ kind: u.kind, mode: u.mode, d: r2(d), visible: inFrustum(game, x, z) && d < 128, type: u.vehicle && u.vehicle.type, n: u.officers.length });
  });
  let busted = 0, wasted = 0;
  events.on('player:busted', () => busted++); events.on('player:wasted', () => wasted++);
  const census = () => ({ units: police.units.length, cars: police.carCount, officers: police.officerCount, vehicles: vehicles.list.length, chars: characters.list.length, npcs: npcs.list.length, drivers: aiDrivers.list ? aiDrivers.list.length : -1 });

  // ambient patrol at level 0
  adv(40);
  R.n.ambient = census();
  check('ambient patrol appears', police.units.length <= 3 && spawns.length >= 1 && spawns.every((x) => x.mode === 'ambient'), spawns);
  police.clear();
  police.ambient = false;      // keep the level tests free of level-0 patrols

  // --- level 1: stationary on foot → busted
  wanted.setLevel(1);
  let t = 0, firstUnitT = -1, minD = 999, hp0 = player.health;
  while (t < 90 && !busted) {
    adv(0.25); t += 0.25;
    if (firstUnitT < 0 && police.units.length) firstUnitT = t;
    if (wanted.level === 0) wanted.setLevel(1);
    for (const u of police.units) for (const o of u.officers) if (!o.character.vehicle) minD = Math.min(minD, Math.hypot(o.character.position.x - P.x, o.character.position.z - P.z));
    if (Math.abs(t - 14) < 0.01 || (police.arrestProgress > 0.5 && !R.n.shotArrest)) { R.n.shotArrest = 1; await shot('L1_t' + Math.round(t)); }
  }
  R.n.level1 = { firstUnitT, bustedT: t, busted, minOfficerDist: r2(minD), healthLost: r2(hp0 - player.health), ...census(), modes: police.units.map((u) => u.mode) };
  check('level 1: busted, not shot', busted === 1 && wasted === 0 && hp0 - player.health < 1, R.n.level1);
  await shot('busted');
  adv(6);     // self-respawn (no flow) → everything cleaned up
  check('cleanup after bust', police.units.length === 0 && wanted.level === 0 && npcs.list.length === 0 && vehicles.list.length === 0, census());

  // --- level 3: stationary on foot → shot
  player.teleport(at.x, 0, at.z, at.yaw); adv(0.5);
  wanted.setLevel(3); t = 0; busted = 0; hp0 = player.health; let firstHitT = -1;
  while (t < 120 && !wasted) {
    adv(0.25); t += 0.25;
    if (wanted.level < 3) wanted.setLevel(3);
    if (firstHitT < 0 && player.health < hp0) { firstHitT = t; await shot('L3_firstHit'); }
  }
  R.n.level3 = { firstHitT, wastedT: t, wasted, busted, ...census() };
  check('level 3: shot dead, not busted', wasted === 1 && busted === 0, R.n.level3);
  adv(6);
  check('cleanup after wasted', police.units.length === 0 && npcs.list.length === 0 && vehicles.list.length === 0, census());

  // --- caps by level (player cannot be hurt or arrested)
  player.teleport(at.x, 0, at.z, at.yaw); adv(0.5);
  player.character.invulnerable = true;
  const realArrest = player.arrest; player.arrest = () => {};
  R.n.caps = {};
  for (let L = 1; L <= 5; L++) {
    wanted.setLevel(L); wanted.lock(true);
    let maxCars = 0, maxOff = 0, maxUnits = 0;
    for (let i = 0; i < 160; i++) {
      adv(0.25);
      if (wanted.state !== 'pursuit') wanted.reportSighting();
      maxCars = Math.max(maxCars, police.carCount); maxOff = Math.max(maxOff, police.officerCount); maxUnits = Math.max(maxUnits, police.units.length);
    }
    const c = police.caps;
    R.n.caps['L' + L] = { maxCars, capCars: c.cars, maxOff, capOff: c.officers, maxUnits, wrecks: vehicles.list.length - police.units.filter((u) => u.vehicle).length };
    check(`caps L${L}`, maxCars <= c.cars && maxCars >= Math.min(c.cars, L >= 4 ? 3 : 1) && maxOff <= c.officers, R.n.caps['L' + L]);
    if (L === 5) await shot('L5_onfoot');
  }
  R.n.spawnTypes = spawns.reduce((m, s) => { const k = s.kind + ':' + (s.type || 'foot'); m[k] = (m[k] || 0) + 1; return m; }, {});
  check('swat (+ police_suv) units at 3–5', (R.n.spawnTypes['car:swat'] || 0) > 0, R.n.spawnTypes);

  // --- stand down
  wanted.lock(false); wanted.clear(); t = 0;
  const before = census();
  let sirens = 0;
  adv(3); for (const u of police.units) if (u.vehicle && u.vehicle.lights.siren) sirens++;
  while (t < 160 && police.units.length) { adv(0.5); t += 0.5; }
  R.n.standDown = { before, t, after: census(), sirensAfter3s: sirens };
  check('stand down: all units gone', police.units.length === 0 && t < 160, R.n.standDown);
  adv(100);
  R.n.afterSweep = census();
  R.n.leftover = vehicles.list.map((v) => ({ type: v.type, alive: v.alive, d: r2(Math.hypot(v.position.x - P.x, v.position.z - P.z)), driver: !!v.driver, mode: v.mode, vis: inFrustum(game, v.position.x, v.position.z) }));
  check('no leftovers', vehicles.list.length <= 1 && npcs.list.length <= 2, R.n.afterSweep);
  police.clear();

  // --- roadblock: player car cruising at level 3
  const car = vehicles.spawn('sedan', { position: [at.x, 0.4, at.z], yaw: at.yaw });
  player.enterVehicle(car, { instant: true }); adv(0.5);
  player.setControl(false);
  const drv = aiDrivers.attach(car); drv.cruise({ speed: 17, obey: false });
  let blocks = 0, blockInfo = null;
  events.on('police:roadblock', (e) => { blocks++; const d = Math.hypot(e.x - P.x, e.z - P.z); if (!blockInfo) blockInfo = { d: r2(d), onRoad: !!game.world.nav.nearestRoad(e.x, e.z, 3) }; });
  wanted.setLevel(3); wanted.lock(true); t = 0;
  let maxSpeed = 0, shotDone = false;
  while (t < 120 && blocks < 2) {
    adv(0.25); t += 0.25; car.health = car.maxHealth; maxSpeed = Math.max(maxSpeed, car.speed);
    if (wanted.state !== 'pursuit') wanted.reportSighting();
    const b = police.units.find((u) => u.mode === 'block');
    if (b && !shotDone && Math.hypot(b.position.x - P.x, b.position.z - P.z) < 38) { shotDone = true; game.cameraRig.update && 0; await shot('roadblock'); }
  }
  const bu = police.units.filter((u) => u.kind === 'block');
  R.n.roadblock = { blocks, t, blockInfo, maxSpeed: r2(maxSpeed), blockUnits: bu.length, ...census() };
  check('roadblock placed ahead on the road', blocks >= 1 && blockInfo && blockInfo.d >= 95 && blockInfo.onRoad, R.n.roadblock);
  wanted.lock(false);
  events.emit('flow:newGame', {});
  check('flow:newGame cleans up', police.units.length === 0 && vehicles.list.length === 1, census());
  wanted.setLevel(2); adv(15);
  police.setEnabled(false);
  check('disable cleans up', police.units.length === 0 && police.enabled === false && npcs.list.length === 0, census());
  adv(10);
  check('disabled spawns nothing', police.units.length === 0, census());
  player.arrest = realArrest;

  R.n.spawnCount = spawns.length;
  R.n.visibleSpawns = spawns.filter((s) => s.visible && s.mode !== 'block').length;
  R.n.minSpawnDist = Math.min(...spawns.map((s) => s.d));
  R.n.blockSpawnDist = spawns.filter((s) => s.mode === 'block').map((s) => s.d);
  check('units spawn out of view', R.n.visibleSpawns === 0 && R.n.minSpawnDist >= 38, [R.n.visibleSpawns, R.n.minSpawnDist]);
  R.n.stats = { ...police.stats, thinkMs: r2(police.stats.thinkMs) };
} catch (err) { R.fails.push('EXCEPTION ' + (err && err.stack || err)); }
finish();
