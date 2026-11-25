// e2e (built game): start-view fps / draw calls / triangles after a new game.  node tools/e2e.mjs tests/e2e/start_stats.js --name s --mobile --quality potato
await sleep(1200);
const r = {};
const p = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p;
await sleep(5000);
const s = []; for (let i = 0; i < 6; i++) { await sleep(500); s.push([game.stats.fps, game.stats.drawCalls, game.stats.triangles]); }
const avg = (k) => Math.round(s.reduce((a, x) => a + x[k], 0) / s.length);
r.start = { fps: avg(0), draws: avg(1), tris: avg(2), vehicles: game.vehicles.list.length };
await shot('start');
return r;
