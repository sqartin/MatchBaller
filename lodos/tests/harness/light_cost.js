// Relative GPU cost of the clustered city lights (fx/cityLights.js) on the FULL game at night: street view in Kadıköy and
// Beyoğlu + the rain variant, rendering N frames with the system off / on, interleaved 4× (headless software GL: only the
// ratio is meaningful). Also reports draw calls and the light / candidate counts and the CPU ms of one re-selection.
//   node tools/harness.mjs tests/harness/light_cost.js --mobile --quality potato --seconds 900
import { boot } from '../../src/debug/bootAll.js';

const game = await boot({ start: false });
const bootEl = document.getElementById('boot-screen'); if (bootEl) bootEl.hidden = true;
const mc = new MessageChannel();
const yieldNow = () => new Promise((r) => { mc.port1.onmessage = r; mc.port2.postMessage(0); });
const cam = game.camera;
let view = null;
if (game.cameraRig && !game.cameraRig.isStub) game.cameraRig.lateUpdate = () => {};
const applyCam = () => { if (!view) return; cam.position.fromArray(view[0]); cam.lookAt(view[1][0], view[1][1], view[1][2]); cam.updateMatrixWorld(true); };
async function run(sec) { for (let t = 0; t < sec; t += 0.1) { applyCam(); game.advance(0.1); await yieldNow(); } }
const gl = game.renderer.getContext();
const px = new Uint8Array(4);
const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
function measure(n) { applyCam(); game.render(1 / 30); sync(); const t0 = performance.now(); for (let i = 0; i < n; i++) { game.render(1 / 30); sync(); } return (performance.now() - t0) / n; }
const R = { quality: game.quality.name, rows: [], fails: [] };
try {
  game.flow.startup({}); await run(1);
  game.flow.newGame(); await run(3);
  if (game.ui && game.ui.menus && game.ui.menus.isOpen) game.ui.menus.hide();
  game.setPaused(false);
  game.uiRoot.style.visibility = 'hidden';
  const W = game.world, cl = game.sky.cityLights;
  const hAt = (x, z) => W.heightAt(x, z) || 0;
  const SPOTS = { kadikoy: [649, 622, 0.4], beyoglu: [-296, -49, 1.2] };
  game.sky.setTimePaused(true);
  for (const [name, [x, z]] of Object.entries(SPOTS)) {
    let e = null, bd = 1e9;
    for (const ed of W.layout.edges) { const d = Math.hypot((ed.ax + ed.bx) / 2 - x, (ed.az + ed.bz) / 2 - z); if (d < bd && ed.length > 40) { bd = d; e = ed; } }
    game.player.teleport(x, hAt(x, z), z, 0);
    view = [[x, hAt(x, z) + 1.7, z], [x + e.dirX * 40, hAt(x, z) + 3, z + e.dirZ * 40]];
    for (const [wname, weather] of [['night', 'clear'], ['rain', 'rain']]) {
      game.sky.setWeather(weather, 0); game.sky.setTime(23.2); await run(weather === 'rain' ? 10 : 2);
      const acc = { off: 0, on: 0 };
      for (let rep = 0; rep < 4; rep++) for (const m of ['off', 'on']) { cl.setEnabled(m === 'on'); game.advance(0.05); acc[m] += measure(3) / 4; }
      // CPU: one forced re-selection
      const t0 = performance.now(); for (let i = 0; i < 20; i++) { cl.setEnabled(true); cl.update(); } const cpu = (performance.now() - t0) / 20;
      R.rows.push({ view: `${name}_${wname}`, off: Math.round(acc.off), on: Math.round(acc.on), pct: Math.round((acc.on / acc.off - 1) * 100), calls: game.renderer.info.render.calls, lights: cl.stats.lights, candidates: cl.stats.candidates, maxPerCell: cl.stats.maxPerCell, cpuMs: +cpu.toFixed(3), fps: game.stats.fps });
    }
    await window.__shot(name);
  }
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
R.meanPct = Math.round(R.rows.reduce((a, r) => a + r.pct, 0) / Math.max(1, R.rows.length));
R.errors = game.errors.map((x) => x.system + '.' + x.hook + ': ' + x.message).slice(0, 12);
window.__harnessResult = R; window.__harnessDone = true;
