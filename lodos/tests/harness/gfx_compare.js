// Graphics before/after gallery on the FULL game (bootAll): noon, golden hour, blue hour, night, rain — each from street
// level and from an elevated view — plus per-view draw calls / triangles and a relative render cost (ms per frame in
// headless software GL; only meaningful compared between runs on the same machine).
//   node tools/harness.mjs tests/harness/gfx_compare.js --name gfx_after_med --mobile --quality medium --seconds 900
//   node tools/harness.mjs tests/harness/gfx_compare.js --name gfx_after_high --quality high --seconds 900
// Query (?only=noon,night) is not available through the harness CLI; edit SCENES below to narrow a run.
import { boot } from '../../src/debug/bootAll.js';

try { const keep = localStorage.getItem('lodos.settings.v1'); localStorage.clear(); if (keep) localStorage.setItem('lodos.settings.v1', keep); } catch (e) { /* none */ }
const game = await boot({ start: false });
const bootEl = document.getElementById('boot-screen'); if (bootEl) bootEl.hidden = true;
const mc = new MessageChannel();
const yieldNow = () => new Promise((r) => { mc.port1.onmessage = r; mc.port2.postMessage(0); });
async function run(sec) { for (let t = 0; t < sec; t += 0.1) { applyCam && applyCam(); game.advance(0.1); await yieldNow(); } }
const R = { quality: game.quality.name, views: [], fails: [] };
const gl = game.renderer.getContext();
const px = new Uint8Array(4);
const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);

// the harness owns the camera (missions / menus would otherwise move it)
const cam = game.camera;
let camView = null;
if (game.cameraRig && !game.cameraRig.isStub) game.cameraRig.lateUpdate = () => {};
function placeCam(v) { camView = v; applyCam(); }
function applyCam() {
  if (!camView) return;
  cam.position.fromArray(camView.position); cam.fov = 60; cam.updateProjectionMatrix();
  cam.lookAt(camView.lookAt[0], camView.lookAt[1], camView.lookAt[2]); cam.updateMatrixWorld(true);
  const f = camView.lookAt; game.sky.setShadowFocus({ x: cam.position.x + (f[0] - cam.position.x) * 0.25, y: 0, z: cam.position.z + (f[2] - cam.position.z) * 0.25 });
}
const _tick = game.tick.bind(game);
game.tick = (dt, r) => { applyCam(); return _tick(dt, r); };
// A/B: wave-3 atmosphere + post look off (three's linear fog, no shafts / grade / sharpen / CA) vs on
function legacy(on) {
  game.sky.setAtmosphereEnabled(!on);
  if (on) game.postfx.tune({ rays: 0, grade: 0, sharpen: 0, ca: 0, ao: 0 });
  else game.postfx.tune({ rays: 0.35, grade: 1, sharpen: -1, ca: 0.002, ao: 0.7 });
}
async function shot(label) {
  for (let i = 0; i < 3; i++) game.tick(1 / 30, true);
  if (game.sky.refreshEnvironment) game.sky.refreshEnvironment();
  for (let i = 0; i < 2; i++) game.tick(1 / 30, true);
  sync();
  // relative render cost: N frames, synchronised with a 1-pixel read
  const N = 4; const t0 = performance.now();
  for (let i = 0; i < N; i++) { game.render(1 / 30); sync(); }
  const ms = (performance.now() - t0) / N;
  const info = game.renderer.info.render;
  R.views.push({ label, calls: game.stats.drawCalls || info.calls, tris: game.stats.triangles || info.triangles, ms: Math.round(ms) });
  await window.__shot(label);
}

try {
  game.flow.startup({}); await run(1);
  game.flow.newGame(); await run(6);
  if (game.ui && game.ui.menus && game.ui.menus.isOpen) game.ui.menus.hide();
  game.setPaused(false);
  game.uiRoot.style.visibility = 'hidden';
  const p = game.player.position || (game.player.entity && game.player.entity.position);
  const px0 = p ? p.x : 0, pz0 = p ? p.z : 0;
  // street: the longest road edge near the player; camera at eye height looking along it
  let best = null, bs = -1;
  for (const e of game.world.layout.edges) {
    if (e.kind === 'expressway' || e.kind === 'bridge' || e.length < 50) continue;
    const mx = (e.ax + e.bx) / 2, mz = (e.az + e.bz) / 2;
    const d = Math.hypot(mx - px0, mz - pz0);
    const s = e.length - d * 0.6;
    if (d < 400 && s > bs) { bs = s; best = e; }
  }
  const e = best;
  const sx = e.ax + e.dirX * e.length * 0.1 + e.dirZ * e.width * 0.3, sz = e.az + e.dirZ * e.length * 0.1 - e.dirX * e.width * 0.3;
  const VIEWS = {
    street: { position: [sx, 1.7, sz], lookAt: [sx + e.dirX * 40, 4, sz + e.dirZ * 40] },
    // elevated: 70 m up behind the street start, looking west-ish over the city towards the sea
    high: { position: [sx + 60, 70, sz + 40], lookAt: [sx - 160, 0, sz - 30] },
  };
  // city: the road with the most buildings within 50 m of its middle, eye height, looking along it
  let cbest = null, cs = -1;
  for (const c of game.world.layout.edges) {
    if (c.kind === 'expressway' || c.kind === 'bridge' || c.length < 60) continue;
    const mx = (c.ax + c.bx) / 2, mz = (c.az + c.bz) / 2; let n = 0;
    for (const b of game.world.layout.buildings) if (Math.abs(b.x - mx) < 50 && Math.abs(b.z - mz) < 50) n += 1 + b.height / 30;
    if (n > cs) { cs = n; cbest = c; }
  }
  const cx = cbest.ax + cbest.dirX * cbest.length * 0.15 + cbest.dirZ * cbest.width * 0.3, cz = cbest.az + cbest.dirZ * cbest.length * 0.15 - cbest.dirX * cbest.width * 0.3;
  VIEWS.city = { position: [cx, 1.7, cz], lookAt: [cx + cbest.dirX * 40, 6, cz + cbest.dirZ * 40] };
  R.city = { x: Math.round(cx), z: Math.round(cz), edge: cbest.id };
  R.street = { x: Math.round(sx), z: Math.round(sz), edge: e.id };
  const SCENES = [
    ['noon', 12.5, 'clear'], ['golden', 19.0, 'clear'], ['bluehour', 20.15, 'clear'], ['night', 23, 'clear'], ['rain', 15, 'rain'],
  ];
  game.sky.setTimePaused(true);
  const only = window.__gfxScenes;
  for (const [name, hour, weather] of SCENES) {
    if (only && !only.includes(name)) continue;
    game.sky.setWeather(weather, 0);
    game.sky.setTime(hour);
    await run(0.5);
    for (const v of (window.__gfxViews || ['street', 'city', 'high'])) {
      placeCam(VIEWS[v]);
      await run(0.3);
      if (window.__gfxAB) {
        legacy(true); await shot(`${name}_${v}_legacy`); legacy(false);
      }
      await shot(`${name}_${v}`);
    }
  }
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
const sum = R.views.reduce((a, v) => ({ calls: a.calls + v.calls, ms: a.ms + v.ms }), { calls: 0, ms: 0 });
R.mean = { calls: Math.round(sum.calls / Math.max(1, R.views.length)), ms: Math.round(sum.ms / Math.max(1, R.views.length)) };
R.postfx = game.postfx && game.postfx.info ? { ...game.postfx.info } : null;
R.errors = game.errors.map((x) => x.system + '.' + x.hook + ': ' + x.message).slice(0, 12);
window.__harnessResult = R; window.__harnessDone = true;
