// Moody İstanbul pass, full game (bootQA): Galata Kulesi close / mid / far, Beyoğlu + Fatih + Kadıköy streets and
// aerials, at day / dusk / night; draw calls / triangles per view (main pass).
//   node tools/harness.mjs tests/harness/moody_galata.js --mobile --quality potato --seconds 1500 --name moody_galata_potato
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R } = Q;
const cam = game.camera;
let view = null;
function applyCam() {
  if (!view) return;
  cam.position.set(view.p[0], view.p[1], view.p[2]);
  cam.lookAt(view.l[0], view.l[1], view.l[2]);
  cam.updateMatrixWorld(true);
  game.sky.setShadowFocus?.({ x: view.p[0] + (view.l[0] - view.p[0]) * 0.3, y: 0, z: view.p[2] + (view.l[2] - view.p[2]) * 0.3 });
}
function stats() {
  for (let i = 0; i < 2; i++) game.render(1 / 60);
  const i = game.renderer.info.render;
  return { calls: i.calls, tris: i.triangles };
}
const only = (new URLSearchParams(location.search).get('views') || globalThis.__views || '').split(',').filter(Boolean);
async function shot(name, p, l, hours) {
  if (only.length && !only.some((o) => name.startsWith(o))) return;
  view = { p, l };
  Q.putFoot(p[0], p[2], 0);
  if (game.world.streaming && game.world.streaming.ready) await game.world.streaming.ready(p[0], p[2], { radius: 260 });
  for (const [hn, h] of hours) {
    game.sky.setTime?.(h);
    await Q.run(2);
    applyCam();
    const row = { view: name + '_' + hn, ...stats() };
    await window.__shot(`${game.quality.name}_${name}_${hn}`);
    console.log('[moody] ' + JSON.stringify(row)); R.rows.push(row);
  }
}
const DAY = [['day', 11.5]], ALL = [['day', 11.5], ['dusk', 19.7], ['night', 22.2]];
R.quality = game.quality.name; R.rows = [];
try {
  game.flow.startup({}); await Q.run(1);
  game.flow.newGame(); await Q.run(6);
  if (game.missions.active) game.missions.abort();
  await Q.run(1); Q.closeMenus();
  game.sky.setTimePaused?.(true); game.sky.setTime?.(11.5); game.sky.setWeather?.('clear', 0);
  await Q.run(1);
  R.rows.push({ view: 'start', ...stats() });
  await Q.shot(`${game.quality.name}_start`);
  console.log('[moody] ' + JSON.stringify(R.rows[0]));
  game.uiRoot.style.visibility = 'hidden';
  if (game.cameraRig && !game.cameraRig.isStub) game.cameraRig.lateUpdate = () => {};
  game.addSystem('moodyCam', { lateUpdate: applyCam });
  const L = game.world.layout, H = (x, z) => game.world.heightAt(x, z);
  const g = L.landmarks.find((q) => q.type === 'galata_tower');
  if (g) {
    const gy = H(g.x, g.z);
    await shot('galata_close', [g.x + 21, gy + 1.8, g.z + 17], [g.x, gy + 30, g.z], ALL);
    await shot('galata_mid', [g.x + 150, H(g.x + 150, g.z + 170) + 25, g.z + 170], [g.x, gy + 35, g.z], DAY);
    await shot('galata_bridge', [-262, 14, 185], [g.x, gy + 36, g.z], [['day', 11.5], ['dusk', 19.7]]);
    await shot('galata_far', [g.x + 330, 30, g.z + 260], [g.x, gy + 30, g.z], [['day', 11.5], ['night', 22.2]]);
  }
  // streets: busiest street edge of a district key, pavement eye height, looking along it
  const key = (x, z) => { try { return L.districtAt(x, z).key; } catch (e) { return '?'; } };
  for (const [k, hours] of [['beyoglu', ALL], ['fatih', DAY], ['kadikoy', DAY], ['eyup', DAY], ['umraniye', DAY]]) {
    let best = null, bs = -1;
    for (const e of L.edges) {
      if (e.length < 60 || e.kind === 'expressway' || e.kind === 'bridge' || key((e.ax + e.bx) / 2, (e.az + e.bz) / 2) !== k) continue;
      const mx = (e.ax + e.bx) / 2, mz = (e.az + e.bz) / 2; let n = 0;
      for (const b of L.buildings) if (Math.abs(b.x - mx) < 45 && Math.abs(b.z - mz) < 45) n++;
      if (n > bs) { bs = n; best = e; }
    }
    if (!best) continue;
    const e = best, off = e.width / 2 + Math.max(1, e.sidewalk * 0.5), x = e.ax + e.dirX * e.length * 0.2 - e.dirZ * off, z = e.az + e.dirZ * e.length * 0.2 + e.dirX * off, y = H(x, z);
    await shot(k + '_street', [x, y + 1.7, z], [x + e.dirX * 40 + e.dirZ * 6, y + 6, z + e.dirZ * 40 - e.dirX * 6], hours);
    await shot(k + '_air', [x - e.dirX * 60 + 50, y + 70, z - e.dirZ * 60 + 50], [x + e.dirX * 40, y, z + e.dirZ * 40], k === 'beyoglu' ? [['day', 11.5], ['dusk', 19.7]] : DAY);
  }
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
Q.finish();
