// Ambient traffic on the data-only city: 3 simulated minutes around a standing player (lane tolerance, red lights,
// rail collisions, spawn visibility), the player driving across town (population), a rammed car, a carjack.
//   node tools/harness.mjs tests/harness/traffic_city.js --seconds 600 --quality high --shots 0
import * as THREE from 'three';
import { bootCity, createPlot, footprintsOverlap, chaseCam, timeHook, r1 } from './traffic_lib.js';

const game = await bootCity();
const { traffic, vehicles, player, world, aiDrivers } = game;
const nav = world.nav, layout = world.layout;
const R = { fails: [], n: {} };
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info)); console.error('[FAIL] ' + name, JSON.stringify(info)); } };
const plot = createPlot(layout);
const tTraffic = timeHook(traffic), tDrivers = timeHook(aiDrivers);
const frustum = new THREE.Frustum(), _m = new THREE.Matrix4(), _pt = new THREE.Vector3();
let closeSpawns = 0;
game.events.on('vehicle:spawned', ({ vehicle }) => {
  if (vehicle.mode !== 'kinematic') return;
  const cam = game.camera; cam.updateMatrixWorld(true);
  frustum.setFromProjectionMatrix(_m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
  _pt.copy(vehicle.position); _pt.y = 0.8;
  const d = cam.position.distanceTo(_pt);
  if (frustum.containsPoint(_pt) && d < 100) { closeSpawns++; console.error('visible spawn at', r1(d)); }
});

try {
  const start = layout.poi('police_station');
  player.spawn({ x: start.x, z: start.z + 3, yaw: 0 });
  game.camera.position.set(start.x - 20, 26, start.z - 34); game.camera.lookAt(start.x + 10, 0, start.z + 30); game.camera.updateMatrixWorld(true);
  const budget = traffic.budget;
  R.n.budget = budget;

  // ---------------------------------------------------------------- A: three minutes of traffic
  let overlapFrames = 0, firstOverlap = null, maxLaneErr = 0, redEntries = 0, greenEntries = 0, redStops = 0, maxSpeedOver = 0;
  const phaseOf = new Map(), stoppedAt = new Set(), trails = [];
  let popMin = 99, popSum = 0, popN = 0;
  const tick = (t) => {
    game.advance(1 / 60);
    const cars = traffic.rails.cars, now = game.time.elapsed;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i], v = c.vehicle;
      if (v.mode !== 'kinematic') continue;
      const err = Math.hypot(v.position.x - c.x, v.position.z - c.z);
      if (err > maxLaneErr && t > 1) maxLaneErr = err;
      if (c.v > c.edge.speedLimit * 1.06 + 0.1) maxSpeedOver = Math.max(maxSpeedOver, c.v - c.edge.speedLimit);
      const prev = phaseOf.get(c);
      if (prev === 0 && c.phase === 1 && nav.nodes[c.node].signal) {
        const st = nav.signalState(c.node, c.fEdge.id, now);
        if (st === 'red') { redEntries++; console.error('entered on red', c.node, r1(c.v)); } else greenEntries++;
      }
      phaseOf.set(c, c.phase);
      if (c.phase === 0 && c.v < 0.1 && c.sEnd - c.s < c.halfL + 3 && nav.nodes[c.node].signal && nav.signalState(c.node, c.edge.id, now) === 'red') stoppedAt.add(c.node + ':' + Math.floor(now / 40));
      for (let j = i + 1; j < cars.length; j++) {
        if (cars[j].vehicle.mode === 'kinematic' && footprintsOverlap(v, cars[j].vehicle)) {
          overlapFrames++;
          if (!firstOverlap) firstOverlap = { t: r1(now), a: v.type, b: cars[j].vehicle.type, na: c.node, pa: c.phase, pb: cars[j].phase, x: r1(v.position.x), z: r1(v.position.z) };
        }
      }
    }
  };
  const drawState = (cx, cz, half, title) => {
    plot.view(cx, cz, half);
    for (const tr of trails) plot.dot(tr[0], tr[1], 'rgba(120,200,255,0.35)', 1.2);
    const now = game.time.elapsed;
    for (const n of layout.nodes) if (n.signal) for (const ei of n.edges) {
      const e = layout.edges[ei], s = e.a === n.id ? 1 : -1, st = nav.signalState(n.id, ei, now);
      plot.dot(n.x + e.dirX * s * (n.radius + 1), n.z + e.dirZ * s * (n.radius + 1), st === 'green' ? '#3ddc6a' : st === 'yellow' ? '#ffd23d' : '#ff4040', 3);
    }
    for (const v of vehicles.list) plot.car(v, v.mode === 'parked' ? '#8a8f98' : v.isPlayerVehicle ? '#ff5fd2' : v.mode === 'kinematic' ? '#ffb347' : '#ff4a4a');
    plot.dot(player.position.x, player.position.z, '#ff5fd2', 4);
    const cam = game.camera.position; plot.dot(cam.x, cam.z, '#fff', 3);
    plot.text(`${title}  t=${r1(now)}s  moving ${traffic.moving}/${budget.moving}  parked ${traffic.parked}/${budget.parked}`, 12, 20);
  };
  for (let s = 0; s < 180; s++) {
    for (let f = 0; f < 60; f++) tick(s);
    for (const c of traffic.rails.cars) trails.push([c.x, c.z]);
    if (s >= 5) { popMin = Math.min(popMin, traffic.moving); popSum += traffic.moving; popN++; }
    if (s === 59 || s === 119 || s === 179) { drawState(start.x, start.z, 240, 'A standing'); await __shot('A_plot_' + (s + 1)); }
    if (s === 100) { drawState(start.x, start.z, 70, 'A zoom'); await __shot('A_zoom'); }
  }
  R.n.A = { overlapFrames, firstOverlap, maxLaneErr: r1(maxLaneErr * 100) / 100, redEntries, greenEntries, redStops: stoppedAt.size, maxSpeedOver: r1(maxSpeedOver), popMin, popAvg: r1(popSum / popN), stats: { ...traffic.stats }, parked: traffic.parked };
  check('no rail collisions in 3 min', overlapFrames === 0, firstOverlap);
  check('cars stay on their lane', maxLaneErr < 0.6, maxLaneErr);
  check('nobody enters on red', redEntries === 0 && greenEntries > 5, [redEntries, greenEntries]);
  check('cars stop at red lights', stoppedAt.size >= 3, stoppedAt.size);
  check('speed limits', maxSpeedOver < 0.5, maxSpeedOver);
  check('population at budget (standing)', popMin >= budget.moving - 2 && popSum / popN > budget.moving * 0.9, [popMin, popSum / popN]);
  check('parked cars filled', traffic.parked >= Math.min(budget.parked, 4), traffic.parked);
  check('driver placeholders', traffic.rails.cars.every((c) => c.vehicle.driver && c.vehicle.driver.isTrafficDriver), 0);
  plot.show(false); game.render(1 / 60); await __shot('A_3d'); plot.show(true);

  // ---------------------------------------------------------------- B: the player drives across town
  const car = vehicles.spawn('sport', { position: [start.x, 0.3, start.z + 3], yaw: 0, color: 0xff2fd0 });
  player.enterVehicle(car, { instant: true });
  player.setControl(false);
  const brain = aiDrivers.attach(car);
  const stops = ['garage', 'respray', 'stadium_or_terminal', 'safehouse'].map((n) => layout.poi(n));
  let leg = 0, legsDone = 0; const legTimes = [];
  let legT = 0;
  const go = () => brain.goto(stops[leg], { obey: false, speed: 24, arriveRadius: 10, onArrive: () => { legsDone++; legTimes.push(r1(legT)); legT = 0; leg = (leg + 1) % stops.length; go(); } });
  go();
  trails.length = 0; popMin = 99; popSum = 0; popN = 0; let dist = 0, last = car.position.clone(), parkedMin = 99;
  const o0 = overlapFrames;
  for (let s = 0; s < 150; s++) {
    for (let f = 0; f < 60; f++) { if (f % 6 === 0) chaseCam(game, car); tick(999); legT += 1 / 60; }
    dist += car.position.distanceTo(last); last.copy(car.position);
    trails.push([car.position.x, car.position.z]);
    if (s >= 4) { popMin = Math.min(popMin, traffic.moving); popSum += traffic.moving; popN++; parkedMin = Math.min(parkedMin, traffic.parked); }
    if (s === 60 || s === 149) { drawState(car.position.x, car.position.z, 260, 'B driving'); await __shot('B_plot_' + s); }
    if (s === 30) { plot.show(false); game.render(1 / 60); await __shot('B_3d'); plot.show(true); }
  }
  R.n.B = { driven: Math.round(dist), legsDone, legTimes, popMin, popAvg: r1(popSum / popN), parkedMin, closeSpawns, minVisibleSpawn: r1(traffic.stats.minVisibleSpawn), stats: { ...traffic.stats }, playerStuck: brain.stuckCount, overlapFrames: overlapFrames - o0 };
  check('player drove across town', dist > 1000, dist);
  check('population at budget (driving)', popSum / popN > budget.moving * 0.8 && popMin >= budget.moving - 5, [popMin, popSum / popN]);
  check('no spawn close inside the frustum', closeSpawns === 0 && traffic.stats.minVisibleSpawn >= 100, [closeSpawns, traffic.stats.minVisibleSpawn]);
  R.n.perf = { trafficMsPerFrame: r1(tTraffic.ms / tTraffic.calls * 1000) / 1000, trafficMaxMs: r1(tTraffic.max), driversMsPerFrame: r1(tDrivers.ms / tDrivers.calls * 1000) / 1000, cars: traffic.moving };

  // ---------------------------------------------------------------- C: ram a traffic car
  brain.stop();
  for (let i = 0; i < 120; i++) tick(999);
  let victim = null;
  for (let tries = 0; tries < 3600 && !victim; tries++) {
    tick(999);
    victim = traffic.rails.cars.find((c) => c.phase === 0 && c.v > 4 && c.s > 30 && c.sEnd - c.s > 60 && c.vehicle.type !== 'truck' && Math.hypot(c.x - car.position.x, c.z - car.position.z) < 110) || null;
  }
  check('found a victim', !!victim, 0);
  if (victim) {
    const v = victim.vehicle, f = v.forward;
    const ram = vehicles.spawn('suv', { position: [v.position.x - f.x * 11, 0.05, v.position.z - f.z * 11], yaw: v.yaw });
    ram.controls.throttle = 1;
    let converted = -1;
    for (let i = 0; i < 180 && converted < 0; i++) { if (i < 20) ram.body.velocity.set(f.x * 30, 0, f.z * 30); game.advance(1 / 60); if (v.mode === 'physics') converted = i / 60; }
    ram.controls.throttle = 0; ram.controls.brake = 1;
    const st = aiDrivers.get(v);
    R.n.C = { convertedAfter: r1(converted), brain: st ? st.state : null, knocked: traffic.stats.knocked, owned: traffic.isOwned(v) };
    check('rammed car converts to physics', converted >= 0 && traffic.railOf(v) === null && !!st, R.n.C);
    chaseCam(game, v, 16, 9); plot.show(false); game.render(1 / 60); await __shot('C_rammed'); plot.show(true);
    let rejoin = -1;
    for (let i = 0; i < 60 * 60 && rejoin < 0; i++) { game.advance(1 / 60); if (v.mode === 'kinematic') rejoin = i / 60; if (!traffic.isOwned(v)) break; }
    R.n.C.rejoinedAfter = r1(rejoin); R.n.C.rejoined = traffic.stats.rejoined; R.n.C.healthAfter = Math.round(v.health);
    vehicles.despawn(ram);
  }

  // ---------------------------------------------------------------- D: carjack
  player.exitVehicle({ instant: true }); player.setControl(true);
  let target = null;
  for (let tries = 0; tries < 900 && !target; tries++) { tick(999); target = traffic.rails.cars.find((c) => c.phase === 0 && c.s > 20 && c.sEnd - c.s > 30 && Math.hypot(c.x - game.camera.position.x, c.z - game.camera.position.z) < 100) || null; }
  if (target) {
    const v = target.vehicle; target.hold = 30;
    for (let i = 0; i < 240; i++) { game.advance(1 / 60); chaseCam(game, v, 12, 6); }
    const door = v.doorPosition('left', new THREE.Vector3());
    const out = new THREE.Vector3().subVectors(door, v.position).setY(0).normalize();
    player.teleport(door.x + out.x * 0.9, 0, door.z + out.z * 0.9, v.yaw);
    chaseCam(game, v, 12, 6);
    game.advance(0.4);
    let jacked = null; const off = game.events.on('player:carjack', (e) => { jacked = e.victim; });
    const before = game.characters.list.length;
    const wasDriver = v.driver;
    R.n.D = { candidate: player.enterCandidate === v, speedBefore: r1(target.v) };
    player.enterVehicle(v);
    for (let i = 0; i < 300 && player.vehicle !== v; i++) game.advance(1 / 60);
    game.advance(0.5); off();
    Object.assign(R.n.D, { alive: player.alive, state: player.state, doorDist: r1(player.position.distanceTo(v.doorPosition('left', new THREE.Vector3()))), vAlive: v.alive, vSpeed: r1(v.speed), hold: r1(target.hold), railStill: traffic.railOf(v) === target, inVehicle: player.vehicle === v, mode: v.mode, owned: traffic.isOwned(v), victimWasPlaceholder: !!(wasDriver && wasDriver.isTrafficDriver), victimCharacter: !!(jacked && jacked.character), characters: [before, game.characters.list.length], driverIsPlayer: v.driver === player.character });
    check('carjack works on a traffic car', player.vehicle === v && v.mode === 'physics' && !traffic.isOwned(v) && jacked && jacked.character && v.driver === player.character, R.n.D);
    chaseCam(game, v, 10, 5); plot.show(false); game.render(1 / 60); await __shot('D_carjack'); plot.show(true);
    game.advance(6);
    const ch = jacked && jacked.character;
    if (ch) { R.n.D.victimRanTo = r1(Math.hypot(ch.position.x - v.position.x, ch.position.z - v.position.z)); check('victim runs away', R.n.D.victimRanTo > 6, R.n.D.victimRanTo); }
  } else check('found a carjack target', false, 0);

  // ---------------------------------------------------------------- E: API
  const n0 = traffic.list.length;
  traffic.clearArea(player.position, 60); game.advance(0.2);
  const near = traffic.list.filter((v) => v.position.distanceTo(player.position) < 55).length;
  traffic.setDensity(0.5); game.advance(20);
  const half = traffic.moving;
  traffic.setEnabled(false); game.advance(0.5);
  R.n.E = { before: n0, nearAfterClear: near, movingAtHalf: half, listDisabled: traffic.list.length };
  check('clearArea / density / disable', near === 0 && half <= Math.round(budget.moving * 0.5) + 1 && traffic.list.length === 0, R.n.E);
  check('no system errors', game.errors.length === 0, game.errors.slice(0, 4).map((e) => String(e && (e.message || (e.error && e.error.stack) || JSON.stringify(e))).slice(0, 400)));
} catch (err) { R.fails.push('EXCEPTION ' + ((err && err.stack) || err)); }
window.__harnessResult = R; window.__harnessDone = true;
