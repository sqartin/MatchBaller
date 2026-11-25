// e2e (built game): realistic character skins in the real city. node tools/e2e.mjs tests/e2e/skins.js --name skins --mobile --quality potato --timeout 240
await sleep(1200);
const r = {};
const p = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p;
await sleep(4000);
const C = game.characters;
r.skinsAvailable = C.skins && C.skins.available;
const stats = async (label) => {
  const s = []; for (let i = 0; i < 6; i++) { await sleep(500); s.push([game.stats.fps, game.stats.drawCalls, game.stats.triangles]); }
  const avg = (k) => Math.round(s.reduce((a, x) => a + x[k], 0) / s.length);
  r[label] = { fps: avg(0), draws: avg(1), tris: avg(2), chars: C.list.length, skinned: C.stats.skinned, charMs: +C.stats.updateMs.toFixed(2) };
};
await shot('start');
await sleep(3000);
for (let k = 0; k < 2; k++) {
  C.skins.enabled = true; await sleep(400); await stats('on' + k);
  C.skins.enabled = false; await sleep(400); await stats('off' + k);
}
await shot('start_procedural');
C.skins.enabled = true; await sleep(300);
// close look at the player and the nearest pedestrian
game.cameraRig.yaw += 2.6; await sleep(1200); await shot('player_front');
const pl = game.player.character || game.player;
let near = null, nd = 1e9;
for (const c of C.list) { if (c === game.player.character) continue; const d = c.position.distanceTo(game.player.position); if (d < nd) { nd = d; near = c; } }
r.nearest = near ? { preset: near.preset, d: +nd.toFixed(1), skin: near.skin ? near.skin.spec.body : null, near: near.skin ? near.skin.near : null } : null;
r.dressed = C.list.filter((c) => c.skin).length + '/' + C.list.length;
r.lib = C.skins.stats;
r.errors = game.errors.map((e) => e.system + '.' + e.hook + ':' + e.message).slice(0, 8);
return r;
