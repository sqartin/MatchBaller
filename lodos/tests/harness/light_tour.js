// Street-lighting tour on the FULL game (bootAll): street level in Beyoğlu, Kadıköy, the Bosphorus shore road and
// Levent at night / blue hour / golden hour / rain at night, + a "car" view behind a parked car with its headlights on.
// Per view: draw calls, triangles, relative render ms (headless software GL: compare between runs on one machine only).
//   node tools/harness.mjs tests/harness/light_tour.js --name light_after_high --quality high --seconds 1200
//   node tools/harness.mjs tests/harness/light_tour.js --name light_after_pot --mobile --quality potato --seconds 1200
// Narrow a run from a wrapper entry: window.__ltScenes = ['night'], window.__ltSpots = ['beyoglu'], window.__ltAB = true
// (A/B: the city-light system off then on in the same frame, when sky.cityLights exists).
import { boot } from '../../src/debug/bootAll.js';

try { const keep = localStorage.getItem('lodos.settings.v1'); localStorage.clear(); if (keep) localStorage.setItem('lodos.settings.v1', keep); } catch (e) { /* none */ }
const game = await boot({ start: false });
const bootEl = document.getElementById('boot-screen'); if (bootEl) bootEl.hidden = true;
const mc = new MessageChannel();
const yieldNow = () => new Promise((r) => { mc.port1.onmessage = r; mc.port2.postMessage(0); });
const cam = game.camera;
let view = null;
if (game.cameraRig && !game.cameraRig.isStub) game.cameraRig.lateUpdate = () => {};
const applyCam = () => {
  if (!view) return;
  cam.position.fromArray(view.position); cam.fov = 60; cam.updateProjectionMatrix();
  cam.lookAt(view.lookAt[0], view.lookAt[1], view.lookAt[2]); cam.updateMatrixWorld(true);
  game.sky.setShadowFocus({ x: cam.position.x, y: 0, z: cam.position.z });
};
const _tick = game.tick.bind(game);
game.tick = (dt, r) => { applyCam(); return _tick(dt, r); };
async function run(sec) { for (let t = 0; t < sec; t += 0.1) { applyCam(); game.advance(0.1); await yieldNow(); } }
const gl = game.renderer.getContext();
const px = new Uint8Array(4);
const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
const R = { quality: game.quality.name, views: [], fails: [], spots: {} };
const cl = () => game.sky && game.sky.cityLights;

async function shot(label) {
  for (let i = 0; i < 3; i++) game.tick(1 / 30, true);
  if (game.sky.refreshEnvironment) game.sky.refreshEnvironment();
  for (let i = 0; i < 2; i++) game.tick(1 / 30, true);
  sync();
  const N = 3; const t0 = performance.now();
  for (let i = 0; i < N; i++) { game.render(1 / 30); sync(); }
  const ms = (performance.now() - t0) / N;
  const info = game.renderer.info.render;
  const row = { label, calls: game.stats.drawCalls || info.calls, tris: game.stats.triangles || info.triangles, ms: Math.round(ms) };
  if (cl()) row.lights = cl().stats.lights;
  R.views.push(row);
  await window.__shot(label);
}

