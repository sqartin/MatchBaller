// QA play-test of the full game in the real İstanbul city (bootAll): new game at the Üsküdar ferry pier (start fleet),
// missions 1–3 with the autopilot, walking, enter / exit / carjack, the Boğaz Köprüsü at speed both ways, shooting
// civilians + gang members, every shop kind on both shores, wanted 1→5 (heli + tank), wasted → nearest hospital,
// busted → police, pause / settings quality low·medium·high at runtime, map with a GPS waypoint across the bridge,
// save → menu → continue. Collects game.errors, NaN, slow logic frames, object growth; screenshots in .harness/qa_play.
//   node tools/harness.mjs tests/harness/qa_play.js --seconds 1800 [--mobile --quality medium --name qa_play_mobile]
import * as THREE from 'three';
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, check, run, drive, release, tap, hold, shot, census, putFoot, closeMenus } = Q;
const { player, world, flow, missions, wanted, activities } = game;
const sy = (x, z) => (world.surfaceY ? world.surfaceY(x, z) : world.heightAt(x, z));
const dist2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const ev = {}; for (const n of ['player:carjack', 'player:enterVehicle', 'player:exitVehicle', 'combat:kill', 'activity:bought', 'activity:healed', 'activity:ate', 'activity:outfit', 'flow:respawned', 'mission:passed', 'mission:failed', 'police:spawned']) game.events.on(n, (e) => { (ev[n] = ev[n] || []).push(e); });
const count = (n) => (ev[n] ? ev[n].length : 0);
const section = async (name, fn) => {
  const e0 = game.errors.length; Q.W.label = name;
  try { await fn(); } catch (err) { R.fails.push(name + ' exception: ' + (err && err.stack || err).toString().slice(0, 400)); }
  release(); closeMenus();
  if (game.errors.length > e0) R.fails.push(name + ' errors: ' + JSON.stringify(game.errors.slice(e0).map((x) => x.system + '.' + x.hook + ': ' + x.message)));
  R.notes[name] = R.notes[name] || 'ok';
};
const T = new THREE.Vector3(), C = new THREE.Vector3();
function aimAt(ch) { ch.chest(T); game.cameraRig.aimRay(C, null); game.cameraRig.yaw = Math.atan2(T.x - C.x, T.z - C.z); game.cameraRig.pitch = Math.atan2(T.y - C.y, Math.hypot(T.x - C.x, T.z - C.z)); }
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
/** Player-input driving towards a moving lookahead point on line z = laneZ, heading +x (dir 1) or −x (dir −1). */
async function driveLane(v, dir, laneZ, toX, maxSec, topSpeed = 60) {
  let vmax = 0, minDeck = Infinity, t = 0, water = 0;
  while (t < maxSec) {
    const p = v.position, look = Math.max(18, Math.abs(v.speed) * 1.2);
    const want = Math.atan2(dir * look, laneZ - p.z), err = wrap(want - v.yaw);
    drive({ throttle: Math.abs(v.speed) < topSpeed ? 1 : 0, brake: 0, steer: Math.max(-1, Math.min(1, -err * 2.2)), handbrake: false });
    await run(0.1); t += 0.1;
    vmax = Math.max(vmax, Math.abs(v.speed));
    const h = world.heightAt(p.x, p.z); if (h > 2) minDeck = Math.min(minDeck, p.y - h);
    if (world.isWater(p.x, p.z) && p.y < -0.3) water++;
    if ((dir > 0 && p.x > toX) || (dir < 0 && p.x < toX)) break;
    if (!player.inVehicle || !v.alive) break;
  }
  drive({ throttle: 0, brake: 1, steer: 0 }); await run(2); release();
  return { t: Math.round(t), vmax: Math.round(v.speed !== undefined ? vmax * 3.6 : 0), minDeck: +minDeck.toFixed(2), x: Math.round(v.position.x), z: Math.round(v.position.z), water };
}

