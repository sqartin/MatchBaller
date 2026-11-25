// Full game (bootAll) on the SQUARE map (4th enlargement): the outskirts shops are discovered by name prefix
// (activitiesShops) and dressed (shopfronts); walk into the Kağıthane Burgercisi (burger_shop_4) and the Kağıthane Butik
// (clothing_store_3), buy, walk out; then cinematic looks at the new regions (Rumeli Feneri / the Black Sea mouth,
// Büyükdere, Kilyos, Büyükada Köprüsü, Pendik, Tuzla) with streaming; zero game errors.
//   node tools/harness.mjs tests/harness/layout_square.js --seconds 900 --shots 0 [--mobile] [--quality low]
import { boot } from '../../src/debug/bootAll.js';

try { localStorage.clear(); } catch (e) { /* none */ }
const game = await boot({ start: false });
const bootEl = document.getElementById('boot-screen'); if (bootEl) bootEl.hidden = true;
const { flow, player, activities: act, ui } = game;
const I = act.interiors;
const mc = new MessageChannel();
const yieldNow = () => new Promise((r) => { mc.port1.onmessage = r; mc.port2.postMessage(0); });
async function run(sec, until) { for (let t = 0; t < sec; t += 0.1) { game.advance(0.1); await yieldNow(); if (until && until()) return true; } return until ? !!until() : true; }
const shot = async (label) => { for (let i = 0; i < 3; i++) { game.tick(0, true); await new Promise((r) => setTimeout(r, 60)); } await __shot(label); };
const R = { fails: [], n: {} };
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info === undefined ? null : info)); console.error('[FAIL] ' + name, JSON.stringify(info === undefined ? null : info)); } return ok; };
const zone = (id) => act.zones.find((z) => z.kind === 'shop' && z.id === id);
const gy = (x, z) => (game.world.surfaceY ? game.world.surfaceY(x, z) : 0);
const tp = async (x, z, yaw, y) => {
  const st = game.world.streaming; if (st && st.loadNow) st.loadNow(x, z, 220);
  player.teleport(x, y === undefined ? gy(x, z) : y, z, yaw); await run(0.3);
};
const local = (pt) => { const a = I.anchor; return [a.x + pt.x, a.y + 0.05, a.z + pt.z]; };

async function visit(id, kind) {
  const z = zone(id); if (!check('zone ' + id, !!z, act.zones.filter((q) => q.kind === 'shop').map((q) => q.id))) return;
  const d = z.door;
  R.n[id] = { district: game.world.districtAt(z.x, z.z).name, door: [d.x, d.z].map(Math.round), building: !!d.building, label: z.poi && z.poi.label };
  check(id + ': door on its own building', !!d.building && d.building.poi === id, R.n[id]);
  await tp(d.x + d.nx * 12, d.z + d.nz * 12, d.yaw + Math.PI);
  game.cameraRig.pitch = 0.16; await run(1.2);
  game.sky.setTime(13); await run(0.3); await shot(id + '_front');
  await tp(d.x + d.nx * 3.2, d.z + d.nz * 3.2, d.yaw + Math.PI);
  z.armed = true;
  await tp(z.x, z.z, d.yaw + Math.PI);
  await run(1.6, () => I.inside); await run(0.8);
  if (!check(id + ': entered', I.inside && I.zone === z, [I.phase, player.position.toArray().map(Math.round)])) return;
  await shot(id + '_inside');
  const [x, y, zz] = local(I.spec.talk);
  await tp(x, zz, 0, y); await run(0.4);
  const ok = I.talk(); await run(0.9);
  check(id + ': talk opens the shop', ok && act.shop.open && act.shop.kind === kind, [ok, act.shop.kind]);
  if (kind === 'food') { act.shop.close(); await run(0.3); player.takeDamage(40, { type: 'fall' }); await run(0.2); I.talk(); await run(0.6); check(id + ': bought a burger', act.shop.buy('burger') === true, null); await run(3); }
  if (kind === 'clothes') { const before = player.money; check(id + ': bought a suit', act.shop.buy('takim') === true && player.money < before, null); }
  if (act.shop.open) act.shop.close();
  await run(0.5);
  const [ex, ey, ez] = local(I.spec.exit);
  await tp(ex, ez + 2.2, Math.PI, ey); await run(0.3);
  await tp(ex, ez, Math.PI, ey);
  await run(1.8, () => I.phase === 'street'); await run(0.6);
  check(id + ': back on the street', I.phase === 'street' && Math.hypot(player.position.x - d.x, player.position.z - d.z) < 4, [I.phase, player.position.toArray().map(Math.round)]);
}

