// Side content: packages, hospital, respray, gun shop, street races (through missions.launch), persistence.
//   node tools/harness.mjs tests/harness/activities.js --seconds 600
import { bootStory } from './mission_common.js';

const { game, run, shot, R, check } = await bootStory();
const { missions, activities: act, player, flow, ui } = game;
const dbg = missions.debug;
let last = null; const evs = {};
for (const n of ['mission:started', 'mission:passed', 'mission:failed']) game.events.on(n, (e) => { last = { n, ...e }; });
for (const n of ['activity:respray', 'activity:bought', 'activity:healed', 'activity:package', 'activity:race']) game.events.on(n, (e) => { evs[n] = (evs[n] || 0) + 1; });
const tagged = (list, tag) => list.filter((x) => x.tag === tag).length;
const goto = async (name, dx = 0) => { const p = act.zones.find((z) => z.id === name) || game.world.poi(name); if (player.inVehicle) player.vehicle.teleport(p.x + dx, 0.5, p.z, p.yaw); else player.teleport(p.x + dx, 0, p.z, p.yaw); await run(0.6); };
try {
  flow.startup({}); await run(1); flow.newGame(); await run(4); missions.abort(); await run(0.5);
  check('zones + blips', act.zones.length === 9 && tagged(ui.blips.list, 'activity') === 6 && tagged(game.markers.list, 'activity') === 3, [act.zones.length, tagged(ui.blips.list, 'activity'), tagged(game.markers.list, 'activity')]);
  check('12 packages hidden', tagged(game.pickups.list, 'activity') === 12 && act.packages.found === 0 && act.packages.total === 12, act.packages);
  check('races locked', act.races.every((r) => !r.unlocked), act.races);

  // packages
  let money = player.money;
  await goto('package_7');
  check('package found', act.packages.found === 1 && player.money === money + 500 && game.save.get('activities').packages.join() === 'package_7', [act.packages, player.money]);
  for (let i = 1; i <= 12; i++) if (i !== 7) await goto('package_' + i);
  check('all packages + grand bonus', act.packages.found === 12 && player.money === money + 12 * 500 + 15000 && tagged(game.pickups.list, 'activity') === 0 && evs['activity:package'] === 12, [act.packages, player.money - money]);

  // hospital
  await goto('hospital', 20);
  player.takeDamage(45, { type: 'fall' }); money = player.money;
  await goto('hospital');
  check('hospital heals for a fee', player.health === 100 && player.money === money - 150 && evs['activity:healed'] === 1, [player.health, player.money - money]);

  // gun shop
  await goto('gun_shop', 15);
  check('shop closed outside', act.shop.open === false, null);
  await goto('gun_shop');
  check('shop opens in the ring', act.shop.open === true, null);
  await run(0.5); await shot('gun_shop_prompt');
  money = player.money;
  act.shop.next(); check('shelf cycles', act.shop.items[act.shop.index].id === 'smg', act.shop.index);
  check('buy smg', act.shop.buy() === true && player.inventory.has('smg') && player.money === money - 1200, [player.money - money, player.inventory.list()]);
  check('ammo is cheaper when owned', act.shop.priceOf(act.shop.items[1]) === 480, null);
  await __key('KeyQ', 'down'); await run(0.2); await __key('KeyQ', 'up'); await run(0.2);
  check('next weapon key cycles the shelf', act.shop.index === 2, act.shop.index);
  player.addMoney(-player.money + 100);
  check('no money, no gun', act.shop.buy() === false && !player.inventory.has('shotgun'), null);
  await goto('gun_shop', 15);
  check('shop closes on leaving', act.shop.open === false, null);

  // respray
  const rp = game.world.poi('respray');
  const car = game.vehicles.spawn('sedan', { position: [rp.x + 30, 0.6, rp.z], yaw: rp.yaw, color: 0x111111, mode: 'physics' });
  player.enterVehicle(car, { instant: true }); await run(1);
  car.takeDamage(400, { type: 'bullet' }); const col = car.color;
  await goto('respray'); await run(1);
  check('respray refuses without money', car.health < 1000 && player.money === 100, [car.health, player.money]);
  player.addMoney(5000); game.wanted.setLevel(2);
  await goto('respray', 30); await run(3); R.n.wantedState = game.wanted.state; await goto('respray'); await run(4);
  check('respray repairs, repaints, clears wanted', car.health === car.maxHealth && car.color !== col && player.money === 4800 && game.wanted.level === 0 && player.frozen === false && evs['activity:respray'] === 1, [car.health, car.color, player.money, game.wanted.level]);

  // races
  dbg.setDone(['eve_donus', 'ilk_teslimat', 'golge', 'kordon_gecesi']); await run(0.3);
  check('races unlocked + shown', act.races.every((r) => r.unlocked) && tagged(game.markers.list, 'activity') === 9, tagged(game.markers.list, 'activity'));
  money = player.money;
  await goto('race_3', 40); await goto('race_3'); await run(1);
  check('race starts on the grid', missions.active && missions.current.id === 'race_3' && last.side === true, [missions.current, last]);
  check('race markers hidden while racing', tagged(game.markers.list, 'activity') === 3, null);
  await run(2.2); await shot('race_countdown');
  dbg.autopilot(true, false); await run(200, () => last.n !== 'mission:started'); dbg.autopilot(false);
  check('race won: reward, best time, event', last.n === 'mission:passed' && last.reward === 900 && player.money === money + 900 && act.races[2].best > 0 && game.save.get('activities').races.race_3 > 0 && evs['activity:race'] === 1, [last, act.races[2]]);
  check('story progress untouched by a race', missions.progress.done.length === 4, missions.progress.done);
  await run(2);
  check('race cleaned up', game.vehicles.list.filter((v) => v !== car).every((v) => v.driver === null || v.driver.kind === 'player') && tagged(game.markers.list, 'mission') === 0 && tagged(game.markers.list, 'activity') === 9, null);
  await goto('race_1', 40); await goto('race_1'); await run(1);
  check('second race starts', missions.active && missions.current.id === 'race_1', missions.current);
  await run(400, () => last.n !== 'mission:started');
  check('race lost when a rival finishes first', last.n === 'mission:failed' && /İkincilik/.test(last.reason), last);
  await run(2); ui.menus.hide(); game.setPaused(false);

  // persistence + new game
  check('saved', game.save.get('activities').packages.length === 12, null);
  game.events.emit('flow:newGame', {});
  check('new game resets side content', act.packages.found === 0 && tagged(game.pickups.list, 'activity') === 12 && act.races[2].best === null, act.packages);
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
R.errors = game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message).slice(0, 12);
check('zero game errors', game.errors.length === 0, R.errors);
window.__harnessResult = R; window.__harnessDone = true;
