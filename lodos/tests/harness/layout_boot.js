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
  // the enlarged map with every system: cinematic camera over Rumeli Hisarı, the Kandilli hills, the Caddebostan coast
  const L2 = game.world.layout, rh = L2.landmarks.find((l) => l.key === 'rumeli'), fsm = L2.bridges[1];
  for (const [label, pos, look, at] of [
    ['rumeli_city', [rh.x + 170, 50, rh.z + 120], [rh.x - 20, 8, rh.z - 40], [rh.x + 60, rh.z]],
    ['kagithane_aerial', [-1700, 90, -560], [-2000, 0, -800], [-1850, -700]],
    ['kagithane_street', [-2010, 6, -650], [-2010, 5, -760], [-2000, -660]],
    ['atasehir_aerial', [1500, 110, 760], [1850, 10, 480], [1700, 600]],
    ['eyup_street', [-1720, 5, -40], [-1650, 6, -100], [-1720, -40]],
    ['airport_city', [-2300, 70, 60], [-2900, 10, 300], [-2700, 140]],
    ['military_city', [2520, 45, -760], [2760, 6, -900], [2500, -880]],
  ]) {
    if (game.player && game.player.spawn) { const sp = game.world.findSpawn({ x: at[0], z: at[1] }, { kind: 'foot', max: 150 }); if (sp) game.player.spawn({ x: sp.x, z: sp.z, yaw: sp.yaw }); }
    game.cameraRig.cinematic({ position: pos, lookAt: look, fov: 60 });
    game.advance(5);
    game.render(1 / 60); game.render(1 / 60); await window.__shot(label);
    game.cameraRig.endCinematic(0);
  }
  out.renderer = game.renderer.info.render ? { calls: game.renderer.info.render.calls, triangles: game.renderer.info.render.triangles } : null;
  out.worldStats = game.world.stats || null;
} catch (err) { out.exception = String(err && err.stack || err).slice(0, 600); }
out.errors = (game.errors || []).map((e) => String(e.error && e.error.stack || e.message || JSON.stringify(e)).slice(0, 400)).slice(0, 8);
window.__harnessResult = out; window.__harnessDone = true;
