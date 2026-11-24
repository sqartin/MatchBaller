// Organic runs (real AI driving / fighting, real dialogue timing; only the PLAYER is moved by the test):
//   golge (tail), kordon_gecesi (race), koprude_pusu (escort with ambush waves), lodos (chase + showdown).
//   node tools/harness.mjs tests/harness/mission_play.js --seconds 900
import { bootStory } from './mission_common.js';

const { game, run, R, check } = await bootStory();
const { missions, player, flow } = game;
const dbg = missions.debug;
let last = null;
for (const n of ['mission:started', 'mission:passed', 'mission:failed']) game.events.on(n, (e) => { last = { n, ...e }; });
const objectives = []; game.events.on('mission:objective', (e) => { if (e.text) objectives.push(e.text); });
const vehOf = (plate) => game.vehicles.list.find((v) => v.plate === plate);
const behind = (v, d) => {
  const pv = player.vehicle; if (!pv || !v) return;
  for (const k of [d, d + 12, d + 24, d - 10]) {
    const x = v.position.x - Math.sin(v.yaw) * k, z = v.position.z - Math.cos(v.yaw) * k;
    if (game.vehicles.list.every((o) => o === pv || Math.hypot(o.position.x - x, o.position.z - z) > 7)) { pv.teleport(x, 0.5, z, v.yaw); return; }
  }
};
const closeMenu = async () => { await run(9); game.ui.menus.hide(); game.setPaused(false); };
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const ended = () => last && last.n !== 'mission:started';

try {
  flow.startup({}); await run(1); flow.newGame(); await run(4); missions.abort(); dbg.unlockAll();
  game.ui.menus.hide();

  // ---- Gölge: the accountant really drives to the depot; the player shadows at 40 m
  last = null; missions.start('golge'); dbg.autopilot(true, false);
  await run(120, () => objectives.includes('Muhasebeciyi fark ettirmeden izle'));
  dbg.autopilot(false);
  const acc = vehOf('35 VRL 13'), depot = game.world.poi('warehouse_13');
  const d0 = dist(acc.position, depot); let t = 0, maxSpeed = 0;
  while (t < 400 && missions.active && dist(acc.position, depot) > 16 && !game.mode.startsWith('cut')) { await run(2); t += 2; maxSpeed = Math.max(maxSpeed, Math.abs(acc.speed)); if (dist(player.position, acc.position) > 60) behind(acc, 40); }
  R.n.golge = { route: Math.round(d0), seconds: t, maxSpeed: Math.round(maxSpeed), left: Math.round(dist(acc.position, depot)) };
  check('golge: target drove itself to the depot', missions.active && dist(acc.position, depot) < 30, R.n.golge);
  dbg.autopilot(true, false); await run(120, ended); dbg.autopilot(false);
  check('golge passed (organic)', last && last.n === 'mission:passed', last);

  if (last && last.n === 'mission:failed') await closeMenu();
  // ---- Gölge: tailgating is noticed
  last = null; missions.start('golge'); dbg.autopilot(true, true);
  await run(60, () => objectives.filter((o) => o === 'Muhasebeciyi fark ettirmeden izle').length >= 2);
  dbg.autopilot(false);
  for (let i = 0; i < 30 && !ended(); i++) { behind(vehOf('35 VRL 13'), 7); await run(0.5); }
  check('golge: tailgating fails the mission', last && last.n === 'mission:failed' && /Fark edildin/.test(last.reason), last);
  await run(2); game.ui.menus.hide(); game.setPaused(false);

  // ---- Kordon Gecesi: rivals race for real; the test never moves the player → a rival wins → fail
  last = null; missions.start('kordon_gecesi'); dbg.autopilot(true, false);
  await run(120, () => objectives.includes('Kontrol noktalarından geç ve ilk sen bitir.'));
  dbg.autopilot(false);
  const rivals = game.vehicles.list.filter((v) => v.driver && v.driver !== player.character && v.driver.kind !== 'player' && v !== player.vehicle);
  const start = rivals.map((v) => v.position.clone());
  await run(25);
  R.n.race = { rivals: rivals.length, moved: rivals.map((v, i) => Math.round(v.position.distanceTo(start[i]))), speed: rivals.map((v) => Math.round(v.speed)) };
  check('race: rivals drive', rivals.length === 3 && R.n.race.moved.every((d) => d > 80), R.n.race);
  t = 0; while (t < 500 && !ended()) { await run(5); t += 5; }
  R.n.race.finish = t + 25;
  check('race: losing fails the mission', last && last.n === 'mission:failed' && /ikinci/.test(last.reason), last);
  await run(2); game.ui.menus.hide(); game.setPaused(false);
  // … and with the pilot it is won
  last = null; missions.retry(); dbg.autopilot(true, false); await run(300, ended); dbg.autopilot(false);
  check('race won on retry', last && last.n === 'mission:passed', last);

  if (last && last.n === 'mission:failed') await closeMenu();
  // ---- Köprüde Pusu: Selin drives across town, both ambush waves arrive, the player stays close
  last = null; missions.start('koprude_pusu'); dbg.autopilot(true, false);
  await run(120, () => objectives.includes('Selin\'in kamyonetini Fener Adası\'na kadar koru'));
  dbg.autopilot(false);
  const van = vehOf('35 SLN 34'), isle = game.world.poi('lighthouse');
  const n0 = game.vehicles.list.length; let foes = 0, minHealth = 1; t = 0;
  while (t < 600 && missions.active && dist(van.position, isle) > 18 && game.mode === 'play') {
    await run(2); t += 2;
    foes = Math.max(foes, game.vehicles.list.length - n0); minHealth = Math.min(minHealth, van.health / van.maxHealth);
    if (dist(player.position, van.position) > 80) behind(van, 28);
  }
  R.n.escort = { hp: player.health, pv: player.vehicle ? Math.round(player.vehicle.health) : null, seconds: t, foes, vanHealth: Math.round(minHealth * 100), left: Math.round(dist(van.position, isle)), state: last && last.n };
  check('escort: van arrived, 5 attackers spawned, van was shot at', dist(van.position, isle) < 40 && foes === 5 && minHealth < 1, R.n.escort);
  dbg.autopilot(true, false); await run(120, ended); dbg.autopilot(false);
  check('escort passed (organic)', last && last.n === 'mission:passed', last);

  if (last && last.n === 'mission:failed') await closeMenu();
  // ---- Lodos: Baron really drives to the lighthouse; showdown and epilogue at normal speed
  last = null; missions.start('lodos'); dbg.autopilot(true, false);
  await run(120, () => objectives.includes('Baron\'un Bozkır\'ını Fener Adası\'na kadar kovala'));
  dbg.autopilot(false);
  const limo = vehOf('BARON 1'); t = 0;
  while (t < 400 && missions.active && dist(limo.position, isle) > 20 && game.mode === 'play') { await run(2); t += 2; if (dist(player.position, limo.position) > 90) behind(limo, 45); }
  R.n.chase = { seconds: t, left: Math.round(dist(limo.position, isle)) };
  check('chase: Baron reached the lighthouse', dist(limo.position, isle) < 40, R.n.chase);
  dbg.autopilot(true, false); await run(240, ended); dbg.autopilot(false);
  check('lodos passed (organic)', last && last.n === 'mission:passed', last);
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
R.errors = game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message).slice(0, 12);
check('zero game errors', game.errors.length === 0, R.errors);
window.__harnessResult = R; window.__harnessDone = true;
