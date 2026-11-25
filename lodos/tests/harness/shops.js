// Walk-in shops (gun / burger / hospital / clothes), wardrobe persistence, health regen, swat preset.
//   node tools/harness.mjs tests/harness/shops.js --seconds 400 [--mobile]
import { bootStory } from './mission_common.js';
import { REGEN_DELAY } from '../../src/gameplay/health.js';

const { game, run, shot, R, check } = await bootStory({ ai: false });
const { activities: act, player, flow, ui, input } = game;
const evs = {};
for (const n of ['activity:bought', 'activity:ate', 'activity:outfit', 'activity:shop', 'health:low', 'health:regen']) game.events.on(n, () => { evs[n] = (evs[n] || 0) + 1; });
const zoneOf = (kind) => act.zones.find((z) => z.kind === 'shop' && z.shop === kind);
// wave 3: the street ring became a door marker that walks into the interior (interior_city.js covers that); the panel
// itself is opened here directly at the door with shop.openAt (walk = true: step onto the door marker instead)
const enter = async (kind, walk) => { const z = zoneOf(kind), n = z.door ? [z.door.nx, z.door.nz] : [0, 0]; if (walk) { z.armed = true; player.teleport(z.x, 0, z.z, z.yaw + Math.PI); await run(0.4); return z; } player.teleport(z.x + n[0] * 1.4, 0, z.z + n[1] * 1.4, z.yaw + Math.PI); await run(0.3); act.shop.openAt(z.id); await run(0.2); return z; };
const leave = async (kind) => { const z = zoneOf(kind); player.teleport(z.x + 12, 0, z.z + 12, 0); await run(0.4); };
const panel = () => document.querySelector('#shop-layer .sh-root:not(.sh-out)');
const look = () => player.character.look;
try {
  flow.startup({}); await run(1); flow.newGame(); await run(4); game.missions.abort(); await run(0.5);
  ui.menus.hide();
  // fake POIs for the shop kinds the map does not have yet (the layout array is live: rescanShops picks them up)
  const base = game.world.poi('ferry_pier');
  const fakes = [['burger_shop_1', 'Köşe Burger', 30], ['clothing_store_1', 'Kordon Butik', 60], ['gun_shop_2', 'Liman Av Bayii', 90], ['hospital_2', 'Kuzey Sağlık Ocağı', 120]];
  for (const [name, label, dx] of fakes) if (!game.world.poi(name)) game.world.pois.push({ name, label, type: 'shop', x: base.x + dx, z: base.z + 40, yaw: 0, district: 'test' });
  const added = act.rescanShops();
  const shops = act.zones.filter((z) => z.kind === 'shop');
  R.n.shopZones = shops.map((z) => z.id + ':' + z.shop);
  check('every shop kind has a zone', ['gun', 'food', 'hospital', 'clothes'].every((k) => !!zoneOf(k)) && added >= 0, R.n.shopZones);   // the map has every shop kind now: fakes may add nothing
  const shopBlips = ui.blips.list.filter((b) => b.tag === 'activity' && b.type === 'shop');
  check('shop blips (all shops + respray)', shopBlips.length === shops.length + 1, shopBlips.map((b) => b.label));
  check('second rescan adds nothing', act.rescanShops() === 0, null);

  // ---------------------------------------------------------------- gun shop
  player.addMoney(10000 - player.money);
  await enter('gun');
  check('gun shop opens on foot', act.shop.open && act.shop.kind === 'gun' && !!panel() && input.context === 'menu' && player.frozen === true, [act.shop.open, input.context, player.frozen]);
  check('cards rendered', panel() && panel().querySelectorAll('.sh-card').length === act.shop.items.length && act.shop.items.length >= 13, act.shop.items.length);
  await shot('gun_shop');
  let m = player.money;
  check('buy pistol', act.shop.buy('pistol') === true && player.inventory.has('pistol') && player.money === m - 450, [player.money - m, player.inventory.list()]);
  check('owned pistol disabled', act.shop.items.find((i) => i.id === 'pistol').disabled === true, null);
  const res0 = player.inventory.ammo('pistol').reserve; m = player.money;
  check('buy pistol ammo', act.shop.buy('ammo_pistol') === true && player.inventory.ammo('pistol').reserve === res0 + 36 && player.money === m - 90, [res0, player.inventory.ammo('pistol')]);
  check('ammo for an unowned gun is locked', act.shop.items.find((i) => i.id === 'ammo_rifle').disabled === true && act.shop.buy('ammo_rifle') === false, null);
  m = player.money;
  check('buy armor', act.shop.buy('armor') === true && player.armor === 100 && player.money === m - 600, [player.armor]);
  check('smg', act.shop.buy('smg') === true && player.inventory.has('smg'), null);
  player.addMoney(100 - player.money);
  check('insufficient funds', act.shop.buy('rifle') === false && !player.inventory.has('rifle') && player.money === 100 && /Para yetmiyor/.test(panel().querySelector('.sh-msg').textContent), panel().querySelector('.sh-msg').textContent);
  await shot('gun_shop_poor');
  const i0 = act.shop.index;
  await __key('ArrowRight', 'down'); await __key('ArrowRight', 'up'); await run(0.1);
  check('keyboard moves the selection', act.shop.index === i0 + 1 || (i0 === act.shop.items.length - 1 && act.shop.index === 0), [i0, act.shop.index]);
  R.n.bought = evs['activity:bought'];
  await leave('gun');
  check('leaving closes + restores', !act.shop.open && input.context === 'foot' && player.frozen === false, [act.shop.open, input.context, player.frozen]);
  await run(0.5);
  check('panel removed', !panel(), null);

  // ---------------------------------------------------------------- burger
  player.addMoney(5000 - player.money);
  player.takeDamage(60, { type: 'fall' }); await run(0.2);
  const hp0 = player.health;
  await enter('food');
  check('burger shop open', act.shop.open && act.shop.kind === 'food', null);
  await shot('burger_shop');
  m = player.money;
  check('buy burger', act.shop.buy('burger') === true && player.money === m - 85, [player.money - m]);
  await run(1.0); await shot('eating');
  check('eating: shop hidden, frozen', !act.shop.open && player.frozen === true, null);
  await run(2.0);
  R.n.burger = { before: hp0, after: player.health };
  check('burger healed +50 (above the regen cap)', Math.abs(player.health - Math.min(100, hp0 + 50)) <= 1 && evs['activity:ate'] === 1 && player.frozen === true && act.shop.open, [hp0, player.health, act.shop.open]);
  player.takeDamage(30, { type: 'fall' });
  check('cooldown blocks the next meal', act.shop.buy('kofte') === false && act.eatReadyIn > 10, act.eatReadyIn);
  await leave('food');

  // ---------------------------------------------------------------- hospital
  player.takeDamage(40, { type: 'fall' }); await run(0.2);
  await enter('hospital');
  m = player.money;
  check('hospital full heal', act.shop.kind === 'hospital' && act.shop.buy('fullheal') === true && player.health === 100 && player.money === m - 150, [player.health, player.money - m]);
  check('healthy → disabled', act.shop.buy('firstaid') === false, null);
  await leave('hospital');

  // ---------------------------------------------------------------- clothes
  player.addMoney(5000 - player.money);
  await leave('clothes'); await run(1); await shot('outfit_before');
  await enter('clothes'); await run(1);
  check('clothes: cinematic camera', act.shop.kind === 'clothes' && game.cameraRig.source === 'cinematic', game.cameraRig.source);
  await shot('clothes_shop');
  act.shop.select(act.shop.items.findIndex((i) => i.id === 'deri')); await run(0.3);
  check('preview changes the look', look().glasses === true && look().topColor === 0x18181b && act.wardrobe.equipped === 'kot', [look().glasses, act.wardrobe.equipped]);
  await shot('clothes_preview');
  m = player.money;
  check('buy + wear outfit', act.shop.buy('yazlik') === true && player.money === m - 250 && act.wardrobe.equipped === 'yazlik' && look().hat === 'sunhat' && look().bottom === 'shorts', [player.money - m, act.wardrobe.equipped, look().hat]);
  check('one draw call: single skinned mesh', player.character.model.group.children.length === 1 && player.character.model.mesh.geometry.index.count > 0, null);
  act.shop.close(); await run(1.2);
  check('closing keeps the outfit, ends the close-up', look().hat === 'sunhat' && game.cameraRig.source !== 'cinematic' && input.context === 'foot', [look().hat, game.cameraRig.source]);
  await leave('clothes'); await run(1); await shot('outfit_after');
  check('wardrobe saved', game.save.get('wardrobe').equipped === 'yazlik' && game.save.get('wardrobe').owned.includes('yazlik'), game.save.get('wardrobe'));

  // respawn: dies → hospital → outfit back on (a dead body may be swapped for a new character)
  player.kill({ type: 'fall' }); await run(8); flow.finish(); await run(1);
  check('outfit re-applied after respawn', player.alive && look().hat === 'sunhat', [player.alive, look().hat]);
  // continue: wardrobe comes from the save
  game.save.set('wardrobe', { owned: ['kot', 'gece', 'yazlik'], equipped: 'gece' });
  flow.saveGame(); flow.toMainMenu(); await run(1); flow.continueGame(); await run(3); flow.finish(); await run(0.5);
  check('outfit restored on continue', act.wardrobe.equipped === 'gece' && look().hat === 'beanie' && look().glasses === true, [act.wardrobe.equipped, look().hat]);
  ui.menus.hide();

  // ---------------------------------------------------------------- pursuit closes the door
  game.wanted.setLevel(2);
  if (game.wanted.state === 'pursuit') { await enter('gun', true); await run(1); check('no shopping in pursuit', !act.shop.open && act.interiors.phase === 'street', act.interiors.phase); await leave('gun'); }
  game.wanted.clear(); await run(0.3);

  // ---------------------------------------------------------------- regeneration numbers
  player.heal(100); player.takeDamage(80, { type: 'fall' }); await run(0.1);
  const trace = [];
  const h0 = player.health;
  for (let t = 0; t < 20; t += 1) { await run(1); trace.push(Math.round(player.health)); }
  R.n.regen = { start: h0, perSecond: trace, delay: REGEN_DELAY };
  check('no regen before the delay', trace[REGEN_DELAY - 2] === Math.round(h0), trace);
  check('regen up to 50 % only', trace[trace.length - 1] === 50 && Math.max(...trace) === 50 && trace[REGEN_DELAY + 1] > h0, trace);
  check('low health event', (evs['health:low'] || 0) >= 1 && evs['health:regen'] >= 1, evs);
  const hud = document.querySelector('#hud-layer');
  R.n.hudHasHealth = !!hud && /health|hp|can/i.test(hud.innerHTML);

  // ---------------------------------------------------------------- swat preset
  const p = player.position.clone();
  const swat = game.characters.create({ preset: 'swat', position: { x: p.x + 1.6, y: 0, z: p.z + 2.2 }, yaw: 0, kind: 'npc', team: 'police' });
  const cop = game.characters.create({ preset: 'cop', seed: 3, position: { x: p.x - 0.4, y: 0, z: p.z + 2.6 }, yaw: 0, kind: 'npc', team: 'police' });
  check('swat preset', swat && swat.look.top === 'tactical' && swat.look.hat === 'helmet' && swat.look.mask === true && cop.look.top === 'uniform', swat && swat.look);
  player.teleport(p.x - 3, 0, p.z, 0); await run(0.3);
  game.cameraRig.cinematic({ position: [p.x + 0.9, 1.6, p.z + 5.8], lookAt: [p.x + 0.9, 1.2, p.z + 2.2], fov: 34 });
  await run(0.5); await shot('swat_lineup');
  game.cameraRig.endCinematic(0);
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
R.n.evs = evs;
R.errors = game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message).slice(0, 12);
check('zero game errors', game.errors.length === 0, R.errors);
window.__harnessResult = R; window.__harnessDone = true;
