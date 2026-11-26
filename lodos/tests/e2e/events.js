// e2e (built game): vehicle jobs, races (street + boat) and the stadium on the real city.
//   node tools/e2e.mjs tests/e2e/events.js --name events --mobile --quality potato --timeout 400
await sleep(1200);
const r = { jobs: {}, races: {}, stadium: {}, perf: {} };
const p = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p;
await sleep(4000);
game.missions.abort(); await sleep(500);
const dm = game.devmenu, pl = game.player, jobs = game.jobs, dbg = game.missions.debug;
pl.addMoney(20000);
const stats = async (label, n = 6) => {
  const s = []; for (let i = 0; i < n; i++) { await sleep(400); s.push([game.stats.fps, game.stats.drawCalls, game.stats.triangles]); }
  const avg = (k) => Math.round(s.reduce((a, x) => a + x[k], 0) / s.length);
  r.perf[label] = { fps: avg(0), draws: avg(1), tris: avg(2) };
};
// game time is stepped (the headless potato page runs at a few fps; real-time waits would desync the script)
const step = async (sec) => { for (let t = 0; t < sec; t += 0.1) { game.advance(0.1); await sleep(0); } };
const waitFor = async (fn, ms) => { for (let t = 0; t < ms / 1000; t += 0.25) { if (fn()) return true; await step(0.25); } return !!fn(); };
const solveUntil = async (pred, ms) => { for (let t = 0; t < ms / 1000 && !pred(); t += 0.6) { jobs.debug.solve(); await step(0.6); } return pred(); };
const look = async () => { await sleep(400); };
const goto = (x, z, yaw) => dm.cheats.teleport(x, z, yaw);
const near = (poi, dx = 40) => { const q = game.world.poi(poi); goto(q.x + dx, q.z + dx, q.yaw); return q; };
const seatIn = async (type) => { const v = dm.cheats.spawnVehicle(type); await sleep(700); pl.enterVehicle(v, { instant: true }); await sleep(900); return v; };
const lookAt = (x, z) => { const v = pl.vehicle || pl; game.cameraRig.yaw = Math.atan2(x - v.position.x, z - v.position.z) + Math.PI; };
try {
  // ---------------------------------------------------------------- taxi
  near('police_station'); await step(2.5);
  const taxi = await seatIn('taxi');
  await look(); await shot('taxi_plate');
  r.jobs.plate = jobs.ui.has('jobs');
  jobs.start('taxi'); await step(2.5);
  r.jobs.taxiStarted = jobs.active;
  jobs.debug.solve(); await step(2.5);
  const d = jobs.ctx && jobs.ctx.data;
  if (d && d.npc && d.npc.character) lookAt(d.npc.character.position.x, d.npc.character.position.z);
  await step(0.6); await look(); await shot('taxi_passenger');
  await solveUntil(() => jobs.ctx && jobs.ctx.data.stage === 'ride', 30000);
  await step(1.5); await look(); await shot('taxi_ride');
  await solveUntil(() => jobs.current && jobs.current.level >= 2, 40000);
  r.jobs.taxiLevel = jobs.current && jobs.current.level;
  await step(0.8); await look(); await shot('taxi_levelup');
  jobs.stop(); await step(1.2); await look(); await shot('taxi_result');
  pl.exitVehicle({ instant: true }); await sleep(500);
  // ---------------------------------------------------------------- ambulance
  near('hospital_2'); await step(2.5);
  await seatIn('ambulans');
  jobs.start('ambulance'); await step(3);
  jobs.debug.solve(); await step(2.5);
  { const pt = jobs.ctx && jobs.ctx.data.patients && jobs.ctx.data.patients[0]; if (pt) lookAt(pt.npc.character.position.x, pt.npc.character.position.z); }
  await step(0.6); await look(); await shot('ambulance_patient');
  await solveUntil(() => jobs.current && jobs.current.level >= 2, 60000);
  r.jobs.ambulanceLevel = jobs.current && jobs.current.level;
  jobs.stop(); await step(0.8); pl.exitVehicle({ instant: true }); await sleep(500);
  // ---------------------------------------------------------------- fire
  near('police_station_4'); await step(2.5);
  const truck = await seatIn('itfaiye');
  jobs.start('fire'); await step(3);
  jobs.debug.solve(); await step(2.5);
  const f0 = jobs.ctx && jobs.ctx.data.fires && jobs.ctx.data.fires[0];
  if (f0) {
    // park 14 m short of the first burning car, facing it, and hose it down
    const c = f0.car.position, yaw = Math.atan2(c.x - truck.position.x, c.z - truck.position.z);
    truck.teleport(c.x - Math.sin(yaw) * 14, c.y + 0.6, c.z - Math.cos(yaw) * 14, yaw);
    await step(1.2);
    game.cameraRig.yaw = yaw + Math.PI; game.cameraRig.pitch = -0.12;
    await look(); await shot('fire_burning');
    const inp = game.input, orig = inp.down.bind(inp); inp.down = (a) => (a === 'fire' ? true : orig(a));
    await step(0.9); await look(); await shot('fire_cannon');
    await waitFor(() => !f0.car.onFire, 8000);
    inp.down = orig;
    r.jobs.fireOut = !f0.car.onFire;
  }
  await solveUntil(() => jobs.current && jobs.current.level >= 2, 40000);
  r.jobs.fireLevel = jobs.current && jobs.current.level;
  jobs.stop(); await step(0.8); pl.exitVehicle({ instant: true }); await sleep(500);
  // ---------------------------------------------------------------- vigilante
  near('police_station'); await step(2.5);
  const cop = await seatIn('police');
  jobs.start('police'); await step(4);
  const pc = jobs.ctx && jobs.ctx.data.car;
  if (pc) { cop.teleport(pc.position.x - 14, pc.position.y + 0.6, pc.position.z, Math.PI / 2); lookAt(pc.position.x, pc.position.z); await step(2.5); await look(); await shot('police_chase'); }
  await solveUntil(() => jobs.current && jobs.current.level >= 2, 30000);
  r.jobs.policeLevel = jobs.current && jobs.current.level;
  jobs.stop(); await step(0.8); pl.exitVehicle({ instant: true }); await sleep(500);
  // ---------------------------------------------------------------- courier
  near('burger_shop_1'); await step(2.5);
  await seatIn('serce');
  jobs.start('courier'); await step(2.5); await look(); await shot('courier');
  await solveUntil(() => jobs.current && jobs.current.level >= 2, 30000);
  r.jobs.courierLevel = jobs.current && jobs.current.level;
  jobs.stop(); await step(0.8); pl.exitVehicle({ instant: true }); await sleep(500);
  r.jobs.ended = game.save.get('jobs');
  // ---------------------------------------------------------------- boat race (on foot at the pier)
  const br = game.races.list.find((x) => x.id === 'bogaz_surat');
  goto(br.start.x, br.start.z, 0); await step(2.5);
  await look(); await shot('boat_flag');
  r.races.boatPlate = jobs.ui.has('races');
  game.races.start('bogaz_surat'); await step(7);
  await look(); await shot('boat_countdown');
  await step(9);
  await stats('boat_race', 5);
  await look(); await shot('boat_race');
  const boats = game.vehicles.list.filter((v) => v.isBoat && v.alive && v !== pl.vehicle && v.engineOn);
  r.races.boatRivals = boats.map((v) => Math.round(Math.abs(v.speed)));
  r.races.boatAfloat = pl.vehicle && pl.vehicle.isBoat && pl.vehicle.sim && pl.vehicle.sim.afloat;
  dbg.autopilot(true, false);
  await waitFor(() => game.jobs.ui.resultsOpen, 120000);
  await step(1.2); await look(); await shot('boat_results');
  await waitFor(() => !game.missions.active, 30000);
  dbg.autopilot(false);
  r.races.boatSaved = game.save.get('races');
  await step(4);
  if (pl.inVehicle) pl.exitVehicle({ instant: true });
  // ---------------------------------------------------------------- street race
  const sr = game.races.list.find((x) => x.id === 'kadikoy_gece');
  goto(sr.start.x + 8, sr.start.z, 0); await step(1.5);
  await seatIn('sport');
  pl.vehicle.teleport(sr.start.x, 0.6, sr.start.z, pl.vehicle.yaw); await step(1.5);
  await look(); await shot('street_flag');
  game.races.start('kadikoy_gece'); await step(14);
  await stats('street_race', 5);
  await look(); await shot('street_race');
  const cars = game.vehicles.list.filter((v) => v !== pl.vehicle && v.driver && game.aiDrivers.get && game.aiDrivers.get(v) && game.aiDrivers.get(v).mode === 'race');
  r.races.streetRivals = cars.map((v) => Math.round(Math.abs(v.speed)));
  dbg.autopilot(true, false);
  await waitFor(() => game.jobs.ui.resultsOpen, 150000);
  await step(0.8); await look(); await shot('street_results');
  await waitFor(() => !game.missions.active, 30000);
  dbg.autopilot(false);
  await step(4);
  if (pl.inVehicle) pl.exitVehicle({ instant: true });
  // ---------------------------------------------------------------- stadium
  const e = game.stadium.entrance;
  goto(e.x, e.z, e.yaw); await step(2.5);
  await look(); await shot('stadium_gate');
  game.stadium.pick(); await step(0.9); await look(); await shot('stadium_pick');
  game.jobs.ui.choose(1); await step(9);
  await look(); await shot('stadium_derby');
  await step(6);
  await stats('derby', 5);
  await look(); await shot('stadium_derby2');
  dbg.autopilot(true, false);
  await waitFor(() => game.jobs.ui.resultsOpen, 60000);
  await step(0.8); await look(); await shot('stadium_results');
  await waitFor(() => !game.missions.active, 30000);
  dbg.autopilot(false);
  await step(3);
  game.stadium.start('sekiz'); await step(14);
  await stats('eight', 5);
  await look(); await shot('stadium_eight');
  dbg.autopilot(true, false); await waitFor(() => !game.missions.active, 120000); dbg.autopilot(false);
  await step(3);
  game.stadium.start('motokros'); await step(9);
  await look(); await shot('stadium_course');
  dbg.autopilot(true, false); await waitFor(() => !game.missions.active, 120000); dbg.autopilot(false);
  r.stadium.saved = game.save.get('stadium');
  r.stadium.back = Math.round(Math.hypot(pl.position.x - e.x, pl.position.z - e.z));
  await step(3);
  // minimap: full map with the race badges
  game.ui.menus.showMap && game.ui.menus.showMap(); await step(1.5); await look(); await shot('map'); game.ui.menus.hide && game.ui.menus.hide();
} catch (err) { r.threw = err.message + ' ' + err.stack; }
r.errors = game.errors.map((x) => x.system + '.' + x.hook + ':' + x.message).slice(0, 10);
return r;