const c0 = census();
try {
  // ------------------------------------------------------------------ new game at the ferry pier
  await section('newGame', async () => {
    flow.startup({}); await run(1);
    await shot('00_menu');
    flow.newGame(); await run(2.2);
    const pier = world.poi('ferry_pier');
    check('new game: player at the Üsküdar ferry pier', dist2(player.position, pier) < 12, [Math.round(player.position.x), Math.round(player.position.z), pier.x, pier.z]);
    check('new game: player on the ground', Math.abs(player.position.y - sy(player.position.x, player.position.z)) < 0.3, player.position.y);
    const near = game.vehicles.list.filter((v) => v.alive && dist2(v.position, pier) < 110 && (v.mode === 'parked' || v.type === 'hatch'));
    const badCars = near.filter((v) => world.isWater(v.position.x, v.position.z) || Math.abs(v.position.y - world.heightAt(v.position.x, v.position.z)) > 1.2 || world.isRoad(v.position.x, v.position.z) === false && !/hatch/.test(v.type) && false);
    R.notes.startCars = near.map((v) => [v.type, Math.round(v.position.x), Math.round(v.position.z), +(v.position.y - world.heightAt(v.position.x, v.position.z)).toFixed(2), v.mode]);
    check('new game: start fleet + Sardalya parked near the pier', near.length >= 3, R.notes.startCars);
    check('new game: start cars on dry ground', badCars.length === 0, R.notes.startCars);
    check('new game: mission 1 running', missions.active && missions.current && missions.current.id === 'eve_donus', missions.current);
    await shot('01_newgame_pier');
  });
  Q.watch('play');
  // ------------------------------------------------------------------ missions 1–3 with the autopilot
  await section('missions', async () => {
    const ids = missions.list.map((m) => m.id).slice(0, 3);
    missions.debug.autopilot(true, true);
    const res = {};
    for (let i = 0; i < ids.length; i++) {
      if (i > 0) check(ids[i] + ' starts', missions.start(ids[i]) === true, missions.list[i]);
      const n0 = count('mission:passed') + count('mission:failed');
      const t0 = game.time.elapsed;
      await run(300, () => count('mission:passed') + count('mission:failed') > n0);
      const last = (ev['mission:passed'] || []).concat(ev['mission:failed'] || []).find((e) => e.id === ids[i]);
      res[ids[i]] = [ev['mission:passed'] && ev['mission:passed'].some((e) => e.id === ids[i]) ? 'passed' : (last ? 'failed:' + last.reason : 'timeout'), Math.round(game.time.elapsed - t0)];
      check(ids[i] + ' passed', res[ids[i]][0] === 'passed', [res[ids[i]], missions.debug.state()]);
      if (missions.active) missions.abort();
      await run(2); closeMenus();
      if (i === 0) await shot('02_m1_passed');
    }
    missions.debug.autopilot(false);
    R.notes.missions = res;
  });
  // ------------------------------------------------------------------ walk
  await section('walk', async () => {
    const sp = world.poi('clock_square');
    putFoot(sp.x + 6, sp.z, 0); await run(1);
    const a = player.position.clone();
    let best = 0;
    for (let k = 0; k < 4 && best < 10; k++) {
      game.cameraRig.yaw = k * Math.PI / 2;
      drive({ moveY: 1 }); await run(3); release(); await run(0.3);
      best = Math.max(best, dist2(player.position, a));
    }
    check('walk: player moves 10 m on foot', best > 10, best);
    check('walk: feet on the ground', Math.abs(player.position.y - sy(player.position.x, player.position.z)) < 0.3, [player.position.y, sy(player.position.x, player.position.z)]);
  });
  // ------------------------------------------------------------------ enter / exit / carjack
  await section('cars', async () => {
    const at = world.poi('safehouse');
    putFoot(at.x, at.z, 0); await run(0.5);
    const yaw = at.yaw || 0;
    const v = game.vehicles.spawn('sedan', { position: [at.x + Math.sin(yaw) * 8, sy(at.x, at.z) + 0.6, at.z + Math.cos(yaw) * 8], yaw, mode: 'parked' });
    await run(1);
    v.doorPosition('left', T); putFoot(T.x, T.z, yaw); await run(0.3);
    tap('interact'); await run(4, () => player.inVehicle);
    check('enter: interact gets into the parked car', player.inVehicle && player.vehicle === v, player.inVehicle);
    tap('interact'); await run(4, () => !player.inVehicle);
    check('exit: interact gets out', !player.inVehicle, player.inVehicle);
    // carjack: a traffic car with a (placeholder) driver standing at a junction — wait for one
    let victim = null;
    await run(90, () => (victim = game.traffic.list.find((t) => t.alive && t.driver && t.mode === 'kinematic' && Math.abs(t.speed) < 0.3 && dist2(t.position, player.position) < 600) || null));
    if (victim) {
      victim.doorPosition('left', T); putFoot(T.x, T.z, victim.yaw); await run(0.5, () => player.enterCandidate === victim);
      const n0 = count('player:carjack');
      tap('interact'); await run(6, () => player.inVehicle);
      check('carjack: player takes the car', player.inVehicle && player.vehicle === victim, [player.inVehicle, count('player:carjack') - n0]);
      check('carjack event', count('player:carjack') > n0, count('player:carjack'));
      await shot('03_carjack');
      if (player.inVehicle) player.exitVehicle({ instant: true });
    } else R.notes.cars = 'no traffic car with a driver near the safehouse';
  });
  // ------------------------------------------------------------------ the Boğaz Köprüsü at speed, both ways
  await section('bridge', async () => {
    const B = world.layout.bridges[0];
    putFoot(B.ax - 120, B.z + 12, 0); await run(0.3);
    const r = world.nav.nearestRoad(B.ax - 120, B.z, 60);
    const v = game.vehicles.spawn('sport', { position: [r.x, sy(r.x, r.z) + 0.6, B.z + 5.5], yaw: Math.PI / 2, mode: 'physics' });
    await run(0.5);
    player.enterVehicle(v, { instant: true }); await run(0.5);
    game.traffic.clearArea(v.position, 200);
    const east = await driveLane(v, 1, B.z + 5.5, B.bx + 60, 150);
    R.notes.bridgeEast = east;
    check('bridge east: crossed to Anatolia', east.x > B.bx, east);
    check('bridge east: reached speed (> 110 km/h)', east.vmax > 110, east.vmax);
    check('bridge east: never under the deck', !(east.minDeck < -1.5), east.minDeck);
    check('bridge east: car intact', v.alive && player.inVehicle, [v.alive, player.inVehicle, v.health]);
    if (player.inVehicle && v.alive) {
      // turn around: teleport onto the westbound lane
      v.teleport(B.bx + 40, world.heightAt(B.bx + 40, B.z - 5.5) + 0.6, B.z - 5.5, -Math.PI / 2); await run(0.5);
      const midShot = run(0); await midShot;
      const west = await driveLane(v, -1, B.z - 5.5, B.ax - 60, 150);
      R.notes.bridgeWest = west;
      check('bridge west: crossed to Europe', west.x < B.ax, west);
      check('bridge west: never under the deck', !(west.minDeck < -1.5), west.minDeck);
    }
    // a screenshot on the main span
    v.teleport((B.mainSpan[0] + B.mainSpan[1]) / 2, world.heightAt((B.mainSpan[0] + B.mainSpan[1]) / 2, B.z + 5.5) + 0.6, B.z + 5.5, Math.PI / 2);
    drive({ throttle: 1 }); await run(2); release();
    await shot('04_bridge_span');
    if (player.inVehicle) player.exitVehicle({ instant: true });
    await run(0.5);
  });
  // ------------------------------------------------------------------ shooting: gang + civilians
  await section('shooting', async () => {
    wanted.clear();
    const at = world.poi('container_yard');
    putFoot(at.x, at.z, 0); await run(0.5);
    player.inventory.give('pistol', 200); player.inventory.select('pistol'); await run(0.3);
    const f = game.cameraRig.forwardXZ, p = player.position;
    const npc = game.npcs.spawn({ preset: 'gang_a', team: 'gang', position: [p.x + f.x * 9, p.y, p.z + f.z * 9], behavior: 'idle', hold: true, health: 100 });
    const ch = npc && npc.character;
    await run(0.5);
    for (let i = 0; i < 40 && ch && ch.alive; i++) { aimAt(ch); hold('aim', true); tap('fire'); await run(0.25); }
    hold('aim', false);
    check('shooting: gang member down', ch && !ch.alive, ch && ch.health);
    // civilians
    let downs = 0;
    for (let k = 0; k < 2; k++) {
      const ped = game.peds.list.filter((c) => c.alive && c.body).sort((a, b) => dist2(a.position, p) - dist2(b.position, p))[0];
      if (!ped) break;
      for (let i = 0; i < 30 && ped.alive; i++) {
        if (i % 6 === 0) { putFoot(ped.position.x + 4, ped.position.z + 4, 0); await run(0.2); }   // keep up with a fleeing ped
        aimAt(ped); hold('aim', true); tap('fire'); await run(0.25);
      }
      if (!ped.alive) downs++;
    }
    hold('aim', false);
    check('shooting: civilians can be shot', downs >= 1, downs);
    // gunfire in front of a crowd: civilian witnesses phone the police after a few seconds
    const crowdAt = (q) => game.peds.list.filter((c) => c.alive && dist2(c.position, q) < 30).length;
    const crowd = game.peds.list.filter((c) => c.alive).map((c) => c.position).sort((a, b) => crowdAt(b) - crowdAt(a))[0];
    if (crowd) { putFoot(crowd.x + 8, crowd.z + 8, 0); await run(0.3); game.cameraRig.pitch = 0.5; for (let i = 0; i < 4; i++) { hold('aim', true); tap('fire'); await run(0.3); } hold('aim', false); }
    R.notes.crowd = crowd ? crowdAt(crowd) : 0;
    await run(20, () => wanted.level >= 1);
    check('shooting: wanted level rises', wanted.level >= 1, [wanted.level, game.wanted.reports && game.wanted.reports.length]);
    await shot('05_shooting');
    wanted.clear(); await run(1);
  });
  // ------------------------------------------------------------------ shops on both shores
  await section('shops', async () => {
    player.addMoney(60000 - player.money);
    const shops = activities.zones.filter((z) => z.kind === 'shop');
    R.notes.shopZones = shops.map((z) => z.poi || z.id);
    const buys = { gun: 'pistol', food: 'ayran', hospital: null, clothes: null };
    const done = {};
    for (const z of shops) {
      wanted.clear();
      if (z.shop === 'food') await run((activities.eatReadyIn || 0) + 0.5);   // meal cooldown between burger shops
      if (player.inVehicle) player.exitVehicle({ instant: true });
      putFoot(z.x + 6, z.z, 0); await run(0.6);
      if (z.shop === 'hospital' || z.shop === 'food') { player.character.health = 40; }   // food / care is refused at full health
      putFoot(z.x, z.z, 0); await run(1.6);
      const ok = activities.shop.open;
      check('shop opens on walk-in: ' + (z.poi || z.id), ok, [z.shop, z.x, z.z]);
      if (ok) {
        const items = activities.shop.items.filter((it) => !it.disabled && it.price > 0);
        const id = buys[z.shop] && items.some((it) => it.id === buys[z.shop]) ? buys[z.shop] : items[0] && items[0].id;
        const m0 = player.money;
        const bought = activities.shop.buy(id);
        await run(3.2);
        check('shop buy: ' + (z.poi || z.id) + ' ' + id, bought && player.money < m0, [bought, m0, player.money]);
        if (!done[z.shop]) { done[z.shop] = 1; await shot('06_shop_' + z.shop); }
        activities.shop.close(); await run(0.3);
      }
      putFoot(z.x + 10, z.z + 10, 0); await run(0.5);
    }
    for (const k of ['gun', 'food', 'hospital', 'clothes']) check('shop kind present on map: ' + k, shops.some((z) => z.shop === k), R.notes.shopZones);
    const sides = new Set(shops.map((z) => world.districtAt(z.x, z.z).side));
    check('shops on both shores', sides.size === 2, [...sides]);
  });
  // ------------------------------------------------------------------ wanted 1→5, heli + tank, wasted → nearest hospital
  await section('wanted', async () => {
    const h2 = world.poi('hospital_2');
    putFoot(h2.x + 60, h2.z - 40, 0); await run(0.5);
    const busts = count('flow:respawned');
    const god = () => { const c = player.character; if (c) c.invulnerable = true; };
    const seen = { heli: false, tank: false, maxCars: 0 };
    for (let lv = 1; lv <= 5; lv++) {
      wanted.setLevel(lv);
      for (let t = 0; t < 14; t += 1) {
        player.heal(100); god();
        await run(1);
        seen.maxCars = Math.max(seen.maxCars, game.police.carCount || 0);
        if (game.police.heli) seen.heli = true;
        if (game.police.tank) seen.tank = true;
      }
      check('wanted level held at ' + lv + ' (or the player was arrested)', wanted.level >= lv || count('flow:respawned') > busts, [wanted.level, count('flow:respawned') - busts]);
    }
    for (let t = 0; t < 30 && !(seen.heli && seen.tank); t++) { player.heal(100); wanted.setLevel(5); await run(1); if (game.police.heli) seen.heli = true; if (game.police.tank) seen.tank = true; }
    R.notes.wanted = { ...seen, units: game.police.units.map((u) => u.kind), stats: game.police.stats };
    check('5 stars: police helicopter', seen.heli, R.notes.wanted);
    check('5 stars: tank', seen.tank, R.notes.wanted);
    if (game.police.heli) { const hp = game.police.heli.position || (game.police.heli.heli && game.police.heli.heli.position); if (hp) game.cameraRig.yaw = Math.atan2(hp.x - player.position.x, hp.z - player.position.z); }
    await shot('07_five_stars');
    R.notes.wantedRespawns = count('flow:respawned') - busts;
    flow.finish(); await run(0.5);
    if (player.character) player.character.invulnerable = false;
    // die where the nearest hospital is hospital_2 (Kadıköy)
    putFoot(h2.x + 40, h2.z - 30, 0); await run(0.2);
    const n0 = count('flow:respawned');
    player.kill({ type: 'fall' });
    await run(4); await shot('08_wasted'); await run(8, () => count('flow:respawned') > n0); flow.finish(); await run(1);
    check('wasted: respawned', count('flow:respawned') > n0 && player.alive, [count('flow:respawned'), player.alive]);
    check('wasted: at the NEAREST hospital (Kadıköy)', dist2(player.position, h2) < 25, [Math.round(player.position.x), Math.round(player.position.z)]);
    check('wasted: wanted cleared', wanted.level === 0, wanted.level);
    check('wasted: on the ground', Math.abs(player.position.y - sy(player.position.x, player.position.z)) < 0.3, player.position.y);
    await run(10);
    check('police leave after respawn', game.police.units.filter((u) => u.mode !== 'leave' && u.mode !== 'ambient').length <= 1, game.police.units.map((u) => u.kind + ':' + u.mode));
  });
  // ------------------------------------------------------------------ busted
  await section('busted', async () => {
    const ps = world.poi('police_station');
    putFoot(ps.x + 50, ps.z + 30, 0); await run(0.3);
    wanted.setLevel(1); await run(0.5);
    const n0 = count('flow:respawned');
    player.arrest(); await run(3); await shot('09_busted'); await run(8, () => count('flow:respawned') > n0); flow.finish(); await run(1);
    check('busted: respawned at the police station', dist2(player.position, ps) < 25 && count('flow:respawned') > n0, [Math.round(player.position.x), Math.round(player.position.z)]);
    check('busted: wanted cleared', wanted.level === 0, wanted.level);
    check('busted: control back', player.frozen !== true && game.mode === 'play', [player.frozen, game.mode]);
  });
  // ------------------------------------------------------------------ pause, settings (runtime quality), map + GPS
  await section('menus', async () => {
    const sq = world.poi('safehouse');
    putFoot(sq.x, sq.z, 0); await run(0.5);
    game.ui.menus.showPause(); await run(0.3);
    check('pause: menu open + paused', game.ui.menus.isOpen && game.paused, [game.ui.menus.isOpen, game.paused]);
    await shot('10_pause');
    game.ui.menus.showSettings(); await run(0.2); await shot('11_settings');
    game.ui.menus.hide(); game.setPaused(false);
    for (const q of ['low', 'medium', 'high', game.isMobile ? 'medium' : 'high']) {
      const e0 = game.errors.length;
      game.setQuality(q); await run(1.5);
      game.tick(0, true);
      check('quality ' + q + ' at runtime: no errors', game.errors.length === e0, game.errors.slice(e0).map((e) => e.message));
      if (q !== 'medium' || !R.notes.q) await shot('12_quality_' + q);
      R.notes.q = true;
    }
    game.ui.menus.showMap(); await run(0.4);
    const mm = game.ui.hud.minimap;
    const dst = world.poi('clock_square');
    const wp = mm && mm.setWaypoint ? mm.setWaypoint(dst.x, dst.z, dst.label) : null;
    for (let i = 0; i < 6; i++) { game.tick(0, true); await new Promise((r) => setTimeout(r, 120)); }
    await shot('13_map_waypoint');
    game.ui.menus.hide(); game.setPaused(false); await run(1);
    const rd = mm ? mm.routeDistance : -1;
    R.notes.route = { rd: Math.round(rd), straight: Math.round(dist2(player.position, dst)) };
    check('GPS: waypoint set', !!wp && !!mm.waypoint, !!wp);
    check('GPS: route across the bridge (longer than the straight line, finite)', rd > dist2(player.position, dst) && rd < 8000, R.notes.route);
    await shot('14_hud_route');
    if (mm && mm.clearWaypoint) mm.clearWaypoint();
  });
  // ------------------------------------------------------------------ save → menu → continue
  await section('save', async () => {
    const at = world.poi('viewpoint');             // (beach_club holds the next mission's start beacon)
    putFoot(at.x, at.z, 0); await run(1);
    R.notes.saveWhy = { mode: game.mode, busy: flow.busy, alive: player.alive, wasted: player.wasted, busted: player.busted, mission: missions.active };
    player.addMoney(1234);
    const money = player.money, pos = player.position.clone();
    check('save: saveGame ok', flow.saveGame() === true, flow.state);
    flow.toMainMenu(); await run(1);
    check('menu: back in the main menu', game.mode === 'menu' && game.ui.menus.isOpen, game.mode);
    check('menu: continue offered', flow.hasSave === true, flow.hasSave);
    flow.continueGame(); await run(2.5); flow.finish(); await run(1);
    check('continue: position restored', dist2(player.position, pos) < 4, [Math.round(player.position.x), Math.round(player.position.z), Math.round(pos.x), Math.round(pos.z)]);
    check('continue: money restored', player.money === money, [player.money, money]);
    check('continue: mode play', game.mode === 'play' && !game.paused, game.mode);
  });
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
R.census = [c0, census()];
Q.finish();
