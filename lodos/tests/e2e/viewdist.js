// e2e (built game): settings "Görüş mesafesi" (viewDistance): fog ends at the chosen metres, nothing drawn beyond.
// node tools/e2e.mjs tests/e2e/viewdist.js --name viewdist --mobile --quality potato --timeout 300
await sleep(1200);
const r = {};
const p = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p;
await sleep(4000);
game.sky.setTimePaused(true); game.sky.setTime(13); game.sky.setWeather('clear', 0);
const stats = async () => { const s = []; for (let i = 0; i < 4; i++) { await sleep(400); s.push([game.stats.drawCalls, game.stats.triangles]); } return { draws: Math.round(s.reduce((a, x) => a + x[0], 0) / 4), tris: Math.round(s.reduce((a, x) => a + x[1], 0) / 4), fogFar: Math.round(game.scene.fog.far), dd: game.quality.drawDistance }; };
r.auto = await stats(); await shot('auto');
for (const v of ['30', '100', '400']) {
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
