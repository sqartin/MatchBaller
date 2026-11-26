// e2e (built game): the downloaded traffic cars in the real street — traffic after a new game, a parked line-up of every
// car type in front of the player by day and at night.   node tools/e2e.mjs tests/e2e/vehx_street.js --name street --mobile --quality potato
await sleep(1200);
const r = {};
const p = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p;
await sleep(6000);
for (let i = 0; i < 12; i++) { if (game.missions && game.missions.skip) game.missions.skip(); await sleep(500); }
const stats = async (label, n = 4) => {
  const s = []; for (let i = 0; i < n; i++) { await sleep(500); s.push([game.stats.fps, game.stats.drawCalls, game.stats.triangles]); }
  const avg = (k) => Math.round(s.reduce((a, x) => a + x[k], 0) / s.length);
  r[label] = { fps: avg(0), draws: avg(1), tris: avg(2), vehicles: game.vehicles.list.length };
};
await stats('start');
// go to a city street: stand behind a moving traffic car
const tr = game.traffic && game.traffic.list ? game.traffic.list.filter((v) => v.mode === 'kinematic') : [];
if (tr.length) {
  const c = tr[0], f = c.forward;
  game.player.spawn({ x: c.position.x - f.x * 16, z: c.position.z - f.z * 16, yaw: Math.atan2(f.x, f.z) });
  await sleep(7000);
}
await stats('street'); await shot('traffic');
r.types = game.vehicles.list.map((v) => v.type);
r.assets = game.vehicles.assetsLoaded;
// line-up: two rows ahead of the player, facing the camera at an angle
const pl = game.player, yaw = pl.yaw, fx = Math.sin(yaw), fz = Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
const ids = ['hatch', 'sedan', 'taxi', 'police', 'suv', 'pickup', 'super', 'van', 'sport', 'muscle', 'truck', 'yildirim'];
const made = [];
ids.forEach((id, i) => {
  const row = Math.floor(i / 6), col = (i % 6) - 2.5;
  const d = 14 + row * 10, s = col * 4.2;
  const x = pl.position.x + fx * d + rx * s, z = pl.position.z + fz * d + rz * s;
  try { made.push(game.vehicles.spawn(id, { position: [x, pl.position.y + 0.6, z], yaw: yaw + Math.PI * 0.82, mode: 'parked' })); } catch (e) { log('spawn ' + id + ' ' + e.message); }
});
await sleep(2500);
await stats('lineup'); await shot('lineup_day');
if (game.sky && game.sky.setTime) {
  game.sky.setTime(22.5); await sleep(2500);
  for (const v of made) { v.lights.headlights = true; }
  await sleep(1500);
  await stats('night'); await shot('lineup_night');
}
r.errors = game.errors.map(String);
return r;
