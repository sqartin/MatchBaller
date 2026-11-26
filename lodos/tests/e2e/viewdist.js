// e2e (built game): settings "Görüş mesafesi" (viewDistance): fog ends at the chosen metres, nothing drawn beyond.
// node tools/e2e.mjs tests/e2e/viewdist.js --name viewdist --mobile --quality potato --timeout 300
await sleep(1200);
const r = {};
const p = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p;
await sleep(4000);
if (game.cutscenes && game.cutscenes.skip) try { game.cutscenes.skip(); } catch (e) {}
await sleep(3000);
game.sky.setTimePaused(true); game.sky.setTime(13); game.sky.setWeather('clear', 0);
const stats = async () => { await sleep(2500); const s = []; for (let i = 0; i < 6; i++) { await sleep(500); s.push([game.stats.drawCalls, game.stats.triangles, game.stats.fps]); } return { fps: +(s.reduce((a, x) => a + x[2], 0) / 6).toFixed(1), draws: Math.round(s.reduce((a, x) => a + x[0], 0) / 6), tris: Math.round(s.reduce((a, x) => a + x[1], 0) / 6), far: Math.round(game.camera.far), dome: game.sky.dome && game.sky.dome.mesh.visible, cars: game.traffic && game.traffic.moving !== undefined ? game.traffic.moving : null, fogFar: Math.round(game.scene.fog.far), dd: game.quality.drawDistance }; };
r.auto = await stats(); await shot('auto');
for (const v of ['30', '100', '250', '400']) {
  game.setSetting('viewDistance', v); await sleep(1500);
  r['v' + v] = await stats(); await shot('v' + v);
  assert(r['v' + v].dd === Number(v) && Math.abs(r['v' + v].fogFar - Number(v)) <= 1, 'fog far = ' + v);
}
game.setSetting('viewDistance', 'auto'); await sleep(1500);
r.back = await stats();
assert(!game.quality.viewCap, 'auto restores the preset');
assert(r.v30.draws < r.auto.draws, '30 m draws fewer');
r.errors = game.errors.map((e) => e.system + '.' + e.hook + ':' + e.message).slice(0, 8);
assert(r.errors.length === 0, 'no game errors');
return r;
