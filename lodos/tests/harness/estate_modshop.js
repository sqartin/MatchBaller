// Mod shop (gameplay/modShop.js + modParts.js): tuning menu on a procedural and a textured car (parts visible, day +
// night underglow), nitro boost, hydraulics hop, engine upgrade, Hızlı Boya (refused in pursuit; clears wanted + repairs).
//   node tools/harness.mjs tests/harness/estate_modshop.js --seconds 600 --mobile
import { bootProp } from './estate_common.js';

const { game, run, shot, R, check, teleport, seat } = await bootProp();
const { player, flow, modShop } = game;
const ev = {};
for (const n of ['mod:bought', 'mod:respray', 'mod:nitro', 'mod:hop', 'mod:garage']) game.events.on(n, (e) => { (ev[n] = ev[n] || []).push(e); });
const orbitShot = async (v, label, dist = 6.5, h = 2.0, ang = 0.7) => {
  game.cameraRig.cinematic({ position: [v.position.x + Math.sin(v.yaw + ang) * dist, h, v.position.z + Math.cos(v.yaw + ang) * dist], lookAt: [v.position.x, 0.6, v.position.z], fov: 50 });
  await run(0.4); await shot(label); game.cameraRig.endCinematic(0);
};
try {
  flow.startup({}); await run(1); flow.newGame(); await run(3); game.missions.abort(); await run(0.5);
  game.sky.setTime(12.5); game.sky.setWeather('clear', 0);
  player.addMoney(200000);
  check('sites resolved', modShop.sites.tuning.length === 3 && modShop.sites.spray.length === 4, modShop.sites);
  R.n.sites = modShop.sites.tuning.concat(modShop.sites.spray).map((s) => `${s.id}@${s.x.toFixed(1)},${s.z.toFixed(1)} yaw ${s.yaw.toFixed(2)}`);

  // ---------------------------------------------------------------- drive into the Hasanpaşa garage: the menu opens
  const site = modShop.sites.tuning[0];
  const fx = site.x - Math.sin(site.yaw) * 8, fz = site.z - Math.cos(site.yaw) * 8;
  const car = seat('sport', fx, fz, site.yaw); await run(0.6);
  await orbitShot(car, 'tuning_portal_approach', 11, 3.5, 2.6);
  car.teleport(site.x, 0.6, site.z, site.yaw); await run(1.2);
  check('garage menu opens in the bay', modShop.session && modShop.session.kind === 'tuning' && modShop.ui.isOpen, modShop.session && modShop.session.kind);
  const ui = modShop.ui;
  const buyIn = (cat, opt) => { ui.selectCategory(cat); ui.selectOption(opt); ui.buy(); };
  const money0 = player.money;
  buyIn('paint', 'cd62828');
  buyIn('paint2', 'c0f1012');
  buyIn('wheel', 'yildiz');
  buyIn('spoiler', 'gt');
  buyIn('scoop', 'blower');
  buyIn('skirt', 'wide');
  buyIn('exhaust', 'twin');
  buyIn('tint', 'dark');
  buyIn('neon', 'blue');
  buyIn('nitro', 'n5');
  buyIn('hydro', 'on');
  buyIn('engine', 'e2');
  buyIn('lower', 'l1');
  buyIn('finish', 'pearl');
  const m = car.mods;
  check('parts bought', m.wheel === 'yildiz' && m.spoiler === 'gt' && m.scoop === 'blower' && m.neon === 0x2f7bff && m.nitro === 5 && m.hydraulics === true && m.engine === 2 && m.finish === 'pearl' && car.color === 0xd62828, m);
  check('money charged', money0 - player.money > 8000, money0 - player.money);
  const vis = modShop.visualOf(car);
  check('mod parts mesh built (procedural)', vis && vis.stats.triangles > 300, vis && vis.stats);
  check('engine upgrade in the handling', car.sim.H !== car.handling && Math.abs(car.sim.H.drive.power / car.handling.drive.power - 1.25) < 1e-6);
  // live preview: select a different rim without buying
  ui.selectCategory('wheel'); ui.selectOption('tel'); await run(0.3);
  await run(0.6); await shot('garage_menu_tuned_day');
  ui.close(); await run(1.0);
  check('menu closed, preview reverted', !modShop.session && car.mods.wheel === 'yildiz' && !player.frozen, [modShop.session, car.mods.wheel]);
  car.teleport(site.x + 12, 0.6, site.z, site.yaw); await run(0.8);
  await orbitShot(car, 'tuned_procedural_day', 6.5, 1.9, 0.8);
  await orbitShot(car, 'tuned_procedural_rear', 6, 1.6, 2.6);
  R.n.draws = { day: game.stats.drawCalls };
  // night underglow
  game.sky.setTime(23.2); await run(1.5);
  await orbitShot(car, 'tuned_procedural_night', 7, 2.2, 0.9);

  // ---------------------------------------------------------------- textured (downloaded) car
  game.sky.setTime(12.5); await run(1);
  const tx = seat('taksi', site.x - Math.sin(site.yaw) * 8, site.z - Math.cos(site.yaw) * 8, site.yaw); await run(0.6);
  tx.teleport(site.x, 0.6, site.z, site.yaw); await run(1.2);
  check('menu opens for the textured car', modShop.session && modShop.session.vehicle === tx, modShop.session && modShop.session.vehicle && modShop.session.vehicle.type);
  const cats = ui.isOpen ? [...document.querySelectorAll('.ms-pill')].map((b) => b.textContent) : [];
  R.n.texturedCats = cats;
  buyIn('paint', 'c6a1b9a'); buyIn('wheel', 'derin'); buyIn('spoiler', 'wing'); buyIn('skirt', 'sport'); buyIn('neon', 'purple'); buyIn('scoop', 'twin'); buyIn('paint2', 'cf2f2ee');
  const tvis = modShop.visualOf(tx);
  check('textured car tuned (paint via uPaint, parts mesh)', tx.color === 0x6a1b9a && tvis && tvis.stats.triangles > 300 && tx.model.group.children.some((c) => c.name === 'vehicle-mods' && c.material === c.parent.children.find((k) => k.material && k.material.userData && k.material.userData.u).material), tvis && tvis.stats);
  await run(0.5); await shot('garage_menu_textured');
  ui.close(); await run(1.0);
  tx.teleport(site.x + 12, 0.6, site.z + 6, site.yaw); await run(0.8);
  await orbitShot(tx, 'tuned_textured_day', 6.5, 1.9, 0.8);
  game.sky.setTime(23.2); await run(1.5);
  await orbitShot(tx, 'tuned_textured_night', 7, 2.2, 0.9);
  game.sky.setTime(12.5); await run(0.5);

  // ---------------------------------------------------------------- nitro: speed gain vs. the same car without it
  const strip = game.world.nav.nearestRoad(2000, 400, 900);
  const trial = async (withNitro) => {
    const v = seat('sport', strip.x, strip.z, strip.yaw); await run(0.5);
    modShop.apply(v, withNitro ? { nitro: 2 } : {});
    v.controls.throttle = 1;
    for (let i = 0; i < 12; i++) { player.vehicle.controls.throttle = 1; game.input.throttle = 1; await run(0.1); }
    const s0 = Math.abs(v.speed);
    if (withNitro) check('nitro fires', modShop.fireNitro() && modShop.nitro.active && v.mods.nitro === 1, v.mods);
    for (let i = 0; i < 15; i++) { game.input.throttle = 1; await run(0.1); }
    const gain = Math.abs(v.speed) - s0;
    player.exitVehicle({ instant: true }); game.vehicles.despawn(v); await run(0.2);
    return gain;
  };
  // throttle via keyboard (the player drive code reads game.input)
  await __key('KeyW', 'down');
  const g0 = await trial(false), g1 = await trial(true);
  await __key('KeyW', 'up');
  R.n.nitro = { without: +g0.toFixed(2), with: +g1.toFixed(2) };
  { // flame close-up: a braked car with the boost forced on
    const v = seat('super', strip.x + 30, strip.z, strip.yaw); await run(0.6);
    modShop.apply(v, { nitro: 2, exhaust: 'twin', neon: 0xff8a1f }); player.frozen = true; await run(0.3);
    modShop.nitro.active = true; modShop.nitro.vehicle = v; modShop.nitro.t = 3;
    await run(0.1); await orbitShot(v, 'nitro_flame', 5.5, 1.3, 2.6);
    modShop.nitro.active = false; player.frozen = false; player.exitVehicle({ instant: true }); game.vehicles.despawn(v); await run(0.2);
  }
  check('nitro boosts acceleration', g1 > g0 + 4, R.n.nitro);

  // ---------------------------------------------------------------- hydraulics hop
  const hv = seat('muscle', strip.x, strip.z, strip.yaw); await run(1.2);
  modShop.apply(hv, { hydraulics: true, neon: 0xff2d3a });
  const y0 = hv.body.position.y;
  check('hop accepted', modShop.hop());
  let ymax = y0; for (let i = 0; i < 8; i++) { await run(0.05); ymax = Math.max(ymax, hv.body.position.y); }
  R.n.hop = +(ymax - y0).toFixed(3);
  check('hydraulics bounce the car', ymax - y0 > 0.12, R.n.hop);
  await run(1.5);

  // ---------------------------------------------------------------- Hızlı Boya
  const sp = modShop.sites.spray[0];
  const dirty = seat('sedan', sp.x - Math.sin(sp.yaw) * 10, sp.z - Math.cos(sp.yaw) * 10, sp.yaw); await run(0.5);
  dirty.takeDamage(500, { type: 'vehicle' }); await run(0.2);
  const c0 = dirty.color;
  game.wanted.setLevel(2); await run(0.2);
  const st0 = game.wanted.state;
  dirty.teleport(sp.x, 0.6, sp.z, sp.yaw); await run(0.8);
  if (st0 === 'pursuit') check('spray refused while the police see you', !modShop.session && game.wanted.level === 2, game.wanted.state);
  dirty.teleport(sp.x - Math.sin(sp.yaw) * 10, 0.6, sp.z - Math.cos(sp.yaw) * 10, sp.yaw);
  await run(40, () => game.wanted.state !== 'pursuit');
  R.n.wantedState = game.wanted.state;
  const money1 = player.money;
  dirty.teleport(sp.x, 0.6, sp.z, sp.yaw); await run(0.5);
  check('spray started', modShop.session && modShop.session.kind === 'spray', game.wanted.state);
  await orbitShot(dirty, 'payspray_door', 9, 3, 3.0);
  await run(3);
  check('spray: repaired, repainted, wanted cleared, first visit free', dirty.health === dirty.maxHealth && dirty.color !== c0 && game.wanted.level === 0 && player.money === money1 && !player.frozen, [dirty.health, dirty.color, c0, game.wanted.level, money1 - player.money]);
  dirty.teleport(sp.x - Math.sin(sp.yaw) * 10, 0.6, sp.z - Math.cos(sp.yaw) * 10, sp.yaw); await run(1);
  dirty.teleport(sp.x, 0.6, sp.z, sp.yaw); await run(3.5);
  check('second spray costs 100 ₺', money1 - player.money === 100, money1 - player.money);
  await orbitShot(dirty, 'payspray_after', 8, 3, 2.4);
  R.n.stats = modShop.stats;
} catch (err) {
  R.fails.push('exception: ' + (err && err.stack || err));
  console.error(err);
}
R.errors = game.errors.slice(0, 5);
window.__harnessResult = R;
window.__harnessDone = true;
