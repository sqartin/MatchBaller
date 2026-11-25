// Full game (bootAll, new game) on the İstanbul map → counts that matter on phones: layout stats, physics bodies
// (static / total), scene meshes, landmark / prop / building stats, renderer calls, and game.errors.
//   node tools/harness.mjs tests/harness/layout_counts.js --seconds 300 --shots 0 --mobile --quality low
import { boot } from '../../src/debug/bootAll.js';

try { localStorage.clear(); } catch (e) { /* none */ }
const game = await boot({ start: false });
{ const b = document.getElementById('boot-screen'); if (b) { b.hidden = true; b.style.display = 'none'; } }
const out = {};
try {
  const flow = game.flow;
  flow.startup({}); game.advance(0.5);
  let done = false; flow.newGame().then(() => { done = true; });
  for (let i = 0; i < 40 && !done; i++) game.advance(0.5);
  game.advance(4);
  const L = game.world.layout, W = game.physics.world;
  out.layout = { ...L.stats, landmarks: L.landmarks.length, areas: L.areas.length, bridges: (L.bridges || []).length, bounds: L.bounds };
  out.bodies = { total: W.bodies.length, static: W.bodies.filter((b) => b.type === 2 || b.mass === 0).length };
  let meshes = 0; game.scene.traverse((o) => { if (o.isMesh) meshes++; }); out.sceneMeshes = meshes;
  const sys = (n) => game[n] || (game.world && game.world[n]) || (game.world && game.world.parts && game.world.parts[n]);
  for (const n of ['landmarks', 'props', 'buildings', 'terrain']) { const s = sys(n); if (s && s.stats) out[n] = s.stats; }
  const pr = sys('props'); if (pr && pr.counts) out.propInstances = pr.counts.total;
  game.render(1 / 60);
  out.renderer = game.renderer.info.render ? { calls: game.renderer.info.render.calls, triangles: game.renderer.info.render.triangles } : null;
  out.player = game.player && game.player.position ? [Math.round(game.player.position.x), Math.round(game.player.position.z)] : null;
} catch (err) { out.exception = String(err && err.stack || err).slice(0, 600); }
out.errors = (game.errors || []).map((e) => e.system + '.' + e.hook + ': ' + e.message).slice(0, 8);
window.__harnessResult = out; window.__harnessDone = true;
