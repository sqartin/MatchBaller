// Races: a street race (AI rivals on aiDrivers.race) and a motorbike race; start at the flag, countdown, AI progress,
// finish via the mission test pilot, results card, prize, records; the stadium events (8 track, derby, dirt course).
//   node tools/harness.mjs tests/harness/events_races.js --seconds 900
import { bootEvents } from './events_common.js';

const { game, run, shot, R, check, drive } = await bootEvents();
const { races, stadium, missions, player, flow, jobs } = game;
const dbg = missions.debug;
let last = null; const fin = [];
for (const n of ['mission:started', 'mission:passed', 'mission:failed']) game.events.on(n, (e) => { last = { n, ...e }; });
game.events.on('race:finished', (e) => fin.push(e)); let wasted = 0; game.events.on('player:wasted', () => wasted++); game.events.on('stadium:finished', (e) => fin.push(e));
try {
  flow.startup({}); await run(1); flow.newGame(); await run(3); missions.abort(); await run(0.5);
  player.addMoney(5000);
  await run(2.5);
  check('race flags + badges placed', races.list.filter((r) => r.start).length === 6 && game.ui.blips.list.filter((b) => b.badge === 'race').length >= 7, races.list.map((r) => !!r.start));
  // ---- street race: drive to the flag
  const r0 = races.list.find((r) => r.id === 'avrupa_sprint');
  const car = drive('sedan', r0.start.x, r0.start.z); await run(1);
  car.teleport(r0.start.x, 0.5, r0.start.z, car.yaw); await run(1);
  check('race plate offered at the flag', jobs.ui.has('races'), null);
  await shot('race_flag');
  jobs.ui.press(); await run(1.5);
  check('race started', missions.active && races.active && races.current === 'avrupa_sprint', [missions.current, races.current]);
  await run(2.5); await shot('race_countdown');
  const rivals = game.vehicles.list.filter((v) => v !== player.vehicle && v.driver && v.driver.kind !== 'player');
  const p0 = rivals.map((v) => [v.position.x, v.position.z]);
  await run(14);
  const moved = rivals.map((v, i) => Math.hypot(v.position.x - p0[i][0], v.position.z - p0[i][1]));
  R.n.rivalMoved = moved.map(Math.round);
  check('AI rivals race', rivals.length >= 3 && moved.filter((d) => d > 60).length >= 2, R.n.rivalMoved);
  await shot('race_running');
  const money = player.money;
  dbg.autopilot(true, false);
  await run(240, () => !missions.active);
  dbg.autopilot(false);
  check('race finished + prize', last.n === 'mission:passed' && player.money > money && fin.length === 1 && fin[0].place === 1, [last, fin]);
  check('race record saved', game.save.get('races').avrupa_sprint && game.save.get('races').avrupa_sprint.best > 0, game.save.get('races'));
  await run(3);
  // ---- motorbike loop race (2 laps) with the pilot from the start
  const r1 = races.list.find((r) => r.id === 'uskudar_moto');
  if (player.inVehicle) player.exitVehicle({ instant: true });
  player.teleport(r1.start.x, 0, r1.start.z, 0); await run(1);
  check('bike race plate on foot', jobs.ui.has('races'), null);
  races.start('uskudar_moto'); await run(2);
  check('bike provided', player.vehicle && player.vehicle.def.kind === 'bike', player.vehicle && player.vehicle.type);
  await run(6); await shot('bike_race');
  dbg.autopilot(true, false);
  await run(400, () => jobs.ui.resultsOpen);
  dbg.autopilot(false); await run(0.5); await shot('race_results'); dbg.autopilot(true, false);
  await run(400, () => !missions.active);
  dbg.autopilot(false);
  check('bike race done', fin.length === 2 && fin[1].bestLap > 0, fin[1]);
  await run(3);
  // ---- stadium
  if (player.inVehicle) player.exitVehicle({ instant: true });
  const e = stadium.entrance;
  check('stadium entrance', !!e, e);
  player.teleport(e.x, 0, e.z, e.yaw); await run(1);
  check('stadium plate', jobs.ui.has('stadium'), null);
  jobs.ui.press(); await run(0.5);
  await shot('stadium_pick');
  check('picker open', jobs.ui.isPicking, null);
  jobs.ui.choose(0); await run(2.5);
  check('8 track started', stadium.active && stadium.current === 'sekiz' && player.inVehicle, stadium.current);
  await run(9); await shot('stadium_eight');
  const st = game.vehicles.list.filter((v) => v !== player.vehicle && v.alive);
  const q0 = st.map((v) => [v.position.x, v.position.z]); await run(6);
  R.n.eightMoved = st.map((v, i) => Math.round(Math.hypot(v.position.x - q0[i][0], v.position.z - q0[i][1])));
  check('8 track AI drives', R.n.eightMoved.filter((d) => d > 20).length >= 2, R.n.eightMoved);
  dbg.autopilot(true, false); await run(500, () => !missions.active); dbg.autopilot(false);
  check('8 track done', fin.some((f) => f.id === 'sekiz'), fin);
  await run(3);
  check('back at the gate', Math.hypot(player.position.x - e.x, player.position.z - e.z) < 6 && !player.inVehicle, [player.position.x - e.x, player.position.z - e.z]);
  // derby
  stadium.start('derbi'); await run(6);
  await shot('stadium_derby');
  await run(12);
  const hurt = game.vehicles.list.filter((v) => v.health < v.maxHealth).length;
  R.n.derbyHurt = hurt;
  dbg.autopilot(true, false); await run(300, () => jobs.ui.resultsOpen); dbg.autopilot(false); await run(0.5); await shot('derby_results');
  dbg.autopilot(true, false); await run(300, () => !missions.active); dbg.autopilot(false);
  check('player survived the derby', wasted === 0 && player.alive, wasted);
  check('derby won', fin.some((f) => f.id === 'derbi' && f.win), fin);
  await run(3);
  // dirt course
  stadium.start('motokros'); await run(6);
  await shot('stadium_course');
  dbg.autopilot(true, false); await run(300, () => !missions.active); dbg.autopilot(false);
  check('dirt course done', fin.some((f) => f.id === 'motokros'), fin);
  check('stadium records', game.save.get('stadium') && game.save.get('stadium').sekiz, game.save.get('stadium'));
  check('arena cleaned', game.vehicles.list.filter((v) => Math.hypot(v.position.x - stadium.site.x, v.position.z - stadium.site.z) < 50).length === 0, null);
  check('no errors', game.errors.length === 0, game.errors.map((x) => x.system + '.' + x.hook + ': ' + x.message).slice(0, 5));
} catch (err) { R.fails.push('threw: ' + err.message + ' ' + err.stack); }
window.__harnessResult = { fails: R.fails, n: R.n, fin, last };
window.__harnessDone = true;
