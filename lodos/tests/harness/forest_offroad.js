// Belgrad Ormanı + OFF-ROAD PARKURU play-test (full game, bootAll): dense forest walk (trunks solid, nobody gets stuck),
// the trailhead SUVs / pickups, an SUV driven round the off-road track (hills, ramps, whoops, the muddy stream) and a
// flat-out run over the big hill (no falling through, suspension contact, no NaN), day screenshots, frame cost in the
// forest (draw calls / triangles / props window), world streaming of the heightfield colliders.
//   node tools/harness.mjs tests/harness/forest_offroad.js --seconds 2400 --mobile --quality medium
//   (globalThis.__forestPerfOnly = true: boot + forest frame cost only)
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, check, run, shot, drive, release, putFoot, closeMenus } = Q;
const { player, world, flow } = game;
globalThis.__qaRenderEvery = 4;
const L = world.layout, M = L.offroad;
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const r2 = (v) => Math.round(v * 100) / 100;
async function ready(x, z) { const s = world.streaming; if (s && s.ready) await s.ready(x, z, { radius: 160 }); }
function renderStats() {
  game.render(1 / 30); game.render(1 / 30);
  const i = game.renderer.info.render, t0 = performance.now();
  game.render(1 / 30);
  const ms = performance.now() - t0;
  return { calls: i.calls, triangles: i.triangles, renderMs: Math.round(ms), props: world.props && world.props.stats ? { ...world.props.stats } : null, colliders: world.streaming ? world.streaming.stats.bodies : null };
}

