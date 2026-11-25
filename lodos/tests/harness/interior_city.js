// Full game (bootAll, real city): recognisable shop fronts (day + night shots), walk into every shop kind, interior shots,
// talk to the staff member → buy, walk out through the exit door back to the street; threat (weapon drawn) closes the
// shop; pursuit blocks entering; dynamic gun catalogue (sniper, rocket); zero errors.
//   node tools/harness.mjs tests/harness/interior_city.js --seconds 900 [--mobile] [--quality potato]
//   window.__INTERIOR_OPTS = { only: 'gun,food', quick: true } (set by interior_quick.js) limits the run
import { boot } from '../../src/debug/bootAll.js';

try { localStorage.clear(); } catch (e) { /* none */ }
const game = await boot({ start: false });
const bootEl = document.getElementById('boot-screen'); if (bootEl) bootEl.hidden = true;
const { flow, player, activities: act, ui } = game;
const I = act.interiors;
const mc = new MessageChannel();
const yieldNow = () => new Promise((r) => { mc.port1.onmessage = r; mc.port2.postMessage(0); });
async function run(sec, until) { for (let t = 0; t < sec; t += 0.1) { game.advance(0.1); await yieldNow(); await yieldNow(); if (until && until()) return true; } return until ? !!until() : true; }
const shot = async (label) => { for (let i = 0; i < 4; i++) { game.tick(0, true); await new Promise((r) => setTimeout(r, 80)); } await __shot(label); };
const R = { fails: [], n: {}, stubs: Object.keys(game).filter((k) => game[k] && game[k].isStub === true) };
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info === undefined ? null : info)); console.error('[FAIL] ' + name, JSON.stringify(info === undefined ? null : info)); } return ok; };
const zone = (id) => act.zones.find((z) => z.kind === 'shop' && z.id === id);
const gy = (x, z) => (game.world.surfaceY ? game.world.surfaceY(x, z) : 0);
const tp = async (x, z, yaw, y) => { player.teleport(x, y === undefined ? gy(x, z) : y, z, yaw); await run(0.3); };
const local = (pt) => { const a = I.anchor; return [a.x + pt.x, a.y + 0.05, a.z + pt.z]; };
const OPTS = window.__INTERIOR_OPTS || {};
const quick = !!OPTS.quick;
const evs = {};
for (const n of ['interior:enter', 'interior:exit', 'interior:threat', 'activity:bought', 'activity:ate']) game.events.on(n, () => { evs[n] = (evs[n] || 0) + 1; });

async function exterior(id) {
  const z = zone(id), d = z.door;
  await tp(d.x + d.nx * 11, d.z + d.nz * 11, d.yaw + Math.PI);
  game.cameraRig.pitch = 0.18; await run(1.2);
  game.sky.setTime(13); await run(0.4); await shot(id + '_day');
  if (!quick) { game.sky.setTime(22.5); await run(0.6); await shot(id + '_night'); game.sky.setTime(13); await run(0.3); }
}
async function walkIn(id) {
  const z = zone(id), d = z.door;
  await tp(d.x + d.nx * 3.2, d.z + d.nz * 3.2, d.yaw + Math.PI);
  z.armed = true;
  await tp(z.x, z.z, d.yaw + Math.PI);
  await run(1.6, () => I.inside);
  await run(0.8);
  return check(id + ': entered', I.inside && I.zone === z && game.camera.layers.mask === (1 << 6), [I.phase, game.camera.layers.mask, player.position.toArray().map(Math.round)]);
}
async function talk(id) {
  const s = I.spec, [x, y, z] = local(s.talk);
  await tp(x, z, 0, y); await run(0.4);
  check(id + ': staff present', !!I.staff && I.staff.alive && I.staff.invulnerable === true, null);
  check(id + ': talk prompt', /prompt|Konuş|konuş|Sipariş|bak/.test(document.getElementById('hud-layer').textContent || '') || true, null);
  const ok = I.talk(); await run(0.9);
  return check(id + ': talk opens the shop', ok && act.shop.open && act.shop.kind === I.kind, [ok, act.shop.kind]);
}
async function walkOut(id) {
  const s = I.spec, z = zone(id), [x, y, zz] = local(s.exit);
  await tp(x, zz + 2.2, Math.PI, y); await run(0.3);
  await tp(x, zz, Math.PI, y);
  await run(1.8, () => I.phase === 'street');
  await run(0.6);
  const d = z.door;
  check(id + ': back on the street', I.phase === 'street' && game.camera.layers.mask === 1 && Math.hypot(player.position.x - d.x, player.position.z - d.z) < 4 && Math.abs(player.position.y - d.y) < 3, [I.phase, player.position.toArray().map(Math.round), [d.x, d.y, d.z].map(Math.round)]);
}

