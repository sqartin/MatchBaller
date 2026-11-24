// Relative cost of the wave-3 atmosphere / post look on the FULL game, measured inside ONE run so the scene is identical:
// for a street view and an elevated view at golden hour (shafts active) and noon, render N frames with
//   A  legacy   (sky.setAtmosphereEnabled(false), postfx rays / grade / sharpen / CA off)
//   B  atmo     (atmosphere on, post extras off)
//   C  full     (everything on)
// and report ms / frame (headless software GL: only the ratios mean anything) + draw calls.
//   node tools/harness.mjs tests/harness/gfx_cost.js --mobile --quality medium --seconds 900
import { boot } from '../../src/debug/bootAll.js';

const game = await boot({ start: false });
const bootEl = document.getElementById('boot-screen'); if (bootEl) bootEl.hidden = true;
const mc = new MessageChannel();
const yieldNow = () => new Promise((r) => { mc.port1.onmessage = r; mc.port2.postMessage(0); });
const cam = game.camera;
let view = null;
if (game.cameraRig && !game.cameraRig.isStub) game.cameraRig.lateUpdate = () => {};
const applyCam = () => {
  if (!view) return;
  cam.position.fromArray(view[0]); cam.lookAt(view[1][0], view[1][1], view[1][2]); cam.updateMatrixWorld(true);
  game.sky.setShadowFocus({ x: cam.position.x, y: 0, z: cam.position.z });
};
async function run(sec) { for (let t = 0; t < sec; t += 0.1) { applyCam(); game.advance(0.1); await yieldNow(); } }
const gl = game.renderer.getContext();
const px = new Uint8Array(4);
const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
function mode(m) {
  game.sky.setAtmosphereEnabled(m !== 'A');
  if (m === 'C') game.postfx.tune({ rays: 0.35, grade: 1, sharpen: -1, ca: 0.002, ao: 0.7 });
  else game.postfx.tune({ rays: 0, grade: 0, sharpen: 0, ca: 0, ao: 0 });
}
function measure(n) {
  applyCam(); game.render(1 / 30); sync();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) { game.render(1 / 30); sync(); }
  return (performance.now() - t0) / n;
}
const R = { quality: game.quality.name, rows: [], fails: [] };
try {
  game.flow.startup({}); await run(1);
  game.flow.newGame(); await run(5);
  if (game.ui && game.ui.menus && game.ui.menus.isOpen) game.ui.menus.hide();
  game.setPaused(false);
  game.uiRoot.style.visibility = 'hidden';
  const p = game.player.position || { x: 0, z: 0 };
  const VIEWS = {
    street: [[p.x + 3, 1.7, p.z + 3], [p.x - 60, 3, p.z - 10]],
    high: [[p.x + 60, 70, p.z + 40], [p.x - 160, 0, p.z - 30]],
  };
  game.sky.setTimePaused(true);
  for (const [name, hour] of [['golden', 19.0], ['noon', 12.5]]) {
    game.sky.setTime(hour);
    for (const v of Object.keys(VIEWS)) {
      view = VIEWS[v]; await run(0.3);
      const row = { view: `${name}_${v}`, calls: 0 };
      // interleave the modes twice so slow drifts of the machine average out
      const acc = { A: 0, B: 0, C: 0 };
      for (let rep = 0; rep < 4; rep++) for (const m of ["A", "B", "C"]) { mode(m); acc[m] += measure(3) / 4; }
      for (const m of ['A', 'B', 'C']) row[m] = Math.round(acc[m]);
      row.calls = game.renderer.info.render.calls;
      row.atmoPct = Math.round((acc.B / acc.A - 1) * 100);
      row.fullPct = Math.round((acc.C / acc.A - 1) * 100);
      R.rows.push(row);
      if (v === 'street') await window.__shot(`${name}_${v}`);
    }
  }
  mode('C');
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
const avg = (k) => Math.round(R.rows.reduce((a, r) => a + r[k], 0) / Math.max(1, R.rows.length));
R.mean = { atmoPct: avg('atmoPct'), fullPct: avg('fullPct') };
R.postfx = game.postfx && game.postfx.info ? { ...game.postfx.info } : null;
R.errors = game.errors.map((x) => x.system + '.' + x.hook + ': ' + x.message).slice(0, 12);
window.__harnessResult = R; window.__harnessDone = true;