try {
  flow.startup({}); await run(1);
  flow.newGame(); await run(2.2); if (flow.finish) flow.finish();
  if (game.missions.active) game.missions.abort();
  await run(1); closeMenus();
  if (game.sky && game.sky.setTime) { game.sky.setTime(12.5); if (game.sky.setTimePaused) game.sky.setTimePaused(true); }
  if (game.sky && game.sky.setWeather) game.sky.setWeather('clear', 0);
  if (game.wanted && game.wanted.clear) game.wanted.clear();
  R.layout = { trees: world.props && world.props.counts ? { pine: world.props.counts.pine, plane: world.props.counts.plane, cypress: world.props.counts.cypress, shrub: world.props.counts.shrub, total: world.props.counts.total } : null, propsMs: world.props && world.props.initMs, terrain: world.terrain && { reliefTriangles: world.terrain.stats.reliefTriangles, initMs: world.terrain.stats.initMs, triangles: world.terrain.stats.triangles } };
  Q.watch('forest');

  // ------------------------------------------------------------------ 1. dense forest (Belgrad Ormanı, west of the park)
  const FX = -3520, FZ = -2160;
  await ready(FX, FZ);
  putFoot(FX, FZ, Math.PI / 2);
  await run(1.5);
  R.forestPerf = renderStats();
  console.log('FOREST PERF', JSON.stringify(R.forestPerf));
  // trees around (props window): density within 30 m
  {
    let n = 0; for (const k of ['pine', 'plane', 'cypress', 'olive']) { for (let a = 0; a < 1; a++) { const f = world.props.find(k, FX, FZ, 30); if (f) n++; } }
    R.forestKindsNear = n;
  }
  game.cameraRig.yaw = Math.PI / 2; await run(0.3);
  await shot('forest_walk_day');
  if (!globalThis.__forestPerfOnly) {
    // walk: keep heading east-ish; when blocked, turn — count stuck events and distance
    let heading = Math.PI / 2, dist = 0, stuck = 0, turns = 0, lastX = player.position.x, lastZ = player.position.z, chk = 0, cx = lastX, cz = lastZ;
    drive({ moveX: 0, moveY: 1 }); Q.hold('sprint', false);
    for (let t = 0; t < 40; t += 0.1) {
      game.cameraRig.yaw = heading;
      await run(0.1);
      const p = player.position; dist += Math.hypot(p.x - lastX, p.z - lastZ); lastX = p.x; lastZ = p.z;
      if ((chk += 0.1) >= 1.5) {
        const moved = Math.hypot(p.x - cx, p.z - cz);
        if (moved < 1.2) { stuck++; heading = wrap(heading + 1.2 + (turns % 3) * 0.3); turns++; }     // head-on into a trunk: turn away (like a player would)
        chk = 0; cx = p.x; cz = p.z;
      }
    }
    release();
    R.forestWalk = { metres: Math.round(dist), stuckEvents: stuck, end: [r2(player.position.x), r2(player.position.z)], y: r2(player.position.y), ground: r2(world.heightAt(player.position.x, player.position.z)) };
    check('forest walk covers ground (≥ 100 m in 40 s)', dist > 100, R.forestWalk);
    check('forest walk: stuck rarely', stuck <= 8, R.forestWalk);
    // trunk collision: walk straight at the nearest tree trunk for 4 s
    const p0 = player.position;
    let trunk = null;
    for (const k of ['plane', 'pine', 'cypress']) { const f = world.props.find(k, p0.x, p0.z, 40); if (f && (!trunk || Math.hypot(f.x - p0.x, f.z - p0.z) < Math.hypot(trunk.x - p0.x, trunk.z - p0.z))) trunk = { kind: k, x: f.x, z: f.z }; }
    if (trunk) {
      putFoot(trunk.x - 5, trunk.z, Math.PI / 2); await run(1);
      let minD = 99;
      drive({ moveX: 0, moveY: 1 });
      for (let t = 0; t < 4; t += 0.1) { game.cameraRig.yaw = Math.atan2(trunk.x - player.position.x, trunk.z - player.position.z); await run(0.1); minD = Math.min(minD, Math.hypot(player.position.x - trunk.x, player.position.z - trunk.z)); }
      release();
      R.trunk = { kind: trunk.kind, minCentreDist: r2(minD) };
      check('trunks are solid (character stops at the trunk)', minD > 0.35, R.trunk);
    } else check('a tree near the walk', false, null);
    // a look from a clearing-ish spot higher up (screenshot)
    putFoot(-2440, -2215, 0); await run(1);
    game.cameraRig.yaw = Math.PI * 0.75; await run(0.3);
    await shot('forest_clearing_day');
  }

  // ------------------------------------------------------------------ 2. the sign at Bahçeköy Yolu, trailhead: parked SUVs / pickups
  {
    const sg = M.signs.find((x) => x.main) || M.signs[0];
    await ready(sg.x, sg.z);
    putFoot(sg.x + Math.sin(sg.yaw) * 9, sg.z + Math.cos(sg.yaw) * 9, sg.yaw + Math.PI); await run(1);
    game.cameraRig.yaw = sg.yaw + Math.PI; await run(0.3);
    await shot('offroad_sign');
  }
  const th = M.trailhead;
  await ready(th.x, th.z);
  // (traffic fills parking spots between 75 and 120 m when in view: arrive along the Parkur Yolu like a player would)
  putFoot(th.x + 105, th.z + 8, -Math.PI / 2); game.cameraRig.yaw = -Math.PI / 2;
  await run(5);
  putFoot(th.x + 30, th.z, -Math.PI / 2);
  await run(1);
  const near = game.vehicles.list.filter((v) => Math.abs(v.position.x - th.x) < th.w / 2 + 2 && Math.abs(v.position.z - th.z) < th.d / 2 + 2);
  R.trailhead = { vehicles: near.map((v) => v.type), parked: near.map((v) => v.mode) };
  check('trailhead holds ≥ 3 SUVs / pickups', near.filter((v) => v.type === 'suv' || v.type === 'pickup').length >= 3, R.trailhead);
  game.cameraRig.yaw = -Math.PI / 2; await run(0.3);
  await shot('offroad_trailhead');
  if (globalThis.__forestPerfOnly) throw new Error('__perfOnlyDone');

  // ------------------------------------------------------------------ 3. drive an SUV round the track
  let car = near.find((v) => v.type === 'suv') || null;
  if (!car) car = game.vehicles.spawn('suv', { position: [th.x, 0.6, th.z], yaw: -Math.PI / 2 });
  if (game.traffic && game.traffic.release) game.traffic.release(car);
  player.enterVehicle(car, { instant: true });
  await run(0.5);
  if (car.setMode) car.setMode('physics');
  const route = [[M.trailhead.entry.x, M.trailhead.entry.z], ...M.track, ...M.track.slice(1, 6)];
  const S = { t: 0, maxKmh: 0, airT: 0, minClear: 99, below: 0, nan: 0, onGroundSamples: 0, samples: 0, lap: 0, stuckT: 0, maxY: -99, minY: 99, wpReached: 0 };
  let wp = 0, shotN = 0;
  const trace = [];
  Q.W.label = 'offroad';
  for (let t = 0; t < 150 && wp < route.length; t += 0.1) {
    const p = car.position, [tx, tz] = route[wp];
    const d = Math.hypot(tx - p.x, tz - p.z);
    if (d < 13) { wp++; S.wpReached++; continue; }
    const want = Math.atan2(tx - p.x, tz - p.z), err = wrap(want - car.yaw);
    const sp = Math.abs(car.speed || 0);
    drive({ throttle: Math.abs(err) > 0.9 && sp > 9 ? 0.2 : sp > 24 ? 0.4 : 1, brake: Math.abs(err) > 1.2 && sp > 12 ? 0.6 : 0, steer: Math.max(-1, Math.min(1, -err * 2.2)), handbrake: false });
    await run(0.1);
    S.t += 0.1; S.samples++;
    const g = world.heightAt(p.x, p.z);
    if (!(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z))) S.nan++;
    S.maxKmh = Math.max(S.maxKmh, sp * 3.6);
    if ((car.wheelsOnGround || 0) === 0) S.airT += 0.1; else S.onGroundSamples++;
    S.minClear = Math.min(S.minClear, p.y - g);
    if (p.y < g - 0.5) S.below++;
    S.maxY = Math.max(S.maxY, g); S.minY = Math.min(S.minY, g);
    if (sp < 0.8) { S.stuckT += 0.1; if (S.stuckT > 3) { S.stuckN = (S.stuckN || 0) + 1; S.stuckAt = [r2(p.x), r2(p.z)]; drive({ throttle: 0, brake: 1, steer: 0.7 }); await run(1.6); S.stuckT = 0; } } else S.stuckT = 0;
    if (S.samples % 20 === 0) trace.push([r2(p.x), r2(p.z), r2(p.y - g), Math.round(sp * 3.6), car.wheelsOnGround]);
    if ((S.samples === 180 || S.samples === 420 || S.samples === 700) && shotN < 3) { game.render(0.1); await shot('offroad_drive_' + shotN++); }
  }
  release(); drive({ throttle: 0, brake: 1 }); await run(1); release();
  S.trace = trace;
  S.relief = [r2(S.minY), r2(S.maxY)];
  R.drive = S;
  console.log('DRIVE', JSON.stringify({ ...S, trace: undefined }));
  check('SUV follows the off-road track (≥ 12 waypoints)', S.wpReached >= 12, { wp: S.wpReached, of: route.length });
  check('SUV never falls through the relief', S.below === 0 && S.minClear > -0.3, { below: S.below, minClear: r2(S.minClear) });
  check('SUV suspension keeps contact most of the time', S.onGroundSamples / S.samples > 0.75, { ground: S.onGroundSamples, samples: S.samples });
  check('SUV reaches speed off road (≥ 45 km/h)', S.maxKmh >= 45, S.maxKmh);
  check('no NaN while driving', S.nan === 0, S.nan);

  // ------------------------------------------------------------------ 4. flat out over the big hill + whoops (straight run)
  {
    const sx = M.x0 + 120, sz = M.z0 + 70;
    await ready(sx, sz);
    car.teleport(sx, world.heightAt(sx, sz) + 1, sz, Math.atan2(1, 0.62));
    await run(1);
    let minClear = 99, below = 0, nan = 0, air = 0, maxKmh = 0, n = 0;
    for (let t = 0; t < 14; t += 0.1) {
      drive({ throttle: 1, steer: 0, brake: 0 });
      await run(0.1); n++;
      const p = car.position, g = world.heightAt(p.x, p.z);
      if (!Number.isFinite(p.y)) nan++;
      minClear = Math.min(minClear, p.y - g); if (p.y < g - 0.5) below++;
      if ((car.wheelsOnGround || 0) === 0) air += 0.1;
      maxKmh = Math.max(maxKmh, Math.abs(car.speed || 0) * 3.6);
      if (n === 45) await shot('offroad_hill_run');
    }
    release();
    R.hillRun = { minClear: r2(minClear), below, nan, airSec: r2(air), maxKmh: Math.round(maxKmh), end: [r2(car.position.x), r2(car.position.z)] };
    check('hill run: no fall-through / NaN', below === 0 && nan === 0, R.hillRun);
  }
  // stream crossing screenshot (on foot by the water, looking across)
  {
    const st = M.stream[28];
    player.exitVehicle({ instant: true });
    putFoot(st[0] + 14, st[1], -Math.PI / 2); await run(1);
    game.cameraRig.yaw = -Math.PI / 2; await run(0.3);
    await shot('offroad_stream');
  }
  R.streaming = world.streaming ? { ...world.streaming.stats, layers: undefined } : null;
  R.physics = game.physics.stats ? { ...game.physics.stats } : null;
} catch (err) {
  if (String(err && err.message) !== '__perfOnlyDone') { console.error(err); check('harness ran', false, String(err && err.stack || err)); }
}
Q.finish();
