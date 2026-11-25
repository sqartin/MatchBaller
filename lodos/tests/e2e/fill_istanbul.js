// e2e (built game): "İstanbul havası" vacant-lot fill. Start view stats, then the player on foot on filled mahalle streets
// (Kağıthane, Eyüp, Ümraniye, Bayrampaşa sanayi): stats, screenshots, a short walk along the pavement (colliders / no
// fall-through), game.errors.   node tools/e2e.mjs tests/e2e/fill_istanbul.js --name fill_ist --mobile --quality potato --timeout 300
await sleep(1200);
const r = {};
const p = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p;
await sleep(4000);
if (game.missions && game.missions.active) game.missions.abort();
if (game.ui && game.ui.menus && game.ui.menus.isOpen) game.ui.menus.hide();
if (game.paused) game.setPaused(false);
game.sky.setTimePaused?.(true); game.sky.setTime?.(11); game.sky.setWeather?.('clear', 0);
const stats = async (label) => {
  const s = []; for (let i = 0; i < 6; i++) { await sleep(400); s.push([game.stats.fps, game.stats.drawCalls, game.stats.triangles]); }
  const avg = (k) => Math.round(s.reduce((a, x) => a + x[k], 0) / s.length);
  r[label] = { fps: avg(0), draws: avg(1), tris: avg(2) };
};
await stats('start'); await shot('start');
const L = game.world.layout, pl = game.player;
r.buildings = L.buildings.length;
for (const key of ['kagithane', 'eyup', 'umraniye', 'bayrampasa']) {
  const es = L.edges.filter((e) => e.kind === 'street' && e.length > 90 && L.districtAt((e.ax + e.bx) / 2, (e.az + e.bz) / 2).key === key);
  const e = es[Math.floor(es.length / 3)]; if (!e) { r[key] = 'no street'; continue; }
  const off = e.width / 2 + Math.max(1, e.sidewalk * 0.5), x = e.ax + e.dirX * 15 - e.dirZ * off, z = e.az + e.dirZ * 15 + e.dirX * off, yaw = Math.atan2(e.dirX, e.dirZ);
  await game.world.streaming.ready(x, z, { radius: 200 });
  if (pl.inVehicle) pl.exitVehicle({ instant: true });
  pl.teleport(x, game.world.heightAt(x, z) + 0.05, z, yaw);
  if (game.cameraRig) game.cameraRig.yaw = yaw;
  await sleep(2500);
  await stats(key); await shot(key);
  // walk 4 s along the pavement: the player must move and stay on the ground
  const x0 = pl.position.x, z0 = pl.position.z;
  const kd = (type) => { const ev = new KeyboardEvent(type, { code: 'KeyW', key: 'w', bubbles: true }); window.dispatchEvent(ev); document.dispatchEvent(ev); };
  kd('keydown'); await sleep(4000); kd('keyup');
  r[key].walked = Math.round(Math.hypot(pl.position.x - x0, pl.position.z - z0) * 10) / 10;
  r[key].y = Math.round(pl.position.y * 100) / 100;
  assert(pl.position.y > -1, key + ': player fell through the ground');
}
r.errors = game.errors.map((e) => e.system + '.' + e.hook + ':' + e.message).slice(0, 8);
assert(game.errors.length === 0, 'game.errors empty');
return r;
