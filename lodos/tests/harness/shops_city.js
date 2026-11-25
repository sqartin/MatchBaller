// Full game (bootAll, real city): every real shop POI gets a zone + blip, walk into the gun shop and the hospital,
// buy, outfit via a fake clothing POI next to the real gun shop, zero errors.
//   node tools/harness.mjs tests/harness/shops_city.js --seconds 400 [--mobile]
import { boot } from '../../src/debug/bootAll.js';

try { localStorage.clear(); } catch (e) { /* none */ }
const game = await boot({ start: false });
const bootEl = document.getElementById('boot-screen'); if (bootEl) bootEl.hidden = true;
const { flow, player, activities: act, ui } = game;
const mc = new MessageChannel();
const yieldNow = () => new Promise((r) => { mc.port1.onmessage = r; mc.port2.postMessage(0); });
async function run(sec, until) { for (let t = 0; t < sec; t += 0.1) { game.advance(0.1); await yieldNow(); await yieldNow(); if (until && until()) return true; } return until ? !!until() : true; }
const shot = async (label) => { for (let i = 0; i < 4; i++) { game.tick(0, true); await new Promise((r) => setTimeout(r, 80)); } await __shot(label); };
const R = { fails: [], n: {}, stubs: Object.keys(game).filter((k) => game[k] && game[k].isStub === true) };
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info === undefined ? null : info)); console.error('[FAIL] ' + name, JSON.stringify(info === undefined ? null : info)); } };
const zone = (id) => act.zones.find((z) => z.kind === 'shop' && z.id === id);
// wave 3: shops are entered through their interiors (interior_city.js); here the panel is opened at the door directly
const enterZone = async (z) => { const n = z.door ? [z.door.nx, z.door.nz] : [0, 0], x = z.x + n[0] * 1.4, zz = z.z + n[1] * 1.4; const y = game.world.surfaceY ? game.world.surfaceY(x, zz) : 0; player.teleport(x, y, zz, z.yaw + Math.PI); await run(0.4); act.shop.openAt(z.id); await run(0.3); };
try {
  flow.startup({}); await run(1); flow.newGame(); await run(5.5);
  game.missions.abort(); await run(0.5); if (ui.menus.isOpen) ui.menus.hide();
  R.n.shopPois = game.world.pois.filter((p) => /^(gun_shop|hospital|burger_shop|clothing_store)/.test(p.name)).map((p) => p.name);
  R.n.zones = act.zones.filter((z) => z.kind === 'shop').map((z) => z.id + ':' + z.shop);
  check('a zone per real shop POI', R.n.zones.length === R.n.shopPois.length && R.n.zones.length >= 2, R.n);
  check('shop blips', ui.blips.list.filter((b) => b.tag === 'activity' && b.type === 'shop').length === R.n.zones.length + 1, null);

  player.addMoney(8000 - player.money);
  const gz = zone('gun_shop');
  await enterZone(gz);
  check('real gun shop opens', act.shop.open && act.shop.kind === 'gun', [act.shop.open, player.position.toArray()]);
  await shot('city_gun_shop');
  check('buy shotgun in the city', act.shop.buy('shotgun') === true && player.inventory.has('shotgun'), null);
  act.shop.close(); await run(0.5);

  // fake clothing store right next to the real gun shop (until the map engineer adds them)
  if (!game.world.poi('clothing_store_1')) game.world.pois.push({ name: 'clothing_store_1', label: 'Kordon Butik', type: 'shop', x: gz.x + Math.cos(gz.yaw) * 2.6 + Math.sin(gz.yaw) * 8, z: gz.z - Math.sin(gz.yaw) * 2.6 + Math.cos(gz.yaw) * 8, yaw: gz.yaw, district: 'test' });
  act.rescanShops();
  const cz = act.zones.find((z) => z.kind === 'shop' && z.shop === 'clothes');
  player.teleport(cz.x + 6, 0, cz.z, 0); await run(1);
  await enterZone(cz); await run(1);
  check('clothing store open', act.shop.kind === 'clothes', act.shop.kind);
  act.shop.select(act.shop.items.findIndex((i) => i.id === 'takim')); await run(0.6);
  await shot('city_clothes_preview');
  check('buy suit', act.shop.buy('takim') === true && player.character.look.top === 'suit', null);
  act.shop.close(); await run(1.2);
  await shot('city_suit');

  const hz = zone('hospital');
  player.takeDamage(55, { type: 'fall' }); await run(0.3);
  await enterZone(hz);
  check('hospital open', act.shop.kind === 'hospital', act.shop.kind);
  await shot('city_hospital');
  check('hospital heals', act.shop.buy('fullheal') === true && player.health === player.maxHealth, player.health);
  act.shop.close(); await run(0.5);
  R.n.stats = { fps: game.stats.fps, draw: game.stats.drawCalls };
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
R.errors = game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message).slice(0, 12);
check('zero game errors', game.errors.length === 0, R.errors);
window.__harnessResult = R; window.__harnessDone = true;
