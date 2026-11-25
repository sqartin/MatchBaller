// e2e (built game): distance fog follows the effective draw distance (incl. quality changes), skyline / dome haze,
// no errors. node tools/e2e.mjs tests/e2e/fog.js --name fog --mobile --quality potato --timeout 300
await sleep(1200);
const r = {};
const p = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p;
await sleep(4000);
const fogOf = () => { const f = game.scene.fog; return f ? { near: Math.round(f.near), far: Math.round(f.far), dd: game.quality.drawDistance, q: game.quality.name } : null; };
const stats = async () => { const s = []; for (let i = 0; i < 4; i++) { await sleep(400); s.push([game.stats.fps, game.stats.drawCalls, game.stats.triangles]); } return { fps: Math.round(s.reduce((a, x) => a + x[0], 0) / 4), draws: Math.round(s.reduce((a, x) => a + x[1], 0) / 4), tris: Math.round(s.reduce((a, x) => a + x[2], 0) / 4) }; };
game.sky.setTimePaused(true);
game.sky.setWeather('clear', 0);
for (const [h, label] of [[13, 'day'], [19.7, 'dusk'], [23, 'night']]) {
  game.sky.setTime(h); await sleep(900);
  r[label] = { fog: fogOf(), ...(await stats()) };
  await shot(label);
}
game.sky.setTime(14); game.sky.setWeather('rain', 0); await sleep(1500);
r.rain = { fog: fogOf(), ...(await stats()) }; await shot('rain');
game.sky.setWeather('fog', 0); await sleep(1200);
r.fogBank = { fog: fogOf() }; await shot('fog_bank');
game.sky.setWeather('clear', 0);
// quality change (what the governor does): the fog must follow the new draw distance
const q0 = game.quality.name;
game.setQuality(q0 === 'potato' ? 'low' : 'potato'); await sleep(900);
r.afterSwitch = fogOf();
assert(r.afterSwitch && Math.abs(r.afterSwitch.far - r.afterSwitch.dd) <= 1, 'fog far follows drawDistance after a quality change');
game.setQuality(q0); await sleep(900);
r.back = fogOf();
assert(r.day.fog && r.day.fog.far === r.day.fog.dd, 'fog far = drawDistance on a clear day');
r.atmo = { ...game.sky.atmosphere.sky };
r.errors = game.errors.map((e) => e.system + '.' + e.hook + ':' + e.message).slice(0, 8);
assert(r.errors.length === 0, 'no game errors');
return r;
