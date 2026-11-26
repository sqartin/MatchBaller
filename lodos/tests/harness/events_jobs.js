// Vehicle jobs: every job type starts, completes one level (debug.solve pushes the level along), and fails (timer /
// leaving the vehicle); perks; save. node tools/harness.mjs tests/harness/events_jobs.js --seconds 600
import { bootEvents } from './events_common.js';

const { game, run, shot, R, check, drive } = await bootEvents();
const { jobs, player, flow } = game;
const ev = {};
for (const n of ['job:started', 'job:level', 'job:ended', 'job:perk']) game.events.on(n, (e) => { (ev[n] = ev[n] || []).push(e); });
const solveUntil = async (pred, max = 60) => { for (let i = 0; i < max * 5 && !pred(); i++) { jobs.debug.solve(); await run(0.2); } return pred(); };
try {
  flow.startup({}); await run(1); flow.newGame(); await run(3); game.missions.abort(); await run(0.5);
  player.addMoney(1000);
  const hosp = game.world.poi('hospital_2');
  const cases = [
    ['taxi', 'taxi', 'police_station'],
    ['ambulance', 'ambulans', 'hospital_2'],
    ['fire', 'itfaiye', 'police_station_4'],
    ['police', 'police', 'police_station'],
    ['courier', 'serce', 'burger_shop_1'],
  ];
  for (const [id, type, at] of cases) {
    const p = game.world.poi(at);
    const v = drive(type, p.x + 40, p.z + 40); await run(1);
    check(`${id}: plate offered`, jobs.ui && jobs.ui.has('jobs') && jobs.jobFor(v) === id, jobs.jobFor(v));
    if (id === 'taxi') { await run(0.3); await shot('taxi_plate'); }
    const money = player.money;
    jobs.ui.press(); await run(1.2);
    check(`${id}: started`, jobs.active && jobs.current.id === id && jobs.current.level === 1, jobs.current);
    await run(2.5);
    if (id === 'taxi') await shot('taxi_passenger');
    if (id === 'fire') { game.cameraRig.follow(player.vehicle, 'vehicle'); }
    const lvl = await solveUntil(() => jobs.current && jobs.current.level >= 2, 90);
    check(`${id}: level 1 completed`, lvl && player.money > money, [jobs.current, player.money - money]);
    if (id === 'taxi') await shot('taxi_level');
    await run(2.2);
    check(`${id}: level 2 set up`, jobs.current && jobs.current.level === 2 && jobs.ctx.pauseT <= 0, jobs.current);
    if (id === 'ambulance' || id === 'fire') await shot(`${id}_level2`);
    // fail: run the clock out (taxi: after pick-up the ride has a timer)
    if (id === 'taxi') await solveUntil(() => jobs.ctx && jobs.ctx.data.stage === 'ride', 30);
    if (jobs.ctx && jobs.ctx.time >= 0) { jobs.ctx.time = 0.3; await run(1); check(`${id}: fails on time`, !jobs.active && ev['job:ended'].slice(-1)[0].reason === 'Süre doldu', ev['job:ended'].slice(-1)[0]); }
    else { player.exitVehicle({ instant: true }); await run(1); check(`${id}: stops on exit`, !jobs.active && /indin/.test(ev['job:ended'].slice(-1)[0].reason), ev['job:ended'].slice(-1)[0]); }
    if (id === 'taxi') await shot('taxi_result');
    await run(5);
    if (player.inVehicle) player.exitVehicle({ instant: true });
    game.vehicles.despawn(v); await run(0.3);
  }
  // water cannon puts out a burning car (free play)
  {
    const p = game.world.poi('police_station');
    const truck = drive('itfaiye', p.x, p.z + 30); await run(1);
    const car = game.vehicles.spawn('sedan', { position: [truck.position.x + Math.sin(truck.yaw) * 12, 0.6, truck.position.z + Math.cos(truck.yaw) * 12], yaw: 0, mode: 'parked' });
    car.onFire = true; car.burnTime = 99; car.health = 300;
    game.cameraRig.follow(truck, 'vehicle');
    game.cameraRig.yaw = truck.yaw + Math.PI; game.cameraRig.pitch = -0.1;
    await run(0.5);
    window.__fireHold = true;
    const inp = game.input; const orig = inp.down.bind(inp); inp.down = (a) => (a === 'fire' && window.__fireHold ? true : orig(a));
    let seen = false;
    for (let i = 0; i < 40 && car.onFire; i++) { await run(0.1); seen = seen || jobs.cannon.active; if (i === 8) await shot('water_cannon'); }
    check('cannon: jet active while firing', seen, null);
    R.n.cannonEnd = jobs.cannon.end && [jobs.cannon.end.x - car.position.x, jobs.cannon.end.z - car.position.z].map(Math.round);
    window.__fireHold = false; inp.down = orig;
    check('cannon: burning car put out', !car.onFire, R.n.cannonEnd);
    player.exitVehicle({ instant: true }); game.vehicles.despawn(car); game.vehicles.despawn(truck); await run(0.5);
  }
  // perks + save
  jobs.unlock('health'); await run(1.5);
  check('perk health: max 150', player.maxHealth === 150, player.maxHealth);
  jobs.unlock('fireproof'); await run(1.2);
  const h0 = player.health; player.takeDamage(20, { type: 'fire' });
  check('perk fireproof', player.health === h0, [h0, player.health]);
  jobs.debug.setFares(49);
  const ps = game.world.poi('police_station'); const taxi = drive('taxi', ps.x + 40, ps.z + 40); await run(1); jobs.ui.press(); await run(1.5);
  await solveUntil(() => jobs.current && jobs.current.level >= 2, 90);
  check('perk nitro after 50 fares', jobs.perks.nitro === true && ev['job:perk'].some((e) => e.perk === 'nitro'), jobs.state);
  jobs.stop(); await run(1);
  const sp0 = Math.abs(taxi.speed); jobs.fireNitro(); await run(1.5);
  check('nitro pushes the taxi', Math.abs(taxi.speed) > sp0 + 4, [sp0, taxi.speed]);
  const saved = game.save.get('jobs');
  check('saved', saved && saved.perks.nitro && saved.perks.health && saved.best.taxi >= 1 && saved.fares >= 50, saved);
  R.n.saved = saved;
  check('no errors', game.errors.length === 0, game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message).slice(0, 5));
} catch (err) { R.fails.push('threw: ' + err.message + ' ' + err.stack); }
window.__harnessResult = { fails: R.fails, n: R.n, errors: game.errors.length, ended: (ev['job:ended'] || []).map((e) => e.id + ':' + e.reason) };
window.__harnessDone = true;
