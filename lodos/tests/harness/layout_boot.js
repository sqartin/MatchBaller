// Full game boot (bootAll) on the Istanbul map: menu → new game → play a while at the ferry pier, then a look at the
// Boğaz Köprüsü with traffic, the European shore and the old town; reports errors, counts, and where traffic runs.
//   node tools/harness.mjs tests/harness/layout_boot.js --seconds 600 --shots 0
import { boot } from '../../src/debug/bootAll.js';

const game = await boot({ start: false });
{ const b = document.getElementById('boot-screen'); if (b) { b.hidden = true; b.style.display = 'none'; } }
const out = { errors: [] };
const shot = async (label, pos, look) => {
  if (pos) { game.cameraRig && game.cameraRig.setOverride ? game.cameraRig.setOverride(pos, look) : null; }
  game.render(1 / 60); game.render(1 / 60); await window.__shot(label);
};
try {
  const flow = game.flow;
  if (flow && !flow.isStub) {
    flow.startup({});
    game.advance(0.5);
    let done = false; flow.newGame().then(() => { done = true; });
    for (let i = 0; i < 40 && !done; i++) game.advance(0.5);
    out.newGame = done; out.mode = game.mode;
  }
  game.advance(6);
  const p = game.player && game.player.position;
  out.player = p ? [+p.x.toFixed(1), +p.y.toFixed(2), +p.z.toFixed(1)] : null;
  out.ferryPier = game.world.poi('ferry_pier');
  await shot('newgame');
  // the bridge: move the player next to the bridge on the Anatolian approach and let traffic spawn
  const L = game.world.layout, br = L.bridges[0];
  if (game.player && game.player.spawn) { game.player.spawn({ x: br.towers[1].x + 60, z: br.z + 40, yaw: -Math.PI / 2 }); }
  game.advance(8);
  const tr = game.traffic;
  const cars = (game.vehicles && game.vehicles.list) ? game.vehicles.list.filter((v) => v.position.x > br.ax && v.position.x < br.bx && Math.abs(v.position.z - br.z) < 15) : [];
  out.bridgeTraffic = cars.map((v) => [+v.position.x.toFixed(0), +v.position.y.toFixed(1), +game.world.heightAt(v.position.x, v.position.z).toFixed(1)]).slice(0, 8);
  out.trafficMoving = tr && !tr.isStub ? tr.moving : null;
  await shot('bridge_traffic');
  if (game.player && game.player.spawn) { const sp = game.world.findSpawn({ x: -330, z: 30 }, { kind: 'foot', max: 120 }); if (sp) game.player.spawn({ x: sp.x, z: sp.z, yaw: sp.yaw }); }
  game.advance(6);
  await shot('galata_street');
  if (game.player && game.player.spawn) { const sp = game.world.findSpawn({ x: -420, z: 420 }, { kind: 'foot', max: 120 }); if (sp) game.player.spawn({ x: sp.x, z: sp.z, yaw: sp.yaw }); }
  game.advance(6);
  await shot('peninsula_street');
  // the enlarged map: Rumeli Hisarı terrace, Kandilli hills, the Caddebostan coast road
  for (const [label, poi, x, z] of [['rumeli_street', 'viewpoint_2'], ['kandilli_street', null, 640, -1076], ['caddebostan_street', null, 900, 905]]) {
    const p0 = poi ? game.world.poi(poi) : { x, z };
    if (game.player && game.player.spawn) { const sp = game.world.findSpawn({ x: p0.x, z: p0.z }, { kind: 'foot', max: 120 }); if (sp) game.player.spawn({ x: sp.x, z: sp.z, yaw: sp.yaw }); }
    game.advance(6);
    await shot(label);
  }
  out.renderer = game.renderer.info.render ? { calls: game.renderer.info.render.calls, triangles: game.renderer.info.render.triangles } : null;
  out.worldStats = game.world.stats || null;
} catch (err) { out.exception = String(err && err.stack || err).slice(0, 600); }
out.errors = (game.errors || []).map((e) => String(e.error && e.error.stack || e.message || JSON.stringify(e)).slice(0, 400)).slice(0, 8);
window.__harnessResult = out; window.__harnessDone = true;
