// police soak: 5 minutes at level 5 (3 min driving, 2 min on foot), no errors, no object growth, ms per frame.
//   node tools/harness.mjs tests/harness/police_soak.js --seconds 900 [--quality low]
import { bootPolice, r2 } from './police_common.js';

const { game, R, check, shot, road, finish } = await bootPolice();
const { player, wanted, police, vehicles, characters, npcs, aiDrivers, physics } = game;
try {
  const at = road(0, 0);
  player.spawn({ x: at.x, z: at.z, yaw: at.yaw });
  game.advance(0.5);
  player.character.invulnerable = true;
  const car = vehicles.spawn('sedan', { position: [at.x, 0.4, at.z], yaw: at.yaw });
  player.enterVehicle(car, { instant: true }); game.advance(0.3);
  player.setControl(false);
  aiDrivers.attach(car).cruise({ speed: 18, obey: false });
  // timing wrappers
  const T = { police: 0, wanted: 0, frames: 0, maxPolice: 0, tick: 0 };
  for (const name of ['police', 'wanted']) {
    const sys = game[name], up = sys.update;
    sys.update = (dt) => { const t0 = performance.now(); up.call(sys, dt); const ms = performance.now() - t0; T[name] += ms; if (name === 'police') { T.frames++; if (ms > T.maxPolice) T.maxPolice = ms; } };
  }
  const spikes = { vehSpawn: [], npcSpawn: [], policeTop: [] };
  for (const [sys, key] of [[vehicles, 'vehSpawn'], [npcs, 'npcSpawn']]) {
    const f = sys.spawn; sys.spawn = (...a) => { const t0 = performance.now(); const r = f.apply(sys, a); spikes[key].push(r2(performance.now() - t0)); return r; };
  }
  const count = () => { let objs = 0; game.scene.traverse(() => objs++); return {
    objs, bodies: physics.world.bodies.length, vehicles: vehicles.list.length, chars: characters.list.length, npcs: npcs.list.length,
    drivers: aiDrivers.list.length, units: police.units.length, cars: police.carCount, officers: police.officerCount,
    heapMB: performance.memory ? r2(performance.memory.usedJSHeapSize / 1048576) : -1 }; };
  wanted.setLevel(5); wanted.lock(true);
  const samples = [];
  let maxCars = 0, maxVeh = 0, maxChars = 0, P = player.position;
  for (let s = 0; s < 300; s++) {
    if (s === 180) { aiDrivers.detach(car); player.exitVehicle({ instant: true }); }
    const t0 = performance.now();
    for (let k = 0; k < 4; k++) {
      game.advance(0.25);
      if (wanted.state !== 'pursuit') wanted.reportSighting();
      if (car.alive) car.health = car.maxHealth;
    }
    T.tick += performance.now() - t0;
    maxCars = Math.max(maxCars, police.carCount); maxVeh = Math.max(maxVeh, vehicles.list.length); maxChars = Math.max(maxChars, characters.list.length);
    if (s % 30 === 29) samples.push({ t: s + 1, ...count() });
    if (s === 60 || s === 240) await shot('soak_' + s);
    if (!Number.isFinite(P.x + P.z)) throw new Error('player NaN');
  }
  R.n.samples = samples.map((c) => `${c.t}s objs ${c.objs} bodies ${c.bodies} veh ${c.vehicles} chars ${c.chars} npcs ${c.npcs} drv ${c.drivers} units ${c.units} cars ${c.cars} off ${c.officers} heap ${c.heapMB}`);
  R.n.ms = { policePerFrame: r2(T.police / T.frames), policeMax: r2(T.maxPolice), wantedPerFrame: r2(T.wanted / T.frames), wholeTick: r2(T.tick / T.frames), frames: T.frames };
  R.n.max = { cars: maxCars, capCars: police.caps.cars, hard: police.caps.hard, vehicles: maxVeh, chars: maxChars, quality: game.quality.name };
  R.n.stats = { ...police.stats };
  R.n.spikes = { vehSpawn: spikes.vehSpawn.sort((a, b) => b - a).slice(0, 6), vehAvg: r2(spikes.vehSpawn.reduce((a, b) => a + b, 0) / spikes.vehSpawn.length), npcSpawn: spikes.npcSpawn.sort((a, b) => b - a).slice(0, 6), npcAvg: r2(spikes.npcSpawn.reduce((a, b) => a + b, 0) / spikes.npcSpawn.length) };
  check('car cap respected', maxCars <= police.caps.hard, R.n.max);
  check('bounded population', maxVeh <= police.caps.hard + 6 && maxChars <= police.caps.officers + 10, R.n.max);
  check('ms per frame', T.police / T.frames < 0.5, R.n.ms);
  // everything released afterwards
  wanted.lock(false); police.setEnabled(false); game.advance(1);
  const end = count();
  R.n.end = end;
  check('all released', end.units === 0 && end.npcs === 0 && end.vehicles === 1 && end.drivers === 0 && end.chars === 1, end);
  const base = samples[0];
  check('no object growth', end.objs <= base.objs && end.bodies <= base.bodies, [base.objs, end.objs, base.bodies, end.bodies]);
} catch (err) { R.fails.push('EXCEPTION ' + (err && err.stack || err)); }
finish();
