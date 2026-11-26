// e2e (built game): casino (interior + 4 games), barber + tattoo parlour, a restaurant date and a drive date, on the real city.
//   node tools/e2e.mjs tests/e2e/leisure.js --name leisure --mobile --quality potato --timeout 400
await sleep(1200);
const r = { casino: {}, salon: {}, date: {}, perf: {} };
const p = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p;
await sleep(3000);
game.missions.abort(); await sleep(400);
const dm = game.devmenu, pl = game.player, it = game.activities.interiors;
pl.addMoney(60000);
const step = async (sec) => { for (let t = 0; t < sec; t += 0.1) { game.advance(0.1); await sleep(0); } };
const waitFor = async (fn, ms) => { for (let t = 0; t < ms / 1000; t += 0.25) { if (fn()) return true; await step(0.25); } return !!fn(); };
const stats = async (label, n = 5) => { const s = []; for (let i = 0; i < n; i++) { await sleep(400); s.push([game.stats.fps, game.stats.drawCalls, game.stats.triangles]); } const avg = (k) => Math.round(s.reduce((a, x) => a + x[k], 0) / s.length); r.perf[label] = { fps: avg(0), draws: avg(1), tris: avg(2) }; };
const look = async () => { await sleep(350); };
const goto = (x, z, yaw) => dm.cheats.teleport(x, z, yaw);
const press = async () => { await key('KeyE', 'down'); await step(0.15); await key('KeyE', 'up'); await step(0.4); };
const front = async (v, label) => { const d = v.door; goto(d.x + d.nx * 5 + d.nz * 2.5, d.z + d.nz * 5 - d.nx * 2.5, d.yaw + Math.PI); await step(3); game.cameraRig.cinematic({ position: [d.x + d.nx * 9 - d.nz * 3, d.y + 2.6, d.z + d.nz * 9 + d.nx * 3], lookAt: [d.x, d.y + 2.0, d.z], fov: 55, blend: 0 }); await step(0.5); await look(); await shot(label); game.cameraRig.endCinematic(0); };
const enter = async (v) => { goto(v.x, v.z, v.yaw + Math.PI); await waitFor(() => it.inside, 6000); await step(1.2); return it.inside; };
const atSpot = async (id) => { const s = it.spec.spots.find((q) => q.id === id), a = it.anchor; pl.teleport(a.x + s.x, a.y + 0.05, a.z + s.z, 0); await step(0.5); await press(); await step(0.8); };
try {
  // ---------------------------------------------------------------- casino
  const cv = game.casino.venue;
  r.casino.venue = cv && [Math.round(cv.x), Math.round(cv.z)];
  await front(cv, 'casino_front');
  r.casino.inside = await enter(cv);
  await look(); await shot('casino_inside');
  await stats('casino_inside');
  const ui = game.casino.ui;
  await atSpot('rulet'); r.casino.rulet = ui.isOpen && ui.gameId;
  ui.rulet.bet('red', null, 500); ui.rulet.bet('num', 7, 100); ui.rulet.bet('dozen', 1, 200);
  const m0 = pl.money; const rr = ui.rulet.spin(); await step(1.4); await look(); await shot('casino_rulet');
  ui.rulet.skip(); r.casino.ruletOk = pl.money === m0 - 800 + rr.payout; await step(0.3); await look(); await shot('casino_rulet_result');
  ui.close(); await step(0.6);
  await atSpot('blackjack'); ui.blackjack.deal(500); await step(0.4); await look(); await shot('casino_blackjack'); if (ui.blackjack.game.state === 'player') ui.blackjack.hit(); if (ui.blackjack.game.state === 'player') ui.blackjack.stand(); await step(0.4); await look(); await shot('casino_blackjack_result'); ui.close(); await step(0.5);
  await atSpot('slot'); ui.slot.spin(100); await step(0.9); await look(); await shot('casino_slot'); ui.slot.skip(); await step(0.3); await look(); await shot('casino_slot_result'); ui.close(); await step(0.5);
  await atSpot('at'); ui.at.bet(1, 1000); ui.at.run(); await step(4); await look(); await shot('casino_horses'); ui.at.skip(); await step(0.3); await look(); await shot('casino_horses_result'); ui.close(); await step(0.5);
  r.casino.stats = game.save.get('casino');
  it.exit(); await step(2);
  // ---------------------------------------------------------------- barber
  const bv = game.salon.venues.byId('berber_kadikoy');
  await front(bv, 'barber_front');
  r.salon.barberInside = await enter(bv);
  await look(); await shot('barber_inside');
  await atSpot('koltuk'); r.salon.session = !!game.salon.session;
  await step(1); await look(); await shot('barber_mirror');
  for (const [h, b, c] of [['fade', 'sakal', 'dogal'], ['topuz', 'biyik', 'siyah'], ['kivircik', 'keci', 'kizil'], ['kisa', 'kirli', 'kahve']]) {
    game.salon.buy('barber', 'hair:' + h); game.salon.buy('barber', 'beard:' + b); game.salon.buy('barber', 'color:' + c);
    await step(0.8); await look(); await shot(`barber_${h}_${b}`);
  }
  game.salon.shop.close(); await step(0.6);
  r.salon.style = game.save.get('style');
  it.exit(); await step(2);
  // ---------------------------------------------------------------- tattoo
  const tv = game.salon.venues.byId('dovme_moda');
  r.salon.tattooInside = await enter(tv);
  await look(); await shot('tattoo_inside');
  await atSpot('koltuk'); await step(1);
  for (const id of ['tat:lale:onkol_sol', 'tat:nazar:onkol_sag', 'tat:marti:kol_sol', 'tat:anne:kol_sag']) game.salon.buy('tattoo', id);
  await step(1.5); await look(); await shot('tattoo_session');
  game.salon.shop.close(); await step(0.6);
  r.salon.tattoos = game.save.get('style').tattoos;
  it.exit(); await step(2);
  // ---------------------------------------------------------------- dates
  const dt = game.dating, ay = dt.partners.find((q) => q.id === 'aylin');
  const h = ay.home;
  goto(h.x + Math.sin(h.yaw) * 1.8, h.z + Math.cos(h.yaw) * 1.8, h.yaw + Math.PI);
  await waitFor(() => ay.npc && ay.npc.character.skin, 8000); await step(1);
  game.cameraRig.yaw = h.yaw + Math.PI * 0.75; await step(0.4);
  await press(); r.date.met = ay.met;
  await step(0.6); await look(); await shot('date_meet');
  r.date.started = dt.startDate('aylin', 'yemek');
  const lv = dt.date.venue, c = ay.npc.character;
  goto(lv.x + lv.door.nx * 3, lv.z + lv.door.nz * 3, lv.yaw + Math.PI); await step(2);
  c.teleport(lv.x + lv.door.nx * 4 + 1, pl.position.y, lv.z + lv.door.nz * 4, lv.yaw + Math.PI); await step(1);
  await look(); await shot('date_lokanta_front');
  pl.teleport(lv.x, pl.position.y, lv.z, lv.yaw + Math.PI);
  await waitFor(() => dt.date && dt.date.phase === 'inside', 6000); await step(1);
  dt.act(); await step(1.2); await look(); await shot('date_restaurant');
  await stats('restaurant');
  dt.ui.pick('levrek'); await step(1.5); await look(); await shot('date_restaurant_eating'); await step(3);
  it.exit(); await step(2.5);
  goto(h.x + Math.sin(h.yaw) * 4, h.z + Math.cos(h.yaw) * 4, h.yaw + Math.PI); c.teleport(h.x + 1, h.y, h.z, 0);
  await waitFor(() => !dt.date, 5000);
  r.date.dinnerMeter = ay.meter;
  // drive date along the shore
  await step(1);
  dt.startDate('aylin', 'gezinti');
  const car = dm.cheats.spawnVehicle('sedan'); await sleep(700);
  pl.enterVehicle(car, { instant: true }); await step(1);
  c.teleport(car.position.x + Math.cos(car.yaw) * 2.6, car.position.y, car.position.z - Math.sin(car.yaw) * 2.6, car.yaw);
  await waitFor(() => c.vehicle === car, 15000);
  r.date.rides = c.vehicle === car;
  await key('KeyW', 'down'); await step(4); await key('KeyW', 'up'); await step(2);
  await look(); await shot('date_drive');
  await stats('drive');
  if (dt.date && dt.date.drive) dt.date.drive.t = 74.5;
  await step(1.5);
  r.date.drivePhase = dt.date && dt.date.phase;
  car.teleport(h.x + 3, h.y + 0.6, h.z + 3, 0); await waitFor(() => !dt.date, 6000);
  r.date.driveMeter = ay.meter; r.date.dates = ay.dates;
  if (pl.inVehicle) pl.exitVehicle({ instant: true });
  dt.call('aylin'); await step(0.5); await look(); await shot('date_call'); dt.ui.answer(false);
  game.ui.menus.showMap && game.ui.menus.showMap(); await step(1.2); await look(); await shot('map'); game.ui.menus.hide && game.ui.menus.hide();
} catch (err) { r.threw = err.message + ' ' + err.stack; }
r.errors = game.errors.map((x) => x.system + '.' + x.hook + ':' + x.message).slice(0, 10);
return r;
