// Traffic + aiDrivers in the REAL city (world.js with terrain / buildings / props), player at the ferry pier.
//   node tools/harness.mjs tests/harness/traffic_real.js --seconds 900 --shots 0 [--quality high] [--mobile]
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createWorld } from '../../src/world/world.js';
import { createSky } from '../../src/world/sky.js';
import { createVehicles } from '../../src/entities/vehicles.js';
import { createCharacters } from '../../src/entities/characters.js';
import { createPlayer } from '../../src/entities/player.js';
import { createInput } from '../../src/core/input.js';
import { createCameraRig } from '../../src/core/camera.js';
import { createAiDrivers } from '../../src/ai/aiDrivers.js';
import { createTraffic } from '../../src/ai/traffic.js';
import { footprintsOverlap, timeHook, r1 } from './traffic_lib.js';

const game = await bootWith({
  input: createInput, physics: createPhysics, world: createWorld, sky: createSky, vehicles: createVehicles, characters: createCharacters,
  player: createPlayer, aiDrivers: createAiDrivers, traffic: createTraffic, cameraRig: createCameraRig,
}, { start: false, mode: 'play' });
const boot = document.getElementById('boot-screen'); if (boot) boot.hidden = true;
const { traffic, vehicles, player, world, aiDrivers } = game;
const R = { fails: [], n: {} };
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info)); console.error('[FAIL] ' + name, JSON.stringify(info)); } };
const shot = async (label) => { game.render(1 / 60); game.render(1 / 60); await __shot(label); };
const tT = timeHook(traffic), tD = timeHook(aiDrivers);
try {
  const pier = world.poi('ferry_pier');
  player.spawn({ x: pier.x, z: pier.z, yaw: pier.yaw });
  let overlap = 0, first = null, maxErr = 0, maxDy = 0, knocked0 = 0;
  const tick = () => {
    game.advance(1 / 60);
    const cars = traffic.rails.cars;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i], v = c.vehicle; if (v.mode !== 'kinematic') continue;
      maxErr = Math.max(maxErr, Math.hypot(v.position.x - c.x, v.position.z - c.z));
      maxDy = Math.max(maxDy, Math.abs(v.position.y - world.heightAt(c.x, c.z)));
      for (let j = i + 1; j < cars.length; j++) if (cars[j].vehicle.mode === 'kinematic' && footprintsOverlap(v, cars[j].vehicle)) { overlap++; first = first || [v.type, cars[j].vehicle.type, r1(c.x), r1(c.z)]; }
    }
  };
  for (let i = 0; i < 60 * 20; i++) tick();
  R.n.pier = { moving: traffic.moving, parked: traffic.parked, budget: traffic.budget, stats: { ...traffic.stats }, nearest: r1(Math.min(...traffic.list.map((v) => v.position.distanceTo(player.position)))) };
  await shot('pier');
  // ride along: take a taxi-style seat behind the nearest moving car
  const follow = async (label, seconds) => {
    const c = traffic.rails.cars.slice().sort((a, b) => Math.hypot(a.x - player.position.x, a.z - player.position.z) - Math.hypot(b.x - player.position.x, b.z - player.position.z))[0];
    if (!c) return;
    for (let i = 0; i < 60 * seconds; i++) {
      tick();
      if (i % 10 === 0 && traffic.railOf(c.vehicle) === c) { const v = c.vehicle, f = v.forward; game.cameraRig.cinematic({ position: new THREE.Vector3(v.position.x - f.x * 11 + f.z * 2, 4.2, v.position.z - f.z * 11 - f.x * 2), lookAt: new THREE.Vector3(v.position.x + f.x * 8, 1, v.position.z + f.z * 8) }); }
    }
    await shot(label);
  };
  // the player drives into town so the ring moves with him
  const car = vehicles.spawn('sedan', { position: [pier.x + Math.sin(pier.yaw) * 6, world.heightAt(pier.x, pier.z) + 0.3, pier.z + Math.cos(pier.yaw) * 6], yaw: pier.yaw, color: 0xd9482b });
  player.enterVehicle(car, { instant: true }); player.setControl(false);
  const brain = aiDrivers.attach(car);
  let arrived = false; const t0 = game.time.elapsed;
  brain.goto(world.poi('clock_square'), { arriveRadius: 12, onArrive: () => { arrived = true; } });
  let popMin = 99, popSum = 0, n = 0;
  for (let s = 0; s < 150 && !arrived; s++) {
    for (let i = 0; i < 60; i++) tick();
    if (s > 5) { popMin = Math.min(popMin, traffic.moving); popSum += traffic.moving; n++; }
    if (s === 25 || s === 60) await shot('drive_' + s);
  }
  R.n.drive = { arrived, seconds: r1(game.time.elapsed - t0), stuck: brain.stuckCount, health: Math.round(car.health), popMin, popAvg: r1(popSum / Math.max(1, n)), parked: traffic.parked, pos: [r1(car.position.x), r1(car.position.z)] };
  check('obeying goto arrives in the real city', arrived, R.n.drive);
  await shot('arrived');
  await follow('ride_1', 8);
  await follow('ride_2', 14);
  game.cameraRig.endCinematic(0);
  R.n.rails = { overlap, first, maxLaneErr: r1(maxErr * 100) / 100, maxDy: r1(maxDy * 100) / 100, stats: { ...traffic.stats }, moving: traffic.moving, parked: traffic.parked };
  R.n.perf = { trafficMs: Math.round(tT.ms / tT.calls * 1000) / 1000, trafficMaxMs: r1(tT.max), driversMs: Math.round(tD.ms / tD.calls * 1000) / 1000, driversMaxMs: r1(tD.max), bodies: game.physics.world.bodies.length };
  check('no rail collisions', overlap === 0, first);
  check('on the lane and on the road surface', maxErr < 0.6 && maxDy < 0.35, [maxErr, maxDy]);
  check('population', popSum / Math.max(1, n) > traffic.budget.moving * 0.8, [popMin, popSum / n]);
  check('no system errors', game.errors.length === 0, game.errors.slice(0, 4).map((e) => String(e && (e.message || (e.error && e.error.stack) || JSON.stringify(e))).slice(0, 400)));
} catch (err) { R.fails.push('EXCEPTION ' + ((err && err.stack) || err)); }
window.__harnessResult = R; window.__harnessDone = true;