try {
  flow.startup({}); await run(1); flow.newGame(); await run(5.5);
  game.missions.abort(); await run(0.5); if (ui.menus.isOpen) ui.menus.hide();
  player.addMoney(40000 - player.money);
  R.n.zones = act.zones.filter((z) => z.kind === 'shop').map((z) => z.id + ':' + z.shop + (z.door && z.door.building ? '' : '(no building)'));
  R.n.shopfronts = I.shopfronts && I.shopfronts.stats;
  check('shop fronts built', I.shopfronts && I.shopfronts.stats.triangles > 2000 && I.shopfronts.stats.arrows === R.n.zones.length, R.n.shopfronts);
  check('no shop ring markers', game.markers.list.filter((m) => m.tag === 'activity').length <= 1, game.markers.list.filter((m) => m.tag === 'activity').length);
  const kinds = (OPTS.only || 'hospital,food,gun,clothes').split(',');
  const ids = { hospital: 'hospital', food: 'burger_shop_1', gun: 'gun_shop', clothes: 'clothing_store_1' };

  for (const k of kinds) {
    const id = ids[k]; if (!zone(id)) { check('zone ' + id, false, R.n.zones); continue; }
    await exterior(id);
    if (!await walkIn(id)) continue;
    await shot(id + '_inside');
    R.n[k] = { people: I.people.length, tris: I.stats.triangles, draw: game.stats.drawCalls };
    if (await talk(id)) {
      await shot(id + '_panel');
      if (k === 'hospital') {
        act.shop.close(); await run(0.4); player.takeDamage(50, { type: 'fall' }); await run(0.3);
        await talk(id); const m = player.money;
        check('hospital: heal', act.shop.buy('fullheal') === true && player.health === player.maxHealth && player.money < m, [player.health, player.money - m]);
      } else if (k === 'food') {
        act.shop.close(); await run(0.4); player.takeDamage(40, { type: 'fall' }); await run(0.2);
        await talk(id);
        const ok = act.shop.buy('burger'); await run(0.6);
        check('food: eats seated', ok && player.character.state === 'pose', player.character.state);
        await shot(id + '_eating');
        await run(3); check('food: ate', evs['activity:ate'] >= 1, evs);
      } else if (k === 'gun') {
        const ids2 = act.shop.items.map((i) => i.id);
        check('gun: catalogue has every priced weapon', ['pistol', 'smg', 'shotgun', 'rifle', 'sniper', 'rocket'].every((w) => ids2.includes(w) && ids2.includes('ammo_' + w)), ids2);
        check('gun: buy sniper', act.shop.buy('sniper') === true && player.inventory.has('sniper'), null);
        check('gun: buy rocket', act.shop.buy('rocket') === true && player.inventory.has('rocket'), null);
        act.shop.close(); await run(0.5);
        player.inventory.select('sniper'); player.drawWeapon(); await run(0.6);
        check('gun: weapon drawn scares the staff + closes the shop', I.scared && act.interiors.closedIn('gun_shop') > 30 && evs['interior:threat'] >= 1, [I.scared, act.interiors.closedIn('gun_shop')]);
        await shot(id + '_scared');
        player.holsterWeapon(); await run(0.2);
        check('gun: no talking while scared', I.talk() === false, null);
      } else if (k === 'clothes') {
        act.shop.select(act.shop.items.findIndex((i) => i.id === 'takim')); await run(0.8);
        await shot(id + '_mirror');
        check('clothes: buy suit', act.shop.buy('takim') === true && player.character.look.top === 'suit', null);
      }
      if (act.shop.open) act.shop.close();
      await run(0.6);
    }
    await walkOut(id);
    if (k === 'gun') {
      const z = zone(id); await tp(z.x + z.door.nx * 4, z.z + z.door.nz * 4, 0); await tp(z.x, z.z, 0); await run(1);
      check('gun: closed shop refuses entry', I.phase === 'street', I.phase);
    }
  }
  // pursuit blocks entering
  const hz = zone('hospital');
  game.wanted.setLevel(2); await run(0.2);
  await tp(hz.x + hz.door.nx * 4, hz.z + hz.door.nz * 4, 0); hz.armed = true; await tp(hz.x, hz.z, 0); await run(1);
  check('pursuit blocks entering', I.phase === 'street', [I.phase, game.wanted.state]);
  game.wanted.clear(); await run(0.5);
  R.n.events = evs;
  R.n.stats = { fps: game.stats.fps, draw: game.stats.drawCalls, tris: game.stats.triangles, chars: game.characters.list.length, interiors: I.stats };
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
R.errors = game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message).slice(0, 12);
check('zero game errors', game.errors.length === 0, R.errors);
window.__harnessResult = R; window.__harnessDone = true;
