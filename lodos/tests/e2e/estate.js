// e2e (built game, real city): property (buy, interior, sleep + save, garage store) and the mod shop (tuning menu on a
// procedural + a textured car, day / night underglow, nitro, hydraulics, Hızlı Boya), map badges, perf near a tuned car.
//   node tools/e2e.mjs tests/e2e/estate.js --name estate --mobile --quality potato --timeout 400
await sleep(1200);
const r = { property: {}, mods: {}, spray: {}, perf: {} };
const p0 = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p0;
await sleep(3000);
game.missions.abort(); await sleep(400);
const dm = game.devmenu, pl = game.player, prop = game.property, ms = game.modShop;
pl.addMoney(500000);
const step = async (sec) => { for (let t = 0; t < sec; t += 0.1) { game.advance(0.1); await sleep(0); } };
const stats = async (label, n = 5) => {
  const s = []; for (let i = 0; i < n; i++) { await sleep(400); s.push([game.stats.fps, game.stats.drawCalls, game.stats.triangles]); }
  const avg = (k) => Math.round(s.reduce((a, x) => a + x[k], 0) / s.length);
  r.perf[label] = { fps: avg(0), draws: avg(1), tris: avg(2) };
};
const goto = (x, z, yaw = 0) => { if (pl.inVehicle) pl.exitVehicle({ instant: true }); dm.cheats.teleport(x, z, yaw); };
const camAt = (x, z, yaw, dist, h, ang) => game.cameraRig.cinematic({ position: [x + Math.sin(yaw + ang) * dist, h, z + Math.cos(yaw + ang) * dist], lookAt: [x, 0.8, z], fov: 52 });
try {
  game.sky.setTime(11); game.sky.setWeather('clear', 0);
  // ---------------------------------------------------------------- property: Moda flat
  const flat = prop.get('daire_moda'), d = flat.door;
  goto(d.x + Math.sin(d.yaw) * 7, d.z + Math.cos(d.yaw) * 7, d.yaw + Math.PI); await step(2);
  camAt(d.x, d.z, d.yaw - Math.PI / 2, 9, 3.2, 0.5); await step(0.5); await sleep(500); await shot('forsale_board');
  game.cameraRig.endCinematic(0);
  goto(d.x, d.z, d.yaw); await step(0.8);
  r.property.confirm = !!(prop.confirm && prop.confirm.isOpen);
  await sleep(300); await shot('buy_confirm');
  if (prop.confirm) prop.confirm.answer(true);
  await step(1.5);
  r.property.bought = flat.owned;
  goto(d.x + Math.sin(d.yaw) * 5, d.z + Math.cos(d.yaw) * 5, d.yaw); await step(0.6);
  goto(d.x, d.z, d.yaw); await step(2);
  r.property.inside = prop.interiors.inside;
  await sleep(400); await shot('home_interior');
  await stats('interior');
  const A = prop.interiors.anchor, spec = prop.interiors.spec;
  if (A && spec) { pl.teleport(A.x + spec.bed.x, A.y + 0.05, A.z + spec.bed.z, 0); await step(0.4); }
  r.property.sleep = prop.sleep(); await step(3);
  const sv = game.save.get('game', null);
  r.property.saved = !!sv; r.property.hour = +game.sky.timeOfDay.toFixed(2);
  r.property.savePos = sv && sv.player && sv.player.position;
  prop.interiors.exit(); await step(1.5);
  // garage: a tuned car parked in the slot is stored
  const g = flat.garages[0];
  const car = dm.cheats.spawnVehicle('sport'); await step(0.3);
  car.teleport(g.x, 0.6, g.z, g.yaw); pl.enterVehicle(car, { instant: true }); await step(0.5);
  ms.apply(car, { color: 0xd62828, wheel: 'yildiz', spoiler: 'gt', neon: 0x2f7bff, skirt: 'wide', scoop: 'scoop', exhaust: 'twin', nitro: 2 });
  pl.exitVehicle({ instant: true }); await step(1);
  const rec = (game.save.get('property', {}).garages || {}).daire_moda;
  r.property.stored = !!(rec && rec[0] && rec[0].mods && rec[0].mods.spoiler === 'gt');
  camAt(g.x, g.z, g.yaw, 7, 2.2, 0.8); await step(0.5); await sleep(400); await shot('garage_car');
  await stats('tuned_car_near');
  game.cameraRig.endCinematic(0);

  // ---------------------------------------------------------------- tuning garage (Hasanpaşa)
  game.sky.setTime(12.5);
  const site = ms.sites.tuning[0];
  goto(site.x - Math.sin(site.yaw) * 10, site.z - Math.cos(site.yaw) * 10, site.yaw); await step(2);
  const sport = dm.cheats.spawnVehicle('muscle'); await step(0.3);
  sport.teleport(site.x - Math.sin(site.yaw) * 8, 0.6, site.z - Math.cos(site.yaw) * 8, site.yaw); pl.enterVehicle(sport, { instant: true }); await step(0.5);
  camAt(site.x, site.z, site.yaw, 13, 4, 2.6); await step(0.4); await sleep(400); await shot('tuning_portal');
  game.cameraRig.endCinematic(0);
  sport.teleport(site.x, 0.6, site.z, site.yaw); await step(1.5);
  r.mods.menu = !!(ms.session && ms.ui && ms.ui.isOpen);
  const buy = (c, o) => { ms.ui.selectCategory(c); ms.ui.selectOption(o); ms.ui.buy(); };
  if (r.mods.menu) {
    buy('paint', 'cf4b400'); buy('paint2', 'c0f1012'); buy('wheel', 'derin'); buy('spoiler', 'wing'); buy('scoop', 'blower');
    buy('skirt', 'sport'); buy('exhaust', 'big'); buy('neon', 'green'); buy('nitro', 'n5'); buy('hydro', 'on'); buy('engine', 'e3'); buy('finish', 'pearl');
    ms.ui.selectCategory('wheel');
    await step(1); await sleep(600); await shot('garage_menu_day');
    game.sky.setTime(22.8); await step(1.5); await sleep(600); await shot('garage_menu_night');
    ms.ui.close(); await step(1);
  }
  r.mods.mods = sport.mods;
  camAt(sport.position.x, sport.position.z, sport.yaw, 7, 1.8, 0.9); await step(0.5); await sleep(500); await shot('tuned_night');
  game.cameraRig.endCinematic(0);
  // nitro
  game.sky.setTime(12.5);
  const road = game.world.nav.nearestRoad(sport.position.x, sport.position.z, 300);
  sport.teleport(road.x, 0.6, road.z, road.yaw); await step(0.5);
  const fwd = (v, sp) => v.body.velocity.set(Math.sin(v.yaw) * sp, 0, Math.cos(v.yaw) * sp);
  fwd(sport, 14); await step(0.6); const coast = Math.abs(sport.speed);
  sport.teleport(road.x, 0.6, road.z, road.yaw); await step(0.3);
  fwd(sport, 14); r.mods.nitro = ms.fireNitro(); await step(0.6);
  r.mods.nitroGain = +(Math.abs(sport.speed) - coast).toFixed(2);
  camAt(sport.position.x, sport.position.z, sport.yaw, 6, 1.6, 2.7); await step(0.05); await shot('nitro');
  game.cameraRig.endCinematic(0);
  await step(2);
  // hydraulics
  const y0 = sport.body.position.y; r.mods.hop = ms.hop(); let ym = y0; for (let i = 0; i < 6; i++) { await step(0.05); ym = Math.max(ym, sport.body.position.y); }
  r.mods.hopHeight = +(ym - y0).toFixed(3);
  await step(1.5);
  // textured car
  pl.exitVehicle({ instant: true }); await step(0.2);
  const tx = game.vehicles.spawn('taksi', { position: [site.x, 0.6, site.z], yaw: site.yaw }); pl.enterVehicle(tx, { instant: true }); await step(1.5);
  if (ms.session) { buy('paint', 'c46c7e8'); buy('wheel', 'turbin'); buy('spoiler', 'lip'); buy('neon', 'purple'); buy('skirt', 'wide'); ms.ui.close(); await step(1); }
  r.mods.textured = tx.mods;
  tx.teleport(site.x + Math.cos(site.yaw) * 6, 0.6, site.z - Math.sin(site.yaw) * 6, site.yaw); await step(0.6);
  camAt(tx.position.x, tx.position.z, tx.yaw, 7, 2, 0.8); await step(0.4); await sleep(500); await shot('tuned_textured');
  game.cameraRig.endCinematic(0);

  // ---------------------------------------------------------------- Hızlı Boya
  const sp = ms.sites.spray[2];
  goto(sp.x - Math.sin(sp.yaw) * 12, sp.z - Math.cos(sp.yaw) * 12, sp.yaw); await step(2);
  const sd = game.vehicles.spawn('sedan', { position: [sp.x - Math.sin(sp.yaw) * 10, 0.6, sp.z - Math.cos(sp.yaw) * 10], yaw: sp.yaw }); pl.enterVehicle(sd, { instant: true }); await step(0.5);
  sd.takeDamage(450, { type: 'vehicle' });
  game.wanted.setLevel(2);
  for (let i = 0; i < 80 && game.wanted.state === 'pursuit'; i++) await step(0.5);
  r.spray.state = game.wanted.state;
  const c0 = sd.color;
  camAt(sp.x, sp.z, sp.yaw, 9, 3, 3.0);
  sd.teleport(sp.x, 0.6, sp.z, sp.yaw); await step(0.55);
  await shot('payspray');
  game.cameraRig.endCinematic(0);
  await step(3);
  r.spray.result = { repaired: sd.health === sd.maxHealth, recolored: sd.color !== c0, wanted: game.wanted.level };
  await sleep(300); await shot('payspray_after');

  // ---------------------------------------------------------------- map
  const mm = game.ui.hud.minimap;
  if (mm && mm.expandMap) { mm.expandMap(true); await sleep(600); if (mm.bigMap && mm.bigMap.view) mm.bigMap.view(0.12, 0, -300); await sleep(900); await shot('map'); if (mm.bigMap && mm.bigMap.view) mm.bigMap.view(0.8, 600, 650); await sleep(900); await shot('map_zoom'); mm.expandMap(false); }
} catch (err) { log('error', String(err && err.stack || err)); }
assert(r.property.bought && r.property.inside && r.property.saved && r.property.stored, 'property flow');
assert(r.mods.menu && r.mods.nitro && r.mods.nitroGain > 3 && r.mods.hop && r.mods.hopHeight > 0.1, 'mod shop flow');
assert(r.spray.result && r.spray.result.repaired && r.spray.result.wanted === 0, 'pay n spray');
assert(game.errors.length === 0, 'no errors: ' + JSON.stringify(game.errors.slice(0, 3)));
return r;
