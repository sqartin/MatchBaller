// World streaming soak: boot the full game, then "drive" a car on rails (kinematic) along road routes that visit the
// corners of the map, measuring per-frame world build work (world.streaming.stats), logic ms per frame, memory
// (renderer geometries / textures, physics bodies, JS heap) over time; then teleports to far POIs (awaiting
// world.streaming.ready when it exists) and checks nobody falls through the world. Works before streaming existed
// (baseline numbers) and after.
//   node tools/harness.mjs tests/harness/stream_drive.js --seconds 2400 --mobile --quality medium
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, check, run, shot, census, putFoot, closeMenus } = Q;
const { player, world, flow } = game;
const S = () => world.streaming || null;
globalThis.__qaRenderEvery = globalThis.__qaRenderEvery || 3;
const bodies = () => { const b = game.physics.world.bodies; let st = 0; for (const x of b) if (x.type === 2) st++; return { all: b.length, static: st }; };
R.boot = {
  bootMs: R.bootMs, size: world.size,
  terrain: world.terrain && world.terrain.stats, buildings: world.buildings && { ...world.buildings.stats },
  landmarksMs: world.landmarks && world.landmarks.initMs, propsMs: world.props && world.props.initMs,
  bodies: bodies(), geos: game.renderer.info.memory.geometries, tex: game.renderer.info.memory.textures,
  streaming: S() ? { ...S().stats } : null,
};
console.log('BOOT', JSON.stringify(R.boot));
const samples = [];
/** Scene geometries per top-level object (name or type) — finds whoever keeps adding geometry. */
function geoGroups() {
  const m = {}, seen = new Set();
  for (const top of game.scene.children) {
    const k = top.name || top.type; let n = 0;
    top.traverse((o) => { if (o.geometry && !seen.has(o.geometry)) { seen.add(o.geometry); n++; } });
    if (n) m[k] = (m[k] || 0) + n;
  }
  return m;
}
function sample(label) {
  const c = census(), s = S();
  const row = { label, t: c.t, x: Math.round(player.position.x), z: Math.round(player.position.z), geos: c.geos, tex: c.tex, objs: c.objs, bodies: bodies(), heap: c.heap, calls: c.calls,
    st: s ? { ...s.stats, cells: undefined } : null, byGroup: geoGroups() };
  samples.push(row); console.log('SAMPLE', JSON.stringify(row));
}
try {
  flow.startup({}); await run(1);
  flow.newGame(); await run(2.2); flow.finish();
  if (game.missions.active) game.missions.abort();
  await run(1); closeMenus();
  Q.watch('drive');
  sample('start');
  // ---- route through the corners
  const b = world.size, nav = world.nav, m = 250;
  const corners = [[b.minX + m, b.maxZ - m], [b.maxX - m, b.maxZ - m], [b.maxX - m, b.minZ + m], [b.minX + m, b.minZ + m], [0, 0]];
  let pts = [];
  let from = { x: player.position.x, z: player.position.z };
  for (const [x, z] of corners) { const p = nav.findPath(from, { x, z }); if (p && p.length) { pts = pts.concat(p); from = p[p.length - 1]; } }
  let len = 0; for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  R.route = { points: pts.length, km: +(len / 1000).toFixed(2) };
  const sp = world.findSpawn(player.position, { kind: 'car', min: 0, max: 60 }) || { x: player.position.x, z: player.position.z, yaw: 0 };
  const car = game.vehicles.spawn('sedan', { position: [sp.x, world.heightAt(sp.x, sp.z) + 0.6, sp.z], yaw: sp.yaw });
  player.enterVehicle(car, { instant: true }); await run(0.5);
  car.setMode('kinematic');
  const SPEED = globalThis.__streamSpeed || 32, maxSec = globalThis.__streamMaxSec || 600;
  let k = 1, x = pts[0].x, z = pts[0].z, t = 0, nextSample = 15, shotN = 0, nextShot = 40;
  const slices = [];
  game.cameraRig && (game.cameraRig.yaw = 0);
  while (k < pts.length && t < maxSec) {
    let step = SPEED * 0.1;
    let yaw = 0;
    while (step > 0 && k < pts.length) {
      const dx = pts[k].x - x, dz = pts[k].z - z, d = Math.hypot(dx, dz);
      yaw = Math.atan2(dx, dz);
      if (d <= step) { x = pts[k].x; z = pts[k].z; step -= d; k++; } else { x += dx / d * step; z += dz / d * step; step = 0; }
    }
    car.setKinematic(x, z, yaw, SPEED);
    const a = performance.now();
    await run(0.1);
    slices.push(performance.now() - a);
    t += 0.1;
    if (t >= nextSample) { nextSample += 15; sample('drive'); }
    if (t >= nextShot && shotN < 6) { nextShot += 60; await shot('drive_' + (shotN++)); }
  }
  sample('end');
  car.setMode('physics');
  // ---- teleports: far POIs, wait for streaming, check the ground holds
  const pois = world.pois.filter((p) => !/package/.test(p.name));
  pois.sort((p, q) => (q.x - player.position.x) ** 2 + (q.z - player.position.z) ** 2 - ((p.x - player.position.x) ** 2 + (p.z - player.position.z) ** 2));
  const tele = [];
  for (let i = 0; i < 6; i++) {
    const p = pois[Math.floor(i * pois.length / 6)];
    const t0 = performance.now();
    if (S() && S().ready) await S().ready(p.x, p.z);
    const waitMs = Math.round(performance.now() - t0);
    putFoot(p.x, p.z, p.yaw || 0);
    const gy = world.surfaceY ? world.surfaceY(p.x, p.z) : world.heightAt(p.x, p.z);
    await run(2.5);
    const y = player.position.y;
    tele.push({ poi: p.name, waitMs, gy: +gy.toFixed(2), y: +y.toFixed(2) });
    check('no fall after teleport to ' + p.name, y > gy - 1.2 || world.isWater(p.x, p.z), { gy, y });
    if (i === 1 || i === 4) await shot('tele_' + p.name);
  }
  // in a vehicle as well
  {
    const p = pois[3], s = world.findSpawn({ x: p.x, z: p.z }, { kind: 'car', min: 0, max: 60 });
    if (s) {
      if (S() && S().ready) await S().ready(s.x, s.z);
      const v = game.vehicles.spawn('sedan', { position: [s.x, world.heightAt(s.x, s.z) + 0.6, s.z], yaw: s.yaw });
      player.enterVehicle(v, { instant: true }); await run(3);
      check('vehicle stays on the ground after teleport', v.position.y > world.heightAt(s.x, s.z) - 1, { y: v.position.y });
    }
  }
  R.teleports = tele;
  sample('final');
  slices.sort((a, b) => a - b);
  R.drive = { sec: Math.round(t), sliceMsMedian: Math.round(slices[slices.length >> 1]), sliceMsP99: Math.round(slices[Math.floor(slices.length * 0.99)]), sliceMsMax: Math.round(slices[slices.length - 1]) };
  if (S()) R.streamStats = { ...S().stats };
  R.samples = samples;
} catch (err) { check('no exception', false, String(err && err.stack || err)); }
Q.finish();
