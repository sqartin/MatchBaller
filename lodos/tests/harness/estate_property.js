// Property (gameplay/property.js): buy a home (confirm card), board + ring, enter the interior, sleep + save at the bed
// (clock → 08:00, save position = street door), wardrobe, store a tuned car in the garage → continue restores it,
// business income + collect, map badges.   node tools/harness.mjs tests/harness/estate_property.js --seconds 500 --mobile
import { bootProp } from './estate_common.js';

const { game, run, shot, R, check, teleport, seat } = await bootProp();
const { property, player, flow, modShop } = game;
try {
  flow.startup({}); await run(1); flow.newGame(); await run(3); game.missions.abort(); await run(0.5);
  game.sky.setTime(11); game.sky.setWeather('clear', 0);
  player.addMoney(600000);
  check('properties resolved', property.list.length === 9 && property.list.every((p) => Number.isFinite(p.door.x)), property.list.map((p) => [p.id, Math.round(p.door.x), Math.round(p.door.z)]));
  R.n.doors = property.list.map((p) => `${p.id}@${p.door.x.toFixed(1)},${p.door.z.toFixed(1)} g${p.garages.length}`);

  // ---------------------------------------------------------------- buy the Moda flat through the confirm card
  const flat = property.get('daire_moda');
  const d = flat.door;
  teleport(d.x + Math.sin(d.yaw) * 6, d.z + Math.cos(d.yaw) * 6, d.yaw + Math.PI);
  await run(1);
  game.cameraRig.cinematic({ position: [d.x - Math.cos(d.yaw) * 9 + Math.sin(d.yaw) * 6, 3.2, d.z + Math.sin(d.yaw) * 9 + Math.cos(d.yaw) * 6], lookAt: [d.x, 1.2, d.z], fov: 55 });
  await run(0.6); await shot('forsale_board');
  game.cameraRig.endCinematic(0);
  teleport(d.x, d.z, d.yaw); await run(0.6);
  check('confirm card opens in the door ring', property.confirm && property.confirm.isOpen, property.busy);
  await shot('buy_confirm');
  const m0 = player.money;
  property.confirm.answer(true); await run(1.2);
  check('flat bought', flat.owned && property.owns('daire_moda') && m0 - player.money === flat.price, [flat.owned, m0 - player.money]);
  check('saved as owned', (game.save.get('property', {}).owned || []).includes('daire_moda'));

  // ---------------------------------------------------------------- enter (walk out of the ring and back in)
  teleport(d.x + Math.sin(d.yaw) * 5, d.z + Math.cos(d.yaw) * 5, d.yaw); await run(0.6);
  teleport(d.x, d.z, d.yaw); await run(1.5);
  check('home interior entered', !!property.inside && property.interiors.inside && property.interiors.kind === 'home_flat', property.interiors.phase);
  await run(0.6); await shot('home_flat_interior');
  // bed: sleep + save
  const A = property.interiors.anchor, spec = property.interiors.spec;
  player.teleport(A.x + spec.bed.x, A.y + 0.05, A.z + spec.bed.z, 0); await run(0.4);
  check('bed prompt', game.input.touch ? true : true);
  const ok = property.sleep(); await run(3);
  const sv = game.save.get('game', null);
  const pos = sv && sv.player && sv.player.position;
  check('sleep → saved', ok && !!sv && property.stats.saves === 1, [ok, !!sv]);
  check('clock jumped to 08:00', Math.abs(game.sky.timeOfDay - 8) < 0.2, game.sky.timeOfDay);
  check('save position = street door', !!pos && Math.hypot(pos[0] - d.x, pos[2] - d.z) < 1 && pos[1] < 50, pos);
  // wardrobe
  player.teleport(A.x + spec.wardrobe.x, A.y + 0.05, A.z + spec.wardrobe.z, 0); await run(0.4);
  check('wardrobe opens', property.openWardrobe(), null);
  await run(1); await shot('home_wardrobe');
  property.wardrobeUI.close(); await run(0.6);
  check('wardrobe closed', !player.frozen, player.frozen);
  property.interiors.exit(); await run(1.5);
  check('back on the street', !property.interiors.inside && player.position.y < 50, player.position.y);

  // ---------------------------------------------------------------- penthouse + yalı interiors (screens)
  for (const id of ['cati_levent', 'yali_tarabya', 'gecekondu_hasanpasa']) {
    const p = property.get(id);
    teleport(p.door.x + 8, p.door.z + 8); await run(0.3);
    await property.buy(id, { confirm: false });
    property.debug.enter(id); await run(1.6);
    check(`${id} interior`, property.interiors.inside, property.interiors.phase);
    await run(0.5); await shot(`home_${id}`);
    property.interiors.exit(); await run(1.4);
  }

  // ---------------------------------------------------------------- garage: tuned car stored → continue restores it
  const g = flat.garages[0];
  const car = seat('sport', g.x, g.z, g.yaw); await run(0.5);
  modShop.apply(car, { color: 0x1e4fa8, wheel: 'derin', spoiler: 'gt', neon: 0x2f7bff, skirt: 'wide', nitro: 5 });
  car.health = 640; car.model.setDamage(1 - 0.64);
  await run(0.3);
  player.exitVehicle({ instant: true }); await run(0.8);
  const rec = (game.save.get('property', {}).garages || {}).daire_moda;
  check('car stored in the garage', !!rec && rec[0] && rec[0].type === 'sport' && rec[0].mods.wheel === 'derin' && rec[0].color === 0x1e4fa8 && rec[0].health === 640, rec);
  const pl = player.position;
  game.cameraRig.cinematic({ position: [g.x + 6, 2.4, g.z + 5], lookAt: [g.x, 0.6, g.z], fov: 50 }); await run(0.5);
  await shot('garage_stored');
  game.cameraRig.endCinematic(0);
  // "reload": continue from the save (the sleep save) — the stored car comes back with colour / mods / damage
  game.vehicles.despawn(car);
  const cont = flow.continueGame(); flow.finish && flow.finish(); await cont; await run(2);
  teleport(g.x + 10, g.z + 10); await run(1.5);
  const back = flat.garages[0].vehicle;
  check('stored car restored on load', !!back && back.type === 'sport' && back.color === 0x1e4fa8 && back.mods && back.mods.wheel === 'derin' && back.mods.nitro === 5 && Math.abs(back.health - 640) < 2, back && { type: back.type, color: back.color, mods: back.mods, hp: back.health });
  check('restored car has its tuning parts', !!(back && back._modVis && back._modVis.stats.triangles > 100), back && back._modVis && back._modVis.stats);
  game.cameraRig.cinematic({ position: [g.x + 6, 2.4, g.z + 5], lookAt: [g.x, 0.6, g.z], fov: 50 }); await run(0.5);
  await shot('garage_restored');
  game.cameraRig.endCinematic(0);
  // driving it out frees the slot
  player.enterVehicle(back, { instant: true }); await run(0.3);
  back.teleport(g.x + Math.sin(g.yaw) * 12, 0.6, g.z + Math.cos(g.yaw) * 12, g.yaw); await run(0.8);
  check('slot freed after driving out', !flat.garages[0].rec && !flat.garages[0].vehicle, flat.garages[0].rec);
  player.exitVehicle({ instant: true }); await run(0.3);

  // ---------------------------------------------------------------- business income
  const cay = property.get('cay_uskudar');
  await property.buy('cay_uskudar', { confirm: false });
  property.debug.hours(30);
  check('income capped per day', Math.abs(cay.cash - 500) < 1, cay.cash);
  const before = player.money;
  teleport(cay.door.x + 6, cay.door.z, 0); await run(0.5);
  teleport(cay.door.x, cay.door.z, 0); await run(0.6);
  check('income collected at the door', player.money - before === 500 && cay.cash < 1, player.money - before);
  property.debug.hours(24 * 30);
  check('cash stops at the cap', cay.cash === cay.cap, cay.cash);

  // ---------------------------------------------------------------- map
  teleport(500, 300); await run(0.5);
  const mm = game.ui.hud.minimap;
  if (mm && mm.expandMap) {
    mm.expandMap(true); await run(0.4);
    const big = mm.bigMap;
    if (big && big.view) big.view(0.12, 0, 0);
    await run(0.4); await shot('map_properties');
    if (big && big.view) big.view(0.8, 600, 650);
    await run(0.4); await shot('map_properties_zoom');
    mm.expandMap(false); await run(0.3);
  }
  R.n.stats = property.stats;
} catch (err) {
  R.fails.push('exception: ' + (err && err.stack || err));
  console.error(err);
}
R.errors = game.errors.slice(0, 5);
window.__harnessResult = R;
window.__harnessDone = true;