try {
  game.flow.startup({}); await run(1);
  game.flow.newGame(); await run(4);
  if (game.ui && game.ui.menus && game.ui.menus.isOpen) game.ui.menus.hide();
  game.setPaused(false);
  game.uiRoot.style.visibility = 'hidden';
  const W = game.world, L = W.layout;
  const hAt = (x, z) => (W.heightAt ? W.heightAt(x, z) || 0 : 0);
  // best street per district key: most building mass within 45 m of the middle of a non-expressway edge
  function streetIn(key, wantWater) {
    let best = null, bs = -1;
    for (const e of L.edges) {
      if (e.kind === 'expressway' || e.kind === 'bridge' || e.length < 45 || (e.ya || 0) > 1 || (e.yb || 0) > 1) continue;
      const mx = (e.ax + e.bx) / 2, mz = (e.az + e.bz) / 2;
      const d = W.districtAt(mx, mz); if (!d || d.key !== key) continue;
      let n = 0;
      if (wantWater) { for (let s = 8; s <= 40; s += 8) if (W.isWater(mx + e.dirZ * s, mz - e.dirX * s) || W.isWater(mx - e.dirZ * s, mz + e.dirX * s)) { n += 10; break; } }
      for (const b of L.buildings) if (Math.abs(b.x - mx) < 45 && Math.abs(b.z - mz) < 45) n += 1 + b.height / 30;
      n += Math.min(e.length, 160) / 40;
      if (n > bs) { bs = n; best = e; }
    }
    return best;
  }
  const SPOTS = {};
  for (const [name, key, water] of [['beyoglu', 'beyoglu'], ['kadikoy', 'kadikoy'], ['shore', 'bebek', true], ['levent', 'levent']]) {
    const e = streetIn(key, water) || (water ? streetIn('ortakoy', true) : null);
    if (!e) { R.fails.push('no street in ' + key); continue; }
    const side = e.width * 0.5 + Math.min(1.2, (e.sidewalk || 2) * 0.5);
    const sx = e.ax + e.dirX * e.length * 0.12 + e.dirZ * side, sz = e.az + e.dirZ * e.length * 0.12 - e.dirX * side;
    const y = hAt(sx, sz);
    const ly = hAt(sx + e.dirX * 40, sz + e.dirZ * 40);
    SPOTS[name] = { e, x: sx, z: sz, position: [sx, y + 1.7, sz], lookAt: [sx + e.dirX * 40 - e.dirZ * side * 0.6, ly + 3, sz + e.dirZ * 40 + e.dirX * side * 0.6] };
    R.spots[name] = { x: Math.round(sx), z: Math.round(sz), edge: e.id, name: e.name };
  }
  const SCENES = [['night', 23.2, 'clear'], ['bluehour', 20.15, 'clear'], ['golden', 19.0, 'clear'], ['rain', 23.2, 'rain'], ['noon', 12.5, 'clear']];
  const onlyS = window.__ltScenes, onlyP = window.__ltSpots;
  game.sky.setTimePaused(true);
  let car = null;
  for (const [sname, s] of Object.entries(SPOTS)) {
    if (onlyP && !onlyP.includes(sname)) continue;
    // move the player there so streaming builds the near meshes / props / traffic around the spot
    if (game.player && game.player.teleport) game.player.teleport(s.x, hAt(s.x, s.z), s.z, 0);
    view = s; await run(2);
    for (const [name, hour, weather] of SCENES) {
      if (onlyS && !onlyS.includes(name)) continue;
      game.sky.setWeather(weather, 0); game.sky.setTime(hour);
      if (weather === 'rain') { await run(12); } else await run(0.6);
      view = s;
      if (window.__ltAB && cl()) { cl().setEnabled(false); await shot(`${sname}_${name}_off`); cl().setEnabled(true); }
      await shot(`${sname}_${name}`);
    }
    // headlight view: a parked car 6 m ahead of the camera on the carriageway, lights forced on, camera behind it
    if (sname === (window.__ltCarSpot || 'beyoglu') && (!onlyS || onlyS.includes('night'))) {
      const e = s.e;
      const cx = s.x + e.dirX * 4 - e.dirZ * (e.width * 0.25 + 1.6), cz = s.z + e.dirZ * 4 + e.dirX * (e.width * 0.25 + 1.6);
      try {
        car = game.vehicles.spawn('sedan', { position: [cx, hAt(cx, cz) + 0.6, cz], yaw: Math.atan2(e.dirX, e.dirZ), mode: 'physics' });
        car.lights.headlights = true;
      } catch (err) { R.fails.push('car: ' + err.message); }
      game.sky.setWeather('clear', 0); game.sky.setTime(23.2);
      view = { position: [cx - e.dirX * 7, hAt(cx, cz) + 2.6, cz - e.dirZ * 7], lookAt: [cx + e.dirX * 20, hAt(cx, cz), cz + e.dirZ * 20] };
      await run(1.5);
      if (window.__ltAB && cl()) { cl().setEnabled(false); await shot(`${sname}_car_off`); cl().setEnabled(true); }
      await shot(`${sname}_car`);
      if (cl()) R.carLights = cl().describe().filter((l) => l.kind);
      R.carPos = car ? [car.position.x, car.position.y, car.position.z, car.forward && car.forward.toArray()] : null;
      game.sky.setWeather('rain', 0); await run(12);
      await shot(`${sname}_car_rain`);
      if (car) { game.vehicles.despawn(car); car = null; }
    }
  }
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
const sum = R.views.reduce((a, v) => ({ calls: a.calls + v.calls, ms: a.ms + v.ms }), { calls: 0, ms: 0 });
R.mean = { calls: Math.round(sum.calls / Math.max(1, R.views.length)), ms: Math.round(sum.ms / Math.max(1, R.views.length)) };
if (cl()) R.cityLights = { ...cl().stats };
R.errors = game.errors.map((x) => x.system + '.' + x.hook + ': ' + x.message).slice(0, 12);
window.__harnessResult = R; window.__harnessDone = true;
