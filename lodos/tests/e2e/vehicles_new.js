// e2e (built game): start-view perf, the dev menu vehicle sections, riding the new bike / jet ski / speedboat, the GLB car.
//   node tools/e2e.mjs tests/e2e/vehicles_new.js --name vehx --mobile --quality potato --timeout 400
await sleep(1200);
const r = {};
const p = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p;
await sleep(5000);
const stats = async (label, n = 6) => {
  const s = []; for (let i = 0; i < n; i++) { await sleep(500); s.push([game.stats.fps, game.stats.drawCalls, game.stats.triangles]); }
  const avg = (k) => Math.round(s.reduce((a, x) => a + x[k], 0) / s.length);
  r[label] = { fps: avg(0), draws: avg(1), tris: avg(2), vehicles: game.vehicles.list.length };
};
await stats('start');
await shot('start');
r.assets = game.vehicles.assetsLoaded;
// dev menu: vehicle section
const dm = game.devmenu;
dm.open(); await sleep(600);
const sec = document.querySelector('[data-sec="arac"]'); if (sec) sec.scrollIntoView();
await sleep(300); await shot('devmenu_vehicles');
r.devButtons = ['kartal', 'serce', 'yunus', 'lodos23', 'cektiri', 'yildirim'].map((id) => !!document.querySelector(`[data-v="${id}"]`));
dm.close(); await sleep(300);
// GLB car
const car = dm.cheats.spawnVehicle('yildirim'); await sleep(800);
game.player.enterVehicle(car, { instant: true }); await sleep(1500);
await stats('in_car', 4); await shot('car_drive');
// bike
const bike = dm.cheats.spawnVehicle('kartal'); await sleep(500);
game.player.enterVehicle(bike, { instant: true }); await sleep(1500);
await stats('on_bike', 4); await shot('bike');
// jet ski / speedboat (dev menu puts them on the nearest water / pier)
const js = dm.cheats.spawnVehicle('yunus'); await sleep(2500);
r.jetski = js ? { aboard: game.player.vehicle === js, afloat: js.sim.afloat } : null;
await stats('on_jetski', 4); await shot('jetski');
const sb = dm.cheats.spawnVehicle('lodos23'); await sleep(2500);
r.speedboat = sb ? { aboard: game.player.vehicle === sb, afloat: sb.sim.afloat } : null;
await shot('speedboat');
r.errors = game.errors.map((e) => e.system + '.' + e.hook + ':' + e.message).slice(0, 8);
return r;
