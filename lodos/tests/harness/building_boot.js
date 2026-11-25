// Full game boot (bootAll) with the redesigned buildings: new game, then the player on foot in a few districts
// (day + night), building stats (streamed detail chunks, triangles), renderer numbers and errors.
//   node tools/harness.mjs tests/harness/building_boot.js --seconds 900 [--quality potato]
import { boot } from '../../src/debug/bootAll.js';

const game = await boot({ start: false });
{ const b = document.getElementById('boot-screen'); if (b) { b.hidden = true; b.style.display = 'none'; } }
const out = { errors: [], views: [] };
const shot = async (label) => { game.render(1 / 60); const i = game.renderer.info.render; out.views.push({ label, calls: i.calls, tris: i.triangles }); await window.__shot(label); };
try {
  const flow = game.flow;
  if (flow && !flow.isStub) {
    flow.startup({});
    game.advance(0.5);
    let done = false; flow.newGame().then(() => { done = true; });
    for (let i = 0; i < 40 && !done; i++) game.advance(0.5);
    out.newGame = done;
  }
  game.advance(4);
  const sky = game.sky;
  const go = async (label, x, z) => {
    const sp = game.world.findSpawn({ x, z }, { kind: 'foot', max: 150 });
    if (sp && game.player && game.player.spawn) game.player.spawn({ x: sp.x, z: sp.z, yaw: sp.yaw });
    for (let i = 0; i < 16; i++) game.advance(0.5);                       // let streaming bring the detail chunks in
    if (sky && sky.setTime) sky.setTime(11.5); game.advance(0.2); await shot(label + '_day');
    if (sky && sky.setTime) sky.setTime(21.8); game.advance(0.2); await shot(label + '_night');
  };
  await go('kadikoy', 640, 600);
  await go('beyoglu', -420, 40);
  await go('fatih', -700, 420);
  const st = game.world.buildings && game.world.buildings.stats;
  out.buildings = st ? { ...st } : null;
} catch (err) { out.exception = String(err && err.stack || err); }
out.quality = game.quality.name;
out.errors = game.errors.map((e) => e.system + ':' + (e.message || e.error)).slice(0, 10);
window.__harnessResult = out;
window.__harnessDone = true;