try {
  flow.startup({}); await run(1); flow.newGame(); await run(5.5);
  game.missions.abort(); await run(0.5); if (ui.menus.isOpen) ui.menus.hide();
  player.addMoney(40000 - player.money);
  const L = game.world.layout;
  R.n.bounds = L.bounds; R.n.stats = L.stats;
  const shops = act.zones.filter((z) => z.kind === 'shop').map((z) => z.id);
  R.n.shops = shops;
  const want = ['burger_shop_4', 'burger_shop_5', 'burger_shop_6', 'burger_shop_7', 'burger_shop_8', 'clothing_store_3', 'clothing_store_4', 'clothing_store_5', 'clothing_store_6', 'gun_shop_3', 'gun_shop_4', 'gun_shop_5', 'hospital_4', 'hospital_5'];
  check('outskirts shops discovered', want.every((n) => shops.includes(n)), want.filter((n) => !shops.includes(n)));
  check('shop fronts for every shop', I.shopfronts && I.shopfronts.stats.arrows === shops.length, I.shopfronts && I.shopfronts.stats);
  await visit('burger_shop_4', 'food');
  await visit('clothing_store_3', 'clothes');
  // the new regions
  const cape = L.landmarks.find((l) => l.name === 'Rumeli Feneri'), isle = L.decks.find((d) => d.id === 'buyukada_bridge');
  for (const [label, pos, look, at] of [
    ['bosphorus_mouth', [cape.x + 260, 70, cape.z + 380], [cape.x + 500, 0, cape.z - 200], [cape.x - 40, cape.z + 80]],
    ['buyukdere_street', [-760, 7, -2470], [-880, 4, -2560], [-800, -2470]],
    ['kilyos_beach', [-3050, 30, -3330], [-3250, 0, -3450], [-3200, -3360]],
    ['buyukada_bridge', [isle.x + 160, 45, isle.z - 260], [isle.x, 0, isle.z + 260], [isle.x, isle.z - isle.d / 2 - 30]],
    ['pendik_aerial', [2700, 110, 1150], [3100, 0, 1500], [3150, 1400]],
    ['tuzla_shipyard', [2600, 40, 2650], [2750, 0, 2800], [2850, 2750]],
    ['north_overview', [0, 500, -1000], [0, 0, -3000], [-880, -1500]],
  ]) {
    const sp = game.world.findSpawn({ x: at[0], z: at[1] }, { kind: 'foot', max: 200 });
    if (sp) await tp(sp.x, sp.z, sp.yaw);
    game.cameraRig.cinematic({ position: pos, lookAt: look, fov: 60 });
    await run(4);
    await shot(label);
    game.cameraRig.endCinematic(0);
  }
  R.n.world = game.world.stats || null;
  R.n.streaming = game.world.streaming && game.world.streaming.stats ? { layers: game.world.streaming.stats.layers, cells: game.world.streaming.stats.cells, bodies: game.world.streaming.stats.bodies } : null;
  R.n.perf = { fps: game.stats.fps, draw: game.stats.drawCalls, tris: game.stats.triangles };
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
R.errors = game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message).slice(0, 12);
check('zero game errors', game.errors.length === 0, R.errors);
window.__harnessResult = R; window.__harnessDone = true;
